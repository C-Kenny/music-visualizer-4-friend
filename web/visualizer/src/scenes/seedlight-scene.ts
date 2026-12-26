import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  CENTER,
  CLOSE,
  PGraphics,
  PI,
  RGB,
  TRIANGLE_FAN,
  TWO_PI,
  atan2,
  constrain,
  cos,
  exp,
  floor,
  int,
  lerp,
  max,
  min,
  sin,
  sqrt,
} from '../processing/index';

// Mathematics of Existence II. A sunflower model, then a deliberate
// distortion. At 135 degrees the ninth seed repeats the first bearing.
// Near the golden angle, links 21 and 34 indices apart wind opposite ways.
export class SeedlightScene extends IScene {
  readonly count = 720;
  readonly sx: Float32Array = new Float32Array(this.count);
  readonly sy: Float32Array = new Float32Array(this.count);
  readonly knobs: SceneParam[] = [
    new SceneParam('period', 'Cycle seconds', 20, 80, 32),
    new SceneParam('offset', 'Angle offset (degrees)', -0.5, 0.5, 0),
    new SceneParam('twist', 'Spiral distortion', 0, 2, 1),
    new SceneParam('shape', 'Shape (0 auto, 1 round, 5 line)', 0, 5, 0),
    new SceneParam('zoom', 'Zoom', 0.55, 2.2, 1),
    new SceneParam('turn', 'Rotation', -PI, PI, 0),
  ];
  readonly sticks: SceneParam[] = [this.knobs[5], this.knobs[4], this.knobs[2], this.knobs[3], this.knobs[0]];
  // Corresponding perimeter points let each seed change silhouette in place.
  readonly steps = 24;
  readonly gx: Float32Array[] = Array.from({ length: 5 }, () => new Float32Array(this.steps));
  readonly gy: Float32Array[] = Array.from({ length: 5 }, () => new Float32Array(this.steps));
  constructor() {
    super();
    // OriginalScene.drawBezierFins control points, recentered and traced
    // clockwise. The final segment traverses the inner edge in reverse.
    const px: Float32Array = Float32Array.of(-36, -36, 32, 68, 68, 20, -22, -22, -22, -10, -36, -36);
    const py: Float32Array = Float32Array.of(-126, -126, -118, -52, -52, -74, -52, -52, -52, -88, -126, -126);
    for (let j = 0; j < this.steps; j++) {
      const a = (TWO_PI * j) / this.steps - 2.15;
      this.gx[0][j] = 0.5 * cos(a);
      this.gy[0][j] = 0.5 * sin(a);
      for (let type = 1; type <= 2; type++) {
        const sides = type === 1 ? 4 : 3;
        const pos = (j * sides) / this.steps;
        const start = (floor(pos) * TWO_PI) / sides - 2.15;
        const endAngle = start + TWO_PI / sides;
        this.gx[type][j] = 0.69 * lerp(cos(start), cos(endAngle), pos - floor(pos));
        this.gy[type][j] = 0.69 * lerp(sin(start), sin(endAngle), pos - floor(pos));
      }
      const k = int(j / 8) * 4;
      const u = (j % 8) / 8.0;
      this.gx[3][j] = (app.bezierPoint(px[k], px[k + 1], px[k + 2], px[k + 3], u) - 3) / 74;
      this.gy[3][j] = (app.bezierPoint(py[k], py[k + 1], py[k + 2], py[k + 3], u) + 78) / 74;
      this.gx[4][j] = 1.12 * cos(a);
      this.gy[4][j] = 0.078 * sin(a);
    }
  }
  drawSeed(pg: PGraphics, i: number, d: number, ink: number, shapeMix: number, turn: number): void {
    const x = this.sx[i];
    const y = this.sy[i];
    pg.fill(ink, 38 * (1 - min(1, shapeMix)));
    if (shapeMix < 1) pg.ellipse(x, y, d * 1.7, d * 1.7);
    pg.fill(ink);
    if (shapeMix <= 0) pg.ellipse(x, y, d, d);
    else {
      const from = min(3, floor(shapeMix));
      const blend = shapeMix - from;
      const c = d * cos(turn);
      const s = d * sin(turn);
      // The round, square and triangle outlines wind around the centre
      // in order. The fin can fold inward, so keep GLU for that morph.
      const fan = shapeMix <= 2;
      if (fan) {
        pg.beginShape(TRIANGLE_FAN);
        pg.vertex(x, y);
      } else pg.beginShape();
      const vertices = fan ? this.steps + 1 : this.steps;
      for (let k = 0; k < vertices; k++) {
        const j = k === this.steps ? 0 : k;
        const u = lerp(this.gx[from][j], this.gx[from + 1][j], blend);
        const v = lerp(this.gy[from][j], this.gy[from + 1][j], blend);
        pg.vertex(x + c * u - s * v, y + s * u + c * v);
      }
      if (fan) pg.endShape();
      else pg.endShape(CLOSE);
    }
    if (shapeMix < 1) {
      pg.fill(0xfffffbdd | 0, 180 * (1 - shapeMix));
      pg.ellipse(x - d * 0.14, y - d * 0.19, d * 0.3, d * 0.3);
    }
  }
  phase = 0;
  pulse = 0;
  glint = 0;
  mids = 0;
  rotation = 0;
  zoom = 0;
  twist = 0;
  beatAge = 0;
  getParams(): SceneParam[] {
    return this.knobs;
  }
  rendersEveryFrame(): boolean {
    return true;
  }
  onEnter(): void {
    this.phase = 0;
    this.pulse = this.glint = this.mids = 0;
    this.rotation = this.knobs[5].value;
    this.zoom = this.knobs[4].value;
    this.twist = this.knobs[2].value;
    this.beatAge = 2;
  }
  onExit(): void {}
  handleKey(k: string): void {}
  applyController(c: Controller): void {
    routeParamsToSticks(c, this.sticks, false);
    if (c.aJustPressed) this.beatAge = 0;
    if (c.bJustPressed) for (const knob of this.knobs) knob.reset();
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', 'Rotate / zoom'),
      new ControllerLayout('RStick', 'Twist / shape'),
      new ControllerLayout('LT', 'Shorter cycle'),
      new ControllerLayout('RT', 'Longer cycle'),
      new ControllerLayout('A', 'Send wave'),
      new ControllerLayout('B', 'Reset controls'),
    ];
  }
  getCodeLines(): string[] {
    return ['Seedlight', 'radius = spacing * sqrt(n)', 'golden angle = 180 * (3 - sqrt(5))'];
  }
  ramp(a: number, b: number, t: number): number {
    const q = constrain((t - a) / (b - a), 0, 1);
    return q * q * (3 - 2 * q);
  }
  drawScene(pg: PGraphics): void {
    this.phase = (this.phase + frameClock.frameSeconds / this.knobs[0].value) % 1.0;
    const t = this.phase * 32;
    this.pulse = lerp(this.pulse, constrain(app.analyzer.bass, 0, 1), ease(0.14));
    this.glint = lerp(this.glint, constrain(app.analyzer.high, 0, 1), ease(0.18));
    this.mids = lerp(this.mids, constrain(app.analyzer.mid, 0, 1), ease(0.11));
    this.rotation = lerp(this.rotation, this.knobs[5].value, ease(0.15));
    this.zoom = lerp(this.zoom, this.knobs[4].value, ease(0.15));
    this.twist = lerp(this.twist, this.knobs[2].value, ease(0.14));
    this.beatAge = beatOnce() ? 0 : min(2, this.beatAge + frameClock.frameSeconds);
    const unfold = this.ramp(2, 10, t) * (1 - this.ramp(28, 32, t));
    const flower = this.ramp(8, 13, t) * (1 - this.ramp(25, 30, t));
    const dream = this.ramp(17, 22, t) * (1 - this.ramp(24, 29, t));
    const spin = (TWO_PI * t) / 32;
    const stepAngle = lerp(135, 180 * (3 - sqrt(5)), unfold) + this.knobs[1].value;
    const size = (1 + 0.18 * this.pulse) * (1 + 0.37 * dream);
    pg.pushMatrix();
    pg.pushStyle();
    pg.colorMode(RGB, 255);
    pg.background(0xff030916 | 0);
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    pg.rotate(this.rotation);
    pg.scale(this.zoom * min(pg.height / 720.0, pg.width / 760.0));
    pg.ellipseMode(CENTER);
    pg.noStroke();
    for (let i = 36; i > 0; i--) {
      pg.fill(app.g.lerpColor(0xff0e7068 | 0, 0xff7825ca | 0, dream), 5);
      pg.ellipse(0, 0, i * 25, i * 25);
    }
    for (let i = 1; i <= 260; i++) {
      const a = i * 2.39996 + spin;
      const r = 285 + 490 * (0.5 + 0.5 * sin(i * 32.7 + spin));
      const d = 1.2 + 1.1 * sin(i + spin * 4);
      pg.fill(0xff9eebff | 0, 90 + 80 * this.glint);
      pg.ellipse(r * cos(a), r * sin(a), d, d);
    }
    if (flower > 0.001) {
      // Three overlapping whorls of tapered facets.
      for (let layer = 2; layer >= 0; layer--) {
        for (let i = 0; i < 34; i++) {
          const a = (TWO_PI * (i + layer * 0.39)) / 34 + spin + 0.11 * sin(3 * spin + layer) * dream;
          const length = (60 + layer * 39 + 18 * sin(5 * a - 3 * spin)) * flower * (1 + 0.38 * this.mids);
          const root = 196 * size;
          const tip = root + length * size;
          const bend = a + 0.12 * sin(3 * a + spin) * dream;
          const mx = (root + tip) * 0.5 * cos(bend);
          const my = (root + tip) * 0.5 * sin(bend);
          const w = 24 * size * flower;
          for (let side = -1; side <= 1; side += 2) {
            const gold = side < 0 ? 0xfff47b21 | 0 : 0xffffce48 | 0;
            const violet = side < 0 ? 0xff7028cf | 0 : 0xfffa4db0 | 0;
            pg.fill(app.g.lerpColor(gold, violet, dream), flower * (224 - layer * 43));
            pg.triangle(root * cos(a), root * sin(a), mx + side * w * sin(a), my - side * w * cos(a), tip * cos(bend), tip * sin(bend));
          }
        }
      }
    }
    for (let i = 0; i < this.count; i++) {
      const f = i / this.count;
      let r = sqrt(f) * 219 * size;
      let a = spin + (((i * stepAngle) % 360) * PI) / 180;
      const ripple = sin(6 * a + f * 9 - spin * 8);
      const distortion = dream * this.twist + 0.65 * (this.twist - 1) + 0.32 * this.mids;
      a += distortion * (1.4 * f + 0.06 * ripple);
      r *= 1 + 0.095 * distortion * ripple;
      this.sx[i] = r * cos(a);
      this.sy[i] = r * sin(a);
    }
    for (let stride = 21; stride <= 34; stride += 13) {
      const start = stride === 21 ? 10 : 13;
      const strength = this.ramp(start, start + 1, t) * (1 - this.ramp(start + 3, start + 5, t));
      if (strength <= 0) continue;
      pg.strokeWeight(1.5);
      for (let i = stride; i < this.count; i++) {
        pg.stroke(stride === 21 ? 0xff64fff0 | 0 : 0xffffd675 | 0, strength * (110 + 90 * cos(i * 0.018 - spin * 15)));
        pg.line(this.sx[i - stride], this.sy[i - stride], this.sx[i], this.sy[i]);
      }
    }
    pg.noStroke();
    for (let i = 0; i < this.count; i++) {
      const f = i / this.count;
      const light = 0.5 + 0.5 * cos(22 * sqrt(f) - spin * 12);
      // A soft crest crosses the disk in 360 ms, independent of cycle speed.
      const distanceToWave = (sqrt(f) + 0.24 - 2.8 * this.beatAge) * 4;
      const wave = exp(-distanceToWave * distanceToWave);
      const d = size * (4 + 6 * unfold + 3 * light + 4 * this.glint) * (1 + 0.48 * wave);
      const amber = app.g.lerpColor(0xffff9b39 | 0, 0xfffff6b7 | 0, light);
      const ocean = app.g.lerpColor(0xff11698b | 0, 0xff55ffe7 | 0, light);
      let ink = app.g.lerpColor(amber, ocean, this.ramp(0.04, 0.85, f));
      ink = app.g.lerpColor(ink, app.g.lerpColor(0xffe835b7 | 0, 0xff95ffff | 0, light), dream);
      // A wave of shapes travels from the heart to the tips.
      const local = t - 1.8 * f;
      let morph =
        this.ramp(9, 11, local) +
        this.ramp(12, 14, local) +
        this.ramp(15, 17, local) +
        this.ramp(20, 22, local) -
        this.ramp(23, 25, local) -
        3 * this.ramp(25, 29, local);
      // Ease out of the automatic cycle so small idle knob drift cannot snap every seed to round.
      morph = lerp(morph, max(0, this.knobs[3].value - 1), this.ramp(0, 1, this.knobs[3].value));
      const bearing = atan2(this.sy[i], this.sx[i]);
      const turn = bearing + spin * 2 + f * 3 + this.pulse * 0.75;
      morph = constrain(morph, 0, 4);
      // Selected seeds open into opposing leaves around a luminous core.
      const bloom = this.ramp(0.12, 0.85, this.mids + 0.85 * wave);
      if (i % 5 === 0 && bloom > 0.01) {
        pg.pushMatrix();
        pg.translate(this.sx[i], this.sy[i]);
        pg.rotate(turn);
        pg.fill(app.g.lerpColor(ink, 0xff8e6aff | 0, 0.5), 190 * bloom);
        for (let side = 0; side < 2; side++) {
          pg.rotate(PI);
          const span = d * bloom;
          pg.triangle(0.3 * d, 0, 0.7 * d, -0.42 * span, 0.45 * d + 0.95 * span, 0.22 * span);
        }
        pg.popMatrix();
      }
      this.drawSeed(pg, i, d, app.g.lerpColor(ink, 0xfffffde2 | 0, 0.8 * wave), morph, turn);
      if (i % 5 === 0 && bloom > 0.01) {
        pg.fill(0xfffffde2 | 0, 235 * bloom);
        pg.ellipse(this.sx[i], this.sy[i], 0.38 * d, 0.38 * d);
      }
    }
    pg.popStyle();
    pg.popMatrix();
  }
}
