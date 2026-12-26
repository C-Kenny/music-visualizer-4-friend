import { app } from './app';
import { FFT, int, max, min } from '../processing/index';

/**
 * DropPredictor
 *
 * Scans the song file to identify "drops" - scored
 * by bass-band FFT energy relative to its OWN recent rolling average, not
 * raw waveform loudness against the track's global max. A loudness-mastered
 * track has almost no dynamic range, so "loud" alone can't tell a genuine
 * build-up-then-drop apart from any other loud passage; a spike in bass
 * energy above what the last ~6s have looked like can.
 * Allows scenes to anticipate major rhythmic shifts.
 */
export class DropPredictor {
  dropTimes!: number[]; // Local maxima in bass-energy contrast
  majorDropTimes!: number[]; // Top 20 contrast peaks - flip candidates
  isScanning = false;
  isReady = false;
  songNumber = 0;
  threshold = 0.85;

  constructor() {
    this.dropTimes = [];
    this.majorDropTimes = [];
  }

  /** The whole song, already decoded. Pauses often, so the picture keeps moving. */
  async scan(song: { left: Float32Array; right: Float32Array; sampleRate: number }): Promise<void> {
    const turn = ++this.songNumber;
    this.isReady = false;
    this.dropTimes.length = 0;
    this.majorDropTimes.length = 0;
    this.isScanning = true;
    try {
      const { left, right, sampleRate: rate } = song;
      const totalSamples = left.length;

      // Bucket in 200ms windows (unchanged resolution from before), but score
      // each bucket by BASS-BAND FFT ENERGY rather than raw waveform loudness.
      // Raw loudness can't tell a genuine drop from any other loud passage -
      // a loudness-mastered track has almost no dynamic range, so "top X% of
      // the track's own loudest moment" is nearly meaningless. Bass energy
      // relative to its OWN recent history (below) is what actually
      // characterises a build-up-then-drop.
      const windowSize = int(rate * 0.2);
      const bucketCount = int(totalSamples / windowSize);
      const bassEnergy: Float32Array = new Float32Array(bucketCount);

      const fft = new FFT(DropPredictor.FFT_WINDOW, rate);
      const loBin = fft.freqToIndex(DropPredictor.BASS_FREQ_LO);
      const hiBin = fft.freqToIndex(DropPredictor.BASS_FREQ_HI);
      const fftBuf: Float32Array = new Float32Array(DropPredictor.FFT_WINDOW);

      for (let b = 0; b < bucketCount; b++) {
        if (b % DropPredictor.BUCKETS_PER_PAUSE === 0) {
          await new Promise((resume) => setTimeout(resume));
          if (turn !== this.songNumber) return; // another song started
        }
        const bucketStart = b * windowSize;
        let subWindows = 0;
        let bucketBass = 0;
        for (let off = 0; off + DropPredictor.FFT_WINDOW <= windowSize; off += DropPredictor.FFT_WINDOW) {
          const idx = bucketStart + off;
          if (idx + DropPredictor.FFT_WINDOW > totalSamples) break;
          for (let j = 0; j < DropPredictor.FFT_WINDOW; j++) {
            fftBuf[j] = (left[idx + j] + right[idx + j]) * 0.5;
          }
          fft.forward(fftBuf);
          let subBass = 0;
          for (let k = loBin; k <= hiBin; k++) subBass += fft.getBand(k);
          bucketBass += subBass;
          subWindows++;
        }
        bassEnergy[b] = subWindows > 0 ? bucketBass / subWindows : 0;
      }

      // Rolling baseline: average bass energy over the preceding ~6s. A
      // genuine drop shows as a spike ABOVE this baseline (build-up was
      // quieter, drop is loud); a track that's uniformly loud throughout
      // never spikes relative to its own recent average, so it won't
      // false-positive the way a global-max threshold would.
      const contrast: Float32Array = new Float32Array(bucketCount);
      let absoluteFloor = 0; // computed below, once we know the track's scale
      let sumAll = 0;
      for (const e of bassEnergy) sumAll += e;
      const meanAll = bucketCount > 0 ? sumAll / bucketCount : 0;
      absoluteFloor = meanAll * 0.5; // bucket must at least be louder than average to ever count

      for (let i = 0; i < bucketCount; i++) {
        const from = max(0, i - DropPredictor.BASELINE_BUCKETS);
        if (from === i) {
          contrast[i] = 0;
          continue;
        } // no history yet
        let sum = 0;
        for (let j = from; j < i; j++) sum += bassEnergy[j];
        const recentAvg = sum / (i - from);
        const c = bassEnergy[i] - recentAvg;
        contrast[i] = bassEnergy[i] > absoluteFloor ? c : 0;
      }

      // Tier 1: local maxima in contrast, at least 2s apart (same
      // non-max-suppression as before, just scored differently).
      const candidates: Float32Array[] = []; // [timeMs, contrast]
      for (let i = 1; i < contrast.length - 1; i++) {
        if (contrast[i] > 0 && contrast[i] > contrast[i - 1] && contrast[i] > contrast[i + 1]) {
          const timeMs = ((i * windowSize) / rate) * 1000.0;
          this.dropTimes.push(timeMs);
          candidates.push(Float32Array.of(timeMs, contrast[i]));
          i += int((rate * 2.0) / windowSize);
        }
      }

      // Tier 2: adaptive - always pick the top 20 strongest peaks as major
      // drop targets. This ensures flip candidates exist for any song
      // regardless of dynamic range.
      candidates.sort((a: Float32Array, b: Float32Array) => {
        return b[1] - a[1];
      });
      const majorCount = min(20, candidates.length);
      for (let i = 0; i < majorCount; i++) this.majorDropTimes.push(candidates[i][0]);
      // Re-sort by time for timeline display
      this.majorDropTimes.sort((a: number, b: number) => {
        return a - b;
      });

      this.isReady = true;
    } finally {
      if (turn === this.songNumber) this.isScanning = false;
    }
  }

  // Bass band scanned for onset energy - roughly where a kick/sub hits,
  // above room-rumble/DC and below where mids start carrying melody.
  static readonly BASS_FREQ_LO = 20;
  static readonly BASS_FREQ_HI = 250;
  static readonly FFT_WINDOW = 1024; // power of 2, required by FFT
  static readonly BUCKETS_PER_PAUSE = 50;
  static readonly BASELINE_BUCKETS = 30; // ~6s of 200ms buckets

  /**
   * Returns a value from 0..1 indicating how close we are to a predicted drop.
   * 1.0 means the drop is NOW.
   */
  imminentDropFactor(currentTimeMs: number, windowSeconds: number): number {
    if (!this.isReady || this.dropTimes.length === 0) return 0;
    const windowMs = windowSeconds * 1000.0;
    let best = 0;
    for (const drop of this.dropTimes) {
      const diff = drop - currentTimeMs;
      if (diff > 0 && diff < windowMs) {
        const f = 1.0 - diff / windowMs;
        if (f > best) best = f;
      }
    }
    return best;
  }

  /**
   * Same as imminentDropFactor but for the top-10 MAJOR drop targets only.
   * Use this for flip triggers - guaranteed candidates for any song.
   */
  majorImminentDropFactor(currentTimeMs: number, windowSeconds: number): number {
    if (!this.isReady || this.majorDropTimes.length === 0) return 0;
    const windowMs = windowSeconds * 1000.0;
    let best = 0;
    for (const drop of this.majorDropTimes) {
      const diff = drop - currentTimeMs;
      if (diff > 0 && diff < windowMs) {
        const f = 1.0 - diff / windowMs;
        if (f > best) best = f;
      }
    }
    return best;
  }
}
