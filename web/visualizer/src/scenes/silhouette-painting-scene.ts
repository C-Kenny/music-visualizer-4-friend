import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  BLUR,
  CENTER,
  CORNER,
  LEFT,
  PGraphics,
  PImage,
  RGB,
  TOP,
  TWO_PI,
  constrain,
  cos,
  dist,
  int,
  lerp,
  loadImage,
  max,
  min,
  nf,
  println,
  sin,
} from '../processing/index';

// Silhouette Painting Scene
//
// Inspired by the "Bad Apple!!" silhouette-painting PV. SDF morph + transition
// variety pack (cut / whip / iris / curtain / invert-flash) + per-shot camera
// composition (Ken Burns pan/zoom/rotation, off-center placement) so each
// shape feels like a deliberate framed shot, not a static spinner.
//
// Assets: data/silhouettes/silhouette_00.png .. silhouette_15.png

export class SilhouettePaintingScene extends IScene {
  static readonly SHAPE_COUNT = 16;
  static readonly SDF_W = 256;
  static readonly SDF_H = 256;
  static readonly N = SilhouettePaintingScene.SDF_W * SilhouettePaintingScene.SDF_H;
  // Output buffer res - SDF is bilinearly sampled into this. Higher = smoother edges.
  static readonly RENDER_RES = 768;
  static readonly RN = SilhouettePaintingScene.RENDER_RES * SilhouettePaintingScene.RENDER_RES;

  // transition modes
  static readonly TR_MORPH = 0;
  static readonly TR_CUT = 1;
  static readonly TR_WHIP = 2;
  static readonly TR_IRIS = 3;
  static readonly TR_CURTAIN = 4;
  static readonly TR_FLASH = 5;
  static readonly TR_COUNT = 6;

  sdfs!: Float32Array[]; // [SHAPE_COUNT][N] signed distance fields
  outMask!: Float32Array; // scratch foreground-mask 0..1 per OUTPUT pixel (size RN)
  outImg!: PImage; // RENDER_RES × RENDER_RES - drawn each frame
  order!: Int32Array;
  cursor = 0;
  morphT = 0;
  baseSpeed = 0.012;
  bassBoost = 0.06;
  invert = false;
  pulseScale = 1.0;

  // Transition state for current shot
  trMode = SilhouettePaintingScene.TR_MORPH;
  trAngle = 0; // whip direction (radians)
  trCx = 0.5; // iris center (normalized 0..1)
  trCy = 0.5;

  // Camera composition per shot - interpolated each frame
  camX = 0; // current center offset (px)
  camY = 0;
  camScale = 0; // current zoom
  camRot = 0; // current rotation (radians)
  camTgtX = 0; // shot target - Ken Burns endpoint
  camTgtY = 0;
  camTgtScale = 0;
  camTgtRot = 0;
  shotProgress = 0; // 0..1 across the shot duration (used for ken-burns)

  loaded = false;

  rendersEveryFrame(): boolean {
    return true;
  }

  constructor() {
    super();
    this.sdfs = new Array<Float32Array>(SilhouettePaintingScene.SHAPE_COUNT).fill(null);
    let ok = 0;
    for (let i = 0; i < SilhouettePaintingScene.SHAPE_COUNT; i++) {
      const path = 'silhouettes/silhouette_' + nf(i, 2) + '.png';
      const img = loadImage(path);
      if (img == null || img.width === 0) {
        println('SilhouettePaintingScene: missing ' + path);
        continue;
      }
      this.sdfs[i] = this.buildSDF(img);
      ok++;
    }
    if (ok < 2) {
      println('SilhouettePaintingScene: need at least 2 shapes, got ' + ok);
      return;
    }
    this.order = new Int32Array(SilhouettePaintingScene.SHAPE_COUNT);
    for (let i = 0; i < SilhouettePaintingScene.SHAPE_COUNT; i++) this.order[i] = i;
    this.shuffleOrder();
    this.outImg = app.createImage(SilhouettePaintingScene.RENDER_RES, SilhouettePaintingScene.RENDER_RES, RGB);
    this.outMask = new Float32Array(SilhouettePaintingScene.RN);
    this.pickNewShot();
    this.loaded = true;
  }

  // ── SDF construction ──────────────────────────────────────────────────────

  buildSDF(src: PImage): Float32Array {
    const s = src.copy();
    s.resize(SilhouettePaintingScene.SDF_W, SilhouettePaintingScene.SDF_H);
    s.filter(BLUR, 1.0);
    s.loadPixels();
    const inside: boolean[] = new Array<boolean>(SilhouettePaintingScene.N).fill(false);
    for (let i = 0; i < SilhouettePaintingScene.N; i++) {
      inside[i] = app.g.brightness(s.pixels[i]) < 128;
    }
    const dOut = this.chamferDT(inside, false);
    const dIn = this.chamferDT(inside, true);
    const sdf: Float32Array = new Float32Array(SilhouettePaintingScene.N);
    for (let i = 0; i < SilhouettePaintingScene.N; i++) sdf[i] = dIn[i] - dOut[i];
    return sdf;
  }

  chamferDT(inside: boolean[], seedInside: boolean): Float32Array {
    const W = SilhouettePaintingScene.SDF_W;
    const H = SilhouettePaintingScene.SDF_H;
    const INF = 1e9;
    const d: Float32Array = new Float32Array(SilhouettePaintingScene.N);
    for (let i = 0; i < SilhouettePaintingScene.N; i++) d[i] = inside[i] === seedInside ? 0 : INF;
    const D1 = 1.0;
    const D2 = 1.4142136;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let v = d[i];
        if (x > 0) v = min(v, d[i - 1] + D1);
        if (y > 0) v = min(v, d[i - W] + D1);
        if (x > 0 && y > 0) v = min(v, d[i - W - 1] + D2);
        if (x < W - 1 && y > 0) v = min(v, d[i - W + 1] + D2);
        d[i] = v;
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        let v = d[i];
        if (x < W - 1) v = min(v, d[i + 1] + D1);
        if (y < H - 1) v = min(v, d[i + W] + D1);
        if (x < W - 1 && y < H - 1) v = min(v, d[i + W + 1] + D2);
        if (x > 0 && y < H - 1) v = min(v, d[i + W - 1] + D2);
        d[i] = v;
      }
    }
    return d;
  }

  shuffleOrder(): void {
    if (this.order == null) return;
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = int(app.random(i + 1));
      const t = this.order[i];
      this.order[i] = this.order[j];
      this.order[j] = t;
    }
    this.cursor = 0;
    this.morphT = 0;
  }

  // ── shot composition ──────────────────────────────────────────────────────
  // Each shape advance picks a fresh shot: transition mode + camera framing.

  pickNewShot(): void {
    // Weighted transition pick - morph dominant, others sprinkle in.
    const r = app.random(1);
    if (r < 0.45) this.trMode = SilhouettePaintingScene.TR_MORPH;
    else if (r < 0.6) this.trMode = SilhouettePaintingScene.TR_CUT;
    else if (r < 0.75) this.trMode = SilhouettePaintingScene.TR_WHIP;
    else if (r < 0.85) this.trMode = SilhouettePaintingScene.TR_IRIS;
    else if (r < 0.93) this.trMode = SilhouettePaintingScene.TR_CURTAIN;
    else this.trMode = SilhouettePaintingScene.TR_FLASH;

    this.trAngle = app.random(TWO_PI);
    this.trCx = app.random(0.25, 0.75);
    this.trCy = app.random(0.25, 0.75);

    // Composition - start frame and Ken-Burns target
    // Off-center allowed via offset fraction of screen
    this.camX = app.random(-0.18, 0.18);
    this.camY = app.random(-0.12, 0.12);
    this.camScale = app.random(0.7, 1.0);
    this.camRot = app.random(-0.15, 0.15);

    this.camTgtX = this.camX + app.random(-0.1, 0.1);
    this.camTgtY = this.camY + app.random(-0.07, 0.07);
    this.camTgtScale = constrain(this.camScale + app.random(-0.1, 0.2), 0.55, 1.1);
    this.camTgtRot = this.camRot + app.random(-0.1, 0.1);

    this.shotProgress = 0;
  }

  // ── render ────────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    if (!this.loaded) {
      pg.background(255);
      pg.fill(0);
      pg.textAlign(CENTER, CENTER);
      pg.textSize(20 * app.uiScale());
      pg.text('Silhouette Painting: missing data/silhouettes/*.png', pg.width / 2.0, pg.height / 2.0);
      return;
    }

    const bass = app.analyzer.bass;
    const isBeat = beatOnce();

    this.morphT += stepAt60(this.baseSpeed + this.bassBoost * constrain(bass, 0, 4) * 0.25);
    this.shotProgress = min(1.0, this.shotProgress + stepAt60(0.004));

    if (isBeat && this.morphT > 0.4) {
      this.advanceShape(bass);
    }
    if (this.morphT >= 1.0) this.advanceShape(bass);

    this.pulseScale = lerp(this.pulseScale, 1.0, ease(0.12));

    // ── build foreground mask via active transition ──
    const sdfA = this.sdfs[this.order[this.cursor]];
    const sdfB = this.sdfs[this.order[(this.cursor + 1) % SilhouettePaintingScene.SHAPE_COUNT]];
    const t = this.smoothstep01(this.morphT);

    let flashInvert = false;
    switch (this.trMode) {
      case SilhouettePaintingScene.TR_MORPH:
        this.maskMorph(sdfA, sdfB, t);
        break;
      case SilhouettePaintingScene.TR_CUT:
        this.maskCut(sdfA, sdfB, t);
        break;
      case SilhouettePaintingScene.TR_WHIP:
        this.maskWhip(sdfA, sdfB, t);
        break;
      case SilhouettePaintingScene.TR_IRIS:
        this.maskIris(sdfA, sdfB, t);
        break;
      case SilhouettePaintingScene.TR_CURTAIN:
        this.maskCurtain(sdfA, sdfB, t);
        break;
      case SilhouettePaintingScene.TR_FLASH:
        this.maskMorph(sdfA, sdfB, t);
        flashInvert = this.morphT < 0.06; // 1-2 frame inversion at transition start
        break;
    }

    // ── mask -> pixels ──
    this.outImg.loadPixels();
    const inv = this.invert !== flashInvert;
    const bgCol = inv ? app.g.color(0) : app.g.color(255);
    const fgCol = inv ? app.g.color(255) : app.g.color(0);
    for (let i = 0; i < SilhouettePaintingScene.RN; i++) {
      this.outImg.pixels[i] = app.g.lerpColor(bgCol, fgCol, this.outMask[i]);
    }
    this.outImg.updatePixels();

    // ── camera & composite ──
    pg.background(inv ? 0 : 255);
    // Ken-Burns lerp toward target across shot duration
    const kb = this.smoothstep01(this.shotProgress);
    const cx = lerp(this.camX, this.camTgtX, kb);
    const cy = lerp(this.camY, this.camTgtY, kb);
    const cs = lerp(this.camScale, this.camTgtScale, kb) * this.pulseScale;
    const cr = lerp(this.camRot, this.camTgtRot, kb);

    const baseSide = min(pg.width, pg.height) * 0.82;
    const side = baseSide * cs;
    const ox = pg.width / 2.0 + cx * pg.width;
    const oy = pg.height / 2.0 + cy * pg.height;

    pg.pushMatrix();
    pg.translate(ox, oy);
    pg.rotate(cr);
    pg.imageMode(CENTER);
    pg.image(this.outImg, 0, 0, side, side);
    pg.popMatrix();

    this.drawHUD(pg, inv);
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  advanceShape(bass: number): void {
    this.cursor = (this.cursor + 1) % SilhouettePaintingScene.SHAPE_COUNT;
    this.morphT = 0;
    this.pulseScale = 1.0 + 0.06 * constrain(bass, 0, 2);
    this.pickNewShot();
  }

  // ── transitions: each writes into outMask[i] (RN entries, 0=bg, 1=fg) ─────
  //
  // SDFs are bilinearly sampled at output resolution so edges stay smooth at
  // any zoom - the curve isn't quantized to the 256² grid anymore.

  // Bilinear sample of SDF at fractional grid coords (sx,sy in [0..SDF_W-1]).
  bilin(sdf: Float32Array, sx: number, sy: number): number {
    if (sx < 0) sx = 0;
    else if (sx > SilhouettePaintingScene.SDF_W - 1.001) sx = SilhouettePaintingScene.SDF_W - 1.001;
    if (sy < 0) sy = 0;
    else if (sy > SilhouettePaintingScene.SDF_H - 1.001) sy = SilhouettePaintingScene.SDF_H - 1.001;
    const x0 = int(sx);
    const y0 = int(sy);
    const tx = sx - x0;
    const ty = sy - y0;
    const i = y0 * SilhouettePaintingScene.SDF_W + x0;
    const v00 = sdf[i];
    const v10 = sdf[i + 1];
    const v01 = sdf[i + SilhouettePaintingScene.SDF_W];
    const v11 = sdf[i + SilhouettePaintingScene.SDF_W + 1];
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * ty;
  }

  // edgeAlpha blends from -edge to +edge. Keep the ramp two output pixels wide.
  static readonly EDGE_SDF = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);

  maskMorph(A: Float32Array, B: Float32Array, t: number): void {
    const step = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);
    for (let oy = 0; oy < SilhouettePaintingScene.RENDER_RES; oy++) {
      const sy = oy * step;
      const row = oy * SilhouettePaintingScene.RENDER_RES;
      for (let ox = 0; ox < SilhouettePaintingScene.RENDER_RES; ox++) {
        const sx = ox * step;
        const va = this.bilin(A, sx, sy);
        const vb = this.bilin(B, sx, sy);
        const v = va + (vb - va) * t;
        this.outMask[row + ox] = this.edgeAlpha(v, SilhouettePaintingScene.EDGE_SDF);
      }
    }
  }

  maskCut(A: Float32Array, B: Float32Array, t: number): void {
    const src = t < 0.5 ? A : B;
    const step = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);
    for (let oy = 0; oy < SilhouettePaintingScene.RENDER_RES; oy++) {
      const sy = oy * step;
      const row = oy * SilhouettePaintingScene.RENDER_RES;
      for (let ox = 0; ox < SilhouettePaintingScene.RENDER_RES; ox++) {
        this.outMask[row + ox] = this.edgeAlpha(this.bilin(src, ox * step, sy), SilhouettePaintingScene.EDGE_SDF);
      }
    }
  }

  // Whip: shift sample coords. A slides out in +dir, B slides in from -dir.
  maskWhip(A: Float32Array, B: Float32Array, t: number): void {
    const dx = cos(this.trAngle) * SilhouettePaintingScene.SDF_W;
    const dy = sin(this.trAngle) * SilhouettePaintingScene.SDF_H;
    const aShiftX = dx * t;
    const aShiftY = dy * t;
    const bShiftX = -dx * (1 - t);
    const bShiftY = -dy * (1 - t);
    const step = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);
    for (let oy = 0; oy < SilhouettePaintingScene.RENDER_RES; oy++) {
      const sy = oy * step;
      const row = oy * SilhouettePaintingScene.RENDER_RES;
      for (let ox = 0; ox < SilhouettePaintingScene.RENDER_RES; ox++) {
        const sx = ox * step;
        const aMask = this.edgeAlpha(this.bilin(A, sx - aShiftX, sy - aShiftY), SilhouettePaintingScene.EDGE_SDF);
        const bMask = this.edgeAlpha(this.bilin(B, sx - bShiftX, sy - bShiftY), SilhouettePaintingScene.EDGE_SDF);
        this.outMask[row + ox] = max(aMask * (1 - t), bMask * t);
      }
    }
  }

  maskIris(A: Float32Array, B: Float32Array, t: number): void {
    const cxp = this.trCx * SilhouettePaintingScene.RENDER_RES;
    const cyp = this.trCy * SilhouettePaintingScene.RENDER_RES;
    const maxR = dist(0, 0, SilhouettePaintingScene.RENDER_RES, SilhouettePaintingScene.RENDER_RES);
    const r = t * maxR;
    const band = SilhouettePaintingScene.RENDER_RES * 0.015;
    const step = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);
    for (let oy = 0; oy < SilhouettePaintingScene.RENDER_RES; oy++) {
      const sy = oy * step;
      const row = oy * SilhouettePaintingScene.RENDER_RES;
      for (let ox = 0; ox < SilhouettePaintingScene.RENDER_RES; ox++) {
        const sx = ox * step;
        const aMask = this.edgeAlpha(this.bilin(A, sx, sy), SilhouettePaintingScene.EDGE_SDF);
        const bMask = this.edgeAlpha(this.bilin(B, sx, sy), SilhouettePaintingScene.EDGE_SDF);
        const d = dist(ox, oy, cxp, cyp);
        const reveal = constrain((r - d) / band, 0, 1);
        this.outMask[row + ox] = aMask * (1 - reveal) + bMask * reveal;
      }
    }
  }

  maskCurtain(A: Float32Array, B: Float32Array, t: number): void {
    const edgeX = t * SilhouettePaintingScene.RENDER_RES;
    const band = SilhouettePaintingScene.RENDER_RES * 0.025;
    const step = (SilhouettePaintingScene.SDF_W - 1) / (SilhouettePaintingScene.RENDER_RES - 1);
    for (let oy = 0; oy < SilhouettePaintingScene.RENDER_RES; oy++) {
      const sy = oy * step;
      const row = oy * SilhouettePaintingScene.RENDER_RES;
      for (let ox = 0; ox < SilhouettePaintingScene.RENDER_RES; ox++) {
        const sx = ox * step;
        const aMask = this.edgeAlpha(this.bilin(A, sx, sy), SilhouettePaintingScene.EDGE_SDF);
        const bMask = this.edgeAlpha(this.bilin(B, sx, sy), SilhouettePaintingScene.EDGE_SDF);
        const reveal = constrain((edgeX - ox) / band, 0, 1);
        this.outMask[row + ox] = aMask * (1 - reveal) + bMask * reveal;
      }
    }
  }

  edgeAlpha(v: number, edge: number): number {
    if (v <= -edge) return 1.0;
    if (v >= edge) return 0.0;
    const x = constrain(0.5 - 0.5 * (v / edge), 0, 1);
    return x * x * (3 - 2 * x);
  }

  smoothstep01(x: number): number {
    x = constrain(x, 0, 1);
    return x * x * (3 - 2 * x);
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  trName(m: number): string {
    switch (m) {
      case SilhouettePaintingScene.TR_MORPH:
        return 'morph';
      case SilhouettePaintingScene.TR_CUT:
        return 'cut';
      case SilhouettePaintingScene.TR_WHIP:
        return 'whip';
      case SilhouettePaintingScene.TR_IRIS:
        return 'iris';
      case SilhouettePaintingScene.TR_CURTAIN:
        return 'curtain';
      case SilhouettePaintingScene.TR_FLASH:
        return 'flash';
    }
    return '?';
  }

  drawHUD(pg: PGraphics, inv: boolean): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const margin = 4 * app.uiScale();
    const panelFill = inv ? app.g.color(255, 140) : app.g.color(0, 140);
    const textCol = inv ? app.g.color(0) : app.g.color(255);
    pg.fill(panelFill);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 280 * app.uiScale(), margin + lh * 4);
    pg.fill(textCol);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Scene: Silhouette Painting', 12, 8 + margin);
    pg.text(
      'shape: ' +
        this.order[this.cursor] +
        '→' +
        this.order[(this.cursor + 1) % SilhouettePaintingScene.SHAPE_COUNT] +
        '  t=' +
        nf(this.morphT, 1, 2) +
        '  tr=' +
        this.trName(this.trMode),
      12,
      8 + margin + lh,
    );
    pg.text('Y invert  X shuffle  A skip  B cycle-tr', 12, 8 + margin + lh * 2);
    pg.text('RT morph speed', 12, 8 + margin + lh * 3);
    pg.popStyle();
  }

  // ── controls ──────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const rtBoost = constrain(c.rt, 0, 1);
    this.baseSpeed = lerp(this.baseSpeed, 0.012 + rtBoost * 0.05, 0.15);

    if (c.aJustPressed) {
      this.advanceShape(0);
    }
    if (c.yJustPressed) this.invert = !this.invert;
    if (c.xJustPressed) this.shuffleOrder();
    if (c.bJustPressed) {
      // cycle transition mode (debug/preview)
      this.trMode = (this.trMode + 1) % SilhouettePaintingScene.TR_COUNT;
      this.morphT = 0;
    }
  }

  onEnter(): void {
    this.morphT = 0;
    this.pulseScale = 1.0;
    this.pickNewShot();
  }
  onExit(): void {}

  handleKey(k: string): void {
    if (k === 'i' || k === 'I') this.invert = !this.invert;
    else if (k === 's' || k === 'S') this.shuffleOrder();
    else if (k === 'n' || k === 'N') this.advanceShape(0);
    else if (k === 't' || k === 'T') {
      this.trMode = (this.trMode + 1) % SilhouettePaintingScene.TR_COUNT;
      this.morphT = 0;
    }
  }

  getCodeLines(): string[] {
    return [
      '=== Silhouette Painting ===',
      '',
      '// 16 silhouettes → SDFs',
      '// transition modes:',
      '//   morph - SDF interp',
      '//   cut - instant swap',
      '//   whip - directional slide',
      '//   iris - radial reveal',
      '//   curtain - horiz sweep',
      '//   flash - invert spike',
      '',
      '// each shot: random framing',
      '// camera Ken-Burns drifts',
      '// across shot duration',
      '',
      '// I invert  S shuffle  N next  T trans',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A Button', 'Skip to next shape'),
      new ControllerLayout('Y Button', 'Invert B/W'),
      new ControllerLayout('X Button', 'Shuffle order'),
      new ControllerLayout('B Button', 'Cycle transition'),
      new ControllerLayout('RT', 'Morph speed'),
    ];
  }
}
