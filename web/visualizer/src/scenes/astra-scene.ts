import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { TUNED_AT_FPS, frameClock, millis, tickProgress } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { ShaderCanvas } from '../core/shader-canvas';
import {
  ADD,
  BLEND,
  CORNER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  PGraphics,
  PI,
  PShader,
  PShape,
  PVector,
  QUARTER_PI,
  RGB,
  TRIANGLES,
  TWO_PI,
  abs,
  constrain,
  cos,
  exp,
  int,
  lerp,
  loadShader,
  loadStrings,
  max,
  min,
  pow,
  sin,
  splitTokens,
  sq,
  sqrt,
} from '../processing/index';
import { JavaRandom } from '../processing/java';
import { AstraHalo } from './astra-halo';

// The first scene's heart, fins, diamonds and stereo signal,
// seen from inside the tunnel. One light remains when the facets part.
export class AstraScene extends IScene {
  // Motion is timed by dt, so it draws on every display refresh (144 Hz venues).
  rendersEveryFrame(): boolean {
    return true;
  }
  // The D-pad drives the scene's own controls, not the global background toggles.
  claimsDpad(): boolean {
    return true;
  }
  readonly stage = new ShaderCanvas();
  readonly halo = new AstraHalo();
  readonly knobs: SceneParam[] = [
    new SceneParam('yaw', 'Turn', -1.32, 1.32, 0),
    new SceneParam('pitch', 'Tilt', -0.95, 0.95, 0),
    new SceneParam('twist', 'Vault twist', -1, 1, 0),
    new SceneParam('speed', 'Flight', 0, 2.6, 1),
    new SceneParam('scale', 'Heart size', 0.55, 1.55, 1),
    new SceneParam('light', 'Stage lights', 0.08, 1, 0.75),
    new SceneParam('diamond', 'Diamond size', 0.42, 1.4, 1),
  ];
  heart!: PShape;
  vault!: PShader;
  gem!: PShader;
  diamond = 1;
  idlePoseSeconds = 0;
  lastTurn = 0;
  lastTilt = 0;
  vocals = 0;
  shimmer = 0;
  flight = 0;
  clockTime = 0;
  heat = 0;
  kick = 0;
  yaw = 0;
  pitch = 0;
  hue = 0;
  light = 0.75;
  mode = 0;
  wings = 1;
  direction = 1;
  age = 2;
  alternate = false;
  folded = false;
  reverse = false;
  lastMs = 0;
  dropDirection = 0;

  // The generated OBJ is a closed v/f triangle list. Bake a pivot, seed
  // and edge coordinates into its corners once, not per frame.
  loadCrown(pg: PGraphics): PShape {
    const points: PVector[] = [];
    points.push(null); // OBJ vertex numbering starts at 1
    const mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    const seeds = new JavaRandom(117);
    const v: PVector[] = new Array<PVector>(3).fill(null);
    for (const row of loadStrings('models/heart_crown.obj')) {
      const fields = splitTokens(row);
      if (row.startsWith('v ')) {
        points.push(new PVector(parseFloat(fields[1]), parseFloat(fields[2]), parseFloat(fields[3])));
      } else if (row.startsWith('f ')) {
        for (let i = 0; i < 3; i++) v[i] = points[int(fields[i + 1])];
        const n = PVector.sub(v[1], v[0]).cross(PVector.sub(v[2], v[0])).normalize();
        const pivot = PVector.add(v[0], v[1]).add(v[2]).div(3);
        const seed = seeds.nextFloat();
        for (let i = 0; i < 3; i++) {
          mesh.attrib('facet', pivot.x, pivot.y, pivot.z, seed);
          mesh.attrib('corner', i === 0 ? 1.0 : 0.0, i === 1 ? 1.0 : 0.0, i === 2 ? 1.0 : 0.0);
          mesh.normal(n.x, n.y, n.z);
          mesh.vertex(v[i].x, v[i].y, v[i].z);
        }
      }
    }
    mesh.endShape();
    return mesh;
  }

  needsWarmUp(): boolean {
    return true;
  }
  warmUp(pg: PGraphics): void {
    this.onEnter();
    pg.beginDraw();
    try {
      this.drawScene(pg);
    } finally {
      pg.endDraw();
    }
  }
  onEnter(): void {
    if (this.vault == null) this.vault = loadShader('shaders/astra_stage.glsl');
    if (this.gem == null) this.gem = loadShader('shaders/astra_gem.frag', 'shaders/astra_gem.vert');
    this.stage.restartClock();
    this.idlePoseSeconds = 0;
    this.stage.beatPulse = this.beatEnvelope = this.heat = this.kick = this.flightStep = 0;
    this.age = 2;
    this.dropDirection = app.analyzer.rotDir;
    this.lastMs = millis();
  }
  onExit(): void {}

  strike(): void {
    if (this.age >= 2) this.age = 0;
  }

  // Integrate travel from every audio sample. A 30 Hz frame spans two ticks
  // and a kick on the first one would otherwise disappear before the draw.
  beatEnvelope = 0;
  tickFlight = 0;
  flightStep = 0;
  onAudioTick(): void {
    const dt = 1.0 / TUNED_AT_FPS;
    const energy = constrain(0.7 * app.analyzer.bass + 0.3 * app.analyzer.mid, 0, 1);
    this.heat = lerp(this.heat, energy, 1 - exp(-dt * (energy > this.heat ? 12 : 4)));
    this.kick = lerp(this.kick, this.beatEnvelope, 1 - exp(-dt * 17));
    this.beatEnvelope = app.analyzer.isBeat ? 1 : this.beatEnvelope * this.stage.BEAT_FADE_PER_FRAME; // fps-ok: onAudioTick runs once per logic tick, including catch-up ticks.
    this.direction = lerp(this.direction, this.reverse ? -1 : 1, 1 - exp(-6 * dt));
    this.flightStep = dt * this.direction * this.knobs[3].value * (0.67 + 1.4 * this.heat + 0.45 * this.kick);
    this.tickFlight += this.flightStep;
  }

  drawScene(pg: PGraphics): void {
    if (this.heart == null) this.heart = this.loadCrown(pg);
    const dt = frameClock.frameSeconds; // shared frame clock: nanosecond-exact, capped, pretend time in the speed test
    const ease = 1 - exp(-6 * dt);
    this.clockTime += dt;
    this.age = min(2, this.age + dt);
    if (this.dropDirection !== app.analyzer.rotDir) {
      this.dropDirection = app.analyzer.rotDir;
      this.strike();
    }
    this.flight = this.tickFlight + this.flightStep * tickProgress();
    // Watch the shared knobs so keyboard, web and controller all interrupt the return.
    if (this.knobs[0].value !== this.lastTurn || this.knobs[1].value !== this.lastTilt) this.idlePoseSeconds = 0;
    else this.idlePoseSeconds += dt;
    if (this.idlePoseSeconds >= 10) {
      const decay = exp(-1.35 * dt);
      for (let axis = 0; axis < 2; axis++) {
        const angle = this.knobs[axis].value * decay;
        this.knobs[axis].set(abs(angle) < 0.001 ? 0 : angle);
      }
    }
    this.lastTurn = this.knobs[0].value;
    this.lastTilt = this.knobs[1].value;
    this.yaw = lerp(this.yaw, this.knobs[0].value, ease);
    this.pitch = lerp(this.pitch, this.knobs[1].value, ease);
    this.light = lerp(this.light, this.knobs[5].value, ease);
    this.mode = lerp(this.mode, this.alternate ? 1 : 0, ease);
    this.wings = lerp(this.wings, this.folded ? 0 : 1, ease);
    const unfold = sq(sin(PI * this.age * 0.5));
    const radius = min(pg.width, pg.height) * 0.31 * this.knobs[4].value;
    const cx = pg.width * 0.5;
    const cy = pg.height * 0.5;
    this.vocals = lerp(this.vocals, app.analyzer.vocals.level, ease);
    this.shimmer = lerp(this.shimmer, app.analyzer.hats.level, ease);
    this.diamond = lerp(this.diamond, this.knobs[6].value, ease);
    this.vault.set('u_jewels', this.diamond, this.kick);
    this.vault.set('u_choir', this.wings, this.vocals, this.shimmer, radius / pg.height);
    this.vault.set('u_center', 0.0, 0.0);
    this.vault.set('u_phase', this.flight);
    this.vault.set('u_stage', this.knobs[2].value, this.hue, this.light, this.age);
    this.vault.set('u_mode', this.mode);

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.hint(DISABLE_DEPTH_TEST);
      pg.background(0);
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      this.stage.draw(pg, this.vault, null);
      this.halo.draw(pg, cx, cy, radius, this.flight, this.hue, this.wings);
      if (unfold > 0.001) this.drawStar(pg, cx, cy, radius, unfold);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.lights();
      this.gem.set(
        'u_pose',
        this.yaw + 0.24 * sin(0.71 * this.clockTime),
        this.pitch + 0.12 * cos(0.91 * this.clockTime),
        unfold,
        this.flight,
      );
      this.gem.set('u_light', this.clockTime, this.kick, this.stage.smoothHigh, this.hue);
      pg.shader(this.gem);
      pg.translate(cx, cy, 0);
      const size = radius * (0.63 + 0.067 * this.heat + 0.047 * this.kick);
      pg.scale(size, -size, size);
      pg.shapeMode(CORNER);
      pg.shape(this.heart);
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.hint(ENABLE_DEPTH_TEST);
      pg.popMatrix();
      pg.popStyle();
    }
  }

  drawStar(pg: PGraphics, x: number, y: number, radius: number, unfold: number): void {
    pg.pushMatrix();
    pg.translate(x, y);
    pg.noStroke();
    pg.colorMode(RGB, 255);
    pg.blendMode(ADD);
    // While the solid is apart, a second heart is drawn in starlight.
    // Sample the classic parametric curve as a chain of unequal stars.
    const reveal = constrain((unfold - 0.55) / 0.39, 0, 1);
    if (reveal > 0) {
      const size = radius * (0.48 + 0.05 * this.kick);
      let previousX = 0;
      let previousY = 0;
      pg.beginShape(TRIANGLES);
      for (let i = 0; i <= 32; i++) {
        const a = (TWO_PI * i) / 32;
        const sx = size * pow(abs(sin(a)), 3) * Math.sign(sin(a));
        const sy = (-size * (13 * cos(a) - 5 * cos(2 * a) - 2 * cos(3 * a) - cos(4 * a) + 2)) / 16;
        if (i > 0) {
          const dx = sx - previousX;
          const dy = sy - previousY;
          const width = max(0.5, radius * 0.002) / max(1, sqrt(dx * dx + dy * dy));
          const nx = -dy * width;
          const ny = dx * width;
          pg.fill(255, 193, 138, 130 * reveal);
          pg.vertex(previousX + nx, previousY + ny);
          pg.vertex(previousX - nx, previousY - ny);
          pg.vertex(sx + nx, sy + ny);
          pg.vertex(previousX - nx, previousY - ny);
          pg.vertex(sx - nx, sy - ny);
          pg.vertex(sx + nx, sy + ny);
          const flare = 0.65 + 0.35 * sin(this.clockTime * 4 + 13 * a);
          const pointSize = radius * (i % 4 === 0 ? 0.052 : 0.023) * flare;
          for (let j = 0; j < 8; j++) {
            pg.fill(255, 249, 202, 255 * reveal);
            pg.vertex(sx, sy);
            pg.fill(255, 142, 84, 0);
            for (let k = j; k <= j + 1; k++) {
              const len = pointSize * (k % 2 === 0 ? 1 : 0.4);
              pg.vertex(sx + len * cos(k * QUARTER_PI), sy + len * sin(k * QUARTER_PI));
            }
          }
        }
        previousX = sx;
        previousY = sy;
      }
      pg.endShape();
    }
    const r = radius * (0.47 + 0.31 * this.kick) * unfold;
    pg.beginShape(TRIANGLES);
    for (let i = 0; i < 96; i++) {
      pg.fill(255, 211, 134, 245);
      pg.vertex(0, 0);
      pg.fill(255, 57, 16, 0);
      for (let j = 0; j < 2; j++) {
        const a = ((i + j) * TWO_PI) / 96;
        const spike = pow(abs(cos(2 * a)), 30);
        const len = r * (0.13 + spike * (0.58 + 0.29 * abs(cos(a))));
        pg.vertex(len * cos(a), len * sin(a));
      }
    }
    pg.endShape();
    pg.blendMode(BLEND);
    pg.popMatrix();
  }

  getParams(): SceneParam[] {
    return this.knobs;
  }
  applyController(c: Controller): void {
    // A held stick still counts when the angle has reached its limit.
    if (abs(c.lx - app.width * 0.5) > app.width * 0.06 || abs(c.ly - app.height * 0.5) > app.height * 0.06) this.idlePoseSeconds = 0;
    routeParamsToSticks(c, this.knobs, false);
    if (c.aJustPressed) this.strike();
    if (c.bJustPressed) this.folded = !this.folded;
    if (!c.lbButton && c.xJustPressed) this.alternate = !this.alternate;
    if (!c.lbButton && c.yJustPressed) this.reverse = !this.reverse;
    if (c.dpadLeftHeld) this.hue -= 0.038;
    if (c.dpadRightHeld) this.hue += 0.038;
    if (c.dpadDownHeld) this.knobs[5].nudgeNorm(-0.02);
    if (c.dpadUpHeld) this.knobs[5].nudgeNorm(0.02);
  }
  readonly keys = 'jkyudferJKER';
  claimsKey(k: string): boolean {
    return this.keys.indexOf(k) >= 0 || 'ABDFYUxa'.indexOf(k) >= 0;
  }
  handleKey(k: string): void {
    const i = this.keys.indexOf(k);
    if (i >= 0) this.knobs[int(i / 2)].nudgeNorm(i % 2 === 0 ? -0.05 : 0.05);
    if (k === 'A') this.strike();
    if (k === 'a') this.knobs[6].set(this.knobs[6].value > 0.7 ? 0.42 : 1);
    if (k === 'B') this.folded = !this.folded;
    if (k === 'D') this.alternate = !this.alternate;
    if (k === 'F') this.reverse = !this.reverse;
    if (k === 'Y') this.hue -= 0.2;
    if (k === 'U') this.hue += 0.2;
    if (k === 'x') {
      for (const knob of this.knobs) knob.reset();
      this.folded = this.reverse = this.alternate = false;
      this.hue = 0;
    }
  }
  getCodeLines(): string[] {
    return [
      'Astra',
      'j/k Turn   y/u Tilt   d/f Twist   e/r Flight   J/K Scale',
      'A Constellation   B Wings   D Vault   F Reverse',
      'Y/U Hue   E/R Stage lights   a Diamond size   x Reset',
    ];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', 'Turn / tilt'),
      new ControllerLayout('RStick', 'Twist / flight'),
      new ControllerLayout('LT', 'Shrink'),
      new ControllerLayout('RT', 'Grow'),
      new ControllerLayout('A', 'Constellation'),
      new ControllerLayout('B', 'Waveform wings'),
      new ControllerLayout('X', 'Vault'),
      new ControllerLayout('Y', 'Reverse'),
      new ControllerLayout('D-pad', 'Hue / lights'),
    ];
  }
}
