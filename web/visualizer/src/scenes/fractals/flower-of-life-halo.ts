import { HSB, PGraphics, TWO_PI, cos, min, sin } from '../../processing/index';
import { FractalParams } from './fractal-renderer';

/**
 * FlowerOfLifeHalo
 *
 * Sacred-geometry decorative ring: outer circle + N petals.
 * Reusable as a frame around any scene. Draws around (0, 0).
 */
export class FlowerOfLifeHalo {
  petalScale = 0.55;

  /** `radiusFrac` is a fraction of the canvas's shorter side. */
  constructor(
    public petals = 12,
    public radiusFrac = 0.42,
  ) {}

  draw(pg: PGraphics, p: FractalParams): void {
    pg.pushStyle();
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    const r = min(pg.width, pg.height) * this.radiusFrac;
    pg.strokeWeight(1.0 + p.high * 1.2);
    pg.stroke((p.hueShift + 180) % 360, 180, 255, 70 + p.bass * 80);
    pg.ellipse(0, 0, r * 2, r * 2);
    for (let i = 0; i < this.petals; i++) {
      const a = (TWO_PI * i) / this.petals;
      const px = cos(a) * r;
      const py = sin(a) * r;
      pg.stroke((p.hueShift + i * (360.0 / this.petals)) % 360, 200, 255, 50 + p.mid * 90);
      pg.ellipse(px, py, r * this.petalScale, r * this.petalScale);
    }
    pg.popStyle();
  }
}
