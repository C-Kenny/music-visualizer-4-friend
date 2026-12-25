import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { PGraphics, PImage, RGB, abs, constrain, int, nf, round } from '../processing/index';

/**
 * FluidSimScene (Reaction-Diffusion)
 *
 * An organic simulation of two substances (A and B) reacting and diffusing.
 * Based on the Gray-Scott model.
 *
 * Performance is kept high by simulating at a lower resolution (320x180)
 * and upscaling to the main buffer.
 */
export class FluidSimScene extends IScene {
  w = 320;
  h = 180;

  gridA!: Float32Array[];
  gridB!: Float32Array[];
  nextA!: Float32Array[];
  nextB!: Float32Array[];

  // Model parameters
  dA = 1.0;
  dB = 0.5;
  feed = 0.055;
  kill = 0.062;

  display!: PImage;
  // Simulation steps owed but not yet run. The sim runs whole steps only (a
  // fractional Gray-Scott step is unstable), so at high frame rates some
  // frames run a step and some run none, keeping the 60 fps evolution speed.
  simStepDebt = 0;

  // A/X are already reset/seed, so sticks map by hand in applyController
  // rather than via routeParamsToSticks' default A-reset binding. Feed/kill
  // are the Gray-Scott knobs where tiny shifts cause completely different
  // emergent patterns (spots vs. mazes vs. worms) - genuinely fun to drive live.
  pFeedBias = new SceneParam('feedBias', 'Feed Bias', -0.02, 0.02, 0);
  pKillBias = new SceneParam('killBias', 'Kill Bias', -0.02, 0.02, 0);
  pSimSpeed = new SceneParam('simSpeed', 'Sim Speed', 1, 4, 2);
  params: SceneParam[] = [this.pFeedBias, this.pKillBias, this.pSimSpeed];

  constructor() {
    super();
    this.gridA = Array.from({ length: this.w }, () => new Float32Array(this.h));
    this.gridB = Array.from({ length: this.w }, () => new Float32Array(this.h));
    this.nextA = Array.from({ length: this.w }, () => new Float32Array(this.h));
    this.nextB = Array.from({ length: this.w }, () => new Float32Array(this.h));

    this.display = app.createImage(this.w, this.h, RGB);
    this.resetGrids();
  }

  resetGrids(): void {
    for (let x = 0; x < this.w; x++) {
      for (let y = 0; y < this.h; y++) {
        this.gridA[x][y] = 1.0;
        this.gridB[x][y] = 0.0;
      }
    }
    // Seed center
    for (let x = int(this.w / 2) - 5; x < int(this.w / 2) + 5; x++) {
      for (let y = int(this.h / 2) - 5; y < int(this.h / 2) + 5; y++) {
        this.gridB[x][y] = 1.0;
      }
    }
  }

  onEnter(): void {
    // Optional: reset on enter for a fresh start
    // resetGrids();
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // Modulate parameters based on audio
    const bass = app.analyzer.bass;
    const high = app.analyzer.high;

    // Slight shifts in parameters create massive structural changes
    this.feed = 0.04 + bass * 0.04 + this.pFeedBias.value;
    this.kill = 0.06 + high * 0.01 + this.pKillBias.value;

    if (beatOnce()) {
      this.seedRandom();
    }

    // Simulation steps per frame (faster = evolves quicker under the same feed/kill)
    this.simStepDebt += stepAt60(round(this.pSimSpeed.value));
    const steps = int(this.simStepDebt);
    this.simStepDebt -= steps;
    for (let step = 0; step < steps; step++) {
      this.updateSimulation();
    }

    if (steps > 0) this.renderToImage(); // nothing changed otherwise: reuse the last image

    pg.beginDraw();
    pg.background(0);
    // Upscale the sim image to fill the screen
    pg.image(this.display, 0, 0, pg.width, pg.height);
    pg.endDraw();
  }

  updateSimulation(): void {
    for (let x = 1; x < this.w - 1; x++) {
      for (let y = 1; y < this.h - 1; y++) {
        const a = this.gridA[x][y];
        const b = this.gridB[x][y];

        const la = this.laplaceA(x, y);
        const lb = this.laplaceB(x, y);

        const abb = a * b * b;

        this.nextA[x][y] = a + (this.dA * la - abb + this.feed * (1 - a));
        this.nextB[x][y] = b + (this.dB * lb + abb - (this.kill + this.feed) * b);

        this.nextA[x][y] = constrain(this.nextA[x][y], 0, 1);
        this.nextB[x][y] = constrain(this.nextB[x][y], 0, 1);
      }
    }

    // Swap grids
    let temp = this.gridA;
    this.gridA = this.nextA;
    this.nextA = temp;

    temp = this.gridB;
    this.gridB = this.nextB;
    this.nextB = temp;
  }

  laplaceA(x: number, y: number): number {
    let sum = 0;
    sum += this.gridA[x][y] * -1.0;
    sum += this.gridA[x - 1][y] * 0.2;
    sum += this.gridA[x + 1][y] * 0.2;
    sum += this.gridA[x][y - 1] * 0.2;
    sum += this.gridA[x][y + 1] * 0.2;
    sum += this.gridA[x - 1][y - 1] * 0.05;
    sum += this.gridA[x + 1][y - 1] * 0.05;
    sum += this.gridA[x - 1][y + 1] * 0.05;
    sum += this.gridA[x + 1][y + 1] * 0.05;
    return sum;
  }

  laplaceB(x: number, y: number): number {
    let sum = 0;
    sum += this.gridB[x][y] * -1.0;
    sum += this.gridB[x - 1][y] * 0.2;
    sum += this.gridB[x + 1][y] * 0.2;
    sum += this.gridB[x][y - 1] * 0.2;
    sum += this.gridB[x][y + 1] * 0.2;
    sum += this.gridB[x - 1][y - 1] * 0.05;
    sum += this.gridB[x + 1][y - 1] * 0.05;
    sum += this.gridB[x - 1][y + 1] * 0.05;
    sum += this.gridB[x + 1][y + 1] * 0.05;
    return sum;
  }

  renderToImage(): void {
    this.display.loadPixels();
    for (let x = 0; x < this.w; x++) {
      for (let y = 0; y < this.h; y++) {
        let val = this.gridA[x][y] - this.gridB[x][y];
        val = constrain(val, 0, 1);

        // Color mapping: Substance B is "hot", Substance A is "cool"
        // Red = B, Blue = A
        const r = this.gridB[x][y] * 255;
        const g = (this.gridA[x][y] * 0.2 + this.gridB[x][y] * 0.5) * 255;
        const b = this.gridA[x][y] * 150;

        this.display.pixels[x + y * this.w] = app.g.color(r, g, b);
      }
    }
    this.display.updatePixels();
  }

  seedRandom(): void {
    const rx = int(app.random(this.w));
    const ry = int(app.random(this.h));
    const r = 3;
    for (let i = rx - r; i < rx + r; i++) {
      for (let j = ry - r; j < ry + r; j++) {
        if (i > 0 && i < this.w && j > 0 && j < this.h) {
          this.gridB[i][j] = 1.0;
        }
      }
    }
  }

  applyController(c: Controller): void {
    if (c.isConnected()) {
      if (c.aJustPressed) this.resetGrids();
      if (c.xJustPressed) this.seedRandom();
    }
    const dz = 0.12;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    if (abs(lx) > dz) this.pFeedBias.nudgeNorm(lx * 0.02);
    if (abs(ly) > dz) this.pKillBias.nudgeNorm(-ly * 0.02);
    if (abs(rx) > dz) this.pSimSpeed.nudgeNorm(rx * 0.02);
  }

  handleKey(k: string): void {
    if (k === 'r') {
      this.resetGrids();
      return;
    }
    if (k === ' ') {
      this.seedRandom();
      return;
    }
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '// Reaction-Diffusion (Gray-Scott)',
      'dA:' + nf(this.dA, 1, 2) + ' dB:' + nf(this.dB, 1, 2),
      'feed:' + nf(this.feed, 1, 3) + ' kill:' + nf(this.kill, 1, 3),
      'Grid: ' + this.w + 'x' + this.h,
      'LStick: feed bias / kill bias   RStick ↔: sim speed',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A Button', 'Reset Sim'),
      new ControllerLayout('X Button', 'Random Seed'),
      new ControllerLayout('LStick ↔', 'Feed bias (spots ↔ mazes ↔ chaos)'),
      new ControllerLayout('LStick ↕', 'Kill bias'),
      new ControllerLayout('RStick ↔', 'Simulation speed'),
    ];
  }
}
