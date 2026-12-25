// Minim's FFT, rebuilt so scenes see the same numbers as on the desktop.
//
// Why not AnalyserNode.getFloatFrequencyData(): it applies a Blackman window,
// smooths over time and answers in decibels. Every threshold in the scenes was
// tuned on Minim's plain magnitudes, so the browser only supplies samples and
// the maths happens here. tests/parity.test.ts compares this file with the real
// Minim jar.

export type Samples = ArrayLike<number>;
export type WindowShape = (size: number) => Float32Array;

export const hannWindow: WindowShape = (size) =>
  Float32Array.from({ length: size }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1))));
export const hammingWindow: WindowShape = (size) =>
  Float32Array.from({ length: size }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1)));

export class FFT {
  /** Minim's names for its window shapes. */
  static readonly HANN = hannWindow;
  static readonly HAMMING = hammingWindow;

  private readonly magnitudes: Float32Array;
  private averages = new Float32Array(0);
  private averageBins: [first: number, last: number][] = [];
  private weights: Float32Array | null = null;
  private readonly real: Float64Array;
  private readonly imaginary: Float64Array;
  private readonly reversed: Uint32Array;
  private readonly cosines: Float64Array;
  private readonly sines: Float64Array;

  constructor(
    private readonly size: number,
    private readonly rate: number,
  ) {
    if (size < 2 || (size & (size - 1)) !== 0) throw new Error('FFT size must be a power of two');
    this.magnitudes = new Float32Array(size / 2 + 1);
    this.real = new Float64Array(size);
    this.imaginary = new Float64Array(size);
    this.reversed = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let mirrored = 0;
      for (let bit = 0; bit < bits; bit++) if (i & (1 << bit)) mirrored |= 1 << (bits - 1 - bit);
      this.reversed[i] = mirrored;
    }
    this.cosines = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / size));
    this.sines = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / size));
  }

  timeSize(): number {
    return this.size;
  }
  specSize(): number {
    return this.magnitudes.length;
  }
  getBand(bin: number): number {
    return this.magnitudes[Math.max(0, Math.min(this.magnitudes.length - 1, bin))];
  }
  getBandWidth(): number {
    return this.rate / this.size;
  }
  avgSize(): number {
    return this.averages.length;
  }
  getAvg(band: number): number {
    return this.averages[band] ?? 0;
  }
  window(shape: WindowShape): void {
    this.weights = shape(this.size);
  }

  /** Octave-wide groups of bands. */
  logAverages(lowestOctaveHz: number, bandsPerOctave: number): void {
    const nyquist = this.rate / 2;
    let octaves = 1;
    for (let top = nyquist / 2; top > lowestOctaveHz; top /= 2) octaves++;
    this.averages = new Float32Array(octaves * bandsPerOctave);
    this.averageBins = [];
    for (let octave = 0; octave < octaves; octave++) {
      const lowHz = octave === 0 ? 0 : nyquist / 2 ** (octaves - octave);
      const highHz = nyquist / 2 ** (octaves - octave - 1);
      const stepHz = (highHz - lowHz) / bandsPerOctave;
      for (let band = 0; band < bandsPerOctave; band++) {
        const fromHz = lowHz + band * stepHz;
        this.averageBins.push([this.freqToIndex(fromHz), this.freqToIndex(fromHz + stepHz)]);
      }
    }
  }

  freqToIndex(hz: number): number {
    const binHz = this.getBandWidth();
    if (hz < binHz / 2) return 0;
    if (hz > this.rate / 2 - binHz / 2) return this.magnitudes.length - 1;
    return Math.round((hz / this.rate) * this.size);
  }
  indexToFreq(bin: number): number {
    const binHz = this.getBandWidth();
    if (bin === 0) return binHz / 4;
    if (bin === this.magnitudes.length - 1) return this.rate / 2 - binHz / 4;
    return bin * binHz;
  }

  forward(samples: Samples): void {
    const { size, real, imaginary, reversed, cosines, sines, weights, magnitudes } = this;
    for (let i = 0; i < size; i++) {
      real[reversed[i]] = weights ? samples[i] * weights[i] : samples[i];
      imaginary[i] = 0;
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const cosine = cosines[k * stride];
          const sine = sines[k * stride];
          const even = start + k;
          const odd = even + half;
          const oddReal = real[odd] * cosine - imaginary[odd] * sine;
          const oddImaginary = real[odd] * sine + imaginary[odd] * cosine;
          real[odd] = real[even] - oddReal;
          imaginary[odd] = imaginary[even] - oddImaginary;
          real[even] += oddReal;
          imaginary[even] += oddImaginary;
        }
      }
    }
    for (let bin = 0; bin < magnitudes.length; bin++) magnitudes[bin] = Math.sqrt(real[bin] ** 2 + imaginary[bin] ** 2);
    for (let band = 0; band < this.averages.length; band++) {
      const [first, last] = this.averageBins[band];
      let sum = 0;
      for (let bin = first; bin <= last; bin++) sum += magnitudes[bin];
      this.averages[band] = sum / (last - first + 1);
    }
  }
}
