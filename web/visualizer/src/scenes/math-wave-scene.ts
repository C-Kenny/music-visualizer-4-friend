import { SoundBoard, type Tone } from '../audio/sound-board';
import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  BLEND,
  BOTTOM,
  CENTER,
  LEFT,
  PGraphics,
  RIGHT,
  TOP,
  TWO_PI,
  constrain,
  int,
  lerp,
  log,
  map,
  nf,
  pow,
  round,
  sin,
} from '../processing/index';

/**
 * MathWaveScene
 *
 * Generates audio directly from mathematical functions (sine, square, triangle, sawtooth)
 * and visualises the waveform it's producing. Meta: the same functions that drive
 * every other scene are here made audible and visible simultaneously.
 *
 * Top panel - analytical waveform of f(t) drawn across the screen
 * Bottom panel - oscilloscope of the actual PCM samples being synthesised
 *
 * The two panels should be identical. That's the point.
 *
 * Wave timbres:
 *   Sine - pure tone, 1 harmonic
 *   Square - hollow/buzzy, odd harmonics at 1/n amplitude
 *   Triangle - soft/mellow, odd harmonics at 1/n² amplitude
 *   Sawtooth - bright/rich, all harmonics at 1/n amplitude
 *
 * Controller:
 *   LStick ↕ - frequency (80–2400 Hz, log scale)
 *   RStick ↕ - amplitude (0–100%)
 *   A - Sine
 *   B - Square
 *   X - Triangle
 *   Y - Sawtooth
 *   LB / RB - octave down / up (×0.5 / ×2)
 */
export class MathWaveScene extends IScene {
  // ── Audio synthesis ──────────────────────────────────────────────────────────
  board: SoundBoard = null;
  wave: ReturnType<SoundBoard['tone']> = null;
  pausedSong = false;

  // ── State ────────────────────────────────────────────────────────────────────
  waveType = 0; // 0=sine 1=square 2=triangle 3=saw
  targetFreq = 220.0;
  currentFreq = 220.0;
  targetAmp = 0.5;
  currentAmp = 0.5;

  // Visual phase: scrolls independently of audio frequency so the waveform
  // appears to animate at a readable speed rather than a blur.
  vizPhase = 0;
  static readonly VIZ_CYCLES = 2.5; // cycles visible across screen
  static readonly VIZ_SPEED = 0.012; // radians per frame visual scroll

  // ── Wave metadata ────────────────────────────────────────────────────────────
  readonly WAVE_NAME: string[] = ['Sine', 'Square', 'Triangle', 'Sawtooth'];
  readonly WAVE_FORMULA: string[] = ['sin(2πt)', 'sgn(sin(2πt))', '∫square(t) dt', '2(t mod 1) − 1'];
  readonly WAVE_COLOR: Int32Array = Int32Array.of(
    app.g.color(0, 220, 255),
    app.g.color(0, 255, 140),
    app.g.color(255, 140, 0),
    app.g.color(220, 0, 255),
  );
  // sine - cyan
  // square - green
  // triangle - amber
  // saw - magenta

  // ── onEnter / onExit ─────────────────────────────────────────────────────────

  onEnter(): void {
    // The song goes quiet while this plays its own tone. Twice in a row (a
    // direct scene switch) must not remember the pause as "was not playing".
    if (this.board != null) return;
    const player = app.audio.player;
    this.pausedSong = player != null && player.isPlaying();
    if (this.pausedSong) player.pause();
    this.board = SoundBoard.open(app.audio.bufferSize());
    if (this.board == null) return;
    this.board.setVolume(app.audio.volume);
    this.wave = this.board.tone(this.WAVE_SHAPES[this.waveType], this.currentFreq, this.currentAmp);
  }

  onExit(): void {
    this.board?.close();
    this.board = null;
    this.wave = null;
    if (this.pausedSong) app.audio.player.play();
    this.pausedSong = false;
  }

  // ── Switch wave type ──────────────────────────────────────────────────────────

  readonly WAVE_SHAPES: Tone[] = ['sine', 'square', 'triangle', 'sawtooth'];

  switchWave(newType: number): void {
    if (this.wave == null) return;
    this.waveType = newType;
    this.wave.shape = this.WAVE_SHAPES[newType] ?? 'sine';
  }

  // ── Evaluate waveform at normalised position ──────────────────────────────────
  // at ∈ [0,1] within one cycle → [-1,1]. Mirrors what the Waveform tables do.

  evalWave(at: number): number {
    at = ((at % 1.0) + 1.0) % 1.0; // wrap to [0,1]
    switch (this.waveType) {
      case 0:
        return sin(at * TWO_PI); // sine
      case 1:
        return at < 0.5 ? 1.0 : -1.0; // square
      case 2:
        return at < 0.5 ? at * 4.0 - 1.0 : 3.0 - at * 4.0;
      // triangle
      case 3:
        return at * 2.0 - 1.0; // sawtooth
      default:
        return sin(at * TWO_PI);
    }
  }

  // ── Controller ────────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    // Wave type - rising edge only
    if (c.aJustPressed) this.switchWave(0);
    if (c.bJustPressed) this.switchWave(1);
    if (c.xJustPressed) this.switchWave(2);
    if (c.yJustPressed) this.switchWave(3);

    // Octave shift
    if (c.lbJustPressed) this.targetFreq = constrain(this.targetFreq * 0.5, 80, 2400);
    if (c.rbJustPressed) this.targetFreq = constrain(this.targetFreq * 2.0, 80, 2400);

    // Frequency - LStick Y, log scale 80..2400 Hz
    const lStick = 1.0 - c.ly / app.height; // 0=bottom 1=top
    const logMin = log(80) / log(2);
    const logMax = log(2400) / log(2);
    this.targetFreq = pow(2, lerp(logMin, logMax, lStick));

    // Amplitude - RStick Y
    const rStick = 1.0 - c.ry / app.height;
    this.targetAmp = constrain(rStick, 0.0, 1.0);
  }

  handleKey(k: string): void {
    switch (k) {
      case 'a':
      case 'A':
        this.switchWave(0);
        break;
      case 'b':
      case 'B':
        this.switchWave(1);
        break;
      case 'x':
      case 'X':
        this.switchWave(2);
        break;
      case 'y':
      case 'Y':
        this.switchWave(3);
        break;
      case ',':
        this.targetFreq = constrain(this.targetFreq * 0.5, 80, 2400);
        break; // octave down
      case '.':
        this.targetFreq = constrain(this.targetFreq * 2.0, 80, 2400);
        break; // octave up
    }
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  // ── Draw ──────────────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    // Smooth freq / amplitude
    this.currentFreq = lerp(this.currentFreq, this.targetFreq, ease(0.04));
    this.currentAmp = lerp(this.currentAmp, this.targetAmp, ease(0.06));
    if (this.wave != null) {
      this.wave.frequency = this.currentFreq;
      this.wave.loudness = this.currentAmp;
      this.board.setVolume(app.audio.volume);
      this.board.listen();
    }

    this.vizPhase += stepAt60(MathWaveScene.VIZ_SPEED);

    pg.beginDraw();
    pg.background(8, 8, 14);
    pg.blendMode(BLEND);

    const splitY = pg.height * 0.65;
    const wCol = this.WAVE_COLOR[this.waveType];

    // ── Grid ──────────────────────────────────────────────────────────────────
    this.drawGrid(pg, splitY, wCol);

    // ── Analytical waveform ───────────────────────────────────────────────────
    this.drawAnalyticalWave(pg, splitY, wCol);

    // ── Divider ───────────────────────────────────────────────────────────────
    pg.noFill();
    pg.stroke(wCol, 40);
    pg.strokeWeight(1);
    pg.line(0, splitY, pg.width, splitY);

    // ── Oscilloscope panel - actual PCM buffer ─────────────────────────────────
    this.drawOscilloscope(pg, splitY, wCol);

    // ── Labels ────────────────────────────────────────────────────────────────
    this.drawLabels(pg, splitY, wCol);

    pg.endDraw();
  }

  // ── Grid ──────────────────────────────────────────────────────────────────────

  drawGrid(pg: PGraphics, panelH: number, wCol: number): void {
    const midY = panelH * 0.5;
    const ampH = panelH * 0.4;

    pg.stroke(255, 255, 255, 20);
    pg.strokeWeight(1);

    // Horizontal grid lines: 0, ±0.5, ±1
    for (const v of Float32Array.of(-1.0, -0.5, 0.0, 0.5, 1.0)) {
      const y = midY - v * ampH;
      pg.line(0, y, pg.width, y);
    }

    // Zero line slightly brighter
    pg.stroke(255, 255, 255, 50);
    pg.line(0, midY, pg.width, midY);

    // Vertical cycle markers
    pg.stroke(255, 255, 255, 15);
    for (let c = 0; c <= int(MathWaveScene.VIZ_CYCLES); c++) {
      const x = (pg.width * c) / MathWaveScene.VIZ_CYCLES;
      pg.line(x, 0, x, panelH);
    }
  }

  // ── Analytical waveform ───────────────────────────────────────────────────────

  drawAnalyticalWave(pg: PGraphics, panelH: number, wCol: number): void {
    const midY = panelH * 0.5;
    const ampH = panelH * 0.4;
    const res = pg.width; // one sample per pixel

    // Outer glow pass
    pg.noFill();
    pg.stroke(app.g.red(wCol), app.g.green(wCol), app.g.blue(wCol), 35);
    pg.strokeWeight(8 * app.uiScale());
    pg.beginShape();
    for (let i = 0; i <= res; i++) {
      const at = (this.vizPhase / TWO_PI + (i / res) * MathWaveScene.VIZ_CYCLES) % 1.0;
      const val = this.evalWave(at < 0 ? at + 1 : at);
      pg.vertex(i, midY - val * ampH);
    }
    pg.endShape();

    // Core line
    pg.stroke(app.g.red(wCol), app.g.green(wCol), app.g.blue(wCol), 220);
    pg.strokeWeight(2.5 * app.uiScale());
    pg.beginShape();
    for (let i = 0; i <= res; i++) {
      let at = (this.vizPhase / TWO_PI + (i / res) * MathWaveScene.VIZ_CYCLES) % 1.0;
      if (at < 0) at += 1;
      const val = this.evalWave(at);
      pg.vertex(i, midY - val * ampH);
    }
    pg.endShape();

    // ±1 labels on axis
    pg.fill(255, 255, 255, 60);
    pg.textFont(app.monoFont);
    pg.textSize(9 * app.uiScale());
    pg.textAlign(LEFT, CENTER);
    pg.text('+1', 6, midY - ampH);
    pg.text(' 0', 6, midY);
    pg.text('-1', 6, midY + ampH);
  }

  // ── Oscilloscope - actual audio buffer ────────────────────────────────────────

  drawOscilloscope(pg: PGraphics, startY: number, wCol: number): void {
    if (this.board == null) return;
    const panelH = pg.height - startY;
    const midY = startY + panelH * 0.5;
    const ampH = panelH * 0.38;

    // Label
    pg.fill(255, 255, 255, 50);
    pg.textFont(app.monoFont);
    pg.textSize(9 * app.uiScale());
    pg.textAlign(RIGHT, TOP);
    pg.text('PCM output', pg.width - 8, startY + 6);

    // Draw buffer
    const bufSize = this.board.mix.size();
    if (bufSize === 0) return;

    pg.noFill();
    pg.stroke(app.g.red(wCol), app.g.green(wCol), app.g.blue(wCol), 30);
    pg.strokeWeight(6 * app.uiScale());
    pg.beginShape();
    for (let i = 0; i < bufSize; i++) {
      const x = map(i, 0, bufSize - 1, 0, pg.width);
      const val = this.board.mix.get(i);
      pg.vertex(x, midY - val * ampH);
    }
    pg.endShape();

    pg.stroke(app.g.red(wCol), app.g.green(wCol), app.g.blue(wCol), 190);
    pg.strokeWeight(1.5 * app.uiScale());
    pg.beginShape();
    for (let i = 0; i < bufSize; i++) {
      const x = map(i, 0, bufSize - 1, 0, pg.width);
      const val = this.board.mix.get(i);
      pg.vertex(x, midY - val * ampH);
    }
    pg.endShape();
  }

  // ── Labels ────────────────────────────────────────────────────────────────────

  drawLabels(pg: PGraphics, splitY: number, wCol: number): void {
    const ts = app.uiScale();
    pg.textFont(app.monoFont);

    // Wave name - top left, large
    pg.fill(app.g.red(wCol), app.g.green(wCol), app.g.blue(wCol), 220);
    pg.textSize(22 * ts);
    pg.textAlign(LEFT, TOP);
    pg.text(this.WAVE_NAME[this.waveType], 18 * ts, 14 * ts);

    // Formula - centre, semi-transparent
    pg.fill(255, 255, 255, 100);
    pg.textSize(16 * ts);
    pg.textAlign(CENTER, TOP);
    pg.text('f(t) = ' + this.WAVE_FORMULA[this.waveType], pg.width * 0.5, 16 * ts);

    // Frequency + note name - top right
    pg.fill(255, 255, 255, 180);
    pg.textSize(14 * ts);
    pg.textAlign(RIGHT, TOP);
    pg.text(nf(this.currentFreq, 0, 1) + ' Hz  ' + this.freqToNote(this.currentFreq), pg.width - 14 * ts, 14 * ts);

    // Amplitude - below freq
    pg.fill(255, 255, 255, 120);
    pg.textSize(11 * ts);
    pg.text('amp ' + nf(this.currentAmp * 100, 0, 0) + '%', pg.width - 14 * ts, 34 * ts);

    // Bottom legend - wave type selector
    const labels: string[] = ['[A] sine', '[B] square', '[X] triangle', '[Y] saw'];
    const gap = pg.width / 5.0;
    for (let i = 0; i < 4; i++) {
      if (i === this.waveType) {
        pg.fill(app.g.red(this.WAVE_COLOR[i]), app.g.green(this.WAVE_COLOR[i]), app.g.blue(this.WAVE_COLOR[i]), 220);
      } else {
        pg.fill(255, 255, 255, 60);
      }
      pg.textSize(11 * ts);
      pg.textAlign(CENTER, BOTTOM);
      pg.text(labels[i], gap * (i + 1), pg.height - 10 * ts);
    }
  }

  // ── Frequency → note name ─────────────────────────────────────────────────────

  freqToNote(hz: number): string {
    const names: string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const midi = round(12 * (log(hz / 440.0) / log(2)) + 69);
    const octave = int(midi / 12) - 1;
    const note = ((midi % 12) + 12) % 12;
    return names[note] + octave;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Math Wave Scene ===',
      '',
      'Generates audio from a pure',
      'mathematical function, then',
      'visualises the exact PCM',
      'samples being synthesised.',
      '',
      'Top panel   : f(t) analytical',
      'Bottom panel: raw audio buffer',
      '',
      'Both panels show the same signal.',
      'That is the point.',
      '',
      'Keys: A sine  B square  X tri  Y saw',
      '      , octave-  . octave+',
      '',
      'Sine    : 1 harmonic, pure tone',
      'Square  : odd harmonics, 1/n',
      'Triangle: odd harmonics, 1/n²',
      'Sawtooth: all harmonics, 1/n',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Frequency (80–2400 Hz)'),
      new ControllerLayout('RStick ↕', 'Amplitude'),
      new ControllerLayout('A', 'Sine'),
      new ControllerLayout('B', 'Square'),
      new ControllerLayout('X', 'Triangle'),
      new ControllerLayout('Y', 'Sawtooth'),
      new ControllerLayout('LB', 'Octave down'),
      new ControllerLayout('RB', 'Octave up'),
    ];
  }
}
