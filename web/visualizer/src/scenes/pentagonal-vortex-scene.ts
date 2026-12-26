import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { sceneBuffers } from '../core/scene-buffer-pool';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  BLEND,
  BOTTOM,
  CLOSE,
  HALF_PI,
  HSB,
  LEFT,
  P3D,
  PGraphics,
  PI,
  PShader,
  RGB,
  RIGHT,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  loadShader,
  max,
  min,
  nf,
  sin,
} from '../processing/index';

/**
 * PentagonalVortexScene (scene 43) - v3
 *
 * Two modes (B to toggle), 3D is the default:
 *
 *   3D TUNNEL - camera sits INSIDE the vortex, looking forward.
 *   Pentagons scroll toward the viewer and wrap for an infinite loop.
 *   RStick spins the tunnel around you; tilt to look off-axis.
 *   LT/RT throttle the scroll speed. Beat lurches the camera forward.
 *   Bass breathes the ring size; mid spins the helix; high adds layers.
 *
 *   2D TOP-DOWN - phi-scaled nested polygons, beat shockwave, waveform ring.
 *
 * Controller (3D):
 *   LStick ↕ - zoom (move camera forward / back in tunnel)
 *   RStick ↔ - orbit: spin the tunnel around camera (twist)
 *   RStick ↕ - tilt: look up / down off the tunnel axis
 *   LT (hold) - slow crawl
 *   RT (hold) - warp speed
 *   A - cycle colour (Rainbow → Fire → Ice → Deep Space)
 *   B - switch to 2D top-down mode
 *   X - beat burst (speed lurch + camera shake)
 *   LB / RB - n-fold symmetry 5 → 6 → 7 → 8
 *
 * Controller (2D):
 *   LStick ↕ - zoom
 *   LT / RT - phi exponent (spiral tightness)
 *   A - colour mode
 *   B - switch to 3D
 *   X - beat burst
 *   LB / RB - symmetry
 */
export class PentagonalVortexScene extends IScene {
  // ── Off-screen 3D buffer ───────────────────────────────────────────────────
  buf!: PGraphics;

  // ── Audio ─────────────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // ── Mode ──────────────────────────────────────────────────────────────────
  mode3D = true; // default: inside the tunnel

  // ── 3D tunnel state ────────────────────────────────────────────────────────
  // Camera is at (0, 0, camZ) looking toward +Z (into the tunnel).
  // tunnelOffset shifts all pentagon z-positions so they scroll toward camera.
  tunnelOffset = 0;
  tunnelSpeed = 8; // current scroll speed (units per 60 fps frame)
  targetSpeed = 8; // user-chosen target speed
  hueOffset = 0; // cumulative hue shift - advances on each beat

  camZ = -380; // eye z position  (negative = behind z=0 plane)
  targetCamZ = -380;

  camAzim = 0; // world spin around Z - RStick X, accumulates
  camElev = 0; // world tilt around X - RStick Y, clamped
  globalRot = 0; // overall helix twist accumulated per frame

  // Tunnel geometry
  static readonly N_TUNNEL = 42; // number of pentagon rings
  static readonly ZSTEP = 36.0; // z spacing between rings
  static readonly TOTAL_Z = PentagonalVortexScene.N_TUNNEL * PentagonalVortexScene.ZSTEP; // = 1512 - wrap length

  // ── 2D state ──────────────────────────────────────────────────────────────
  rotation = 0;
  rotSpeed = 0.005;
  targetRot = 0.005;
  targetScale = 1.0;
  userScale = 1.0;
  phiExp = 0.38;
  targetPhiExp = 0.38;
  wavePhase = 2.0;
  waveAlpha = 0.0;

  static readonly PHI = 1.6180339887;
  static readonly WAVE_SPD = 0.02;
  static readonly MAX_LAYERS = 34;

  // ── Symmetry + colour ─────────────────────────────────────────────────────
  prism!: PShader;
  dispersion = new SceneParam('dispersion', 'Prism Strength', 0, 2, 1);
  prismParams: SceneParam[] = [this.dispersion];
  getParams(): SceneParam[] {
    return this.prismParams;
  }

  drawPrism(pg: PGraphics): void {
    if (this.dispersion.value <= 0) return;
    if (this.prism == null) this.prism = loadShader('shaders/vortex_prism.glsl');
    if (this.prism == null) return;
    this.prism.set('spread', this.dispersion.value * (0.002 + 0.006 * this.sBeat));
    pg.filter(this.prism);
  }

  symmetry = 5;
  colorMode = 0;

  // ── IScene lifecycle ───────────────────────────────────────────────────────
  onEnter(): void {
    // Borrowed from the shared pool, not made per visit (see SceneBufferPool).
    this.buf = sceneBuffers.borrow(this, this.buf, app.sceneBuffer.width, app.sceneBuffer.height, P3D, 4);
    this.tunnelOffset = 0;
    this.hueOffset = 0;
    this.rotation = 0;
    this.wavePhase = 2.0;
    this.waveAlpha = 0;
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  onExit(): void {
    sceneBuffers.release(this.buf);
    this.buf = null;
  }

  // ── Controller ────────────────────────────────────────────────────────────
  applyController(c: Controller): void {
    if (c.aJustPressed) this.colorMode = (this.colorMode + 1) % 4;
    if (c.bJustPressed) this.mode3D = !this.mode3D;
    if (c.xJustPressed) this.fireBurst();

    // Symmetry cycling (both modes)
    const symOpts: Int32Array = Int32Array.of(5, 6, 7, 8);
    if (c.lbJustPressed) {
      for (let i = 0; i < symOpts.length; i++)
        if (symOpts[i] === this.symmetry) {
          this.symmetry = symOpts[(i - 1 + symOpts.length) % symOpts.length];
          break;
        }
    }
    if (c.rbJustPressed) {
      for (let i = 0; i < symOpts.length; i++)
        if (symOpts[i] === this.symmetry) {
          this.symmetry = symOpts[(i + 1) % symOpts.length];
          break;
        }
    }

    if (this.mode3D) {
      // LStick Y: zoom (move camera forward / back)
      const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
      if (abs(ly) > 0.08) this.targetCamZ = constrain(this.targetCamZ + ly * 10, -900, -40);

      // RStick: twist (X) + tilt (Y)
      const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
      const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
      if (abs(rx) > 0.08) this.camAzim += rx * 0.04;
      if (abs(ry) > 0.08) this.camElev = constrain(this.camElev + ry * 0.028, -1.3, 1.3);

      // LT/RT: speed
      if (c.lt > 0.15) this.targetSpeed = lerp(this.targetSpeed, 0.4, 0.08);
      if (c.rt > 0.15) this.targetSpeed = lerp(this.targetSpeed, 90, 0.08);
    } else {
      // 2D: LStick zoom, LT/RT phi exponent
      const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
      if (abs(ly) > 0.08) this.targetScale = constrain(this.targetScale - ly * 0.02, 0.3, 2.2);
      if (c.lt > 0.15) this.targetPhiExp = constrain(this.targetPhiExp - 0.001, 0.1, 0.85);
      if (c.rt > 0.15) this.targetPhiExp = constrain(this.targetPhiExp + 0.001, 0.1, 0.85);
    }
  }

  handleKey(k: string): void {
    switch (k) {
      case 'c':
      case 'C':
        this.colorMode = (this.colorMode + 1) % 4;
        break;
      case '3':
        this.mode3D = !this.mode3D;
        break;
      case ' ':
        this.fireBurst();
        break;
      case '[':
        this.symmetry = this.symmetry > 5 ? this.symmetry - 1 : 8;
        break;
      case ']':
        this.symmetry = this.symmetry < 8 ? this.symmetry + 1 : 5;
        break;
      case '-':
        if (!this.mode3D) this.targetPhiExp = constrain(this.targetPhiExp - 0.02, 0.1, 0.85);
        break;
      case '=':
        if (!this.mode3D) this.targetPhiExp = constrain(this.targetPhiExp + 0.02, 0.1, 0.85);
        break;
    }
  }

  handleMouseWheel(delta: number): void {
    if (this.mode3D) this.targetCamZ = constrain(this.targetCamZ + delta * 30, -900, -40);
    else this.targetScale = constrain(this.targetScale - delta * 0.07, 0.3, 2.2);
  }

  fireBurst(): void {
    // Beat → advance hue palette (no speed change - speed is always smooth)
    this.hueOffset += 55 + this.sBass * 35;
    this.wavePhase = 0.0;
    this.waveAlpha = 1.0;
    this.sBeat = 1.0;
  }

  // ── Draw dispatcher ───────────────────────────────────────────────────────
  drawScene(pg: PGraphics): void {
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.08));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.08));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.08));

    if (app.audio.beat.isOnset() && newTick()) this.fireBurst();
    this.sBeat = lerp(this.sBeat, 0, ease(0.07));
    this.wavePhase += stepAt60(PentagonalVortexScene.WAVE_SPD);
    this.waveAlpha = lerp(this.waveAlpha, 0, ease(0.075));

    this.phiExp = lerp(this.phiExp, this.targetPhiExp, ease(0.04));
    this.rotSpeed = lerp(this.rotSpeed, this.targetRot + this.sMid * 0.018 + this.sBass * 0.006, ease(0.04));
    this.rotation += stepAt60(this.rotSpeed);
    this.userScale = lerp(this.userScale, this.targetScale, ease(0.05));

    if (this.mode3D) this.drawTunnel(pg);
    else this.draw2D(pg);
  }

  // ── 3D TUNNEL ─────────────────────────────────────────────────────────────
  drawTunnel(pg: PGraphics): void {
    this.buf = sceneBuffers.borrow(this, this.buf, pg.width, pg.height, P3D, 4);

    // Scroll - constant speed, no audio speed changes
    this.tunnelSpeed = lerp(this.tunnelSpeed, this.targetSpeed, ease(0.04));
    this.tunnelOffset += stepAt60(this.tunnelSpeed);
    this.tunnelOffset = this.tunnelOffset % PentagonalVortexScene.TOTAL_Z;

    // Helix twist: constant rate only - sMid contribution caused counter-rotation illusion
    this.globalRot += stepAt60(0.005);

    this.camZ = lerp(this.camZ, this.targetCamZ, ease(0.05));

    this.buf.beginDraw();
    this.buf.background(3, 3, 11);

    // Camera inside the tunnel, looking forward (+Z)
    this.buf.camera(0, 0, this.camZ, 0, 0, 2500, 0, 1, 0);
    this.buf.perspective(PI / 2.2, this.buf.width / this.buf.height, 8, 9000);

    // Rotate the WORLD instead of moving the camera - gives the "spin around you" feel
    this.buf.rotateZ(this.camAzim);
    this.buf.rotateX(this.camElev * 0.38);

    this.buf.blendMode(ADD);
    this.buf.noFill();

    const ts = app.uiScale();
    const baseR = min(this.buf.width, this.buf.height) * 0.44;
    // Each full tunnel loop (N rings) = exactly one full rotation → seamless wrap
    const twistPerRing = TWO_PI / PentagonalVortexScene.N_TUNNEL;

    for (let i = 0; i < PentagonalVortexScene.N_TUNNEL; i++) {
      // z: [0, TOTAL_Z) with wrap, 0=closest to camera, TOTAL_Z=farthest
      const z =
        (((i * PentagonalVortexScene.ZSTEP - this.tunnelOffset) % PentagonalVortexScene.TOTAL_Z) + PentagonalVortexScene.TOTAL_Z) %
        PentagonalVortexScene.TOTAL_Z;
      const t = z / PentagonalVortexScene.TOTAL_Z; // 0=near, 1=far

      // Helix rotation: z-based so wrapping is seamless;
      // globalRot provides the slow overall spin
      const rot = this.globalRot + (z / PentagonalVortexScene.ZSTEP) * twistPerRing;

      // Per-layer spectrum band (near=bass, far=treble)
      const bin = constrain(int(t * app.analyzer.spectrum.length), 0, app.analyzer.spectrum.length - 1);
      const binVal = app.analyzer.spectrum[bin];
      const audioV = lerp(this.sBass, this.sHigh, t) * 0.55 + binVal * 0.45;

      // Ring size: uniform base + audio pulse + beat flash (strongest for near rings)
      const r = baseR * (1.0 + audioV * 0.1 + this.sBeat * 0.08 * (1.0 - t * t));

      // Brightness: near rings are bright, far fade out; beat boosts near
      const bright = constrain(0.42 + audioV * 0.58 + this.sBeat * 0.45 * (1.0 - t), 0, 1);
      // Alpha: fade far rings and also fade in newly-wrapped rings (z < 80)
      const alpha = constrain(1.08 - t * 0.88, 0.04, 1.0) * constrain(z / 55.0, 0, 1); // fade-in after wrap

      this.buf.strokeWeight(ts * constrain(2.5 - t * 1.8, 0.2, 2.5));
      this.setStroke(this.buf, int(z / PentagonalVortexScene.ZSTEP), bright, alpha);

      this.buf.pushMatrix();
      this.buf.translate(0, 0, z);
      this.drawNgon(this.buf, r, rot, this.symmetry);
      this.buf.popMatrix();
    }

    this.buf.blendMode(BLEND);
    this.buf.endDraw();

    // Blit + HUD
    pg.beginDraw();
    pg.background(0);
    pg.blendMode(BLEND);
    pg.image(this.buf, 0, 0);

    this.drawPrism(pg);
    const hts = app.uiScale();
    pg.textFont(app.monoFont);
    pg.textSize(9 * hts);
    pg.textAlign(RIGHT, BOTTOM);
    pg.fill(255, 255, 255, 70);
    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.text(
      'Vortex Tunnel 3D  ' + this.symmetry + '-fold  ' + this.colorNames()[this.colorMode],
      pg.width - 12 * hts,
      pg.height - 10 * hts,
    );
    pg.textAlign(LEFT, BOTTOM);
    pg.text('RStick twist/tilt  LStick zoom  LT/RT speed  X burst  B:2D', 12 * hts, pg.height - 10 * hts);
    pg.endDraw();
  }

  // ── 2D TOP-DOWN ────────────────────────────────────────────────────────────
  draw2D(pg: PGraphics): void {
    pg.beginDraw();
    pg.background(4, 4, 11);
    pg.blendMode(ADD);
    pg.noFill();
    pg.translate(pg.width * 0.5, pg.height * 0.5);

    const S = min(pg.width, pg.height) * 0.46 * this.userScale;
    const ts = app.uiScale();

    const layers = min(20 + int(this.sHigh * 8), PentagonalVortexScene.MAX_LAYERS);

    for (let i = 0; i < layers; i++) {
      const r = S * Math.pow(PentagonalVortexScene.PHI, -i * this.phiExp);
      if (r < 4) break;

      const t = i / layers;
      const dir = i % 2 === 0 ? 1.0 : -1.15;
      const layRot = this.rotation * dir * (1.0 + i * 0.1);

      // Per-layer spectrum band
      const bin = constrain(int(t * app.analyzer.spectrum.length), 0, app.analyzer.spectrum.length - 1);
      const binVal = app.analyzer.spectrum[bin];
      const audioV = lerp(this.sBass, this.sHigh, t) * 0.6 + binVal * 0.4;

      // Beat shockwave (propagates outward: inner=1 fires first, outer=0 fires last)
      const ringFrac = 1.0 - t;
      const waveDist = abs(ringFrac - this.wavePhase);
      const wavePulse = this.waveAlpha * max(0, 1.0 - waveDist / 0.14);

      const bright = constrain(0.4 + audioV * 0.6 + wavePulse * 0.55, 0, 1);
      const alpha = constrain((1.0 - t * 0.38) * 0.9 + wavePulse * 0.45, 0, 1);
      const rDraw = r * (1.0 + audioV * 0.04 + wavePulse * 0.06);

      pg.strokeWeight(ts * constrain(1.7 - t * 1.1, 0.28, 1.7));
      this.setStroke(pg, i, bright, alpha);
      this.drawNgon(pg, rDraw, layRot, this.symmetry);
    }

    // Radial spokes
    pg.strokeWeight(ts * 0.42);
    for (let i = 0; i < this.symmetry; i++) {
      const angle = (TWO_PI * i) / this.symmetry - HALF_PI + this.rotation;
      const a = constrain(0.18 + this.sBass * 0.28 + this.waveAlpha * 0.2, 0, 1);
      this.setStroke(pg, i * 4, a * 0.5, a);
      pg.line(0, 0, cos(angle) * S, sin(angle) * S);
    }

    // Center bindu
    pg.noStroke();
    const cr = S * 0.03 * (1.0 + this.sBeat * 1.6);
    this.setBinduColor(pg);
    pg.ellipse(0, 0, cr * 2, cr * 2);

    pg.blendMode(BLEND);
    pg.resetMatrix();
    this.drawPrism(pg);
    const hts = app.uiScale();
    pg.textFont(app.monoFont);
    pg.textSize(9 * hts);
    pg.textAlign(RIGHT, BOTTOM);
    pg.fill(255, 255, 255, 70);
    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.text(
      'Vortex 2D  ' + this.symmetry + '-fold  φ^(-i*' + nf(this.phiExp, 1, 2) + ')  ' + this.colorNames()[this.colorMode],
      pg.width - 12 * hts,
      pg.height - 10 * hts,
    );
    pg.textAlign(LEFT, BOTTOM);
    pg.text('LT/RT spiral  LStick zoom  X burst  B:3D  [ ] sym', 12 * hts, pg.height - 10 * hts);
    pg.endDraw();
  }

  // ── Geometry helpers ───────────────────────────────────────────────────────
  drawNgon(b: PGraphics, r: number, rot: number, n: number): void {
    b.beginShape();
    for (let i = 0; i < n; i++) {
      const angle = (TWO_PI * i) / n - HALF_PI + rot;
      b.vertex(cos(angle) * r, sin(angle) * r);
    }
    b.endShape(CLOSE);
  }

  // ── Colour ─────────────────────────────────────────────────────────────────
  colorNames(): string[] {
    return ['Rainbow', 'Fire', 'Ice', 'Deep Space'];
  }

  setStroke(b: PGraphics, idx: number, bright: number, alpha: number): void {
    bright = constrain(bright, 0, 1);
    alpha = constrain(alpha, 0, 1);
    // hueOffset shifts all colours on beat - permanent cumulative advance
    const ho = this.hueOffset;
    switch (this.colorMode) {
      case 0: {
        // rainbow - hue cycles per-ring + time + beat offset
        b.colorMode(HSB, 360, 100, 100, 255);
        const h = (idx * 22 + animationFrames() * 0.7 + ho) % 360;
        b.stroke(h, 74, 52 + int(bright * 48), int(alpha * 200));
        b.colorMode(RGB, 255);
        break;
      }
      case 1:
        // fire - beat shifts toward hotter hues
        b.colorMode(HSB, 360, 100, 100, 255);
        b.stroke(int(idx * 5 + ho * 0.3) % 58, 88, 50 + int(bright * 50), int(alpha * 215));
        b.colorMode(RGB, 255);
        break;
      case 2: {
        // ice - beat cycles through cool tones
        b.colorMode(HSB, 360, 100, 100, 255);
        const hi = (185 + ((idx * 4) % 60) + ho * 0.4) % 360;
        b.stroke(hi, 55 - int(bright * 22), 62 + int(bright * 38), int(alpha * 200));
        b.colorMode(RGB, 255);
        break;
      }
      case 3:
        // deep space - beat rotates the purple/blue palette
        b.colorMode(HSB, 360, 100, 100, 255);
        b.stroke((265 + idx * 6 + ho * 0.5) % 360, 68, 46 + int(bright * 54), int(alpha * 205));
        b.colorMode(RGB, 255);
        break;
    }
  }

  setBinduColor(b: PGraphics): void {
    switch (this.colorMode) {
      case 0:
        b.colorMode(HSB, 360, 100, 100, 255);
        b.fill((animationFrames() * 1.2) % 360, 60, 100, 220);
        b.colorMode(RGB, 255);
        break;
      case 1:
        b.fill(255, 200, 80, 220);
        break;
      case 2:
        b.fill(180, 240, 255, 220);
        break;
      case 3:
        b.fill(120, 80, 255, 220);
        break;
    }
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Pentagonal Vortex ===',
      '',
      '3D: camera inside, looking forward',
      '  42 rings, z-step 36, wraps',
      '  twist/ring = 2π/42 (seamless)',
      '  Near→bass  Far→treble',
      '',
      '2D: r(i)=S×φ^(-i×' + nf(this.phiExp, 1, 2) + ')  ' + this.symmetry + '-fold',
      '',
      'Beat → speed lurch + shake',
      'Bass → ring size + speed',
      'Mid  → helix twist speed',
      'High → treble bands + layers',
      '',
      'RStick twist/tilt  LStick zoom',
      'LT/RT speed   X burst   B mode',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Zoom (fly fwd/back)'),
      new ControllerLayout('RStick ↔', 'Twist tunnel (orbit)'),
      new ControllerLayout('RStick ↕', 'Tilt view up/down'),
      new ControllerLayout('LT / RT', 'Scroll speed (slow/warp)'),
      new ControllerLayout('A', 'Cycle colour'),
      new ControllerLayout('B', 'Toggle 3D ↔ 2D'),
      new ControllerLayout('X', 'Beat burst + shake'),
      new ControllerLayout('LB / RB', 'Symmetry 5→8'),
    ];
  }
}
