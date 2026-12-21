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
  // Mouse wheel = octave up/down, at most one octave per this many ms, so a
  // fast flick of the wheel cannot fling the note out of range.
  final int WHEEL_OCTAVE_PAUSE_MS = 180;
  final float TRIGGER_PRESSED = 0.5;

  AudioOutput output;
  // Every pad and the scale demo play into soundBus; volumeControl turns it
  // to the listening volume (audio.volume: .devvolume, Up/Down keys), like
  // the song player. analysisBuffer gives the analysis the full-level sound.
  ddf.minim.ugens.Summer soundBus;
  ddf.minim.ugens.Multiplier volumeControl;
  ScaledAudioBuffer analysisBuffer;
  final float QUIETEST_ANALYSED_VOLUME = 0.01;   // below this, scaling back up would only amplify noise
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
  // Control panel widgets (LabControls, drawn by drawControlPanels).
  float[] loopToggleRect = new float[4], allInLoopRect = new float[4], tempoTrackRect = new float[4];
  float[] soundBackRect = new float[4], soundNextRect = new float[4];
  float[] pitchTrackRect = new float[4], pitchResetRect = new float[4];
  float[] melodyBackRect = new float[4], melodyNextRect = new float[4];
  float[][] melodyDotRect = new float[MELODY_NAMES.length][4];
  final int NOT_DRAGGING = 0, DRAGGING_TEMPO = 1, DRAGGING_PITCH = 2;
  int dragging = NOT_DRAGGING;
  int lastWheelMillis = -WHEEL_OCTAVE_PAUSE_MS;
  float bufferToWindow = 1;

  ScaleDemo scaleDemo = new ScaleDemo(this);
  boolean showingScaleDemo = false;

  void toggleScaleDemo() {
    showingScaleDemo = !showingScaleDemo;
    looping = false;
    if (showingScaleDemo) scaleDemo.start();
  }

  // Cache only the current variant per pad. Re-entering the lab still creates
  // fresh sampler voices so no ringing notes carry over from a previous visit.
  final MultiChannelBuffer[] padSamples = new MultiChannelBuffer[INSTRUMENTS];
  final int[] cachedVariant = new int[INSTRUMENTS];

  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) {
    for (int i = 0; i < INSTRUMENTS; i++) samplesForPad(i);
  }

  MultiChannelBuffer samplesForPad(int instrument) {
    int variant = sound[instrument];
    if (padSamples[instrument] == null || cachedVariant[instrument] != variant) {
      float[] samples = makeSound(instrument, variant);
      MultiChannelBuffer buffer = new MultiChannelBuffer(samples.length, 1);
      buffer.setChannel(0, samples);
      padSamples[instrument] = buffer;
      cachedVariant[instrument] = variant;
    }
    return padSamples[instrument];
  }

  // A file change can retire the song's Minim while the lab is open. Keep
  // this output independent, with opens and closes serialized on audioIO.
  Minim labMinim;
  java.util.concurrent.CompletableFuture<AudioOutput> opening;

  void onEnter() {
    if (audio == null || output != null || opening != null) return;
    if (labMinim == null) labMinim = new Minim(Music_Visualizer_CK.this);
    int blockSize = audio.fft != null ? audio.fft.timeSize() : 1024;
    opening = java.util.concurrent.CompletableFuture.supplyAsync(
      () -> labMinim.getLineOut(Minim.MONO, blockSize, SAMPLE_RATE), audioIO);
    looping = false;
    showingScaleDemo = false;
  }

  void finishOpening() {
    if (opening == null || !opening.isDone()) return;
    try { output = opening.join(); }
    catch (java.util.concurrent.CompletionException failure) { output = null; }
    opening = null;
    if (output == null) { println("[InstrumentLab] no audio output available"); return; }
    soundBus = new ddf.minim.ugens.Summer();
    volumeControl = new ddf.minim.ugens.Multiplier(audio.volume);
    soundBus.patch(volumeControl).patch(output);
    analysisBuffer = new ScaledAudioBuffer(output.mix);
    followListeningVolume();
    for (int i = 0; i < INSTRUMENTS; i++) loadPad(i);
    songWasPlaying = !audio.isDeviceInput() && audio.player != null && audio.player.isPlaying();
    if (songWasPlaying) audio.player.pause();
    audio.analysisOverrideSampleRate = SAMPLE_RATE;
    audio.analysisOverride = analysisBuffer;
    solo(selected, false);
  }

  // The loop sequencer and the scale demo schedule sound by millis(), so
  // drawing more often only makes their timing finer.
  boolean rendersEveryFrame() { return true; }

  void onExit() {
    scaleDemo.release();
    if (audio != null) audio.analysisOverride = null;
    if (opening != null) {
      // A fast scene switch can leave before the audio device opens.
      opening.thenAcceptAsync(line -> { if (line != null) line.close(); }, audioIO);
      opening = null;
    }
    if (output != null) {
      if (volumeControl != null) volumeControl.setValue(0);
      AudioOutput retired = output;
      audioIO.execute(() -> retired.close());
      output = null;
    }
    soundBus = null;
    volumeControl = null;
    analysisBuffer = null;
    for (int i = 0; i < INSTRUMENTS; i++) voices[i] = null;
    if (songWasPlaying && config.SONG_PLAYING && audio != null && audio.player != null) audio.player.play();
    songWasPlaying = false;
  }

  // Keep the lab at the same listening volume as the song (Up/Down still work
  // while the lab is open), and the analysis at full level.
  void followListeningVolume() {
    if (volumeControl == null || analysisBuffer == null) return;
    volumeControl.setValue(audio.volume);
    analysisBuffer.gain = 1 / max(audio.volume, QUIETEST_ANALYSED_VOLUME);
  }

  // (Re)build one pad's samplers with its chosen sound: VOICES_PER_PAD
  // single-voice samplers, so each ringing note keeps its own pitch.
  void loadPad(int instrument) {
    if (output == null) return;
    if (voices[instrument] != null) for (ddf.minim.ugens.Sampler v : voices[instrument]) v.unpatch(soundBus);
    MultiChannelBuffer buffer = samplesForPad(instrument);
    voices[instrument] = new ddf.minim.ugens.Sampler[VOICES_PER_PAD];
    for (int v = 0; v < VOICES_PER_PAD; v++) {
      voices[instrument][v] = new ddf.minim.ugens.Sampler(buffer, SAMPLE_RATE, 1);
      voices[instrument][v].patch(soundBus);
    }
  }

  // ── Input ──

  void applyController(Controller c) {
    if (c.backJustPressed && !c.startButton) { toggleScaleDemo(); return; }   // Back + Start stays the kill switch
    if (showingScaleDemo) { scaleDemo.applyController(c); return; }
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
        || k == 'd' || k == 'D' || k == 'z' || k == 'x' || k == 'Z' || k == 'X' || k == 'm' || k == 'M' || k == 'r' || k == 'R';
  }

  void handleKey(char k) {
    if (k == ' ' && clickForwardedAsSpace) return;   // a mouse click, not the Space key
    if (k == 'd' || k == 'D') { toggleScaleDemo(); return; }
    if (showingScaleDemo) { scaleDemo.handleKey(k); return; }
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
    if (showingScaleDemo) { scaleDemo.click(bx, by); return; }
    for (int i = 0; i < INSTRUMENTS; i++) {
      if (inside(loopBarRect[i], bx, by)) { toggleInMix(i); return; }
      if (inside(padRect[i], bx, by)) {
        if (button == RIGHT) toggleInMix(i);
        else solo(i, true);
        return;
      }
    }
    if (inside(loopToggleRect, bx, by)) pressControl(LOOP_TOGGLE);
    if (inside(allInLoopRect, bx, by)) pressControl(ALL_IN_LOOP);
    if (inside(soundBackRect, bx, by)) pressControl(PREVIOUS_SOUND);
    if (inside(soundNextRect, bx, by)) pressControl(NEXT_SOUND);
    if (inside(pitchResetRect, bx, by)) pressControl(RESET_PITCH);
    if (inside(melodyBackRect, bx, by)) chooseMelody(melody - 1);
    if (inside(melodyNextRect, bx, by)) chooseMelody(melody + 1);
    for (int m = 0; m < MELODY_NAMES.length; m++) if (inside(melodyDotRect[m], bx, by)) chooseMelody(m);
    if (inside(tempoTrackRect, bx, by)) { dragging = DRAGGING_TEMPO; dragTo(bx); }
    if (inside(pitchTrackRect, bx, by)) { dragging = DRAGGING_PITCH; dragTo(bx); }
  }

  void handleMouseDragged(int button, float x, float y) {
    if (dragging != NOT_DRAGGING) dragTo(x * bufferToWindow);
  }

  void handleMouseReleased(int button) {
    dragging = NOT_DRAGGING;
  }

  // Slider drags: tempo in whole BPM, pitch in whole semitones (a note plays
  // each time the pitch lands on a new semitone, so you hear where you are).
  void dragTo(float bx) {
    if (dragging == DRAGGING_TEMPO) {
      float share = constrain((bx - tempoTrackRect[0]) / tempoTrackRect[2], 0, 1);
      loopBpm = round(lerp(LOOP_SLOWEST_BPM, LOOP_FASTEST_BPM, share));
    }
    if (dragging == DRAGGING_PITCH) {
      float share = constrain((bx - pitchTrackRect[0]) / pitchTrackRect[2], 0, 1);
      int step = round(lerp(LOWEST_PITCH_STEP, HIGHEST_PITCH_STEP, share));
      if (step != pitchStep[selected]) {
        pitchStep[selected] = step;
        play(selected);
      }
    }
  }

  // Wheel up = octave up. Clicks closer together than WHEEL_OCTAVE_PAUSE_MS
  // are ignored, so one flick moves one octave at a time.
  void handleMouseWheel(int delta) {
    if (showingScaleDemo || delta == 0) return;
    if (millis() - lastWheelMillis < WHEEL_OCTAVE_PAUSE_MS) return;
    lastWheelMillis = millis();
    pressControl(delta < 0 ? OCTAVE_UP : OCTAVE_DOWN);
  }

  void chooseMelody(int index) {
    melody = (index + MELODIES.length) % MELODIES.length;
    for (int i = 0; i < INSTRUMENTS; i++) melodyPosition[i] = 0;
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
    if (button == NEXT_MELODY) chooseMelody(melody + 1);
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
    finishOpening();
    followListeningVolume();
    if (showingScaleDemo) {
      for (int i = 0; i < INSTRUMENTS; i++) padGlow[i] = lerp(padGlow[i], 0, ease(PAD_FADE));
      bufferToWindow = pg.width / (float) width;
      scaleDemo.draw(pg, uiScale());
      return;
    }
    runLoop();
    for (int i = 0; i < INSTRUMENTS; i++) padGlow[i] = lerp(padGlow[i], 0, ease(PAD_FADE));
    if (beatOnce()) beatFlash = 1;
    beatFlash = lerp(beatFlash, 0, ease(PAD_FADE));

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
    pg.text("Click a pad (or press its key) to hear it alone.  The bar on each pad adds it to the loop.  Shapes at the bottom = what the visualizer hears.  d (pad Back) = scale demo.  Scroll wheel = octave.", margin, margin + 36 * ts);
    if (opening != null) { pg.fill(220); pg.text("Opening audio...", margin, margin + 56 * ts); }
    else if (output == null) { pg.fill(255, 120, 120); pg.text("No audio output: the lab cannot play sounds here.", margin, margin + 56 * ts); }

    // Keep the top rows clear of the system HUD panel in the top-right corner.
    float topRowsWidth = W * 0.75 - margin;
    float y = margin + 80 * ts;
    drawBeatRow(pg, margin, y, ts);
    y += 50 * ts;
    float panelHeight = 112 * ts;
    drawControlPanels(pg, margin, y, topRowsWidth, panelHeight, ts);
    y = max(y + panelHeight + 2 * gap, H * 0.27);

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

  // ── Control panels: Loop | Sound | Pitch | Melody ──
  // Four labelled groups instead of a wall of buttons. Sliders drag, arrows
  // step, and each group's keys and controller buttons are listed under it.

  void drawControlPanels(PGraphics pg, float x, float y, float totalWidth, float h, float ts) {
    float gap = 12 * ts;
    float[] shares = { 0.28, 0.18, 0.34, 0.20 };
    float usable = totalWidth - 3 * gap;
    float px = x;
    drawLoopPanel(pg, px, y, usable * shares[0], h, ts);      px += usable * shares[0] + gap;
    drawSoundPanel(pg, px, y, usable * shares[1], h, ts);     px += usable * shares[1] + gap;
    drawPitchPanel(pg, px, y, usable * shares[2], h, ts);     px += usable * shares[2] + gap;
    drawMelodyPanel(pg, px, y, usable * shares[3], h, ts);
  }

  // Frame, title (top-left) and key hints (bottom). Returns the inner area's
  // top and bottom as { top, bottom }.
  float[] drawPanel(PGraphics pg, float x, float y, float w, float h, String title, String keys, float ts) {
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
    return new float[] { y + 32 * ts, y + h - 26 * ts };
  }

  void drawSmallButton(PGraphics pg, float[] rect, String label, boolean lit, float ts) {
    pg.stroke(lit ? color(120, 220, 120) : color(105));
    pg.strokeWeight(1.3 * ts);
    pg.fill(lit ? color(30, 70, 30) : color(30));
    pg.rect(rect[0], rect[1], rect[2], rect[3], 7 * ts);
    pg.noStroke();
    pg.fill(235);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(14 * ts);
    pg.text(label, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2 - 1 * ts);
  }

  // A slider: track, filled part up to `share` (0..1), round knob, and
  // optional tick marks at the given shares.
  void drawSlider(PGraphics pg, float[] track, float share, float[] ticks, color c, float ts) {
    float cy = track[1] + track[3] / 2;
    float knobX = track[0] + share * track[2];
    pg.stroke(60);
    pg.strokeWeight(6 * ts);
    pg.line(track[0], cy, track[0] + track[2], cy);
    pg.stroke(c);
    pg.line(track[0], cy, knobX, cy);
    if (ticks != null) {
      pg.stroke(120);
      pg.strokeWeight(1.5 * ts);
      for (float t : ticks) {
        float tx = track[0] + t * track[2];
        pg.line(tx, cy - 9 * ts, tx, cy + 9 * ts);
      }
    }
    pg.noStroke();
    pg.fill(235);
    pg.ellipse(knobX, cy, 18 * ts, 18 * ts);
    pg.fill(c);
    pg.ellipse(knobX, cy, 9 * ts, 9 * ts);
  }

  void drawLoopPanel(PGraphics pg, float x, float y, float w, float h, float ts) {
    float[] inner = drawPanel(pg, x, y, w, h, "Loop", "SPACE play/stop   [ ] tempo   A all   (pad Start, X)", ts);
    float rowHeight = inner[1] - inner[0];
    float buttonWidth = 86 * ts, pad = 12 * ts;
    loopToggleRect = new float[] { x + pad, inner[0], buttonWidth, rowHeight };
    drawSmallButton(pg, loopToggleRect, looping ? "Stop" : "Play", looping, ts);
    allInLoopRect = new float[] { x + w - pad - buttonWidth, inner[0], buttonWidth, rowHeight };
    drawSmallButton(pg, allInLoopRect, "All in", false, ts);

    float sliderLeft = x + pad * 2 + buttonWidth, sliderRight = x + w - pad * 2 - buttonWidth;
    pg.fill(220);
    pg.textAlign(CENTER, TOP);
    pg.textSize(14 * ts);
    pg.text(nf(loopBpm, 0, 0) + " BPM", (sliderLeft + sliderRight) / 2, inner[0] - 2 * ts);
    tempoTrackRect = new float[] { sliderLeft, inner[0] + rowHeight * 0.35, sliderRight - sliderLeft, rowHeight * 0.65 };
    drawSlider(pg, tempoTrackRect, (loopBpm - LOOP_SLOWEST_BPM) / (LOOP_FASTEST_BPM - LOOP_SLOWEST_BPM), null, color(120, 220, 120), ts);
  }

  void drawSoundPanel(PGraphics pg, float x, float y, float w, float h, float ts) {
    float[] inner = drawPanel(pg, x, y, w, h, "Sound: " + PAD_NAMES[selected], ", .   (pad D-pad down/up)", ts);
    float rowHeight = inner[1] - inner[0], arrowWidth = 40 * ts, pad = 12 * ts;
    soundBackRect = new float[] { x + pad, inner[0], arrowWidth, rowHeight };
    soundNextRect = new float[] { x + w - pad - arrowWidth, inner[0], arrowWidth, rowHeight };
    drawSmallButton(pg, soundBackRect, "<", false, ts);
    drawSmallButton(pg, soundNextRect, ">", false, ts);
    int count = SOUND_NAMES[selected].length;
    pg.fill(235);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(15 * ts);
    pg.text(SOUND_NAMES[selected][sound[selected]], x + w / 2, inner[0] + rowHeight * 0.38);
    pg.fill(120);
    pg.textSize(11 * ts);
    pg.text((sound[selected] + 1) + " of " + count, x + w / 2, inner[0] + rowHeight * 0.8);
  }

  void drawPitchPanel(PGraphics pg, float x, float y, float w, float h, float ts) {
    int step = pitchStep[selected];
    String shift = step == 0 ? "own pitch" : (step > 0 ? "+" : "") + step + " semitones";
    float[] inner = drawPanel(pg, x, y, w, h, "Pitch: " + PAD_NAMES[selected] + "   " + noteLabel(selected) + "   (" + shift + ")",
      "drag   wheel = octave   z x semitone   Shift+Z/X octave   r reset", ts);
    float rowHeight = inner[1] - inner[0], pad = 12 * ts, resetWidth = 70 * ts;
    pitchResetRect = new float[] { x + w - pad - resetWidth, inner[0], resetWidth, rowHeight };
    drawSmallButton(pg, pitchResetRect, "Reset", false, ts);

    float left = x + pad + 8 * ts, right = x + w - pad * 2 - resetWidth - 8 * ts;
    pitchTrackRect = new float[] { left, inner[0] + rowHeight * 0.1, right - left, rowHeight * 0.6 };
    float range = HIGHEST_PITCH_STEP - LOWEST_PITCH_STEP;
    int octaves = round(range / SEMITONES_PER_OCTAVE);
    float[] ticks = new float[octaves + 1];
    for (int o = 0; o <= octaves; o++) ticks[o] = o * SEMITONES_PER_OCTAVE / range;
    drawSlider(pg, pitchTrackRect, (step - LOWEST_PITCH_STEP) / range, ticks, LANE_COLOURS[EXPECTED_LANE[selected]], ts);
    // Octave labels under the ticks.
    pg.fill(115);
    pg.textAlign(CENTER, TOP);
    pg.textSize(10 * ts);
    for (int o = 0; o <= octaves; o++) {
      int octaveShift = (LOWEST_PITCH_STEP + o * SEMITONES_PER_OCTAVE) / SEMITONES_PER_OCTAVE;
      String label = octaveShift == 0 ? "0" : (octaveShift > 0 ? "+" : "") + octaveShift;
      pg.text(label, pitchTrackRect[0] + ticks[o] * pitchTrackRect[2], pitchTrackRect[1] + pitchTrackRect[3] + 1 * ts);
    }
  }

  void drawMelodyPanel(PGraphics pg, float x, float y, float w, float h, float ts) {
    float[] inner = drawPanel(pg, x, y, w, h, "Melody (the loop walks it)", "m   (pad B)", ts);
    float rowHeight = inner[1] - inner[0], arrowWidth = 34 * ts, pad = 12 * ts;
    melodyBackRect = new float[] { x + pad, inner[0], arrowWidth, rowHeight };
    melodyNextRect = new float[] { x + w - pad - arrowWidth, inner[0], arrowWidth, rowHeight };
    drawSmallButton(pg, melodyBackRect, "<", false, ts);
    drawSmallButton(pg, melodyNextRect, ">", false, ts);
    pg.fill(melody > 0 ? color(150, 230, 150) : color(235));
    pg.textAlign(CENTER, CENTER);
    pg.textSize(14 * ts);
    pg.text(MELODY_NAMES[melody], x + w / 2, inner[0] + rowHeight * 0.35);
    // One clickable dot per melody, the current one filled.
    float dot = 9 * ts, spacing = 20 * ts;
    float firstX = x + w / 2 - spacing * (MELODY_NAMES.length - 1) / 2;
    float dotY = inner[0] + rowHeight * 0.78;
    for (int m = 0; m < MELODY_NAMES.length; m++) {
      float dx = firstX + m * spacing;
      melodyDotRect[m] = new float[] { dx - spacing / 2, dotY - spacing / 2, spacing, spacing };
      pg.noStroke();
      pg.fill(m == melody ? color(235) : color(80));
      pg.ellipse(dx, dotY, dot, dot);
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
    // Instrument icon on the left (InstrumentIcons.pde: pad i = icon i).
    float iconSize = min(bodyHeight * 0.5, w * 0.16);
    drawInstrumentIcon(pg, i, x + 14 * ts + iconSize / 2, y + bodyHeight * 0.58, iconSize, c);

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

  // One note of an instrument at an exact pitch, at full length (the scale
  // demo uses this instead of speeding a sample up, which would also shorten
  // it). Pure maths: safe to call from a background thread.
  float[] makeNote(int instrument, float hz) {
    switch (instrument) {
      case BASS:   return bassSound(hz, 12, 1.5, 0.6);
      case VOCAL:  return vocalSound(hz, new float[] { 800, 1150, 2900 });
      case GUITAR: return pluckedStrings(new float[] { hz }, 0, 0.996);
      case VIOLIN: return bowedString(hz);
      case FLUTE:  return fluteNote(hz);
      case SYNTH:  return synthNotes(new float[] { hz });
      default:     return pianoNotes(new float[] { hz });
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
    if (showingScaleDemo) return scaleDemo.controllerLayout();
    return new ControllerLayout[] {
      new ControllerLayout("D-pad left/right", "Pick a pad"),
      new ControllerLayout("A", "Play it (solo)"),
      new ControllerLayout("D-pad up/down", "Change sound"),
      new ControllerLayout("Y", "Add to loop"),
      new ControllerLayout("X", "All in loop"),
      new ControllerLayout("Start", "Loop on/off"),
      new ControllerLayout("LT / RT", "Note down / up"),
      new ControllerLayout("B", "Next melody"),
      new ControllerLayout("Back", "Scale demo"),
    };
  }
}
