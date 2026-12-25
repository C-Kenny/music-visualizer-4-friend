import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, decay, ease } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { CORNER, HSB, LEFT, PGraphics, RGB, TOP, ceil, constrain, lerp, map, max, min, nf, round, sin, sqrt } from '../processing/index';
import { BezierHeart } from './bezier-heart';

export class HeartGridScene extends IScene {
  primaryHeart!: BezierHeart;
  secondaryHeart!: BezierHeart;

  heartBeatDecay = 0;
  heartHue = 0;
  heartTargetHue = 0;
  heartZoom = 1.0;
  heartFocusNX = 0.0;
  heartFocusNY = 0.0;

  // Both sticks are already busy (grid density, zoom+pan), so these live on
  // the triggers instead - still on the SceneParam spine for keyboard/web.
  pFlash = new SceneParam('flash', 'Beat Flash', 0.3, 2.5, 1);
  pBreath = new SceneParam('breath', 'Breath Amount', 0, 2.5, 1);
  params: SceneParam[] = [this.pFlash, this.pBreath];

  constructor() {
    super();
    this.primaryHeart = new BezierHeart(0.0, 0.25, 300);
    this.secondaryHeart = new BezierHeart(0.0, 0.25, 300);
  }

  applyController(c: Controller): void {
    const leftStickNormalizedX = map(c.lx, 0, app.width, -1, 1);
    app.config.HEART_COLS = constrain(round(map(leftStickNormalizedX, -1, 1, 3, 15)), 3, 15);

    const rightStickNormalizedX = map(c.rx, 0, app.width, -1, 1);
    const rightStickNormalizedY = map(c.ry, 0, app.height, -1, 1);
    const rightStickMagnitude = sqrt(rightStickNormalizedX * rightStickNormalizedX + rightStickNormalizedY * rightStickNormalizedY);
    if (rightStickMagnitude > 0.15) {
      this.heartZoom = min(this.heartZoom + 0.02, 3.5);
      this.heartFocusNX = lerp(this.heartFocusNX, rightStickNormalizedX, 0.04);
      this.heartFocusNY = lerp(this.heartFocusNY, rightStickNormalizedY, 0.04);
    } else {
      this.heartZoom = max(this.heartZoom - 0.015, 1.0);
      this.heartFocusNX *= 0.95;
      this.heartFocusNY *= 0.95;
    }

    if (c.lt > 0.15) this.pFlash.nudgeNorm(-0.02 * c.lt);
    if (c.rt > 0.15) this.pFlash.nudgeNorm(0.02 * c.rt);
    // Held (not JustPressed) - a sustained modifier, per the held-vs-edge rule.
    if (c.xButton) this.pBreath.nudgeNorm(-0.02);
    if (c.yButton) this.pBreath.nudgeNorm(0.02);
    if (c.aJustPressed) for (const q of this.params) q.reset();
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.background(0);

    const HEART_NATIVE_WIDTH = 831.0;
    const HEART_NATIVE_HEIGHT = 562.0;
    const baseScale = pg.width / (app.config.HEART_COLS * HEART_NATIVE_WIDTH);
    const cellH = HEART_NATIVE_HEIGHT;
    const rows = ceil(pg.height / (cellH * baseScale)) + 1;

    const breath = sin(animationFrames() * 0.03) * 12 * this.pBreath.value;

    if (beatOnce()) {
      this.heartBeatDecay = 35.0 * this.pFlash.value;
      this.heartTargetHue = (this.heartTargetHue + app.random(60, 120)) % 360;
    }
    this.heartBeatDecay *= decay(0.95);

    let hueDiff = this.heartTargetHue - this.heartHue;
    if (hueDiff > 180) hueDiff -= 360;
    if (hueDiff < -180) hueDiff += 360;
    this.heartHue = (this.heartHue + hueDiff * ease(0.012) + 360) % 360;

    pg.colorMode(HSB, 360, 255, 255);
    const c0 = pg.color(this.heartHue, 210, 220);
    const c1 = pg.color((this.heartHue + 180) % 360, 210, 220);
    pg.colorMode(RGB, 255);
    this.primaryHeart.fillRed = app.g.red(c0);
    this.primaryHeart.fillGreen = app.g.green(c0);
    this.primaryHeart.fillBlue = app.g.blue(c0);
    this.secondaryHeart.fillRed = app.g.red(c1);
    this.secondaryHeart.fillGreen = app.g.green(c1);
    this.secondaryHeart.fillBlue = app.g.blue(c1);

    app.config.HEART_PULSE = breath + this.heartBeatDecay;

    const focusX = pg.width / 2.0 + this.heartFocusNX * pg.width * 0.25;
    const focusY = pg.height / 2.0 + this.heartFocusNY * pg.height * 0.25;
    pg.pushMatrix();
    pg.translate(focusX, focusY);
    pg.scale(this.heartZoom);
    pg.translate(-focusX, -focusY);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < app.config.HEART_COLS; col++) {
        const xOff = col * HEART_NATIVE_WIDTH + 443.0;
        const yOff = row * HEART_NATIVE_HEIGHT;
        const heart = (row + col) % 2 === 0 ? this.primaryHeart : this.secondaryHeart;
        heart.drawHeart(pg, xOff, yOff, baseScale);
      }
    }
    pg.popMatrix();

    if (app.config.DRAW_WAVEFORM) {
      this.drawOscilloscope(pg, focusX, focusY, this.heartZoom);
    }

    if (this.heartZoom > 1.05) {
      this.drawHeartFocus(pg, focusX, focusY);
    }

    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── top-left HUD ──────────────────────────────────────────────────────
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const mg = 6 * app.uiScale();
    pg.fill(0, 140);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 310 * app.uiScale(), mg * 2 + lh * 3);
    pg.fill(255, 220, 120);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Heart Grid  (cols: ' + app.config.HEART_COLS + '  zoom: ' + nf(this.heartZoom, 1, 2) + 'x)', 12, 8 + mg);
    pg.fill(200, 200, 200);
    pg.text('L ↔ columns   R stick zoom & pan', 12, 8 + mg + lh);
    pg.text('flash ' + nf(this.pFlash.value, 1, 2) + ' (LT/RT)  breath ' + nf(this.pBreath.value, 1, 2) + ' (X/Y)', 12, 8 + mg + lh * 2);
    pg.popStyle();
  }

  drawOscilloscope(pg: PGraphics, focusX: number, focusY: number, zoom: number): void {
    pg.pushStyle();
    pg.stroke(255);
    pg.strokeWeight(1.0);
    pg.noFill();
    const bSize = app.audio.bufferSize();
    pg.pushMatrix();
    pg.translate(focusX, focusY);
    pg.scale(zoom);
    pg.translate(-focusX, -focusY);
    pg.translate(0, pg.height / 2.0);
    pg.beginShape();
    for (let i = 0; i < bSize; i += 8) {
      const x = map(i, 0, bSize, 0, pg.width);
      const y = app.audio.leftSample(i) * 150;
      pg.vertex(x, y);
    }
    pg.endShape();
    pg.popMatrix();
    pg.popStyle();
  }

  drawHeartFocus(pg: PGraphics, focusX: number, focusY: number): void {
    pg.pushStyle();
    pg.noFill();
    pg.stroke(255, 100);
    pg.strokeWeight(2);
    pg.ellipse(focusX, focusY, 20, 20);
    pg.line(focusX - 30, focusY, focusX - 10, focusY);
    pg.line(focusX + 10, focusY, focusX + 30, focusY);
    pg.line(focusX, focusY - 30, focusX, focusY - 10);
    pg.line(focusX, focusY + 10, focusX, focusY + 30);
    pg.popStyle();
  }

  onEnter(): void {
    app.g.background(0);
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === '[') {
      app.config.HEART_COLS = max(1, app.config.HEART_COLS - 1);
      return;
    } else if (k === ']') {
      app.config.HEART_COLS = min(10, app.config.HEART_COLS + 1);
      return;
    }
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Grid columns (3–15)'),
      new ControllerLayout('RStick', 'Zoom & pan focus point'),
      new ControllerLayout('LT/RT', 'Beat flash intensity'),
      new ControllerLayout('X/Y (hold)', 'Breath amount down/up'),
      new ControllerLayout('A', 'Reset flash/breath to default'),
      new ControllerLayout('[ ]', 'Decrease/increase columns'),
    ];
  }

  getCodeLines(): string[] {
    return [
      '=== Heart Grid Scene ===',
      '// Logic: Bezier-curve hearts in a dynamic grid',
      'cols = lerp(cols, target_cols, 0.1)',
      'beat = onset ? flash : decay',
    ];
  }
}
