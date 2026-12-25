// Small seeded random numbers and Processing's noise().
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const TABLE_SIZE = 4096;
const TABLE_MASK = TABLE_SIZE - 1;
const ROW_STEP = 16;
const OCTAVES = 4;
const table = Float32Array.from({ length: TABLE_SIZE }, seededRandom(1));
const smooth = (part) => 0.5 * (1 - Math.cos(part * Math.PI));

// noise(x, y) as in Processing: four octaves, each half as strong, 0..1.
export function noise(x, y) {
  let column = Math.abs(x);
  let row = Math.abs(y);
  let strength = 0.5;
  let sum = 0;
  for (let octave = 0; octave < OCTAVES; octave++) {
    const at = Math.floor(column) + Math.floor(row) * ROW_STEP;
    const across = smooth(column % 1);
    const down = smooth(row % 1);
    const corner = (offset) => table[(at + offset) & TABLE_MASK];
    const top = corner(0) + across * (corner(1) - corner(0));
    const bottom = corner(ROW_STEP) + across * (corner(ROW_STEP + 1) - corner(ROW_STEP));
    sum += strength * (top + down * (bottom - top));
    strength /= 2;
    column *= 2;
    row *= 2;
  }
  return sum;
}
