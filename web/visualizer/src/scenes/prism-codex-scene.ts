import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, decay, ease, frameClock, newTick, sceneSeconds, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { ShaderCanvas } from '../core/shader-canvas';
import {
  ARGB,
  BACKSPACE,
  CORNER,
  ENTER,
  ESC,
  HALF_PI,
  HSB,
  PGraphics,
  PI,
  PImage,
  PShader,
  RETURN,
  RGB,
  TAB,
  TWO_PI,
  abs,
  atan2,
  ceil,
  constrain,
  cos,
  dist,
  exp,
  int,
  lerp,
  loadShader,
  map,
  max,
  min,
  nf,
  radians,
  round,
  sin,
  sq,
  str,
} from '../processing/index';
import { StringBuilder, parseReal, splitText } from '../processing/java';

// Prism Codex scene - audio-reactive lattice intended to feel pleasing to both
// humans and machines. Switch to it with the '7' key.

export class PrismCodexScene extends IScene {
  spin = 0.0;
  beatGlow = 0.0;
  beatFlash = 0.0; // sharp fast-decay flash for beams + center
  bassPulse = 0.0; // smoothed bass for radius breathing
  spinKick = 0.0; // brief spin boost on beat
  ringDirSign = 1.0; // flips on hard beats for direction reversal
  hueShift = 0.0; // walks over time + on high energy
  triggerHue = 0.0; // LT contribution
  triggerDensity = 0.0; // RT contribution → cross-link beams
  burstPhase = 0.0; // radial burst expansion (0..1)
  beatCounter = 0;
  latticeDrift = 0.0;
  spinSpeed = 0.0025; // controllable (default matches original)
  driftSpeed = 0.35; // controllable latticeDrift increment

  // Pre-allocated node buffers - reused every frame to avoid per-frame array allocation
  nodeX: Float32Array[] = [new Float32Array(6), new Float32Array(10), new Float32Array(14)];
  nodeY: Float32Array[] = [new Float32Array(6), new Float32Array(10), new Float32Array(14)];

  // ── Letters (asked 2026-12-19: the lattice was hard to read). Every
  // LETTER_EVERY_BEATS beats all 30 nodes glide off their rings into one
  // letter, hold it for LETTER_HOLD_BEATS, then glide back into orbit. While a
  // letter shows, the ring beams fade and beams trace the letter's strokes.
  // X advances the figure. Y spells the current title.
  // Two looks take turns, letter by letter: all 30 nodes make a big letter,
  // or (the user's picture) the outer ring keeps orbiting and frames a letter
  // made by the 16 inner nodes, sized so its corners stay inside the circle.
  static readonly LETTER_EVERY_BEATS = 16;
  static readonly LETTER_HOLD_BEATS = 8;
  static readonly LETTER_GLIDE = 0.06; // ease() rate in and out
  static readonly LETTER_HEIGHT = 0.62; // of the smaller screen side

  static readonly NODE_TOTAL = 6 + 10 + 14;
  static readonly INNER_NODES = 6 + 10;
  // Letter height = this x the outer ring radius: its corners (half-diagonal
  // 0.6 x height for a 4:6 letter) then sit at about 0.8 of the radius.
  static readonly FRAMED_LETTER_TO_RADIUS = 1.3;
  letterFramed = false; // this letter: inside the outer ring (else all nodes);
  // flips before each letter, so the framed look comes first
  letterPointCount = PrismCodexScene.NODE_TOTAL;
  outerRadius = 0;
  // Strokes on a 4 wide x 6 tall grid, y down; "|" starts a new stroke.
  readonly LETTER_STROKES: string[] = [
    '0,6 2,0 4,6|1,3 3,3',
    '0,6 0,0 3,0 4,1 4,2 3,3 0,3|3,3 4,4 4,5 3,6 0,6',
    '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5',
    '0,0 0,6 3,6 4,5 4,1 3,0 0,0',
    '4,0 0,0 0,6 4,6|0,3 3,3',
    '4,0 0,0 0,6|0,3 3,3',
    '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3 2,3',
    '0,0 0,6|4,0 4,6|0,3 4,3',
    '1,0 3,0|2,0 2,6|1,6 3,6',
    '1,0 4,0|3,0 3,5 2,6 1,6 0,5',
    '0,0 0,6|4,0 0,4|1,3 4,6',
    '0,0 0,6 4,6',
    '0,6 0,0 2,3 4,0 4,6',
    '0,6 0,0 4,6 4,0',
    '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0',
    '0,6 0,0 3,0 4,1 4,2 3,3 0,3',
    '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2,4 4,6',
    '0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6',
    '4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5',
    '0,0 4,0|2,0 2,6',
    '0,0 0,5 1,6 3,6 4,5 4,0',
    '0,0 2,6 4,0',
    '0,0 1,6 2,3 3,6 4,0',
    '0,0 4,6|4,0 0,6',
    '0,0 2,3 4,0|2,3 2,6',
    '0,0 4,0 0,6 4,6',
  ];
  // A
  // B
  // C
  // D
  // E
  // F
  // G
  // H
  // I
  // J
  // K
  // L
  // M
  // N
  // O
  // P
  // Q
  // R
  // S
  // T
  // U
  // V
  // W
  // X
  // Y
  // Z
  // Shapes (asked 2026-12-19, with constellations): strokes like the letters,
  // any grid; fitted into the same 4:6 box so they frame the same way.
  readonly SHAPE_NAMES: string[] = ['Heart', 'Star', 'Infinity', 'Note', 'Lightning', 'Star of David', 'Pi', 'Sine', 'Spiral'];
  readonly SHAPE_STROKES: string[] = [
    '3,6 0.6,3.4 0,2 0.3,0.8 1.2,0.1 2.2,0.2 3,1.2 3.8,0.2 4.8,0.1 5.7,0.8 6,2 5.4,3.4 3,6',
    '3,0 4.88,5.79 -0.04,2.21 6.04,2.21 1.12,5.79 3,0',
    '6,3 5.70,4.25 4.87,4.56 3.67,3.69 2.33,2.31 1.13,1.44 0.30,1.75 0,3 0.30,4.25 1.13,4.56 2.33,3.69 3.67,2.31 4.87,1.44 5.70,1.75 6,3',
    '1.8,6 0.6,6 0,5.3 0.4,4.6 1.6,4.6 2.2,5.3 1.8,6|2.2,5.3 2.2,0 4,1.4 4,2.6',
    '3.6,0 1,3.4 2.6,3.4 1.6,6 5,2.3 3.3,2.3 4.6,0 3.6,0',
    '3,0 5.60,4.50 0.40,4.50 3,0|3,6 0.40,1.50 5.60,1.50 3,6',
    '0,2 0.6,1 5,1|1.6,1 1.6,4.2 1,5|3.7,1 3.7,4.4 4.3,5 5,4.4',
    '0,2 0.5,1 1,0.3 1.5,0 2,0.3 2.5,1 3,2 3.5,3 4,3.7 4.5,4 5,3.7 5.5,3 6,2',
    '3,3 3.5,3 3.5,2.5 2.5,2.5 2.5,3.5 4,3.5 4,2 2,2 2,4 4.5,4 4.5,1.5 1.5,1.5 1.5,4.5 5,4.5',
  ];
  // Constellations: real stars (right ascension in hours, declination in
  // degrees) projected flat as seen in the sky (east on the left, north up);
  // lines are the usual stick figures, as pairs of star numbers. Only the
  // stars take nodes; spare nodes stay in orbit as extra stars.
  readonly CONSTELLATION_NAMES: string[] = ['Big Dipper', 'Orion', 'Cassiopeia', 'Southern Cross', 'Cygnus', 'Leo', 'Lyra', 'Delphinus'];
  readonly CONSTELLATION_STARS: Float32Array[] = [
    Float32Array.of(11.06, 61.75, 11.03, 56.38, 11.9, 53.69, 12.26, 57.03, 12.9, 55.96, 13.4, 54.93, 13.79, 49.31),
    Float32Array.of(5.92, 7.41, 5.42, 6.35, 5.59, 9.93, 5.68, -1.94, 5.6, -1.2, 5.53, -0.3, 5.8, -9.67, 5.24, -8.2),
    Float32Array.of(0.15, 59.15, 0.68, 56.54, 0.95, 60.72, 1.43, 60.24, 1.91, 63.67),
    Float32Array.of(12.44, -63.1, 12.8, -59.69, 12.52, -57.11, 12.25, -58.75, 12.36, -60.4),
    Float32Array.of(20.69, 45.28, 20.37, 40.26, 20.77, 33.97, 19.75, 45.13, 19.51, 27.96),
    Float32Array.of(
      10.14,
      11.97,
      10.12,
      16.76,
      10.33,
      19.84,
      10.28,
      23.42,
      9.88,
      26.01,
      9.76,
      23.77,
      11.24,
      20.52,
      11.82,
      14.57,
      11.24,
      15.43,
    ),
    Float32Array.of(18.62, 38.78, 18.75, 37.61, 18.83, 33.36, 18.98, 32.69, 18.91, 36.9),
    Float32Array.of(20.55, 11.3, 20.63, 14.6, 20.66, 15.91, 20.78, 16.12, 20.72, 15.07),
  ];
  readonly CONSTELLATION_LINES: Int32Array[] = [
    Int32Array.of(0, 1, 1, 2, 2, 3, 3, 0, 3, 4, 4, 5, 5, 6),
    Int32Array.of(2, 0, 2, 1, 0, 3, 1, 5, 5, 4, 4, 3, 3, 6, 5, 7),
    Int32Array.of(0, 1, 1, 2, 2, 3, 3, 4),
    Int32Array.of(2, 0, 1, 3),
    Int32Array.of(0, 1, 1, 4, 3, 1, 1, 2),
    Int32Array.of(0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 2, 6, 6, 7, 7, 8, 8, 0, 6, 8),
    Int32Array.of(0, 1, 1, 2, 2, 3, 3, 4, 4, 1),
    Int32Array.of(0, 1, 1, 2, 2, 3, 3, 4, 4, 1),
  ];
  // bowl, then the handle
  // head, shoulders, belt, legs
  // the W
  // the cross
  // the Northern Cross
  // sickle and body
  static readonly FIGURE_LETTER = 0;
  static readonly FIGURE_CONSTELLATION = 1;
  static readonly FIGURE_SHAPE = 2;
  static readonly FIGURE_KINDS = 3;
  figureKind = PrismCodexScene.FIGURE_SHAPE; // advances before each figure: letters come first
  figureName = '';
  // Lines between figure points (pairs of point numbers).
  readonly edgeFrom: Int32Array = new Int32Array(PrismCodexScene.NODE_TOTAL * 2);
  readonly edgeTo: Int32Array = new Int32Array(PrismCodexScene.NODE_TOTAL * 2);
  edgeCount = 0;

  letterIndex = -1; // which letter shows (or last showed)
  letterWanted = false; // true while the letter should be on screen
  letterBeatsLeft = 0; // hold countdown, in beats
  beatsSinceLetter = 0;
  letterAmount = 0; // 0 = orbit, 1 = letter
  readonly letterX: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL); // -0.5..0.5 of height
  readonly letterY: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL);
  readonly nodeForPoint: Int32Array = new Int32Array(PrismCodexScene.NODE_TOTAL); // letter point -> node (ring-major index)
  // Where each node sits in the letter, eased toward its target, so a new
  // letter (spelling) glides from the last one instead of jumping.
  readonly nodeLetterX: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL);
  readonly nodeLetterY: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL);
  static readonly LETTER_TO_LETTER_GLIDE = 0.12;

  // Easter egg: once per song the next letter slot spells the song title,
  // SPELL_BEATS_PER_LETTER beats a letter, inside the ring. Y spells it now.
  static readonly SPELL_BEATS_PER_LETTER = 2;
  static readonly SPELL_MOST_LETTERS = 24;
  spelling = ''; // letters left to show (A-Z and spaces)
  spelledWord = ''; // the whole word, for the HUD
  lastSpelledSong = '';
  nextFallbackBeat = 0;
  missingTitleUntil = 0;

  readonly stage = new ShaderCanvas();
  light!: PShader;
  glow!: PImage;
  kickLight = 0;
  edgeLight = 0;
  dustLight = 0;
  warmth = 0;
  rotation = 0;
  travel = 0;
  arrival = 0;
  signal = 0;

  // A single reusable falloff texture keeps bloom independent of node size.
  prepareLight(): void {
    if (this.light == null) this.light = loadShader('shaders/prism_codex.glsl');
    if (this.glow != null) return;
    this.glow = app.createImage(96, 96, ARGB);
    this.glow.loadPixels();
    for (let y = 0; y < 96; y++)
      for (let x = 0; x < 96; x++) {
        const d = sq((x - 47.5) / 48) + sq((y - 47.5) / 48);
        const alpha = round(255 * (0.65 * exp(-16 * d) + 0.35 * exp(-5 * d)));
        this.glow.pixels[y * 96 + x] = (alpha << 24) | 0xffffff;
      }
    this.glow.updatePixels();
  }

  flare(pg: PGraphics, x: number, y: number, side: number, hue: number, strength: number): void {
    pg.tint(110 + hue * 100, 195 + hue * 30, 255, strength);
    pg.image(this.glow, x - side / 2, y - side / 2, side, side);
    pg.noTint();
  }

  // 0..1 eased with a soft start and end.
  smoothStep(edge0: number, edge1: number, x: number): number {
    const t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Picks the next figure, lays its points out and matches nodes to them.
  // Each slot: the next kind (letter, constellation, shape), and the framed
  // and all-node looks take turns.
  lastShape = -1;
  lastConstellation = -1;
  startLetter(): void {
    this.spelling = '';
    this.figureKind = (this.figureKind + 1) % PrismCodexScene.FIGURE_KINDS;
    const framed = !this.letterFramed;
    if (this.figureKind === PrismCodexScene.FIGURE_LETTER) {
      let next: number;
      do next = int(app.random(this.LETTER_STROKES.length));
      while (next === this.letterIndex);
      this.showLetter(next, framed, PrismCodexScene.LETTER_HOLD_BEATS);
    } else if (this.figureKind === PrismCodexScene.FIGURE_SHAPE) {
      do this.lastShape = int(app.random(this.SHAPE_STROKES.length));
      while (this.SHAPE_STROKES.length > 1 && this.lastShape === this.shapeShown);
      this.shapeShown = this.lastShape;
      this.showFigure(
        PrismCodexScene.FIGURE_SHAPE,
        this.SHAPE_NAMES[this.lastShape],
        this.SHAPE_STROKES[this.lastShape],
        -1,
        framed,
        PrismCodexScene.LETTER_HOLD_BEATS,
      );
    } else {
      let next: number;
      do next = int(app.random(this.CONSTELLATION_NAMES.length));
      while (this.CONSTELLATION_NAMES.length > 1 && next === this.lastConstellation);
      this.lastConstellation = next;
      this.showFigure(
        PrismCodexScene.FIGURE_CONSTELLATION,
        this.CONSTELLATION_NAMES[next],
        null,
        next,
        framed,
        PrismCodexScene.LETTER_HOLD_BEATS,
      );
    }
  }
  shapeShown = -1;

  showLetter(index: number, framed: boolean, holdBeats: number): void {
    this.letterIndex = index;
    this.showFigure(
      PrismCodexScene.FIGURE_LETTER,
      str(String.fromCharCode('A'.charCodeAt(0) + index)),
      this.LETTER_STROKES[index],
      -1,
      framed,
      holdBeats,
    );
  }

  // strokes for letters and shapes; constellation >= 0 for a constellation.
  showFigure(kind: number, name: string, strokes: string, constellation: number, framed: boolean, holdBeats: number): void {
    const wasShowing = this.letterAmount > 0.02;
    this.arrival = 0;
    this.figureKind = kind;
    this.figureName = name;
    this.letterFramed = framed;
    if (constellation >= 0) this.layoutConstellation(constellation);
    else {
      this.letterPointCount = name === ':' ? 2 : this.letterFramed ? PrismCodexScene.INNER_NODES : PrismCodexScene.NODE_TOTAL;
      this.layoutLetter(strokes);
      if (name === ':') {
        this.letterY[0] = -0.2;
        this.letterY[1] = 0.2;
      }
    }
    this.matchNodesToLetter();
    // From orbit, the letter grows out of where the nodes are; mid-word the
    // nodes keep their letter spots and glide on to the next letter.
    if (!wasShowing) {
      let k = 0;
      for (let ring = 0; ring < 3; ring++)
        for (let i = 0; i < this.nodeX[ring].length; i++, k++) {
          this.nodeLetterX[k] = this.nodeX[ring][i];
          this.nodeLetterY[k] = this.nodeY[ring][i];
        }
    }
    this.letterWanted = true;
    this.letterBeatsLeft = holdBeats;
    this.nextFallbackBeat = sceneSeconds() + 1.25;
    this.beatsSinceLetter = 0;
  }

  // The playing song's title, A-Z and single spaces only, or "" if none.
  songWord(): string {
    // Spelled-out letters are drawn into the picture: skip them when a
    // screenshot wants no text (hudAllowed, SpeedTestMode.pde).
    if (!app.showsHud) return '';
    let name = app.playingTitle;
    if (name == null || name.trim().length === 0) name = app.config.SONG_NAME;
    if (name == null || name.startsWith('Live Audio') || name.startsWith('No audio')) return '';
    const word = name
      .replace(new RegExp('\\.(mp3|wav|flac|ogg|m4a|aiff?)$', 'i'), '')
      .toUpperCase()
      .replace(new RegExp('[^A-Z ]', 'g'), ' ')
      .replace(new RegExp(' +', 'g'), ' ')
      .trim();
    return word.length > PrismCodexScene.SPELL_MOST_LETTERS ? word.substring(0, PrismCodexScene.SPELL_MOST_LETTERS).trim() : word;
  }

  startSpelling(): void {
    const word = this.songWord();
    if (word.length === 0) {
      this.missingTitleUntil = sceneSeconds() + 2;
      return;
    }
    this.cancelSecret();
    this.missingTitleUntil = 0;
    this.spelledWord = word;
    this.spelling = word;
    this.lastSpelledSong = word;
    this.spellNextLetter();
  }

  // Shows the next letter of `spelling`; a space adds a beat to the letter before.
  spellNextLetter(): void {
    let extraBeats = 0;
    while (this.spelling.startsWith(' ')) {
      this.spelling = this.spelling.substring(1);
      extraBeats++;
    }
    if (this.spelling.length === 0) {
      this.letterWanted = false;
      return;
    }
    const c = this.spelling.charAt(0);
    this.spelling = this.spelling.substring(1);
    if (extraBeats > 0 && this.letterWanted) {
      this.letterBeatsLeft += extraBeats;
      this.spelling = c + this.spelling;
      return;
    }
    this.showLetter(c.charCodeAt(0) - 'A'.charCodeAt(0), true, PrismCodexScene.SPELL_BEATS_PER_LETTER);
  }

  // Corners first (so V keeps its point), then the leftover points split the
  // longest stretches, so the strokes read as evenly beaded lines.
  layoutLetter(glyph: string): void {
    this.edgeCount = 0;
    const strokes = splitText(glyph, '\\|');
    const corners: Float32Array[] = []; // per stroke: x0,y0,x1,y1,...
    let cornerCount = 0;
    for (const stroke of strokes) {
      const pts = splitText(stroke.trim(), ' ');
      const xy: Float32Array = new Float32Array(pts.length * 2);
      for (let i = 0; i < pts.length; i++) {
        const c = splitText(pts[i], ',');
        xy[i * 2] = parseReal(c[0]);
        xy[i * 2 + 1] = parseReal(c[1]);
      }
      corners.push(xy);
      cornerCount += pts.length;
    }
    // pieces[s][k]: how many parts segment k of stroke s is split into
    const pieces: Int32Array[] = [];
    for (const xy of corners) {
      const p: Int32Array = new Int32Array(int(xy.length / 2) - 1);
      p.fill(1);
      pieces.push(p);
    }
    for (let extra = cornerCount; extra < this.letterPointCount; extra++) {
      let bestStroke = 0;
      let bestSegment = 0;
      let bestPiece = -1;
      for (let si = 0; si < corners.length; si++) {
        const xy = corners[si];
        for (let k = 0; k < pieces[si].length; k++) {
          const piece = dist(xy[k * 2], xy[k * 2 + 1], xy[k * 2 + 2], xy[k * 2 + 3]) / pieces[si][k];
          if (piece > bestPiece) {
            bestPiece = piece;
            bestStroke = si;
            bestSegment = k;
          }
        }
      }
      pieces[bestStroke][bestSegment]++;
    }
    let n = 0;
    for (let si = 0; si < corners.length && n < this.letterPointCount; si++) {
      const xy = corners[si];
      const first = n;
      this.letterX[n] = xy[0];
      this.letterY[n] = xy[1];
      n++;
      for (let k = 0; k < pieces[si].length; k++)
        for (let part = 1; part <= pieces[si][k] && n < this.letterPointCount; part++) {
          const t = Math.fround(part / pieces[si][k]);
          this.letterX[n] = lerp(xy[k * 2], xy[k * 2 + 2], t);
          this.letterY[n] = lerp(xy[k * 2 + 1], xy[k * 2 + 3], t);
          n++;
        }
      for (let i = first; i < n - 1; i++) this.addEdge(i, i + 1);
    }
    for (; n < this.letterPointCount; n++) {
      this.letterX[n] = this.letterX[n - 1];
      this.letterY[n] = this.letterY[n - 1];
    }
    this.fitFigure();
  }

  addEdge(a: number, b: number): void {
    if (this.edgeCount < this.edgeFrom.length) {
      this.edgeFrom[this.edgeCount] = a;
      this.edgeTo[this.edgeCount] = b;
      this.edgeCount++;
    }
  }

  // Centres the figure and scales it into a 4 wide x 6 tall box of height 1
  // (-0.5..0.5), so every figure frames inside the ring like a letter does.
  fitFigure(): void {
    let left = Number.MAX_VALUE;
    let right = -Number.MAX_VALUE;
    let top = Number.MAX_VALUE;
    let bottom = -Number.MAX_VALUE;
    for (let i = 0; i < this.letterPointCount; i++) {
      left = min(left, this.letterX[i]);
      right = max(right, this.letterX[i]);
      top = min(top, this.letterY[i]);
      bottom = max(bottom, this.letterY[i]);
    }
    const size = max(max(bottom - top, (right - left) * 1.5), 0.001);
    const midX = (left + right) / 2;
    const midY = (top + bottom) / 2;
    for (let i = 0; i < this.letterPointCount; i++) {
      this.letterX[i] = Math.fround(this.letterX[i] - midX) / size;
      this.letterY[i] = Math.fround(this.letterY[i] - midY) / size;
    }
  }

  // Stars only: as many points as stars, lines from the stick figure.
  layoutConstellation(which: number): void {
    const stars = this.CONSTELLATION_STARS[which];
    const count = int(stars.length / 2);
    let meanRa = 0;
    let meanDec = 0;
    for (let i = 0; i < count; i++) {
      meanRa += stars[i * 2] / count;
      meanDec += stars[i * 2 + 1] / count;
    }
    const squeeze = cos(radians(meanDec)); // RA degrees shrink away from the equator
    this.letterPointCount = count;
    this.edgeCount = 0;
    for (let i = 0; i < count; i++) {
      this.letterX[i] = -(stars[i * 2] - meanRa) * 15 * squeeze; // east (bigger RA) on the left
      this.letterY[i] = -(stars[i * 2 + 1] - meanDec); // north up
    }
    const lines = this.CONSTELLATION_LINES[which];
    for (let i = 0; i + 1 < lines.length; i += 2) this.addEdge(lines[i], lines[i + 1]);
    this.fitFigure();
  }

  // Node k and letter point j are paired in order of their angle around the
  // centre, so nodes glide outward/inward without crossing over each other.
  matchNodesToLetter(): void {
    const count = this.letterPointCount; // the first `count` nodes, ring-major: inner rings first
    const nodes: number[] = new Array<number>(count).fill(null);
    const points: number[] = new Array<number>(count).fill(null);
    const nodeAngle: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL);
    const pointAngle: Float32Array = new Float32Array(PrismCodexScene.NODE_TOTAL);
    let k = 0;
    for (let ring = 0; ring < 3; ring++)
      for (let i = 0; i < this.nodeX[ring].length && k < count; i++, k++) {
        nodes[k] = k;
        nodeAngle[k] = atan2(this.nodeY[ring][i], this.nodeX[ring][i]);
      }
    for (let j = 0; j < count; j++) {
      points[j] = j;
      pointAngle[j] = atan2(this.letterY[j], this.letterX[j]);
    }
    nodes.sort((a: number, b: number) => nodeAngle[a] - nodeAngle[b]);
    points.sort((a: number, b: number) => pointAngle[a] - pointAngle[b]);
    for (let r = 0; r < count; r++) this.nodeForPoint[points[r]] = nodes[r];
  }

  // Secret phrases use the same line geometry as the alphabet.
  readonly digits: string[] = [
    '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0',
    '1,1 2,0 2,6|0.5,6 3.5,6',
    '0,1 1,0 3,0 4,1 4,2 0,6 4,6',
    '0,0 4,0 2,3 3,3 4,4 4,5 3,6 0,6',
    '3,6 3,0 0,4 4,4',
    '4,0 0,0 0,3 3,3 4,4 4,5 3,6 0,6',
    '4,0 2,0 0,2 0,5 1,6 3,6 4,5 4,4 3,3 0,3',
    '0,0 4,0 1,6',
    '1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3 1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3',
    '0,6 2,6 4,4 4,1 3,0 1,0 0,1 0,2 1,3 4,3',
  ];
  readonly morseCode: string[] = [
    '.-',
    '-...',
    '-.-.',
    '-..',
    '.',
    '..-.',
    '--.',
    '....',
    '..',
    '.---',
    '-.-',
    '.-..',
    '--',
    '-.',
    '---',
    '.--.',
    '--.-',
    '.-.',
    '...',
    '-',
    '..-',
    '...-',
    '.--',
    '-..-',
    '-.--',
    '--..',
  ];
  dial = false;
  previousSecond = -1;
  dropDigit = 0;
  secondOfDay = 0;
  nextGlyph = 0;
  dropCooldown = 0;
  timed = '';
  morse = '';
  timedIndex = 0;
  morseStart = 0;

  cancelSecret(): void {
    this.dial = false;
    this.timed = this.morse = '';
    this.dropDigit = 0;
    this.signal = 0;
    this.letterWanted = false;
    this.beatsSinceLetter = 0;
  }

  secretActive(): boolean {
    return this.dial || this.timed.length !== 0 || this.morse.length !== 0 || this.dropDigit !== 0;
  }

  startDigits(value: string): void {
    this.timed = value;
    this.timedIndex = 0;
    this.nextGlyph = sceneSeconds();
  }

  showDigit(c: string): void {
    const glyph = c === ':' ? '0,0|0,3' : this.digits[c.charCodeAt(0) - '0'.charCodeAt(0)];
    this.showFigure(PrismCodexScene.FIGURE_SHAPE, str(c), glyph, -1, true, 1);
  }

  encodeMorse(word: string): string {
    const bits = new StringBuilder();
    for (let i = 0; i < word.length; i++) {
      const c = word.charAt(i);
      if (c === ' ') {
        bits.append('0000');
        continue;
      }
      const code = this.morseCode[c.charCodeAt(0) - 'A'.charCodeAt(0)];
      for (let j = 0; j < code.length; j++) bits.append(code.charAt(j) === '.' ? '10' : '1110');
      bits.append('00');
    }
    return bits.toString();
  }

  submit(word: string): void {
    if (word === 'CLOCK') this.dial = true;
    else if (word === 'TIME') {
      const now = new Date();
      this.startDigits(nf(now.getHours(), 2) + ':' + nf(now.getMinutes(), 2));
    } else if (word === 'BPM' && app.analyzer.tempoLocked) this.startDigits(str(round(app.analyzer.bpm)));
    else if (word === 'COUNTDOWN') this.startDigits('321');
    else if (word === 'MIDNIGHT') this.startDigits('00:00');
    else if (word.startsWith('MORSE ')) {
      this.morse = this.encodeMorse(word.substring(6));
      this.morseStart = sceneSeconds();
    } else {
      for (let i = 0; i < this.SHAPE_NAMES.length; i++)
        if (word.toLowerCase() === this.SHAPE_NAMES[i].toLowerCase()) {
          this.showFigure(
            PrismCodexScene.FIGURE_SHAPE,
            this.SHAPE_NAMES[i],
            this.SHAPE_STROKES[i],
            -1,
            true,
            PrismCodexScene.LETTER_HOLD_BEATS,
          );
          return;
        }
      for (let i = 0; i < this.CONSTELLATION_NAMES.length; i++)
        if (word.toLowerCase() === this.CONSTELLATION_NAMES[i].toLowerCase()) {
          this.showFigure(
            PrismCodexScene.FIGURE_CONSTELLATION,
            this.CONSTELLATION_NAMES[i],
            null,
            i,
            true,
            PrismCodexScene.LETTER_HOLD_BEATS,
          );
          return;
        }
      this.spelling = word;
      this.spellNextLetter();
    }
  }

  updateSecrets(): void {
    // Wall time drives clocks independently of tempo, including during silence.
    const now = sceneSeconds();
    if (!frameClock.isFixed()) {
      const local = new Date();
      const seconds = local.getHours() * 3600 + local.getMinutes() * 60 + local.getSeconds();
      this.secondOfDay = seconds + local.getMilliseconds() / 1000;
      if (this.previousSecond >= 86399 && seconds === 0 && !this.composing && !this.secretActive() && this.spelling.length === 0)
        this.startDigits('00:00');
      this.previousSecond = seconds;
    }
    if (this.composing || this.dial) return;
    if (this.morse.length !== 0) {
      const unit = int((now - this.morseStart) / 0.15);
      if (unit >= this.morse.length) this.cancelSecret();
      else this.signal = lerp(this.signal, this.morse.charAt(unit) === '1' ? 1 : 0, ease(0.5));
      return;
    }
    if (this.timed.length !== 0) {
      if (now >= this.nextGlyph) {
        if (this.timedIndex === this.timed.length) {
          const celebrate = this.timed === '00:00' || this.timed === '321';
          this.cancelSecret();
          if (celebrate) {
            this.burstPhase = 1;
            this.travel = 0;
          }
        } else {
          this.showDigit(this.timed.charAt(this.timedIndex++));
          this.nextGlyph = now + 1;
        }
      }
      return;
    }
    // Never interrupt an active phrase. Start only near the three-second mark.
    let imminent = 0;
    if (app.dropPredictor != null && app.dropPredictor.isReady && app.audio.player != null && app.audio.player.isPlaying())
      imminent = app.dropPredictor.majorImminentDropFactor(app.audio.player.position(), 3);
    if (this.dropDigit > 0 && (imminent <= 0 || now > this.dropCooldown)) {
      this.cancelSecret();
      this.burstPhase = 1;
      this.travel = 0;
      this.dropCooldown = now + 45;
    } else if (imminent > 0 && (this.dropDigit > 0 || (imminent < 0.08 && !this.letterWanted && now >= this.dropCooldown))) {
      const digit = ceil((1 - imminent) * 3);
      if (digit !== this.dropDigit && digit >= 1) {
        if (this.dropDigit === 0) this.dropCooldown = now + 4;
        this.dropDigit = digit;
        this.showDigit(String.fromCharCode('0'.charCodeAt(0) + digit));
      }
    }
  }

  hand(pg: PGraphics, turns: number, len: number, weight: number, ink: number): void {
    const angle = turns * TWO_PI - HALF_PI;
    const x = len * cos(angle);
    const y = len * sin(angle);
    pg.stroke(ink);
    pg.strokeWeight(weight);
    pg.line(0, 0, x, y);
    this.flare(pg, x, y, weight * 13, 1, 210);
    pg.noStroke();
    pg.fill(ink);
    pg.ellipse(x, y, weight * 2, weight * 2);
  }

  drawDial(pg: PGraphics): void {
    const radius = min(pg.width, pg.height) * 0.36;
    const unit = max(1.1, radius / 200);
    pg.noFill();
    pg.stroke(162, 215, 255, 140);
    pg.strokeWeight(max(1.5, unit * 1.1));
    pg.ellipse(0, 0, 2 * radius, 2 * radius);
    pg.noStroke();
    for (let i = 0; i < 12; i++) {
      const a = (TWO_PI * i) / 12;
      const x = cos(a) * radius;
      const y = sin(a) * radius;
      const size = unit * (i % 3 === 0 ? 5 : 3);
      this.flare(pg, x, y, size * 10, 0.4, 150 + this.beatGlow * 80);
      pg.fill(225, 243, 255);
      pg.ellipse(x, y, size, size);
    }
    this.hand(pg, this.secondOfDay / 43200, radius * 0.51, 4 * unit, 0xffffdcac | 0);
    this.hand(pg, (this.secondOfDay % 3600) / 3600, radius * 0.83, 2.6 * unit, 0xffe4f6ff | 0);
    this.hand(pg, (this.secondOfDay % 60) / 60, radius * 0.95, 1.55 * unit, 0xff78dbff | 0);
  }

  composing = false;
  draft = '';

  composeKey(k: string): boolean {
    if (k === ENTER || k === RETURN) {
      if (this.dial) {
        this.cancelSecret();
        return true;
      }
      this.cancelSecret();
      this.composing = !this.composing;
      this.spelling = '';
      this.spelledWord = '';
      this.letterWanted = false;
      if (!this.composing && this.draft.trim().length !== 0) {
        this.submit(this.draft.trim());
      }
      this.draft = '';
      return true;
    }
    if (!this.composing) return false;
    if (k === ESC || k === TAB) {
      this.composing = false;
      this.draft = this.spelling = this.spelledWord = '';
      this.letterWanted = false;
      return false; // preserve blackout and scene switcher
    }
    if (k === BACKSPACE) {
      if (this.draft.length === 0) return true;
      this.draft = this.draft.substring(0, this.draft.length - 1);
    } else {
      if (k.charCodeAt(0) >= 'a'.charCodeAt(0) && k.charCodeAt(0) <= 'z'.charCodeAt(0)) k = k.toUpperCase();
      if (this.draft.length >= PrismCodexScene.SPELL_MOST_LETTERS) return true;
      if (
        (k.charCodeAt(0) >= 'A'.charCodeAt(0) && k.charCodeAt(0) <= 'Z'.charCodeAt(0)) ||
        (k === ' ' && this.draft.length !== 0 && !this.draft.endsWith(' '))
      )
        this.draft += k;
      else return true;
    }
    this.previewDraft();
    return true;
  }

  previewDraft(): void {
    this.spelling = this.spelledWord = '';
    const preview = this.draft.trim();
    if (preview.length === 0) this.letterWanted = false;
    else
      this.showLetter(preview.charAt(preview.length - 1).charCodeAt(0) - 'A'.charCodeAt(0), true, PrismCodexScene.SPELL_BEATS_PER_LETTER);
  }

  letterBeat(): void {
    if ((this.composing && this.spelledWord.length === 0) || this.secretActive()) return;
    if (this.letterWanted) {
      if (--this.letterBeatsLeft > 0) return;
      if (this.spelling.length !== 0) this.spellNextLetter();
      else {
        this.letterWanted = false;
        this.spelledWord = '';
        if (this.composing) this.previewDraft();
      }
    } else if (++this.beatsSinceLetter >= PrismCodexScene.LETTER_EVERY_BEATS && this.letterAmount < 0.02) {
      const word = this.songWord();
      if (word.length !== 0 && word !== this.lastSpelledSong) this.startSpelling();
      else if (app.analyzer.tempoLocked && this.beatCounter % 5 === 0) this.startDigits(str(round(app.analyzer.bpm)));
      else this.startLetter();
      // new song: spell it once
    }
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    // L Stick ↕ → spin speed (up = faster)
    const ly = map(c.ly, 0, app.height, -1, 1);
    this.spinSpeed = map(ly, -1, 1, 0.01, 0.0003);

    // R Stick ↕ → lattice drift speed (up = faster)
    const ry = map(c.ry, 0, app.height, -1, 1);
    this.driftSpeed = map(ry, -1, 1, 2.0, 0.05);

    // Triggers: LT shifts hue, RT adds beam cross-links
    this.triggerHue = lerp(this.triggerHue, c.lt, 0.15);
    this.triggerDensity = lerp(this.triggerDensity, c.rt, 0.15);

    // A button → inject a manual glow + flash + burst
    if (c.aJustPressed) {
      this.beatGlow = 1.0;
      this.beatFlash = 1.0;
      this.burstPhase = 1.0;
    }
    // B button → flip ring rotation direction immediately
    if (c.bJustPressed) this.ringDirSign = -this.ringDirSign;
    // LB+X/Y belong to global effects. A pad title request may borrow
    // the lattice while composing. The next edit restores the draft.
    if (!c.lbButton && !this.composing && c.xJustPressed) this.handleKey('x');
    if (!c.lbButton && c.yJustPressed) this.startSpelling();
  }

  getCodeLines(): string[] {
    return [
      '=== Prism Codex ===',
      '',
      '// Three orbit rings, each driven by a different frequency range',
      'ring_radius = base_radius * (1 + band_energy * 0.18 + beat_glow * 0.05)',
      'node_angle  = time + ring_index_offset + node_index * TWO_PI / node_count',
      '',
      '// Each node projects beams to nearby nodes on the next ring',
      'beam_alpha  = 40 + 140 * similarity(low_energy, high_energy)',
      'beam_weight = 1 + 2.5 * combined_energy',
      '',
      '// Light shafts drift across the star field',
      'glow = exp(-distance * falloff)',
      '',
      '// Beat onset lights the orbital lines',
      'beat_glow *= 0.92 between beats',
    ];
  }

  drawScene(pg: PGraphics): void {
    this.updateSecrets();
    if (beatOnce()) {
      this.beatGlow = 1.0;
      this.beatFlash = 1.0;
      this.spinKick = 1.0;
      this.beatCounter++;
      this.letterBeat();
      this.nextFallbackBeat = sceneSeconds() + 1.25;
      // Every 4th beat: hard hit - flip rotation direction + radial burst
      if (this.beatCounter % 4 === 0) {
        this.ringDirSign = -this.ringDirSign;
        this.burstPhase = 1.0;
      }
    }
    // Keep a phrase moving if the input goes silent between letters.
    if (this.letterWanted && sceneSeconds() >= this.nextFallbackBeat) {
      this.letterBeat();
      this.nextFallbackBeat = sceneSeconds() + 0.65;
    }
    this.beatGlow *= decay(0.92);
    this.beatFlash *= decay(0.78); // faster decay = sharper blink
    this.spinKick *= decay(0.9);
    this.burstPhase *= decay(0.94);
    this.letterAmount = lerp(this.letterAmount, this.letterWanted ? 1 : 0, ease(PrismCodexScene.LETTER_GLIDE));
    this.bassPulse = lerp(this.bassPulse, app.analyzer.bass, ease(0.18));
    this.hueShift += stepAt60(0.4 + app.analyzer.high * 1.5 + this.triggerHue * 3.0);

    this.spin += stepAt60(this.spinSpeed * (1.0 + this.spinKick * 4.0 + this.bassPulse * 0.8));
    this.latticeDrift += stepAt60(this.driftSpeed);

    const lowEnergy = this.getAverageBandEnergy(0.0, 0.18);
    const midEnergy = this.getAverageBandEnergy(0.18, 0.52);
    const highEnergy = this.getAverageBandEnergy(0.52, 1.0);
    const masterEnergy = (lowEnergy + midEnergy + highEnergy) / 3.0;

    this.drawBackdrop(pg);

    pg.pushMatrix();
    pg.translate(pg.width / 2.0, pg.height / 2.0);
    if (this.dial) this.drawDial(pg);
    else this.drawOrbitLattice(pg, lowEnergy, midEnergy, highEnergy);

    pg.popMatrix();

    if (!this.composing && !this.secretActive()) this.drawHud(pg, lowEnergy, midEnergy, highEnergy, masterEnergy);
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  getAverageBandEnergy(startNorm: number, endNorm: number): number {
    const specLen = app.analyzer.spectrum.length;
    const start = constrain(int(specLen * startNorm), 0, specLen - 1);
    const end = constrain(int(specLen * endNorm), start + 1, specLen);
    let total = 0;
    for (let i = start; i < end; i++) {
      total += app.analyzer.spectrum[i];
    }
    return constrain((total / max(1, end - start)) * 14.0, 0, 14);
  }

  drawBackdrop(pg: PGraphics): void {
    if (this.light == null || this.glow == null) this.prepareLight();
    this.kickLight *= decay(0.91);
    this.edgeLight *= decay(0.84);
    this.dustLight *= decay(0.88);
    if (newTick()) {
      if (app.analyzer.kick.hit) {
        this.kickLight = 1;
        this.travel = 0;
      }
      if (app.analyzer.snare.hit) this.edgeLight = 1;
      if (app.analyzer.hats.hit) this.dustLight = 1;
    }
    this.warmth = lerp(this.warmth, app.analyzer.vocals.level, ease(0.025));
    this.rotation += stepAt60(0.0018 + this.spinSpeed * 0.32 + this.triggerHue * 0.003);
    this.travel += stepAt60(0.033);
    this.arrival += frameClock.frameSeconds;
    pg.background(1, 3, 8);
    pg.imageMode(CORNER);
    pg.rectMode(CORNER);
    pg.noTint();
    this.light.set('u_music', this.kickLight, this.edgeLight, this.dustLight, this.warmth);
    this.light.set('u_lens', this.rotation, this.smoothStep(0, 1, this.letterAmount), this.latticeDrift, this.signal);
    this.stage.draw(pg, this.light, null);
  }

  drawOrbitLattice(pg: PGraphics, lowEnergy: number, midEnergy: number, highEnergy: number): void {
    const energies: Float32Array = Float32Array.of(lowEnergy, midEnergy, highEnergy);
    const nodeCounts: Int32Array = Int32Array.of(6, 10, 14);
    const baseRadius = min(pg.width, pg.height) * 0.13;

    for (let ring = 0; ring < 3; ring++) {
      const ringEnergy = energies[ring];
      let radius =
        baseRadius * (ring + 1) * (1.0 + ringEnergy * 0.05 + this.beatGlow * 0.04 + this.bassPulse * 0.18 + this.burstPhase * 0.25);
      if (ring === 2) {
        radius = min(radius, min(pg.width, pg.height) * 0.45);
        this.outerRadius = radius;
      }
      const ringRotation = this.spin * this.ringDirSign * (ring % 2 === 0 ? 1.0 : -1.35) + (ring * PI) / 7.0;

      pg.noFill();
      const framing = this.letterFramed && ring === 2; // the outer ring frames the letter: stays bright
      pg.stroke(
        106 + ring * 50,
        152 + ring * 35,
        230 + ring * 10,
        framing ? 150 : 132 * (1 - 0.7 * this.smoothStep(0, 1, this.letterAmount)),
      );
      pg.strokeWeight(max(1.6, pg.height * 0.0017) + ringEnergy * 0.23);
      pg.ellipse(0, 0, radius * 2, radius * 2);

      for (let i = 0; i < nodeCounts[ring]; i++) {
        const angle = ringRotation + (TWO_PI * i) / nodeCounts[ring];
        const wobble = sin(animationFrames() * 0.02 + i + ring * 0.7) * (8 + ringEnergy * 1.8);
        const x = cos(angle) * (radius + wobble);
        const y = sin(angle) * (radius + wobble);
        this.nodeX[ring][i] = x;
        this.nodeY[ring][i] = y;
      }
    }
    const shown = this.smoothStep(0, 1, this.letterAmount);
    if (shown > 0.001 && this.letterPointCount > 0) {
      const letterSize = this.letterFramed
        ? this.outerRadius * PrismCodexScene.FRAMED_LETTER_TO_RADIUS
        : min(pg.width, pg.height) * PrismCodexScene.LETTER_HEIGHT * (1.0 + this.bassPulse * 0.04 + this.beatGlow * 0.03);
      const glide = ease(PrismCodexScene.LETTER_TO_LETTER_GLIDE);
      for (let j = 0; j < this.letterPointCount; j++) {
        const node = this.nodeForPoint[j];
        const ring = node < 6 ? 0 : node < 16 ? 1 : 2;
        const i = node - (ring === 0 ? 0 : ring === 1 ? 6 : 16);
        this.nodeLetterX[node] = lerp(this.nodeLetterX[node], this.letterX[j] * letterSize, glide);
        this.nodeLetterY[node] = lerp(this.nodeLetterY[node], this.letterY[j] * letterSize, glide);
        this.nodeX[ring][i] = lerp(this.nodeX[ring][i], this.nodeLetterX[node], shown);
        this.nodeY[ring][i] = lerp(this.nodeY[ring][i], this.nodeLetterY[node], shown);
      }
    }

    // beams between neighboring rings - RT trigger and burst add cross-links
    const extraLinks = int(this.triggerDensity * 3 + this.burstPhase * 2);
    for (let ring = 0; ring < 2; ring++) {
      const nextLen = this.nodeX[ring + 1].length;
      for (let i = 0; i < this.nodeX[ring].length; i++) {
        for (let k = 0; k <= 1 + extraLinks; k++) {
          const target = (i + k) % nextLen;
          this.drawBeam(
            pg,
            this.nodeX[ring][i],
            this.nodeY[ring][i],
            this.nodeX[ring + 1][target],
            this.nodeY[ring + 1][target],
            energies[ring],
            energies[ring + 1],
            ring,
            1 - shown,
          );
        }
      }
    }
    // The light travels along the existing strokes, keeping their silhouette.
    if (shown > 0.001) this.drawLetterBeams(pg, energies, shown);

    const scale = min(pg.width, pg.height) / 1080.0;
    const landed = this.letterWanted ? exp(-sq((this.arrival - 0.34) / 0.12)) : 0;
    pg.noStroke();
    for (let ring = 0; ring < 3; ring++) {
      for (let i = 0; i < this.nodeX[ring].length; i++) {
        const x = this.nodeX[ring][i];
        const y = this.nodeY[ring][i];
        const intensity = min(1, energies[ring] * 0.09 + this.beatGlow * 0.38 + landed * 0.65);
        const diameter = max(2.4, scale * (6.4 + intensity * 2.5));
        this.flare(pg, x, y, diameter * (9 + intensity * 5), ring * 0.4, 132 + intensity * 105);
        pg.fill(230 + 20 * intensity, 248, 255);
        pg.ellipse(x, y, diameter, diameter);
      }
    }
  }

  // Beams along the figure's lines.
  drawLetterBeams(pg: PGraphics, energies: Float32Array, shown: number): void {
    for (let e = 0; e < this.edgeCount; e++) {
      const a = this.nodeForPoint[this.edgeFrom[e]];
      const b = this.nodeForPoint[this.edgeTo[e]];
      const ra = a < 6 ? 0 : a < 16 ? 1 : 2;
      const rb = b < 6 ? 0 : b < 16 ? 1 : 2;
      const ia = a - (ra === 0 ? 0 : ra === 1 ? 6 : 16);
      const ib = b - (rb === 0 ? 0 : rb === 1 ? 6 : 16);
      const weight = max(2.4, pg.height * 0.0028) + this.edgeLight * 0.85;
      pg.strokeWeight(weight * 3.5);
      pg.stroke(125, 194, 255, 36 * shown);
      pg.line(this.nodeX[ra][ia], this.nodeY[ra][ia], this.nodeX[rb][ib], this.nodeY[rb][ib]);
      pg.strokeWeight(weight);
      pg.colorMode(HSB, 360, 100, 100, 255);
      pg.stroke((190 + this.hueShift * 0.6) % 360, 24 - this.beatFlash * 17, 100, (240 + this.beatGlow * 15) * shown);
      pg.line(this.nodeX[ra][ia], this.nodeY[ra][ia], this.nodeX[rb][ib], this.nodeY[rb][ib]);
      pg.colorMode(RGB, 255);
      const along = this.travel * this.edgeCount - e;
      if (along >= 0 && along < 1) {
        this.flare(
          pg,
          lerp(this.nodeX[ra][ia], this.nodeX[rb][ib], along),
          lerp(this.nodeY[ra][ia], this.nodeY[rb][ib], along),
          pg.height * 0.07,
          1,
          220 * shown,
        );
      }
    }
  }

  drawBeam(pg: PGraphics, x1: number, y1: number, x2: number, y2: number, e1: number, e2: number, ring: number, fade: number): void {
    if (fade < 0.01) return;
    const similarity = 1.0 - min(1.0, abs(e1 - e2) / 8.0);
    const alpha = (42 + similarity * 84 + this.beatGlow * 28 + this.edgeLight * 44) * fade;
    const weight = max(1.5, pg.height * 0.00135) + (e1 + e2) * 0.16 + this.beatFlash * 1.6;
    pg.colorMode(HSB, 360, 100, 100, 255);
    const hue = (200 + ring * 35 + this.hueShift * 0.6) % 360;
    pg.stroke(hue, 55 - this.beatFlash * 35, 100, alpha);
    pg.strokeWeight(weight);
    pg.line(x1, y1, x2, y2);
    pg.colorMode(RGB, 255);
    const along = this.travel * 2 - ring;
    if (along >= 0 && along < 1) this.flare(pg, lerp(x1, x2, along), lerp(y1, y2, along), pg.height * 0.036, ring * 0.6, 140 * fade);
  }

  drawHud(pg: PGraphics, lowEnergy: number, midEnergy: number, highEnergy: number, masterEnergy: number): void {
    app.sceneHUD(pg, 'Prism Codex', [
      'low / mid / high: ' + nf(lowEnergy, 1, 2) + ' / ' + nf(midEnergy, 1, 2) + ' / ' + nf(highEnergy, 1, 2),
      'master: ' + nf(masterEnergy, 1, 2) + '  beat glow: ' + nf(this.beatGlow, 1, 2),
      sceneSeconds() < this.missingTitleUntil
        ? 'No track title available'
        : this.spelledWord.length !== 0 && this.letterWanted
          ? 'spelling ' + this.spelledWord
          : this.letterWanted
            ? (this.figureKind === PrismCodexScene.FIGURE_LETTER ? 'letter ' : '') +
              this.figureName +
              (this.letterFramed ? ' in the ring' : this.figureKind === PrismCodexScene.FIGURE_CONSTELLATION ? '' : ' from every node') +
              ' for ' +
              this.letterBeatsLeft +
              ' beats'
            : 'next letter in ' +
              max(0, PrismCodexScene.LETTER_EVERY_BEATS - this.beatsSinceLetter) +
              ' beats   X: next figure   Y: spell title',
    ]);
  }

  onEnter(): void {
    app.g.background(0);
    this.cancelSecret();
    this.previousSecond = -1;
    this.dropCooldown = this.missingTitleUntil = 0;
    this.stage.restartClock();
    this.prepareLight();
    this.letterWanted = false;
    this.letterAmount = 0;
    this.beatsSinceLetter = 0;
    this.spelling = '';
    this.spelledWord = '';
  }

  onExit(): void {
    this.cancelSecret();
    this.composing = false;
    this.draft = '';
  }

  claimsKey(k: string): boolean {
    return 'xXyY'.indexOf(k) >= 0;
  }

  handleKey(k: string): void {
    if (this.composing) return;
    if (k === 'y' || k === 'Y') this.startSpelling();
    if (k === 'x' || k === 'X') {
      this.cancelSecret();
      this.spelledWord = '';
      this.startLetter();
    }
  }

  getControllerLayout(): ControllerLayout[] {
    return [new ControllerLayout('X', 'Next figure'), new ControllerLayout('Y', 'Spell the song title')];
  }
}
