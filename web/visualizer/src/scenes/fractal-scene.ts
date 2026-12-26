import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { ADD, BLEND, HSB, PGraphics, PI, RGB, ROUND, TWO_PI, abs, constrain, degrees, map, nf, pow } from '../processing/index';

export class FractalScene extends IScene {
  globalZoom = 0.0;
  globalRotation = 0.0;
  rotationSpeed = 0.005;
  symmetries = 6;
  shrinkFactor = 0.65;
  maxDepth = 6;
  baseAngle = PI / 4;
  paletteIndex = 0;

  paletteNames: string[] = ['Cosmic Bloom', 'Neon Synth', 'Vaporwave', 'Golden Ratio'];
  paletteHues: Float32Array = Float32Array.of(280, 180, 320, 40);

  constructor() {
    super();
  }

  applyController(c: Controller): void {
    // Right stick Y handles zooming in/out velocity
    const ry = map(c.ry, 0, app.height, -1, 1);
    if (abs(ry) > 0.1) {
      this.globalZoom -= ry * 0.05; // Pushing up (ry = -1) zooms in
    }

    // Right stick X handles global rotation speed
    const rx = map(c.rx, 0, app.width, -1, 1);
    if (abs(rx) > 0.1) {
      this.rotationSpeed = rx * 0.05;
    }

    // Left stick X handles the angle of the recursive branches
    const lx = map(c.lx, 0, app.width, -1, 1);
    if (abs(lx) > 0.1) {
      this.baseAngle = map(lx, -1, 1, PI / 12, PI / 2);
    }

    // Buttons
    if (c.aJustPressed) {
      this.symmetries = (this.symmetries % 8) + 3; // cycles 3..10
    }
    if (c.yJustPressed) this.cyclePalette();
    if (c.xJustPressed) {
      this.globalZoom = 0;
      this.rotationSpeed = 0.005;
    }
  }

  cyclePalette(): void {
    this.paletteIndex = (this.paletteIndex + 1) % this.paletteNames.length;
  }

  adjustZoom(delta: number): void {
    this.globalZoom += delta;
  }

  adjustRotationSpeed(delta: number): void {
    this.rotationSpeed += delta;
  }

  adjustAngle(delta: number): void {
    this.baseAngle = constrain(this.baseAngle + delta, PI / 12, PI / 2);
  }

  drawScene(pg: PGraphics): void {
    // Hard clear to prevent white blob
    pg.background(5, 5, 10);

    // Get frequencies
    const basRaw = app.analyzer.bass;
    const midRaw = app.analyzer.mid;
    const higRaw = app.analyzer.high;

    this.globalRotation += stepAt60(app.analyzer.rotDir * (this.rotationSpeed + higRaw * 0.01 * this.sign(this.rotationSpeed)));

    // Calculate dynamic properties
    const dynamicBaseLen = pg.height * 0.15 + basRaw * pg.height * 0.05; // Bass pumps the base length
    const dynamicAngle = this.baseAngle + (midRaw * PI) / 8; // Mid shifts the breathing angle

    pg.pushMatrix();
    pg.translate(pg.width / 2.0, pg.height / 2.0);

    // Infinite zoom illusion mechanics
    // Zoom scale mathematically loops when it crosses the shrinkFactor boundary
    // globalZoom is open-ended.
    let actualZoom = this.globalZoom % 1.0;
    if (actualZoom < 0) actualZoom += 1.0;

    // Calculate logarithmic scaling so zooming looks perfectly smooth
    // scale factor goes from 1.0 to (1.0 / shrinkFactor) gracefully
    const scaleFactor = pow(1.0 / this.shrinkFactor, actualZoom);
    pg.scale(scaleFactor);

    // Slowly rotate globally
    pg.rotate(this.globalRotation);

    pg.blendMode(ADD);

    // Draw the multi-symmetrical structure
    pg.colorMode(HSB, 360, 255, 255);
    for (let i = 0; i < this.symmetries; i++) {
      pg.pushMatrix();
      pg.rotate((TWO_PI * i) / this.symmetries);

      // Initial drawing states
      pg.strokeWeight(4);
      pg.strokeCap(ROUND);

      this.drawBranch(pg, dynamicBaseLen, dynamicAngle, this.maxDepth, 0, basRaw, midRaw, higRaw);
      pg.popMatrix();
    }
    pg.colorMode(RGB, 255);

    pg.blendMode(BLEND);
    pg.popMatrix();

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    this.drawHud(pg, basRaw, midRaw, higRaw);
  }

  drawBranch(
    pg: PGraphics,
    len: number,
    angle: number,
    depthRemaining: number,
    currentDepth: number,
    basRaw: number,
    midRaw: number,
    higRaw: number,
  ): void {
    if (depthRemaining <= 0) return;

    // Color shifting along the depth
    const hue = (this.paletteHues[this.paletteIndex] + currentDepth * 20 + higRaw * 40) % 360;
    const sat = 200 - currentDepth * 15;
    let bri = 255 - currentDepth * 10 + midRaw * 50;

    // High frequency jitter makes thin ends shine intensely
    if (depthRemaining === 1 && higRaw > 0.5) {
      bri = 255;
      pg.strokeWeight(8 * higRaw);
    } else {
      pg.strokeWeight(map(depthRemaining, 0, this.maxDepth, 0.5, 5));
    }

    // The deeper the recursion, the less alpha it gets, fading it in
    // This allows the infinite zoom trick to fade in new branches at the edge gracefully
    let depthAlphaFactor = map(depthRemaining, 1, 3, 0, 255);
    depthAlphaFactor = constrain(depthAlphaFactor, 0, 255);

    // Add pulsing alpha to the core based on bass
    const alpha = constrain(depthAlphaFactor + basRaw * 50, 0, 255);

    pg.stroke(hue, sat, bri, alpha);

    // Draw the branch
    pg.line(0, 0, 0, -len);

    // Move to end of branch to spawn children
    pg.translate(0, -len);

    // Recursive calls
    const newLen = len * this.shrinkFactor;

    // Right branch
    pg.pushMatrix();
    pg.rotate(angle);
    this.drawBranch(pg, newLen, angle, depthRemaining - 1, currentDepth + 1, basRaw, midRaw, higRaw);
    pg.popMatrix();

    // Left branch
    pg.pushMatrix();
    pg.rotate(-angle);
    this.drawBranch(pg, newLen, angle, depthRemaining - 1, currentDepth + 1, basRaw, midRaw, higRaw);
    pg.popMatrix();
  }

  sign(v: number): number {
    if (v < 0) return -1;
    if (v > 0) return 1;
    return 0;
  }

  drawHud(pg: PGraphics, low: number, mid: number, high: number): void {
    app.sceneHUD(pg, 'Recursive Fractal', [
      'low / mid / high: ' + nf(low, 1, 2) + ' / ' + nf(mid, 1, 2) + ' / ' + nf(high, 1, 2),
      'zoom: ' +
        nf(this.globalZoom, 1, 2) +
        '  rotate: ' +
        nf(this.rotationSpeed, 1, 3) +
        '  angle: ' +
        nf(degrees(this.baseAngle), 1, 1) +
        '°',
      'symmetries: ' + this.symmetries + '  palette: ' + this.paletteNames[this.paletteIndex],
      'A sym  Y palette  X reset  [ ] zoom  -/= rotate',
    ]);
  }
  onEnter(): void {
    this.globalZoom = 0;
    this.globalRotation = 0;
    app.g.background(5, 5, 10);
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  handleKey(k: string): void {
    if (k === '[') this.adjustZoom(-0.1);
    else if (k === ']') this.adjustZoom(0.1);
    else if (k === '-' || k === '_') this.adjustRotationSpeed(-0.01);
    else if (k === '=' || k === '+') this.adjustRotationSpeed(0.01);
    else if (k === 'y' || k === 'Y') this.cyclePalette();
    else if (k === 'x' || k === 'X') {
      this.globalZoom = 0;
      this.rotationSpeed = 0.005;
    } else if (k === 'a' || k === 'A') {
      this.symmetries = (this.symmetries % 8) + 3;
    }
  }

  getCodeLines(): string[] {
    return [
      '=== Recursive Fractal ===',
      '// Infinite zoom illusion via modulo and log-scaling',
      'actual_zoom = global_zoom % 1.0',
      'scale_factor = pow(1.0 / shrink_factor, actual_zoom)',
      'draw_branch(len * shrink_factor, angle + mid * offset)',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
