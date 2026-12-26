import { type Voice } from '../audio/sound-board';
import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { millis, newTick } from '../core/frame-clock';
import {
  BLEND,
  BOTTOM,
  CENTER,
  HALF_PI,
  LEFT,
  PGraphics,
  RIGHT,
  TOP,
  TWO_PI,
  constrain,
  cos,
  floor,
  int,
  lerp,
  log,
  map,
  max,
  min,
  nf,
  round,
  sin,
} from '../processing/index';
import { HSBtoRGB, floorDiv } from '../processing/java';
import { InstrumentLabScene } from './instrument-lab-scene';

// ScaleDemo - the instrument lab's "scale walk": one instrument plays a scale
// slowly, note by note, up two octaves and back down, so you can see how
// every shape and line responds to each step in pitch.
//
// Opened from the instrument lab with d (controller: Back). Everything on
// screen except the "played" marks comes from what the visualizer HEARS
// (analyzer.pitch, PitchTracker.pde), so it is an honest test of the
// analysis, not a drawing of the score:
//   keyboard       played key lit, heard pitch marked above it (with cents)
//   staircase      heard pitch over the last few seconds: a scale = stairs
//   interval       Lissajous figure of the scale's first note against the
//                  heard note: simple ratios (octave 2:1, fifth 3:2) draw
//                  simple closed loops, more complex ratios draw denser
//                  patterns
//   chroma wheel   how strongly each of the 12 note names sounds (overtones
//                  light other petals too)
//   lane shapes    the five instrument lanes, as in the lab
export class ScaleDemo {
  lab!: InstrumentLabScene;

  readonly SCALE_NAMES: string[] = ['major', 'natural minor', 'minor pentatonic', 'chromatic'];
  readonly SCALES: Int32Array[] = [
    Int32Array.of(0, 2, 4, 5, 7, 9, 11),
    Int32Array.of(0, 2, 3, 5, 7, 8, 10),
    Int32Array.of(0, 3, 5, 7, 10),
    Int32Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
  ];
  readonly OCTAVES_WALKED = 2;
  // Interval names and the simple whole-number frequency ratio each one is
  // close to (what the interval figure draws), by semitones above the root.
  readonly INTERVAL_NAMES: string[] = [
    'unison',
    'minor 2nd',
    'major 2nd',
    'minor 3rd',
    'major 3rd',
    'perfect 4th',
    'tritone',
    'perfect 5th',
    'minor 6th',
    'major 6th',
    'minor 7th',
    'major 7th',
  ];
  // { upper, lower }: the interval's frequency ratio as whole numbers.
  readonly INTERVAL_RATIOS: Int32Array[] = [
    Int32Array.of(1, 1),
    Int32Array.of(16, 15),
    Int32Array.of(9, 8),
    Int32Array.of(6, 5),
    Int32Array.of(5, 4),
    Int32Array.of(4, 3),
    Int32Array.of(45, 32),
    Int32Array.of(3, 2),
    Int32Array.of(8, 5),
    Int32Array.of(5, 3),
    Int32Array.of(9, 5),
    Int32Array.of(15, 8),
  ];
  readonly NOTE_NAMES: string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // Melodic pads the demo can use (drums have no clear note).
  instruments!: Int32Array;
  instrumentChoice = 0;

  readonly START_NOTE_SECONDS = 1.6;
  readonly SHORTEST_NOTE_SECONDS = 0.4;
  readonly LONGEST_NOTE_SECONDS = 4.0;
  readonly NOTE_SECONDS_STEP = 0.2;
  readonly HISTORY_SECONDS = 16;
  readonly HISTORY_TICKS = round(this.HISTORY_SECONDS * 60); // one entry per 60 Hz logic tick
  readonly INTERVAL_FIGURE_POINTS = 2400; // enough for the busiest figure (45:32) to stay smooth
  readonly INTERVAL_FIGURE_SPIN = 0.5; // how fast the figure turns, radians per second
  readonly CENTS_PER_SEMITONE = 100;
  readonly BUTTONS = 6;
  readonly EXIT = 0;
  readonly PAUSE = 1;
  readonly SLOWER = 2;
  readonly FASTER = 3;
  readonly NEXT_SCALE = 4;
  readonly NEXT_INSTRUMENT = 5;
  readonly TRIGGER_PRESSED = 0.5;

  scale = 0;
  noteSeconds = this.START_NOTE_SECONDS;
  paused = false;
  position = 0; // index into the up-and-down walk
  nextNoteMillis = 0;
  playedMidi = -1; // note being played now
  rootMidi = 48; // the scale's first note (C3)
  heardHistory: Float32Array = new Float32Array(this.HISTORY_TICKS);
  playedHistory: Float32Array = new Float32Array(this.HISTORY_TICKS);
  historyHead = 0;
  buttonRect: Float32Array[] = Array.from({ length: this.BUTTONS }, () => new Float32Array(4));
  leftTriggerWasDown = false;
  rightTriggerWasDown = false;

  // Every note of the walk, synthesised at its exact pitch the first time it is
  // played (a few milliseconds each).
  notes: Map<number, Float32Array> = new Map();
  ringingVoice: Voice = null;

  constructor(lab: InstrumentLabScene) {
    this.lab = lab;
    this.instruments = Int32Array.of(lab.PIANO, lab.GUITAR, lab.VIOLIN, lab.FLUTE, lab.SYNTH, lab.VOCAL, lab.BASS);
    this.heardHistory.fill(NaN);
    this.playedHistory.fill(NaN);
  }

  instrument(): number {
    return this.instruments[this.instrumentChoice];
  }

  start(): void {
    this.position = 0;
    this.paused = false;
    this.chooseRoot();
    this.release();
    this.nextNoteMillis = millis();
    this.lab.selected = this.instrument();
  }

  release(): void {
    this.notes.clear();
    this.ringingVoice = null;
  }

  noteSamples(midi: number): Float32Array {
    let samples = this.notes.get(midi);
    if (samples == null) this.notes.set(midi, (samples = this.lab.makeNote(this.instrument(), 440 * Math.pow(2, (midi - 69) / 12.0))));
    return samples;
  }

  // Root = the C at or below the instrument's own note, one octave lower for
  // high instruments, so the two octaves walked sit where the instrument
  // sounds natural.
  chooseRoot(): void {
    const baseHz = this.lab.SOUND_BASE_HZ[this.instrument()][this.lab.sound[this.instrument()]];
    const baseMidi = round(69 + (12 * log(baseHz / 440)) / log(2));
    const cBelow = baseMidi - (((baseMidi % 12) + 12) % 12);
    this.rootMidi = cBelow >= 72 ? cBelow - 12 : cBelow;
  }

  // The walk: every scale note up OCTAVES_WALKED octaves, the top note, then
  // back down (without repeating the top or the bottom).
  walk(): Int32Array {
    const notes = this.SCALES[this.scale];
    const upCount = notes.length * this.OCTAVES_WALKED + 1;
    const up: Int32Array = new Int32Array(upCount);
    for (let i = 0; i < upCount - 1; i++) up[i] = notes[i % notes.length] + 12 * int(i / notes.length);
    up[upCount - 1] = 12 * this.OCTAVES_WALKED;
    const path: Int32Array = new Int32Array(upCount * 2 - 2);
    for (let i = 0; i < upCount; i++) path[i] = up[i];
    for (let i = 1; i < upCount - 1; i++) path[upCount - 1 + i] = up[upCount - 1 - i];
    return path;
  }

  goingUp(): boolean {
    const path = this.walk();
    const current = (this.position - 1 + path.length) % path.length;
    return current < int(path.length / 2) + 1;
  }

  tick(): void {
    if (!this.paused && millis() >= this.nextNoteMillis) {
      const path = this.walk();
      this.playedMidi = this.rootMidi + path[this.position % path.length];
      // Damp the previous note, like lifting a finger off a piano key: two
      // notes ringing at once would blur what the pitch tracker hears.
      if (this.ringingVoice != null) this.ringingVoice.stop();
      this.ringingVoice = null;
      if (this.lab.board != null) this.ringingVoice = this.lab.board.play(this.noteSamples(this.playedMidi), this.lab.SAMPLE_RATE);
      this.lab.padGlow[this.instrument()] = 1;
      this.position = (this.position + 1) % path.length;
      this.nextNoteMillis = millis() + round(this.noteSeconds * 1000);
    }
    // History gets one entry per 60 Hz logic tick (not per drawn frame), so
    // the staircase still covers HISTORY_SECONDS at any frame rate.
    if (!newTick()) return;
    const pitch = app.analyzer.pitch;
    this.heardHistory[this.historyHead] = pitch.hasNote ? pitch.midiNote : NaN;
    this.playedHistory[this.historyHead] = this.paused ? NaN : this.playedMidi;
    this.historyHead = (this.historyHead + 1) % this.HISTORY_TICKS;
  }

  // ── Input ──

  handleKey(k: string): void {
    if (k === ' ') this.press(this.PAUSE);
    if (k === '[') this.press(this.SLOWER);
    if (k === ']') this.press(this.FASTER);
    if (k === 'm' || k === 'M') this.press(this.NEXT_SCALE);
    if (k === '.') this.press(this.NEXT_INSTRUMENT);
    if (k === ',') {
      this.instrumentChoice = (this.instrumentChoice + this.instruments.length - 1) % this.instruments.length;
      this.start();
    }
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.press(this.PAUSE);
    if (c.bJustPressed) this.press(this.NEXT_SCALE);
    if (c.dpadRightJustPressed) this.press(this.NEXT_INSTRUMENT);
    if (c.dpadLeftJustPressed) this.handleKey(',');
    const leftDown = c.lt > this.TRIGGER_PRESSED;
    const rightDown = c.rt > this.TRIGGER_PRESSED;
    if (leftDown && !this.leftTriggerWasDown) this.press(this.SLOWER);
    if (rightDown && !this.rightTriggerWasDown) this.press(this.FASTER);
    this.leftTriggerWasDown = leftDown;
    this.rightTriggerWasDown = rightDown;
  }

  click(x: number, y: number): boolean {
    for (let b = 0; b < this.BUTTONS; b++) {
      if (this.lab.inside(this.buttonRect[b], x, y)) {
        this.press(b);
        return true;
      }
    }
    return false;
  }

  press(button: number): void {
    if (button === this.EXIT) this.lab.toggleScaleDemo();
    if (button === this.PAUSE) {
      this.paused = !this.paused;
      this.nextNoteMillis = millis();
      if (this.paused && this.ringingVoice != null) this.ringingVoice.stop();
    }
    if (button === this.SLOWER) this.noteSeconds = min(this.LONGEST_NOTE_SECONDS, this.noteSeconds + this.NOTE_SECONDS_STEP);
    if (button === this.FASTER) this.noteSeconds = max(this.SHORTEST_NOTE_SECONDS, this.noteSeconds - this.NOTE_SECONDS_STEP);
    if (button === this.NEXT_SCALE) {
      this.scale = (this.scale + 1) % this.SCALES.length;
      this.position = 0;
    }
    if (button === this.NEXT_INSTRUMENT) {
      this.instrumentChoice = (this.instrumentChoice + 1) % this.instruments.length;
      this.start();
    }
  }

  // ── Drawing ──

  // One colour per note name, round the colour wheel (C red, then on).
  noteColour(midi: number): number {
    const noteName = ((midi % 12) + 12) % 12;
    return HSBtoRGB(noteName / 12, 0.6, 1) | 0xff000000 | 0;
  }

  noteName(midi: number): string {
    return this.NOTE_NAMES[((midi % 12) + 12) % 12] + (floorDiv(midi, 12) - 1);
  }

  draw(pg: PGraphics, ts: number): void {
    this.tick();
    const W = pg.width;
    const H = pg.height;
    const margin = 32 * ts;
    const gap = 16 * ts;
    pg.background(0);
    pg.blendMode(BLEND);
    const pitch = app.analyzer.pitch;

    // Header.
    pg.noStroke();
    pg.textAlign(LEFT, TOP);
    pg.fill(225);
    pg.textSize(26 * ts);
    pg.text(
      'Scale walk: ' +
        this.noteName(this.rootMidi).replace(new RegExp('-?\\d', 'g'), '') +
        ' ' +
        this.SCALE_NAMES[this.scale] +
        ' on ' +
        this.lab.PAD_NAMES[this.instrument()].toLowerCase(),
      margin,
      margin,
    );
    pg.fill(130);
    pg.textSize(14 * ts);
    pg.text(
      'One note every ' +
        nf(this.noteSeconds, 0, 1) +
        ' s, ' +
        (this.goingUp() ? 'going up' : 'coming down') +
        (this.paused ? '  (paused)' : '') +
        '.  Everything below is what the visualizer HEARS, not the score.',
      margin,
      margin + 36 * ts,
    );

    const topRowsWidth = W * 0.75 - margin;
    const buttonY = margin + 64 * ts;
    const buttonHeight = 46 * ts;
    this.drawButtons(pg, margin, buttonY, topRowsWidth, buttonHeight, ts);

    // Played vs heard readout.
    const readoutY = buttonY + buttonHeight + gap;
    pg.textAlign(LEFT, TOP);
    pg.textSize(20 * ts);
    pg.fill(this.playedMidi >= 0 ? this.noteColour(this.playedMidi) : app.g.color(150));
    const played =
      this.playedMidi >= 0
        ? this.noteName(this.playedMidi) + '  ' + nf(440 * Math.pow(2, (this.playedMidi - 69) / 12.0), 0, 1) + ' Hz'
        : '-';
    pg.text('PLAYED  ' + played, margin, readoutY);
    let heard: string;
    if (pitch.hasNote) {
      const nearest = round(pitch.midiNote);
      const cents = round((pitch.midiNote - nearest) * this.CENTS_PER_SEMITONE);
      heard =
        this.noteName(nearest) +
        '  ' +
        nf(pitch.hz, 0, 1) +
        ' Hz  ' +
        (cents >= 0 ? '+' : '') +
        cents +
        ' cents   (sure: ' +
        round(pitch.confidence * 100) +
        '%)';
      pg.fill(this.noteColour(nearest));
    } else {
      heard = 'no clear note';
      pg.fill(150);
    }
    pg.text('HEARD   ' + heard, margin + topRowsWidth * 0.33, readoutY);

    // Keyboard.
    const keyboardY = readoutY + 34 * ts;
    const keyboardHeight = H * 0.13;
    this.drawKeyboard(pg, margin, keyboardY, W - 2 * margin, keyboardHeight, ts);

    // Middle row: staircase | interval figure | chroma wheel.
    const middleY = keyboardY + keyboardHeight + gap * 1.5;
    const middleHeight = H * 0.3;
    const staircaseWidth = (W - 2 * margin) * 0.5;
    const figureWidth = (W - 2 * margin - staircaseWidth - 2 * gap) / 2;
    this.drawStaircase(pg, margin, middleY, staircaseWidth, middleHeight, ts);
    this.drawIntervalFigure(pg, margin + staircaseWidth + gap, middleY, figureWidth, middleHeight, ts);
    this.drawChromaWheel(pg, margin + staircaseWidth + figureWidth + 2 * gap, middleY, figureWidth, middleHeight, ts);

    // Bottom row: the five lane shapes, as in the lab.
    const lanesY = middleY + middleHeight + gap;
    const shapeWidth = (W - 2 * margin - (this.lab.LANES - 1) * gap) / this.lab.LANES;
    for (let lane = 0; lane < this.lab.LANES; lane++) {
      this.lab.drawLaneShapeBox(pg, lane, margin + lane * (shapeWidth + gap), lanesY, shapeWidth, H - margin - lanesY, ts);
    }
  }

  drawButtons(pg: PGraphics, x: number, y: number, totalWidth: number, h: number, ts: number): void {
    const labels: string[] = [
      '< Back to the lab',
      this.paused ? 'Play' : 'Pause',
      'Slower',
      'Faster',
      'Scale: ' + this.SCALE_NAMES[this.scale],
      'Instrument: ' + this.lab.PAD_NAMES[this.instrument()],
    ];
    const keys: string[] = [
      'key d   pad Back',
      'key SPACE   pad A',
      'key [   pad LT',
      'key ]   pad RT',
      'key m   pad B',
      'keys , .   pad D-pad',
    ];
    const gap = 10 * ts;
    const w = (totalWidth - (this.BUTTONS - 1) * gap) / this.BUTTONS;
    for (let b = 0; b < this.BUTTONS; b++) {
      const bx = x + b * (w + gap);
      this.buttonRect[b] = Float32Array.of(bx, y, w, h);
      const lit = b === this.PAUSE && this.paused;
      pg.stroke(lit ? app.g.color(120, 220, 120) : app.g.color(110));
      pg.strokeWeight(1.5 * ts);
      pg.fill(lit ? app.g.color(30, 70, 30) : app.g.color(28));
      pg.rect(bx, y, w, h, 8 * ts);
      pg.noStroke();
      pg.textAlign(CENTER, CENTER);
      pg.fill(235);
      pg.textSize(14 * ts);
      pg.text(labels[b], bx + w / 2, y + h * 0.36);
      pg.fill(130);
      pg.textSize(11 * ts);
      pg.text(keys[b], bx + w / 2, y + h * 0.74);
    }
  }

  // Lowest and highest key drawn: the walked range plus a few keys of room.
  lowestKey(): number {
    return this.rootMidi - 5;
  }
  highestKey(): number {
    return this.rootMidi + 12 * this.OCTAVES_WALKED + 5;
  }

  isBlackKey(midi: number): boolean {
    const n = ((midi % 12) + 12) % 12;
    return n === 1 || n === 3 || n === 6 || n === 8 || n === 10;
  }

  // Horizontal centre of a key; fractional notes fall between neighbours.
  keyCentre(midi: number, x: number, w: number): number {
    let whiteKeys = 0;
    for (let m = this.lowestKey(); m <= this.highestKey(); m++) if (!this.isBlackKey(m)) whiteKeys++;
    const whiteWidth = w / whiteKeys;
    const whole = floor(midi);
    const share = midi - whole;
    return lerp(this.wholeKeyCentre(whole, x, whiteWidth), this.wholeKeyCentre(whole + 1, x, whiteWidth), share);
  }

  wholeKeyCentre(midi: number, x: number, whiteWidth: number): number {
    let whitesBefore = 0;
    for (let m = this.lowestKey(); m < midi; m++) if (!this.isBlackKey(m)) whitesBefore++;
    return this.isBlackKey(midi) ? x + whitesBefore * whiteWidth : x + (whitesBefore + 0.5) * whiteWidth;
  }

  drawKeyboard(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    let whiteKeys = 0;
    for (let m = this.lowestKey(); m <= this.highestKey(); m++) if (!this.isBlackKey(m)) whiteKeys++;
    const whiteWidth = w / whiteKeys;
    const blackWidth = whiteWidth * 0.6;
    const blackHeight = h * 0.62;
    const markerSpace = 16 * ts;
    const keysY = y + markerSpace;
    const keysHeight = h - markerSpace;
    const inScale: boolean[] = new Array<boolean>(12).fill(false);
    for (const n of this.SCALES[this.scale]) inScale[(((this.rootMidi + n) % 12) + 12) % 12] = true;

    pg.strokeWeight(1 * ts);
    let whiteIndex = 0;
    for (let m = this.lowestKey(); m <= this.highestKey(); m++) {
      if (this.isBlackKey(m)) continue;
      const kx = x + whiteIndex * whiteWidth;
      pg.stroke(60);
      pg.fill(m === this.playedMidi ? this.noteColour(m) : inScale[m % 12] ? app.g.color(235) : app.g.color(150));
      pg.rect(kx, keysY, whiteWidth, keysHeight, 0, 0, 4 * ts, 4 * ts);
      if (m % 12 === 0) {
        pg.noStroke();
        pg.fill(60);
        pg.textAlign(CENTER, BOTTOM);
        pg.textSize(11 * ts);
        pg.text(this.noteName(m), kx + whiteWidth / 2, keysY + keysHeight - 4 * ts);
      }
      whiteIndex++;
    }
    for (let m = this.lowestKey(); m <= this.highestKey(); m++) {
      if (!this.isBlackKey(m)) continue;
      const cx = this.wholeKeyCentre(m, x, whiteWidth);
      pg.stroke(20);
      pg.fill(m === this.playedMidi ? this.noteColour(m) : inScale[m % 12] ? app.g.color(70) : app.g.color(25));
      pg.rect(cx - blackWidth / 2, keysY, blackWidth, keysHeight * 0.62, 0, 0, 3 * ts, 3 * ts);
    }

    // Heard pitch: a triangle above the keys, at the exact (fractional) note.
    const pitch = app.analyzer.pitch;
    if (pitch.hasNote && pitch.midiNote >= this.lowestKey() - 0.5 && pitch.midiNote <= this.highestKey() + 0.5) {
      const mx = this.keyCentre(pitch.midiNote, x, w);
      pg.noStroke();
      pg.fill(this.noteColour(pitch.midiNote));
      pg.triangle(mx - 8 * ts, y, mx + 8 * ts, y, mx, y + markerSpace - 2 * ts);
    }
  }

  drawPanelFrame(pg: PGraphics, x: number, y: number, w: number, h: number, title: string, ts: number): void {
    pg.noFill();
    pg.stroke(70);
    pg.strokeWeight(1 * ts);
    pg.rect(x, y, w, h, 10 * ts);
    pg.noStroke();
    pg.fill(170);
    pg.textAlign(LEFT, TOP);
    pg.textSize(13 * ts);
    pg.text(title, x + 10 * ts, y + 8 * ts);
  }

  drawStaircase(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    this.drawPanelFrame(pg, x, y, w, h, 'Heard pitch, last ' + round(this.HISTORY_SECONDS) + ' s   (thin line = what was played)', ts);
    const top = y + 32 * ts;
    const bottom = y + h - 12 * ts;
    const left = x + 46 * ts;
    const right = x + w - 12 * ts;
    const lowNote = this.rootMidi - 2;
    const highNote = this.rootMidi + 12 * this.OCTAVES_WALKED + 2;

    // A grid line and label for every scale note.
    pg.textAlign(RIGHT, CENTER);
    const labelSize = 11 * ts;
    pg.textSize(labelSize);
    let lastLabelY = Number.MAX_VALUE;
    for (let octave = 0; octave <= this.OCTAVES_WALKED; octave++) {
      for (const n of this.SCALES[this.scale]) {
        const midi = this.rootMidi + 12 * octave + n;
        if (midi > this.rootMidi + 12 * this.OCTAVES_WALKED) continue;
        const ly = map(midi, lowNote, highNote, bottom, top);
        pg.stroke(n === 0 ? 70 : 38);
        pg.strokeWeight(1 * ts);
        pg.line(left, ly, right, ly);
        // Semitone neighbours (E-F, B-C) sit too close for two labels.
        const nextRootY = map(this.rootMidi + 12 * (octave + 1), lowNote, highNote, bottom, top);
        const crowdsNextRoot = n !== 0 && octave < this.OCTAVES_WALKED && ly - nextRootY < labelSize;
        if (n !== 0 && (lastLabelY - ly < labelSize || crowdsNextRoot)) continue;
        pg.noStroke();
        pg.fill(n === 0 ? 190 : 110);
        pg.text(this.noteName(midi), left - 6 * ts, ly);
        lastLabelY = ly;
      }
    }

    // Played (thin, grey) then heard (thick, note-coloured).
    pg.noFill();
    pg.strokeWeight(1 * ts);
    pg.stroke(110);
    this.drawHistoryLine(pg, this.playedHistory, left, right, top, bottom, lowNote, highNote, false);
    pg.strokeWeight(3.5 * ts);
    this.drawHistoryLine(pg, this.heardHistory, left, right, top, bottom, lowNote, highNote, true);
  }

  drawHistoryLine(
    pg: PGraphics,
    history: Float32Array,
    left: number,
    right: number,
    top: number,
    bottom: number,
    lowNote: number,
    highNote: number,
    coloured: boolean,
  ): void {
    let previousX = 0;
    let previousY = 0;
    let hasPrevious = false;
    for (let i = 0; i < this.HISTORY_TICKS; i++) {
      const midi = history[(this.historyHead + i) % this.HISTORY_TICKS];
      if (Number.isNaN(midi) || midi < lowNote || midi > highNote) {
        hasPrevious = false;
        continue;
      }
      const px = map(i, 0, this.HISTORY_TICKS - 1, left, right);
      const py = map(midi, lowNote, highNote, bottom, top);
      if (hasPrevious) {
        if (coloured) pg.stroke(this.noteColour(round(midi)));
        pg.line(previousX, previousY, px, py);
      }
      previousX = px;
      previousY = py;
      hasPrevious = true;
    }
  }

  // The interval between the scale's first note and the heard note, drawn as
  // a Lissajous figure of its whole-number ratio (5:4 for a major third):
  // x makes `lower` turns while y makes `upper` turns, so the curve closes.
  // Small numbers (octave 2:1, fifth 3:2) give a simple, calm shape; big ones
  // (tritone 45:32) a dense, busy one, which is roughly how they sound.
  drawIntervalFigure(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    const pitch = app.analyzer.pitch;
    if (!pitch.hasNote) {
      this.drawPanelFrame(pg, x, y, w, h, 'Interval from ' + this.noteName(this.rootMidi), ts);
      return;
    }
    const heardMidi = pitch.midiNote;
    const semitones = round(heardMidi - this.rootMidi);
    const within = ((semitones % 12) + 12) % 12;
    const octaves = floorDiv(semitones, 12);
    let upper = this.INTERVAL_RATIOS[within][0];
    let lower = this.INTERVAL_RATIOS[within][1];
    let name: string;
    if (within === 0 && octaves > 0) {
      // Whole octaves: draw them as 2:1 (more would be the same curve, busier).
      upper = 2;
      lower = 1;
      name = octaves === 1 ? 'octave' : octaves + ' octaves';
    } else {
      name = this.INTERVAL_NAMES[within] + (octaves > 0 ? ' + ' + octaves + ' oct' : '');
    }
    const ratioLabel = within === 0 && octaves > 0 ? (1 << octaves) + ':1' : upper + ':' + lower;
    this.drawPanelFrame(pg, x, y, w, h, 'Interval from ' + this.noteName(this.rootMidi) + ': ' + name + '  (' + ratioLabel + ')', ts);

    const cx = x + w / 2;

    const cy = y + h / 2 + 12 * ts;

    const reach = min(w, h - 40 * ts) * 0.42;
    const spin = (millis() / 1000.0) * this.INTERVAL_FIGURE_SPIN;
    pg.noFill();
    pg.stroke(this.noteColour(heardMidi));
    pg.strokeWeight(2 * ts);
    pg.beginShape();
    for (let i = 0; i <= this.INTERVAL_FIGURE_POINTS; i++) {
      const turn = (TWO_PI * i) / this.INTERVAL_FIGURE_POINTS;
      pg.vertex(cx + reach * sin(lower * turn), cy + reach * sin(upper * turn + spin));
    }
    pg.endShape();
  }

  drawChromaWheel(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    this.drawPanelFrame(pg, x, y, w, h, 'Note colours heard (chroma)', ts);
    const pitch = app.analyzer.pitch;
    const cx = x + w / 2;
    const cy = y + h / 2 + 12 * ts;
    const reach = min(w, h - 40 * ts) * 0.36;
    const hub = reach * 0.18;
    pg.textAlign(CENTER, CENTER);
    pg.textSize(12 * ts);
    for (let n = 0; n < 12; n++) {
      const angle = (TWO_PI * n) / 12 - HALF_PI;
      const strength = constrain(pitch.chroma[n], 0, 1);
      const tip = hub + (reach - hub) * strength;
      const c = this.noteColour(n);
      pg.stroke(app.g.red(c), app.g.green(c), app.g.blue(c), 60 + 195 * strength);
      pg.strokeWeight((4 + 10 * strength) * ts);
      pg.line(cx + cos(angle) * hub, cy + sin(angle) * hub, cx + cos(angle) * tip, cy + sin(angle) * tip);
      pg.noStroke();
      pg.fill(strength > 0.5 ? c : app.g.color(120));
      pg.text(this.NOTE_NAMES[n], cx + cos(angle) * (reach + 16 * ts), cy + sin(angle) * (reach + 16 * ts));
    }
  }

  controllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('Back', 'Back to the lab'),
      new ControllerLayout('A', 'Pause / play'),
      new ControllerLayout('B', 'Next scale'),
      new ControllerLayout('D-pad left/right', 'Instrument'),
      new ControllerLayout('LT / RT', 'Slower / faster'),
    ];
  }
}
