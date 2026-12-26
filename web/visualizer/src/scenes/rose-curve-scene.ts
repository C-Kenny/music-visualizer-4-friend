import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, newTick, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  DISABLE_DEPTH_TEST,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  max,
  min,
  nf,
  round,
  sin,
} from '../processing/index';

/**
 * RoseCurveScene (scene 35) - Spirograph Sacred Geometry
 *
 * Hypotrochoid / epitrochoid parametric curves with rainbow-gradient strokes,
 * layered at different scales with audio-reactive breathing and rotation.
 *
 * Math:
 *   Hypotrochoid: x = (R-r)cos(t) + d·cos((R-r)/r · t)
 *                 y = (R-r)sin(t) - d·sin((R-r)/r · t)
 *
 *   k = R/r ratio controls lobes.  d controls inner/outer pen distance.
 *   Presets pick visually striking (R, r, d) combos.
 *
 * Controller:
 *   LB / RB - prev / next preset
 *   X  / Y - d (pen distance) ±0.1
 *   LStick ↕ - overall scale
 *   RStick ↔ - hue offset
 *   RStick ↕ - rotation speed multiplier
 *   A - reset to default preset
 *   B - next preset (same as RB)
 *
 * Audio:
 *   Bass - scale breathing + stroke weight
 *   Mid - rotation speed
 *   High - saturation + brightness
 *   Beat - rotation snap + flash
 */
export class RoseCurveScene extends IScene implements IForeground {
  // ── Spirograph parameters ─────────────────────────────────────────────────
  // Hypotrochoid: outer radius R, inner radius r, pen distance d
  spiroR = 5;
  spiror = 3;
  spirod = 3;

  // Presets: { R, r, d } - visually striking combos
  presets: Float32Array[] = [
    Float32Array.of(5, 3, 3),
    Float32Array.of(7, 4, 2.5),
    Float32Array.of(10, 7, 5),
    Float32Array.of(8, 5, 3),
    Float32Array.of(6, 3.5, 2),
    Float32Array.of(11, 7, 4),
    Float32Array.of(9, 5, 4),
    Float32Array.of(7, 2, 4),
    Float32Array.of(12, 7, 6),
    Float32Array.of(5, 2, 3.5),
    Float32Array.of(8, 3, 5),
    Float32Array.of(13, 8, 5),
  ];
  // classic 5-lobe star
  // 7-lobe weave
  // dense 10-petal
  // 8-lobe flower
  // asymmetric bloom
  // 11-fold symmetry
  // 9-lobe spiral
  // tight pentagonal
  // dense overlay
  // 5-fold with extended pen
  // wild 8-arm
  // 13-fold sacred
  presetIdx = 0;

  // ── Curve resolution ──────────────────────────────────────────────────────
  static readonly CURVE_PTS = 1800; // high resolution for smooth curves

  // ── Visual state ──────────────────────────────────────────────────────────
  masterRot = 0;
  baseRotSpeed = 0.003;
  userScale = 1.0;
  targetScale = 1.0;
  hueOffset = 0;
  targetHue = 0;
  speedMult = 1.0;
  targetSpeedMult = 1.0;

  // ── Audio smoothing ────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // ── Layers: [scale, hue shift, alpha fraction, rotation offset] ──────────
  // Each layer draws the same spirograph at different scale/hue for depth.
  layers: Float32Array[] = [Float32Array.of(1.0, 0, 1.0, 0), Float32Array.of(0.72, 120, 0.6, 0.4), Float32Array.of(1.18, 240, 0.4, -0.25)];
  // primary
  // inner echo, shifted hue
  // outer echo, shifted hue

  // ── IScene lifecycle ──────────────────────────────────────────────────────

  onEnter(): void {
    this.applyPreset(this.presetIdx);
  }

  onExit(): void {}

  applyPreset(idx: number): void {
    this.presetIdx = idx % this.presets.length;
    this.spiroR = this.presets[this.presetIdx][0];
    this.spiror = this.presets[this.presetIdx][1];
    this.spirod = this.presets[this.presetIdx][2];
  }

  // ── Controller ────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    if (c.lbJustPressed) {
      this.applyPreset((this.presetIdx - 1 + this.presets.length) % this.presets.length);
    }
    if (c.rbJustPressed) {
      this.applyPreset((this.presetIdx + 1) % this.presets.length);
    }
    if (c.xJustPressed) {
      this.spirod = max(0.5, this.spirod - 0.3);
    }
    if (c.yJustPressed) {
      this.spirod = min(this.spiroR, this.spirod + 0.3);
    }
    if (c.aJustPressed) {
      this.applyPreset(0);
    }
    if (c.bJustPressed) {
      this.applyPreset((this.presetIdx + 1) % this.presets.length);
    }

    // LStick Y: scale
    const ly = 1.0 - c.ly / app.height;
    this.targetScale = lerp(0.4, 1.6, ly);

    // RStick: hue offset (X) + speed multiplier (Y)
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) this.targetHue = (this.targetHue + rx * 3.0 + 360) % 360;
    if (abs(ry) > 0.08) this.targetSpeedMult = constrain(this.targetSpeedMult - ry * 0.05, 0.1, 5.0);
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.applyPreset((this.presetIdx - 1 + this.presets.length) % this.presets.length);
        break;
      case ']':
        this.applyPreset((this.presetIdx + 1) % this.presets.length);
        break;
      case '-':
        this.spirod = max(0.5, this.spirod - 0.3);
        break;
      case '=':
        this.spirod = min(this.spiroR, this.spirod + 0.3);
        break;
      case 'r':
      case 'R':
        this.applyPreset((this.presetIdx + 1) % this.presets.length);
        break;
    }
  }

  // ── Draw ──────────────────────────────────────────────────────────────────

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  fgLabel(): string {
    return 'Rose Curve';
  }

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.background(4, 4, 12);
    this.drawForeground(pg);
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    const ts = app.uiScale();
    pg.colorMode(RGB, 255);

    // ── HUD ────────────────────────────────────────────────────────────────
    if (app.showsHud) {
      // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
      pg.textFont(app.monoFont);
      pg.fill(255, 255, 255, 170 + int(this.sBeat * 85));
      pg.textSize(18 * ts);
      pg.textAlign(LEFT, TOP);
      pg.text(
        'R=' + nf(this.spiroR, 1, 0) + '  r=' + nf(this.spiror, 1, 1) + '  d=' + nf(this.spirod, 1, 1),
        int(-pg.width / 2) + 18 * ts,
        int(-pg.height / 2) + 14 * ts,
      );

      pg.fill(255, 255, 255, 80);
      pg.textSize(11 * ts);
      pg.text('preset ' + (this.presetIdx + 1) + '/' + this.presets.length, int(-pg.width / 2) + 18 * ts, int(-pg.height / 2) + 38 * ts);

      pg.fill(255, 255, 255, 60);
      pg.textSize(10 * ts);
      pg.textAlign(RIGHT, TOP);
      pg.text('[ ] preset   -/= pen dist', int(pg.width / 2) - 14 * ts, int(-pg.height / 2) + 14 * ts);
      pg.text('spd ×' + nf(this.speedMult, 1, 1), int(pg.width / 2) - 14 * ts, int(-pg.height / 2) + 28 * ts);
    }

    pg.endDraw();
  }

  drawForeground(pg: PGraphics): void {
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    // Audio smoothing
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.08));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.08));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.08));
    if (app.audio.beat.isOnset() && newTick()) this.sBeat = 1.0;
    this.sBeat = lerp(this.sBeat, 0, ease(0.08));

    // Smooth user inputs
    this.userScale = lerp(this.userScale, this.targetScale, ease(0.05));
    this.hueOffset = lerp(this.hueOffset, this.targetHue, ease(0.04));
    this.speedMult = lerp(this.speedMult, this.targetSpeedMult, ease(0.05));

    // Rotation
    const midBoost = 1.0 + this.sMid * 2.5;
    this.masterRot += stepAt60(this.baseRotSpeed * this.speedMult * midBoost);

    // Compute base radius and audio-reactive values
    const baseR = min(pg.width, pg.height) * 0.3 * this.userScale;
    const bassPulse = 1.0 + this.sBass * 0.2;
    const coreWeight = 1.4 + this.sBass * 0.5;
    const glowWeight = coreWeight * 3.0;
    const ts = app.uiScale();

    // Total angle needed for the curve to close
    // GCD-based period: curve closes after lcm(R, r) / R full turns
    const totalAngle = this.computeTotalAngle(this.spiroR, this.spiror);

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    pg.noFill();
    pg.colorMode(HSB, 360, 100, 100, 100);

    // Draw layers back-to-front
    for (let li = this.layers.length - 1; li >= 0; li--) {
      const scl = this.layers[li][0];
      const hueShift = this.layers[li][1];
      const aFrac = this.layers[li][2];
      const rotOff = this.layers[li][3];
      const R = baseR * scl * bassPulse;

      const sat = constrain(65 + this.sHigh * 30, 0, 100);
      const bright = constrain(70 + this.sBass * 15 + this.sBeat * 12, 0, 100);
      const coreA = constrain(aFrac * (75 + this.sBass * 15 + this.sBeat * 10), 0, 100);
      const glowA = constrain(aFrac * (10 + this.sBass * 8 + this.sBeat * 5), 0, 35);

      pg.pushMatrix();
      pg.rotate(this.masterRot + rotOff);

      // Pass 1: glow halo
      pg.blendMode(ADD);
      pg.strokeWeight(glowWeight * ts * scl);
      this.drawSpirograph(pg, R, totalAngle, hueShift + this.hueOffset, sat * 0.5, bright * 0.6, glowA);

      // Pass 2: crisp core with rainbow gradient
      pg.blendMode(BLEND);
      pg.strokeWeight(coreWeight * ts * scl);
      this.drawSpirograph(pg, R, totalAngle, hueShift + this.hueOffset, sat, bright, coreA);

      pg.popMatrix();
    }
    pg.popMatrix();
    pg.popStyle();
    pg.blendMode(BLEND);
  }

  // ── Spirograph drawing with per-vertex rainbow hue ────────────────────────

  drawSpirograph(pg: PGraphics, R: number, totalAngle: number, baseHue: number, sat: number, bright: number, alpha: number): void {
    // Normalise params so the largest dimension maps to R
    let maxExtent = abs(this.spiroR - this.spiror) + abs(this.spirod);
    if (maxExtent < 0.001) maxExtent = 1;
    const scale = R / maxExtent;

    const bigR = this.spiroR;
    const smr = this.spiror;
    const pen = this.spirod;
    const diff = bigR - smr;
    const ratio = diff / smr;

    // Draw as line segments with per-segment hue cycling
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i <= RoseCurveScene.CURVE_PTS; i++) {
      const t = (totalAngle * i) / RoseCurveScene.CURVE_PTS;
      const x = (diff * cos(t) + pen * cos(ratio * t)) * scale;
      const y = (diff * sin(t) - pen * sin(ratio * t)) * scale;

      if (i > 0) {
        // Rainbow hue cycles once per full curve
        const hue = (baseHue + (360.0 * i) / RoseCurveScene.CURVE_PTS) % 360;
        pg.stroke(hue, sat, bright, alpha);
        pg.line(prevX, prevY, x, y);
      }
      prevX = x;
      prevY = y;
    }
  }

  // ── Compute total angle for curve to close ────────────────────────────────
  // The hypotrochoid closes when t goes from 0 to 2π * (r / gcd(R,r)).
  // For float params we approximate by rounding to nearest 0.5 and using lcm.

  computeTotalAngle(bigR: number, smr: number): number {
    // Convert to half-integer scale to handle x.5 values
    const iR = round(bigR * 2);
    const ir = round(smr * 2);
    const g = this.gcdInt(iR, ir);
    const lobes = int(ir / g);
    return TWO_PI * lobes;
  }

  gcdInt(a: number, b: number): number {
    a = abs(a);
    b = abs(b);
    while (b !== 0) {
      const t = b;
      b = a % b;
      a = t;
    }
    return a;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Spirograph Sacred Geometry ===',
      '',
      'Hypotrochoid curve:',
      '  x = (R-r)cos(t) + d·cos((R-r)/r · t)',
      '  y = (R-r)sin(t) - d·sin((R-r)/r · t)',
      '',
      'R = outer ring radius',
      'r = inner wheel radius',
      'd = pen distance from center',
      '',
      'k = R/r controls lobe count.',
      'Three layers at different scales',
      'and 120° hue offsets create depth.',
      '',
      'Rainbow gradient along the path',
      'cycles hue once per full curve.',
      '',
      'Audio:',
      '  Bass → breathing + weight',
      '  Mid  → rotation speed',
      '  High → saturation',
      '  Beat → flash + snap',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LB / RB', 'Prev / next preset'),
      new ControllerLayout('X / Y', 'Pen distance ±0.3'),
      new ControllerLayout('LStick ↕', 'Scale'),
      new ControllerLayout('RStick ↔', 'Hue offset'),
      new ControllerLayout('RStick ↕', 'Rotation speed'),
      new ControllerLayout('A', 'Reset to default'),
      new ControllerLayout('B', 'Next preset'),
    ];
  }
}
