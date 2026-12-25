import { HSB, PGraphics, int } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * BifurcationRenderer - logistic map x_{n+1} = r·x·(1-x) sweep over r,
 * showing period-doubling cascade into chaos. Bass adds samples.
 */
export class BifurcationRenderer extends FractalRenderer {
  name(): string {
    return 'Logistic Bifurcation';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    const w = pg.width * 0.85;
    const h = pg.height * 0.7;
    pg.pushMatrix();
    pg.translate(-w * 0.5, -h * 0.5);
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    const cols = 360;
    const settle = 80;
    const samples = 80 + int(p.bass * 200);
    const rMin = 2.5;
    const rMax = 4.0;
    for (let i = 0; i < cols; i++) {
      const r = rMin + ((rMax - rMin) * i) / cols;
      let x = 0.5;
      for (let s = 0; s < settle; s++) x = r * x * (1 - x);
      const h2 = (p.hueShift + i * 0.5) % 360;
      pg.fill(h2, 220, 255, 60 + p.mid * 100);
      for (let s = 0; s < samples; s++) {
        x = r * x * (1 - x);
        pg.ellipse(i * (w / cols), h - x * h, 1.4, 1.4);
      }
    }
    pg.popMatrix();
  }
}
