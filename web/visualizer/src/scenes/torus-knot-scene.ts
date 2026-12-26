import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { TUNED_AT_FPS, ease, frameClock, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { sceneBuffers } from '../core/scene-buffer-pool';
import {
  ADD,
  BLEND,
  CENTER,
  HSB,
  LEFT,
  P3D,
  PGraphics,
  PI,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  max,
  min,
  sin,
} from '../processing/index';

/**
 * TorusKnotScene (scene 34)
 *
 * A (p, q) torus knot - a closed curve that winds p times around the
 * torus longitudinally and q times meridionally.
 *
 * Parametric equations (φ ∈ [0, 2π]):
 *   r(φ) = cos(q·φ) + 2
 *   x(φ) = r(φ) · cos(p·φ)
 *   y(φ) = r(φ) · sin(p·φ)
 *   z(φ) = −sin(q·φ)
 *
 * Controller:
 *   LB / RB - p winding number (2–9)
 *   X  / Y - q winding number (2–9)
 *   LStick ↕ - zoom in / out
 *   LStick ↔ - hue offset (shift rainbow palette)
 *   RStick ↔↕ - orbit camera
 *   LT (held) - slow auto-rotation
 *   RT (held) - speed up auto-rotation
 *   A - reset camera + rotation speed
 *   B - cycle colour mode (rainbow / heat / neon / mono)
 *
 * Audio:
 *   Bass - knot scale pulse + glow boost
 *   Mid - auto-rotation speed
 *   High - line brightness boost
 *   Beat - gentle scale swell + soft glow
 */
export class TorusKnotScene extends IScene {
  // ── Knot parameters ───────────────────────────────────────────────────────
  p = 2;
  q = 3;
  static readonly P_MIN = 2;
  static readonly P_MAX = 9;
  static readonly Q_MIN = 2;
  static readonly Q_MAX = 9;

  // ── Geometry ──────────────────────────────────────────────────────────────
  static readonly SEGMENTS = 900;
  static readonly BASE_SCALE = 120;

  // ── Camera ────────────────────────────────────────────────────────────────
  camAzim = 0.5;
  camElev = 0.35;
  camDist = 680;
  targetDist = 680;

  // ── Rotation speed ────────────────────────────────────────────────────────
  rotSpeed = 0.004;
  targetRotSpeed = 0.004;

  // ── Colour ────────────────────────────────────────────────────────────────
  colorMode = 0; // 0=rainbow  1=heat  2=neon  3=mono
  hueOffset = 0; // 0..360, shifted by LStick X
  targetHue = 0;

  // ── Audio smoothing ────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;
  beatFlash = 0; // 0..1, decays after beat
  beatSwellSecondsLeft = 0; // time still rising after the last beat

  // Beat feel. The beat used to jump to full strength in one frame, which
  // made the knot snap. Now it swells up over a few frames and fades slowly.
  readonly BEAT_SWELL_FRAMES = 6; // 60 fps frames spent rising after a beat
  readonly BEAT_RISE_PER_FRAME = 0.25; // how fast it rises (0..1 per frame)
  readonly BEAT_FADE_PER_FRAME = 0.06; // how fast it fades (smaller = calmer)
  readonly BEAT_SCALE_AMOUNT = 0.07; // knot grows this much at full beat
  readonly BEAT_GLOW_AMOUNT = 0.25; // extra glow at full beat
  readonly BEAT_WASH_STRENGTH = 0.35; // 0 = no white wash on beat, 1 = old strength
  readonly BASS_SCALE_AMOUNT = 0.14; // knot grows this much on full bass

  // ── 3D buffer ─────────────────────────────────────────────────────────────
  buf!: PGraphics;

  // ── Precomputed curve ─────────────────────────────────────────────────────
  cx!: Float32Array;
  cy!: Float32Array;
  cz!: Float32Array;

  // ── IScene lifecycle ──────────────────────────────────────────────────────

  onEnter(): void {
    // Borrowed from the shared pool, not made per visit (see SceneBufferPool).
    this.buf = sceneBuffers.borrow(this, this.buf, app.sceneBuffer.width, app.sceneBuffer.height, P3D, 4);
    this.rebuildCurve();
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
    // Winding numbers
    if (c.lbJustPressed) this.changeP(this.p - 1);
    if (c.rbJustPressed) this.changeP(this.p + 1);
    if (c.xJustPressed) this.changeQ(this.q - 1);
    if (c.yJustPressed) this.changeQ(this.q + 1);

    // Reset / colour mode
    if (c.aJustPressed) {
      this.camAzim = 0.5;
      this.camElev = 0.35;
      this.targetDist = 680;
      this.targetRotSpeed = 0.004;
    }
    if (c.bJustPressed) this.colorMode = (this.colorMode + 1) % 4;

    // LStick: zoom (Y) + hue offset (X)
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    if (abs(ly) > 0.08) this.targetDist = constrain(this.targetDist + ly * 12, 250, 1400);
    if (abs(lx) > 0.08) this.targetHue = (this.targetHue + lx * 2.5 + 360) % 360;

    // RStick: orbit
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) this.camAzim += rx * 0.03;
    if (abs(ry) > 0.08) this.camElev = constrain(this.camElev + ry * 0.025, -PI * 0.45, PI * 0.45);

    // Triggers: rotation speed (held state → lerp target)
    const slowTarget = 0.0005;
    const fastTarget = 0.022;
    if (c.lt > 0.15) this.targetRotSpeed = lerp(this.targetRotSpeed, slowTarget, 0.08);
    if (c.rt > 0.15) this.targetRotSpeed = lerp(this.targetRotSpeed, fastTarget, 0.08);
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.changeP(this.p - 1);
        break;
      case ']':
        this.changeP(this.p + 1);
        break;
      case '-':
        this.changeQ(this.q - 1);
        break;
      case '=':
        this.changeQ(this.q + 1);
        break;
      case 'c':
      case 'C':
        this.colorMode = (this.colorMode + 1) % 4;
        break;
      case 'r':
      case 'R':
        this.camAzim = 0.5;
        this.camElev = 0.35;
        this.targetDist = 680;
        break;
    }
  }

  // ── Winding number helpers ─────────────────────────────────────────────────

  changeP(newP: number): void {
    newP = constrain(newP, TorusKnotScene.P_MIN, TorusKnotScene.P_MAX);
    if (newP === this.q) newP = newP < this.p ? max(TorusKnotScene.P_MIN, newP - 1) : min(TorusKnotScene.P_MAX, newP + 1);
    if (newP !== this.q && newP >= TorusKnotScene.P_MIN && newP <= TorusKnotScene.P_MAX) {
      this.p = newP;
      this.rebuildCurve();
    }
  }

  changeQ(newQ: number): void {
    newQ = constrain(newQ, TorusKnotScene.Q_MIN, TorusKnotScene.Q_MAX);
    if (newQ === this.p) newQ = newQ < this.q ? max(TorusKnotScene.Q_MIN, newQ - 1) : min(TorusKnotScene.Q_MAX, newQ + 1);
    if (newQ !== this.p && newQ >= TorusKnotScene.Q_MIN && newQ <= TorusKnotScene.Q_MAX) {
      this.q = newQ;
      this.rebuildCurve();
    }
  }

  // ── Geometry ──────────────────────────────────────────────────────────────

  rebuildCurve(): void {
    const n = TorusKnotScene.SEGMENTS;
    this.cx = new Float32Array(n + 1);
    this.cy = new Float32Array(n + 1);
    this.cz = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const phi = (TWO_PI * i) / n;
      const r = cos(this.q * phi) + 2.0;
      this.cx[i] = r * cos(this.p * phi) * TorusKnotScene.BASE_SCALE;
      this.cy[i] = r * sin(this.p * phi) * TorusKnotScene.BASE_SCALE;
      this.cz[i] = -sin(this.q * phi) * TorusKnotScene.BASE_SCALE;
    }
  }

  // ── Colour lookup ─────────────────────────────────────────────────────────

  // Returns HSB hue for segment i, given total n segments.
  segHue(i: number, n: number): number {
    const t = i / n;
    switch (this.colorMode) {
      case 0:
        return (this.hueOffset + t * 300) % 360; // rainbow arc
      case 1:
        return (this.hueOffset + t * 60) % 360; // heat: red→yellow
      case 2: {
        const neon: Float32Array = Float32Array.of(180, 300, 60, 120); // neon: 4-colour cycle
        return neon[int(t * 4) % 4];
      }
      case 3:
        return this.hueOffset; // mono, hue controlled
      default:
        return 0;
    }
  }

  // ── Draw ──────────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    this.buf = sceneBuffers.borrow(this, this.buf, pg.width, pg.height, P3D, 4);

    // Audio
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.08));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.08));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.08));
    if (app.audio.beat.isOnset() && newTick()) this.beatSwellSecondsLeft = this.BEAT_SWELL_FRAMES / TUNED_AT_FPS;
    if (this.beatSwellSecondsLeft > 0) {
      this.beatFlash = lerp(this.beatFlash, 1.0, ease(this.BEAT_RISE_PER_FRAME));
      this.beatSwellSecondsLeft -= frameClock.frameSeconds;
    } else {
      this.beatFlash = lerp(this.beatFlash, 0, ease(this.BEAT_FADE_PER_FRAME));
    }
    this.sBeat = this.beatFlash;

    // Smooth controls
    this.camDist = lerp(this.camDist, this.targetDist, ease(0.06));
    this.hueOffset = lerp(this.hueOffset, this.targetHue, ease(0.04));
    this.rotSpeed = lerp(this.rotSpeed, this.targetRotSpeed, ease(0.05));

    // Auto-rotate speed responds to mid energy
    this.camAzim += stepAt60(this.rotSpeed * (1.0 + this.sMid * 2.5));

    // Scale: bass pulse + beat spike
    const scaleMult = 1.0 + this.sBass * this.BASS_SCALE_AMOUNT + this.sBeat * this.BEAT_SCALE_AMOUNT;

    // ── 3D render ──────────────────────────────────────────────────────────
    this.buf.beginDraw();
    this.buf.background(5, 5, 14);
    this.buf.noFill();

    const eyeX = this.camDist * cos(this.camElev) * sin(this.camAzim);
    const eyeY = this.camDist * sin(this.camElev);
    const eyeZ = this.camDist * cos(this.camElev) * cos(this.camAzim);
    this.buf.camera(eyeX, eyeY, eyeZ, 0, 0, 0, 0, 1, 0);
    this.buf.perspective(PI / 3.5, this.buf.width / this.buf.height, 5, 6000);

    const n = this.cx.length - 1;
    const glow = 0.55 + this.sBass * 0.7 + this.sBeat * this.BEAT_GLOW_AMOUNT + this.sHigh * 0.35;
    const flash = this.sBeat * this.BEAT_WASH_STRENGTH; // soft white wash on beat

    this.buf.blendMode(ADD);
    this.buf.colorMode(HSB, 360, 100, 100, 100);

    // Scale all points by scaleMult inline
    // Glow pass - thick, translucent
    this.buf.strokeWeight(10);
    for (let i = 0; i < n; i++) {
      const h = this.segHue(i, n);
      const v = min(100, glow * 28 + flash * 25);
      this.buf.stroke(h, this.colorMode === 3 ? 20 : 65, v, 12 + flash * 8);
      this.buf.line(
        this.cx[i] * scaleMult,
        this.cy[i] * scaleMult,
        this.cz[i] * scaleMult,
        this.cx[i + 1] * scaleMult,
        this.cy[i + 1] * scaleMult,
        this.cz[i + 1] * scaleMult,
      );
    }

    // Core pass - thin, bright
    this.buf.strokeWeight(2.2);
    for (let i = 0; i < n; i++) {
      const h = this.segHue(i, n);
      const v = min(100, glow * 90 + this.sHigh * 15 + flash * 40);
      const a = 80 + this.sHigh * 15 + flash * 20;
      this.buf.stroke(h, this.colorMode === 3 ? 15 : 55, v, a);
      this.buf.line(
        this.cx[i] * scaleMult,
        this.cy[i] * scaleMult,
        this.cz[i] * scaleMult,
        this.cx[i + 1] * scaleMult,
        this.cy[i + 1] * scaleMult,
        this.cz[i + 1] * scaleMult,
      );
    }

    // High-energy shimmer: extra bright thin pass when treble spikes
    if (this.sHigh > 0.4) {
      this.buf.strokeWeight(0.8);
      for (let i = 0; i < n; i++) {
        const h = (this.segHue(i, n) + 180) % 360; // complementary hue
        this.buf.stroke(h, 30, 100, this.sHigh * 30);
        this.buf.line(
          this.cx[i] * scaleMult,
          this.cy[i] * scaleMult,
          this.cz[i] * scaleMult,
          this.cx[i + 1] * scaleMult,
          this.cy[i + 1] * scaleMult,
          this.cz[i + 1] * scaleMult,
        );
      }
    }

    this.buf.colorMode(RGB, 255);
    this.buf.blendMode(BLEND);
    this.buf.endDraw();

    // ── Blit + HUD ────────────────────────────────────────────────────────
    pg.beginDraw();
    pg.background(0);
    pg.blendMode(BLEND);
    pg.image(this.buf, 0, 0);

    const ts = app.uiScale();
    pg.textFont(app.monoFont);

    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // Title
    pg.fill(255, 255, 255, 180 + int(this.sBeat * 75 * this.BEAT_WASH_STRENGTH));
    pg.textSize(20 * ts);
    pg.textAlign(LEFT, TOP);
    pg.text('(' + this.p + ', ' + this.q + ') Torus Knot', 18 * ts, 14 * ts);

    // Formula
    pg.fill(255, 255, 255, 75);
    pg.textSize(10 * ts);
    pg.text(
      'r(φ) = cos(' + this.q + 'φ)+2   x=r·cos(' + this.p + 'φ)   y=r·sin(' + this.p + 'φ)   z=-sin(' + this.q + 'φ)',
      18 * ts,
      40 * ts,
    );

    // Colour mode indicator
    const modeNames: string[] = ['Rainbow', 'Heat', 'Neon', 'Mono'];
    pg.fill(255, 255, 255, 110);
    pg.textSize(10 * ts);
    pg.textAlign(RIGHT, TOP);
    pg.text('B → ' + modeNames[this.colorMode], pg.width - 14 * ts, 14 * ts);
    pg.text('[ ] p=' + this.p + '   -= q=' + this.q, pg.width - 14 * ts, 28 * ts);

    // Live readout bar: bass, mid, high
    this.drawAudioBar(pg, ts);

    pg.endDraw();
  }

  drawAudioBar(pg: PGraphics, ts: number): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const bx = 18 * ts;
    const by = pg.height - 28 * ts;
    const bw = 6 * ts;
    const bh = 20 * ts;
    const gap = 10 * ts;
    const labels: string[] = ['B', 'M', 'H'];
    const levels: Float32Array = Float32Array.of(this.sBass, this.sMid, this.sHigh);
    const cols: Int32Array = Int32Array.of(app.g.color(0, 180, 255), app.g.color(0, 255, 120), app.g.color(255, 80, 255));
    pg.noStroke();
    for (let i = 0; i < 3; i++) {
      const fh = bh * levels[i];
      pg.fill(40, 40, 40, 160);
      pg.rect(bx + i * gap, by, bw, bh, 2);
      pg.fill(cols[i]);
      pg.rect(bx + i * gap, by + bh - fh, bw, fh, 2);
      pg.fill(255, 255, 255, 80);
      pg.textSize(7 * ts);
      pg.textAlign(CENTER, TOP);
      pg.text(labels[i], bx + i * gap + bw * 0.5, by + bh + 2 * ts);
    }
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Torus Knot (' + this.p + ', ' + this.q + ') ===',
      '',
      'r(φ) = cos(qφ) + 2',
      'x = r·cos(pφ)',
      'y = r·sin(pφ)',
      'z = -sin(qφ)',
      '',
      'p ≠ q, gcd(p,q)=1 for knot.',
      'Shared factors → link.',
      'p = q → circle.',
      '',
      'Colour modes:',
      '  Rainbow / Heat / Neon / Mono',
      '',
      'Audio:',
      '  Bass  → scale + glow',
      '  Mid   → rotation speed',
      '  High  → shimmer + brightness',
      '  Beat  → gentle swell + soft glow',
      '',
      '[ ] p   -= q   C colour',
      'R  reset camera',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LB / RB', 'p winding ±1'),
      new ControllerLayout('X / Y', 'q winding ±1'),
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('LStick ↔', 'Hue offset'),
      new ControllerLayout('RStick', 'Orbit camera'),
      new ControllerLayout('LT (hold)', 'Slow rotation'),
      new ControllerLayout('RT (hold)', 'Fast rotation'),
      new ControllerLayout('A', 'Reset camera + speed'),
      new ControllerLayout('B', 'Cycle colour mode'),
    ];
  }
}
