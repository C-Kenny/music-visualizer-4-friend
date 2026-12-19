/**
 * ShaderCanvas - the shared plumbing for full-screen shader scenes.
 *
 * A shader scene is mostly one .glsl file. This class does the boring parts
 * so each new scene does not have to:
 *
 *   1. Standard inputs. Every shader gets the same named values:
 *        u_resolution  size of the picture being drawn, in pixels (vec2)
 *        u_time        seconds since the scene was entered
 *        u_bass        0..1  low-frequency energy, smoothed
 *        u_mid         0..1  mid-frequency energy, smoothed
 *        u_high        0..1  high-frequency energy, smoothed
 *        u_beat        1.0 on a beat, fading back to 0 within about a third
 *                      of a second (a "pulse" you can multiply things by)
 *      plus one "p_<id>" value for every live knob the scene declares (see
 *      SceneParam), so the phone's Tweaks tab and the autopilot drive the
 *      shader with no extra code.
 *
 *   2. Speed. A fragment shader runs once for EVERY pixel, so cost grows with
 *      the number of pixels. The scene buffer is 2560x1360 (3.5 million
 *      pixels), which is a lot for a laptop's built-in graphics chip. So the
 *      shader is drawn into a smaller picture and stretched up. The size
 *      adapts by itself: if frames get slow it drops a step, and if the
 *      machine has been comfortably fast for a while it tries a bigger step.
 *      Steps are 100% / 75% / 50% / 35% of full width and height. 50% is a
 *      quarter of the pixels, so about four times cheaper.
 *
 * Usage inside a scene:
 *     ShaderCanvas canvas = new ShaderCanvas();
 *     ...onEnter():  shader = loadShader("shaders/mine.glsl"); canvas.restartClock();
 *     ...drawScene:  canvas.draw(pg, shader, getParams());
 */
class ShaderCanvas {
  // Share of full width/height to draw at, best looking first.
  final float[] RESOLUTION_STEPS = { 1.0, 0.75, 0.5, 0.35 };
  // New scenes start at 75%: safe on a weak laptop, then climb if it can.
  final int START_STEP = 1;

  // A frame slower than this counts as "slow" (about 45 frames per second).
  final float SLOW_FRAME_MS = 22.0;
  // A frame faster than this counts as "comfortable" (about 54+ per second).
  // Not lower: with vsync, frames cannot be much faster than 16.7 ms, so we
  // can only ever see "fine", never "has lots of spare time".
  final float COMFORTABLE_FRAME_MS = 18.5;
  // Frames longer than this are one-off hitches (loading, scene switch), not
  // a sign the picture is too big, so they are not counted.
  final float HITCH_FRAME_MS = 250.0;

  // How long it must stay slow before we drop a step.
  final int SLOW_BEFORE_DROP_MS = 1000;
  // How long it must stay comfortable before we try a bigger step.
  final int COMFORTABLE_BEFORE_RAISE_MS = 8000;
  // After dropping from a step, do not try going back up to it for this long.
  final int RETRY_BIGGER_STEP_AFTER_MS = 60000;

  // Beat pulse fades by this fraction each frame (0.88 = gone in ~20 frames).
  final float BEAT_FADE_PER_FRAME = 0.88;
  // How quickly the smoothed audio values follow the real ones (0..1 per frame).
  final float AUDIO_FOLLOW = 0.25;

  int step = START_STEP;
  PGraphics[] lowResBuffers = new PGraphics[4];
  int cachedForWidth = -1, cachedForHeight = -1;

  float smoothBass, smoothMid, smoothHigh, beatPulse;
  float avgFrameMs = 16.7;
  int lastFrameMs = -1;
  int slowSinceMs = -1, comfortableSinceMs = -1;
  int blockedStep = -1;
  int blockedUntilMs = 0;
  int clockStartMs = 0;

  // Set to a step number (0..3) to pin the size, e.g. while testing. -1 = auto.
  int pinnedStep = -1;

  ShaderCanvas() { restartClock(); }

  void restartClock() {
    clockStartMs = millis();
    lastFrameMs = -1;
    slowSinceMs = comfortableSinceMs = -1;
  }

  float currentScale() {
    int s = (pinnedStep >= 0) ? pinnedStep : step;
    return RESOLUTION_STEPS[constrain(s, 0, RESOLUTION_STEPS.length - 1)];
  }

  // Draw one frame of the shader into pg, at whatever size keeps it smooth.
  void draw(PGraphics pg, PShader shader, SceneParam[] params) {
    if (shader == null) return;
    followAudio();
    adaptResolution();

    float scale = currentScale();
    if (scale >= 0.999) {
      paintShader(pg, shader, params);
      return;
    }
    PGraphics low = lowResFor(pg, scale);
    low.beginDraw();
    paintShader(low, shader, params);
    low.endDraw();
    pg.noTint();
    pg.image(low, 0, 0, pg.width, pg.height);
  }

  // Fill the whole target with the shader. Covers every pixel, so one big
  // rectangle is all the shader needs to run on.
  void paintShader(PGraphics target, PShader shader, SceneParam[] params) {
    setStandardInputs(shader, target);
    if (params != null) {
      for (int i = 0; i < params.length; i++) {
        shader.set("p_" + params[i].id, params[i].value);
      }
    }
    target.shader(shader);
    target.noStroke();
    target.fill(255);
    target.rect(0, 0, target.width, target.height);
    target.resetShader();
  }

  void setStandardInputs(PShader shader, PGraphics target) {
    shader.set("u_resolution", float(target.pixelWidth), float(target.pixelHeight));
    shader.set("u_time", (millis() - clockStartMs) / 1000.0);
    shader.set("u_bass", smoothBass);
    shader.set("u_mid",  smoothMid);
    shader.set("u_high", smoothHigh);
    shader.set("u_beat", beatPulse);
  }

  // Ease toward the real audio each frame. Raw values jump around from frame
  // to frame, and a shader multiplies them across millions of pixels, so any
  // jump shows up as flicker.
  void followAudio() {
    smoothBass = lerp(smoothBass, analyzer.bass, ease(AUDIO_FOLLOW));
    smoothMid  = lerp(smoothMid,  analyzer.mid,  ease(AUDIO_FOLLOW));
    smoothHigh = lerp(smoothHigh, analyzer.high, ease(AUDIO_FOLLOW));
    beatPulse *= decay(BEAT_FADE_PER_FRAME);
    if (beatOnce()) beatPulse = 1.0;
  }

  // Watch how long frames take and move up or down a resolution step.
  void adaptResolution() {
    int now = millis();
    if (lastFrameMs >= 0) {
      float frameMs = now - lastFrameMs;
      if (frameMs < HITCH_FRAME_MS) avgFrameMs = lerp(avgFrameMs, frameMs, 0.05);
    }
    lastFrameMs = now;
    if (pinnedStep >= 0) return;

    boolean isSlow = avgFrameMs > SLOW_FRAME_MS;
    boolean isComfortable = avgFrameMs < COMFORTABLE_FRAME_MS;

    if (isSlow) {
      comfortableSinceMs = -1;
      if (slowSinceMs < 0) slowSinceMs = now;
      boolean slowForLongEnough = now - slowSinceMs > SLOW_BEFORE_DROP_MS;
      if (slowForLongEnough && step < RESOLUTION_STEPS.length - 1) {
        blockedStep = step;
        blockedUntilMs = now + RETRY_BIGGER_STEP_AFTER_MS;
        step++;
        slowSinceMs = -1;
        avgFrameMs = 16.7;   // forget the slow frames; judge the new size fresh
        println("[ShaderCanvas] slow frames, drawing at " + int(currentScale() * 100) + "%");
      }
    } else {
      slowSinceMs = -1;
      if (!isComfortable) { comfortableSinceMs = -1; return; }
      if (comfortableSinceMs < 0) comfortableSinceMs = now;
      boolean comfortableForLongEnough = now - comfortableSinceMs > COMFORTABLE_BEFORE_RAISE_MS;
      boolean biggerStepAllowed = (step - 1 != blockedStep) || now > blockedUntilMs;
      if (comfortableForLongEnough && step > 0 && biggerStepAllowed) {
        step--;
        comfortableSinceMs = -1;
        println("[ShaderCanvas] smooth, trying " + int(currentScale() * 100) + "%");
      }
    }
  }

  // The smaller picture for the current step. Made on first use and kept, so
  // switching steps does not allocate every time. Dropped if the main buffer
  // changes size.
  PGraphics lowResFor(PGraphics pg, float scale) {
    if (pg.width != cachedForWidth || pg.height != cachedForHeight) {
      for (int i = 0; i < lowResBuffers.length; i++) {
        if (lowResBuffers[i] != null) lowResBuffers[i].dispose();
        lowResBuffers[i] = null;
      }
      cachedForWidth = pg.width;
      cachedForHeight = pg.height;
    }
    int s = (pinnedStep >= 0) ? pinnedStep : step;
    if (lowResBuffers[s] == null) {
      int w = max(2, round(pg.width * scale));
      int h = max(2, round(pg.height * scale));
      lowResBuffers[s] = createGraphics(w, h, P2D);
    }
    return lowResBuffers[s];
  }
}
