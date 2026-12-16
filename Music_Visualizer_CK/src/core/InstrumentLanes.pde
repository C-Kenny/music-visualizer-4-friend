// InstrumentLanes - per-instrument loudness and hits, shared by every scene.
//
// Read them from the analyzer (computed once per 60 Hz logic tick):
//   analyzer.kick.level      0..1 loudness, scaled to the recent loudest
//   analyzer.kick.hit        true on the tick a new hit starts (like isBeat)
//   analyzer.kick.sinceHit   seconds since the last hit (for decays)
//   analyzer.kick.confidence 0..1 how sure the lane is that its instrument is
//                            playing right now (glow faintly when low)
// Lanes: kick, bassLine, vocals, snare, hats (also analyzer.instruments[]).
//
// Each lane listens to the frequency range where that instrument mostly
// lives. A finished mix cannot be split into real instruments live, so this
// is an approximation, and lanes bleed into each other (a bass note can look
// like a kick). Two cheap tricks cut the bleed:
//   - every frequency is split into its SUSTAINED part (what has been there
//     for the last third of a second: bass notes, voices, pads) and its
//     SUDDEN part (what just jumped above that: drum hits). The bass lane
//     listens to the sustained part, the kick only fires when its jump is
//     mostly sudden.
//   - snare and hats count how many frequencies jumped ("spectral flux")
//     instead of how much the whole range got louder, so a voice sliding
//     through the range does not look like a hit.
// Measured with the lane bench (scripts/lanebench/run.sh; numbers and what
// they mean in documentation/instrument_lanes_accuracy.md). BeatDebugScene
// (press /) shows exactly these values.

final float LANE_HIT_DEVIATIONS = 2.5;      // rise this far above the lane's usual rise = hit
final float LANE_MINIMUM_HIT_RISE = 0.04;
final float LANE_SECONDS_BETWEEN_HITS = 0.1;
final float LANE_RISE_AVERAGING = 0.05;
final float LANE_PEAK_RELEASE = 0.998;      // level scale relaxes slowly after a loud part
final float LANE_LOG_COMPRESSION = 10;
final float LANE_TICK_SECONDS = 1 / 60.0;   // analysis runs on the 60 Hz logic tick
// Sustained part of a frequency = its middle value over this many blocks
// (15 blocks of 1024 samples = about a third of a second at 44.1 kHz).
final int LANE_SUSTAIN_BLOCKS = 15;
// Kick: a hit only counts if at least this share of the kick range's sound is
// sudden. Bass notes are mostly sustained, so they stop firing the kick.
final float LANE_KICK_SUDDEN_SHARE = 0.15;
// Confidence follows its evidence this fast per block (about a second to settle).
final float LANE_CONFIDENCE_AVERAGING = 0.03;
final float LANE_WHOLE_SPECTRUM_LOW_HZ = 20;
final float LANE_WHOLE_SPECTRUM_HIGH_HZ = 16000;

// Which part of the sound a lane measures.
final int LANE_SOUND_WHOLE = 0;
final int LANE_SOUND_SUSTAINED = 1;
final int LANE_SOUND_SUDDEN = 2;

class InstrumentLane {
  final String name;
  final float lowHz, highHz;
  float level = 0;          // 0..1
  boolean hit = false;      // a new hit this tick
  float sinceHit = 999;     // seconds since the last hit
  float confidence = 0;     // 0..1 how sure the lane is that its instrument plays now

  // How this lane listens (set by InstrumentLanes).
  int levelSound = LANE_SOUND_WHOLE;       // part of the sound .level follows
  boolean hitsFromFlux = false;            // hits from many frequencies jumping, not overall loudness
  float minimumSuddenShareForHit = 0;      // 0 = no check
  int confidenceSound = LANE_SOUND_WHOLE;  // part of the sound confidence compares
  // Confidence scale: the share of the song's sound in this lane's range when
  // the instrument is missing (reads 0) and when it clearly plays (reads 1).
  // Measured on the lane bench: typical share with the stem removed, and the
  // 90th percentile while the stem plays.
  float noInstrumentShare = 0;
  float fullConfidenceShare = 1;

  // Analysis state.
  float rawLevel = 0, previousRawLevel = 0, riseMean = 0, riseSpread = 0, peak = 0;
  float evidence = 0;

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
  final InstrumentLane bassLine = new InstrumentLane("Bass", 40, 250);
  final InstrumentLane vocals   = new InstrumentLane("Vocals / melody", 300, 2500);
  final InstrumentLane snare    = new InstrumentLane("Snare / claps", 2000, 8000);
  final InstrumentLane hats     = new InstrumentLane("Hats / cymbals", 6000, 16000);
  final InstrumentLane[] all = { kick, bassLine, vocals, snare, hats };

  ddf.minim.analysis.FFT spectrum;
  int spectrumSize = 0;
  float previousFingerprint = Float.NaN;
  // The block analysed on this tick, for other analysers that also want each
  // block once (PitchTracker). Null when no new block arrived.
  float[] newSamples = null;

  // Per frequency bin: this block's loudness, the last blocks' loudness, and
  // the sustained / sudden split.
  float[] magnitude, previousMagnitude, sustained, sudden, middleScratch;
  float[][] recentMagnitudes;
  int recentAt = 0;
  // The whole song's sound this block, per part (whole, sustained, sudden).
  final float[] wholeSongBySound = new float[3];

  InstrumentLanes() {
    kick.minimumSuddenShareForHit = LANE_KICK_SUDDEN_SHARE;
    kick.confidenceSound = LANE_SOUND_SUDDEN;
    bassLine.levelSound = LANE_SOUND_SUSTAINED;
    bassLine.confidenceSound = LANE_SOUND_SUSTAINED;
    snare.hitsFromFlux = true;
    hats.hitsFromFlux = true;
    setConfidenceScale(kick, 0.09, 0.22);
    setConfidenceScale(bassLine, 0.11, 0.37);
    setConfidenceScale(vocals, 0.31, 0.55);
    setConfidenceScale(snare, 0.26, 0.43);
    setConfidenceScale(hats, 0.11, 0.35);
  }

  void setConfidenceScale(InstrumentLane lane, float noInstrumentShare, float fullConfidenceShare) {
    lane.noInstrumentShare = noInstrumentShare;
    lane.fullConfidenceShare = fullConfidenceShare;
  }

  void update(Audio audio) {
    float[] samples = audio.analysisSamples();
    boolean newBlock = false;
    newSamples = null;
    if (samples != null && samples.length >= 64) {
      if (samples.length != spectrumSize) {
        spectrumSize = samples.length;
        spectrum = new ddf.minim.analysis.FFT(spectrumSize, audio.analysisSampleRate());
        spectrum.window(ddf.minim.analysis.FFT.HANN);
        allocateBins(spectrumSize / 2 + 1);
      }
      // The same audio block can arrive on two ticks; analyse each block once.
      float fingerprint = samples[0] + samples[spectrumSize / 3] * 3 + samples[spectrumSize / 2] * 5 + samples[spectrumSize - 1] * 7;
      newBlock = fingerprint != previousFingerprint;
      previousFingerprint = fingerprint;
      if (newBlock) {
        spectrum.forward(samples);
        newSamples = samples;
        splitSustainedAndSudden(audio.analysisSampleRate() / spectrumSize);
      }
    }
    float binHz = spectrumSize > 0 ? audio.analysisSampleRate() / spectrumSize : 0;
    if (newBlock) {
      for (int sound = LANE_SOUND_WHOLE; sound <= LANE_SOUND_SUDDEN; sound++) {
        wholeSongBySound[sound] = bandSum(LANE_WHOLE_SPECTRUM_LOW_HZ, LANE_WHOLE_SPECTRUM_HIGH_HZ, binHz, soundOf(sound));
      }
    }
    for (InstrumentLane lane : all) {
      lane.hit = false;
      lane.sinceHit += LANE_TICK_SECONDS;
      if (!newBlock) continue;   // keep last block's level
      lane.rawLevel = bandLevel(lane, binHz, soundOf(lane.levelSound));
      float rise = lane.hitsFromFlux ? bandFlux(lane, binHz) : max(0, lane.rawLevel - lane.previousRawLevel);
      lane.previousRawLevel = lane.rawLevel;
      boolean hit = rise > LANE_MINIMUM_HIT_RISE
        && rise > lane.riseMean + LANE_HIT_DEVIATIONS * lane.riseSpread
        && lane.sinceHit >= LANE_SECONDS_BETWEEN_HITS
        && mostlySudden(lane, binHz);
      lane.riseMean += (rise - lane.riseMean) * LANE_RISE_AVERAGING;
      lane.riseSpread += (abs(rise - lane.riseMean) - lane.riseSpread) * LANE_RISE_AVERAGING;
      if (hit) { lane.hit = true; lane.sinceHit = 0; }
      lane.peak = max(lane.peak * LANE_PEAK_RELEASE, lane.rawLevel);
      lane.level = lane.peak > 0 ? lane.rawLevel / lane.peak : 0;
      updateConfidence(lane, binHz, wholeSongBySound[lane.confidenceSound]);
    }
  }

  void allocateBins(int bins) {
    magnitude = new float[bins];
    previousMagnitude = new float[bins];
    sustained = new float[bins];
    sudden = new float[bins];
    middleScratch = new float[LANE_SUSTAIN_BLOCKS];
    recentMagnitudes = new float[LANE_SUSTAIN_BLOCKS][bins];
    recentAt = 0;
  }

  // Sustained = the middle value of each bin over the last blocks (a drum hit
  // lasts too short to move it); sudden = whatever is above that right now.
  void splitSustainedAndSudden(float binHz) {
    int bins = magnitude.length;
    System.arraycopy(magnitude, 0, previousMagnitude, 0, bins);
    for (int bin = 0; bin < bins; bin++) magnitude[bin] = spectrum.getBand(bin);
    System.arraycopy(magnitude, 0, recentMagnitudes[recentAt], 0, bins);
    recentAt = (recentAt + 1) % LANE_SUSTAIN_BLOCKS;
    // No lane listens above the whole-spectrum top, so skip sorting those bins.
    int highestUsedBin = min(bins - 1, round(LANE_WHOLE_SPECTRUM_HIGH_HZ / binHz));
    for (int bin = 0; bin <= highestUsedBin; bin++) {
      for (int block = 0; block < LANE_SUSTAIN_BLOCKS; block++) middleScratch[block] = recentMagnitudes[block][bin];
      java.util.Arrays.sort(middleScratch);
      sustained[bin] = min(magnitude[bin], middleScratch[LANE_SUSTAIN_BLOCKS / 2]);
      sudden[bin] = magnitude[bin] - sustained[bin];
    }
  }

  float[] soundOf(int sound) {
    if (sound == LANE_SOUND_SUSTAINED) return sustained;
    if (sound == LANE_SOUND_SUDDEN) return sudden;
    return magnitude;
  }

  boolean mostlySudden(InstrumentLane lane, float binHz) {
    if (lane.minimumSuddenShareForHit <= 0) return true;
    float whole = bandSum(lane.lowHz, lane.highHz, binHz, magnitude);
    return bandSum(lane.lowHz, lane.highHz, binHz, sudden) >= lane.minimumSuddenShareForHit * whole;
  }

  // Confidence: what share of the song's sound sits in this lane's range
  // right now (for kick only the sudden part, for bass only the sustained
  // part), smoothed, and scaled so a clearly playing instrument reads 1.
  void updateConfidence(InstrumentLane lane, float binHz, float wholeSong) {
    float share = wholeSong > 0 ? bandSum(lane.lowHz, lane.highHz, binHz, soundOf(lane.confidenceSound)) / wholeSong : 0;
    lane.evidence += (share - lane.evidence) * LANE_CONFIDENCE_AVERAGING;
    float scale = lane.fullConfidenceShare - lane.noInstrumentShare;
    lane.confidence = constrain((lane.evidence - lane.noInstrumentShare) / scale, 0, 1);
  }

  int firstBin(InstrumentLane lane, float binHz) {
    return max(1, round(lane.lowHz / binHz));
  }

  int lastBin(InstrumentLane lane, float binHz) {
    return min(spectrumSize / 2, max(firstBin(lane, binHz), round(lane.highHz / binHz)));
  }

  float bandSum(float lowHz, float highHz, float binHz, float[] sound) {
    int first = max(1, round(lowHz / binHz));
    int last = min(spectrumSize / 2, max(first, round(highHz / binHz)));
    float sum = 0;
    for (int bin = first; bin <= last; bin++) sum += sound[bin];
    return sum;
  }

  // Average loudness of the lane's frequency range, log-compressed.
  float bandLevel(InstrumentLane lane, float binHz, float[] sound) {
    int first = firstBin(lane, binHz), last = lastBin(lane, binHz);
    float sum = 0;
    for (int bin = first; bin <= last; bin++) sum += sound[bin];
    return log(1 + LANE_LOG_COMPRESSION * sum / (last - first + 1));
  }

  // Spectral flux: average jump of each frequency since the last block
  // (log-compressed, only jumps up count).
  float bandFlux(InstrumentLane lane, float binHz) {
    int first = firstBin(lane, binHz), last = lastBin(lane, binHz);
    float sum = 0;
    for (int bin = first; bin <= last; bin++) {
      sum += max(0, log(1 + LANE_LOG_COMPRESSION * magnitude[bin]) - log(1 + LANE_LOG_COMPRESSION * previousMagnitude[bin]));
    }
    return sum / (last - first + 1);
  }
}
