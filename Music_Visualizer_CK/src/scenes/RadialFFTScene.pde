// Radial FFT Scene - state 11
//
// The full FFT spectrum arranged as a circle of tapered spikes.
// Each bar is a filled triangle - wide at the inner ring, pointing outward - 
// so high-energy bands look like sunbeams or teeth rather than rectangles.
// A mirror ring on the inside creates a symmetrical sun/eye shape.
// The whole disc rotates slowly; on beat it pulses outward and snaps back.
//
// Audio mapping:
//   Each FFT band     → its bar's length and brightness
//   Bass (inner bars) → overall scale pulse on beat
//   Mid               → rotation speed
//   High              → glow halo intensity
//   Beat              → outward scale burst + hue snap
//
// Controller:
//   L Stick ↕   → bar scale multiplier
//   R Stick ↕   → rotation speed
//   R Stick ↔   → inner/outer ring gap (spread)
//   A           → manual beat burst
//   Y           → cycle colour palette

class RadialFFTScene implements IScene {

  float rotation   = 0.0;
  float rotSpeed   = 0.001;   // signed: positive=CW, negative=CCW
  float scaleMult  = 1.0;
  float beatPulse  = 0.0;   // decaying outward burst on beat
  float spread     = 1.0;   // inner/outer ring gap multiplier
  float hueShift   = 0.0;
  int   palette    = 0;     // 0=spectrum, 1=heat, 2=ice, 3=mono

  // Smoothed per-band amplitudes to avoid flicker
  float[] smoothAmp;
  boolean initialised = false;

  RadialFFTScene() {}

  // Moves by elapsed time, so it can draw on every screen refresh.
  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    // ── Init smoothed array on first call ──
    if (!initialised) {
      smoothAmp = new float[analyzer.spectrum.length];
      initialised = true;
    }

    // ── Audio ──────────────────────────────────────────────────────────────
    // The analyser reserves 48 slots, but the FFT can supply fewer.
    int N = analyzer.spectrum.length;
    if (audio != null && audio.fft != null) N = min(N, audio.fft.avgSize());
    float rawBass = analyzer.bass;
    float rawMid  = analyzer.mid;
    float rawHigh = analyzer.high;

    float smoothing = ease(0.25);
    for (int i = 0; i < N; i++) {
      float raw = analyzer.spectrum[i];
      smoothAmp[i] = lerp(smoothAmp[i], raw * scaleMult, smoothing);
    }

    boolean isBeat = beatOnce();
    if (isBeat) {
      beatPulse = 1.0;
      hueShift  = (hueShift + random(40, 90)) % 360;
    }
    beatPulse *= decay(0.88);

    rotation += stepAt60(rotSpeed + (rotSpeed >= 0 ? 1 : -1) * rawMid * 0.00008);

    // ── Background ─────────────────────────────────────────────────────────
    pg.background(4, 6, 16);

    // Dark radial gradient from center
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();
    float cx = pg.width / 2.0, cy = pg.height / 2.0;
    float sizePx = min(pg.width, pg.height);
    float innerR = sizePx * 0.12 * spread;
    float inner = innerR + beatPulse * sizePx * 0.04;
    float reach = sizePx * 0.46 - innerR;
    float halfW = TWO_PI / N * 0.42;
    float treble = constrain(rawHigh, 0, 1);
    float coreHue = getBarHue(0);

    pg.pushMatrix();
    pg.translate(cx, cy);
    // Soft light falls away continuously behind the mirrored spectrum.
    radialLight(pg, sizePx * 0.68, 240, 120, 50 + rawBass * 20);
    radialLight(pg, inner * 1.65, coreHue, 190, 48 + treble * 44);

    pg.rotate(rotation);
    pg.beginShape(TRIANGLES);
    for (int i = 0; i < N; i++) {
      float ang = TWO_PI * i / N;
      float gain = smoothAmp[i];
      // Use linear gain up to half height, then roll off so even
      // maximum stick gain leaves room for the beat at the screen edge.
      if (gain > 0.5) gain = 1 - 0.25 / gain;
      float barLen = reach * gain;
      float outer = inner + barLen;
      float mirror = max(inner * 0.32, inner - barLen * 0.45);
      float hue = getBarHue((float)i / max(1, N - 1));
      float sat = 200 + treble * 55;
      float x1 = cos(ang - halfW) * inner, y1 = sin(ang - halfW) * inner;
      float x2 = cos(ang + halfW) * inner, y2 = sin(ang + halfW) * inner;
      float dx = cos(ang), dy = sin(ang);

      // A bright ridge at the shared base fades to saturated tips.
      pg.fill(hue, 100 - beatPulse * 55, 255, 215);
      pg.vertex(x1, y1);
      pg.vertex(x2, y2);
      pg.fill(hue, sat, 185 + gain * 70, 210);
      pg.vertex(dx * outer, dy * outer);
      pg.fill(hue, sat, 215, 170);
      pg.vertex(x1, y1);
      pg.vertex(x2, y2);
      pg.fill(hue, sat, 120, 55);
      pg.vertex(dx * mirror, dy * mirror);
    }
    pg.endShape();

    float glowR = innerR * (0.70 + constrain(rawBass, 0, 1) * 0.15 + beatPulse * 0.12);
    radialLight(pg, glowR, coreHue, 165, 125 + beatPulse * 55);
    radialLight(pg, glowR * 0.42, coreHue, 35, 240);

    pg.popMatrix();

    pg.colorMode(RGB, 255);

    // ── HUD ────────────────────────────────────────────────────────────────
    sceneHUD(pg, "Radial FFT (" + N + " bands)", new String[]{
      "Palette: " + palNames[palette] + " (Y cycle)",
      "Scale: " + nf(scaleMult, 1, 2) + " (L up/down)",
      "Spin: " + nf(rotSpeed, 1, 4) + " (R up/down, r reverse)",
      "Spread: " + nf(spread, 1, 2) + " (R left/right, A burst)"
    });

    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  final String[] palNames = {"Spectrum", "Heat", "Ice", "Mono"};

  void radialLight(PGraphics pg, float radius, float hue, float sat, float opacity) {
    pg.beginShape(TRIANGLE_FAN);
    pg.fill(hue, sat, 255, opacity);
    pg.vertex(0, 0);
    pg.fill(hue, sat, 255, 0);
    for (int i = 0; i <= 64; i++) {
      float angle = TWO_PI * i / 64;
      pg.vertex(radius * cos(angle), radius * sin(angle));
    }
    pg.endShape();
  }

  float getBarHue(float t) {
    switch (palette) {
      case 1:  return map(t, 0, 1, 0,   55);   // heat: red→yellow
      case 2:  return map(t, 0, 1, 175, 255);  // ice: cyan→violet
      case 3:  return 160;                       // mono: blue-green
      default: return (hueShift + t * 270) % 360; // spectrum sweep
    }
  }

  void reverseDirection() {
    rotSpeed = -rotSpeed;
  }

  void adjustSpeed(float delta) {
    rotSpeed = constrain(rotSpeed + delta, -0.015, 0.015);
  }

  // ── Controller ─────────────────────────────────────────────────────────────

  void applyController(Controller c) {
    // L stick ↕ = scale multiplier
    float ly = map(c.ly, 0, height, -1, 1);
    scaleMult = map(ly, -1, 1, 3.0, 0.3);

    // R stick ↕ = rotation speed (center=stop, up=CW, down=CCW), ↔ = spread
    float ry = map(c.ry, 0, height, -1, 1);
    float rx = map(c.rx, 0, width,  -1, 1);
    if (abs(ry) < 0.12) {
      rotSpeed = 0;
    } else {
      rotSpeed = map(ry, -1, 1, -0.012, 0.012);
    }
    spread = map(rx, -1, 1, 0.6, 1.6);

    if (c.aJustPressed) beatPulse = 1.0;
    if (c.yJustPressed) palette = (palette + 1) % 4;
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Radial FFT Controls ===",
      "",
      "L Stick ↕    bar scale",
      "R Stick ↕    rotation speed + direction (center=stop)",
      "r            reverse spin direction",
      "R Stick ↔    inner ring spread",
      "",
      "A            manual beat burst",
      "Y            cycle palette",
      "             (Spectrum/Heat/Ice/Mono)",
      "",
      "LB / RB      prev / next scene",
      "` (backtick) toggle this overlay",
      "",
      "=== Audio ===",
      "Each band    its spike length",
      "Bass         scale pulse on beat",
      "Mid          rotation speed",
      "High         glow halo",
      "Beat         outward burst + hue snap",
    };
  }

  void onEnter() {
    background(4, 6, 16);
  }

  void onExit() {}

  void handleKey(char k) {
    if (k == 'r' || k == 'R') reverseDirection();
    else if (k == '[') adjustSpeed(-0.001);
    else if (k == ']') adjustSpeed(0.001);
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
