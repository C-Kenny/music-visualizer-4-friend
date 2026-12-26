import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, newTick, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { ADD, BLEND, CLOSE, HSB, PGraphics, PI, PShape, RGB, TWO_PI, abs, constrain, cos, lerp, min, sin } from '../processing/index';

/**
 * SriYantraScene (scene 36)
 *
 * The Sri Yantra - a 2000-year-old sacred geometry diagram composed of
 * nine interlocking triangles (4 pointing up / Shiva, 5 pointing down / Shakti),
 * surrounded by lotus petals and a square outer boundary.
 *
 * Construction (approximate - true Sri Yantra requires solving a 5-variable
 * nonlinear system; this uses a high-quality numerical approximation):
 *
 *   • 4 upward isosceles triangles  (masculine principle)
 *   • 5 downward isosceles triangles (feminine principle)
 *   • 8-petal inner lotus
 *   • 16-petal outer lotus
 *   • Square boundary with 4 T-gates (Bhupura)
 *   • Central dot (Bindu)
 *
 * Each concentric region responds to a different audio band.
 *
 * Controller:
 *   RStick ↕ - zoom
 *   A - toggle slow rotation
 *   B - toggle colour mode (gold / rainbow / monochrome)
 *   Bass - triangles pulse outward
 *   Mid - lotus petals bloom
 *   Beat - full flash
 */
export class SriYantraScene extends IScene implements IForeground {
  // ── Visual state ──────────────────────────────────────────────────────────
  rotation = 0;
  autoRotate = true;
  colorMode = 0; // 0=gold  1=rainbow  2=mono
  userScale = 1.0;
  targetScale = 1.0;

  // ── Audio smoothing ────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // A/B/RY already have jobs (rotate toggle / colour mode / zoom), so LStick
  // + RX are mapped by hand in applyController for these instead.
  pRotSpeed = new SceneParam('rotSpeed', 'Rotation Speed', 0, 3.0, 1);
  pBloom = new SceneParam('bloom', 'Lotus Bloom', 0.3, 2.5, 1);
  pPulse = new SceneParam('pulse', 'Triangle Pulse', 0.3, 2.5, 1);
  params: SceneParam[] = [this.pRotSpeed, this.pBloom, this.pPulse];

  // ── Prebuilt triangle PShapes (normalized S=1, rebuilt on onEnter) ────────
  triShapes!: PShape[];

  // ── Triangle data ─────────────────────────────────────────────────────────
  // Each row: [tip_x, tip_y, base_y, half_width] - normalized, y-up, unit=1
  // Positive tip_y = upward triangle; tip_y < base_y = downward triangle.
  // These are approximate but produce a visually convincing Sri Yantra.

  // Upward triangles (tip at top - negative screen y)
  // [tip_x, tip_y, base_y, base_half_width]  (y-up convention)
  upTri: Float32Array[] = [
    Float32Array.of(0, 0.955, -0.44, 0.81),
    Float32Array.of(0, 0.56, -0.73, 0.605),
    Float32Array.of(0, 0.235, -0.37, 0.37),
    Float32Array.of(0, -0.05, -0.555, 0.215),
  ];
  // U1 - outermost
  // U2
  // U3
  // U4 - innermost upward

  // Downward triangles (tip at bottom - positive screen y)
  downTri: Float32Array[] = [
    Float32Array.of(0, -0.94, 0.46, 0.83),
    Float32Array.of(0, -0.555, 0.695, 0.61),
    Float32Array.of(0, -0.24, 0.46, 0.455),
    Float32Array.of(0, 0.06, 0.59, 0.295),
    Float32Array.of(0, 0.185, 0.08, 0.125),
  ];
  // D1 - outermost
  // D2
  // D3
  // D4
  // D5 - innermost downward (central triangle)

  // ── IScene lifecycle ──────────────────────────────────────────────────────

  fgLabel(): string {
    return 'Sri Yantra';
  }

  onEnter(): void {
    this.rotation = 0;
    // Build normalized (S=1) triangle PShapes - vertex coords are fixed,
    // only scale changes per frame. Caller applies pg.scale(S*(1+pulse)).
    this.triShapes = new Array<PShape>(this.downTri.length + this.upTri.length).fill(null);
    for (let i = 0; i < this.downTri.length; i++) this.triShapes[i] = this._buildTriShape(this.downTri[i]);
    for (let i = 0; i < this.upTri.length; i++) this.triShapes[this.downTri.length + i] = this._buildTriShape(this.upTri[i]);
  }
  onExit(): void {}

  // Normalized triangle at S=1. disableStyle() so caller controls stroke/fill.
  _buildTriShape(t: Float32Array): PShape {
    const s = app.createShape();
    s.beginShape();
    s.vertex(t[0], -t[1]); // tip
    s.vertex(-t[3], -t[2]); // base-left
    s.vertex(t[3], -t[2]); // base-right
    s.endShape(CLOSE);
    s.disableStyle();
    return s;
  }

  // ── Controller ────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    if (c.aJustPressed) this.autoRotate = !this.autoRotate;
    if (c.bJustPressed) this.colorMode = (this.colorMode + 1) % 3;

    const ry = 1.0 - c.ry / app.height;
    this.targetScale = lerp(0.4, 1.6, ry);

    const dz = 0.12;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    if (abs(lx) > dz) this.pRotSpeed.nudgeNorm(lx * 0.02);
    if (abs(ly) > dz) this.pBloom.nudgeNorm(-ly * 0.02);
    if (abs(rx) > dz) this.pPulse.nudgeNorm(rx * 0.02);
  }

  handleKey(k: string): void {
    switch (k) {
      case 'r':
      case 'R':
        this.autoRotate = !this.autoRotate;
        return;
      case 'c':
      case 'C':
        this.colorMode = (this.colorMode + 1) % 3;
        return;
    }
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  // ── Draw ──────────────────────────────────────────────────────────────────

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.background(4, 3, 10);
    pg.blendMode(ADD);
    this.drawForeground(pg);
    pg.endDraw();
  }

  // Draw only the yantra geometry using the caller's blend mode.
  // Used by combo scenes that supply their own background layer.
  drawForeground(pg: PGraphics): void {
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.06));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.06));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.06));
    if (app.audio.beat.isOnset() && newTick()) this.sBeat = 1.0;
    this.sBeat = lerp(this.sBeat, 0, ease(0.06));

    this.userScale = lerp(this.userScale, this.targetScale, ease(0.04));
    if (this.autoRotate) this.rotation += stepAt60(app.analyzer.rotDir * (0.0015 + this.sMid * 0.008) * this.pRotSpeed.value);

    const S = min(pg.width, pg.height) * 0.42 * this.userScale * (1.0 + this.sBass * 0.06);
    const ts = app.uiScale();

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    pg.rotate(this.rotation);

    this.drawBhupura(pg, S * 1.28, ts);
    this.drawLotus(pg, S * 1.08, 16, this.sMid * 0.1 * this.pBloom.value, ts, 0);
    this.drawLotus(pg, S * 0.88, 8, this.sMid * 0.14 * this.pBloom.value, ts, PI / 8);

    for (let i = 0; i < this.downTri.length; i++) {
      const pulse = (i === 0 ? this.sBass * 0.05 : i < 3 ? this.sMid * 0.04 : this.sHigh * 0.03) * this.pPulse.value;
      pg.noFill();
      this.setYantraStroke(pg, i, 0.5 + this.sBass * 0.3 + this.sBeat * 0.4, 0.7, ts);
      pg.strokeWeight(ts * (1.2 + this.sHigh * 1.0));
      pg.pushMatrix();
      pg.scale(S * (1 + pulse));
      pg.shape(this.triShapes[i]);
      pg.popMatrix();
    }
    for (let i = 0; i < this.upTri.length; i++) {
      const pulse = (i === 0 ? this.sBass * 0.04 : this.sMid * 0.03) * this.pPulse.value;
      pg.noFill();
      this.setYantraStroke(pg, i + 5, 0.5 + this.sBass * 0.3 + this.sBeat * 0.4, 0.9, ts);
      pg.strokeWeight(ts * (1.2 + this.sHigh * 1.0));
      pg.pushMatrix();
      pg.scale(S * (1 + pulse));
      pg.shape(this.triShapes[this.downTri.length + i]);
      pg.popMatrix();
    }

    pg.noFill();
    this.setYantraStroke(pg, 0, this.sBass + this.sBeat, 0.6, ts);
    pg.strokeWeight(1.5 * ts);
    pg.ellipse(0, 0, S * 0.18, S * 0.18);

    const bindR = S * 0.025 * (1 + this.sBeat * 0.8);
    pg.noStroke();
    this.setYantraFill(pg, 0, 1.0 + this.sBeat, ts);
    pg.ellipse(0, 0, bindR * 2, bindR * 2);

    pg.popMatrix();
    pg.popStyle();
    pg.blendMode(BLEND);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  drawLotus(pg: PGraphics, R: number, petals: number, bloom: number, ts: number, phaseOffset: number): void {
    pg.noFill();
    const petalW = TWO_PI / petals;
    const bright = 0.3 + this.sMid * 0.4;
    this.setYantraStroke(pg, -1, bright, 0.5, ts);
    pg.strokeWeight(ts * 0.9);

    for (let i = 0; i < petals; i++) {
      const angle = petalW * i + phaseOffset;
      const cx = cos(angle) * R * 0.5;
      const cy = sin(angle) * R * 0.5;
      const cr = R * (0.52 + bloom);
      pg.ellipse(cx, cy, cr, cr);
    }
  }

  // Outer square with T-shaped gates on each side (Bhupura)
  drawBhupura(pg: PGraphics, S: number, ts: number): void {
    pg.noFill();
    this.setYantraStroke(pg, -2, 0.4 + this.sHigh * 0.3, 0.6, ts);
    pg.strokeWeight(ts * 1.2);

    // Three concentric squares
    for (const f of Float32Array.of(1.0, 0.92, 0.84)) {
      pg.rect(-S * f, -S * f, S * 2 * f, S * 2 * f);
    }

    // T-gates: a notch extending outward on each side center
    const gW = S * 0.18;
    const gD = S * 0.08;
    // top
    pg.line(-gW, -S, -gW, -S - gD);
    pg.line(gW, -S, gW, -S - gD);
    pg.line(-gW, -S - gD, gW, -S - gD);
    // bottom
    pg.line(-gW, S, -gW, S + gD);
    pg.line(gW, S, gW, S + gD);
    pg.line(-gW, S + gD, gW, S + gD);
    // left
    pg.line(-S, -gW, -S - gD, -gW);
    pg.line(-S, gW, -S - gD, gW);
    pg.line(-S - gD, -gW, -S - gD, gW);
    // right
    pg.line(S, -gW, S + gD, -gW);
    pg.line(S, gW, S + gD, gW);
    pg.line(S + gD, -gW, S + gD, gW);
  }

  // Set stroke colour according to colorMode and element index
  setYantraStroke(pg: PGraphics, idx: number, bright: number, alpha: number, ts: number): void {
    bright = constrain(bright, 0, 1);
    switch (this.colorMode) {
      case 0: {
        // gold palette
        const g = 180 + bright * 75;
        pg.stroke(g, g * 0.84, g * 0.2, alpha * 220);
        break;
      }
      case 1: {
        // rainbow - hue by element index
        pg.colorMode(HSB, 360, 100, 100, 100);
        const h = ((idx + 5) * 37) % 360;
        pg.stroke(h, 70, 60 + bright * 40, alpha * 90);
        pg.colorMode(RGB, 255);
        break;
      }
      case 2: {
        // monochrome
        const v = 120 + bright * 135;
        pg.stroke(v, v, v, alpha * 200);
        break;
      }
    }
  }

  setYantraFill(pg: PGraphics, idx: number, bright: number, ts: number): void {
    bright = constrain(bright, 0, 1);
    switch (this.colorMode) {
      case 0: {
        const g = 200 + bright * 55;
        pg.fill(g, g * 0.84, g * 0.2);
        break;
      }
      case 1:
        pg.colorMode(HSB, 360, 100, 100);
        pg.fill(((idx + 5) * 37) % 360, 70, 60 + bright * 40);
        pg.colorMode(RGB, 255);
        break;
      case 2: {
        const v = 180 + bright * 75;
        pg.fill(v, v, v);
        break;
      }
    }
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Sri Yantra ===',
      '',
      '9 interlocking triangles:',
      '  4 upward   (Shiva)',
      '  5 downward  (Shakti)',
      '',
      'True construction requires',
      'solving a 5-variable nonlinear',
      'system for exact intersections.',
      '',
      'Concentric regions:',
      '  Triangles → bass / mid / high',
      '  Lotus 8   → mid bloom',
      '  Lotus 16  → mid bloom',
      '  Bhupura   → high',
      '  Bindu     → beat flash',
      '',
      'A rotate   B colour mode',
      'LStick: rotation speed / lotus bloom   RStick ↔: triangle pulse',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('RStick ↕', 'Zoom'),
      new ControllerLayout('A', 'Toggle rotation'),
      new ControllerLayout('B', 'Cycle colour mode'),
      new ControllerLayout('LStick ↔', 'Rotation speed'),
      new ControllerLayout('LStick ↕', 'Lotus bloom amount'),
      new ControllerLayout('RStick ↔', 'Triangle pulse amount'),
    ];
  }
}
