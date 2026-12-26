import { PGraphics, PI, PVector, cos, sin } from '../../processing/index';

/**
 * FractalRenderer
 *
 * A reusable, music-reactive fractal that draws into any PGraphics.
 * Implementations live alongside this file in src/fractals/.
 * Drop one into any scene, feed it FractalParams each frame.
 *
 * Coordinate convention: implementations assume the caller has translated
 * to the desired centre and (optionally) rotated. They draw around (0, 0).
 */
export abstract class FractalRenderer {
  abstract draw(pg: PGraphics, p: FractalParams): void;
  abstract name(): string;
}

/**
 * FractalParams
 *
 * Per-frame inputs shared across all renderers. Caller fills these from the
 * global AudioAnalyser before calling draw().
 */
export class FractalParams {
  bass = 0; // 0..1 smoothed
  mid = 0; // 0..1 smoothed
  high = 0; // 0..1 smoothed
  hueShift = 0; // degrees, monotonically increasing
  beat = false; // true on onset frames
  seed = 0; // bumped by caller to regenerate stochastic fractals

  set(b: number, m: number, h: number, hue: number, beat: boolean, seed: number): FractalParams {
    this.bass = b;
    this.mid = m;
    this.high = h;
    this.hueShift = hue;
    this.beat = beat;
    this.seed = seed;
    return this;
  }
}

// ── Shared helpers ─────────────────────────────────────────────────────────
// Koch construction: replace segment a→b with 4 sub-segments forming a
// triangular bump. Used by both Koch curve and snowflake renderers.
export function kochSegment(pg: PGraphics, a: PVector, b: PVector, depth: number): void {
  if (depth === 0) {
    pg.line(a.x, a.y, b.x, b.y);
    return;
  }
  const p1 = PVector.lerp(a, b, 1.0 / 3.0);
  const p2 = PVector.lerp(a, b, 2.0 / 3.0);
  const dir = PVector.sub(p2, p1);
  const ang = -PI / 3.0;
  const tip = new PVector(p1.x + dir.x * cos(ang) - dir.y * sin(ang), p1.y + dir.x * sin(ang) + dir.y * cos(ang));
  kochSegment(pg, a, p1, depth - 1);
  kochSegment(pg, p1, tip, depth - 1);
  kochSegment(pg, tip, p2, depth - 1);
  kochSegment(pg, p2, b, depth - 1);
}
