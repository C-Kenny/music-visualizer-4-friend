// BeatDebugScene - what the beat detection hears, one lane per instrument.
//
// Time scrolls right to left, "now" at the right edge, like a DAW.
//   BEAT lane  white bars = beat clock beats, grey = Minim's old detector
//              (fed the same audio, for comparison). Faint beat lines run
//              down through every lane.
//   Instrument lanes  exactly what scenes read from analyzer.kick, .bassLine,
//              .vocals, .snare, .hats (InstrumentLanes.pde): line = .level,
//              dot = .hit. Bottom bar: analyzer.beatPhase.
// Reading it: kick dots sitting on the beat lines = the beat is right.
//
// Not in the show rotation: press / (or .devscene = BeatDebug).
class BeatDebugScene implements IScene {
  final float TIMELINE_SECONDS = 4;
  final int TICKS_PER_SECOND = 60;     // history gets one slot per 60 Hz logic tick (newTick())
  final int HISTORY = (int) (TIMELINE_SECONDS * TICKS_PER_SECOND);

  final float LAMP_FADE = 0.15;

  final color BACKGROUND = color(0);
  final color TEXT = color(225);
  final color DIM = color(110);
  final color BEAT_LINE = color(255, 40);
  final color LANE_EDGE = color(35);

  color[]  laneColours = { color(255, 90, 90), color(255, 170, 60), color(120, 220, 120), color(90, 190, 255), color(200, 140, 255) };
  final int LANES = 5;   // analyzer.instruments.length

  // History rings, one slot per tick; index `head` is the newest.
  float[][] loudness = new float[LANES][HISTORY];
  boolean[][] hits = new boolean[LANES][HISTORY];
  boolean[] clockBeats = new boolean[HISTORY];
  boolean[] classicBeats = new boolean[HISTORY];
  int head = 0;

  float[] lamp = new float[LANES];
  float beatLamp = 0;

  BeatDetect classicDetector = new BeatDetect();

  void onEnter() {
    classicDetector = new BeatDetect();
    for (int lane = 0; lane < LANES; lane++) {
      java.util.Arrays.fill(loudness[lane], 0);
      java.util.Arrays.fill(hits[lane], false);
    }
    java.util.Arrays.fill(clockBeats, false);
    java.util.Arrays.fill(classicBeats, false);
  }
  void onExit() {}
  boolean rendersEveryFrame() { return true; }
  void applyController(Controller c) {}
  void handleKey(char k) {}

  BeatClockDetect activeClock() {
    return (audio != null && audio.beat instanceof BeatClockDetect) ? (BeatClockDetect) audio.beat : null;
  }

  void drawScene(PGraphics pg) {
    // Analysis and history follow the 60 Hz logic tick, so the timeline
    // still covers TIMELINE_SECONDS and each hit lands in exactly one slot.
    if (newTick()) analyse();
    fadeLamps();
    float ts = uiScale();
    float W = pg.width, H = pg.height;
    float pad = 24 * ts, labelWidth = 220 * ts, headerHeight = 100 * ts;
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

    for (int lane = 0; lane < LANES; lane++) {
      InstrumentLane instrument = analyzer.instruments[lane];
      loudness[lane][head] = instrument.level;
      hits[lane][head] = instrument.hit;
      if (instrument.hit) lamp[lane] = 1;
    }
  }

  // Lamps dim every drawn frame, at the same speed per second at any frame rate.
  void fadeLamps() {
    beatLamp = lerp(beatLamp, 0, ease(LAMP_FADE));
    for (int lane = 0; lane < LANES; lane++) lamp[lane] = lerp(lamp[lane], 0, ease(LAMP_FADE));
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
    drawShortcutStrip(pg, "KEYS", SHORTCUTS, pad, pad + 56 * ts, pg.width * 0.75 - pad, ts);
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
    // analyzer.beatPhase: fills toward the next beat, empties on it.
    float barWidth = 120 * ts, barHeight = 6 * ts, barX = pad, barY = top + h * 0.82;
    pg.noStroke();
    pg.fill(LANE_EDGE);
    pg.rect(barX, barY, barWidth, barHeight);
    pg.fill(255);
    pg.rect(barX, barY, barWidth * analyzer.beatPhase, barHeight);
  }

  void drawLane(PGraphics pg, int lane, float pad, float graphLeft, float graphRight, float top, float h, float ts) {
    color c = laneColours[lane];
    InstrumentLane instrument = analyzer.instruments[lane];
    drawLaneFrame(pg, pad, graphRight, top, h, instrument.name, instrument.rangeLabel(), c, lamp[lane], ts);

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
      "Lanes = analyzer.kick / .bassLine /",
      "  .vocals / .snare / .hats",
      "  .level 0..1, .hit, .sinceHit",
      "  (frequency ranges, InstrumentLanes.pde)",
      "Bar under BEAT = analyzer.beatPhase",
      "BEAT lane: BeatClock (white) vs",
      "  Minim BeatDetect (grey)",
      "MV_BEAT=classic = old detector everywhere",
    };
  }

  final String[][] SHORTCUTS = {
    { "~", "instrument lab (test sounds)" }, { "'", "audio source" }, { "\\", "tap tempo" }, { "|", "clear tap" },
    { "< >", "other scenes" }, { "LB RB", "other scenes (pad)" }, { "`", "how it works" }, { "?", "all keys" },
  };

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
