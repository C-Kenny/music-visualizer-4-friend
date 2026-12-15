/**
 * LissajousKnotScene
 * 
 * A 3D parametric curve that visualizes the harmonic relationship between audio bands.
 * The curve is a 3D Lissajous figure:
 *   x = sin(A * t + delta) * rx
 *   y = sin(B * t) * ry
 *   z = cos(C * t) * rz
 * 
 * A, B, and C are derived from bass, mid, and high intensities.
 */
class LissajousKnotScene implements IScene {
  // Points along each curve per frame; the point buffers below are made once
  // (they were 6 new arrays, 15 KB of garbage, every frame).
  final int KNOT_RESOLUTION = 600;
  final float[] knotX = new float[KNOT_RESOLUTION + 1], knotY = new float[KNOT_RESOLUTION + 1], knotZ = new float[KNOT_RESOLUTION + 1];
  final float[] torusX = new float[KNOT_RESOLUTION + 1], torusY = new float[KNOT_RESOLUTION + 1], torusZ = new float[KNOT_RESOLUTION + 1];

  float rx, ry, rz;
  float A, B, C;
  float delta;
  float tOffset = 0;
  
  float targetA, targetB, targetC;
  
  color baseCol;
  float hueShift = 0;
  float userHueOffset = 0;
  float userScale = 1.0;

  // Skybox implementation
  Skybox skybox = new Skybox();
  int skyboxIndex = 0;
  // Whatever is installed (generated auto_* always present; user/venue packs
  // and dev-machine bundled packs discovered at construction).
  String[] SKYBOX_PATHS = discoverSkyboxNames();

  // Camera Orbit
  float camRotX = 0;
  float camRotY = 0;
  
  // Dynamic rotation
  float rotDir = 1.0;
  float lastDirChangeSeconds = 0;               // sceneSeconds() of the last flip
  final float DIRECTION_FLIP_COOLDOWN_SECONDS = 20;
  final int RATIO_SHUFFLE_EVERY_TICKS = 60;      // a beat on every 60th logic tick reshuffles
  
  // The bass shake draws its own random numbers, restarted from the logic
  // tick number each frame: the knot takes a new shaken shape 60 times a
  // second at any frame rate (not 144 times at 144 fps), frames within one
  // tick show the same shape, and the shake never shifts the sequence the
  // beat-time ratio shuffles read from random().
  java.util.Random shakeRandom = new java.util.Random();

  int displayMode = 3; // 0=Lissajous, 1=Torus, 2=Combined, 3=Combined+Interaction
  boolean autoPan = true;
  
  LissajousKnotScene() {
    rx = 300;
    ry = 300;
    rz = 300;
    A = 2;
    B = 3;
    C = 5;
    targetA = A;
    targetB = B;
    targetC = C;
    delta = 0;
  }

  void loadSkybox(int idx) {
    skyboxIndex = ((idx % SKYBOX_PATHS.length) + SKYBOX_PATHS.length) % SKYBOX_PATHS.length;
    skybox = new Skybox();
    loadSkyboxByName(skybox, SKYBOX_PATHS[skyboxIndex]);
  }

  void onEnter() {
    baseCol = color(180, 255, 255);
    camRotX = 0;
    camRotY = 0;
    lastDirChangeSeconds = 0;  // sceneSeconds() restarts with the scene
    if (!skybox.loaded) loadSkybox(0);
  }

  void onExit() {}

  // Moves by elapsed time, so it can draw on every screen refresh.
  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    pg.beginDraw();
    pg.background(0);
    
    if (!skybox.loaded) loadSkybox(0);

    // Audio influences
    float bassIntensity = analyzer.bass;
    float midIntensity  = analyzer.mid;

    pg.pushMatrix();
    pg.translate(pg.width / 2, pg.height / 2, 0);

    // Camera Orbit 
    if (autoPan) camRotY += stepAt60(0.002);
    pg.rotateX(camRotX);
    pg.rotateY(camRotY);
    
    // Draw skybox before knot rotations
    skybox.draw(pg);
    
    // Smoothly lerp frequency ratios
    A = lerp(A, targetA, ease(0.05));
    B = lerp(B, targetB, ease(0.05));
    C = lerp(C, targetC, ease(0.05));
    
    // Apply baseline rotation + beat rotation
    pg.rotateX((animationFrames() * 0.005 + (midIntensity * 0.1)) * rotDir);
    pg.rotateY((animationFrames() * 0.007 + (midIntensity * 0.1)) * rotDir);
    
    // Dynamic Rotation Direction Change on Heavy Beats (20 sec cooldown)
    if (analyzer.bass > 0.8 && beatOnce() && sceneSeconds() - lastDirChangeSeconds > DIRECTION_FLIP_COOLDOWN_SECONDS) {
      rotDir *= -1.0;
      lastDirChangeSeconds = sceneSeconds();
    }
    
    // If no manual override recently, auto-rotate ratios on beat
    if (!controller.isConnected() && beatOnce() && config.logicalFrameCount % RATIO_SHUFFLE_EVERY_TICKS == 0) {
      targetA = floor(random(1, 6));
      targetB = floor(random(1, 8));
      targetC = floor(random(1, 5));
      delta += PI/4;
    }
    
    shakeRandom.setSeed(config.logicalFrameCount);
    float scale = (1.0 + bassIntensity * 0.5) * userScale;
    hueShift = (hueShift + stepAt60(midIntensity * 2 + userHueOffset)) % 360;
    
    pg.noFill();
    pg.strokeWeight(6 + bassIntensity * 12);
    
    int resolution = KNOT_RESOLUTION;
    int p = max(2, round(A));
    int q = max(2, round(B));
    if (p == q) q++;
    float torusScale = 120 * scale;

    // Reused point buffers, every entry rewritten below each frame.
    float[] lx = knotX, ly = knotY, lz = knotZ;
    float[] tx = torusX, ty = torusY, tz = torusZ;

    // Compute Lissajous and Torus points
    for (int i = 0; i <= resolution; i++) {
        float t = map(i, 0, resolution, 0, TWO_PI * 3);
        
        float x = sin(A * t + delta) * rx * scale;
        float y = sin(B * t) * ry * scale;
        float z = cos(C * t) * rz * scale;
        
        float phi = map(i, 0, resolution, 0, TWO_PI);
        float rT = cos(q * phi) + 2.0;
        float tX = rT * cos(p * phi) * torusScale;
        float tY = rT * sin(p * phi) * torusScale;
        float tZ = -sin(q * phi) * torusScale;

        // Audio-Reactive Physics: Bass shakes the knot vertices violently
        if (bassIntensity > 0.3) {
            float jitter = pow((bassIntensity - 0.3), 1.5) * 45.0; 
            float jx = shake(jitter), jy = shake(jitter), jz = shake(jitter);
            x += jx; y += jy; z += jz;
            tX += jx; tY += jy; tZ += jz;
        }
        
        lx[i] = x; ly[i] = y; lz[i] = z;
        tx[i] = tX; ty[i] = tY; tz[i] = tZ;
    }

    // Draw Lissajous Knot
    if (displayMode == 0 || displayMode >= 2) {
        // Outline
        pg.strokeWeight(10 + bassIntensity * 12);
        // The outline sits at the same depth as the coloured line drawn on
        // top of it, so if it wrote depth the two would fight pixel by pixel
        // (striped, shimmering lines that change with frame rate). It only
        // tests depth: strands still hide each other where the knot crosses.
        pg.hint(DISABLE_DEPTH_MASK);
        pg.beginShape();
        for (int i = 0; i <= resolution; i++) {
            pg.stroke(0, 150);
            pg.vertex(lx[i], ly[i], lz[i]);
        }
        pg.endShape();
        pg.hint(ENABLE_DEPTH_MASK);
        
        // Inner
        pg.strokeWeight(6 + bassIntensity * 12);
        pg.beginShape();
        for (int i = 0; i <= resolution; i++) {
            pg.stroke(color((hueShift + i * 0.2) % 360, 200, 255));
            pg.vertex(lx[i], ly[i], lz[i]);
        }
        pg.endShape();
    }

    // Draw Torus Knot
    if (displayMode == 1 || displayMode >= 2) {
        // Outline
        pg.strokeWeight(8 + bassIntensity * 8);
        // The outline sits at the same depth as the coloured line drawn on
        // top of it, so if it wrote depth the two would fight pixel by pixel
        // (striped, shimmering lines that change with frame rate). It only
        // tests depth: strands still hide each other where the knot crosses.
        pg.hint(DISABLE_DEPTH_MASK);
        pg.beginShape();
        for (int i = 0; i <= resolution; i++) {
            pg.stroke(0, 150);
            pg.vertex(tx[i], ty[i], tz[i]);
        }
        pg.endShape();
        pg.hint(ENABLE_DEPTH_MASK);

        // Inner
        pg.strokeWeight(4 + bassIntensity * 8);
        pg.beginShape();
        for (int i = 0; i <= resolution; i++) {
            pg.stroke(color((hueShift + 180 + i * 0.2) % 360, 200, 255));
            pg.vertex(tx[i], ty[i], tz[i]);
        }
        pg.endShape();
    }

    // Interaction lines on high energy
    if (displayMode == 3 && analyzer.high > 0.5) {
        pg.strokeWeight(2);
        pg.beginShape(LINES);
        for (int i = 0; i < resolution; i += 5) {
            pg.stroke(color((hueShift + 90 + i * 0.2) % 360, 180, 255, 120));
            pg.vertex(lx[i], ly[i], lz[i]);
            pg.vertex(tx[i], ty[i], tz[i]);
        }
        pg.endShape();
    }
    
    // Glowing points on high energy
    if (analyzer.high > 0.6) {
      pg.strokeWeight(4);
      for (int i = 0; i < resolution; i += 20) {
          float x = lx[i];
          float y = ly[i];
          float z = lz[i];
          pg.point(x, y, z);
          pg.point(tx[i], ty[i], tz[i]);
      }
    }
    pg.popMatrix();
    
    pg.endDraw();
    
    // Reset transient offsets slowly
    userHueOffset *= decay(0.95);
  }

  // A random offset in -size..size from the shake's own generator.
  float shake(float size) {
    return (shakeRandom.nextFloat() * 2 - 1) * size;
  }

  void applyController(Controller c) {
    if (c.isConnected()) {
      // L-Stick: Interactive multipliers (round for neatness)
      if (abs(c.lx - width/2) > 20 || abs(c.ly - height/2) > 20) {
          targetA = map(c.lx, 0, width, 1, 8);
          targetB = map(c.ly, 0, height, 1, 8);
      }
      
      // R-Stick ↕: Radius scaling
      userScale = map(c.ry, height, 0, 0.5, 2.0);
      
      // R-Stick ↔: Camera orbit
      float nx = (c.rx / (float)width) - 0.5;
      if (abs(nx) > 0.12) camRotY += nx * 0.04;
      
      // Triggers: Spin the knot's phase (delta)
      delta += (c.rt - c.lt) * 0.1;

      // Buttons
      if (c.aJustPressed) {
          targetA = floor(random(1, 6));
          targetB = floor(random(1, 8));
          targetC = floor(random(1, 5));
      }
      if (c.bJustPressed) displayMode = (displayMode + 1) % 4;
      if (c.yJustPressed) autoPan = !autoPan;
      if (c.xButton) userHueOffset += 5;
      if (c.dpadRightJustPressed) loadSkybox(skyboxIndex + 1);
      if (c.dpadLeftJustPressed) loadSkybox(skyboxIndex - 1);
    }
  }

  void handleKey(char k) {
    if (k == ' ') {
      targetA = floor(random(1, 6));
      targetB = floor(random(1, 8));
      targetC = floor(random(1, 5));
    }
    if (k == 'm' || k == 'M') displayMode = (displayMode + 1) % 4;
    if (k == 'y' || k == 'Y') autoPan = !autoPan;
    if (k == ']') loadSkybox(skyboxIndex + 1);
    if (k == '[') loadSkybox(skyboxIndex - 1);
    
    // Camera Orbit Fallbacks
    if (k == 'd' || k == 'D') camRotY += 0.05;
    if (k == 'a' || k == 'A') camRotY -= 0.05;
    if (k == 'w' || k == 'W') camRotX -= 0.05;
    if (k == 's' || k == 'S') camRotX += 0.05;
    camRotX = constrain(camRotX, -PI/2, PI/2);

    if (k == 'u' || k == 'U') targetA = max(1, targetA + 1);
    if (k == 'j' || k == 'J') targetA = max(1, targetA - 1); // Note: Original was 'd' causing a conflict
    if (k == 'r' || k == 'R') targetB = max(1, targetB + 1);
    if (k == 'f' || k == 'F') targetB = max(1, targetB - 1);
  }

  String[] getCodeLines() {
    return new String[] {
      "// Lissajous Knot (3D Parametric)",
      "x = sin(A * t + delta) * rx;",
      "y = sin(B * t) * ry;",
      "z = cos(C * t) * rz;",
      "Torus: r = cos(B * phi) + 2;",
      "A:" + nf(A, 1, 1) + " B:" + nf(B, 1, 1) + " C:" + nf(C, 1, 1) + " Skybox:" + SKYBOX_PATHS[skyboxIndex]
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("L-Stick ↔ ↕", "Frequency Multipliers (A/B)"),
      new ControllerLayout("R-Stick ↔ ↕", "Orbit / Scale"),
      new ControllerLayout("LT / RT",     "Phase Shift (Delta)"),
      new ControllerLayout("A Button",    "Randomize Ratios"),
      new ControllerLayout("B Button",    "Cycle View Mode"),
      new ControllerLayout("X Button",    "Color Cycle Spin"),
      new ControllerLayout("Y Button",    "Toggle Auto-Pan"),
      new ControllerLayout("D-Pad ↔",     "Cycle Skybox")
    };
  }
}
