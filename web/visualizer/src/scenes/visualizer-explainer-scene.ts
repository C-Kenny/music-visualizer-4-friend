import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  BOTTOM,
  CENTER,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  constrain,
  cos,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  sin,
} from '../processing/index';

/**
 * VisualizerExplainerScene (scene 45)
 *
 * Interactive walkthrough of how the visualizer works.
 * Four pages, each demonstrating a core concept with live audio.
 *
 * Navigation:
 *   , / D-pad left - prev page
 *   . / D-pad right - next page
 *   Space - next page
 */
export class VisualizerExplainerScene extends IScene {
  page = 0;
  PAGE_COUNT = 5;

  // Energy history for beat page (circular buffer)
  energyHistory: Float32Array = new Float32Array(300);
  histHead = 0;
  beatCount = 0;

  // Coord system demo
  demoAngle = 0;
  demoScale = 1.0;

  // 3D page state
  rot3DX = 0;
  rot3DY = 0;
  rot3DZ = 0;
  beatScale3D = 1.0;

  // Audio smoothing
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // Live knobs (ParamRouter spine - sticks, keyboard, web, idle autopilot).
  pSmooth = new SceneParam('smooth', 'Meter Smoothing', 0.02, 0.4, 0.1);
  pSpin = new SceneParam('spin', 'Demo Spin', 0, 3, 1);
  params: SceneParam[] = [this.pSmooth, this.pSpin];

  onEnter(): void {
    this.page = 0;
    this.beatCount = 0;
  }
  onExit(): void {}
  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    if (c.dpadRightJustPressed) this.page = (this.page + 1) % this.PAGE_COUNT;
    if (c.dpadLeftJustPressed) this.page = (this.page - 1 + this.PAGE_COUNT) % this.PAGE_COUNT;
    routeParamsToSticks(c, this.params);
  }

  handleKey(k: string): void {
    // , . stay page-nav here (they predate the spine's knob-select keys).
    if (k === ' ' || k === '.') this.page = (this.page + 1) % this.PAGE_COUNT;
    if (k === ',') this.page = (this.page - 1 + this.PAGE_COUNT) % this.PAGE_COUNT;
    if (k === '-' || k === '+') handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  drawScene(pg: PGraphics): void {
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(this.pSmooth.value));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(this.pSmooth.value));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(this.pSmooth.value));
    if (beatOnce()) {
      this.sBeat = 1.0;
      this.beatCount++;
    }
    this.sBeat = lerp(this.sBeat, 0, ease(0.08));

    // Store energy history once per 60 Hz logic tick, so the graph still
    // covers the same seconds at any frame rate.
    if (newTick()) {
      this.energyHistory[this.histHead] = app.analyzer.master;
      this.histHead = (this.histHead + 1) % this.energyHistory.length;
    }

    pg.background(6, 8, 14);

    const ts = app.uiScale();
    const W = pg.width;
    const H = pg.height;
    const pad = 32 * ts;

    this.drawChrome(pg, ts, W, H, pad);

    switch (this.page) {
      case 0:
        this.drawPageSignal(pg, ts, W, H, pad);
        break;
      case 1:
        this.drawPageBeat(pg, ts, W, H, pad);
        break;
      case 2:
        this.drawPageBands(pg, ts, W, H, pad);
        break;
      case 3:
        this.drawPageCoords(pg, ts, W, H, pad);
        break;
      case 4:
        this.drawPage3D(pg, ts, W, H, pad);
        break;
    }
  }

  // ── Chrome: title bar + page indicator ───────────────────────────────────

  drawChrome(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    // Title bar
    pg.noStroke();
    pg.fill(255, 255, 255, 12);
    pg.rect(0, 0, W, 48 * ts);

    const titles: string[] = [
      '01 / 05 - Raw Audio Signal & FFT Spectrum',
      '02 / 05 - Beat Detection',
      '03 / 05 - Frequency Bands in Action',
      '04 / 05 - Coordinate System',
      '05 / 05 - 3D Scenes & Transformations',
    ];

    pg.textFont(app.monoFont);
    pg.textSize(13 * ts);
    pg.textAlign(LEFT, CENTER);
    pg.fill(255, 215, 80);
    pg.text(titles[this.page], pad, 24 * ts);

    // Nav hint
    pg.textAlign(RIGHT, CENTER);
    pg.fill(255, 255, 255, 80);
    pg.textSize(10 * ts);
    pg.text(', / .  or  D-pad  to navigate', W - pad, 24 * ts);

    // Page dots
    const dotY = H - 18 * ts;
    const dotSpacing = 18 * ts;
    const dotsX = W * 0.5 - (this.PAGE_COUNT - 1) * dotSpacing * 0.5;
    for (let i = 0; i < this.PAGE_COUNT; i++) {
      pg.noStroke();
      pg.fill(i === this.page ? app.g.color(255, 215, 80) : app.g.color(255, 255, 255, 60));
      pg.ellipse(dotsX + i * dotSpacing, dotY, 8 * ts, 8 * ts);
    }
  }

  // ── Page 0: Raw waveform + FFT spectrum ──────────────────────────────────

  drawPageSignal(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    const top = 60 * ts;
    const bottom = H - 30 * ts;
    const mid = (top + bottom) * 0.5;
    const halfH = (bottom - top) * 0.5;

    // Section dividers
    this.sectionLabel(pg, ts, pad, top + 8 * ts, 'WAVEFORM  (raw left channel)');
    this.sectionLabel(pg, ts, pad, mid + 8 * ts, 'FFT SPECTRUM  (frequency content)');

    // Divider line
    pg.stroke(255, 255, 255, 30);
    pg.strokeWeight(ts);
    pg.line(pad, mid, W - pad, mid);

    // ── Waveform ─────────────────────────────────────────────────────────
    const total = app.audio.player != null ? app.audio.bufferSize() : 0;
    if (total > 2) {
      const useN = min(512, total);
      const waveW = W - pad * 2;
      const waveY = (top + mid) * 0.5;
      const amp = halfH * 0.38;

      pg.noFill();
      pg.stroke(80, 200, 255, 180);
      pg.strokeWeight(1.5 * ts);
      pg.beginShape();
      for (let i = 0; i < useN; i++) {
        const x = pad + (waveW * i) / (useN - 1);
        const s = app.audio.leftSample(i);
        pg.vertex(x, waveY - s * amp);
      }
      pg.endShape();

      // Zero line
      pg.stroke(255, 255, 255, 25);
      pg.strokeWeight(ts);
      pg.line(pad, waveY, W - pad, waveY);
    }

    // ── FFT bars ─────────────────────────────────────────────────────────
    const fftBands = app.audio.fft.avgSize();
    const barW = (W - pad * 2) / fftBands;
    const fftBaseY = bottom - 4 * ts;
    const fftMaxH = halfH * 0.82;

    // Bass/mid/high region backgrounds
    const bassEnd = W * 0.25;
    const midEnd = W * 0.65;
    pg.noStroke();
    pg.fill(255, 80, 80, 12);
    pg.rect(pad, mid + 28 * ts, bassEnd - pad, bottom - mid - 28 * ts);
    pg.fill(80, 255, 80, 12);
    pg.rect(bassEnd, mid + 28 * ts, midEnd - bassEnd, bottom - mid - 28 * ts);
    pg.fill(80, 120, 255, 12);
    pg.rect(midEnd, mid + 28 * ts, W - pad - midEnd, bottom - mid - 28 * ts);

    for (let i = 0; i < fftBands; i++) {
      const x = pad + i * barW;
      const val = constrain(app.audio.fft.getAvg(i) / 40.0, 0, 1);
      const bH = val * fftMaxH;
      const frac = i / fftBands;

      // Color by band
      if (frac < 0.25) pg.fill(255, 80 + val * 120, 60, 180);
      else if (frac < 0.65) pg.fill(60, 200 + val * 55, 80, 180);
      else pg.fill(80, 100 + val * 80, 255, 180);

      pg.noStroke();
      pg.rect(x, fftBaseY - bH, max(barW - 1, 1), bH);
    }

    // Band labels
    pg.textFont(app.monoFont);
    pg.textSize(9 * ts);
    pg.textAlign(CENTER, TOP);
    pg.fill(255, 80, 80, 200);
    pg.text('BASS', (pad + bassEnd) * 0.5, mid + 30 * ts);
    pg.fill(80, 255, 80, 200);
    pg.text('MID', (bassEnd + midEnd) * 0.5, mid + 30 * ts);
    pg.fill(80, 140, 255, 200);
    pg.text('HIGH', (midEnd + W - pad) * 0.5, mid + 30 * ts);

    // Live values
    pg.textAlign(RIGHT, BOTTOM);
    pg.textSize(9 * ts);
    pg.fill(255, 80, 80, 200);
    pg.text('bass  ' + nf(this.sBass, 1, 2), W - pad, bottom - 4 * ts);
    pg.fill(80, 255, 80, 200);
    pg.text('mid   ' + nf(this.sMid, 1, 2), W - pad, bottom - 14 * ts);
    pg.fill(80, 140, 255, 200);
    pg.text('high  ' + nf(this.sHigh, 1, 2), W - pad, bottom - 24 * ts);
  }

  // ── Page 1: Beat detection ────────────────────────────────────────────────

  drawPageBeat(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    const top = 60 * ts;
    const bottom = H - 30 * ts;
    const cx = W * 0.38;
    const cy = (top + bottom) * 0.5;

    // ── Big beat circle ───────────────────────────────────────────────────
    const baseR = min(W, H) * 0.18;
    const beatR = baseR * (1.0 + this.sBeat * 0.7 + this.sBass * 0.25);

    // Outer glow rings
    for (let i = 3; i >= 0; i--) {
      const a = (this.sBeat * 60) / (i + 1);
      const r = beatR + i * 22 * ts;
      pg.noFill();
      pg.stroke(255, 215, 80, a);
      pg.strokeWeight((4 - i) * ts);
      pg.ellipse(cx, cy, r * 2, r * 2);
    }

    // Main circle
    pg.noFill();
    pg.stroke(255, 215, 80, 180 + this.sBeat * 75);
    pg.strokeWeight(3 * ts);
    pg.ellipse(cx, cy, beatR * 2, beatR * 2);

    // Fill with energy
    pg.fill(255, 215, 80, 15 + this.sBeat * 80 + this.sBass * 30);
    pg.noStroke();
    pg.ellipse(cx, cy, beatR * 2, beatR * 2);

    // BEAT label
    pg.textFont(app.monoFont);
    pg.textAlign(CENTER, CENTER);
    const beatAlpha = 100 + this.sBeat * 155;
    pg.fill(255, 215, 80, beatAlpha);
    pg.textSize(24 * ts * (1.0 + this.sBeat * 0.3));
    pg.text(this.sBeat > 0.3 ? 'BEAT!' : 'beat', cx, cy);

    pg.textSize(10 * ts);
    pg.fill(255, 255, 255, 120);
    pg.text('beats detected: ' + this.beatCount, cx, cy + baseR + 20 * ts);

    // ── Energy history graph ──────────────────────────────────────────────
    const gx = W * 0.56;
    const gy = top + 28 * ts;
    const gw = W - gx - pad;
    const gh = (bottom - top) * 0.55;

    this.sectionLabel(pg, ts, gx, gy - 18 * ts, 'ENERGY OVER TIME');

    pg.noFill();
    pg.stroke(255, 255, 255, 25);
    pg.strokeWeight(ts);
    pg.rect(gx, gy, gw, gh);

    // Energy line
    pg.beginShape();
    pg.noFill();
    pg.stroke(80, 200, 120, 200);
    pg.strokeWeight(1.5 * ts);
    for (let i = 0; i < this.energyHistory.length; i++) {
      const idx = (this.histHead + i) % this.energyHistory.length;
      const x = gx + (gw * i) / (this.energyHistory.length - 1);
      const y = gy + gh - this.energyHistory[idx] * gh * 0.9;
      pg.vertex(x, y);
    }
    pg.endShape();

    // ── Explanation text ──────────────────────────────────────────────────
    const tx = W * 0.56;
    const ty = gy + gh + 28 * ts;
    const tw = gw;

    const lines: string[] = [
      'Beat detection measures how quickly',
      'audio energy spikes relative to recent',
      'average. When energy > threshold:',
      '',
      '  audio.beat.isOnset() → true',
      '',
      'Fires once per onset, not per frame.',
      'Use isOnset() for single-shot events',
      '(spawn burst, toggle, step counter).',
      'Use held state + lerp() for sustained.',
    ];
    this.drawExplainText(pg, ts, tx, ty, tw, lines);
  }

  // ── Page 2: Frequency bands in action ────────────────────────────────────

  drawPageBands(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    const top = 60 * ts;
    const bottom = H - 30 * ts;
    const panelW = (W - pad * 2) / 3.0;
    const cy = (top + bottom) * 0.5;
    const baseR = min(panelW, bottom - top) * 0.28;

    const bandNames: string[] = ['BASS', 'MID', 'HIGH'];
    const freqRange: string[] = ['20 – 250 Hz', '250 Hz – 4 kHz', '4 kHz – 20 kHz'];
    const examples: string[] = ['kick, sub bass', 'vocals, guitar', 'hi-hats, air'];
    const drivesWhat: string[] = ['→  size', '→  hue', '→  sparkle'];
    const bandVals: Float32Array = Float32Array.of(this.sBass, this.sMid, this.sHigh);
    const bandColors: Int32Array = Int32Array.of(app.g.color(255, 80, 60), app.g.color(80, 220, 80), app.g.color(80, 140, 255));

    for (let b = 0; b < 3; b++) {
      const cx = pad + panelW * b + panelW * 0.5;
      const v = bandVals[b];

      // Panel background
      pg.noStroke();
      pg.fill(app.g.red(bandColors[b]), app.g.green(bandColors[b]), app.g.blue(bandColors[b]), 10 + v * 20);
      pg.rect(pad + panelW * b + 4 * ts, top, panelW - 8 * ts, bottom - top);

      if (b === 0) {
        // Bass: circle size
        const r = baseR * (0.35 + v * 1.0);
        for (let i = 3; i >= 0; i--) {
          pg.noFill();
          pg.stroke(255, 80, 60, (v * 40) / (i + 1));
          pg.strokeWeight((3 - i) * ts);
          pg.ellipse(cx, cy, (r + i * 15 * ts) * 2, (r + i * 15 * ts) * 2);
        }
        pg.fill(255, 80, 60, 60 + v * 120);
        pg.noStroke();
        pg.ellipse(cx, cy, r * 2, r * 2);
      } else if (b === 1) {
        // Mid: hue shift
        const hue = map(this.sMid, 0, 1, 180, 340);
        pg.colorMode(HSB, 360, 100, 100, 100);
        pg.fill(hue, 70, 80, 80);
        pg.noStroke();
        pg.ellipse(cx, cy, baseR * 1.5, baseR * 1.5);
        pg.noFill();
        for (let i = 0; i < 6; i++) {
          const a = (TWO_PI * i) / 6 + animationFrames() * 0.01;
          const r = baseR * (0.85 + this.sMid * 0.3);
          pg.stroke((hue + i * 20) % 360, 60, 90, 60 + this.sMid * 30);
          pg.strokeWeight(1.5 * ts);
          pg.line(cx, cy, cx + cos(a) * r, cy + sin(a) * r);
        }
        pg.colorMode(RGB, 255);
      } else {
        // High: sparkle dots
        pg.noStroke();
        pg.fill(80, 140, 255, 80 + this.sHigh * 120);
        pg.ellipse(cx, cy, baseR * 1.2, baseR * 1.2);
        app.randomSeed(42);
        for (let i = 0; i < 60; i++) {
          const a = app.random(TWO_PI);
          const r = app.random(baseR * 0.2, baseR * 1.4);
          const px2 = cx + cos(a) * r;
          const py2 = cy + sin(a) * r;
          const bright = app.random(this.sHigh);
          if (bright > 0.05) {
            pg.fill(180, 200, 255, bright * 220);
            const d = app.random(2, 6) * ts;
            pg.ellipse(px2, py2, d, d);
          }
        }
      }

      // Labels
      pg.textFont(app.monoFont);
      pg.textAlign(CENTER, TOP);
      pg.fill(app.g.red(bandColors[b]), app.g.green(bandColors[b]), app.g.blue(bandColors[b]), 220);
      pg.textSize(14 * ts);
      pg.text(bandNames[b], cx, top + 16 * ts);

      pg.fill(255, 255, 255, 140);
      pg.textSize(9 * ts);
      pg.text(freqRange[b], cx, top + 34 * ts);
      pg.text(examples[b], cx, top + 46 * ts);

      pg.textAlign(CENTER, BOTTOM);
      pg.fill(app.g.red(bandColors[b]), app.g.green(bandColors[b]), app.g.blue(bandColors[b]), 200);
      pg.textSize(11 * ts);
      pg.text('analyzer.' + bandNames[b].toLowerCase(), cx, bottom - 38 * ts);
      pg.fill(255, 255, 255, 160);
      pg.textSize(10 * ts);
      pg.text(drivesWhat[b], cx, bottom - 24 * ts);

      // Live bar
      const barX = cx - baseR * 0.6;
      const barY = bottom - 14 * ts;
      const barW2 = baseR * 1.2;
      const barH = 6 * ts;
      pg.noStroke();
      pg.fill(255, 255, 255, 20);
      pg.rect(barX, barY, barW2, barH, 3 * ts);
      pg.fill(app.g.red(bandColors[b]), app.g.green(bandColors[b]), app.g.blue(bandColors[b]), 200);
      pg.rect(barX, barY, barW2 * v, barH, 3 * ts);
    }

    // Dividers between panels
    pg.stroke(255, 255, 255, 20);
    pg.strokeWeight(ts);
    pg.line(pad + panelW, top, pad + panelW, bottom);
    pg.line(pad + panelW * 2, top, pad + panelW * 2, bottom);
  }

  // ── Page 3: Coordinate system ─────────────────────────────────────────────

  drawPageCoords(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    const top = 60 * ts;
    const bottom = H - 30 * ts;
    const halfW = (W - pad * 2) * 0.5;
    const leftCX = pad + halfW * 0.5;
    const rightCX = pad + halfW + halfW * 0.5;
    const panelH = bottom - top;
    const cy = (top + bottom) * 0.5;

    // Divider
    pg.stroke(255, 255, 255, 20);
    pg.strokeWeight(ts);
    pg.line(pad + halfW, top, pad + halfW, bottom);

    this.sectionLabel(pg, ts, pad, top + 8 * ts, 'DEFAULT  (0,0 = top-left)');
    this.sectionLabel(pg, ts, pad + halfW + 4 * ts, top + 8 * ts, 'AFTER  translate(width/2, height/2)');

    // ── Left panel: default coordinate system ──────────────────────────
    const ax = pad;
    const ay = top + 30 * ts;
    const aw = halfW - 4 * ts;
    const ah = panelH - 40 * ts;

    this.drawCoordAxes(pg, ts, ax, ay, aw, ah, false);

    // Dot at top-left
    pg.noStroke();
    pg.fill(255, 215, 80, 220);
    pg.ellipse(ax + 12 * ts, ay + 12 * ts, 10 * ts, 10 * ts);
    pg.textFont(app.monoFont);
    pg.textSize(9 * ts);
    pg.fill(255, 215, 80, 200);
    pg.textAlign(LEFT, TOP);
    pg.text('(0, 0)', ax + 16 * ts, ay + 6 * ts);

    // Animated rectangle in default coords
    pg.noFill();
    pg.stroke(80, 200, 255, 160);
    pg.strokeWeight(1.5 * ts);
    const rx = ax + aw * 0.55;
    const ry = ay + ah * 0.35;
    const rw = aw * 0.25;
    const rh = ah * 0.25;
    pg.rect(rx, ry, rw, rh);
    pg.fill(80, 200, 255, 80);
    pg.textSize(8 * ts);
    pg.textAlign(CENTER, BOTTOM);
    pg.text('rect(' + int(rx - ax) + ', ' + int(ry - ay) + ', ' + int(rw) + ', ' + int(rh) + ')', rx + rw * 0.5, ry - 2 * ts);

    // ── Right panel: translated coordinate system ───────────────────────
    this.demoAngle += stepAt60((0.012 + this.sMid * 0.03) * this.pSpin.value);
    const bx = pad + halfW + 4 * ts;
    const by = top + 30 * ts;
    const bw = halfW - 8 * ts;
    const bh = panelH - 40 * ts;

    this.drawCoordAxes(pg, ts, bx, by, bw, bh, true); // shows (0,0) at center

    // Rotating square around new origin
    const ocx = bx + bw * 0.5;
    const ocy = by + bh * 0.5;
    const sqS = min(bw, bh) * 0.22;
    const sqR = min(bw, bh) * 0.28;

    // Orbit circle
    pg.noFill();
    pg.stroke(255, 255, 255, 15);
    pg.ellipse(ocx, ocy, sqR * 2, sqR * 2);

    // Orbiting dot (driven by bass for size)
    const dotX = ocx + cos(this.demoAngle) * sqR;
    const dotY = ocy + sin(this.demoAngle) * sqR;
    pg.fill(255, 80, 60, 200);
    pg.noStroke();
    const dotR = 10 * ts * (1 + this.sBass * 0.8);
    pg.ellipse(dotX, dotY, dotR * 2, dotR * 2);

    // Rotating square
    pg.pushMatrix();
    pg.translate(ocx, ocy);
    pg.rotate(this.demoAngle);
    pg.noFill();
    pg.stroke(255, 215, 80, 160);
    pg.strokeWeight(1.5 * ts);
    pg.rect(-sqS, -sqS, sqS * 2, sqS * 2);
    pg.popMatrix();

    // Code annotation
    pg.textFont(app.monoFont);
    pg.textSize(8.5 * ts);
    pg.textAlign(LEFT, BOTTOM);
    pg.fill(255, 215, 80, 180);
    const codeY = by + bh - 2 * ts;
    pg.text('pg.translate(width/2, height/2);', bx + 4 * ts, codeY - 34 * ts);
    pg.text('pg.rotate(angle);', bx + 4 * ts, codeY - 22 * ts);
    pg.fill(80, 200, 255, 180);
    pg.text('// orbit radius * bass', bx + 4 * ts, codeY - 10 * ts);
    pg.fill(255, 80, 60, 180);
    pg.text('pg.ellipse(cos(a)*r, sin(a)*r, ...);', bx + 4 * ts, codeY);

    // Origin dot
    pg.noStroke();
    pg.fill(255, 255, 255, 180);
    pg.ellipse(ocx, ocy, 8 * ts, 8 * ts);
    pg.fill(255, 255, 255, 140);
    pg.textSize(9 * ts);
    pg.textAlign(LEFT, BOTTOM);
    pg.text('(0, 0)', ocx + 6 * ts, ocy - 3 * ts);
  }

  // ── Page 4: 3D Scenes & Transformations ──────────────────────────────────

  drawPage3D(pg: PGraphics, ts: number, W: number, H: number, pad: number): void {
    const top = 60 * ts;
    const bottom = H - 30 * ts;
    const panelW = (W - pad * 2) / 3.0;
    const cy = (top + bottom) * 0.5;
    const boxUnit = min(panelW, bottom - top) * 0.22;

    // Axis rotations accumulate each frame
    this.rot3DX += stepAt60((0.018 + this.sMid * 0.04) * this.pSpin.value);
    this.rot3DY += stepAt60((0.022 + this.sBass * 0.06) * this.pSpin.value);
    this.rot3DZ += stepAt60((0.011 + this.sHigh * 0.03) * this.pSpin.value);
    this.beatScale3D = lerp(this.beatScale3D, 1.0, ease(0.08));
    if (beatOnce()) this.beatScale3D = 1.5;

    // Panel dividers
    pg.stroke(255, 255, 255, 20);
    pg.strokeWeight(ts);
    pg.line(pad + panelW, top, pad + panelW, bottom);
    pg.line(pad + panelW * 2, top, pad + panelW * 2, bottom);

    // ── Single-axis panels ────────────────────────────────────────────────
    const axisNames: string[] = ['rotateX()', 'rotateY()', 'rotateZ()'];
    const axisColors: Int32Array = Int32Array.of(app.g.color(255, 80, 80), app.g.color(80, 220, 80), app.g.color(80, 140, 255));
    const rotAngles: Float32Array = Float32Array.of(this.rot3DX, this.rot3DY, this.rot3DZ);
    const rotDesc: string[] = ['axis: X  →  horizontal', 'axis: Y  ↓  vertical', 'axis: Z  •  depth (into screen)'];

    for (let b = 0; b < 3; b++) {
      const cx = pad + panelW * b + panelW * 0.5;
      const pcx = cx;
      const pcy = cy - 10 * ts;
      const s = boxUnit * (b === 0 ? 1.0 + this.sBass * 0.4 : b === 1 ? 1.0 + this.sMid * 0.4 : 1.0 + this.sHigh * 0.4);

      // Panel tint
      const cr = int(app.g.red(axisColors[b]));
      const cg = int(app.g.green(axisColors[b]));
      const cb2 = int(app.g.blue(axisColors[b]));
      pg.noStroke();
      pg.fill(cr, cg, cb2, 8);
      pg.rect(pad + panelW * b + 4 * ts, top, panelW - 8 * ts, bottom - top);

      this.sectionLabel(pg, ts, pad + panelW * b + 8 * ts, top + 10 * ts, axisNames[b]);

      // 3D box drawn on pg directly
      pg.pushMatrix();
      pg.translate(pcx, pcy, 0);
      pg.lights();
      if (b === 0) pg.rotateX(rotAngles[0]);
      else if (b === 1) pg.rotateY(rotAngles[1]);
      else pg.rotateZ(rotAngles[2]);

      pg.noStroke();
      pg.fill(cr, cg, cb2, 180);
      pg.box(s * 1.4, s * 0.9, s * 0.9);
      pg.stroke(cr, cg, cb2, 100);
      pg.strokeWeight(ts);
      pg.noFill();
      pg.box(s * 1.4 + 2, s * 0.9 + 2, s * 0.9 + 2);
      pg.popMatrix();

      // Axis arrow - shows the actual axis direction, not motion
      const arrowLen = boxUnit * 0.75;
      pg.stroke(cr, cg, cb2, 200);
      pg.strokeWeight(2 * ts);
      if (b === 0) {
        // X-axis: horizontal arrow pointing right
        pg.line(pcx - arrowLen, pcy, pcx + arrowLen, pcy);
        pg.fill(cr, cg, cb2, 200);
        pg.noStroke();
        pg.triangle(pcx + arrowLen + 6 * ts, pcy, pcx + arrowLen, pcy - 4 * ts, pcx + arrowLen, pcy + 4 * ts);
        // label
        pg.textFont(app.monoFont);
        pg.textSize(8 * ts);
        pg.textAlign(RIGHT, BOTTOM);
        pg.fill(cr, cg, cb2, 160);
        pg.text('X', pcx + arrowLen + 14 * ts, pcy - 1 * ts);
      } else if (b === 1) {
        // Y-axis: vertical arrow pointing down (Processing Y goes down)
        pg.line(pcx, pcy - arrowLen, pcx, pcy + arrowLen);
        pg.fill(cr, cg, cb2, 200);
        pg.noStroke();
        pg.triangle(pcx, pcy + arrowLen + 6 * ts, pcx - 4 * ts, pcy + arrowLen, pcx + 4 * ts, pcy + arrowLen);
        pg.textFont(app.monoFont);
        pg.textSize(8 * ts);
        pg.textAlign(CENTER, TOP);
        pg.fill(cr, cg, cb2, 160);
        pg.text('Y (↓ in Processing)', pcx, pcy + arrowLen + 10 * ts);
      } else {
        // Z-axis: dot = into screen, circle = around Z
        pg.noFill();
        pg.stroke(cr, cg, cb2, 140);
        pg.ellipse(pcx, pcy, arrowLen * 1.4, arrowLen * 1.4);
        // center dot = axis going into screen
        pg.fill(cr, cg, cb2, 220);
        pg.noStroke();
        pg.ellipse(pcx, pcy, 10 * ts, 10 * ts);
        pg.textFont(app.monoFont);
        pg.textSize(8 * ts);
        pg.textAlign(CENTER, TOP);
        pg.fill(cr, cg, cb2, 160);
        pg.text('Z  (• = into screen)', pcx, pcy + arrowLen * 0.75);
      }

      // Labels
      pg.textFont(app.monoFont);
      pg.textAlign(CENTER, TOP);
      pg.fill(cr, cg, cb2, 220);
      pg.textSize(11 * ts);
      pg.text(axisNames[b], pcx, top + 28 * ts);

      pg.fill(255, 255, 255, 130);
      pg.textSize(8.5 * ts);
      pg.text(rotDesc[b], pcx, top + 44 * ts);

      // Live rotation value
      pg.textAlign(CENTER, BOTTOM);
      pg.fill(cr, cg, cb2, 160);
      pg.textSize(8 * ts);
      pg.text('angle = ' + nf(rotAngles[b] % TWO_PI, 1, 2), pcx, bottom - 30 * ts);

      // Code snippet
      pg.fill(255, 215, 80, 160);
      pg.textSize(8 * ts);
      pg.text('pg.' + axisNames[b] + 'angle);', pcx, bottom - 16 * ts);
    }

    // ── All-axes combined: small inset bottom-right ───────────────────────
    const insetW = panelW * 0.55;
    const insetH = (bottom - top) * 0.28;
    const insetX = W - pad - insetW;
    const insetY = bottom - insetH - 8 * ts;

    pg.noStroke();
    pg.fill(255, 255, 255, 6);
    pg.rect(insetX, insetY, insetW, insetH);
    this.sectionLabel(pg, ts, insetX + 4 * ts, insetY + 4 * ts, 'ALL AXES  (combined)');

    const iCX = insetX + insetW * 0.38;
    const iCY = insetY + insetH * 0.58;
    const iS = min(insetW, insetH) * 0.28 * this.beatScale3D;

    pg.pushMatrix();
    pg.translate(iCX, iCY, 0);
    pg.lights();
    pg.rotateX(this.rot3DX);
    pg.rotateY(this.rot3DY);
    pg.rotateZ(this.rot3DZ);
    pg.noStroke();
    pg.fill(200, 160, 255, 180);
    pg.box(iS);
    pg.popMatrix();

    // Code next to inset
    const codX = iCX + insetW * 0.32;
    const codY = insetY + 20 * ts;
    pg.textFont(app.monoFont);
    pg.textSize(8 * ts);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 215, 80, 180);
    pg.text('pg.translate(cx, cy, 0);', codX, codY);
    pg.fill(255, 80, 80, 180);
    pg.text('pg.rotateX(rx);', codX, codY + 12 * ts);
    pg.fill(80, 220, 80, 180);
    pg.text('pg.rotateY(ry);', codX, codY + 22 * ts);
    pg.fill(80, 140, 255, 180);
    pg.text('pg.rotateZ(rz);', codX, codY + 32 * ts);
    pg.fill(200, 160, 255, 180);
    pg.text('pg.box(size);', codX, codY + 44 * ts);
    pg.fill(255, 255, 255, 100);
    pg.text('pg.popMatrix();', codX, codY + 54 * ts);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  drawCoordAxes(pg: PGraphics, ts: number, ax: number, ay: number, aw: number, ah: number, centered: boolean): void {
    const ox = centered ? ax + aw * 0.5 : ax;
    const oy = centered ? ay + ah * 0.5 : ay;

    pg.stroke(255, 255, 255, 35);
    pg.strokeWeight(ts);
    // Grid
    const gSteps = 5;
    for (let i = 0; i <= gSteps; i++) {
      const gx = ax + (aw * i) / gSteps;
      const gy = ay + (ah * i) / gSteps;
      pg.line(gx, ay, gx, ay + ah);
      pg.line(ax, gy, ax + aw, gy);
    }

    // X axis
    pg.stroke(255, 80, 80, 200);
    pg.strokeWeight(2 * ts);
    pg.line(ox, oy, ox + aw * (centered ? 0.45 : 0.9), oy);
    // Y axis
    pg.stroke(80, 220, 80, 200);
    pg.line(ox, oy, ox, oy + ah * (centered ? 0.45 : 0.9));

    // Labels
    pg.textFont(app.monoFont);
    pg.textSize(9 * ts);
    pg.fill(255, 80, 80, 200);
    pg.textAlign(LEFT, CENTER);
    pg.text('x →', ox + aw * (centered ? 0.46 : 0.91), oy);
    pg.fill(80, 220, 80, 200);
    pg.textAlign(CENTER, TOP);
    pg.text('y ↓', ox, oy + ah * (centered ? 0.46 : 0.91));
  }

  sectionLabel(pg: PGraphics, ts: number, x: number, y: number, label: string): void {
    pg.textFont(app.monoFont);
    pg.textSize(9 * ts);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 215, 80, 160);
    pg.text(label, x, y);
  }

  drawExplainText(pg: PGraphics, ts: number, x: number, y: number, maxW: number, lines: string[]): void {
    pg.textFont(app.monoFont);
    pg.textSize(10 * ts);
    pg.textAlign(LEFT, TOP);
    const lh = 15 * ts;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('  ')) {
        pg.fill(255, 215, 80, 200);
      } else if (lines[i].length === 0) {
        // skip
      } else {
        pg.fill(255, 255, 255, 160);
      }
      pg.text(lines[i], x, y + i * lh);
    }
  }

  getCodeLines(): string[] {
    return [
      '=== Visualizer Explainer ===',
      '',
      'Page 1: Audio signal + FFT',
      'Page 2: Beat detection',
      'Page 3: Frequency bands',
      'Page 4: Coordinate system',
      'Page 5: 3D transforms',
      '',
      '. / D-pad right = next page',
      ', / D-pad left  = prev page',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [new ControllerLayout('D-pad ← →', 'Cycle pages')];
  }
}
