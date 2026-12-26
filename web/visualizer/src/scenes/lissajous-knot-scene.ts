import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, decay, ease, sceneSeconds, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { loadSkyboxByName } from '../core/procedural-skybox';
import { Skybox } from '../core/skybox';
import {
  DISABLE_DEPTH_MASK,
  ENABLE_DEPTH_MASK,
  LINES,
  PGraphics,
  PI,
  TWO_PI,
  abs,
  constrain,
  cos,
  floor,
  int,
  lerp,
  map,
  max,
  nf,
  pow,
  round,
  sin,
} from '../processing/index';
import { JavaRandom } from '../processing/java';
import { discoverSkyboxNames } from './skybox-picker';

/**
 * LissajousKnotScene
 *
 * A 3D parametric curve that visualizes the harmonic relationship between audio bands.
 * The curve is a 3D Lissajous figure:
 *   x = sin(A * t + delta) * rx
 *   y = sin(B * t) * ry
 *   z = cos(C * t) * rz
 *
 * A, B, and C are derived from bass, mid, and high intensities.
 */
export class LissajousKnotScene extends IScene {
  // Points along each curve per frame; the point buffers below are made once
  // (they were 6 new arrays, 15 KB of garbage, every frame).
  readonly KNOT_RESOLUTION = 600;
  readonly knotX: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);
  readonly knotY: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);
  readonly knotZ: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);
  readonly torusX: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);
  readonly torusY: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);
  readonly torusZ: Float32Array = new Float32Array(this.KNOT_RESOLUTION + 1);

  rx = 0;

  ry = 0;

  rz = 0;
  A = 0;
  B = 0;
  C = 0;
  delta = 0;
  tOffset = 0;

  targetA = 0;

  targetB = 0;

  targetC = 0;

  baseCol = 0;
  hueShift = 0;
  userHueOffset = 0;
  userScale = 1.0;

  // Skybox implementation
  skybox = new Skybox();
  skyboxIndex = 0;
  // Whatever is installed (generated auto_* always present; user/venue packs
  // and dev-machine bundled packs discovered at construction).
  SKYBOX_PATHS: string[] = discoverSkyboxNames();

  // Camera Orbit
  camRotX = 0;
  camRotY = 0;

  // Dynamic rotation
  rotDir = 1.0;
  lastDirChangeSeconds = 0; // sceneSeconds() of the last flip
  readonly DIRECTION_FLIP_COOLDOWN_SECONDS = 20;
  readonly RATIO_SHUFFLE_EVERY_TICKS = 60; // a beat on every 60th logic tick reshuffles

  // The bass shake draws its own random numbers, restarted from the logic
  // tick number each frame: the knot takes a new shaken shape 60 times a
  // second at any frame rate (not 144 times at 144 fps), frames within one
  // tick show the same shape, and the shake never shifts the sequence the
  // beat-time ratio shuffles read from random().
  shakeRandom = new JavaRandom();

  displayMode = 3; // 0=Lissajous, 1=Torus, 2=Combined, 3=Combined+Interaction
  autoPan = true;

  constructor() {
    super();
    this.rx = 300;
    this.ry = 300;
    this.rz = 300;
    this.A = 2;
    this.B = 3;
    this.C = 5;
    this.targetA = this.A;
    this.targetB = this.B;
    this.targetC = this.C;
    this.delta = 0;
  }

  loadSkybox(idx: number): void {
    this.skyboxIndex = ((idx % this.SKYBOX_PATHS.length) + this.SKYBOX_PATHS.length) % this.SKYBOX_PATHS.length;
    this.skybox = new Skybox();
    loadSkyboxByName(this.skybox, this.SKYBOX_PATHS[this.skyboxIndex]);
  }

  onEnter(): void {
    this.baseCol = app.g.color(180, 255, 255);
    this.camRotX = 0;
    this.camRotY = 0;
    this.lastDirChangeSeconds = 0; // sceneSeconds() restarts with the scene
    if (!this.skybox.loaded) this.loadSkybox(0);
  }

  onExit(): void {}

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.background(0);

    if (!this.skybox.loaded) this.loadSkybox(0);

    // Audio influences
    const bassIntensity = app.analyzer.bass;
    const midIntensity = app.analyzer.mid;

    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2), 0);

    // Camera Orbit
    if (this.autoPan) this.camRotY += stepAt60(0.002);
    pg.rotateX(this.camRotX);
    pg.rotateY(this.camRotY);

    // Draw skybox before knot rotations
    this.skybox.draw(pg);

    // Smoothly lerp frequency ratios
    this.A = lerp(this.A, this.targetA, ease(0.05));
    this.B = lerp(this.B, this.targetB, ease(0.05));
    this.C = lerp(this.C, this.targetC, ease(0.05));

    // Apply baseline rotation + beat rotation
    pg.rotateX((animationFrames() * 0.005 + midIntensity * 0.1) * this.rotDir);
    pg.rotateY((animationFrames() * 0.007 + midIntensity * 0.1) * this.rotDir);

    // Dynamic Rotation Direction Change on Heavy Beats (20 sec cooldown)
    if (app.analyzer.bass > 0.8 && beatOnce() && sceneSeconds() - this.lastDirChangeSeconds > this.DIRECTION_FLIP_COOLDOWN_SECONDS) {
      this.rotDir *= -1.0;
      this.lastDirChangeSeconds = sceneSeconds();
    }

    // If no manual override recently, auto-rotate ratios on beat
    if (!app.controller.isConnected() && beatOnce() && app.config.logicalFrameCount % this.RATIO_SHUFFLE_EVERY_TICKS === 0) {
      this.targetA = floor(app.random(1, 6));
      this.targetB = floor(app.random(1, 8));
      this.targetC = floor(app.random(1, 5));
      this.delta += PI / 4;
    }

    this.shakeRandom.setSeed(app.config.logicalFrameCount);
    const scale = (1.0 + bassIntensity * 0.5) * this.userScale;
    this.hueShift = (this.hueShift + stepAt60(midIntensity * 2 + this.userHueOffset)) % 360;

    pg.noFill();
    pg.strokeWeight(6 + bassIntensity * 12);

    const resolution = this.KNOT_RESOLUTION;
    const p = max(2, round(this.A));
    let q = max(2, round(this.B));
    if (p === q) q++;
    const torusScale = 120 * scale;

    // Reused point buffers, every entry rewritten below each frame.
    const lx = this.knotX;
    const ly = this.knotY;
    const lz = this.knotZ;
    const tx = this.torusX;
    const ty = this.torusY;
    const tz = this.torusZ;

    // Compute Lissajous and Torus points
    for (let i = 0; i <= resolution; i++) {
      const t = map(i, 0, resolution, 0, TWO_PI * 3);

      let x = sin(this.A * t + this.delta) * this.rx * scale;
      let y = sin(this.B * t) * this.ry * scale;
      let z = cos(this.C * t) * this.rz * scale;

      const phi = map(i, 0, resolution, 0, TWO_PI);
      const rT = cos(q * phi) + 2.0;
      let tX = rT * cos(p * phi) * torusScale;
      let tY = rT * sin(p * phi) * torusScale;
      let tZ = -sin(q * phi) * torusScale;

      // Audio-Reactive Physics: Bass shakes the knot vertices violently
      if (bassIntensity > 0.3) {
        const jitter = pow(bassIntensity - 0.3, 1.5) * 45.0;
        const jx = this.shake(jitter);
        const jy = this.shake(jitter);
        const jz = this.shake(jitter);
        x += jx;
        y += jy;
        z += jz;
        tX += jx;
        tY += jy;
        tZ += jz;
      }

      lx[i] = x;
      ly[i] = y;
      lz[i] = z;
      tx[i] = tX;
      ty[i] = tY;
      tz[i] = tZ;
    }

    // Draw Lissajous Knot
    if (this.displayMode === 0 || this.displayMode >= 2) {
      // Outline
      pg.strokeWeight(10 + bassIntensity * 12);
      // The outline sits at the same depth as the coloured line drawn on
      // top of it, so if it wrote depth the two would fight pixel by pixel
      // (striped, shimmering lines that change with frame rate). It only
      // tests depth: strands still hide each other where the knot crosses.
      pg.hint(DISABLE_DEPTH_MASK);
      pg.beginShape();
      for (let i = 0; i <= resolution; i++) {
        pg.stroke(0, 150);
        pg.vertex(lx[i], ly[i], lz[i]);
      }
      pg.endShape();
      pg.hint(ENABLE_DEPTH_MASK);

      // Inner
      pg.strokeWeight(6 + bassIntensity * 12);
      pg.beginShape();
      for (let i = 0; i <= resolution; i++) {
        pg.stroke(app.g.color((this.hueShift + i * 0.2) % 360, 200, 255));
        pg.vertex(lx[i], ly[i], lz[i]);
      }
      pg.endShape();
    }

    // Draw Torus Knot
    if (this.displayMode === 1 || this.displayMode >= 2) {
      // Outline
      pg.strokeWeight(8 + bassIntensity * 8);
      // The outline sits at the same depth as the coloured line drawn on
      // top of it, so if it wrote depth the two would fight pixel by pixel
      // (striped, shimmering lines that change with frame rate). It only
      // tests depth: strands still hide each other where the knot crosses.
      pg.hint(DISABLE_DEPTH_MASK);
      pg.beginShape();
      for (let i = 0; i <= resolution; i++) {
        pg.stroke(0, 150);
        pg.vertex(tx[i], ty[i], tz[i]);
      }
      pg.endShape();
      pg.hint(ENABLE_DEPTH_MASK);

      // Inner
      pg.strokeWeight(4 + bassIntensity * 8);
      pg.beginShape();
      for (let i = 0; i <= resolution; i++) {
        pg.stroke(app.g.color((this.hueShift + 180 + i * 0.2) % 360, 200, 255));
        pg.vertex(tx[i], ty[i], tz[i]);
      }
      pg.endShape();
    }

    // Interaction lines on high energy
    if (this.displayMode === 3 && app.analyzer.high > 0.5) {
      pg.strokeWeight(2);
      pg.beginShape(LINES);
      for (let i = 0; i < resolution; i += 5) {
        pg.stroke(app.g.color((this.hueShift + 90 + i * 0.2) % 360, 180, 255, 120));
        pg.vertex(lx[i], ly[i], lz[i]);
        pg.vertex(tx[i], ty[i], tz[i]);
      }
      pg.endShape();
    }

    // Glowing points on high energy
    if (app.analyzer.high > 0.6) {
      pg.strokeWeight(4);
      for (let i = 0; i < resolution; i += 20) {
        const x = lx[i];
        const y = ly[i];
        const z = lz[i];
        pg.point(x, y, z);
        pg.point(tx[i], ty[i], tz[i]);
      }
    }
    pg.popMatrix();

    pg.endDraw();

    // Reset transient offsets slowly
    this.userHueOffset *= decay(0.95);
  }

  // A random offset in -size..size from the shake's own generator.
  shake(size: number): number {
    return (this.shakeRandom.nextFloat() * 2 - 1) * size;
  }

  applyController(c: Controller): void {
    if (c.isConnected()) {
      // L-Stick: Interactive multipliers (round for neatness)
      if (abs(c.lx - int(app.width / 2)) > 20 || abs(c.ly - int(app.height / 2)) > 20) {
        this.targetA = map(c.lx, 0, app.width, 1, 8);
        this.targetB = map(c.ly, 0, app.height, 1, 8);
      }

      // R-Stick ↕: Radius scaling
      this.userScale = map(c.ry, app.height, 0, 0.5, 2.0);

      // R-Stick ↔: Camera orbit
      const nx = c.rx / app.width - 0.5;
      if (abs(nx) > 0.12) this.camRotY += nx * 0.04;

      // Triggers: Spin the knot's phase (delta)
      this.delta += (c.rt - c.lt) * 0.1;

      // Buttons
      if (c.aJustPressed) {
        this.targetA = floor(app.random(1, 6));
        this.targetB = floor(app.random(1, 8));
        this.targetC = floor(app.random(1, 5));
      }
      if (c.bJustPressed) this.displayMode = (this.displayMode + 1) % 4;
      if (c.yJustPressed) this.autoPan = !this.autoPan;
      if (c.xButton) this.userHueOffset += 5;
      if (c.dpadRightJustPressed) this.loadSkybox(this.skyboxIndex + 1);
      if (c.dpadLeftJustPressed) this.loadSkybox(this.skyboxIndex - 1);
    }
  }

  handleKey(k: string): void {
    if (k === ' ') {
      this.targetA = floor(app.random(1, 6));
      this.targetB = floor(app.random(1, 8));
      this.targetC = floor(app.random(1, 5));
    }
    if (k === 'm' || k === 'M') this.displayMode = (this.displayMode + 1) % 4;
    if (k === 'y' || k === 'Y') this.autoPan = !this.autoPan;
    if (k === ']') this.loadSkybox(this.skyboxIndex + 1);
    if (k === '[') this.loadSkybox(this.skyboxIndex - 1);

    // Camera Orbit Fallbacks
    if (k === 'd' || k === 'D') this.camRotY += 0.05;
    if (k === 'a' || k === 'A') this.camRotY -= 0.05;
    if (k === 'w' || k === 'W') this.camRotX -= 0.05;
    if (k === 's' || k === 'S') this.camRotX += 0.05;
    this.camRotX = constrain(this.camRotX, -PI / 2, PI / 2);

    if (k === 'u' || k === 'U') this.targetA = max(1, this.targetA + 1);
    if (k === 'j' || k === 'J') this.targetA = max(1, this.targetA - 1); // Note: Original was 'd' causing a conflict
    if (k === 'r' || k === 'R') this.targetB = max(1, this.targetB + 1);
    if (k === 'f' || k === 'F') this.targetB = max(1, this.targetB - 1);
  }

  getCodeLines(): string[] {
    return [
      '// Lissajous Knot (3D Parametric)',
      'x = sin(A * t + delta) * rx;',
      'y = sin(B * t) * ry;',
      'z = cos(C * t) * rz;',
      'Torus: r = cos(B * phi) + 2;',
      'A:' + nf(this.A, 1, 1) + ' B:' + nf(this.B, 1, 1) + ' C:' + nf(this.C, 1, 1) + ' Skybox:' + this.SKYBOX_PATHS[this.skyboxIndex],
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('L-Stick ↔ ↕', 'Frequency Multipliers (A/B)'),
      new ControllerLayout('R-Stick ↔ ↕', 'Orbit / Scale'),
      new ControllerLayout('LT / RT', 'Phase Shift (Delta)'),
      new ControllerLayout('A Button', 'Randomize Ratios'),
      new ControllerLayout('B Button', 'Cycle View Mode'),
      new ControllerLayout('X Button', 'Color Cycle Spin'),
      new ControllerLayout('Y Button', 'Toggle Auto-Pan'),
      new ControllerLayout('D-Pad ↔', 'Cycle Skybox'),
    ];
  }
}
