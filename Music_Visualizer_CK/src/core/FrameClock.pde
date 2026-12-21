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

final float TUNED_AT_FPS = 60;              // the rate every scene's numbers were written for
final float LONGEST_FRAME_SECONDS = 1 / 15f; // a hitch (scene switch, memory clean-up) moves things at most this far
final float NANOS_PER_SECOND = 1e9f;
final float LOGIC_TICK_MS = 16.666667f;      // one 60 Hz logic tick, the same number the frame loop uses
final float TICK_ROUNDING_SLACK = 0.5;      // test mode: half a tick on top so float rounding never drops one
final int TEST_MODE_RANDOM_SEED = 1;        // test mode: same random()/noise() in every run
final int MILLIS_PER_SECOND = 1000;

class FrameClock {
  float frameSeconds = 1 / TUNED_AT_FPS; // length of the frame being drawn now
  float sceneSeconds = 0;                // time since the current scene started
  final int fixedFps;                    // 0 = real time; otherwise test mode
  int sceneShown = -1;
  long lastFrameNanos = -1;
  int lastTickSeen = -1;
  boolean firstFrameOfTick = true;        // true on the first drawn frame of each 60 Hz logic tick
  long pretendDraws = 0;                  // test mode: draws so far (after the loading screen)
  long pretendTicksRun = 0;               // test mode: logic ticks handed out so far

  FrameClock() {
    int fromEnvironment = 0;
    try { fromEnvironment = Integer.parseInt(System.getenv("MV_FIXED_FPS")); } catch (Exception notSet) {}
    fixedFps = max(0, fromEnvironment);
    if (isFixed()) seedRandomness();
  }

  // Test mode: every run starts random() and noise() from the same place.
  void seedRandomness() {
    randomSeed(TEST_MODE_RANDOM_SEED);
    noiseSeed(TEST_MODE_RANDOM_SEED);
  }

  // Replaying a long gap repeatedly analyses the same live audio buffer
  // and polls the controller before the next picture can reach the screen.
  // Keep two ticks plus the sub-tick phase. Preserve the existing long-pause
  // reset and leave fixed-rate test clocks alone.
  float liveStepMillis(float elapsedMs) {
    if (elapsedMs > 100) return LOGIC_TICK_MS;
    return Math.min(elapsedMs, 2 * LOGIC_TICK_MS);
  }

  boolean isFixed() { return fixedFps > 0; }

  // Called by the frame loop right before a scene draws.
  void beginSceneFrame(int scene) {
    if (scene != sceneShown) {
      sceneShown = scene;
      sceneSeconds = 0;
      lastFrameNanos = -1;
      if (isFixed()) seedRandomness();
    }
    // No tick has run before the very first one: nothing new to act on yet.
    firstFrameOfTick = config.logicalFrameCount != lastTickSeen && config.logicalFrameCount > 0;
    lastTickSeen = config.logicalFrameCount;
    if (isFixed()) {
      frameSeconds = 1f / fixedFps;
    } else {
      // nanoTime, not millis(): a 144 Hz frame is 6.9 ms, and whole
      // milliseconds would flip between 6 and 7 and make motion stutter.
      long now = System.nanoTime();
      frameSeconds = lastFrameNanos < 0 ? 1 / TUNED_AT_FPS
                   : constrain((now - lastFrameNanos) / NANOS_PER_SECOND, 0, LONGEST_FRAME_SECONDS);
      lastFrameNanos = now;
    }
    sceneSeconds += frameSeconds;
  }

  // How many 60 fps frames this frame is worth (2.4 at 25 fps, 0.42 at 144 fps).
  float framesAt60() { return frameSeconds * TUNED_AT_FPS; }

  // Test mode: called once per draw by the frame loop. Counts the draw and
  // returns the milliseconds to add to its (emptied) tick accumulator. The
  // tick count comes from whole numbers (draws * 60 / fps), so after 288 draws
  // at 144 fps exactly 120 ticks have run, like after 120 draws at 60 fps.
  float fixedModeMillisThisDraw() {
    pretendDraws++;
    long ticksDue = pretendDraws * (long) TUNED_AT_FPS / fixedFps;
    long ticksNow = ticksDue - pretendTicksRun;
    pretendTicksRun = ticksDue;
    return (ticksNow + TICK_ROUNDING_SLACK) * LOGIC_TICK_MS;
  }

  // Test mode: pretend time since the first draw, for millis().
  int pretendMillis() { return (int) (pretendDraws * MILLIS_PER_SECOND / fixedFps); }

  // Test mode: pretend time of the current logic tick, for the beat clock.
  double pretendTickSeconds() { return config.logicalFrameCount / (double) TUNED_AT_FPS; }
}

FrameClock frameClock = new FrameClock();

// lerp(x, target, ease(k)): close the same share of the gap per second as
// lerp(x, target, k) did per 60 fps frame.
float ease(float perFrameAt60) {
  return 1 - pow(1 - constrain(perFrameAt60, 0, 1), frameClock.framesAt60());
}

// x *= decay(k): shrink by the same amount per second as x *= k per 60 fps frame.
float decay(float perFrameAt60) {
  return pow(max(0, perFrameAt60), frameClock.framesAt60());
}

// x += stepAt60(s): move as far per second as x += s did per 60 fps frame.
float stepAt60(float perFrameAt60) {
  return perFrameAt60 * frameClock.framesAt60();
}

// x += jitterAt60(random(-a, a)): a random shove each frame. Random shoves
// add up like a random walk, whose spread grows with the square root of the
// number of steps, so the shove scales by sqrt of the frame length (a plain
// stepAt60 would make the shake look calmer at 144 fps).
float jitterAt60(float perFrameAt60) {
  return perFrameAt60 * sqrt(frameClock.framesAt60());
}

// chance(p): happens as often per second as random(1) < p did per 60 fps frame.
boolean chance(float perFrameAt60) {
  float perThisFrame = 1 - pow(1 - constrain(perFrameAt60, 0, 1), frameClock.framesAt60());
  return random(1) < perThisFrame;
}

// A frame counter that counts time: 60 per second at any frame rate.
// Drop-in for frameCount in motion formulas like sin(frameCount * 0.05).
float animationFrames() {
  return frameClock.sceneSeconds * TUNED_AT_FPS;
}

// Use instead of System.nanoTime() when a scene times its own frames: the same
// clock, except in test mode (MV_FIXED_FPS) where it is pretend time, so the
// speed test can compare runs. nanoTime itself cannot be faked.
final long NANOS_PER_MILLI = 1000000L;
long frameNanos() {
  if (frameClock.isFixed()) return frameClock.pretendDraws * NANOS_PER_MILLI * MILLIS_PER_SECOND / frameClock.fixedFps;
  return System.nanoTime();
}

// Seconds since the current scene started.
float sceneSeconds() {
  return frameClock.sceneSeconds;
}

// Audio and input update on 60 Hz logic ticks. At 144 fps one tick spans two
// or three drawn frames, so a flag like analyzer.isBeat or analyzer.kick.hit
// would fire two or three times. newTick() is true only on the first drawn
// frame of each tick: "analyzer.kick.hit && newTick()" fires once per hit.
// Safe to call any number of times in one frame.
boolean newTick() {
  return frameClock.firstFrameOfTick;
}

// How far the current moment is past the last logic tick, in ticks (0..1).
// For scenes that simulate once per tick (if (newTick()) step();) but draw
// every frame: draw things slid ahead along their last step by this much,
// so motion stays smooth at 144 fps while the simulation stays exactly the
// tuned 60 Hz one.
float tickProgress() {
  if (frameClock.isFixed()) {
    long sixtiethsDrawn = frameClock.pretendDraws * (long) TUNED_AT_FPS;
    return (sixtiethsDrawn % frameClock.fixedFps) / (float) frameClock.fixedFps;
  }
  return constrain(accumulator / LOGIC_TICK_MS, 0, 1);
}

// True once per beat, on the first drawn frame of the beat's tick.
boolean beatOnce() {
  return analyzer.isBeat && newTick();
}

// A repeating timer: replaces "if (frameCount % 30 == 0)" with Every(0.5).
class Every {
  final float periodSeconds;
  float waited = 0;
  Every(float periodSeconds) { this.periodSeconds = max(periodSeconds, 1e-3); }
  // True on the frame each period completes. Several periods in one long
  // frame still fire once: no burst of catch-up events after a hitch.
  boolean ready() {
    waited += frameClock.frameSeconds;
    if (waited < periodSeconds) return false;
    waited %= periodSeconds;
    return true;
  }
}
