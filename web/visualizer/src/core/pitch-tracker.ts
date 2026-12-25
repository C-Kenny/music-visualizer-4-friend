import { int } from '../processing/index';
import { arraycopy, floorDiv, floorMod } from '../processing/java';

// PitchTracker - which note is sounding, and how strongly each of the 12 notes
// is present. Plain Java on purpose (like BeatClock.pde), so the bench can
// compile and test it outside Processing.
//
// Read it from the analyzer (updated once per new audio block):
//   analyzer.pitch.hz          strongest single note's pitch in Hz (0 = none)
//   analyzer.pitch.midiNote    the same as a MIDI note number, with fractions
//                              (60 = middle C, 69 = A 440 Hz, +1 = a semitone)
//   analyzer.pitch.confidence  0..1, how clearly one note stands out
//   analyzer.pitch.hasNote     confidence is high enough to trust hz
//   analyzer.pitch.chroma[12]  0..1 per note name, C first ("note colour" of
//                              the sound, chords light several)
//
// How the note is found: the YIN method (de Cheveigne and Kawahara, 2002).
// A note repeats its waveform every period; YIN compares the signal with
// copies of itself shifted by every candidate period and picks the first
// shift where the copy matches well. It works on one note at a time
// (a melody, a bass line, a voice); in a full mix it reports the strongest.
//
// How the chroma is found: a long FFT of the recent audio, with every
// frequency bin added to the note name it is closest to, whatever the octave.
export class PitchTracker {
  static readonly NOTES_PER_OCTAVE = 12;
  static readonly MIDI_A4 = 69;
  static readonly A4_HZ = 440.0;

  // Notes from a low bass E (41 Hz) to a high whistle (2.1 kHz).
  static readonly LOWEST_HZ = 40.0;
  static readonly HIGHEST_HZ = 2100.0;
  // Audio kept for analysis. Long enough for two periods of the lowest note,
  // and for the chroma FFT to tell neighbouring low notes apart.
  static readonly HISTORY_SAMPLES = 4096;
  // YIN compares this many samples at every shift.
  static readonly COMPARE_SAMPLES = 1024;
  // YIN's "matches well" line: lower = stricter. 0.15 is the paper's value.
  static readonly MATCH_THRESHOLD = 0.15;
  // Confidence needed before hz counts as a real note.
  static readonly TRUST_CONFIDENCE = 0.6;
  // Quieter than this (RMS) = silence: no note.
  static readonly SILENCE_LEVEL = 0.005;
  // How fast the chroma follows the sound (share of the new value per block).
  static readonly CHROMA_FOLLOW = 0.35;

  sampleRate = 0;
  readonly history: Float32Array = new Float32Array(PitchTracker.HISTORY_SAMPLES);
  samplesHeard = 0;

  hz = 0;
  midiNote = 0;
  confidence = 0;
  hasNote = false;
  readonly chroma: Float32Array = new Float32Array(PitchTracker.NOTES_PER_OCTAVE);

  // Work arrays, allocated once.
  difference!: Float64Array;
  readonly fftReal: Float32Array = new Float32Array(PitchTracker.HISTORY_SAMPLES);
  readonly fftImaginary: Float32Array = new Float32Array(PitchTracker.HISTORY_SAMPLES);
  readonly window: Float32Array = new Float32Array(PitchTracker.HISTORY_SAMPLES);
  readonly rawChroma: Float32Array = new Float32Array(PitchTracker.NOTES_PER_OCTAVE);
  readonly magnitudes: Float32Array = new Float32Array(int(PitchTracker.HISTORY_SAMPLES / 2));

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.difference = new Float64Array(this.longestPeriod() + 2);
    for (let i = 0; i < PitchTracker.HISTORY_SAMPLES; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (PitchTracker.HISTORY_SAMPLES - 1)); // Hann
    }
  }

  shortestPeriod(): number {
    return int(Math.floor(this.sampleRate / PitchTracker.HIGHEST_HZ));
  }
  longestPeriod(): number {
    return Math.min(
      PitchTracker.HISTORY_SAMPLES - PitchTracker.COMPARE_SAMPLES - 1,
      int(Math.ceil(this.sampleRate / PitchTracker.LOWEST_HZ)),
    );
  }

  /** Feed one new block of mono samples (call once per block, not per frame). */
  update(block: Float32Array): void {
    if (block == null || block.length === 0) return;
    const incoming = Math.min(block.length, PitchTracker.HISTORY_SAMPLES);
    arraycopy(this.history, incoming, this.history, 0, PitchTracker.HISTORY_SAMPLES - incoming);
    arraycopy(block, block.length - incoming, this.history, PitchTracker.HISTORY_SAMPLES - incoming, incoming);
    this.samplesHeard = Math.min(PitchTracker.HISTORY_SAMPLES, this.samplesHeard + incoming);
    if (this.samplesHeard < PitchTracker.HISTORY_SAMPLES) return;

    let energy = 0;
    for (let i = PitchTracker.HISTORY_SAMPLES - PitchTracker.COMPARE_SAMPLES; i < PitchTracker.HISTORY_SAMPLES; i++)
      energy += this.history[i] * this.history[i];
    const silent = Math.sqrt(energy / PitchTracker.COMPARE_SAMPLES) < PitchTracker.SILENCE_LEVEL;
    if (silent) {
      this.confidence = 0;
      this.hasNote = false;
    } else {
      this.findNote();
    }
    this.updateChroma(silent);
  }

  // YIN: cumulative-mean-normalised difference, first dip under the
  // threshold, refined between samples with a parabola.
  findNote(): void {
    const start = PitchTracker.HISTORY_SAMPLES - PitchTracker.COMPARE_SAMPLES - this.longestPeriod() - 1;
    const shortest = Math.max(2, this.shortestPeriod());
    const longest = this.longestPeriod();
    this.difference[0] = 1;
    let runningSum = 0;
    let bestShift = -1;
    let deepest = Number.MAX_VALUE;
    let inDip = false;
    for (let shift = 1; shift <= longest; shift++) {
      let sum = 0;
      for (let i = 0; i < PitchTracker.COMPARE_SAMPLES; i++) {
        const gap = this.history[start + i] - this.history[start + i + shift];
        sum += gap * gap;
      }
      runningSum += sum;
      this.difference[shift] = runningSum > 0 ? (sum * shift) / runningSum : 1;
      if (shift < shortest) continue;
      // The first non-decreasing neighbour closes the first qualifying
      // dip and supplies the last sample needed for interpolation.
      if (inDip) {
        if (!(this.difference[shift] < this.difference[bestShift])) break;
        bestShift = shift;
      } else if (this.difference[shift] < deepest) {
        deepest = this.difference[shift];
        bestShift = shift; // Also the fallback if no dip qualifies.
        inDip = deepest < PitchTracker.MATCH_THRESHOLD;
      }
    }

    let refined = bestShift;
    if (bestShift > 1 && bestShift < longest) {
      const before = this.difference[bestShift - 1];
      const here = this.difference[bestShift];
      const after = this.difference[bestShift + 1];
      const curve = before - 2 * here + after;
      if (curve > 0) refined = bestShift + (0.5 * (before - after)) / curve;
    }
    this.confidence = Math.max(0, Math.min(1, 1 - this.difference[bestShift]));
    this.hasNote = this.confidence >= PitchTracker.TRUST_CONFIDENCE;
    this.hz = this.sampleRate / refined;
    this.midiNote = PitchTracker.MIDI_A4 + (PitchTracker.NOTES_PER_OCTAVE * Math.log(this.hz / PitchTracker.A4_HZ)) / Math.log(2);
  }

  updateChroma(silent: boolean): void {
    this.rawChroma.fill(0);
    if (!silent) {
      for (let i = 0; i < PitchTracker.HISTORY_SAMPLES; i++) {
        this.fftReal[i] = this.history[i] * this.window[i];
        this.fftImaginary[i] = 0;
      }
      this.fft(this.fftReal, this.fftImaginary);
      const binHz = this.sampleRate / PitchTracker.HISTORY_SAMPLES;
      const firstBin = Math.max(1, int(Math.floor(PitchTracker.LOWEST_HZ / binHz)) - 1); // one spare bin below, so the lowest note can be a peak
      const lastBin = Math.min(int(PitchTracker.HISTORY_SAMPLES / 2) - 1, int(Math.floor((4 * PitchTracker.HIGHEST_HZ) / binHz)));
      // Only spectral PEAKS count, each at its true frequency (a parabola
      // through the peak bin and its neighbours). A plain bin is ~11 Hz wide,
      // almost a semitone for low notes, so bin centres alone misname them.
      for (let bin = firstBin; bin <= lastBin; bin++) this.magnitudes[bin] = Math.hypot(this.fftReal[bin], this.fftImaginary[bin]);
      for (let bin = firstBin + 1; bin < lastBin; bin++) {
        const before = this.magnitudes[bin - 1];
        const here = this.magnitudes[bin];
        const after = this.magnitudes[bin + 1];
        if (here <= before || here < after) continue;
        const curve = before - 2 * here + after;
        const offset = curve < 0 ? (0.5 * (before - after)) / curve : 0;
        const note =
          PitchTracker.MIDI_A4 + (PitchTracker.NOTES_PER_OCTAVE * Math.log(((bin + offset) * binHz) / PitchTracker.A4_HZ)) / Math.log(2);
        const noteName = floorMod(Math.round(note) | 0, PitchTracker.NOTES_PER_OCTAVE);
        this.rawChroma[noteName] += here;
      }
      let loudest = 0;
      for (const v of this.rawChroma) loudest = Math.max(loudest, v);
      if (loudest > 0) for (let n = 0; n < PitchTracker.NOTES_PER_OCTAVE; n++) this.rawChroma[n] /= loudest;
    }
    for (let n = 0; n < PitchTracker.NOTES_PER_OCTAVE; n++)
      this.chroma[n] += (this.rawChroma[n] - this.chroma[n]) * PitchTracker.CHROMA_FOLLOW;
  }

  /** Note name of a MIDI number, e.g. 60 -> "C4". */
  noteName(midi: number): string {
    const NAMES: string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return NAMES[floorMod(midi, PitchTracker.NOTES_PER_OCTAVE)] + (floorDiv(midi, PitchTracker.NOTES_PER_OCTAVE) - 1);
  }

  midiToHz(midi: number): number {
    return PitchTracker.A4_HZ * Math.pow(2, (midi - PitchTracker.MIDI_A4) / PitchTracker.NOTES_PER_OCTAVE);
  }

  // In-place radix-2 FFT (length must be a power of two).
  fft(real: Float32Array, imaginary: Float32Array): void {
    const n = real.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let swap = real[i];
        real[i] = real[j];
        real[j] = swap;
        swap = imaginary[i];
        imaginary[i] = imaginary[j];
        imaginary[j] = swap;
      }
    }
    for (let length = 2; length <= n; length <<= 1) {
      const angle = (-2 * Math.PI) / length;
      const stepReal = Math.cos(angle);
      const stepImaginary = Math.sin(angle);
      for (let i = 0; i < n; i += length) {
        let turnReal = 1;
        let turnImaginary = 0;
        for (let k = 0; k < int(length / 2); k++) {
          const a = i + k;
          const b = i + k + int(length / 2);
          const bReal = real[b] * turnReal - imaginary[b] * turnImaginary;
          const bImaginary = real[b] * turnImaginary + imaginary[b] * turnReal;
          real[b] = real[a] - bReal;
          imaginary[b] = imaginary[a] - bImaginary;
          real[a] += bReal;
          imaginary[a] += bImaginary;
          const nextReal = turnReal * stepReal - turnImaginary * stepImaginary;
          turnImaginary = turnReal * stepImaginary + turnImaginary * stepReal;
          turnReal = nextReal;
        }
      }
    }
  }
}
