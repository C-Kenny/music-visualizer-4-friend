import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { TUNED_AT_FPS, animationFrames, ease, newTick, sceneSeconds, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  BOTTOM,
  CLOSE,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  RIGHT,
  TWO_PI,
  abs,
  constrain,
  cos,
  floor,
  int,
  lerp,
  max,
  min,
  sin,
} from '../processing/index';

/**
 * DotMandalaScene (scene 41) - v2
 *
 * Concentric rings of dots forming a sacred geometry mandala.
 * Each ring maps to a distinct band of the frequency spectrum so individual
 * dots ripple and flare independently to their frequency content.
 *
 * Visual layers:
 *   Outer 2 rings → sub-bass/bass  (analyzer.spectrum bands 0–5)
 *   Middle 4 rings → mid           (bands 6–15)
 *   Inner 4 rings  → high          (bands 16–41)
 *   Beat bloom wave - radial shockwave expanding outward from center
 *   Polar waveform ring - raw oscilloscope at circumference (toggle with B)
 *
 * Audio:
 *   Bass - outer ring size + rotation speed boost
 *   Mid - mid ring brightness + inner rotation reversal
 *   High - inner ring sparkle + waveform amplitude
 *   Beat - bloom shockwave propagating outward
 *
 * Controller:
 *   LStick ↕ - zoom
 *   LT (hold) - slow rotation
 *   RT (hold) - fast rotation
 *   A - cycle colour mode (blue/gold → rainbow → ice → ember)
 *   B - toggle waveform ring
 *   X - manual beat burst
 *   LB / RB - reverse / step ring count
 */
export class DotMandalaScene extends IScene implements IForeground {
  // ── Audio smoothing ────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;

  // ── Per-dot elastic spring physics ────────────────────────────────────────
  // dotRadOff[ring][dot] = radial displacement from rest position (pixels)
  // dotRadVel[ring][dot] = radial velocity
  dotRadOff: Float32Array[] = Array.from({ length: 10 }, () => new Float32Array(56));
  dotRadVel: Float32Array[] = Array.from({ length: 10 }, () => new Float32Array(56));

  // ── Beat bloom wave ────────────────────────────────────────────────────────
  // wavePhase: 0 = just fired from center, 1 = reached edge
  wavePhase = 2.0; // start past edge (inactive)
  waveSpeed = 0.022; // fraction of S advanced per frame
  waveAlpha = 0.0; // brightness of the wave

  // ── Visual state ──────────────────────────────────────────────────────────
  rotation = 0;
  targetScale = 1.0;
  userScale = 1.0;
  targetRot = 0.003; // target rotation speed
  rotSpeed = 0.003;
  colorMode = 0; // 0=blue/gold  1=rainbow  2=ice  3=ember
  showWave = true; // polar waveform ring

  // ── Ring layout ───────────────────────────────────────────────────────────
  // [radius_tenths, dot_count, diam_hundredths, specBandLo, specBandHi]
  // radius  = S * radius_tenths / 10
  // dotDiam = S * diam_hundredths / 100  (before audio modulation)
  // spectrum band range maps to analyzer.spectrum[lo..hi]
  RINGS: Int32Array[] = [
    Int32Array.of(10, 56, 3, 0, 2),
    Int32Array.of(9, 46, 3, 2, 5),
    Int32Array.of(8, 38, 4, 5, 8),
    Int32Array.of(7, 30, 4, 6, 10),
    Int32Array.of(6, 24, 5, 8, 14),
    Int32Array.of(5, 18, 6, 12, 18),
    Int32Array.of(4, 14, 7, 16, 24),
    Int32Array.of(3, 10, 8, 22, 32),
    Int32Array.of(2, 6, 11, 30, 40),
    Int32Array.of(1, 4, 15, 36, 47),
  ];
  // sub-bass
  // bass
  // upper-bass
  // low-mid
  // mid
  // upper-mid
  // presence
  // high
  // very high
  // air

  // Per-ring smoothed audio levels
  ringLevels: Float32Array = new Float32Array(10);

  static readonly STEP_ROUNDING_SLACK = 0.001; // float sums of 1/144 s land a hair under whole steps
  static readonly MAX_SPRING_CATCH_UP_TICKS = 4; // after a long hitch, do not replay more than this
  fixedStepsDone = 0; // 60 Hz dot springs steps run since the scene started

  // ── IScene lifecycle ───────────────────────────────────────────────────────
  onEnter(): void {
    this.rotation = 0;
    this.userScale = 1.0;
    this.wavePhase = 2.0;
    for (let i = 0; i < this.ringLevels.length; i++) this.ringLevels[i] = 0;
    for (let ri = 0; ri < 10; ri++)
      for (let di = 0; di < 56; di++) {
        this.dotRadOff[ri][di] = 0;
        this.dotRadVel[ri][di] = 0;
      }
  }
  onExit(): void {}

  // ── Controller ────────────────────────────────────────────────────────────
  applyController(c: Controller): void {
    if (c.aJustPressed) this.colorMode = (this.colorMode + 1) % 4;
    if (c.bJustPressed) this.showWave = !this.showWave;
    if (c.xJustPressed) this.fireBoom();

    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    if (abs(ly) > 0.08) this.targetScale = constrain(this.targetScale - ly * 0.02, 0.4, 2.0);

    // LT/RT: rotation speed
    if (c.lt > 0.15) this.targetRot = lerp(this.targetRot, 0.0002, 0.08);
    if (c.rt > 0.15) this.targetRot = lerp(this.targetRot, 0.022, 0.08);
  }

  handleKey(k: string): void {
    switch (k) {
      case 'c':
      case 'C':
        this.colorMode = (this.colorMode + 1) % 4;
        break;
      case 'w':
      case 'W':
        this.showWave = !this.showWave;
        break;
      case ' ':
        this.fireBoom();
        break;
    }
  }

  handleMouseWheel(delta: number): void {
    this.targetScale = constrain(this.targetScale - delta * 0.08, 0.35, 2.2);
  }

  // ── Draw ──────────────────────────────────────────────────────────────────
  fgLabel(): string {
    return 'Dot Mandala';
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.background(5, 8, 22);
    pg.blendMode(ADD);
    this.drawForeground(pg);
    pg.blendMode(BLEND);

    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── HUD ───────────────────────────────────────────────────────────────
    const ts = app.uiScale();
    const modeNames: string[] = ['Blue/Gold', 'Rainbow', 'Ice', 'Ember'];
    pg.textFont(app.monoFont);
    pg.textSize(9 * ts);
    pg.textAlign(RIGHT, BOTTOM);
    pg.fill(255, 255, 255, 70);
    pg.text('Dot Mandala │ ' + modeNames[this.colorMode] + (this.showWave ? ' │ wave' : ''), pg.width - 12 * ts, pg.height - 10 * ts);
    pg.textAlign(LEFT, BOTTOM);
    pg.text('A colour  B wave  X burst  LT/RT speed', 12 * ts, pg.height - 10 * ts);

    pg.endDraw();
  }

  drawForeground(pg: PGraphics): void {
    // -- Audio update --
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.08));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.08));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.08));

    // Per-ring spectrum levels
    for (let ri = 0; ri < this.RINGS.length; ri++) {
      const lo = this.RINGS[ri][3];
      const hi = this.RINGS[ri][4];
      let sum = 0;
      for (let b = lo; b < hi && b < app.analyzer.spectrum.length; b++) {
        sum += app.analyzer.spectrum[b];
      }
      this.ringLevels[ri] = lerp(this.ringLevels[ri], sum / max(1, hi - lo), ease(0.1));
    }

    // Beat bloom
    if (app.audio.beat.isOnset() && newTick()) this.fireBoom();
    this.wavePhase += stepAt60(this.waveSpeed);
    this.waveAlpha = lerp(this.waveAlpha, 0, ease(0.07));

    // Rotation
    this.rotSpeed = lerp(this.rotSpeed, this.targetRot + this.sBass * 0.006, ease(0.04));
    this.rotation += stepAt60(this.rotSpeed);
    this.userScale = lerp(this.userScale, this.targetScale, ease(0.05));

    const S = min(pg.width, pg.height) * 0.44 * this.userScale;
    const ts = app.uiScale();

    // Dot springs: one fixed 60 Hz step per 1/60 s of scene time (steps missed in a
    // slow frame are caught up). The spring is heavily damped and clamped,
    // so scaling its step by frame length settled the dots somewhere else at
    // 144 fps than the tuned 60 fps steps did.
    const stepsDue = this.fixedStepsDue();
    for (let step = 0; step < stepsDue; step++) this.stepDotSprings(S);

    pg.noStroke();
    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5);

    // ── Polar waveform ring ────────────────────────────────────────────────
    if (this.showWave && app.audio.player != null) {
      this.drawWaveformRing(pg, S * 1.13, ts);
    }

    // ── Rings of dots ─────────────────────────────────────────────────────
    for (let ri = 0; ri < this.RINGS.length; ri++) {
      const ring = this.RINGS[ri];
      const nDots = ring[1];
      const baseD = (S * ring[2]) / 100.0;

      const av = this.ringLevels[ri];
      const wavePulse = this.ringWavePulse(ri);
      const d = baseD * (1.0 + av * 0.7 + wavePulse * 0.6);
      const rPulse = this.pulsedRingRadius(S, ri, wavePulse);

      // Alternating direction; inner rings run faster
      const dir = ri % 2 === 0 ? 1.0 : -0.7;
      const speed = 1.0 + ri * 0.14;
      const ringRot = this.rotation * dir * speed;

      for (let i = 0; i < nDots; i++) {
        const dotAv = this.dotLevel(ri, i);

        const angle = (TWO_PI * i) / nDots + ringRot;
        const dotR = rPulse + this.dotRadOff[ri][i]; // elastic radius
        const x = cos(angle) * dotR;
        const y = sin(angle) * dotR;

        const bright = constrain(0.38 + dotAv * 0.62 + wavePulse * 0.55, 0, 1);
        const dotD = d * (0.7 + dotAv * 0.55 + wavePulse * 0.4);

        this.setDotColor(pg, ri, i, bright, wavePulse);
        pg.ellipse(x, y, dotD, dotD);
      }
    }

    // ── Center bindu ──────────────────────────────────────────────────────
    const cr = S * 0.042 * (1.0 + this.sBass * 0.4 + this.waveAlpha * 0.6);
    this.setBeatBinduColor(pg);
    pg.ellipse(0, 0, cr * 2, cr * 2);

    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  // Bloom wave: pulse when the shockwave radius passes this ring.
  ringWavePulse(ri: number): number {
    const ringFrac = this.RINGS[ri][0] / 10.0; // 0.1 to 1.0
    const waveDist = abs(ringFrac - (1.0 - this.wavePhase)); // distance to wave front
    return this.waveAlpha * max(0, 1.0 - waveDist / 0.18);
  }

  // A ring's rest radius, swelled a little by its audio and the bloom wave.
  pulsedRingRadius(S: number, ri: number, wavePulse: number): number {
    const r = (S * this.RINGS[ri][0]) / 10.0;
    return r * (1.0 + this.ringLevels[ri] * 0.03 + wavePulse * 0.04);
  }

  // Per-dot spectrum variation: map dot position to a sub-band within the
  // ring's range, blended with the ring's overall level.
  dotLevel(ri: number, i: number): number {
    const ring = this.RINGS[ri];
    const av = this.ringLevels[ri];
    const lo = ring[3];
    const hi = ring[4];
    const bin = lo + int((i / ring[1]) * (hi - lo));
    const dotAv = bin < app.analyzer.spectrum.length ? app.analyzer.spectrum[bin] : av;
    return lerp(av, dotAv, 0.5);
  }

  // How many fixed 60 Hz steps are due this frame: one per 1/60 s of scene
  // time, counted from the scene start, so runs at any frame rate step at the
  // same moments. A restarted scene clock starts the count again.
  fixedStepsDue(): number {
    const stepsByNow = floor(sceneSeconds() * TUNED_AT_FPS + DotMandalaScene.STEP_ROUNDING_SLACK);
    if (stepsByNow < this.fixedStepsDone) this.fixedStepsDone = 0;
    const due = min(stepsByNow - this.fixedStepsDone, DotMandalaScene.MAX_SPRING_CATCH_UP_TICKS);
    this.fixedStepsDone = stepsByNow;
    return due;
  }

  // One 60 Hz tick of the elastic dot springs, with the numbers they were
  // tuned at. Audio pushes dots outward; the spring pulls them back to rest.
  stepDotSprings(S: number): void {
    for (let ri = 0; ri < this.RINGS.length; ri++) {
      const wavePulse = this.ringWavePulse(ri);
      const rPulse = this.pulsedRingRadius(S, ri, wavePulse);
      for (let i = 0; i < this.RINGS[ri][1]; i++) {
        const audioForce = this.dotLevel(ri, i) * 6.0 + wavePulse * 10.0;
        const springF = -this.dotRadOff[ri][i] * 0.085; // restoring force
        this.dotRadVel[ri][i] = this.dotRadVel[ri][i] * 0.7 + audioForce + springF;
        this.dotRadOff[ri][i] += this.dotRadVel[ri][i];
        this.dotRadOff[ri][i] = constrain(this.dotRadOff[ri][i], -rPulse * 0.35, rPulse * 0.65);
      }
    }
  }

  fireBoom(): void {
    this.wavePhase = 0.0;
    this.waveAlpha = 1.0;
  }

  drawWaveformRing(pg: PGraphics, r: number, ts: number): void {
    const total = app.audio.bufferSize();
    if (total < 2) return;
    const useN = min(256, total);
    const step = max(1, int(total / useN));

    pg.strokeWeight(ts * 1.1);
    pg.noFill();

    // Color by mode
    switch (this.colorMode) {
      case 0:
        pg.stroke(60, 150, 255, 40 + int(this.sHigh * 40));
        break;
      case 1:
        pg.colorMode(HSB, 360, 100, 100, 255);
        pg.stroke((animationFrames() * 1.5) % 360, 70, 80, 50);
        pg.colorMode(RGB, 255);
        break;
      case 2:
        pg.stroke(140, 220, 255, 38 + int(this.sHigh * 38));
        break;
      case 3:
        pg.stroke(255, 140, 40, 38 + int(this.sHigh * 38));
        break;
    }

    pg.beginShape();
    for (let i = 0; i < useN; i++) {
      const amp = app.audio.leftSample(i * step);
      const angle = (TWO_PI * i) / useN;
      const rad = r + amp * r * 0.22 * (1.0 + this.sHigh * 0.5);
      pg.vertex(cos(angle) * rad, sin(angle) * rad);
    }
    pg.endShape(CLOSE);
  }

  setDotColor(pg: PGraphics, ri: number, di: number, bright: number, wave: number): void {
    switch (this.colorMode) {
      case 0: {
        // blue/gold alternating
        // Fade into the crest without losing opacity at its edges.
        const crest = constrain(wave, 0, 1);
        if (ri % 2 === 0) {
          pg.fill(lerp(55, 255, crest), lerp(130 + bright * 125, 255, crest), lerp(240, 255, crest), 160 + int(bright * 95));
        } else {
          pg.fill(lerp(245, 255, crest), lerp(195 + bright * 45, 255, crest), lerp(30, 255, crest), 145 + int(bright * 110));
        }
        break;
      }
      case 1: {
        // rainbow
        pg.colorMode(HSB, 360, 100, 100, 255);
        const h = (ri * 36 + di * 6 + animationFrames() * 0.5) % 360;
        pg.fill(h, 70, 55 + int(bright * 45), 150 + int(bright * 105) + int(wave * 60));
        pg.colorMode(RGB, 255);
        break;
      }
      case 2: {
        // ice
        const ic = 120 + int(bright * 135);
        pg.fill(int(ic * 0.65), int(ic * 0.88), int(ic), 155 + int(bright * 100) + int(wave * 60));
        break;
      }
      case 3: {
        // ember - outer cool, inner hot
        const t = 1.0 - ri / this.RINGS.length;
        const er = int(200 + t * 55);
        const eg = int(60 + t * 80 + bright * 60);
        const eb = int(10 + t * 30);
        pg.fill(er, eg, eb, 145 + int(bright * 110) + int(wave * 60));
        break;
      }
    }
  }

  setBeatBinduColor(pg: PGraphics): void {
    switch (this.colorMode) {
      case 0:
        pg.fill(210, 240, 255, 210);
        break;
      case 1:
        pg.colorMode(HSB, 360, 100, 100, 255);
        pg.fill((animationFrames() * 1.2) % 360, 60, 100, 215);
        pg.colorMode(RGB, 255);
        break;
      case 2:
        pg.fill(180, 240, 255, 220);
        break;
      case 3:
        pg.fill(255, 200, 80, 220);
        break;
    }
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Dot Mandala ===',
      '',
      '10 rings, each mapped to',
      'a distinct spectrum band.',
      'Per-dot bin interpolation.',
      '',
      'Beat → shockwave from center',
      'Outer → sub-bass / bass',
      'Mid rings → mid',
      'Inner → high / air',
      '',
      'A colour  B waveform ring',
      'X burst   LT/RT speed',
      'scroll  zoom',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('LT / RT', 'Rotation speed'),
      new ControllerLayout('A', 'Cycle colour mode'),
      new ControllerLayout('B', 'Toggle waveform ring'),
      new ControllerLayout('X', 'Manual beat burst'),
    ];
  }
}
