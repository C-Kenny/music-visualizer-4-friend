// Halo 2 Logo Mask Scene - state 9
//
// The Halo 2 logo is used as a mask so that plasma/color effects
// show only through the logo shape. The rest of the screen stays dark.
//
// Keyboard controls (active when STATE == 9):
//   B - cycle background effect (plasma, polar plasma, solid color)
//   Up / Down - increase / decrease pulse sensitivity
//
// The logo must be at:  data/images/halo2_logo.gif
// It should be black logo on white (or white logo on black) - both work,
// the scene auto-detects and inverts if needed.

class Halo2LogoScene implements IScene {

  PImage logo;          // original logo image
  PImage maskImg;       // white-where-logo-is mask
  PGraphics canvas;     // off-screen buffer that gets masked each frame
  // The masked copy of canvas, reused every frame. A fresh canvas.get() each
  // frame made a new image, so the GPU uploaded a brand-new texture per frame
  // (the soak test saw hundreds of GL objects pile up per visit).
  PImage maskedFrame;

  // Render at reduced resolution then scale up - avoids per-pixel Java loop bottleneck.
  // RENDER_SCALE = 4 means 1/16th the pixels (e.g. 640×360 instead of 2560×1440).
  final int RENDER_SCALE = 4;
  int rW, rH;  // actual render dimensions

  // logo placement (in screen coords; divide by RENDER_SCALE for render coords)
  float logoX, logoY;
  float logoW, logoH;

  // beat pulse
  float currentScale   = 1.0;
  float targetScale    = 1.0;

  // A/Y/B already have jobs (manual pulse / cycle bg), so only the RStick is
  // free for nudge-style knobs; the LStick keeps its existing absolute
  // "push up = stronger pulse" feel by writing straight into pPulse.value.
  SceneParam pPulse    = new SceneParam("pulse",    "Pulse Sensitivity", 0.05, 1.0, 0.35);
  SceneParam pHueSpeed = new SceneParam("hueSpeed", "Hue Speed",         0,    2.0, 1);
  SceneParam pGlow     = new SceneParam("glow",     "Beat Glow",         0.3,  2.0, 1);
  SceneParam[] params = { pPulse, pHueSpeed, pGlow };

  // background mode: 0 = plasma color sweep, 1 = polar-style, 2 = solid pulse
  int bgMode = 0;

  // colour state
  float hueShift = 0;

  boolean loaded = false;

  // ── constructor ───────────────────────────────────────────────────────────

  Halo2LogoScene() {
    logo = loadImage("images/halo2_logo.gif");
    if (logo == null || logo.width == 0) {
      println("Halo2LogoScene: could not load data/images/halo2_logo.png");
      return;
    }

    // Initial scale-up values
    rW = width  / RENDER_SCALE;
    rH = height / RENDER_SCALE;

    // Scale logo to fit ~82% of the shorter screen dimension, keep aspect ratio
    float sc = min(width * 0.82, height * 0.82) / max(logo.width, logo.height);
    logoW = logo.width  * sc;
    logoH = logo.height * sc;
    logoX = (width  - logoW) / 2.0;
    logoY = (height - logoH) / 2.0;

    buildMask();

    canvas = createGraphics(rW, rH);
    loaded = true;
  }

  // Build a grayscale mask where the logo pixels are WHITE (visible)
  // and the background is BLACK (hidden).
  // Built at render resolution (rW × rH) to match the canvas.
  void buildMask() {
    int mW = rW;
    int mH = rH;

    // Logo dimensions and position scaled to render resolution
    int lw = max(1, (int)(logoW / RENDER_SCALE));
    int lh = max(1, (int)(logoH / RENDER_SCALE));
    int ox = (int)(logoX / RENDER_SCALE);
    int oy = (int)(logoY / RENDER_SCALE);

    PImage resized = logo.copy();
    resized.resize(lw, lh);
    resized.loadPixels();

    // Auto-detect: sample a corner to decide if background is light or dark
    boolean invertNeeded = brightness(resized.pixels[0]) > 128;

    maskImg = createImage(mW, mH, RGB);
    maskImg.loadPixels();

    for (int i = 0; i < maskImg.pixels.length; i++) {
      maskImg.pixels[i] = color(0);
    }

    for (int y = 0; y < lh; y++) {
      for (int x = 0; x < lw; x++) {
        int srcIdx = y * lw + x;
        int dstIdx = (oy + y) * mW + (ox + x);
        if (dstIdx < 0 || dstIdx >= maskImg.pixels.length) continue;
        float b = brightness(resized.pixels[srcIdx]);
        if (invertNeeded) b = 255 - b;
        maskImg.pixels[dstIdx] = color(b);
      }
    }

    maskImg.updatePixels();
  }

  // ── getCodeLines ──────────────────────────────────────────────────────────

  String[] getCodeLines() {
    return new String[] {
      "=== Halo 2 Logo Mask ===",
      "",
      "// Logo PNG loaded as a stencil mask",
      "mask: white = show effect, black = hide",
      "",
      "// Each frame:",
      "1. render colour effect to off-screen canvas",
      "2. apply logo mask  →  only logo shape visible",
      "3. draw masked canvas onto black background",
      "",
      "// Beat response:",
      "scale pulses up on onset, eases back to 1.0",
      "hue shifts continuously with mid frequency",
      "",
      "// Controls: B = cycle bg mode",
      "//           Up/Down or LStick = pulse sensitivity",
      "//           RStick = hue speed / beat glow"
    };
  }

  // ── main draw ─────────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    if (!loaded) {
      pg.background(0);
      pg.fill(255, 0, 0);
      pg.textAlign(CENTER, CENTER);
      pg.textSize(20 * uiScale());
      pg.text("Missing: data/images/halo2_logo.gif", pg.width/2.0, pg.height/2.0);
      return;
    }

    // --- dynamic resize check ---------------------------------------------
    if (pg.width != rW * RENDER_SCALE || pg.height != rH * RENDER_SCALE) {
      rW = pg.width  / RENDER_SCALE;
      rH = pg.height / RENDER_SCALE;
      float sc = min(pg.width * 0.82, pg.height * 0.82) / max(logo.width, logo.height);
      logoW = logo.width  * sc;
      logoH = logo.height * sc;
      logoX = (pg.width  - logoW) / 2.0;
      logoY = (pg.height - logoH) / 2.0;
      buildMask();
      canvas = createGraphics(rW, rH);
    }

    // --- audio analysis ---------------------------------------------------
    float bass  = analyzer.bass;
    float mid   = analyzer.mid;
    float high  = analyzer.high;
    boolean isBeat = beatOnce();

    // --- beat pulse -------------------------------------------------------
    if (isBeat) {
      targetScale = 1.0 + pPulse.value * constrain(bass / 5.0, 0.3, 1.0);
    }
    currentScale += (targetScale - currentScale) * ease(0.18);
    targetScale  += (1.0 - targetScale) * ease(0.08);

    // --- hue shift driven by mids ----------------------------------------
    hueShift = (hueShift + stepAt60((mid * 0.4 + 0.3) * pHueSpeed.value)) % 360;

    // --- render effect into off-screen canvas ----------------------------
    canvas.beginDraw();
    drawBackground(canvas, bass, mid, high, isBeat);
    canvas.endDraw();

    // Apply logo mask to canvas
    if (maskedFrame == null || maskedFrame.width != canvas.width || maskedFrame.height != canvas.height) {
      maskedFrame = createImage(canvas.width, canvas.height, ARGB);
    }
    canvas.loadPixels();
    maskedFrame.loadPixels();
    System.arraycopy(canvas.pixels, 0, maskedFrame.pixels, 0, canvas.pixels.length);
    maskedFrame.updatePixels();
    maskedFrame.mask(maskImg);   // sets alpha from the logo, marks the texture for update
    PImage frame = maskedFrame;

    // --- composite onto black screen -------------------------------------
    pg.background(0);

    pg.pushMatrix();
      pg.translate(pg.width / 2.0, pg.height / 2.0);
      pg.scale(currentScale);
      pg.translate(-pg.width / 2.0, -pg.height / 2.0);
      pg.image(frame, 0, 0, pg.width, pg.height);  // scale rW×rH up to full screen
    pg.popMatrix();

    // Subtle outer glow ring on beat
    if (currentScale > 1.02) {
      pg.pushStyle();
        pg.colorMode(HSB, 360, 255, 255, 255);
        pg.noFill();
        float glowAlpha = map(currentScale, 1.0, 1.0 + pPulse.value, 0, 180) * pGlow.value;
        pg.stroke(hueShift, 200, 255, glowAlpha);
        pg.strokeWeight(6);
        pg.ellipse(pg.width / 2.0, pg.height / 2.0,
                logoW * currentScale * 1.05,
                logoH * currentScale * 1.05);
        pg.strokeWeight(2);
        pg.stroke(hueShift, 150, 255, glowAlpha * 0.5);
        pg.ellipse(pg.width / 2.0, pg.height / 2.0,
                logoW * currentScale * 1.12,
                logoH * currentScale * 1.12);
        pg.colorMode(RGB, 255);
      pg.popStyle();
    }

    drawHUD(pg, bass, mid, high);
    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  // ── background modes ──────────────────────────────────────────────────────

  void drawBackground(PGraphics g, float bass, float mid, float high, boolean isBeat) {
    g.colorMode(HSB, 360, 255, 255, 255);
    switch (bgMode) {
      case 0: drawPlasmaSweep(g, bass, mid, high); break;
      case 1: drawRadialBurst(g, bass, mid, high); break;
      case 2: drawSolidPulse(g,  bass, mid, high, isBeat); break;
    }
    g.colorMode(RGB, 255);
  }

  // Scrolling plasma-style colour sweep - rendered at rW×rH for performance
  void drawPlasmaSweep(PGraphics g, float bass, float mid, float high) {
    g.loadPixels();
    float t = animationFrames() * 0.015;
    for (int y = 0; y < rH; y++) {
      for (int x = 0; x < rW; x++) {
        float nx = x / (float) rW;
        float ny = y / (float) rH;
        float v  = sin(nx * 6 + t + bass * 0.4)
                 + sin(ny * 4 - t * 0.7 + mid * 0.3)
                 + sin((nx + ny) * 5 + t * 1.3 + high * 0.2);
        float h = (hueShift + v * 40) % 360;
        float s = 200 + high * 8;
        float b = 200 + bass * 10;
        g.pixels[y * rW + x] = g.color(h, constrain(s,0,255), constrain(b,0,255));
      }
    }
    g.updatePixels();
  }

  // Radial burst from center - rendered at rW×rH for performance
  void drawRadialBurst(PGraphics g, float bass, float mid, float high) {
    g.loadPixels();
    float cx = rW / 2.0;
    float cy = rH / 2.0;
    float t  = animationFrames() * 0.02;
    for (int y = 0; y < rH; y++) {
      for (int x = 0; x < rW; x++) {
        float dx = x - cx;
        float dy = y - cy;
        float r  = sqrt(dx*dx + dy*dy);
        float a  = atan2(dy, dx);
        // multiply r by RENDER_SCALE so spatial frequency matches full-res version
        float v  = sin(r * 0.04 * RENDER_SCALE - t * 2 + bass * 0.5)
                 + sin(a * 3                    + t     + mid  * 0.4);
        float h  = (hueShift + v * 50) % 360;
        g.pixels[y * rW + x] = g.color(h, 220, 230 + high * 5);
      }
    }
    g.updatePixels();
  }

  // Solid colour that shifts on beat
  void drawSolidPulse(PGraphics g, float bass, float mid, float high, boolean isBeat) {
    float h = hueShift;
    float s = 200 + mid * 5;
    float b = 180 + bass * 15;
    g.background(g.color(h % 360, constrain(s,0,255), constrain(b,0,255)));
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  void drawHUD(PGraphics pg, float bass, float mid, float high) {
    String[] bgNames = {"Plasma Sweep", "Radial Burst", "Solid Pulse"};
    pg.pushStyle();
      float ts = 11 * uiScale();
      float lh = ts * 1.3;
      float margin = 4 * uiScale();
      pg.fill(0, 140);
      pg.noStroke();
      pg.rectMode(CORNER);
      pg.rect(8, 8, 250 * uiScale(), margin + lh * 5);
      pg.fill(255);
      pg.textSize(ts);
      pg.textAlign(LEFT, TOP);
      pg.text("Scene: Halo 2 Logo",                              12, 8 + margin);
      pg.text("bg: "    + bgNames[bgMode] + "  (B to cycle)",   12, 8 + margin + lh);
      pg.text("pulse: " + nf(pPulse.value, 1, 2) + "  Up/Down or LStick",    12, 8 + margin + lh*2);
      pg.text("hue speed: " + nf(pHueSpeed.value,1,2) + "  glow: " + nf(pGlow.value,1,2) + "  RStick", 12, 8 + margin + lh*3);
      pg.text("bass/mid/high: " + nf(bass,1,1) + " / " + nf(mid,1,1) + " / " + nf(high,1,1), 12, 8 + margin + lh*4);
    pg.popStyle();
  }

  // ── controls ──────────────────────────────────────────────────────────────

  void cycleBgMode() {
    bgMode = (bgMode + 1) % 3;
  }

  void adjustPulseSens(float delta) {
    pPulse.set(constrain(pPulse.value + delta, 0.05, 1.0));
  }

  SceneParam[] getParams() { return params; }

  void applyController(Controller c) {
    // L Stick ↕ → pulse sensitivity (up = stronger pulse) - absolute, not a nudge
    float ly = map(c.ly, 0, height, -1, 1);
    pPulse.set(map(ly, -1, 1, 1.0, 0.05));

    // R Stick → hue speed / beat glow (nudge-style)
    float dz = 0.12;
    float rx = (c.rx - width  * 0.5) / (width  * 0.5);
    float ry = (c.ry - height * 0.5) / (height * 0.5);
    if (abs(rx) > dz) pHueSpeed.nudgeNorm(rx * 0.02);
    if (abs(ry) > dz) pGlow.nudgeNorm(-ry * 0.02);

    // Y button → cycle background mode (B is global blend mode, so use Y here)
    if (c.yJustPressed) cycleBgMode();

    // A button → trigger a manual scale pulse
    if (c.aJustPressed) targetScale = 1.0 + pPulse.value * 0.9;
  }

  void onEnter() {
    background(0);
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void handleKey(char k) {
    if (k == 'b' || k == 'B') { cycleBgMode(); return; }
    if (k == CODED) {
      if (keyCode == UP)   { adjustPulseSens(0.05); return; }
      if (keyCode == DOWN) { adjustPulseSens(-0.05); return; }
    }
    handleParamKey(k);
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Manual scale pulse"),
      new ControllerLayout("Y", "Cycle background mode"),
      new ControllerLayout("LStick ↕", "Pulse sensitivity"),
      new ControllerLayout("RStick ↔", "Hue speed"),
      new ControllerLayout("RStick ↕", "Beat glow intensity"),
    };
  }
}
