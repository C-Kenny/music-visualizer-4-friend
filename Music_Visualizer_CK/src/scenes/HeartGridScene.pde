class HeartGridScene implements IScene {
  BezierHeart primaryHeart;
  BezierHeart secondaryHeart;

  float heartBeatDecay = 0;    
  float heartHue       = 0;    
  float heartTargetHue = 0;    
  float heartZoom      = 1.0;  
  float heartFocusNX   = 0.0;
  float heartFocusNY   = 0.0;

  // Both sticks are already busy (grid density, zoom+pan), so these live on
  // the triggers instead - still on the SceneParam spine for keyboard/web.
  SceneParam pFlash  = new SceneParam("flash",  "Beat Flash",    0.3, 2.5, 1);
  SceneParam pBreath = new SceneParam("breath", "Breath Amount", 0,   2.5, 1);
  SceneParam[] params = { pFlash, pBreath };

  HeartGridScene() {
    primaryHeart = new BezierHeart(0.0, 0.25, 300);
    secondaryHeart = new BezierHeart(0.0, 0.25, 300);
  }

  void applyController(Controller c) {
    float leftStickNormalizedX = map(c.lx, 0, width, -1, 1);
    config.HEART_COLS = constrain(round(map(leftStickNormalizedX, -1, 1, 3, 15)), 3, 15);

    float rightStickNormalizedX = map(c.rx, 0, width, -1, 1);
    float rightStickNormalizedY = map(c.ry, 0, height, -1, 1);
    float rightStickMagnitude = sqrt(
      rightStickNormalizedX * rightStickNormalizedX
      + rightStickNormalizedY * rightStickNormalizedY
    );
    if (rightStickMagnitude > 0.15) {
      heartZoom = min(heartZoom + 0.02, 3.5);
      heartFocusNX = lerp(heartFocusNX, rightStickNormalizedX, 0.04);
      heartFocusNY = lerp(heartFocusNY, rightStickNormalizedY, 0.04);
    } else {
      heartZoom = max(heartZoom - 0.015, 1.0);
      heartFocusNX *= 0.95;
      heartFocusNY *= 0.95;
    }

    if (c.lt > 0.15) pFlash.nudgeNorm(-0.02 * c.lt);
    if (c.rt > 0.15) pFlash.nudgeNorm( 0.02 * c.rt);
    // Held (not JustPressed) - a sustained modifier, per the held-vs-edge rule.
    if (c.xButton) pBreath.nudgeNorm(-0.02);
    if (c.yButton) pBreath.nudgeNorm( 0.02);
    if (c.aJustPressed) for (SceneParam q : params) q.reset();
  }

  // Moves by elapsed time, so it can draw on every screen refresh.
  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    pg.background(0);

    final float HEART_NATIVE_WIDTH = 831.0;
    final float HEART_NATIVE_HEIGHT = 562.0;
    float baseScale = pg.width / (config.HEART_COLS * HEART_NATIVE_WIDTH);
    float cellH     = HEART_NATIVE_HEIGHT;
    int   rows      = ceil(pg.height / (cellH * baseScale)) + 1;

    float breath = sin(animationFrames() * 0.03) * 12 * pBreath.value;

    if (beatOnce()) {
      heartBeatDecay = 35.0 * pFlash.value;
      heartTargetHue = (heartTargetHue + random(60, 120)) % 360;
    }
    heartBeatDecay *= decay(0.95);

    float hueDiff = heartTargetHue - heartHue;
    if (hueDiff >  180) hueDiff -= 360;
    if (hueDiff < -180) hueDiff += 360;
    heartHue = (heartHue + hueDiff * ease(0.012) + 360) % 360;

    pg.colorMode(HSB, 360, 255, 255);
    color c0 = pg.color(heartHue, 210, 220);
    color c1 = pg.color((heartHue + 180) % 360, 210, 220);
    pg.colorMode(RGB, 255);
    primaryHeart.fillRed = red(c0);
    primaryHeart.fillGreen = green(c0);
    primaryHeart.fillBlue = blue(c0);
    secondaryHeart.fillRed = red(c1);
    secondaryHeart.fillGreen = green(c1);
    secondaryHeart.fillBlue = blue(c1);

    config.HEART_PULSE = breath + heartBeatDecay;

    float focusX = pg.width / 2.0 + heartFocusNX * pg.width  * 0.25;
    float focusY = pg.height / 2.0 + heartFocusNY * pg.height * 0.25;
    pg.pushMatrix();
      pg.translate(focusX, focusY);
      pg.scale(heartZoom);
      pg.translate(-focusX, -focusY);
      for (int row = 0; row < rows; row++) {
        for (int col = 0; col < config.HEART_COLS; col++) {
          float xOff = col * HEART_NATIVE_WIDTH + 443.0;
          float yOff = row * HEART_NATIVE_HEIGHT;
          BezierHeart heart = ((row + col) % 2 == 0) ? primaryHeart : secondaryHeart;
          heart.drawHeart(pg, xOff, yOff, baseScale);
        }
      }
    pg.popMatrix();

    if (config.DRAW_WAVEFORM) {
      drawOscilloscope(pg, focusX, focusY, heartZoom);
    }

    if (heartZoom > 1.05) {
      drawHeartFocus(pg, focusX, focusY);
    }

    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── top-left HUD ──────────────────────────────────────────────────────
    pg.pushStyle();
      float ts = 11 * uiScale(), lh = ts * 1.3, mg = 6 * uiScale();
      pg.fill(0, 140); pg.noStroke(); pg.rectMode(CORNER);
      pg.rect(8, 8, 310 * uiScale(), mg * 2 + lh * 3);
      pg.fill(255, 220, 120); pg.textSize(ts); pg.textAlign(LEFT, TOP);
      pg.text("Heart Grid  (cols: " + config.HEART_COLS + "  zoom: " + nf(heartZoom, 1, 2) + "x)", 12, 8 + mg);
      pg.fill(200, 200, 200);
      pg.text("L \u2194 columns   R stick zoom & pan", 12, 8 + mg + lh);
      pg.text("flash " + nf(pFlash.value,1,2) + " (LT/RT)  breath " + nf(pBreath.value,1,2) + " (X/Y)", 12, 8 + mg + lh * 2);
    pg.popStyle();
  }

  void drawOscilloscope(PGraphics pg, float focusX, float focusY, float zoom) {
    pg.pushStyle();
    pg.stroke(255);
    pg.strokeWeight(1.0);
    pg.noFill();
    int bSize = audio.bufferSize();
    pg.pushMatrix();
      pg.translate(focusX, focusY);
      pg.scale(zoom);
      pg.translate(-focusX, -focusY);
      pg.translate(0, pg.height / 2.0);
      pg.beginShape();
      for (int i = 0; i < bSize; i+=8) {
        float x = map(i, 0, bSize, 0, pg.width);
        float y = audio.leftSample(i) * 150;
        pg.vertex(x, y);
      }
      pg.endShape();
    pg.popMatrix();
    pg.popStyle();
  }

  void drawHeartFocus(PGraphics pg, float focusX, float focusY) {
    pg.pushStyle();
    pg.noFill();
    pg.stroke(255, 100);
    pg.strokeWeight(2);
    pg.ellipse(focusX, focusY, 20, 20);
    pg.line(focusX - 30, focusY, focusX - 10, focusY);
    pg.line(focusX + 10, focusY, focusX + 30, focusY);
    pg.line(focusX, focusY - 30, focusX, focusY - 10);
    pg.line(focusX, focusY + 10, focusX, focusY + 30);
    pg.popStyle();
  }

  void onEnter() {
    background(0);
  }

  void onExit() {}

  void handleKey(char k) {
    if (k == '[') {
      config.HEART_COLS = max(1, config.HEART_COLS - 1);
      return;
    } else if (k == ']') {
      config.HEART_COLS = min(10, config.HEART_COLS + 1);
      return;
    }
    handleParamKey(k);
  }

  SceneParam[] getParams() { return params; }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick ↔", "Grid columns (3–15)"),
      new ControllerLayout("RStick", "Zoom & pan focus point"),
      new ControllerLayout("LT/RT", "Beat flash intensity"),
      new ControllerLayout("X/Y (hold)", "Breath amount down/up"),
      new ControllerLayout("A", "Reset flash/breath to default"),
      new ControllerLayout("[ ]", "Decrease/increase columns")
    };
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Heart Grid Scene ===",
      "// Logic: Bezier-curve hearts in a dynamic grid",
      "cols = lerp(cols, target_cols, 0.1)",
      "beat = onset ? flash : decay"
    };
  }
}
