import { HSB, PGraphics, PI, constrain, int, map, min, radians } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * RecursiveTreeRenderer - classic L-system-style binary branching tree.
 * Bass deepens recursion; mid widens branch angle.
 */
export class RecursiveTreeRenderer extends FractalRenderer {
  name(): string {
    return 'Recursive Tree';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    pg.pushMatrix();
    pg.translate(0, pg.height * 0.35);
    pg.rotate(PI); // grow up
    pg.colorMode(HSB, 360, 255, 255, 255);
    const len = min(pg.width, pg.height) * 0.18;
    const depth = constrain(7 + int(p.bass * 5), 7, 12);
    const angle = radians(20 + p.mid * 35);
    this.branch(pg, p, len, depth, angle, 0);
    pg.popMatrix();
  }
  branch(pg: PGraphics, p: FractalParams, len: number, depth: number, angle: number, level: number): void {
    if (depth <= 0) return;
    const h = (p.hueShift + level * 18) % 360;
    pg.stroke(h, 200, 255, 220);
    pg.strokeWeight(map(depth, 0, 12, 0.5, 4.0) * (1.0 + p.high * 0.6));
    pg.line(0, 0, 0, -len);
    pg.translate(0, -len);
    pg.pushMatrix();
    pg.rotate(angle);
    this.branch(pg, p, len * 0.72, depth - 1, angle, level + 1);
    pg.popMatrix();
    pg.pushMatrix();
    pg.rotate(-angle);
    this.branch(pg, p, len * 0.72, depth - 1, angle, level + 1);
    pg.popMatrix();
  }
}
