// Particle Fountain - state 8
// Physics-based particles driven by bass / mid / high frequencies.
// Press '8' to switch to this scene.
//
// Keyboard controls (active when STATE == 8):
//   Mouse move - aim the fountain toward the cursor
//   Mouse click - burst explosion at click position
//   Space - manual burst from fountain origin
//   W A S D - nudge emission origin around the screen
//   Up / Down - increase / decrease gravity
//   [ / ] - narrow / widen emission spread cone

class Particle {
  float x, y;         // position
  float vx, vy;       // velocity
  float life;         // 1.0 = just born, 0.0 = dead
  float lifeDecay;   // how much life is lost per frame
  float size;         // radius in pixels
  float hue;          // HSB hue (0–360)
  float sat;          // HSB saturation
  int   band;         // 0 = bass, 1 = mid, 2 = high

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}

class ParticleFountainScene implements IScene {

  ArrayList<Particle> particles = new ArrayList<Particle>();
  int   MAX_PARTICLES  = 1200;
  ArrayList<Particle> pool = new ArrayList<Particle>();

  float originX;
  float originY;
  float emitAngle = -HALF_PI;
  float emitSpread = radians(60);
  float gravity = 0.12;
  float emitRateMultiplier = 1.0;
  boolean longTrail = false;
  // Each emitter draws its particles' angle, speed, size and colour from its
  // own random numbers. At 144 fps the bands take turns in a different order
  // than at 60 fps; with one shared random() the nth particle of a band would
  // get different numbers at different frame rates. Fixed seeds: same show
  // every time the scene starts from the same state.
  java.util.Random bassRandom  = new java.util.Random(1);
  java.util.Random midRandom   = new java.util.Random(2);
  java.util.Random highRandom  = new java.util.Random(3);
  java.util.Random burstRandom = new java.util.Random(4);

  float randomBetween(java.util.Random source, float low, float high) {
    return low + source.nextFloat() * (high - low);
  }

  ParticleFountainScene() {
    // Initial origin = pg center. sceneBuffer is the canvas every scene draws
    // into; using its dims keeps the spawn point centered when the scene
    // buffer is smaller than the window (4K display + 1080p render cap).
    originX = sceneBuffer.width  / 2.0;
    originY = sceneBuffer.height / 2.0;
    for (int i = 0; i < MAX_PARTICLES; i++) pool.add(new Particle());
  }

  boolean rendersEveryFrame() { return true; }

  // The fountain paints its trails by fading the old picture and stamping
  // every particle on top. Stamped every drawn frame, 144 fps laid 2.4 times
  // as many stamps per second and the trails came out twice as bright. So the
  // trail picture lives in its own buffer, faded, moved and stamped once per
  // 60 Hz logic tick exactly as at 60 fps; between ticks only the particles'
  // heads are drawn on top, slid ahead along their current step.
  PGraphics trails;
  boolean clearTrails = true;
  final float MAX_DRAW_AHEAD = 1.0;  // never slide a head further than one whole step

  // How far the current moment is past the last logic tick, in ticks (0..1).
  // TODO core: belongs in FrameClock as a shared helper (DeepSpaceScene, FFTWormScene and AntigravityScene have the same).
  float tickProgress() {
    if (frameClock.isFixed()) {
      long sixtiethsDrawn = frameClock.pretendDraws * (long) TUNED_AT_FPS;
      return (sixtiethsDrawn % frameClock.fixedFps) / (float) frameClock.fixedFps;
    }
    return constrain(accumulator / LOGIC_TICK_MS, 0, MAX_DRAW_AHEAD);
  }

  // True on the first frame of each logic tick, once a tick has run at all
  // (newTick() is also true on the very first frame, before any tick).
  boolean tickToStep() {
    return newTick() && config.logicalFrameCount > 0;
  }

  void drawScene(PGraphics pg) {
    if (trails == null || trails.width != pg.width || trails.height != pg.height) {
      trails = createGraphics(pg.width, pg.height, P3D);
      clearTrails = true;
    }
    if (clearTrails) {
      trails.beginDraw(); trails.background(0); trails.endDraw();
      clearTrails = false;
    }
    boolean isBeat = beatOnce();
    boolean stepped = tickToStep();
    if (stepped) {
      trails.beginDraw();
      stepFountain(trails, isBeat);
      trails.endDraw();
    }
    pg.blendMode(BLEND);
    pg.image(trails, 0, 0);
    if (!stepped) {
      float ahead = tickProgress();
      pg.colorMode(HSB, 360, 255, 255, 255);
      for (int i = particles.size() - 1; i >= 0; i--) drawParticle(pg, particles.get(i), ahead);
      pg.colorMode(RGB, 255);
    }
    drawOverlay(pg);
  }

  // A particle's glow and core, slid ahead along its velocity by ahead steps.
  void drawParticle(PGraphics g, Particle p, float ahead) {
    float x = p.x + p.vx * ahead;
    float y = p.y + p.vy * ahead;
    float alpha = max(0, p.life - p.lifeDecay * ahead) * 255;
    g.noStroke();
    g.fill(p.hue, p.sat, 255, alpha * 0.15);
    g.ellipse(x, y, p.size * 2.2, p.size * 2.2);
    g.fill(p.hue, p.sat, 255, alpha);
    g.ellipse(x, y, p.size, p.size);
  }

  // One 60 Hz step, drawn into the trail picture: runs on logic ticks only,
  // so every number here is the old "per 60 fps frame" one.
  // fps-tick: called only on tickToStep() in drawScene
  void stepFountain(PGraphics pg, boolean isBeat) {
    float bassLevel = analyzer.bass;
    float midLevel  = analyzer.mid;
    float highLevel = analyzer.high;

    if (!config.USING_CONTROLLER) {
      emitAngle = atan2(pg.parent.mouseY - originY, pg.parent.mouseX - originX);
    }

    float trailOpacity = longTrail ? 18 : 40;
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.fill(0, 0, 0, trailOpacity);
    pg.rect(0, 0, pg.width, pg.height);

    if (particles.size() < MAX_PARTICLES) {
      emitBass(bassLevel);
      emitMid(midLevel);
      emitHigh(highLevel);
      if (isBeat) emitBurst(originX, originY, 20);
    }

    pg.colorMode(HSB, 360, 255, 255, 255);
    for (int i = particles.size() - 1; i >= 0; i--) {
      Particle p = particles.get(i);
      p.vy  += gravity;
      p.vx  *= 0.995;
      p.vy  *= 0.995;
      p.x   += p.vx;
      p.y   += p.vy;
      p.life -= p.lifeDecay;

      if (p.life <= 0 || p.x < -50 || p.x > pg.width + 50 || p.y > pg.height + 50) {
        particles.remove(i);
        pool.add(p);
        continue;
      }

      drawParticle(pg, p, 0);
    }
    pg.colorMode(RGB, 255);
  }

  // Crosshair, readout and song name: drawn on the scene picture each frame,
  // over the trails (the trail buffer has none of the sketch's text settings).
  void drawOverlay(PGraphics pg) {
    pg.pushStyle();
      pg.stroke(255, 255, 255, 60);
      pg.strokeWeight(1);
      pg.line(originX - 10, originY, originX + 10, originY);
      pg.line(originX, originY - 10, originX, originY + 10);
    pg.popStyle();

    pg.pushStyle();
      float ts = 11 * uiScale();
      float lh = ts * 1.3;
      float margin = 4 * uiScale();
      pg.fill(0, 120);
      pg.noStroke();
      pg.rectMode(CORNER);
      pg.rect(8, 8, 270 * uiScale(), margin + lh * 5);
      pg.fill(255);
      pg.textSize(ts);
      pg.textAlign(LEFT, TOP);
      pg.text("Scene: Particle Fountain",             12, 8 + margin);
      pg.text("particles: " + particles.size() + " / " + MAX_PARTICLES, 12, 8 + margin + lh);
      pg.text("gravity: "   + nf(gravity, 1, 3) + "  Up/Down",           12, 8 + margin + lh*2);
      pg.text("spread: "    + nf(degrees(emitSpread), 1, 1) + "deg  [ ]", 12, 8 + margin + lh*3);
      pg.text("bass/mid/high: " + nf(analyzer.bass,1,1) + " / " + nf(analyzer.mid,1,1) + " / " + nf(analyzer.high,1,1), 12, 8 + margin + lh*4);
    pg.popStyle();

    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
  }

  void onEnter() {
    background(0);
    clearTrails = true;
  }

  void onExit() {}

  void handleKey(char k) {
    if (k == ' ')  triggerBurst();
    else if (k == '[')  adjustSpread(-radians(5));
    else if (k == ']')  adjustSpread(radians(5));
    else if (k == 'w' || k == 'W') nudgeOrigin(0, -10);
    else if (k == 'a' || k == 'A') nudgeOrigin(-10, 0);
    else if (k == 's' || k == 'S') nudgeOrigin(0, 10);
    else if (k == 'd' || k == 'D') nudgeOrigin(10, 0);
    else if (k == CODED) {
      if (keyCode == UP)   adjustGravity(-0.01);
      if (keyCode == DOWN) adjustGravity(0.01);
    }
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Particle Fountain ===",
      "// Physics-based particles born from emission cone",
      "velocity_y += gravity; drag = 0.995",
      "life -= decay; return to pool on death"
    };
  }

  void emitBass(float level) {
    int count = int(level * 2.5 * emitRateMultiplier);
    for (int i = 0; i < count && particles.size() < MAX_PARTICLES; i++) {
      float angle = emitAngle + randomBetween(bassRandom, -emitSpread * 0.5, emitSpread * 0.5);
      float speed = randomBetween(bassRandom, 2, 5) * (1 + level);
      Particle p  = makeParticle(originX, originY, cos(angle) * speed, sin(angle) * speed, randomBetween(bassRandom, 3, 6) * (1 + level * 0.15), randomBetween(bassRandom, 0, 40), 180, randomBetween(bassRandom, 0.008, 0.014), 0);
      particles.add(p);
    }
  }

  void emitMid(float level) {
    int count = int(level * 4.0 * emitRateMultiplier);
    for (int i = 0; i < count && particles.size() < MAX_PARTICLES; i++) {
      float angle = emitAngle + randomBetween(midRandom, -emitSpread * 0.5, emitSpread * 0.5);
      float speed = randomBetween(midRandom, 3, 7) * (1 + level * 0.8);
      Particle p  = makeParticle(originX, originY, cos(angle) * speed, sin(angle) * speed, randomBetween(midRandom, 1, 4), randomBetween(midRandom, 60, 140), 200, randomBetween(midRandom, 0.010, 0.018), 1);
      particles.add(p);
    }
  }

  void emitHigh(float level) {
    int count = int(level * 6.0 * emitRateMultiplier);
    for (int i = 0; i < count && particles.size() < MAX_PARTICLES; i++) {
      float angle = emitAngle + randomBetween(highRandom, -emitSpread * 0.7, emitSpread * 0.7);
      float speed = randomBetween(highRandom, 5, 12) * (1 + level * 0.6);
      Particle p  = makeParticle(originX, originY, cos(angle) * speed, sin(angle) * speed, randomBetween(highRandom, 0.5, 2), randomBetween(highRandom, 200, 290), 220, randomBetween(highRandom, 0.012, 0.022), 2);
      particles.add(p);
    }
  }

  void emitBurst(float bx, float by, int count) {
    for (int i = 0; i < count && particles.size() < MAX_PARTICLES; i++) {
      float angle = randomBetween(burstRandom, 0, TWO_PI);
      float speed = randomBetween(burstRandom, 4, 14);
      Particle p  = makeParticle(bx, by, cos(angle) * speed, sin(angle) * speed, randomBetween(burstRandom, 1, 4), randomBetween(burstRandom, 0, 360), 210, randomBetween(burstRandom, 0.008, 0.016), (int)randomBetween(burstRandom, 0, 3));
      particles.add(p);
    }
  }

  Particle makeParticle(float x, float y, float vx, float vy, float size, float hue, float sat, float lifeDecay, int band) {
    Particle p = pool.size() > 0 ? pool.remove(pool.size() - 1) : new Particle();
    p.x=x; p.y=y; p.vx=vx; p.vy=vy; p.size=size; p.hue=hue; p.sat=sat; p.life=1.0; p.lifeDecay=lifeDecay; p.band=band;
    return p;
  }

  void adjustGravity(float delta) { gravity = constrain(gravity + delta, -0.3, 0.8); }
  void adjustSpread(float delta) { emitSpread = constrain(emitSpread + delta, radians(5), TWO_PI); }
  void nudgeOrigin(float dx, float dy) { originX = constrain(originX + dx, 0, sceneBuffer.width); originY = constrain(originY + dy, 0, sceneBuffer.height); }
  void triggerBurst() { emitBurst(originX, originY, 30); }
  void triggerBurstAt(float bx, float by) { emitBurst(bx, by, 30); }

  void applyController(Controller c) {
    float lx = map(c.lx, 0, width,  -1, 1);
    float ly = map(c.ly, 0, height, -1, 1);
    float rx = map(c.rx, 0, width,  -1, 1);
    float ry = map(c.ry, 0, height, -1, 1);
    if (abs(lx) > 0.1 || abs(ly) > 0.1) emitAngle = atan2(ly, lx);
    emitSpread = map(rx, -1, 1, radians(10), TWO_PI);
    gravity = map(ry, -1, 1, -0.2, 0.6);
    try {
      float z = c.stick.getSlider("z").getValue();
      emitRateMultiplier = map(z, -1, 1, 0.1, 1.0);
    } catch (Exception e) {}
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
