import { HALF_PI, HSB, PGraphics, PVector, TWO_PI, constrain, cos, int, min, sin } from '../../processing/index';
import { FractalParams, FractalRenderer, kochSegment } from './fractal-renderer';

/**
 * KochSnowflakeRenderer - equilateral triangle, each edge replaced recursively
 * by 4 segments forming the Koch bump. Bass scales recursion depth.
 */
export class KochSnowflakeRenderer extends FractalRenderer {
  name(): string {
    return 'Koch Snowflake';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    const depth = constrain(2 + int(p.bass * 4), 2, 5);
    const r = min(pg.width, pg.height) * 0.34;
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    pg.stroke(p.hueShift % 360, 200, 255, 230);
    pg.strokeWeight(1.0 + p.high * 1.5);
    const tri: PVector[] = new Array<PVector>(3).fill(null);
    for (let i = 0; i < 3; i++) {
      const a = -HALF_PI + (TWO_PI * i) / 3.0;
      tri[i] = new PVector(cos(a) * r, sin(a) * r);
    }
    for (let i = 0; i < 3; i++) kochSegment(pg, tri[i], tri[(i + 1) % 3], depth);
  }
}
