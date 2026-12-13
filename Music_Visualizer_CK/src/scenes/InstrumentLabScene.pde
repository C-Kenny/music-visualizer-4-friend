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
class InstrumentLabScene implements IScene {
  final int SAMPLE_RATE = 44100;
  final int VOICES_PER_PAD = 4;
  final float LOOP_START_BPM = 120;
  final float LOOP_BPM_STEP = 5;
  final float LOOP_SLOWEST_BPM = 60, LOOP_FASTEST_BPM = 200;
  final int STEPS_PER_BEAT = 2;              // eighth notes; a bar is 8 steps
  final float PEAK_LEVEL = 0.8;
  final float PAD_FADE = 0.12;
  final int PADS_PER_ROW = 5;

  // Analyzer lanes, in analyzer.instruments order.
  final int KICK_LANE = 0, BASS_LANE = 1, MELODY_LANE = 2, SNARE_LANE = 3, HATS_LANE = 4;
  final int LANES = 5;
  final color[] LANE_COLOURS = { color(255, 90, 90), color(255, 170, 60), color(120, 220, 120), color(90, 190, 255), color(200, 140, 255) };

  // Instruments (pads), in key order 1..9, 0.
  final int KICK = 0, SNARE = 1, HAT = 2, BASS = 3, VOCAL = 4, GUITAR = 5, PIANO = 6, VIOLIN = 7, FLUTE = 8, SYNTH = 9;
  final int INSTRUMENTS = 10;
  final String[] PAD_NAMES = { "Kick", "Snare", "Hi-hat", "Bass", "Vocal", "Guitar", "Piano", "Violin", "Flute", "Synth" };
  final char[] PAD_KEYS = { '1', '2', '3', '4', '5', '6', '7', '8', '9', '0' };
  // Shift + the number key on a US keyboard (other layouts: use the "+ add to loop" bar).
  final char[] MIX_KEYS = { '!', '@', '#', '$', '%', '^', '&', '*', '(', ')' };
  final int[] EXPECTED_LANE = { KICK_LANE, SNARE_LANE, HATS_LANE, BASS_LANE, MELODY_LANE, MELODY_LANE, MELODY_LANE, MELODY_LANE, MELODY_LANE, MELODY_LANE };
  // When each instrument plays in the loop: one bar of eighth notes, x = play.
  final String[] LOOP_PATTERN = {
    "x...x...", "..x...x.", "xxxxxxxx", "x..x....", "x.......",
    "x...x...", "x..x..x.", "x.......", "x...x...", "x.x.x.x.",
  };
  final String[][] SOUND_NAMES = {
    { "deep 808", "punchy", "soft acoustic" },
    { "tight snare", "clap", "rimshot" },
    { "closed hat", "open hat", "shaker", "crash cymbal" },
    { "buzzy saw", "deep sub", "plucky" },
    { "\"aah\"", "\"ooh\"", "\"eee\"", "low male \"aah\"" },
    { "plucked note", "chord strum", "low E string", "muted pluck" },
    { "middle C", "low C", "C major chord" },
    { "bowed A", "low G", "pizzicato" },
    { "high A", "low A" },
    { "saw lead", "detuned chord" },
  };

  // Base note of each sound in Hz (0 = noise, no clear note), for the
  // note name shown on the pad.
  final float[][] SOUND_BASE_HZ = {
    { 45, 60, 55 }, { 185, 0, 450 }, { 0, 0, 0, 0 }, { 55, 41, 82 }, { 220, 220, 220, 110 },
    { 196, 82.4, 82.4, 196 }, { 261.6, 130.8, 261.6 }, { 440, 196, 440 }, { 880, 440 }, { 220, 220 },
  };
  final String[] NOTE_NAMES = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };
  final int SEMITONES_PER_OCTAVE = 12;
  final int LOWEST_PITCH_STEP = -36, HIGHEST_PITCH_STEP = 48;

  // Melodies the loop walks through (semitones from the pad's own pitch).
  // Drums keep their pitch; every other instrument follows the melody.
  final String[] MELODY_NAMES = { "one note", "major scale", "minor pentatonic", "octave jumps", "low-to-high sweep" };
  final int[][] MELODIES = {
    { 0 },
    { 0, 2, 4, 5, 7, 9, 11, 12 },
    { 0, 3, 5, 7, 10, 12 },
    { -12, 0, 12, 24 },
    { -24, -21, -18, -15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36 },
  };
  final String MELODY_PATTERN = "x.x.x.x.";   // a note on every beat while a melody plays

  // Buttons: the controls row, then the pitch row.
  final int PREVIOUS_SOUND = 0, NEXT_SOUND = 1, LOOP_TOGGLE = 2, SLOWER = 3, FASTER = 4, ALL_IN_LOOP = 5;
  final int NOTE_DOWN = 6, NOTE_UP = 7, OCTAVE_DOWN = 8, OCTAVE_UP = 9, NEXT_MELODY = 10, RESET_PITCH = 11;
  final int BUTTONS_PER_ROW = 6;
  final int CONTROL_BUTTONS = 12;
  final float TRIGGER_PRESSED = 0.5;

  AudioOutput output;
  ddf.minim.ugens.Sampler[][] voices = new ddf.minim.ugens.Sampler[INSTRUMENTS][];
  int[] nextVoice = new int[INSTRUMENTS];
  int[] pitchStep = new int[INSTRUMENTS];       // semitones up/down from the sound's own pitch
  int[] melodyPosition = new int[INSTRUMENTS];
  float[] lastPlayedStep = new float[INSTRUMENTS];
  int melody = 0;
  boolean leftTriggerWasDown = false, rightTriggerWasDown = false;
  int[] sound = new int[INSTRUMENTS];          // chosen sound per instrument
  boolean[] inLoop = new boolean[INSTRUMENTS];
  int selected = KICK;
  float[] padGlow = new float[INSTRUMENTS];
  float beatFlash = 0;
  boolean songWasPlaying = false;

  boolean looping = false;
  float loopBpm = LOOP_START_BPM;
  int loopStep = 0;
  int nextStepMillis = 0;

  // Where things were drawn (buffer pixels), for mouse clicks: x, y, w, h.
  float[][] padRect = new float[INSTRUMENTS][4];
  float[][] loopBarRect = new float[INSTRUMENTS][4];
  float[][] controlRect = new float[CONTROL_BUTTONS][4];
  float bufferToWindow = 1;

  void onEnter() {
    if (audio == null || audio.minim == null) return;
    int blockSize = audio.fft != null ? audio.fft.timeSize() : 1024;
    output = audio.minim.getLineOut(Minim.MONO, blockSize, SAMPLE_RATE);
    if (output == null) { println("[InstrumentLab] no audio output available"); return; }
    for (int i = 0; i < INSTRUMENTS; i++) loadPad(i);
    songWasPlaying = !audio.isDeviceInput() && audio.player != null && audio.player.isPlaying();
    if (songWasPlaying) audio.player.pause();
    audio.analysisOverrideSampleRate = SAMPLE_RATE;
    audio.analysisOverride = output.mix;
    looping = false;
    solo(selected, false);
  }

  void onExit() {
    if (audio != null) audio.analysisOverride = null;
    if (output != null) { output.close(); output = null; }
    for (int i = 0; i < INSTRUMENTS; i++) voices[i] = null;
    if (songWasPlaying && audio != null && audio.player != null) audio.player.play();
    songWasPlaying = false;
  }

  // (Re)build one pad's samplers with its chosen sound: VOICES_PER_PAD
  // single-voice samplers, so each ringing note keeps its own pitch.
  void loadPad(int instrument) {
    if (output == null) return;
    if (voices[instrument] != null) for (ddf.minim.ugens.Sampler v : voices[instrument]) v.unpatch(output);
    float[] samples = makeSound(instrument, sound[instrument]);
    MultiChannelBuffer buffer = new MultiChannelBuffer(samples.length, 1);
    buffer.setChannel(0, samples);
    voices[instrument] = new ddf.minim.ugens.Sampler[VOICES_PER_PAD];
    for (int v = 0; v < VOICES_PER_PAD; v++) {
      voices[instrument][v] = new ddf.minim.ugens.Sampler(buffer, SAMPLE_RATE, 1);
      voices[instrument][v].patch(output);
    }
  }

  // ── Input ──

  void applyController(Controller c) {
    if (c.dpadLeftJustPressed) solo((selected + INSTRUMENTS - 1) % INSTRUMENTS, true);
    if (c.dpadRightJustPressed) solo((selected + 1) % INSTRUMENTS, true);
    if (c.aJustPressed) solo(selected, true);
    if (c.dpadUpJustPressed) changeSound(1);
    if (c.dpadDownJustPressed) changeSound(-1);
    if (c.yJustPressed) toggleInMix(selected);
    if (c.xJustPressed) allInLoop();
    if (c.startJustPressed) toggleLoop();
    if (c.bJustPressed) pressControl(NEXT_MELODY);
    boolean leftDown = c.lt > TRIGGER_PRESSED, rightDown = c.rt > TRIGGER_PRESSED;
    if (leftDown && !leftTriggerWasDown) pressControl(NOTE_DOWN);
    if (rightDown && !rightTriggerWasDown) pressControl(NOTE_UP);
    leftTriggerWasDown = leftDown;
    rightTriggerWasDown = rightDown;
  }

  boolean claimsKey(char k) {
    for (int i = 0; i < INSTRUMENTS; i++) if (k == PAD_KEYS[i] || k == MIX_KEYS[i]) return true;
    return k == ' ' || k == '[' || k == ']' || k == ',' || k == '.' || k == 'a' || k == 'A'
        || k == 'z' || k == 'x' || k == 'Z' || k == 'X' || k == 'm' || k == 'M' || k == 'r' || k == 'R';
  }

  void handleKey(char k) {
    for (int i = 0; i < INSTRUMENTS; i++) {
      if (k == PAD_KEYS[i]) solo(i, true);
      if (k == MIX_KEYS[i]) toggleInMix(i);
    }
    if (k == ',') pressControl(PREVIOUS_SOUND);
    if (k == '.') pressControl(NEXT_SOUND);
    if (k == ' ') pressControl(LOOP_TOGGLE);
    if (k == '[') pressControl(SLOWER);
    if (k == ']') pressControl(FASTER);
    if (k == 'a' || k == 'A') pressControl(ALL_IN_LOOP);
    if (k == 'z') pressControl(NOTE_DOWN);
    if (k == 'x') pressControl(NOTE_UP);
    if (k == 'Z') pressControl(OCTAVE_DOWN);
    if (k == 'X') pressControl(OCTAVE_UP);
    if (k == 'm' || k == 'M') pressControl(NEXT_MELODY);
    if (k == 'r' || k == 'R') pressControl(RESET_PITCH);
  }

  void handleMousePressed(int button, float x, float y) {
    float bx = x * bufferToWindow, by = y * bufferToWindow;
    for (int i = 0; i < INSTRUMENTS; i++) {
      if (inside(loopBarRect[i], bx, by)) { toggleInMix(i); return; }
      if (inside(padRect[i], bx, by)) {
        if (button == RIGHT) toggleInMix(i);
        else solo(i, true);
        return;
      }
    }
    for (int b = 0; b < CONTROL_BUTTONS; b++) if (inside(controlRect[b], bx, by)) pressControl(b);
  }

  boolean inside(float[] r, float x, float y) {
    return x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
  }

  void pressControl(int button) {
    if (button == PREVIOUS_SOUND) changeSound(-1);
    if (button == NEXT_SOUND) changeSound(1);
    if (button == LOOP_TOGGLE) toggleLoop();
    if (button == SLOWER) loopBpm = max(LOOP_SLOWEST_BPM, loopBpm - LOOP_BPM_STEP);
    if (button == FASTER) loopBpm = min(LOOP_FASTEST_BPM, loopBpm + LOOP_BPM_STEP);
    if (button == ALL_IN_LOOP) allInLoop();
    if (button == NOTE_DOWN) shiftPitch(-1);
    if (button == NOTE_UP) shiftPitch(1);
    if (button == OCTAVE_DOWN) shiftPitch(-SEMITONES_PER_OCTAVE);
    if (button == OCTAVE_UP) shiftPitch(SEMITONES_PER_OCTAVE);
    if (button == NEXT_MELODY) { melody = (melody + 1) % MELODIES.length; for (int i = 0; i < INSTRUMENTS; i++) melodyPosition[i] = 0; }
    if (button == RESET_PITCH) { pitchStep[selected] = 0; play(selected); }
  }

  void shiftPitch(int semitones) {
    pitchStep[selected] = constrain(pitchStep[selected] + semitones, LOWEST_PITCH_STEP, HIGHEST_PITCH_STEP);
    play(selected);
  }

  boolean followsMelody(int instrument) {
    return melody > 0 && instrument != KICK && instrument != SNARE && instrument != HAT;
  }

  void solo(int instrument, boolean playNow) {
    selected = instrument;
    for (int i = 0; i < INSTRUMENTS; i++) inLoop[i] = (i == instrument);
    if (playNow) play(instrument);
  }

  void toggleInMix(int instrument) {
    inLoop[instrument] = !inLoop[instrument];
    selected = instrument;
  }

  void allInLoop() {
    for (int i = 0; i < INSTRUMENTS; i++) inLoop[i] = true;
  }

  void changeSound(int direction) {
    int count = SOUND_NAMES[selected].length;
    sound[selected] = (sound[selected] + direction + count) % count;
    loadPad(selected);
    play(selected);
  }

  void toggleLoop() {
    looping = !looping;
    loopStep = 0;
    nextStepMillis = millis();
  }

  void play(int instrument) { play(instrument, 0); }

  // Play one note `melodyStep` semitones away from the pad's own pitch.
  void play(int instrument, int melodyStep) {
    if (voices[instrument] == null) return;
    float step = constrain(pitchStep[instrument] + melodyStep, LOWEST_PITCH_STEP, HIGHEST_PITCH_STEP);
    ddf.minim.ugens.Sampler voice = voices[instrument][nextVoice[instrument]];
    nextVoice[instrument] = (nextVoice[instrument] + 1) % VOICES_PER_PAD;
    voice.rate.setLastValue(pow(2, step / SEMITONES_PER_OCTAVE));
    voice.trigger();
    lastPlayedStep[instrument] = step;
    padGlow[instrument] = 1;
  }

  // "A3  220 Hz" for a sound with a clear note; "+3 semitones" for noise.
  String noteLabel(int instrument) {
    float step = lastPlayedStep[instrument];
    float baseHz = SOUND_BASE_HZ[instrument][sound[instrument]];
    if (baseHz <= 0) return step == 0 ? "own pitch" : (step > 0 ? "+" : "") + int(step) + " semitones";
    float hz = baseHz * pow(2, step / SEMITONES_PER_OCTAVE);
    int midiNote = round(69 + SEMITONES_PER_OCTAVE * log(hz / 440) / log(2));   // 69 = A4 = 440 Hz
    String name = NOTE_NAMES[((midiNote % 12) + 12) % 12] + (midiNote / 12 - 1);
    return name + "  " + (hz >= 1000 ? nf(hz / 1000, 0, 2) + " kHz" : nf(hz, 0, 0) + " Hz");
  }

  void runLoop() {
    if (!looping) return;
    int stepMillis = round(60000 / loopBpm / STEPS_PER_BEAT);
    int now = millis();
    while (now >= nextStepMillis) {
      for (int i = 0; i < INSTRUMENTS; i++) {
        if (!inLoop[i]) continue;
        String pattern = followsMelody(i) ? MELODY_PATTERN : LOOP_PATTERN[i];
        if (pattern.charAt(loopStep % pattern.length()) != 'x') continue;
        if (followsMelody(i)) {
          int[] notes = MELODIES[melody];
          play(i, notes[melodyPosition[i] % notes.length]);
          melodyPosition[i]++;
        } else {
          play(i);
        }
      }
      loopStep++;
      nextStepMillis += stepMillis;
    }
  }

  // ── Drawing ──

  void drawScene(PGraphics pg) {
    runLoop();
    for (int i = 0; i < INSTRUMENTS; i++) padGlow[i] = lerp(padGlow[i], 0, PAD_FADE);
    if (analyzer.isBeat) beatFlash = 1;
    beatFlash = lerp(beatFlash, 0, PAD_FADE);

    float ts = uiScale();
    float W = pg.width, H = pg.height, margin = 32 * ts, gap = 14 * ts;
    bufferToWindow = W / (float) width;
    pg.background(0);
    pg.blendMode(BLEND);

    pg.noStroke();
    pg.fill(225);
    pg.textAlign(LEFT, TOP);
    pg.textSize(26 * ts);
    pg.text("Instrument lab", margin, margin);
    pg.fill(130);
    pg.textSize(14 * ts);
    pg.text("Click a pad (or press its key) to hear it alone.  The bar on each pad adds it to the loop.  Shapes at the bottom = what the visualizer hears.", margin, margin + 36 * ts);
    if (output == null) { pg.fill(255, 120, 120); pg.text("No audio output: the lab cannot play sounds here.", margin, margin + 56 * ts); }

    // Keep the top rows clear of the system HUD panel in the top-right corner.
    float topRowsWidth = W * 0.75 - margin;
    float y = margin + 80 * ts;
    drawBeatRow(pg, margin, y, ts);
    y += 50 * ts;
    float buttonHeight = 50 * ts;
    drawControls(pg, margin, y, topRowsWidth, buttonHeight, gap * 0.6, ts);
    y = max(y + 2 * buttonHeight + gap * 0.6 + 2 * gap, H * 0.27);

    float padWidth = (W - 2 * margin - (PADS_PER_ROW - 1) * gap) / PADS_PER_ROW;
    float padHeight = H * 0.14;
    for (int i = 0; i < INSTRUMENTS; i++) {
      int column = i % PADS_PER_ROW, row = i / PADS_PER_ROW;
      drawPad(pg, i, margin + column * (padWidth + gap), y + row * (padHeight + gap), padWidth, padHeight, ts);
    }
    y += 2 * (padHeight + gap) + gap;

    float shapeWidth = (W - 2 * margin - (LANES - 1) * gap) / LANES;
    for (int lane = 0; lane < LANES; lane++) {
      drawLaneShapeBox(pg, lane, margin + lane * (shapeWidth + gap), y, shapeWidth, H - margin - y, ts);
    }
  }

  void drawBeatRow(PGraphics pg, float x, float y, float ts) {
    float lamp = 30 * ts;
    pg.noStroke();
    pg.fill(40);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(255, 255 * beatFlash);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(225);
    pg.textAlign(LEFT, CENTER);
    pg.textSize(17 * ts);
    String heard = analyzer.hasTempo ? "beat clock hears " + nf(analyzer.bpm, 0, 1) + " BPM" : "beat clock: finding the tempo...";
    String mix = "";
    for (int i = 0; i < INSTRUMENTS; i++) if (inLoop[i]) mix += (mix.length() > 0 ? " + " : "") + PAD_NAMES[i];
    String loop = (looping ? "loop playing at " : "loop stopped, ") + nf(loopBpm, 0, 0) + " BPM: " + (mix.length() > 0 ? mix : "nothing in the loop");
    pg.text("BEAT    " + heard + "      " + loop, x + lamp + 14 * ts, y + lamp / 2);
  }

  void drawControls(PGraphics pg, float x, float y, float totalWidth, float h, float rowGap, float ts) {
    String[] labels = {
      "< previous sound", "next sound >", looping ? "Stop loop" : "Start loop",
      "Slower  (-" + nf(LOOP_BPM_STEP, 0, 0) + " BPM)", "Faster  (+" + nf(LOOP_BPM_STEP, 0, 0) + " BPM)", "All in loop",
      PAD_NAMES[selected] + ": note down", PAD_NAMES[selected] + ": note up", "Octave down", "Octave up", "Melody: " + MELODY_NAMES[melody], "Reset pitch",
    };
    String[] keys = {
      "key ,   pad D-pad down", "key .   pad D-pad up", "key SPACE   pad Start", "key [", "key ]", "key A   pad X",
      "key z   pad LT", "key x   pad RT", "key Shift+Z", "key Shift+X", "key m   pad B", "key r",
    };
    float gap = 10 * ts;
    float w = (totalWidth - (BUTTONS_PER_ROW - 1) * gap) / BUTTONS_PER_ROW;
    for (int b = 0; b < CONTROL_BUTTONS; b++) {
      float bx = x + (b % BUTTONS_PER_ROW) * (w + gap);
      float by = y + (b / BUTTONS_PER_ROW) * (h + rowGap);
      controlRect[b] = new float[] { bx, by, w, h };
      boolean lit = (b == LOOP_TOGGLE && looping) || (b == NEXT_MELODY && melody > 0);
      pg.stroke(lit ? color(120, 220, 120) : color(110));
      pg.strokeWeight(1.5 * ts);
      pg.fill(lit ? color(30, 70, 30) : color(28));
      pg.rect(bx, by, w, h, 8 * ts);
      pg.noStroke();
      pg.textAlign(CENTER, CENTER);
      pg.fill(235);
      pg.textSize(15 * ts);
      pg.text(labels[b], bx + w / 2, by + h * 0.36);
      pg.fill(130);
      pg.textSize(11 * ts);
      pg.text(keys[b], bx + w / 2, by + h * 0.74);
    }
  }

  void drawPad(PGraphics pg, int i, float x, float y, float w, float h, float ts) {
    color c = LANE_COLOURS[EXPECTED_LANE[i]];
    float glow = padGlow[i];
    float base = inLoop[i] ? 0.25 : 0.08;
    float loopBarHeight = h * 0.24;
    padRect[i] = new float[] { x, y, w, h - loopBarHeight };
    loopBarRect[i] = new float[] { x, y + h - loopBarHeight, w, loopBarHeight };

    pg.stroke(c);
    pg.strokeWeight((i == selected ? 5 : 1.5) * ts);
    pg.fill(red(c) * (base + 0.6 * glow), green(c) * (base + 0.6 * glow), blue(c) * (base + 0.6 * glow));
    pg.rect(x, y, w, h, 12 * ts);

    // Key chip, top-left.
    pg.textSize(14 * ts);
    String keyLabel = "key " + PAD_KEYS[i];
    float chipWidth = pg.textWidth(keyLabel) + 12 * ts;
    pg.noStroke();
    pg.fill(0, 150);
    pg.rect(x + 8 * ts, y + 8 * ts, chipWidth, 22 * ts, 5 * ts);
    pg.fill(235);
    pg.textAlign(LEFT, CENTER);
    pg.text(keyLabel, x + 14 * ts, y + 19 * ts);
    if (i == selected) {
      pg.textAlign(RIGHT, CENTER);
      pg.fill(200);
      pg.textSize(11 * ts);
      pg.text("selected  (pad A plays)", x + w - 10 * ts, y + 19 * ts);
    }

    float bodyHeight = h - loopBarHeight;
    pg.textAlign(CENTER, CENTER);
    pg.fill(255);
    pg.textSize(22 * ts);
    pg.text(PAD_NAMES[i], x + w / 2, y + bodyHeight * 0.45);
    pg.textSize(13 * ts);
    pg.fill(210);
    pg.text("< " + SOUND_NAMES[i][sound[i]] + " >    " + noteLabel(i), x + w / 2, y + bodyHeight * 0.68);
    pg.fill(c);
    pg.textSize(11 * ts);
    pg.text("should light: " + analyzer.instruments[EXPECTED_LANE[i]].name + (followsMelody(i) ? "   (follows melody)" : ""), x + w / 2, y + bodyHeight * 0.88);

    // "+ add to loop" bar along the bottom of the pad.
    float barY = y + h - loopBarHeight;
    pg.fill(inLoop[i] ? c : color(0, 120));
    pg.rect(x + 3 * ts, barY, w - 6 * ts, loopBarHeight - 3 * ts, 0, 0, 10 * ts, 10 * ts);
    pg.fill(inLoop[i] ? 0 : 190);
    pg.textSize(12 * ts);
    String barLabel = inLoop[i] ? "IN LOOP  (click to remove)" : "+ add to loop";
    pg.text(barLabel + "    Shift+" + PAD_KEYS[i], x + w / 2, barY + loopBarHeight / 2 - 1 * ts);
  }

  // One analyzer lane, drawn as its shape, with its label ABOVE the shape
  // (the HUD panels sit along the bottom edge). Framed when the selected pad
  // should light it.
  void drawLaneShapeBox(PGraphics pg, int lane, float x, float y, float w, float h, float ts) {
    InstrumentLane heard = analyzer.instruments[lane];
    float labelSpace = 30 * ts;
    if (EXPECTED_LANE[selected] == lane) {
      pg.noFill();
      pg.stroke(LANE_COLOURS[lane], 120);
      pg.strokeWeight(1.5 * ts);
      pg.rect(x, y, w, h, 12 * ts);
    }
    pg.noStroke();
    pg.fill(LANE_COLOURS[lane]);
    pg.textAlign(CENTER, TOP);
    pg.textSize(13 * ts);
    pg.text("heard as " + heard.name + "  (" + heard.rangeLabel() + ")", x + w / 2, y + 8 * ts);
    float shapeSize = min(w, h - labelSpace) * 0.85;
    drawLaneShape(pg, heard, x + w / 2, y + labelSpace + (h - labelSpace) / 2, shapeSize, LANE_COLOURS[lane], millis() / 1000.0);
  }

  // ── Synthesised sounds (mono, SAMPLE_RATE) ──

  float[] makeSound(int instrument, int variant) {
    switch (instrument) {
      case KICK:    // start pitch, end pitch, pitch drop speed, length of the boom, click
        if (variant == 1) return kickSound(180, 60, 0.02, 0.07, 0.5);
        if (variant == 2) return kickSound(110, 55, 0.05, 0.09, 0.15);
        return kickSound(150, 45, 0.035, 0.2, 0.3);
      case SNARE:
        if (variant == 1) return clapSound();
        if (variant == 2) return snareSound(0.15, 0.012, 450, 0.02);
        return snareSound(0.7, 0.06, 185, 0.03);
      case HAT:     // length, decay, how many shakes
        if (variant == 1) return hatSound(0.4, 0.12, 1);
        if (variant == 2) return hatSound(0.15, 0.03, 3);
        if (variant == 3) return hatSound(1.5, 0.45, 1);
        return hatSound(0.08, 0.015, 1);
      case BASS:    // pitch, how many harmonics, how dark, length
        if (variant == 1) return bassSound(41, 2, 3.0, 0.45);
        if (variant == 2) return bassSound(82, 16, 1.0, 0.12);
        return bassSound(55, 12, 1.5, 0.25);
      case VOCAL:   // voice pitch and the vowel's three resonances (formants)
        if (variant == 1) return vocalSound(220, new float[] { 300, 870, 2240 });
        if (variant == 2) return vocalSound(220, new float[] { 270, 2290, 3010 });
        if (variant == 3) return vocalSound(110, new float[] { 730, 1090, 2440 });
        return vocalSound(220, new float[] { 800, 1150, 2900 });
      case GUITAR:  // notes, time between strings, how long the string rings
        if (variant == 1) return pluckedStrings(new float[] { 82.4, 123.5, 164.8, 207.7, 246.9, 329.6 }, 0.018, 0.996);
        if (variant == 2) return pluckedStrings(new float[] { 82.4 }, 0, 0.997);
        if (variant == 3) return pluckedStrings(new float[] { 196 }, 0, 0.97);
        return pluckedStrings(new float[] { 196 }, 0, 0.996);
      case PIANO:   // notes
        if (variant == 1) return pianoNotes(new float[] { 130.8 });
        if (variant == 2) return pianoNotes(new float[] { 261.6, 329.6, 392.0 });
        return pianoNotes(new float[] { 261.6 });
      case VIOLIN:
        if (variant == 1) return bowedString(196);
        if (variant == 2) return pluckedStrings(new float[] { 440 }, 0, 0.985);
        return bowedString(440);
      case FLUTE:
        if (variant == 1) return fluteNote(440);
        return fluteNote(880);
      default:      // synth: notes
        if (variant == 1) return synthNotes(new float[] { 220, 261.6, 329.6 });
        return synthNotes(new float[] { 220 });
    }
  }

  float[] silence(float seconds) { return new float[round(seconds * SAMPLE_RATE)]; }

  float[] normalised(float[] samples) {
    float loudest = 1e-9;
    for (float v : samples) loudest = max(loudest, abs(v));
    for (int i = 0; i < samples.length; i++) samples[i] *= PEAK_LEVEL / loudest;
    return samples;
  }

  // A sine whose pitch drops fast from startHz to endHz: the "boom".
  float[] kickSound(float startHz, float endHz, float dropSeconds, float decaySeconds, float clickAmount) {
    float[] s = silence(decaySeconds * 4);
    float phase = 0;
    java.util.Random noise = new java.util.Random(1);
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = endHz + (startHz - endHz) * exp(-t / dropSeconds);
      phase += TWO_PI * pitch / SAMPLE_RATE;
      float click = t < 0.003 ? (noise.nextFloat() * 2 - 1) * clickAmount : 0;
      s[i] = sin(phase) * exp(-t / decaySeconds) + click;
    }
    return normalised(s);
  }

  // A low note made of harmonics; fewer and quieter harmonics = rounder.
  float[] bassSound(float pitch, int harmonics, float darkness, float decaySeconds) {
    float[] s = silence(decaySeconds * 2.5);
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float v = 0;
      for (int harmonic = 1; harmonic <= harmonics; harmonic++) v += sin(TWO_PI * harmonic * pitch * t) / pow(harmonic, darkness);
      float attack = min(1, t / 0.005);
      s[i] = v * attack * exp(-t / decaySeconds);
    }
    return normalised(s);
  }

  // A sung vowel with vibrato: harmonics of the voice, shaped by the three
  // resonances (formants) that make the vowel recognisable.
  float[] vocalSound(float voiceHz, float[] formantHz) {
    final float LENGTH = 0.7;
    float[] s = silence(LENGTH);
    float[] formantGain = { 1.0, 0.6, 0.25 };
    float formantWidth = 130;
    float phase = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = voiceHz * (1 + 0.012 * sin(TWO_PI * 5 * t));
      phase += TWO_PI * pitch / SAMPLE_RATE;
      float v = 0;
      for (int harmonic = 1; harmonic * pitch < 4000; harmonic++) {
        float frequency = harmonic * pitch, strength = 0;
        for (int f = 0; f < formantHz.length; f++) {
          float distance = (frequency - formantHz[f]) / formantWidth;
          strength += formantGain[f] * exp(-distance * distance);
        }
        v += strength * sin(harmonic * phase);
      }
      float envelope = min(1, t / 0.04) * min(1, (LENGTH - t) / 0.1);
      s[i] = v * envelope;
    }
    return normalised(s);
  }

  // Plucked strings (Karplus-Strong): a burst of noise circulates in a loop
  // one string-period long and is gently smoothed each trip round, which
  // turns it into a decaying string tone. `ringing` near 1 = long sustain.
  // Several notes `gapSeconds` apart make a strum.
  float[] pluckedStrings(float[] notesHz, float gapSeconds, float ringing) {
    final float LENGTH = 1.6;
    float[] s = silence(LENGTH + gapSeconds * notesHz.length);
    java.util.Random noise = new java.util.Random(5);
    for (int n = 0; n < notesHz.length; n++) {
      int period = max(2, round(SAMPLE_RATE / notesHz[n]));
      float[] string = new float[period];
      for (int i = 0; i < period; i++) string[i] = noise.nextFloat() * 2 - 1;
      int start = round(n * gapSeconds * SAMPLE_RATE), position = 0;
      for (int i = start; i < s.length; i++) {
        int next = (position + 1) % period;
        s[i] += string[position];
        string[position] = ringing * 0.5 * (string[position] + string[next]);
        position = next;
      }
    }
    return normalised(s);
  }

  // Piano-ish: each note's harmonics fade, the high ones faster; real piano
  // strings are stiff, so their harmonics sit slightly sharp (stiffness).
  float[] pianoNotes(float[] notesHz) {
    final float LENGTH = 2.0, STIFFNESS = 0.0004;
    final int MOST_HARMONICS = 15;
    float[] s = silence(LENGTH);
    for (float pitch : notesHz) {
      for (int harmonic = 1; harmonic <= MOST_HARMONICS; harmonic++) {
        float frequency = harmonic * pitch * sqrt(1 + STIFFNESS * harmonic * harmonic);
        if (frequency > 8000) break;
        float strength = 1.0 / harmonic, fadeSeconds = 1.2 / pow(harmonic, 0.7);
        for (int i = 0; i < s.length; i++) {
          float t = i / (float) SAMPLE_RATE;
          s[i] += strength * sin(TWO_PI * frequency * t) * exp(-t / fadeSeconds) * min(1, t / 0.002);
        }
      }
    }
    return normalised(s);
  }

  // Bowed string: a bright, buzzy tone (all harmonics) that swells in slowly,
  // with vibrato, and the wooden body boosting around 3 kHz.
  float[] bowedString(float pitchHz) {
    final float LENGTH = 1.2, BODY_HZ = 3000, BODY_WIDTH = 1200;
    float[] s = silence(LENGTH);
    float phase = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = pitchHz * (1 + 0.007 * sin(TWO_PI * 6 * t) * min(1, t / 0.3));
      phase += TWO_PI * pitch / SAMPLE_RATE;
      float v = 0;
      for (int harmonic = 1; harmonic * pitch < 8000; harmonic++) {
        float distance = (harmonic * pitch - BODY_HZ) / BODY_WIDTH;
        v += sin(harmonic * phase) / harmonic * (1 + 1.5 * exp(-distance * distance));
      }
      float envelope = min(1, t / 0.15) * min(1, (LENGTH - t) / 0.15);
      s[i] = v * envelope;
    }
    return normalised(s);
  }

  // Flute: almost a pure tone with a little breath noise and vibrato.
  float[] fluteNote(float pitchHz) {
    final float LENGTH = 1.0;
    float[] s = silence(LENGTH);
    java.util.Random noise = new java.util.Random(6);
    float phase = 0, breath = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = pitchHz * (1 + 0.005 * sin(TWO_PI * 5 * t));
      phase += TWO_PI * pitch / SAMPLE_RATE;
      breath += 0.1 * ((noise.nextFloat() * 2 - 1) - breath);   // soft, muffled hiss
      float tone = sin(phase) + 0.25 * sin(2 * phase) + 0.1 * sin(3 * phase);
      float envelope = min(1, t / 0.08) * min(1, (LENGTH - t) / 0.1);
      s[i] = (tone + 0.4 * breath) * envelope;
    }
    return normalised(s);
  }

  // Synth: two slightly out-of-tune sawtooth waves per note (the "fat" sound),
  // through a filter that starts bright and closes down.
  float[] synthNotes(float[] notesHz) {
    final float LENGTH = 0.6, DETUNE = 1.006;
    float[] s = silence(LENGTH);
    float[] phases = new float[notesHz.length * 2];
    float filtered = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float raw = 0;
      for (int n = 0; n < notesHz.length; n++) {
        for (int copy = 0; copy < 2; copy++) {
          int p = n * 2 + copy;
          phases[p] = (phases[p] + notesHz[n] * (copy == 0 ? 1 : DETUNE) / SAMPLE_RATE) % 1;
          raw += 2 * phases[p] - 1;
        }
      }
      float cutoffShare = 0.05 + 0.4 * exp(-t / 0.15);
      filtered += cutoffShare * (raw - filtered);
      float envelope = min(1, t / 0.01) * min(1, (LENGTH - t) / 0.08);
      s[i] = filtered * envelope;
    }
    return normalised(s);
  }

  // Bright noise plus a short "body" tone.
  float[] snareSound(float noiseAmount, float noiseDecay, float bodyHz, float bodyDecay) {
    float[] s = silence(0.25);
    java.util.Random noise = new java.util.Random(2);
    float previous = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float white = noise.nextFloat() * 2 - 1;
      float bright = white - previous;   // a simple high-pass: keep the hiss
      previous = white;
      s[i] = bright * noiseAmount * exp(-t / noiseDecay) + sin(TWO_PI * bodyHz * t) * 0.5 * exp(-t / bodyDecay);
    }
    return normalised(s);
  }

  // Several quick noise bursts, like hands clapping slightly apart.
  float[] clapSound() {
    final float[] BURST_STARTS = { 0, 0.011, 0.023, 0.034 };
    float[] s = silence(0.3);
    java.util.Random noise = new java.util.Random(4);
    float previous = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float white = noise.nextFloat() * 2 - 1;
      float bright = white - previous;
      previous = white;
      float envelope = 0;
      for (int b = 0; b < BURST_STARTS.length; b++) {
        float since = t - BURST_STARTS[b];
        if (since >= 0) envelope = max(envelope, exp(-since / (b == BURST_STARTS.length - 1 ? 0.08 : 0.006)));
      }
      s[i] = bright * envelope;
    }
    return normalised(s);
  }

  // Very high noise; `shakes` > 1 makes a rattling shaker.
  float[] hatSound(float lengthSeconds, float decaySeconds, int shakes) {
    float[] s = silence(lengthSeconds);
    java.util.Random noise = new java.util.Random(3);
    float previous = 0, previousBright = 0;
    float shakeSeconds = lengthSeconds / shakes;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float white = noise.nextFloat() * 2 - 1;
      float bright = white - previous;
      float brighter = bright - previousBright;   // high-pass twice: only the top end
      previous = white;
      previousBright = bright;
      float sinceShake = t % shakeSeconds;
      s[i] = brighter * exp(-sinceShake / decaySeconds);
    }
    return normalised(s);
  }

  String[] getCodeLines() {
    return new String[] {
      "=== INSTRUMENT LAB ===",
      "",
      "All sounds synthesised (no sample files):",
      "  guitar = Karplus-Strong plucked string",
      "  piano = fading, slightly sharp harmonics",
      "  violin = buzzy saw + body resonance",
      "  vowels = formants (aah/ooh/eee)",
      "  drums = falling sine / filtered noise",
      "Played through a Minim AudioOutput;",
      "  audio.analysisOverride = output.mix",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("D-pad left/right", "Pick a pad"),
      new ControllerLayout("A", "Play it (solo)"),
      new ControllerLayout("D-pad up/down", "Change sound"),
      new ControllerLayout("Y", "Add to loop"),
      new ControllerLayout("X", "All in loop"),
      new ControllerLayout("Start", "Loop on/off"),
      new ControllerLayout("LT / RT", "Note down / up"),
      new ControllerLayout("B", "Next melody"),
    };
  }
}
