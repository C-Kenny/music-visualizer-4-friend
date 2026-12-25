import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, frameClock, newTick, sceneSeconds } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  ARGB,
  BLEND,
  CENTER,
  CLAMP,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  JAVA2D,
  LEFT,
  LINES,
  NORMAL,
  PFont,
  PGraphics,
  PI,
  PImage,
  POINTS,
  QUADS,
  QUAD_STRIP,
  REPEAT,
  RGB,
  TWO_PI,
  abs,
  ceil,
  constrain,
  cos,
  dist,
  exp,
  floor,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  pow,
  round,
  sin,
} from '../processing/index';
import { floorMod } from '../processing/java';
import { LoomPictures } from './claude-loom-pictures';

// Claude Loom - the song weaves itself into cloth (documentation/claude_loom.md).
//
// Jacquard's loom (1804) read punched cards to choose which warp threads
// lift for each pass of the shuttle. Those cards are an ancestor of the
// programmable computer. Here the music punches the cards:
//   - 144 warp threads run toward you, three per spectrum band, and
//     vibrate like strings with their band.
//   - On every beat subdivision the shed opens, a glowing shuttle carries a
//     weft thread across, and the reed beats it into the cloth on the beat.
//   - The weft's colour is the loudest instrument, its brightness the
//     loudness. In Jacquard weave the loud bands pick the lifts themselves,
//     so the cloth becomes a woven spectrogram.
//   - Finished cloth flows away into the dark: the last minute or two of
//     the song stays visible as a tapestry, quiet parts dark, choruses bright.
// Left alone it changes weave and dye with the song's phrases, and weaves
// the song title into the cloth once per song.
//
// Cost: one textured cloth mesh (~900 vertices), 144 warp lines, a few
// hundred dust points. The woven picks live in one texture used as a ring
// buffer; each pick rewrites one 4-pixel row of it and uploads it.

export class ClaudeLoomScene extends IScene {
  // ── Loom size (world units) ───────────────────────────────────────────────
  static readonly WARP_COUNT = 144; // threads across: three per spectrum band
  static readonly CLOTH_ROWS = 360; // woven picks kept visible
  static readonly CELL_PX = 4; // texture pixels per thread crossing
  static readonly CLOTH_WIDTH = 1200;
  static readonly PICK_DEPTH = 9; // cloth length one pick adds
  static readonly CLOTH_LENGTH = ClaudeLoomScene.CLOTH_ROWS * ClaudeLoomScene.PICK_DEPTH;
  static readonly WARP_LENGTH = 640; // fell line to warp beam, toward the viewer
  static readonly HEDDLE_AT = 0.45; // share of the warp where the heddles lift threads
  static readonly SHED_HEIGHT = 48; // how far a lifted thread rises at the heddles
  static readonly LOWERED_SHARE = 0.55; // lowered threads sink this share of SHED_HEIGHT
  static readonly REED_REST_AT = 0.24; // reed rest position, share of the warp length
  static readonly SHUTTLE_BEHIND_REED = 26; // the shuttle runs just behind the reed
  static readonly SHUTTLE_OVERSHOOT = 80; // it flies this far past each edge
  static readonly WARP_SEGMENTS = 12;
  static readonly MESH_COLUMNS = 16;
  static readonly MESH_ROWS = 56;
  static readonly MESH_NEAR_DENSITY = 1.8; // > 1 packs mesh rows near the fell, where ripples are

  // ── One pick, as shares of its time (0 = last beat-in, 1 = next) ──────────
  static readonly SHED_OPEN_END = 0.18;
  static readonly SHUTTLE_START = 0.12;
  static readonly SHUTTLE_END = 0.7;
  static readonly BEAT_IN_START = 0.8;
  static readonly REED_BACK_END = 0.14;
  static readonly FALLBACK_BPM = 96; // when the beat clock has no tempo yet
  static readonly MOST_PICKS_PER_SECOND = 6; // faster reads as a blur: halve picks per beat
  static readonly SECONDS_PER_MINUTE = 60;

  // ── Music ─────────────────────────────────────────────────────────────────
  static readonly BAND_AVERAGE_FOLLOW = 0.015; // ease() rate of each band's running average
  static readonly LOUD_RATIO_JACQUARD = 1.12; // band this far over its average floats the weft
  static readonly LOUD_FLOOR = 0.035; // ...and at least this loud
  static readonly QUIET_LANE_LEVEL = 0.08; // no lane above this: weft takes the quiet colour
  static readonly LOUDNESS_FULL = 0.55; // analyzer.master that counts as full brightness
  static readonly DARKEST_WEFT = 0.38; // weft brightness in silence
  static readonly LOUDNESS_FOLLOW = 0.05;
  static readonly VIBRATION_GAIN = 26; // world units of string swing per unit band energy
  static readonly PLUCK_DECAY = 0.94; // per 60 fps frame
  static readonly SLOWEST_STRING_HZ = 2.2; // visual swing rate of the lowest band
  static readonly FASTEST_STRING_HZ = 7.5; // and the highest

  // ── Cloth motion and light ────────────────────────────────────────────────
  static readonly CLOTH_FLOW_EASE = 0.22; // ease() rate of the take-up after each pick
  static readonly BILLOW_BASE = 7; // world units of slow swell
  static readonly BILLOW_BASS = 24; // extra swell at full bass
  static readonly BILLOW_WAVELENGTH = 0.0034; // radians per world unit along the cloth
  static readonly BILLOW_SPEED = 1.1; // radians per second
  static readonly FELL_CALM_LENGTH = 160; // swell fades in over this distance from the fell
  static readonly WIND_ROLL = 0.06; // sideways tilt per unit of wind, per world unit across
  static readonly RIPPLE_SLOTS = 6;
  static readonly RIPPLE_SPEED = 900; // world units per second along the cloth
  static readonly RIPPLE_HEIGHT = 34;
  static readonly RIPPLE_WIDTH = 110;
  static readonly RIPPLE_FADE = 1.1; // per second, exponential
  static readonly FOG_START = 0.3; // share of the cloth length where it starts to fade
  static readonly SLOPE_SHADING = 2.6; // how much a slope facing away darkens the cloth
  static readonly CLOTH_BASE_LIGHT = 220; // tint when nothing glows, leaves headroom for sheen
  static readonly SHEEN_LIGHT = 40;

  // ── Camera ────────────────────────────────────────────────────────────────
  static readonly CAMERA_DISTANCE = 1500;
  static readonly CAMERA_TARGET_Z = -470; // the fell sits in the lower third, the loom below it in frame
  static readonly LOWEST_PITCH = 0.2; // radians above the cloth
  static readonly HIGHEST_PITCH = 0.95;
  static readonly FIELD_OF_VIEW = PI / 3.0;
  static readonly NEAR_CLIP = 5;
  static readonly FAR_CLIP = 9000;
  static readonly KICK_PUSH = 26; // camera leans in on a kick
  static readonly IDLE_SWAY = 0.05; // radians of slow yaw drift when left alone
  static readonly IDLE_SWAY_SPEED = 0.045;
  static readonly BEATS_PER_SHOT = 32; // hands off: a new camera shot this often
  static readonly SHOT_OFFSET_BEATS = 16; // half a phrase after the weave changes
  static readonly SHOT_GLIDE = 0.006; // ease() rate toward the next shot: a slow crane move

  // ── Dust motes in the lamp light ──────────────────────────────────────────
  static readonly DUST_COUNT = 240;
  static readonly DUST_SPREAD_X = 1100;
  static readonly DUST_TOP = -520;
  static readonly DUST_NEAR_Z = 420;
  static readonly DUST_FAR_Z = -2600;
  static readonly DUST_RISE = 6; // world units per second
  static readonly DUST_WIND_DRIFT = 70;

  // ── Input and the hands-off show ──────────────────────────────────────────
  static readonly STICK_DEADZONE = 0.12;
  static readonly KNOB_STICK_RATE = 0.45; // share of a knob's range per second at full stick
  static readonly HANDS_OFF_SECONDS = 12;
  static readonly BEATS_PER_WEAVE_CHANGE = 32;
  static readonly BEATS_PER_DYE_CHANGE = 64;
  static readonly TITLE_AFTER_SECONDS = 20; // hands off, weave the title this far into a song
  static readonly BADGE_SECONDS = 4;

  // ── Woven title ───────────────────────────────────────────────────────────
  static readonly CELL_SUPERSAMPLE = 8; // letter-buffer pixels per cell side: cells average a block
  static readonly TITLE_HEIGHT_CELLS = 12; // glyph height in picks
  static readonly LETTER_BUFFER_H = ClaudeLoomScene.TITLE_HEIGHT_CELLS * ClaudeLoomScene.CELL_SUPERSAMPLE;
  static readonly LETTER_BUFFER_W = 2400;
  static readonly LETTER_FILL = 0.92; // text size as a share of the buffer height
  static readonly CELL_INK_NEEDED = 0.42; // share of a cell's block that must be ink
  static readonly MOST_SQUEEZE = 1.15; // letters may narrow this much to fit, no more
  static readonly TITLE_MARGIN_CELLS = 6; // plain warp left at each edge
  static readonly TITLE_PICKS_PER_ROW = 2; // seen at a grazing angle: weave each row twice
  static readonly TITLE_GAP_PICKS = 3; // plain picks before and after
  static readonly TITLE_MOST_CHARS = 28;

  // ── Woven pictures (ClaudeLoomPictures.pde) ───────────────────────────────
  static readonly PICTURE_COLUMNS = 104; // threads a picture spans; the rest is music cloth
  static readonly PICTURE_MOST_ROWS = 140;
  static readonly PICTURE_GAP_PICKS = 4; // music picks before and after
  static readonly INK_INSIDE = 0.5; // a crossing at least this inked is part of the picture
  static readonly COLOURFUL = 70; // saturation (0..255) above which a part counts as coloured
  static readonly BROCADE_LIFT = 1.35; // coloured brocade threads shine a little brighter than the art
  static readonly NEUTRAL_MUSIC_SHARE = 0.5; // own style: how much of the song's colour tints neutral parts
  static readonly SPARSE_TIE = 6; // song-filled: around the picture the warp is tied down every 6th
  static readonly BEATS_PER_PICTURE = 128; // hands off: weave a picture this often
  static readonly PICTURE_BEAT_OFFSET = 16; // the first comes soon after hands-off starts
  static readonly PICTURE_OWN = 0;
  static readonly PICTURE_DAMASK = 1;
  static readonly PICTURE_SONG_FILLED = 2;
  static readonly PICTURE_BROCADE = 3;
  static readonly PICTURE_TONAL = 4;
  readonly pictureStyleNames: string[] = ['own style', 'damask', 'song-filled', 'brocade', 'tonal'];

  // ── Weaves ────────────────────────────────────────────────────────────────
  static readonly WEAVE_JACQUARD = 0;
  static readonly WEAVE_PLAIN = 1;
  static readonly WEAVE_TWILL = 2;
  static readonly WEAVE_SATIN = 3;
  static readonly WEAVE_HERRINGBONE = 4;
  static readonly WEAVE_DIAMOND = 5;
  readonly weaveNames: string[] = ['Jacquard (the music picks)', 'Plain', 'Twill', 'Satin', 'Herringbone', 'Diamond twill'];
  static readonly TWILL_REPEAT = 4;
  static readonly SATIN_REPEAT = 5;
  static readonly SATIN_STEP = 2;
  static readonly HERRINGBONE_BLOCK = 8;
  static readonly DIAMOND_BLOCK = 16;
  // kick, bass line, snare, hats, vocals
  static readonly LANE_KICK = 0;
  static readonly LANE_BASS = 1;
  static readonly LANE_SNARE = 2;
  static readonly LANE_HATS = 3;
  static readonly LANE_VOCALS = 4;
  static readonly LANE_COUNT = 5;
  static readonly WARP_STRIPE_WIDTH = 6; // threads per warp stripe
  dyes!: Dye[];

  // ── Knobs (controller, keyboard and web all drive these) ─────────────────
  imprint = new SceneParam('imprint', 'Music imprint', 0, 1, 0.55);
  billow = new SceneParam('billow', 'Cloth billow', 0, 2, 0.8);
  looseness = new SceneParam('loose', 'Warp looseness', 0.2, 2.5, 1);
  cameraHeight = new SceneParam('height', 'Camera height', 0, 1, 0.55);
  cameraAngle = new SceneParam('angle', 'Camera angle', -1.45, 1.45, -0.28);
  sheen = new SceneParam('sheen', 'Sheen', 0, 1.5, 0.6);
  params: SceneParam[] = [this.imprint, this.billow, this.looseness, this.cameraHeight, this.cameraAngle, this.sheen];

  // Camera shots for the hands-off show, as { angle, height } knob values.
  // The low side sweep came from the user pivoting the camera on the first
  // screen check (2026-12-19): from the side the cloth reads as a ribbon of
  // the song's history. Overhead shows the woven picture flat.
  readonly shots: Float32Array[] = [
    Float32Array.of(-0.28, 0.55),
    Float32Array.of(1.15, 0.22),
    Float32Array.of(0.1, 0.97),
    Float32Array.of(-1.1, 0.3),
    Float32Array.of(0.45, 0.62),
  ];
  // three-quarter, the opening shot
  // low side sweep, the cloth crossing the screen
  // overhead: the tapestry flat, like a printout
  // the other side, low
  // high three-quarter from the right
  shot = 0;

  // ── State ─────────────────────────────────────────────────────────────────
  cloth!: PImage; // ring buffer of woven picks
  shadeWarpOnTop: Float32Array = new Float32Array(ClaudeLoomScene.CELL_PX * ClaudeLoomScene.CELL_PX); // thread-shaped light inside one crossing
  shadeWeftOnTop: Float32Array = new Float32Array(ClaudeLoomScene.CELL_PX * ClaudeLoomScene.CELL_PX);
  yarnVariation: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);
  glow!: PImage; // soft round light, drawn additively
  letterBuffer!: PGraphics;
  letterFont!: PFont;

  picksWoven = 0; // picks beaten in since the loom was built
  clothShown = 0; // how far the cloth has flowed (eases after picksWoven)
  lift: boolean[] = new Array<boolean>(ClaudeLoomScene.WARP_COUNT).fill(false); // the shed for the pick in progress: true = warp on top
  pickPhase = 0; // 0..1 through the current pick
  lastBeatPhase = 0;
  ownBeatPhase = 0; // used when the beat clock has no tempo
  picksPerBeatChoice = 1;
  readonly picksPerBeatChoices: Int32Array = Int32Array.of(1, 2, 4);
  weave = ClaudeLoomScene.WEAVE_JACQUARD;
  dyeIndex = 0;
  pickWeft = 0; // colour the shuttle carries now
  loudness = 0;
  accentPick = false; // A was pressed: this pick glows gold

  bandAverage: Float32Array = new Float32Array(0);
  stringPhase: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);
  pluck: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);
  warpRed: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);
  warpGreen: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);
  warpBlue: Float32Array = new Float32Array(ClaudeLoomScene.WARP_COUNT);

  rippleAge: Float32Array = new Float32Array(ClaudeLoomScene.RIPPLE_SLOTS);
  rippleStrength: Float32Array = new Float32Array(ClaudeLoomScene.RIPPLE_SLOTS);
  nextRipple = 0;

  dustX: Float32Array = new Float32Array(ClaudeLoomScene.DUST_COUNT);

  dustY: Float32Array = new Float32Array(ClaudeLoomScene.DUST_COUNT);

  dustZ: Float32Array = new Float32Array(ClaudeLoomScene.DUST_COUNT);
  dustTwinkle: Float32Array = new Float32Array(ClaudeLoomScene.DUST_COUNT);
  hatsSparkle = 0;

  meshY: Float32Array[] = Array.from({ length: ClaudeLoomScene.MESH_ROWS + 1 }, () => new Float32Array(ClaudeLoomScene.MESH_COLUMNS + 1));
  meshDistance: Float32Array = new Float32Array(ClaudeLoomScene.MESH_ROWS + 1);

  wind = 0;

  windTarget = 0;
  loosenHeld = 0;
  loosenTarget = 0;
  sheenHeld = 0;
  sheenTarget = 0;
  kickLean = 0;
  beatInFlash = 0;
  shuttleGlow = 0;
  secondsSinceInput = ClaudeLoomScene.HANDS_OFF_SECONDS;
  beatsCounted = 0;
  clothTime = 0;

  pictures = new LoomPictures();
  pictureIndex = 0;
  pictureStyle = ClaudeLoomScene.PICTURE_OWN;
  pictureInk!: Float32Array[];
  pictureColour!: Int32Array[];
  pictureRows = 0;
  pictureRowsLeft = 0;
  pictureFirstColumn = int((ClaudeLoomScene.WARP_COUNT - ClaudeLoomScene.PICTURE_COLUMNS) / 2);
  cellWeft: Int32Array = new Int32Array(ClaudeLoomScene.WARP_COUNT); // a crossing's own weft colour (brocade), 0 = the pick's

  // Title: rows of the glyph bitmap still to weave, top row first.
  titleCells!: boolean[][];
  titlePicksLeft = 0;
  titleWaiting = false; // asked for mid-picture: woven once the picture is finished
  titleWovenFor = '';
  songSeconds = 0;
  lastSongName = '';

  badgeText = '';
  badgeUntil = 0;

  constructor() {
    super();
    this.dyes = [
      new Dye(
        'Claude',
        app.g.color(16, 12, 11),
        app.g.color(46, 30, 24),
        app.g.color(255, 178, 120),
        Int32Array.of(app.g.color(58, 47, 41), app.g.color(70, 56, 48), app.g.color(46, 38, 34), app.g.color(84, 64, 52)),
        Int32Array.of(
          app.g.color(217, 119, 87),
          app.g.color(170, 78, 56),
          app.g.color(242, 228, 208),
          app.g.color(230, 184, 112),
          app.g.color(205, 146, 150),
        ),
        app.g.color(96, 74, 62),
        app.g.color(255, 236, 205),
      ),
      new Dye(
        'Indigo',
        app.g.color(4, 7, 18),
        app.g.color(18, 30, 58),
        app.g.color(150, 190, 255),
        Int32Array.of(app.g.color(26, 34, 70), app.g.color(34, 46, 92), app.g.color(20, 26, 52), app.g.color(44, 58, 110)),
        Int32Array.of(
          app.g.color(236, 240, 255),
          app.g.color(90, 150, 230),
          app.g.color(250, 214, 120),
          app.g.color(120, 220, 230),
          app.g.color(235, 130, 120),
        ),
        app.g.color(58, 72, 120),
        app.g.color(255, 246, 220),
      ),
      new Dye(
        'Saffron and plum',
        app.g.color(14, 5, 13),
        app.g.color(48, 16, 36),
        app.g.color(255, 170, 80),
        Int32Array.of(app.g.color(64, 22, 52), app.g.color(84, 30, 66), app.g.color(48, 16, 40), app.g.color(100, 40, 70)),
        Int32Array.of(
          app.g.color(250, 168, 40),
          app.g.color(200, 60, 110),
          app.g.color(255, 226, 170),
          app.g.color(255, 120, 70),
          app.g.color(240, 150, 200),
        ),
        app.g.color(110, 52, 80),
        app.g.color(255, 230, 150),
      ),
      new Dye(
        'Neon jacquard',
        app.g.color(2, 2, 6),
        app.g.color(14, 10, 30),
        app.g.color(160, 120, 255),
        Int32Array.of(app.g.color(22, 22, 34), app.g.color(28, 26, 44), app.g.color(18, 18, 28), app.g.color(34, 30, 54)),
        Int32Array.of(
          app.g.color(255, 60, 170),
          app.g.color(80, 120, 255),
          app.g.color(240, 255, 255),
          app.g.color(70, 255, 210),
          app.g.color(255, 220, 60),
        ),
        app.g.color(60, 56, 96),
        app.g.color(255, 255, 255),
      ),
      new Dye(
        'Moss and ochre',
        app.g.color(6, 10, 7),
        app.g.color(24, 36, 24),
        app.g.color(230, 210, 140),
        Int32Array.of(app.g.color(40, 52, 36), app.g.color(52, 66, 44), app.g.color(32, 42, 30), app.g.color(62, 72, 46)),
        Int32Array.of(
          app.g.color(214, 160, 60),
          app.g.color(120, 150, 70),
          app.g.color(236, 230, 200),
          app.g.color(190, 210, 120),
          app.g.color(200, 120, 80),
        ),
        app.g.color(76, 90, 60),
        app.g.color(250, 240, 200),
      ),
    ];
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      this.yarnVariation[j] = app.random(0.9, 1.06);
      this.stringPhase[j] = app.random(TWO_PI);
    }
    this.buildCellShading();
    this.scatterDust();
    this.pickWeft = this.dyes[0].quietWeft;
  }

  // ── Setup ─────────────────────────────────────────────────────────────────

  needsWarmUp(): boolean {
    return true;
  }
  warmUp(pg: PGraphics): void {
    this.ensureResources();
  }

  // The camera knobs follow the shot director when hands off; the global
  // knob autopilot must not pull them somewhere else at the same time.
  private readonly initialised = (() => {
    this.cameraAngle.drifts = false;
    this.cameraHeight.drifts = false;
  })();

  ensureResources(): void {
    if (this.cloth != null) return;
    this.cloth = app.createImage(
      ClaudeLoomScene.WARP_COUNT * ClaudeLoomScene.CELL_PX,
      ClaudeLoomScene.CLOTH_ROWS * ClaudeLoomScene.CELL_PX,
      RGB,
    );
    this.cloth.loadPixels();
    // Start on a dark twill so the cloth is there from the first frame; the
    // song replaces it pick by pick.
    for (let row = 0; row < ClaudeLoomScene.CLOTH_ROWS; row++) {
      for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) this.lift[j] = this.twill(j, row);
      this.writeRow(row, this.dyes[this.dyeIndex].quietWeft, 0.5, false);
    }
    this.cloth.updatePixels();
    this.picksWoven = ClaudeLoomScene.CLOTH_ROWS;
    this.clothShown = this.picksWoven;
    this.glow = this.makeGlow(64);
    this.pictures.load();
    this.letterBuffer = app.createGraphics(ClaudeLoomScene.LETTER_BUFFER_W, ClaudeLoomScene.LETTER_BUFFER_H, JAVA2D);
    this.letterFont = app.createFont('SansSerif.bold', ClaudeLoomScene.LETTER_BUFFER_H * ClaudeLoomScene.LETTER_FILL);
    this.chooseShed();
  }

  // A crossing is a thread lying over another: bright along its middle,
  // darker at its edges, like the rounded yarn it is.
  buildCellShading(): void {
    for (let py = 0; py < ClaudeLoomScene.CELL_PX; py++) {
      for (let px = 0; px < ClaudeLoomScene.CELL_PX; px++) {
        const across = abs((px + 0.5) / ClaudeLoomScene.CELL_PX - 0.5) * 2; // 0 middle, 1 edge
        const along = abs((py + 0.5) / ClaudeLoomScene.CELL_PX - 0.5) * 2;
        this.shadeWarpOnTop[py * ClaudeLoomScene.CELL_PX + px] = 1.05 - 0.45 * across * across;
        this.shadeWeftOnTop[py * ClaudeLoomScene.CELL_PX + px] = 1.05 - 0.45 * along * along;
      }
    }
  }

  makeGlow(size: number): PImage {
    const img = app.createImage(size, size, ARGB);
    img.loadPixels();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = dist(x + 0.5, y + 0.5, size / 2.0, size / 2.0) / (size / 2.0);
        const a = constrain(1 - d, 0, 1);
        img.pixels[y * size + x] = app.g.color(255, 255, 255, 255 * a * a * a);
      }
    }
    img.updatePixels();
    return img;
  }

  scatterDust(): void {
    for (let i = 0; i < ClaudeLoomScene.DUST_COUNT; i++) {
      this.dustX[i] = app.random(-ClaudeLoomScene.DUST_SPREAD_X, ClaudeLoomScene.DUST_SPREAD_X);
      this.dustY[i] = app.random(ClaudeLoomScene.DUST_TOP, 0);
      this.dustZ[i] = app.random(ClaudeLoomScene.DUST_FAR_Z, ClaudeLoomScene.DUST_NEAR_Z);
      this.dustTwinkle[i] = app.random(TWO_PI);
    }
  }

  // ── Weaves: is the warp on top at thread j, pick row? ───────────────────

  twill(j: number, row: number): boolean {
    return (j + row) % ClaudeLoomScene.TWILL_REPEAT < int(ClaudeLoomScene.TWILL_REPEAT / 2);
  }

  structureSaysWarpOnTop(j: number, row: number): boolean {
    switch (this.weave) {
      case ClaudeLoomScene.WEAVE_PLAIN:
        return (j + row) % 2 === 0;
      case ClaudeLoomScene.WEAVE_SATIN:
        return (j * ClaudeLoomScene.SATIN_STEP + row) % ClaudeLoomScene.SATIN_REPEAT !== 0;
      case ClaudeLoomScene.WEAVE_HERRINGBONE: {
        const flipped = int(j / ClaudeLoomScene.HERRINGBONE_BLOCK) % 2 === 1;
        const diagonal = flipped ? j - row : j + row;
        return floorMod(diagonal, ClaudeLoomScene.TWILL_REPEAT) < int(ClaudeLoomScene.TWILL_REPEAT / 2);
      }
      case ClaudeLoomScene.WEAVE_DIAMOND: {
        const half = int(ClaudeLoomScene.DIAMOND_BLOCK / 2);
        const fromCentre = abs((j % ClaudeLoomScene.DIAMOND_BLOCK) - half) + abs((row % ClaudeLoomScene.DIAMOND_BLOCK | 0) - half);
        return fromCentre % ClaudeLoomScene.TWILL_REPEAT < int(ClaudeLoomScene.TWILL_REPEAT / 2);
      }
      default:
        return this.twill(j, row);
    }
  }

  bandOf(j: number): number {
    const bands = app.analyzer.spectrum.length;
    return min(bands - 1, int((j * bands) / ClaudeLoomScene.WARP_COUNT));
  }

  // How far band b is over its own running average (1 = at average).
  loudRatio(b: number): number {
    if (b >= this.bandAverage.length) return 1;
    return app.analyzer.spectrum[b] / max(this.bandAverage[b], 1e-3);
  }

  // The shed for the next pick. Loud bands float the weft over the warp:
  // in Jacquard weave always, otherwise as much as the imprint knob says.
  chooseShed(): void {
    const row = this.picksWoven;
    this.cellWeft.fill(0);
    if (this.titlePicksLeft > 0) {
      this.titleShed();
      return;
    }
    const loudNeeded =
      this.weave === ClaudeLoomScene.WEAVE_JACQUARD
        ? ClaudeLoomScene.LOUD_RATIO_JACQUARD
        : ClaudeLoomScene.LOUD_RATIO_JACQUARD + (1 - this.imprint.value) * 2.5;
    const imprintOn = this.weave === ClaudeLoomScene.WEAVE_JACQUARD || this.imprint.value > 0.02;
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      const b = this.bandOf(j);
      const loud = imprintOn && app.analyzer.spectrum[b] > ClaudeLoomScene.LOUD_FLOOR && this.loudRatio(b) > loudNeeded;
      this.lift[j] = loud ? false : this.structureSaysWarpOnTop(j, row);
    }
    this.pickWeft = this.weftForMusic();
    if (this.pictureRowsLeft > 0) this.applyPicture(row);
  }

  // ── Woven pictures ────────────────────────────────────────────────────────

  weavePicture(): void {
    this.ensureResources();
    if (this.pictures.size() === 0) return;
    const pic = this.pictures.get(this.pictureIndex);
    const cellWidthPerDepth = ClaudeLoomScene.CLOTH_WIDTH / ClaudeLoomScene.WARP_COUNT / ClaudeLoomScene.PICK_DEPTH;
    this.pictureInk = this.pictures.inkGrid(pic, ClaudeLoomScene.PICTURE_COLUMNS, cellWidthPerDepth, ClaudeLoomScene.PICTURE_MOST_ROWS);
    this.pictureColour = pic.colourCache;
    this.pictureRows = this.pictureInk.length;
    this.pictureRowsLeft = this.pictureRows + 2 * ClaudeLoomScene.PICTURE_GAP_PICKS;
    this.showBadge('weaving: ' + pic.name + ' (' + this.pictureStyleNames[this.pictureStyle] + ')');
  }

  changePicture(step: number): void {
    if (this.pictures.size() === 0) return;
    this.pictureIndex = floorMod(this.pictureIndex + step, this.pictures.size());
    this.weavePicture();
  }

  changePictureStyle(step: number): void {
    this.pictureStyle = floorMod(this.pictureStyle + step, this.pictureStyleNames.length);
    if (this.pictureRowsLeft > 0) this.showBadge('picture style: ' + this.pictureStyleNames[this.pictureStyle]);
    else this.weavePicture();
  }

  // The picture's row for this pick overrides the music's shed inside the
  // picture. The music still colours the weft everywhere but brocade.
  //   own style   coloured parts: brocade in their own colour; neutral parts
  //               weft-faced in a music-tinted silver; the rest of the patch
  //               warp-faced and dark, like a woven badge
  //   damask      the picture in warp-faced satin, the ground weft-faced:
  //               one cloth, the picture only in its sheen
  //   song-filled the music's own weave inside the shape, quiet warp around it
  //   brocade     a gold weft floats over the music wherever the picture is
  //   tonal       ink chooses how much weft shows (1 to 4 of 5), a halftone of weaves
  applyPicture(row: number): void {
    const total = this.pictureRows + 2 * ClaudeLoomScene.PICTURE_GAP_PICKS;
    const r = total - this.pictureRowsLeft - ClaudeLoomScene.PICTURE_GAP_PICKS;
    if (r < 0 || r >= this.pictureRows) return; // the plain picks around it keep the music
    const dye = this.dyes[this.dyeIndex];
    for (let c = 0; c < ClaudeLoomScene.PICTURE_COLUMNS; c++) {
      const j = this.pictureFirstColumn + c;
      const ink = this.pictureInk[r][c];
      const inside = ink > ClaudeLoomScene.INK_INSIDE;
      const satinStep = (j * ClaudeLoomScene.SATIN_STEP + row) % ClaudeLoomScene.SATIN_REPEAT | 0;
      const warpFace = satinStep !== 0; // warp shows on 4 of 5 crossings
      switch (this.pictureStyle) {
        case ClaudeLoomScene.PICTURE_OWN: {
          const art = this.pictureColour[r][c];
          if (!inside) this.lift[j] = warpFace;
          else if (app.g.saturation(art) > ClaudeLoomScene.COLOURFUL) {
            this.lift[j] = false;
            this.cellWeft[j] = app.g.color(
              min(255, app.g.red(art) * ClaudeLoomScene.BROCADE_LIFT),
              min(255, app.g.green(art) * ClaudeLoomScene.BROCADE_LIFT),
              min(255, app.g.blue(art) * ClaudeLoomScene.BROCADE_LIFT),
            );
          } else {
            // Neutral parts (the emblem's grey points): weft-faced in a silver
            // half the art's own colour, half the song's, so they stay light
            // in quiet passages and still shift with the music.
            this.lift[j] = !warpFace;
            this.cellWeft[j] = app.g.lerpColor(art, this.pickWeft, ClaudeLoomScene.NEUTRAL_MUSIC_SHARE);
          }
          break;
        }
        case ClaudeLoomScene.PICTURE_DAMASK:
          this.lift[j] = inside ? warpFace : !warpFace;
          break;
        case ClaudeLoomScene.PICTURE_SONG_FILLED:
          if (!inside) this.lift[j] = (j + row) % ClaudeLoomScene.SPARSE_TIE !== 0;
          break;
        case ClaudeLoomScene.PICTURE_BROCADE:
          if (inside) {
            this.lift[j] = false;
            this.cellWeft[j] = dye.titleWeft;
          }
          break;
        default: {
          // tonal
          const weftShows = 1 + round(ink * 3);
          this.lift[j] = satinStep >= weftShows;
        }
      }
    }
  }

  // The loudest instrument lane colours the weft; silence takes the quiet colour.
  weftForMusic(): number {
    const dye = this.dyes[this.dyeIndex];
    if (this.accentPick) return dye.titleWeft;
    const levels: Float32Array = Float32Array.of(
      app.analyzer.kick.level,
      app.analyzer.bassLine.level,
      app.analyzer.snare.level,
      app.analyzer.hats.level,
      app.analyzer.vocals.level,
    );
    let loudest = -1;
    let best = ClaudeLoomScene.QUIET_LANE_LEVEL;
    for (let lane = 0; lane < ClaudeLoomScene.LANE_COUNT; lane++) {
      if (levels[lane] > best) {
        best = levels[lane];
        loudest = lane;
      }
    }
    return loudest < 0 ? dye.quietWeft : dye.weft[loudest];
  }

  // ── Woven title ───────────────────────────────────────────────────────────

  songName(): string {
    // Woven words are part of the picture, so a screenshot cannot hide them
    // with a HUD flag alone (hudAllowed, SpeedTestMode.pde). titleWords()
    // falls back to its fixed word when there is no song name.
    if (!app.showsHud) return '';
    let name = app.playingTitle;
    if (name == null || name.trim().length === 0) name = app.config.SONG_NAME;
    if (name == null) return '';
    return name;
  }

  titleWords(): string {
    let name = this.songName();
    if (name.startsWith('Live Audio') || name.startsWith('No audio')) name = '';
    // File names carry tags like "[playlist]" or "(official video)": drop them.
    let words = name
      .replace(new RegExp('\\.(mp3|wav|flac|ogg|m4a|aiff?)$', 'i'), '')
      .replace(new RegExp('\\[[^\\]]*\\]|\\([^)]*\\)|\\{[^}]*\\}', 'g'), ' ')
      .toUpperCase()
      .replace(new RegExp('[^A-Z0-9 &]', 'g'), ' ')
      .replace(new RegExp(' +', 'g'), ' ')
      .trim();
    if (words.length === 0) words = 'CLAUDE';
    // Long names: keep whole words only (weaveTitle drops more if they still do not fit).
    while (words.length > ClaudeLoomScene.TITLE_MOST_CHARS && words.lastIndexOf(' ') > 0)
      words = words.substring(0, words.lastIndexOf(' '));
    return words.length > ClaudeLoomScene.TITLE_MOST_CHARS ? words.substring(0, ClaudeLoomScene.TITLE_MOST_CHARS) : words;
  }

  // Draw the words large, then read them back as a grid of cells, each the
  // average of its block (a single pixel per cell shredded thin strokes):
  // a punched card for the next few picks. Whole words that do not fit are
  // dropped rather than squeezed into an unreadable smear.
  weaveTitle(): void {
    // A banner across a half-woven picture cuts it in two: wait for the picture.
    if (this.pictureRowsLeft > 0) {
      this.titleWaiting = true;
      this.showBadge('title next, after the picture');
      return;
    }
    this.titleWaiting = false;
    this.ensureResources();
    let words = this.titleWords();
    this.letterBuffer.beginDraw();
    this.letterBuffer.textFont(this.letterFont);
    const usable = ClaudeLoomScene.WARP_COUNT - 2 * ClaudeLoomScene.TITLE_MARGIN_CELLS;
    const widestPx = usable * ClaudeLoomScene.CELL_SUPERSAMPLE * ClaudeLoomScene.MOST_SQUEEZE;
    while (this.letterBuffer.textWidth(words) > widestPx && words.lastIndexOf(' ') > 0) {
      words = words.substring(0, words.lastIndexOf(' '));
    }
    this.letterBuffer.background(0);
    this.letterBuffer.fill(255);
    this.letterBuffer.noStroke();
    this.letterBuffer.textAlign(LEFT, CENTER);
    this.letterBuffer.text(words, 0, ClaudeLoomScene.LETTER_BUFFER_H / 2.0 - ClaudeLoomScene.LETTER_BUFFER_H * 0.06);
    const textWide = min(ClaudeLoomScene.LETTER_BUFFER_W, this.letterBuffer.textWidth(words));
    this.letterBuffer.endDraw();
    this.letterBuffer.loadPixels();

    const cellPxWide = max(ClaudeLoomScene.CELL_SUPERSAMPLE, textWide / usable);
    const cellsWide = min(usable, ceil(textWide / cellPxWide));
    const firstCell = int((ClaudeLoomScene.WARP_COUNT - cellsWide) / 2);
    this.titleCells = Array.from({ length: ClaudeLoomScene.TITLE_HEIGHT_CELLS }, () =>
      new Array<boolean>(ClaudeLoomScene.WARP_COUNT).fill(false),
    );
    for (let r = 0; r < ClaudeLoomScene.TITLE_HEIGHT_CELLS; r++) {
      const y0 = r * ClaudeLoomScene.CELL_SUPERSAMPLE;
      for (let c = 0; c < cellsWide; c++) {
        const x0 = int(c * cellPxWide);
        const x1 = min(ClaudeLoomScene.LETTER_BUFFER_W, int((c + 1) * cellPxWide));
        let ink = 0;
        let count = 0;
        for (let y = y0; y < y0 + ClaudeLoomScene.CELL_SUPERSAMPLE; y++) {
          for (let x = x0; x < x1; x++) {
            ink += (this.letterBuffer.pixels[y * ClaudeLoomScene.LETTER_BUFFER_W + x] & 0xff) / 255.0;
            count++;
          }
        }
        this.titleCells[r][firstCell + c] = count > 0 && ink / count > ClaudeLoomScene.CELL_INK_NEEDED;
      }
    }
    this.titlePicksLeft = ClaudeLoomScene.TITLE_HEIGHT_CELLS * ClaudeLoomScene.TITLE_PICKS_PER_ROW + 2 * ClaudeLoomScene.TITLE_GAP_PICKS;
    this.titleWovenFor = this.songName();
    this.showBadge('weaving: ' + words);
  }

  // The cloth flows away from you, so the picks woven first end up farthest:
  // weave the glyphs' top row first and the words read upright.
  titleShed(): void {
    const total = ClaudeLoomScene.TITLE_HEIGHT_CELLS * ClaudeLoomScene.TITLE_PICKS_PER_ROW + 2 * ClaudeLoomScene.TITLE_GAP_PICKS;
    const done = total - this.titlePicksLeft;
    const glyphPick = done - ClaudeLoomScene.TITLE_GAP_PICKS;
    const inGlyph = glyphPick >= 0 && glyphPick < ClaudeLoomScene.TITLE_HEIGHT_CELLS * ClaudeLoomScene.TITLE_PICKS_PER_ROW;
    const glyphRow = inGlyph ? int(glyphPick / ClaudeLoomScene.TITLE_PICKS_PER_ROW) : -1;
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      this.lift[j] = !(inGlyph && this.titleCells[glyphRow][j]);
    }
    this.pickWeft = this.dyes[this.dyeIndex].titleWeft;
  }

  // ── Weaving one pick into the texture ─────────────────────────────────────

  writeRow(pick: number, weftColour: number, weftBrightness: number, upload: boolean): void {
    const rowTop = (pick % ClaudeLoomScene.CLOTH_ROWS | 0) * ClaudeLoomScene.CELL_PX;
    const rowWidth = ClaudeLoomScene.WARP_COUNT * ClaudeLoomScene.CELL_PX;
    const dye = this.dyes[this.dyeIndex];
    const wr = app.g.red(weftColour) * weftBrightness;
    const wg = app.g.green(weftColour) * weftBrightness;
    const wb = app.g.blue(weftColour) * weftBrightness;
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      const warpColour = dye.warp[int(j / ClaudeLoomScene.WARP_STRIPE_WIDTH) % dye.warp.length];
      const yarn = this.yarnVariation[j];
      const warpOnTop = this.lift[j];
      const ownWeft = this.cellWeft[j]; // brocade: its own colour, at full strength
      const r = warpOnTop ? app.g.red(warpColour) * yarn : ownWeft !== 0 ? app.g.red(ownWeft) : wr;
      const g = warpOnTop ? app.g.green(warpColour) * yarn : ownWeft !== 0 ? app.g.green(ownWeft) : wg;
      const b = warpOnTop ? app.g.blue(warpColour) * yarn : ownWeft !== 0 ? app.g.blue(ownWeft) : wb;
      const shade = warpOnTop ? this.shadeWarpOnTop : this.shadeWeftOnTop;
      for (let py = 0; py < ClaudeLoomScene.CELL_PX; py++) {
        const rowStart = (rowTop + py) * rowWidth + j * ClaudeLoomScene.CELL_PX;
        for (let px = 0; px < ClaudeLoomScene.CELL_PX; px++) {
          const s = shade[py * ClaudeLoomScene.CELL_PX + px];
          this.cloth.pixels[rowStart + px] = app.g.color(min(255, r * s), min(255, g * s), min(255, b * s));
        }
      }
    }
    // Whole-image upload: Processing's partial updatePixels(x, y, w, h) on a
    // texture overran its own buffer (ArrayIndexOutOfBounds at w * h). The
    // full image is ~3 MB, a few times a second.
    if (upload) this.cloth.updatePixels();
  }

  // The reed has beaten the weft in: it becomes cloth.
  beatIn(): void {
    const brightness = this.titlePicksLeft > 0 || this.accentPick ? 1 : lerp(ClaudeLoomScene.DARKEST_WEFT, 1, this.loudness);
    this.writeRow(this.picksWoven, this.pickWeft, brightness, true);
    this.picksWoven++;
    this.beatInFlash = 1;
    this.accentPick = false;
    if (this.titlePicksLeft > 0) this.titlePicksLeft--;
    else if (this.pictureRowsLeft > 0) this.pictureRowsLeft--; // a picture asked for mid-title waits its turn
    if (this.pictureRowsLeft === 0 && this.titleWaiting) this.weaveTitle();
    this.chooseShed();
  }

  // ── Input ─────────────────────────────────────────────────────────────────

  stickAxis(raw: number, span: number): number {
    const v = constrain(map(raw, 0, span, -1, 1), -1, 1);
    return abs(v) < ClaudeLoomScene.STICK_DEADZONE ? 0 : v;
  }

  nudgeKnob(knob: SceneParam, stick: number): void {
    if (stick !== 0) knob.nudgeNorm(stick * ClaudeLoomScene.KNOB_STICK_RATE * frameClock.frameSeconds);
  }

  applyController(c: Controller): void {
    const lx = this.stickAxis(c.lx, app.width);
    const ly = this.stickAxis(c.ly, app.height);
    const rx = this.stickAxis(c.rx, app.width);
    const ry = this.stickAxis(c.ry, app.height);
    const globalChord = c.lbButton; // LB+X / LB+Y belong to global effects
    const touched =
      lx !== 0 ||
      ly !== 0 ||
      rx !== 0 ||
      ry !== 0 ||
      c.lt > ClaudeLoomScene.STICK_DEADZONE ||
      c.rt > ClaudeLoomScene.STICK_DEADZONE ||
      c.aJustPressed ||
      c.bJustPressed ||
      (!globalChord && (c.xJustPressed || c.yJustPressed)) ||
      c.leftStickClickJustPressed ||
      c.rightStickClickJustPressed ||
      c.dpadUpJustPressed ||
      c.dpadDownJustPressed ||
      c.dpadLeftJustPressed ||
      c.dpadRightJustPressed;
    if (touched) this.secondsSinceInput = 0;

    this.windTarget = lx;
    this.nudgeKnob(this.billow, -ly);
    this.nudgeKnob(this.cameraAngle, rx);
    this.nudgeKnob(this.cameraHeight, -ry);
    this.loosenTarget = c.lt;
    this.sheenTarget = c.rt;

    if (c.aJustPressed) this.throwShuttle();
    if (c.bJustPressed) this.changeWeave(1);
    if (!globalChord && c.xJustPressed) this.changeDye(1);
    if (!globalChord && c.yJustPressed) this.weaveTitle();
    if (c.leftStickClickJustPressed) this.resetCamera();
    if (c.rightStickClickJustPressed) this.changePicksPerBeat(1);
    if (c.dpadUpJustPressed) this.changePicture(1);
    if (c.dpadDownJustPressed) this.changePictureStyle(1);
    if (c.dpadRightJustPressed) this.changeDye(1);
    if (c.dpadLeftJustPressed) this.changeDye(-1);
  }

  claimsDpad(): boolean {
    return true;
  }

  readonly sceneKeys = 'aAeEiIfFrRuUjJkK';
  claimsKey(k: string): boolean {
    return this.sceneKeys.indexOf(k) >= 0;
  }

  handleKey(k: string): void {
    if (this.sceneKeys.indexOf(k) >= 0) this.secondsSinceInput = 0;
    if (k === 'a' || k === 'A') this.throwShuttle();
    else if (k === 'e') this.changeWeave(1);
    else if (k === 'E') this.changeWeave(-1);
    else if (k === 'r') this.changeDye(1);
    else if (k === 'R') this.changeDye(-1);
    else if (k === 'i' || k === 'I') this.weaveTitle();
    else if (k === 'f') this.changePicksPerBeat(1);
    else if (k === 'F') this.changePicksPerBeat(-1);
    else if (k === 'u' || k === 'U') this.resetCamera();
    else if (k === 'j') this.changePicture(1);
    else if (k === 'J') this.changePicture(-1);
    else if (k === 'k') this.changePictureStyle(1);
    else if (k === 'K') this.changePictureStyle(-1);
  }

  // A: every string is plucked and this pick is woven in gold.
  throwShuttle(): void {
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) this.pluck[j] += app.random(0.6, 1.2);
    this.accentPick = true;
    this.pickWeft = this.dyes[this.dyeIndex].titleWeft;
    this.shuttleGlow = 1;
    this.spawnRipple(1);
  }

  changeWeave(step: number): void {
    this.weave = (this.weave + step + this.weaveNames.length) % this.weaveNames.length;
    this.showBadge('weave: ' + this.weaveNames[this.weave]);
  }

  // A new dye only colours what is woven from now on: the cloth keeps a
  // record of every change, like a real change of yarn.
  changeDye(step: number): void {
    this.dyeIndex = (this.dyeIndex + step + this.dyes.length) % this.dyes.length;
    this.showBadge('dye: ' + this.dyes[this.dyeIndex].name);
  }

  changePicksPerBeat(step: number): void {
    this.picksPerBeatChoice = constrain(this.picksPerBeatChoice + step, 0, this.picksPerBeatChoices.length - 1);
    this.showBadge(this.picksPerBeatChoices[this.picksPerBeatChoice] + ' picks per beat');
  }

  resetCamera(): void {
    this.cameraAngle.reset();
    this.cameraHeight.reset();
    this.shot = 0;
  }

  showBadge(text: string): void {
    this.badgeText = text;
    this.badgeUntil = sceneSeconds() + ClaudeLoomScene.BADGE_SECONDS;
  }

  spawnRipple(strength: number): void {
    this.rippleAge[this.nextRipple] = 0;
    this.rippleStrength[this.nextRipple] = strength;
    this.nextRipple = (this.nextRipple + 1) % ClaudeLoomScene.RIPPLE_SLOTS;
  }

  // ── The hands-off show ────────────────────────────────────────────────────

  directShow(): void {
    if (this.secondsSinceInput < ClaudeLoomScene.HANDS_OFF_SECONDS) return;
    this.beatsCounted++;
    // A picture now and then; the friend's emblem, in its own style, most often.
    if (
      this.beatsCounted % ClaudeLoomScene.BEATS_PER_PICTURE === ClaudeLoomScene.PICTURE_BEAT_OFFSET &&
      this.titlePicksLeft === 0 &&
      this.pictureRowsLeft === 0 &&
      this.pictures.size() > 0
    ) {
      // The first is always the emblem in its own style; after that, half the time.
      const first = this.beatsCounted < ClaudeLoomScene.BEATS_PER_PICTURE;
      const emblem = first || app.random(1) < 0.5;
      this.pictureIndex = emblem ? 0 : 1 + int(app.random(max(1, this.pictures.size() - 1)));
      this.pictureStyle =
        first || (emblem && app.random(1) < 0.6) ? ClaudeLoomScene.PICTURE_OWN : int(app.random(this.pictureStyleNames.length));
      this.weavePicture();
    }
    if (this.beatsCounted % ClaudeLoomScene.BEATS_PER_SHOT === ClaudeLoomScene.SHOT_OFFSET_BEATS)
      this.shot = (this.shot + 1 + int(app.random(this.shots.length - 1))) % this.shots.length;
    if (this.beatsCounted % ClaudeLoomScene.BEATS_PER_DYE_CHANGE === 0) {
      this.changeDye(1 + int(app.random(this.dyes.length - 1)));
    } else if (this.beatsCounted % ClaudeLoomScene.BEATS_PER_WEAVE_CHANGE === 0) {
      // Come back to Jacquard often: it is the one the music draws itself.
      if (this.weave !== ClaudeLoomScene.WEAVE_JACQUARD && app.random(1) < 0.5)
        this.changeWeave(ClaudeLoomScene.WEAVE_JACQUARD - this.weave);
      else this.changeWeave(1 + int(app.random(this.weaveNames.length - 1)));
    }
  }

  // ── Per frame ─────────────────────────────────────────────────────────────

  rendersEveryFrame(): boolean {
    return true;
  }

  onEnter(): void {
    this.ensureResources();
    this.secondsSinceInput = ClaudeLoomScene.HANDS_OFF_SECONDS;
    this.beatsCounted = 0;
  }

  onExit(): void {}

  drawScene(pg: PGraphics): void {
    this.ensureResources();
    const dt = frameClock.frameSeconds;
    this.clothTime += dt;
    this.secondsSinceInput += dt;
    this.updateMusic(dt);
    this.updatePick(dt);
    this.updateMotion(dt);

    this.drawSky(pg);
    const yaw =
      this.cameraAngle.value +
      (this.secondsSinceInput >= ClaudeLoomScene.HANDS_OFF_SECONDS
        ? ClaudeLoomScene.IDLE_SWAY * sin(this.clothTime * ClaudeLoomScene.IDLE_SWAY_SPEED * TWO_PI)
        : 0);
    const pitch = lerp(ClaudeLoomScene.LOWEST_PITCH, ClaudeLoomScene.HIGHEST_PITCH, this.cameraHeight.value);
    const distance = ClaudeLoomScene.CAMERA_DISTANCE - this.kickLean * ClaudeLoomScene.KICK_PUSH;
    const eyeX = distance * sin(yaw) * cos(pitch);
    const eyeY = -distance * sin(pitch);
    const eyeZ = ClaudeLoomScene.CAMERA_TARGET_Z + distance * cos(yaw) * cos(pitch);
    pg.camera(eyeX, eyeY, eyeZ, 0, 0, ClaudeLoomScene.CAMERA_TARGET_Z, 0, 1, 0);
    pg.perspective(ClaudeLoomScene.FIELD_OF_VIEW, pg.width / pg.height, ClaudeLoomScene.NEAR_CLIP, ClaudeLoomScene.FAR_CLIP);

    this.drawCloth(pg);
    this.drawWarp(pg);
    this.drawReedAndShuttle(pg, yaw);
    this.drawDust(pg);

    pg.camera();
    pg.perspective();
    pg.noTint();
    pg.blendMode(BLEND);
  }

  updateMusic(dt: number): void {
    const bands = app.analyzer.spectrum.length;
    if (this.bandAverage.length !== bands) {
      this.bandAverage = new Float32Array(bands);
      for (let b = 0; b < bands; b++) this.bandAverage[b] = app.analyzer.spectrum[b];
    }
    const follow = ease(ClaudeLoomScene.BAND_AVERAGE_FOLLOW);
    for (let b = 0; b < bands; b++) this.bandAverage[b] = lerp(this.bandAverage[b], app.analyzer.spectrum[b], follow);
    this.loudness = lerp(
      this.loudness,
      constrain(app.analyzer.master / ClaudeLoomScene.LOUDNESS_FULL, 0, 1),
      ease(ClaudeLoomScene.LOUDNESS_FOLLOW),
    );

    if (newTick()) {
      if (app.analyzer.kick.hit) {
        this.spawnRipple(constrain(app.analyzer.kick.level * 1.5, 0.4, 1));
        this.kickLean = 1;
      }
      if (app.analyzer.snare.hit) {
        for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j += 2) this.pluck[j] += 0.5 * app.analyzer.snare.level;
      }
      if (app.analyzer.hats.hit) this.hatsSparkle = 1;
    }
    if (beatOnce()) this.directShow();

    // Hands off: weave the title once per song, a little way in.
    const name = this.songName();
    if (name !== this.lastSongName) {
      this.lastSongName = name;
      this.songSeconds = 0;
    }
    this.songSeconds += dt;
    if (
      this.secondsSinceInput >= ClaudeLoomScene.HANDS_OFF_SECONDS &&
      this.songSeconds > ClaudeLoomScene.TITLE_AFTER_SECONDS &&
      this.titlePicksLeft === 0 &&
      name !== this.titleWovenFor
    ) {
      this.weaveTitle();
    }
  }

  // The pick follows the beat: picksPerBeat picks per beat, the reed landing
  // on each subdivision. Without a tempo, an own steady clock stands in.
  updatePick(dt: number): void {
    const bpm = app.analyzer.hasTempo ? app.analyzer.bpm : ClaudeLoomScene.FALLBACK_BPM;
    let picksPerBeat = this.picksPerBeatChoices[this.picksPerBeatChoice];
    while (picksPerBeat > 1 && (bpm / ClaudeLoomScene.SECONDS_PER_MINUTE) * picksPerBeat > ClaudeLoomScene.MOST_PICKS_PER_SECOND)
      picksPerBeat = int(picksPerBeat / 2);

    let beatPhase: number;
    if (app.analyzer.hasTempo) {
      beatPhase = app.analyzer.beatPhase;
    } else {
      this.ownBeatPhase = (this.ownBeatPhase + (dt * ClaudeLoomScene.FALLBACK_BPM) / ClaudeLoomScene.SECONDS_PER_MINUTE) % 1;
      beatPhase = this.ownBeatPhase;
    }
    const previous = this.pickPhase;
    this.pickPhase = (beatPhase * picksPerBeat) % 1;
    // Wrapped past 1: the reed has landed. A large backwards jump with no
    // wrap (a tempo correction) is not a pick.
    const wrapped = this.pickPhase < previous && previous - this.pickPhase > 0.5;
    if (wrapped) this.beatIn();
    this.lastBeatPhase = beatPhase;
  }

  updateMotion(dt: number): void {
    this.clothShown = lerp(this.clothShown, this.picksWoven, ease(ClaudeLoomScene.CLOTH_FLOW_EASE));
    // Hands off, the camera cranes slowly to the director's shot. Any input
    // stops it where it is: the knobs stay wherever the glide left them.
    if (this.secondsSinceInput >= ClaudeLoomScene.HANDS_OFF_SECONDS) {
      const glide = ease(ClaudeLoomScene.SHOT_GLIDE);
      this.cameraAngle.set(lerp(this.cameraAngle.value, this.shots[this.shot][0], glide));
      this.cameraHeight.set(lerp(this.cameraHeight.value, this.shots[this.shot][1], glide));
    }
    this.wind = lerp(this.wind, this.windTarget, ease(0.04));
    this.loosenHeld = lerp(this.loosenHeld, this.loosenTarget, ease(0.1));
    this.sheenHeld = lerp(this.sheenHeld, this.sheenTarget, ease(0.1));
    this.kickLean *= decay(0.9);
    this.beatInFlash *= decay(0.88);
    this.shuttleGlow *= decay(0.95);
    this.hatsSparkle *= decay(0.9);
    for (let i = 0; i < ClaudeLoomScene.RIPPLE_SLOTS; i++) this.rippleAge[i] += dt;

    const pluckKeep = decay(ClaudeLoomScene.PLUCK_DECAY);
    const lowest = ClaudeLoomScene.SLOWEST_STRING_HZ * TWO_PI;
    const highest = ClaudeLoomScene.FASTEST_STRING_HZ * TWO_PI;
    const dye = this.dyes[this.dyeIndex];
    const colourFollow = ease(0.05);
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      this.pluck[j] *= pluckKeep;
      this.stringPhase[j] += lerp(lowest, highest, j / (ClaudeLoomScene.WARP_COUNT - 1)) * dt;
      const c = dye.warp[int(j / ClaudeLoomScene.WARP_STRIPE_WIDTH) % dye.warp.length];
      this.warpRed[j] = lerp(this.warpRed[j], app.g.red(c), colourFollow);
      this.warpGreen[j] = lerp(this.warpGreen[j], app.g.green(c), colourFollow);
      this.warpBlue[j] = lerp(this.warpBlue[j], app.g.blue(c), colourFollow);
    }

    for (let i = 0; i < ClaudeLoomScene.DUST_COUNT; i++) {
      this.dustY[i] -= ClaudeLoomScene.DUST_RISE * dt;
      this.dustX[i] += this.wind * ClaudeLoomScene.DUST_WIND_DRIFT * dt;
      if (this.dustY[i] < ClaudeLoomScene.DUST_TOP) this.dustY[i] = 0;
      if (this.dustX[i] > ClaudeLoomScene.DUST_SPREAD_X) this.dustX[i] -= 2 * ClaudeLoomScene.DUST_SPREAD_X;
      if (this.dustX[i] < -ClaudeLoomScene.DUST_SPREAD_X) this.dustX[i] += 2 * ClaudeLoomScene.DUST_SPREAD_X;
    }
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  // Screen-space sky behind everything: dark above, the dye's warm horizon
  // below, and a lamp glowing off to one side.
  drawSky(pg: PGraphics): void {
    const dye = this.dyes[this.dyeIndex];
    pg.background(dye.sky);
    pg.hint(DISABLE_DEPTH_TEST);
    pg.noStroke();
    pg.beginShape(QUADS);
    pg.fill(dye.sky);
    pg.vertex(0, 0);
    pg.vertex(pg.width, 0);
    pg.fill(dye.horizon);
    pg.vertex(pg.width, pg.height * 0.62);
    pg.vertex(0, pg.height * 0.62);
    pg.vertex(0, pg.height * 0.62);
    pg.vertex(pg.width, pg.height * 0.62);
    pg.fill(dye.sky);
    pg.vertex(pg.width, pg.height);
    pg.vertex(0, pg.height);
    pg.endShape();

    pg.blendMode(ADD);
    const lampSize = pg.height * (1.1 + 0.25 * app.analyzer.bass);
    pg.tint(app.g.red(dye.lamp), app.g.green(dye.lamp), app.g.blue(dye.lamp), 70 + 40 * this.loudness);
    pg.image(this.glow, pg.width * 0.8 - lampSize / 2, pg.height * 0.16 - lampSize / 2, lampSize, lampSize);
    pg.noTint();
    pg.blendMode(BLEND);
    pg.hint(ENABLE_DEPTH_TEST);
  }

  // Height of the cloth at a point: a slow swell that grows with the bass,
  // a sideways roll in the wind, and the kicks' ripples running away.
  clothHeight(x: number, distance: number): number {
    const calm = constrain(distance / ClaudeLoomScene.FELL_CALM_LENGTH, 0, 1);
    const swell =
      this.billow.value *
      (ClaudeLoomScene.BILLOW_BASE + ClaudeLoomScene.BILLOW_BASS * app.analyzer.bass) *
      sin(distance * ClaudeLoomScene.BILLOW_WAVELENGTH - this.clothTime * ClaudeLoomScene.BILLOW_SPEED);
    const roll =
      this.wind *
      x *
      ClaudeLoomScene.WIND_ROLL *
      sin(distance * ClaudeLoomScene.BILLOW_WAVELENGTH * 0.5 - this.clothTime * ClaudeLoomScene.BILLOW_SPEED * 0.7);
    let ripples = 0;
    for (let i = 0; i < ClaudeLoomScene.RIPPLE_SLOTS; i++) {
      if (this.rippleStrength[i] <= 0) continue;
      const front = this.rippleAge[i] * ClaudeLoomScene.RIPPLE_SPEED;
      const off = (distance - front) / ClaudeLoomScene.RIPPLE_WIDTH;
      ripples += this.rippleStrength[i] * exp(-this.rippleAge[i] * ClaudeLoomScene.RIPPLE_FADE) * exp(-off * off);
    }
    return calm * (swell + roll) - ripples * ClaudeLoomScene.RIPPLE_HEIGHT * calm;
  }

  rippleLight(distance: number): number {
    let light = 0;
    for (let i = 0; i < ClaudeLoomScene.RIPPLE_SLOTS; i++) {
      if (this.rippleStrength[i] <= 0) continue;
      const off = (distance - this.rippleAge[i] * ClaudeLoomScene.RIPPLE_SPEED) / ClaudeLoomScene.RIPPLE_WIDTH;
      light += this.rippleStrength[i] * exp(-this.rippleAge[i] * ClaudeLoomScene.RIPPLE_FADE) * exp(-off * off);
    }
    return light;
  }

  drawCloth(pg: PGraphics): void {
    for (let i = 0; i <= ClaudeLoomScene.MESH_ROWS; i++) {
      const t = i / ClaudeLoomScene.MESH_ROWS;
      this.meshDistance[i] = ClaudeLoomScene.CLOTH_LENGTH * pow(t, ClaudeLoomScene.MESH_NEAR_DENSITY);
      for (let k = 0; k <= ClaudeLoomScene.MESH_COLUMNS; k++) {
        const x = -ClaudeLoomScene.CLOTH_WIDTH / 2 + (ClaudeLoomScene.CLOTH_WIDTH * k) / ClaudeLoomScene.MESH_COLUMNS;
        this.meshY[i][k] = this.clothHeight(x, this.meshDistance[i]);
      }
    }
    // v counts picks; keep it small so float precision holds for long shows.
    const base = floor(this.clothShown / ClaudeLoomScene.CLOTH_ROWS) * ClaudeLoomScene.CLOTH_ROWS;
    const sheenLevel = this.sheen.value + this.sheenHeld;
    pg.noStroke();
    pg.textureMode(NORMAL);
    pg.textureWrap(REPEAT);
    for (let i = 0; i < ClaudeLoomScene.MESH_ROWS; i++) {
      pg.beginShape(QUAD_STRIP);
      pg.texture(this.cloth);
      for (let k = 0; k <= ClaudeLoomScene.MESH_COLUMNS; k++) {
        const x = -ClaudeLoomScene.CLOTH_WIDTH / 2 + (ClaudeLoomScene.CLOTH_WIDTH * k) / ClaudeLoomScene.MESH_COLUMNS;
        const u = k / ClaudeLoomScene.MESH_COLUMNS;
        for (let edge = 0; edge < 2; edge++) {
          const row = i + edge;
          const d = this.meshDistance[row];
          const v = (this.clothShown - base - d / ClaudeLoomScene.PICK_DEPTH) / ClaudeLoomScene.CLOTH_ROWS;
          const t = d / ClaudeLoomScene.CLOTH_LENGTH;
          let fog = 1 - constrain((t - ClaudeLoomScene.FOG_START) / (1 - ClaudeLoomScene.FOG_START), 0, 1);
          fog *= fog;
          const slope =
            row < ClaudeLoomScene.MESH_ROWS ? (this.meshY[row + 1][k] - this.meshY[row][k]) / max(1, this.meshDistance[row + 1] - d) : 0;
          const light =
            ClaudeLoomScene.CLOTH_BASE_LIGHT * (1 - slope * ClaudeLoomScene.SLOPE_SHADING) +
            ClaudeLoomScene.SHEEN_LIGHT * sheenLevel * pow(max(0, sin(d * 0.004 - this.clothTime * 0.5 + x * 0.0015)), 6) +
            60 * this.rippleLight(d) +
            50 * this.beatInFlash * max(0, 1 - d / ClaudeLoomScene.FELL_CALM_LENGTH);
          // Fade by transparency, so the far cloth melts into the sky
          // instead of ending as a black edge.
          pg.tint(constrain(light, 0, 255), 255 * fog);
          pg.vertex(x, this.meshY[row][k], -d, u, v);
        }
      }
      pg.endShape();
    }
    pg.noTint();
    pg.textureWrap(CLAMP);
  }

  shedOpen(): number {
    if (this.pickPhase < ClaudeLoomScene.SHED_OPEN_END) {
      const s = this.pickPhase / ClaudeLoomScene.SHED_OPEN_END;
      return s * s * (3 - 2 * s);
    }
    if (this.pickPhase < ClaudeLoomScene.BEAT_IN_START) return 1;
    return 1 - (this.pickPhase - ClaudeLoomScene.BEAT_IN_START) / (1 - ClaudeLoomScene.BEAT_IN_START);
  }

  // Reed position as a share of the warp length: back at rest, then a hard
  // swing onto the fell that lands exactly on the subdivision.
  reedAt(): number {
    const rest = ClaudeLoomScene.REED_REST_AT;
    if (this.pickPhase < ClaudeLoomScene.REED_BACK_END) return rest * (this.pickPhase / ClaudeLoomScene.REED_BACK_END);
    if (this.pickPhase < ClaudeLoomScene.BEAT_IN_START) return rest;
    const swing = (this.pickPhase - ClaudeLoomScene.BEAT_IN_START) / (1 - ClaudeLoomScene.BEAT_IN_START);
    return rest * (1 - swing * swing);
  }

  heddleShape(s: number): number {
    return s < ClaudeLoomScene.HEDDLE_AT ? s / ClaudeLoomScene.HEDDLE_AT : (1 - s) / (1 - ClaudeLoomScene.HEDDLE_AT);
  }

  warpX(j: number): number {
    return -ClaudeLoomScene.CLOTH_WIDTH / 2 + ((j + 0.5) * ClaudeLoomScene.CLOTH_WIDTH) / ClaudeLoomScene.WARP_COUNT;
  }

  // The warp: strings from the fell toward you, split into the shed, each
  // swinging with its band.
  drawWarp(pg: PGraphics): void {
    const opening = this.shedOpen();
    const loose = this.looseness.value * (1 + 2 * this.loosenHeld);
    const sag = 10 * this.loosenHeld;
    pg.strokeWeight(1.3);
    pg.noFill();
    pg.beginShape(LINES);
    for (let j = 0; j < ClaudeLoomScene.WARP_COUNT; j++) {
      const b = this.bandOf(j);
      const energy = app.analyzer.spectrum[b] + this.pluck[j];
      const swing = energy * ClaudeLoomScene.VIBRATION_GAIN * loose * sin(this.stringPhase[j]);
      const shedLift = this.lift[j] ? -ClaudeLoomScene.SHED_HEIGHT : ClaudeLoomScene.SHED_HEIGHT * ClaudeLoomScene.LOWERED_SHARE;
      const glowUp = constrain(energy * 1.6, 0, 1.4) + (this.lift[j] ? 0.25 : 0);
      const r = min(255, this.warpRed[j] * (1.2 + glowUp * 1.4) + 40 * glowUp);
      const g = min(255, this.warpGreen[j] * (1.2 + glowUp * 1.4) + 30 * glowUp);
      const bl = min(255, this.warpBlue[j] * (1.2 + glowUp * 1.4) + 24 * glowUp);
      const alpha = 90 + 120 * constrain(glowUp, 0, 1);
      const x = this.warpX(j);
      let prevY = 0;
      let prevZ = 0;
      for (let s = 1; s <= ClaudeLoomScene.WARP_SEGMENTS; s++) {
        const along = s / ClaudeLoomScene.WARP_SEGMENTS;
        const y = shedLift * opening * this.heddleShape(along) + swing * sin(PI * along) + sag * sin(PI * along);
        const z = along * ClaudeLoomScene.WARP_LENGTH;
        pg.stroke(r, g, bl, alpha);
        pg.vertex(x, prevY, prevZ);
        pg.vertex(x, y, z);
        prevY = y;
        prevZ = z;
      }
    }
    pg.endShape();
  }

  // Height of the shed's middle at a point along the warp: where the shuttle flies.
  shedMiddle(along: number): number {
    return (
      0.5 *
      (-ClaudeLoomScene.SHED_HEIGHT + ClaudeLoomScene.SHED_HEIGHT * ClaudeLoomScene.LOWERED_SHARE) *
      this.shedOpen() *
      this.heddleShape(along)
    );
  }

  drawReedAndShuttle(pg: PGraphics, yaw: number): void {
    const dye = this.dyes[this.dyeIndex];
    const reedZ = this.reedAt() * ClaudeLoomScene.WARP_LENGTH;
    const halfWide = ClaudeLoomScene.CLOTH_WIDTH / 2 + 30;
    const flash = this.beatInFlash;

    // Reed: a bar across the warp, quiet until it beats the pick in.
    pg.strokeWeight(2 + 2 * flash);
    pg.stroke(lerp(130, 255, flash), lerp(100, 220, flash), lerp(80, 170, flash), 90 + 150 * flash);
    pg.line(-halfWide, -ClaudeLoomScene.SHED_HEIGHT * 0.9, reedZ, halfWide, -ClaudeLoomScene.SHED_HEIGHT * 0.9, reedZ);

    // Shuttle: left to right on even picks, back on odd ones.
    let flight = constrain(
      (this.pickPhase - ClaudeLoomScene.SHUTTLE_START) / (ClaudeLoomScene.SHUTTLE_END - ClaudeLoomScene.SHUTTLE_START),
      0,
      1,
    );
    flight = flight * flight * (3 - 2 * flight);
    const leftToRight = this.picksWoven % 2 === 0;
    const startX = (leftToRight ? -1 : 1) * (ClaudeLoomScene.CLOTH_WIDTH / 2 + ClaudeLoomScene.SHUTTLE_OVERSHOOT);
    const shuttleX = lerp(startX, -startX, flight);
    const shuttleZ = ClaudeLoomScene.REED_REST_AT * ClaudeLoomScene.WARP_LENGTH + ClaudeLoomScene.SHUTTLE_BEHIND_REED;
    const shuttleY = this.shedMiddle(shuttleZ / ClaudeLoomScene.WARP_LENGTH);

    // The weft it pays out lies just in front of the reed, then rides it in.
    const weftZ = max(0, reedZ - 6);
    const edge = constrain(startX, -ClaudeLoomScene.CLOTH_WIDTH / 2, ClaudeLoomScene.CLOTH_WIDTH / 2);
    const laidTo = constrain(shuttleX, -ClaudeLoomScene.CLOTH_WIDTH / 2, ClaudeLoomScene.CLOTH_WIDTH / 2);
    if (this.pickPhase > ClaudeLoomScene.SHUTTLE_START) {
      pg.strokeWeight(2.2);
      pg.stroke(app.g.red(this.pickWeft), app.g.green(this.pickWeft), app.g.blue(this.pickWeft), 240);
      pg.line(
        edge,
        this.shedMiddle(weftZ / ClaudeLoomScene.WARP_LENGTH),
        weftZ,
        laidTo,
        this.shedMiddle(weftZ / ClaudeLoomScene.WARP_LENGTH),
        weftZ,
      );
    }

    const flying = this.pickPhase > ClaudeLoomScene.SHUTTLE_START && this.pickPhase < ClaudeLoomScene.SHUTTLE_END + 0.05;
    if (flying || this.shuttleGlow > 0.05) {
      pg.pushMatrix();
      pg.translate(shuttleX, shuttleY, shuttleZ);
      pg.noStroke();
      pg.fill(120, 78, 48);
      pg.box(46, 9, 14);
      pg.rotateY(yaw); // face the camera
      pg.hint(DISABLE_DEPTH_MASK);
      pg.blendMode(ADD);
      const size = 220 + 200 * this.shuttleGlow + 80 * this.sheenHeld;
      pg.tint(app.g.red(this.pickWeft), app.g.green(this.pickWeft), app.g.blue(this.pickWeft), 200);
      pg.image(this.glow, -size / 2, -size / 2, size, size);
      pg.noTint();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.popMatrix();
    }

    // A warm line of light along the fell when the reed lands.
    if (flash > 0.02) {
      pg.strokeWeight(4);
      pg.stroke(app.g.red(dye.lamp), app.g.green(dye.lamp), app.g.blue(dye.lamp), 200 * flash);
      pg.line(-ClaudeLoomScene.CLOTH_WIDTH / 2, -1, 0, ClaudeLoomScene.CLOTH_WIDTH / 2, -1, 0);
    }
  }

  drawDust(pg: PGraphics): void {
    const dye = this.dyes[this.dyeIndex];
    pg.hint(DISABLE_DEPTH_MASK);
    pg.blendMode(ADD);
    pg.strokeWeight(2.4);
    pg.beginShape(POINTS);
    const lr = app.g.red(dye.lamp);
    const lg = app.g.green(dye.lamp);
    const lb = app.g.blue(dye.lamp);
    for (let i = 0; i < ClaudeLoomScene.DUST_COUNT; i++) {
      const twinkle = 0.35 + 0.35 * sin(this.dustTwinkle[i] + this.clothTime * 1.7) + this.hatsSparkle * (i % 3 === 0 ? 0.8 : 0.2);
      pg.stroke(lr, lg, lb, 120 * constrain(twinkle, 0, 1.2));
      pg.vertex(this.dustX[i], this.dustY[i], this.dustZ[i]);
    }
    pg.endShape();
    pg.blendMode(BLEND);
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  getParams(): SceneParam[] {
    return this.params;
  }

  hudBadgeLines(): string[] {
    if (sceneSeconds() > this.badgeUntil || this.badgeText.length === 0) return null;
    return [this.badgeText];
  }

  getCodeLines(): string[] {
    return [
      '=== Claude Loom ===',
      '',
      'weave: ' + this.weaveNames[this.weave] + '   dye: ' + this.dyes[this.dyeIndex].name,
      'picks woven: ' + this.picksWoven + '   picks per beat: ' + this.picksPerBeatChoices[this.picksPerBeatChoice],
      '',
      'warp j vibrates with band(j) = j * bands / ' + ClaudeLoomScene.WARP_COUNT,
      'lift[j] = loud(band) ? weft floats : weave(j, row)',
      'loud(b) = spectrum[b] > average[b] * ' + nf(ClaudeLoomScene.LOUD_RATIO_JACQUARD, 1, 2),
      'weft colour = loudest instrument, brightness = loudness',
      'reed lands on each beat subdivision; the cloth keeps the song',
      'picture: ' +
        (this.pictures.size() > 0 ? this.pictures.get(this.pictureIndex).name : 'none') +
        ' (' +
        this.pictureStyleNames[this.pictureStyle] +
        ')' +
        (this.pictureRowsLeft > 0 ? '  rows left ' + this.pictureRowsLeft : '') +
        '   own pictures: ' +
        this.pictures.folder(),
      'camera shot ' +
        (this.shot + 1) +
        ' of ' +
        this.shots.length +
        (this.secondsSinceInput >= ClaudeLoomScene.HANDS_OFF_SECONDS ? ' (director)' : ' (yours)'),
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Wind across the loom'),
      new ControllerLayout('LStick ↕', 'Cloth billow'),
      new ControllerLayout('RStick', 'Camera angle and height'),
      new ControllerLayout('LT', 'Loosen the warp (strings swing more)'),
      new ControllerLayout('RT', 'Sheen'),
      new ControllerLayout('A', 'Throw the shuttle: pluck all, weave gold'),
      new ControllerLayout('B', 'Next weave'),
      new ControllerLayout('X', 'Next dye'),
      new ControllerLayout('Y', 'Weave the song title'),
      new ControllerLayout('D-pad ↑', 'Weave the next picture'),
      new ControllerLayout('D-pad ↓', 'Picture style'),
      new ControllerLayout('D-pad ↔', 'Dye'),
      new ControllerLayout('L3', 'Reset camera'),
      new ControllerLayout('R3', 'Picks per beat'),
    ];
  }
}

export class Dye {
  name!: string;
  sky = 0;
  horizon = 0;
  lamp = 0;
  quietWeft = 0;
  titleWeft = 0;
  warp!: Int32Array;
  weft!: Int32Array;
  constructor(
    name: string,
    sky: number,
    horizon: number,
    lamp: number,
    warp: Int32Array,
    weft: Int32Array,
    quietWeft: number,
    titleWeft: number,
  ) {
    this.name = name;
    this.sky = sky;
    this.horizon = horizon;
    this.lamp = lamp;
    this.warp = warp;
    this.weft = weft;
    this.quietWeft = quietWeft;
    this.titleWeft = titleWeft;
  }
}
