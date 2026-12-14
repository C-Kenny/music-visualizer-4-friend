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
class PitchTracker {
  static final int NOTES_PER_OCTAVE = 12;
  static final int MIDI_A4 = 69;
  static final double A4_HZ = 440.0;

  // Notes from a low bass E (41 Hz) to a high whistle (2.1 kHz).
  static final double LOWEST_HZ = 40.0;
  static final double HIGHEST_HZ = 2100.0;
  // Audio kept for analysis. Long enough for two periods of the lowest note,
  // and for the chroma FFT to tell neighbouring low notes apart.
  static final int HISTORY_SAMPLES = 4096;
  // YIN compares this many samples at every shift.
  static final int COMPARE_SAMPLES = 1024;
  // YIN's "matches well" line: lower = stricter. 0.15 is the paper's value.
  static final double MATCH_THRESHOLD = 0.15;
  // Confidence needed before hz counts as a real note.
  static final double TRUST_CONFIDENCE = 0.6;
  // Quieter than this (RMS) = silence: no note.
  static final double SILENCE_LEVEL = 0.005;
  // How fast the chroma follows the sound (share of the new value per block).
  static final double CHROMA_FOLLOW = 0.35;

  final double sampleRate;
  final float[] history = new float[HISTORY_SAMPLES];
  int samplesHeard = 0;

  double hz = 0;
  double midiNote = 0;
  double confidence = 0;
  boolean hasNote = false;
  final float[] chroma = new float[NOTES_PER_OCTAVE];

  // Work arrays, allocated once.
  final double[] difference;
  final float[] fftReal = new float[HISTORY_SAMPLES];
  final float[] fftImaginary = new float[HISTORY_SAMPLES];
  final float[] window = new float[HISTORY_SAMPLES];
  final float[] rawChroma = new float[NOTES_PER_OCTAVE];
  final float[] magnitudes = new float[HISTORY_SAMPLES / 2];

  PitchTracker(double sampleRate) {
    this.sampleRate = sampleRate;
    difference = new double[longestPeriod() + 2];
    for (int i = 0; i < HISTORY_SAMPLES; i++) {
      window[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (HISTORY_SAMPLES - 1)));   // Hann
    }
  }

  int shortestPeriod() { return (int) Math.floor(sampleRate / HIGHEST_HZ); }
  int longestPeriod() { return Math.min(HISTORY_SAMPLES - COMPARE_SAMPLES - 1, (int) Math.ceil(sampleRate / LOWEST_HZ)); }

  /** Feed one new block of mono samples (call once per block, not per frame). */
  void update(float[] block) {
    if (block == null || block.length == 0) return;
    int incoming = Math.min(block.length, HISTORY_SAMPLES);
    System.arraycopy(history, incoming, history, 0, HISTORY_SAMPLES - incoming);
    System.arraycopy(block, block.length - incoming, history, HISTORY_SAMPLES - incoming, incoming);
    samplesHeard = Math.min(HISTORY_SAMPLES, samplesHeard + incoming);
    if (samplesHeard < HISTORY_SAMPLES) return;

    double energy = 0;
    for (int i = HISTORY_SAMPLES - COMPARE_SAMPLES; i < HISTORY_SAMPLES; i++) energy += history[i] * history[i];
    boolean silent = Math.sqrt(energy / COMPARE_SAMPLES) < SILENCE_LEVEL;
    if (silent) {
      confidence = 0;
      hasNote = false;
    } else {
      findNote();
    }
    updateChroma(silent);
  }

  // YIN: cumulative-mean-normalised difference, first dip under the
  // threshold, refined between samples with a parabola.
  void findNote() {
    int start = HISTORY_SAMPLES - COMPARE_SAMPLES - longestPeriod() - 1;
    int shortest = Math.max(2, shortestPeriod()), longest = longestPeriod();
    difference[0] = 1;
    double runningSum = 0;
    for (int shift = 1; shift <= longest; shift++) {
      double sum = 0;
      for (int i = 0; i < COMPARE_SAMPLES; i++) {
        double gap = history[start + i] - history[start + i + shift];
        sum += gap * gap;
      }
      runningSum += sum;
      difference[shift] = runningSum > 0 ? sum * shift / runningSum : 1;
    }

    int bestShift = -1;
    for (int shift = shortest; shift <= longest; shift++) {
      if (difference[shift] < MATCH_THRESHOLD) {
        while (shift + 1 <= longest && difference[shift + 1] < difference[shift]) shift++;
        bestShift = shift;
        break;
      }
    }
    if (bestShift < 0) {
      // Nothing under the threshold: take the deepest dip, with low confidence.
      double deepest = Double.MAX_VALUE;
      for (int shift = shortest; shift <= longest; shift++) {
        if (difference[shift] < deepest) { deepest = difference[shift]; bestShift = shift; }
      }
    }

    double refined = bestShift;
    if (bestShift > 1 && bestShift < longest) {
      double before = difference[bestShift - 1], here = difference[bestShift], after = difference[bestShift + 1];
      double curve = before - 2 * here + after;
      if (curve > 0) refined = bestShift + 0.5 * (before - after) / curve;
    }
    confidence = Math.max(0, Math.min(1, 1 - difference[bestShift]));
    hasNote = confidence >= TRUST_CONFIDENCE;
    hz = sampleRate / refined;
    midiNote = MIDI_A4 + NOTES_PER_OCTAVE * Math.log(hz / A4_HZ) / Math.log(2);
  }

  void updateChroma(boolean silent) {
    java.util.Arrays.fill(rawChroma, 0);
    if (!silent) {
      for (int i = 0; i < HISTORY_SAMPLES; i++) {
        fftReal[i] = history[i] * window[i];
        fftImaginary[i] = 0;
      }
      fft(fftReal, fftImaginary);
      double binHz = sampleRate / HISTORY_SAMPLES;
      int firstBin = Math.max(1, (int) Math.floor(LOWEST_HZ / binHz) - 1);   // one spare bin below, so the lowest note can be a peak
      int lastBin = Math.min(HISTORY_SAMPLES / 2 - 1, (int) Math.floor(4 * HIGHEST_HZ / binHz));
      // Only spectral PEAKS count, each at its true frequency (a parabola
      // through the peak bin and its neighbours). A plain bin is ~11 Hz wide,
      // almost a semitone for low notes, so bin centres alone misname them.
      for (int bin = firstBin; bin <= lastBin; bin++) magnitudes[bin] = (float) Math.hypot(fftReal[bin], fftImaginary[bin]);
      for (int bin = firstBin + 1; bin < lastBin; bin++) {
        float before = magnitudes[bin - 1], here = magnitudes[bin], after = magnitudes[bin + 1];
        if (here <= before || here < after) continue;
        double curve = before - 2 * here + after;
        double offset = curve < 0 ? 0.5 * (before - after) / curve : 0;
        double note = MIDI_A4 + NOTES_PER_OCTAVE * Math.log((bin + offset) * binHz / A4_HZ) / Math.log(2);
        int noteName = Math.floorMod((int) Math.round(note), NOTES_PER_OCTAVE);
        rawChroma[noteName] += here;
      }
      float loudest = 0;
      for (float v : rawChroma) loudest = Math.max(loudest, v);
      if (loudest > 0) for (int n = 0; n < NOTES_PER_OCTAVE; n++) rawChroma[n] /= loudest;
    }
    for (int n = 0; n < NOTES_PER_OCTAVE; n++) chroma[n] += (float) ((rawChroma[n] - chroma[n]) * CHROMA_FOLLOW);
  }

  /** Note name of a MIDI number, e.g. 60 -> "C4". */
  String noteName(int midi) {
    final String[] NAMES = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };
    return NAMES[Math.floorMod(midi, NOTES_PER_OCTAVE)] + (Math.floorDiv(midi, NOTES_PER_OCTAVE) - 1);
  }

  double midiToHz(double midi) {
    return A4_HZ * Math.pow(2, (midi - MIDI_A4) / NOTES_PER_OCTAVE);
  }

  // In-place radix-2 FFT (length must be a power of two).
  void fft(float[] real, float[] imaginary) {
    int n = real.length;
    for (int i = 1, j = 0; i < n; i++) {
      int bit = n >> 1;
      for (; (j & bit) != 0; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        float swap = real[i]; real[i] = real[j]; real[j] = swap;
        swap = imaginary[i]; imaginary[i] = imaginary[j]; imaginary[j] = swap;
      }
    }
    for (int length = 2; length <= n; length <<= 1) {
      double angle = -2 * Math.PI / length;
      float stepReal = (float) Math.cos(angle), stepImaginary = (float) Math.sin(angle);
      for (int i = 0; i < n; i += length) {
        float turnReal = 1, turnImaginary = 0;
        for (int k = 0; k < length / 2; k++) {
          int a = i + k, b = i + k + length / 2;
          float bReal = real[b] * turnReal - imaginary[b] * turnImaginary;
          float bImaginary = real[b] * turnImaginary + imaginary[b] * turnReal;
          real[b] = real[a] - bReal; imaginary[b] = imaginary[a] - bImaginary;
          real[a] += bReal; imaginary[a] += bImaginary;
          float nextReal = turnReal * stepReal - turnImaginary * stepImaginary;
          turnImaginary = turnReal * stepImaginary + turnImaginary * stepReal;
          turnReal = nextReal;
        }
      }
    }
  }
}
