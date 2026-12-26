import { int, min, nf, println } from '../processing/index';

/**
 * TempoLock - tap tempo + locked metronome grid.
 *
 * Minim's onset detector is good at finding kicks but drifts on
 * four-on-the-floor house/techno (every kick is a "beat" so the running
 * mean wanders). For beat-synced visual moves (TriggerEngine drops,
 * crossfades, scene snaps) we want a stable timing grid.
 *
 * Workflow:
 *   T          register a tap
 *   T x4       lock - average gap of last 4 taps becomes the BPM
 *   Shift+T    clear lock, return to onset following
 *
 * Locked grid uses millis() so it survives FPS variance - a frame stutter
 * doesn't shift the downbeat.
 *
 * Read state:
 *   tempoLock.isLocked() - true if grid is authoritative
 *   tempoLock.gridBeatThisFrame() - true once per metronome tick (locked only)
 *   tempoLock.bpm - current locked BPM (0 if unlocked)
 */
export class TempoLock {
  static readonly MAX_TAPS = 8;
  static readonly LOCK_AFTER_TAPS = 4;
  static readonly TAP_WINDOW_MS = 2500; // taps older than this evicted
  static readonly MIN_BPM = 60;
  static readonly MAX_BPM = 200;

  taps: number[] = [];
  locked = false;
  bpm = 0;
  lockEpochMs = 0;
  beatPeriodMs = 0;

  // Internal: which logical metronome tick we last reported as a beat.
  lastReportedTick = -1;

  tap(): void {
    const now = Date.now();
    // Evict stale
    while (this.taps.length !== 0 && now - this.taps[0] > TempoLock.TAP_WINDOW_MS * 2) {
      this.taps.splice(0, 1)[0];
    }
    this.taps.push(now);
    while (this.taps.length > TempoLock.MAX_TAPS) this.taps.splice(0, 1)[0];

    if (this.taps.length >= TempoLock.LOCK_AFTER_TAPS) {
      // Average gap across last LOCK_AFTER_TAPS taps
      const n = min(this.taps.length, TempoLock.LOCK_AFTER_TAPS);
      let sumGap = 0;
      let gaps = 0;
      for (let i = this.taps.length - n + 1; i < this.taps.length; i++) {
        sumGap += this.taps[i] - this.taps[i - 1];
        gaps++;
      }
      if (gaps > 0) {
        const avgGap = sumGap / gaps;
        const candidate = 60000.0 / avgGap;
        if (candidate >= TempoLock.MIN_BPM && candidate <= TempoLock.MAX_BPM) {
          this.bpm = candidate;
          this.beatPeriodMs = int(60000.0 / this.bpm);
          this.lockEpochMs = this.taps[this.taps.length - 1]; // latest tap = downbeat
          this.locked = true;
          this.lastReportedTick = -1;
          println('[TEMPO] locked at ' + nf(this.bpm, 1, 2) + ' BPM (period ' + this.beatPeriodMs + 'ms)');
        }
      }
    } else {
      println('[TEMPO] tap ' + this.taps.length + '/' + TempoLock.LOCK_AFTER_TAPS);
    }
  }

  clear(): void {
    this.taps.length = 0;
    this.locked = false;
    this.bpm = 0;
    this.beatPeriodMs = 0;
    this.lastReportedTick = -1;
    println('[TEMPO] cleared');
  }

  isLocked(): boolean {
    return this.locked;
  }

  // True exactly once per metronome tick. Caller invokes once per frame.
  gridBeatThisFrame(): boolean {
    if (!this.locked || this.beatPeriodMs <= 0) return false;
    const now = Date.now();
    const tick = int((now - this.lockEpochMs) / this.beatPeriodMs);
    if (tick !== this.lastReportedTick && tick >= 0) {
      this.lastReportedTick = tick;
      return true;
    }
    return false;
  }

  statusLabel(): string {
    if (this.locked) return 'LOCK ' + nf(this.bpm, 1, 1) + ' BPM';
    if (this.taps.length > 0) return 'TAP ' + this.taps.length + '/' + TempoLock.LOCK_AFTER_TAPS;
    return 'FOLLOW';
  }
}
