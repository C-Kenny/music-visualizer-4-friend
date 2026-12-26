import { app } from './app';
import { IPostFX } from './i-post-fx';
import { PGraphics, constrain, int, lerp, max, min, round } from '../processing/index';

/**
 * PixelSortFX - CPU-side pixel sort / glitch effect.
 *
 * On beats, a number of random pixel columns in sceneBuffer are sorted by
 * brightness (descending), creating vertical streaks that look like digital
 * corruption. The number of sorted columns decays back toward zero between beats
 * to give a "heal" effect.
 *
 * Performance: capped at MAX_COLS columns per frame.
 * Each column sort is O(height log height) - fast at sceneBuffer scale.
 */
export class PixelSortFX extends IPostFX {
  enabled = false;
  numCols = 0; // current number of columns to sort (float for smooth lerp)
  targetCols = 0;
  MAX_COLS = 60;
  HEAL_RATE = 3; // columns healed per logic tick (onUpdate runs at 60 Hz)

  // Which columns get sorted, picked once per logic tick in onUpdate() and
  // reused by every drawn frame of that tick: picking them per drawn frame
  // made the streaks jump 144 times a second at 144 fps instead of 60.
  sortedColumnShare: Float32Array = new Float32Array(this.MAX_COLS); // 0..1 across the width
  columnsThisTick = 0;
  // Reused brightness scratch row (was a new float[height] per column per frame).
  brightness: Float32Array = new Float32Array(0);

  constructor() {
    super();
    this.enabled = false;
  }

  label(): string {
    return 'Glitch';
  }
  isEnabled(): boolean {
    return this.enabled;
  }
  setEnabled(v: boolean): void {
    this.enabled = v;
    if (!v) {
      this.numCols = 0;
      this.targetCols = 0;
      this.columnsThisTick = 0;
    }
  }
  isCPUEffect(): boolean {
    return true;
  }
  applyGLSL(src: PGraphics, dst: PGraphics): void {}

  onUpdate(): void {
    // Spike on beat drop; scale with bass energy
    if (app.analyzer.isBeat) {
      const spike = this.MAX_COLS * (0.4 + app.analyzer.bass * 0.7);
      this.targetCols = min(this.MAX_COLS, max(this.targetCols, spike));
    }
    // Heal: target decays each frame; actual follows via lerp
    this.targetCols = max(0, this.targetCols - this.HEAL_RATE);
    this.numCols = lerp(this.numCols, this.targetCols, 0.25);

    this.columnsThisTick = constrain(round(this.numCols), 0, this.MAX_COLS);
    for (let i = 0; i < this.columnsThisTick; i++) this.sortedColumnShare[i] = app.random(1);
  }

  applyCPU(pg: PGraphics): void {
    const cols = this.columnsThisTick;
    if (cols <= 0) return;

    pg.loadPixels();
    const w = pg.width;
    const h = pg.height;
    if (this.brightness.length < h) this.brightness = new Float32Array(h); // only on a resize

    for (let i = 0; i < cols; i++) {
      const col = min(w - 1, int(this.sortedColumnShare[i] * w));
      this.sortColumn(pg.pixels, col, w, h);
    }

    pg.updatePixels();
  }

  // Sort a single pixel column by brightness descending.
  sortColumn(pixels: Int32Array, col: number, w: number, h: number): void {
    // Extract column brightnesses alongside original indices
    for (let row = 0; row < h; row++) {
      const c = pixels[row * w + col];
      const r = app.g.red(c) / 255.0;
      const g = app.g.green(c) / 255.0;
      const b = app.g.blue(c) / 255.0;
      this.brightness[row] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    // Insertion sort (fast for nearly-sorted columns, correct for all)
    // Only sort the brighter half so dark rows stay anchored - better glitch look
    const splitRow = int(h / 2);
    for (let j = 1; j < splitRow; j++) {
      const keyB = this.brightness[j];
      const pixJ = pixels[j * w + col];
      let k = j - 1;
      while (k >= 0 && this.brightness[k] < keyB) {
        this.brightness[k + 1] = this.brightness[k];
        pixels[(k + 1) * w + col] = pixels[k * w + col];
        k--;
      }
      this.brightness[k + 1] = keyB;
      pixels[(k + 1) * w + col] = pixJ;
    }
  }
}
