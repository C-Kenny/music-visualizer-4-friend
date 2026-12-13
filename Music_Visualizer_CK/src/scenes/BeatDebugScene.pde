// BeatDebugScene - what the beat detection hears, one lane per instrument.
//
// Time scrolls right to left, "now" at the right edge, like a DAW.
//   BEAT lane  white bars = beat clock beats, grey = Minim's old detector
//              (fed the same audio, for comparison). Faint beat lines run
//              down through every lane.
//   Instrument lanes  each listens to the frequency range where that
//              instrument mostly lives (a live mix cannot be truly split
//              into instruments; kick, bass and hats separate well, vocals
//              and snare overlap). Line = loudness, dot = a hit.
// Reading it: kick dots sitting on the beat lines = the beat is right.
//
// Not in the show rotation: open it from the scene picker (Demos) or with
// .devscene = BeatDebug.
class BeatDebugScene implements IScene {
  final float TIMELINE_SECONDS = 4;
  final int TICKS_PER_SECOND = 60;     // drawScene runs on the 60 Hz logic tick
  final int HISTORY = (int) (TIMELINE_SECONDS * TICKS_PER_SECOND);

  // Hit detection per lane: a rise this many deviations above the lane's
  // usual rise, at least MINIMUM_HIT_RISE, and not too soon after the last.
  final float HIT_DEVIATIONS = 2.5;
  final float MINIMUM_HIT_RISE = 0.04;
  final int TICKS_BETWEEN_HITS = 6;
  final float RISE_AVERAGING = 0.05;
  final float PEAK_RELEASE = 0.998;    // display scale relaxes slowly
  final float LOG_COMPRESSION = 10;
  final float LAMP_FADE = 0.15;

  final color BACKGROUND = color(0);
  final color TEXT = color(225);
  final color DIM = color(110);
  final color BEAT_LINE = color(255, 40);
  final color LANE_EDGE = color(35);

  String[] laneNames   = { "Kick",      "Bass",       "Vocals / melody", "Snare / claps", "Hats / cymbals" };
  float[]  laneLowHz   = { 40,          120,          300,               2500,            6000 };
  float[]  laneHighHz  = { 120,         300,          2500,              6000,            16000 };
  color[]  laneColours = { color(255, 90, 90), color(255, 170, 60), color(120, 220, 120), color(90, 190, 255), color(200, 140, 255) };
  final int LANES = 5;

  // History rings, one slot per tick; index `head` is the newest.
  float[][] loudness = new float[LANES][HISTORY];
  boolean[][] hits = new boolean[LANES][HISTORY];
  boolean[] clockBeats = new boolean[HISTORY];
  boolean[] classicBeats = new boolean[HISTORY];
  int head = 0;

  // Per-lane analysis state.
  float[] previousLevel = new float[LANES];
  float[] riseMean = new float[LANES];
  float[] riseSpread = new float[LANES];
  float[] peak = new float[LANES];
  int[] ticksSinceHit = new int[LANES];
  float[] lamp = new float[LANES];
  float beatLamp = 0;

  ddf.minim.analysis.FFT spectrum;
  int spectrumSize = 0;
  float previousFingerprint = Float.NaN;
  BeatDetect classicDetector = new BeatDetect();

  void onEnter() {
    classicDetector = new BeatDetect();
    for (int lane = 0; lane < LANES; lane++) {
      java.util.Arrays.fill(loudness[lane], 0);
      java.util.Arrays.fill(hits[lane], false);
      peak[lane] = 0;
    }
    java.util.Arrays.fill(clockBeats, false);
    java.util.Arrays.fill(classicBeats, false);
  }
  void onExit() {}
  void applyController(Controller c) {}
  void handleKey(char k) {}

  BeatClockDetect activeClock() {
    return (audio != null && audio.beat instanceof BeatClockDetect) ? (BeatClockDetect) audio.beat : null;
  }

  void drawScene(PGraphics pg) {
    analyse();
    float ts = uiScale();
    float W = pg.width, H = pg.height;
    float pad = 24 * ts, labelWidth = 220 * ts, headerHeight = 70 * ts;
    float graphLeft = pad + labelWidth, graphRight = W - pad;
    float lanesTop = pad + headerHeight, lanesBottom = H - pad;
    float laneHeight = (lanesBottom - lanesTop) / (LANES + 1);

    pg.background(BACKGROUND);
    pg.blendMode(BLEND);
    drawHeader(pg, pad, ts);
    drawBeatLines(pg, graphLeft, graphRight, lanesTop, lanesBottom, ts);
    drawBeatLane(pg, pad, graphLeft, graphRight, lanesTop, laneHeight, ts);
    for (int lane = 0; lane < LANES; lane++) {
      drawLane(pg, lane, pad, graphLeft, graphRight, lanesTop + (lane + 1) * laneHeight, laneHeight, ts);
    }
    pg.stroke(TEXT);
    pg.strokeWeight(1.5 * ts);
    pg.line(graphRight, lanesTop, graphRight, lanesBottom);
    if (audio.idlePulseActive) drawIdlePulseBanner(pg, W, H, ts);
  }

  // With no music the visualizer feeds itself a steady fake beat (the idle
  // pulse) so the visuals keep moving. Say so plainly, or the lanes look like
  // a perfect drummer is playing.
  void drawIdlePulseBanner(PGraphics pg, float W, float H, float ts) {
    float bannerWidth = 760 * ts, bannerHeight = 96 * ts;
    float x = (W - bannerWidth) / 2, y = (H - bannerHeight) / 2;
    pg.noStroke();
    pg.fill(0, 220);
    pg.rect(x, y, bannerWidth, bannerHeight, 10 * ts);
    pg.stroke(255, 200, 60);
    pg.strokeWeight(2 * ts);
    pg.noFill();
    pg.rect(x, y, bannerWidth, bannerHeight, 10 * ts);
    pg.noStroke();
    pg.textAlign(CENTER, CENTER);
    pg.fill(255, 200, 60);
    pg.textSize(24 * ts);
    pg.text("NO MUSIC - showing the idle pulse", W / 2, y + bannerHeight * 0.33);
    pg.fill(TEXT);
    pg.textSize(14 * ts);
    String hearing = (playerCapture != null && playerCapture.isFollowing())
      ? "Listening only to " + playerCapture.followedPlayerName() + ", which is silent. "
      : "The live input is silent. ";
    pg.text(hearing + "These beats are a steady fake pulse that keeps the visuals moving.", W / 2, y + bannerHeight * 0.7);
  }

  // ── Analysis (one step per logic tick) ──

  void analyse() {
    head = (head + 1) % HISTORY;
    BeatClockDetect clockDetect = activeClock();
    audio.detectBeatWith(classicDetector);
    clockBeats[head] = clockDetect != null ? clockDetect.isOnset() : audio.beat.isOnset();
    classicBeats[head] = classicDetector.isOnset();
    if (clockBeats[head]) beatLamp = 1;
    beatLamp = lerp(beatLamp, 0, LAMP_FADE);

    float[] samples = audio.analysisSamples();
    boolean newBlock = false;
    if (samples != null && samples.length >= 64) {
      if (samples.length != spectrumSize) {
        spectrumSize = samples.length;
        spectrum = new ddf.minim.analysis.FFT(spectrumSize, audio.analysisSampleRate());
        spectrum.window(ddf.minim.analysis.FFT.HANN);
      }
      float fingerprint = samples[0] + samples[spectrumSize / 3] * 3 + samples[spectrumSize / 2] * 5 + samples[spectrumSize - 1] * 7;
      newBlock = fingerprint != previousFingerprint;
      previousFingerprint = fingerprint;
      if (newBlock) spectrum.forward(samples);
    }

    for (int lane = 0; lane < LANES; lane++) {
      ticksSinceHit[lane]++;
      hits[lane][head] = false;
      if (!newBlock) {
        // The same audio block as last tick: carry the loudness on.
        loudness[lane][head] = loudness[lane][(head - 1 + HISTORY) % HISTORY];
        continue;
      }
      float level = laneLevel(lane);
      float rise = max(0, level - previousLevel[lane]);
      previousLevel[lane] = level;
      boolean hit = rise > MINIMUM_HIT_RISE
        && rise > riseMean[lane] + HIT_DEVIATIONS * riseSpread[lane]
        && ticksSinceHit[lane] >= TICKS_BETWEEN_HITS;
      riseMean[lane] += (rise - riseMean[lane]) * RISE_AVERAGING;
      riseSpread[lane] += (abs(rise - riseMean[lane]) - riseSpread[lane]) * RISE_AVERAGING;
      if (hit) { hits[lane][head] = true; ticksSinceHit[lane] = 0; lamp[lane] = 1; }
      peak[lane] = max(peak[lane] * PEAK_RELEASE, level);
      loudness[lane][head] = peak[lane] > 0 ? level / peak[lane] : 0;
    }
    for (int lane = 0; lane < LANES; lane++) lamp[lane] = lerp(lamp[lane], 0, LAMP_FADE);
  }

  // Average loudness of the lane's frequency range, log-compressed.
  float laneLevel(int lane) {
    float binHz = audio.analysisSampleRate() / spectrumSize;
    int first = max(1, round(laneLowHz[lane] / binHz));
    int last = min(spectrumSize / 2, max(first, round(laneHighHz[lane] / binHz)));
    float sum = 0;
    for (int bin = first; bin <= last; bin++) sum += spectrum.getBand(bin);
    return log(1 + LOG_COMPRESSION * sum / (last - first + 1));
  }

  // ── Drawing ──

  float tickX(int age, float graphLeft, float graphRight) {
    return graphRight - (graphRight - graphLeft) * age / (float) (HISTORY - 1);
  }

  void drawHeader(PGraphics pg, float pad, float ts) {
    BeatClockDetect clockDetect = activeClock();
    String tempo;
    if (clockDetect == null) tempo = "beat clock off (MV_BEAT=classic)";
    else if (clockDetect.hasTempo()) tempo = nf((float) clockDetect.beatsPerMinute(), 0, 1) + " BPM";
    else tempo = "finding the tempo...";
    pg.noStroke();
    pg.fill(TEXT);
    pg.textAlign(LEFT, TOP);
    pg.textSize(22 * ts);
    pg.text("Beat debug   " + tempo, pad, pad);
    pg.fill(DIM);
    pg.textSize(13 * ts);
    pg.text("last " + int(TIMELINE_SECONDS) + " s, now at the right.  Line = loudness, dot = hit.  Faint lines = beats.  Kick dots on the beat lines = beat is right.", pad, pad + 32 * ts);
  }

  void drawBeatLines(PGraphics pg, float graphLeft, float graphRight, float top, float bottom, float ts) {
    pg.stroke(BEAT_LINE);
    pg.strokeWeight(1 * ts);
    for (int age = 0; age < HISTORY; age++) {
      if (!clockBeats[(head - age + HISTORY) % HISTORY]) continue;
      float x = tickX(age, graphLeft, graphRight);
      pg.line(x, top, x, bottom);
    }
  }

  void drawLaneFrame(PGraphics pg, float pad, float graphRight, float top, float h, String name, String detail, color c, float glow, float ts) {
    pg.stroke(LANE_EDGE);
    pg.strokeWeight(1 * ts);
    pg.line(pad, top + h, graphRight, top + h);
    float lampSize = 16 * ts;
    pg.noStroke();
    pg.fill(red(c) * 0.25, green(c) * 0.25, blue(c) * 0.25);
    pg.ellipse(pad + lampSize * 0.5, top + h * 0.5, lampSize, lampSize);
    pg.fill(red(c), green(c), blue(c), 255 * glow);
    pg.ellipse(pad + lampSize * 0.5, top + h * 0.5, lampSize, lampSize);
    pg.fill(c);
    pg.textAlign(LEFT, CENTER);
    pg.textSize(17 * ts);
    pg.text(name, pad + lampSize + 10 * ts, top + h * 0.5 - 9 * ts);
    pg.fill(DIM);
    pg.textSize(12 * ts);
    pg.text(detail, pad + lampSize + 10 * ts, top + h * 0.5 + 11 * ts);
  }

  void drawBeatLane(PGraphics pg, float pad, float graphLeft, float graphRight, float top, float h, float ts) {
    drawLaneFrame(pg, pad, graphRight, top, h, "BEAT", "white = beat clock, grey = old", color(255), beatLamp, ts);
    pg.strokeWeight(3 * ts);
    for (int age = 0; age < HISTORY; age++) {
      int slot = (head - age + HISTORY) % HISTORY;
      float x = tickX(age, graphLeft, graphRight);
      if (clockBeats[slot]) { pg.stroke(255); pg.line(x, top + h * 0.12, x, top + h * 0.6); }
      if (classicBeats[slot]) { pg.stroke(DIM); pg.line(x, top + h * 0.66, x, top + h * 0.88); }
    }
  }

  String rangeLabel(int lane) {
    float low = laneLowHz[lane], high = laneHighHz[lane];
    if (high < 1000) return int(low) + "-" + int(high) + " Hz";
    if (low < 1000) return int(low) + " Hz - " + nf(high / 1000, 0, 1) + " kHz";
    return nf(low / 1000, 0, 1) + "-" + nf(high / 1000, 0, 0) + " kHz";
  }

  void drawLane(PGraphics pg, int lane, float pad, float graphLeft, float graphRight, float top, float h, float ts) {
    color c = laneColours[lane];
    drawLaneFrame(pg, pad, graphRight, top, h, laneNames[lane], rangeLabel(lane), c, lamp[lane], ts);

    float base = top + h * 0.9, tallest = h * 0.75;
    pg.noFill();
    pg.stroke(red(c), green(c), blue(c), 170);
    pg.strokeWeight(1.5 * ts);
    pg.beginShape();
    for (int age = 0; age < HISTORY; age++) {
      int slot = (head - age + HISTORY) % HISTORY;
      pg.vertex(tickX(age, graphLeft, graphRight), base - loudness[lane][slot] * tallest);
    }
    pg.endShape();

    pg.noStroke();
    pg.fill(c);
    float dot = 9 * ts;
    for (int age = 0; age < HISTORY; age++) {
      int slot = (head - age + HISTORY) % HISTORY;
      if (!hits[lane][slot]) continue;
      pg.ellipse(tickX(age, graphLeft, graphRight), base - loudness[lane][slot] * tallest, dot, dot);
    }
  }

  String[] getCodeLines() {
    return new String[] {
      "=== BEAT DEBUG ===",
      "",
      "Each lane = one frequency range:",
      "  kick 40-120 Hz, bass 120-300 Hz,",
      "  vocals/melody 0.3-2.5 kHz,",
      "  snare/claps 2.5-6 kHz, hats 6-16 kHz",
      "Hit = loudness rise well above usual",
      "BEAT lane: BeatClock (white) vs",
      "  Minim BeatDetect (grey)",
      "MV_BEAT=classic = old detector everywhere",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
