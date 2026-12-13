// BeatDebugScene - see what the beat detection hears, as plainly as possible.
//
// One white line on black (vector-ribbon look):
//   - right of the playhead, the line is flat and the beat clock's PREDICTED
//     beats ride in as gates;
//   - left of it, the line is the onset strength the clock listens to, with
//     a mark on every beat that fired (white = beat clock, grey = Minim's
//     old detector, fed the same audio, for comparison);
//   - a ball at the playhead hops once per beat and lands on it: nod with it.
//     Gate, landing and your nod should all line up.
//   - a faint second line along the bottom is the spectrum (bass at left).
//
// Not in the show rotation: open it from the scene picker (Demos) or with
// .devscene = BeatDebug.
class BeatDebugScene implements IScene {
  final float PAST_SECONDS = 2.5;
  final float PLAYHEAD_ACROSS = 0.3;   // playhead position, share of width
  final float RIBBON_DOWN = 0.55;      // ribbon height, share of height
  final float LAMP_FADE = 0.12;
  final int MAX_MARKS = 64;

  final color BACKGROUND = color(0);
  final color LINE = color(255);
  final color OLD_DETECTOR = color(120);
  final color FAINT = color(255, 70);
  final color LABEL = color(170);

  // Minim's old detector, fed the same audio, only for comparison here.
  BeatDetect classicDetector = new BeatDetect();
  float beatFlash = 0;
  int[] clockMarks = new int[MAX_MARKS];
  int[] classicMarks = new int[MAX_MARKS];
  int clockMarkCount = 0, classicMarkCount = 0;

  void onEnter() {
    classicDetector = new BeatDetect();
    clockMarkCount = 0;
    classicMarkCount = 0;
  }
  void onExit() {}
  void applyController(Controller c) {}
  void handleKey(char k) {}

  BeatClockDetect activeClock() {
    return (audio != null && audio.beat instanceof BeatClockDetect) ? (BeatClockDetect) audio.beat : null;
  }

  void drawScene(PGraphics pg) {
    int now = millis();
    BeatClockDetect clockDetect = activeClock();
    audio.detectBeatWith(classicDetector);
    if (clockDetect != null && clockDetect.isOnset()) { beatFlash = 1; clockMarkCount = addMark(clockMarks, clockMarkCount, now); }
    if (classicDetector.isOnset()) classicMarkCount = addMark(classicMarks, classicMarkCount, now);
    beatFlash = lerp(beatFlash, 0, LAMP_FADE);

    float ts = uiScale();
    float W = pg.width, H = pg.height;
    float ribbonY = H * RIBBON_DOWN;
    float playheadX = W * PLAYHEAD_ACROSS;
    float pixelsPerSecond = playheadX / PAST_SECONDS;
    pg.background(BACKGROUND);
    pg.blendMode(BLEND);

    drawPast(pg, clockDetect, playheadX, ribbonY, pixelsPerSecond, now, ts);
    drawFuture(pg, clockDetect, playheadX, ribbonY, W, pixelsPerSecond, ts);
    drawBall(pg, clockDetect, playheadX, ribbonY, ts);
    drawSpectrumLine(pg, W, H, ts);
    drawLabels(pg, clockDetect, W, H, ts);
  }

  int addMark(int[] marks, int count, int time) {
    if (count == marks.length) {
      System.arraycopy(marks, 1, marks, 0, marks.length - 1);
      count--;
    }
    marks[count] = time;
    return count + 1;
  }

  // Left of the playhead: the onset strength as the ribbon's shape, plus
  // marks where each detector fired.
  void drawPast(PGraphics pg, BeatClockDetect clockDetect, float playheadX, float ribbonY, float pixelsPerSecond, int now, float ts) {
    float wiggle = 90 * ts;
    pg.noFill();
    pg.stroke(LINE);
    pg.strokeWeight(1.5 * ts);
    BeatClock clock = clockDetect != null ? clockDetect.clock : null;
    if (clock != null && clock.blockSeconds > 0 && clock.historyCount > 1) {
      int blocks = min(clock.historyCount, (int) (PAST_SECONDS / clock.blockSeconds) + 1);
      double loudest = 1e-6;
      for (int age = 0; age < blocks; age++) loudest = Math.max(loudest, clock.onsetAgo(age));
      pg.beginShape();
      for (int age = 0; age < blocks; age++) {
        float x = playheadX - (float) (age * clock.blockSeconds) * pixelsPerSecond;
        pg.vertex(max(0, x), ribbonY - (float) (clock.onsetAgo(age) / loudest) * wiggle);
      }
      pg.endShape();
    } else {
      pg.line(0, ribbonY, playheadX, ribbonY);
    }
    // Beat clock: a tall mark above the line. Old detector: a short one below.
    drawMarks(pg, clockMarks, clockMarkCount, LINE, playheadX, ribbonY - wiggle - 20 * ts, 30 * ts, pixelsPerSecond, now, ts);
    drawMarks(pg, classicMarks, classicMarkCount, OLD_DETECTOR, playheadX, ribbonY + 14 * ts, 22 * ts, pixelsPerSecond, now, ts);
  }

  void drawMarks(PGraphics pg, int[] marks, int count, color c, float playheadX, float top, float length, float pixelsPerSecond, int now, float ts) {
    pg.stroke(c);
    pg.strokeWeight(2 * ts);
    for (int i = 0; i < count; i++) {
      float secondsAgo = (now - marks[i]) / 1000.0;
      if (secondsAgo > PAST_SECONDS) continue;
      float x = playheadX - secondsAgo * pixelsPerSecond;
      pg.line(x, top, x, top + length);
    }
  }

  // Right of the playhead: a flat line with the predicted beats riding in.
  void drawFuture(PGraphics pg, BeatClockDetect clockDetect, float playheadX, float ribbonY, float W, float pixelsPerSecond, float ts) {
    pg.stroke(LINE);
    pg.strokeWeight(1.5 * ts);
    pg.noFill();
    if (clockDetect == null || !clockDetect.hasTempo()) {
      pg.line(playheadX, ribbonY, W, ribbonY);
      return;
    }
    double period = clockDetect.clock.beatPeriodSeconds;
    float gateWidth = 16 * ts, gateHeight = 46 * ts;
    float x = playheadX;
    double untilBeat = clockDetect.secondsUntilNextBeat();
    while (true) {
      float gateX = playheadX + (float) untilBeat * pixelsPerSecond;
      if (gateX - gateWidth > W) break;
      // Flat line up to the gate, then a simple peaked gate on the line.
      pg.line(x, ribbonY, gateX - gateWidth, ribbonY);
      pg.beginShape();
      pg.vertex(gateX - gateWidth, ribbonY);
      pg.vertex(gateX - gateWidth * 0.5, ribbonY - gateHeight);
      pg.vertex(gateX, ribbonY - gateHeight * 0.55);
      pg.vertex(gateX + gateWidth * 0.5, ribbonY - gateHeight);
      pg.vertex(gateX + gateWidth, ribbonY);
      pg.endShape();
      x = gateX + gateWidth;
      untilBeat += period;
    }
    if (x < W) pg.line(x, ribbonY, W, ribbonY);
  }

  // Hops once per beat, landing on it; a ring flashes when a beat fires.
  void drawBall(PGraphics pg, BeatClockDetect clockDetect, float playheadX, float ribbonY, float ts) {
    float radius = 12 * ts, hopHeight = 80 * ts;
    float bounce = 0;
    if (clockDetect != null && clockDetect.hasTempo()) {
      double phase = clockDetect.beatPhase();          // 0 on the beat .. 1 just before the next
      bounce = (float) (4 * phase * (1 - phase));      // 0 at the beat, highest half way
    }
    float ballY = ribbonY - radius - bounce * hopHeight;
    pg.stroke(LINE);
    pg.strokeWeight(2 * ts);
    pg.noFill();
    pg.ellipse(playheadX, ballY, radius * 2, radius * 2);
    if (beatFlash > 0.02) {
      pg.stroke(255, 255 * beatFlash);
      float ring = radius * 2 + (1 - beatFlash) * 80 * ts;
      pg.ellipse(playheadX, ribbonY, ring, ring * 0.35);
    }
  }

  void drawSpectrumLine(PGraphics pg, float W, float H, float ts) {
    int bands = audio.fft.avgSize();
    if (bands <= 1) return;
    float base = H - 40 * ts, tallest = H * 0.16;
    float loudest = 1e-6;
    for (int i = 0; i < bands; i++) loudest = max(loudest, audio.fft.getAvg(i));
    pg.noFill();
    pg.stroke(FAINT);
    pg.strokeWeight(1 * ts);
    pg.beginShape();
    for (int i = 0; i < bands; i++) {
      pg.vertex(W * 0.05 + W * 0.9 * i / (bands - 1), base - audio.fft.getAvg(i) / loudest * tallest);
    }
    pg.endShape();
  }

  void drawLabels(PGraphics pg, BeatClockDetect clockDetect, float W, float H, float ts) {
    pg.fill(LABEL);
    pg.noStroke();
    pg.textAlign(LEFT, TOP);
    pg.textSize(15 * ts);
    String tempo;
    if (clockDetect == null) tempo = "beat clock off (MV_BEAT=classic)";
    else if (clockDetect.hasTempo()) tempo = nf((float) clockDetect.beatsPerMinute(), 0, 1) + " BPM";
    else tempo = "finding the tempo...";
    pg.text("beat debug   " + tempo + "   level " + nf(analyzer.master, 0, 3), 30 * ts, 30 * ts);
    pg.textSize(12 * ts);
    pg.text("gates: predicted beats   line: what the clock hears   marks above: beat clock   below: old detector   bottom: spectrum, bass left", 30 * ts, 54 * ts);
  }

  String[] getCodeLines() {
    return new String[] {
      "=== BEAT DEBUG ===",
      "",
      "BeatClock (BeatClock.pde):",
      "  kick-weighted spectral flux",
      "  -> tempo (comb autocorrelation)",
      "  -> phase -> fires on the predicted beat",
      "Old: Minim BeatDetect, any loudness jump",
      "",
      "MV_BEAT=classic switches the scenes",
      "back to the old detector.",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
