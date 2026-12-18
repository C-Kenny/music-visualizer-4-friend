/**
 * AudioAnalyser
 *
 * A centralized audio analysis service that runs once per frame.
 * Scenes should read from this instead of performing their own FFT calls.
 */
// Shortest gap between two rotation-direction flips: 20 s of logic ticks
// (ticks, not draws, so 144 fps doesn't flip 2.4x as often).
final int ROTATION_FLIP_COOLDOWN_TICKS = 1200;

class AudioAnalyser {
  float bass;      // Normalised 0..1 (low frequency energy)
  float mid;       // Normalised 0..1
  float high;      // Normalised 0..1
  float master;    // Overall RMS level / amplitude
  float accentPulse;
  boolean isBeat;  // True on the frame a beat onset fires

  // ── Instruments (InstrumentLanes.pde) ─────────────────────────────────────
  // Each has .level (0..1), .hit (true on the tick a hit starts) and
  // .sinceHit (seconds). Approximate: frequency ranges, not true separation.
  InstrumentLanes lanes = new InstrumentLanes();
  InstrumentLane kick     = lanes.kick;
  InstrumentLane bassLine = lanes.bassLine;   // `bass` above is the older 0..1 band average
  InstrumentLane vocals   = lanes.vocals;
  InstrumentLane snare    = lanes.snare;
  InstrumentLane hats     = lanes.hats;
  InstrumentLane[] instruments = lanes.all;

  // ── Pitch (PitchTracker.pde) ──────────────────────────────────────────────
  // pitch.hz / .midiNote / .confidence / .hasNote: the strongest note.
  // pitch.chroma[12]: how much of each note name (C first) is sounding.
  PitchTracker pitch = new PitchTracker(44100);

  // ── Beat position (BeatClock) ─────────────────────────────────────────────
  // beatPhase: 0 on the beat, rising to 1 just before the next. Lets a scene
  // swell INTO the beat, or ease out after it, instead of flash-and-decay.
  // Stays 0 until a tempo is found (hasTempo) or with MV_BEAT=classic.
  float beatPhase = 0;
  float bpm = 0;
  boolean hasTempo = false;
  // Lock (BeatClock.pde): play along with the grid only while tempoLocked.
  // tempoConfidence 0..1 = how well recent onsets fit the grid; tempoChanges
  // +1 whenever a new tempo takes over (DJ transition): back off, re-listen;
  // secondsLocked = seconds since the lock last switched on (0 = unlocked).
  float tempoConfidence = 0;
  boolean tempoLocked = false;
  int tempoChanges = 0;
  float secondsLocked = 0;

  // Full spectrum of normalized averages for complex scenes
  float[] spectrum;

  // ── Global rotation direction ─────────────────────────────────────────────
  // +1 = clockwise, -1 = counter-clockwise.
  // Flips on a pre-scanned major drop (top-20 energy peaks in the song).
  // 20-second cooldown prevents rapid toggling.
  // Scenes multiply their rotation increment by analyzer.rotDir to respect this.
  int   rotDir           = 1;
  float smoothDropBass   = 0;   // slow-smoothed bass for drop sanity check
  int   lastRotFlipFrame = 0;

  AudioAnalyser() {
    bass = 0;
    mid = 0;
    high = 0;
    master = 0;
    isBeat = false;
    spectrum = new float[48];
  }

  float rmsOf(float[] samples) {
    if (samples == null || samples.length == 0) return 0;
    float sum = 0;
    for (float v : samples) sum += v * v;
    return sqrt(sum / samples.length);
  }

  void update(Audio audio) {
    if (audio == null || audio.fft == null) return;

    // The main sketch should have called audio.forward() and
    // audio.beat.detect() before calling this.

    // When TempoLock is locked, the metronome grid is authoritative - onsets
    // are ignored to keep visual sync stable on tracks where Minim's onset
    // detector drifts (four-on-the-floor, dense kicks).
    if (tempoLock != null && tempoLock.isLocked()) {
      isBeat = tempoLock.gridBeatThisFrame();
    } else {
      isBeat = audio.beat.isOnset();
    }
    if (audio.beat instanceof BeatClockDetect) {
      BeatClockDetect clock = (BeatClockDetect) audio.beat;
      hasTempo = clock.hasTempo();
      bpm = (float) clock.beatsPerMinute();
      beatPhase = (float) clock.beatPhase();
      tempoConfidence = (float) clock.tempoConfidence();
      tempoLocked = clock.isLocked();
      tempoChanges = clock.tempoChanges();
      secondsLocked = (float) clock.secondsLocked();
    } else {
      hasTempo = false;
      bpm = 0;
      beatPhase = 0;
      tempoConfidence = 0;
      tempoLocked = false;
      secondsLocked = 0;
    }
    if (audio.liveQuiet()) isBeat = false;
    lanes.update(audio);
    // Avoid double accents from off-beat kicks once a reliable grid exists.
    boolean onGrid = tempoLocked || (tempoLock != null && tempoLock.isLocked());
    boolean accent = onGrid ? isBeat : kick.hit;
    accentPulse = !audio.liveQuiet() && accent ? 1 : accentPulse * 0.85f;
    if (lanes.newSamples != null) {
      float sampleRate = audio.analysisSampleRate();
      if (sampleRate > 0 && sampleRate != pitch.sampleRate) pitch = new PitchTracker(sampleRate);
      pitch.update(lanes.newSamples);
    }

    // Accumulate normalised averages from the Audio class.
    // Audio.normalisedAvg() already handles peak tracking for us.
    float bSum = 0, mSum = 0, hSum = 0;
    int bCount = 0, mCount = 0, hCount = 0;

    int totalBands = audio.fft.avgSize();

    // Divide the first 42 bands into 3 logical sectors
    for (int i = 0; i < totalBands; i++) {
      float val = audio.normalisedAvg(i);
      if (i < spectrum.length) spectrum[i] = val;

      if (i >= 0 && i <= 5) {
        bSum += val;
        bCount++;
      } else if (i >= 6 && i <= 15) {
        mSum += val;
        mCount++;
      } else if (i >= 16 && i <= 41) {
        hSum += val;
        hCount++;
      }
    }

    bass = bCount > 0 ? bSum / bCount : 0;
    mid  = mCount > 0 ? mSum / mCount : 0;
    high = hCount > 0 ? hSum / hCount : 0;

    // Master amplitude
    AudioBuffer L = audio.left();
    AudioBuffer R = audio.right();
    if (playerCapture != null && playerCapture.isFollowing() && audio.isDeviceInput() && audio.analysisOverride == null) {
      // Following one music player: measure its own audio (already gain
      // scaled), not the full mix with Discord and games in it.
      master = rmsOf(audio.analysisSamples());
    } else {
      float lv = L != null ? L.level() : 0;
      float rv = R != null ? R.level() : 0;
      master = (lv + rv) / 2.0;
      if (audio.isDeviceInput() && audio.analysisOverride == null) master *= audio.deviceInputGain;
    }

    if (audio.liveQuiet()) master = 0;

    // ── Rotation direction flip ───────────────────────────────────────────
    // Same pattern as HourglassScene: pre-scanned major drop + bass sanity +
    // 20-second cooldown (1200 frames at 60 fps).
    smoothDropBass = lerp(smoothDropBass, bass, 0.04);
    if (dropPredictor != null && dropPredictor.isReady && audio.player != null) {
      float dropFactor   = dropPredictor.majorImminentDropFactor(audio.player.position(), 4.0);
      boolean cooldownOk = (config.logicalFrameCount - lastRotFlipFrame) > ROTATION_FLIP_COOLDOWN_TICKS;
      boolean shouldFlip = dropFactor > 0.5
                        && smoothDropBass > 0.25
                        && cooldownOk;
      if (shouldFlip) {
        rotDir = -rotDir;
        lastRotFlipFrame = config.logicalFrameCount;
      }
    }
  }
}
