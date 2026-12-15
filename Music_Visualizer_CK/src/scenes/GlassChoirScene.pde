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
}
