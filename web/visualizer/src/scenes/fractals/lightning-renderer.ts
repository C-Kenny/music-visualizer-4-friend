import { app } from '../../core/app';
import { HSB, PGraphics, TWO_PI, cos, int, min, sin, sqrt } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * LightningRenderer - recursive midpoint-displacement bolts. Bass adds bolts;
 * high boosts jitter / weight.
 */
export class LightningRenderer extends FractalRenderer {
  name(): string {
    return 'Lightning';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    app.randomSeed(p.seed);
    pg.colorMode(HSB, 360, 255, 255, 255);
    const bolts = 1 + int(p.bass * 5);
    const len = min(pg.width, pg.height) * 0.42;
    for (let i = 0; i < bolts; i++) {
      const ang = app.random(TWO_PI);
      this.branch(pg, p, 0, 0, cos(ang) * len, sin(ang) * len, 6 + int(p.mid * 4), 1);
    }
  }
  branch(pg: PGraphics, p: FractalParams, x1: number, y1: number, x2: number, y2: number, depth: number, w: number): void {
    if (depth <= 0) return;
    let mx = (x1 + x2) * 0.5;
    let my = (y1 + y2) * 0.5;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const jitter = sqrt(dx * dx + dy * dy) * 0.18 * (1.0 + p.high);
    mx += app.random(-jitter, jitter);
    my += app.random(-jitter, jitter);
    const h = (p.hueShift + 200) % 360;
    pg.stroke(h, 80, 255, 200);
    pg.strokeWeight(w * (1.0 + p.high * 0.8));
    pg.line(x1, y1, mx, my);
    pg.line(mx, my, x2, y2);
    this.branch(pg, p, x1, y1, mx, my, depth - 1, w * 0.7);
    this.branch(pg, p, mx, my, x2, y2, depth - 1, w * 0.7);
    if (app.random(1) < 0.35 + p.bass * 0.4) {
      const fx = mx + app.random(-jitter, jitter) * 1.5;
      const fy = my + app.random(-jitter, jitter) * 1.5;
      this.branch(pg, p, mx, my, fx, fy, depth - 2, w * 0.5);
    }
  }
}
