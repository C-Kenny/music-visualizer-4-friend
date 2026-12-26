import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  HALF_PI,
  HSB,
  PGraphics,
  PI,
  RGB,
  TWO_PI,
  atan2,
  constrain,
  cos,
  dist,
  int,
  lerp,
  map,
  max,
  nf,
  sin,
  sqrt,
} from '../processing/index';

// Worm Colony Scene - state 10
//
// A colony of neon worms slithers across a dark screen.
// Each worm is a chain of glowing segments driven by Perlin-noise wandering.
//
// Audio mapping:
//   Bass   → body thickness pulses, beat-scatter kick
//   Mid    → movement speed and wander energy
//   High   → glow aura intensity + sparkle particles
//   Beat   → flash + radial burst + worms scatter
//
// Controller:
//   L Stick       → lure all worms toward stick (hold)
//   R Stick       → repel worms from stick position (hold)
//   A             → spawn a new worm
//   B             → remove last worm
//   X             → scatter burst (all worms launch outward)
//   Y             → cycle color mode (rainbow / frequency / mono)
//   LT            → slow worms down
//   RT            → turbo mode (speed up)

// ── Worm ─────────────────────────────────────────────────────────────────────

// ── Worm ─────────────────────────────────────────────────────────────────────

export class Worm {
  readonly N = 42;
  readonly SEP = 14.0;

  sx: Float32Array = new Float32Array(this.N);
  sy: Float32Array = new Float32Array(this.N);
  vx = 0;
  vy = 0;

  baseHue = 0;
  hue = 0;
  noiseOff = 0;
  speedMult = 0;

  constructor(x: number, y: number, bHue: number) {
    this.baseHue = bHue;
    this.hue = bHue;
    for (let i = 0; i < this.N; i++) {
      this.sx[i] = x;
      this.sy[i] = y;
    }
    this.vx = app.random(-2, 2);
    this.vy = app.random(-2, 2);
    this.noiseOff = app.random(10000);
    this.speedMult = app.random(0.75, 1.35);
  }

  update(
    pg: PGraphics,
    bass: number,
    mid: number,
    isBeat: boolean,
    lureX: number,
    lureY: number,
    luring: boolean,
    repelX: number,
    repelY: number,
    repelling: boolean,
    speedScale: number,
  ): void {
    const topSpeed = (2.2 + mid * 0.2) * this.speedMult * speedScale;
    const t = animationFrames() * 0.003 + this.noiseOff;
    const wander = app.noise(this.sx[0] * 0.004 + this.noiseOff, this.sy[0] * 0.004 + this.noiseOff * 1.7, t) * TWO_PI * 2.5;

    if (luring) {
      const dx = lureX - this.sx[0];
      const dy = lureY - this.sy[0];
      const d = max(dist(this.sx[0], this.sy[0], lureX, lureY), 1);
      this.vx += stepAt60((dx / d) * 1.4);
      this.vy += stepAt60((dy / d) * 1.4);
    } else if (repelling) {
      const dx = this.sx[0] - repelX;
      const dy = this.sy[0] - repelY;
      const d = max(dist(this.sx[0], this.sy[0], repelX, repelY), 1);
      this.vx += stepAt60((dx / d) * 1.8);
      this.vy += stepAt60((dy / d) * 1.8);
    } else {
      this.vx += stepAt60(cos(wander) * 0.22 * (1 + mid * 0.04));
      this.vy += stepAt60(sin(wander) * 0.22 * (1 + mid * 0.04));
    }

    const spd = dist(0, 0, this.vx, this.vy);
    if (spd > topSpeed) {
      this.vx = (this.vx / spd) * topSpeed;
      this.vy = (this.vy / spd) * topSpeed;
    }

    const mg = 90;
    const edgePush = stepAt60(0.55);
    if (this.sx[0] < mg) this.vx += edgePush;
    if (this.sx[0] > pg.width - mg) this.vx -= edgePush;
    if (this.sy[0] < mg) this.vy += edgePush;
    if (this.sy[0] > pg.height - mg) this.vy -= edgePush;

    this.sx[0] = constrain(this.sx[0] + stepAt60(this.vx), 0, pg.width);
    this.sy[0] = constrain(this.sy[0] + stepAt60(this.vy), 0, pg.height);

    for (let i = 1; i < this.N; i++) {
      const dx = this.sx[i - 1] - this.sx[i];
      const dy = this.sy[i - 1] - this.sy[i];
      const d = dist(this.sx[i - 1], this.sy[i - 1], this.sx[i], this.sy[i]);
      if (d > this.SEP) {
        const pull = (d - this.SEP) / d;
        this.sx[i] += dx * pull;
        this.sy[i] += dy * pull;
      }
    }

    if (isBeat) {
      const ang = app.random(TWO_PI);
      this.vx += cos(ang) * bass * 0.55;
      this.vy += sin(ang) * bass * 0.55;
      this.hue = (this.baseHue + animationFrames() * 0.8 + app.random(40)) % 360;
    }
  }

  draw(pg: PGraphics, bass: number, high: number, isBeat: boolean, colorMode: number): void {
    const pulse = 1.0 + bass * 0.13;
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    for (let i = this.N - 1; i >= 0; i--) {
      const t = i / (this.N - 1);
      const r = lerp(17, 4, t) * pulse;
      let segHue: number;
      switch (colorMode) {
        case 1:
          segHue = (this.hue + i * 10 + animationFrames() * 0.6) % 360;
          break;
        case 2:
          segHue = map(i, 0, this.N - 1, this.hue, (this.hue + 120) % 360);
          break;
        default:
          segHue = this.hue;
          break;
      }
      const glowR = r * 1.7 + high * 0.4;
      // Both ellipses are concentric. Only tessellate the glow when it
      // extends past the opaque segment drawn immediately over it.
      if (glowR > r * 2) {
        const glowA = lerp(20, 5, t) + high * 0.6;
        pg.fill(segHue, 195, 255, glowA);
        pg.ellipse(this.sx[i], this.sy[i], glowR, glowR);
      }
      pg.fill(segHue, 200, 235);
      pg.ellipse(this.sx[i], this.sy[i], r * 2, r * 2);
      if (r > 6) {
        pg.fill(segHue, 70, 255, 170);
        pg.ellipse(this.sx[i] - r * 0.27, this.sy[i] - r * 0.27, r * 0.65, r * 0.65);
      }
    }
    const headR = 17 * pulse;
    const faceAng = atan2(this.vy, this.vx);
    const perpX = cos(faceAng + HALF_PI);
    const perpY = sin(faceAng + HALF_PI);
    const eyeOff = headR * 0.38;
    const eyeR = headR * 0.34;
    const pupilR = eyeR * 0.52;
    const lookX = cos(faceAng) * pupilR * 0.28;
    const lookY = sin(faceAng) * pupilR * 0.28;
    pg.fill(0, 0, 255);
    pg.ellipse(this.sx[0] + perpX * eyeOff, this.sy[0] + perpY * eyeOff, eyeR * 2, eyeR * 2);
    pg.ellipse(this.sx[0] - perpX * eyeOff, this.sy[0] - perpY * eyeOff, eyeR * 2, eyeR * 2);
    pg.fill(0, 0, 0);
    pg.ellipse(this.sx[0] + perpX * eyeOff + lookX, this.sy[0] + perpY * eyeOff + lookY, pupilR, pupilR);
    pg.ellipse(this.sx[0] - perpX * eyeOff + lookX, this.sy[0] - perpY * eyeOff + lookY, pupilR, pupilR);
    pg.colorMode(RGB, 255);
  }

  scatter(): void {
    const ang = app.random(TWO_PI);
    this.vx += cos(ang) * 14;
    this.vy += sin(ang) * 14;
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}

export class DirtParticle {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  life = 0;
  maxLife = 0;
  hue = 0;
  constructor(x: number, y: number, hue: number) {
    this.x = x;
    this.y = y;
    this.hue = hue;
    const ang = app.random(-PI, 0);
    const spd = app.random(3, 12);
    this.vx = cos(ang) * spd;
    this.vy = sin(ang) * spd;
    this.maxLife = this.life = app.random(20, 50);
  }
  update(): boolean {
    this.vy += stepAt60(0.4);
    this.x += stepAt60(this.vx);
    this.y += stepAt60(this.vy);
    this.life -= stepAt60(1);
    return this.life > 0;
  }
  draw(pg: PGraphics): void {
    const t = this.life / this.maxLife;
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    pg.fill(this.hue, 180, 255, t * 180);
    pg.ellipse(this.x, this.y, t * 6, t * 6);
    pg.colorMode(RGB, 255);
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}

export class WormScene extends IScene {
  worms: Worm[] = [];
  particles: DirtParticle[] = [];

  readonly MAX_WORMS = 12;
  readonly START_WORMS = 6;
  colorM = 1;
  speedS = 1.0;
  beatRing = 0;
  beatGlow = 0;

  luring = false;
  repelling = false;
  lureX = 0;
  lureY = 0;
  repelX = 0;
  repelY = 0;

  constructor() {
    super();
    for (let i = 0; i < this.START_WORMS; i++) this.addWorm(1280, 720);
  }

  addWorm(w: number, h: number): void {
    if (this.worms.length >= this.MAX_WORMS) return;
    const hue = (this.worms.length * 53 + app.random(20)) % 360;
    const x = app.random(w * 0.2, w * 0.8);
    const y = app.random(h * 0.2, h * 0.8);
    this.worms.push(new Worm(x, y, hue));
  }

  removeWorm(): void {
    if (this.worms.length > 1) this.worms.splice(this.worms.length - 1, 1)[0];
  }

  scatter(): void {
    for (const w of this.worms) w.scatter();
    this.spawnParticles(1280 / 2.0, 720 / 2.0, 30, 280);
  }

  spawnParticles(x: number, y: number, count: number, hue: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push(new DirtParticle(x + app.random(-80, 80), y + app.random(-20, 20), (hue + app.random(-30, 30) + 360) % 360));
    }
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    const isBeat = beatOnce();
    const fftSize = app.audio.fft.avgSize();
    const bassEnd = max(1, int(fftSize * 0.18));
    const midEnd = max(bassEnd + 1, int(fftSize * 0.52));

    let bass = 0;

    let mid = 0;

    let high = 0;
    for (let i = 0; i < bassEnd; i++) bass += app.audio.fft.getAvg(i);
    for (let i = bassEnd; i < midEnd; i++) mid += app.audio.fft.getAvg(i);
    for (let i = midEnd; i < fftSize; i++) high += app.audio.fft.getAvg(i);
    bass /= bassEnd;
    mid /= max(1, midEnd - bassEnd);
    high /= max(1, fftSize - midEnd);

    pg.background(8, 18, 8);

    if (isBeat) {
      this.beatGlow = 1.0;
      this.beatRing = 0;
      for (const w of this.worms) this.spawnParticles(w.sx[0], w.sy[0], 3, w.hue);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (!p.update()) {
        this.particles.splice(i, 1)[0];
        continue;
      }
      p.draw(pg);
    }
    for (const w of this.worms) {
      w.update(pg, bass, mid, isBeat, this.lureX, this.lureY, this.luring, this.repelX, this.repelY, this.repelling, this.speedS);
      w.draw(pg, bass, high, isBeat, this.colorM);
    }

    if (this.luring) {
      pg.colorMode(HSB, 360, 255, 255, 255);
      pg.stroke(90, 220, 255, 180);
      pg.strokeWeight(2);
      pg.noFill();
      pg.ellipse(this.lureX, this.lureY, 28, 28);
      pg.line(this.lureX - 18, this.lureY, this.lureX + 18, this.lureY);
      pg.line(this.lureX, this.lureY - 18, this.lureX, this.lureY + 18);
      pg.colorMode(RGB, 255);
      pg.noStroke();
    }
    if (this.repelling) {
      pg.colorMode(HSB, 360, 255, 255, 255);
      pg.stroke(0, 220, 255, 180);
      pg.strokeWeight(2);
      pg.noFill();
      pg.ellipse(this.repelX, this.repelY, 28, 28);
      pg.line(this.repelX - 14, this.repelY - 14, this.repelX + 14, this.repelY + 14);
      pg.line(this.repelX - 14, this.repelY + 14, this.repelX + 14, this.repelY - 14);
      pg.colorMode(RGB, 255);
      pg.noStroke();
    }

    const modeNames: string[] = ['Mono', 'Rainbow', 'Gradient'];
    app.sceneHUD(pg, 'Worm Colony', [
      'Worms: ' + this.worms.length + '/' + this.MAX_WORMS + '  (A add / B remove)',
      'Color: ' + modeNames[this.colorM] + '  (Y)   Speed: ' + nf(this.speedS, 1, 2) + '  (LT/RT)',
      'bass:' + nf(bass, 1, 1) + '  mid:' + nf(mid, 1, 1) + '  high:' + nf(high, 1, 1),
    ]);

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    this.luring = sqrt(lx * lx + ly * ly) > 0.18;
    if (this.luring) {
      this.lureX = c.lx;
      this.lureY = c.ly;
    }
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);
    this.repelling = sqrt(rx * rx + ry * ry) > 0.18;
    if (this.repelling) {
      this.repelX = c.rx;
      this.repelY = c.ry;
    }
    if (c.isConnected()) this.speedS = map(c.triggerAxis, -1, 1, 0.3, 2.2);
    if (c.aJustPressed) this.addWorm(1280, 720);
    if (c.bJustPressed) this.removeWorm();
    if (c.xJustPressed) this.scatter();
    if (c.yJustPressed) this.colorM = (this.colorM + 1) % 3;
  }

  getCodeLines(): string[] {
    return ['=== Worm Colony ===', '// Neon worms via Perlin-noise wandering', 'Bass drives thickness; Mid drives speed; High drives aura'];
  }

  onEnter(): void {
    app.g.background(8, 18, 8);
  }
  onExit(): void {}
  handleKey(k: string): void {
    if (k === 'a') this.addWorm(1280, 720);
    if (k === 'b') this.removeWorm();
    if (k === 'x') this.scatter();
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
