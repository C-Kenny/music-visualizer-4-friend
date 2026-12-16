// GhostBandGroove - how the ghost drummer finds the groove and keeps it.
//
// A real drummer joining a DJ set does not hit when they HEAR a hit (that is
// always late). They listen first, feel where the beat is, count in, and then
// play ON the beat: the stick is already coming down before the sound. So:
//
//   GhostTempoSource  reads the beat clock (analyzer.bpm, beatPhase, hasTempo)
//                     and tempo-lock's lock confidence, locked flag and
//                     tempo-change counter.
//   GhostBeatGrid     our own smooth copy of the beat grid in scene seconds:
//                     "beat number -> moment". Strokes are scheduled on it.
//   GhostLockJudge    how sure we are the grid is right: steady tempo, steady
//                     phase, and detected lane hits landing on grid slots.
//   GhostGrooveMemory per bar, which 16th-note slots usually have a snare, hats
//                     or kick hit (a slowly fading tally per slot). The hands
//                     play that pattern; detected hits only TEACH it.
//   GhostTimingLog    headless proof: planned contact vs the moment drawn, vs
//                     the beat clock, vs the test pulse (test mode).
//
// Everything is fixed-size arrays, updated once per 60 Hz logic tick (O(1)),
// so 60 and 144 fps make the same decisions.

final float GHOST_TICK_SECONDS = 1 / 60.0;     // decisions run on 60 Hz logic ticks
final int GHOST_SLOTS_PER_BEAT = 4;            // 16th notes
final int GHOST_BEATS_PER_BAR = 4;
final int GHOST_SLOTS_PER_BAR = GHOST_SLOTS_PER_BEAT * GHOST_BEATS_PER_BAR;

// ── Tempo source: the adapter to the beat clock ──────────────────────────────

// Reads the beat clock once per tick, plus tempo-lock's (T7) lock fields on
// AudioAnalyser: tempoConfidence 0..1, tempoLocked (with its own hysteresis)
// and tempoChanges (+1 on every new tempo, e.g. a DJ transition).
class GhostTempoSource {
  boolean hasTempo;
  float secondsPerBeat = .5;
  float secondsUntilBeat;        // from the last tick to the clock's next predicted beat
  float readAt = -1;             // scene seconds of that tick
  final boolean providesLock = true;
  float lockConfidence;
  boolean locked;
  int tempoChanges;

  // Once per logic tick.
  void read(float now) {
    hasTempo = analyzer != null && analyzer.hasTempo && analyzer.bpm > 0;
    if (analyzer == null) return;
    lockConfidence = constrain(analyzer.tempoConfidence, 0, 1);
    locked = analyzer.tempoLocked;
    tempoChanges = analyzer.tempoChanges;
    if (!hasTempo) return;
    secondsPerBeat = 60 / analyzer.bpm;
    secondsUntilBeat = (1 - constrain(analyzer.beatPhase, 0, 1)) * secondsPerBeat;
    readAt = now;
  }

  // Signed seconds from `moment` to the nearest 16th note of the clock's own grid.
  float offsetFromClockGrid(float moment) {
    if (!hasTempo || readAt < 0) return 0;
    float slotSeconds = secondsPerBeat / GHOST_SLOTS_PER_BEAT;
    float slots = (moment - (readAt + secondsUntilBeat)) / slotSeconds;
    return (slots - round(slots)) * slotSeconds;
  }
}

// ── Beat grid ────────────────────────────────────────────────────────────────

// Our copy of the beat clock's grid, in scene seconds. Beat `anchorBeat` is at
// `anchorTime`; beat n is (n - anchorBeat) beat lengths later. Each tick it
// is nudged toward the clock's prediction (a small share of the error), so a
// wobbly clock reading cannot shake the sticks, but a real drift is followed
// within a few beats. A tempo jump (DJ changed song) starts a fresh grid.
final float GHOST_PERIOD_FOLLOW_PER_TICK = .05;   // share of the tempo difference taken each tick
final float GHOST_PHASE_FOLLOW_PER_TICK = .12;    // share of the phase error taken each tick
final float GHOST_TEMPO_JUMP_SHARE = .04;         // a beat length this much different = a new tempo
final float GHOST_PHASE_ERROR_AVERAGING = .03;    // per tick

class GhostBeatGrid {
  boolean valid = false;
  float period = .5;            // seconds per beat
  float anchorTime;
  int anchorBeat;
  float phaseErrorAverage = 0;  // seconds, how far the clock's beat sits from ours on average
  float startedAt = -99;        // scene seconds this tempo began (for "listen at least 5 s")
  int fresh = 0;                // +1 every time the grid restarts (new tempo, lost tempo)

  // Once per logic tick.
  void update(float now, GhostTempoSource tempo) {
    if (!tempo.hasTempo) {
      if (valid) { valid = false; fresh++; }
      return;
    }
    float observed = now + tempo.secondsUntilBeat;
    if (!valid || abs(tempo.secondsPerBeat / period - 1) > GHOST_TEMPO_JUMP_SHARE) {
      restart(now, observed, tempo.secondsPerBeat);
      return;
    }
    // Keep the anchor on the latest beat, so a tempo nudge only moves future beats a little.
    while (anchorTime + period <= now) { anchorTime += period; anchorBeat++; }
    period += (tempo.secondsPerBeat - period) * GHOST_PERIOD_FOLLOW_PER_TICK;   // fps-ok: once per 60 Hz tick
    float beats = (observed - anchorTime) / period;
    float error = (beats - round(beats)) * period;
    anchorTime += error * GHOST_PHASE_FOLLOW_PER_TICK;                         // fps-ok: once per 60 Hz tick
    phaseErrorAverage += (abs(error) - phaseErrorAverage) * GHOST_PHASE_ERROR_AVERAGING;   // fps-ok: once per 60 Hz tick
  }

  void restart(float now, float firstBeat, float secondsPerBeat) {
    valid = true;
    period = secondsPerBeat;
    anchorTime = firstBeat;
    anchorBeat = 0;
    phaseErrorAverage = 0;
    startedAt = now;
    fresh++;
  }

  void reset() { valid = false; phaseErrorAverage = 0; startedAt = -99; }

  float slotSeconds() { return period / GHOST_SLOTS_PER_BEAT; }
  // 16th-note slots from the anchor beat to `moment` (fractional, may be negative).
  float slotsFromAnchor(float moment) { return (moment - anchorTime) / slotSeconds(); }
  int anchorSlot() { return anchorBeat * GHOST_SLOTS_PER_BEAT; }
  // The slot a moment is in (the latest slot at or before it).
  int slotAt(float moment) { return anchorSlot() + floor(slotsFromAnchor(moment)); }
  int nearestSlot(float moment) { return anchorSlot() + round(slotsFromAnchor(moment)); }
  float timeOfSlot(int slot) { return anchorTime + (slot - anchorSlot()) * slotSeconds(); }
  // 0 on a beat .. 1 just before the next, on our smooth grid.
  float beatFraction(float moment) {
    float beats = (moment - anchorTime) / period;
    return beats - floor(beats);
  }
  float tempoAge(float now) { return valid ? now - startedAt : 0; }
}

// ── Lock judge ───────────────────────────────────────────────────────────────

// How sure are we that the grid is right, 0..1? The performer uses
// tempo-lock's confidence; this own estimate is kept for the HUD and the
// timing log, and in case the tempo source stops providing a lock. Three questions:
//   steady tempo  - how long this tempo has held (a DJ change resets it)
//   steady phase  - how far the clock's beats wander from our smooth grid
//   hits fit      - do the detected lane hits land near 16th-note slots?
//                   Random hits score 0.5 on average, on-grid hits near 1.
// It also learns the detection delay (sound -> lane hit) from the kick: kicks
// sit on 8th notes, so their average lateness against the grid is the delay.
final float GHOST_DEFAULT_HIT_DELAY = .03;        // seconds, one audio block plus a tick
final float GHOST_MOST_HIT_DELAY = .09;
final float GHOST_DELAY_LEARNING = .05;           // per kick hit
final float GHOST_FIT_AVERAGING = .06;            // per lane hit
final float GHOST_FIT_FORGET_PER_TICK = .002;     // with no hits, the fit drifts back to "unknown" in ~8 s
final float GHOST_FIT_UNKNOWN = .5, GHOST_FIT_POOR = .56, GHOST_FIT_GOOD = .76;
final float GHOST_PHASE_CALM_SECONDS = .012, GHOST_PHASE_SHAKY_SECONDS = .045;
final float GHOST_TEMPO_SETTLED_FROM = 1, GHOST_TEMPO_SETTLED_BY = 4;   // seconds of steady tempo
final float GHOST_CONFIDENCE_SETTLE_PER_TICK = .04;

class GhostLockJudge {
  float fitAverage = GHOST_FIT_UNKNOWN;
  float hitDelay = GHOST_DEFAULT_HIT_DELAY;
  float ownConfidence = 0;
  float confidence = 0;          // the one the performer uses

  // A lane hit, detected on this tick.
  void heard(float now, GhostBeatGrid grid, boolean isKick) {
    if (!grid.valid) return;
    float slots = grid.slotsFromAnchor(now - hitDelay);
    float fit = 1 - 2 * abs(slots - round(slots));
    fitAverage += (fit - fitAverage) * GHOST_FIT_AVERAGING;
    if (!isKick) return;
    float eighths = grid.slotsFromAnchor(now) / 2;
    float eighthSeconds = grid.period / 2;
    float late = (eighths - round(eighths)) * eighthSeconds;   // seconds after the nearest 8th note
    if (abs(late) < eighthSeconds / 4) hitDelay = constrain(hitDelay + (late - hitDelay) * GHOST_DELAY_LEARNING, 0, GHOST_MOST_HIT_DELAY);
  }

  // Once per logic tick.
  void update(float now, GhostBeatGrid grid, GhostTempoSource tempo) {
    fitAverage += (GHOST_FIT_UNKNOWN - fitAverage) * GHOST_FIT_FORGET_PER_TICK;   // fps-ok: once per 60 Hz tick
    float target = 0;
    if (grid.valid) {
      float settled = smoothStep(GHOST_TEMPO_SETTLED_FROM, GHOST_TEMPO_SETTLED_BY, grid.tempoAge(now));
      float steady = 1 - smoothStep(GHOST_PHASE_CALM_SECONDS, GHOST_PHASE_SHAKY_SECONDS, grid.phaseErrorAverage);
      target = settled * steady * fitScore();
    }
    ownConfidence += (target - ownConfidence) * GHOST_CONFIDENCE_SETTLE_PER_TICK;   // fps-ok: once per 60 Hz tick
    confidence = tempo.providesLock ? (grid.valid ? tempo.lockConfidence : 0) : ownConfidence;
  }

  float fitScore() { return smoothStep(GHOST_FIT_POOR, GHOST_FIT_GOOD, fitAverage); }
  void reset() { fitAverage = GHOST_FIT_UNKNOWN; ownConfidence = confidence = 0; }

  float smoothStep(float edge0, float edge1, float x) {
    float t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }
}

// ── Groove memory ────────────────────────────────────────────────────────────

// For each lane and each of the 16 slots of a bar: the share of recent bars
// that had a hit there (a tally that fades: each bar keeps 75% of the old
// value, so about the last four bars count). A slot starts playing above
// 0.55 and stops below 0.3 (hysteresis, so the pattern does not flicker).
// Lanes with nothing learned yet play a basic pattern instead.
final int GHOST_LEARN_KICK = 0, GHOST_LEARN_SNARE = 1, GHOST_LEARN_HATS = 2, GHOST_LEARN_ACCENT = 3, GHOST_LEARN_COUNT = 4;
final float GHOST_BAR_KEEP = .75;
final float GHOST_SLOT_STARTS = .55, GHOST_SLOT_STOPS = .3;
final float GHOST_SLOT_TOLERANCE = .3;            // a hit this far from a slot (in 16ths) is "off the grid", not learned
final float GHOST_BARS_TO_TRUST = 2;
final float GHOST_MOST_BARS_COUNTED = 16;
final float GHOST_KEEP_ON_NEW_TEMPO = .3;         // a new song probably has a new groove
final float GHOST_BAR_CLOSE_MARGIN = .15;         // seconds after a bar ends before it is tallied (late detections)
final float GHOST_REALIGN_MARGIN = .5;            // how much stronger the other choice must be to move "beat one"

class GhostGrooveMemory {
  final float[][] share = new float[GHOST_LEARN_COUNT][GHOST_SLOTS_PER_BAR];
  final boolean[][] plays = new boolean[GHOST_LEARN_COUNT][GHOST_SLOTS_PER_BAR];
  final boolean[][][] heardInBar = new boolean[2][GHOST_LEARN_COUNT][GHOST_SLOTS_PER_BAR];   // the open bar and the next
  final float[] scratch = new float[GHOST_SLOTS_PER_BAR];
  final boolean[] scratchPlays = new boolean[GHOST_SLOTS_PER_BAR];
  int barOffsetBeats = 0;       // which grid beat (mod 4) is beat one
  boolean barOpen = false;
  int openBar;
  float barsHeard = 0;

  int barOf(int slot) { return Math.floorDiv(slot - barOffsetBeats * GHOST_SLOTS_PER_BEAT, GHOST_SLOTS_PER_BAR); }
  int slotInBar(int slot) { return Math.floorMod(slot - barOffsetBeats * GHOST_SLOTS_PER_BEAT, GHOST_SLOTS_PER_BAR); }
  boolean isDownbeat(int slot) { return slotInBar(slot) == 0; }

  // A detected hit at a sound moment.
  void heard(int lane, float soundTime, GhostBeatGrid grid) {
    if (!grid.valid) return;
    float slots = grid.slotsFromAnchor(soundTime);
    if (abs(slots - round(slots)) > GHOST_SLOT_TOLERANCE) return;
    int slot = grid.nearestSlot(soundTime);
    int bar = barOf(slot);
    if (!barOpen) { barOpen = true; openBar = bar; }
    if (bar < openBar || bar > openBar + 1) return;
    heardInBar[bar & 1][lane][slotInBar(slot)] = true;
  }

  // Once per tick: tally every bar that has fully passed.
  void update(float now, GhostBeatGrid grid) {
    if (!grid.valid) return;
    int bar = barOf(grid.slotAt(now - GHOST_BAR_CLOSE_MARGIN));
    if (!barOpen) { barOpen = true; openBar = bar; return; }
    if (bar - openBar > 2) openBar = bar - 2;   // a long gap: no need to tally empty bars one by one
    while (openBar < bar) { tally(openBar & 1); openBar++; }
  }

  void tally(int which) {
    for (int lane = 0; lane < GHOST_LEARN_COUNT; lane++) {
      for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        boolean heard = heardInBar[which][lane][slot];
        heardInBar[which][lane][slot] = false;
        float value = share[lane][slot] * GHOST_BAR_KEEP + (heard ? 1 - GHOST_BAR_KEEP : 0);
        share[lane][slot] = value;
        if (value > GHOST_SLOT_STARTS) plays[lane][slot] = true;
        else if (value < GHOST_SLOT_STOPS) plays[lane][slot] = false;
      }
    }
    barsHeard = min(barsHeard + 1, GHOST_MOST_BARS_COUNTED);
    findBeatOne();
  }

  // Snare usually sits on beats 2 and 4, accents and kicks on beat 1. If the
  // tally says otherwise, move "beat one" (the learned pattern moves with it).
  void findBeatOne() {
    if (barsHeard < GHOST_BARS_TO_TRUST * 2) return;
    final int BEAT_TWO = 4, BEAT_THREE = 8, BEAT_FOUR = 12;
    float snareBackbeat = share[GHOST_LEARN_SNARE][BEAT_TWO] + share[GHOST_LEARN_SNARE][BEAT_FOUR];
    float snareOnOneAndThree = share[GHOST_LEARN_SNARE][0] + share[GHOST_LEARN_SNARE][BEAT_THREE];
    if (snareOnOneAndThree > snareBackbeat + GHOST_REALIGN_MARGIN) { shiftBeatOne(1); return; }
    final float ACCENT_WEIGHT = 2;
    float onOne = ACCENT_WEIGHT * share[GHOST_LEARN_ACCENT][0] + share[GHOST_LEARN_KICK][0];
    float onThree = ACCENT_WEIGHT * share[GHOST_LEARN_ACCENT][BEAT_THREE] + share[GHOST_LEARN_KICK][BEAT_THREE];
    if (onThree > onOne + GHOST_REALIGN_MARGIN) shiftBeatOne(2);
  }

  void shiftBeatOne(int beats) {
    barOffsetBeats = Math.floorMod(barOffsetBeats + beats, GHOST_BEATS_PER_BAR);
    int by = beats * GHOST_SLOTS_PER_BEAT;
    for (int lane = 0; lane < GHOST_LEARN_COUNT; lane++) {
      for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        scratch[slot] = share[lane][(slot + by) % GHOST_SLOTS_PER_BAR];
        scratchPlays[slot] = plays[lane][(slot + by) % GHOST_SLOTS_PER_BAR];
      }
      for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) { share[lane][slot] = scratch[slot]; plays[lane][slot] = scratchPlays[slot]; }
    }
    clearOpenBars();
  }

  void clearOpenBars() {
    barOpen = false;
    for (int which = 0; which < 2; which++)
      for (int lane = 0; lane < GHOST_LEARN_COUNT; lane++)
        for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) heardInBar[which][lane][slot] = false;
  }

  // A new tempo (DJ transition): keep a faint memory, start counting again.
  void newTempo() {
    for (int lane = 0; lane < GHOST_LEARN_COUNT; lane++)
      for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        share[lane][slot] *= GHOST_KEEP_ON_NEW_TEMPO;
        if (share[lane][slot] < GHOST_SLOT_STOPS) plays[lane][slot] = false;
      }
    barsHeard *= GHOST_KEEP_ON_NEW_TEMPO;
    barOffsetBeats = 0;
    clearOpenBars();
  }

  void reset() {
    for (int lane = 0; lane < GHOST_LEARN_COUNT; lane++)
      for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) { share[lane][slot] = 0; plays[lane][slot] = false; }
    barsHeard = 0;
    barOffsetBeats = 0;
    clearOpenBars();
  }

  // Has this lane a pattern of its own yet?
  boolean learned(int lane) {
    if (barsHeard < GHOST_BARS_TO_TRUST) return false;
    for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) if (plays[lane][slot]) return true;
    return false;
  }

  // Does this lane play at this (absolute) slot? The learned pattern, or a
  // basic one: hats on 8ths, snare on 2 and 4, kick on every beat.
  boolean playsAt(int lane, int slot) {
    int inBar = slotInBar(slot);
    if (learned(lane)) return plays[lane][inBar];
    if (lane == GHOST_LEARN_HATS) return inBar % 2 == 0;
    if (lane == GHOST_LEARN_SNARE) return inBar == 4 || inBar == 12;
    if (lane == GHOST_LEARN_KICK) return inBar % GHOST_SLOTS_PER_BEAT == 0;
    return false;
  }

  // How hard: beat one loudest, then beats, then 8ths, then 16ths.
  float accentOf(int slot) {
    final float ON_ONE = 1, ON_BEAT = .85, ON_EIGHTH = .7, ON_SIXTEENTH = .55;
    int inBar = slotInBar(slot);
    if (inBar == 0) return ON_ONE;
    if (inBar % GHOST_SLOTS_PER_BEAT == 0) return ON_BEAT;
    return inBar % 2 == 0 ? ON_EIGHTH : ON_SIXTEENTH;
  }

  // "x . x . X ..." for the HUD: one character per slot, built into a reused buffer.
  final StringBuilder line = new StringBuilder(GHOST_SLOTS_PER_BAR);
  String patternLine(int lane) {
    line.setLength(0);
    boolean own = learned(lane);
    for (int slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
      boolean on = own ? plays[lane][slot] : playsAt(lane, slot + barOffsetBeats * GHOST_SLOTS_PER_BEAT);
      line.append(on ? (own ? 'x' : 'o') : '.');
    }
    return line.toString();
  }
}

// ── Timing log ───────────────────────────────────────────────────────────────

// In test mode (MV_FIXED_FPS: speed, capture) or with MV_GHOSTBAND_TIMING=1,
// every scheduled stick contact is measured three ways:
//   vs plan   - the frame the stick touched vs the moment it was scheduled for
//               (frame rounding: within half a frame)
//   vs clock  - vs the nearest 16th of the beat clock's own grid (how well our
//               grid follows the clock)
//   vs pulse  - test mode only: vs the nearest 16th of the synthetic 120 BPM
//               pulse (meaningless when a capture plays a song)
// A summary line is printed every GHOST_TIMING_REPORT_EVERY contacts.
final String GHOST_TIMING_ENV = "MV_GHOSTBAND_TIMING";
final int GHOST_TIMING_REPORT_EVERY = 32;
final float GHOST_TEST_PULSE_SLOT_SECONDS = .125;   // 16ths of the 120 BPM idle pulse (Audio.IDLE_PULSE_BEAT_SECONDS / 4)
final float MILLISECONDS_PER_SECOND_F = 1000;

class GhostTimingLog {
  boolean enabled, decided = false;
  int contacts, totalContacts;
  float planSum, planWorst, clockSum, clockWorst, pulseSum, pulseWorst;

  // Decided on first use: the frame clock may not exist yet when the scene is built.
  boolean on() {
    if (!decided) { decided = true; enabled = frameClock.isFixed() || "1".equals(System.getenv(GHOST_TIMING_ENV)); }
    return enabled;
  }

  void contact(float now, float plannedAt, GhostTempoSource tempo) {
    if (!on()) return;
    float plan = now - plannedAt;
    float clock = tempo.offsetFromClockGrid(now);
    planSum += plan; planWorst = max(planWorst, abs(plan));
    clockSum += clock; clockWorst = max(clockWorst, abs(clock));
    if (frameClock.isFixed()) {
      float pretend = (float) frameClock.pretendTickSeconds() + tickProgress() * GHOST_TICK_SECONDS;
      float pulse = pretend - round(pretend / GHOST_TEST_PULSE_SLOT_SECONDS) * GHOST_TEST_PULSE_SLOT_SECONDS;
      pulseSum += pulse; pulseWorst = max(pulseWorst, abs(pulse));
    }
    contacts++; totalContacts++;
    if (contacts >= GHOST_TIMING_REPORT_EVERY) report();
  }

  void report() {
    if (!on() || contacts == 0) return;
    String line = "[GhostBand timing] " + contacts + " contacts (" + totalContacts + " total): vs plan mean " + ms(planSum / contacts) + " worst " + ms(planWorst)
      + " | vs beat clock grid mean " + ms(clockSum / contacts) + " worst " + ms(clockWorst);
    if (frameClock.isFixed()) line += " | vs test pulse mean " + ms(pulseSum / contacts) + " worst " + ms(pulseWorst);
    println(line);
    contacts = 0;
    planSum = planWorst = clockSum = clockWorst = pulseSum = pulseWorst = 0;
  }

  String ms(float seconds) { return nfp(seconds * MILLISECONDS_PER_SECOND_F, 1, 1) + " ms"; }
}
