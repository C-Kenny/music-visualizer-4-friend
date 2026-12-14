// InstrumentLanes - per-instrument loudness and hits, shared by every scene.
//
// Read them from the analyzer (computed once per 60 Hz logic tick):
//   analyzer.kick.level   0..1 loudness, scaled to the recent loudest
//   analyzer.kick.hit     true on the tick a new hit starts (like isBeat)
//   analyzer.kick.sinceHit  seconds since the last hit (for decays)
// Lanes: kick, bassLine, vocals, snare, hats (also analyzer.instruments[]).
//
// Each lane listens to the frequency range where that instrument mostly
// lives. A finished mix cannot be split into real instruments live, so this
// is an approximation: kick, bass and hats separate well; vocals and snare
// overlap. BeatDebugScene (press /) shows exactly these values.

final float LANE_HIT_DEVIATIONS = 2.5;      // rise this far above the lane's usual rise = hit
final float LANE_MINIMUM_HIT_RISE = 0.04;
final float LANE_SECONDS_BETWEEN_HITS = 0.1;
final float LANE_RISE_AVERAGING = 0.05;
final float LANE_PEAK_RELEASE = 0.998;      // level scale relaxes slowly after a loud part
final float LANE_LOG_COMPRESSION = 10;
final float LANE_TICK_SECONDS = 1 / 60.0;   // analysis runs on the 60 Hz logic tick

class InstrumentLane {
  final String name;
  final float lowHz, highHz;
  float level = 0;          // 0..1
  boolean hit = false;      // a new hit this tick
  float sinceHit = 999;     // seconds since the last hit

  // Analysis state.
  float rawLevel = 0, previousRawLevel = 0, riseMean = 0, riseSpread = 0, peak = 0;

  InstrumentLane(String name, float lowHz, float highHz) {
    this.name = name;
    this.lowHz = lowHz;
    this.highHz = highHz;
  }

  String rangeLabel() {
    if (highHz < 1000) return int(lowHz) + "-" + int(highHz) + " Hz";
    if (lowHz < 1000) return int(lowHz) + " Hz - " + nf(highHz / 1000, 0, 1) + " kHz";
    return nf(lowHz / 1000, 0, 1) + "-" + nf(highHz / 1000, 0, 0) + " kHz";
  }
}

class InstrumentLanes {
  final InstrumentLane kick     = new InstrumentLane("Kick", 40, 120);
  final InstrumentLane bassLine = new InstrumentLane("Bass", 120, 300);
  final InstrumentLane vocals   = new InstrumentLane("Vocals / melody", 300, 2500);
  final InstrumentLane snare    = new InstrumentLane("Snare / claps", 2500, 6000);
  final InstrumentLane hats     = new InstrumentLane("Hats / cymbals", 6000, 16000);
  final InstrumentLane[] all = { kick, bassLine, vocals, snare, hats };

  ddf.minim.analysis.FFT spectrum;
  int spectrumSize = 0;
  float previousFingerprint = Float.NaN;
  // The block analysed on this tick, for other analysers that also want each
  // block once (PitchTracker). Null when no new block arrived.
  float[] newSamples = null;

  void update(Audio audio) {
    float[] samples = audio.analysisSamples();
    boolean newBlock = false;
    newSamples = null;
    if (samples != null && samples.length >= 64) {
      if (samples.length != spectrumSize) {
        spectrumSize = samples.length;
        spectrum = new ddf.minim.analysis.FFT(spectrumSize, audio.analysisSampleRate());
        spectrum.window(ddf.minim.analysis.FFT.HANN);
      }
      // The same audio block can arrive on two ticks; analyse each block once.
      float fingerprint = samples[0] + samples[spectrumSize / 3] * 3 + samples[spectrumSize / 2] * 5 + samples[spectrumSize - 1] * 7;
      newBlock = fingerprint != previousFingerprint;
      previousFingerprint = fingerprint;
      if (newBlock) { spectrum.forward(samples); newSamples = samples; }
    }
    float binHz = spectrumSize > 0 ? audio.analysisSampleRate() / spectrumSize : 0;
    for (InstrumentLane lane : all) {
      lane.hit = false;
      lane.sinceHit += LANE_TICK_SECONDS;
      if (!newBlock) continue;   // keep last block's level
      lane.rawLevel = bandLevel(lane, binHz);
      float rise = max(0, lane.rawLevel - lane.previousRawLevel);
      lane.previousRawLevel = lane.rawLevel;
      boolean hit = rise > LANE_MINIMUM_HIT_RISE
        && rise > lane.riseMean + LANE_HIT_DEVIATIONS * lane.riseSpread
        && lane.sinceHit >= LANE_SECONDS_BETWEEN_HITS;
      lane.riseMean += (rise - lane.riseMean) * LANE_RISE_AVERAGING;
      lane.riseSpread += (abs(rise - lane.riseMean) - lane.riseSpread) * LANE_RISE_AVERAGING;
      if (hit) { lane.hit = true; lane.sinceHit = 0; }
      lane.peak = max(lane.peak * LANE_PEAK_RELEASE, lane.rawLevel);
      lane.level = lane.peak > 0 ? lane.rawLevel / lane.peak : 0;
    }
  }

  // Average loudness of the lane's frequency range, log-compressed.
  float bandLevel(InstrumentLane lane, float binHz) {
    int first = max(1, round(lane.lowHz / binHz));
    int last = min(spectrumSize / 2, max(first, round(lane.highHz / binHz)));
    float sum = 0;
    for (int bin = first; bin <= last; bin++) sum += spectrum.getBand(bin);
    return log(1 + LANE_LOG_COMPRESSION * sum / (last - first + 1));
  }
}
