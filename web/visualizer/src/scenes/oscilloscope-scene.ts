import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, millis, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  CLOSE,
  CORNER,
  HALF_PI,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  TOP,
  TWO_PI,
  constrain,
  cos,
  int,
  map,
  max,
  min,
  nf,
  sin,
} from '../processing/index';

// Oscilloscope / Lissajous scene - state 5
// Left audio channel → X axis, right channel → Y axis.
//
// Frequency modulation:
//   Bass  → boosts Y scale (figure breathes vertically on bass hits)
//   High  → boosts X scale (treble widens the figure horizontally)
//   Mid   → speeds up the phosphor trail fade (busier mid = shorter trail)
//
// Vignette: a dark ring is drawn each frame outside a circular viewport.
// Lines that escape the circle are erased almost immediately; content inside
// accumulates as a phosphor glow. After CYCLE_SECONDS the canvas fades out
// and restarts fresh so the current figure stays readable.
//
// User controls (keyboard, active when STATE == 5):
//   [ / ]   increase / decrease X gain
//   - / =   increase / decrease Y gain
//   ; / '   slower / faster trail fade
//
// Controller controls (active when STATE == 5):
//   Left stick X  →  X gain
//   Left stick Y  →  Y gain
//   Right stick Y →  trail fade speed
//   Right stick X →  overall brightness

export class OscilloscopeScene extends IScene {
  gainX = 1.0; // user-adjustable X axis gain
  gainY = 1.0; // user-adjustable Y axis gain
  trailAlpha = 50; // phosphor fade opacity (lower = longer trail)
  brightness = 1.0; // overall brightness multiplier

  // internal state
  hue = 180;
  pulse = 0;

  // Cycle: fade out after CYCLE_SECONDS and restart
  readonly CYCLE_SECONDS = 20;
  readonly FADE_OUT_FRAMES = 50; // ~0.8 s fade before reset (frames at 60 fps)
  cycleStartMs = 0;
  fadingOut = false;
  readonly MIN_FADE_ALPHA = 4; // smallest per-frame fade that still clears the screen fully
  fadeOutFrame = 0; // counts 60 fps frames of time, not drawn frames
  readonly VIGNETTE_FADE_PER_FRAME_AT_60 = 160 / 255.0;

  constructor() {
    super();
  }

  // --- user input -------------------------------------------------

  adjustGainX(delta: number): void {
    this.gainX = constrain(this.gainX + delta, 0.5, 6.0);
  }

  adjustGainY(delta: number): void {
    this.gainY = constrain(this.gainY + delta, 0.5, 6.0);
  }

  adjustTrail(delta: number): void {
    this.trailAlpha = constrain(this.trailAlpha + delta, 5, 120);
  }

  adjustBrightness(delta: number): void {
    this.brightness = constrain(this.brightness + delta, 0.2, 2.0);
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);

    this.gainX = map(lx, -1, 1, 0.5, 6.0);
    this.gainY = map(ly, -1, 1, 0.5, 6.0);
    this.trailAlpha = map(ry, -1, 1, 5, 120);
    this.brightness = map(rx, -1, 1, 0.3, 2.0);
  }

  // --- code overlay -----------------------------------------------

  getCodeLines(): string[] {
    return [
      '=== Oscilloscope / Lissajous ===',
      '',
      '// Each audio sample plots one point on screen',
      'x = screen_center + left_channel  * x_gain * (1 + treble * 0.4)',
      'y = screen_center + right_channel * y_gain * (1 + bass   * 0.4)',
      '',
      '// Phosphor trail: old frames fade instead of clearing',
      'trail_fade = base_fade + mid_level * 8',
      '',
      '// Vignette ring: outside circle fades at trail + 160 per frame',
      "// so content can't accumulate beyond the circular boundary",
      '',
      "// Controls (keyboard):  [ ]  x_gain    - =  y_gain    ; '  trail",
    ];
  }

  // --- draw -------------------------------------------------------

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    const bufSize = app.audio.bufferSize();

    const cx = pg.width / 2.0;
    const cy = pg.height / 2.0;
    const vigR = min(pg.width, pg.height) * 0.44; // circular viewport radius

    // --- init cycle timer on first call ----------------------------
    if (this.cycleStartMs === 0) this.cycleStartMs = millis();

    // --- check if it's time to fade out ----------------------------
    const elapsed = millis() - this.cycleStartMs;
    if (!this.fadingOut && elapsed >= this.CYCLE_SECONDS * 1000) {
      this.fadingOut = true;
      this.fadeOutFrame = 0;
    }

    // --- frequency band levels -------------------------------------
    const bassAmp = app.analyzer.bass;
    const midAmp = app.analyzer.mid;
    const highAmp = app.analyzer.high;
    const amplitude = (bassAmp + midAmp + highAmp) / 3.0;

    if (beatOnce()) this.pulse = 1.0;
    this.pulse *= decay(0.9);
    this.hue = (this.hue + stepAt60(0.5)) % 360;

    // --- phosphor trail: fade the whole canvas ---------------------
    const dynamicFade = this.fadingOut
      ? map(this.fadeOutFrame, 0, this.FADE_OUT_FRAMES, this.trailAlpha + midAmp * 8, 255)
      : this.trailAlpha + midAmp * 8;
    pg.colorMode(RGB, 255);
    pg.noStroke();
    // Fade per frame shrinks at high fps so the trail lasts the same time.
    // Alpha is 8 bits: below MIN_FADE_ALPHA a dim ghost of the trace never
    // fades to black, so the longest trail is a little shorter at 144 fps.
    const fadeAlpha = 255 * ease(constrain(dynamicFade, 5, 255) / 255.0);
    pg.fill(0, 0, 0, max(fadeAlpha, this.MIN_FADE_ALPHA));
    pg.rect(0, 0, pg.width, pg.height);

    // --- handle fade-out completion --------------------------------
    if (this.fadingOut) {
      this.fadeOutFrame += stepAt60(1);
      if (this.fadeOutFrame >= this.FADE_OUT_FRAMES) {
        pg.background(0);
        this.fadingOut = false;
        this.cycleStartMs = millis();
      }
      // skip drawing new content while fading out
      this.drawVignette(pg, cx, cy, vigR);
      this.drawHUD(pg, elapsed, vigR);
      app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
      return;
    }

    // --- axis ranges -----------------------------------------------
    const xRange = (pg.width / 2.0) * this.gainX * (1.0 + highAmp * 0.4);
    const yRange = (pg.height / 2.0) * this.gainY * (1.0 + bassAmp * 0.4);

    // --- draw Lissajous figure -------------------------------------
    const strokeB = constrain(this.brightness * 165 + this.pulse * 20, 65, 185);
    const weight = constrain(1.0 + amplitude * 3.5, 0.8, 5.0);
    const dynamicHue = (this.hue + bassAmp * 30 - highAmp * 30 + 360) % 360;

    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.stroke(dynamicHue, 155, int(strokeB), 125);
    pg.strokeWeight(weight);
    pg.noFill();

    pg.beginShape();
    for (let i = 0; i < bufSize; i++) {
      const x = cx + app.audio.leftSample(i) * xRange;
      const y = cy + app.audio.rightSample(i) * yRange;
      pg.vertex(x, y);
    }
    pg.endShape();

    pg.colorMode(RGB, 255);

    // --- beat pulse dot --------------------------------------------
    pg.noStroke();
    pg.fill(255, 220, 80, int(this.pulse * 115));
    const dotSize = 4 + this.pulse * 18;
    pg.ellipse(cx, cy, dotSize, dotSize);

    // --- vignette: dark ring outside viewport ----------------------
    this.drawVignette(pg, cx, cy, vigR);

    // --- HUD -------------------------------------------------------
    this.drawHUD(pg, elapsed, vigR);

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  // Draws a dark ring over everything outside the circular viewport.
  // This prevents phosphor accumulation outside the circle and gives
  // the scene a clear bounded shape.
  drawVignette(pg: PGraphics, cx: number, cy: number, vigR: number): void {
    pg.colorMode(RGB, 255);
    pg.noStroke();
    pg.fill(0, 0, 0, 255 * ease(this.VIGNETTE_FADE_PER_FRAME_AT_60));

    // Full-screen rect with a circular hole punched in the center.
    // The outer rectangle covers the whole canvas; the contour is the
    // counter-clockwise hole (Processing cuts it out when filled).
    pg.beginShape();
    pg.vertex(0, 0);
    pg.vertex(pg.width, 0);
    pg.vertex(pg.width, pg.height);
    pg.vertex(0, pg.height);
    pg.beginContour();
    const pts = 80;
    for (let i = 0; i < pts; i++) {
      const a = (-TWO_PI * i) / pts; // CCW = hole direction
      pg.vertex(cx + cos(a) * vigR, cy + sin(a) * vigR);
    }
    pg.endContour();
    pg.endShape(CLOSE);

    // Faint circle outline to define the viewport edge
    pg.noFill();
    pg.stroke(255, 40);
    pg.strokeWeight(1.2 * app.uiScale());
    pg.ellipse(cx, cy, vigR * 2, vigR * 2);
  }

  drawHUD(pg: PGraphics, elapsedMs: number, vigR: number): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const cx = pg.width / 2.0;
    const cy = pg.height / 2.0;

    // Cycle progress arc drawn just outside the viewport ring
    const progress = constrain(elapsedMs / (this.CYCLE_SECONDS * 1000), 0, 1);
    const arcR = vigR + 6 * app.uiScale();
    pg.colorMode(RGB, 255);
    pg.noFill();
    pg.stroke(255, 255, 255, 35);
    pg.strokeWeight(2.5 * app.uiScale());
    // background dim arc (full circle)
    pg.ellipse(cx, cy, arcR * 2, arcR * 2);
    // progress arc (bright)
    pg.stroke(200, 220, 255, 120);
    pg.arc(cx, cy, arcR * 2, arcR * 2, -HALF_PI, -HALF_PI + TWO_PI * progress);

    // Text panel
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const mg = 4 * app.uiScale();
    pg.fill(0, 120);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 240 * app.uiScale(), mg + lh * 5);
    pg.fill(255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Scene: Oscilloscope', 12, 8 + mg);
    pg.text('gainX: ' + nf(this.gainX, 1, 2) + '  [ / ]', 12, 8 + mg + lh);
    pg.text('gainY: ' + nf(this.gainY, 1, 2) + '  - / =', 12, 8 + mg + lh * 2);
    pg.text('trail: ' + nf(this.trailAlpha, 1, 1) + "  ; / '", 12, 8 + mg + lh * 3);
    const secLeft = max(0, this.CYCLE_SECONDS - int(elapsedMs / 1000));
    pg.text('reset in: ' + secLeft + 's' + (this.fadingOut ? '  (fading...)' : ''), 12, 8 + mg + lh * 4);
    pg.popStyle();
  }

  onEnter(): void {
    app.g.background(0);
    this.cycleStartMs = millis();
    this.fadingOut = false;
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === '[') this.adjustGainX(-0.1);
    else if (k === ']') this.adjustGainX(0.1);
    else if (k === '-') this.adjustGainY(-0.1);
    else if (k === '=') this.adjustGainY(0.1);
    else if (k === ';') this.adjustTrail(-2);
    else if (k === "'") this.adjustTrail(2);
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
