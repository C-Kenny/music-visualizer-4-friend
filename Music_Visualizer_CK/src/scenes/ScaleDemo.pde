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
class ScaleDemo {
  final InstrumentLabScene lab;

  final String[] SCALE_NAMES = { "major", "natural minor", "minor pentatonic", "chromatic" };
  final int[][] SCALES = {
    { 0, 2, 4, 5, 7, 9, 11 },
    { 0, 2, 3, 5, 7, 8, 10 },
    { 0, 3, 5, 7, 10 },
    { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 },
  };
  final int OCTAVES_WALKED = 2;
  // Interval names and the simple whole-number frequency ratio each one is
  // close to (what the interval figure draws), by semitones above the root.
  final String[] INTERVAL_NAMES = {
    "unison", "minor 2nd", "major 2nd", "minor 3rd", "major 3rd", "perfect 4th", "tritone",
    "perfect 5th", "minor 6th", "major 6th", "minor 7th", "major 7th",
  };
  // { upper, lower }: the interval's frequency ratio as whole numbers.
  final int[][] INTERVAL_RATIOS = {
    { 1, 1 }, { 16, 15 }, { 9, 8 }, { 6, 5 }, { 5, 4 }, { 4, 3 }, { 45, 32 },
    { 3, 2 }, { 8, 5 }, { 5, 3 }, { 9, 5 }, { 15, 8 },
  };
  final String[] NOTE_NAMES = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };

  // Melodic pads the demo can use (drums have no clear note).
  int[] instruments;
  int instrumentChoice = 0;

  final float START_NOTE_SECONDS = 1.6;
  final float SHORTEST_NOTE_SECONDS = 0.4, LONGEST_NOTE_SECONDS = 4.0;
  final float NOTE_SECONDS_STEP = 0.2;
  final float HISTORY_SECONDS = 16;
  final int HISTORY_TICKS = round(HISTORY_SECONDS * 60);   // one entry per 60 Hz logic tick
  final int INTERVAL_FIGURE_POINTS = 2400;      // enough for the busiest figure (45:32) to stay smooth
  final float INTERVAL_FIGURE_SPIN = 0.5;       // how fast the figure turns, radians per second
  final float CENTS_PER_SEMITONE = 100;
  final int BUTTONS = 6;
  final int EXIT = 0, PAUSE = 1, SLOWER = 2, FASTER = 3, NEXT_SCALE = 4, NEXT_INSTRUMENT = 5;
  final float TRIGGER_PRESSED = 0.5;

  int scale = 0;
  float noteSeconds = START_NOTE_SECONDS;
  boolean paused = false;
  int position = 0;              // index into the up-and-down walk
  int nextNoteMillis = 0;
  int playedMidi = -1;           // note being played now
  int rootMidi = 48;             // the scale's first note (C3)
  float[] heardHistory = new float[HISTORY_TICKS];
  float[] playedHistory = new float[HISTORY_TICKS];
  int historyHead = 0;
  float[][] buttonRect = new float[BUTTONS][4];
  boolean leftTriggerWasDown = false, rightTriggerWasDown = false;

  // Every note of the walk, synthesised at its exact pitch on a background
  // thread when the demo opens (a few hundred ms), one sampler per note.
  // Until they are ready the lab's sped-up sample plays instead.
  volatile float[][] notesMade = null;
  ddf.minim.ugens.Sampler[] noteVoices = null;
  ddf.minim.ugens.Sampler ringingVoice = null;
  int buildNumber = 0;

  ScaleDemo(InstrumentLabScene lab) {
    this.lab = lab;
    instruments = new int[] { lab.PIANO, lab.GUITAR, lab.VIOLIN, lab.FLUTE, lab.SYNTH, lab.VOCAL, lab.BASS };
    java.util.Arrays.fill(heardHistory, Float.NaN);
    java.util.Arrays.fill(playedHistory, Float.NaN);
  }

  int instrument() { return instruments[instrumentChoice]; }

  void start() {
    position = 0;
    paused = false;
    chooseRoot();
    buildNotes();
    nextNoteMillis = millis();
    lab.selected = instrument();
  }

  void buildNotes() {
    release();
    final int build = ++buildNumber;
    final int forInstrument = instrument(), fromNote = rootMidi;
    final int noteCount = 12 * OCTAVES_WALKED + 1;
    Thread maker = new Thread(new Runnable() {
      public void run() {
        float[][] made = new float[noteCount][];
        for (int i = 0; i < noteCount; i++) made[i] = lab.makeNote(forInstrument, (float) (440 * Math.pow(2, (fromNote + i - 69) / 12.0)));
        if (build == buildNumber) notesMade = made;
      }
    }, "ScaleDemoNotes");
    maker.setDaemon(true);
    maker.start();
  }

  // Unhook this demo's samplers from the lab's output.
  void release() {
    if (noteVoices != null && lab.soundBus != null) for (ddf.minim.ugens.Sampler v : noteVoices) v.unpatch(lab.soundBus);
    noteVoices = null;
    notesMade = null;
    ringingVoice = null;
  }

  // On the drawing thread: turn the finished notes into samplers.
  void hookUpNotes() {
    float[][] made = notesMade;
    if (noteVoices != null || made == null || lab.soundBus == null) return;
    noteVoices = new ddf.minim.ugens.Sampler[made.length];
    for (int i = 0; i < made.length; i++) {
      MultiChannelBuffer buffer = new MultiChannelBuffer(made[i].length, 1);
      buffer.setChannel(0, made[i]);
      noteVoices[i] = new ddf.minim.ugens.Sampler(buffer, lab.SAMPLE_RATE, 1);
      noteVoices[i].patch(lab.soundBus);
    }
  }

  // Root = the C at or below the instrument's own note, one octave lower for
  // high instruments, so the two octaves walked sit where the instrument
  // sounds natural.
  void chooseRoot() {
    float baseHz = lab.SOUND_BASE_HZ[instrument()][lab.sound[instrument()]];
    int baseMidi = round(69 + 12 * log(baseHz / 440) / log(2));
    int cBelow = baseMidi - ((baseMidi % 12) + 12) % 12;
    rootMidi = cBelow >= 72 ? cBelow - 12 : cBelow;
  }

  // The walk: every scale note up OCTAVES_WALKED octaves, the top note, then
  // back down (without repeating the top or the bottom).
  int[] walk() {
    int[] notes = SCALES[scale];
    int upCount = notes.length * OCTAVES_WALKED + 1;
    int[] up = new int[upCount];
    for (int i = 0; i < upCount - 1; i++) up[i] = notes[i % notes.length] + 12 * (i / notes.length);
    up[upCount - 1] = 12 * OCTAVES_WALKED;
    int[] path = new int[upCount * 2 - 2];
    for (int i = 0; i < upCount; i++) path[i] = up[i];
    for (int i = 1; i < upCount - 1; i++) path[upCount - 1 + i] = up[upCount - 1 - i];
    return path;
  }

  boolean goingUp() {
    int[] path = walk();
    int current = (position - 1 + path.length) % path.length;
    return current < path.length / 2 + 1;
  }

  void tick() {
    hookUpNotes();
    if (!paused && millis() >= nextNoteMillis) {
      int[] path = walk();
      playedMidi = rootMidi + path[position % path.length];
      // Damp the previous note, like lifting a finger off a piano key: two
      // notes ringing at once would blur what the pitch tracker hears.
      if (ringingVoice != null) ringingVoice.stop();
      ringingVoice = null;
      int offset = playedMidi - rootMidi;
      if (noteVoices != null && offset >= 0 && offset < noteVoices.length) {
        ringingVoice = noteVoices[offset];
        ringingVoice.trigger();
        lab.padGlow[instrument()] = 1;
        position = (position + 1) % path.length;
        nextNoteMillis = millis() + round(noteSeconds * 1000);
      } else {
      float baseHz = lab.SOUND_BASE_HZ[instrument()][lab.sound[instrument()]];
      float stepFromSample = 12 * log((float) (440 * Math.pow(2, (playedMidi - 69) / 12.0)) / baseHz) / log(2);
      // play() adds the pad's own note shift; take it back out.
      lab.play(instrument(), round(stepFromSample) - lab.pitchStep[instrument()]);
      position = (position + 1) % path.length;
      nextNoteMillis = millis() + round(noteSeconds * 1000);
      }
    }
    // History gets one entry per 60 Hz logic tick (not per drawn frame), so
    // the staircase still covers HISTORY_SECONDS at any frame rate.
    if (!newTick()) return;
    PitchTracker pitch = analyzer.pitch;
    heardHistory[historyHead] = pitch.hasNote ? (float) pitch.midiNote : Float.NaN;
    playedHistory[historyHead] = paused ? Float.NaN : playedMidi;
    historyHead = (historyHead + 1) % HISTORY_TICKS;
  }

  // ── Input ──

  void handleKey(char k) {
    if (k == ' ') press(PAUSE);
    if (k == '[') press(SLOWER);
    if (k == ']') press(FASTER);
    if (k == 'm' || k == 'M') press(NEXT_SCALE);
    if (k == '.') press(NEXT_INSTRUMENT);
    if (k == ',') { instrumentChoice = (instrumentChoice + instruments.length - 1) % instruments.length; start(); }
  }

  void applyController(Controller c) {
    if (c.aJustPressed) press(PAUSE);
    if (c.bJustPressed) press(NEXT_SCALE);
    if (c.dpadRightJustPressed) press(NEXT_INSTRUMENT);
    if (c.dpadLeftJustPressed) handleKey(',');
    boolean leftDown = c.lt > TRIGGER_PRESSED, rightDown = c.rt > TRIGGER_PRESSED;
    if (leftDown && !leftTriggerWasDown) press(SLOWER);
    if (rightDown && !rightTriggerWasDown) press(FASTER);
    leftTriggerWasDown = leftDown;
    rightTriggerWasDown = rightDown;
  }

  boolean click(float x, float y) {
    for (int b = 0; b < BUTTONS; b++) {
      if (lab.inside(buttonRect[b], x, y)) { press(b); return true; }
    }
    return false;
  }

  void press(int button) {
    if (button == EXIT) lab.toggleScaleDemo();
    if (button == PAUSE) {
      paused = !paused;
      nextNoteMillis = millis();
      if (paused && ringingVoice != null) ringingVoice.stop();
    }
    if (button == SLOWER) noteSeconds = min(LONGEST_NOTE_SECONDS, noteSeconds + NOTE_SECONDS_STEP);
    if (button == FASTER) noteSeconds = max(SHORTEST_NOTE_SECONDS, noteSeconds - NOTE_SECONDS_STEP);
    if (button == NEXT_SCALE) { scale = (scale + 1) % SCALES.length; position = 0; }
    if (button == NEXT_INSTRUMENT) { instrumentChoice = (instrumentChoice + 1) % instruments.length; start(); }
  }

  // ── Drawing ──

  // One colour per note name, round the colour wheel (C red, then on).
  color noteColour(float midi) {
    float noteName = ((midi % 12) + 12) % 12;
    return java.awt.Color.HSBtoRGB(noteName / 12f, 0.6f, 1f) | 0xFF000000;
  }

  String noteName(int midi) {
    return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floorDiv(midi, 12) - 1);
  }

  void draw(PGraphics pg, float ts) {
    tick();
    float W = pg.width, H = pg.height, margin = 32 * ts, gap = 16 * ts;
    pg.background(0);
    pg.blendMode(BLEND);
    PitchTracker pitch = analyzer.pitch;

    // Header.
    pg.noStroke();
    pg.textAlign(LEFT, TOP);
    pg.fill(225);
    pg.textSize(26 * ts);
    pg.text("Scale walk: " + noteName(rootMidi).replaceAll("-?\\d", "") + " " + SCALE_NAMES[scale] + " on " + lab.PAD_NAMES[instrument()].toLowerCase(), margin, margin);
    pg.fill(130);
    pg.textSize(14 * ts);
    pg.text("One note every " + nf(noteSeconds, 0, 1) + " s, " + (goingUp() ? "going up" : "coming down") + (paused ? "  (paused)" : "")
      + ".  Everything below is what the visualizer HEARS, not the score.", margin, margin + 36 * ts);

    float topRowsWidth = W * 0.75 - margin;
    float buttonY = margin + 64 * ts, buttonHeight = 46 * ts;
    drawButtons(pg, margin, buttonY, topRowsWidth, buttonHeight, ts);

    // Played vs heard readout.
    float readoutY = buttonY + buttonHeight + gap;
    pg.textAlign(LEFT, TOP);
    pg.textSize(20 * ts);
    pg.fill(playedMidi >= 0 ? noteColour(playedMidi) : color(150));
    String played = playedMidi >= 0 ? noteName(playedMidi) + "  " + nf((float) (440 * Math.pow(2, (playedMidi - 69) / 12.0)), 0, 1) + " Hz" : "-";
    pg.text("PLAYED  " + played, margin, readoutY);
    String heard;
    if (pitch.hasNote) {
      int nearest = round((float) pitch.midiNote);
      int cents = round((float) (pitch.midiNote - nearest) * CENTS_PER_SEMITONE);
      heard = noteName(nearest) + "  " + nf((float) pitch.hz, 0, 1) + " Hz  " + (cents >= 0 ? "+" : "") + cents + " cents   (sure: " + round((float) pitch.confidence * 100) + "%)";
      pg.fill(noteColour(nearest));
    } else {
      heard = "no clear note";
      pg.fill(150);
    }
    pg.text("HEARD   " + heard, margin + topRowsWidth * 0.33, readoutY);

    // Keyboard.
    float keyboardY = readoutY + 34 * ts, keyboardHeight = H * 0.13;
    drawKeyboard(pg, margin, keyboardY, W - 2 * margin, keyboardHeight, ts);

    // Middle row: staircase | interval figure | chroma wheel.
    float middleY = keyboardY + keyboardHeight + gap * 1.5;
    float middleHeight = H * 0.30;
    float staircaseWidth = (W - 2 * margin) * 0.5;
    float figureWidth = (W - 2 * margin - staircaseWidth - 2 * gap) / 2;
    drawStaircase(pg, margin, middleY, staircaseWidth, middleHeight, ts);
    drawIntervalFigure(pg, margin + staircaseWidth + gap, middleY, figureWidth, middleHeight, ts);
    drawChromaWheel(pg, margin + staircaseWidth + figureWidth + 2 * gap, middleY, figureWidth, middleHeight, ts);

    // Bottom row: the five lane shapes, as in the lab.
    float lanesY = middleY + middleHeight + gap;
    float shapeWidth = (W - 2 * margin - (lab.LANES - 1) * gap) / lab.LANES;
    for (int lane = 0; lane < lab.LANES; lane++) {
      lab.drawLaneShapeBox(pg, lane, margin + lane * (shapeWidth + gap), lanesY, shapeWidth, H - margin - lanesY, ts);
    }
  }

  void drawButtons(PGraphics pg, float x, float y, float totalWidth, float h, float ts) {
    String[] labels = {
      "< Back to the lab", paused ? "Play" : "Pause", "Slower", "Faster",
      "Scale: " + SCALE_NAMES[scale], "Instrument: " + lab.PAD_NAMES[instrument()],
    };
    String[] keys = { "key d   pad Back", "key SPACE   pad A", "key [   pad LT", "key ]   pad RT", "key m   pad B", "keys , .   pad D-pad" };
    float gap = 10 * ts;
    float w = (totalWidth - (BUTTONS - 1) * gap) / BUTTONS;
    for (int b = 0; b < BUTTONS; b++) {
      float bx = x + b * (w + gap);
      buttonRect[b] = new float[] { bx, y, w, h };
      boolean lit = b == PAUSE && paused;
      pg.stroke(lit ? color(120, 220, 120) : color(110));
      pg.strokeWeight(1.5 * ts);
      pg.fill(lit ? color(30, 70, 30) : color(28));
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
  int lowestKey() { return rootMidi - 5; }
  int highestKey() { return rootMidi + 12 * OCTAVES_WALKED + 5; }

  boolean isBlackKey(int midi) {
    int n = ((midi % 12) + 12) % 12;
    return n == 1 || n == 3 || n == 6 || n == 8 || n == 10;
  }

  // Horizontal centre of a key; fractional notes fall between neighbours.
  float keyCentre(float midi, float x, float w) {
    int whiteKeys = 0;
    for (int m = lowestKey(); m <= highestKey(); m++) if (!isBlackKey(m)) whiteKeys++;
    float whiteWidth = w / whiteKeys;
    int whole = floor(midi);
    float share = midi - whole;
    return lerp(wholeKeyCentre(whole, x, whiteWidth), wholeKeyCentre(whole + 1, x, whiteWidth), share);
  }

  float wholeKeyCentre(int midi, float x, float whiteWidth) {
    int whitesBefore = 0;
    for (int m = lowestKey(); m < midi; m++) if (!isBlackKey(m)) whitesBefore++;
    return isBlackKey(midi) ? x + whitesBefore * whiteWidth : x + (whitesBefore + 0.5) * whiteWidth;
  }

  void drawKeyboard(PGraphics pg, float x, float y, float w, float h, float ts) {
    int whiteKeys = 0;
    for (int m = lowestKey(); m <= highestKey(); m++) if (!isBlackKey(m)) whiteKeys++;
    float whiteWidth = w / whiteKeys, blackWidth = whiteWidth * 0.6, blackHeight = h * 0.62;
    float markerSpace = 16 * ts;
    float keysY = y + markerSpace;
    float keysHeight = h - markerSpace;
    boolean[] inScale = new boolean[12];
    for (int n : SCALES[scale]) inScale[((rootMidi + n) % 12 + 12) % 12] = true;

    pg.strokeWeight(1 * ts);
    int whiteIndex = 0;
    for (int m = lowestKey(); m <= highestKey(); m++) {
      if (isBlackKey(m)) continue;
      float kx = x + whiteIndex * whiteWidth;
      pg.stroke(60);
      pg.fill(m == playedMidi ? noteColour(m) : (inScale[m % 12] ? color(235) : color(150)));
      pg.rect(kx, keysY, whiteWidth, keysHeight, 0, 0, 4 * ts, 4 * ts);
      if (m % 12 == 0) {
        pg.noStroke();
        pg.fill(60);
        pg.textAlign(CENTER, BOTTOM);
        pg.textSize(11 * ts);
        pg.text(noteName(m), kx + whiteWidth / 2, keysY + keysHeight - 4 * ts);
      }
      whiteIndex++;
    }
    for (int m = lowestKey(); m <= highestKey(); m++) {
      if (!isBlackKey(m)) continue;
      float cx = wholeKeyCentre(m, x, whiteWidth);
      pg.stroke(20);
      pg.fill(m == playedMidi ? noteColour(m) : (inScale[m % 12] ? color(70) : color(25)));
      pg.rect(cx - blackWidth / 2, keysY, blackWidth, keysHeight * 0.62, 0, 0, 3 * ts, 3 * ts);
    }

    // Heard pitch: a triangle above the keys, at the exact (fractional) note.
    PitchTracker pitch = analyzer.pitch;
    if (pitch.hasNote && pitch.midiNote >= lowestKey() - 0.5 && pitch.midiNote <= highestKey() + 0.5) {
      float mx = keyCentre((float) pitch.midiNote, x, w);
      pg.noStroke();
      pg.fill(noteColour((float) pitch.midiNote));
      pg.triangle(mx - 8 * ts, y, mx + 8 * ts, y, mx, y + markerSpace - 2 * ts);
    }
  }

  void drawPanelFrame(PGraphics pg, float x, float y, float w, float h, String title, float ts) {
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

  void drawStaircase(PGraphics pg, float x, float y, float w, float h, float ts) {
    drawPanelFrame(pg, x, y, w, h, "Heard pitch, last " + round(HISTORY_SECONDS) + " s   (thin line = what was played)", ts);
    float top = y + 32 * ts, bottom = y + h - 12 * ts, left = x + 46 * ts, right = x + w - 12 * ts;
    float lowNote = rootMidi - 2, highNote = rootMidi + 12 * OCTAVES_WALKED + 2;

    // A grid line and label for every scale note.
    pg.textAlign(RIGHT, CENTER);
    float labelSize = 11 * ts;
    pg.textSize(labelSize);
    float lastLabelY = Float.MAX_VALUE;
    for (int octave = 0; octave <= OCTAVES_WALKED; octave++) {
      for (int n : SCALES[scale]) {
        int midi = rootMidi + 12 * octave + n;
        if (midi > rootMidi + 12 * OCTAVES_WALKED) continue;
        float ly = map(midi, lowNote, highNote, bottom, top);
        pg.stroke(n == 0 ? 70 : 38);
        pg.strokeWeight(1 * ts);
        pg.line(left, ly, right, ly);
        // Semitone neighbours (E-F, B-C) sit too close for two labels.
        float nextRootY = map(rootMidi + 12 * (octave + 1), lowNote, highNote, bottom, top);
        boolean crowdsNextRoot = n != 0 && octave < OCTAVES_WALKED && ly - nextRootY < labelSize;
        if (n != 0 && (lastLabelY - ly < labelSize || crowdsNextRoot)) continue;
        pg.noStroke();
        pg.fill(n == 0 ? 190 : 110);
        pg.text(noteName(midi), left - 6 * ts, ly);
        lastLabelY = ly;
      }
    }

    // Played (thin, grey) then heard (thick, note-coloured).
    pg.noFill();
    pg.strokeWeight(1 * ts);
    pg.stroke(110);
    drawHistoryLine(pg, playedHistory, left, right, top, bottom, lowNote, highNote, false);
    pg.strokeWeight(3.5 * ts);
    drawHistoryLine(pg, heardHistory, left, right, top, bottom, lowNote, highNote, true);
  }

  void drawHistoryLine(PGraphics pg, float[] history, float left, float right, float top, float bottom, float lowNote, float highNote, boolean coloured) {
    float previousX = 0, previousY = 0;
    boolean hasPrevious = false;
    for (int i = 0; i < HISTORY_TICKS; i++) {
      float midi = history[(historyHead + i) % HISTORY_TICKS];
      if (Float.isNaN(midi) || midi < lowNote || midi > highNote) { hasPrevious = false; continue; }
      float px = map(i, 0, HISTORY_TICKS - 1, left, right);
      float py = map(midi, lowNote, highNote, bottom, top);
      if (hasPrevious) {
        if (coloured) pg.stroke(noteColour(round(midi)));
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
  void drawIntervalFigure(PGraphics pg, float x, float y, float w, float h, float ts) {
    PitchTracker pitch = analyzer.pitch;
    if (!pitch.hasNote) {
      drawPanelFrame(pg, x, y, w, h, "Interval from " + noteName(rootMidi), ts);
      return;
    }
    float heardMidi = (float) pitch.midiNote;
    int semitones = round(heardMidi - rootMidi);
    int within = ((semitones % 12) + 12) % 12;
    int octaves = Math.floorDiv(semitones, 12);
    int upper = INTERVAL_RATIOS[within][0], lower = INTERVAL_RATIOS[within][1];
    String name;
    if (within == 0 && octaves > 0) {
      // Whole octaves: draw them as 2:1 (more would be the same curve, busier).
      upper = 2;
      lower = 1;
      name = octaves == 1 ? "octave" : octaves + " octaves";
    } else {
      name = INTERVAL_NAMES[within] + (octaves > 0 ? " + " + octaves + " oct" : "");
    }
    String ratioLabel = (within == 0 && octaves > 0) ? (1 << octaves) + ":1" : upper + ":" + lower;
    drawPanelFrame(pg, x, y, w, h, "Interval from " + noteName(rootMidi) + ": " + name + "  (" + ratioLabel + ")", ts);

    float cx = x + w / 2, cy = y + h / 2 + 12 * ts, reach = min(w, h - 40 * ts) * 0.42;
    float spin = millis() / 1000.0 * INTERVAL_FIGURE_SPIN;
    pg.noFill();
    pg.stroke(noteColour(heardMidi));
    pg.strokeWeight(2 * ts);
    pg.beginShape();
    for (int i = 0; i <= INTERVAL_FIGURE_POINTS; i++) {
      float turn = TWO_PI * i / INTERVAL_FIGURE_POINTS;
      pg.vertex(cx + reach * sin(lower * turn), cy + reach * sin(upper * turn + spin));
    }
    pg.endShape();
  }

  void drawChromaWheel(PGraphics pg, float x, float y, float w, float h, float ts) {
    drawPanelFrame(pg, x, y, w, h, "Note colours heard (chroma)", ts);
    PitchTracker pitch = analyzer.pitch;
    float cx = x + w / 2, cy = y + h / 2 + 12 * ts, reach = min(w, h - 40 * ts) * 0.36;
    float hub = reach * 0.18;
    pg.textAlign(CENTER, CENTER);
    pg.textSize(12 * ts);
    for (int n = 0; n < 12; n++) {
      float angle = TWO_PI * n / 12 - HALF_PI;
      float strength = constrain(pitch.chroma[n], 0, 1);
      float tip = hub + (reach - hub) * strength;
      color c = noteColour(n);
      pg.stroke(red(c), green(c), blue(c), 60 + 195 * strength);
      pg.strokeWeight((4 + 10 * strength) * ts);
      pg.line(cx + cos(angle) * hub, cy + sin(angle) * hub, cx + cos(angle) * tip, cy + sin(angle) * tip);
      pg.noStroke();
      pg.fill(strength > 0.5 ? c : color(120));
      pg.text(NOTE_NAMES[n], cx + cos(angle) * (reach + 16 * ts), cy + sin(angle) * (reach + 16 * ts));
    }
  }

  ControllerLayout[] controllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("Back", "Back to the lab"),
      new ControllerLayout("A", "Pause / play"),
      new ControllerLayout("B", "Next scale"),
      new ControllerLayout("D-pad left/right", "Instrument"),
      new ControllerLayout("LT / RT", "Slower / faster"),
    };
  }
}
