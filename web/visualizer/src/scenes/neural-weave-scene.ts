import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { Every, animationFrames, beatOnce, decay, ease, millis, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  HSB,
  PGraphics,
  RGB,
  TWO_PI,
  abs,
  constrain,
  cos,
  dist,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  sin,
  sqrt,
} from '../processing/index';

// Neural Weave - state 14
// See documentation/neural_weave.md for behaviour, controls, and main-sketch integration.
//
// Biology + instrumentation: a woven mesh with metabolic haze (LT), tech injection (RT),
// optional synapse bridges, vesicle halos, and a lab-style overlay.
//
// Controller: sticks as before; LT/RT; A ripple; B growth stage; X lab HUD; Y palette;
//            L3 reset view; R3 reshuffle bridges + pulse.

export class NeuralWeaveScene extends IScene {
  cols = 12;
  rows = 9;
  edgeGain = 1.15;
  rot = 0;
  rotSpeed = 0.00035;
  panX = 0;
  panY = 0;
  zoom = 1.0;
  ripple = 0;
  globalHue = 210;
  palette = 0;

  growthMode = 0;
  labMode = false;
  vesicles = true;

  metabolism = 0;
  techInject = 0;
  organicPhase = 0;

  static readonly MAX_BRIDGES = 40;
  bridges: Int32Array[] = Array.from({ length: NeuralWeaveScene.MAX_BRIDGES }, () => new Int32Array(4));
  bridgeCount = 0;
  // Bridges reshuffle every 1.5 s (was every 90 frames at 60 fps).
  // bridgeGeneration counts reshuffles and seeds the layout.
  bridgeReshuffle = new Every(1.5);
  bridgeGeneration = 0;

  smoothAmp!: Float32Array;
  initialised = false;

  blobAng!: Float32Array;
  blobRad!: Float32Array;

  constructor() {
    super();
    this.blobAng = new Float32Array(7);
    this.blobRad = new Float32Array(7);
    for (let i = 0; i < 7; i++) {
      this.blobAng[i] = (TWO_PI * i) / 7.0 + 0.3;
      this.blobRad[i] = 0.12 + i * 0.04;
    }
  }

  nodeJX(i: number, j: number): number {
    const m = (0.12 + this.metabolism * 0.88) * (1.0 + this.growthMode * 0.07);
    return (
      sin(i * 1.31 + j * 0.77 + this.organicPhase * 1.2) * (5.5 + this.techInject * 5.0) * m +
      cos(animationFrames() * 0.019 + i * 0.4) * 2.2 * m
    );
  }

  nodeJY(i: number, j: number): number {
    const m = (0.12 + this.metabolism * 0.88) * (1.0 + this.growthMode * 0.07);
    return (
      cos(j * 1.21 + i * 0.63 + this.organicPhase) * (5.5 + this.techInject * 5.0) * m + sin(animationFrames() * 0.017 + j * 0.35) * 2.2 * m
    );
  }

  regenBridges(): void {
    this.bridgeCount = 0;
    if (this.growthMode === 0) return;
    const target = this.growthMode === 1 ? 20 : 36;
    this.bridgeCount = min(NeuralWeaveScene.MAX_BRIDGES, target);
    app.randomSeed(this.bridgeGeneration + this.cols * 1000 + this.rows * 17);
    for (let k = 0; k < this.bridgeCount; k++) {
      const i0 = int(app.random(this.cols + 1));
      const j0 = int(app.random(this.rows + 1));
      const di = int(app.random(-3, 4));
      let dj = int(app.random(-3, 4));
      if (di === 0 && dj === 0) dj = 1;
      const i1 = constrain(i0 + di, 0, this.cols);
      let j1 = constrain(j0 + dj, 0, this.rows);
      if (i0 === i1 && j0 === j1) {
        j1 = constrain(j0 + 1, 0, this.rows);
      }
      this.bridges[k][0] = i0;
      this.bridges[k][1] = j0;
      this.bridges[k][2] = i1;
      this.bridges[k][3] = j1;
    }
    app.randomSeed(millis());
  }

  flightPhase = 0;

  drawDiffusion(pg: PGraphics, cx: number, cy: number, bass: number): void {
    const env = max(this.metabolism, this.ripple * 0.6);
    if (env < 0.03) return;

    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    const pulse = bass * 0.45 + this.ripple * 0.35;
    const maxR = min(pg.width, pg.height) * 0.52;

    for (let k = 0; k < this.blobAng.length; k++) {
      // Independent crossing paths with a brief acceleration on each beat.
      const ang = this.blobAng[k] + this.flightPhase * (0.72 + k * 0.09);
      const bx = cx + sin(ang) * pg.width * (0.18 + this.blobRad[k] * 0.58);
      const by = cy + sin(ang * 1.37 + this.blobAng[k]) * maxR * 0.67;
      const h = (this.globalHue + k * 26 + (this.labMode ? 15 : 0)) % 360;
      const diameter = maxR * (0.18 + this.blobRad[k]) * (0.88 + pulse * 0.5 + cos(ang) * 0.16);
      const al = (6 + this.metabolism * 62 + pulse * 35) * (this.labMode ? 0.75 : 1.0);
      for (let layer = 5; layer >= 1; layer--) {
        const size = (diameter * layer) / 5;
        pg.fill(h, 65 + layer * 28, 255, (al * (6 - layer)) / 14);
        pg.ellipse(bx, by, size, size);
      }
    }
  }

  drawBridge(pg: PGraphics, x0: number, y0: number, x1: number, y1: number, amp: number, band: number, N: number, bass: number): void {
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = sqrt(dx * dx + dy * dy);
    if (len < 0.001) return;
    const nx = -dy / len;
    const ny = dx / len;
    const bow = (14 + this.techInject * 22) * (1.0 + sin(animationFrames() * 0.035 + band) * 0.35);
    const cx1 = mx + nx * bow;
    const cy1 = my + ny * bow;

    const t = band / max(1, N - 1);
    const hue = this.hueFor(t, amp);
    const alpha = (12 + amp * 160 * this.edgeGain + bass * 25) * (0.55 + this.techInject * 0.45);
    pg.stroke(hue, 170, 255, constrain(alpha, 0, 200));
    pg.strokeWeight(0.5 + amp * 2.8 * this.edgeGain + this.techInject * 1.2);

    const steps = max(10, int(len / 10));
    pg.noFill();
    pg.beginShape(); // using generic beginShape (consistent with LINE_STRIP style)
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const omt = 1 - u;
      const bx = omt * omt * x0 + 2 * omt * u * cx1 + u * u * x1;
      const by = omt * omt * y0 + 2 * omt * u * cy1 + u * u * y1;
      pg.vertex(bx, by);
    }
    pg.endShape();
  }

  drawBridges(pg: PGraphics, cellW: number, cellH: number, N: number, bass: number): void {
    if (this.growthMode === 0 || this.bridgeCount === 0) return;
    for (let k = 0; k < this.bridgeCount; k++) {
      const i0 = this.bridges[k][0];
      const j0 = this.bridges[k][1];
      const i1 = this.bridges[k][2];
      const j1 = this.bridges[k][3];
      const x0 = i0 * cellW + this.nodeJX(i0, j0);
      const y0 = j0 * cellH + this.nodeJY(i0, j0);
      const x1 = i1 * cellW + this.nodeJX(i1, j1);
      const y1 = j1 * cellH + this.nodeJY(i1, j1);
      const b = ((i0 + j0 + i1 + j1) * 3 + k) % N;
      this.drawBridge(pg, x0, y0, x1, y1, this.smoothAmp[b], b, N, bass);
    }
  }

  drawLabOverlay(pg: PGraphics, tech: number): void {
    pg.pushStyle();
    pg.stroke(130, 210, 255, (28 + tech * 55) * (this.labMode ? 1.0 : tech));
    pg.strokeWeight(1);
    for (let y = 0; y < pg.height; y += 4) {
      pg.line(0, y, pg.width, y);
    }
    pg.stroke(0, 220, 255, (35 + tech * 70) * (this.labMode ? 1.0 : tech));
    const cx = pg.width * 0.5;
    const cy = pg.height * 0.5;
    pg.line(cx - 22, cy, cx + 22, cy);
    pg.line(cx, cy - 22, cx, cy + 22);
    pg.popStyle();
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    if (!this.initialised) {
      this.smoothAmp = new Float32Array(app.analyzer.spectrum.length);
      this.initialised = true;
    }

    const N = app.analyzer.spectrum.length;
    const ampEase = ease(0.24);
    for (let i = 0; i < N; i++) {
      this.smoothAmp[i] = lerp(this.smoothAmp[i], app.analyzer.spectrum[i], ampEase);
    }

    const bass = app.analyzer.bass;
    const mid = app.analyzer.mid;
    const high = app.analyzer.high;

    this.organicPhase += stepAt60(0.0016 + mid * 0.001 + bass * 0.0004);

    if (beatOnce()) {
      this.ripple = 1.0;
      this.globalHue = (this.globalHue + app.random(28, 72)) % 360;
    }
    this.flightPhase += stepAt60(0.009 + mid * 0.006 + this.ripple * 0.018);
    this.ripple *= decay(0.91);
    this.rot += stepAt60(app.analyzer.rotDir * (this.rotSpeed + mid * 0.00012 + high * 0.00004));

    if (this.bridgeReshuffle.ready()) {
      this.bridgeGeneration++;
      if (this.growthMode > 0) this.regenBridges();
    }

    pg.background(3, 5, 12);

    const cx = pg.width * 0.5 + this.panX;
    const cy = pg.height * 0.5 + this.panY;
    const span = min(pg.width, pg.height) * 0.42 * this.zoom;
    const cellW = (span * 2) / this.cols;
    const cellH = (span * 2) / this.rows;

    pg.blendMode(ADD);
    pg.colorMode(HSB, 360, 255, 255, 255);
    this.drawDiffusion(pg, cx, cy, bass);

    pg.pushMatrix();
    pg.translate(cx, cy);
    pg.rotate(this.rot);
    pg.translate(-this.cols * cellW * 0.5, -this.rows * cellH * 0.5);

    for (let j = 0; j <= this.rows; j++) {
      for (let i = 0; i < this.cols; i++) {
        const b = (i + j * 5) % N;
        const x0 = i * cellW + this.nodeJX(i, j);
        const y0 = j * cellH + this.nodeJY(i, j);
        const x1 = (i + 1) * cellW + this.nodeJX(i + 1, j);
        const y1 = j * cellH + this.nodeJY(i + 1, j);
        this.edgeSeg(pg, x0, y0, x1, y1, this.smoothAmp[b], b, N, bass);
      }
    }
    for (let j = 0; j < this.rows; j++) {
      for (let i = 0; i <= this.cols; i++) {
        const b = (i * 3 + j * 7) % N;
        const x0 = i * cellW + this.nodeJX(i, j);
        const y0 = j * cellH + this.nodeJY(i, j);
        const x1 = i * cellW + this.nodeJX(i, j + 1);
        const y1 = (j + 1) * cellH + this.nodeJY(i, j + 1);
        this.edgeSeg(pg, x0, y0, x1, y1, this.smoothAmp[b], b, N, bass);
      }
    }
    for (let j = 0; j < this.rows; j++) {
      for (let i = 0; i < this.cols; i++) {
        if (((i + j) & 1) === 0) {
          const b = (i * 11 + j) % N;
          const x0 = i * cellW + this.nodeJX(i, j);
          const y0 = j * cellH + this.nodeJY(i, j);
          const x1 = (i + 1) * cellW + this.nodeJX(i + 1, j + 1);
          const y1 = (j + 1) * cellH + this.nodeJY(i + 1, j + 1);
          this.edgeSeg(pg, x0, y0, x1, y1, this.smoothAmp[b] * 0.85, b, N, bass);
        }
      }
    }

    this.drawBridges(pg, cellW, cellH, N, bass);

    const mx = this.cols * cellW * 0.5;
    const my = this.rows * cellH * 0.5;
    pg.noStroke();
    for (let j = 0; j <= this.rows; j++) {
      for (let i = 0; i <= this.cols; i++) {
        const x = i * cellW + this.nodeJX(i, j);
        const y = j * cellH + this.nodeJY(i, j);
        const d = dist(x, y, mx, my);
        const rip = this.ripple * (0.4 + 0.6 * sin(d * 0.08 + animationFrames() * 0.12));
        const b = (i * 13 + j * 17) % N;
        const a = this.smoothAmp[b];
        const hue = this.hueFor(b / max(1, N - 1), a);
        const br = 120 + a * 130 + bass * 40 + rip * 70;
        const al = 35 + a * 160 + this.ripple * 90;

        if (this.vesicles) {
          const ves = (this.growthMode >= 2 ? 1.35 : 1.0) * (1.0 + this.metabolism * 0.4);
          pg.fill(hue, 120, 255, constrain(12 + bass * 40 + this.metabolism * 35, 0, 90));
          pg.ellipse(x, y, (14 + a * 22) * ves, (14 + a * 22) * ves);
        }

        pg.fill(hue, 200, constrain(br, 0, 255), constrain(al, 0, 255));
        const sz = 2.2 + a * 9 + bass * 5 + rip * 6 + this.techInject * 2;
        pg.ellipse(x, y, sz, sz);
      }
    }

    pg.popMatrix();

    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);

    const tech = max(this.labMode ? 1.0 : 0, this.techInject);
    if (tech > 0.08) {
      this.drawLabOverlay(pg, tech);
    }

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width * 0.5, pg.height - 5);

    const palNames: string[] = ['Nebula', 'Solar', 'Glacier', 'Mono'];
    const growthNames: string[] = ['Mesh', 'Synapse web', 'Tissue bloom'];
    app.sceneHUD(pg, 'Neural Weave (' + this.cols + '×' + this.rows + ')', [
      'Growth: ' + growthNames[this.growthMode] + '  (B/G)   Palette: ' + palNames[this.palette] + '  (K)',
      'Vesicles: ' + (this.vesicles ? 'on' : 'off') + '  (V)   Lab: ' + (this.labMode ? 'on' : 'off') + '  (E)',
      'LT metabolism ' + nf(this.metabolism, 1, 2) + '   RT tech ' + nf(this.techInject, 1, 2),
      'Edge: ' + nf(this.edgeGain, 1, 2) + '  (-/=)   Ripple: ' + nf(this.ripple, 1, 2) + '   [ ] grid',
      'L3 reset view   R3 reshuffle bridges',
    ]);
  }

  edgeSeg(pg: PGraphics, x1: number, y1: number, x2: number, y2: number, amp: number, band: number, N: number, bass: number): void {
    const t = band / max(1, N - 1);
    const hue = this.hueFor(t, amp);
    const alpha = (22 + amp * 220 * this.edgeGain) * (0.75 + bass * 0.35);
    const sw = 0.6 + amp * 4.0 * this.edgeGain + bass * 0.8;
    pg.stroke(hue, 175, 255, constrain(alpha, 0, 255));
    pg.strokeWeight(sw);

    const segs = max(4, int(dist(x1, y1, x2, y2) / 14));
    const ph = animationFrames() * 0.04 + band * 0.3;
    const org = this.metabolism * (1.2 + this.growthMode * 0.15);
    pg.noFill();
    pg.beginShape();
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const x = lerp(x1, x2, u);
      const y = lerp(y1, y2, u);
      let nx = -(y2 - y1);
      let ny = x2 - x1;
      const L = sqrt(nx * nx + ny * ny);
      if (L > 0.001) {
        nx /= L;
        ny /= L;
      }
      const wobble = sin(u * TWO_PI + ph) * amp * 2.2 * this.edgeGain + sin(u * TWO_PI * 3 + ph * 1.3) * amp * org * 1.1;
      pg.vertex(x + nx * wobble, y + ny * wobble);
    }
    pg.endShape();
  }

  hueFor(t: number, amp: number): number {
    let h: number;
    switch (this.palette) {
      case 1:
        h = map(t, 0, 1, 8, 48);
        break;
      case 2:
        h = map(t, 0, 1, 160, 230);
        break;
      case 3:
        h = 195;
        break;
      default:
        h = (this.globalHue + t * 260 + amp * 40) % 360;
        break;
    }
    if (this.labMode) {
      h = (h * 0.65 + 200 * 0.35) % 360;
    }
    return h;
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);

    this.metabolism = lerp(this.metabolism, c.lt, 0.14);
    this.techInject = lerp(this.techInject, c.rt, 0.14);

    this.panX = lerp(this.panX, lx * min(app.sceneBuffer.width, app.sceneBuffer.height) * 0.22, 0.08);
    this.panY = lerp(this.panY, ly * min(app.sceneBuffer.width, app.sceneBuffer.height) * 0.18, 0.08);

    if (abs(ry) < 0.14) {
      this.rotSpeed = lerp(this.rotSpeed, 0, 0.06);
    } else {
      this.rotSpeed = lerp(this.rotSpeed, map(ry, -1, 1, -0.0028, 0.0028), 0.12);
    }
    this.zoom = constrain(lerp(this.zoom, map(rx, -1, 1, 0.55, 1.75), 0.1), 0.45, 2.0);

    if (c.aJustPressed) this.ripple = 1.0;
    if (c.yJustPressed) this.palette = (this.palette + 1) % 4;
    if (c.bJustPressed) this.cycleGrowthMode();
    if (c.xJustPressed) this.labMode = !this.labMode;

    if (c.leftStickClickJustPressed) {
      this.panX = 0;
      this.panY = 0;
      this.zoom = 1.0;
      this.rotSpeed = 0.00035;
    }
    if (c.rightStickClickJustPressed) {
      this.regenBridges();
      this.ripple = max(this.ripple, 0.45);
    }
  }

  adjustCols(delta: number): void {
    this.cols = constrain(this.cols + delta, 6, 22);
    this.rows = constrain(this.rows + delta, 5, 18);
    this.regenBridges();
  }

  adjustEdgeGain(d: number): void {
    this.edgeGain = constrain(this.edgeGain + d, 0.35, 2.4);
  }

  cyclePalette(): void {
    this.palette = (this.palette + 1) % 4;
  }

  cycleGrowthMode(): void {
    this.growthMode = (this.growthMode + 1) % 3;
    this.regenBridges();
  }

  toggleLabMode(): void {
    this.labMode = !this.labMode;
  }

  toggleVesicles(): void {
    this.vesicles = !this.vesicles;
  }

  triggerRipple(): void {
    this.ripple = 1.0;
  }

  getCodeLines(): string[] {
    return [
      '=== Neural Weave (bio + tech) ===',
      '',
      '// LT / RT   metabolic haze vs tech overlay (smooth)',
      '// Growth    Mesh → Synapse bridges → Tissue bloom',
      '// X / E     lab crosshair + scanlines',
      '// V         vesicle halos under nodes',
      '',
      'L Stick     pan',
      'R Stick     zoom / spin',
      'A / Space   ripple',
      'B / G       cycle growth stage',
      'Y / K       palette',
      'L3          reset pan, zoom, spin',
      'R3          reshuffle bridges + pulse',
      '',
      '[ ]  grid   - =  edge   `  overlay',
    ];
  }

  onEnter(): void {
    app.g.background(3, 5, 12);
  }

  onExit(): void {}

  handleKey(k: string): void {
    if (k === '[') this.adjustCols(-1);
    else if (k === ']') this.adjustCols(1);
    else if (k === '-' || k === '_') this.adjustEdgeGain(-0.1);
    else if (k === '=' || k === '+') this.adjustEdgeGain(0.1);
    else if (k === 'v' || k === 'V') this.toggleVesicles();
    else if (k === 'e' || k === 'E') this.toggleLabMode();
    else if (k === 'g' || k === 'G') this.cycleGrowthMode();
    else if (k === 'k' || k === 'K') this.cyclePalette();
    else if (k === ' ') this.triggerRipple();
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
