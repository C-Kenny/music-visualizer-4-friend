// Minim's FFT, rebuilt so scenes see the same numbers as on the desktop.
//
// Why not AnalyserNode.getFloatFrequencyData(): it applies a Blackman window,
// smooths over time and answers in decibels. Every threshold in the scenes was
// tuned on Minim's plain magnitudes, so the browser only supplies samples and
// the maths happens here. tests/parity.sh compares this file with the real
// Minim jar.

export function hannWindow(size) {
  const weights = new Float32Array(size);
  for (let i = 0; i < size; i++) weights[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  return weights;
}

export class FFT {
  constructor(timeSize, sampleRate, windowWeights = null) {
    if (timeSize < 2 || (timeSize & (timeSize - 1)) !== 0) throw new Error('FFT size must be a power of two');
    this.timeSize = timeSize;
    this.sampleRate = sampleRate;
    this.windowWeights = windowWeights;
    this.spectrum = new Float32Array(timeSize / 2 + 1);
    this.averages = new Float32Array(0);
    this.real = new Float64Array(timeSize);
    this.imaginary = new Float64Array(timeSize);
    this.reversed = new Uint32Array(timeSize);
    const bits = Math.log2(timeSize);
    for (let i = 0; i < timeSize; i++) {
      let mirrored = 0;
      for (let bit = 0; bit < bits; bit++) if (i & (1 << bit)) mirrored |= 1 << (bits - 1 - bit);
      this.reversed[i] = mirrored;
    }
    this.cosines = new Float64Array(timeSize / 2);
    this.sines = new Float64Array(timeSize / 2);
    for (let i = 0; i < timeSize / 2; i++) {
      this.cosines[i] = Math.cos((-2 * Math.PI * i) / timeSize);
      this.sines[i] = Math.sin((-2 * Math.PI * i) / timeSize);
    }
  }

  // Octave-wide groups of bands, like Minim's logAverages().
  logAverages(lowestOctaveHz, bandsPerOctave) {
    let octaves = 1;
    let octaveTop = this.sampleRate / 2;
    while ((octaveTop /= 2) > lowestOctaveHz) octaves++;
    this.averages = new Float32Array(octaves * bandsPerOctave);
    this.averageBins = [];
    const nyquist = this.sampleRate / 2;
    for (let octave = 0; octave < octaves; octave++) {
      const lowHz = octave === 0 ? 0 : nyquist / 2 ** (octaves - octave);
      const highHz = nyquist / 2 ** (octaves - octave - 1);
      const stepHz = (highHz - lowHz) / bandsPerOctave;
      for (let band = 0; band < bandsPerOctave; band++) {
        const fromHz = lowHz + band * stepHz;
        this.averageBins.push([this.binOf(fromHz), this.binOf(fromHz + stepHz)]);
      }
    }
  }

  binOf(hz) {
    const binHz = this.sampleRate / this.timeSize;
    if (hz < binHz / 2) return 0;
    if (hz > this.sampleRate / 2 - binHz / 2) return this.spectrum.length - 1;
    return Math.round((hz / this.sampleRate) * this.timeSize);
  }

  forward(samples) {
    const { timeSize, real, imaginary, reversed, cosines, sines, windowWeights, spectrum } = this;
    for (let i = 0; i < timeSize; i++) {
      real[reversed[i]] = windowWeights ? samples[i] * windowWeights[i] : samples[i];
      imaginary[i] = 0;
    }
    for (let half = 1; half < timeSize; half *= 2) {
      const stride = timeSize / (half * 2);
      for (let start = 0; start < timeSize; start += half * 2) {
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
    for (let bin = 0; bin < spectrum.length; bin++) spectrum[bin] = Math.hypot(real[bin], imaginary[bin]);
    for (let band = 0; band < this.averages.length; band++) {
      const [first, last] = this.averageBins[band];
      let sum = 0;
      for (let bin = first; bin <= last; bin++) sum += spectrum[bin];
      this.averages[band] = sum / (last - first + 1);
    }
  }
}
