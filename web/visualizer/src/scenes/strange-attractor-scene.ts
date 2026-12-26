import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HSB,
  LEFT,
  LINES,
  PGraphics,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  atan2,
  constrain,
  lerp,
  nf,
  sin,
  sqrt,
} from '../processing/index';

/**
 * StrangeAttractorScene (scene 47) - Opus 4.7 showcase v2
 *
 * 25,000 particles live inside a 3D vector field defined by one of six
 * classical strange attractors from dynamical systems theory:
 *
 *   Lorenz      dx = \u03c3(y\u2212x)
 *               dy = x(\u03c1\u2212z)\u2212y
 *               dz = xy\u2212\u03b2z                    (butterfly, 1963)
 *
 *   Aizawa      dx = (z\u2212b)x \u2212 dy
 *               dy = dx + (z\u2212b)y
 *               dz = c + az \u2212 z\u00b3/3 \u2212 (x\u00b2+y\u00b2)(1+ez) + fzx\u00b3
 *                                                 (double-torus halo)
 *
 *   Thomas      dx = sin(y) \u2212 bx
 *               dy = sin(z) \u2212 by
 *               dz = sin(x) \u2212 bz             (cyclically symmetric)
 *
 *   Halvorsen   dx = \u2212ax \u2212 4y \u2212 4z \u2212 y\u00b2
 *               dy = \u2212ay \u2212 4z \u2212 4x \u2212 z\u00b2
 *               dz = \u2212az \u2212 4x \u2212 4y \u2212 x\u00b2    (spiral braid)
 *
 *   R\u00f6ssler     dx = \u2212y \u2212 z
 *               dy = x + ay
 *               dz = b + z(x\u2212c)                  (taffy-pull)
 *
 *   Chen        dx = a(y\u2212x)
 *               dy = (c\u2212a)x \u2212 xz + cy
 *               dz = xy \u2212 bz                     (two-wing)
 *
 * The active system is crossfaded into the next on beat onsets, so the
 * vector field morphs continuously \u2014 particles are gracefully pushed from
 * one topology to another instead of teleporting. FFT bands live-modulate
 * a signature parameter per attractor so the shape breathes with the music.
 *
 * Rendering: each particle draws a short streak (current position \u2192 position
 * plus velocity) in a single batched LINES shape, additive blend for glow.
 * Colour maps from speed, depth, angle, or per-particle phase.
 *
 * Controller:
 *   RStick \u2194   Look (azimuth)
 *   RStick \u2195   Look (pitch, up \u2192 look up)
 *   LStick \u2195   Zoom
 *   LStick \u2194   Param bias (warps the signature parameter)
 *   LT / RT    Slow / fast integration
 *   A          Cycle colour mode (Speed / Depth / Angle / Phase)
 *   B          Cycle attractor manually
 *   X          Re-scatter particles
 *   Y          Toggle auto-orbit
 */
export class StrangeAttractorScene extends IScene {
  // ── Particle cloud ────────────────────────────────────────────────────────
  static readonly N = 25000; // array capacity (max particles)
  // Particles actually simulated/drawn each frame. Defaults to N (no
  // behavior change) - a future perf/venue-conditions knob can lower this
  // without touching array allocation, since the O(N) centroid+integrate
  // passes are this scene's real cost driver.
  activeN = StrangeAttractorScene.N;
  px: Float32Array = new Float32Array(StrangeAttractorScene.N);
  py: Float32Array = new Float32Array(StrangeAttractorScene.N);
  pz: Float32Array = new Float32Array(StrangeAttractorScene.N);
  dx: Float32Array = new Float32Array(StrangeAttractorScene.N);
  dy: Float32Array = new Float32Array(StrangeAttractorScene.N);
  dz: Float32Array = new Float32Array(StrangeAttractorScene.N);
  phase: Float32Array = new Float32Array(StrangeAttractorScene.N); // static per-particle hue seed

  setActiveN(n: number): void {
    this.activeN = constrain(n, 1000, StrangeAttractorScene.N);
  }

  // ── Attractor systems ─────────────────────────────────────────────────────
  static readonly N_SYS = 6;
  static readonly LORENZ = 0;
  static readonly AIZAWA = 1;
  static readonly THOMAS = 2;
  static readonly HALVORSEN = 3;
  static readonly ROSSLER = 4;
  static readonly CHEN = 5;
  readonly SYS_NAMES: string[] = ['Lorenz', 'Aizawa', 'Thomas', 'Halvorsen', 'Rossler', 'Chen'];
  // Per-system timestep and world-space scale so each attractor fills space nicely.
  readonly SYS_DT: Float32Array = Float32Array.of(0.0045, 0.007, 0.012, 0.0055, 0.022, 0.0025);
  readonly SYS_SCALE: Float32Array = Float32Array.of(18.0, 220.0, 55.0, 38.0, 38.0, 14.0);

  activeIdx = 0;
  nextIdx = -1;
  morphT = 0; // 0 = all active, 1 = all next

  // ── Audio smoothing ───────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;
  beatCooldown = 0; // in 60 fps frames, counted down by elapsed time

  // ── Camera ────────────────────────────────────────────────────────────────
  camAzim = 0.4;
  camPitch = 0.25;
  targetAzim = 0.4;
  targetPitch = 0.25;
  camDist = 1200;
  targetDist = 1200;
  // Smoothed centroid of the particle cloud - used to keep the attractor
  // centred on screen since several systems (Chen, Aizawa, Lorenz) orbit
  // around a non-zero point in world space and would otherwise drift off
  // to the side under autoOrbit.
  centerX = 0;
  centerY = 0;
  centerZ = 0;
  orbitPhase = 0;
  autoOrbit = true;

  // ── Tuneables ─────────────────────────────────────────────────────────────
  paramBias = 0;
  targetBias = 0;
  timeScale = 1.0;
  targetTime = 1.0;
  streakLen = 28.0; // base streak length multiplier

  colorMode = 0; // 0 speed, 1 depth, 2 angle, 3 phase
  readonly COLOR_MODES: string[] = ['Speed', 'Depth', 'Angle', 'Phase'];
  explodeFrames = 0; // in 60 fps frames, counted down by elapsed time

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  constructor() {
    super();
    this.scatter();
  }

  onEnter(): void {
    this.scatter();
    this.sBeat = 0;
    this.orbitPhase = 0;
    this.nextIdx = -1;
    this.morphT = 0;
    this.explodeFrames = 0;
    this.targetAzim = this.camAzim;
    this.targetPitch = this.camPitch;
    this.targetDist = this.camDist;
  }
  onExit(): void {}

  scatter(): void {
    const s = this.SYS_SCALE[this.activeIdx];
    for (let i = 0; i < this.activeN; i++) {
      // Seed in a small cloud near origin, in the natural scale of the active
      // system. Chaos spreads them out within the first second.
      this.px[i] = (app.random(1) - 0.5) * s * 0.5;
      this.py[i] = (app.random(1) - 0.5) * s * 0.5;
      this.pz[i] = (app.random(1) - 0.5) * s * 0.5 + s * 0.4; // small bias off origin
      this.dx[i] = this.dy[i] = this.dz[i] = 0;
      this.phase[i] = app.random(1);
    }
  }

  // ── Controller ────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);

    // RStick = look around. Push UP = look UP (non-inverted).
    if (abs(rx) > 0.08) {
      this.targetAzim += rx * 0.06;
      this.autoOrbit = false;
    }
    if (abs(ry) > 0.08) {
      this.targetPitch = constrain(this.targetPitch - ry * 0.05, -1.45, 1.45);
      this.autoOrbit = false;
    }

    // LStick Y = zoom; LStick X = param bias
    if (abs(ly) > 0.08) this.targetDist = constrain(this.targetDist + ly * 40, 400, 5000);
    if (abs(lx) > 0.08) this.targetBias = constrain(this.targetBias + lx * 0.02, -1.5, 1.5);

    this.targetTime = 1.0 + (c.rt - c.lt) * 2.2;

    if (c.aJustPressed) this.colorMode = (this.colorMode + 1) % this.COLOR_MODES.length;
    if (c.bJustPressed) this.startMorph((this.activeIdx + 1) % StrangeAttractorScene.N_SYS);
    if (c.xJustPressed) this.explodeFrames = 18;
    if (c.yJustPressed) this.autoOrbit = !this.autoOrbit;
  }

  handleKey(k: string): void {
    switch (k) {
      case 'a':
      case 'A':
        this.colorMode = (this.colorMode + 1) % this.COLOR_MODES.length;
        break;
      case 'b':
      case 'B':
        this.startMorph((this.activeIdx + 1) % StrangeAttractorScene.N_SYS);
        break;
      case 'x':
      case 'X':
        this.explodeFrames = 18;
        break;
      case 'y':
      case 'Y':
        this.autoOrbit = !this.autoOrbit;
        break;
      case 'r':
      case 'R':
        this.scatter();
        break;
    } // already morphing
  }

  startMorph(target: number): void {
    if (this.nextIdx >= 0 || target === this.activeIdx) return;
    this.nextIdx = target;
    this.morphT = 0;
  }

  // ── Attractor equations ───────────────────────────────────────────────────
  // Write dt*f(x,y,z) into out[]. The caller adds this delta to the position.
  // Inline pointer-free form for speed; 25k particles * 6 attractors in hot loop.

  stepSystem(
    sys: number,
    x: number,
    y: number,
    z: number,
    dt: number,
    bias: number,
    bassM: number,
    midM: number,
    highM: number,
    out: Float32Array,
  ): void {
    let vx = 0;
    let vy = 0;
    let vz = 0;
    switch (sys) {
      case StrangeAttractorScene.LORENZ: {
        // FFT modulates sigma with bass; rho with bias+mid.
        const sigma = 10.0 + bassM * 6.0;
        const rho = 28.0 + midM * 18.0 + bias * 10.0;
        const beta = 8.0 / 3.0 + highM * 0.6;
        vx = sigma * (y - x);
        vy = x * (rho - z) - y;
        vz = x * y - beta * z;
        break;
      }
      case StrangeAttractorScene.AIZAWA: {
        const a = 0.95 + bassM * 0.3;
        const b = 0.7 + bias * 0.2;
        const c = 0.6 + midM * 0.2;
        const d = 3.5 + highM * 0.6;
        const e = 0.25;
        const f = 0.1;
        const zb = z - b;
        vx = zb * x - d * y;
        vy = d * x + zb * y;
        vz = c + a * z - (z * z * z) / 3.0 - (x * x + y * y) * (1.0 + e * z) + f * z * x * x * x;
        break;
      }
      case StrangeAttractorScene.THOMAS: {
        let bp = 0.208 + bias * 0.12 - bassM * 0.06;
        if (bp < 0.02) bp = 0.02;
        vx = sin(y) - bp * x;
        vy = sin(z) - bp * y;
        vz = sin(x) - bp * z;
        break;
      }
      case StrangeAttractorScene.HALVORSEN: {
        const a = 1.4 + bias * 0.3 + midM * 0.4;
        vx = -a * x - 4.0 * y - 4.0 * z - y * y;
        vy = -a * y - 4.0 * z - 4.0 * x - z * z;
        vz = -a * z - 4.0 * x - 4.0 * y - x * x;
        break;
      }
      case StrangeAttractorScene.ROSSLER: {
        const a = 0.2 + bassM * 0.1;
        const b = 0.2;
        const c = 5.7 + bias * 1.5 + midM * 1.0;
        vx = -y - z;
        vy = x + a * y;
        vz = b + z * (x - c);
        break;
      }
      default: {
        // CHEN
        const a = 35.0 + bassM * 6.0;
        const b = 3.0 + bias * 1.0;
        const cc = 28.0 + midM * 6.0;
        vx = a * (y - x);
        vy = (cc - a) * x - x * z + cc * y;
        vz = x * y - b * z;
        break;
      }
    }
    out[0] = vx * dt;
    out[1] = vy * dt;
    out[2] = vz * dt;
  }

  // ── Draw ──────────────────────────────────────────────────────────────────

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // Audio
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));
    if (app.audio.beat.isOnset() && newTick()) {
      this.sBeat = 1.0;
      if (this.beatCooldown <= 0 && this.nextIdx < 0) {
        // Rotate to next attractor on beat (with a cooldown so we don't
        // flap between systems on every snare hit).
        this.startMorph((this.activeIdx + 1) % StrangeAttractorScene.N_SYS);
        this.beatCooldown = 180;
      }
    }
    this.sBeat = lerp(this.sBeat, 0, ease(0.08));
    if (this.beatCooldown > 0) this.beatCooldown -= stepAt60(1);

    // Smooth inputs
    this.paramBias = lerp(this.paramBias, this.targetBias, ease(0.06));
    this.timeScale = lerp(this.timeScale, this.targetTime, ease(0.08));
    this.camAzim = lerp(this.camAzim, this.targetAzim, ease(0.08));
    this.camPitch = lerp(this.camPitch, this.targetPitch, ease(0.08));
    this.camDist = lerp(this.camDist, this.targetDist, ease(0.06));

    // Auto orbit nudges targetAzim slowly
    if (this.autoOrbit) {
      this.orbitPhase += stepAt60(0.0025);
      this.targetAzim = this.orbitPhase;
    }

    // Advance morph between attractors
    if (this.nextIdx >= 0) {
      this.morphT += stepAt60(0.006 * this.timeScale);
      if (this.morphT >= 1.0) {
        this.activeIdx = this.nextIdx;
        this.nextIdx = -1;
        this.morphT = 0;
      }
    }

    // Step particles
    this.stepParticles();

    // Render
    pg.beginDraw();
    pg.background(3, 3, 8);

    // Track particle-cloud centroid so we render around the cloud's actual
    // center, not the world origin. Sampled across active particles each
    // frame, lerp-smoothed so it doesn't jitter during morph transitions.
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let i = 0; i < this.activeN; i++) {
      sx += this.px[i];
      sy += this.py[i];
      sz += this.pz[i];
    }
    const meanX = sx / this.activeN;
    const meanY = sy / this.activeN;
    const meanZ = sz / this.activeN;
    const centerEase = ease(0.06);
    this.centerX = lerp(this.centerX, meanX, centerEase);
    this.centerY = lerp(this.centerY, meanY, centerEase);
    this.centerZ = lerp(this.centerZ, meanZ, centerEase);

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5, -this.camDist);
    pg.rotateX(this.camPitch);
    pg.rotateY(this.camAzim);
    pg.translate(-this.centerX, -this.centerY, -this.centerZ);

    pg.colorMode(HSB, 360, 100, 100, 100);
    pg.blendMode(ADD);
    pg.strokeWeight(1.25 + this.sBass * 1.2 + this.sBeat * 0.6);

    this.drawParticles(pg);

    pg.blendMode(BLEND);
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

  // ── Simulation ────────────────────────────────────────────────────────────

  deltaA: Float32Array = new Float32Array(3);
  deltaB: Float32Array = new Float32Array(3);

  stepParticles(): void {
    const bias = this.paramBias;
    const bassM = this.sBass;
    const midM = this.sMid;
    const highM = this.sHigh;
    const scaleA = this.SYS_SCALE[this.activeIdx];
    const dtA = this.SYS_DT[this.activeIdx] * this.timeScale * (1.0 + this.sBass * 0.4);
    const scaleB = this.nextIdx >= 0 ? this.SYS_SCALE[this.nextIdx] : scaleA;
    const dtB = this.nextIdx >= 0 ? this.SYS_DT[this.nextIdx] * this.timeScale * (1.0 + this.sBass * 0.4) : dtA;
    const w = this.morphT; // blend weight for "next" during morph
    const sysA = this.activeIdx;
    const sysB = this.nextIdx >= 0 ? this.nextIdx : this.activeIdx;
    const kick = this.explodeFrames > 0 ? 40.0 : 0;
    if (this.explodeFrames > 0) this.explodeFrames -= stepAt60(1);
    // Deltas below are "per 60 fps frame" (they also set the streak length);
    // positions move by this frame's share of them.
    const framesThisDraw = stepAt60(1);

    // Integrate each particle in attractor-local coordinates. We divide
    // by the system scale going in and multiply on render, so particles
    // stay in numerically stable ranges.
    for (let i = 0; i < this.activeN; i++) {
      // Convert world pos back to system-local.
      const xA = this.px[i] / scaleA;
      const yA = this.py[i] / scaleA;
      const zA = this.pz[i] / scaleA;

      this.stepSystem(sysA, xA, yA, zA, dtA, bias, bassM, midM, highM, this.deltaA);
      let dxW: number;
      let dyW: number;
      let dzW: number;
      if (this.nextIdx >= 0) {
        // Compute the next system on the same world coord (in its native scale).
        const xB = this.px[i] / scaleB;
        const yB = this.py[i] / scaleB;
        const zB = this.pz[i] / scaleB;
        this.stepSystem(sysB, xB, yB, zB, dtB, bias, bassM, midM, highM, this.deltaB);
        // Blend deltas in world space (already multiplied by local dt;
        // rescale each to world units).
        const aw = 1.0 - w;
        dxW = this.deltaA[0] * scaleA * aw + this.deltaB[0] * scaleB * w;
        dyW = this.deltaA[1] * scaleA * aw + this.deltaB[1] * scaleB * w;
        dzW = this.deltaA[2] * scaleA * aw + this.deltaB[2] * scaleB * w;
      } else {
        dxW = this.deltaA[0] * scaleA;
        dyW = this.deltaA[1] * scaleA;
        dzW = this.deltaA[2] * scaleA;
      }

      // Explode kick - shove particles outward radially.
      if (kick > 0) {
        const rr = sqrt(this.px[i] * this.px[i] + this.py[i] * this.py[i] + this.pz[i] * this.pz[i]) + 1e-3;
        dxW += (kick * this.px[i]) / rr;
        dyW += (kick * this.py[i]) / rr;
        dzW += (kick * this.pz[i]) / rr;
      }

      // Velocity clamp - chaotic systems can spike briefly; cap so a frame
      // doesn't throw a particle halfway to the moon.
      const maxStep = 60.0;
      if (dxW > maxStep) dxW = maxStep;
      else if (dxW < -maxStep) dxW = -maxStep;
      if (dyW > maxStep) dyW = maxStep;
      else if (dyW < -maxStep) dyW = -maxStep;
      if (dzW > maxStep) dzW = maxStep;
      else if (dzW < -maxStep) dzW = -maxStep;

      this.dx[i] = dxW;
      this.dy[i] = dyW;
      this.dz[i] = dzW;
      this.px[i] += dxW * framesThisDraw;
      this.py[i] += dyW * framesThisDraw;
      this.pz[i] += dzW * framesThisDraw;

      // Bounding sphere: respawn particles that flee too far.
      const r2 = this.px[i] * this.px[i] + this.py[i] * this.py[i] + this.pz[i] * this.pz[i];
      const maxR = 1600;
      if (r2 > maxR * maxR) {
        const sn = lerp(scaleA, scaleB, w);
        this.px[i] = (app.random(1) - 0.5) * sn * 0.5;
        this.py[i] = (app.random(1) - 0.5) * sn * 0.5;
        this.pz[i] = (app.random(1) - 0.5) * sn * 0.5 + sn * 0.3;
        this.dx[i] = this.dy[i] = this.dz[i] = 0;
      }
    }
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  drawParticles(pg: PGraphics): void {
    const k = this.streakLen;
    const beatBoost = 1.0 + this.sBeat * 0.8;
    // One batched LINES shape; per-vertex stroke via pg.stroke() inside
    // beginShape is honoured in P3D.
    pg.noFill();
    pg.beginShape(LINES);
    for (let i = 0; i < this.activeN; i++) {
      const vx = this.dx[i];
      const vy = this.dy[i];
      const vz = this.dz[i];
      const spd = sqrt(vx * vx + vy * vy + vz * vz);
      let hue: number;
      let sat: number;
      let bri: number;
      let alp: number;
      switch (this.colorMode) {
        case 0: {
          // Speed → hue ramp
          const t = constrain(spd * 0.025, 0, 1);
          hue = (200 + t * 180) % 360;
          sat = 95;
          bri = 50 + t * 50;
          alp = 65 + t * 30;
          break;
        }
        case 1: {
          // Depth → hue
          const t = constrain((this.pz[i] + 600) / 1200.0, 0, 1);
          hue = (40 + t * 300) % 360;
          sat = 90;
          bri = 65 + t * 30;
          alp = 70;
          break;
        }
        case 2: {
          // Angle around Y axis
          const t = atan2(this.pz[i], this.px[i]) / TWO_PI + 0.5;
          hue = (t * 360 + this.sBeat * 60) % 360;
          sat = 95;
          bri = 70 + this.sBass * 20;
          alp = 75;
          break;
        }
        default: {
          // Phase - static per-particle hue cycling with time
          hue = (this.phase[i] * 360 + animationFrames() * 0.6) % 360;
          sat = 90;
          bri = 70 + this.sHigh * 25;
          alp = 70;
          break;
        }
      }
      alp *= beatBoost;
      if (alp > 100) alp = 100;
      const cStart = app.g.color(hue, sat, bri * 0.55, alp * 0.45);
      const cEnd = app.g.color(hue, sat, bri, alp);
      pg.stroke(cStart);
      pg.vertex(this.px[i] - vx * k, this.py[i] - vy * k, this.pz[i] - vz * k);
      pg.stroke(cEnd);
      pg.vertex(this.px[i], this.py[i], this.pz[i]);
    }
    pg.endShape();
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  drawHUD(pg: PGraphics): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const ts = app.uiScale();
    pg.textFont(app.monoFont);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 220);
    pg.textSize(17 * ts);
    let sysLabel = this.SYS_NAMES[this.activeIdx];
    if (this.nextIdx >= 0) sysLabel += ' → ' + this.SYS_NAMES[this.nextIdx] + '  (' + nf(this.morphT, 1, 2) + ')';
    pg.text('Strange Attractor: ' + sysLabel, 18 * ts, 16 * ts);

    pg.fill(255, 140);
    pg.textSize(11 * ts);
    pg.text(
      'color: ' +
        this.COLOR_MODES[this.colorMode] +
        '   bias: ' +
        nf(this.paramBias, 1, 2) +
        '   dt×: ' +
        nf(this.timeScale, 1, 2) +
        '   orbit: ' +
        (this.autoOrbit ? 'auto' : 'manual'),
      18 * ts,
      44 * ts,
    );

    pg.fill(255, 80);
    pg.textAlign(RIGHT, TOP);
    pg.text('RStick look  LStick zoom/bias  LT/RT time  A color  B next system  X explode  Y orbit', pg.width - 18 * ts, 16 * ts);
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    const lines: string[] = [
      '=== Strange Attractor ===',
      '',
      'Active: ' + this.SYS_NAMES[this.activeIdx],
      '',
      'Each particle integrates a 3D ODE',
      '  dx/dt = f(x, y, z; θ)',
      '',
      "with the active system's vector field.",
      'Morph between systems on beat by',
      'blending deltas in world coords:',
      '  Δ = (1-t)Δ_old + tΔ_new',
      '',
      'FFT live-modulates signature params:',
      '  bass → σ / a',
      '  mid  → ρ / c',
      '  high → β / d',
      '',
      'Colour maps from speed / depth /',
      "angle / phase - 'A' cycles them.",
    ];
    return lines;
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('RStick ↔', 'Camera azimuth'),
      new ControllerLayout('RStick ↕', 'Camera pitch'),
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('LStick ↔', 'Param bias'),
      new ControllerLayout('LT / RT', 'Slow / fast'),
      new ControllerLayout('A', 'Cycle colour'),
      new ControllerLayout('B', 'Next attractor'),
      new ControllerLayout('X', 'Explode particles'),
      new ControllerLayout('Y', 'Toggle auto-orbit'),
    ];
  }
}
