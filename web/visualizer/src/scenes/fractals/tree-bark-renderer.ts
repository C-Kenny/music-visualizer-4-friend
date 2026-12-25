import { app } from '../../core/app';
import { HSB, PGraphics, constrain, int } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * TreeBarkRenderer - recursive rectangle subdivision with offset cracks,
 * giving a bark-like cell pattern.
 */
export class TreeBarkRenderer extends FractalRenderer {
  name(): string {
    return 'Tree Bark Cracks';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    app.randomSeed(p.seed);
    pg.colorMode(HSB, 360, 255, 255, 255);
    const w = pg.width * 0.7;
    const h = pg.height * 0.7;
    const depth = constrain(4 + int(p.bass * 4), 4, 8);
    this.split(pg, p, -w * 0.5, -h * 0.5, w, h, depth);
  }
  split(pg: PGraphics, p: FractalParams, x: number, y: number, w: number, h: number, depth: number): void {
    if (depth <= 0 || (w < 8 && h < 8)) return;
    const hue = (p.hueShift + 25 + depth * 8) % 360;
    pg.stroke(hue, 180, 60 + depth * 20, 200);
    pg.strokeWeight(0.6 + p.high * 1.2);
    if (w > h) {
      const sx = x + w * (0.35 + app.random(0.3));
      pg.line(sx, y, sx + app.random(-w * 0.05, w * 0.05), y + h);
      this.split(pg, p, x, y, sx - x, h, depth - 1);
      this.split(pg, p, sx, y, x + w - sx, h, depth - 1);
    } else {
      const sy = y + h * (0.35 + app.random(0.3));
      pg.line(x, sy, x + w, sy + app.random(-h * 0.05, h * 0.05));
      this.split(pg, p, x, y, w, sy - y, depth - 1);
      this.split(pg, p, x, sy, w, y + h - sy, depth - 1);
    }
  }
}
