import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, decay, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { ADD, BLEND, CORNER, HSB, LEFT, PGraphics, RGB, TOP, TRIANGLE_STRIP, constrain, int, map, max, nf, sin } from '../processing/index';

// Aurora Ribbons Scene - state 10
// Atmospheric triangle-strip curtains driven by low/mid/high energy.

export class AuroraRibbonsScene extends IScene {
  drift = 0.0;
  wind = 0.35;
  ribbonLengthScale = 1.0;
  hueOffset = 190;
  turbulence = 1.0;
  beatFlash = 0.0;
  beatSplit = 0.0;

  // Curated palette presets: hue shift + sat/bri scaling
  paletteIndex = 0;
  paletteNames: string[] = ['Arctic', 'Neon', 'Sunset', 'Void'];
  paletteHueShift: Float32Array = Float32Array.of(0, 28, -32, 180);
  paletteSatMult: Float32Array = Float32Array.of(0.7, 1.15, 0.95, 0.55);
  paletteBriMult: Float32Array = Float32Array.of(1.05, 1.2, 1.1, 0.78);

  constructor() {
    super();
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);

    // L stick ↔ controls wind advection
    this.wind = map(lx, -1, 1, -2.2, 2.2);
    // R stick ↕ controls vertical ribbon length
    this.ribbonLengthScale = constrain(map(ry, -1, 1, 1.65, 0.55), 0.45, 2.2);
    // R stick ↔ controls turbulence/detail
    this.turbulence = constrain(map(rx, -1, 1, 0.35, 2.2), 0.2, 2.4);

    if (c.aJustPressed) this.triggerFlash();
    if (c.yJustPressed) this.hueOffset = (this.hueOffset + 24) % 360;
  }

  triggerFlash(): void {
    this.beatFlash = 1.0;
    this.beatSplit = 1.0;
  }

  cyclePalette(): void {
    this.paletteIndex = (this.paletteIndex + 1) % this.paletteNames.length;
  }

  adjustLength(delta: number): void {
    this.ribbonLengthScale = constrain(this.ribbonLengthScale + delta, 0.45, 2.2);
  }

  adjustTurbulence(delta: number): void {
    this.turbulence = constrain(this.turbulence + delta, 0.2, 2.4);
  }

  adjustHue(delta: number): void {
    this.hueOffset = (this.hueOffset + delta + 360) % 360;
  }

  getCodeLines(): string[] {
    return [
      '=== Aurora Ribbons ===',
      '',
      '// Layered TRIANGLE_STRIP curtains with noise-driven sway',
      'sway = (noise(x*freq + drift, t*speed) - 0.5) * width',
      'length = base_len * ribbon_length_scale * (1 + low_norm*0.32)',
      '',
      "// Adaptive normalizer tracks each song's dynamic range",
      'norm = clamp((raw - floor) / max(0.001, ceil-floor), 0, 1)',
      '',
      '// Beat onset -> flash + curtain split from center',
      'x += sign(x-center) * beat_split * split_strength',
      'beat_flash *= 0.90, beat_split *= 0.86',
    ];
  }

  drawScene(pg: PGraphics): void {
    pg.background(4, 6, 14); // clear in RGB before switching colorMode - prevents previous-scene bleed
    pg.blendMode(BLEND);
    const low = app.analyzer.bass;
    const mid = app.analyzer.mid;
    const high = app.analyzer.high;

    if (beatOnce()) {
      this.triggerFlash();
      this.drift += 0.35;
    }
    this.beatFlash *= decay(0.9);
    this.beatSplit *= decay(0.86);

    this.drift += stepAt60(0.0035 * this.wind * (1.0 + high * 0.9));

    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();

    const pSat = this.paletteSatMult[this.paletteIndex];
    const pBri = this.paletteBriMult[this.paletteIndex];
    const pHue = this.paletteHueShift[this.paletteIndex];

    pg.rectMode(CORNER);
    // Dark sky behind the curtains
    for (let i = 0; i < 7; i++) {
      const yy = (i * pg.height) / 7.0;
      const bgHue = (this.hueOffset + pHue + 36 + i * 2) % 360;
      const bgSat = constrain((170 - i * 18) * pSat * 0.8, 0, 255);
      const bgBri = constrain((9 + i * 3) * pBri, 0, 255);
      pg.fill(bgHue, bgSat, bgBri, 255);
      pg.rect(0, yy, pg.width, pg.height / 7.0 + 1);
    }

    pg.blendMode(ADD);
    const layers = 6;
    for (let layer = 0; layer < layers; layer++) {
      const layerMix = layer / max(1, layers - 1);
      const len = pg.height * (0.22 + layerMix * 0.12) * this.ribbonLengthScale * (1.0 + low * 0.32);
      const spacing = Math.fround(max(8, pg.width / 70.0)); // 32-bit steps decide which side of the middle a point is on
      const freq = (0.004 + layerMix * 0.003) * this.turbulence;
      const speed = 0.35 + layerMix * 0.6 + high * 0.35;
      const swayAmp = (34 + layer * 12 + high * 22) * this.turbulence;
      const splitStrength = (10 + layer * 8) * this.beatSplit;

      pg.beginShape(TRIANGLE_STRIP);
      for (let x = 0; x <= pg.width + spacing; x = Math.fround(x + spacing)) {
        const nx = x * freq;
        const n1 = app.noise(nx + this.drift * speed, animationFrames() * 0.0035 + layer * 13.0);
        const n2 = app.noise(nx + this.drift * speed + 33.0, animationFrames() * 0.0045 + layer * 19.0);
        const sway = (n1 - 0.5) * swayAmp;
        const centerSide = x < pg.width * 0.5 ? -1.0 : 1.0;

        const topY = pg.height * (layerMix * 0.52 + (n2 - 0.4) * 0.34);
        const bottomY = topY + len + (n1 - 0.5) * (65 + low * 35.0);

        const hue = (this.hueOffset + pHue + layer * 17 + sin(animationFrames() * 0.01 + x * 0.015) * 16 + mid * 26) % 360;
        const sat = constrain((170 + 65 * (1.0 - layerMix)) * pSat, 0, 255);
        const bri = constrain((145 + layer * 14 + high * 90) * pBri, 0, 255);
        const aTop = 110 + layer * 10 + this.beatFlash * 40;
        const aBot = 8 + layer * 3 + this.beatFlash * 20;

        const split = centerSide * splitStrength;

        pg.fill(hue, sat, bri, aTop);
        pg.vertex(x + sway + split, topY);
        pg.fill(hue, sat * 0.8, bri * 0.8, aBot);
        pg.vertex(x + sway * 0.35 + split * 0.38, bottomY);
      }
      pg.endShape();
    }

    this.drawMist(pg, high, pHue, pSat, pBri);

    // beat veil
    if (this.beatFlash > 0.01) {
      // SCREEN can apply the full source colour even as alpha decays.
      pg.blendMode(BLEND);
      pg.fill((this.hueOffset + pHue + 120) % 360, 40, 255, 36 * this.beatFlash);
      pg.rect(0, 0, pg.width, pg.height);
    }

    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    this.drawHud(pg, low, mid, high);
  }

  drawMist(pg: PGraphics, highNorm: number, pHue: number, pSat: number, pBri: number): void {
    const pCount = int(24 + highNorm * 42);
    for (let i = 0; i < pCount; i++) {
      const t = animationFrames() * 0.004 + i * 0.17;
      const x = app.noise(i * 2.7, t + this.drift * 0.2) * pg.width;
      const y = pg.height * (0.22 + app.noise(i * 5.1, t * 0.9) * 0.72);
      const r = 1.2 + app.noise(i * 7.3, t * 1.1) * (2.0 + highNorm * 5.5);
      const hue = (this.hueOffset + pHue + app.noise(i * 9.7, t * 0.6) * 55) % 360;
      const sat = constrain((90 + highNorm * 120) * pSat, 0, 255);
      const bri = constrain((130 + highNorm * 105) * pBri, 0, 255);
      const a = 10 + highNorm * 45;
      pg.fill(hue, sat, bri, a);
      pg.ellipse(x, y, r * 2.0, r * 2.0);
    }
  }

  drawHud(pg: PGraphics, low: number, mid: number, high: number): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    pg.fill(0, 125);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 390 * app.uiScale(), 8 + lh * 6.2);
    pg.fill(255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Scene: Aurora Ribbons', 12, 12);
    pg.text('low / mid / high (norm): ' + nf(low, 1, 2) + ' / ' + nf(mid, 1, 2) + ' / ' + nf(high, 1, 2), 12, 12 + lh);
    pg.text('wind: ' + nf(this.wind, 1, 2) + '  len: ' + nf(this.ribbonLengthScale, 1, 2) + 'x', 12, 12 + lh * 2);
    pg.text('turbulence: ' + nf(this.turbulence, 1, 2) + '  hue: ' + nf(this.hueOffset, 1, 1), 12, 12 + lh * 3);
    pg.text('palette: ' + this.paletteNames[this.paletteIndex] + '  split: ' + nf(this.beatSplit, 1, 2), 12, 12 + lh * 4);
    pg.text('A flash  Y hue step  K palette  [ ] turbulence  -/= length', 12, 12 + lh * 5);
    pg.popStyle();
  }

  onEnter(): void {
    app.g.background(4, 6, 14);
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === '[') this.adjustTurbulence(-0.05);
    else if (k === ']') this.adjustTurbulence(0.05);
    else if (k === '-' || k === '_') this.adjustLength(-0.05);
    else if (k === '=' || k === '+') this.adjustLength(0.05);
    else if (k === 'h' || k === 'H') this.adjustHue(-7);
    else if (k === 'j' || k === 'J') this.adjustHue(7);
    else if (k === 'k' || k === 'K') this.cyclePalette();
    else if (k === ' ') this.triggerFlash();
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
