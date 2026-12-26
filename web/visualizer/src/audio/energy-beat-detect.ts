// Minim's old beat detector: a beat is a sudden jump in loudness. Only the beat
// debug scene uses it, to compare it with the beat clock.
const LOUDNESS_SCALE = 100;
const QUIETEST_BEAT = 2;

export class EnergyBeatDetect {
  shortestGapMillis = 10;

  private energies = new Float32Array(0);
  private jumps = new Float32Array(0);
  private at = 0;
  private lastBeatMillis: number;
  private onset = false;

  constructor(private readonly now: () => number) {
    this.lastBeatMillis = now(); // no beat in the very first moments either
  }

  detect(samples: ArrayLike<number>, sampleRate: number): void {
    const history = Math.floor(sampleRate / samples.length); // one second
    if (this.energies.length !== history) {
      this.energies = new Float32Array(history);
      this.jumps = new Float32Array(history);
      this.at = 0;
    }
    let power = 0;
    for (let i = 0; i < samples.length; i++) power += samples[i] * samples[i];
    const energy = Math.sqrt(power / samples.length) * LOUDNESS_SCALE;

    const average = mean(this.energies);
    const variance = mean(this.energies.map((value) => (value - average) ** 2));
    const threshold = -0.0025714 * variance + 1.5142857;
    const jump = Math.max(energy - threshold * average, 0);
    const usualJump = mean(this.jumps.filter((value) => value > 0));

    const now = this.now();
    this.onset = now - this.lastBeatMillis >= this.shortestGapMillis && jump > usualJump && energy > QUIETEST_BEAT;
    if (this.onset) this.lastBeatMillis = now;
    this.energies[this.at] = energy;
    this.jumps[this.at] = jump;
    this.at = (this.at + 1) % history;
  }

  isOnset(): boolean {
    return this.onset;
  }
}

const mean = (values: Float32Array) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
