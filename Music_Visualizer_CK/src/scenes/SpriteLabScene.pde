/**
 * SpriteLabScene - the gallery of maths-drawn sea creatures.
 *
 * Two shelves: New Zealand on top, Canada's Pacific coast below. Each
 * creature is a formula from MathSprites, animated by one running phase
 * number. This is the proving ground: once these look right they get
 * placed into full underwater scenes.
 *
 *   bass  - bigger swim strokes and jelly pulses
 *   beat  - jellyfish squeeze, starfish spin kick
 *   high  - lighter, quicker flutter
 *
 * Keys: f = feature the next creature full screen, r = back to the gallery,
 * e = show or hide the names (hidden to start, so you can guess first).
 */
class SpriteLabScene implements IScene {
  MathSprites sprites = new MathSprites();

  // Colours are written as 0xAARRGGBB.
  final int SEA_TOP    = 0xFF0A3550;
  final int SEA_BOTTOM = 0xFF03101F;
  final float PHASE_PER_SECOND = 3.2;
  final float FEATURE_EASE = 0.08;

  float phase = 0, smoothBass = 0, smoothHigh = 0, beatKick = 0, featureAmount = 0;
  int lastMs = -1;
  int featured = -1;        // -1 gallery, otherwise index of featured creature
  boolean showNames = false; // names start hidden: guess first, then press E to reveal

  FishLook snapper, blueCod, salmon, rockfish;

  // The creatures in drawing order: [shelf][column]. Names are for labels.
  String[] names = { "Snapper", "Blue cod", "Paua shell", "Kina star",
                     "Pacific salmon", "Yelloweye rockfish", "Moon jellyfish", "Ochre sea star", "Bull kelp" };
  // Column positions: NZ shelf has 4, Canada shelf has 5.
  int[] shelfOf = { 0, 0, 0, 0, 1, 1, 1, 1, 1 };

  void onEnter() {
    // (depth, backBulge, noseSharp, tailLength, tailSpread, body, belly, fin)
    snapper  = new FishLook(0.30, 0.55, 0.75, 0.28, 0.28, 0xFFD9707A, 0xFFF4CFC4, 0xFFC4545F);
    blueCod  = new FishLook(0.22, 0.50, 0.60, 0.22, 0.20, 0xFF5E7FA0, 0xFFB5C6D6, 0xFF456482);
    salmon   = new FishLook(0.18, 0.50, 0.55, 0.24, 0.20, 0xFF8EA6B4, 0xFFE6EEF2, 0xFF5E7686);
    salmon.stripes = 0;
    rockfish = new FishLook(0.30, 0.55, 0.90, 0.24, 0.25, 0xFFE0782C, 0xFFF3C58E, 0xFFB45614);
    rockfish.stripes = 3;
    lastMs = -1;
  }
  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    int now = millis();
    float dt = lastMs < 0 ? 0 : min((now - lastMs) / 1000.0, 0.1);
    lastMs = now;
    smoothBass = lerp(smoothBass, analyzer.bass, ease(0.10));
    smoothHigh = lerp(smoothHigh, analyzer.high, ease(0.10));
    beatKick *= decay(0.90);
    if (beatOnce()) beatKick = 1.0;
    phase += dt * PHASE_PER_SECOND * (1.0 + 0.7 * smoothHigh);
    featureAmount = lerp(featureAmount, featured >= 0 ? 1 : 0, ease(FEATURE_EASE));

    drawWater(pg);
    float shelfHeight = pg.height * 0.5;
    int[] seen = new int[2];
    for (int i = 0; i < names.length; i++) {
      int shelf = shelfOf[i];
      int shelfCount = (shelf == 0) ? 4 : 5;
      float x = pg.width * (seen[shelf] + 0.5) / shelfCount;
      float y = shelfHeight * (shelf + 0.5) + 10 * sin(phase * 0.4 + i);
      seen[shelf]++;
      float size = min(pg.width / (shelfCount + 0.3), shelfHeight * 0.8) * 0.62;
      float focus = (i == featured) ? featureAmount : 0;
      float hide = (featured >= 0 && i != featured) ? featureAmount : 0;
      if (hide > 0.98) continue;
      pg.pushMatrix();
      pg.translate(lerp(x, pg.width * 0.5, focus), lerp(y, pg.height * 0.5, focus));
      float zoom = lerp(1, 2.3, focus);
      pg.scale(zoom * (1 - hide));
      drawCreature(pg, i, size, i * 1.7);
      pg.popMatrix();
      if (showNames && hide < 0.5) drawLabel(pg, names[i], lerp(x, pg.width * 0.5, focus), lerp(y, pg.height * 0.5, focus) + size * 0.65 * lerp(1, 2.3, focus));
    }
  }

  void drawCreature(PGraphics pg, int index, float size, float offset) {
    float effort = constrain(smoothBass * 1.4, 0, 1);
    float p = phase + offset;
    switch (index) {
      case 0: sprites.fish(pg, snapper, size, p, effort); break;
      case 1: sprites.fish(pg, blueCod, size, p, effort); break;
      case 2: sprites.shell(pg, size, 0.18, 0xFF8FD6C8, 0xFF2E6F73, 2.6); break;
      case 3: pg.rotate(phase * 0.1 + beatKick * 0.3); sprites.starfish(pg, size * 0.9, 5, 0, 0xFFD64A6A, 0xFFFFD9A0); break;
      case 4: sprites.fish(pg, salmon, size, p, effort); break;
      case 5: sprites.fish(pg, rockfish, size * 0.85, p, effort); break;
      case 6: sprites.jellyfish(pg, size * 1.1, p, beatKick, 0x88D9E8FF, 0xFFBFD8FF, 9); break;
      case 7: pg.rotate(-phase * 0.05 + beatKick * 0.25); sprites.starfish(pg, size * 0.9, 5, 0, 0xFFE0792A, 0xFFFFE0B0); break;
      case 8: pg.translate(0, size * 0.55); sprites.kelp(pg, size * 1.1, p * 0.6, 0.18 + 0.15 * smoothBass, 0xFF8A6A1A, 0xFFB38A28); break;
    }
  }

  void drawWater(PGraphics pg) {
    pg.noStroke();
    int bands = 24;
    for (int b = 0; b < bands; b++) {
      pg.fill(lerpColor(SEA_TOP, SEA_BOTTOM, b / float(bands - 1)));
      pg.rect(0, pg.height * b / bands, pg.width, pg.height / bands + 1);
    }
  }

  void drawLabel(PGraphics pg, String text, float x, float y) {
    pg.pushStyle();
    pg.fill(220, 235, 250, 200);
    pg.textAlign(CENTER, TOP);
    pg.textSize(pg.height * 0.026);
    pg.text(text, x, y);
    pg.popStyle();
  }

  void applyController(Controller c) {
    if (c.aJustPressed) nextFeature();
    if (c.bJustPressed) featured = -1;
    if (c.yJustPressed) showNames = !showNames;
  }
  void handleKey(char k) {
    if (k == 'f' || k == 'F') nextFeature();
    else if (k == 'r' || k == 'R') featured = -1;
    else if (k == 'e' || k == 'E') showNames = !showNames;
  }
  void nextFeature() { featured = (featured + 1) % names.length; }

  String[] getCodeLines() {
    return new String[] {
      "=== Sprite Lab ===",
      "fish body: height(u) = depth * sin(pi * u^nose)",
      "swim wave: bend(u) = amp * u^2 * sin(2 pi k u - phase)",
      "shell:     r = a * e^(b * theta)",
      "star:      r = R * (f + (1-f) * |cos(n * theta / 2)|^s)",
      "jelly:     bell = half ellipse, squeezed by sin(phase)",
      "kelp:      lean(y) = sway * y^1.3 * sin(3y - phase)"
    };
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A Button", "Feature next creature"),
      new ControllerLayout("B Button", "Back to gallery"),
      new ControllerLayout("Y Button", "Show / hide names (E)")
    };
  }
}
