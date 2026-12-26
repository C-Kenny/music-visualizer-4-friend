import { app } from '../core/app';
import { IBackground } from '../core/i-background';
import { PGraphics } from '../processing/index';
import { Plasma } from './plasma';

/**
 * PlasmaBackground - IBackground wrapper around Plasma.
 * config.PLASMA_SEED drives palette animation (same as OriginalScene).
 */
export class PlasmaBackground extends IBackground {
  plasma!: Plasma;

  constructor() {
    super();
    this.plasma = new Plasma();
  }

  drawBackground(pg: PGraphics): void {
    this.plasma.draw(pg, app.config.PLASMA_SEED);
  }

  label(): string {
    return 'Plasma';
  }
}
