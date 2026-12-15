class MirrorTideScene extends PerformanceShaderScene {
  MirrorTideScene() {
    super("mirror_tide", "Bass lifts the swell, beats ripple across the water, highs light the foam.", new SceneParam[] {
      new SceneParam("pan", "Sun X", -0.52, 0.52, 0.12),
      new SceneParam("lift", "Sun height", 0.04, 0.35, 0.19),
      new SceneParam("swell", "Swell", 0.15, 2.0, 0.85),
      new SceneParam("speed", "Speed", 0, 2.5, 1),
      new SceneParam("lens", "Zoom", 0.7, 2.2, 1)
    }, "Lure ripple", "Eclipse", "Aurora");
  }

  // Remember the boat position at emission as a phase, so a speeding or
  // reversing boat cannot drag an expanding ring along with it.
  float lureAge, bowAge, lurePhase, bowPhase, castPhase;

  // Crew and fishing run forward even when drift is stopped or reversed.
  float dance, accent, fishing, releasePhase;

  void onEnter() {
    super.onEnter();
    dance = accent = 0;
    fishing = 0;
    lurePhase = bowPhase = releasePhase = phase;
    lureAge = 0;
    bowAge = 0.84;
  }

  void setSceneInputs(float dt) {
    // Ease the beat envelope instead of snapping the joints on each onset.
    accent = lerp(accent, canvas.beatPulse, 1 - exp(-8 * dt));
    dance += dt * (2.55 + 1.4 * accent + 0.65 * canvas.smoothMid);
    float before = fishing;
    fishing = (fishing + dt) % 12;
    if (before < 7 && fishing >= 7) releasePhase = phase;
    program.set("u_crew", dance, accent, fishing, releasePhase);
    lureAge += dt;
    bowAge += dt;
    if (lureAge >= 3) { lureAge -= 3; lurePhase = phase; }
    if (bowAge >= 3) { bowAge -= 3; bowPhase = phase; }
    if (pulseAge <= dt) castPhase = phase;
    program.set("u_emission", lurePhase, bowPhase, castPhase);
    program.set("u_age", lureAge, bowAge);
  }
}
