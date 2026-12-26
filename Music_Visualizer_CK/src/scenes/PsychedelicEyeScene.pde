// Scene 38. The pupil stretches a woven iris inside a luminous almond.
class PsychedelicEyeScene implements IScene {

  // ── Config ────────────────────────────────────────────────────────────────
  int   geoMode    = 0;   // 0 hex, 1 triangle, 2 circle mandala
  int   colorMode_ = 0;
  float hueShift   = 0;
  float targetHue  = 0;
  float detailLevel = 1.0;
  float targetDetail = 1.0;

  float[][] colorSchemes = {
    {200, 280, 50},    // Blue-violet-gold (classic Grey)
    {25,  350, 170},   // Amber-crimson-teal
    {300, 200, 60},    // Purple-blue-orange
    {120, 60,  300},   // Green-yellow-magenta
    {0,   180, 270},   // Red-cyan-indigo
  };

  final ShaderCanvas eyeCanvas = new ShaderCanvas();
  PShader eyeShader;
  float spin = 0;

  boolean rendersEveryFrame() { return true; }
  boolean needsWarmUp() { return true; }

  void onExit() {}

  void onEnter() {
    if (eyeShader == null) eyeShader = loadShader("shaders/psychedelic_eye.glsl");
    // Bound fragment cost at a quarter of the venue pixel count.
    eyeCanvas.pinnedStep = 2;
    eyeCanvas.restartClock();
  }

  void warmUp(PGraphics pg) {
    onEnter();
    pg.beginDraw();
    try { drawScene(pg); }
    finally { pg.endDraw(); }
  }

  void applyController(Controller c) {
    float ly = 1.0 - (c.ly / (float) height);
    targetDetail = lerp(0.4, 2.0, ly);

    float rx = (c.rx - width * 0.5f) / (width * 0.5f);
    if (abs(rx) > 0.08) targetHue = (targetHue + rx * 150 * (1.0 / 60.0) + 360) % 360;

    if (c.lbJustPressed) { colorMode_ = (colorMode_ - 1 + colorSchemes.length) % colorSchemes.length; }
    if (c.rbJustPressed) { colorMode_ = (colorMode_ + 1) % colorSchemes.length; }
    if (c.bJustPressed)  { geoMode = (geoMode + 1) % 3; }
    if (c.aJustPressed)  { colorMode_ = 0; targetHue = 0; targetDetail = 1.0; geoMode = 0; }
  }

  void handleKey(char k) {
    switch (k) {
      case '[': colorMode_ = (colorMode_ - 1 + colorSchemes.length) % colorSchemes.length; break;
      case ']': colorMode_ = (colorMode_ + 1) % colorSchemes.length; break;
      case 'g': case 'G': geoMode = (geoMode + 1) % 3; break;
    }
  }

  void drawScene(PGraphics pg) {
    if (eyeShader == null) onEnter();
    hueShift = lerpAngle(hueShift, targetHue, ease(0.03));
    detailLevel = lerp(detailLevel, targetDetail, ease(0.08));
    spin = (spin + frameClock.frameSeconds * (0.12 + 0.55 * eyeCanvas.smoothMid)) % TWO_PI;
    float[] palette = colorSchemes[colorMode_];
    eyeShader.set("u_hues", (palette[0] + hueShift) / 360.0,
      (palette[1] + hueShift) / 360.0, (palette[2] + hueShift) / 360.0);
    eyeShader.set("u_style", spin, detailLevel, float(geoMode), config.calmFactor());
    pg.pushStyle();
    try {
      pg.imageMode(CORNER);
      pg.blendMode(BLEND);
      eyeCanvas.draw(pg, eyeShader, null);
    } finally {
      pg.popStyle();
    }
  }

  float lerpAngle(float a, float b, float t) {
    float diff = ((b - a + 540) % 360) - 180;
    return (a + diff * t + 360) % 360;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  String[] getCodeLines() {
    return new String[]{
      "=== Psychedelic Eye ===",
      "  (after Alex Grey)",
      "",
      "Bass stretches the iris.",
      "Mids spin the geometry.",
      "Highs illuminate the fibres.",
      "Beats send a wave",
      "from pupil to rim.",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[]{
      new ControllerLayout("LB / RB",       "Color scheme"),
      new ControllerLayout("LStick \u2195", "Iris detail"),
      new ControllerLayout("RStick \u2194", "Hue rotation"),
      new ControllerLayout("A",             "Reset"),
      new ControllerLayout("B",             "Geometry mode"),
    };
  }
}
