// Four ranges remember the spectrum at different depths in time.
class AfterglowScene extends PerformanceShaderScene {
  final float[] ranges = new float[4 * 48];

  AfterglowScene() {
    super("afterglow", "Bass feeds the eclipse, highs strike the stars, each ridge remembers 48 bands.",
      new SceneParam[] {
        new SceneParam("tilt", "Orbit tilt", -0.55, 0.55, 0.21),
        new SceneParam("altitude", "Eclipse height", 0.18, 0.48, 0.34),
        new SceneParam("relief", "Peak height", 0, 2, 1),
        new SceneParam("speed", "Speed", 0, 3, 1),
        new SceneParam("lens", "Zoom", 0.7, 1.45, 1)
      }, "Solar wave", "Edge-on rings", "Ice age");
  }

  void onEnter() {
    super.onEnter();
    java.util.Arrays.fill(ranges, 0);
  }

  void onAudioTick() {
    // Cascade at analysis rate so the distant ridges retain older notes.
    for (int i = ranges.length - 1; i >= 0; --i) {
      float target = i < 48 ? constrain(analyzer.spectrum[i], 0, 1) : ranges[i-48];
      ranges[i] = lerp(ranges[i], target, i < 48 ? 0.15 : 0.035);
    }
  }

  void setSceneInputs(float dt) {
    program.set("ridge", ranges, 1);
  }
}
