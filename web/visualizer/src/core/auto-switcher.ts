import { app } from './app';
import { int, max, nf } from '../processing/index';
import { StringBuilder } from '../processing/java';

// AutoSwitcher - beat-synced auto scene switching on major drops.
//
// Gated by dropPredictor: only fires when majorImminentDropFactor crosses
// a threshold. Has cooldown + recent-history so switches feel deliberate
// instead of random. Five modes, toggled via L3 / F9, cycled via R3 / Shift+F9.

export class AutoSwitcher {
  // ── Modes ─────────────────────────────────────────────────────────────────
  // (no `static` - Processing classes are inner classes of PApplet)
  readonly MODE_OFF = 0;
  readonly MODE_FAVS_ONLY = 1;
  readonly MODE_FAVS_WEIGHTED = 2;
  readonly MODE_SEQUENTIAL = 3;
  readonly MODE_RANDOM_ALL = 4;
  readonly MODE_COUNT = 5;

  readonly MODE_LABELS: string[] = ['OFF', 'FAVS ONLY', 'FAVS WEIGHTED', 'SEQUENTIAL', 'RANDOM'];

  // ── Tuning ────────────────────────────────────────────────────────────────
  readonly DROP_THRESHOLD = 0.55; // majorImminentDropFactor gate
  readonly COOLDOWN_SECONDS = 60; // between switches
  // Counted in 60 Hz logic ticks (config.logicalFrameCount), not drawn
  // frames: at 144 fps frameCount runs 2.4 times faster than the clock.
  readonly TICKS_PER_SECOND = 60;
  readonly COOLDOWN_TICKS = this.COOLDOWN_SECONDS * this.TICKS_PER_SECOND;
  readonly HISTORY_SIZE = 3; // avoid last N scenes on pick
  readonly FAV_WEIGHT = 3; // weighted mode multiplier

  // ── State ─────────────────────────────────────────────────────────────────
  mode = this.MODE_FAVS_WEIGHTED; // default when enabled
  enabled = false;
  lastSwitchTick = -this.COOLDOWN_TICKS; // logic tick of the last switch; starts ready
  recent: number[] = [];

  // ── Public API ────────────────────────────────────────────────────────────
  toggleEnabled(): void {
    this.enabled = !this.enabled;
    if (this.enabled) this.lastSwitchTick = app.config.logicalFrameCount; // grace period after enabling
  }

  cycleMode(): void {
    this.mode = (this.mode + 1) % this.MODE_COUNT;
    if (this.mode === this.MODE_OFF) this.mode = this.MODE_FAVS_ONLY; // OFF is handled by enabled flag
  }

  // Called every logical tick. Triggers switchScene() when drop detected.
  tick(): void {
    if (!this.enabled) return;
    if (app.dropPredictor == null || !app.dropPredictor.isReady) return;
    if (app.config.logicalFrameCount - this.lastSwitchTick < this.COOLDOWN_TICKS) return;
    if (app.sceneSwitcher.isWaiting) return; // switch already queued
    // A scene out of rotation (startup screen, debug tools) was opened on
    // purpose: a drop must not carry the user away from it.
    if (!app.sceneSwitcher.activeOrder.includes(app.config.STATE)) return;

    if (app.audio == null || app.audio.player == null) return;
    const imminence = app.dropPredictor.majorImminentDropFactor(app.audio.player.position(), 4.0);
    if (imminence < this.DROP_THRESHOLD) return;

    const next = this.pickNext();
    if (next < 0 || next === app.config.STATE) return;

    app.switchScene(next);
    this.lastSwitchTick = app.config.logicalFrameCount;
    this.recent.push(next);
    while (this.recent.length > this.HISTORY_SIZE) this.recent.shift();
  }

  // ── Scene picking ─────────────────────────────────────────────────────────
  pickNext(): number {
    const order = app.sceneSwitcher.activeOrder;
    const favs = app.sceneSwitcher.favourites;
    if (order.length === 0) return -1;

    switch (this.mode) {
      case this.MODE_SEQUENTIAL: {
        const next = app.sceneSwitcher.nextScene(app.config.STATE);
        // Skip blacklisted
        return next;
      }
      case this.MODE_FAVS_ONLY: {
        const pool: number[] = [];
        for (const s of favs) if (order.includes(s) && s !== app.config.STATE && !this.isBlocked(s)) pool.push(s);
        if (pool.length === 0) {
          // Fallback: any fav except current, ignoring history
          for (const s of favs) {
            if (order.includes(s) && s !== app.config.STATE) pool.push(s);
          }
        }
        if (pool.length === 0) return -1;
        return pool[int(app.random(pool.length))];
      }
      case this.MODE_FAVS_WEIGHTED: {
        const pool: number[] = [];
        for (const s of order) {
          if (s === app.config.STATE || this.isBlocked(s)) continue;
          const w = favs.has(s) ? this.FAV_WEIGHT : 1;
          for (let i = 0; i < w; i++) pool.push(s);
        }
        if (pool.length === 0) return -1;
        return pool[int(app.random(pool.length))];
      }
      case this.MODE_RANDOM_ALL: {
        const pool: number[] = [];
        for (const s of order) if (s !== app.config.STATE && !this.isBlocked(s)) pool.push(s);
        if (pool.length === 0) return -1;
        return pool[int(app.random(pool.length))];
      }
    }
    return -1;
  }

  isBlocked(sceneIdx: number): boolean {
    return this.recent.includes(sceneIdx);
  }

  // ── HUD ───────────────────────────────────────────────────────────────────
  hudLine(): string {
    if (!this.enabled) return null;
    const ticksLeft = this.COOLDOWN_TICKS - (app.config.logicalFrameCount - this.lastSwitchTick);
    const secsLeft = max(0, int((ticksLeft + this.TICKS_PER_SECOND - 1) / this.TICKS_PER_SECOND)); // round up
    const label = this.padRight(this.MODE_LABELS[this.mode], 13);
    const right = secsLeft > 0 ? 'cd ' + nf(secsLeft, 3) + 's  ' : '  READY  ';
    return 'AUTO ' + label + right;
  }

  padRight(s: string, n: number): string {
    const sb = new StringBuilder(s);
    while (sb.length() < n) sb.append(' ');
    return sb.toString();
  }
}
