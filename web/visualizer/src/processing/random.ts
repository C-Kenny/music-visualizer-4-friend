// The same "random" numbers as the desktop. Scenes that seed their generator
// draw the same picture in both versions, and the parity tests can replay a run.

// java.util.Random: a 48-bit linear congruential generator, kept here as two
// 24-bit halves because JavaScript numbers hold 53 bits.
const MULTIPLIER_HIGH = 0x5de;
const MULTIPLIER_LOW = 0xece66d;
const INCREMENT = 0xb;
const HALF_SIZE = 0x1000000;

export class JavaRandom {
  private high = 0;
  private low = 0;
  private spareGaussian: number | null = null;

  constructor(seed: number | bigint = Date.now() + Math.floor(Math.random() * 1e9)) {
    this.setSeed(seed);
  }

  setSeed(seed: number | bigint): void {
    const bits = BigInt.asUintN(48, BigInt(typeof seed === 'number' ? Math.trunc(seed) : seed) ^ 0x5deece66dn);
    this.high = Number(bits >> 24n);
    this.low = Number(bits & 0xffffffn);
    this.spareGaussian = null;
  }

  private next(bits: number): number {
    const lowProduct = this.low * MULTIPLIER_LOW + INCREMENT;
    const carried = Math.floor(lowProduct / HALF_SIZE);
    this.high = (this.high * MULTIPLIER_LOW + this.low * MULTIPLIER_HIGH + carried) % HALF_SIZE;
    this.low = lowProduct % HALF_SIZE;
    // The top `bits` of the 48, as Java hands them out.
    return bits <= 24 ? this.high >>> (24 - bits) : this.high * 2 ** (bits - 24) + (this.low >>> (48 - bits));
  }

  nextInt(bound?: number): number {
    if (bound === undefined) return this.next(32) | 0;
    if ((bound & -bound) === bound) return Math.floor((bound * this.next(31)) / 2 ** 31);
    for (;;) {
      const bits = this.next(31);
      const value = bits % bound;
      if (bits - value + (bound - 1) < 2 ** 31) return value;
    }
  }
  nextFloat(): number {
    return this.next(24) / HALF_SIZE;
  }
  nextDouble(): number {
    const top = this.next(26);
    return (top * 2 ** 27 + this.next(27)) / 2 ** 53;
  }
  nextBoolean(): boolean {
    return this.next(1) !== 0;
  }
  nextLong(): bigint {
    const top = BigInt(this.next(32) | 0);
    return BigInt.asIntN(64, (top << 32n) + BigInt(this.next(32) | 0));
  }
  nextGaussian(): number {
    if (this.spareGaussian !== null) {
      const spare = this.spareGaussian;
      this.spareGaussian = null;
      return spare;
    }
    for (;;) {
      const across = 2 * this.nextDouble() - 1;
      const down = 2 * this.nextDouble() - 1;
      const square = across * across + down * down;
      if (square >= 1 || square === 0) continue;
      const stretch = Math.sqrt((-2 * Math.log(square)) / square);
      this.spareGaussian = down * stretch;
      return across * stretch;
    }
  }
}

const TABLE_SIZE = 4096;
const TABLE_MASK = TABLE_SIZE - 1;
const ROW_STEP = 16;
const LAYER_STEP = 256;
// Processing looks the cosine up in a table with a step of half a degree.
const HALF_DEGREES = 360;
const smooth = (part: number) => 0.5 * (1 - Math.cos((Math.trunc(Math.fround(part * HALF_DEGREES)) * Math.PI) / HALF_DEGREES));

// The sketch's own random(), randomGaussian() and noise().
export class SketchRandom {
  private numbers = new JavaRandom();
  private noiseNumbers: JavaRandom | null = null;
  private table: Float32Array | null = null;
  private octaves = 4;
  private falloff = 0.5;

  randomSeed(seed: number): void {
    this.numbers = new JavaRandom(seed);
  }
  random(low: number, high?: number): number {
    if (high === undefined) {
      if (low === 0 || Number.isNaN(low)) return 0;
      let value: number;
      do value = Math.fround(this.numbers.nextFloat() * low);
      while (value === low);
      return value;
    }
    if (low >= high) return low;
    let value: number;
    do value = Math.fround(this.random(high - low) + low);
    while (value === high);
    return value;
  }
  randomGaussian(): number {
    return this.numbers.nextGaussian();
  }

  noiseSeed(seed: number): void {
    this.noiseNumbers = new JavaRandom(seed);
    this.table = null;
  }
  noiseDetail(octaves: number, falloff = this.falloff): void {
    this.octaves = octaves;
    this.falloff = falloff;
  }
  noise(x: number, y = 0, z = 0): number {
    if (!this.table) {
      const numbers = (this.noiseNumbers ??= new JavaRandom());
      this.table = Float32Array.from({ length: TABLE_SIZE }, () => numbers.nextFloat());
    }
    const table = this.table;
    // 32-bit steps, as in Java: the table lookup turns the last digit into a visible step.
    x = Math.fround(Math.abs(x));
    y = Math.fround(Math.abs(y));
    z = Math.fround(Math.abs(z));
    let column = Math.floor(x);
    let row = Math.floor(y);
    let layer = Math.floor(z);
    let partX = Math.fround(x - column);
    let partY = Math.fround(y - row);
    let partZ = Math.fround(z - layer);
    let sum = 0;
    let strength = 0.5;
    for (let octave = 0; octave < this.octaves; octave++) {
      let at = column + row * ROW_STEP + layer * LAYER_STEP;
      const across = smooth(partX);
      const down = smooth(partY);
      let near = table[at & TABLE_MASK];
      near += across * (table[(at + 1) & TABLE_MASK] - near);
      let below = table[(at + ROW_STEP) & TABLE_MASK];
      below += across * (table[(at + ROW_STEP + 1) & TABLE_MASK] - below);
      near += down * (below - near);
      at += LAYER_STEP;
      let far = table[at & TABLE_MASK];
      far += across * (table[(at + 1) & TABLE_MASK] - far);
      below = table[(at + ROW_STEP) & TABLE_MASK];
      below += across * (table[(at + ROW_STEP + 1) & TABLE_MASK] - below);
      far += down * (below - far);
      sum += (near + smooth(partZ) * (far - near)) * strength;
      strength *= this.falloff;
      column *= 2;
      partX *= 2;
      row *= 2;
      partY *= 2;
      layer *= 2;
      partZ *= 2;
      if (partX >= 1) (column++, partX--);
      if (partY >= 1) (row++, partY--);
      if (partZ >= 1) (layer++, partZ--);
    }
    return sum;
  }
}

// A "random" number that is always the same for the same inputs, 0..1: what is
// left of the last digits of a sine. Those digits depend on Java's 32-bit
// rounding, so every step rounds as Java does; otherwise the desktop's fish,
// drivers and sparkles would get other places and characters here.
const { fround } = Math;
export const SINE_HASH_WEIGHTS = [12.9898, 78.233, 37.719, 4.1414] as const;
const SINE_HASH_SCALE = 43758.5453;
export function sineHash(...inputs: number[]): number {
  let sum = 0;
  for (let i = 0; i < inputs.length; i++) sum = fround(sum + fround(fround(inputs[i]) * fround(SINE_HASH_WEIGHTS[i])));
  return sineLeftover(sum);
}
export function sineLeftover(angle: number): number {
  const scaled = fround(fround(Math.sin(fround(angle))) * fround(SINE_HASH_SCALE));
  return fround(scaled - Math.floor(scaled));
}
