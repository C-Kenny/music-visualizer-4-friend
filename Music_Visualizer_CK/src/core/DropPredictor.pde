/**
 * DropPredictor
 *
 * Scans the audio file in a background thread to identify "drops" - scored
 * by bass-band FFT energy relative to its OWN recent rolling average, not
 * raw waveform loudness against the track's global max. A loudness-mastered
 * track has almost no dynamic range, so "loud" alone can't tell a genuine
 * build-up-then-drop apart from any other loud passage; a spike in bass
 * energy above what the last ~6s have looked like can.
 * Allows scenes to anticipate major rhythmic shifts.
 */
class DropPredictor implements Runnable {
  ArrayList<Float> dropTimes;      // Local maxima in bass-energy contrast
  ArrayList<Float> majorDropTimes; // Top 20 contrast peaks - flip candidates
  boolean isScanning = false;
  boolean isReady = false;
  String songPath;
  float threshold = 0.85;

  DropPredictor() {
    dropTimes      = new ArrayList<Float>();
    majorDropTimes = new ArrayList<Float>();
  }

  void scan(String path) {
    this.songPath = path;
    this.isReady = false;
    this.dropTimes.clear();
    this.majorDropTimes.clear();
    Thread t = new Thread(this);
    t.start();
  }

  // Bass band scanned for onset energy - roughly where a kick/sub hits,
  // above room-rumble/DC and below where mids start carrying melody.
  static final float BASS_FREQ_LO = 20;
  static final float BASS_FREQ_HI = 250;
  static final int   FFT_WINDOW   = 1024;          // power of 2, required by FFT
  static final int   BASELINE_BUCKETS = 30;         // ~6s of 200ms buckets

  public void run() {
    isScanning = true;
    try {
      // Load sample separately to avoid interfering with playback
      AudioSample sample = audio.minim.loadSample(songPath, 1024);
      if (sample == null) return;

      float[] left  = sample.getChannel(AudioSample.LEFT);
      float[] right = sample.getChannel(AudioSample.RIGHT);
      float rate = sample.sampleRate();
      int totalSamples = left.length;

      // Bucket in 200ms windows (unchanged resolution from before), but score
      // each bucket by BASS-BAND FFT ENERGY rather than raw waveform loudness.
      // Raw loudness can't tell a genuine drop from any other loud passage -
      // a loudness-mastered track has almost no dynamic range, so "top X% of
      // the track's own loudest moment" is nearly meaningless. Bass energy
      // relative to its OWN recent history (below) is what actually
      // characterises a build-up-then-drop.
      int windowSize = (int)(rate * 0.2);
      int bucketCount = totalSamples / windowSize;
      float[] bassEnergy = new float[bucketCount];

      FFT fft = new FFT(FFT_WINDOW, rate);
      int loBin = fft.freqToIndex(BASS_FREQ_LO);
      int hiBin = fft.freqToIndex(BASS_FREQ_HI);
      float[] fftBuf = new float[FFT_WINDOW];

      for (int b = 0; b < bucketCount; b++) {
        int bucketStart = b * windowSize;
        int subWindows = 0;
        float bucketBass = 0;
        for (int off = 0; off + FFT_WINDOW <= windowSize; off += FFT_WINDOW) {
          int idx = bucketStart + off;
          if (idx + FFT_WINDOW > totalSamples) break;
          for (int j = 0; j < FFT_WINDOW; j++) {
            fftBuf[j] = (left[idx + j] + right[idx + j]) * 0.5;
          }
          fft.forward(fftBuf);
          float subBass = 0;
          for (int k = loBin; k <= hiBin; k++) subBass += fft.getBand(k);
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
      float[] contrast = new float[bucketCount];
      float absoluteFloor = 0; // computed below, once we know the track's scale
      float sumAll = 0;
      for (float e : bassEnergy) sumAll += e;
      float meanAll = bucketCount > 0 ? sumAll / bucketCount : 0;
      absoluteFloor = meanAll * 0.5; // bucket must at least be louder than average to ever count

      for (int i = 0; i < bucketCount; i++) {
        int from = max(0, i - BASELINE_BUCKETS);
        if (from == i) { contrast[i] = 0; continue; } // no history yet
        float sum = 0;
        for (int j = from; j < i; j++) sum += bassEnergy[j];
        float recentAvg = sum / (i - from);
        float c = bassEnergy[i] - recentAvg;
        contrast[i] = (bassEnergy[i] > absoluteFloor) ? c : 0;
      }

      // Tier 1: local maxima in contrast, at least 2s apart (same
      // non-max-suppression as before, just scored differently).
      ArrayList<float[]> candidates = new ArrayList<float[]>(); // [timeMs, contrast]
      for (int i = 1; i < contrast.length - 1; i++) {
        if (contrast[i] > 0 && contrast[i] > contrast[i-1] && contrast[i] > contrast[i+1]) {
          float timeMs = (i * windowSize / rate) * 1000.0;
          dropTimes.add(timeMs);
          candidates.add(new float[]{ timeMs, contrast[i] });
          i += (int)(rate * 2.0 / windowSize);
        }
      }

      // Tier 2: adaptive - always pick the top 20 strongest peaks as major
      // drop targets. This ensures flip candidates exist for any song
      // regardless of dynamic range.
      candidates.sort(new java.util.Comparator<float[]>() {
        public int compare(float[] a, float[] b) { return Float.compare(b[1], a[1]); }
      });
      int majorCount = min(20, candidates.size());
      for (int i = 0; i < majorCount; i++) majorDropTimes.add(candidates.get(i)[0]);
      // Re-sort by time for timeline display
      majorDropTimes.sort(new java.util.Comparator<Float>() {
        public int compare(Float a, Float b) { return Float.compare(a, b); }
      });

      sample.close();
      isReady = true;
    } catch (Exception e) {
      System.err.println("DropPredictor failed: " + e.getMessage());
    } finally {
      isScanning = false;
    }
  }

  /**
   * Returns a value from 0..1 indicating how close we are to a predicted drop.
   * 1.0 means the drop is NOW.
   */
  float imminentDropFactor(float currentTimeMs, float windowSeconds) {
    if (!isReady || dropTimes.isEmpty()) return 0;
    float windowMs = windowSeconds * 1000.0;
    float best = 0;
    for (float drop : dropTimes) {
      float diff = drop - currentTimeMs;
      if (diff > 0 && diff < windowMs) {
        float f = 1.0 - (diff / windowMs);
        if (f > best) best = f;
      }
    }
    return best;
  }

  /**
   * Same as imminentDropFactor but for the top-10 MAJOR drop targets only.
   * Use this for flip triggers - guaranteed candidates for any song.
   */
  float majorImminentDropFactor(float currentTimeMs, float windowSeconds) {
    if (!isReady || majorDropTimes.isEmpty()) return 0;
    float windowMs = windowSeconds * 1000.0;
    float best = 0;
    for (float drop : majorDropTimes) {
      float diff = drop - currentTimeMs;
      if (diff > 0 && diff < windowMs) {
        float f = 1.0 - (diff / windowMs);
        if (f > best) best = f;
      }
    }
    return best;
  }
}
