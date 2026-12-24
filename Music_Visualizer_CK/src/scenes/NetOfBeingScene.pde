/**
 * Net of Being - a breathing lattice of blossoms on golden threads.
 * Bass sways the lattice, mids brighten the threads and highs light the
 * petals. Each beat lifts the whole net and opens the flowers.
 *
 * Controller:
 *   LStick ↕ - zoom
 *   RStick ↔ - hue shift
 *   RStick ↕ - grid density
 *   LB / RB - palette cycle
 *   A - reset
 */
class NetOfBeingScene implements IScene, IForeground {

  // ── Grid config ───────────────────────────────────────────────────────────
  float cellSize     = 260;
  float targetCell   = 260;
  float zoom         = 1.0;
  float targetZoom   = 1.0;
  float hueBase      = 18;
  float targetHue    = 18;
  int   paletteIdx   = 0;

  // Palettes: [base hue, accent hue, thread hue]
  float[][] palettes = {
    {18, 350, 42},  // peach and rose
    {42, 22, 54},   // marigold
    {345, 12, 35},  // raspberry
    {28, 52, 16},   // citrus
    {326, 355, 32}, // pink sunset
  };

  // ── Animation state ───────────────────────────────────────────────────────
  float phase        = 0;
  float breathPhase  = 0;
  float lift = 0;

  // ── Audio smoothing ───────────────────────────────────────────────────────
  float sBass = 0, sMid = 0, sHigh = 0, sBeat = 0;

  // ── IScene lifecycle ──────────────────────────────────────────────────────
  void onEnter() { paletteIdx = 0; applyPalette(); }
  void onExit()  {}

  void applyPalette() {
    targetHue = palettes[paletteIdx][0];
  }

  // ── Controller ────────────────────────────────────────────────────────────
  void applyController(Controller c) {
    float ly = 1.0 - (c.ly / (float) height);
    targetZoom = lerp(0.5, 2.0, ly);

    float rx = (c.rx - width * 0.5f) / (width * 0.5f);
    float ry = (c.ry - height * 0.5f) / (height * 0.5f);
    if (abs(rx) > 0.08) targetHue = (targetHue + rx * 2.0 + 360) % 360;
    if (abs(ry) > 0.08) targetCell = constrain(targetCell - ry * 4.0, 150, 400);

    if (c.lbJustPressed) { paletteIdx = (paletteIdx - 1 + palettes.length) % palettes.length; applyPalette(); }
    if (c.rbJustPressed) { paletteIdx = (paletteIdx + 1) % palettes.length; applyPalette(); }
    if (c.aJustPressed)  { targetZoom = 1.0; targetCell = 260; paletteIdx = 0; applyPalette(); }
  }

  void handleKey(char k) {
    switch (k) {
      case '[': paletteIdx = (paletteIdx - 1 + palettes.length) % palettes.length; applyPalette(); break;
      case ']': paletteIdx = (paletteIdx + 1) % palettes.length; applyPalette(); break;
      case '+': case '=': targetCell = min(400, targetCell + 20); break;
      case '-': targetCell = max(150, targetCell - 20); break;
    }
  }

  // ── Draw ──────────────────────────────────────────────────────────────────
  String fgLabel() { return "Net of Being"; }

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    pg.beginDraw();
    pg.colorMode(RGB, 255);
    pg.background(91, 39, 69);
    drawForeground(pg);

    if (!hudAllowed()) { pg.endDraw(); return; }   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── HUD ─────────────────────────────────────────────────────────────
    float ts = uiScale();
    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);
    pg.textFont(monoFont);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 255, 255, 150);
    pg.textSize(16 * ts);
    pg.text("Net of Being", 18 * ts, 14 * ts);
    pg.fill(255, 255, 255, 70);
    pg.textSize(10 * ts);
    pg.text("palette " + (paletteIdx + 1) + "/" + palettes.length, 18 * ts, 36 * ts);
    pg.textAlign(RIGHT, TOP);
    pg.fill(255, 255, 255, 60);
    pg.text("[ ] palette   -/= density", pg.width - 14 * ts, 14 * ts);

    pg.endDraw();
  }

  void drawForeground(PGraphics pg) {
    sBass = lerp(sBass, analyzer.bass, ease(0.10));
    sMid  = lerp(sMid,  analyzer.mid,  ease(0.10));
    sHigh = lerp(sHigh, analyzer.high, ease(0.10));
    // A fast rise and slower release keep repeated beats continuous.
    if (beatOnce()) sBeat = 1;
    sBeat = lerp(sBeat, 0, ease(0.08));
    lift = lerp(lift, sBeat, ease(0.22));

    zoom     = lerp(zoom,     targetZoom, ease(0.04));
    cellSize = lerp(cellSize, targetCell,  ease(0.04));
    hueBase  = lerpAngle(hueBase, targetHue, ease(0.03));

    phase       += stepAt60(0.008 + sMid * 0.02);
    breathPhase += stepAt60(0.015 + sBass * 0.03);

    pg.pushStyle();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.colorMode(HSB, 360, 100, 100, 100);
    pg.blendMode(BLEND);
    pg.ellipseMode(CENTER);

    // Anchor the middle flower so zoom changes only add rows at the edges.
    float cs = cellSize * zoom;
    float dx = cs * 1.5;
    float dy = cs * sqrt(3) * 0.5;
    int cols = ceil(pg.width / (2 * dx)) + 1;
    int rows = ceil(pg.height / (2 * dy)) + 1;
    float ox = pg.width * 0.5;
    float oy = pg.height * 0.5 - cs * lift * 0.22;
    float sway = sin(breathPhase) * cs * (0.04 + 0.03 * sBass);

    pg.strokeWeight(uiScale() * (1.3 + sMid));
    pg.stroke(palettes[paletteIdx][2], 48, 100, 32 + 35 * sMid);
    for (int col = -cols; col <= cols; col++) {
      float x = ox + col * dx;
      float y = oy + (col & 1) * dy * 0.5 + sway * cos(phase + col * 0.6);
      float nextY = oy + ((col + 1) & 1) * dy * 0.5 + sway * cos(phase + (col + 1) * 0.6);
      int offset = (col & 1) == 0 ? -1 : 1;
      for (int row = -rows; row <= rows; row++) {
        float cx = x + sway * sin(phase + row * 0.5);
        float cy = y + row * dy;
        pg.line(cx, cy, x + sway * sin(phase + (row + 1) * 0.5), cy + dy);
        pg.line(cx, cy, cx + dx, nextY + row * dy);
        pg.line(cx, cy, x + dx + sway * sin(phase + (row + offset) * 0.5),
                nextY + (row + offset) * dy);
      }
    }

    pg.noStroke();
    for (int col = -cols; col <= cols; col++) {
      float x = ox + col * dx;
      float y = oy + (col & 1) * dy * 0.5 + sway * cos(phase + col * 0.6);
      for (int row = -rows; row <= rows; row++) {
        float cx = x + sway * sin(phase + row * 0.5);
        float cy = y + row * dy;
        float margin = cs * 0.45;
        if (cx < -margin || cx > pg.width + margin || cy < -margin || cy > pg.height + margin) continue;
        float wave = sin(phase + col * 1.3 + row * 0.8);
        float radius = cs * (0.23 + 0.025 * wave + 0.04 * lift);
        float petalHue = ((row + col) & 1) == 0 ? hueBase : palettes[paletteIdx][1];
        drawBlossom(pg, cx, cy, radius, petalHue, wave);
      }
    }
    pg.hint(ENABLE_DEPTH_TEST);
    pg.popStyle();
  }

  void drawBlossom(PGraphics pg, float x, float y, float r, float petalHue, float wave) {
    pg.fill(petalHue, 48, 100, 12 + 12 * lift);
    pg.ellipse(x, y, r * 2.8, r * 2.8);
    float spread = r * (0.56 + 0.14 * lift);
    for (int i = 0; i < 6; i++) {
      float a = i * TWO_PI / 6 + wave * 0.35;
      pg.fill(petalHue, 53 + (i % 2) * 9 - 18 * sHigh, 100);
      pg.ellipse(x + spread * cos(a), y + spread * sin(a), r * 0.88, r * 0.88);
    }
    pg.fill(46, 76, 100);
    pg.ellipse(x, y, r * 0.84, r * 0.84);
    pg.fill(50, 24, 100);
    pg.ellipse(x - r * 0.1, y - r * 0.12, r * 0.24, r * 0.24);
  }

  // ── Angle lerp ────────────────────────────────────────────────────────────
  float lerpAngle(float a, float b, float t) {
    float diff = ((b - a + 540) % 360) - 180;
    return (a + diff * t + 360) % 360;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  String[] getCodeLines() {
    return new String[]{
      "=== Net of Being ===",
      "A lattice of blossoms",
      "on golden threads.",
      "",
      "Bass sways the net.",
      "Mids brighten the threads.",
      "Highs lighten the petals.",
      "Beats lift and open blooms.",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[]{
      new ControllerLayout("LB / RB",       "Palette cycle"),
      new ControllerLayout("LStick \u2195", "Zoom"),
      new ControllerLayout("RStick \u2194", "Hue shift"),
      new ControllerLayout("RStick \u2195", "Grid density"),
      new ControllerLayout("A",             "Reset"),
    };
  }
}
