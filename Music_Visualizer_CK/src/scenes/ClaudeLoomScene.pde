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

class ClaudeLoomScene implements IScene {

  // ── Loom size (world units) ───────────────────────────────────────────────
  static final int   WARP_COUNT         = 144;    // threads across: three per spectrum band
  static final int   CLOTH_ROWS         = 360;    // woven picks kept visible
  static final int   CELL_PX            = 4;      // texture pixels per thread crossing
  static final float CLOTH_WIDTH        = 1200;
  static final float PICK_DEPTH         = 9;      // cloth length one pick adds
  static final float CLOTH_LENGTH       = CLOTH_ROWS * PICK_DEPTH;
  static final float WARP_LENGTH        = 640;    // fell line to warp beam, toward the viewer
  static final float HEDDLE_AT          = 0.45;   // share of the warp where the heddles lift threads
  static final float SHED_HEIGHT        = 48;     // how far a lifted thread rises at the heddles
  static final float LOWERED_SHARE      = 0.55;   // lowered threads sink this share of SHED_HEIGHT
  static final float REED_REST_AT       = 0.24;   // reed rest position, share of the warp length
  static final float SHUTTLE_BEHIND_REED = 26;    // the shuttle runs just behind the reed
  static final float SHUTTLE_OVERSHOOT  = 80;     // it flies this far past each edge
  static final int   WARP_SEGMENTS      = 12;
  static final int   MESH_COLUMNS       = 16;
  static final int   MESH_ROWS          = 56;
  static final float MESH_NEAR_DENSITY  = 1.8;    // > 1 packs mesh rows near the fell, where ripples are

  // ── One pick, as shares of its time (0 = last beat-in, 1 = next) ──────────
  static final float SHED_OPEN_END   = 0.18;
  static final float SHUTTLE_START   = 0.12;
  static final float SHUTTLE_END     = 0.70;
  static final float BEAT_IN_START   = 0.80;
  static final float REED_BACK_END   = 0.14;
  static final float FALLBACK_BPM    = 96;     // when the beat clock has no tempo yet
  static final float MOST_PICKS_PER_SECOND = 6; // faster reads as a blur: halve picks per beat
  static final float SECONDS_PER_MINUTE = 60;

  // ── Music ─────────────────────────────────────────────────────────────────
  static final float BAND_AVERAGE_FOLLOW = 0.015; // ease() rate of each band's running average
  static final float LOUD_RATIO_JACQUARD = 1.12;  // band this far over its average floats the weft
  static final float LOUD_FLOOR          = 0.035; // ...and at least this loud
  static final float QUIET_LANE_LEVEL    = 0.08;  // no lane above this: weft takes the quiet colour
  static final float LOUDNESS_FULL       = 0.55;  // analyzer.master that counts as full brightness
  static final float DARKEST_WEFT        = 0.38;  // weft brightness in silence
  static final float LOUDNESS_FOLLOW     = 0.05;
  static final float VIBRATION_GAIN      = 26;    // world units of string swing per unit band energy
  static final float PLUCK_DECAY         = 0.94;  // per 60 fps frame
  static final float SLOWEST_STRING_HZ   = 2.2;   // visual swing rate of the lowest band
  static final float FASTEST_STRING_HZ   = 7.5;   // and the highest

  // ── Cloth motion and light ────────────────────────────────────────────────
  static final float CLOTH_FLOW_EASE   = 0.22;  // ease() rate of the take-up after each pick
  static final float BILLOW_BASE       = 7;    // world units of slow swell
  static final float BILLOW_BASS       = 24;    // extra swell at full bass
  static final float BILLOW_WAVELENGTH = 0.0034; // radians per world unit along the cloth
  static final float BILLOW_SPEED      = 1.1;   // radians per second
  static final float FELL_CALM_LENGTH  = 160;   // swell fades in over this distance from the fell
  static final float WIND_ROLL         = 0.06;  // sideways tilt per unit of wind, per world unit across
  static final int   RIPPLE_SLOTS      = 6;
  static final float RIPPLE_SPEED      = 900;   // world units per second along the cloth
  static final float RIPPLE_HEIGHT     = 34;
  static final float RIPPLE_WIDTH      = 110;
  static final float RIPPLE_FADE       = 1.1;   // per second, exponential
  static final float FOG_START         = 0.3;   // share of the cloth length where it starts to fade
  static final float SLOPE_SHADING     = 2.6;   // how much a slope facing away darkens the cloth
  static final float CLOTH_BASE_LIGHT  = 220;   // tint when nothing glows, leaves headroom for sheen
  static final float SHEEN_LIGHT       = 40;

  // ── Camera ────────────────────────────────────────────────────────────────
  static final float CAMERA_DISTANCE   = 1500;
  static final float CAMERA_TARGET_Z   = -470;  // the fell sits in the lower third, the loom below it in frame
  static final float LOWEST_PITCH      = 0.20;  // radians above the cloth
  static final float HIGHEST_PITCH     = 0.95;
  static final float FIELD_OF_VIEW     = PI / 3.0;
  static final float NEAR_CLIP         = 5;
  static final float FAR_CLIP          = 9000;
  static final float KICK_PUSH         = 26;    // camera leans in on a kick
  static final float IDLE_SWAY         = 0.05;  // radians of slow yaw drift when left alone
  static final float IDLE_SWAY_SPEED   = 0.045;
  static final int   BEATS_PER_SHOT    = 32;    // hands off: a new camera shot this often
  static final int   SHOT_OFFSET_BEATS = 16;    // half a phrase after the weave changes
  static final float SHOT_GLIDE        = 0.006; // ease() rate toward the next shot: a slow crane move

  // ── Dust motes in the lamp light ──────────────────────────────────────────
  static final int   DUST_COUNT        = 240;
  static final float DUST_SPREAD_X     = 1100;
  static final float DUST_TOP          = -520;
  static final float DUST_NEAR_Z       = 420;
  static final float DUST_FAR_Z        = -2600;
  static final float DUST_RISE         = 6;     // world units per second
  static final float DUST_WIND_DRIFT   = 70;

  // ── Input and the hands-off show ──────────────────────────────────────────
  static final float STICK_DEADZONE    = 0.12;
  static final float KNOB_STICK_RATE   = 0.45;  // share of a knob's range per second at full stick
  static final float HANDS_OFF_SECONDS = 12;
  static final int   BEATS_PER_WEAVE_CHANGE = 32;
  static final int   BEATS_PER_DYE_CHANGE   = 64;
  static final float TITLE_AFTER_SECONDS    = 20; // hands off, weave the title this far into a song
  static final float BADGE_SECONDS     = 4;

  // ── Woven title ───────────────────────────────────────────────────────────
  static final int   CELL_SUPERSAMPLE  = 8;     // letter-buffer pixels per cell side: cells average a block
  static final int   TITLE_HEIGHT_CELLS = 12;   // glyph height in picks
  static final int   LETTER_BUFFER_H   = TITLE_HEIGHT_CELLS * CELL_SUPERSAMPLE;
  static final int   LETTER_BUFFER_W   = 2400;
  static final float LETTER_FILL       = 0.92;  // text size as a share of the buffer height
  static final float CELL_INK_NEEDED   = 0.42;  // share of a cell's block that must be ink
  static final float MOST_SQUEEZE      = 1.15;  // letters may narrow this much to fit, no more
  static final int   TITLE_MARGIN_CELLS = 6;    // plain warp left at each edge
  static final int   TITLE_PICKS_PER_ROW = 2;   // seen at a grazing angle: weave each row twice
  static final int   TITLE_GAP_PICKS   = 3;     // plain picks before and after
  static final int   TITLE_MOST_CHARS  = 28;

  // ── Woven pictures (ClaudeLoomPictures.pde) ───────────────────────────────
  static final int   PICTURE_COLUMNS    = 104;  // threads a picture spans; the rest is music cloth
  static final int   PICTURE_MOST_ROWS  = 140;
  static final int   PICTURE_GAP_PICKS  = 4;    // music picks before and after
  static final float INK_INSIDE         = 0.5;  // a crossing at least this inked is part of the picture
  static final float COLOURFUL          = 70;   // saturation (0..255) above which a part counts as coloured
  static final float BROCADE_LIFT       = 1.35; // coloured brocade threads shine a little brighter than the art
  static final float NEUTRAL_MUSIC_SHARE = 0.5; // own style: how much of the song's colour tints neutral parts
  static final int   SPARSE_TIE         = 6;    // song-filled: around the picture the warp is tied down every 6th
  static final int   BEATS_PER_PICTURE  = 128;  // hands off: weave a picture this often
  static final int   PICTURE_BEAT_OFFSET = 16;  // the first comes soon after hands-off starts
  static final int PICTURE_OWN = 0, PICTURE_DAMASK = 1, PICTURE_SONG_FILLED = 2, PICTURE_BROCADE = 3, PICTURE_TONAL = 4;
  final String[] pictureStyleNames = { "own style", "damask", "song-filled", "brocade", "tonal" };

  // ── Weaves ────────────────────────────────────────────────────────────────
  static final int WEAVE_JACQUARD = 0, WEAVE_PLAIN = 1, WEAVE_TWILL = 2,
                   WEAVE_SATIN = 3, WEAVE_HERRINGBONE = 4, WEAVE_DIAMOND = 5;
  final String[] weaveNames = { "Jacquard (the music picks)", "Plain", "Twill", "Satin", "Herringbone", "Diamond twill" };
  static final int TWILL_REPEAT = 4, SATIN_REPEAT = 5, SATIN_STEP = 2, HERRINGBONE_BLOCK = 8, DIAMOND_BLOCK = 16;

  // ── Dyes: warp stripe colours, one weft colour per instrument lane ───────
  class Dye {
    String name;
    int sky, horizon, lamp, quietWeft, titleWeft;
    int[] warp;
    int[] weft;   // kick, bass line, snare, hats, vocals
    Dye(String name, int sky, int horizon, int lamp, int[] warp, int[] weft, int quietWeft, int titleWeft) {
      this.name = name; this.sky = sky; this.horizon = horizon; this.lamp = lamp;
      this.warp = warp; this.weft = weft; this.quietWeft = quietWeft; this.titleWeft = titleWeft;
    }
  }
  static final int LANE_KICK = 0, LANE_BASS = 1, LANE_SNARE = 2, LANE_HATS = 3, LANE_VOCALS = 4, LANE_COUNT = 5;
  static final int WARP_STRIPE_WIDTH = 6;      // threads per warp stripe
  Dye[] dyes;

  // ── Knobs (controller, keyboard and web all drive these) ─────────────────
  SceneParam imprint     = new SceneParam("imprint", "Music imprint", 0, 1, 0.55);
  SceneParam billow      = new SceneParam("billow", "Cloth billow", 0, 2, 0.8);
  SceneParam looseness   = new SceneParam("loose", "Warp looseness", 0.2, 2.5, 1);
  SceneParam cameraHeight = new SceneParam("height", "Camera height", 0, 1, 0.55);
  SceneParam cameraAngle = new SceneParam("angle", "Camera angle", -1.45, 1.45, -0.28);
  SceneParam sheen       = new SceneParam("sheen", "Sheen", 0, 1.5, 0.6);
  SceneParam[] params    = { imprint, billow, looseness, cameraHeight, cameraAngle, sheen };

  // Camera shots for the hands-off show, as { angle, height } knob values.
  // The low side sweep came from the user pivoting the camera on the first
  // screen check (2026-12-19): from the side the cloth reads as a ribbon of
  // the song's history. Overhead shows the woven picture flat.
  final float[][] shots = {
    { -0.28, 0.55 },   // three-quarter, the opening shot
    {  1.15, 0.22 },   // low side sweep, the cloth crossing the screen
    {  0.10, 0.97 },   // overhead: the tapestry flat, like a printout
    { -1.10, 0.30 },   // the other side, low
    {  0.45, 0.62 }    // high three-quarter from the right
  };
  int shot = 0;

  // ── State ─────────────────────────────────────────────────────────────────
  PImage cloth;                       // ring buffer of woven picks
  float[] shadeWarpOnTop = new float[CELL_PX * CELL_PX];   // thread-shaped light inside one crossing
  float[] shadeWeftOnTop = new float[CELL_PX * CELL_PX];
  float[] yarnVariation  = new float[WARP_COUNT];
  PImage glow;                        // soft round light, drawn additively
  PGraphics letterBuffer;
  PFont letterFont;

  long  picksWoven = 0;               // picks beaten in since the loom was built
  float clothShown = 0;               // how far the cloth has flowed (eases after picksWoven)
  boolean[] lift = new boolean[WARP_COUNT];  // the shed for the pick in progress: true = warp on top
  float pickPhase = 0;                // 0..1 through the current pick
  float lastBeatPhase = 0;
  float ownBeatPhase = 0;             // used when the beat clock has no tempo
  int   picksPerBeatChoice = 1;
  final int[] picksPerBeatChoices = { 1, 2, 4 };
  int   weave = WEAVE_JACQUARD;
  int   dyeIndex = 0;
  int   pickWeft;                     // colour the shuttle carries now
  float loudness = 0;
  boolean accentPick = false;         // A was pressed: this pick glows gold

  float[] bandAverage = new float[0];
  float[] stringPhase = new float[WARP_COUNT];
  float[] pluck       = new float[WARP_COUNT];
  float[] warpRed = new float[WARP_COUNT], warpGreen = new float[WARP_COUNT], warpBlue = new float[WARP_COUNT];

  float[] rippleAge = new float[RIPPLE_SLOTS];
  float[] rippleStrength = new float[RIPPLE_SLOTS];
  int nextRipple = 0;

  float[] dustX = new float[DUST_COUNT], dustY = new float[DUST_COUNT], dustZ = new float[DUST_COUNT];
  float[] dustTwinkle = new float[DUST_COUNT];
  float hatsSparkle = 0;

  float[][] meshY = new float[MESH_ROWS + 1][MESH_COLUMNS + 1];
  float[] meshDistance = new float[MESH_ROWS + 1];

  float wind = 0, windTarget = 0;
  float loosenHeld = 0, loosenTarget = 0;
  float sheenHeld = 0, sheenTarget = 0;
  float kickLean = 0, beatInFlash = 0, shuttleGlow = 0;
  float secondsSinceInput = HANDS_OFF_SECONDS;
  int   beatsCounted = 0;
  float clothTime = 0;

  LoomPictures pictures = new LoomPictures();
  int pictureIndex = 0, pictureStyle = PICTURE_OWN;
  float[][] pictureInk;
  int[][] pictureColour;
  int pictureRows = 0, pictureRowsLeft = 0;
  int pictureFirstColumn = (WARP_COUNT - PICTURE_COLUMNS) / 2;
  int[] cellWeft = new int[WARP_COUNT];   // a crossing's own weft colour (brocade), 0 = the pick's

  // Title: rows of the glyph bitmap still to weave, top row first.
  boolean[][] titleCells;
  int titlePicksLeft = 0;
  boolean titleWaiting = false;   // asked for mid-picture: woven once the picture is finished
  String titleWovenFor = "";
  float songSeconds = 0;
  String lastSongName = "";

  String badgeText = "";
  float badgeUntil = 0;

  ClaudeLoomScene() {
    dyes = new Dye[] {
      new Dye("Claude",
        color(16, 12, 11), color(46, 30, 24), color(255, 178, 120),
        new int[] { color(58, 47, 41), color(70, 56, 48), color(46, 38, 34), color(84, 64, 52) },
        new int[] { color(217, 119, 87), color(170, 78, 56), color(242, 228, 208), color(230, 184, 112), color(205, 146, 150) },
        color(96, 74, 62), color(255, 236, 205)),
      new Dye("Indigo",
        color(4, 7, 18), color(18, 30, 58), color(150, 190, 255),
        new int[] { color(26, 34, 70), color(34, 46, 92), color(20, 26, 52), color(44, 58, 110) },
        new int[] { color(236, 240, 255), color(90, 150, 230), color(250, 214, 120), color(120, 220, 230), color(235, 130, 120) },
        color(58, 72, 120), color(255, 246, 220)),
      new Dye("Saffron and plum",
        color(14, 5, 13), color(48, 16, 36), color(255, 170, 80),
        new int[] { color(64, 22, 52), color(84, 30, 66), color(48, 16, 40), color(100, 40, 70) },
        new int[] { color(250, 168, 40), color(200, 60, 110), color(255, 226, 170), color(255, 120, 70), color(240, 150, 200) },
        color(110, 52, 80), color(255, 230, 150)),
      new Dye("Neon jacquard",
        color(2, 2, 6), color(14, 10, 30), color(160, 120, 255),
        new int[] { color(22, 22, 34), color(28, 26, 44), color(18, 18, 28), color(34, 30, 54) },
        new int[] { color(255, 60, 170), color(80, 120, 255), color(240, 255, 255), color(70, 255, 210), color(255, 220, 60) },
        color(60, 56, 96), color(255, 255, 255)),
      new Dye("Moss and ochre",
        color(6, 10, 7), color(24, 36, 24), color(230, 210, 140),
        new int[] { color(40, 52, 36), color(52, 66, 44), color(32, 42, 30), color(62, 72, 46) },
        new int[] { color(214, 160, 60), color(120, 150, 70), color(236, 230, 200), color(190, 210, 120), color(200, 120, 80) },
        color(76, 90, 60), color(250, 240, 200))
    };
    for (int j = 0; j < WARP_COUNT; j++) {
      yarnVariation[j] = random(0.9, 1.06);
      stringPhase[j] = random(TWO_PI);
    }
    buildCellShading();
    scatterDust();
    pickWeft = dyes[0].quietWeft;
  }

  // ── Setup ─────────────────────────────────────────────────────────────────

  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) { ensureResources(); }

  // The camera knobs follow the shot director when hands off; the global
  // knob autopilot must not pull them somewhere else at the same time.
  { cameraAngle.drifts = false; cameraHeight.drifts = false; }

  void ensureResources() {
    if (cloth != null) return;
    cloth = createImage(WARP_COUNT * CELL_PX, CLOTH_ROWS * CELL_PX, RGB);
    cloth.loadPixels();
    // Start on a dark twill so the cloth is there from the first frame; the
    // song replaces it pick by pick.
    for (int row = 0; row < CLOTH_ROWS; row++) {
      for (int j = 0; j < WARP_COUNT; j++) lift[j] = twill(j, row);
      writeRow(row, dyes[dyeIndex].quietWeft, 0.5, false);
    }
    cloth.updatePixels();
    picksWoven = CLOTH_ROWS;
    clothShown = picksWoven;
    glow = makeGlow(64);
    pictures.load();
    letterBuffer = createGraphics(LETTER_BUFFER_W, LETTER_BUFFER_H, JAVA2D);
    letterFont = createFont("SansSerif.bold", LETTER_BUFFER_H * LETTER_FILL, true);
    chooseShed();
  }

  // A crossing is a thread lying over another: bright along its middle,
  // darker at its edges, like the rounded yarn it is.
  void buildCellShading() {
    for (int py = 0; py < CELL_PX; py++) {
      for (int px = 0; px < CELL_PX; px++) {
        float across = abs((px + 0.5) / CELL_PX - 0.5) * 2;   // 0 middle, 1 edge
        float along  = abs((py + 0.5) / CELL_PX - 0.5) * 2;
        shadeWarpOnTop[py * CELL_PX + px] = 1.05 - 0.45 * across * across;
        shadeWeftOnTop[py * CELL_PX + px] = 1.05 - 0.45 * along * along;
      }
    }
  }

  PImage makeGlow(int size) {
    PImage img = createImage(size, size, ARGB);
    img.loadPixels();
    for (int y = 0; y < size; y++) {
      for (int x = 0; x < size; x++) {
        float d = dist(x + 0.5, y + 0.5, size / 2.0, size / 2.0) / (size / 2.0);
        float a = constrain(1 - d, 0, 1);
        img.pixels[y * size + x] = color(255, 255, 255, 255 * a * a * a);
      }
    }
    img.updatePixels();
    return img;
  }

  void scatterDust() {
    for (int i = 0; i < DUST_COUNT; i++) {
      dustX[i] = random(-DUST_SPREAD_X, DUST_SPREAD_X);
      dustY[i] = random(DUST_TOP, 0);
      dustZ[i] = random(DUST_FAR_Z, DUST_NEAR_Z);
      dustTwinkle[i] = random(TWO_PI);
    }
  }

  // ── Weaves: is the warp on top at thread j, pick row? ───────────────────

  boolean twill(int j, long row) { return (j + row) % TWILL_REPEAT < TWILL_REPEAT / 2; }

  boolean structureSaysWarpOnTop(int j, long row) {
    switch (weave) {
      case WEAVE_PLAIN:  return (j + row) % 2 == 0;
      case WEAVE_SATIN:  return (j * SATIN_STEP + row) % SATIN_REPEAT != 0;
      case WEAVE_HERRINGBONE: {
        boolean flipped = (j / HERRINGBONE_BLOCK) % 2 == 1;
        long diagonal = flipped ? (j - row) : (j + row);
        return Math.floorMod(diagonal, (long) TWILL_REPEAT) < TWILL_REPEAT / 2;
      }
      case WEAVE_DIAMOND: {
        int half = DIAMOND_BLOCK / 2;
        long fromCentre = abs(j % DIAMOND_BLOCK - half) + abs((int) (row % DIAMOND_BLOCK) - half);
        return fromCentre % TWILL_REPEAT < TWILL_REPEAT / 2;
      }
      default: return twill(j, row);
    }
  }

  int bandOf(int j) {
    int bands = analyzer.spectrum.length;
    return min(bands - 1, j * bands / WARP_COUNT);
  }

  // How far band b is over its own running average (1 = at average).
  float loudRatio(int b) {
    if (b >= bandAverage.length) return 1;
    return analyzer.spectrum[b] / max(bandAverage[b], 1e-3);
  }

  // The shed for the next pick. Loud bands float the weft over the warp:
  // in Jacquard weave always, otherwise as much as the imprint knob says.
  void chooseShed() {
    long row = picksWoven;
    java.util.Arrays.fill(cellWeft, 0);
    if (titlePicksLeft > 0) { titleShed(); return; }
    float loudNeeded = weave == WEAVE_JACQUARD
      ? LOUD_RATIO_JACQUARD
      : LOUD_RATIO_JACQUARD + (1 - imprint.value) * 2.5;
    boolean imprintOn = weave == WEAVE_JACQUARD || imprint.value > 0.02;
    for (int j = 0; j < WARP_COUNT; j++) {
      int b = bandOf(j);
      boolean loud = imprintOn && analyzer.spectrum[b] > LOUD_FLOOR && loudRatio(b) > loudNeeded;
      lift[j] = loud ? false : structureSaysWarpOnTop(j, row);
    }
    pickWeft = weftForMusic();
    if (pictureRowsLeft > 0) applyPicture(row);
  }

  // ── Woven pictures ────────────────────────────────────────────────────────

  void weavePicture() {
    ensureResources();
    if (pictures.size() == 0) return;
    LoomPicture pic = pictures.get(pictureIndex);
    float cellWidthPerDepth = (CLOTH_WIDTH / WARP_COUNT) / PICK_DEPTH;
    pictureInk = pictures.inkGrid(pic, PICTURE_COLUMNS, cellWidthPerDepth, PICTURE_MOST_ROWS);
    pictureColour = pic.colourCache;
    pictureRows = pictureInk.length;
    pictureRowsLeft = pictureRows + 2 * PICTURE_GAP_PICKS;
    showBadge("weaving: " + pic.name + " (" + pictureStyleNames[pictureStyle] + ")");
  }

  void changePicture(int step) {
    if (pictures.size() == 0) return;
    pictureIndex = Math.floorMod(pictureIndex + step, pictures.size());
    weavePicture();
  }

  void changePictureStyle(int step) {
    pictureStyle = Math.floorMod(pictureStyle + step, pictureStyleNames.length);
    if (pictureRowsLeft > 0) showBadge("picture style: " + pictureStyleNames[pictureStyle]);
    else weavePicture();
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
  void applyPicture(long row) {
    int total = pictureRows + 2 * PICTURE_GAP_PICKS;
    int r = total - pictureRowsLeft - PICTURE_GAP_PICKS;
    if (r < 0 || r >= pictureRows) return;   // the plain picks around it keep the music
    Dye dye = dyes[dyeIndex];
    for (int c = 0; c < PICTURE_COLUMNS; c++) {
      int j = pictureFirstColumn + c;
      float ink = pictureInk[r][c];
      boolean inside = ink > INK_INSIDE;
      int satinStep = (int) ((j * SATIN_STEP + row) % SATIN_REPEAT);
      boolean warpFace = satinStep != 0;   // warp shows on 4 of 5 crossings
      switch (pictureStyle) {
        case PICTURE_OWN: {
          int art = pictureColour[r][c];
          if (!inside) lift[j] = warpFace;
          else if (saturation(art) > COLOURFUL) {
            lift[j] = false;
            cellWeft[j] = color(min(255, red(art) * BROCADE_LIFT), min(255, green(art) * BROCADE_LIFT), min(255, blue(art) * BROCADE_LIFT));
          } else {
            // Neutral parts (the emblem's grey points): weft-faced in a silver
            // half the art's own colour, half the song's, so they stay light
            // in quiet passages and still shift with the music.
            lift[j] = !warpFace;
            cellWeft[j] = lerpColor(art, pickWeft, NEUTRAL_MUSIC_SHARE);
          }
          break;
        }
        case PICTURE_DAMASK:
          lift[j] = inside ? warpFace : !warpFace;
          break;
        case PICTURE_SONG_FILLED:
          if (!inside) lift[j] = (j + row) % SPARSE_TIE != 0;
          break;
        case PICTURE_BROCADE:
          if (inside) { lift[j] = false; cellWeft[j] = dye.titleWeft; }
          break;
        default: {   // tonal
          int weftShows = 1 + round(ink * 3);
          lift[j] = satinStep >= weftShows;
        }
      }
    }
  }

  // The loudest instrument lane colours the weft; silence takes the quiet colour.
  int weftForMusic() {
    Dye dye = dyes[dyeIndex];
    if (accentPick) return dye.titleWeft;
    float[] levels = {
      analyzer.kick.level, analyzer.bassLine.level, analyzer.snare.level,
      analyzer.hats.level, analyzer.vocals.level };
    int loudest = -1;
    float best = QUIET_LANE_LEVEL;
    for (int lane = 0; lane < LANE_COUNT; lane++) {
      if (levels[lane] > best) { best = levels[lane]; loudest = lane; }
    }
    return loudest < 0 ? dye.quietWeft : dye.weft[loudest];
  }

  // ── Woven title ───────────────────────────────────────────────────────────

  String songName() {
    // Woven words are part of the picture, so a screenshot cannot hide them
    // with a HUD flag alone (hudAllowed, SpeedTestMode.pde). titleWords()
    // falls back to its fixed word when there is no song name.
    if (!hudAllowed()) return "";
    String name = nowPlaying == null ? null : nowPlaying.shownTitle();
    if (name == null || name.trim().isEmpty()) name = config.SONG_NAME;
    if (name == null) return "";
    return name;
  }

  String titleWords() {
    String name = songName();
    if (name.startsWith("Live Audio") || name.startsWith("No audio")) name = "";
    // File names carry tags like "[playlist]" or "(official video)": drop them.
    String words = name.replaceFirst("(?i)\\.(mp3|wav|flac|ogg|m4a|aiff?)$", "")
      .replaceAll("\\[[^\\]]*\\]|\\([^)]*\\)|\\{[^}]*\\}", " ")
      .toUpperCase(java.util.Locale.ROOT).replaceAll("[^A-Z0-9 &]", " ").replaceAll(" +", " ").trim();
    if (words.isEmpty()) words = "CLAUDE";
    // Long names: keep whole words only (weaveTitle drops more if they still do not fit).
    while (words.length() > TITLE_MOST_CHARS && words.lastIndexOf(' ') > 0) words = words.substring(0, words.lastIndexOf(' '));
    return words.length() > TITLE_MOST_CHARS ? words.substring(0, TITLE_MOST_CHARS) : words;
  }

  // Draw the words large, then read them back as a grid of cells, each the
  // average of its block (a single pixel per cell shredded thin strokes):
  // a punched card for the next few picks. Whole words that do not fit are
  // dropped rather than squeezed into an unreadable smear.
  void weaveTitle() {
    // A banner across a half-woven picture cuts it in two: wait for the picture.
    if (pictureRowsLeft > 0) {
      titleWaiting = true;
      showBadge("title next, after the picture");
      return;
    }
    titleWaiting = false;
    ensureResources();
    String words = titleWords();
    letterBuffer.beginDraw();
    letterBuffer.textFont(letterFont);
    int usable = WARP_COUNT - 2 * TITLE_MARGIN_CELLS;
    float widestPx = usable * CELL_SUPERSAMPLE * MOST_SQUEEZE;
    while (letterBuffer.textWidth(words) > widestPx && words.lastIndexOf(' ') > 0) {
      words = words.substring(0, words.lastIndexOf(' '));
    }
    letterBuffer.background(0);
    letterBuffer.fill(255);
    letterBuffer.noStroke();
    letterBuffer.textAlign(LEFT, CENTER);
    letterBuffer.text(words, 0, LETTER_BUFFER_H / 2.0 - LETTER_BUFFER_H * 0.06);
    float textWide = min(LETTER_BUFFER_W, letterBuffer.textWidth(words));
    letterBuffer.endDraw();
    letterBuffer.loadPixels();

    float cellPxWide = max(CELL_SUPERSAMPLE, textWide / usable);
    int cellsWide = min(usable, ceil(textWide / cellPxWide));
    int firstCell = (WARP_COUNT - cellsWide) / 2;
    titleCells = new boolean[TITLE_HEIGHT_CELLS][WARP_COUNT];
    for (int r = 0; r < TITLE_HEIGHT_CELLS; r++) {
      int y0 = r * CELL_SUPERSAMPLE;
      for (int c = 0; c < cellsWide; c++) {
        int x0 = (int) (c * cellPxWide), x1 = min(LETTER_BUFFER_W, (int) ((c + 1) * cellPxWide));
        float ink = 0;
        int count = 0;
        for (int y = y0; y < y0 + CELL_SUPERSAMPLE; y++) {
          for (int x = x0; x < x1; x++) {
            ink += (letterBuffer.pixels[y * LETTER_BUFFER_W + x] & 0xFF) / 255.0;
            count++;
          }
        }
        titleCells[r][firstCell + c] = count > 0 && ink / count > CELL_INK_NEEDED;
      }
    }
    titlePicksLeft = TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW + 2 * TITLE_GAP_PICKS;
    titleWovenFor = songName();
    showBadge("weaving: " + words);
  }

  // The cloth flows away from you, so the picks woven first end up farthest:
  // weave the glyphs' top row first and the words read upright.
  void titleShed() {
    int total = TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW + 2 * TITLE_GAP_PICKS;
    int done = total - titlePicksLeft;
    int glyphPick = done - TITLE_GAP_PICKS;
    boolean inGlyph = glyphPick >= 0 && glyphPick < TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW;
    int glyphRow = inGlyph ? glyphPick / TITLE_PICKS_PER_ROW : -1;
    for (int j = 0; j < WARP_COUNT; j++) {
      lift[j] = !(inGlyph && titleCells[glyphRow][j]);
    }
    pickWeft = dyes[dyeIndex].titleWeft;
  }

  // ── Weaving one pick into the texture ─────────────────────────────────────

  void writeRow(long pick, int weftColour, float weftBrightness, boolean upload) {
    int rowTop = (int) (pick % CLOTH_ROWS) * CELL_PX;
    int rowWidth = WARP_COUNT * CELL_PX;
    Dye dye = dyes[dyeIndex];
    float wr = red(weftColour) * weftBrightness, wg = green(weftColour) * weftBrightness, wb = blue(weftColour) * weftBrightness;
    for (int j = 0; j < WARP_COUNT; j++) {
      int warpColour = dye.warp[(j / WARP_STRIPE_WIDTH) % dye.warp.length];
      float yarn = yarnVariation[j];
      boolean warpOnTop = lift[j];
      int ownWeft = cellWeft[j];   // brocade: its own colour, at full strength
      float r = warpOnTop ? red(warpColour) * yarn : (ownWeft != 0 ? red(ownWeft) : wr);
      float g = warpOnTop ? green(warpColour) * yarn : (ownWeft != 0 ? green(ownWeft) : wg);
      float b = warpOnTop ? blue(warpColour) * yarn : (ownWeft != 0 ? blue(ownWeft) : wb);
      float[] shade = warpOnTop ? shadeWarpOnTop : shadeWeftOnTop;
      for (int py = 0; py < CELL_PX; py++) {
        int rowStart = (rowTop + py) * rowWidth + j * CELL_PX;
        for (int px = 0; px < CELL_PX; px++) {
          float s = shade[py * CELL_PX + px];
          cloth.pixels[rowStart + px] = color(min(255, r * s), min(255, g * s), min(255, b * s));
        }
      }
    }
    // Whole-image upload: Processing's partial updatePixels(x, y, w, h) on a
    // texture overran its own buffer (ArrayIndexOutOfBounds at w * h). The
    // full image is ~3 MB, a few times a second.
    if (upload) cloth.updatePixels();
  }

  // The reed has beaten the weft in: it becomes cloth.
  void beatIn() {
    float brightness = titlePicksLeft > 0 || accentPick ? 1 : lerp(DARKEST_WEFT, 1, loudness);
    writeRow(picksWoven, pickWeft, brightness, true);
    picksWoven++;
    beatInFlash = 1;
    accentPick = false;
    if (titlePicksLeft > 0) titlePicksLeft--;
    else if (pictureRowsLeft > 0) pictureRowsLeft--;   // a picture asked for mid-title waits its turn
    if (pictureRowsLeft == 0 && titleWaiting) weaveTitle();
    chooseShed();
  }

  // ── Input ─────────────────────────────────────────────────────────────────

  float stickAxis(float raw, float span) {
    float v = constrain(map(raw, 0, span, -1, 1), -1, 1);
    return abs(v) < STICK_DEADZONE ? 0 : v;
  }

  void nudgeKnob(SceneParam knob, float stick) {
    if (stick != 0) knob.nudgeNorm(stick * KNOB_STICK_RATE * frameClock.frameSeconds);
  }

  void applyController(Controller c) {
    float lx = stickAxis(c.lx, width), ly = stickAxis(c.ly, height);
    float rx = stickAxis(c.rx, width), ry = stickAxis(c.ry, height);
    boolean globalChord = c.lbButton;   // LB+X / LB+Y belong to global effects
    boolean touched = lx != 0 || ly != 0 || rx != 0 || ry != 0 || c.lt > STICK_DEADZONE || c.rt > STICK_DEADZONE
      || c.aJustPressed || c.bJustPressed || (!globalChord && (c.xJustPressed || c.yJustPressed))
      || c.leftStickClickJustPressed || c.rightStickClickJustPressed
      || c.dpadUpJustPressed || c.dpadDownJustPressed || c.dpadLeftJustPressed || c.dpadRightJustPressed;
    if (touched) secondsSinceInput = 0;

    windTarget = lx;
    nudgeKnob(billow, -ly);
    nudgeKnob(cameraAngle, rx);
    nudgeKnob(cameraHeight, -ry);
    loosenTarget = c.lt;
    sheenTarget = c.rt;

    if (c.aJustPressed) throwShuttle();
    if (c.bJustPressed) changeWeave(+1);
    if (!globalChord && c.xJustPressed) changeDye(+1);
    if (!globalChord && c.yJustPressed) weaveTitle();
    if (c.leftStickClickJustPressed) resetCamera();
    if (c.rightStickClickJustPressed) changePicksPerBeat(+1);
    if (c.dpadUpJustPressed) changePicture(+1);
    if (c.dpadDownJustPressed) changePictureStyle(+1);
    if (c.dpadRightJustPressed) changeDye(+1);
    if (c.dpadLeftJustPressed) changeDye(-1);
  }

  boolean claimsDpad() { return true; }

  final String sceneKeys = "aAeEiIfFrRuUjJkK";
  boolean claimsKey(char k) { return sceneKeys.indexOf(k) >= 0; }

  void handleKey(char k) {
    if (sceneKeys.indexOf(k) >= 0) secondsSinceInput = 0;
    if      (k == 'a' || k == 'A') throwShuttle();
    else if (k == 'e') changeWeave(+1);
    else if (k == 'E') changeWeave(-1);
    else if (k == 'r') changeDye(+1);
    else if (k == 'R') changeDye(-1);
    else if (k == 'i' || k == 'I') weaveTitle();
    else if (k == 'f') changePicksPerBeat(+1);
    else if (k == 'F') changePicksPerBeat(-1);
    else if (k == 'u' || k == 'U') resetCamera();
    else if (k == 'j') changePicture(+1);
    else if (k == 'J') changePicture(-1);
    else if (k == 'k') changePictureStyle(+1);
    else if (k == 'K') changePictureStyle(-1);
  }

  // A: every string is plucked and this pick is woven in gold.
  void throwShuttle() {
    for (int j = 0; j < WARP_COUNT; j++) pluck[j] += random(0.6, 1.2);
    accentPick = true;
    pickWeft = dyes[dyeIndex].titleWeft;
    shuttleGlow = 1;
    spawnRipple(1);
  }

  void changeWeave(int step) {
    weave = (weave + step + weaveNames.length) % weaveNames.length;
    showBadge("weave: " + weaveNames[weave]);
  }

  // A new dye only colours what is woven from now on: the cloth keeps a
  // record of every change, like a real change of yarn.
  void changeDye(int step) {
    dyeIndex = (dyeIndex + step + dyes.length) % dyes.length;
    showBadge("dye: " + dyes[dyeIndex].name);
  }

  void changePicksPerBeat(int step) {
    picksPerBeatChoice = constrain(picksPerBeatChoice + step, 0, picksPerBeatChoices.length - 1);
    showBadge(picksPerBeatChoices[picksPerBeatChoice] + " picks per beat");
  }

  void resetCamera() {
    cameraAngle.reset();
    cameraHeight.reset();
    shot = 0;
  }

  void showBadge(String text) {
    badgeText = text;
    badgeUntil = sceneSeconds() + BADGE_SECONDS;
  }

  void spawnRipple(float strength) {
    rippleAge[nextRipple] = 0;
    rippleStrength[nextRipple] = strength;
    nextRipple = (nextRipple + 1) % RIPPLE_SLOTS;
  }

  // ── The hands-off show ────────────────────────────────────────────────────

  void directShow() {
    if (secondsSinceInput < HANDS_OFF_SECONDS) return;
    beatsCounted++;
    // A picture now and then; the friend's emblem, in its own style, most often.
    if (beatsCounted % BEATS_PER_PICTURE == PICTURE_BEAT_OFFSET && titlePicksLeft == 0
        && pictureRowsLeft == 0 && pictures.size() > 0) {
      // The first is always the emblem in its own style; after that, half the time.
      boolean first = beatsCounted < BEATS_PER_PICTURE;
      boolean emblem = first || random(1) < 0.5;
      pictureIndex = emblem ? 0 : 1 + (int) random(max(1, pictures.size() - 1));
      pictureStyle = first || (emblem && random(1) < 0.6) ? PICTURE_OWN : (int) random(pictureStyleNames.length);
      weavePicture();
    }
    if (beatsCounted % BEATS_PER_SHOT == SHOT_OFFSET_BEATS) shot = (shot + 1 + (int) random(shots.length - 1)) % shots.length;
    if (beatsCounted % BEATS_PER_DYE_CHANGE == 0) {
      changeDye(1 + (int) random(dyes.length - 1));
    } else if (beatsCounted % BEATS_PER_WEAVE_CHANGE == 0) {
      // Come back to Jacquard often: it is the one the music draws itself.
      if (weave != WEAVE_JACQUARD && random(1) < 0.5) changeWeave(WEAVE_JACQUARD - weave);
      else changeWeave(1 + (int) random(weaveNames.length - 1));
    }
  }

  // ── Per frame ─────────────────────────────────────────────────────────────

  boolean rendersEveryFrame() { return true; }

  void onEnter() {
    ensureResources();
    secondsSinceInput = HANDS_OFF_SECONDS;
    beatsCounted = 0;
  }

  void onExit() {}

  void drawScene(PGraphics pg) {
    ensureResources();
    float dt = frameClock.frameSeconds;
    clothTime += dt;
    secondsSinceInput += dt;
    updateMusic(dt);
    updatePick(dt);
    updateMotion(dt);

    drawSky(pg);
    float yaw = cameraAngle.value + (secondsSinceInput >= HANDS_OFF_SECONDS ? IDLE_SWAY * sin(clothTime * IDLE_SWAY_SPEED * TWO_PI) : 0);
    float pitch = lerp(LOWEST_PITCH, HIGHEST_PITCH, cameraHeight.value);
    float distance = CAMERA_DISTANCE - kickLean * KICK_PUSH;
    float eyeX = distance * sin(yaw) * cos(pitch);
    float eyeY = -distance * sin(pitch);
    float eyeZ = CAMERA_TARGET_Z + distance * cos(yaw) * cos(pitch);
    pg.camera(eyeX, eyeY, eyeZ, 0, 0, CAMERA_TARGET_Z, 0, 1, 0);
    pg.perspective(FIELD_OF_VIEW, pg.width / (float) pg.height, NEAR_CLIP, FAR_CLIP);

    drawCloth(pg);
    drawWarp(pg);
    drawReedAndShuttle(pg, yaw);
    drawDust(pg);

    pg.camera();
    pg.perspective();
    pg.noTint();
    pg.blendMode(BLEND);
  }

  void updateMusic(float dt) {
    int bands = analyzer.spectrum.length;
    if (bandAverage.length != bands) {
      bandAverage = new float[bands];
      for (int b = 0; b < bands; b++) bandAverage[b] = analyzer.spectrum[b];
    }
    float follow = ease(BAND_AVERAGE_FOLLOW);
    for (int b = 0; b < bands; b++) bandAverage[b] = lerp(bandAverage[b], analyzer.spectrum[b], follow);
    loudness = lerp(loudness, constrain(analyzer.master / LOUDNESS_FULL, 0, 1), ease(LOUDNESS_FOLLOW));

    if (newTick()) {
      if (analyzer.kick.hit) { spawnRipple(constrain(analyzer.kick.level * 1.5, 0.4, 1)); kickLean = 1; }
      if (analyzer.snare.hit) {
        for (int j = 0; j < WARP_COUNT; j += 2) pluck[j] += 0.5 * analyzer.snare.level;
      }
      if (analyzer.hats.hit) hatsSparkle = 1;
    }
    if (beatOnce()) directShow();

    // Hands off: weave the title once per song, a little way in.
    String name = songName();
    if (!name.equals(lastSongName)) { lastSongName = name; songSeconds = 0; }
    songSeconds += dt;
    if (secondsSinceInput >= HANDS_OFF_SECONDS && songSeconds > TITLE_AFTER_SECONDS
        && titlePicksLeft == 0 && !name.equals(titleWovenFor)) {
      weaveTitle();
    }
  }

  // The pick follows the beat: picksPerBeat picks per beat, the reed landing
  // on each subdivision. Without a tempo, an own steady clock stands in.
  void updatePick(float dt) {
    float bpm = analyzer.hasTempo ? analyzer.bpm : FALLBACK_BPM;
    int picksPerBeat = picksPerBeatChoices[picksPerBeatChoice];
    while (picksPerBeat > 1 && bpm / SECONDS_PER_MINUTE * picksPerBeat > MOST_PICKS_PER_SECOND) picksPerBeat /= 2;

    float beatPhase;
    if (analyzer.hasTempo) {
      beatPhase = analyzer.beatPhase;
    } else {
      ownBeatPhase = (ownBeatPhase + dt * FALLBACK_BPM / SECONDS_PER_MINUTE) % 1;
      beatPhase = ownBeatPhase;
    }
    float previous = pickPhase;
    pickPhase = (beatPhase * picksPerBeat) % 1;
    // Wrapped past 1: the reed has landed. A large backwards jump with no
    // wrap (a tempo correction) is not a pick.
    boolean wrapped = pickPhase < previous && previous - pickPhase > 0.5;
    if (wrapped) beatIn();
    lastBeatPhase = beatPhase;
  }

  void updateMotion(float dt) {
    clothShown = lerp(clothShown, picksWoven, ease(CLOTH_FLOW_EASE));
    // Hands off, the camera cranes slowly to the director's shot. Any input
    // stops it where it is: the knobs stay wherever the glide left them.
    if (secondsSinceInput >= HANDS_OFF_SECONDS) {
      float glide = ease(SHOT_GLIDE);
      cameraAngle.set(lerp(cameraAngle.value, shots[shot][0], glide));
      cameraHeight.set(lerp(cameraHeight.value, shots[shot][1], glide));
    }
    wind = lerp(wind, windTarget, ease(0.04));
    loosenHeld = lerp(loosenHeld, loosenTarget, ease(0.1));
    sheenHeld = lerp(sheenHeld, sheenTarget, ease(0.1));
    kickLean *= decay(0.9);
    beatInFlash *= decay(0.88);
    shuttleGlow *= decay(0.95);
    hatsSparkle *= decay(0.9);
    for (int i = 0; i < RIPPLE_SLOTS; i++) rippleAge[i] += dt;

    float pluckKeep = decay(PLUCK_DECAY);
    float lowest = SLOWEST_STRING_HZ * TWO_PI, highest = FASTEST_STRING_HZ * TWO_PI;
    Dye dye = dyes[dyeIndex];
    float colourFollow = ease(0.05);
    for (int j = 0; j < WARP_COUNT; j++) {
      pluck[j] *= pluckKeep;
      stringPhase[j] += lerp(lowest, highest, j / (float) (WARP_COUNT - 1)) * dt;
      int c = dye.warp[(j / WARP_STRIPE_WIDTH) % dye.warp.length];
      warpRed[j] = lerp(warpRed[j], red(c), colourFollow);
      warpGreen[j] = lerp(warpGreen[j], green(c), colourFollow);
      warpBlue[j] = lerp(warpBlue[j], blue(c), colourFollow);
    }

    for (int i = 0; i < DUST_COUNT; i++) {
      dustY[i] -= DUST_RISE * dt;
      dustX[i] += wind * DUST_WIND_DRIFT * dt;
      if (dustY[i] < DUST_TOP) dustY[i] = 0;
      if (dustX[i] > DUST_SPREAD_X) dustX[i] -= 2 * DUST_SPREAD_X;
      if (dustX[i] < -DUST_SPREAD_X) dustX[i] += 2 * DUST_SPREAD_X;
    }
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  // Screen-space sky behind everything: dark above, the dye's warm horizon
  // below, and a lamp glowing off to one side.
  void drawSky(PGraphics pg) {
    Dye dye = dyes[dyeIndex];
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
    float lampSize = pg.height * (1.1 + 0.25 * analyzer.bass);
    pg.tint(red(dye.lamp), green(dye.lamp), blue(dye.lamp), 70 + 40 * loudness);
    pg.image(glow, pg.width * 0.8 - lampSize / 2, pg.height * 0.16 - lampSize / 2, lampSize, lampSize);
    pg.noTint();
    pg.blendMode(BLEND);
    pg.hint(ENABLE_DEPTH_TEST);
  }

  // Height of the cloth at a point: a slow swell that grows with the bass,
  // a sideways roll in the wind, and the kicks' ripples running away.
  float clothHeight(float x, float distance) {
    float calm = constrain(distance / FELL_CALM_LENGTH, 0, 1);
    float swell = billow.value * (BILLOW_BASE + BILLOW_BASS * analyzer.bass)
      * sin(distance * BILLOW_WAVELENGTH - clothTime * BILLOW_SPEED);
    float roll = wind * x * WIND_ROLL * sin(distance * BILLOW_WAVELENGTH * 0.5 - clothTime * BILLOW_SPEED * 0.7);
    float ripples = 0;
    for (int i = 0; i < RIPPLE_SLOTS; i++) {
      if (rippleStrength[i] <= 0) continue;
      float front = rippleAge[i] * RIPPLE_SPEED;
      float off = (distance - front) / RIPPLE_WIDTH;
      ripples += rippleStrength[i] * exp(-rippleAge[i] * RIPPLE_FADE) * exp(-off * off);
    }
    return calm * (swell + roll) - ripples * RIPPLE_HEIGHT * calm;
  }

  float rippleLight(float distance) {
    float light = 0;
    for (int i = 0; i < RIPPLE_SLOTS; i++) {
      if (rippleStrength[i] <= 0) continue;
      float off = (distance - rippleAge[i] * RIPPLE_SPEED) / RIPPLE_WIDTH;
      light += rippleStrength[i] * exp(-rippleAge[i] * RIPPLE_FADE) * exp(-off * off);
    }
    return light;
  }

  void drawCloth(PGraphics pg) {
    for (int i = 0; i <= MESH_ROWS; i++) {
      float t = i / (float) MESH_ROWS;
      meshDistance[i] = CLOTH_LENGTH * pow(t, MESH_NEAR_DENSITY);
      for (int k = 0; k <= MESH_COLUMNS; k++) {
        float x = -CLOTH_WIDTH / 2 + CLOTH_WIDTH * k / MESH_COLUMNS;
        meshY[i][k] = clothHeight(x, meshDistance[i]);
      }
    }
    // v counts picks; keep it small so float precision holds for long shows.
    float base = floor(clothShown / CLOTH_ROWS) * CLOTH_ROWS;
    float sheenLevel = sheen.value + sheenHeld;
    pg.noStroke();
    pg.textureMode(NORMAL);
    pg.textureWrap(REPEAT);
    for (int i = 0; i < MESH_ROWS; i++) {
      pg.beginShape(QUAD_STRIP);
      pg.texture(cloth);
      for (int k = 0; k <= MESH_COLUMNS; k++) {
        float x = -CLOTH_WIDTH / 2 + CLOTH_WIDTH * k / MESH_COLUMNS;
        float u = k / (float) MESH_COLUMNS;
        for (int edge = 0; edge < 2; edge++) {
          int row = i + edge;
          float d = meshDistance[row];
          float v = (clothShown - base - d / PICK_DEPTH) / CLOTH_ROWS;
          float t = d / CLOTH_LENGTH;
          float fog = 1 - constrain((t - FOG_START) / (1 - FOG_START), 0, 1);
          fog *= fog;
          float slope = row < MESH_ROWS ? (meshY[row + 1][k] - meshY[row][k]) / max(1, meshDistance[row + 1] - d) : 0;
          float light = CLOTH_BASE_LIGHT * (1 - slope * SLOPE_SHADING)
            + SHEEN_LIGHT * sheenLevel * pow(max(0, sin(d * 0.004 - clothTime * 0.5 + x * 0.0015)), 6)
            + 60 * rippleLight(d) + 50 * beatInFlash * max(0, 1 - d / FELL_CALM_LENGTH);
          // Fade by transparency, so the far cloth melts into the sky
          // instead of ending as a black edge.
          pg.tint(constrain(light, 0, 255), 255 * fog);
          pg.vertex(x, meshY[row][k], -d, u, v);
        }
      }
      pg.endShape();
    }
    pg.noTint();
    pg.textureWrap(CLAMP);
  }

  float shedOpen() {
    if (pickPhase < SHED_OPEN_END) {
      float s = pickPhase / SHED_OPEN_END;
      return s * s * (3 - 2 * s);
    }
    if (pickPhase < BEAT_IN_START) return 1;
    return 1 - (pickPhase - BEAT_IN_START) / (1 - BEAT_IN_START);
  }

  // Reed position as a share of the warp length: back at rest, then a hard
  // swing onto the fell that lands exactly on the subdivision.
  float reedAt() {
    float rest = REED_REST_AT;
    if (pickPhase < REED_BACK_END) return rest * (pickPhase / REED_BACK_END);
    if (pickPhase < BEAT_IN_START) return rest;
    float swing = (pickPhase - BEAT_IN_START) / (1 - BEAT_IN_START);
    return rest * (1 - swing * swing);
  }

  float heddleShape(float s) {
    return s < HEDDLE_AT ? s / HEDDLE_AT : (1 - s) / (1 - HEDDLE_AT);
  }

  float warpX(int j) { return -CLOTH_WIDTH / 2 + (j + 0.5) * CLOTH_WIDTH / WARP_COUNT; }

  // The warp: strings from the fell toward you, split into the shed, each
  // swinging with its band.
  void drawWarp(PGraphics pg) {
    float opening = shedOpen();
    float loose = looseness.value * (1 + 2 * loosenHeld);
    float sag = 10 * loosenHeld;
    pg.strokeWeight(1.3);
    pg.noFill();
    pg.beginShape(LINES);
    for (int j = 0; j < WARP_COUNT; j++) {
      int b = bandOf(j);
      float energy = analyzer.spectrum[b] + pluck[j];
      float swing = energy * VIBRATION_GAIN * loose * sin(stringPhase[j]);
      float shedLift = lift[j] ? -SHED_HEIGHT : SHED_HEIGHT * LOWERED_SHARE;
      float glowUp = constrain(energy * 1.6, 0, 1.4) + (lift[j] ? 0.25 : 0);
      float r = min(255, warpRed[j] * (1.2 + glowUp * 1.4) + 40 * glowUp);
      float g = min(255, warpGreen[j] * (1.2 + glowUp * 1.4) + 30 * glowUp);
      float bl = min(255, warpBlue[j] * (1.2 + glowUp * 1.4) + 24 * glowUp);
      float alpha = 90 + 120 * constrain(glowUp, 0, 1);
      float x = warpX(j);
      float prevY = 0, prevZ = 0;
      for (int s = 1; s <= WARP_SEGMENTS; s++) {
        float along = s / (float) WARP_SEGMENTS;
        float y = shedLift * opening * heddleShape(along) + swing * sin(PI * along) + sag * sin(PI * along);
        float z = along * WARP_LENGTH;
        pg.stroke(r, g, bl, alpha);
        pg.vertex(x, prevY, prevZ);
        pg.vertex(x, y, z);
        prevY = y; prevZ = z;
      }
    }
    pg.endShape();
  }

  // Height of the shed's middle at a point along the warp: where the shuttle flies.
  float shedMiddle(float along) {
    return 0.5 * (-SHED_HEIGHT + SHED_HEIGHT * LOWERED_SHARE) * shedOpen() * heddleShape(along);
  }

  void drawReedAndShuttle(PGraphics pg, float yaw) {
    Dye dye = dyes[dyeIndex];
    float reedZ = reedAt() * WARP_LENGTH;
    float halfWide = CLOTH_WIDTH / 2 + 30;
    float flash = beatInFlash;

    // Reed: a bar across the warp, quiet until it beats the pick in.
    pg.strokeWeight(2 + 2 * flash);
    pg.stroke(lerp(130, 255, flash), lerp(100, 220, flash), lerp(80, 170, flash), 90 + 150 * flash);
    pg.line(-halfWide, -SHED_HEIGHT * 0.9, reedZ, halfWide, -SHED_HEIGHT * 0.9, reedZ);

    // Shuttle: left to right on even picks, back on odd ones.
    float flight = constrain((pickPhase - SHUTTLE_START) / (SHUTTLE_END - SHUTTLE_START), 0, 1);
    flight = flight * flight * (3 - 2 * flight);
    boolean leftToRight = picksWoven % 2 == 0;
    float startX = (leftToRight ? -1 : 1) * (CLOTH_WIDTH / 2 + SHUTTLE_OVERSHOOT);
    float shuttleX = lerp(startX, -startX, flight);
    float shuttleZ = REED_REST_AT * WARP_LENGTH + SHUTTLE_BEHIND_REED;
    float shuttleY = shedMiddle(shuttleZ / WARP_LENGTH);

    // The weft it pays out lies just in front of the reed, then rides it in.
    float weftZ = max(0, reedZ - 6);
    float edge = constrain(startX, -CLOTH_WIDTH / 2, CLOTH_WIDTH / 2);
    float laidTo = constrain(shuttleX, -CLOTH_WIDTH / 2, CLOTH_WIDTH / 2);
    if (pickPhase > SHUTTLE_START) {
      pg.strokeWeight(2.2);
      pg.stroke(red(pickWeft), green(pickWeft), blue(pickWeft), 240);
      pg.line(edge, shedMiddle(weftZ / WARP_LENGTH), weftZ, laidTo, shedMiddle(weftZ / WARP_LENGTH), weftZ);
    }

    boolean flying = pickPhase > SHUTTLE_START && pickPhase < SHUTTLE_END + 0.05;
    if (flying || shuttleGlow > 0.05) {
      pg.pushMatrix();
      pg.translate(shuttleX, shuttleY, shuttleZ);
      pg.noStroke();
      pg.fill(120, 78, 48);
      pg.box(46, 9, 14);
      pg.rotateY(yaw);   // face the camera
      pg.hint(DISABLE_DEPTH_MASK);
      pg.blendMode(ADD);
      float size = 220 + 200 * shuttleGlow + 80 * sheenHeld;
      pg.tint(red(pickWeft), green(pickWeft), blue(pickWeft), 200);
      pg.image(glow, -size / 2, -size / 2, size, size);
      pg.noTint();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.popMatrix();
    }

    // A warm line of light along the fell when the reed lands.
    if (flash > 0.02) {
      pg.strokeWeight(4);
      pg.stroke(red(dye.lamp), green(dye.lamp), blue(dye.lamp), 200 * flash);
      pg.line(-CLOTH_WIDTH / 2, -1, 0, CLOTH_WIDTH / 2, -1, 0);
    }
  }

  void drawDust(PGraphics pg) {
    Dye dye = dyes[dyeIndex];
    pg.hint(DISABLE_DEPTH_MASK);
    pg.blendMode(ADD);
    pg.strokeWeight(2.4);
    pg.beginShape(POINTS);
    float lr = red(dye.lamp), lg = green(dye.lamp), lb = blue(dye.lamp);
    for (int i = 0; i < DUST_COUNT; i++) {
      float twinkle = 0.35 + 0.35 * sin(dustTwinkle[i] + clothTime * 1.7) + hatsSparkle * (i % 3 == 0 ? 0.8 : 0.2);
      pg.stroke(lr, lg, lb, 120 * constrain(twinkle, 0, 1.2));
      pg.vertex(dustX[i], dustY[i], dustZ[i]);
    }
    pg.endShape();
    pg.blendMode(BLEND);
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  SceneParam[] getParams() { return params; }

  String[] hudBadgeLines() {
    if (sceneSeconds() > badgeUntil || badgeText.isEmpty()) return null;
    return new String[] { badgeText };
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Claude Loom ===",
      "",
      "weave: " + weaveNames[weave] + "   dye: " + dyes[dyeIndex].name,
      "picks woven: " + picksWoven + "   picks per beat: " + picksPerBeatChoices[picksPerBeatChoice],
      "",
      "warp j vibrates with band(j) = j * bands / " + WARP_COUNT,
      "lift[j] = loud(band) ? weft floats : weave(j, row)",
      "loud(b) = spectrum[b] > average[b] * " + nf(LOUD_RATIO_JACQUARD, 1, 2),
      "weft colour = loudest instrument, brightness = loudness",
      "reed lands on each beat subdivision; the cloth keeps the song",
      "picture: " + (pictures.size() > 0 ? pictures.get(pictureIndex).name : "none") + " (" + pictureStyleNames[pictureStyle] + ")"
        + (pictureRowsLeft > 0 ? "  rows left " + pictureRowsLeft : "") + "   own pictures: " + pictures.folder(),
      "camera shot " + (shot + 1) + " of " + shots.length + (secondsSinceInput >= HANDS_OFF_SECONDS ? " (director)" : " (yours)")
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick ↔", "Wind across the loom"),
      new ControllerLayout("LStick ↕", "Cloth billow"),
      new ControllerLayout("RStick", "Camera angle and height"),
      new ControllerLayout("LT", "Loosen the warp (strings swing more)"),
      new ControllerLayout("RT", "Sheen"),
      new ControllerLayout("A", "Throw the shuttle: pluck all, weave gold"),
      new ControllerLayout("B", "Next weave"),
      new ControllerLayout("X", "Next dye"),
      new ControllerLayout("Y", "Weave the song title"),
      new ControllerLayout("D-pad ↑", "Weave the next picture"),
      new ControllerLayout("D-pad ↓", "Picture style"),
      new ControllerLayout("D-pad ↔", "Dye"),
      new ControllerLayout("L3", "Reset camera"),
      new ControllerLayout("R3", "Picks per beat")
    };
  }
}
