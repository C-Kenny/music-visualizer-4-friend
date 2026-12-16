class GlassChoirScene extends PerformanceShaderScene {
  GlassChoirScene() {
    super("glass_choir", "Bass opens the braid, beats flex the glass, highs catch the edges.", new SceneParam[] {
      new SceneParam("twist", "Twist", -2, 2, 0.6),
      new SceneParam("size", "Scale", 0.55, 1.45, 1.0),
      new SceneParam("fold", "Fold", 0.1, 1.5, 0.85),
      new SceneParam("speed", "Speed", 0, 2.5, 1),
      new SceneParam("lens", "Ribbon width", 0.35, 2.4, 1)
    }, "Resonate", "Six petals", "Prism echoes");
  }

  float bassFlow, midFlow, highFlow, beatFlow;

  void onEnter() {
    super.onEnter();
    bassFlow = midFlow = highFlow = beatFlow = 0;
  }

  // A second low pass rounds the attack, including the canvas beat impulse.
  void setSceneInputs(float dt) {
    float follow = 1-exp(-6*dt);
    bassFlow = lerp(bassFlow, canvas.smoothBass, follow);
    midFlow = lerp(midFlow, canvas.smoothMid, follow);
    highFlow = lerp(highFlow, canvas.smoothHigh, 1-exp(-10*dt));
    beatFlow = lerp(beatFlow, canvas.beatPulse, 1-exp(-12*dt));
    program.set("flow", bassFlow, midFlow, highFlow, beatFlow);
  }
}
