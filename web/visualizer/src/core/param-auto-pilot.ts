import { app } from './app';
import { Controller } from './controller';
import { TUNED_AT_FPS } from './frame-clock';
import { activeParams } from './param-router';
import { SceneParam } from './scene-param';
import { abs, constrain, lerp, min, nf, round } from '../processing/index';

/**
 * ParamAutoPilot - makes scenes carry themselves when nobody is driving.
 *
 * Operating a scene well means moving knobs slowly and hitting accents on
 * musical moments. This class encodes that skill generically: once every
 * input source (controller, keyboard, mouse, web) has been quiet for a
 * while, it gently drifts the active scene's SceneParam knobs - slow
 * Perlin-noise wander around where the operator left them, plus small
 * kicks on beat onsets so the motion follows the music.
 *
 * It writes the SAME SceneParam objects the operator does (the params are
 * the source of truth - see SceneParam.pde), so the moment any real input
 * arrives the drift fades out and manual control wins with no handover
 * glitch. It never synthesises button events, so the held-state vs
 * rising-edge rules in CLAUDE.md are not at risk.
 *
 * Scenes need zero extra code: anything that declares getParams() is
 * automatically autopilot-capable.
 *
 * Toggle with `:`  (enabled by default - sit-back venue experience).
 */
export class ParamAutoPilot {
  // ── Tuning ────────────────────────────────────────────────────────────────
  readonly IDLE_SECONDS_BEFORE_ENGAGE = 30; // quiet time before drift starts
  readonly FADE_IN_SECONDS = 4; // drift strength ramps up this long
  readonly FADE_OUT_LERP = 0.25; // per-frame fade toward 0 on input (fast)
  readonly WANDER_SPAN = 0.3; // knob roams ±30% of its range
  readonly WANDER_CYCLES_PER_MINUTE = 2.5; // how fast the noise field is traversed
  readonly FOLLOW_LERP = 0.02; // per-frame chase toward wander target
  readonly BEAT_KICK_SPAN = 0.1; // beat impulse, fraction of knob range
  readonly BEAT_KICK_DECAY = 0.9; // impulse shrinks to this per frame
  readonly STICK_MOVE_THRESHOLD_PX = 6; // analog jitter below this isn't "input"
  readonly TRIGGER_MOVE_THRESHOLD = 0.05;

  // ── State ─────────────────────────────────────────────────────────────────
  enabled = true;
  lastActivityFrame = 0;
  strength = 0; // 0 = hands off the knobs, 1 = fully drifting
  noiseTime = 0;

  // Per-knob wander state, captured fresh each time drift engages or the
  // scene changes (so drift orbits the operator's last setting, not defaults).
  wanderCenterNorm: Float32Array = new Float32Array(0);
  noiseSeed: Float32Array = new Float32Array(0);
  beatKickNorm: Float32Array = new Float32Array(0);
  capturedScene = -1;
  captured = false;
  nextKickKnob = 0;

  // Previous controller pose for "did a human touch this" detection.
  prevLx = 0;
  prevLy = 0;
  prevRx = 0;
  prevRy = 0;
  prevLt = 0;
  prevRt = 0;

  // Any input source calls this; keyboard/mouse/web hooks live in the main
  // sketch and ParamRouter. Controller motion is detected inside tick().
  noteActivity(): void {
    this.lastActivityFrame = app.config.logicalFrameCount;
  }

  toggleEnabled(): void {
    this.enabled = !this.enabled;
    if (!this.enabled) this.strength = 0;
    this.lastActivityFrame = app.config.logicalFrameCount; // re-arm the idle timer either way
  }

  // Called once per logic tick, after getUserInput().
  tick(c: Controller): void {
    if (!this.enabled) return;

    if (this.controllerTouched(c)) this.noteActivity();

    const idleLongEnough = app.config.logicalFrameCount - this.lastActivityFrame > this.IDLE_SECONDS_BEFORE_ENGAGE * TUNED_AT_FPS; // logic ticks, 60 a second at any frame rate

    if (idleLongEnough) {
      this.strength = min(1, this.strength + 1.0 / (this.FADE_IN_SECONDS * 60));
    } else {
      this.strength = lerp(this.strength, 0, this.FADE_OUT_LERP);
      if (this.strength < 0.01) {
        this.strength = 0;
        this.captured = false;
        return;
      }
    }

    const knobs = activeParams();
    if (knobs.length === 0) {
      this.captured = false;
      return;
    }

    if (!this.captured || this.capturedScene !== app.config.STATE || this.wanderCenterNorm.length !== knobs.length) {
      this.captureBaseline(knobs);
    }

    // Quiet music drifts lazily, loud music drifts faster.
    const audioPush = app.analyzer != null ? constrain(app.analyzer.master, 0, 1) : 0;
    this.noiseTime += (this.WANDER_CYCLES_PER_MINUTE / 3600.0) * (0.4 + audioPush);

    const beatNow = app.analyzer != null && app.analyzer.isBeat;
    if (beatNow) {
      // Accent one knob per beat, rotating, in a random direction.
      const i = this.nextKickKnob % knobs.length;
      this.beatKickNorm[i] += this.BEAT_KICK_SPAN * (app.random(1) < 0.5 ? -1 : 1);
      this.nextKickKnob++;
    }

    for (let i = 0; i < knobs.length; i++) {
      if (!knobs[i].drifts) continue;
      const wander = (app.noise(this.noiseSeed[i], this.noiseTime) * 2 - 1) * this.WANDER_SPAN;
      const targetNorm = constrain(this.wanderCenterNorm[i] + wander + this.beatKickNorm[i], 0, 1);
      knobs[i].setNorm(lerp(knobs[i].norm(), targetNorm, this.FOLLOW_LERP * this.strength));
      this.beatKickNorm[i] *= this.BEAT_KICK_DECAY;
    }
  }

  captureBaseline(knobs: SceneParam[]): void {
    this.wanderCenterNorm = new Float32Array(knobs.length);
    this.noiseSeed = new Float32Array(knobs.length);
    this.beatKickNorm = new Float32Array(knobs.length);
    for (let i = 0; i < knobs.length; i++) {
      this.wanderCenterNorm[i] = knobs[i].norm();
      this.noiseSeed[i] = i * 37.7 + 5.13; // well-separated noise rows per knob
    }
    this.capturedScene = app.config.STATE;
    this.captured = true;
  }

  // True when sticks/triggers moved beyond jitter or any button is down.
  // Web + demo input is merged into the same Controller before tick() runs,
  // so remote drivers also count as "someone is at the wheel".
  controllerTouched(c: Controller): boolean {
    if (c == null) return false;
    const moved =
      abs(c.lx - this.prevLx) > this.STICK_MOVE_THRESHOLD_PX ||
      abs(c.ly - this.prevLy) > this.STICK_MOVE_THRESHOLD_PX ||
      abs(c.rx - this.prevRx) > this.STICK_MOVE_THRESHOLD_PX ||
      abs(c.ry - this.prevRy) > this.STICK_MOVE_THRESHOLD_PX ||
      abs(c.lt - this.prevLt) > this.TRIGGER_MOVE_THRESHOLD ||
      abs(c.rt - this.prevRt) > this.TRIGGER_MOVE_THRESHOLD;
    const pressed =
      c.aButton ||
      c.bButton ||
      c.xButton ||
      c.yButton ||
      c.lbButton ||
      c.rbButton ||
      c.backButton ||
      c.startButton ||
      c.dpadUpHeld ||
      c.dpadDownHeld ||
      c.dpadLeftHeld ||
      c.dpadRightHeld ||
      c.leftStickClickButton ||
      c.rightStickClickButton;
    this.prevLx = c.lx;
    this.prevLy = c.ly;
    this.prevRx = c.rx;
    this.prevRy = c.ry;
    this.prevLt = c.lt;
    this.prevRt = c.rt;
    return moved || pressed;
  }

  isDrifting(): boolean {
    return this.enabled && this.strength > 0.01;
  }

  // ── HUD ───────────────────────────────────────────────────────────────────
  hudLine(): string {
    if (!this.isDrifting()) return null;
    return 'PILOT drifting ' + nf(round(this.strength * 100), 3) + '%';
  }
}
