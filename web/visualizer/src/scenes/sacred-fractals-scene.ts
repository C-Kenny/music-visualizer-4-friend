import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, millis, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import { BLEND, PGraphics, RGB, lerp, nf } from '../processing/index';
import { BarnsleyFernRenderer } from './fractals/barnsley-fern-renderer';
import { BifurcationRenderer } from './fractals/bifurcation-renderer';
import { FlowerOfLifeHalo } from './fractals/flower-of-life-halo';
import { FractalParams, FractalRenderer } from './fractals/fractal-renderer';
import { KochCurveRenderer } from './fractals/koch-curve-renderer';
import { KochSnowflakeRenderer } from './fractals/koch-snowflake-renderer';
import { LightningRenderer } from './fractals/lightning-renderer';
import { MandelbrotRenderer } from './fractals/mandelbrot-renderer';
import { RecursiveTreeRenderer } from './fractals/recursive-tree-renderer';
import { RomanescoRenderer } from './fractals/romanesco-renderer';
import { SierpinskiRenderer } from './fractals/sierpinski-renderer';
import { TreeBarkRenderer } from './fractals/tree-bark-renderer';

/**
 * SacredFractalsScene
 *
 * Gallery scene that composes reusable FractalRenderer objects from
 * src/fractals/. Cycles through the renderers; wraps each in a Flower of
 * Life halo (also reusable).
 *
 * The renderers are decoupled - any other scene can pull one in standalone.
 *
 * Audio mapping (interpreted per-renderer):
 *   bass  -> recursion depth / iteration / point count
 *   mid   -> branch angle / rotation / brightness
 *   high  -> stroke jitter / weight / hue speed
 *   beat  -> bumps RNG seed (regenerates stochastic fractals)
 */
export class SacredFractalsScene extends IScene implements IForeground {
  renderers!: FractalRenderer[];
  mandel!: MandelbrotRenderer; // kept typed for pan/zoom controller wiring
  halo = new FlowerOfLifeHalo();
  params = new FractalParams();

  mode = 0;
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  rotation = 0;
  hueShift = 0;
  rngSeed = 1;
  showHalo = true;
  spin = 0;
  spinRate = new SceneParam('spin', 'Rotation Speed', -2, 2, 1);
  rotationParams: SceneParam[] = [this.spinRate];
  getParams(): SceneParam[] {
    return this.rotationParams;
  }
  autoRotate = true;

  constructor() {
    super();
    this.mandel = new MandelbrotRenderer();
    this.renderers = [
      new BarnsleyFernRenderer(),
      new RomanescoRenderer(),
      new LightningRenderer(),
      new KochSnowflakeRenderer(),
      new TreeBarkRenderer(),
      new SierpinskiRenderer(),
      new KochCurveRenderer(),
      this.mandel,
      new BifurcationRenderer(),
      new RecursiveTreeRenderer(),
    ];
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  onEnter(): void {
    this.rotation = this.spin = 0;
    this.hueShift = 0;
    this.sBass = this.sMid = this.sHigh = 0;
    this.rngSeed = millis();
  }
  onExit(): void {}

  fgLabel(): string {
    return 'Sacred Fractals';
  }

  drawScene(pg: PGraphics): void {
    pg.background(4, 3, 10);
    this.drawForeground(pg);
    this.drawHUD(pg);
  }

  drawForeground(pg: PGraphics): void {
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.18));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.18));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.22));
    const targetSpin = app.analyzer.rotDir * this.spinRate.value * (0.0025 + this.sMid * 0.012);
    this.spin = this.autoRotate ? lerp(this.spin, targetSpin, ease(0.055)) : 0;
    this.rotation += stepAt60(this.spin);
    this.hueShift = (this.hueShift + stepAt60(0.3 + this.sHigh * 4.0)) % 360;
    const beatNow = beatOnce();
    if (beatNow) this.rngSeed++;

    this.params.set(this.sBass, this.sMid, this.sHigh, this.hueShift, beatNow, this.rngSeed);

    if (this.showHalo) {
      pg.pushMatrix();
      pg.translate(pg.width * 0.5, pg.height * 0.5);
      pg.rotate(-this.rotation * 0.5);
      this.halo.draw(pg, this.params);
      pg.popMatrix();
    }

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    pg.rotate(this.rotation);
    this.renderers[this.mode].draw(pg, this.params);
    pg.popMatrix();
    pg.popStyle();
    pg.blendMode(BLEND);
  }

  drawHUD(pg: PGraphics): void {
    pg.resetMatrix();
    app.sceneHUD(pg, 'Sacred Fractals', [
      'Mode: ' + this.renderers[this.mode].name() + '  (' + (this.mode + 1) + '/' + this.renderers.length + ')',
      'A / SPACE  cycle    D-pad ←/→  prev/next    0-9  jump',
      'B / R      regenerate    Y / H  toggle halo    X / O  auto-rotate',
      'LStick     pan Mandelbrot   RT/LT   zoom in/out',
      'Bass ' + nf(this.sBass, 0, 2) + '  Mid ' + nf(this.sMid, 0, 2) + '  High ' + nf(this.sHigh, 0, 2),
    ]);
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.mode = (this.mode + 1) % this.renderers.length;
    if (c.bJustPressed) this.rngSeed++;
    if (c.yJustPressed) this.showHalo = !this.showHalo;
    if (c.xJustPressed) this.autoRotate = !this.autoRotate;
    if (c.dpadRightJustPressed) this.mode = (this.mode + 1) % this.renderers.length;
    if (c.dpadLeftJustPressed) this.mode = (this.mode + this.renderers.length - 1) % this.renderers.length;

    if (this.renderers[this.mode] === this.mandel) {
      this.mandel.pan(c.lx * 0.01, c.ly * 0.01);
      this.mandel.zoomBy(1.0 + (c.rt - c.lt) * 0.04);
    }
  }

  handleKey(k: string): void {
    if (k === ' ') this.mode = (this.mode + 1) % this.renderers.length;
    else if (k === 'r' || k === 'R') this.rngSeed++;
    else if (k === 'h' || k === 'H') this.showHalo = !this.showHalo;
    else if (k === 'o' || k === 'O') this.autoRotate = !this.autoRotate;
    else if (k.charCodeAt(0) >= '0'.charCodeAt(0) && k.charCodeAt(0) <= '9'.charCodeAt(0)) {
      const idx = k.charCodeAt(0) - '0'.charCodeAt(0);
      if (idx < this.renderers.length) this.mode = idx;
    }
  }

  getCodeLines(): string[] {
    return [
      '// Sacred Fractals (gallery)',
      'Renderers composed from src/fractals/',
      'z = z^2 + c        (Mandelbrot)',
      'x = r·x·(1-x)      (logistic map)',
      'Koch / Sierpinski / IFS / L-system',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A', 'Cycle fractal'),
      new ControllerLayout('B', 'Regenerate (random fractals)'),
      new ControllerLayout('X', 'Toggle auto-rotate'),
      new ControllerLayout('Y', 'Toggle Flower-of-Life halo'),
      new ControllerLayout('DPad ←/→', 'Prev / next fractal'),
      new ControllerLayout('LStick', 'Pan (Mandelbrot)'),
      new ControllerLayout('RT / LT', 'Zoom in / out (Mandelbrot)'),
    ];
  }
}
