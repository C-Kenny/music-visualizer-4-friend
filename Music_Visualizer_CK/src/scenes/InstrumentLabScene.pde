// InstrumentLabScene - test pads: play one instrument, see how the visualizer
// reacts.
//
//   1-5      play kick / bass / vocal "aah" / snare / hi-hat (or click a pad)
//   SPACE    start/stop a steady loop (kick 1+3, snare 2+4, hats on 8ths)
//   [ ]      loop tempo down/up; the BEAT readout should settle on it
//
// The sounds are SYNTHESISED here (a few lines of maths each): no sample
// files, no licences, identical on every machine. They play through a Minim
// AudioOutput, and the analysis (audio.analysisOverride) listens to that
// output, so what you hear is exactly what is analysed. A song is paused
// while the lab is open; in live mode the music keeps playing but is ignored.
//
// Each pad shows the matching analyzer lane under it (InstrumentLanes.pde):
// press Kick and the kick meter should jump. Other meters moving = bleed.
// Not in the show rotation: press \ to open it.
class InstrumentLabScene implements IScene {
  final int SAMPLE_RATE = 44100;
  final int VOICES_PER_PAD = 4;
  final float LOOP_START_BPM = 120;
  final float LOOP_BPM_STEP = 5;
  final float LOOP_SLOWEST_BPM = 60, LOOP_FASTEST_BPM = 200;
  final int STEPS_PER_BEAT = 2;              // eighth notes
  final float PEAK_LEVEL = 0.8;
  final float PAD_FADE = 0.12;

  final String[] PAD_KEYS = { "1", "2", "3", "4", "5" };
  final color[] PAD_COLOURS = { color(255, 90, 90), color(255, 170, 60), color(120, 220, 120), color(90, 190, 255), color(200, 140, 255) };
  final String[] PAD_NAMES = { "Kick", "Bass", "Vocal \"aah\"", "Snare", "Hi-hat" };
  final int KICK = 0, BASS = 1, VOCAL = 2, SNARE = 3, HAT = 4;

  AudioOutput output;
  ddf.minim.ugens.Sampler[] pads;
  float[] padGlow = new float[5];
  float[] laneFlash = new float[5];
  float beatFlash = 0;
  boolean songWasPlaying = false;

  boolean looping = false;
  float loopBpm = LOOP_START_BPM;
  int loopStep = 0;
  int nextStepMillis = 0;

  // Pad rectangles in buffer pixels, for mouse clicks.
  float[] padX = new float[5], padY = new float[5];
  float padWidth = 0, padHeight = 0, bufferToWindow = 1;

  void onEnter() {
    if (audio == null || audio.minim == null) return;
    int blockSize = audio.fft != null ? audio.fft.timeSize() : 1024;
    output = audio.minim.getLineOut(Minim.MONO, blockSize, SAMPLE_RATE);
    if (output == null) { println("[InstrumentLab] no audio output available"); return; }
    float[][] sounds = { kickSound(), bassSound(), vocalSound(), snareSound(), hatSound() };
    pads = new ddf.minim.ugens.Sampler[sounds.length];
    for (int i = 0; i < sounds.length; i++) {
      MultiChannelBuffer buffer = new MultiChannelBuffer(sounds[i].length, 1);
      buffer.setChannel(0, sounds[i]);
      pads[i] = new ddf.minim.ugens.Sampler(buffer, SAMPLE_RATE, VOICES_PER_PAD);
      pads[i].patch(output);
    }
    songWasPlaying = !audio.isDeviceInput() && audio.player != null && audio.player.isPlaying();
    if (songWasPlaying) audio.player.pause();
    audio.analysisOverrideSampleRate = SAMPLE_RATE;
    audio.analysisOverride = output.mix;
    looping = false;
  }

  void onExit() {
    if (audio != null) audio.analysisOverride = null;
    if (output != null) { output.close(); output = null; }
    pads = null;
    if (songWasPlaying && audio != null && audio.player != null) audio.player.play();
    songWasPlaying = false;
  }

  void applyController(Controller c) {
    if (c.aJustPressed) play(KICK);
    if (c.bJustPressed) play(SNARE);
    if (c.xJustPressed) play(HAT);
    if (c.yJustPressed) play(BASS);
  }

  boolean claimsKey(char k) { return (k >= '1' && k <= '5') || k == ' ' || k == '[' || k == ']'; }

  void handleKey(char k) {
    if (k >= '1' && k <= '5') play(k - '1');
    if (k == ' ') { looping = !looping; loopStep = 0; nextStepMillis = millis(); }
    if (k == '[') loopBpm = max(LOOP_SLOWEST_BPM, loopBpm - LOOP_BPM_STEP);
    if (k == ']') loopBpm = min(LOOP_FASTEST_BPM, loopBpm + LOOP_BPM_STEP);
  }

  void handleMousePressed(int button, float x, float y) {
    float bx = x * bufferToWindow, by = y * bufferToWindow;
    for (int i = 0; i < 5; i++) {
      if (bx >= padX[i] && bx <= padX[i] + padWidth && by >= padY[i] && by <= padY[i] + padHeight) play(i);
    }
  }

  void play(int pad) {
    if (pads == null || pad < 0 || pad >= pads.length) return;
    pads[pad].trigger();
    padGlow[pad] = 1;
  }

  void runLoop() {
    if (!looping) return;
    int stepMillis = round(60000 / loopBpm / STEPS_PER_BEAT);
    int now = millis();
    while (now >= nextStepMillis) {
      int stepInBar = loopStep % (STEPS_PER_BEAT * 4);
      if (stepInBar == 0 || stepInBar == 4) play(KICK);
      if (stepInBar == 0) play(BASS);
      if (stepInBar == 2 || stepInBar == 6) play(SNARE);
      play(HAT);
      loopStep++;
      nextStepMillis += stepMillis;
    }
  }

  // ── Drawing ──

  void drawScene(PGraphics pg) {
    runLoop();
    for (int i = 0; i < 5; i++) {
      padGlow[i] = lerp(padGlow[i], 0, PAD_FADE);
      if (analyzer.instruments[i].hit) laneFlash[i] = 1;
      laneFlash[i] = lerp(laneFlash[i], 0, PAD_FADE);
    }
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
    pg.text("1-5 or click: play a pad.   SPACE: loop.   [ ]: loop tempo.   Meters under each pad = what the visualizer hears in that lane.", pad, pad + 38 * ts);
    if (pads == null) { pg.fill(255, 120, 120); pg.text("No audio output: the lab cannot play sounds here.", pad, pad + 62 * ts); }

    drawBeatRow(pg, pad, pad + 90 * ts, W - 2 * pad, ts);

    padWidth = (W - 2 * pad - 4 * 20 * ts) / 5;
    padHeight = H * 0.28;
    float padsTop = H * 0.33;
    for (int i = 0; i < 5; i++) {
      padX[i] = pad + i * (padWidth + 20 * ts);
      padY[i] = padsTop;
      drawPad(pg, i, padX[i], padY[i], padWidth, padHeight, ts);
      drawLaneMeter(pg, i, padX[i], padsTop + padHeight + 30 * ts, padWidth, H - (padsTop + padHeight + 30 * ts) - pad, ts);
    }
  }

  void drawBeatRow(PGraphics pg, float x, float y, float w, float ts) {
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
    String loop = looping ? "loop playing at " + nf(loopBpm, 0, 0) + " BPM" : "loop off (" + nf(loopBpm, 0, 0) + " BPM)";
    pg.text("BEAT    " + heard + "      " + loop, x + lamp + 16 * ts, y + lamp / 2);
  }

  void drawPad(PGraphics pg, int i, float x, float y, float w, float h, float ts) {
    color c = PAD_COLOURS[i];
    pg.stroke(c);
    pg.strokeWeight(2 * ts);
    pg.fill(red(c) * 0.15 + red(c) * 0.6 * padGlow[i], green(c) * 0.15 + green(c) * 0.6 * padGlow[i], blue(c) * 0.15 + blue(c) * 0.6 * padGlow[i]);
    pg.rect(x, y, w, h, 14 * ts);
    pg.noStroke();
    pg.fill(255);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(48 * ts);
    pg.text(PAD_KEYS[i], x + w / 2, y + h * 0.4);
    pg.textSize(18 * ts);
    pg.text(PAD_NAMES[i], x + w / 2, y + h * 0.75);
  }

  // The analyzer lane this pad should light up: level bar + a flash on hits.
  void drawLaneMeter(PGraphics pg, int i, float x, float y, float w, float h, float ts) {
    InstrumentLane lane = analyzer.instruments[i];
    color c = PAD_COLOURS[i];
    float labelSpace = 40 * ts;
    float meterHeight = h - labelSpace;
    pg.noStroke();
    pg.fill(25);
    pg.rect(x + w * 0.3, y, w * 0.4, meterHeight);
    pg.fill(c);
    pg.rect(x + w * 0.3, y + meterHeight * (1 - lane.level), w * 0.4, meterHeight * lane.level);
    pg.noFill();
    pg.stroke(255, 255 * laneFlash[i]);
    pg.strokeWeight(3 * ts);
    pg.rect(x + w * 0.3 - 6 * ts, y - 6 * ts, w * 0.4 + 12 * ts, meterHeight + 12 * ts);
    pg.noStroke();
    pg.fill(130);
    pg.textAlign(CENTER, TOP);
    pg.textSize(12 * ts);
    pg.text("heard as " + lane.name + "\n" + lane.rangeLabel(), x + w / 2, y + meterHeight + 8 * ts);
  }

  // ── Synthesised sounds (mono, SAMPLE_RATE) ──

  float[] silence(float seconds) { return new float[round(seconds * SAMPLE_RATE)]; }

  float[] normalised(float[] samples) {
    float loudest = 1e-9;
    for (float v : samples) loudest = max(loudest, abs(v));
    for (int i = 0; i < samples.length; i++) samples[i] *= PEAK_LEVEL / loudest;
    return samples;
  }

  // A sine whose pitch drops fast from ~150 Hz to ~45 Hz: the "boom".
  float[] kickSound() {
    float[] s = silence(0.45);
    float phase = 0;
    java.util.Random noise = new java.util.Random(1);
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = 45 + 105 * exp(-t / 0.035);
      phase += TWO_PI * pitch / SAMPLE_RATE;
      float click = t < 0.003 ? (noise.nextFloat() * 2 - 1) * 0.3 : 0;
      s[i] = sin(phase) * exp(-t / 0.12) + click;
    }
    return normalised(s);
  }

  // A low A (55 Hz) with a buzzy, saw-like set of harmonics.
  float[] bassSound() {
    float[] s = silence(0.5);
    float pitch = 55;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float v = 0;
      for (int harmonic = 1; harmonic <= 12; harmonic++) v += sin(TWO_PI * harmonic * pitch * t) / pow(harmonic, 1.5);
      float attack = min(1, t / 0.005);
      s[i] = v * attack * exp(-t / 0.25);
    }
    return normalised(s);
  }

  // A sung "aah" at A3 (220 Hz) with vibrato: harmonics shaped by the three
  // resonances (formants) that make an "aah" sound like one.
  float[] vocalSound() {
    float[] s = silence(0.7);
    float[] formantHz = { 800, 1150, 2900 };
    float[] formantGain = { 1.0, 0.6, 0.25 };
    float formantWidth = 130;
    float phase = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float pitch = 220 + 3 * sin(TWO_PI * 5 * t);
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
      float envelope = min(1, t / 0.04) * min(1, (0.7 - t) / 0.1);
      s[i] = v * envelope;
    }
    return normalised(s);
  }

  // A burst of bright noise plus a short 185 Hz "body" tone.
  float[] snareSound() {
    float[] s = silence(0.25);
    java.util.Random noise = new java.util.Random(2);
    float previous = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float white = noise.nextFloat() * 2 - 1;
      float bright = white - previous;   // a simple high-pass: keep the hiss
      previous = white;
      s[i] = bright * 0.7 * exp(-t / 0.06) + sin(TWO_PI * 185 * t) * 0.5 * exp(-t / 0.03);
    }
    return normalised(s);
  }

  // A very short tick of very high noise.
  float[] hatSound() {
    float[] s = silence(0.08);
    java.util.Random noise = new java.util.Random(3);
    float previous = 0, previousBright = 0;
    for (int i = 0; i < s.length; i++) {
      float t = i / (float) SAMPLE_RATE;
      float white = noise.nextFloat() * 2 - 1;
      float bright = white - previous;
      float brighter = bright - previousBright;   // high-pass twice: only the top end
      previous = white;
      previousBright = bright;
      s[i] = brighter * exp(-t / 0.015);
    }
    return normalised(s);
  }

  String[] getCodeLines() {
    return new String[] {
      "=== INSTRUMENT LAB ===",
      "",
      "Pads are synthesised (no sample files):",
      "  kick = falling sine, bass = 55 Hz saw,",
      "  aah = formants 800/1150/2900 Hz,",
      "  snare = hiss + 185 Hz, hat = high hiss",
      "Played through a Minim AudioOutput;",
      "  audio.analysisOverride = output.mix",
      "  so the analysis hears exactly this.",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Kick"),
      new ControllerLayout("B", "Snare"),
      new ControllerLayout("X", "Hi-hat"),
      new ControllerLayout("Y", "Bass"),
    };
  }
}
