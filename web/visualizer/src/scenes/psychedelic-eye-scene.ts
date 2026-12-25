import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { ShaderCanvas } from '../core/shader-canvas';
import { BLEND, CORNER, PGraphics, PShader, TWO_PI, abs, lerp, loadShader } from '../processing/index';

// Scene 38. The pupil stretches a woven iris inside a luminous almond.
export class PsychedelicEyeScene extends IScene {
  // ── Config ────────────────────────────────────────────────────────────────
  geoMode = 0; // 0 hex, 1 triangle, 2 circle mandala
  colorMode_ = 0;
  hueShift = 0;
  targetHue = 0;
  detailLevel = 1.0;
  targetDetail = 1.0;

  colorSchemes: Float32Array[] = [
    Float32Array.of(200, 280, 50),
    Float32Array.of(25, 350, 170),
    Float32Array.of(300, 200, 60),
    Float32Array.of(120, 60, 300),
    Float32Array.of(0, 180, 270),
  ];
  // Blue-violet-gold (classic Grey)
  // Amber-crimson-teal
  // Purple-blue-orange
  // Green-yellow-magenta
  // Red-cyan-indigo

  readonly eyeCanvas = new ShaderCanvas();
  eyeShader!: PShader;
  spin = 0;

  rendersEveryFrame(): boolean {
    return true;
  }
  needsWarmUp(): boolean {
    return true;
  }

  onExit(): void {}

  onEnter(): void {
    if (this.eyeShader == null) this.eyeShader = loadShader('shaders/psychedelic_eye.glsl');
    // Bound fragment cost at a quarter of the venue pixel count.
    this.eyeCanvas.pinnedStep = 2;
    this.eyeCanvas.restartClock();
  }

  warmUp(pg: PGraphics): void {
    this.onEnter();
    pg.beginDraw();
    try {
      this.drawScene(pg);
    } finally {
      pg.endDraw();
    }
  }

  applyController(c: Controller): void {
    const ly = 1.0 - c.ly / app.height;
    this.targetDetail = lerp(0.4, 2.0, ly);

    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    if (abs(rx) > 0.08) this.targetHue = (this.targetHue + rx * 150 * (1.0 / 60.0) + 360) % 360;

    if (c.lbJustPressed) {
      this.colorMode_ = (this.colorMode_ - 1 + this.colorSchemes.length) % this.colorSchemes.length;
    }
    if (c.rbJustPressed) {
      this.colorMode_ = (this.colorMode_ + 1) % this.colorSchemes.length;
    }
    if (c.bJustPressed) {
      this.geoMode = (this.geoMode + 1) % 3;
    }
    if (c.aJustPressed) {
      this.colorMode_ = 0;
      this.targetHue = 0;
      this.targetDetail = 1.0;
      this.geoMode = 0;
    }
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.colorMode_ = (this.colorMode_ - 1 + this.colorSchemes.length) % this.colorSchemes.length;
        break;
      case ']':
        this.colorMode_ = (this.colorMode_ + 1) % this.colorSchemes.length;
        break;
      case 'g':
      case 'G':
        this.geoMode = (this.geoMode + 1) % 3;
        break;
    }
  }

  drawScene(pg: PGraphics): void {
    if (this.eyeShader == null) this.onEnter();
    this.hueShift = this.lerpAngle(this.hueShift, this.targetHue, ease(0.03));
    this.detailLevel = lerp(this.detailLevel, this.targetDetail, ease(0.08));
    this.spin = (this.spin + frameClock.frameSeconds * (0.12 + 0.55 * this.eyeCanvas.smoothMid)) % TWO_PI;
    const palette = this.colorSchemes[this.colorMode_];
    this.eyeShader.set(
      'u_hues',
      (palette[0] + this.hueShift) / 360.0,
      (palette[1] + this.hueShift) / 360.0,
      (palette[2] + this.hueShift) / 360.0,
    );
    this.eyeShader.set('u_style', this.spin, this.detailLevel, this.geoMode, app.config.calmFactor());
    pg.pushStyle();
    try {
      pg.imageMode(CORNER);
      pg.blendMode(BLEND);
      this.eyeCanvas.draw(pg, this.eyeShader, null);
    } finally {
      pg.popStyle();
    }
  }

  lerpAngle(a: number, b: number, t: number): number {
    const diff = ((b - a + 540) % 360) - 180;
    return (a + diff * t + 360) % 360;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Psychedelic Eye ===',
      '  (after Alex Grey)',
      '',
      'Bass stretches the iris.',
      'Mids spin the geometry.',
      'Highs illuminate the fibres.',
      'Beats send a wave',
      'from pupil to rim.',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LB / RB', 'Color scheme'),
      new ControllerLayout('LStick ↕', 'Iris detail'),
      new ControllerLayout('RStick ↔', 'Hue rotation'),
      new ControllerLayout('A', 'Reset'),
      new ControllerLayout('B', 'Geometry mode'),
    ];
  }
}
