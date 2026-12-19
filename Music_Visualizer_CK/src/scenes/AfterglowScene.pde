// Four ranges remember the spectrum at different depths in time.
class AfterglowScene extends PerformanceShaderScene {
  final float[] ranges = new float[4 * 48];
  float meteorAge, transitAge, transitWait, flight, solarAge, lowFloor;
  int meteorSeed, previousDirection;
  boolean fly;

  AfterglowScene() {
    super("afterglow", "Bass bends starlight, snares send meteors, drops launch a gravity wave.",
      new SceneParam[] {
        new SceneParam("tilt", "Orbit tilt", -0.65, 0.65, 0.24),
        new SceneParam("altitude", "Eclipse height", 0.22, 0.53, 0.395),
        new SceneParam("relief", "Peak height", 0, 2, 1),
        new SceneParam("speed", "Speed", 0, 3, 1),
        new SceneParam("lens", "Zoom", 0.7, 1.45, 1)
      }, "Gravity wave", "Edge-on rings", "Ice age");
  }

  void onEnter() {
    super.onEnter();
    java.util.Arrays.fill(ranges, 0);
    meteorSeed = 0;
    lowFloor = flight = 0;
    previousDirection = analyzer.rotDir;
    resetSky();
  }

  void resetSky() {
    fly = false;
    meteorAge = solarAge = transitAge = 30;
    transitWait = 94;
  }

  void shower() {
    meteorAge = 0;
    meteorSeed = (meteorSeed + 1) % 97;
  }

  void transit() {
    transitAge = 0;
    transitWait = 173;
    shower();
  }

  void onAudioTick() {
    // Cascade at analysis rate so the distant ridges retain older notes.
    for (int i = ranges.length - 1; i >= 0; --i) {
      float target = i < 48 ? constrain(analyzer.spectrum[i], 0, 1) : ranges[i-48];
      ranges[i] = lerp(ranges[i], target, i < 48 ? 0.15 : 0.035);
    }
    // Use the shared major-drop cue, with a bass-onset fallback for live input.
    boolean surge = analyzer.kick.hit && analyzer.bass > max(0.68, lowFloor + 0.32);
    if (previousDirection != analyzer.rotDir || (surge && solarAge > 9)) solarAge = 0;
    previousDirection = analyzer.rotDir;
    lowFloor = lerp(lowFloor, analyzer.bass, 0.025);
    if (analyzer.snare.hit && meteorAge > 2.6) shower();
  }

  void setSceneInputs(float dt) {
    transitWait -= dt;
    if (transitWait <= 0) transit();
    transitAge = min(30, transitAge + dt);
    meteorAge = min(30, meteorAge + dt);
    solarAge = min(30, solarAge + dt);
    flight = lerp(flight, fly ? 1 : 0, 1 - exp(-1.3 * dt));
    program.set("ridge", ranges, 1);
    program.set("sky", meteorAge, (float)meteorSeed, transitAge, flight);
    program.set("shockAge", solarAge);
  }

  void applyController(Controller c) {
    // A bare L3 release still belongs to the global auto-switcher.
    if (c.leftStickClickButton && !c.lbButton &&
        (c.aJustPressed || c.bJustPressed || c.xJustPressed || c.yJustPressed)) {
      c.l3WasChorded = true;
      if (c.aJustPressed) shower();
      if (c.bJustPressed) transit();
      if (c.xJustPressed) fly = !fly;
      if (c.yJustPressed) handleKey('x');
      return;
    }
    super.applyController(c);
  }

  boolean claimsKey(char k) {
    return super.claimsKey(k) || "gGmMnNa".indexOf(k) >= 0;
  }

  void handleKey(char k) {
    super.handleKey(k);
    switch (k) {
      case 'a': pulseAge = 0; break;
      case 'm': case 'M': shower(); break;
      case 'n': case 'N': transit(); break;
      case 'g': case 'G': fly = !fly; break;
      case 'x': resetSky(); break;
    }
  }

  ControllerLayout[] getControllerLayout() {
    ControllerLayout[] guide = super.getControllerLayout();
    int n = guide.length;
    guide = java.util.Arrays.copyOf(guide, n + 4);
    guide[n] = new ControllerLayout("L3+X / G", "Camera sweep");
    guide[n+1] = new ControllerLayout("L3+A / M", "Meteor shower");
    guide[n+2] = new ControllerLayout("L3+B / N", "Moon transit");
    guide[n+3] = new ControllerLayout("L3+Y / x", "Reset");
    return guide;
  }

  String[] getCodeLines() {
    String[] guide = super.getCodeLines();
    guide = java.util.Arrays.copyOf(guide, guide.length + 1);
    guide[guide.length-1] = "g Camera sweep   m Meteors   n Moon transit";
    return guide;
  }
}
