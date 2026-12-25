import { app } from './app';
import { beatOnce, decay, ease, millis } from './frame-clock';
import { SceneParam } from './scene-param';
import { P2D, PGraphics, PShader, constrain, int, lerp, max, println, round } from '../processing/index';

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
export class ShaderCanvas {
  // Share of full width/height to draw at, best looking first.
  readonly RESOLUTION_STEPS: Float32Array = Float32Array.of(1.0, 0.75, 0.5, 0.35);
  // New scenes start at 75%: safe on a weak laptop, then climb if it can.
  readonly START_STEP = 1;

  // A frame slower than this counts as "slow" (about 45 frames per second).
  readonly SLOW_FRAME_MS = 22.0;
  // A frame faster than this counts as "comfortable" (about 54+ per second).
  // Not lower: with vsync, frames cannot be much faster than 16.7 ms, so we
  // can only ever see "fine", never "has lots of spare time".
  readonly COMFORTABLE_FRAME_MS = 18.5;
  // Frames longer than this are one-off hitches (loading, scene switch), not
  // a sign the picture is too big, so they are not counted.
  readonly HITCH_FRAME_MS = 250.0;

  // How long it must stay slow before we drop a step.
  readonly SLOW_BEFORE_DROP_MS = 1000;
  // How long it must stay comfortable before we try a bigger step.
  readonly COMFORTABLE_BEFORE_RAISE_MS = 8000;
  // After dropping from a step, do not try going back up to it for this long.
  readonly RETRY_BIGGER_STEP_AFTER_MS = 60000;

  // Beat pulse fades by this fraction each frame (0.88 = gone in ~20 frames).
  readonly BEAT_FADE_PER_FRAME = 0.88;
  // How quickly the smoothed audio values follow the real ones (0..1 per frame).
  readonly AUDIO_FOLLOW = 0.25;

  step = this.START_STEP;
  lowResBuffers: PGraphics[] = new Array<PGraphics>(4).fill(null);
  cachedForWidth = -1;
  cachedForHeight = -1;

  smoothBass = 0;

  smoothMid = 0;

  smoothHigh = 0;

  beatPulse = 0;
  avgFrameMs = 16.7;
  lastFrameMs = -1;
  slowSinceMs = -1;
  comfortableSinceMs = -1;
  blockedStep = -1;
  blockedUntilMs = 0;
  clockStartMs = 0;

  // Set to a step number (0..3) to pin the size, e.g. while testing. -1 = auto.
  pinnedStep = -1;

  constructor() {
    this.restartClock();
  }

  restartClock(): void {
    this.clockStartMs = millis();
    this.lastFrameMs = -1;
    this.slowSinceMs = this.comfortableSinceMs = -1;
  }

  currentScale(): number {
    const s = this.pinnedStep >= 0 ? this.pinnedStep : this.step;
    return this.RESOLUTION_STEPS[constrain(s, 0, this.RESOLUTION_STEPS.length - 1)];
  }

  // Draw one frame of the shader into pg, at whatever size keeps it smooth.
  draw(pg: PGraphics, shader: PShader, params: SceneParam[]): void {
    if (shader == null) return;
    this.followAudio();
    this.adaptResolution();

    const scale = this.currentScale();
    if (scale >= 0.999) {
      this.paintShader(pg, shader, params);
      return;
    }
    const low = this.lowResFor(pg, scale);
    low.beginDraw();
    this.paintShader(low, shader, params);
    low.endDraw();
    pg.noTint();
    pg.image(low, 0, 0, pg.width, pg.height);
  }

  // Fill the whole target with the shader. Covers every pixel, so one big
  // rectangle is all the shader needs to run on.
  paintShader(target: PGraphics, shader: PShader, params: SceneParam[]): void {
    this.setStandardInputs(shader, target);
    if (params != null) {
      for (let i = 0; i < params.length; i++) {
        shader.set('p_' + params[i].id, params[i].value);
      }
    }
    target.shader(shader);
    target.noStroke();
    target.fill(255);
    target.rect(0, 0, target.width, target.height);
    target.resetShader();
  }

  setStandardInputs(shader: PShader, target: PGraphics): void {
    shader.set('u_resolution', target.pixelWidth, target.pixelHeight);
    shader.set('u_time', (millis() - this.clockStartMs) / 1000.0);
    shader.set('u_bass', this.smoothBass);
    shader.set('u_mid', this.smoothMid);
    shader.set('u_high', this.smoothHigh);
    shader.set('u_beat', this.beatPulse);
  }

  // Ease toward the real audio each frame. Raw values jump around from frame
  // to frame, and a shader multiplies them across millions of pixels, so any
  // jump shows up as flicker.
  followAudio(): void {
    this.smoothBass = lerp(this.smoothBass, app.analyzer.bass, ease(this.AUDIO_FOLLOW));
    this.smoothMid = lerp(this.smoothMid, app.analyzer.mid, ease(this.AUDIO_FOLLOW));
    this.smoothHigh = lerp(this.smoothHigh, app.analyzer.high, ease(this.AUDIO_FOLLOW));
    this.beatPulse *= decay(this.BEAT_FADE_PER_FRAME);
    if (beatOnce()) this.beatPulse = 1.0;
  }

  // Watch how long frames take and move up or down a resolution step.
  adaptResolution(): void {
    const now = millis();
    if (this.lastFrameMs >= 0) {
      const frameMs = now - this.lastFrameMs;
      if (frameMs < this.HITCH_FRAME_MS) this.avgFrameMs = lerp(this.avgFrameMs, frameMs, 0.05);
    }
    this.lastFrameMs = now;
    if (this.pinnedStep >= 0) return;

    const isSlow = this.avgFrameMs > this.SLOW_FRAME_MS;
    const isComfortable = this.avgFrameMs < this.COMFORTABLE_FRAME_MS;

    if (isSlow) {
      this.comfortableSinceMs = -1;
      if (this.slowSinceMs < 0) this.slowSinceMs = now;
      const slowForLongEnough = now - this.slowSinceMs > this.SLOW_BEFORE_DROP_MS;
      if (slowForLongEnough && this.step < this.RESOLUTION_STEPS.length - 1) {
        this.blockedStep = this.step;
        this.blockedUntilMs = now + this.RETRY_BIGGER_STEP_AFTER_MS;
        this.step++;
        this.slowSinceMs = -1;
        this.avgFrameMs = 16.7; // forget the slow frames; judge the new size fresh
        println('[ShaderCanvas] slow frames, drawing at ' + int(this.currentScale() * 100) + '%');
      }
    } else {
      this.slowSinceMs = -1;
      if (!isComfortable) {
        this.comfortableSinceMs = -1;
        return;
      }
      if (this.comfortableSinceMs < 0) this.comfortableSinceMs = now;
      const comfortableForLongEnough = now - this.comfortableSinceMs > this.COMFORTABLE_BEFORE_RAISE_MS;
      const biggerStepAllowed = this.step - 1 !== this.blockedStep || now > this.blockedUntilMs;
      if (comfortableForLongEnough && this.step > 0 && biggerStepAllowed) {
        this.step--;
        this.comfortableSinceMs = -1;
        println('[ShaderCanvas] smooth, trying ' + int(this.currentScale() * 100) + '%');
      }
    }
  }

  // The smaller picture for the current step. Made on first use and kept, so
  // switching steps does not allocate every time. Dropped if the main buffer
  // changes size.
  lowResFor(pg: PGraphics, scale: number): PGraphics {
    if (pg.width !== this.cachedForWidth || pg.height !== this.cachedForHeight) {
      for (let i = 0; i < this.lowResBuffers.length; i++) {
        if (this.lowResBuffers[i] != null) this.lowResBuffers[i].dispose();
        this.lowResBuffers[i] = null;
      }
      this.cachedForWidth = pg.width;
      this.cachedForHeight = pg.height;
    }
    const s = this.pinnedStep >= 0 ? this.pinnedStep : this.step;
    if (this.lowResBuffers[s] == null) {
      const w = max(2, round(pg.width * scale));
      const h = max(2, round(pg.height * scale));
      this.lowResBuffers[s] = app.createGraphics(w, h, P2D);
    }
    return this.lowResBuffers[s];
  }
}
