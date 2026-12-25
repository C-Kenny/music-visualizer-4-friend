import { app } from './app';
import { constrain, int, max, pow, sqrt } from '../processing/index';
import { getenv, nanoTime, parseInteger } from '../processing/java';

/**
 * FrameClock - lets scenes move by elapsed time, so they look the same at
 * 60, 144 or 240 frames per second.
 *
 * Most scenes were tuned as "per frame at 60 fps": lerp(x, target, 0.1) each
 * frame, angle += 0.02 each frame, speed *= 0.95 each frame. Drawn 144 times
 * a second, those run 2.4 times too fast. The helpers below take the same
 * 60 fps numbers and scale them to the length of the frame being drawn:
 *
 *   per frame at 60 fps            any frame rate
 *   lerp(x, t, 0.1)            ->  lerp(x, t, ease(0.1))
 *   angle += 0.02              ->  angle += stepAt60(0.02)
 *   speed *= 0.95              ->  speed *= decay(0.95)
 *   x += random(-a, a)         ->  x += jitterAt60(random(-a, a))
 *   if (random(1) < 0.1) ...   ->  if (chance(0.1)) ...
 *   frameCount * 0.01          ->  animationFrames() * 0.01
 *   if (frameCount % 30 == 0)  ->  Every halfSecond = new Every(0.5); if (halfSecond.ready()) ...
 *   if (analyzer.isBeat)       ->  if (beatOnce())
 *   if (analyzer.kick.hit)     ->  if (analyzer.kick.hit && newTick())
 *
 * At exactly 60 fps every helper returns today's number, so a converted scene
 * looks identical at 60 fps and moves at the same speed at any other rate.
 * A converted scene then returns true from rendersEveryFrame().
 * See documentation/frame_rate_independence.md.
 *
 * Test mode (scripts/test/speed-test.sh): MV_FIXED_FPS=144 makes every frame
 * exactly 1/144 s of pretend time, whatever the machine manages, so two runs
 * can be compared at the same moments. Test mode also counts logic ticks from
 * the draw number, makes millis() and the beat clock read pretend time and
 * seeds random()/noise() (see SpeedTestMode.pde).
 */

export const TUNED_AT_FPS = 60; // the rate every scene's numbers were written for
export const LONGEST_FRAME_SECONDS = 1 / 15; // a hitch (scene switch, memory clean-up) moves things at most this far
export const NANOS_PER_SECOND = 1e9;
export const LOGIC_TICK_MS = 16.666667; // one 60 Hz logic tick, the same number the frame loop uses
export const TICK_ROUNDING_SLACK = 0.5; // test mode: half a tick on top so float rounding never drops one
export const TEST_MODE_RANDOM_SEED = 1; // test mode: same random()/noise() in every run
export const MILLIS_PER_SECOND = 1000;

export class FrameClock {
  frameSeconds = 1 / TUNED_AT_FPS; // length of the frame being drawn now
  sceneSeconds = 0; // time since the current scene started
  fixedFps = 0; // 0 = real time; otherwise test mode
  sceneShown = -1;
  lastFrameNanos = -1;
  lastTickSeen = -1;
  firstFrameOfTick = true; // true on the first drawn frame of each 60 Hz logic tick
  pretendDraws = 0; // test mode: draws so far (after the loading screen)
  pretendTicksRun = 0; // test mode: logic ticks handed out so far

  constructor() {
    let fromEnvironment = 0;
    try {
      fromEnvironment = parseInteger(getenv('MV_FIXED_FPS'));
    } catch (notSet) {}
    this.fixedFps = max(0, fromEnvironment);
    if (this.isFixed()) this.seedRandomness();
  }

  // Test mode: every run starts random() and noise() from the same place.
  seedRandomness(): void {
    app.randomSeed(TEST_MODE_RANDOM_SEED);
    app.noiseSeed(TEST_MODE_RANDOM_SEED);
  }

  // Replaying a long gap repeatedly analyses the same live audio buffer
  // and polls the controller before the next picture can reach the screen.
  // Keep two ticks plus the sub-tick phase. Preserve the existing long-pause
  // reset and leave fixed-rate test clocks alone.
  liveStepMillis(elapsedMs: number): number {
    if (elapsedMs > 100) return LOGIC_TICK_MS;
    return Math.min(elapsedMs, 2 * LOGIC_TICK_MS);
  }

  isFixed(): boolean {
    return this.fixedFps > 0;
  }

  // Called by the frame loop right before a scene draws.
  beginSceneFrame(scene: number): void {
    if (scene !== this.sceneShown) {
      this.sceneShown = scene;
      this.sceneSeconds = 0;
      this.lastFrameNanos = -1;
      if (this.isFixed()) this.seedRandomness();
    }
    // No tick has run before the very first one: nothing new to act on yet.
    this.firstFrameOfTick = app.config.logicalFrameCount !== this.lastTickSeen && app.config.logicalFrameCount > 0;
    this.lastTickSeen = app.config.logicalFrameCount;
    if (this.isFixed()) {
      this.frameSeconds = 1 / this.fixedFps;
    } else {
      // nanoTime, not millis(): a 144 Hz frame is 6.9 ms, and whole
      // milliseconds would flip between 6 and 7 and make motion stutter.
      const now = nanoTime();
      this.frameSeconds =
        this.lastFrameNanos < 0 ? 1 / TUNED_AT_FPS : constrain((now - this.lastFrameNanos) / NANOS_PER_SECOND, 0, LONGEST_FRAME_SECONDS);
      this.lastFrameNanos = now;
    }
    this.sceneSeconds += this.frameSeconds;
  }

  // How many 60 fps frames this frame is worth (2.4 at 25 fps, 0.42 at 144 fps).
  framesAt60(): number {
    return this.frameSeconds * TUNED_AT_FPS;
  }

  // Test mode: called once per draw by the frame loop. Counts the draw and
  // returns the milliseconds to add to its (emptied) tick accumulator. The
  // tick count comes from whole numbers (draws * 60 / fps), so after 288 draws
  // at 144 fps exactly 120 ticks have run, like after 120 draws at 60 fps.
  fixedModeMillisThisDraw(): number {
    this.pretendDraws++;
    const ticksDue = int((this.pretendDraws * int(TUNED_AT_FPS)) / this.fixedFps);
    const ticksNow = ticksDue - this.pretendTicksRun;
    this.pretendTicksRun = ticksDue;
    return (ticksNow + TICK_ROUNDING_SLACK) * LOGIC_TICK_MS;
  }

  // Test mode: pretend time since the first draw, for millis().
  pretendMillis(): number {
    return int((this.pretendDraws * MILLIS_PER_SECOND) / this.fixedFps) | 0;
  }

  // Test mode: pretend time of the current logic tick, for the beat clock.
  pretendTickSeconds(): number {
    return app.config.logicalFrameCount / TUNED_AT_FPS;
  }
}

export const frameClock = new FrameClock();

// lerp(x, target, ease(k)): close the same share of the gap per second as
// lerp(x, target, k) did per 60 fps frame.
export function ease(perFrameAt60: number): number {
  return 1 - pow(1 - constrain(perFrameAt60, 0, 1), frameClock.framesAt60());
}

// x *= decay(k): shrink by the same amount per second as x *= k per 60 fps frame.
export function decay(perFrameAt60: number): number {
  return pow(max(0, perFrameAt60), frameClock.framesAt60());
}

// x += stepAt60(s): move as far per second as x += s did per 60 fps frame.
export function stepAt60(perFrameAt60: number): number {
  return perFrameAt60 * frameClock.framesAt60();
}

// x += jitterAt60(random(-a, a)): a random shove each frame. Random shoves
// add up like a random walk, whose spread grows with the square root of the
// number of steps, so the shove scales by sqrt of the frame length (a plain
// stepAt60 would make the shake look calmer at 144 fps).
export function jitterAt60(perFrameAt60: number): number {
  return perFrameAt60 * sqrt(frameClock.framesAt60());
}

// chance(p): happens as often per second as random(1) < p did per 60 fps frame.
export function chance(perFrameAt60: number): boolean {
  const perThisFrame = 1 - pow(1 - constrain(perFrameAt60, 0, 1), frameClock.framesAt60());
  return app.random(1) < perThisFrame;
}

// A frame counter that counts time: 60 per second at any frame rate.
// Drop-in for frameCount in motion formulas like sin(frameCount * 0.05).
export function animationFrames(): number {
  return frameClock.sceneSeconds * TUNED_AT_FPS;
}

// Use instead of System.nanoTime() when a scene times its own frames: the same
// clock, except in test mode (MV_FIXED_FPS) where it is pretend time, so the
// speed test can compare runs. nanoTime itself cannot be faked.
export const NANOS_PER_MILLI = 1000000;
export function frameNanos(): number {
  if (frameClock.isFixed()) return Math.trunc((frameClock.pretendDraws * NANOS_PER_MILLI * MILLIS_PER_SECOND) / frameClock.fixedFps); // larger than an int after two seconds
  return nanoTime();
}

// Seconds since the current scene started.
export function sceneSeconds(): number {
  return frameClock.sceneSeconds;
}

// Audio and input update on 60 Hz logic ticks. At 144 fps one tick spans two
// or three drawn frames, so a flag like analyzer.isBeat or analyzer.kick.hit
// would fire two or three times. newTick() is true only on the first drawn
// frame of each tick: "analyzer.kick.hit && newTick()" fires once per hit.
// Safe to call any number of times in one frame.
export function newTick(): boolean {
  return frameClock.firstFrameOfTick;
}

// How far the current moment is past the last logic tick, in ticks (0..1).
// For scenes that simulate once per tick (if (newTick()) step();) but draw
// every frame: draw things slid ahead along their last step by this much,
// so motion stays smooth at 144 fps while the simulation stays exactly the
// tuned 60 Hz one.
export function tickProgress(): number {
  if (frameClock.isFixed()) {
    const sixtiethsDrawn = frameClock.pretendDraws * int(TUNED_AT_FPS);
    return (sixtiethsDrawn % frameClock.fixedFps) / frameClock.fixedFps;
  }
  return constrain(app.accumulator / LOGIC_TICK_MS, 0, 1);
}

// True once per beat, on the first drawn frame of the beat's tick.
export function beatOnce(): boolean {
  return app.analyzer.isBeat && newTick();
}

// A repeating timer: replaces "if (frameCount % 30 == 0)" with Every(0.5).
export class Every {
  periodSeconds = 0;
  waited = 0;
  constructor(periodSeconds: number) {
    this.periodSeconds = max(periodSeconds, 1e-3);
  }
  // True on the frame each period completes. Several periods in one long
  // frame still fire once: no burst of catch-up events after a hitch.
  ready(): boolean {
    this.waited += frameClock.frameSeconds;
    if (this.waited < this.periodSeconds) return false;
    this.waited %= this.periodSeconds;
    return true;
  }
}

/** Milliseconds since the start; pretend time in the tests. */
export function millis(): number {
  return Math.floor(frameNanos() / 1e6);
}
