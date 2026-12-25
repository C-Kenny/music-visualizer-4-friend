import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { newTick, stepAt60, tickProgress } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { PGraphics, cos, int, map } from '../processing/index';
import { JavaRandom } from '../processing/java';

export class DeepSpaceScene extends IScene {
  // z = depth after the last tick's step
  // depth of the star and its streak tail this frame
  // Each star draws its new spot from its own random numbers, so stars
  // wrapping around in the same tick cannot take each other's numbers.

  // One logic tick: speed is in pixels per 60 Hz tick.
  // fps-tick: called only on newTick() in drawScene
  // keep the overshoot so the star's timing stays exact

  // ticksAhead: how far into the current tick this frame is (0..1). The
  // streak tail stays one tick behind (none on the tick a star wraps).
  // False when the star is about to wrap: nothing to draw this frame.

  stars: Star[] = new Array<Star>(800).fill(null);
  speed = 0;
  nebulaPhase = 0;

  // Live knobs - driven by controller sticks, keyboard, web sliders, or the
  // idle autopilot via the ParamRouter spine.
  pWarp = new SceneParam('warp', 'Warp Factor', 0.2, 3, 1);
  pStars = new SceneParam('stars', 'Star Density', 100, 800, 800);
  pNebula = new SceneParam('nebula', 'Nebula Glow', 0, 2.5, 1);
  pPulse = new SceneParam('pulse', 'Core Pulse', 0, 2.5, 1);
  params: SceneParam[] = [this.pWarp, this.pStars, this.pNebula, this.pPulse];

  constructor() {
    super();
    for (let i = 0; i < this.stars.length; i++) {
      this.stars[i] = new Star(i);
    }
  }

  // 8D audio: how far the warp's vanishing point may slide toward the sound,
  // as a fraction of screen size. Only kicks in while an orbit is detected.
  readonly VANISH_REACH_X = 0.18;
  readonly VANISH_REACH_Y = 0.07;

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.background(0);
    // When the mix circles the head, stars rush from where the sound sits:
    // pan slides the vanishing point left/right, and passing behind the
    // head lifts it (cos of the head angle is +1 in front, -1 behind).
    const vanishX = app.spatial.pan * pg.width * this.VANISH_REACH_X * app.spatial.orbitStrength;
    const vanishY = -cos(app.spatial.azimuth) * pg.height * this.VANISH_REACH_Y * app.spatial.orbitStrength;
    pg.translate(int(pg.width / 2) + vanishX, int(pg.height / 2) + vanishY);

    // Audio reactive speed
    this.speed = map(app.analyzer.master, 0, 1, 2, 50) * this.pWarp.value;
    if (app.analyzer.bass > 0.8) this.speed *= 2;

    // Draw Nebula clouds (noise-based)
    this.drawNebula(pg);

    const visibleStars = int(this.pStars.value);
    const stepNow = newTick();
    const ticksAhead = tickProgress();
    for (let i = 0; i < this.stars.length; i++) {
      if (stepNow) this.stars[i].stepTick(this.speed); // keep all moving so density changes pop in seamlessly
      if (i < visibleStars && this.stars[i].placeForFrame(this.speed, ticksAhead)) this.stars[i].show(pg);
    }

    // Draw central "core" pulse
    pg.noStroke();
    const pulse = app.analyzer.bass * 100 * this.pPulse.value;
    pg.fill(100, 150, 255, 50);
    pg.ellipse(0, 0, pulse, pulse);
    pg.fill(255, 255, 255, 100);
    pg.ellipse(0, 0, pulse * 0.5, pulse * 0.5);
  }

  drawNebula(pg: PGraphics): void {
    pg.pushStyle();
    pg.noStroke();
    this.nebulaPhase += stepAt60(0.005);
    const res = 70;
    for (let x = int(-pg.width / 2); x < int(pg.width / 2); x += res) {
      for (let y = int(-pg.height / 2); y < int(pg.height / 2); y += res) {
        const n = app.noise(x * 0.003, y * 0.003, this.nebulaPhase);
        if (n > 0.6) {
          const alpha = map(n, 0.6, 1.0, 0, 40) * app.analyzer.mid * 2 * this.pNebula.value;
          pg.fill(150 * n, 50, 255 * n, alpha);
          pg.rect(x, y, res, res);
        }
      }
    }
    pg.popStyle();
  }

  onEnter(): void {}

  onExit(): void {}

  applyController(c: Controller): void {
    // Generic spine mapping: LX=warp, LY=stars, RX=nebula, RY=pulse, A=reset.
    routeParamsToSticks(c, this.params);
  }

  handleKey(k: string): void {
    handleParamKey(k); // < > select knob, - + nudge
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Deep Space Scene ===',
      '// Logic: 3D Starfield Warp',
      'sx = map(x / z, 0, 1, 0, width/2)',
      'sy = map(y / z, 0, 1, 0, height/2)',
      'speed = map(audio_energy, 0, 1, 2, 50)',
      'nebula = noise(x, y, time) * energy',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}

export class Star {
  x = 0;
  y = 0;
  z = 0;
  wrappedThisTick = false;
  drawZ = 0;
  drawTailZ = 0;
  ownRandom!: JavaRandom;

  constructor(index: number) {
    this.ownRandom = new JavaRandom(index);
    this.x = app.random(-app.width, app.width);
    this.y = app.random(-app.height, app.height);
    this.z = app.random(app.width);
  }

  ownRandomBetween(low: number, high: number): number {
    return low + this.ownRandom.nextFloat() * (high - low);
  }
  stepTick(speed: number): void {
    this.z -= speed;
    this.wrappedThisTick = this.z < 1;
    if (this.wrappedThisTick) {
      this.z += app.width;
      this.x = this.ownRandomBetween(-app.width, app.width);
      this.y = this.ownRandomBetween(-app.height, app.height);
    }
  }
  placeForFrame(speed: number, ticksAhead: number): boolean {
    this.drawZ = this.z - speed * ticksAhead;
    this.drawTailZ = this.wrappedThisTick ? this.z : this.drawZ + speed;
    return this.drawZ >= 1;
  }

  show(pg: PGraphics): void {
    const z = this.drawZ;
    const pz = this.drawTailZ;
    pg.fill(255);
    pg.noStroke();

    const sx = map(this.x / z, 0, 1, 0, int(pg.width / 2));
    const sy = map(this.y / z, 0, 1, 0, int(pg.height / 2));

    const r = map(z, 0, pg.width, 8, 0);
    pg.ellipse(sx, sy, r, r);

    const px = map(this.x / pz, 0, 1, 0, int(pg.width / 2));
    const py = map(this.y / pz, 0, 1, 0, int(pg.height / 2));

    pg.stroke(255, 150);
    pg.strokeWeight(map(z, 0, pg.width, 2, 0));
    pg.line(px, py, sx, sy);
  }
}
