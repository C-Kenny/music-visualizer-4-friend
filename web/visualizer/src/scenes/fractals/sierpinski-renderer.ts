import { HSB, PGraphics, PVector, constrain, int, min } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * SierpinskiRenderer - recursive subdivision of an equilateral triangle into
 * 3 corner sub-triangles. Bass scales depth; level drives hue cycling.
 */
export class SierpinskiRenderer extends FractalRenderer {
  name(): string {
    return 'Sierpinski Triangle';
  }
  draw(pg: PGraphics, p: FractalParams): void {
    const depth = constrain(3 + int(p.bass * 5), 3, 8);
    const r = min(pg.width, pg.height) * 0.4;
    const a = new PVector(0, -r);
    const b = new PVector(-r * 0.866, r * 0.5);
    const c = new PVector(r * 0.866, r * 0.5);
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    pg.strokeWeight(0.8 + p.high * 1.4);
    this.sub(pg, p, a, b, c, depth, 0);
  }
  sub(pg: PGraphics, p: FractalParams, a: PVector, b: PVector, c: PVector, depth: number, level: number): void {
    const h = (p.hueShift + level * 35) % 360;
    pg.stroke(h, 220, 255, 200);
    pg.triangle(a.x, a.y, b.x, b.y, c.x, c.y);
    if (depth <= 0) return;
    const ab = PVector.lerp(a, b, 0.5);
    const bc = PVector.lerp(b, c, 0.5);
    const ca = PVector.lerp(c, a, 0.5);
    this.sub(pg, p, a, ab, ca, depth - 1, level + 1);
    this.sub(pg, p, ab, b, bc, depth - 1, level + 1);
    this.sub(pg, p, ca, bc, c, depth - 1, level + 1);
  }
}
