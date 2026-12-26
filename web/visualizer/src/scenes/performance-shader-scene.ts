import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { frameClock, millis } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { ShaderCanvas } from '../core/shader-canvas';
import { CORNER, PGraphics, PShader, exp, int, lerp, loadShader, max, min } from '../processing/index';

// Shared transport and four physical axes. All controls use the same bounded
// params as phone sliders, so switching input devices keeps the current pose.
export abstract class PerformanceShaderScene extends IScene {
  // Motion is timed by dt, so it draws on every display refresh (144 Hz venues).
  rendersEveryFrame(): boolean {
    return true;
  }
  // The D-pad drives the scene's own controls, not the global background toggles.
  claimsDpad(): boolean {
    return true;
  }
  readonly canvas = new ShaderCanvas();
  knobs!: SceneParam[];
  uniforms!: SceneParam[]; // Speed is integrated here, not in the shader.
  file!: string;
  mapping!: string;
  accentLabel!: string;
  xLabel!: string;
  yLabel!: string;
  reverse = false;
  effectX = false;
  effectY = false;
  mixX = 0;
  mixY = 0;
  pulseAge = 2;
  direction = 1;
  tintAngle = 0;
  glow = 1;
  readonly keys = 'jkyudferJK';
  program!: PShader;
  phase = 0;
  lastMs = 0;

  constructor(file: string, mapping: string, knobs: SceneParam[], accentLabel: string, xLabel: string, yLabel: string) {
    super();
    this.accentLabel = accentLabel;
    this.xLabel = xLabel;
    this.yLabel = yLabel;
    this.file = file;
    this.mapping = mapping;
    this.knobs = knobs;
    this.uniforms = [knobs[0], knobs[1], knobs[2], knobs[4]];
  }

  needsWarmUp(): boolean {
    return true;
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

  onEnter(): void {
    if (this.program == null) this.program = loadShader('shaders/' + this.file + '.glsl');
    this.pulseAge = 2;
    this.canvas.restartClock();
    this.canvas.beatPulse = 0;
    this.lastMs = millis();
  }
  onExit(): void {}

  drawScene(pg: PGraphics): void {
    if (this.program == null) this.onEnter();
    const dt = frameClock.frameSeconds; // shared frame clock: nanosecond-exact, capped, pretend time in the speed test
    // Crossfade the two layers and brake through zero when reversing.
    const ease = 1 - exp(-5 * dt);
    this.mixX = lerp(this.mixX, this.effectX ? 1 : 0, ease);
    this.mixY = lerp(this.mixY, this.effectY ? 1 : 0, ease);
    this.direction = lerp(this.direction, this.reverse ? -1 : 1, ease);
    this.pulseAge = min(2, this.pulseAge + dt);
    this.program.set('u_layers', this.mixX, this.mixY);
    this.program.set('u_pulse', this.pulseAge);
    this.program.set('u_grade', this.tintAngle, this.glow);
    this.phase += dt * this.direction * this.knobs[3].value * (1 + this.canvas.smoothMid * 1.4);
    this.program.set('u_phase', this.phase);
    this.setSceneInputs(dt);
    pg.pushStyle();
    try {
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      this.canvas.draw(pg, this.program, this.uniforms);
    } finally {
      pg.popStyle();
    }
  }

  setSceneInputs(dt: number): void {}

  getParams(): SceneParam[] {
    return this.knobs;
  }
  applyController(c: Controller): void {
    routeParamsToSticks(c, this.knobs, false);
    if (c.aJustPressed) this.pulseAge = 0;
    if (c.bJustPressed) this.reverse = !this.reverse;
    // LB + X/Y belong to the global post-processing controls.
    if (!c.lbButton && c.xJustPressed) this.effectX = !this.effectX;
    if (!c.lbButton && c.yJustPressed) this.effectY = !this.effectY;
    if (c.dpadLeftHeld) this.tintAngle -= 0.045;
    if (c.dpadRightHeld) this.tintAngle += 0.045;
    if (c.dpadUpHeld) this.glow = min(2, this.glow + 0.025);
    if (c.dpadDownHeld) this.glow = max(0.2, this.glow - 0.025);
  }

  claimsKey(k: string): boolean {
    return this.keys.indexOf(k) >= 0 || 'xABDFYUER'.indexOf(k) >= 0;
  }
  handleKey(k: string): void {
    const i = this.keys.indexOf(k);
    if (i >= 0) this.knobs[int(i / 2)].nudgeNorm(i % 2 === 0 ? -0.05 : 0.05);
    switch (k) {
      case 'A':
        this.pulseAge = 0;
        break;
      case 'B':
        this.reverse = !this.reverse;
        break;
      case 'D':
        this.effectX = !this.effectX;
        break;
      case 'F':
        this.effectY = !this.effectY;
        break;
      case 'Y':
        this.tintAngle -= 0.2;
        break;
      case 'U':
        this.tintAngle += 0.2;
        break;
      case 'E':
        this.glow = max(0.2, this.glow - 0.1);
        break;
      case 'R':
        this.glow = min(2, this.glow + 0.1);
        break;
      case 'x':
        for (const p of this.knobs) p.reset();
        this.reverse = this.effectX = this.effectY = false;
        this.pulseAge = 2;
        this.tintAngle = 0;
        this.glow = 1;
        break;
    }
  }
  getCodeLines(): string[] {
    return [
      this.file + '.glsl',
      this.mapping,
      'j/k ' + this.knobs[0].label + '   y/u ' + this.knobs[1].label,
      'd/f ' + this.knobs[2].label + '   e/r Speed   J/K ' + this.knobs[4].label,
      'A ' + this.accentLabel + '   B Reverse   D ' + this.xLabel + '   F ' + this.yLabel,
      'Y/U Hue   E/R Glow   x Reset',
    ];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', this.knobs[0].label + ' / ' + this.knobs[1].label),
      new ControllerLayout('RStick', this.knobs[2].label + ' / Speed'),
      new ControllerLayout('LT', this.knobs[4].label + ' -'),
      new ControllerLayout('RT', this.knobs[4].label + ' +'),
      new ControllerLayout('D-pad', 'Hue / glow'),
      new ControllerLayout('A', this.accentLabel),
      new ControllerLayout('B', 'Reverse'),
      new ControllerLayout('X', this.xLabel),
      new ControllerLayout('Y', this.yLabel),
    ];
  }
}
