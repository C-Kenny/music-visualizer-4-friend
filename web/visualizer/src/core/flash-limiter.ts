// FlashLimiter - photosensitive-seizure protection: no part of the picture may
// flash more than three times in any second (WCAG 2.3.1), brightness and red.
//
// A line-for-line port of the FlashLimiter class in
// Music_Visualizer_CK/src/core/StrobeSafety.pde, where the method and its
// limits are explained. tests/parity.test.ts runs both on the same frames and
// fails on any difference. Change the .pde first.
const FLASH_LUMINANCE_SWING = 0.1;
const SATURATED_RED_SHARE = 0.8;
const RED_MEASURE_SCALE = 320;
const RED_FLASH_SWING = 20;
const MAX_FLASHES_PER_SECOND = 3;
const TRANSITIONS_PER_FLASH = 2;
export const MAX_TRANSITIONS = MAX_FLASHES_PER_SECOND * TRANSITIONS_PER_FLASH;
// Whole nanoseconds, like the desktop: a transition exactly one second old
// still counts, and seconds as fractions would blur that edge.
const NANOS_PER_SECOND = 1e9;
const FLASH_WINDOW_NANOS = NANOS_PER_SECOND;
const SPENT_SWING_SHARE = 0.8;

const TILE_COLUMNS = 4;
const TILE_ROWS = 3;

const MAX_LUMA_JUMP_PER_TICK = 0.22;
const JUMP_EASING_GAIN = 2.5;
const MAX_SOFT_HOLD_PER_TICK = 0.75;
const SOFT_HOLD_FLOOR = 0.02;
const TICK_SECONDS = Math.fround(1 / 60);
const LONGEST_STEP_SECONDS = 1 / 15;

export const HOLD_LEVELS = 255; // the GPU mixes in 8-bit steps
const HISTORY_FRAMES = 64;
const CHANNELS = 4; // RGBA bytes, as WebGL reads them back

const linearOf = Float64Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
});

export class FlashLimiter {
  readonly pixelCount: number;
  readonly tileCount: number;
  readonly tileOfPixel: Uint8Array;
  readonly pixelsInTile: Uint32Array;
  readonly incoming: Uint8Array;
  readonly shown: Uint8Array;
  readonly tileLuminance: Float64Array;
  readonly tileRedness: Float64Array;
  readonly trackerCount: number;
  readonly lowest: Float64Array;
  readonly highest: Float64Array;
  readonly direction: Int8Array;
  readonly transitionTimes: Float64Array;
  readonly nextSlot: Uint8Array;
  history: { nanos: number; luma: number }[] = [];
  started = false;
  lastNanos = 0;

  constructor(width: number, height: number) {
    this.pixelCount = width * height;
    this.tileCount = TILE_COLUMNS * TILE_ROWS;
    this.tileOfPixel = new Uint8Array(this.pixelCount);
    this.pixelsInTile = new Uint32Array(this.tileCount);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tile = Math.floor((y * TILE_ROWS) / height) * TILE_COLUMNS + Math.floor((x * TILE_COLUMNS) / width);
        this.tileOfPixel[y * width + x] = tile;
        this.pixelsInTile[tile]++;
      }
    }
    this.incoming = new Uint8Array(this.pixelCount * CHANNELS);
    this.shown = new Uint8Array(this.pixelCount * CHANNELS);
    this.tileLuminance = new Float64Array(this.tileCount);
    this.tileRedness = new Float64Array(this.tileCount);
    this.trackerCount = this.tileCount * 2; // brightness, then red
    this.lowest = new Float64Array(this.trackerCount);
    this.highest = new Float64Array(this.trackerCount);
    this.direction = new Int8Array(this.trackerCount);
    this.transitionTimes = new Float64Array(this.trackerCount * MAX_TRANSITIONS);
    this.nextSlot = new Uint8Array(this.trackerCount);
    this.history = [];
    this.started = false;
  }

  reset(): void {
    this.started = false;
  }

  // Returns 0 (show the new frame) to 255 (show the previous picture again).
  decide(rgbaPixels: Uint8Array, seconds: number): number {
    const now = Math.round(seconds * NANOS_PER_SECOND);
    this.incoming.set(rgbaPixels.subarray(0, this.incoming.length));
    if (!this.started) {
      this.start(now);
      return 0;
    }
    const stepSeconds = Math.min(Math.max((now - this.lastNanos) / NANOS_PER_SECOND, 0), LONGEST_STEP_SECONDS);
    this.lastNanos = now;

    // Soft: ease big jumps against what was shown 1/60 s ago.
    const jump = Math.abs(this.meanLuma(0) - this.shownLumaAgo(now));
    const over = Math.max(0, jump - MAX_LUMA_JUMP_PER_TICK);
    const holdPerTick = Math.min(1, Math.sqrt(over * JUMP_EASING_GAIN)) * MAX_SOFT_HOLD_PER_TICK;
    const softHold = holdPerTick <= 0 ? 0 : holdPerTick ** (stepSeconds / TICK_SECONDS);
    let level = softHold < SOFT_HOLD_FLOOR ? 0 : Math.round(softHold * HOLD_LEVELS);

    // Hard: no tile with a spent budget may change direction again.
    if (!this.isSafe(level, now)) {
      let unsafe = level;
      let safe = HOLD_LEVELS; // a full hold is always safe
      while (safe - unsafe > 1) {
        const middle = Math.floor((safe + unsafe) / 2);
        if (this.isSafe(middle, now)) safe = middle;
        else unsafe = middle;
      }
      level = this.isSafe(safe, now) ? safe : HOLD_LEVELS;
    }
    this.commit(level, now);
    return level;
  }

  private start(now: number): void {
    this.shown.set(this.incoming);
    this.measure(0);
    for (let k = 0; k < this.trackerCount; k++) this.lowest[k] = this.highest[k] = this.trackerValue(k);
    this.direction.fill(0);
    this.nextSlot.fill(0);
    this.transitionTimes.fill(-Infinity);
    this.history = [{ nanos: now, luma: this.meanLuma(0) }];
    this.lastNanos = now;
    this.started = true;
  }

  // Mixed channel value as the GPU writes it: 8-bit, rounded.
  private mix(index: number, level: number): number {
    return Math.floor((this.incoming[index] * (HOLD_LEVELS - level) + this.shown[index] * level + (HOLD_LEVELS >> 1)) / HOLD_LEVELS);
  }

  private measure(level: number): void {
    const { tileLuminance, tileRedness } = this;
    tileLuminance.fill(0);
    tileRedness.fill(0);
    for (let pixel = 0; pixel < this.pixelCount; pixel++) {
      const at = pixel * CHANNELS;
      const red = linearOf[this.mix(at, level)];
      const green = linearOf[this.mix(at + 1, level)];
      const blue = linearOf[this.mix(at + 2, level)];
      const tile = this.tileOfPixel[pixel];
      tileLuminance[tile] += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const sum = red + green + blue;
      if (sum > 0 && red / sum >= SATURATED_RED_SHARE) tileRedness[tile] += Math.max(0, (red - green - blue) * RED_MEASURE_SCALE);
    }
    for (let tile = 0; tile < this.tileCount; tile++) {
      tileLuminance[tile] /= this.pixelsInTile[tile];
      tileRedness[tile] /= this.pixelsInTile[tile];
    }
  }

  private meanLuma(level: number): number {
    let sum = 0;
    for (let at = 0; at < this.incoming.length; at += CHANNELS) {
      sum += 0.299 * this.mix(at, level) + 0.587 * this.mix(at + 1, level) + 0.114 * this.mix(at + 2, level);
    }
    return sum / this.pixelCount / 255;
  }

  private trackerValue(k: number): number {
    return k < this.tileCount ? this.tileLuminance[k] : this.tileRedness[k - this.tileCount];
  }
  private trackerSwing(k: number): number {
    return k < this.tileCount ? FLASH_LUMINANCE_SWING : RED_FLASH_SWING;
  }

  // +1 / -1 if the value makes a transition of at least swing, else 0.
  private transitionFor(k: number, value: number, swing: number): number {
    const up = value >= this.lowest[k] + swing;
    const down = value <= this.highest[k] - swing;
    if (this.direction[k] > 0) return down ? -1 : 0;
    if (this.direction[k] < 0) return up ? 1 : 0;
    if (up) return 1;
    return down ? -1 : 0;
  }

  private budgetIsSpent(k: number, now: number): boolean {
    for (let slot = 0; slot < MAX_TRANSITIONS; slot++) {
      const age = now - this.transitionTimes[k * MAX_TRANSITIONS + slot];
      if (age > FLASH_WINDOW_NANOS) return false;
    }
    return true;
  }

  private isSafe(level: number, now: number): boolean {
    this.measure(level);
    for (let k = 0; k < this.trackerCount; k++) {
      if (!this.budgetIsSpent(k, now)) continue;
      if (this.transitionFor(k, this.trackerValue(k), this.trackerSwing(k) * SPENT_SWING_SHARE) !== 0) return false;
    }
    return true;
  }

  private commit(level: number, now: number): void {
    this.measure(level);
    for (let k = 0; k < this.trackerCount; k++) {
      const value = this.trackerValue(k);
      const change = this.transitionFor(k, value, this.trackerSwing(k));
      if (change !== 0) {
        this.transitionTimes[k * MAX_TRANSITIONS + this.nextSlot[k]] = now;
        this.nextSlot[k] = (this.nextSlot[k] + 1) % MAX_TRANSITIONS;
        this.direction[k] = change;
        this.lowest[k] = this.highest[k] = value;
      } else {
        this.lowest[k] = Math.min(this.lowest[k], value);
        this.highest[k] = Math.max(this.highest[k], value);
      }
    }
    for (let at = 0; at < this.shown.length; at++) this.shown[at] = this.mix(at, level);
    this.history.push({ nanos: now, luma: this.meanLuma(HOLD_LEVELS) });
    if (this.history.length > HISTORY_FRAMES) this.history.shift();
  }

  // Brightness shown one tick ago: the newest frame at least that old.
  private shownLumaAgo(now: number): number {
    const limit = now - Math.trunc(TICK_SECONDS * NANOS_PER_SECOND);
    for (let i = this.history.length - 1; i >= 0; i--) if (this.history[i].nanos <= limit) return this.history[i].luma;
    return this.history[0].luma;
  }
}
