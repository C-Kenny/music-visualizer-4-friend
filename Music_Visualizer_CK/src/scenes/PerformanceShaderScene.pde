// Shared transport and four physical axes. All controls use the same bounded
// params as phone sliders, so switching input devices keeps the current pose.
abstract class PerformanceShaderScene implements IScene {
  // Motion is timed by dt, so it draws on every display refresh (144 Hz venues).
  boolean rendersEveryFrame() { return true; }
  // The D-pad drives the scene's own controls, not the global background toggles.
  boolean claimsDpad() { return true; }
  final ShaderCanvas canvas = new ShaderCanvas();
  final SceneParam[] knobs;
  final SceneParam[] uniforms;  // Speed is integrated here, not in the shader.
  final String file, mapping, accentLabel, xLabel, yLabel;
  boolean reverse, effectX, effectY;
  float mixX, mixY, pulseAge = 2, direction = 1;
  float tintAngle, glow = 1;
  final String keys = "jkyudferJK";
  PShader program;
  float phase;
  int lastMs;

  PerformanceShaderScene(String file, String mapping, SceneParam[] knobs,
                         String accentLabel, String xLabel, String yLabel) {
    this.accentLabel = accentLabel;
    this.xLabel = xLabel;
    this.yLabel = yLabel;
    this.file = file;
    this.mapping = mapping;
    this.knobs = knobs;
    uniforms = new SceneParam[] { knobs[0], knobs[1], knobs[2], knobs[4] };
  }

  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) {
    onEnter();
    pg.beginDraw();
    try { drawScene(pg); }
    finally { pg.endDraw(); }
  }

  void onEnter() {
    if (program == null) program = loadShader("shaders/" + file + ".glsl");
    pulseAge = 2;
    canvas.restartClock();
    canvas.beatPulse = 0;
    lastMs = millis();
  }
  void onExit() {}

  void drawScene(PGraphics pg) {
    if (program == null) onEnter();
    float dt = frameClock.frameSeconds;   // shared frame clock: nanosecond-exact, capped, pretend time in the speed test
    // Crossfade the two layers and brake through zero when reversing.
    float ease = 1 - exp(-5 * dt);
    mixX = lerp(mixX, effectX ? 1 : 0, ease);
    mixY = lerp(mixY, effectY ? 1 : 0, ease);
    direction = lerp(direction, reverse ? -1 : 1, ease);
    pulseAge = min(2, pulseAge + dt);
    program.set("u_layers", mixX, mixY);
    program.set("u_pulse", pulseAge);
    program.set("u_grade", tintAngle, glow);
    phase += dt * direction * knobs[3].value * (1 + canvas.smoothMid * 1.4);
    program.set("u_phase", phase);
    setSceneInputs(dt);
    pg.pushStyle();
    try {
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      canvas.draw(pg, program, uniforms);
    } finally { pg.popStyle(); }
  }

  void setSceneInputs(float dt) {}

  SceneParam[] getParams() { return knobs; }
  void applyController(Controller c) {
    routeParamsToSticks(c, knobs, false);
    if (c.aJustPressed) pulseAge = 0;
    if (c.bJustPressed) reverse = !reverse;
    // LB + X/Y belong to the global post-processing controls.
    if (!c.lbButton && c.xJustPressed) effectX = !effectX;
    if (!c.lbButton && c.yJustPressed) effectY = !effectY;
    if (c.dpadLeftHeld) tintAngle -= 0.045;
    if (c.dpadRightHeld) tintAngle += 0.045;
    if (c.dpadUpHeld) glow = min(2, glow + 0.025);
    if (c.dpadDownHeld) glow = max(0.2, glow - 0.025);
  }

  boolean claimsKey(char k) { return keys.indexOf(k) >= 0 || "xABDFYUER".indexOf(k) >= 0; }
  void handleKey(char k) {
    int i = keys.indexOf(k);
    if (i >= 0) knobs[i / 2].nudgeNorm(i % 2 == 0 ? -0.05 : 0.05);
    switch (k) {
      case 'A': pulseAge = 0; break;
      case 'B': reverse = !reverse; break;
      case 'D': effectX = !effectX; break;
      case 'F': effectY = !effectY; break;
      case 'Y': tintAngle -= 0.2; break;
      case 'U': tintAngle += 0.2; break;
      case 'E': glow = max(0.2, glow - 0.1); break;
      case 'R': glow = min(2, glow + 0.1); break;
      case 'x':
        for (SceneParam p : knobs) p.reset();
        reverse = effectX = effectY = false;
        pulseAge = 2;
        tintAngle = 0;
        glow = 1;
        break;
    }
  }
  String[] getCodeLines() {
    return new String[] {file + ".glsl", mapping,
      "j/k " + knobs[0].label + "   y/u " + knobs[1].label,
      "d/f " + knobs[2].label + "   e/r Speed   J/K " + knobs[4].label,
      "A " + accentLabel + "   B Reverse   D " + xLabel + "   F " + yLabel,
      "Y/U Hue   E/R Glow   x Reset"};
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick", knobs[0].label + " / " + knobs[1].label),
      new ControllerLayout("RStick", knobs[2].label + " / Speed"),
      new ControllerLayout("LT", knobs[4].label + " -"),
      new ControllerLayout("RT", knobs[4].label + " +"),
      new ControllerLayout("D-pad", "Hue / glow"),
      new ControllerLayout("A", accentLabel),
      new ControllerLayout("B", "Reverse"),
      new ControllerLayout("X", xLabel),
      new ControllerLayout("Y", yLabel)
    };
  }
}
