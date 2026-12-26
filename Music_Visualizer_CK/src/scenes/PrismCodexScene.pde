// Prism Codex scene - audio-reactive lattice intended to feel pleasing to both
// humans and machines. Switch to it with the '7' key.

class PrismCodexScene implements IScene {
  float spin = 0.0;
  float beatGlow = 0.0;
  float beatFlash = 0.0;       // sharp fast-decay flash for beams + center
  float bassPulse = 0.0;       // smoothed bass for radius breathing
  float spinKick = 0.0;        // brief spin boost on beat
  float ringDirSign = 1.0;     // flips on hard beats for direction reversal
  float hueShift = 0.0;        // walks over time + on high energy
  float triggerHue = 0.0;      // LT contribution
  float triggerDensity = 0.0;  // RT contribution → cross-link beams
  float burstPhase = 0.0;      // radial burst expansion (0..1)
  int beatCounter = 0;
  float latticeDrift = 0.0;
  float spinSpeed   = 0.0025; // controllable (default matches original)
  float driftSpeed  = 0.35;   // controllable latticeDrift increment

  // Pre-allocated node buffers - reused every frame to avoid per-frame array allocation
  float[][] nodeX = { new float[6], new float[10], new float[14] };
  float[][] nodeY = { new float[6], new float[10], new float[14] };

  // ── Letters (asked 2026-12-19: the lattice was hard to read). Every
  // LETTER_EVERY_BEATS beats all 30 nodes glide off their rings into one
  // letter, hold it for LETTER_HOLD_BEATS, then glide back into orbit. While a
  // letter shows, the ring beams fade and beams trace the letter's strokes.
  // X advances the figure. Y spells the current title.
  // Two looks take turns, letter by letter: all 30 nodes make a big letter,
  // or (the user's picture) the outer ring keeps orbiting and frames a letter
  // made by the 16 inner nodes, sized so its corners stay inside the circle.
  static final int   LETTER_EVERY_BEATS = 16;
  static final int   LETTER_HOLD_BEATS  = 8;
  static final float LETTER_GLIDE       = 0.06;   // ease() rate in and out
  static final float LETTER_HEIGHT      = 0.62;   // of the smaller screen side

  static final int   NODE_TOTAL = 6 + 10 + 14;
  static final int   INNER_NODES = 6 + 10;
  // Letter height = this x the outer ring radius: its corners (half-diagonal
  // 0.6 x height for a 4:6 letter) then sit at about 0.8 of the radius.
  static final float FRAMED_LETTER_TO_RADIUS = 1.3;
  boolean letterFramed = false;    // this letter: inside the outer ring (else all nodes);
                                   // flips before each letter, so the framed look comes first
  int   letterPointCount = NODE_TOTAL;
  float outerRadius = 0;
  // Strokes on a 4 wide x 6 tall grid, y down; "|" starts a new stroke.
  final String[] LETTER_STROKES = {
    "0,6 2,0 4,6|1,3 3,3",                                   // A
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3|3,3 4,4 4,5 3,6 0,6",       // B
    "4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5",                       // C
    "0,0 0,6 3,6 4,5 4,1 3,0 0,0",                           // D
    "4,0 0,0 0,6 4,6|0,3 3,3",                               // E
    "4,0 0,0 0,6|0,3 3,3",                                   // F
    "4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3 2,3",               // G
    "0,0 0,6|4,0 4,6|0,3 4,3",                               // H
    "1,0 3,0|2,0 2,6|1,6 3,6",                               // I
    "1,0 4,0|3,0 3,5 2,6 1,6 0,5",                           // J
    "0,0 0,6|4,0 0,4|1,3 4,6",                               // K
    "0,0 0,6 4,6",                                           // L
    "0,6 0,0 2,3 4,0 4,6",                                   // M
    "0,6 0,0 4,6 4,0",                                       // N
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0",                   // O
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3",                           // P
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2,4 4,6",           // Q
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6",                   // R
    "4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5",       // S
    "0,0 4,0|2,0 2,6",                                       // T
    "0,0 0,5 1,6 3,6 4,5 4,0",                               // U
    "0,0 2,6 4,0",                                           // V
    "0,0 1,6 2,3 3,6 4,0",                                   // W
    "0,0 4,6|4,0 0,6",                                       // X
    "0,0 2,3 4,0|2,3 2,6",                                   // Y
    "0,0 4,0 0,6 4,6"                                        // Z
  };
  // Shapes (asked 2026-12-19, with constellations): strokes like the letters,
  // any grid; fitted into the same 4:6 box so they frame the same way.
  final String[] SHAPE_NAMES = { "Heart", "Star", "Infinity", "Note", "Lightning", "Star of David", "Pi", "Sine", "Spiral" };
  final String[] SHAPE_STROKES = {
    "3,6 0.6,3.4 0,2 0.3,0.8 1.2,0.1 2.2,0.2 3,1.2 3.8,0.2 4.8,0.1 5.7,0.8 6,2 5.4,3.4 3,6",
    "3,0 4.88,5.79 -0.04,2.21 6.04,2.21 1.12,5.79 3,0",
    "6,3 5.70,4.25 4.87,4.56 3.67,3.69 2.33,2.31 1.13,1.44 0.30,1.75 0,3 0.30,4.25 1.13,4.56 2.33,3.69 3.67,2.31 4.87,1.44 5.70,1.75 6,3",
    "1.8,6 0.6,6 0,5.3 0.4,4.6 1.6,4.6 2.2,5.3 1.8,6|2.2,5.3 2.2,0 4,1.4 4,2.6",
    "3.6,0 1,3.4 2.6,3.4 1.6,6 5,2.3 3.3,2.3 4.6,0 3.6,0",
    "3,0 5.60,4.50 0.40,4.50 3,0|3,6 0.40,1.50 5.60,1.50 3,6",
    "0,2 0.6,1 5,1|1.6,1 1.6,4.2 1,5|3.7,1 3.7,4.4 4.3,5 5,4.4",
    "0,2 0.5,1 1,0.3 1.5,0 2,0.3 2.5,1 3,2 3.5,3 4,3.7 4.5,4 5,3.7 5.5,3 6,2",
    "3,3 3.5,3 3.5,2.5 2.5,2.5 2.5,3.5 4,3.5 4,2 2,2 2,4 4.5,4 4.5,1.5 1.5,1.5 1.5,4.5 5,4.5"
  };
  // Constellations: real stars (right ascension in hours, declination in
  // degrees) projected flat as seen in the sky (east on the left, north up);
  // lines are the usual stick figures, as pairs of star numbers. Only the
  // stars take nodes; spare nodes stay in orbit as extra stars.
  final String[] CONSTELLATION_NAMES = { "Big Dipper", "Orion", "Cassiopeia", "Southern Cross", "Cygnus", "Leo", "Lyra", "Delphinus" };
  final float[][] CONSTELLATION_STARS = {
    { 11.06,61.75, 11.03,56.38, 11.90,53.69, 12.26,57.03, 12.90,55.96, 13.40,54.93, 13.79,49.31 },
    { 5.92,7.41, 5.42,6.35, 5.59,9.93, 5.68,-1.94, 5.60,-1.20, 5.53,-0.30, 5.80,-9.67, 5.24,-8.20 },
    { 0.15,59.15, 0.68,56.54, 0.95,60.72, 1.43,60.24, 1.91,63.67 },
    { 12.44,-63.10, 12.80,-59.69, 12.52,-57.11, 12.25,-58.75, 12.36,-60.40 },
    { 20.69,45.28, 20.37,40.26, 20.77,33.97, 19.75,45.13, 19.51,27.96 },
    { 10.14,11.97, 10.12,16.76, 10.33,19.84, 10.28,23.42, 9.88,26.01, 9.76,23.77, 11.24,20.52, 11.82,14.57, 11.24,15.43 },
    { 18.62,38.78, 18.75,37.61, 18.83,33.36, 18.98,32.69, 18.91,36.90 },
    { 20.55,11.30, 20.63,14.60, 20.66,15.91, 20.78,16.12, 20.72,15.07 }
  };
  final int[][] CONSTELLATION_LINES = {
    { 0,1, 1,2, 2,3, 3,0, 3,4, 4,5, 5,6 },                 // bowl, then the handle
    { 2,0, 2,1, 0,3, 1,5, 5,4, 4,3, 3,6, 5,7 },            // head, shoulders, belt, legs
    { 0,1, 1,2, 2,3, 3,4 },                                // the W
    { 2,0, 1,3 },                                          // the cross
    { 0,1, 1,4, 3,1, 1,2 },                                // the Northern Cross
    { 0,1, 1,2, 2,3, 3,4, 4,5, 2,6, 6,7, 7,8, 8,0, 6,8 },  // sickle and body
    { 0,1, 1,2, 2,3, 3,4, 4,1 },
    { 0,1, 1,2, 2,3, 3,4, 4,1 }
  };
  static final int FIGURE_LETTER = 0, FIGURE_CONSTELLATION = 1, FIGURE_SHAPE = 2, FIGURE_KINDS = 3;
  int   figureKind = FIGURE_SHAPE;   // advances before each figure: letters come first
  String figureName = "";
  // Lines between figure points (pairs of point numbers).
  final int[] edgeFrom = new int[NODE_TOTAL * 2], edgeTo = new int[NODE_TOTAL * 2];
  int edgeCount = 0;

  int   letterIndex = -1;          // which letter shows (or last showed)
  boolean letterWanted = false;    // true while the letter should be on screen
  int   letterBeatsLeft = 0;       // hold countdown, in beats
  int   beatsSinceLetter = 0;
  float letterAmount = 0;          // 0 = orbit, 1 = letter
  final float[] letterX = new float[NODE_TOTAL], letterY = new float[NODE_TOTAL];  // -0.5..0.5 of height
  final int[] nodeForPoint = new int[NODE_TOTAL];   // letter point -> node (ring-major index)
  // Where each node sits in the letter, eased toward its target, so a new
  // letter (spelling) glides from the last one instead of jumping.
  final float[] nodeLetterX = new float[NODE_TOTAL], nodeLetterY = new float[NODE_TOTAL];
  static final float LETTER_TO_LETTER_GLIDE = 0.12;

  // Easter egg: once per song the next letter slot spells the song title,
  // SPELL_BEATS_PER_LETTER beats a letter, inside the ring. Y spells it now.
  static final int SPELL_BEATS_PER_LETTER = 2;
  static final int SPELL_MOST_LETTERS = 24;
  String spelling = "";             // letters left to show (A-Z and spaces)
  String spelledWord = "";          // the whole word, for the HUD
  String lastSpelledSong = "";
  float nextFallbackBeat, missingTitleUntil;

  final ShaderCanvas stage = new ShaderCanvas();
  PShader light;
  PImage glow;
  float kickLight, edgeLight, dustLight, warmth, rotation, travel, arrival, signal;

  // A single reusable falloff texture keeps bloom independent of node size.
  void prepareLight() {
    if (light == null) light = loadShader("shaders/prism_codex.glsl");
    if (glow != null) return;
    glow = createImage(96, 96, ARGB);
    glow.loadPixels();
    for (int y = 0; y < 96; y++) for (int x = 0; x < 96; x++) {
      float d = sq((x - 47.5) / 48) + sq((y - 47.5) / 48);
      int alpha = round(255 * (0.65 * exp(-16*d) + 0.35 * exp(-5*d)));
      glow.pixels[y*96+x] = (alpha << 24) | 0xffffff;
    }
    glow.updatePixels();
  }

  void flare(PGraphics pg, float x, float y, float side, float hue, float strength) {
    pg.tint(110 + hue * 100, 195 + hue * 30, 255, strength);
    pg.image(glow, x-side/2, y-side/2, side, side);
    pg.noTint();
  }

  // 0..1 eased with a soft start and end.
  float smoothStep(float edge0, float edge1, float x) {
    float t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Picks the next figure, lays its points out and matches nodes to them.
  // Each slot: the next kind (letter, constellation, shape), and the framed
  // and all-node looks take turns.
  int lastShape = -1, lastConstellation = -1;
  void startLetter() {
    spelling = "";
    figureKind = (figureKind + 1) % FIGURE_KINDS;
    boolean framed = !letterFramed;
    if (figureKind == FIGURE_LETTER) {
      int next;
      do next = (int)random(LETTER_STROKES.length); while (next == letterIndex);
      showLetter(next, framed, LETTER_HOLD_BEATS);
    } else if (figureKind == FIGURE_SHAPE) {
      do lastShape = (int)random(SHAPE_STROKES.length); while (SHAPE_STROKES.length > 1 && lastShape == shapeShown);
      shapeShown = lastShape;
      showFigure(FIGURE_SHAPE, SHAPE_NAMES[lastShape], SHAPE_STROKES[lastShape], -1, framed, LETTER_HOLD_BEATS);
    } else {
      int next;
      do next = (int)random(CONSTELLATION_NAMES.length); while (CONSTELLATION_NAMES.length > 1 && next == lastConstellation);
      lastConstellation = next;
      showFigure(FIGURE_CONSTELLATION, CONSTELLATION_NAMES[next], null, next, framed, LETTER_HOLD_BEATS);
    }
  }
  int shapeShown = -1;

  void showLetter(int index, boolean framed, int holdBeats) {
    letterIndex = index;
    showFigure(FIGURE_LETTER, str((char)('A' + index)), LETTER_STROKES[index], -1, framed, holdBeats);
  }

  // strokes for letters and shapes; constellation >= 0 for a constellation.
  void showFigure(int kind, String name, String strokes, int constellation, boolean framed, int holdBeats) {
    boolean wasShowing = letterAmount > 0.02;
    arrival = 0;
    figureKind = kind;
    figureName = name;
    letterFramed = framed;
    if (constellation >= 0) layoutConstellation(constellation);
    else {
      letterPointCount = name.equals(":") ? 2 : (letterFramed ? INNER_NODES : NODE_TOTAL);
      layoutLetter(strokes);
      if (name.equals(":")) { letterY[0] = -0.2; letterY[1] = 0.2; }
    }
    matchNodesToLetter();
    // From orbit, the letter grows out of where the nodes are; mid-word the
    // nodes keep their letter spots and glide on to the next letter.
    if (!wasShowing) {
      int k = 0;
      for (int ring = 0; ring < 3; ring++)
        for (int i = 0; i < nodeX[ring].length; i++, k++) { nodeLetterX[k] = nodeX[ring][i]; nodeLetterY[k] = nodeY[ring][i]; }
    }
    letterWanted = true;
    letterBeatsLeft = holdBeats;
    nextFallbackBeat = sceneSeconds() + 1.25;
    beatsSinceLetter = 0;
  }

  // The playing song's title, A-Z and single spaces only, or "" if none.
  String songWord() {
    // Spelled-out letters are drawn into the picture: skip them when a
    // screenshot wants no text (hudAllowed, SpeedTestMode.pde).
    if (!hudAllowed()) return "";
    String name = nowPlaying == null ? null : nowPlaying.shownTitle();
    if (name == null || name.trim().isEmpty()) name = config.SONG_NAME;
    if (name == null || name.startsWith("Live Audio") || name.startsWith("No audio")) return "";
    String word = name.replaceFirst("(?i)\\.(mp3|wav|flac|ogg|m4a|aiff?)$", "").toUpperCase(java.util.Locale.ROOT).replaceAll("[^A-Z ]", " ").replaceAll(" +", " ").trim();
    return word.length() > SPELL_MOST_LETTERS ? word.substring(0, SPELL_MOST_LETTERS).trim() : word;
  }

  void startSpelling() {
    String word = songWord();
    if (word.isEmpty()) { missingTitleUntil = sceneSeconds() + 2; return; }
    cancelSecret();
    missingTitleUntil = 0;
    spelledWord = word;
    spelling = word;
    lastSpelledSong = word;
    spellNextLetter();
  }

  // Shows the next letter of `spelling`; a space adds a beat to the letter before.
  void spellNextLetter() {
    int extraBeats = 0;
    while (spelling.startsWith(" ")) { spelling = spelling.substring(1); extraBeats++; }
    if (spelling.isEmpty()) { letterWanted = false; return; }
    char c = spelling.charAt(0);
    spelling = spelling.substring(1);
    if (extraBeats > 0 && letterWanted) { letterBeatsLeft += extraBeats; spelling = c + spelling; return; }
    showLetter(c - 'A', true, SPELL_BEATS_PER_LETTER);
  }

  // Corners first (so V keeps its point), then the leftover points split the
  // longest stretches, so the strokes read as evenly beaded lines.
  void layoutLetter(String glyph) {
    edgeCount = 0;
    String[] strokes = glyph.split("\\|");
    ArrayList<float[]> corners = new ArrayList<float[]>();   // per stroke: x0,y0,x1,y1,...
    int cornerCount = 0;
    for (String stroke : strokes) {
      String[] pts = stroke.trim().split(" ");
      float[] xy = new float[pts.length * 2];
      for (int i = 0; i < pts.length; i++) {
        String[] c = pts[i].split(",");
        xy[i*2] = Float.parseFloat(c[0]); xy[i*2+1] = Float.parseFloat(c[1]);
      }
      corners.add(xy);
      cornerCount += pts.length;
    }
    // pieces[s][k]: how many parts segment k of stroke s is split into
    ArrayList<int[]> pieces = new ArrayList<int[]>();
    for (float[] xy : corners) { int[] p = new int[xy.length/2 - 1]; java.util.Arrays.fill(p, 1); pieces.add(p); }
    for (int extra = cornerCount; extra < letterPointCount; extra++) {
      int bestStroke = 0, bestSegment = 0; float bestPiece = -1;
      for (int si = 0; si < corners.size(); si++) {
        float[] xy = corners.get(si);
        for (int k = 0; k < pieces.get(si).length; k++) {
          float piece = dist(xy[k*2], xy[k*2+1], xy[k*2+2], xy[k*2+3]) / pieces.get(si)[k];
          if (piece > bestPiece) { bestPiece = piece; bestStroke = si; bestSegment = k; }
        }
      }
      pieces.get(bestStroke)[bestSegment]++;
    }
    int n = 0;
    for (int si = 0; si < corners.size() && n < letterPointCount; si++) {
      float[] xy = corners.get(si);
      int first = n;
      letterX[n] = xy[0]; letterY[n] = xy[1]; n++;
      for (int k = 0; k < pieces.get(si).length; k++)
        for (int part = 1; part <= pieces.get(si)[k] && n < letterPointCount; part++) {
          float t = (float)part / pieces.get(si)[k];
          letterX[n] = lerp(xy[k*2], xy[k*2+2], t); letterY[n] = lerp(xy[k*2+1], xy[k*2+3], t); n++;
        }
      for (int i = first; i < n - 1; i++) addEdge(i, i + 1);
    }
    for (; n < letterPointCount; n++) { letterX[n] = letterX[n-1]; letterY[n] = letterY[n-1]; }
    fitFigure();
  }

  void addEdge(int a, int b) {
    if (edgeCount < edgeFrom.length) { edgeFrom[edgeCount] = a; edgeTo[edgeCount] = b; edgeCount++; }
  }

  // Centres the figure and scales it into a 4 wide x 6 tall box of height 1
  // (-0.5..0.5), so every figure frames inside the ring like a letter does.
  void fitFigure() {
    float left = Float.MAX_VALUE, right = -Float.MAX_VALUE, top = Float.MAX_VALUE, bottom = -Float.MAX_VALUE;
    for (int i = 0; i < letterPointCount; i++) {
      left = min(left, letterX[i]); right = max(right, letterX[i]);
      top = min(top, letterY[i]);   bottom = max(bottom, letterY[i]);
    }
    float size = max(max(bottom - top, (right - left) * 1.5), 0.001);
    float midX = (left + right) / 2, midY = (top + bottom) / 2;
    for (int i = 0; i < letterPointCount; i++) { letterX[i] = (letterX[i] - midX) / size; letterY[i] = (letterY[i] - midY) / size; }
  }

  // Stars only: as many points as stars, lines from the stick figure.
  void layoutConstellation(int which) {
    float[] stars = CONSTELLATION_STARS[which];
    int count = stars.length / 2;
    float meanRa = 0, meanDec = 0;
    for (int i = 0; i < count; i++) { meanRa += stars[i*2] / count; meanDec += stars[i*2+1] / count; }
    float squeeze = cos(radians(meanDec));   // RA degrees shrink away from the equator
    letterPointCount = count;
    edgeCount = 0;
    for (int i = 0; i < count; i++) {
      letterX[i] = -(stars[i*2] - meanRa) * 15 * squeeze;   // east (bigger RA) on the left
      letterY[i] = -(stars[i*2+1] - meanDec);                // north up
    }
    int[] lines = CONSTELLATION_LINES[which];
    for (int i = 0; i + 1 < lines.length; i += 2) addEdge(lines[i], lines[i+1]);
    fitFigure();
  }

  // Node k and letter point j are paired in order of their angle around the
  // centre, so nodes glide outward/inward without crossing over each other.
  void matchNodesToLetter() {
    int count = letterPointCount;   // the first `count` nodes, ring-major: inner rings first
    Integer[] nodes = new Integer[count], points = new Integer[count];
    final float[] nodeAngle = new float[NODE_TOTAL], pointAngle = new float[NODE_TOTAL];
    int k = 0;
    for (int ring = 0; ring < 3; ring++)
      for (int i = 0; i < nodeX[ring].length && k < count; i++, k++) { nodes[k] = k; nodeAngle[k] = atan2(nodeY[ring][i], nodeX[ring][i]); }
    for (int j = 0; j < count; j++) { points[j] = j; pointAngle[j] = atan2(letterY[j], letterX[j]); }
    java.util.Arrays.sort(nodes,  (a, b) -> Float.compare(nodeAngle[a], nodeAngle[b]));
    java.util.Arrays.sort(points, (a, b) -> Float.compare(pointAngle[a], pointAngle[b]));
    for (int r = 0; r < count; r++) nodeForPoint[points[r]] = nodes[r];
  }

  // Secret phrases use the same line geometry as the alphabet.
  final String[] digits = {
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0", "1,1 2,0 2,6|0.5,6 3.5,6",
    "0,1 1,0 3,0 4,1 4,2 0,6 4,6", "0,0 4,0 2,3 3,3 4,4 4,5 3,6 0,6",
    "3,6 3,0 0,4 4,4", "4,0 0,0 0,3 3,3 4,4 4,5 3,6 0,6",
    "4,0 2,0 0,2 0,5 1,6 3,6 4,5 4,4 3,3 0,3", "0,0 4,0 1,6",
    "1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3 1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3",
    "0,6 2,6 4,4 4,1 3,0 1,0 0,1 0,2 1,3 4,3"
  };
  final String[] morseCode = {
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---",
    "-.-", ".-..", "--", "-.", "---", ".--.", "--.-", ".-.", "...", "-",
    "..-", "...-", ".--", "-..-", "-.--", "--.."
  };
  boolean dial;
  int previousSecond = -1, dropDigit;
  float secondOfDay, nextGlyph, dropCooldown;
  String timed = "", morse = "";
  int timedIndex;
  float morseStart;

  void cancelSecret() {
    dial = false;
    timed = morse = "";
    dropDigit = 0;
    signal = 0;
    letterWanted = false;
    beatsSinceLetter = 0;
  }

  boolean secretActive() {
    return dial || !timed.isEmpty() || !morse.isEmpty() || dropDigit != 0;
  }

  void startDigits(String value) {
    timed = value;
    timedIndex = 0;
    nextGlyph = sceneSeconds();
  }

  void showDigit(char c) {
    String glyph = c == ':' ? "0,0|0,3" : digits[c-'0'];
    showFigure(FIGURE_SHAPE, str(c), glyph, -1, true, 1);
  }

  String encodeMorse(String word) {
    StringBuilder bits = new StringBuilder();
    for (int i = 0; i < word.length(); i++) {
      char c = word.charAt(i);
      if (c == ' ') { bits.append("0000"); continue; }
      String code = morseCode[c-'A'];
      for (int j = 0; j < code.length(); j++) bits.append(code.charAt(j) == '.' ? "10" : "1110");
      bits.append("00");
    }
    return bits.toString();
  }

  void submit(String word) {
    if (word.equals("CLOCK")) dial = true;
    else if (word.equals("TIME")) {
      java.time.LocalTime now = java.time.LocalTime.now();
      startDigits(nf(now.getHour(), 2) + ":" + nf(now.getMinute(), 2));
    } else if (word.equals("BPM") && analyzer.tempoLocked) startDigits(str(round(analyzer.bpm)));
    else if (word.equals("COUNTDOWN")) startDigits("321");
    else if (word.equals("MIDNIGHT")) startDigits("00:00");
    else if (word.startsWith("MORSE ")) {
      morse = encodeMorse(word.substring(6));
      morseStart = sceneSeconds();
    } else {
      for (int i = 0; i < SHAPE_NAMES.length; i++)
        if (word.equalsIgnoreCase(SHAPE_NAMES[i])) {
          showFigure(FIGURE_SHAPE, SHAPE_NAMES[i], SHAPE_STROKES[i], -1, true, LETTER_HOLD_BEATS);
          return;
        }
      for (int i = 0; i < CONSTELLATION_NAMES.length; i++)
        if (word.equalsIgnoreCase(CONSTELLATION_NAMES[i])) {
          showFigure(FIGURE_CONSTELLATION, CONSTELLATION_NAMES[i], null, i, true, LETTER_HOLD_BEATS);
          return;
        }
      spelling = word;
      spellNextLetter();
    }
  }

  void updateSecrets() {
    // Wall time drives clocks independently of tempo, including during silence.
    float now = sceneSeconds();
    if (!frameClock.isFixed()) {
      java.time.LocalTime local = java.time.LocalTime.now();
      int seconds = local.toSecondOfDay();
      secondOfDay = seconds + local.getNano() * 1e-9f;
      if (previousSecond >= 86399 && seconds == 0 && !composing && !secretActive() && spelling.isEmpty())
        startDigits("00:00");
      previousSecond = seconds;
    }
    if (composing || dial) return;
    if (!morse.isEmpty()) {
      int unit = (int)((now-morseStart)/0.15);
      if (unit >= morse.length()) cancelSecret();
      else signal = lerp(signal, morse.charAt(unit) == '1' ? 1 : 0, ease(0.5));
      return;
    }
    if (!timed.isEmpty()) {
      if (now >= nextGlyph) {
        if (timedIndex == timed.length()) {
          boolean celebrate = timed.equals("00:00") || timed.equals("321");
          cancelSecret();
          if (celebrate) { burstPhase = 1; travel = 0; }
        } else {
          showDigit(timed.charAt(timedIndex++));
          nextGlyph = now + 1;
        }
      }
      return;
    }
    // Never interrupt an active phrase. Start only near the three-second mark.
    float imminent = 0;
    if (dropPredictor != null && dropPredictor.isReady && audio.player != null && audio.player.isPlaying())
      imminent = dropPredictor.majorImminentDropFactor(audio.player.position(), 3);
    if (dropDigit > 0 && (imminent <= 0 || now > dropCooldown)) {
      cancelSecret();
      burstPhase = 1;
      travel = 0;
      dropCooldown = now + 45;
    } else if (imminent > 0 && (dropDigit > 0 || (imminent < 0.08 && !letterWanted && now >= dropCooldown))) {
      int digit = ceil((1-imminent)*3);
      if (digit != dropDigit && digit >= 1) {
        if (dropDigit == 0) dropCooldown = now + 4;
        dropDigit = digit;
        showDigit((char)('0'+digit));
      }
    }
  }

  void hand(PGraphics pg, float turns, float len, float weight, int ink) {
    float angle = turns*TWO_PI-HALF_PI;
    float x = len*cos(angle), y = len*sin(angle);
    pg.stroke(ink);
    pg.strokeWeight(weight);
    pg.line(0, 0, x, y);
    flare(pg, x, y, weight*13, 1, 210);
    pg.noStroke();
    pg.fill(ink);
    pg.ellipse(x, y, weight*2, weight*2);
  }

  void drawDial(PGraphics pg) {
    float radius = min(pg.width, pg.height)*0.36;
    float unit = max(1.1, radius/200);
    pg.noFill();
    pg.stroke(162, 215, 255, 140);
    pg.strokeWeight(max(1.5, unit*1.1));
    pg.ellipse(0, 0, 2*radius, 2*radius);
    pg.noStroke();
    for (int i=0; i<12; i++) {
      float a = TWO_PI*i/12;
      float x = cos(a)*radius, y = sin(a)*radius;
      float size = unit*(i%3 == 0 ? 5 : 3);
      flare(pg, x, y, size*10, 0.4, 150+beatGlow*80);
      pg.fill(225, 243, 255);
      pg.ellipse(x, y, size, size);
    }
    hand(pg, secondOfDay/43200, radius*0.51, 4*unit, #FFDCAC);
    hand(pg, (secondOfDay%3600)/3600, radius*0.83, 2.6*unit, #E4F6FF);
    hand(pg, (secondOfDay%60)/60, radius*0.95, 1.55*unit, #78DBFF);
  }

  boolean composing = false;
  String draft = "";

  boolean composeKey(char k) {
    if (k == ENTER || k == RETURN) {
      if (dial) { cancelSecret(); return true; }
      cancelSecret();
      composing = !composing;
      spelling = "";
      spelledWord = "";
      letterWanted = false;
      if (!composing && !draft.trim().isEmpty()) {
        submit(draft.trim());
      }
      draft = "";
      return true;
    }
    if (!composing) return false;
    if (k == ESC || k == TAB) {
      composing = false;
      draft = spelling = spelledWord = "";
      letterWanted = false;
      return false; // preserve blackout and scene switcher
    }
    if (k == BACKSPACE) {
      if (draft.isEmpty()) return true;
      draft = draft.substring(0, draft.length() - 1);
    } else {
      if (k >= 'a' && k <= 'z') k = Character.toUpperCase(k);
      if (draft.length() >= SPELL_MOST_LETTERS) return true;
      if ((k >= 'A' && k <= 'Z') || (k == ' ' && !draft.isEmpty() && !draft.endsWith(" "))) draft += k;
      else return true;
    }
    previewDraft();
    return true;
  }

  void previewDraft() {
    spelling = spelledWord = "";
    String preview = draft.trim();
    if (preview.isEmpty()) letterWanted = false;
    else showLetter(preview.charAt(preview.length() - 1) - 'A', true, SPELL_BEATS_PER_LETTER);
  }

  void letterBeat() {
    if ((composing && spelledWord.isEmpty()) || secretActive()) return;
    if (letterWanted) {
      if (--letterBeatsLeft > 0) return;
      if (!spelling.isEmpty()) spellNextLetter();
      else {
        letterWanted = false;
        spelledWord = "";
        if (composing) previewDraft();
      }
    } else if (++beatsSinceLetter >= LETTER_EVERY_BEATS && letterAmount < 0.02) {
      String word = songWord();
      if (!word.isEmpty() && !word.equals(lastSpelledSong)) startSpelling();   // new song: spell it once
      else if (analyzer.tempoLocked && beatCounter % 5 == 0) startDigits(str(round(analyzer.bpm)));
      else startLetter();
    }
  }

  boolean rendersEveryFrame() { return true; }

  void applyController(Controller c) {
    // L Stick ↕ → spin speed (up = faster)
    float ly = map(c.ly, 0, height, -1, 1);
    spinSpeed = map(ly, -1, 1, 0.010, 0.0003);

    // R Stick ↕ → lattice drift speed (up = faster)
    float ry = map(c.ry, 0, height, -1, 1);
    driftSpeed = map(ry, -1, 1, 2.0, 0.05);

    // Triggers: LT shifts hue, RT adds beam cross-links
    triggerHue     = lerp(triggerHue,     c.lt, 0.15);
    triggerDensity = lerp(triggerDensity, c.rt, 0.15);

    // A button → inject a manual glow + flash + burst
    if (c.aJustPressed) { beatGlow = 1.0; beatFlash = 1.0; burstPhase = 1.0; }
    // B button → flip ring rotation direction immediately
    if (c.bJustPressed) ringDirSign = -ringDirSign;
    // LB+X/Y belong to global effects. A pad title request may borrow
    // the lattice while composing. The next edit restores the draft.
    if (!c.lbButton && !composing && c.xJustPressed) handleKey('x');
    if (!c.lbButton && c.yJustPressed) startSpelling();
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Prism Codex ===",
      "",
      "// Three orbit rings, each driven by a different frequency range",
      "ring_radius = base_radius * (1 + band_energy * 0.18 + beat_glow * 0.05)",
      "node_angle  = time + ring_index_offset + node_index * TWO_PI / node_count",
      "",
      "// Each node projects beams to nearby nodes on the next ring",
      "beam_alpha  = 40 + 140 * similarity(low_energy, high_energy)",
      "beam_weight = 1 + 2.5 * combined_energy",
      "",
      "// Light shafts drift across the star field",
      "glow = exp(-distance * falloff)",
      "",
      "// Beat onset lights the orbital lines",
      "beat_glow *= 0.92 between beats"
    };
  }

  void drawScene(PGraphics pg) {
    updateSecrets();
    if (beatOnce()) {
      beatGlow = 1.0;
      beatFlash = 1.0;
      spinKick = 1.0;
      beatCounter++;
      letterBeat();
      nextFallbackBeat = sceneSeconds() + 1.25;
      // Every 4th beat: hard hit - flip rotation direction + radial burst
      if (beatCounter % 4 == 0) {
        ringDirSign = -ringDirSign;
        burstPhase = 1.0;
      }
    }
    // Keep a phrase moving if the input goes silent between letters.
    if (letterWanted && sceneSeconds() >= nextFallbackBeat) {
      letterBeat();
      nextFallbackBeat = sceneSeconds() + 0.65;
    }
    beatGlow  *= decay(0.92);
    beatFlash *= decay(0.78);          // faster decay = sharper blink
    spinKick  *= decay(0.90);
    burstPhase *= decay(0.94);
    letterAmount = lerp(letterAmount, letterWanted ? 1 : 0, ease(LETTER_GLIDE));
    bassPulse = lerp(bassPulse, analyzer.bass, ease(0.18));
    hueShift += stepAt60(0.4 + analyzer.high * 1.5 + triggerHue * 3.0);

    spin += stepAt60(spinSpeed * (1.0 + spinKick * 4.0 + bassPulse * 0.8));
    latticeDrift += stepAt60(driftSpeed);

    float lowEnergy = getAverageBandEnergy(0.00, 0.18);
    float midEnergy = getAverageBandEnergy(0.18, 0.52);
    float highEnergy = getAverageBandEnergy(0.52, 1.00);
    float masterEnergy = (lowEnergy + midEnergy + highEnergy) / 3.0;

    drawBackdrop(pg);

    pg.pushMatrix();
      pg.translate(pg.width / 2.0, pg.height / 2.0);
      if (dial) drawDial(pg);
      else drawOrbitLattice(pg, lowEnergy, midEnergy, highEnergy);

    pg.popMatrix();

    if (!composing && !secretActive()) drawHud(pg, lowEnergy, midEnergy, highEnergy, masterEnergy);
    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  float getAverageBandEnergy(float startNorm, float endNorm) {
    int specLen = analyzer.spectrum.length;
    int start = constrain(int(specLen * startNorm), 0, specLen - 1);
    int end = constrain(int(specLen * endNorm), start + 1, specLen);
    float total = 0;
    for (int i = start; i < end; i++) {
      total += analyzer.spectrum[i];
    }
    return constrain(total / max(1, end - start) * 14.0, 0, 14);
  }

  void drawBackdrop(PGraphics pg) {
    if (light == null || glow == null) prepareLight();
    kickLight *= decay(0.91);
    edgeLight *= decay(0.84);
    dustLight *= decay(0.88);
    if (newTick()) {
      if (analyzer.kick.hit) { kickLight = 1; travel = 0; }
      if (analyzer.snare.hit) edgeLight = 1;
      if (analyzer.hats.hit) dustLight = 1;
    }
    warmth = lerp(warmth, analyzer.vocals.level, ease(0.025));
    rotation += stepAt60(0.0018 + spinSpeed * 0.32 + triggerHue * 0.003);
    travel += stepAt60(0.033);
    arrival += frameClock.frameSeconds;
    pg.background(1, 3, 8);
    pg.imageMode(CORNER);
    pg.rectMode(CORNER);
    pg.noTint();
    light.set("u_music", kickLight, edgeLight, dustLight, warmth);
    light.set("u_lens", rotation, smoothStep(0, 1, letterAmount), latticeDrift, signal);
    stage.draw(pg, light, null);
  }

  void drawOrbitLattice(PGraphics pg, float lowEnergy, float midEnergy, float highEnergy) {
    float[] energies = { lowEnergy, midEnergy, highEnergy };
    int[] nodeCounts = { 6, 10, 14 };
    float baseRadius = min(pg.width, pg.height) * 0.13;

    for (int ring = 0; ring < 3; ring++) {
      float ringEnergy = energies[ring];
      float radius = baseRadius * (ring + 1)
        * (1.0 + ringEnergy * 0.05 + beatGlow * 0.04 + bassPulse * 0.18 + burstPhase * 0.25);
      if (ring == 2) {
        radius = min(radius, min(pg.width, pg.height)*0.45);
        outerRadius = radius;
      }
      float ringRotation = spin * ringDirSign * (ring % 2 == 0 ? 1.0 : -1.35) + ring * PI / 7.0;

      pg.noFill();
      boolean framing = letterFramed && ring == 2;   // the outer ring frames the letter: stays bright
      pg.stroke(106 + ring * 50, 152 + ring * 35, 230 + ring * 10, framing ? 150 : 132 * (1 - 0.7 * smoothStep(0, 1, letterAmount)));
      pg.strokeWeight(max(1.6, pg.height * 0.0017) + ringEnergy * 0.23);
      pg.ellipse(0, 0, radius * 2, radius * 2);

      for (int i = 0; i < nodeCounts[ring]; i++) {
        float angle = ringRotation + TWO_PI * i / nodeCounts[ring];
        float wobble = sin(animationFrames() * 0.02 + i + ring * 0.7) * (8 + ringEnergy * 1.8);
        float x = cos(angle) * (radius + wobble);
        float y = sin(angle) * (radius + wobble);
        nodeX[ring][i] = x;
        nodeY[ring][i] = y;
      }
    }
    float shown = smoothStep(0, 1, letterAmount);
    if (shown > 0.001 && letterPointCount > 0) {
      float letterSize = letterFramed ? outerRadius * FRAMED_LETTER_TO_RADIUS
                                      : min(pg.width, pg.height) * LETTER_HEIGHT * (1.0 + bassPulse * 0.04 + beatGlow * 0.03);
      float glide = ease(LETTER_TO_LETTER_GLIDE);
      for (int j = 0; j < letterPointCount; j++) {
        int node = nodeForPoint[j];
        int ring = node < 6 ? 0 : node < 16 ? 1 : 2;
        int i = node - (ring == 0 ? 0 : ring == 1 ? 6 : 16);
        nodeLetterX[node] = lerp(nodeLetterX[node], letterX[j] * letterSize, glide);
        nodeLetterY[node] = lerp(nodeLetterY[node], letterY[j] * letterSize, glide);
        nodeX[ring][i] = lerp(nodeX[ring][i], nodeLetterX[node], shown);
        nodeY[ring][i] = lerp(nodeY[ring][i], nodeLetterY[node], shown);
      }
    }

    // beams between neighboring rings - RT trigger and burst add cross-links
    int extraLinks = (int)(triggerDensity * 3 + burstPhase * 2);
    for (int ring = 0; ring < 2; ring++) {
      int nextLen = nodeX[ring + 1].length;
      for (int i = 0; i < nodeX[ring].length; i++) {
        for (int k = 0; k <= 1 + extraLinks; k++) {
          int target = (i + k) % nextLen;
          drawBeam(pg, nodeX[ring][i], nodeY[ring][i], nodeX[ring + 1][target], nodeY[ring + 1][target],
            energies[ring], energies[ring + 1], ring, 1 - shown);
        }
      }
    }
    // The light travels along the existing strokes, keeping their silhouette.
    if (shown > 0.001) drawLetterBeams(pg, energies, shown);

    float scale = min(pg.width, pg.height) / 1080.0;
    float landed = letterWanted ? exp(-sq((arrival-0.34)/0.12)) : 0;
    pg.noStroke();
    for (int ring = 0; ring < 3; ring++) {
      for (int i = 0; i < nodeX[ring].length; i++) {
        float x = nodeX[ring][i], y = nodeY[ring][i];
        float intensity = min(1, energies[ring]*0.09 + beatGlow*0.38 + landed*0.65);
        float diameter = max(2.4, scale*(6.4 + intensity*2.5));
        flare(pg, x, y, diameter*(9 + intensity*5), ring*0.4, 132 + intensity*105);
        pg.fill(230 + 20*intensity, 248, 255);
        pg.ellipse(x, y, diameter, diameter);
      }
    }
  }

  // Beams along the figure's lines.
  void drawLetterBeams(PGraphics pg, float[] energies, float shown) {
    for (int e = 0; e < edgeCount; e++) {
      int a = nodeForPoint[edgeFrom[e]], b = nodeForPoint[edgeTo[e]];
      int ra = a < 6 ? 0 : a < 16 ? 1 : 2, rb = b < 6 ? 0 : b < 16 ? 1 : 2;
      int ia = a - (ra == 0 ? 0 : ra == 1 ? 6 : 16), ib = b - (rb == 0 ? 0 : rb == 1 ? 6 : 16);
      float weight = max(2.4, pg.height * 0.0028) + edgeLight * 0.85;
      pg.strokeWeight(weight*3.5);
      pg.stroke(125, 194, 255, 36*shown);
      pg.line(nodeX[ra][ia], nodeY[ra][ia], nodeX[rb][ib], nodeY[rb][ib]);
      pg.strokeWeight(weight);
      pg.colorMode(HSB, 360, 100, 100, 255);
      pg.stroke((190 + hueShift * 0.6) % 360, 24 - beatFlash * 17, 100, (240 + beatGlow * 15) * shown);
      pg.line(nodeX[ra][ia], nodeY[ra][ia], nodeX[rb][ib], nodeY[rb][ib]);
      pg.colorMode(RGB, 255);
      float along = travel * edgeCount - e;
      if (along >= 0 && along < 1) {
        flare(pg, lerp(nodeX[ra][ia], nodeX[rb][ib], along),
              lerp(nodeY[ra][ia], nodeY[rb][ib], along), pg.height * 0.07, 1, 220*shown);
      }
    }
  }

  void drawBeam(PGraphics pg, float x1, float y1, float x2, float y2, float e1, float e2, int ring, float fade) {
    if (fade < 0.01) return;
    float similarity = 1.0 - min(1.0, abs(e1 - e2) / 8.0);
    float alpha = (42 + similarity * 84 + beatGlow * 28 + edgeLight * 44) * fade;
    float weight = max(1.5, pg.height * 0.00135) + (e1 + e2) * 0.16 + beatFlash * 1.6;
    pg.colorMode(HSB, 360, 100, 100, 255);
    float hue = (200 + ring * 35 + hueShift * 0.6) % 360;
    pg.stroke(hue, 55 - beatFlash * 35, 100, alpha);
    pg.strokeWeight(weight);
    pg.line(x1, y1, x2, y2);
    pg.colorMode(RGB, 255);
    float along = travel * 2 - ring;
    if (along >= 0 && along < 1)
      flare(pg, lerp(x1, x2, along), lerp(y1, y2, along), pg.height * 0.036, ring*0.6, 140*fade);
  }

  void drawHud(PGraphics pg, float lowEnergy, float midEnergy, float highEnergy, float masterEnergy) {
    sceneHUD(pg, "Prism Codex", new String[]{
      "low / mid / high: " + nf(lowEnergy,1,2) + " / " + nf(midEnergy,1,2) + " / " + nf(highEnergy,1,2),
      "master: " + nf(masterEnergy,1,2) + "  beat glow: " + nf(beatGlow,1,2),
      sceneSeconds() < missingTitleUntil ? "No track title available"
      : !spelledWord.isEmpty() && letterWanted ? "spelling " + spelledWord
      : letterWanted ? (figureKind == FIGURE_LETTER ? "letter " : "") + figureName + (letterFramed ? " in the ring" : figureKind == FIGURE_CONSTELLATION ? "" : " from every node") + " for " + letterBeatsLeft + " beats"
                   : "next letter in " + max(0, LETTER_EVERY_BEATS - beatsSinceLetter) + " beats   X: next figure   Y: spell title"
    });
  }

  void onEnter() {
    background(0);
    cancelSecret();
    previousSecond = -1;
    dropCooldown = missingTitleUntil = 0;
    stage.restartClock();
    prepareLight();
    letterWanted = false; letterAmount = 0; beatsSinceLetter = 0;
    spelling = ""; spelledWord = "";
  }

  void onExit() { cancelSecret(); composing = false; draft = ""; }

  boolean claimsKey(char k) { return "xXyY".indexOf(k) >= 0; }

  void handleKey(char k) {
    if (composing) return;
    if (k == 'y' || k == 'Y') startSpelling();
    if (k == 'x' || k == 'X') {
      cancelSecret();
      spelledWord = "";
      startLetter();
    }
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] { new ControllerLayout("X", "Next figure"),
                                    new ControllerLayout("Y", "Spell the song title") };
  }
}
