import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, ease, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { BLEND, HSB, PGraphics, PVector, RGB, TWO_PI, abs, cos, int, lerp, max, nf, round, sin } from '../processing/index';

/**
 * SacredGeometryScene
 *
 * Procedural geometric patterns: Flower of Life and Metatron's Cube.
 * Responds to frequency bands by increasing layering and complexity.
 */
export class SacredGeometryScene extends IScene implements IForeground {
  rotation = 0;
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  geometryType = 0; // 0: Flower, 1: Metatron, 2: Seed, 3: Torus

  // A is already reserved (cycles geometryType) so sticks are mapped by hand
  // below rather than via routeParamsToSticks' default A-reset binding.
  pSpin = new SceneParam('spin', 'Rotation Speed', -2, 2, 1);
  pScale = new SceneParam('scale', 'Pattern Scale', 0.5, 2.0, 1);
  pHue = new SceneParam('hue', 'Hue Shift', 0, 360, 0);
  pDepth = new SceneParam('depth', 'Detail', 1, 4, 3);
  params: SceneParam[] = [this.pSpin, this.pScale, this.pHue, this.pDepth];

  constructor() {
    super();
  }

  onEnter(): void {
    this.rotation = 0;
  }
  onExit(): void {}

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  fgLabel(): string {
    return 'Sacred Geometry';
  }

  drawScene(pg: PGraphics): void {
    pg.background(5, 5, 10);
    this.drawForeground(pg);
    this.drawHUD(pg);
  }

  drawForeground(pg: PGraphics): void {
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));

    this.rotation += stepAt60(app.analyzer.rotDir * (0.005 + this.sMid * 0.02) * this.pSpin.value);

    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));
    pg.rotate(this.rotation);

    pg.noFill();
    pg.strokeWeight(1.5 + this.sHigh * 2.5);

    if (this.geometryType === 0) {
      // Always draw all levels up to pDepth; deeper levels fade in with bass
      const baseR = (80 + this.sBass * 30) * this.pScale.value;
      this.drawFlowerOfLife(pg, 0, 0, baseR, round(this.pDepth.value));
    } else if (this.geometryType === 1) {
      this.drawMetatron(pg, (120 + this.sBass * 60) * this.pScale.value);
    } else if (this.geometryType === 2) {
      this.drawSeedOfLife(pg, (150 + this.sBass * 80) * this.pScale.value);
    } else if (this.geometryType === 3) {
      const detail = 12 + int(this.sMid * 20) + round((this.pDepth.value - 3) * 4);
      this.drawTorus(pg, (100 + this.sBass * 50) * this.pScale.value, max(4, detail));
    }
    pg.popMatrix();
    pg.popStyle();
    pg.blendMode(BLEND);
  }

  // Self-similar Flower of Life: center circle + 6 petals at radius r,
  // each petal containing its own sub-flower at half scale.
  // depth=3 is the outermost (always visible).
  // depth=2 fades in with mid energy.
  // depth=1 fades in with bass - the "innermost bloom".
  drawFlowerOfLife(pg: PGraphics, cx: number, cy: number, r: number, depth: number): void {
    if (depth <= 0 || r < 5) return;

    // Alpha per level: outer always on, inner driven by audio
    let alpha: number;
    if (depth === 3) alpha = 180;
    else if (depth === 2) alpha = 30 + this.sMid * 170;
    else alpha = this.sBass * 140; // 0..140 with bass
    // 30..200 with mids

    if (alpha < 4) return; // skip invisible levels

    const hue = (180 + (3 - depth) * 50 + animationFrames() * 0.2 + this.pHue.value) % 360;
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.stroke(hue, 210, 255, alpha);
    pg.colorMode(RGB, 255);

    pg.ellipse(cx, cy, r * 2, r * 2);

    for (let i = 0; i < 6; i++) {
      const angle = (TWO_PI * i) / 6.0;
      const px = cx + cos(angle) * r;
      const py = cy + sin(angle) * r;
      pg.ellipse(px, py, r * 2, r * 2);
      this.drawFlowerOfLife(pg, px, py, r * 0.5, depth - 1);
    }
  }

  drawMetatron(pg: PGraphics, r: number): void {
    const centers: PVector[] = new Array<PVector>(13).fill(null);
    centers[0] = new PVector(0, 0);

    // 6 around center
    for (let i = 0; i < 6; i++) {
      const angle = (TWO_PI * i) / 6.0;
      centers[i + 1] = new PVector(cos(angle) * r, sin(angle) * r);
    }

    // 6 more in outer ring
    for (let i = 0; i < 6; i++) {
      const angle = (TWO_PI * i) / 6.0;
      centers[i + 7] = new PVector(cos(angle) * r * 2, sin(angle) * r * 2);
    }

    pg.colorMode(HSB, 360, 255, 255, 255);
    // Draw all connecting lines
    pg.stroke((60 + this.pHue.value) % 360, 255, 255, 100);
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        pg.line(centers[i].x, centers[i].y, centers[j].x, centers[j].y);
      }
    }

    // Draw circles at centers
    for (let i = 0; i < centers.length; i++) {
      const size = i === 0 ? r * 0.8 : r * 0.6;
      pg.stroke((200 + this.pHue.value) % 360, 255, 255, 200);
      pg.ellipse(centers[i].x, centers[i].y, size, size);
    }
    pg.colorMode(RGB, 255);
  }

  drawSeedOfLife(pg: PGraphics, r: number): void {
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.stroke((180 + this.pHue.value) % 360, 255, 255, 200);
    pg.ellipse(0, 0, r * 2, r * 2);
    for (let i = 0; i < 6; i++) {
      const angle = (TWO_PI * i) / 6.0;
      pg.stroke((180 + i * 15 + this.pHue.value) % 360, 255, 255, 180);
      pg.ellipse(cos(angle) * r, sin(angle) * r, r * 2, r * 2);
    }
    pg.colorMode(RGB, 255);
  }

  drawTorus(pg: PGraphics, r: number, detail: number): void {
    pg.strokeWeight(1.0 + this.sHigh * 1.5);
    pg.colorMode(HSB, 360, 255, 255, 255);
    for (let i = 0; i < detail; i++) {
      const angle = (TWO_PI * i) / detail;
      const x = cos(angle) * r * 0.5;
      const y = sin(angle) * r * 0.5;
      pg.stroke((180 + i * (180.0 / detail) + animationFrames() + this.pHue.value) % 360, 255, 255, 120);
      pg.ellipse(x, y, r * 1.5, r * 1.5);
    }
    pg.colorMode(RGB, 255);
  }

  drawHUD(pg: PGraphics): void {
    pg.resetMatrix();
    let typeName = 'Flower of Life';
    if (this.geometryType === 1) typeName = "Metatron's Cube";
    if (this.geometryType === 2) typeName = 'Seed of Life';
    if (this.geometryType === 3) typeName = 'Tube Torus';
    app.sceneHUD(pg, 'Sacred Geometry', [
      'Type: ' + typeName,
      'A (controller) or SPACE to cycle',
      'spin ' +
        nf(this.pSpin.value, 1, 2) +
        '  scale ' +
        nf(this.pScale.value, 1, 2) +
        '  hue ' +
        nf(this.pHue.value, 0, 0) +
        '  detail ' +
        round(this.pDepth.value),
    ]);
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.geometryType = (this.geometryType + 1) % 4;
    // A already cycles the type, so sticks are mapped by hand instead of
    // routeParamsToSticks (which would bind A to a knob reset).
    const dz = 0.12;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(lx) > dz) this.pSpin.nudgeNorm(lx * 0.02);
    if (abs(ly) > dz) this.pScale.nudgeNorm(-ly * 0.02);
    if (abs(rx) > dz) this.pHue.nudgeNorm(rx * 0.02);
    if (abs(ry) > dz) this.pDepth.nudgeNorm(-ry * 0.02);
  }
  handleKey(k: string): void {
    if (k === ' ') {
      this.geometryType = (this.geometryType + 1) % 4;
      return;
    }
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return ['Procedural Sacred Geometry', 'Hexagonal tiling + Metatron graph'];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A', 'Cycle geometry type'),
      new ControllerLayout('LStick ↔', 'Rotation speed'),
      new ControllerLayout('LStick ↕', 'Pattern scale'),
      new ControllerLayout('RStick ↔', 'Hue shift'),
      new ControllerLayout('RStick ↕', 'Detail (flower depth / torus segments)'),
    ];
  }
}
