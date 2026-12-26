import { int } from '../processing/index';

// Sine and cosine from a lookup table, for loops that call them hundreds of
// thousands of times a frame (OctaveEarth: about 800,000). Java's Math.sin is
// already fast (about 13 ns), so only use these in such hot loops; anywhere
// else plain sin() is clearer and costs nothing you would notice.
//
// The table holds one full turn. Between two entries the value is blended in
// a straight line, which is off by at most about 0.0000003: far below a pixel.
// Idea from Ryan Geiss, who precomputed his warp maps instead of doing the
// maths per pixel each frame.

export const SINE_TABLE_STEPS = 4096; // entries per turn; a power of two
export const SINE_TABLE: Float32Array = buildSineTable();
export const SINE_STEPS_PER_RADIAN = SINE_TABLE_STEPS / (2 * Math.PI);
export const QUARTER_TURN = Math.PI / 2;

export function buildSineTable(): Float32Array {
  // One extra entry so blending past the last step needs no wrap-around.
  const table: Float32Array = new Float32Array(SINE_TABLE_STEPS + 1);
  for (let i = 0; i <= SINE_TABLE_STEPS; i++) table[i] = Math.sin((i * 2 * Math.PI) / SINE_TABLE_STEPS);
  return table;
}

// sin(radians) for any angle, negative or many turns.
export function fastSin(radians: number): number {
  // In double: scene clocks grow all show long, and float would lose the
  // fraction that picks the spot between two entries.
  const position = radians * SINE_STEPS_PER_RADIAN;
  const whole = Math.floor(position);
  const between = position - whole;
  const entry = (int(whole) & (SINE_TABLE_STEPS - 1)) | 0;
  const before = SINE_TABLE[entry];
  return before + (SINE_TABLE[entry + 1] - before) * between;
}

export function fastCos(radians: number): number {
  return fastSin(radians + QUARTER_TURN);
}
