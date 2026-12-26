import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  HSB,
  P3D,
  PGraphics,
  PI,
  PShader,
  RGB,
  TWO_PI,
  constrain,
  cos,
  int,
  lerp,
  loadShader,
  map,
  min,
  nf,
  round,
  sin,
  sqrt,
} from '../processing/index';

// Cat's Cradle scene - audio-reactive string web
// Switch to it with the '4' key.
// Strings vibrate perpendicular to their axis, driven by FFT bands.
// Beat onsets pulse the anchor ring outward and spin it.

export class CatsCradleScene extends IScene {
  numAnchors = 8;
  subdivisions = 28;
  phase = 0;
  pulse = 0;
  rotation = 0;
  rotationSpeed = 0.002;

  // New state
  rotDir = 1; // +1 / -1, flipped by bass drops or B
  bassEnv = 0; // smoothed bass for breath + drop detection
  bassPrev = 0;
  breathPhase = 0;
  readonly BASS_ENVELOPE_SMOOTHING = 0.12; // per logic tick, how far bassEnv moves toward the live bass
  readonly BASS_DROP_SMOOTHING = 0.25; // per logic tick, same for the drop detector's memory
  paletteIdx = 0;
  trailMode = false; // trail fade vs hard clear (default: hard clear)
  glowOn = false; // opt-in - additive glow can saturate on bright frames

  // Palettes: {hueStart, hueEnd} sweeps across skip levels
  readonly palettes: Float32Array[] = [
    Float32Array.of(270, 180),
    Float32Array.of(0, 60),
    Float32Array.of(120, 200),
    Float32Array.of(320, 30),
    Float32Array.of(40, 320),
  ];
  // purple -> cyan (orig)
  // red -> orange
  // green -> teal
  // magenta -> yellow (wraps)
  // gold -> violet
  readonly paletteNames: string[] = ['Purple-Cyan', 'Fire', 'Forest', 'Sunset', 'Gold-Violet'];

  // Glow shader (shared with RecursiveMandala)
  glowShader!: PShader;
  glowBuf!: PGraphics;

  constructor() {
    super();
  }

  applyController(c: Controller): void {
    const ly = map(c.ly, 0, app.height, -1, 1);
    this.rotationSpeed = map(ly, -1, 1, 0.008, 0.0004);

    const rx = map(c.rx, 0, app.width, -1, 1);
    const newAnchors = round(map(rx, -1, 1, 4, 14));
    this.numAnchors = constrain(newAnchors, 4, 14);

    if (c.aJustPressed) this.pulse = 1.0;
    if (c.bJustPressed) this.rotDir = -this.rotDir;
    if (c.yJustPressed) this.paletteIdx = (this.paletteIdx + 1) % this.palettes.length;
    if (c.xJustPressed) this.trailMode = !this.trailMode;
    if (c.leftStickClickJustPressed) this.glowOn = !this.glowOn;
  }

  // --- code overlay -----------------------------------------------

  getCodeLines(): string[] {
    return [
      "=== Cat's Cradle ===",
      '',
      '// Anchor points evenly spaced on a rotating ring',
      'anchor_x = cos(2*PI * i / num_anchors + rotation) * ring_radius',
      'anchor_y = sin(2*PI * i / num_anchors + rotation) * ring_radius',
      '',
      '// Ring pulses outward on each beat',
      'ring_radius = base_radius * (1 + beat_pulse * 0.08)',
      'rotation   += 0.002 each frame,  +0.08 on beat',
      '',
      '// Each string vibrates as a standing wave',
      '// t = position along string (0 to 1)',
      'vibration = sum over harmonics of:',
      '  sin(t * PI * harmonic) * sin(phase * harmonic) * fft_band / harmonic',
      '',
      '// Colour: purple (adjacent) → cyan (crossing strings)',
      'hue = map(skip, 1, num_anchors/2, 270, 180)',
    ];
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // Lazy-load shader + glow buffer
    if (this.glowShader == null) {
      try {
        this.glowShader = loadShader('mandala_glow.glsl');
      } catch (e) {
        this.glowOn = false;
      }
    }
    if (this.glowOn && (this.glowBuf == null || this.glowBuf.width !== int(pg.width / 2) || this.glowBuf.height !== int(pg.height / 2))) {
      this.glowBuf = app.createGraphics(int(pg.width / 2), int(pg.height / 2), P3D);
      this.glowBuf.smooth(4);
      this.glowBuf.beginDraw();
      this.glowBuf.background(0);
      this.glowBuf.endDraw();
    }

    // Trail fade: low-alpha black rect instead of hard clear -> motion trails.
    // The fade per frame shrinks at high fps so trails last the same time
    // as the 90/255 per frame they were tuned with at 60 fps.
    if (this.trailMode) {
      const fadeAlpha = 255 * ease(90 / 255.0);
      pg.noStroke();
      pg.fill(0, fadeAlpha);
      pg.rect(0, 0, pg.width, pg.height);
    } else {
      pg.background(0);
    }

    // --- audio sampling -------------------------------------------------
    let amplitude = 0;
    if (beatOnce()) {
      this.pulse = 1.0;
      this.rotation += 0.08 * this.rotDir;
    }
    for (let i = 0; i < app.analyzer.spectrum.length; i++) {
      amplitude += app.analyzer.spectrum[i];
    }
    amplitude /= app.analyzer.spectrum.length;
    this.pulse *= decay(0.88);
    this.phase += stepAt60(0.04);
    this.rotation += stepAt60(this.rotationSpeed * this.rotDir);

    // Bass envelope + drop-detection for auto flip. analyzer.bass only
    // changes on 60 Hz logic ticks, so both are smoothed once per tick with
    // their 60 fps numbers: exact at any frame rate, and a new tick's bass
    // counts in full on the frame it arrives instead of a frame-length share.
    if (newTick()) {
      this.bassEnv = lerp(this.bassEnv, app.analyzer.bass, this.BASS_ENVELOPE_SMOOTHING);
      // Drop detected when bass was high and crashes: flip rotation direction.
      if (this.bassPrev > 0.65 && app.analyzer.bass < 0.25) this.rotDir = -this.rotDir;
      this.bassPrev = lerp(this.bassPrev, app.analyzer.bass, this.BASS_DROP_SMOOTHING);
    }

    // Breath: slow sine + bass envelope modulate ring radius
    this.breathPhase += stepAt60(0.012);
    const breath = 1.0 + sin(this.breathPhase) * 0.1 + this.bassEnv * 0.18;

    // --- layout ---------------------------------------------------------
    const baseRadius = min(pg.width, pg.height) * 0.34;
    const r = baseRadius * breath * (1.0 + this.pulse * 0.08);

    const ax: Float32Array = new Float32Array(this.numAnchors);
    const ay: Float32Array = new Float32Array(this.numAnchors);
    for (let i = 0; i < this.numAnchors; i++) {
      const a = (TWO_PI * i) / this.numAnchors + this.rotation;
      ax[i] = pg.width / 2.0 + cos(a) * r;
      ay[i] = pg.height / 2.0 + sin(a) * r;
    }

    // --- draw strings ---------------------------------------------------
    // skip=1 → adjacent edges (outer ring)
    // skip=2 → every-other (star)
    // skip=3 → skip-two (inner cross), etc.
    for (let skip = 1; skip <= int(this.numAnchors / 2); skip++) {
      for (let i = 0; i < this.numAnchors; i++) {
        const j = (i + skip) % this.numAnchors;

        // map this string to an FFT band
        const band = ((skip - 1) * this.numAnchors + i) % app.analyzer.spectrum.length;
        const bandAmp = app.analyzer.spectrum[band] * 3.0;

        // colour: hue sweeps across selected palette range
        pg.colorMode(HSB, 360, 255, 255, 255);
        const hueA = this.palettes[this.paletteIdx][0];
        const hueB = this.palettes[this.paletteIdx][1];
        const hue = (map(skip, 1, this.numAnchors / 2.0, hueA, hueB) + 360) % 360;
        const alpha = map(skip, 1, this.numAnchors / 2.0, 220, 100);
        const weight = map(skip, 1, this.numAnchors / 2.0, 2.0, 0.8);
        pg.stroke(int(hue), 210, 255, int(alpha));
        pg.strokeWeight(weight);
        pg.colorMode(RGB, 255);
        pg.noFill();

        this.drawString(pg, ax[i], ay[i], ax[j], ay[j], bandAmp, skip, i);
      }
    }

    // Original crossed loops inspired by Maori string figures. Each pair
    // shares two outer anchors and crosses at an inner diamond.
    pg.stroke(255, 221, 164, 150 + this.pulse * 70);
    pg.strokeWeight(1.2 * app.uiScale());
    for (let i = 0; i < this.numAnchors; i++) {
      const j = (i + 1) % this.numAnchors;
      const reach = 0.52 + 0.08 * sin(this.breathPhase + (i * TWO_PI) / this.numAnchors);
      const x = lerp(pg.width * 0.5, ax[i], reach);
      const y = lerp(pg.height * 0.5, ay[i], reach);
      const nextX = lerp(pg.width * 0.5, ax[j], reach);
      const nextY = lerp(pg.height * 0.5, ay[j], reach);
      pg.line(ax[i], ay[i], nextX, nextY);
      pg.line(nextX, nextY, x, y);
      pg.line(x, y, ax[j], ay[j]);
    }

    // --- anchor dots ----------------------------------------------------
    pg.noStroke();
    for (let i = 0; i < this.numAnchors; i++) {
      const glow = 6 + this.pulse * 22;
      pg.fill(255, 220, 80, 70);
      pg.ellipse(ax[i], ay[i], glow * 2, glow * 2);
      pg.fill(255, 240, 160);
      pg.ellipse(ax[i], ay[i], glow * 0.4, glow * 0.4);
    }

    // Glow shader disabled - additive blending on large halos causes white-out
    // The shader approach (8-tap ring sample + additive blend) compounds across the scene
    // even with minimal parameters. Disable L3 glow button for now.

    // if (glowOn && glowShader != null && glowBuf != null) {
    //   glowBuf.beginDraw();
    //   glowBuf.background(0);
    //   glowBuf.image(pg, 0, 0, glowBuf.width, glowBuf.height);
    //   glowBuf.endDraw();
    //   float gs = constrain(0.08 + analyzer.high * 0.08 + pulse * 0.05, 0, 0.25);
    //   float gr = constrain(0.8 + analyzer.mid * 0.4 + pulse * 0.2, 0.8, 1.5);
    //   glowShader.set("glowStrength", gs);
    //   glowShader.set("glowRadius",   gr);
    //   pg.shader(glowShader);
    //   pg.image(glowBuf, 0, 0, pg.width, pg.height);
    //   pg.resetShader();
    // }

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);

    app.sceneHUD(pg, "Cat's Cradle", [
      'anchors: ' + this.numAnchors + '  speed: ' + nf(this.rotationSpeed, 1, 4) + '  dir: ' + (this.rotDir > 0 ? 'CW' : 'CCW'),
      'palette: ' +
        this.paletteNames[this.paletteIdx] +
        '  trails: ' +
        (this.trailMode ? 'ON' : 'OFF') +
        '  glow: ' +
        (this.glowOn ? 'ON' : 'OFF'),
      'L↕ speed  R↔ anchors  A pulse  B flip  Y palette  X trails  L3 glow',
    ]);
  }

  // Draw one vibrating string between (x1,y1) and (x2,y2).
  // Vibration is a sum of harmonics - richer for strings that cross more points.
  drawString(pg: PGraphics, x1: number, y1: number, x2: number, y2: number, amplitude: number, skip: number, index: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = sqrt(dx * dx + dy * dy);
    if (len < 0.001) return;

    // perpendicular unit vector
    const nx = -dy / len;
    const ny = dx / len;

    const phaseOff = this.phase * (1 + skip * 0.3) + index * 0.5;

    pg.beginShape();
    for (let s = 0; s <= this.subdivisions; s++) {
      const t = s / this.subdivisions;
      const bx = lerp(x1, x2, t);
      const by = lerp(y1, y2, t);

      // standing-wave vibration: sum of harmonics up to `skip`
      let vib = 0;
      for (let h = 1; h <= skip; h++) {
        vib += (sin(t * PI * h) * sin(phaseOff * h) * amplitude) / h;
      }
      pg.vertex(bx + nx * vib, by + ny * vib);
    }
    pg.endShape();
  }

  onEnter(): void {
    app.g.background(0);
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === 'f' || k === 'F') this.rotDir = -this.rotDir;
    else if (k === 'p' || k === 'P') this.paletteIdx = (this.paletteIdx + 1) % this.palettes.length;
    else if (k === 't' || k === 'T') this.trailMode = !this.trailMode;
    else if (k === 'g' || k === 'G') this.glowOn = !this.glowOn;
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Rotation speed'),
      new ControllerLayout('RStick ↔', 'Number of anchors (4–14)'),
      new ControllerLayout('A Button', 'Inject beat pulse'),
      new ControllerLayout('B Button', 'Flip rotation direction'),
      new ControllerLayout('Y Button', 'Cycle palette'),
      new ControllerLayout('X Button', 'Toggle trail fade'),
      new ControllerLayout('L3', 'Toggle glow shader'),
    ];
  }
}
