import { app } from '../core/app';
import { frameClock, tickProgress } from '../core/frame-clock';
import { abs, constrain, floor, max, min, nfp, println, round } from '../processing/index';
import { StringBuilder, floorDiv, floorMod, getenv } from '../processing/java';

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

export const GHOST_TICK_SECONDS = 1 / 60.0; // decisions run on 60 Hz logic ticks
export const GHOST_SLOTS_PER_BEAT = 4; // 16th notes
export const GHOST_BEATS_PER_BAR = 4;
export const GHOST_SLOTS_PER_BAR = GHOST_SLOTS_PER_BEAT * GHOST_BEATS_PER_BAR;

// ── Tempo source: the adapter to the beat clock ──────────────────────────────

// Reads the beat clock once per tick, plus tempo-lock's (T7) lock fields on
// AudioAnalyser: tempoConfidence 0..1, tempoLocked (with its own hysteresis)
// and tempoChanges (+1 on every new tempo, e.g. a DJ transition).
export class GhostTempoSource {
  hasTempo = false;
  secondsPerBeat = 0.5;
  secondsUntilBeat = 0; // from the last tick to the clock's next predicted beat
  readAt = -1; // scene seconds of that tick
  readonly providesLock = true;
  lockConfidence = 0;
  locked = false;
  tempoChanges = 0;

  // Once per logic tick.
  read(now: number): void {
    this.hasTempo = app.analyzer != null && app.analyzer.hasTempo && app.analyzer.bpm > 0;
    if (app.analyzer == null) return;
    this.lockConfidence = constrain(app.analyzer.tempoConfidence, 0, 1);
    this.locked = app.analyzer.tempoLocked;
    this.tempoChanges = app.analyzer.tempoChanges;
    if (!this.hasTempo) return;
    this.secondsPerBeat = 60 / app.analyzer.bpm;
    this.secondsUntilBeat = (1 - constrain(app.analyzer.beatPhase, 0, 1)) * this.secondsPerBeat;
    this.readAt = now;
  }

  // Signed seconds from `moment` to the nearest 16th note of the clock's own grid.
  offsetFromClockGrid(moment: number): number {
    if (!this.hasTempo || this.readAt < 0) return 0;
    const slotSeconds = this.secondsPerBeat / GHOST_SLOTS_PER_BEAT;
    const slots = (moment - (this.readAt + this.secondsUntilBeat)) / slotSeconds;
    return (slots - round(slots)) * slotSeconds;
  }
}

// ── Beat grid ────────────────────────────────────────────────────────────────

// Our copy of the beat clock's grid, in scene seconds. Beat `anchorBeat` is at
// `anchorTime`; beat n is (n - anchorBeat) beat lengths later. Each tick it
// is nudged toward the clock's prediction (a small share of the error), so a
// wobbly clock reading cannot shake the sticks, but a real drift is followed
// within a few beats. A tempo jump (DJ changed song) starts a fresh grid.
export const GHOST_PERIOD_FOLLOW_PER_TICK = 0.05; // share of the tempo difference taken each tick
export const GHOST_PHASE_FOLLOW_PER_TICK = 0.12; // share of the phase error taken each tick
export const GHOST_TEMPO_JUMP_SHARE = 0.04; // a beat length this much different = a new tempo
export const GHOST_PHASE_ERROR_AVERAGING = 0.03; // per tick

export class GhostBeatGrid {
  valid = false;
  period = 0.5; // seconds per beat
  anchorTime = 0;
  anchorBeat = 0;
  phaseErrorAverage = 0; // seconds, how far the clock's beat sits from ours on average
  startedAt = -99; // scene seconds this tempo began (for "listen at least 5 s")
  fresh = 0; // +1 every time the grid restarts (new tempo, lost tempo)

  // Once per logic tick.
  update(now: number, tempo: GhostTempoSource): void {
    if (!tempo.hasTempo) {
      if (this.valid) {
        this.valid = false;
        this.fresh++;
      }
      return;
    }
    const observed = now + tempo.secondsUntilBeat;
    if (!this.valid || abs(tempo.secondsPerBeat / this.period - 1) > GHOST_TEMPO_JUMP_SHARE) {
      this.restart(now, observed, tempo.secondsPerBeat);
      return;
    }
    // Keep the anchor on the latest beat, so a tempo nudge only moves future beats a little.
    while (this.anchorTime + this.period <= now) {
      this.anchorTime += this.period;
      this.anchorBeat++;
    }
    this.period += (tempo.secondsPerBeat - this.period) * GHOST_PERIOD_FOLLOW_PER_TICK; // fps-ok: once per 60 Hz tick
    const beats = (observed - this.anchorTime) / this.period;
    const error = (beats - round(beats)) * this.period;
    this.anchorTime += error * GHOST_PHASE_FOLLOW_PER_TICK; // fps-ok: once per 60 Hz tick
    this.phaseErrorAverage += (abs(error) - this.phaseErrorAverage) * GHOST_PHASE_ERROR_AVERAGING; // fps-ok: once per 60 Hz tick
  }

  restart(now: number, firstBeat: number, secondsPerBeat: number): void {
    this.valid = true;
    this.period = secondsPerBeat;
    this.anchorTime = firstBeat;
    this.anchorBeat = 0;
    this.phaseErrorAverage = 0;
    this.startedAt = now;
    this.fresh++;
  }

  reset(): void {
    this.valid = false;
    this.phaseErrorAverage = 0;
    this.startedAt = -99;
  }

  slotSeconds(): number {
    return this.period / GHOST_SLOTS_PER_BEAT;
  }
  // 16th-note slots from the anchor beat to `moment` (fractional, may be negative).
  slotsFromAnchor(moment: number): number {
    return (moment - this.anchorTime) / this.slotSeconds();
  }
  anchorSlot(): number {
    return this.anchorBeat * GHOST_SLOTS_PER_BEAT;
  }
  // The slot a moment is in (the latest slot at or before it).
  slotAt(moment: number): number {
    return this.anchorSlot() + floor(this.slotsFromAnchor(moment));
  }
  nearestSlot(moment: number): number {
    return this.anchorSlot() + round(this.slotsFromAnchor(moment));
  }
  timeOfSlot(slot: number): number {
    return this.anchorTime + (slot - this.anchorSlot()) * this.slotSeconds();
  }
  // 0 on a beat .. 1 just before the next, on our smooth grid.
  beatFraction(moment: number): number {
    const beats = (moment - this.anchorTime) / this.period;
    return beats - floor(beats);
  }
  tempoAge(now: number): number {
    return this.valid ? now - this.startedAt : 0;
  }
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
export const GHOST_DEFAULT_HIT_DELAY = 0.03; // seconds, one audio block plus a tick
export const GHOST_MOST_HIT_DELAY = 0.09;
export const GHOST_DELAY_LEARNING = 0.05; // per kick hit
export const GHOST_FIT_AVERAGING = 0.06; // per lane hit
export const GHOST_FIT_FORGET_PER_TICK = 0.002; // with no hits, the fit drifts back to "unknown" in ~8 s
export const GHOST_FIT_UNKNOWN = 0.5;
export const GHOST_FIT_POOR = 0.56;
export const GHOST_FIT_GOOD = 0.76;
export const GHOST_PHASE_CALM_SECONDS = 0.012;
export const GHOST_PHASE_SHAKY_SECONDS = 0.045;
export const GHOST_TEMPO_SETTLED_FROM = 1; // seconds of steady tempo
export const GHOST_TEMPO_SETTLED_BY = 4;
export const GHOST_CONFIDENCE_SETTLE_PER_TICK = 0.04;

export class GhostLockJudge {
  fitAverage = GHOST_FIT_UNKNOWN;
  hitDelay = GHOST_DEFAULT_HIT_DELAY;
  ownConfidence = 0;
  confidence = 0; // the one the performer uses

  // A lane hit, detected on this tick.
  heard(now: number, grid: GhostBeatGrid, isKick: boolean): void {
    if (!grid.valid) return;
    const slots = grid.slotsFromAnchor(now - this.hitDelay);
    const fit = 1 - 2 * abs(slots - round(slots));
    this.fitAverage += (fit - this.fitAverage) * GHOST_FIT_AVERAGING;
    if (!isKick) return;
    const eighths = grid.slotsFromAnchor(now) / 2;
    const eighthSeconds = grid.period / 2;
    const late = (eighths - round(eighths)) * eighthSeconds; // seconds after the nearest 8th note
    if (abs(late) < eighthSeconds / 4)
      this.hitDelay = constrain(this.hitDelay + (late - this.hitDelay) * GHOST_DELAY_LEARNING, 0, GHOST_MOST_HIT_DELAY);
  }

  // Once per logic tick.
  update(now: number, grid: GhostBeatGrid, tempo: GhostTempoSource): void {
    this.fitAverage += (GHOST_FIT_UNKNOWN - this.fitAverage) * GHOST_FIT_FORGET_PER_TICK; // fps-ok: once per 60 Hz tick
    let target = 0;
    if (grid.valid) {
      const settled = this.smoothStep(GHOST_TEMPO_SETTLED_FROM, GHOST_TEMPO_SETTLED_BY, grid.tempoAge(now));
      const steady = 1 - this.smoothStep(GHOST_PHASE_CALM_SECONDS, GHOST_PHASE_SHAKY_SECONDS, grid.phaseErrorAverage);
      target = settled * steady * this.fitScore();
    }
    this.ownConfidence += (target - this.ownConfidence) * GHOST_CONFIDENCE_SETTLE_PER_TICK; // fps-ok: once per 60 Hz tick
    this.confidence = tempo.providesLock ? (grid.valid ? tempo.lockConfidence : 0) : this.ownConfidence;
  }

  fitScore(): number {
    return this.smoothStep(GHOST_FIT_POOR, GHOST_FIT_GOOD, this.fitAverage);
  }
  reset(): void {
    this.fitAverage = GHOST_FIT_UNKNOWN;
    this.ownConfidence = this.confidence = 0;
  }

  smoothStep(edge0: number, edge1: number, x: number): number {
    const t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }
}

// ── Groove memory ────────────────────────────────────────────────────────────

// For each lane and each of the 16 slots of a bar: the share of recent bars
// that had a hit there (a tally that fades: each bar keeps 75% of the old
// value, so about the last four bars count). A slot starts playing above
// 0.55 and stops below 0.3 (hysteresis, so the pattern does not flicker).
// Lanes with nothing learned yet play a basic pattern instead.
export const GHOST_LEARN_KICK = 0;
export const GHOST_LEARN_SNARE = 1;
export const GHOST_LEARN_HATS = 2;
export const GHOST_LEARN_ACCENT = 3;
export const GHOST_LEARN_COUNT = 4;
export const GHOST_BAR_KEEP = 0.75;
export const GHOST_SLOT_STARTS = 0.55;
export const GHOST_SLOT_STOPS = 0.3;
export const GHOST_SLOT_TOLERANCE = 0.3; // a hit this far from a slot (in 16ths) is "off the grid", not learned
export const GHOST_BARS_TO_TRUST = 2;
export const GHOST_MOST_BARS_COUNTED = 16;
export const GHOST_KEEP_ON_NEW_TEMPO = 0.3; // a new song probably has a new groove
export const GHOST_BAR_CLOSE_MARGIN = 0.15; // seconds after a bar ends before it is tallied (late detections)
export const GHOST_REALIGN_MARGIN = 0.5; // how much stronger the other choice must be to move "beat one"

export class GhostGrooveMemory {
  readonly share: Float32Array[] = Array.from({ length: GHOST_LEARN_COUNT }, () => new Float32Array(GHOST_SLOTS_PER_BAR));
  readonly plays: boolean[][] = Array.from({ length: GHOST_LEARN_COUNT }, () => new Array<boolean>(GHOST_SLOTS_PER_BAR).fill(false));
  readonly heardInBar: boolean[][][] = Array.from({ length: 2 }, () =>
    Array.from({ length: GHOST_LEARN_COUNT }, () => new Array<boolean>(GHOST_SLOTS_PER_BAR).fill(false)),
  ); // the open bar and the next
  readonly scratch: Float32Array = new Float32Array(GHOST_SLOTS_PER_BAR);
  readonly scratchPlays: boolean[] = new Array<boolean>(GHOST_SLOTS_PER_BAR).fill(false);
  barOffsetBeats = 0; // which grid beat (mod 4) is beat one
  barOpen = false;
  openBar = 0;
  barsHeard = 0;

  barOf(slot: number): number {
    return floorDiv(slot - this.barOffsetBeats * GHOST_SLOTS_PER_BEAT, GHOST_SLOTS_PER_BAR);
  }
  slotInBar(slot: number): number {
    return floorMod(slot - this.barOffsetBeats * GHOST_SLOTS_PER_BEAT, GHOST_SLOTS_PER_BAR);
  }
  isDownbeat(slot: number): boolean {
    return this.slotInBar(slot) === 0;
  }

  // A detected hit at a sound moment.
  heard(lane: number, soundTime: number, grid: GhostBeatGrid): void {
    if (!grid.valid) return;
    const slots = grid.slotsFromAnchor(soundTime);
    if (abs(slots - round(slots)) > GHOST_SLOT_TOLERANCE) return;
    const slot = grid.nearestSlot(soundTime);
    const bar = this.barOf(slot);
    if (!this.barOpen) {
      this.barOpen = true;
      this.openBar = bar;
    }
    if (bar < this.openBar || bar > this.openBar + 1) return;
    this.heardInBar[bar & 1][lane][this.slotInBar(slot)] = true;
  }

  // Once per tick: tally every bar that has fully passed.
  update(now: number, grid: GhostBeatGrid): void {
    if (!grid.valid) return;
    const bar = this.barOf(grid.slotAt(now - GHOST_BAR_CLOSE_MARGIN));
    if (!this.barOpen) {
      this.barOpen = true;
      this.openBar = bar;
      return;
    }
    if (bar - this.openBar > 2) this.openBar = bar - 2; // a long gap: no need to tally empty bars one by one
    while (this.openBar < bar) {
      this.tally(this.openBar & 1);
      this.openBar++;
    }
  }

  tally(which: number): void {
    for (let lane = 0; lane < GHOST_LEARN_COUNT; lane++) {
      for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        const heard = this.heardInBar[which][lane][slot];
        this.heardInBar[which][lane][slot] = false;
        const value = this.share[lane][slot] * GHOST_BAR_KEEP + (heard ? 1 - GHOST_BAR_KEEP : 0);
        this.share[lane][slot] = value;
        if (value > GHOST_SLOT_STARTS) this.plays[lane][slot] = true;
        else if (value < GHOST_SLOT_STOPS) this.plays[lane][slot] = false;
      }
    }
    this.barsHeard = min(this.barsHeard + 1, GHOST_MOST_BARS_COUNTED);
    this.findBeatOne();
  }

  // Snare usually sits on beats 2 and 4, accents and kicks on beat 1. If the
  // tally says otherwise, move "beat one" (the learned pattern moves with it).
  findBeatOne(): void {
    if (this.barsHeard < GHOST_BARS_TO_TRUST * 2) return;
    const BEAT_TWO = 4;
    const BEAT_THREE = 8;
    const BEAT_FOUR = 12;
    const snareBackbeat = this.share[GHOST_LEARN_SNARE][BEAT_TWO] + this.share[GHOST_LEARN_SNARE][BEAT_FOUR];
    const snareOnOneAndThree = this.share[GHOST_LEARN_SNARE][0] + this.share[GHOST_LEARN_SNARE][BEAT_THREE];
    if (snareOnOneAndThree > snareBackbeat + GHOST_REALIGN_MARGIN) {
      this.shiftBeatOne(1);
      return;
    }
    const ACCENT_WEIGHT = 2;
    const onOne = ACCENT_WEIGHT * this.share[GHOST_LEARN_ACCENT][0] + this.share[GHOST_LEARN_KICK][0];
    const onThree = ACCENT_WEIGHT * this.share[GHOST_LEARN_ACCENT][BEAT_THREE] + this.share[GHOST_LEARN_KICK][BEAT_THREE];
    if (onThree > onOne + GHOST_REALIGN_MARGIN) this.shiftBeatOne(2);
  }

  shiftBeatOne(beats: number): void {
    this.barOffsetBeats = floorMod(this.barOffsetBeats + beats, GHOST_BEATS_PER_BAR);
    const by = beats * GHOST_SLOTS_PER_BEAT;
    for (let lane = 0; lane < GHOST_LEARN_COUNT; lane++) {
      for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        this.scratch[slot] = this.share[lane][(slot + by) % GHOST_SLOTS_PER_BAR];
        this.scratchPlays[slot] = this.plays[lane][(slot + by) % GHOST_SLOTS_PER_BAR];
      }
      for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        this.share[lane][slot] = this.scratch[slot];
        this.plays[lane][slot] = this.scratchPlays[slot];
      }
    }
    this.clearOpenBars();
  }

  clearOpenBars(): void {
    this.barOpen = false;
    for (let which = 0; which < 2; which++)
      for (let lane = 0; lane < GHOST_LEARN_COUNT; lane++)
        for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) this.heardInBar[which][lane][slot] = false;
  }

  // A new tempo (DJ transition): keep a faint memory, start counting again.
  newTempo(): void {
    for (let lane = 0; lane < GHOST_LEARN_COUNT; lane++)
      for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        this.share[lane][slot] *= GHOST_KEEP_ON_NEW_TEMPO;
        if (this.share[lane][slot] < GHOST_SLOT_STOPS) this.plays[lane][slot] = false;
      }
    this.barsHeard *= GHOST_KEEP_ON_NEW_TEMPO;
    this.barOffsetBeats = 0;
    this.clearOpenBars();
  }

  reset(): void {
    for (let lane = 0; lane < GHOST_LEARN_COUNT; lane++)
      for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
        this.share[lane][slot] = 0;
        this.plays[lane][slot] = false;
      }
    this.barsHeard = 0;
    this.barOffsetBeats = 0;
    this.clearOpenBars();
  }

  // Has this lane a pattern of its own yet?
  learned(lane: number): boolean {
    if (this.barsHeard < GHOST_BARS_TO_TRUST) return false;
    for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) if (this.plays[lane][slot]) return true;
    return false;
  }

  // Does this lane play at this (absolute) slot? The learned pattern, or a
  // basic one: hats on 8ths, snare on 2 and 4, kick on every beat.
  playsAt(lane: number, slot: number): boolean {
    const inBar = this.slotInBar(slot);
    if (this.learned(lane)) return this.plays[lane][inBar];
    if (lane === GHOST_LEARN_HATS) return inBar % 2 === 0;
    if (lane === GHOST_LEARN_SNARE) return inBar === 4 || inBar === 12;
    if (lane === GHOST_LEARN_KICK) return inBar % GHOST_SLOTS_PER_BEAT === 0;
    return false;
  }

  // How hard: beat one loudest, then beats, then 8ths, then 16ths.
  accentOf(slot: number): number {
    const ON_ONE = 1;
    const ON_BEAT = 0.85;
    const ON_EIGHTH = 0.7;
    const ON_SIXTEENTH = 0.55;
    const inBar = this.slotInBar(slot);
    if (inBar === 0) return ON_ONE;
    if (inBar % GHOST_SLOTS_PER_BEAT === 0) return ON_BEAT;
    return inBar % 2 === 0 ? ON_EIGHTH : ON_SIXTEENTH;
  }

  // "x . x . X ..." for the HUD: one character per slot, built into a reused buffer.
  readonly line = new StringBuilder();
  patternLine(lane: number): string {
    this.line.setLength(0);
    const own = this.learned(lane);
    for (let slot = 0; slot < GHOST_SLOTS_PER_BAR; slot++) {
      const on = own ? this.plays[lane][slot] : this.playsAt(lane, slot + this.barOffsetBeats * GHOST_SLOTS_PER_BEAT);
      this.line.append(on ? (own ? 'x' : 'o') : '.');
    }
    return this.line.toString();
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
export const GHOST_TIMING_ENV = 'MV_GHOSTBAND_TIMING';
export const GHOST_TIMING_REPORT_EVERY = 32;
export const GHOST_TEST_PULSE_SLOT_SECONDS = 0.125; // 16ths of the 120 BPM idle pulse (Audio.IDLE_PULSE_BEAT_SECONDS / 4)
export const MILLISECONDS_PER_SECOND_F = 1000;

export class GhostTimingLog {
  enabled = false;
  decided = false;
  contacts = 0;
  totalContacts = 0;
  planSum = 0;
  planWorst = 0;
  clockSum = 0;
  clockWorst = 0;
  pulseSum = 0;
  pulseWorst = 0;

  // Decided on first use: the frame clock may not exist yet when the scene is built.
  on(): boolean {
    if (!this.decided) {
      this.decided = true;
      this.enabled = frameClock.isFixed() || '1' === getenv(GHOST_TIMING_ENV);
    }
    return this.enabled;
  }

  contact(now: number, plannedAt: number, tempo: GhostTempoSource): void {
    if (!this.on()) return;
    const plan = now - plannedAt;
    const clock = tempo.offsetFromClockGrid(now);
    this.planSum += plan;
    this.planWorst = max(this.planWorst, abs(plan));
    this.clockSum += clock;
    this.clockWorst = max(this.clockWorst, abs(clock));
    if (frameClock.isFixed()) {
      const pretend = frameClock.pretendTickSeconds() + tickProgress() * GHOST_TICK_SECONDS;
      const pulse = pretend - round(pretend / GHOST_TEST_PULSE_SLOT_SECONDS) * GHOST_TEST_PULSE_SLOT_SECONDS;
      this.pulseSum += pulse;
      this.pulseWorst = max(this.pulseWorst, abs(pulse));
    }
    this.contacts++;
    this.totalContacts++;
    if (this.contacts >= GHOST_TIMING_REPORT_EVERY) this.report();
  }

  report(): void {
    if (!this.on() || this.contacts === 0) return;
    let line =
      '[GhostBand timing] ' +
      this.contacts +
      ' contacts (' +
      this.totalContacts +
      ' total): vs plan mean ' +
      this.ms(this.planSum / this.contacts) +
      ' worst ' +
      this.ms(this.planWorst) +
      ' | vs beat clock grid mean ' +
      this.ms(this.clockSum / this.contacts) +
      ' worst ' +
      this.ms(this.clockWorst);
    if (frameClock.isFixed())
      line += ' | vs test pulse mean ' + this.ms(this.pulseSum / this.contacts) + ' worst ' + this.ms(this.pulseWorst);
    println(line);
    this.contacts = 0;
    this.planSum = this.planWorst = this.clockSum = this.clockWorst = this.pulseSum = this.pulseWorst = 0;
  }

  ms(seconds: number): string {
    return nfp(seconds * MILLISECONDS_PER_SECOND_F, 1, 1) + ' ms';
  }
}
