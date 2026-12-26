import { HSB, PGraphics, PI, TWO_PI, cos, int, min, sin, sqrt } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * RomanescoRenderer - phyllotaxis spiral with self-similar bumps per floret.
 */
export class RomanescoRenderer extends FractalRenderer {
  name(): string {
    return 'Romanesco Spiral';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    const n = 600 + int(p.bass * 900);
    const baseR = min(pg.width, pg.height) * 0.012;
    const phi = PI * (3.0 - sqrt(5.0));
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    for (let i = 0; i < n; i++) {
      const a = i * phi;
      const rad = baseR * sqrt(i) * (1.0 + p.mid * 0.4);
      const x = cos(a) * rad;
      const y = sin(a) * rad;
      const sz = baseR * (3.0 - (2.0 * i) / n) * (1.0 + p.high * 0.6);
      const h = (p.hueShift + i * 0.6) % 360;
      pg.fill(h, 220, 255, 200);
      pg.ellipse(x, y, sz, sz);
      const bumps = 5;
      for (let b = 0; b < bumps; b++) {
        const ba = (b * TWO_PI) / bumps + a;
        pg.fill(h, 180, 255, 140);
        pg.ellipse(x + cos(ba) * sz * 0.45, y + sin(ba) * sz * 0.45, sz * 0.35, sz * 0.35);
      }
    }
  }
}
