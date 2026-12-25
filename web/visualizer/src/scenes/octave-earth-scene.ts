import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { fastCos, fastSin } from '../core/fast-sine';
import { ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import { CENTER, PGraphics, PI, RGB, TWO_PI, constrain, lerp, max, min, sin, sqrt } from '../processing/index';

// A finite fractal landscape. Each octave doubles the frequency, scales
// the amplitude by 0.6 and runs its own clock. The same samples become orbits.
export class OctaveEarthScene extends IScene {
  readonly controls: SceneParam[] = [
    new SceneParam('period', 'Journey seconds', 18, 90, 40),
    new SceneParam('warp', 'Time distortion', 0, 2, 1),
  ];
  journey = 0;
  elapsed = 0;
  low = 0;
  shimmer = 0;
  getParams(): SceneParam[] {
    return this.controls;
  }
  rendersEveryFrame(): boolean {
    return true;
  }
  onEnter(): void {
    this.journey = this.elapsed = 0;
    this.low = this.shimmer = 0;
  }
  onExit(): void {}
  handleKey(k: string): void {}
  applyController(c: Controller): void {}
  getControllerLayout(): ControllerLayout[] {
    return null;
  }
  getCodeLines(): string[] {
    return ['Octave Earth', 'frequency *= 2', 'amplitude *= 0.60', 'sum += amplitude * sin(phase)'];
  }
  smoothStep(a: number, b: number, x: number): number {
    const u = constrain((x - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  }
  drawScene(pg: PGraphics): void {
    const dt = frameClock.frameSeconds;
    this.journey = (this.journey + dt / this.controls[0].value) % 1.0;
    this.elapsed += dt;
    const t = this.elapsed;
    const stage = this.journey * 40;
    this.low = lerp(this.low, constrain(app.analyzer.bass, 0, 1), ease(0.12));
    this.shimmer = lerp(this.shimmer, constrain(app.analyzer.high, 0, 1), ease(0.16));
    const detail = this.smoothStep(2, 12, stage) * (1 - this.smoothStep(34, 40, stage));
    const land = this.smoothStep(6, 15, stage) * (1 - this.smoothStep(32, 38, stage));
    const bend = this.smoothStep(16, 24, stage) * (1 - this.smoothStep(31, 36, stage));
    const warp = bend * this.controls[1].value;
    pg.pushStyle();
    pg.pushMatrix();
    pg.colorMode(RGB, 255);
    pg.background(0xff050920 | 0);
    pg.translate(pg.width * 0.5, pg.height * 0.5);
    pg.scale(pg.height / 720.0);
    const span = (360.0 * pg.width) / pg.height;
    pg.noStroke();
    pg.ellipseMode(CENTER);
    const sunY = -94 * (1 - bend);
    for (let i = 50; i > 0; i--) {
      const d = i * 19;
      pg.fill(app.g.lerpColor(0xffc43e70 | 0, 0xff5131d2 | 0, bend), land * 6);
      pg.ellipse(0, sunY, d, d);
    }
    for (let i = 1; i < 380; i++) {
      const d = 1 + (i % 9 === 0 ? 2 : 0);
      pg.fill(0xffc6f8ff | 0, land * (105 + 70 * sin(i + t * 2) + 65 * this.shimmer));
      pg.ellipse(span * sin(Math.fround(i * Math.fround(74.31))), 360 * sin(Math.fround(i * Math.fround(31.13))), d, d);
    }
    const sun = 152 * land * (1 + 0.13 * this.low);
    if (sun > 1) {
      for (let i = 0; i < 60; i++) {
        const a = (i / 59.0) * 2 - 1;
        const w = sun * sqrt(max(0, 1 - a * a));
        pg.fill(app.g.lerpColor(0xfffff9b0 | 0, 0xffff4679 | 0, i / 59.0));
        pg.rect(-w * 0.5, sunY + a * sun * 0.5, w, sun / 59 + 0.6);
      }
    }
    // Bend an open strip into a circle. The two endpoints share phase.
    const arc = PI * bend;
    const baseRadius = lerp(span + 4, 190, bend) / max(0.001, arc);
    const samples = min(2048, max(800, pg.width));
    for (let row = 0; row < 33; row++) {
      const z = row / 32.0;
      if (z > land + 0.001) break;
      const alpha = row === 0 ? 1 : this.smoothStep(z - 0.031, z, land);
      const depth = lerp(0, -38 + z * 352, land);
      let ink = app.g.lerpColor(0xffff956c | 0, 0xffe445a9 | 0, min(1, z * 3));
      if (z > 0.33) ink = app.g.lerpColor(0xffe445a9 | 0, 0xff36ffe9 | 0, (z - 0.33) / 0.67);
      ink = app.g.lerpColor(0xff68fdf0 | 0, ink, land);
      pg.strokeWeight(row === 0 ? 2.6 : 1.45);
      pg.noFill();
      pg.stroke(ink, alpha * (235 - 60 * z));
      // The same for every point in the row: worked out once, not per point.
      const rowSway = bend * 0.13 * fastSin(t * 0.55 + z * 5);
      pg.beginShape();
      // Up to 800,000 sines a frame: fastSin (lookup table) is about 3.4x
      // quicker here and moves no point by a visible amount.
      for (let j = 0; j <= samples; j++) {
        const u = (2.0 * j) / samples - 1;
        let phi = u * TWO_PI;
        const clock = t * 0.86 - z * 2.4 + warp * 0.65 * fastSin(3 * phi - t + z * 4);
        let v = 0;
        let amp = (82 + this.low * 24) * (1 - 0.52 * land);
        for (let k = 0; k <= 8; k++) {
          if (k > 8 * detail + 1) break;
          v += amp * constrain(1 + 8 * detail - k, 0, 1) * fastSin(phi + clock * (1 + 0.28 * k) + k * k * 1.73);
          phi *= 2;
          amp *= 0.6; // fps-ok: spatial octave ratio, reset for each vertex
        }
        const h = depth + v;
        let x = u * (span + 4);
        let y = h;
        if (arc > 0.001) {
          const angle = u * arc + rowSway;
          const radius = baseRadius + lerp(-h, 110 + h, bend);
          x = radius * fastSin(angle);
          y = baseRadius * (1 - bend) - radius * fastCos(angle);
        }
        pg.vertex(x, y);
      }
      pg.endShape();
    }
    pg.popMatrix();
    pg.popStyle();
  }
}
