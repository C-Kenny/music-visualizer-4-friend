import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  CORNER,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  TOP,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  sin,
} from '../processing/index';

// Spirograph Scene - state 12
//
// A hypotrochoid drawn incrementally - one point per frame - so you watch
// the pattern emerge in real time. When the curve closes it fades out and
// a new one begins with different parameters.
//
// Hypotrochoid:   x = (R-r)*cos(t) + d*cos((R-r)/r * t)
//                 y = (R-r)*sin(t) - d*sin((R-r)/r * t)
//
// R = outer radius (fixed), r = rolling circle radius, d = pen offset.
// Integer ratios of R/r produce closed curves with R/gcd(R,r) petals.
//
// Audio mapping:
//   Bass   → pen offset d wobble (distorts the curve with the kick)
//   Mid    → trace speed (busy groove = faster drawing)
//   High   → line brightness / glow
//   Beat   → snap immediately to next curve preset
//
// Controller:
//   L Stick ↕   → trace speed
//   R Stick ↔   → nudge d (pen offset) - thickens/thins the curve
//   R Stick ↕   → scale
//   A           → force new curve now
//   Y           → cycle colour palette

export class SpirographScene extends IScene {
  // Curve state
  t = 0; // current angle parameter
  tSpeed = 0.04; // angle increment per frame (base)
  curveR = 0; // outer radius (world units)
  curveScale = 1.0; // controller scale

  // Current integer ratio pair
  bigR = 5;
  smallR = 3;
  penD = 0; // d = pen offset from center of rolling circle

  // Preset ratios - chosen for beautiful closed curves
  presets: Int32Array[] = [
    Int32Array.of(5, 3),
    Int32Array.of(7, 3),
    Int32Array.of(8, 3),
    Int32Array.of(7, 4),
    Int32Array.of(9, 4),
    Int32Array.of(11, 4),
    Int32Array.of(7, 5),
    Int32Array.of(9, 5),
    Int32Array.of(11, 6),
    Int32Array.of(13, 5),
    Int32Array.of(8, 5),
    Int32Array.of(10, 3),
    Int32Array.of(12, 5),
    Int32Array.of(13, 7),
    Int32Array.of(6, 5),
  ];
  presetIdx = 0;

  // Trail - store the last MAX_TRAIL points
  readonly MAX_TRAIL = 8000;
  trailX: Float32Array = new Float32Array(this.MAX_TRAIL);
  trailY: Float32Array = new Float32Array(this.MAX_TRAIL);
  trailHead = 0;
  trailLen = 0;

  // Fade-out state when switching curves
  fadeAlpha = 1.0; // 1=fully visible, 0=gone
  fading = false;

  // Per-frame audio
  smoothBass = 0;
  smoothMid = 0;
  smoothHigh = 0;

  // Controller
  dNudge = 0.0;
  speedMult = 1.0;
  hueShift = 0.0;
  palette = 0; // 0=cycle, 1=warm, 2=cool, 3=mono

  constructor() {
    super();
    this.loadPreset(0, 1280, 720);
  }

  loadPreset(idx: number, w: number, h: number): void {
    this.presetIdx = idx % this.presets.length;
    this.bigR = this.presets[this.presetIdx][0];
    this.smallR = this.presets[this.presetIdx][1];
    this.curveR = min(w, h) * 0.38;
    this.penD = ((this.curveR * this.smallR) / this.bigR) * app.random(0.75, 1.15);
    this.t = 0;
    this.trailHead = 0;
    this.trailLen = 0;
    this.fading = false;
    this.fadeAlpha = 1.0;
  }

  // How many full rotations until this hypotrochoid closes?
  // It closes after lcm(R,r)/r full outer rotations = R/gcd(R,r) inner ones.
  closingT(): number {
    const g = this.gcd(this.bigR, this.smallR);
    return TWO_PI * int(this.bigR / g);
  }

  gcd(a: number, b: number): number {
    while (b !== 0) {
      const tmp = b;
      b = a % b;
      a = tmp;
    }
    return a;
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // ── Audio ──────────────────────────────────────────────────────────────
    const rawBass = app.analyzer.bass;
    const rawMid = app.analyzer.mid;
    const rawHigh = app.analyzer.high;

    this.smoothBass = lerp(this.smoothBass, rawBass, ease(0.18));
    this.smoothMid = lerp(this.smoothMid, rawMid, ease(0.12));
    this.smoothHigh = lerp(this.smoothHigh, rawHigh, ease(0.22));

    this.hueShift = (this.hueShift + stepAt60(0.12 + this.smoothMid * 0.06)) % 360;

    // Beat → skip to next curve
    if (beatOnce()) {
      this.fading = true;
    }

    // ── Advance curve ──────────────────────────────────────────────────────
    if (!this.fading) {
      const speed = stepAt60((this.tSpeed + this.smoothMid * 0.003) * this.speedMult);
      // Add a few steps per frame so the curve draws at a visible rate
      const steps = max(1, int(Math.fround(Math.fround(speed) / Math.fround(0.01))));
      const dt = speed / steps;
      for (let s = 0; s < steps; s++) {
        this.t += dt;
        const d = this.penD + this.dNudge + this.smoothBass * (this.curveR * 0.025);
        const x =
          (this.curveR - (this.curveR * this.smallR) / this.bigR) * cos(this.t) +
          d * cos(((this.bigR - this.smallR) / this.smallR) * this.t);
        const y =
          (this.curveR - (this.curveR * this.smallR) / this.bigR) * sin(this.t) -
          d * sin(((this.bigR - this.smallR) / this.smallR) * this.t);
        this.trailX[this.trailHead] = x;
        this.trailY[this.trailHead] = y;
        this.trailHead = (this.trailHead + 1) % this.MAX_TRAIL;
        this.trailLen = min(this.trailLen + 1, this.MAX_TRAIL);
      }

      // Curve complete → begin fade
      if (this.t >= this.closingT() + 0.05) {
        this.fading = true;
      }
    }

    // Fade out old curve, load next
    if (this.fading) {
      this.fadeAlpha = Math.fround(this.fadeAlpha - Math.fround(stepAt60(0.025)));
      if (this.fadeAlpha <= 0) {
        this.loadPreset(this.presetIdx + 1, pg.width, pg.height);
      }
    }

    // ── Background ─────────────────────────────────────────────────────────
    // Phosphor persistence: semi-transparent fill each frame gives a trail.
    // Decay faster while fading so old curves clear before the new one starts.
    pg.noStroke();
    const trailFadePerFrameAt60 = (this.fading ? 80 : 45) / 255.0;
    pg.fill(0, 0, 0, 255 * ease(trailFadePerFrameAt60));
    pg.rectMode(CORNER);
    pg.rect(0, 0, pg.width, pg.height);

    // ── Draw trail ─────────────────────────────────────────────────────────
    pg.colorMode(HSB, 360, 255, 255, 255);
    const cx = pg.width / 2.0;
    const cy = pg.height / 2.0;

    // Draw as a polyline, colouring by position in trail (head = bright)
    pg.strokeWeight(1.5 + this.smoothHigh * 0.08);
    pg.noFill();

    // Walk trail from oldest to newest
    const startIdx = (this.trailHead - this.trailLen + this.MAX_TRAIL) % this.MAX_TRAIL;
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i < this.trailLen; i++) {
      const idx = (startIdx + i) % this.MAX_TRAIL;
      const age = i / max(1, this.trailLen - 1); // 0=oldest, 1=newest
      const px = cx + this.trailX[idx] * this.curveScale;
      const py = cy + this.trailY[idx] * this.curveScale;

      if (i === 0) {
        prevX = px;
        prevY = py;
        continue;
      }

      const hue = this.getTrailHue(age, i);
      const sat = 200 + this.smoothHigh * 8;
      const bri = 160 + age * 90 + this.smoothHigh * 6;
      const alpha = constrain((age * 200 + 30) * this.fadeAlpha, 0, 255);

      pg.stroke(hue, constrain(sat, 0, 255), constrain(bri, 0, 255), alpha);
      pg.line(prevX, prevY, px, py);
      prevX = px;
      prevY = py;
    }

    // Bright dot at pen tip
    if (this.trailLen > 0 && !this.fading) {
      const tipIdx = (this.trailHead - 1 + this.MAX_TRAIL) % this.MAX_TRAIL;
      const tx = cx + this.trailX[tipIdx] * this.curveScale;
      const ty = cy + this.trailY[tipIdx] * this.curveScale;
      pg.noStroke();
      pg.fill(this.hueShift, 100, 255, 200);
      pg.ellipse(tx, ty, 8 + this.smoothHigh, 8 + this.smoothHigh);
      pg.fill(0, 0, 255, 220);
      pg.ellipse(tx, ty, 4, 4);
    }

    pg.colorMode(RGB, 255);

    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── HUD ────────────────────────────────────────────────────────────────
    const palNames: string[] = ['Cycle', 'Warm', 'Cool', 'Mono'];
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const mg = 4 * app.uiScale();
    pg.fill(0, 160);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 320 * app.uiScale(), mg + lh * 6);
    pg.fill(200, 180, 255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Spirograph  R=' + this.bigR + ' r=' + this.smallR, 12, 8 + mg);
    pg.fill(220, 210, 255);
    pg.text('Palette: ' + palNames[this.palette] + '  (Y cycle)', 12, 8 + mg + lh);
    pg.text('Speed: ' + nf(this.speedMult, 1, 2) + '  (L ↕)', 12, 8 + mg + lh * 2);
    pg.text('Pen: ' + nf(this.penD + this.dNudge, 1, 1) + '  (R ↔)', 12, 8 + mg + lh * 3);
    pg.text('Scale: ' + nf(this.curveScale, 1, 2) + '  (R ↕)', 12, 8 + mg + lh * 4);
    pg.text('A=new curve   progress: ' + nf((this.t / this.closingT()) * 100, 1, 0) + '%', 12, 8 + mg + lh * 5);
    pg.popStyle();

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  getTrailHue(age: number, i: number): number {
    switch (this.palette) {
      case 1:
        return map(age, 0, 1, 10, 60); // warm: red→yellow
      case 2:
        return map(age, 0, 1, 180, 260); // cool: cyan→violet
      case 3:
        return 270; // mono: violet
      default:
        return (this.hueShift + age * 180) % 360; // cycle
    }
  }

  // ── Controller ─────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    // L stick ↕ = trace speed
    const ly = map(c.ly, 0, app.height, -1, 1);
    this.speedMult = map(ly, -1, 1, 3.0, 0.2);

    // R stick ↔ = pen offset nudge, ↕ = scale
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);
    if (abs(rx) > 0.12) this.dNudge = constrain(this.dNudge + rx * 1.5, -this.curveR * 0.4, this.curveR * 0.4);
    this.curveScale = map(ry, -1, 1, 1.6, 0.5);

    if (c.aJustPressed) this.fading = true;
    if (c.yJustPressed) this.palette = (this.palette + 1) % 4;
  }

  getCodeLines(): string[] {
    return [
      '=== Spirograph Controls ===',
      '',
      'L Stick ↕    trace speed',
      'R Stick ↔    pen offset (d)',
      'R Stick ↕    scale',
      '',
      'A            force next curve',
      'Y            cycle palette',
      '             (Cycle/Warm/Cool/Mono)',
      '',
      'LB / RB      prev / next scene',
      '` (backtick) toggle this overlay',
      '',
      '=== Audio ===',
      'Bass   pen wobble (distorts curve)',
      'Mid    trace speed',
      'High   line brightness',
      'Beat   skip to next curve',
    ];
  }

  onEnter(): void {
    app.g.background(0);
    this.loadPreset(this.presetIdx, app.width, app.height);
  }

  onExit(): void {}

  handleKey(k: string): void {}

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
