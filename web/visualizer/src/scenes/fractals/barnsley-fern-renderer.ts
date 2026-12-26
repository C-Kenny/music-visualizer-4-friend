import { app } from '../../core/app';
import { HSB, PGraphics, POINTS, ROUND, int, min } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * BarnsleyFernRenderer - chaos-game IFS fern. Bass scales point count.
 */
export class BarnsleyFernRenderer extends FractalRenderer {
  name(): string {
    return 'Barnsley Fern';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    const pts = 6000 + int(p.bass * 14000);
    const scale = min(pg.width, pg.height) * 0.045;
    pg.pushMatrix();
    pg.scale(1, -1);
    pg.translate(0, -pg.height * 0.35);
    app.randomSeed(p.seed);
    pg.colorMode(HSB, 360, 255, 255, 255);
    // Dot radius only depends on this frame's `high`, not on i - constant
    // across all points, so the whole cloud batches into one draw call via
    // beginShape(POINTS) instead of one ellipse() call per point (was up to
    // 20000 individual draw calls/frame).
    pg.noFill();
    pg.strokeCap(ROUND);
    pg.strokeWeight(1.6 + p.high * 1.4);
    let x = 0;
    let y = 0;
    pg.beginShape(POINTS);
    for (let i = 0; i < pts; i++) {
      const r = app.random(1);
      let nx: number;
      let ny: number;
      if (r < 0.01) {
        nx = 0;
        ny = 0.16 * y;
      } else if (r < 0.86) {
        nx = 0.85 * x + 0.04 * y;
        ny = -0.04 * x + 0.85 * y + 1.6;
      } else if (r < 0.93) {
        nx = 0.2 * x - 0.26 * y;
        ny = 0.23 * x + 0.22 * y + 1.6;
      } else {
        nx = -0.15 * x + 0.28 * y;
        ny = 0.26 * x + 0.24 * y + 0.44;
      }
      x = nx;
      y = ny;
      const h = (p.hueShift + 110 + y * 6) % 360;
      pg.stroke(h, 200, 255, 180);
      pg.vertex(x * scale, y * scale);
    }
    pg.endShape();
    pg.popMatrix();
  }
}
