import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { frameClock, newTick } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import {
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  LEFT,
  LINES,
  PGraphics,
  PI,
  POINTS,
  PShader,
  PShape,
  TWO_PI,
  constrain,
  cos,
  exp,
  int,
  lerp,
  loadShader,
  max,
  min,
  println,
  round,
  sin,
  sq,
} from '../processing/index';
import { JavaRandom } from '../processing/java';

// Blender meshes in data/meridian. Sand is a unit cylinder deformed in metal.vert.
export class MeridianScene extends IScene {
  crown!: PShape;
  studs!: PShape;
  posts!: PShape;
  glass!: PShape;
  sand!: PShape;
  mat!: PShader;
  starfield!: PShader;
  sky = 0;
  previousMs = 0;
  since = 0;
  turn = 0;
  fill = 0;
  orbit = 0;
  baseline = 0;
  low = 0;
  mid = 0;
  treble = 0;
  kick = 0;
  phase = 0;
  pitch = 0;
  pulseAge = 5;
  roll = 0;
  rollStart = 0;
  bins: Float32Array = new Float32Array(42);
  strength = new SceneParam('response', 'Response', 0.25, 1.6, 1);
  warmth = new SceneParam('warmth', 'Silver to gold', 0, 1, 0);
  zoom = new SceneParam('zoom', 'Scale', 0.6, 1.12, 1);
  params: SceneParam[] = [this.warmth, this.zoom, this.strength];
  getParams(): SceneParam[] {
    return this.params;
  }
  mesh(name: string): PShape {
    const m = app.loadShape('meridian/' + name + '.obj');
    m.disableStyle();
    return m;
  }
  loadMeshes(): void {
    if (this.crown != null) return;
    const c = this.mesh('Crown');
    this.studs = this.mesh('Studs');
    this.posts = this.mesh('Pillars');
    this.glass = this.mesh('Crystal');
    this.sand = this.mesh('Sand');
    this.crown = c; // last: crown!=null means all five are there
  }
  // Advance by one display delta per refresh, consuming each logic event once.
  rendersEveryFrame(): boolean {
    return true;
  }
  needsWarmUp(): boolean {
    return true;
  }
  warmUp(pg: PGraphics): void {
    this.onEnter();
    pg.beginDraw();
    try {
      this.render(pg);
    } finally {
      pg.endDraw();
    }
  }
  onEnter(): void {
    this.loadMeshes();
    if (this.mat == null) {
      this.starfield = loadShader('meridian/starfield.glsl');
      this.mat = loadShader('meridian/metal.frag', 'meridian/metal.vert');
    }
    this.roll = this.rollStart = 0;
    this.pulseAge = 5;
    this.previousMs = -1;
    this.turn = -1;
    this.since = this.fill = this.baseline = 0;
  }
  onExit(): void {}
  drop(): void {
    if (this.fill >= 1) {
      println('[Meridian] flip at ' + this.previousMs + ' ms');
      this.turn = 0;
      this.fill = 0;
      this.pulseAge = 0;
      this.rollStart = this.roll;
    }
  }
  drawScene(pg: PGraphics): void {
    let dt = frameClock.frameSeconds;
    const pos = frameClock.isFixed() || app.audio.player == null ? -1 : app.audio.player.position();
    const jump = pos < this.previousMs || pos - this.previousMs > 750;
    if (pos >= 0) dt = this.previousMs < 0 || jump ? 0 : (pos - this.previousMs) * 0.001;
    if (jump) {
      this.fill = 0;
      this.turn = -1;
    }
    const before = this.previousMs;
    this.previousMs = pos;
    this.since += dt;
    this.pulseAge += dt;
    const attack = 1 - exp(-dt * 14);
    this.low = lerp(this.low, max(app.analyzer.bass, app.analyzer.bassLine.level), attack);
    this.mid = lerp(this.mid, max(app.analyzer.mid, app.analyzer.vocals.level), attack);
    this.treble = lerp(this.treble, max(app.analyzer.high, app.analyzer.hats.level), attack);
    this.kick *= exp(-dt * 6);
    if (newTick() && (app.analyzer.kick.hit || app.analyzer.isBeat)) {
      this.kick = 1;
      if (this.pulseAge > 0.38) this.pulseAge = 0;
    }
    this.phase += dt * (0.08 + 0.48 * this.mid);
    for (let i = 0; i < this.bins.length; i++) {
      const v = constrain(app.analyzer.spectrum[i], 0, 1);
      this.bins[i] = lerp(this.bins[i], v, 1 - exp(-dt * (v > this.bins[i] ? 24 : 5)));
    }
    if (this.turn >= 0) this.turn += dt;
    if (this.turn < 0 || this.turn >= 1) {
      const bass = constrain(app.analyzer.bass, 0, 1);
      this.fill = min(1, this.fill + dt * (0.085 + 0.12 * bass));
      if (pos >= 0 && app.dropPredictor.isReady && app.dropPredictor.majorDropTimes.length !== 0) {
        for (const cue of app.dropPredictor.majorDropTimes) {
          if (cue <= before) continue;
          if (cue <= pos) {
            if (before >= 0 && !jump) this.drop();
          } else {
            // Reach full 0.65s before the next usable cue. Ignore close pairs.
            const until = (cue - pos) * 0.001;
            const pouring = this.turn < 0 ? this.since : this.turn - 1;
            if (pouring + until < 4) continue;
            this.fill = max(this.fill, constrain(pouring / (pouring + until - 0.65), 0, 1));
            break;
          }
        }
      } else if (newTick() && app.analyzer.kick.hit && bass > max(0.45, this.baseline * 1.5)) this.drop();
      this.baseline = lerp(this.baseline, bass, 1 - exp(-dt * 1.5));
    }
    this.render(pg);
  }
  accent(): void {
    this.pulseAge = 0;
    this.kick = 1;
    this.drop();
  }
  applyController(c: Controller): void {
    // Controller axes are in screen coordinates, including the virtual pad.
    this.orbit += ((2 * c.lx) / app.width - 1) * 0.042;
    this.pitch = constrain(this.pitch + ((2 * c.ly) / app.height - 1) * 0.02, -0.65, 0.65);
    this.zoom.nudgeNorm((1 - (2 * c.ry) / app.height) * 0.016);
    this.strength.nudgeNorm(((2 * c.rx) / app.width - 1) * 0.016);
    if (c.aJustPressed) this.accent();
    if (!c.lbButton && c.xJustPressed) this.sky = 1 - this.sky;
  }
  claimsKey(k: string): boolean {
    return ' []jkluyrx'.indexOf(k) >= 0;
  }
  handleKey(k: string): void {
    if (k === ' ' && !app.clickForwardedAsSpace) this.accent();
    if (k === '[' || k === ']') this.sky = 1 - this.sky;
    if (k === 'j' || k === 'l') this.orbit += k === 'j' ? -0.2 : 0.2;
    if (k === 'k' || k === 'u') this.zoom.nudgeNorm(k === 'k' ? -0.08 : 0.08);
    if (k === 'y' || k === 'r') this.strength.nudgeNorm(k === 'y' ? -0.1 : 0.1);
    if (k === 'x') {
      for (const param of this.params) param.reset();
      this.pitch = this.orbit = 0;
      this.sky = 0;
    }
  }
  handleMousePressed(button: number, x: number, y: number): void {
    if (button === LEFT) {
      this.pulseAge = 0;
      this.kick = 1;
    }
  }
  handleMouseDragged(button: number, x: number, y: number): void {
    this.orbit += (app.mouseX - app.pmouseX) * 0.005;
    this.pitch = constrain(this.pitch + (app.mouseY - app.pmouseY) * 0.004, -0.65, 0.65);
  }
  handleMouseWheel(delta: number): void {
    this.zoom.nudgeNorm(-delta * 0.055);
  }
  getCodeLines(): string[] {
    return [
      'Meridian   ' + round(this.fill * 100) + '%   ' + (this.sky === 0 ? 'Borealis' : 'Ember'),
      '[ ] sky   Space pulse / flip when full',
      'j/l orbit   k/u zoom   y/r response   x reset',
    ];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', 'Orbit / tilt'),
      new ControllerLayout('RStick', 'Response / zoom'),
      new ControllerLayout('A', 'Pulse / flip when full'),
      new ControllerLayout('X', 'Palette'),
    ];
  }

  // A mirrored 42-band spectrum, with one fine tick between adjacent bands.
  dial(pg: PGraphics, radius: number, spin: number): void {
    pg.pushStyle();
    pg.pushMatrix();
    pg.rotateZ(spin);
    pg.noFill();
    pg.strokeWeight(1.8);
    pg.stroke(120, 196, 245, 155);
    pg.ellipse(0, 0, radius * 2, radius * 2);
    pg.ellipse(0, 0, radius * 1.95, radius * 1.95);
    pg.beginShape(LINES);
    for (let i = 0; i < 168; i++) {
      const band = int(i / 2);
      const v = min(1, this.bins[band < 42 ? band : 83 - band] * this.strength.value);
      const a = (TWO_PI * i) / 168;
      const x = cos(a);
      const y = sin(a);
      const len = radius * ((i % 2 === 0 ? 0.022 : 0.009) + (0.15 * v + 0.026 * this.kick) * (i % 2 === 0 ? 1 : 0.45));
      if (i % 14 === 0) pg.stroke(255, 202, 118, 235);
      else pg.stroke(138 + 117 * v, 195 + 55 * v, 255, 95 + 150 * v);
      pg.vertex(x * radius, y * radius);
      pg.vertex(x * (radius + len), y * (radius + len));
    }
    pg.endShape();
    pg.popMatrix();
    pg.popStyle();
  }

  grains = new JavaRandom();
  radius(y: number): number {
    return 0.048 + 0.785 * (0.5 - 0.5 * cos(PI * min(1, y / 1.22))) - 0.087 * sq(max(0, (y - 1.22) / 0.45));
  }
  // Invert the volume of a solid of revolution.
  heightFor(fraction: number): number {
    let total = 0;
    for (let i = 1; i <= 165; i++) total += sq(this.radius(i * 0.01) - 0.028);
    let remaining = total * fraction;
    for (let i = 1; i <= 165; i++) {
      const area = sq(this.radius(i * 0.01) - 0.028);
      if (remaining <= area) return (i - 1 + remaining / area) * 0.01;
      remaining -= area;
    }
    return 1.65;
  }
  pile(pg: PGraphics, startHeight: number, endHeight: number, peak: number): void {
    this.mat.set('part', 1);
    this.mat.set('startY', startHeight);
    this.mat.set('endY', endHeight);
    this.mat.set('peak', peak);
    pg.shape(this.sand);
    this.flushGL(pg);
  }
  flushGL(pg: PGraphics): void {
    pg.flush();
  }
  render(pg: PGraphics): void {
    const t = constrain(this.turn / 0.85, 0, 1);
    const angle = t >= 1 ? 0 : PI * t * t * (3 - 2 * t);
    const flash = this.turn < 0 ? 0 : exp(-this.turn * 4);
    const yaw = this.orbit + 0.19 * sin(this.since * 0.65);
    if (this.turn >= 0) this.roll = this.rollStart + PI * t * t * (3 - 2 * t);
    pg.background(4);
    pg.hint(DISABLE_DEPTH_TEST);
    pg.noLights();
    pg.noStroke();
    pg.fill(255);
    this.starfield.set('resolution', pg.pixelWidth, pg.pixelHeight);
    this.starfield.set('drift', yaw * 0.18);
    this.starfield.set('ember', this.sky);
    this.starfield.set('music', this.low * this.strength.value, this.mid * this.strength.value, this.treble * this.strength.value);
    this.starfield.set('motion', this.roll, this.phase, this.pulseAge, this.kick * this.strength.value);
    pg.shader(this.starfield);
    pg.rect(0, 0, pg.width, pg.height);
    pg.resetShader();
    pg.hint(ENABLE_DEPTH_TEST);
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));
    pg.pushMatrix();
    pg.rotateX(0.2 + this.pitch * 0.3);
    pg.rotateY(0.27 * sin(this.phase));
    this.dial(pg, min(pg.width, pg.height) * (0.397 + 0.021 * this.low * this.strength.value), this.phase + this.roll);
    pg.popMatrix();
    pg.rotateX(-0.15 + this.pitch);
    pg.rotateY(yaw);
    pg.rotateZ(angle);
    pg.rotateY(0.7854);
    pg.scale((min(pg.height, pg.width) * this.zoom.value * (1 + 0.036 * this.kick * this.strength.value)) / 6.5);
    pg.lights();
    pg.noStroke();
    pg.shader(this.mat);
    this.mat.set('warmth', this.warmth.value);
    this.mat.set('flash', flash);
    this.mat.set('part', 0);
    pg.shape(this.posts);
    pg.shape(this.crown);
    pg.shape(this.studs);
    pg.pushMatrix();
    pg.rotateX(PI);
    pg.shape(this.crown);
    pg.shape(this.studs);
    pg.popMatrix();
    this.flushGL(pg);
    let settle = constrain((this.turn - 0.55) / 0.45, 0, 1);
    if (this.turn < 0) settle = 1;
    const capacity = 0.64;
    if (this.fill < 1) {
      pg.pushMatrix();
      if (this.turn < 0 || t >= 1) pg.scale(1, -1, 1);
      const base = lerp(this.heightFor(1 - capacity), 0, settle);
      if (settle === 0) this.pile(pg, 1.65, base, -0.22);
      else this.pile(pg, base, lerp(1.65, this.heightFor(capacity * (1 - this.fill)), settle), 0);
      pg.popMatrix();
    }
    const floor = this.heightFor(1 - capacity * this.fill);
    const mound = min(0.22, this.fill * 2);
    if (this.fill > 0) this.pile(pg, 1.65, floor, -mound);
    pg.resetShader();
    if (this.fill < 1 && settle === 1) {
      pg.noLights();
      pg.strokeWeight(0.014);
      pg.beginShape(POINTS);
      this.grains.setSeed(34);
      for (let i = 0; i < 320; i++) {
        const f = (this.grains.nextFloat() + this.since * 2.2) % 1;
        const y = f * f * (floor - mound);
        pg.stroke(255, 155 + 97 * this.grains.nextFloat(), 56 + 120 * this.grains.nextFloat());
        pg.vertex(this.grains.nextGaussian() * 0.009, y, this.grains.nextGaussian() * 0.009);
      }
      pg.endShape();
      pg.lights();
    }
    pg.noStroke();
    pg.shader(this.mat);
    this.mat.set('part', 2);
    pg.shape(this.glass);
    this.flushGL(pg);
    pg.resetShader();
    pg.popMatrix();
    pg.noLights();
  }
}
