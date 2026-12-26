import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { CORNER, LEFT, PGraphics, PI, TOP, TRIANGLE_STRIP, TWO_PI, cos, int, lerp, map, max, pow } from '../processing/index';

export class CyberGridScene extends IScene {
  cols = 0;
  rows = 0;
  scale = 40;
  w = 2400;
  h = 1600;

  flying = 0;
  terrain!: Float32Array[];

  // Live knobs - driven by controller sticks, keyboard, or web sliders via the
  // ParamRouter spine. The scene reads .value directly each frame.
  pSpeed = new SceneParam('speed', 'Scroll Speed', 0, 3, 1);
  pRelief = new SceneParam('relief', 'Hill Height', 0, 2.5, 1);
  pPunch = new SceneParam('punch', 'Bass Punch', 0, 5, 2.5);
  pTilt = new SceneParam('tilt', 'Camera Tilt', 0.55, 1.45, PI / 2.5);
  params: SceneParam[] = [this.pSpeed, this.pRelief, this.pPunch, this.pTilt];

  constructor() {
    super();
    this.cols = int(this.w / this.scale);
    this.rows = int(this.h / this.scale);
    this.terrain = Array.from({ length: this.cols }, () => new Float32Array(this.rows));
  }

  drawScene(pg: PGraphics): void {
    this.flying -= stepAt60(map(app.analyzer.bass, 0, 1, 0.02, 0.2) * this.pSpeed.value); // scroll speed (bass + knob)
    let yoff = this.flying;
    for (let y = 0; y < this.rows; y++) {
      let xoff = 0;
      for (let x = 0; x < this.cols; x++) {
        this.terrain[x][y] = map(app.noise(xoff, yoff), 0, 1, -80, 80) * this.pRelief.value * (1 + app.analyzer.bass * this.pPunch.value);
        xoff = Math.fround(xoff + Math.fround(0.15)); // fps-ok: spacing between terrain samples, not motion
      }
      yoff = Math.fround(yoff + Math.fround(0.15)); // fps-ok: spacing between terrain samples, not motion
    }

    pg.background(5, 5, 20); // Deep dark blue background

    // Draw Retrowave Sun in the distance
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), pg.height * 0.35, -500);
    this.drawSun(pg);
    pg.popMatrix();

    // Draw Grid
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2) + 100);
    pg.rotateX(this.pTilt.value);
    pg.translate(int(-this.w / 2), int(-this.h / 2));

    pg.strokeWeight(1.5);
    for (let y = 0; y < this.rows - 1; y++) {
      // Color based on row position (gradient pink→cyan) - set once per row,
      // not per vertex, to avoid GPU state flush on every vertex.
      const t = y / (this.rows - 1);
      // A scan line moves with the noise field (0.15 noise units per row).
      const scan = pow(max(0, cos(((this.flying + y * 0.15) * TWO_PI) / 3)), 12);
      pg.stroke(lerp(255 * t, 255, scan), lerp(255 * (1 - t), 255, scan), 255, 95 + 105 * t + 55 * scan);
      pg.beginShape(TRIANGLE_STRIP);
      for (let x = 0; x < this.cols; x++) {
        pg.vertex(x * this.scale, y * this.scale, this.terrain[x][y]);
        pg.vertex(x * this.scale, (y + 1) * this.scale, this.terrain[x][y + 1]);
      }
      pg.endShape();
    }
    pg.popMatrix();

    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── top-left HUD ──────────────────────────────────────────────────────
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const mg = 6 * app.uiScale();
    pg.fill(0, 140);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 280 * app.uiScale(), mg * 2 + lh * 2);
    pg.fill(255, 220, 120);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Cyber Grid  (bass-driven scroll)', 12, 8 + mg);
    pg.fill(200, 200, 200);
    pg.text('terrain height ∝ bass energy', 12, 8 + mg + lh);
    pg.popStyle();
  }

  drawSun(pg: PGraphics): void {
    pg.noStroke();
    const layers = 25;
    for (let i = 0; i < layers; i++) {
      const r = 500 - i * 8;
      // Gradient from orange to magenta
      const inter = map(i, 0, layers, 0, 1);
      const c = pg.lerpColor(app.g.color(255, 200, 0), app.g.color(255, 0, 100), inter);
      pg.fill(c, 150 - i * 5);
      pg.ellipse(0, 0, r, r);
    }
    // Sun scanlines
    pg.stroke(5, 5, 20);
    pg.strokeWeight(4);
    for (let i = -250; i < 250; i += 20) {
      if (i > 0) {
        pg.line(-300, i, 300, i);
      }
    }
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  onEnter(): void {}

  onExit(): void {}

  applyController(c: Controller): void {
    // Generic spine mapping: LX=speed, LY=height, RX=bass punch, RY=tilt, A=reset.
    routeParamsToSticks(c, this.params);
  }

  handleKey(k: string): void {
    handleParamKey(k); // < > select knob, - + nudge (when invoked by operator)
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Cyber Grid Scene ===',
      '// Logic: Scrolling Noise Terrain',
      'z = noise(x, y + time) * bass',
      'render(TRIANGLE_STRIP)',
      'sun = layered_gradient_ellipses',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
