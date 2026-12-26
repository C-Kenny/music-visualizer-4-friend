import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  CENTER,
  CLOSE,
  CORNER,
  CORNERS,
  HALF_PI,
  LEFT,
  PGraphics,
  TOP,
  TWO_PI,
  constrain,
  int,
  map,
  max,
  min,
  nf,
  radians,
} from '../processing/index';

// 2D emblem-inspired scene (keeps class name so existing calls still work)
// Uses `h3_emblem` as a color reference only (not textured)
// Activated by pressing '3' (config.STATE = 3).

export class Shapes3DScene extends IScene {
  angle = 0.0;
  continuousAngle = 0.0; // replaces logicalFrameCount * 0.0006 drift
  blades = 8;
  pulse = 0.0;
  // runtime-adjustable parameters
  plateScale = 1.0; // multiplier for plate size
  finWidthOverride = 0; // if <=0, computed from plateSize
  pulseSensitivity = 0.5; // multiplier for audio pulse effect
  baseR = 200;
  baseG = 28;
  baseB = 28;

  constructor() {
    super();
  }

  // runtime setters
  incrementBlades(delta: number): void {
    this.blades = max(3, this.blades + delta);
  }

  setBlades(b: number): void {
    this.blades = constrain(b, 3, 64);
  }

  adjustFinWidth(delta: number): void {
    this.finWidthOverride = max(2, this.finWidthOverride + delta);
  }

  setFinWidth(w: number): void {
    this.finWidthOverride = constrain(w, 2, max(16, app.sceneBuffer.width * 0.2));
  }

  adjustPlateScale(delta: number): void {
    this.plateScale = max(0.5, this.plateScale + delta);
  }

  setPlateScale(s: number): void {
    this.plateScale = constrain(s, 0.5, 4.0);
  }

  adjustPulseSensitivity(delta: number): void {
    this.pulseSensitivity = max(0.05, this.pulseSensitivity + delta);
  }

  setPulseSensitivity(s: number): void {
    this.pulseSensitivity = constrain(s, 0.05, 2.0);
  }

  drawScene(pg: PGraphics): void {
    // center scene
    pg.translate(pg.width / 2.0, pg.height / 2.0);

    // audio-driven pulse
    if (beatOnce()) {
      this.pulse = 1.0;
      this.angle += 0.18;
    }
    this.pulse *= decay(0.86);
    this.continuousAngle += stepAt60(0.0006);

    const radius = min(pg.width, pg.height) * 0.22;
    // gentle rotation for the whole emblem

    // compute sizes used across blocks
    const plateSize = radius * 1.4 * this.plateScale;

    // gentle rotation for the whole emblem
    pg.rotate(this.angle + this.continuousAngle);
    // background plate (rotated square -> diamond) - darker for contrast
    pg.pushMatrix();
    pg.rotate(radians(45));
    pg.noStroke();
    pg.fill(185); // slightly darker gray to increase contrast with white diamonds
    pg.rectMode(CENTER);
    pg.rect(0, 0, plateSize, plateSize);
    pg.popMatrix();

    // outer radial fins (2D bars) that pulse with audio - uniform, long and narrow
    pg.pushMatrix();
    pg.noStroke();
    const finBase = radius * 0.45;
    const finLen = radius * (1.05 + this.pulse * this.pulseSensitivity); // long
    const finWidth = this.finWidthOverride > 0 ? this.finWidthOverride : max(8, int(plateSize * 0.06)); // narrow, consistent
    pg.fill(245); // off-white to avoid pure white glare
    for (let i = 0; i < this.blades; i++) {
      pg.pushMatrix();
      const a = (TWO_PI * i) / this.blades;
      pg.rotate(a); // precise alignment
      // draw main rectangular fin (precise alignment)
      pg.rectMode(CORNERS);
      pg.rect(finBase, -finWidth * 0.5, finLen, finWidth * 0.5);
      // tapered tip (triangle) for a sharper silhouette
      pg.beginShape();
      pg.vertex(finLen, -finWidth * 0.6);
      pg.vertex(finLen + finWidth * 0.9, 0);
      pg.vertex(finLen, finWidth * 0.6);
      pg.endShape(CLOSE);
      pg.popMatrix();
    }
    pg.popMatrix();

    // four corner off-white diamonds (less aggressive white)
    pg.pushMatrix();
    pg.noStroke();
    pg.fill(250, 250, 250);
    const dOff = plateSize * 0.35;
    const dSize = plateSize * 0.45;
    for (let k = 0; k < 4; k++) {
      pg.pushMatrix();
      pg.rotate(k * HALF_PI);
      pg.translate(dOff, 0);
      pg.rotate(radians(45));
      pg.rectMode(CENTER);
      pg.rect(0, 0, dSize, dSize);
      pg.popMatrix();
    }
    pg.popMatrix();

    // central red ring and petal elements inspired by emblem
    pg.pushMatrix();
    // add subtle inner shadow under center to separate layers
    pg.noStroke();
    pg.fill(0, 0, 0, 40);
    pg.ellipse(0, 0, plateSize * 0.38, plateSize * 0.38);

    // ring
    pg.stroke(max(0, this.baseR - 20), max(0, this.baseG - 10), max(0, this.baseB - 10));
    pg.strokeWeight(6);
    pg.noFill();
    const ringSize = plateSize * 0.6 * (1.0 + this.pulse * 0.12);
    pg.ellipse(0, 0, ringSize, ringSize);

    // petals / star-like shapes (sharper polygonal forms)
    pg.noStroke();
    pg.fill(this.baseR, this.baseG, this.baseB);
    for (let p = 0; p < 4; p++) {
      pg.pushMatrix();
      pg.rotate(p * HALF_PI + radians(22.5));
      const px1 = ringSize * 0.12;
      const px2 = ringSize * 0.42;
      pg.beginShape();
      pg.vertex(px1, -ringSize * 0.06);
      pg.vertex(px2, 0);
      pg.vertex(px1, ringSize * 0.06);
      pg.vertex(px1 * 0.3, 0);
      pg.endShape(CLOSE);
      pg.popMatrix();
    }

    // small inner dark disc
    pg.fill(30);
    pg.ellipse(0, 0, ringSize * 0.22, ringSize * 0.22);
    pg.popMatrix();

    // (relative debug overlay removed; using absolute overlay below)

    if (app.showsHud) {
      // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
      // Absolute-position debug overlay (reset matrix to draw in screen coords)
      pg.pushMatrix();
      pg.resetMatrix();
      pg.pushStyle();
      const finWPreview = this.finWidthOverride > 0 ? this.finWidthOverride : max(8, int(plateSize * 0.06));
      const ts = 12 * app.uiScale();
      const lh = ts * 1.3;
      const margin = 4 * app.uiScale();
      pg.fill(0, 160);
      pg.rectMode(CORNER);
      pg.rect(8, 8, 270 * app.uiScale(), margin + lh * 5);
      pg.fill(255);
      pg.textSize(ts);
      pg.textAlign(LEFT, TOP);
      pg.text('Scene: Shapes3DScene', 12, 8 + margin);
      pg.text('blades: ' + this.blades, 12, 8 + margin + lh);
      pg.text('plateScale: ' + nf(this.plateScale, 1, 2), 12, 8 + margin + lh * 2);
      pg.text('finWidth: ' + nf(finWPreview, 1, 1), 12, 8 + margin + lh * 3);
      pg.text('pulseSens: ' + nf(this.pulseSensitivity, 1, 2), 12, 8 + margin + lh * 4);
      pg.popStyle();
      pg.popMatrix();
    }
    pg.rectMode(CORNER); // restore after CENTER/CORNERS usage above
  }

  onEnter(): void {
    app.g.background(0);
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    // controller.* values are mapped to screen coords (0..width or 0..height) by Controller
    // normalize them back to -1..1 before mapping to scene params
    const nx = map(c.rx, 0, app.width, -1, 1);
    const ny = map(c.ry, 0, app.height, -1, 1);
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);

    const bladesFromStick = int(map(nx, -1, 1, 4, 12));
    this.setBlades(bladesFromStick);

    const finW = map(ly, -1, 1, 8, min(app.sceneBuffer.width, app.sceneBuffer.height) * 0.08);
    this.setFinWidth(finW);

    const plateS = map(lx, -1, 1, 0.8, 1.6);
    this.setPlateScale(plateS);

    const pulseS = map(ny, -1, 1, 0.2, 1.2);
    this.setPulseSensitivity(pulseS);
  }

  handleKey(k: string): void {
    if (k === 'k') this.incrementBlades(-1);
    else if (k === 'K') this.incrementBlades(1);
    else if (k === '[') this.adjustFinWidth(-2);
    else if (k === ']') this.adjustFinWidth(2);
    else if (k === ',') this.adjustPlateScale(-0.05);
    else if (k === '.') this.adjustPlateScale(0.05);
    else if (k === 'u') this.adjustPulseSensitivity(-0.05);
    else if (k === 'U') this.adjustPulseSensitivity(0.05);
  }

  getCodeLines(): string[] {
    return [
      '=== 3D-Style Shapes (Emblem) ===',
      '// Logic: Symmetrical fins pulse with audio energy',
      'fin_length = radius * (1.0 + pulse * sensitivity)',
      'rotation = config.logicalFrameCount * speed + onset_kick',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
