import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import {
  CENTER,
  CLOSE,
  PGraphics,
  PI,
  RGB,
  TWO_PI,
  abs,
  constrain,
  cos,
  exp,
  floor,
  int,
  max,
  min,
  pow,
  round,
  sin,
} from '../processing/index';

// M Plus One Museum. The five exhibits share a fixed projection and brass
// proscenium. A closing pair of doors hides each change of perspective.
export class MuseumScene extends IScene {
  readonly knobs: SceneParam[] = [
    new SceneParam('room', 'Gallery (0 tour)', 0, 5, 0),
    new SceneParam('visit', 'Seconds per room', 6, 36, 14),
  ];
  readonly driftInk: Int32Array = Int32Array.of(0xff10142a | 0, 0xff3558ac | 0, 0xfffffae5 | 0, 0xffedb14a | 0);
  tour = 0;
  motion = 0;
  pulse = 0;
  getParams(): SceneParam[] {
    return this.knobs;
  }
  // Hidden 2026-12-19: the user judged this proof of concept no longer
  // relevant. Code kept; reachable via .devscene and the web picker.
  rendersEveryFrame(): boolean {
    return true;
  }
  onEnter(): void {
    this.tour = this.motion = this.pulse = 0;
  }
  onExit(): void {}
  handleKey(k: string): void {}
  applyController(c: Controller): void {}
  getCodeLines(): string[] {
    return ['M + 1 Museum', 'Ames / Steps / Drift / Eye / Droste'];
  }
  getControllerLayout(): ControllerLayout[] {
    return null;
  }

  drawScene(pg: PGraphics): void {
    const dt = frameClock.frameSeconds;
    this.tour = (this.tour + dt / this.knobs[1].value) % 5;
    this.motion = (this.motion + dt) % 840;
    this.pulse = beatOnce() ? 1 : this.pulse * exp(-6 * dt);
    const selected = round(this.knobs[0].value);
    const room = selected === 0 ? floor(this.tour) : selected - 1;
    pg.pushStyle();
    pg.pushMatrix();
    pg.colorMode(RGB, 255);
    pg.rectMode(CENTER);
    pg.ellipseMode(CENTER);
    pg.noStroke();
    pg.background(0xff0c1422 | 0);
    pg.translate(pg.width / 2.0, pg.height / 2.0);
    const unit = min(pg.width / 960.0, pg.height / 540.0);
    pg.scale(unit);
    const edge = pg.width / (2 * unit);
    // Receding ribs and illuminated floor strips.
    for (let i = 12; i >= 0; i--) {
      const w = 396 + i * i * 3;
      pg.fill(i % 2 === 0 ? 0xff17293a | 0 : 0xff233749 | 0);
      pg.rect(0, 0, 2 * w, w * 1.1);
      pg.fill(0xffecc688 | 0, 110 + 90 * app.analyzer.high);
      pg.rect(0, w * 0.55, w * 1.6, 2);
    }
    pg.fill(0xffd5ae70 | 0);
    pg.rect(0, 0, 766, 414);
    pg.fill(0xff0f192b | 0);
    pg.rect(0, 0, 760, 408);
    switch (room) {
      case 0:
        this.ames(pg);
        break;
      case 1:
        this.stairs(pg);
        break;
      case 2:
        this.drift(pg);
        break;
      case 3:
        this.sculpture(pg);
        break;
      case 4:
        this.droste(pg);
        break;
    }
    const phase = this.tour % 1;
    const gate = selected === 0 ? max(0, 1 - min(phase, 1 - phase) * this.knobs[1].value * 2) : 0;
    if (gate > 0) {
      const span = edge * gate * gate;
      for (let side = -1; side <= 1; side += 2) {
        pg.fill(0xff142134 | 0);
        pg.rect(side * (edge - span / 2), 0, span + 2, pg.height / unit);
        pg.fill(0xffd5ae70 | 0);
        pg.rect(side * (edge - span), 0, 3, pg.height / unit);
      }
    }
    for (let i = 0; i < 5; i++) {
      pg.fill(i === room ? 0xffffd390 | 0 : 0xff536579 | 0);
      pg.rect((i - 2) * 21, -236, 14, 4);
    }
    pg.popMatrix();
    pg.popStyle();
  }

  marble(pg: PGraphics, x: number, y: number, r: number, ink: number): void {
    pg.fill(ink, 45);
    pg.circle(x, y, r * 2.4);
    pg.fill(ink);
    pg.circle(x, y, r * 2);
    pg.fill(0xffffffff | 0, 190);
    pg.circle(x - r * 0.32, y - r * 0.37, r * 0.48);
  }

  // Interpolate from forced perspective to a plan view with equal radii.
  ames(pg: PGraphics): void {
    const reveal = constrain(1.8 * sin((this.motion * TWO_PI) / 14 - 2), 0, 1);
    pg.fill(0xff426076 | 0);
    pg.quad(-310, -160, 310, -160, 310, 75 - 190 * reveal, -310, 75);
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 12; i++) {
        pg.fill((i + j) % 2 === 0 ? 0xffadc5bd | 0 : 0xff294051 | 0);
        pg.beginShape();
        for (let k = 0; k < 4; k++) {
          const u = (i + (k === 1 || k === 2 ? 1 : 0)) / 12.0;
          const v = (j + (k >= 2 ? 1 : 0)) / 6.0;
          pg.vertex((u - 0.5) * (620 + 120 * v), 75 + 118 * v - 190 * reveal * u * (1 - v));
        }
        pg.endShape(CLOSE);
      }
    for (let i = -1; i <= 1; i += 2) {
      const x = i * 241 * cos((this.motion * TWO_PI) / 7);
      const r = 47 + x * 0.12 * (1 - reveal);
      const y = 99 - 150 * reveal * (0.5 + x / 620) - r - 24 * this.pulse;
      this.marble(pg, x, y + i * 22, r, i < 0 ? 0xffff9669 | 0 : 0xff6ee5de | 0);
    }
  }

  // Each slab has a visible riser. A closed projected diamond hides the
  // missing height at the joins. The bead hops onto each successive tread.
  stairs(pg: PGraphics): void {
    const step = (this.motion * 4) % 32;
    for (let i = 0; i < 32; i++) {
      const a = i / 8.0;
      const x = 260 * (abs(a - 2) - 1);
      const y = 114 * (1 - abs(((a + 1) % 4) - 2));
      pg.fill(0xff39536a | 0);
      pg.rect(x, y + 25, 65, 51);
      pg.fill(0xffedbd79 | 0);
      pg.rect(x, y + 5, 65, 9);
      pg.fill(0xffede3c6 | 0);
      pg.rect(x, y, 65, 15);
    }
    const a = step / 8;
    this.marble(
      pg,
      260 * (abs(a - 2) - 1),
      114 * (1 - abs(((a + 1) % 4) - 2)) - 24 - 18 * sin(PI * (step % 1)),
      15 + 4 * this.pulse,
      0xffff795a | 0,
    );
  }

  // Deliberately stationary. Alternating luminance order reverses drift.
  drift(pg: PGraphics): void {
    for (let i = -2; i <= 2; i++)
      for (let j = -1; j <= 1; j++) {
        const x = i * 145;
        const y = j * 133;
        for (let ring = 3; ring > 0; ring--) {
          const r = ring * 21;
          for (let k = 0; k < 48; k++) {
            const a = (k * TWO_PI) / 48;
            const b = ((k + 1) * TWO_PI) / 48;
            pg.fill(this.driftInk[((i + j + ring) % 2 === 0 ? k : 48 - k) % 4]);
            pg.quad(
              x + r * cos(a),
              y + r * sin(a),
              x + r * cos(b),
              y + r * sin(b),
              x + (r - 21) * cos(b),
              y + (r - 21) * sin(b),
              x + (r - 21) * cos(a),
              y + (r - 21) * sin(a),
            );
          }
        }
      }
  }

  // Scatter beads along sight lines. Only the frontal view resolves an eye.
  sculpture(pg: PGraphics): void {
    const angle = 1.15 * pow(sin((this.motion * PI) / 7), 3);
    for (let i = 0; i < 288; i++) {
      const a = (i * TWO_PI) / 96;
      const x = i < 192 ? 276 * cos(a) : 85 * cos(a);
      const y = i < 192 ? (128 - int(i / 96) * 15) * sin(a) * abs(sin(a)) : 85 * sin(a);
      const z = 175 * sin(i * 93.7);
      pg.fill(i < 192 ? 0xfff4c285 | 0 : 0xff66dfdc | 0);
      pg.circle(x * cos(angle) + z * sin(angle), y + z * 0.3 * sin(angle), 7 + 3 * app.analyzer.mid);
    }
    this.marble(pg, 0, 0, 26 + 7 * this.pulse, 0xff66dfdc | 0);
  }

  droste(pg: PGraphics): void {
    const zoom = pow(2, (this.motion / 3) % 1);
    for (let i = 0; i < 9; i++) {
      const w = (370 * zoom) / pow(2, i);
      if (w > 370) continue;
      pg.fill(0xffe5b878 | 0);
      pg.rect(0, 0, 2 * w, w);
      pg.fill(0xff22394b | 0);
      pg.rect(0, 0, 1.95 * w, 0.95 * w);
      pg.fill(0xff101b2a | 0);
      pg.quad(-w * 0.96, w * 0.47, w * 0.96, w * 0.47, w * 0.5, w * 0.25, -w * 0.5, w * 0.25);
      this.marble(pg, -w * 0.72, w * 0.16, w * 0.09, 0xfffb9668 | 0);
      this.marble(pg, w * 0.72, w * (0.16 - 0.08 * this.pulse), w * 0.09, 0xff62e3d7 | 0);
    }
  }
}
