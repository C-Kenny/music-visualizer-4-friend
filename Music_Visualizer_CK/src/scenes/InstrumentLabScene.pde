// InstrumentLabScene - test pads: play one instrument at a time (or a mix you
// pick) and see how the visualizer reacts.
//
//   1-5 / click         solo: select that instrument, play it once; the loop
//                       then plays only it
//   Shift+1-5 / right-click   add or remove that instrument from the loop mix
//   , .                 previous / next sound for the selected instrument
//   A                   all instruments in the loop
//   SPACE               loop on/off      [ ]  loop tempo
//
// Loop pattern (eighth-note steps): kick on 1 and 3, bass on 1 and the "and"
// of 2, vocal held from 1, snare on 2 and 4, hats on every eighth.
//
// The sounds are SYNTHESISED here (a few lines of maths each): no sample
// files, no licences, identical on every machine. They play through a Minim
// AudioOutput, and the analysis (audio.analysisOverride) listens to that
// output, so what you hear is exactly what is analysed. A song is paused
// while the lab is open; in live mode the music keeps playing but is ignored.
//
// Under each pad is that lane's shape (LaneShapes.pde): solo Kick and only
// the kick mandala should pulse. Other shapes moving = bleed between ranges.
// Not in the show rotation: press ~ (Shift + backtick) to open it.
class InstrumentLabScene implements IScene {
  final int SAMPLE_RATE = 44100;
  final int VOICES_PER_PAD = 4;
  final float LOOP_START_BPM = 120;
  final float LOOP_BPM_STEP = 5;
  final float LOOP_SLOWEST_BPM = 60, LOOP_FASTEST_BPM = 200;
  final int STEPS_PER_BEAT = 2;              // eighth notes
  final int STEPS_PER_BAR = STEPS_PER_BEAT * 4;
  final float PEAK_LEVEL = 0.8;
  final float PAD_FADE = 0.12;

  final int KICK = 0, BASS = 1, VOCAL = 2, SNARE = 3, HAT = 4;
  final int INSTRUMENTS = 5;
  final String[] PAD_NAMES = { "Kick", "Bass", "Vocal", "Snare", "Hi-hat" };
  final color[] PAD_COLOURS = { color(255, 90, 90), color(255, 170, 60), color(120, 220, 120), color(90, 190, 255), color(200, 140, 255) };
  // Shift+1..5 on a US keyboard; the scene also accepts right-click.
  final char[] MIX_KEYS = { '!', '@', '#', '$', '%' };
  final String[][] KEYBOARD_SHORTCUTS = {
    { "1-5", "solo instrument" }, { "click", "solo" }, { "Shift+1-5", "add/remove from loop" }, { "right-click", "add/remove" },
    { ", .", "change sound" }, { "A", "all in loop" }, { "SPACE", "loop on/off" }, { "[ ]", "loop tempo" },
    { "/", "beat debug" }, { "?", "all keys" },
  };
  final String[][] CONTROLLER_SHORTCUTS = {
    { "A", "kick" }, { "Y", "bass" }, { "B", "snare" }, { "X", "hi-hat" },
    { "D-pad L/R", "change sound" }, { "Start", "loop on/off" }, { "LB RB", "other scenes" },
  };
  final String[][] SOUND_NAMES = {
    { "deep 808", "punchy", "soft acoustic" },
    { "buzzy saw", "deep sub", "plucky" },
    { "\"aah\"", "\"ooh\"", "\"eee\"", "low male \"aah\"" },
    { "tight snare", "clap", "rimshot" },
    { "closed hat", "open hat", "shaker" },
  };

  AudioOutput output;
  ddf.minim.ugens.Sampler[] pads = new ddf.minim.ugens.Sampler[INSTRUMENTS];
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

  // Pad rectangles in buffer pixels, for mouse clicks.
  float[] padX = new float[INSTRUMENTS], padY = new float[INSTRUMENTS];
  float padWidth = 0, padHeight = 0, bufferToWindow = 1;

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
    for (int i = 0; i < INSTRUMENTS; i++) pads[i] = null;
    if (songWasPlaying && audio != null && audio.player != null) audio.player.play();
    songWasPlaying = false;
  }

  // (Re)build one pad's sampler with its chosen sound.
  void loadPad(int instrument) {
    if (output == null) return;
    if (pads[instrument] != null) pads[instrument].unpatch(output);
    float[] samples = makeSound(instrument, sound[instrument]);
    MultiChannelBuffer buffer = new MultiChannelBuffer(samples.length, 1);
    buffer.setChannel(0, samples);
    pads[instrument] = new ddf.minim.ugens.Sampler(buffer, SAMPLE_RATE, VOICES_PER_PAD);
    pads[instrument].patch(output);
  }

  void applyController(Controller c) {
    if (c.aJustPressed) solo(KICK, true);
    if (c.yJustPressed) solo(BASS, true);
    if (c.bJustPressed) solo(SNARE, true);
    if (c.xJustPressed) solo(HAT, true);
    if (c.dpadLeftJustPressed) changeSound(-1);
    if (c.dpadRightJustPressed) changeSound(1);
    if (c.startJustPressed) toggleLoop();
  }

  boolean claimsKey(char k) {
    if (k >= '1' && k <= '5') return true;
    for (char mixKey : MIX_KEYS) if (k == mixKey) return true;
    return k == ' ' || k == '[' || k == ']' || k == ',' || k == '.' || k == 'a' || k == 'A';
  }

  void handleKey(char k) {
    if (k >= '1' && k <= '5') solo(k - '1', true);
    for (int i = 0; i < INSTRUMENTS; i++) if (k == MIX_KEYS[i]) toggleInMix(i);
    if (k == ',') changeSound(-1);
    if (k == '.') changeSound(1);
    if (k == 'a' || k == 'A') for (int i = 0; i < INSTRUMENTS; i++) inLoop[i] = true;
    if (k == ' ') toggleLoop();
    if (k == '[') loopBpm = max(LOOP_SLOWEST_BPM, loopBpm - LOOP_BPM_STEP);
    if (k == ']') loopBpm = min(LOOP_FASTEST_BPM, loopBpm + LOOP_BPM_STEP);
  }

  void handleMousePressed(int button, float x, float y) {
    float bx = x * bufferToWindow, by = y * bufferToWindow;
    for (int i = 0; i < INSTRUMENTS; i++) {
      boolean inside = bx >= padX[i] && bx <= padX[i] + padWidth && by >= padY[i] && by <= padY[i] + padHeight;
      if (!inside) continue;
      if (button == RIGHT) toggleInMix(i);
      else solo(i, true);
    }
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

  void play(int instrument) {
    if (pads[instrument] == null) return;
    pads[instrument].trigger();
    padGlow[instrument] = 1;
  }

  void runLoop() {
    if (!looping) return;
    int stepMillis = round(60000 / loopBpm / STEPS_PER_BEAT);
    int now = millis();
    while (now >= nextStepMillis) {
      int step = loopStep % STEPS_PER_BAR;
      if (inLoop[KICK] && (step == 0 || step == 4)) play(KICK);
      if (inLoop[BASS] && (step == 0 || step == 3)) play(BASS);
      if (inLoop[VOCAL] && step == 0) play(VOCAL);
      if (inLoop[SNARE] && (step == 2 || step == 6)) play(SNARE);
      if (inLoop[HAT]) play(HAT);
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
    float W = pg.width, H = pg.height, pad = 40 * ts;
    bufferToWindow = W / (float) width;
    pg.background(0);
    pg.blendMode(BLEND);

    pg.noStroke();
    pg.fill(225);
    pg.textAlign(LEFT, TOP);
    pg.textSize(26 * ts);
    pg.text("Instrument lab", pad, pad);
    pg.fill(130);
    pg.textSize(14 * ts);
    // Keep clear of the system HUD panel in the top-right corner.
    float stripWidth = W * 0.75 - pad;
    float y = pad + 40 * ts;
    y += drawShortcutStrip(pg, "KEYS", KEYBOARD_SHORTCUTS, pad, y, stripWidth, ts) + 4 * ts;
    y += drawShortcutStrip(pg, "PAD ", CONTROLLER_SHORTCUTS, pad, y, stripWidth, ts) + 10 * ts;
    if (output == null) {
      pg.fill(255, 120, 120);
      pg.textAlign(LEFT, TOP);
      pg.text("No audio output: the lab cannot play sounds here.", pad, y);
      y += 24 * ts;
    }
    drawBeatRow(pg, pad, y, ts);

    padWidth = (W - 2 * pad - 4 * 20 * ts) / INSTRUMENTS;
    padHeight = H * 0.17;
    float padsTop = max(H * 0.24, y + 60 * ts);
    for (int i = 0; i < INSTRUMENTS; i++) {
      padX[i] = pad + i * (padWidth + 20 * ts);
      padY[i] = padsTop;
      drawPad(pg, i, padX[i], padY[i], padWidth, padHeight, ts);
      drawLaneMeter(pg, i, padX[i], padsTop + padHeight + 30 * ts, padWidth, H - (padsTop + padHeight + 30 * ts) - pad, ts);
    }
  }

  void drawBeatRow(PGraphics pg, float x, float y, float ts) {
    float lamp = 34 * ts;
    pg.noStroke();
    pg.fill(40);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(255, 255 * beatFlash);
    pg.ellipse(x + lamp / 2, y + lamp / 2, lamp, lamp);
    pg.fill(225);
    pg.textAlign(LEFT, CENTER);
    pg.textSize(18 * ts);
    String heard = analyzer.hasTempo ? "beat clock hears " + nf(analyzer.bpm, 0, 1) + " BPM" : "beat clock: finding the tempo...";
    String mix = "";
    for (int i = 0; i < INSTRUMENTS; i++) if (inLoop[i]) mix += (mix.length() > 0 ? " + " : "") + PAD_NAMES[i];
    String loop = (looping ? "loop playing at " : "loop off, ") + nf(loopBpm, 0, 0) + " BPM: " + (mix.length() > 0 ? mix : "nothing selected");
    pg.text("BEAT    " + heard + "      " + loop, x + lamp + 16 * ts, y + lamp / 2);
  }

  void drawPad(PGraphics pg, int i, float x, float y, float w, float h, float ts) {
    color c = PAD_COLOURS[i];
    float glow = padGlow[i];
    float base = inLoop[i] ? 0.3 : 0.08;   // pads in the loop are lit
    pg.stroke(c);
    pg.strokeWeight((i == selected ? 5 : 2) * ts);
    pg.fill(red(c) * (base + 0.6 * glow), green(c) * (base + 0.6 * glow), blue(c) * (base + 0.6 * glow));
    pg.rect(x, y, w, h, 14 * ts);
    pg.noStroke();
    pg.fill(inLoop[i] ? 255 : 150);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(40 * ts);
    pg.text(str(i + 1), x + w / 2, y + h * 0.32);
    pg.textSize(18 * ts);
    pg.text(PAD_NAMES[i], x + w / 2, y + h * 0.62);
    pg.textSize(13 * ts);
    pg.fill(inLoop[i] ? 230 : 120);
    String sub = "< " + SOUND_NAMES[i][sound[i]] + " >";
    pg.text(sub + (inLoop[i] ? "   IN LOOP" : ""), x + w / 2, y + h * 0.84);
  }

  // The analyzer lane this pad should light up, drawn as that lane's shape
  // from LaneShapes.pde (the same shapes any scene can reuse).
  void drawLaneMeter(PGraphics pg, int i, float x, float y, float w, float h, float ts) {
    InstrumentLane lane = analyzer.instruments[i];
    float labelSpace = 40 * ts;
    float shapeSize = min(w, h - labelSpace);
    drawLaneShape(pg, lane, x + w / 2, y + (h - labelSpace) / 2, shapeSize, PAD_COLOURS[i], millis() / 1000.0);
    pg.noStroke();
    pg.fill(130);
    pg.textAlign(CENTER, TOP);
    pg.textSize(12 * ts);
    pg.text("heard as " + lane.name + "  (" + lane.rangeLabel() + ")", x + w / 2, y + h - labelSpace + 8 * ts);
  }

  // ── Synthesised sounds (mono, SAMPLE_RATE) ──

  float[] makeSound(int instrument, int variant) {
    switch (instrument) {
      case KICK:  // kick: start pitch, end pitch, pitch drop speed, length of the boom, click
        if (variant == 1) return kickSound(180, 60, 0.02, 0.07, 0.5);
        if (variant == 2) return kickSound(110, 55, 0.05, 0.09, 0.15);
        return kickSound(150, 45, 0.035, 0.2, 0.3);
      case BASS:  // bass: pitch, how many harmonics, how bright, length
        if (variant == 1) return bassSound(41, 2, 3.0, 0.45);
        if (variant == 2) return bassSound(82, 16, 1.0, 0.12);
        return bassSound(55, 12, 1.5, 0.25);
      case VOCAL:  // vocal: voice pitch and the vowel's three resonances (formants)
        if (variant == 1) return vocalSound(220, new float[] { 300, 870, 2240 });
        if (variant == 2) return vocalSound(220, new float[] { 270, 2290, 3010 });
        if (variant == 3) return vocalSound(110, new float[] { 730, 1090, 2440 });
        return vocalSound(220, new float[] { 800, 1150, 2900 });
      case SNARE:
        if (variant == 1) return clapSound();
        if (variant == 2) return snareSound(0.15, 0.012, 450, 0.02);
        return snareSound(0.7, 0.06, 185, 0.03);
      default:  // hats: length, decay, how many shakes
        if (variant == 1) return hatSound(0.4, 0.12, 1);
        if (variant == 2) return hatSound(0.15, 0.03, 3);
        return hatSound(0.08, 0.015, 1);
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
      "Pads are synthesised (no sample files):",
      "  kick = falling sine, bass = harmonics,",
      "  vowels = formants (aah 800/1150/2900,",
      "  ooh 300/870/2240, eee 270/2290/3010)",
      "  snare/clap/hat = filtered noise",
      "Played through a Minim AudioOutput;",
      "  audio.analysisOverride = output.mix",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Solo kick"),
      new ControllerLayout("Y", "Solo bass"),
      new ControllerLayout("B", "Solo snare"),
      new ControllerLayout("X", "Solo hi-hat"),
      new ControllerLayout("D-pad left/right", "Change sound"),
      new ControllerLayout("Start", "Loop on/off"),
    };
  }
}
