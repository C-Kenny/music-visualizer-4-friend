import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { Every, TUNED_AT_FPS, animationFrames, beatOnce, decay, ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { HSB, PGraphics, TWO_PI, constrain, cos, int, lerp, map, max, min, nf, sin } from '../processing/index';
import { GarbageFreeBezierFill } from './garbage-free-bezier-fill';

/**
 * VoidBloomScene - Scene 26
 *
 * A cosmic bloom that pulses to music.
 * Audio-driven petal arms radiate from a glowing core, surrounded by
 * orbiting rings, drifting particles and a twinkling star field.
 *
 * Audio mapping:
 *   bass              → core glow radius, petal scale, ring breath
 *   mid               → rotation speed modifier
 *   high              → star twinkle intensity
 *   isBeat            → hue shift, ripple ring, particle burst
 *   spectrum[0..22]   → individual petal amplitudes
 *
 * Keyboard:
 *   [ / ]   petal count −/+
 *   C       cycle palette (Nebula / Solar / Ocean / Crimson)
 *   Z / z   zoom out / in
 *   S       toggle star field
 *   R       reset
 *   Space   particle burst
 *
 * Controller:
 *   L Stick     pan
 *   R Stick Y   zoom
 *   A           particle burst
 *   B           cycle palette
 *   Y           cycle petal count (4 → 6 → … → 16 → 4)
 *   X           toggle stars
 */
export class VoidBloomScene extends IScene {
  // ── Parameters ──────────────────────────────────────────────────────────────
  numPetals = 8;
  palette = 0; // 0=Nebula  1=Solar  2=Ocean  3=Crimson
  zoom = 1.0;
  panX = 0;
  panY = 0;

  // ── Animation State ──────────────────────────────────────────────────────────
  globalRotation = 0;
  hueShift = 0; // advances on every beat

  // ── Smoothed Audio ───────────────────────────────────────────────────────────
  bassSmooth = 0;
  midSmooth = 0;
  highSmooth = 0;
  beatFlash = 0;

  // ── Beat Ripple ──────────────────────────────────────────────────────────────
  rippleRadius = 0;
  rippleAlpha = 0;

  // ── Star Field ───────────────────────────────────────────────────────────────
  readonly NUM_STARS = 140;
  sx: Float32Array = new Float32Array(this.NUM_STARS);
  sy: Float32Array = new Float32Array(this.NUM_STARS);
  sBri: Float32Array = new Float32Array(this.NUM_STARS);
  sSize: Float32Array = new Float32Array(this.NUM_STARS);
  showStars = true;

  // ── Particles ─────────────────────────────────────────────────────────────────
  readonly MAX_PARTICLES = 300;
  px: Float32Array = new Float32Array(this.MAX_PARTICLES);
  py: Float32Array = new Float32Array(this.MAX_PARTICLES);
  pvx: Float32Array = new Float32Array(this.MAX_PARTICLES);
  pvy: Float32Array = new Float32Array(this.MAX_PARTICLES);
  pa: Float32Array = new Float32Array(this.MAX_PARTICLES); // alpha 0..100
  pSz: Float32Array = new Float32Array(this.MAX_PARTICLES);
  pH: Float32Array = new Float32Array(this.MAX_PARTICLES);
  particleHead = 0;
  petalEmitTimer = new Every(2 / TUNED_AT_FPS); // one tip particle every other 60 fps frame

  rendersEveryFrame(): boolean {
    return true;
  }

  // ────────────────────────────────────────────────────────────────────────────
  constructor() {
    super();
    for (let i = 0; i < this.MAX_PARTICLES; i++) this.pa[i] = 0;
  }

  onEnter(): void {
    this.globalRotation = 0;
    this.bassSmooth = this.midSmooth = this.highSmooth = 0;
    this.beatFlash = 0;
    this.rippleRadius = 0;
    this.rippleAlpha = 0;
    this.hueShift = 0;
    for (let i = 0; i < this.NUM_STARS; i++) {
      this.sx[i] = app.random(app.sceneBuffer.width);
      this.sy[i] = app.random(app.sceneBuffer.height);
      this.sBri[i] = app.random(40, 95);
      this.sSize[i] = app.random(0.6, 2.8);
    }
  }

  onExit(): void {}

  // ── Main Draw ────────────────────────────────────────────────────────────────
  drawScene(pg: PGraphics): void {
    // Smooth audio inputs
    this.bassSmooth = lerp(this.bassSmooth, app.analyzer.bass, ease(0.15));
    this.midSmooth = lerp(this.midSmooth, app.analyzer.mid, ease(0.12));
    this.highSmooth = lerp(this.highSmooth, app.analyzer.high, ease(0.1));

    // Beat response
    if (beatOnce()) {
      this.beatFlash = 0.55;
      this.hueShift = (this.hueShift + 35) % 360;
      this.rippleRadius = 0;
      this.rippleAlpha = 1.0;
      this.spawnBurst(pg.width / 2.0 + this.panX, pg.height / 2.0 + this.panY, 25 + int(this.bassSmooth * 20));
    }
    this.beatFlash *= decay(0.86);
    this.rippleRadius += stepAt60(10 + this.bassSmooth * 18);
    this.rippleAlpha *= decay(0.93);

    // Rotation driven by mid
    this.globalRotation += stepAt60(0.004 * (1.0 + this.midSmooth * 1.8));

    // Continuous slow particle emission from a random petal tip
    if (this.petalEmitTimer.ready()) {
      const base2 = min(pg.width, pg.height) * 0.3 * this.zoom;
      const pIdx = int(app.random(this.numPetals));
      const pAngle = (pIdx * TWO_PI) / this.numPetals + this.globalRotation;
      const bIdx = constrain(int(map(pIdx, 0, this.numPetals, 0, 22)), 0, app.analyzer.spectrum.length - 1);
      const amp = lerp(0.25, 1.0, app.analyzer.spectrum[bIdx]);
      const tipR = base2 * amp * 0.85;
      this.spawnParticle(pg.width / 2.0 + this.panX + cos(pAngle) * tipR, pg.height / 2.0 + this.panY + sin(pAngle) * tipR);
    }

    // ── Scene geometry ────────────────────────────────────────────────────────
    pg.colorMode(HSB, 360, 100, 100, 100);
    pg.background(0, 0, 4);

    this.drawNebulaGlow(pg);
    if (this.showStars) this.drawStars(pg);

    const cx = pg.width / 2.0 + this.panX;
    const cy = pg.height / 2.0 + this.panY;
    const base = min(pg.width, pg.height) * 0.3 * this.zoom;

    this.drawRings(pg, cx, cy, base);

    pg.pushMatrix();
    pg.translate(cx, cy);
    pg.rotate(this.globalRotation);
    this.drawPetals(pg, base);
    pg.popMatrix();

    this.drawCore(pg, cx, cy, base);

    // Ripple ring
    if (this.rippleAlpha > 0.01) {
      const rh = this.getHue(0.5);
      pg.noFill();
      pg.strokeWeight(2.0);
      pg.stroke(rh, 65, 100, this.rippleAlpha * 45);
      pg.ellipse(cx, cy, this.rippleRadius * 2, this.rippleRadius * 2);
      pg.stroke(rh, 50, 100, this.rippleAlpha * 18);
      pg.ellipse(cx, cy, this.rippleRadius * 1.7, this.rippleRadius * 1.7);
    }

    this.updateParticles(pg);

    // Beat flash overlay
    if (this.beatFlash > 0.01) {
      pg.noStroke();
      pg.fill(this.getHue(0.5), 35, 100, this.beatFlash * 10);
      pg.rect(0, 0, pg.width, pg.height);
    }
  }

  // ── Background nebula glow ────────────────────────────────────────────────────
  drawNebulaGlow(pg: PGraphics): void {
    const cx = pg.width / 2.0 + this.panX;
    const cy = pg.height / 2.0 + this.panY;
    const maxR = min(pg.width, pg.height) * 0.5;
    const steps = 14;
    pg.noStroke();
    for (let i = steps; i >= 1; i--) {
      const t = i / steps;
      const r = maxR * t;
      const h = this.getHue(t * 0.7);
      const sat = this.bassSmooth * 35 * t;
      const bri = this.bassSmooth * 18 * t * t;
      pg.fill(h, sat, bri, 85);
      pg.ellipse(cx, cy, r * 2, r * 2);
    }
  }

  // ── Star field ────────────────────────────────────────────────────────────────
  drawStars(pg: PGraphics): void {
    pg.noStroke();
    for (let i = 0; i < this.NUM_STARS; i++) {
      const twinkle = 0.6 + 0.4 * sin(animationFrames() * 0.025 + i * 1.37);
      const bri = this.sBri[i] * twinkle * (0.5 + this.highSmooth * 0.6);
      pg.fill(210, 15, bri, 88);
      pg.ellipse(this.sx[i], this.sy[i], this.sSize[i], this.sSize[i]);
    }
  }

  // ── Orbital rings ─────────────────────────────────────────────────────────────
  drawRings(pg: PGraphics, cx: number, cy: number, base: number): void {
    pg.noFill();
    for (let r = 1; r <= 4; r++) {
      const t = r / 4;
      const ringR = base * (0.28 + t * 0.78) * (1 + this.bassSmooth * 0.08);
      const h = this.getHue(t);
      const alpha = 13 - r * 2;
      pg.stroke(h, 50, 65, alpha);
      pg.strokeWeight(1.0);
      pg.noFill();
      pg.ellipse(cx, cy, ringR * 2, ringR * 2);
      const orbit = this.globalRotation * (r % 2 === 0 ? -1 : 1) * (5 - r) + r;
      const x = cx + cos(orbit) * ringR;
      const y = cy + sin(orbit) * ringR;
      const size = base * (0.012 + this.beatFlash * 0.02);
      pg.noStroke();
      pg.fill(h, 80, 100, 18);
      pg.ellipse(x, y, size * 3, size * 3);
      pg.fill(h, 25, 100, 90);
      pg.ellipse(x, y, size, size);
    }
  }

  // ── Petal arms ────────────────────────────────────────────────────────────────
  drawPetals(pg: PGraphics, base: number): void {
    for (let p = 0; p < this.numPetals; p++) {
      const bIdx = constrain(int(map(p, 0, this.numPetals, 0, 22)), 0, app.analyzer.spectrum.length - 1);
      const amp = lerp(0.25, 1.0, app.analyzer.spectrum[bIdx]);
      const petalLen = base * amp;
      const h = this.getHue(p / this.numPetals);
      this.drawOnePetal(pg, petalLen, h, amp);
      pg.rotate(TWO_PI / this.numPetals);
    }
  }

  // Draws a single teardrop petal pointing in the +X direction.
  // A petal is the same outline as a filled beginShape() of two mirrored
  // beziers: out along the top, back along the bottom, both moving the same way
  // across (their control points only ever move further out), so it is drawn
  // as a strip of the very same points without the garbage-making polygon
  // tessellator (1 MB per frame here; see GarbageFreeBezierFill).
  petalFill = new GarbageFreeBezierFill();

  drawOnePetal(pg: PGraphics, len: number, hue: number, amp: number): void {
    const w = len * 0.22 * (0.4 + amp * 0.6);
    pg.noStroke();
    // Outer glow layers
    for (let g = 4; g >= 1; g--) {
      const sc = 1.0 + g * 0.1;
      const alpha = (5 - g) * 9.0 * amp;
      pg.fill(hue, 72 - g * 8, 90, alpha);
      this.petalFill.beginOutline(0, 0);
      this.petalFill.bezierTo(pg, len * 0.28, -w * sc, len * 0.68, -w * sc * 0.55, len * sc * 0.88, 0);
      this.petalFill.bezierTo(pg, len * 0.68, w * sc * 0.55, len * 0.28, w * sc, 0, 0);
      this.petalFill.fillTwoSidedOutline(pg);
    }
    // Core fill
    pg.fill(hue, 55, 100, 52 * amp);
    this.petalFill.beginOutline(0, 0);
    this.petalFill.bezierTo(pg, len * 0.28, -w * 0.85, len * 0.68, -w * 0.5, len * 0.88, 0);
    this.petalFill.bezierTo(pg, len * 0.68, w * 0.5, len * 0.28, w * 0.85, 0, 0);
    this.petalFill.fillTwoSidedOutline(pg);
    // Spine
    pg.stroke(hue, 35, 100, 65 * amp);
    pg.strokeWeight(1.5);
    pg.noFill();
    pg.line(0, 0, len * 0.85, 0);
  }

  // ── Central glow ─────────────────────────────────────────────────────────────
  drawCore(pg: PGraphics, cx: number, cy: number, base: number): void {
    const cR = base * 0.08 * (1 + this.bassSmooth * 1.1);
    const h = this.getHue(0.5 + 0.1 * sin(animationFrames() * 0.02));
    pg.noStroke();
    for (let g = 6; g >= 1; g--) {
      const r = cR * (1 + g * 0.85);
      const alpha = (7 - g) * 5.0;
      pg.fill(h, 25 + g * 9, 100, alpha);
      pg.ellipse(cx, cy, r * 2, r * 2);
    }
    pg.fill(h, 10, 100, 88);
    pg.ellipse(cx, cy, cR * 1.6, cR * 1.6);
    pg.fill(0, 0, 100, 95);
    pg.ellipse(cx, cy, cR * 0.65, cR * 0.65);
  }

  // ── Particles ─────────────────────────────────────────────────────────────────
  spawnBurst(cx: number, cy: number, count: number): void {
    for (let i = 0; i < count; i++) this.spawnParticle(cx, cy);
  }

  spawnParticle(cx: number, cy: number): void {
    const angle = app.random(TWO_PI);
    const speed = app.random(1.5, 5.5) * (0.7 + this.bassSmooth);
    this.px[this.particleHead] = cx;
    this.py[this.particleHead] = cy;
    this.pvx[this.particleHead] = cos(angle) * speed;
    this.pvy[this.particleHead] = sin(angle) * speed;
    this.pa[this.particleHead] = 100;
    this.pSz[this.particleHead] = app.random(1.2, 4.5);
    this.pH[this.particleHead] = this.getHue(app.random(1.0));
    this.particleHead = (this.particleHead + 1) % this.MAX_PARTICLES;
  }

  updateParticles(pg: PGraphics): void {
    pg.noStroke();
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      if (this.pa[i] < 0.5) continue;
      this.px[i] += stepAt60(this.pvx[i]);
      this.py[i] += stepAt60(this.pvy[i]);
      this.pvy[i] += stepAt60(0.04);
      this.pvx[i] *= decay(0.982);
      this.pvy[i] *= decay(0.982);
      this.pa[i] *= decay(0.955);
      pg.fill(this.pH[i], 65, 100, this.pa[i]);
      pg.ellipse(this.px[i], this.py[i], this.pSz[i], this.pSz[i]);
    }
  }

  // ── Palette ───────────────────────────────────────────────────────────────────
  getHue(t: number): number {
    switch (this.palette) {
      case 0:
        return (this.hueShift + 195 + t * 130) % 360; // Nebula:  cyan → violet
      case 1:
        return (25 + t * 35) % 360; // Solar:   orange → yellow
      case 2:
        return (175 + t * 50) % 360; // Ocean:   cyan → blue
      case 3:
        return (315 + t * 70) % 360; // Crimson: magenta → red
      default:
        return (this.hueShift + t * 360) % 360;
    }
  }

  // ── Controller ────────────────────────────────────────────────────────────────
  applyController(c: Controller): void {
    // Pan is applied to pg-space coords, so clamp to sceneBuffer dims (not
    // window dims) - otherwise on capped-resolution stages the pan can push
    // the bloom off the visible buffer area.
    this.panX = constrain(this.panX + (c.lx - app.width / 2.0) * 0.04, -app.sceneBuffer.width * 0.4, app.sceneBuffer.width * 0.4);
    this.panY = constrain(this.panY + (c.ly - app.height / 2.0) * 0.04, -app.sceneBuffer.height * 0.4, app.sceneBuffer.height * 0.4);
    const zd = map(c.ry, 0, app.height, -1, 1);
    this.zoom = constrain(this.zoom + zd * 0.025, 0.3, 3.5);
    if (c.aJustPressed) this.spawnBurst(app.sceneBuffer.width / 2.0 + this.panX, app.sceneBuffer.height / 2.0 + this.panY, 30);
    if (c.bJustPressed) this.palette = (this.palette + 1) % 4;
    if (c.yJustPressed) this.numPetals = this.numPetals >= 16 ? 4 : this.numPetals + 2;
    if (c.xJustPressed) this.showStars = !this.showStars;
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────────
  handleKey(k: string): void {
    if (k === '[') this.numPetals = max(2, this.numPetals - 1);
    if (k === ']') this.numPetals = min(20, this.numPetals + 1);
    if (k === 'c' || k === 'C') this.palette = (this.palette + 1) % 4;
    if (k === 'z') this.zoom = constrain(this.zoom - 0.12, 0.3, 3.5);
    if (k === 'Z') this.zoom = constrain(this.zoom + 0.12, 0.3, 3.5);
    if (k === 's' || k === 'S') this.showStars = !this.showStars;
    if (k === ' ') this.spawnBurst(app.sceneBuffer.width / 2.0 + this.panX, app.sceneBuffer.height / 2.0 + this.panY, 30);
    if (k === 'r' || k === 'R') {
      this.zoom = 1.0;
      this.panX = 0;
      this.panY = 0;
      this.numPetals = 8;
      this.palette = 0;
    }
  }

  // ── Code Overlay ─────────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    const palNames: string[] = ['Nebula', 'Solar', 'Ocean', 'Crimson'];
    return [
      '╔══ VOID BLOOM ══╗',
      '[ / ]   petals: ' + this.numPetals,
      'C       palette: ' + palNames[this.palette],
      'Z / z   zoom: ' + nf(this.zoom, 1, 2),
      'S       stars: ' + (this.showStars ? 'on' : 'off'),
      'R       reset',
      'Space   burst',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('[   /   ]', 'Adjust petal count'),
      new ControllerLayout('C', 'Cycle palette'),
      new ControllerLayout('Z / z', 'Zoom in/out'),
      new ControllerLayout('S', 'Toggle stars'),
      new ControllerLayout('SPACE', 'Burst effect'),
      new ControllerLayout('R', 'Reset all'),
    ];
  }
}
