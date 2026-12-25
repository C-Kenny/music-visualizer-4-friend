import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, decay, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  CORNER,
  HSB,
  LEFT,
  LINE_STRIP,
  PGraphics,
  RGB,
  TOP,
  TWO_PI,
  constrain,
  int,
  lerp,
  map,
  max,
  nf,
  round,
  sin,
} from '../processing/index';

// Shoal Lumina - state 15
// Night sea: stacked FFT wave trains (bioluminescent ADD), starfield twinkles with highs,
// beat surge, foam sparks on mids. LT/RT = glow vs sparkle; sticks = drift, tide, hue, density.

export class ShoalLuminaScene extends IScene {
  static readonly NUM_STARS = 160;
  static readonly NUM_SPARKS = 48;

  starX!: Float32Array;

  starY!: Float32Array;

  starPhase!: Float32Array;
  sparkX!: Float32Array;
  sparkY!: Float32Array;
  sparkV!: Float32Array;

  smoothAmp!: Float32Array;
  initialised = false;

  phase = 0;
  phaseSpeed = 0.014;
  tideShift = 0;
  hueBase = 188;
  layerScale = 1.0;
  glow = 0.45;
  sparkle = 0.5;
  waveLayers = 26;
  palette = 0;

  surge = 0;

  constructor() {
    super();
    this.starX = new Float32Array(ShoalLuminaScene.NUM_STARS);
    this.starY = new Float32Array(ShoalLuminaScene.NUM_STARS);
    this.starPhase = new Float32Array(ShoalLuminaScene.NUM_STARS);
    this.sparkX = new Float32Array(ShoalLuminaScene.NUM_SPARKS);
    this.sparkY = new Float32Array(ShoalLuminaScene.NUM_SPARKS);
    this.sparkV = new Float32Array(ShoalLuminaScene.NUM_SPARKS);
    for (let i = 0; i < ShoalLuminaScene.NUM_STARS; i++) {
      this.starX[i] = app.random(1.0);
      this.starY[i] = app.random(0.38);
      this.starPhase[i] = app.random(TWO_PI);
    }
    for (let i = 0; i < ShoalLuminaScene.NUM_SPARKS; i++) {
      this.sparkX[i] = app.random(1.0);
      this.sparkY[i] = app.random(0.55, 1.0);
      this.sparkV[i] = app.random(0.15, 0.55);
    }
  }

  onEnter(): void {
    app.g.background(0);
  }

  ensureAudio(): void {
    const N = app.analyzer.spectrum.length;
    if (!this.initialised || this.smoothAmp == null || this.smoothAmp.length !== N) {
      this.smoothAmp = new Float32Array(N);
      for (let i = 0; i < N; i++) this.smoothAmp[i] = 0;
      this.initialised = true;
    }
    const ampEase = ease(0.22);
    for (let i = 0; i < N; i++) {
      this.smoothAmp[i] = lerp(this.smoothAmp[i], app.analyzer.spectrum[i], ampEase);
    }
  }

  paletteHue(t: number, amp: number): number {
    let h: number;
    switch (this.palette) {
      case 1:
        h = map(t, 0, 1, 130, 210);
        break;
      case 2:
        h = map(t, 0, 1, 280, 340);
        break;
      default:
        h = (this.hueBase + t * 70 + amp * 55) % 360;
        break;
    }
    return h;
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    this.ensureAudio();
    const bass = app.analyzer.bass;
    const mid = app.analyzer.mid;
    const high = app.analyzer.high;

    if (beatOnce()) {
      this.surge = 1.0;
    }
    this.surge *= decay(0.86);

    this.phase += stepAt60(this.phaseSpeed * (0.85 + mid * 0.5));

    pg.colorMode(HSB, 360, 255, 255, 255);
    const skyB = 8 + bass * 18 + this.surge * 22;
    pg.background(240, 55 + int(this.glow * 40), skyB);

    const horizon = pg.height * (0.3 + this.tideShift + bass * 0.04);

    // Stars (highs twinkle)
    pg.noStroke();
    for (let i = 0; i < ShoalLuminaScene.NUM_STARS; i++) {
      const sx = this.starX[i] * pg.width;
      const sy = this.starY[i] * pg.height * 0.46;
      const tw = 0.35 + high * 0.95 + sin(animationFrames() * 0.04 + this.starPhase[i]) * 0.25;
      const br = 90 + high * 155 * tw;
      pg.fill(40, 30, br, 40 + high * 200);
      pg.ellipse(sx, sy, 2.2 + high * 3, 2.2 + high * 3);
    }

    pg.blendMode(ADD);

    // Wave stacks - each layer samples a band; deeper layers = lower bands
    const layers = constrain(this.waveLayers, 14, 44);
    const layerBoost = this.layerScale * (0.92 + this.glow * 0.35 + this.surge * 0.4);
    const seaHeight = pg.height - horizon;
    for (let layer = 0; layer < layers; layer++) {
      const t = layers > 1 ? layer / (layers - 1) : 0;
      const bi = round((1 - t) * (this.smoothAmp.length - 1));
      const energy = constrain(this.smoothAmp[bi], 0, 1);
      const amp = seaHeight * (0.012 + 0.04 * t) * (0.45 + energy) * layerBoost;
      const wlen = 0.0028 + t * 0.006 + bass * 0.0015;
      const h = this.paletteHue(t, this.smoothAmp[bi]);
      const al = (72 + energy * 95 + mid * 18) * (0.75 + this.sparkle * 0.25);
      pg.stroke(h, 185 + int(this.sparkle * 40), 255, constrain(al, 4, 120));
      pg.strokeWeight(max(1, app.uiScale() * (1 + t + energy * 2 + this.surge)));
      pg.noFill();
      pg.beginShape(LINE_STRIP);
      for (let x = 0; x <= pg.width; x += 4) {
        const u = x * wlen + this.phase * (1.0 + t * 0.7);
        const y =
          horizon +
          seaHeight * (0.025 + 0.88 * t) +
          sin(u) * amp +
          sin(u * 2.17 + layer * 0.3) * amp * 0.45 +
          sin(x * 0.001 + animationFrames() * 0.02) * amp * 0.15;
        pg.vertex(x, y);
      }
      pg.endShape();
    }

    // Horizon ribbon
    pg.stroke(this.paletteHue(0.5, bass), 120, 255, 40 + bass * 120 + this.surge * 80);
    pg.strokeWeight(1 + bass * 3);
    pg.line(0, horizon, pg.width, horizon);

    // Foam sparks - drift with mids
    pg.noStroke();
    for (let i = 0; i < ShoalLuminaScene.NUM_SPARKS; i++) {
      const sx = this.sparkX[i] * pg.width;
      const baseY = horizon + this.sparkY[i] * (pg.height - horizon) * 0.92;
      const bob = sin(this.phase * 3 + i * 0.7) * mid * 12;
      const sy = baseY + bob;
      this.sparkX[i] += stepAt60(this.sparkV[i] * 0.0004 * (1 + mid));
      if (this.sparkX[i] >= 1.0) this.sparkX[i] -= 1.0;
      const bi = (i * 7) % app.analyzer.spectrum.length;
      const a = this.smoothAmp[bi] * mid * (40 + this.sparkle * 80);
      pg.fill(this.paletteHue(i / ShoalLuminaScene.NUM_SPARKS, this.smoothAmp[bi]), 140, 255, constrain(a, 0, 200));
      pg.ellipse(sx, sy, 2 + this.smoothAmp[bi] * 5, 2 + this.smoothAmp[bi] * 5);
    }

    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width * 0.5, pg.height - 5);

    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.28;
    const mg = 5 * app.uiScale();
    pg.fill(0, 150);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 340 * app.uiScale(), mg + lh * 6);
    pg.fill(160, 235, 255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Shoal Lumina - bioluminescent wave shoals', 12, 8 + mg);
    pg.fill(190, 210, 225);
    pg.text('Layers ' + layers + '   [`] adjust   - / = speed', 12, 8 + mg + lh);
    pg.text('LT glow ' + nf(this.glow, 1, 2) + '   RT sparkle ' + nf(this.sparkle, 1, 2), 12, 8 + mg + lh * 2);
    pg.text('L drift   R tide / hue / density   Y palette', 12, 8 + mg + lh * 3);
    pg.text('A surge   surge amt ' + nf(this.surge, 1, 2), 12, 8 + mg + lh * 4);
    pg.text('Palette ' + this.palette + '   `  HUD', 12, 8 + mg + lh * 5);
    pg.popStyle();
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);

    this.phaseSpeed = lerp(this.phaseSpeed, map(lx, -1, 1, 0.006, 0.032), 0.08);
    this.tideShift = lerp(this.tideShift, ly * 0.09, 0.1);
    this.hueBase = lerp(this.hueBase, map(rx, -1, 1, 150, 245), 0.06);
    this.layerScale = lerp(this.layerScale, map(ry, -1, 1, 0.7, 1.45), 0.08);

    this.glow = lerp(this.glow, c.lt, 0.11);
    this.sparkle = lerp(this.sparkle, c.rt, 0.11);

    if (c.yJustPressed) this.palette = (this.palette + 1) % 3;
    if (c.aJustPressed) this.surge = 1.0;
  }

  adjustLayers(d: number): void {
    this.waveLayers = constrain(this.waveLayers + d, 14, 44);
  }

  adjustSpeed(d: number): void {
    this.phaseSpeed = constrain(this.phaseSpeed + d, 0.004, 0.045);
  }

  triggerSurge(): void {
    this.surge = 1.0;
  }

  getCodeLines(): string[] {
    return [
      '=== Shoal Lumina ===',
      '',
      '// Stacked LINE_STRIP waves; band index from layer depth',
      '// y = horizon + layer * step + sin(u) * amp * norm[i]',
      '// ADD blend + highs -> star twinkle + foam sparks',
      '',
      'L Stick     drift speed (phase)',
      'R Stick     tide, hue, layer density',
      'LT / RT     sky glow vs water sparkle',
      'A           manual surge',
      'Y / pad Y   palette (3)',
      '`  HUD   [ ] layers   - = speed',
    ];
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === '[') this.adjustLayers(-2);
    else if (k === ']') this.adjustLayers(2);
    else if (k === '-' || k === '_') this.adjustSpeed(-0.002);
    else if (k === '=' || k === '+') this.adjustSpeed(0.002);
    else if (k === ' ') this.triggerSurge();
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
