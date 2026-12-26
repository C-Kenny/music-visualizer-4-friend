import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HSB,
  LEFT,
  PGraphics,
  PI,
  QUAD_STRIP,
  RGB,
  RIGHT,
  TOP,
  abs,
  constrain,
  cos,
  int,
  lerp,
  max,
  min,
  nf,
  sin,
  sqrt,
} from '../processing/index';
import { JavaRandom, StringBuilder } from '../processing/java';

/**
 * ChladniPlateScene (scene 46) - Opus 4.7 showcase, skybox mode
 *
 * Chladni 1787 plate physics, wrapped around the camera as a living skybox.
 * Six vibrating plates form a cube; camera sits at the centre and looks
 * outward. Each wall deforms under a superposition of 4 FFT-weighted modes,
 * and thousands of sand grains per face migrate toward nodal lines via
 * gradient descent on u\u00b2 \u2014 same as the real experiment.
 *
 *   u(x,y) = sum_i w_i * ( cos(n_i \u03c0 x) cos(m_i \u03c0 y)
 *                        - cos(m_i \u03c0 x) cos(n_i \u03c0 y) )
 *
 * Walls are oriented so local +Z points outward; the plate deforms outward
 * (away from the viewer) so the inside of the cube stays clear to fly
 * through. Each wall offsets its mode weights by a small phase so the six
 * faces are related but not identical.
 *
 * Controller:
 *   LStick \u2194 / \u2195   Look azimuth / pitch
 *   RStick \u2194        Jitter gain (chaos)
 *   RStick \u2195        Plate amplitude (bulge)
 *   LT / RT           Slow / fast time
 *   A                 Cycle palette (Heat, Ice, Acid, Plasma)
 *   B                 Toggle plate wireframe / filled
 *   X                 Explode grains
 *   Y                 Shuffle mode bank
 *   LB / RB           Fewer / more sand grains (per face)
 */
export class ChladniPlateScene extends IScene {
  // ── Plate geometry ────────────────────────────────────────────────────────
  static readonly GRID = 64; // mesh resolution per side
  static readonly PLATE_SIZE = 6600; // cube edge length
  static readonly HALF = ChladniPlateScene.PLATE_SIZE / 2.0;

  // ── Cube face basis vectors (outward normal, local x-axis, local y-axis) ──
  // +Z, -Z, +X, -X, +Y, -Y - ordered so neighbouring faces share edges nicely.
  static readonly N_FACES = 6;
  readonly FACE_N: Float32Array[] = [
    Float32Array.of(0, 0, 1),
    Float32Array.of(0, 0, -1),
    Float32Array.of(1, 0, 0),
    Float32Array.of(-1, 0, 0),
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, -1, 0),
  ];
  // +Z (front)
  // -Z (back)
  // +X (right)
  // -X (left)
  // +Y (floor, PG y grows downward)
  // -Y (ceiling)
  readonly FACE_X: Float32Array[] = [
    Float32Array.of(1, 0, 0),
    Float32Array.of(-1, 0, 0),
    Float32Array.of(0, 0, -1),
    Float32Array.of(0, 0, 1),
    Float32Array.of(1, 0, 0),
    Float32Array.of(1, 0, 0),
  ];
  readonly FACE_Y: Float32Array[] = [
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, 0, -1),
    Float32Array.of(0, 0, 1),
  ];

  // ── Modes ─────────────────────────────────────────────────────────────────
  readonly ACTIVE_MODES = 4;
  modeN: Int32Array = new Int32Array(this.ACTIVE_MODES);
  modeM: Int32Array = new Int32Array(this.ACTIVE_MODES);
  modeAmp: Float32Array = new Float32Array(this.ACTIVE_MODES);
  modeTgt: Float32Array = new Float32Array(this.ACTIVE_MODES);

  readonly MODE_BANK: Int32Array[] = [
    Int32Array.of(3, 5),
    Int32Array.of(5, 7),
    Int32Array.of(4, 6),
    Int32Array.of(7, 3),
    Int32Array.of(6, 4),
    Int32Array.of(8, 2),
    Int32Array.of(2, 8),
    Int32Array.of(5, 3),
    Int32Array.of(9, 5),
    Int32Array.of(4, 8),
    Int32Array.of(11, 3),
    Int32Array.of(6, 6),
    Int32Array.of(10, 4),
    Int32Array.of(3, 11),
    Int32Array.of(7, 5),
    Int32Array.of(8, 6),
  ];

  // ── Precomputed cosine tables (separable eval) ────────────────────────────
  maxModeIdx = 12;
  cosTable!: Float32Array[]; // cosTable[k][i] = cos(k*pi*i/GRID)
  // Time-modulation cache: cos(u_time*0.5 + phase*(k+1)) depends only on
  // (faceIdx, k), not on grid position. Refreshed once per frame in drawScene.
  // Was being recomputed ~100k times per frame inside uAtGrid's grid loop.
  timeMod: Float32Array[] = Array.from({ length: ChladniPlateScene.N_FACES }, () => new Float32Array(16)); // sized > ACTIVE_MODES

  // ── Sand grains (per-face arrays) ─────────────────────────────────────────
  static readonly MAX_PER_FACE = 900;
  perFaceGrains = 450;
  gX: Float32Array[] = Array.from({ length: ChladniPlateScene.N_FACES }, () => new Float32Array(ChladniPlateScene.MAX_PER_FACE));
  gY: Float32Array[] = Array.from({ length: ChladniPlateScene.N_FACES }, () => new Float32Array(ChladniPlateScene.MAX_PER_FACE));
  gVX: Float32Array[] = Array.from({ length: ChladniPlateScene.N_FACES }, () => new Float32Array(ChladniPlateScene.MAX_PER_FACE));
  gVY: Float32Array[] = Array.from({ length: ChladniPlateScene.N_FACES }, () => new Float32Array(ChladniPlateScene.MAX_PER_FACE));

  // Grains draw thousands of random shoves per drawn frame, so at 144 fps they
  // use far more random numbers per second than at 60. Their own generator
  // keeps that from shifting the shared random() sequence, and the beat's
  // mode pick has its own too, so the plate pattern a beat brings in does not
  // depend on the frame rate.
  readonly GRAIN_SHOVE_SEED = 11;
  readonly MODE_PICK_SEED = 23;
  grainShoveRandom = new JavaRandom(this.GRAIN_SHOVE_SEED);
  modePickRandom = new JavaRandom(this.MODE_PICK_SEED);
  randomShove(): number {
    return this.grainShoveRandom.nextFloat() * 2 - 1;
  } // -1..1

  // ── Audio smoothing ───────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;
  beatCooldown = 0; // counted in 60 fps frames

  // ── Camera (at origin, looking out) ───────────────────────────────────────
  camAzim = 0;
  camPitch = 0;
  targetAzim = 0;
  targetPitch = 0;

  // ── Tuneables ─────────────────────────────────────────────────────────────
  plateAmp = 540;
  targetAmp = 540;
  jitterGain = 1.0;
  targetJit = 1.0;
  timeScale = 1.0;
  targetTime = 1.0;

  // ── State flags ───────────────────────────────────────────────────────────
  paletteIdx = 0;
  readonly paletteNames: string[] = ['Heat', 'Ice', 'Acid', 'Plasma'];
  // 0 = wire, 1 = fill, 2 = both.  Wire default - user likes the mesh view.
  renderMode = 0;
  readonly renderModeNames: string[] = ['wire', 'fill', 'both'];
  u_time = 0;
  explodeFrames = 0; // counted in 60 fps frames

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  constructor() {
    super();
    this.cosTable = Array.from({ length: this.maxModeIdx + 1 }, () => new Float32Array(ChladniPlateScene.GRID + 1));
    for (let i = 0; i < this.ACTIVE_MODES; i++) {
      const p = this.MODE_BANK[i];
      this.modeN[i] = p[0];
      this.modeM[i] = p[1];
      this.modeAmp[i] = 0;
      this.modeTgt[i] = 1.0;
    }
    this.resetGrains();
  }

  onEnter(): void {
    this.u_time = 0;
    this.sBeat = 0;
    this.explodeFrames = 0;
    this.resetGrains();
  }
  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  resetGrains(): void {
    for (let f = 0; f < ChladniPlateScene.N_FACES; f++) {
      for (let i = 0; i < ChladniPlateScene.MAX_PER_FACE; i++) {
        this.gX[f][i] = app.random(1);
        this.gY[f][i] = app.random(1);
        this.gVX[f][i] = 0;
        this.gVY[f][i] = 0;
      }
    }
  }

  // ── Controller ────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(lx) > 0.08) this.targetAzim += lx * 0.06;
    if (abs(ly) > 0.08) this.targetPitch = constrain(this.targetPitch + ly * 0.04, -1.3, 1.3);
    if (abs(rx) > 0.08) this.targetJit = constrain(this.targetJit - rx * 0.05, 0.0, 4.0);
    if (abs(ry) > 0.08) this.targetAmp = constrain(this.targetAmp - ry * 24.0, 120, 1260);

    this.targetTime = 1.0 + (c.rt - c.lt) * 1.8;

    if (c.aJustPressed) this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
    if (c.bJustPressed) this.renderMode = (this.renderMode + 1) % this.renderModeNames.length;
    if (c.xJustPressed) this.explodeFrames = 20;
    if (c.yJustPressed) this.shuffleModes();
    if (c.leftStickClickJustPressed) this.perFaceGrains = max(50, this.perFaceGrains - 75);
    if (c.rightStickClickJustPressed) this.perFaceGrains = min(ChladniPlateScene.MAX_PER_FACE, this.perFaceGrains + 75);
  }

  handleKey(k: string): void {
    switch (k) {
      case 'a':
      case 'A':
        this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
        break;
      case 'w':
      case 'W':
        this.renderMode = (this.renderMode + 1) % this.renderModeNames.length;
        break;
      case 'x':
      case 'X':
        this.explodeFrames = 20;
        break;
      case 'y':
      case 'Y':
        this.shuffleModes();
        break;
      case '-':
        this.perFaceGrains = max(50, this.perFaceGrains - 75);
        break;
      case '=':
      case '+':
        this.perFaceGrains = min(ChladniPlateScene.MAX_PER_FACE, this.perFaceGrains + 75);
        break;
    }
  }

  shuffleModes(): void {
    for (let i = 0; i < this.ACTIVE_MODES; i++) {
      const p = this.MODE_BANK[int(app.random(this.MODE_BANK.length))];
      this.modeN[i] = p[0];
      this.modeM[i] = p[1];
    }
  }

  rotateOneMode(): void {
    let weakest = 0;
    for (let i = 1; i < this.ACTIVE_MODES; i++) {
      if (this.modeAmp[i] < this.modeAmp[weakest]) weakest = i;
    }
    const p = this.MODE_BANK[this.modePickRandom.nextInt(this.MODE_BANK.length)];
    this.modeN[weakest] = p[0];
    this.modeM[weakest] = p[1];
    this.modeAmp[weakest] = 0;
  }

  // ── Draw ──────────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));
    if (beatOnce()) {
      this.sBeat = 1.0;
      if (this.beatCooldown <= 0) {
        this.rotateOneMode();
        this.beatCooldown = 24;
      }
    }
    this.sBeat = lerp(this.sBeat, 0, ease(0.1));
    if (this.beatCooldown > 0) this.beatCooldown -= stepAt60(1);

    this.camAzim = lerp(this.camAzim, this.targetAzim, ease(0.08));
    this.camPitch = lerp(this.camPitch, this.targetPitch, ease(0.08));
    this.plateAmp = lerp(this.plateAmp, this.targetAmp, ease(0.06));
    this.jitterGain = lerp(this.jitterGain, this.targetJit, ease(0.06));
    this.timeScale = lerp(this.timeScale, this.targetTime, ease(0.08));

    const bandE: Float32Array = Float32Array.of(this.sBass, this.sMid, this.sHigh, (this.sBass + this.sMid) * 0.5);
    for (let i = 0; i < this.ACTIVE_MODES; i++) {
      this.modeTgt[i] = 0.2 + bandE[i] * 1.4;
      this.modeAmp[i] = lerp(this.modeAmp[i], this.modeTgt[i], ease(0.08));
    }

    this.u_time += stepAt60(0.012 * this.timeScale + this.sBass * 0.01);
    const envelope = 0.65 + 0.35 * sin(this.u_time * 2.0);

    this.refreshCosineTables();
    this.refreshTimeMod();
    this.updateAllGrains(envelope);

    pg.beginDraw();
    pg.background(4, 4, 10);

    // Camera at origin of world; far clip past \u221a3 * HALF (\u22485715 for a 6600 cube).
    pg.perspective(PI / 3.0, pg.width / pg.height, 10, 14000);

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5, 0);
    pg.rotateX(this.camPitch);
    pg.rotateY(this.camAzim);

    // Inward-facing geometry: disable backface culling so we see inner surface
    // cleanly regardless of vertex winding.
    pg.hint(DISABLE_DEPTH_TEST);

    pg.colorMode(HSB, 360, 100, 100, 100);

    // Walls breathe to the music: amp swells with bass + beat kick.
    const breathAmp = this.plateAmp * (1.0 + this.sBass * 0.85 + this.sBeat * 0.45);

    for (let f = 0; f < ChladniPlateScene.N_FACES; f++) {
      this.drawFace(pg, f, envelope, breathAmp);
      this.drawFaceGrains(pg, f, envelope, breathAmp);
    }

    pg.hint(ENABLE_DEPTH_TEST);
    pg.popMatrix();

    // HUD
    pg.hint(DISABLE_DEPTH_TEST);
    pg.camera();
    pg.perspective();
    pg.colorMode(RGB, 255);
    this.drawHUD(pg);
    pg.hint(ENABLE_DEPTH_TEST);

    pg.endDraw();
  }

  // ── Separable cosine eval ─────────────────────────────────────────────────

  refreshCosineTables(): void {
    const need: boolean[] = new Array<boolean>(this.maxModeIdx + 1).fill(false);
    for (let i = 0; i < this.ACTIVE_MODES; i++) {
      if (this.modeN[i] <= this.maxModeIdx) need[this.modeN[i]] = true;
      if (this.modeM[i] <= this.maxModeIdx) need[this.modeM[i]] = true;
    }
    const invG = PI / ChladniPlateScene.GRID;
    for (let k = 0; k <= this.maxModeIdx; k++) {
      if (!need[k]) continue;
      for (let i = 0; i <= ChladniPlateScene.GRID; i++) {
        this.cosTable[k][i] = cos(k * i * invG);
      }
    }
  }

  // Refresh per-(face, mode) time modulation once per frame. Reduces what
  // used to be ~100k cos() calls per frame inside the grid loop down to
  // N_FACES * ACTIVE_MODES = 24 cos calls. Call from drawScene.
  refreshTimeMod(): void {
    const t = this.u_time * 0.5;
    for (let f = 0; f < ChladniPlateScene.N_FACES; f++) {
      const phase = f * 0.18;
      for (let k = 0; k < this.ACTIVE_MODES; k++) {
        this.timeMod[f][k] = cos(t + phase * (k + 1));
      }
    }
  }

  // Evaluate u at integer grid (i, j) for face f (face supplies a phase).
  uAtGrid(i: number, j: number, faceIdx: number): number {
    const tm = this.timeMod[faceIdx];
    let s = 0;
    for (let k = 0; k < this.ACTIVE_MODES; k++) {
      const n = this.modeN[k];
      const m = this.modeM[k];
      const a = this.cosTable[n][i] * this.cosTable[m][j] - this.cosTable[m][i] * this.cosTable[n][j];
      s += this.modeAmp[k] * tm[k] * a;
    }
    return s;
  }

  // Evaluate u at arbitrary normalised (x, y) in [0, 1] on a given face.
  uAtNorm(x: number, y: number, faceIdx: number): number {
    const px = x * PI;
    const py = y * PI;
    const tm = this.timeMod[faceIdx];
    let s = 0;
    for (let k = 0; k < this.ACTIVE_MODES; k++) {
      const n = this.modeN[k];
      const m = this.modeM[k];
      const a = cos(n * px) * cos(m * py) - cos(m * px) * cos(n * py);
      s += this.modeAmp[k] * tm[k] * a;
    }
    return s;
  }

  // ── Face vertex world coordinates ─────────────────────────────────────────

  // Compute world position of a point on face f at normalised (u,v) ∈ [0,1]
  // with outward deflection `height`.
  faceVertex(out: Float32Array, f: number, u: number, v: number, height: number): void {
    const N = this.FACE_N[f];
    const X = this.FACE_X[f];
    const Y = this.FACE_Y[f];
    const cu = (u - 0.5) * ChladniPlateScene.PLATE_SIZE;
    const cv = (v - 0.5) * ChladniPlateScene.PLATE_SIZE;
    // Pin all four edges so independently vibrating walls meet at the seams.
    const edge = min(min(u, 1 - u), min(v, 1 - v));
    const cn = ChladniPlateScene.HALF + height * constrain(edge * 12, 0, 1);
    out[0] = N[0] * cn + X[0] * cu + Y[0] * cv;
    out[1] = N[1] * cn + X[1] * cu + Y[1] * cv;
    out[2] = N[2] * cn + X[2] * cu + Y[2] * cv;
  }

  vtmp: Float32Array = new Float32Array(3);

  // ── Face mesh ─────────────────────────────────────────────────────────────

  drawFace(pg: PGraphics, faceIdx: number, envelope: number, ampEff: number): void {
    const drawFill = this.renderMode === 1 || this.renderMode === 2;
    const drawWire = this.renderMode === 0 || this.renderMode === 2;
    const invG = 1.0 / ChladniPlateScene.GRID;

    // Fill pass (no stroke, per-vertex palette color).
    if (drawFill) {
      pg.noStroke();
      for (let j = 0; j < ChladniPlateScene.GRID; j++) {
        pg.beginShape(QUAD_STRIP);
        for (let i = 0; i <= ChladniPlateScene.GRID; i++) {
          const u0 = this.uAtGrid(i, j, faceIdx) * envelope;
          const u1 = this.uAtGrid(i, j + 1, faceIdx) * envelope;
          pg.fill(this.paletteColor(u0, 60));
          this.faceVertex(this.vtmp, faceIdx, i * invG, j * invG, u0 * ampEff);
          pg.vertex(this.vtmp[0], this.vtmp[1], this.vtmp[2]);
          pg.fill(this.paletteColor(u1, 60));
          this.faceVertex(this.vtmp, faceIdx, i * invG, (j + 1) * invG, u1 * ampEff);
          pg.vertex(this.vtmp[0], this.vtmp[1], this.vtmp[2]);
        }
        pg.endShape();
      }
    }

    // Wire pass (thin white mesh, slightly lifted so it sits above fill).
    if (drawWire) {
      pg.noFill();
      pg.stroke(200, 30, 95, drawFill ? 70 : 60);
      pg.strokeWeight(1);
      const lift = drawFill ? 4.0 : 0.0;
      for (let j = 0; j < ChladniPlateScene.GRID; j++) {
        pg.beginShape(QUAD_STRIP);
        for (let i = 0; i <= ChladniPlateScene.GRID; i++) {
          const u0 = this.uAtGrid(i, j, faceIdx) * envelope;
          const u1 = this.uAtGrid(i, j + 1, faceIdx) * envelope;
          this.faceVertex(this.vtmp, faceIdx, i * invG, j * invG, u0 * ampEff + lift);
          pg.vertex(this.vtmp[0], this.vtmp[1], this.vtmp[2]);
          this.faceVertex(this.vtmp, faceIdx, i * invG, (j + 1) * invG, u1 * ampEff + lift);
          pg.vertex(this.vtmp[0], this.vtmp[1], this.vtmp[2]);
        }
        pg.endShape();
      }
    }
  }

  // ── Grain simulation ──────────────────────────────────────────────────────

  updateAllGrains(envelope: number): void {
    let kick = 0.0025 * this.jitterGain * (1.0 + this.sBass * 1.2 + this.sBeat * 0.8);
    if (this.explodeFrames > 0) {
      kick *= 25.0;
      this.explodeFrames -= stepAt60(1);
    }
    const drift = 0.0006;
    const damp = decay(0.88);
    const eps = 0.005;
    // Random shoves add up like a random walk: their spread grows with the
    // square root of the number of shoves, so a shorter frame gets a
    // sqrt-sized shove and the grains jitter equally per second.
    const shoveScale = sqrt(stepAt60(1));
    const stepScale = stepAt60(1);

    for (let f = 0; f < ChladniPlateScene.N_FACES; f++) {
      const gx = this.gX[f];
      const gy = this.gY[f];
      const gvx = this.gVX[f];
      const gvy = this.gVY[f];
      for (let i = 0; i < this.perFaceGrains; i++) {
        const u = this.uAtNorm(gx[i], gy[i], f) * envelope;
        const mag = abs(u);

        gvx[i] += this.randomShove() * mag * kick * shoveScale;
        gvy[i] += this.randomShove() * mag * kick * shoveScale;

        const uxp = this.uAtNorm(gx[i] + eps, gy[i], f) * envelope;
        const uxm = this.uAtNorm(gx[i] - eps, gy[i], f) * envelope;
        const uyp = this.uAtNorm(gx[i], gy[i] + eps, f) * envelope;
        const uym = this.uAtNorm(gx[i], gy[i] - eps, f) * envelope;
        const gxg = (uxp * uxp - uxm * uxm) / (2 * eps);
        const gyg = (uyp * uyp - uym * uym) / (2 * eps);
        gvx[i] -= gxg * drift * stepScale;
        gvy[i] -= gyg * drift * stepScale;

        gvx[i] *= damp;
        gvy[i] *= damp;
        gx[i] += gvx[i] * stepScale;
        gy[i] += gvy[i] * stepScale;

        if (gx[i] < 0) {
          gx[i] = -gx[i];
          gvx[i] = -gvx[i] * 0.5;
        }
        if (gx[i] > 1) {
          gx[i] = 2 - gx[i];
          gvx[i] = -gvx[i] * 0.5;
        }
        if (gy[i] < 0) {
          gy[i] = -gy[i];
          gvy[i] = -gvy[i] * 0.5;
        }
        if (gy[i] > 1) {
          gy[i] = 2 - gy[i];
          gvy[i] = -gvy[i] * 0.5;
        }
      }
    }
  }

  drawFaceGrains(pg: PGraphics, faceIdx: number, envelope: number, ampEff: number): void {
    pg.noFill();
    const gx = this.gX[faceIdx];
    const gy = this.gY[faceIdx];
    for (let i = 0; i < this.perFaceGrains; i++) {
      const u = this.uAtNorm(gx[i], gy[i], faceIdx) * envelope;
      const mag = abs(u);
      const t = constrain(mag * 0.8, 0, 1);

      // Outer glow halo (low-alpha soft ring) - lets grains read over colored fill.
      pg.stroke(0, 0, 100, 35);
      pg.strokeWeight(9);
      this.faceVertex(this.vtmp, faceIdx, gx[i], gy[i], u * ampEff + 12.0);
      pg.point(this.vtmp[0], this.vtmp[1], this.vtmp[2]);

      // Inner hot core - pure white near nodal lines, palette tone when agitated.
      pg.stroke(this.grainColor(t));
      pg.strokeWeight(5);
      pg.point(this.vtmp[0], this.vtmp[1], this.vtmp[2]);
    }
  }

  // ── Palettes ──────────────────────────────────────────────────────────────

  paletteColor(u: number, alpha: number): number {
    // Use sqrt for a gentler ramp - keeps high-amplitude bands saturated
    // instead of washing out into pale pink.
    const m = constrain(sqrt(abs(u)) * 1.1, 0, 1);
    switch (this.paletteIdx) {
      // Heat: deep maroon \u2192 blood red \u2192 orange \u2192 hot yellow, always rich.
      case 0:
        return app.g.color(lerp(355, 35, m), lerp(95, 100, m), lerp(18, 100, m), alpha);
      // Ice: midnight violet \u2192 electric cyan \u2192 white-blue.
      case 1:
        return app.g.color(lerp(225, 195, m), lerp(95, 70, m), lerp(22, 100, m), alpha);
      // Acid: forest \u2192 lime \u2192 yellow.
      case 2:
        return app.g.color(lerp(145, 60, m), lerp(100, 100, m), lerp(18, 100, m), alpha);
      // Plasma: indigo \u2192 magenta \u2192 hot pink \u2192 gold.
      default:
        return app.g.color(lerp(275, 45, m), lerp(100, 100, m), lerp(28, 100, m), alpha);
    }
  }

  grainColor(t: number): number {
    // Settled (t=0) = white hot core, agitated (t=1) = saturated palette tone.
    switch (this.paletteIdx) {
      case 0:
        return app.g.color(lerp(30, 8, t), lerp(15, 100, t), 100, 95);
      case 1:
        return app.g.color(lerp(195, 210, t), lerp(15, 100, t), 100, 95);
      case 2:
        return app.g.color(lerp(55, 90, t), lerp(15, 100, t), 100, 95);
      default:
        return app.g.color(lerp(315, 50, t), lerp(15, 100, t), 100, 95);
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  drawHUD(pg: PGraphics): void {
    if (!app.showsHud) return;
    const ts = app.uiScale();
    pg.textFont(app.monoFont);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 200);
    pg.textSize(16 * ts);
    pg.text('Chladni Skybox', 18 * ts, 16 * ts);

    pg.fill(255, 130);
    pg.textSize(11 * ts);
    const modes = new StringBuilder();
    for (let i = 0; i < this.ACTIVE_MODES; i++) {
      if (i > 0) modes.append('  ');
      modes
        .append('(')
        .append(this.modeN[i])
        .append(',')
        .append(this.modeM[i])
        .append(')~')
        .append(nf(this.modeAmp[i], 1, 2));
    }
    pg.text(modes.toString(), 18 * ts, 40 * ts);
    pg.text(
      'palette: ' +
        this.paletteNames[this.paletteIdx] +
        '   render: ' +
        this.renderModeNames[this.renderMode] +
        '   grains/face: ' +
        this.perFaceGrains +
        '   amp: ' +
        nf(this.plateAmp, 1, 0) +
        '   jitter: ' +
        nf(this.jitterGain, 1, 2),
      18 * ts,
      58 * ts,
    );

    pg.fill(255, 80);
    pg.textAlign(RIGHT, TOP);
    pg.text('LStick look  RStick jitter/amp  LT/RT time  A palette  B render  X explode  Y shuffle', pg.width - 18 * ts, 16 * ts);
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Chladni Skybox ===',
      '',
      'u(x,y) = sum w_i *',
      '  ( cos(n_i π x) cos(m_i π y)',
      '  - cos(m_i π x) cos(n_i π y) )',
      '',
      'Six vibrating plates form a cube',
      'around the camera. Each wall runs',
      'its own phase-shifted Chladni sim.',
      '',
      'Sand grains gradient-descend on u²:',
      '  v -= η ∇(u²)   (seek zero)',
      '  v += |u|·ξ        (antinode kick)',
      '',
      'FFT bands weight 4 active modes;',
      'beats rotate the weakest out.',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Look azimuth'),
      new ControllerLayout('LStick ↕', 'Look pitch'),
      new ControllerLayout('RStick ↔', 'Jitter gain'),
      new ControllerLayout('RStick ↕', 'Plate amplitude'),
      new ControllerLayout('LT / RT', 'Slow / fast time'),
      new ControllerLayout('A', 'Cycle palette'),
      new ControllerLayout('B', 'Render mode (wire/fill/both)'),
      new ControllerLayout('X', 'Explode grains'),
      new ControllerLayout('Y', 'Shuffle modes'),
      new ControllerLayout('L/R StickClick', 'Fewer / more grains'),
    ];
  }
}
