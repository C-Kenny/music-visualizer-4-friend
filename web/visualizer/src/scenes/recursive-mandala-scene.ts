import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  CLOSE,
  HSB,
  P3D,
  PGraphics,
  PI,
  PShader,
  PShape,
  RGB,
  TWO_PI,
  abs,
  constrain,
  degrees,
  lerp,
  loadShader,
  map,
  max,
  min,
  nf,
  sin,
} from '../processing/index';

// RecursiveMandalaScene - Scene 23
//
// A fractal mandala: N arms radiate from a drifting centre; each arm recurses
// at its tip spawning three sub-arms (centre + ±spreadAngle), producing nested
// petal rings.  All geometry is rendered with ADD blending to an off-screen
// buffer, then composited through mandala_glow.glsl for a soft halo.
//
// Performance note:
//   Each arm spawns 3 sub-arms → O(3^depth) shapes per initial arm.
//   depth 3 = 8 × 39  = 312 shapes  (~fast)
//   depth 4 = 8 × 120 = 960 shapes  (default)
//   depth 5 = 8 × 363 = 2904 shapes (heavy - use on fast hardware)
//   Hard cap enforced at depth 5.  beatBoost is limited to +1.
//
// Audio mapping:
//   Bass  → arm length pulse + core scale
//   Mid   → rotation speed, spread angle, petal width, drift speed
//   High  → glow radius + colour saturation
//   Beat  → +1 depth burst (1 frame) + white flash
//
// Movement:
//   The mandala centre drifts via Perlin-noise Lissajous - the whole flower
//   floats gently around the screen, faster with mid frequency energy.
//   A slow "breathe" scale adds organic pulsing independent of beat.
//
// Controller:
//   L Stick X   → add manual rotation
//   L Stick Y   → zoom
//   R Stick X   → spread angle between sub-arms
//   R Stick Y   → shrink factor per recursion level
//   LT / RT     → slow / fast auto-rotation
//   A           → cycle arm count (3 → 14)
//   B           → cycle recursion depth (2 → 5)
//   Y           → cycle colour palette
//   X           → reset zoom, rotation, speed
//
// Keys:
//   a/A   → cycle arm count
//   d/D   → depth +1 / -1  (capped 2–5)
//   [/]   → shrink factor −/+
//   -/=   → rotation speed −/+
//   c/C   → cycle colour palette
//   r/R   → reset all to defaults
//   z/Z   → zoom out / in
//   m/M   → drift amplitude −/+

export class RecursiveMandalaScene extends IScene {
  // ── Tuneable parameters ────────────────────────────────────────────────────
  symmetry = 8;
  maxDepth = 4; // user-set depth (capped to HARD_MAX in drawScene)
  shrink = 0.48;
  spreadAngle = PI / 3.0;
  rotSpeed = 0.005;
  paletteIdx = 0;
  driftAmp = 0.08; // fraction of screen the centre may wander

  static readonly HARD_MAX_DEPTH = 5; // absolute cap - prevents slideshow

  // ── Palette definitions - add more rows freely ─────────────────────────────
  readonly paletteNames: string[] = ['Aurora', 'Crimson', 'Ocean', 'Solar'];
  readonly paletteHues: Float32Array = Float32Array.of(160, 0, 200, 45);

  // ── Smoothed audio ─────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;

  // ── Runtime state ──────────────────────────────────────────────────────────
  globalRot = 0;
  zoom = 1.0;
  manualRotDelta = 0;
  beatFlash = 0;
  beatBoost = 0; // +1 depth during the beat's logic tick
  lt = 0;
  rt = 0;

  // Organic movement - noise target + lerped actual position (prevents jitter)
  driftPhase = 0;
  breathePhase = 0;
  driftX = 0; // current smoothed position
  driftY = 0;

  // ── Off-screen render + shader ─────────────────────────────────────────────
  glowShader!: PShader;
  glowBuf!: PGraphics;
  petalShape!: PShape;

  // Per-level color/stroke terms depend only on recursion level + this
  // frame's smoothed audio, not on the individual arm - precomputed once
  // per frame (levelTables()) instead of re-deriving via lerp()/map() on
  // every one of up to ~960 drawArm() calls.
  levelHue!: Float32Array;
  levelSat!: Float32Array;
  levelAlpha!: Float32Array;
  levelSw!: Float32Array;
  petalWFactor = 0;

  constructor() {
    super();
    this.levelHue = new Float32Array(RecursiveMandalaScene.HARD_MAX_DEPTH + 1);
    this.levelSat = new Float32Array(RecursiveMandalaScene.HARD_MAX_DEPTH + 1);
    this.levelAlpha = new Float32Array(RecursiveMandalaScene.HARD_MAX_DEPTH + 1);
    this.levelSw = new Float32Array(RecursiveMandalaScene.HARD_MAX_DEPTH + 1);
  }

  computeLevelTables(): void {
    this.petalWFactor = 0.3 * (1.0 + this.sMid * 0.4);
    for (let level = 0; level <= RecursiveMandalaScene.HARD_MAX_DEPTH; level++) {
      const t = level / max(1, this.maxDepth - 1);
      this.levelHue[level] = (this.paletteHues[this.paletteIdx] + level * 34 + this.sHigh * 75) % 360;
      this.levelSat[level] = lerp(235, 140, t);
      this.levelAlpha[level] = lerp(220, 85, t);
      this.levelSw[level] = lerp(3.2, 0.5, t);
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  onEnter(): void {
    this.globalRot = 0;
    this.zoom = 1.0;
    this.beatFlash = 0;
    this.beatBoost = 0;
    this.manualRotDelta = 0;
    this.driftPhase = app.random(100);
    this.breathePhase = 0;
    this.driftX = 0;
    this.driftY = 0;
    // The shader, glow buffer and petal never change, so they are made once
    // and kept: making new ones on every visit left the old GPU objects
    // behind for the garbage collector, a little more on every scene switch.
    if (this.glowShader == null) this.glowShader = loadShader('mandala_glow.glsl');
    this.ensureGlowBuffer(app.sceneBuffer.width, app.sceneBuffer.height);
    this.glowBuf.beginDraw();
    this.glowBuf.background(0);
    this.glowBuf.endDraw();
    if (this.petalShape == null) this.buildPetalShape();
  }

  // The shader also uses this texture for the sharp centre sample.
  // Frees a buffer of the wrong size instead of leaving it behind.
  ensureGlowBuffer(glowWidth: number, glowHeight: number): void {
    if (this.glowBuf != null && this.glowBuf.width === glowWidth && this.glowBuf.height === glowHeight) return;
    if (this.glowBuf != null) this.glowBuf.dispose();
    this.glowBuf = app.createGraphics(glowWidth, glowHeight, P3D);
    this.glowBuf.smooth(4);
  }

  buildPetalShape(): void {
    this.petalShape = app.createShape();
    this.petalShape.beginShape();
    this.petalShape.vertex(0, 0);
    // Draw a normalized petal (length 1, width 1)
    this.petalShape.bezierVertex(1, -0.38, 1, -0.78, 0, -1);
    this.petalShape.bezierVertex(-1, -0.78, -1, -0.38, 0, 0);
    this.petalShape.endShape(CLOSE);
    this.petalShape.disableStyle();
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  // ── Main render ─────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    this.ensureGlowBuffer(pg.width, pg.height);
    if (this.glowShader == null) this.glowShader = loadShader('mandala_glow.glsl');

    // Smooth audio
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.15));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.12));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.2));

    // Beat - +1 depth for the beat's logic tick (1/60 s, one frame at 60 fps).
    // analyzer.isBeat stays true for every frame drawn in that tick.
    if (beatOnce()) this.beatFlash = 1.0;
    this.beatBoost = app.analyzer.isBeat ? 1 : 0; // fps-ok: extra depth held for the whole beat tick on purpose
    this.beatFlash = max(0, this.beatFlash - stepAt60(0.055));

    // Hard-cap effective depth to prevent exponential blowup
    const depth = min(this.maxDepth + this.beatBoost, RecursiveMandalaScene.HARD_MAX_DEPTH);

    // Rotation - mid + triggers
    const speedMod = 1.0 + this.sMid * 0.5 + (this.rt - this.lt) * 1.2;
    this.globalRot += stepAt60(this.rotSpeed * speedMod);

    // Organic drift - noise target lerped very slowly into actual position
    // Lerp factor 0.012 means it takes ~80 frames to close half the gap → butter smooth
    const driftSpeed = 0.0012 + this.sMid * 0.001;
    this.driftPhase += stepAt60(driftSpeed);
    this.breathePhase += stepAt60(0.014);

    const targetX = (app.noise(this.driftPhase, 0.0) - 0.5) * 2.0 * this.driftAmp * this.glowBuf.width;
    const targetY = (app.noise(this.driftPhase, 100.0) - 0.5) * 2.0 * this.driftAmp * this.glowBuf.height;
    this.driftX = lerp(this.driftX, targetX, ease(0.012));
    this.driftY = lerp(this.driftY, targetY, ease(0.012));
    const breathe = 1.0 + sin(this.breathePhase) * 0.06; // ±6% slow scale breathe

    // ── Draw mandala into off-screen buffer ─────────────────────────────────
    this.glowBuf.beginDraw();
    this.glowBuf.background(0);
    this.glowBuf.colorMode(HSB, 360, 255, 255, 255);
    this.glowBuf.blendMode(ADD);

    const baseLen = this.glowBuf.height * 0.2 + this.sBass * this.glowBuf.height * 0.045;
    const scl = this.zoom * (1.0 + this.sBass * 0.06) * breathe;

    this.glowBuf.pushMatrix();
    this.glowBuf.translate(this.glowBuf.width * 0.5 + this.driftX, this.glowBuf.height * 0.5 + this.driftY);
    this.glowBuf.scale(scl);
    this.glowBuf.rotate(this.globalRot + this.manualRotDelta);

    this.computeLevelTables();
    for (let i = 0; i < this.symmetry; i++) {
      this.glowBuf.pushMatrix();
      this.glowBuf.rotate((TWO_PI * i) / this.symmetry);
      this.drawArm(this.glowBuf, baseLen, depth, 0);
      this.glowBuf.popMatrix();
    }

    this.glowBuf.colorMode(RGB, 255);
    this.glowBuf.blendMode(BLEND);
    this.glowBuf.popMatrix();
    this.glowBuf.endDraw();

    // ── Apply glow shader ────────────────────────────────────────────────────
    this.glowShader.set('glowStrength', 0.55 + this.sHigh * 1.5 + this.beatFlash * 1.2);
    this.glowShader.set('glowRadius', 2.2 + this.sMid * 4.0);

    pg.background(0);
    pg.shader(this.glowShader);
    pg.image(this.glowBuf, 0, 0, pg.width, pg.height);
    pg.resetShader();

    // Beat flash
    if (this.beatFlash > 0.05) {
      pg.blendMode(ADD);
      pg.noStroke();
      pg.fill(255, 255, 255, this.beatFlash * 35);
      pg.rect(0, 0, pg.width, pg.height);
      pg.blendMode(BLEND);
    }

    this.drawHUD(pg);
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width * 0.5, pg.height - 8);
  }

  // ── Recursive arm ───────────────────────────────────────────────────────────
  // Draws one petal arm pointing toward (0, −len), then recurses with three
  // sub-arms at the tip.  To extend: add sub-arm angles, change petal shape,
  // add joint ornaments.

  drawArm(pg: PGraphics, len: number, depth: number, level: number): void {
    if (depth <= 0 || len < 2.5) return;

    const lvl = min(level, RecursiveMandalaScene.HARD_MAX_DEPTH);
    const hue = this.levelHue[lvl];
    const sat = this.levelSat[lvl];
    const bri = 255;
    const alpha = this.levelAlpha[lvl];
    const sw = this.levelSw[lvl];
    const petalW = len * this.petalWFactor;

    // Filled petal - low alpha; ADD mode makes overlaps glow naturally
    pg.noStroke();
    pg.fill(hue, sat, bri * 0.65, alpha * 0.35);

    pg.pushMatrix();
    pg.scale(petalW, len);
    pg.shape(this.petalShape);
    pg.popMatrix();

    // Central vein line
    pg.noFill();
    pg.stroke(hue, sat * 0.65, 255, min(255, alpha * 1.3));
    pg.strokeWeight(sw);
    pg.line(0, 0, 0, -len);

    // Sparkle dot at tip
    const dotR = sw * 3.0 + this.sHigh * sw * 2.0;
    pg.noStroke();
    pg.fill(hue, sat * 0.5, 255, alpha);
    pg.ellipse(0, -len, dotR, dotR);

    // ── Recurse at tip ──────────────────────────────────────────────────────
    pg.pushMatrix();
    pg.translate(0, -len);

    const newLen = len * this.shrink;
    const dyn = this.spreadAngle * (0.75 + this.sMid * 0.45);

    pg.pushMatrix();
    this.drawArm(pg, newLen, depth - 1, level + 1);
    pg.popMatrix();

    pg.pushMatrix();
    pg.rotate(-dyn);
    this.drawArm(pg, newLen * 0.78, depth - 1, level + 1);
    pg.popMatrix();

    pg.pushMatrix();
    pg.rotate(dyn);
    this.drawArm(pg, newLen * 0.78, depth - 1, level + 1);
    pg.popMatrix();

    pg.popMatrix();
  }

  // ── HUD ─────────────────────────────────────────────────────────────────────

  drawHUD(pg: PGraphics): void {
    app.sceneHUD(pg, 'Recursive Mandala', [
      'Bass:' + nf(this.sBass, 1, 2) + '  Mid:' + nf(this.sMid, 1, 2) + '  High:' + nf(this.sHigh, 1, 2),
      'Arms:' +
        this.symmetry +
        '  Depth:' +
        this.maxDepth +
        ' (cap ' +
        RecursiveMandalaScene.HARD_MAX_DEPTH +
        ')  Shrink:' +
        nf(this.shrink, 1, 2),
      'Spread:' +
        nf(degrees(this.spreadAngle), 1, 0) +
        '°  RotSpd:' +
        nf(this.rotSpeed, 1, 3) +
        '  Zoom:' +
        nf(this.zoom, 1, 2) +
        '  Drift:' +
        nf(this.driftAmp, 1, 2),
      'Palette: ' + this.paletteNames[this.paletteIdx],
      'A arms  B depth  Y palette  X reset',
      'L-stick zoom/rot  R-stick spread/shrink  LT/RT speed',
      'd/D depth  [/] shrink  -/= spd  z/Z zoom  m/M drift  c palette',
    ]);
  }

  // ── Controller ──────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    if (abs(lx) > 0.12) this.manualRotDelta += lx * 0.025;
    if (abs(ly) > 0.12) this.zoom = constrain(this.zoom - ly * 0.018, 0.25, 3.5);

    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);
    if (abs(rx) > 0.12) this.spreadAngle = constrain(this.spreadAngle + rx * 0.018, PI / 10, PI * 0.72);
    if (abs(ry) > 0.12) this.shrink = constrain(this.shrink - ry * 0.007, 0.18, 0.78);

    const z = c.triggerAxis;
    this.lt = max(0, -z);
    this.rt = max(0, z);

    if (c.aJustPressed) this.symmetry = (this.symmetry % 12) + 3;
    if (c.bJustPressed)
      this.maxDepth = constrain((this.maxDepth % RecursiveMandalaScene.HARD_MAX_DEPTH) + 2, 2, RecursiveMandalaScene.HARD_MAX_DEPTH);
    if (c.yJustPressed) this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
    if (c.xJustPressed) {
      this.zoom = 1.0;
      this.manualRotDelta = 0;
      this.rotSpeed = 0.005;
    }
  }

  // ── Keyboard ────────────────────────────────────────────────────────────────

  handleKey(k: string): void {
    if (k === 'a' || k === 'A') this.symmetry = (this.symmetry % 12) + 3;
    else if (k === 'd') this.maxDepth = min(this.maxDepth + 1, RecursiveMandalaScene.HARD_MAX_DEPTH);
    else if (k === 'D') this.maxDepth = max(this.maxDepth - 1, 2);
    else if (k === '[') this.shrink = constrain(this.shrink - 0.04, 0.18, 0.78);
    else if (k === ']') this.shrink = constrain(this.shrink + 0.04, 0.18, 0.78);
    else if (k === '-' || k === '_') this.rotSpeed -= 0.002;
    else if (k === '=' || k === '+') this.rotSpeed += 0.002;
    else if (k === 'c' || k === 'C') this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
    else if (k === 'r' || k === 'R') {
      this.zoom = 1.0;
      this.manualRotDelta = 0;
      this.rotSpeed = 0.005;
    } else if (k === 'z') this.zoom = constrain(this.zoom - 0.12, 0.25, 3.5);
    else if (k === 'Z') this.zoom = constrain(this.zoom + 0.12, 0.25, 3.5);
    else if (k === 'm') this.driftAmp = constrain(this.driftAmp - 0.03, 0, 0.45);
    else if (k === 'M') this.driftAmp = constrain(this.driftAmp + 0.03, 0, 0.45);
  }

  // ── Code overlay ────────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Recursive Mandala ===',
      '// ' +
        this.symmetry +
        '-fold, depth ' +
        this.maxDepth +
        ' (cap ' +
        RecursiveMandalaScene.HARD_MAX_DEPTH +
        '), shrink ' +
        nf(this.shrink, 1, 2),
      'arm(len, depth) → bezier petal + 3 sub-arms at tip',
      'cost: symmetry × 3^depth shapes per frame',
      'drift: Perlin noise Lissajous on (driftPhase, 0/100)',
      'bass  → baseLen * (1 + bass * 0.22)',
      'mid   → driftSpeed + spreadAngle + rotSpeed',
      'beat  → depth+1 for 1 frame + flash',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
