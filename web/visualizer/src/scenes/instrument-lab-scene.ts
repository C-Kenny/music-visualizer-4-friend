import { SoundBoard } from '../audio/sound-board';
import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, millis } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { drawLaneShape } from '../core/lane-shapes';
import {
  BLEND,
  BOTTOM,
  CENTER,
  LEFT,
  PGraphics,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  constrain,
  exp,
  int,
  lerp,
  log,
  max,
  min,
  nf,
  pow,
  println,
  round,
  sin,
  sqrt,
} from '../processing/index';
import { JavaRandom } from '../processing/java';
import { drawInstrumentIcon } from './instrument-icons';
import { ScaleDemo } from './scale-demo';

// InstrumentLabScene - test pads: play one instrument at a time (or a mix you
// pick) and see how the visualizer reacts.
//
// Every control is an on-screen button that shows its own key and
// controller button, so nothing needs remembering:
//   pad (click / its number key)     solo: play it; the loop plays only it
//   "+ add to loop" bar on a pad (or Shift+number, right-click)   mix
//   buttons row: previous/next sound, loop on/off, slower/faster, all in loop
//   pitch row: note/octave down/up, melody (scale the loop walks), reset
// Controller: D-pad left/right picks a pad, A plays it, D-pad up/down
// changes its sound, Y adds it to the loop, X = all, Start = loop,
// LT/RT = note down/up, B = next melody.
//
// Pitch works by playback speed (Sampler.rate): 2x = one octave up, and
// 2^(n/12) = n semitones. Each pad has several single-voice samplers used in
// turn, so a ringing note keeps its pitch when the next one changes it.
//
// Ten instruments, each with a few sounds, all SYNTHESISED here (a few lines
// of maths each): no sample files, no licences, same on every machine. Each
// pad says which analyzer lane it should light; the five lane shapes at the
// bottom (LaneShapes.pde) show what the visualizer actually hears. Shapes
// other than the expected one moving = the sound spills into other ranges.
//
// Sounds play through a Minim AudioOutput and the analysis listens to that
// output (audio.analysisOverride), so what you hear is exactly what is
// analysed. A song pauses while the lab is open; live input is ignored.
// Not in the show rotation: press ~ (Shift + backtick) to open it.
// Scale demo (ScaleDemo.pde): d / controller Back walks a scale slowly.
export class InstrumentLabScene extends IScene {
  readonly SAMPLE_RATE = 44100;
  readonly VOICES_PER_PAD = 4;
  readonly LOOP_START_BPM = 120;
  readonly LOOP_BPM_STEP = 5;
  readonly LOOP_SLOWEST_BPM = 60;
  readonly LOOP_FASTEST_BPM = 200;
  readonly STEPS_PER_BEAT = 2; // eighth notes; a bar is 8 steps
  readonly PEAK_LEVEL = 0.8;
  readonly PAD_FADE = 0.12;
  readonly PADS_PER_ROW = 5;

  // Analyzer lanes, in analyzer.instruments order.
  readonly KICK_LANE = 0;
  readonly BASS_LANE = 1;
  readonly MELODY_LANE = 2;
  readonly SNARE_LANE = 3;
  readonly HATS_LANE = 4;
  readonly LANES = 5;
  readonly LANE_COLOURS: Int32Array = Int32Array.of(
    app.g.color(255, 90, 90),
    app.g.color(255, 170, 60),
    app.g.color(120, 220, 120),
    app.g.color(90, 190, 255),
    app.g.color(200, 140, 255),
  );

  // Instruments (pads), in key order 1..9, 0.
  readonly KICK = 0;
  readonly SNARE = 1;
  readonly HAT = 2;
  readonly BASS = 3;
  readonly VOCAL = 4;
  readonly GUITAR = 5;
  readonly PIANO = 6;
  readonly VIOLIN = 7;
  readonly FLUTE = 8;
  readonly SYNTH = 9;
  readonly INSTRUMENTS = 10;
  readonly PAD_NAMES: string[] = ['Kick', 'Snare', 'Hi-hat', 'Bass', 'Vocal', 'Guitar', 'Piano', 'Violin', 'Flute', 'Synth'];
  readonly PAD_KEYS: string[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  // Shift + the number key on a US keyboard (other layouts: use the "+ add to loop" bar).
  readonly MIX_KEYS: string[] = ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'];
  readonly EXPECTED_LANE: Int32Array = Int32Array.of(
    this.KICK_LANE,
    this.SNARE_LANE,
    this.HATS_LANE,
    this.BASS_LANE,
    this.MELODY_LANE,
    this.MELODY_LANE,
    this.MELODY_LANE,
    this.MELODY_LANE,
    this.MELODY_LANE,
    this.MELODY_LANE,
  );
  // When each instrument plays in the loop: one bar of eighth notes, x = play.
  readonly LOOP_PATTERN: string[] = [
    'x...x...',
    '..x...x.',
    'xxxxxxxx',
    'x..x....',
    'x.......',
    'x...x...',
    'x..x..x.',
    'x.......',
    'x...x...',
    'x.x.x.x.',
  ];
  readonly SOUND_NAMES: string[][] = [
    ['deep 808', 'punchy', 'soft acoustic'],
    ['tight snare', 'clap', 'rimshot'],
    ['closed hat', 'open hat', 'shaker', 'crash cymbal'],
    ['buzzy saw', 'deep sub', 'plucky'],
    ['"aah"', '"ooh"', '"eee"', 'low male "aah"'],
    ['plucked note', 'chord strum', 'low E string', 'muted pluck'],
    ['middle C', 'low C', 'C major chord'],
    ['bowed A', 'low G', 'pizzicato'],
    ['high A', 'low A'],
    ['saw lead', 'detuned chord'],
  ];

  // Base note of each sound in Hz (0 = noise, no clear note), for the
  // note name shown on the pad.
  readonly SOUND_BASE_HZ: Float32Array[] = [
    Float32Array.of(45, 60, 55),
    Float32Array.of(185, 0, 450),
    Float32Array.of(0, 0, 0, 0),
    Float32Array.of(55, 41, 82),
    Float32Array.of(220, 220, 220, 110),
    Float32Array.of(196, 82.4, 82.4, 196),
    Float32Array.of(261.6, 130.8, 261.6),
    Float32Array.of(440, 196, 440),
    Float32Array.of(880, 440),
    Float32Array.of(220, 220),
  ];
  readonly NOTE_NAMES: string[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  readonly SEMITONES_PER_OCTAVE = 12;
  readonly LOWEST_PITCH_STEP = -36;
  readonly HIGHEST_PITCH_STEP = 48;

  // Melodies the loop walks through (semitones from the pad's own pitch).
  // Drums keep their pitch; every other instrument follows the melody.
  readonly MELODY_NAMES: string[] = ['one note', 'major scale', 'minor pentatonic', 'octave jumps', 'low-to-high sweep'];
  readonly MELODIES: Int32Array[] = [
    Int32Array.of(0),
    Int32Array.of(0, 2, 4, 5, 7, 9, 11, 12),
    Int32Array.of(0, 3, 5, 7, 10, 12),
    Int32Array.of(-12, 0, 12, 24),
    Int32Array.of(-24, -21, -18, -15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36),
  ];
  readonly MELODY_PATTERN = 'x.x.x.x.'; // a note on every beat while a melody plays

  // Buttons: the controls row, then the pitch row.
  readonly PREVIOUS_SOUND = 0;
  readonly NEXT_SOUND = 1;
  readonly LOOP_TOGGLE = 2;
  readonly SLOWER = 3;
  readonly FASTER = 4;
  readonly ALL_IN_LOOP = 5;
  readonly NOTE_DOWN = 6;
  readonly NOTE_UP = 7;
  readonly OCTAVE_DOWN = 8;
  readonly OCTAVE_UP = 9;
  readonly NEXT_MELODY = 10;
  readonly RESET_PITCH = 11;
  // Mouse wheel = octave up/down, at most one octave per this many ms, so a
  // fast flick of the wheel cannot fling the note out of range.
  readonly WHEEL_OCTAVE_PAUSE_MS = 180;
  readonly TRIGGER_PRESSED = 0.5;

  // Every pad and the scale demo play into it; it follows the listening volume
  // (Up/Down keys) and lets the analysis hear the full-level mix.
  board: SoundBoard = null;
  pitchStep: Int32Array = new Int32Array(this.INSTRUMENTS); // semitones up/down from the sound's own pitch
  melodyPosition: Int32Array = new Int32Array(this.INSTRUMENTS);
  lastPlayedStep: Float32Array = new Float32Array(this.INSTRUMENTS);
  melody = 0;
  leftTriggerWasDown = false;
  rightTriggerWasDown = false;
  sound: Int32Array = new Int32Array(this.INSTRUMENTS); // chosen sound per instrument
  inLoop: boolean[] = new Array<boolean>(this.INSTRUMENTS).fill(false);
  selected = this.KICK;
  padGlow: Float32Array = new Float32Array(this.INSTRUMENTS);
  beatFlash = 0;
  songWasPlaying = false;

  looping = false;
  loopBpm = this.LOOP_START_BPM;
  loopStep = 0;
  nextStepMillis = 0;

  // Where things were drawn (buffer pixels), for mouse clicks: x, y, w, h.
  padRect: Float32Array[] = Array.from({ length: this.INSTRUMENTS }, () => new Float32Array(4));
  loopBarRect: Float32Array[] = Array.from({ length: this.INSTRUMENTS }, () => new Float32Array(4));
  // Control panel widgets (LabControls, drawn by drawControlPanels).
  loopToggleRect: Float32Array = new Float32Array(4);
  allInLoopRect: Float32Array = new Float32Array(4);
  tempoTrackRect: Float32Array = new Float32Array(4);
  soundBackRect: Float32Array = new Float32Array(4);
  soundNextRect: Float32Array = new Float32Array(4);
  pitchTrackRect: Float32Array = new Float32Array(4);
  pitchResetRect: Float32Array = new Float32Array(4);
  melodyBackRect: Float32Array = new Float32Array(4);
  melodyNextRect: Float32Array = new Float32Array(4);
  melodyDotRect: Float32Array[] = Array.from({ length: this.MELODY_NAMES.length }, () => new Float32Array(4));
  readonly NOT_DRAGGING = 0;
  readonly DRAGGING_TEMPO = 1;
  readonly DRAGGING_PITCH = 2;
  dragging = this.NOT_DRAGGING;
  lastWheelMillis = -this.WHEEL_OCTAVE_PAUSE_MS;
  bufferToWindow = 1;

  scaleDemo = new ScaleDemo(this);
  showingScaleDemo = false;

  toggleScaleDemo(): void {
    this.showingScaleDemo = !this.showingScaleDemo;
    this.looping = false;
    if (this.showingScaleDemo) this.scaleDemo.start();
  }

  // Cache only the current variant per pad.
  readonly padSamples: Float32Array[] = new Array<Float32Array>(this.INSTRUMENTS).fill(null);
  readonly cachedVariant: Int32Array = new Int32Array(this.INSTRUMENTS);

  needsWarmUp(): boolean {
    return true;
  }
  warmUp(pg: PGraphics): void {
    for (let i = 0; i < this.INSTRUMENTS; i++) this.samplesForPad(i);
  }

  samplesForPad(instrument: number): Float32Array {
    const variant = this.sound[instrument];
    if (this.padSamples[instrument] == null || this.cachedVariant[instrument] !== variant) {
      this.padSamples[instrument] = this.makeSound(instrument, variant);
      this.cachedVariant[instrument] = variant;
    }
    return this.padSamples[instrument];
  }

  onEnter(): void {
    if (app.audio == null || this.board != null) return;
    this.looping = false;
    this.showingScaleDemo = false;
    this.board = SoundBoard.open(app.audio.fft.timeSize());
    if (this.board == null) {
      println('[InstrumentLab] no audio output available');
      return;
    }
    this.board.setVolume(app.audio.volume);
    this.songWasPlaying = app.audio.player != null && app.audio.player.isPlaying();
    if (this.songWasPlaying) app.audio.player.pause();
    app.audio.analysisOverrideSampleRate = this.board.sampleRate;
    app.audio.analysisOverride = this.board.mix;
    this.solo(this.selected, false);
  }

  // The loop sequencer and the scale demo schedule sound by millis(), so
  // drawing more often only makes their timing finer.
  rendersEveryFrame(): boolean {
    return true;
  }

  onExit(): void {
    this.scaleDemo.release();
    if (app.audio != null) app.audio.analysisOverride = null;
    this.board?.close();
    this.board = null;
    if (this.songWasPlaying && app.config.SONG_PLAYING && app.audio != null && app.audio.player != null) app.audio.player.play();
    this.songWasPlaying = false;
  }

  // Once per frame: hear the mix, and stay at the same listening volume as the
  // song (Up/Down still work while the lab is open).
  followListeningVolume(): void {
    if (this.board == null) return;
    this.board.setVolume(app.audio.volume);
    this.board.listen();
  }

  // ── Input ──

  applyController(c: Controller): void {
    if (c.backJustPressed && !c.startButton) {
      this.toggleScaleDemo();
      return;
    } // Back + Start stays the kill switch
    if (this.showingScaleDemo) {
      this.scaleDemo.applyController(c);
      return;
    }
    if (c.dpadLeftJustPressed) this.solo((this.selected + this.INSTRUMENTS - 1) % this.INSTRUMENTS, true);
    if (c.dpadRightJustPressed) this.solo((this.selected + 1) % this.INSTRUMENTS, true);
    if (c.aJustPressed) this.solo(this.selected, true);
    if (c.dpadUpJustPressed) this.changeSound(1);
    if (c.dpadDownJustPressed) this.changeSound(-1);
    if (c.yJustPressed) this.toggleInMix(this.selected);
    if (c.xJustPressed) this.allInLoop();
    if (c.startJustPressed) this.toggleLoop();
    if (c.bJustPressed) this.pressControl(this.NEXT_MELODY);
    const leftDown = c.lt > this.TRIGGER_PRESSED;
    const rightDown = c.rt > this.TRIGGER_PRESSED;
    if (leftDown && !this.leftTriggerWasDown) this.pressControl(this.NOTE_DOWN);
    if (rightDown && !this.rightTriggerWasDown) this.pressControl(this.NOTE_UP);
    this.leftTriggerWasDown = leftDown;
    this.rightTriggerWasDown = rightDown;
  }

  claimsKey(k: string): boolean {
    for (let i = 0; i < this.INSTRUMENTS; i++) if (k === this.PAD_KEYS[i] || k === this.MIX_KEYS[i]) return true;
    return (
      k === ' ' ||
      k === '[' ||
      k === ']' ||
      k === ',' ||
      k === '.' ||
      k === 'a' ||
      k === 'A' ||
      k === 'd' ||
      k === 'D' ||
      k === 'z' ||
      k === 'x' ||
      k === 'Z' ||
      k === 'X' ||
      k === 'm' ||
      k === 'M' ||
      k === 'r' ||
      k === 'R'
    );
  }

  handleKey(k: string): void {
    if (k === ' ' && app.clickForwardedAsSpace) return; // a mouse click, not the Space key
    if (k === 'd' || k === 'D') {
      this.toggleScaleDemo();
      return;
    }
    if (this.showingScaleDemo) {
      this.scaleDemo.handleKey(k);
      return;
    }
    for (let i = 0; i < this.INSTRUMENTS; i++) {
      if (k === this.PAD_KEYS[i]) this.solo(i, true);
      if (k === this.MIX_KEYS[i]) this.toggleInMix(i);
    }
    if (k === ',') this.pressControl(this.PREVIOUS_SOUND);
    if (k === '.') this.pressControl(this.NEXT_SOUND);
    if (k === ' ') this.pressControl(this.LOOP_TOGGLE);
    if (k === '[') this.pressControl(this.SLOWER);
    if (k === ']') this.pressControl(this.FASTER);
    if (k === 'a' || k === 'A') this.pressControl(this.ALL_IN_LOOP);
    if (k === 'z') this.pressControl(this.NOTE_DOWN);
    if (k === 'x') this.pressControl(this.NOTE_UP);
    if (k === 'Z') this.pressControl(this.OCTAVE_DOWN);
    if (k === 'X') this.pressControl(this.OCTAVE_UP);
    if (k === 'm' || k === 'M') this.pressControl(this.NEXT_MELODY);
    if (k === 'r' || k === 'R') this.pressControl(this.RESET_PITCH);
  }

  handleMousePressed(button: number, x: number, y: number): void {
    const bx = x * this.bufferToWindow;
    const by = y * this.bufferToWindow;
    if (this.showingScaleDemo) {
      this.scaleDemo.click(bx, by);
      return;
    }
    for (let i = 0; i < this.INSTRUMENTS; i++) {
      if (this.inside(this.loopBarRect[i], bx, by)) {
        this.toggleInMix(i);
        return;
      }
      if (this.inside(this.padRect[i], bx, by)) {
        if (button === RIGHT) this.toggleInMix(i);
        else this.solo(i, true);
        return;
      }
    }
    if (this.inside(this.loopToggleRect, bx, by)) this.pressControl(this.LOOP_TOGGLE);
    if (this.inside(this.allInLoopRect, bx, by)) this.pressControl(this.ALL_IN_LOOP);
    if (this.inside(this.soundBackRect, bx, by)) this.pressControl(this.PREVIOUS_SOUND);
    if (this.inside(this.soundNextRect, bx, by)) this.pressControl(this.NEXT_SOUND);
    if (this.inside(this.pitchResetRect, bx, by)) this.pressControl(this.RESET_PITCH);
    if (this.inside(this.melodyBackRect, bx, by)) this.chooseMelody(this.melody - 1);
    if (this.inside(this.melodyNextRect, bx, by)) this.chooseMelody(this.melody + 1);
    for (let m = 0; m < this.MELODY_NAMES.length; m++) if (this.inside(this.melodyDotRect[m], bx, by)) this.chooseMelody(m);
    if (this.inside(this.tempoTrackRect, bx, by)) {
      this.dragging = this.DRAGGING_TEMPO;
      this.dragTo(bx);
    }
    if (this.inside(this.pitchTrackRect, bx, by)) {
      this.dragging = this.DRAGGING_PITCH;
      this.dragTo(bx);
    }
  }

  handleMouseDragged(button: number, x: number, y: number): void {
    if (this.dragging !== this.NOT_DRAGGING) this.dragTo(x * this.bufferToWindow);
  }

  handleMouseReleased(button: number): void {
    this.dragging = this.NOT_DRAGGING;
  }

  // Slider drags: tempo in whole BPM, pitch in whole semitones (a note plays
  // each time the pitch lands on a new semitone, so you hear where you are).
  dragTo(bx: number): void {
    if (this.dragging === this.DRAGGING_TEMPO) {
      const share = constrain((bx - this.tempoTrackRect[0]) / this.tempoTrackRect[2], 0, 1);
      this.loopBpm = round(lerp(this.LOOP_SLOWEST_BPM, this.LOOP_FASTEST_BPM, share));
    }
    if (this.dragging === this.DRAGGING_PITCH) {
      const share = constrain((bx - this.pitchTrackRect[0]) / this.pitchTrackRect[2], 0, 1);
      const step = round(lerp(this.LOWEST_PITCH_STEP, this.HIGHEST_PITCH_STEP, share));
      if (step !== this.pitchStep[this.selected]) {
        this.pitchStep[this.selected] = step;
        this.play(this.selected);
      }
    }
  }

  // Wheel up = octave up. Clicks closer together than WHEEL_OCTAVE_PAUSE_MS
  // are ignored, so one flick moves one octave at a time.
  handleMouseWheel(delta: number): void {
    if (this.showingScaleDemo || delta === 0) return;
    if (millis() - this.lastWheelMillis < this.WHEEL_OCTAVE_PAUSE_MS) return;
    this.lastWheelMillis = millis();
    this.pressControl(delta < 0 ? this.OCTAVE_UP : this.OCTAVE_DOWN);
  }

  chooseMelody(index: number): void {
    this.melody = (index + this.MELODIES.length) % this.MELODIES.length;
    for (let i = 0; i < this.INSTRUMENTS; i++) this.melodyPosition[i] = 0;
  }

  inside(r: Float32Array, x: number, y: number): boolean {
    return x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
  }

  pressControl(button: number): void {
    if (button === this.PREVIOUS_SOUND) this.changeSound(-1);
    if (button === this.NEXT_SOUND) this.changeSound(1);
    if (button === this.LOOP_TOGGLE) this.toggleLoop();
    if (button === this.SLOWER) this.loopBpm = max(this.LOOP_SLOWEST_BPM, this.loopBpm - this.LOOP_BPM_STEP);
    if (button === this.FASTER) this.loopBpm = min(this.LOOP_FASTEST_BPM, this.loopBpm + this.LOOP_BPM_STEP);
    if (button === this.ALL_IN_LOOP) this.allInLoop();
    if (button === this.NOTE_DOWN) this.shiftPitch(-1);
    if (button === this.NOTE_UP) this.shiftPitch(1);
    if (button === this.OCTAVE_DOWN) this.shiftPitch(-this.SEMITONES_PER_OCTAVE);
    if (button === this.OCTAVE_UP) this.shiftPitch(this.SEMITONES_PER_OCTAVE);
    if (button === this.NEXT_MELODY) this.chooseMelody(this.melody + 1);
    if (button === this.RESET_PITCH) {
      this.pitchStep[this.selected] = 0;
      this.play(this.selected);
    }
  }

  shiftPitch(semitones: number): void {
    this.pitchStep[this.selected] = constrain(this.pitchStep[this.selected] + semitones, this.LOWEST_PITCH_STEP, this.HIGHEST_PITCH_STEP);
    this.play(this.selected);
  }

  followsMelody(instrument: number): boolean {
    return this.melody > 0 && instrument !== this.KICK && instrument !== this.SNARE && instrument !== this.HAT;
  }

  solo(instrument: number, playNow: boolean): void {
    this.selected = instrument;
    for (let i = 0; i < this.INSTRUMENTS; i++) this.inLoop[i] = i === instrument;
    if (playNow) this.play(instrument);
  }

  toggleInMix(instrument: number): void {
    this.inLoop[instrument] = !this.inLoop[instrument];
    this.selected = instrument;
  }

  allInLoop(): void {
    for (let i = 0; i < this.INSTRUMENTS; i++) this.inLoop[i] = true;
  }

  changeSound(direction: number): void {
    const count = this.SOUND_NAMES[this.selected].length;
    this.sound[this.selected] = (this.sound[this.selected] + direction + count) % count;
    this.play(this.selected);
  }

  toggleLoop(): void {
    this.looping = !this.looping;
    this.loopStep = 0;
    this.nextStepMillis = millis();
  }

  // Play one note `melodyStep` semitones away from the pad's own pitch.
  play(instrument: number, melodyStep: number = 0): void {
    if (this.board == null) return;
    const step = constrain(this.pitchStep[instrument] + melodyStep, this.LOWEST_PITCH_STEP, this.HIGHEST_PITCH_STEP);
    this.board.play(this.samplesForPad(instrument), this.SAMPLE_RATE, pow(2, step / this.SEMITONES_PER_OCTAVE));
    this.lastPlayedStep[instrument] = step;
    this.padGlow[instrument] = 1;
  }

  // "A3  220 Hz" for a sound with a clear note; "+3 semitones" for noise.
  noteLabel(instrument: number): string {
    const step = this.lastPlayedStep[instrument];
    const baseHz = this.SOUND_BASE_HZ[instrument][this.sound[instrument]];
    if (baseHz <= 0) return step === 0 ? 'own pitch' : (step > 0 ? '+' : '') + int(step) + ' semitones';
    const hz = baseHz * pow(2, step / this.SEMITONES_PER_OCTAVE);
    const midiNote = round(69 + (this.SEMITONES_PER_OCTAVE * log(hz / 440)) / log(2)); // 69 = A4 = 440 Hz
    const name = this.NOTE_NAMES[((midiNote % 12) + 12) % 12] + (int(midiNote / 12) - 1);
    return name + '  ' + (hz >= 1000 ? nf(hz / 1000, 0, 2) + ' kHz' : nf(hz, 0, 0) + ' Hz');
  }

  runLoop(): void {
    if (!this.looping) return;
    const stepMillis = round(60000 / this.loopBpm / this.STEPS_PER_BEAT);
    const now = millis();
    while (now >= this.nextStepMillis) {
      for (let i = 0; i < this.INSTRUMENTS; i++) {
        if (!this.inLoop[i]) continue;
        const pattern = this.followsMelody(i) ? this.MELODY_PATTERN : this.LOOP_PATTERN[i];
        if (pattern.charAt(this.loopStep % pattern.length) !== 'x') continue;
        if (this.followsMelody(i)) {
          const notes = this.MELODIES[this.melody];
          this.play(i, notes[this.melodyPosition[i] % notes.length]);
          this.melodyPosition[i]++;
        } else {
          this.play(i);
        }
      }
      this.loopStep++;
      this.nextStepMillis += stepMillis;
    }
  }

  // ── Drawing ──

  drawScene(pg: PGraphics): void {
    this.followListeningVolume();
    if (this.showingScaleDemo) {
      for (let i = 0; i < this.INSTRUMENTS; i++) this.padGlow[i] = lerp(this.padGlow[i], 0, ease(this.PAD_FADE));
      this.bufferToWindow = pg.width / app.width;
      this.scaleDemo.draw(pg, app.uiScale());
      return;
    }
    this.runLoop();
    for (let i = 0; i < this.INSTRUMENTS; i++) this.padGlow[i] = lerp(this.padGlow[i], 0, ease(this.PAD_FADE));
    if (beatOnce()) this.beatFlash = 1;
    this.beatFlash = lerp(this.beatFlash, 0, ease(this.PAD_FADE));

    const ts = app.uiScale();
    const W = pg.width;
    const H = pg.height;
    const margin = 32 * ts;
    const gap = 14 * ts;
    this.bufferToWindow = W / app.width;
    pg.background(0);
    pg.blendMode(BLEND);

    pg.noStroke();
    pg.fill(225);
    pg.textAlign(LEFT, TOP);
    pg.textSize(26 * ts);
    pg.text('Instrument lab', margin, margin);
    pg.fill(130);
    pg.textSize(14 * ts);
    pg.text(
      'Click a pad (or press its key) to hear it alone.  The bar on each pad adds it to the loop.  Shapes at the bottom = what the visualizer hears.  d (pad Back) = scale demo.  Scroll wheel = octave.',
      margin,
      margin + 36 * ts,
    );
    if (this.board == null) {
      pg.fill(255, 120, 120);
      pg.text('No audio output: the lab cannot play sounds here.', margin, margin + 56 * ts);
    }

    // Keep the top rows clear of the system HUD panel in the top-right corner.
    const topRowsWidth = W * 0.75 - margin;
    let y = margin + 80 * ts;
    this.drawBeatRow(pg, margin, y, ts);
    y += 50 * ts;
    const panelHeight = 112 * ts;
    this.drawControlPanels(pg, margin, y, topRowsWidth, panelHeight, ts);
    y = max(y + panelHeight + 2 * gap, H * 0.27);

    const padWidth = (W - 2 * margin - (this.PADS_PER_ROW - 1) * gap) / this.PADS_PER_ROW;
    const padHeight = H * 0.14;
    for (let i = 0; i < this.INSTRUMENTS; i++) {
      const column = i % this.PADS_PER_ROW;
      const row = int(i / this.PADS_PER_ROW);
      this.drawPad(pg, i, margin + column * (padWidth + gap), y + row * (padHeight + gap), padWidth, padHeight, ts);
    }
    y += 2 * (padHeight + gap) + gap;

    const shapeWidth = (W - 2 * margin - (this.LANES - 1) * gap) / this.LANES;
    for (let lane = 0; lane < this.LANES; lane++) {
      this.drawLaneShapeBox(pg, lane, margin + lane * (shapeWidth + gap), y, shapeWidth, H - margin - y, ts);
    }
  }

  drawBeatRow(pg: PGraphics, x: number, y: number, ts: number): void {
    const lamp = 30 * ts;
    pg.noStroke();
    pg.fill(40);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(255, 255 * this.beatFlash);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(225);
    pg.textAlign(LEFT, CENTER);
    pg.textSize(17 * ts);
    const heard = app.analyzer.hasTempo ? 'beat clock hears ' + nf(app.analyzer.bpm, 0, 1) + ' BPM' : 'beat clock: finding the tempo...';
    let mix = '';
    for (let i = 0; i < this.INSTRUMENTS; i++) if (this.inLoop[i]) mix += (mix.length > 0 ? ' + ' : '') + this.PAD_NAMES[i];
    const loop =
      (this.looping ? 'loop playing at ' : 'loop stopped, ') +
      nf(this.loopBpm, 0, 0) +
      ' BPM: ' +
      (mix.length > 0 ? mix : 'nothing in the loop');
    pg.text('BEAT    ' + heard + '      ' + loop, x + lamp + 14 * ts, y + lamp / 2);
  }

  // ── Control panels: Loop | Sound | Pitch | Melody ──
  // Four labelled groups instead of a wall of buttons. Sliders drag, arrows
  // step, and each group's keys and controller buttons are listed under it.

  drawControlPanels(pg: PGraphics, x: number, y: number, totalWidth: number, h: number, ts: number): void {
    const gap = 12 * ts;
    const shares: Float32Array = Float32Array.of(0.28, 0.18, 0.34, 0.2);
    const usable = totalWidth - 3 * gap;
    let px = x;
    this.drawLoopPanel(pg, px, y, usable * shares[0], h, ts);
    px += usable * shares[0] + gap;
    this.drawSoundPanel(pg, px, y, usable * shares[1], h, ts);
    px += usable * shares[1] + gap;
    this.drawPitchPanel(pg, px, y, usable * shares[2], h, ts);
    px += usable * shares[2] + gap;
    this.drawMelodyPanel(pg, px, y, usable * shares[3], h, ts);
  }

  // Frame, title (top-left) and key hints (bottom). Returns the inner area's
  // top and bottom as { top, bottom }.
  drawPanel(pg: PGraphics, x: number, y: number, w: number, h: number, title: string, keys: string, ts: number): Float32Array {
    pg.stroke(70);
    pg.strokeWeight(1.2 * ts);
    pg.fill(16);
    pg.rect(x, y, w, h, 10 * ts);
    pg.noStroke();
    pg.textAlign(LEFT, TOP);
    pg.textSize(13 * ts);
    pg.fill(170);
    pg.text(title, x + 12 * ts, y + 9 * ts);
    pg.textAlign(LEFT, BOTTOM);
    pg.textSize(11 * ts);
    pg.fill(105);
    pg.text(keys, x + 12 * ts, y + h - 8 * ts);
    return Float32Array.of(y + 32 * ts, y + h - 26 * ts);
  }

  drawSmallButton(pg: PGraphics, rect: Float32Array, label: string, lit: boolean, ts: number): void {
    pg.stroke(lit ? app.g.color(120, 220, 120) : app.g.color(105));
    pg.strokeWeight(1.3 * ts);
    pg.fill(lit ? app.g.color(30, 70, 30) : app.g.color(30));
    pg.rect(rect[0], rect[1], rect[2], rect[3], 7 * ts);
    pg.noStroke();
    pg.fill(235);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(14 * ts);
    pg.text(label, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2 - 1 * ts);
  }

  // A slider: track, filled part up to `share` (0..1), round knob, and
  // optional tick marks at the given shares.
  drawSlider(pg: PGraphics, track: Float32Array, share: number, ticks: Float32Array, c: number, ts: number): void {
    const cy = track[1] + track[3] / 2;
    const knobX = track[0] + share * track[2];
    pg.stroke(60);
    pg.strokeWeight(6 * ts);
    pg.line(track[0], cy, track[0] + track[2], cy);
    pg.stroke(c);
    pg.line(track[0], cy, knobX, cy);
    if (ticks != null) {
      pg.stroke(120);
      pg.strokeWeight(1.5 * ts);
      for (const t of ticks) {
        const tx = track[0] + t * track[2];
        pg.line(tx, cy - 9 * ts, tx, cy + 9 * ts);
      }
    }
    pg.noStroke();
    pg.fill(235);
    pg.ellipse(knobX, cy, 18 * ts, 18 * ts);
    pg.fill(c);
    pg.ellipse(knobX, cy, 9 * ts, 9 * ts);
  }

  drawLoopPanel(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    const inner = this.drawPanel(pg, x, y, w, h, 'Loop', 'SPACE play/stop   [ ] tempo   A all   (pad Start, X)', ts);
    const rowHeight = inner[1] - inner[0];
    const buttonWidth = 86 * ts;
    const pad = 12 * ts;
    this.loopToggleRect = Float32Array.of(x + pad, inner[0], buttonWidth, rowHeight);
    this.drawSmallButton(pg, this.loopToggleRect, this.looping ? 'Stop' : 'Play', this.looping, ts);
    this.allInLoopRect = Float32Array.of(x + w - pad - buttonWidth, inner[0], buttonWidth, rowHeight);
    this.drawSmallButton(pg, this.allInLoopRect, 'All in', false, ts);

    const sliderLeft = x + pad * 2 + buttonWidth;

    const sliderRight = x + w - pad * 2 - buttonWidth;
    pg.fill(220);
    pg.textAlign(CENTER, TOP);
    pg.textSize(14 * ts);
    pg.text(nf(this.loopBpm, 0, 0) + ' BPM', (sliderLeft + sliderRight) / 2, inner[0] - 2 * ts);
    this.tempoTrackRect = Float32Array.of(sliderLeft, inner[0] + rowHeight * 0.35, sliderRight - sliderLeft, rowHeight * 0.65);
    this.drawSlider(
      pg,
      this.tempoTrackRect,
      (this.loopBpm - this.LOOP_SLOWEST_BPM) / (this.LOOP_FASTEST_BPM - this.LOOP_SLOWEST_BPM),
      null,
      app.g.color(120, 220, 120),
      ts,
    );
  }

  drawSoundPanel(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    const inner = this.drawPanel(pg, x, y, w, h, 'Sound: ' + this.PAD_NAMES[this.selected], ', .   (pad D-pad down/up)', ts);
    const rowHeight = inner[1] - inner[0];
    const arrowWidth = 40 * ts;
    const pad = 12 * ts;
    this.soundBackRect = Float32Array.of(x + pad, inner[0], arrowWidth, rowHeight);
    this.soundNextRect = Float32Array.of(x + w - pad - arrowWidth, inner[0], arrowWidth, rowHeight);
    this.drawSmallButton(pg, this.soundBackRect, '<', false, ts);
    this.drawSmallButton(pg, this.soundNextRect, '>', false, ts);
    const count = this.SOUND_NAMES[this.selected].length;
    pg.fill(235);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(15 * ts);
    pg.text(this.SOUND_NAMES[this.selected][this.sound[this.selected]], x + w / 2, inner[0] + rowHeight * 0.38);
    pg.fill(120);
    pg.textSize(11 * ts);
    pg.text(this.sound[this.selected] + 1 + ' of ' + count, x + w / 2, inner[0] + rowHeight * 0.8);
  }

  drawPitchPanel(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    const step = this.pitchStep[this.selected];
    const shift = step === 0 ? 'own pitch' : (step > 0 ? '+' : '') + step + ' semitones';
    const inner = this.drawPanel(
      pg,
      x,
      y,
      w,
      h,
      'Pitch: ' + this.PAD_NAMES[this.selected] + '   ' + this.noteLabel(this.selected) + '   (' + shift + ')',
      'drag   wheel = octave   z x semitone   Shift+Z/X octave   r reset',
      ts,
    );
    const rowHeight = inner[1] - inner[0];
    const pad = 12 * ts;
    const resetWidth = 70 * ts;
    this.pitchResetRect = Float32Array.of(x + w - pad - resetWidth, inner[0], resetWidth, rowHeight);
    this.drawSmallButton(pg, this.pitchResetRect, 'Reset', false, ts);

    const left = x + pad + 8 * ts;

    const right = x + w - pad * 2 - resetWidth - 8 * ts;
    this.pitchTrackRect = Float32Array.of(left, inner[0] + rowHeight * 0.1, right - left, rowHeight * 0.6);
    const range = this.HIGHEST_PITCH_STEP - this.LOWEST_PITCH_STEP;
    const octaves = round(range / this.SEMITONES_PER_OCTAVE);
    const ticks: Float32Array = new Float32Array(octaves + 1);
    for (let o = 0; o <= octaves; o++) ticks[o] = (o * this.SEMITONES_PER_OCTAVE) / range;
    this.drawSlider(
      pg,
      this.pitchTrackRect,
      (step - this.LOWEST_PITCH_STEP) / range,
      ticks,
      this.LANE_COLOURS[this.EXPECTED_LANE[this.selected]],
      ts,
    );
    // Octave labels under the ticks.
    pg.fill(115);
    pg.textAlign(CENTER, TOP);
    pg.textSize(10 * ts);
    for (let o = 0; o <= octaves; o++) {
      const octaveShift = int((this.LOWEST_PITCH_STEP + o * this.SEMITONES_PER_OCTAVE) / this.SEMITONES_PER_OCTAVE);
      const label = octaveShift === 0 ? '0' : (octaveShift > 0 ? '+' : '') + octaveShift;
      pg.text(label, this.pitchTrackRect[0] + ticks[o] * this.pitchTrackRect[2], this.pitchTrackRect[1] + this.pitchTrackRect[3] + 1 * ts);
    }
  }

  drawMelodyPanel(pg: PGraphics, x: number, y: number, w: number, h: number, ts: number): void {
    const inner = this.drawPanel(pg, x, y, w, h, 'Melody (the loop walks it)', 'm   (pad B)', ts);
    const rowHeight = inner[1] - inner[0];
    const arrowWidth = 34 * ts;
    const pad = 12 * ts;
    this.melodyBackRect = Float32Array.of(x + pad, inner[0], arrowWidth, rowHeight);
    this.melodyNextRect = Float32Array.of(x + w - pad - arrowWidth, inner[0], arrowWidth, rowHeight);
    this.drawSmallButton(pg, this.melodyBackRect, '<', false, ts);
    this.drawSmallButton(pg, this.melodyNextRect, '>', false, ts);
    pg.fill(this.melody > 0 ? app.g.color(150, 230, 150) : app.g.color(235));
    pg.textAlign(CENTER, CENTER);
    pg.textSize(14 * ts);
    pg.text(this.MELODY_NAMES[this.melody], x + w / 2, inner[0] + rowHeight * 0.35);
    // One clickable dot per melody, the current one filled.
    const dot = 9 * ts;
    const spacing = 20 * ts;
    const firstX = x + w / 2 - (spacing * (this.MELODY_NAMES.length - 1)) / 2;
    const dotY = inner[0] + rowHeight * 0.78;
    for (let m = 0; m < this.MELODY_NAMES.length; m++) {
      const dx = firstX + m * spacing;
      this.melodyDotRect[m] = Float32Array.of(dx - spacing / 2, dotY - spacing / 2, spacing, spacing);
      pg.noStroke();
      pg.fill(m === this.melody ? app.g.color(235) : app.g.color(80));
      pg.ellipse(dx, dotY, dot, dot);
    }
  }

  drawPad(pg: PGraphics, i: number, x: number, y: number, w: number, h: number, ts: number): void {
    const c = this.LANE_COLOURS[this.EXPECTED_LANE[i]];
    const glow = this.padGlow[i];
    const base = this.inLoop[i] ? 0.25 : 0.08;
    const loopBarHeight = h * 0.24;
    this.padRect[i] = Float32Array.of(x, y, w, h - loopBarHeight);
    this.loopBarRect[i] = Float32Array.of(x, y + h - loopBarHeight, w, loopBarHeight);

    pg.stroke(c);
    pg.strokeWeight((i === this.selected ? 5 : 1.5) * ts);
    pg.fill(app.g.red(c) * (base + 0.6 * glow), app.g.green(c) * (base + 0.6 * glow), app.g.blue(c) * (base + 0.6 * glow));
    pg.rect(x, y, w, h, 12 * ts);

    // Key chip, top-left.
    pg.textSize(14 * ts);
    const keyLabel = 'key ' + this.PAD_KEYS[i];
    const chipWidth = pg.textWidth(keyLabel) + 12 * ts;
    pg.noStroke();
    pg.fill(0, 150);
    pg.rect(x + 8 * ts, y + 8 * ts, chipWidth, 22 * ts, 5 * ts);
    pg.fill(235);
    pg.textAlign(LEFT, CENTER);
    pg.text(keyLabel, x + 14 * ts, y + 19 * ts);
    if (i === this.selected) {
      pg.textAlign(RIGHT, CENTER);
      pg.fill(200);
      pg.textSize(11 * ts);
      pg.text('selected  (pad A plays)', x + w - 10 * ts, y + 19 * ts);
    }

    const bodyHeight = h - loopBarHeight;
    // Instrument icon on the left (InstrumentIcons.pde: pad i = icon i).
    const iconSize = min(bodyHeight * 0.5, w * 0.16);
    drawInstrumentIcon(pg, i, x + 14 * ts + iconSize / 2, y + bodyHeight * 0.58, iconSize, c);

    pg.textAlign(CENTER, CENTER);
    pg.fill(255);
    pg.textSize(22 * ts);
    pg.text(this.PAD_NAMES[i], x + w / 2, y + bodyHeight * 0.45);
    pg.textSize(13 * ts);
    pg.fill(210);
    pg.text('< ' + this.SOUND_NAMES[i][this.sound[i]] + ' >    ' + this.noteLabel(i), x + w / 2, y + bodyHeight * 0.68);
    pg.fill(c);
    pg.textSize(11 * ts);
    pg.text(
      'should light: ' + app.analyzer.instruments[this.EXPECTED_LANE[i]].name + (this.followsMelody(i) ? '   (follows melody)' : ''),
      x + w / 2,
      y + bodyHeight * 0.88,
    );

    // "+ add to loop" bar along the bottom of the pad.
    const barY = y + h - loopBarHeight;
    pg.fill(this.inLoop[i] ? c : app.g.color(0, 120));
    pg.rect(x + 3 * ts, barY, w - 6 * ts, loopBarHeight - 3 * ts, 0, 0, 10 * ts, 10 * ts);
    pg.fill(this.inLoop[i] ? 0 : 190);
    pg.textSize(12 * ts);
    const barLabel = this.inLoop[i] ? 'IN LOOP  (click to remove)' : '+ add to loop';
    pg.text(barLabel + '    Shift+' + this.PAD_KEYS[i], x + w / 2, barY + loopBarHeight / 2 - 1 * ts);
  }

  // One analyzer lane, drawn as its shape, with its label ABOVE the shape
  // (the HUD panels sit along the bottom edge). Framed when the selected pad
  // should light it.
  drawLaneShapeBox(pg: PGraphics, lane: number, x: number, y: number, w: number, h: number, ts: number): void {
    const heard = app.analyzer.instruments[lane];
    const labelSpace = 30 * ts;
    if (this.EXPECTED_LANE[this.selected] === lane) {
      pg.noFill();
      pg.stroke(this.LANE_COLOURS[lane], 120);
      pg.strokeWeight(1.5 * ts);
      pg.rect(x, y, w, h, 12 * ts);
    }
    pg.noStroke();
    pg.fill(this.LANE_COLOURS[lane]);
    pg.textAlign(CENTER, TOP);
    pg.textSize(13 * ts);
    pg.text('heard as ' + heard.name + '  (' + heard.rangeLabel() + ')', x + w / 2, y + 8 * ts);
    const shapeSize = min(w, h - labelSpace) * 0.85;
    drawLaneShape(pg, heard, x + w / 2, y + labelSpace + (h - labelSpace) / 2, shapeSize, this.LANE_COLOURS[lane], millis() / 1000.0);
  }

  // ── Synthesised sounds (mono, SAMPLE_RATE) ──

  makeSound(instrument: number, variant: number): Float32Array {
    switch (instrument) {
      case this.KICK:
        // start pitch, end pitch, pitch drop speed, length of the boom, click
        if (variant === 1) return this.kickSound(180, 60, 0.02, 0.07, 0.5);
        if (variant === 2) return this.kickSound(110, 55, 0.05, 0.09, 0.15);
        return this.kickSound(150, 45, 0.035, 0.2, 0.3);
      case this.SNARE:
        if (variant === 1) return this.clapSound();
        if (variant === 2) return this.snareSound(0.15, 0.012, 450, 0.02);
        return this.snareSound(0.7, 0.06, 185, 0.03);
      case this.HAT:
        // length, decay, how many shakes
        if (variant === 1) return this.hatSound(0.4, 0.12, 1);
        if (variant === 2) return this.hatSound(0.15, 0.03, 3);
        if (variant === 3) return this.hatSound(1.5, 0.45, 1);
        return this.hatSound(0.08, 0.015, 1);
      case this.BASS:
        // pitch, how many harmonics, how dark, length
        if (variant === 1) return this.bassSound(41, 2, 3.0, 0.45);
        if (variant === 2) return this.bassSound(82, 16, 1.0, 0.12);
        return this.bassSound(55, 12, 1.5, 0.25);
      case this.VOCAL:
        // voice pitch and the vowel's three resonances (formants)
        if (variant === 1) return this.vocalSound(220, Float32Array.of(300, 870, 2240));
        if (variant === 2) return this.vocalSound(220, Float32Array.of(270, 2290, 3010));
        if (variant === 3) return this.vocalSound(110, Float32Array.of(730, 1090, 2440));
        return this.vocalSound(220, Float32Array.of(800, 1150, 2900));
      case this.GUITAR:
        // notes, time between strings, how long the string rings
        if (variant === 1) return this.pluckedStrings(Float32Array.of(82.4, 123.5, 164.8, 207.7, 246.9, 329.6), 0.018, 0.996);
        if (variant === 2) return this.pluckedStrings(Float32Array.of(82.4), 0, 0.997);
        if (variant === 3) return this.pluckedStrings(Float32Array.of(196), 0, 0.97);
        return this.pluckedStrings(Float32Array.of(196), 0, 0.996);
      case this.PIANO:
        // notes
        if (variant === 1) return this.pianoNotes(Float32Array.of(130.8));
        if (variant === 2) return this.pianoNotes(Float32Array.of(261.6, 329.6, 392.0));
        return this.pianoNotes(Float32Array.of(261.6));
      case this.VIOLIN:
        if (variant === 1) return this.bowedString(196);
        if (variant === 2) return this.pluckedStrings(Float32Array.of(440), 0, 0.985);
        return this.bowedString(440);
      case this.FLUTE:
        if (variant === 1) return this.fluteNote(440);
        return this.fluteNote(880);
      default:
        // synth: notes
        if (variant === 1) return this.synthNotes(Float32Array.of(220, 261.6, 329.6));
        return this.synthNotes(Float32Array.of(220));
    }
  }

  // One note of an instrument at an exact pitch, at full length (the scale
  // demo uses this instead of speeding a sample up, which would also shorten
  // it). Pure maths: safe to call from a background thread.
  makeNote(instrument: number, hz: number): Float32Array {
    switch (instrument) {
      case this.BASS:
        return this.bassSound(hz, 12, 1.5, 0.6);
      case this.VOCAL:
        return this.vocalSound(hz, Float32Array.of(800, 1150, 2900));
      case this.GUITAR:
        return this.pluckedStrings(Float32Array.of(hz), 0, 0.996);
      case this.VIOLIN:
        return this.bowedString(hz);
      case this.FLUTE:
        return this.fluteNote(hz);
      case this.SYNTH:
        return this.synthNotes(Float32Array.of(hz));
      default:
        return this.pianoNotes(Float32Array.of(hz));
    }
  }

  silence(seconds: number): Float32Array {
    return new Float32Array(round(seconds * this.SAMPLE_RATE));
  }

  normalised(samples: Float32Array): Float32Array {
    let loudest = 1e-9;
    for (const v of samples) loudest = max(loudest, abs(v));
    for (let i = 0; i < samples.length; i++) samples[i] *= this.PEAK_LEVEL / loudest;
    return samples;
  }

  // A sine whose pitch drops fast from startHz to endHz: the "boom".
  kickSound(startHz: number, endHz: number, dropSeconds: number, decaySeconds: number, clickAmount: number): Float32Array {
    const s = this.silence(decaySeconds * 4);
    let phase = 0;
    const noise = new JavaRandom(1);
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const pitch = endHz + (startHz - endHz) * exp(-t / dropSeconds);
      phase += (TWO_PI * pitch) / this.SAMPLE_RATE;
      const click = t < 0.003 ? (noise.nextFloat() * 2 - 1) * clickAmount : 0;
      s[i] = sin(phase) * exp(-t / decaySeconds) + click;
    }
    return this.normalised(s);
  }

  // A low note made of harmonics; fewer and quieter harmonics = rounder.
  bassSound(pitch: number, harmonics: number, darkness: number, decaySeconds: number): Float32Array {
    const s = this.silence(decaySeconds * 2.5);
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      let v = 0;
      for (let harmonic = 1; harmonic <= harmonics; harmonic++) v += sin(TWO_PI * harmonic * pitch * t) / pow(harmonic, darkness);
      const attack = min(1, t / 0.005);
      s[i] = v * attack * exp(-t / decaySeconds);
    }
    return this.normalised(s);
  }

  // A sung vowel with vibrato: harmonics of the voice, shaped by the three
  // resonances (formants) that make the vowel recognisable.
  vocalSound(voiceHz: number, formantHz: Float32Array): Float32Array {
    const LENGTH = 0.7;
    const s = this.silence(LENGTH);
    const formantGain: Float32Array = Float32Array.of(1.0, 0.6, 0.25);
    const formantWidth = 130;
    let phase = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const pitch = voiceHz * (1 + 0.012 * sin(TWO_PI * 5 * t));
      phase += (TWO_PI * pitch) / this.SAMPLE_RATE;
      let v = 0;
      for (let harmonic = 1; harmonic * pitch < 4000; harmonic++) {
        const frequency = harmonic * pitch;
        let strength = 0;
        for (let f = 0; f < formantHz.length; f++) {
          const distance = (frequency - formantHz[f]) / formantWidth;
          strength += formantGain[f] * exp(-distance * distance);
        }
        v += strength * sin(harmonic * phase);
      }
      const envelope = min(1, t / 0.04) * min(1, (LENGTH - t) / 0.1);
      s[i] = v * envelope;
    }
    return this.normalised(s);
  }

  // Plucked strings (Karplus-Strong): a burst of noise circulates in a loop
  // one string-period long and is gently smoothed each trip round, which
  // turns it into a decaying string tone. `ringing` near 1 = long sustain.
  // Several notes `gapSeconds` apart make a strum.
  pluckedStrings(notesHz: Float32Array, gapSeconds: number, ringing: number): Float32Array {
    const LENGTH = 1.6;
    const s = this.silence(LENGTH + gapSeconds * notesHz.length);
    const noise = new JavaRandom(5);
    for (let n = 0; n < notesHz.length; n++) {
      const period = max(2, round(this.SAMPLE_RATE / notesHz[n]));
      const string_: Float32Array = new Float32Array(period);
      for (let i = 0; i < period; i++) string_[i] = noise.nextFloat() * 2 - 1;
      const start = round(n * gapSeconds * this.SAMPLE_RATE);
      let position = 0;
      for (let i = start; i < s.length; i++) {
        const next = (position + 1) % period;
        s[i] += string_[position];
        string_[position] = ringing * 0.5 * (string_[position] + string_[next]);
        position = next;
      }
    }
    return this.normalised(s);
  }

  // Piano-ish: each note's harmonics fade, the high ones faster; real piano
  // strings are stiff, so their harmonics sit slightly sharp (stiffness).
  pianoNotes(notesHz: Float32Array): Float32Array {
    const LENGTH = 2.0;
    const STIFFNESS = 0.0004;
    const MOST_HARMONICS = 15;
    const s = this.silence(LENGTH);
    for (const pitch of notesHz) {
      for (let harmonic = 1; harmonic <= MOST_HARMONICS; harmonic++) {
        const frequency = harmonic * pitch * sqrt(1 + STIFFNESS * harmonic * harmonic);
        if (frequency > 8000) break;
        const strength = 1.0 / harmonic;
        const fadeSeconds = 1.2 / pow(harmonic, 0.7);
        for (let i = 0; i < s.length; i++) {
          const t = i / this.SAMPLE_RATE;
          s[i] += strength * sin(TWO_PI * frequency * t) * exp(-t / fadeSeconds) * min(1, t / 0.002);
        }
      }
    }
    return this.normalised(s);
  }

  // Bowed string: a bright, buzzy tone (all harmonics) that swells in slowly,
  // with vibrato, and the wooden body boosting around 3 kHz.
  bowedString(pitchHz: number): Float32Array {
    const LENGTH = 1.2;
    const BODY_HZ = 3000;
    const BODY_WIDTH = 1200;
    const s = this.silence(LENGTH);
    let phase = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const pitch = pitchHz * (1 + 0.007 * sin(TWO_PI * 6 * t) * min(1, t / 0.3));
      phase += (TWO_PI * pitch) / this.SAMPLE_RATE;
      let v = 0;
      for (let harmonic = 1; harmonic * pitch < 8000; harmonic++) {
        const distance = (harmonic * pitch - BODY_HZ) / BODY_WIDTH;
        v += (sin(harmonic * phase) / harmonic) * (1 + 1.5 * exp(-distance * distance));
      }
      const envelope = min(1, t / 0.15) * min(1, (LENGTH - t) / 0.15);
      s[i] = v * envelope;
    }
    return this.normalised(s);
  }

  // Flute: almost a pure tone with a little breath noise and vibrato.
  fluteNote(pitchHz: number): Float32Array {
    const LENGTH = 1.0;
    const s = this.silence(LENGTH);
    const noise = new JavaRandom(6);
    let phase = 0;
    let breath = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const pitch = pitchHz * (1 + 0.005 * sin(TWO_PI * 5 * t));
      phase += (TWO_PI * pitch) / this.SAMPLE_RATE;
      breath += 0.1 * (noise.nextFloat() * 2 - 1 - breath); // soft, muffled hiss
      const tone = sin(phase) + 0.25 * sin(2 * phase) + 0.1 * sin(3 * phase);
      const envelope = min(1, t / 0.08) * min(1, (LENGTH - t) / 0.1);
      s[i] = (tone + 0.4 * breath) * envelope;
    }
    return this.normalised(s);
  }

  // Synth: two slightly out-of-tune sawtooth waves per note (the "fat" sound),
  // through a filter that starts bright and closes down.
  synthNotes(notesHz: Float32Array): Float32Array {
    const LENGTH = 0.6;
    const DETUNE = 1.006;
    const s = this.silence(LENGTH);
    const phases: Float32Array = new Float32Array(notesHz.length * 2);
    let filtered = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      let raw = 0;
      for (let n = 0; n < notesHz.length; n++) {
        for (let copy = 0; copy < 2; copy++) {
          const p = n * 2 + copy;
          phases[p] = (phases[p] + (notesHz[n] * (copy === 0 ? 1 : DETUNE)) / this.SAMPLE_RATE) % 1;
          raw += 2 * phases[p] - 1;
        }
      }
      const cutoffShare = 0.05 + 0.4 * exp(-t / 0.15);
      filtered += cutoffShare * (raw - filtered);
      const envelope = min(1, t / 0.01) * min(1, (LENGTH - t) / 0.08);
      s[i] = filtered * envelope;
    }
    return this.normalised(s);
  }

  // Bright noise plus a short "body" tone.
  snareSound(noiseAmount: number, noiseDecay: number, bodyHz: number, bodyDecay: number): Float32Array {
    const s = this.silence(0.25);
    const noise = new JavaRandom(2);
    let previous = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const white = noise.nextFloat() * 2 - 1;
      const bright = white - previous; // a simple high-pass: keep the hiss
      previous = white;
      s[i] = bright * noiseAmount * exp(-t / noiseDecay) + sin(TWO_PI * bodyHz * t) * 0.5 * exp(-t / bodyDecay);
    }
    return this.normalised(s);
  }

  // Several quick noise bursts, like hands clapping slightly apart.
  clapSound(): Float32Array {
    const BURST_STARTS: Float32Array = Float32Array.of(0, 0.011, 0.023, 0.034);
    const s = this.silence(0.3);
    const noise = new JavaRandom(4);
    let previous = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const white = noise.nextFloat() * 2 - 1;
      const bright = white - previous;
      previous = white;
      let envelope = 0;
      for (let b = 0; b < BURST_STARTS.length; b++) {
        const since = t - BURST_STARTS[b];
        if (since >= 0) envelope = max(envelope, exp(-since / (b === BURST_STARTS.length - 1 ? 0.08 : 0.006)));
      }
      s[i] = bright * envelope;
    }
    return this.normalised(s);
  }

  // Very high noise; `shakes` > 1 makes a rattling shaker.
  hatSound(lengthSeconds: number, decaySeconds: number, shakes: number): Float32Array {
    const s = this.silence(lengthSeconds);
    const noise = new JavaRandom(3);
    let previous = 0;
    let previousBright = 0;
    const shakeSeconds = lengthSeconds / shakes;
    for (let i = 0; i < s.length; i++) {
      const t = i / this.SAMPLE_RATE;
      const white = noise.nextFloat() * 2 - 1;
      const bright = white - previous;
      const brighter = bright - previousBright; // high-pass twice: only the top end
      previous = white;
      previousBright = bright;
      const sinceShake = t % shakeSeconds;
      s[i] = brighter * exp(-sinceShake / decaySeconds);
    }
    return this.normalised(s);
  }

  getCodeLines(): string[] {
    return [
      '=== INSTRUMENT LAB ===',
      '',
      'All sounds synthesised (no sample files):',
      '  guitar = Karplus-Strong plucked string',
      '  piano = fading, slightly sharp harmonics',
      '  violin = buzzy saw + body resonance',
      '  vowels = formants (aah/ooh/eee)',
      '  drums = falling sine / filtered noise',
      'Played through a Minim AudioOutput;',
      '  audio.analysisOverride = output.mix',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    if (this.showingScaleDemo) return this.scaleDemo.controllerLayout();
    return [
      new ControllerLayout('D-pad left/right', 'Pick a pad'),
      new ControllerLayout('A', 'Play it (solo)'),
      new ControllerLayout('D-pad up/down', 'Change sound'),
      new ControllerLayout('Y', 'Add to loop'),
      new ControllerLayout('X', 'All in loop'),
      new ControllerLayout('Start', 'Loop on/off'),
      new ControllerLayout('LT / RT', 'Note down / up'),
      new ControllerLayout('B', 'Next melody'),
      new ControllerLayout('Back', 'Scale demo'),
    ];
  }
}
