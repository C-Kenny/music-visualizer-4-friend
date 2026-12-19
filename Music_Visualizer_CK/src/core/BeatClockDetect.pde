// BeatClockDetect - BeatClock behind Minim's BeatDetect interface, so every
// scene's audio.beat.detect(...) / audio.beat.isOnset() gets the steady,
// nod-along beat with no scene changes. See BeatClock.pde for how it works.
//
// MV_BEAT=classic brings back Minim's own detector (for A/B listening).
final String CLASSIC_BEAT_ENV_VALUE = "classic";
// A long literal keeps nanosecond maths exact (Processing would turn a
// decimal literal into a float and lose the precision).
final long NANOSECONDS_PER_SECOND = 1000000000L;

BeatDetect makeBeatDetector(float sampleRate) {
  String choice = System.getenv("MV_BEAT");
  if (choice != null && choice.trim().equalsIgnoreCase(CLASSIC_BEAT_ENV_VALUE)) {
    println("[Beat] MV_BEAT=classic: Minim's BeatDetect (loudness jumps)");
    return new BeatDetect();
  }
  return new BeatClockDetect(sampleRate);
}

class BeatClockDetect extends BeatDetect {
  final BeatClock clock;
  final long startNanos = System.nanoTime();

  BeatClockDetect(float sampleRate) {
    super();
    clock = new BeatClock(sampleRate);
  }

  public void detect(AudioBuffer buffer) {
    detect(buffer.toArray());
  }

  // Log the tempo when it settles somewhere new (handy when checking by ear).
  final double TEMPO_LOG_CHANGE_FRACTION = 0.03;
  double loggedBeatsPerMinute = 0;

  public void detect(float[] buffer) {
    clock.update(buffer, secondsSinceStart());
    double bpm = clock.beatsPerMinute();
    if (!clock.hasTempo()) loggedBeatsPerMinute = 0;
    if (clock.isLocked() && Math.abs(bpm - loggedBeatsPerMinute) > loggedBeatsPerMinute * TEMPO_LOG_CHANGE_FRACTION) {
      loggedBeatsPerMinute = bpm;
      println("[Beat] tempo " + nf((float) bpm, 0, 1) + " BPM");
    }
  }

  public boolean isOnset() {
    return clock.isBeat();
  }

  double beatsPerMinute() { return clock.beatsPerMinute(); }

  double secondsSinceStart() {
    // Test mode (MV_FIXED_FPS): pretend tick time, so beats land identically in every run.
    if (frameClock.isFixed()) return frameClock.pretendTickSeconds();
    return (System.nanoTime() - startNanos) / (double) NANOSECONDS_PER_SECOND;
  }

  // Time until the predicted next beat (0 when there is no tempo yet).
  double secondsUntilNextBeat() {
    if (!clock.hasTempo() || clock.nextBeatTime <= 0) return 0;
    return Math.max(0, clock.nextBeatTime - secondsSinceStart());
  }

  // Where we are between beats: 0 on a beat, rising to 1 just before the next.
  double beatPhase() {
    if (!clock.hasTempo() || clock.nextBeatTime <= 0) return 0;
    double phase = 1 - secondsUntilNextBeat() / clock.beatPeriodSeconds;
    return Math.max(0, Math.min(1, phase));
  }
  boolean hasTempo() { return clock.hasTempo(); }
  // Lock (see BeatClock.pde): can a scene play along with the grid right now?
  double tempoConfidence() { return clock.tempoConfidence(); }
  boolean isLocked() { return clock.isLocked(); }
  int tempoChanges() { return clock.tempoChanges(); }
  double secondsLocked() { return clock.secondsLocked(secondsSinceStart()); }
}
