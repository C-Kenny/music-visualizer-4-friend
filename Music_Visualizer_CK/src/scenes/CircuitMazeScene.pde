class CircuitGate {
  int x1, y1, x2, y2;
  boolean exists;
  boolean isOpen;
  float openVis;
  float glow;

  CircuitGate(int x1, int y1, int x2, int y2, boolean exists, boolean isOpen) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.exists = exists;
    this.isOpen = isOpen;
    this.openVis = isOpen ? 1.0 : 0.0;
    this.glow = 0.0;
  }
}

class CircuitMazeScene implements IScene {
  int cols = 24;
  int rows = 14;

  CircuitGate[][] rightGates;
  CircuitGate[][] downGates;
  boolean[][] reachable;
  boolean[][] letterMask;
  // The text the mask was traced from: the mask is only redrawn when it
  // changes, not on every visit or regenerate (each trace made a buffer + font).
  String letterMaskText = null;
  PFont letterFont;

  boolean hasCompletePath = false;
  float lampGlow = 0.0;
  float beatFlash = 0.0;
  boolean debugOverrideOpen = false;

  float openBias = 0.72;
  Every oneSecond = new Every(1.0);   // a random gate may flip once a second

  // A/X/Y already have jobs (regen/pulse/debug), so sticks map by hand in
  // applyController rather than via routeParamsToSticks' default A-reset.
  SceneParam pPulseSpeed = new SceneParam("speed", "Pulse Speed", 0.3, 3.0, 1);
  SceneParam pChaos      = new SceneParam("chaos", "Beat Chaos",  0.3, 3.0, 1);
  SceneParam pOpenBias   = new SceneParam("open",  "Open Bias (next regen)", 0.3, 0.95, 0.72);
  SceneParam[] params = { pPulseSpeed, pChaos, pOpenBias };

  CircuitMazeScene() {
    buildCircuit();
  }

  void updateLetterGrid(String text) {
    if (letterMask != null && text.equals(letterMaskText)) return;
    letterMaskText = text;
    cols = max(20, text.length() * 12);
    rows = 14;
    letterMask = new boolean[cols][rows];

    int scale = 10;
    PGraphics pg = createGraphics(cols * scale, rows * scale);
    pg.beginDraw();
    pg.noSmooth();
    pg.background(0);
    pg.fill(255);
    pg.stroke(255);
    pg.strokeWeight(scale * 0.4);
    pg.textAlign(CENTER, CENTER);
    if (letterFont == null) letterFont = createFont("Arial Bold", 10);
    pg.textFont(letterFont);
    pg.textSize(rows * scale * 0.9);
    pg.text(text, pg.width * 0.5, pg.height * 0.5);
    pg.loadPixels();
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) {
        int sampleX = x * scale + scale / 2;
        int sampleY = y * scale + scale / 2;
        int count = 0;
        int checks = 0;
        for (int sx = max(0, sampleX - 2); sx < min(pg.width, sampleX + 3); sx++) {
          for (int sy = max(0, sampleY - 2); sy < min(pg.height, sampleY + 3); sy++) {
            checks++;
            if (brightness(pg.pixels[sy * pg.width + sx]) > 100) count++;
          }
        }
        letterMask[x][y] = (count >= checks * 0.45);
      }
    }
    pg.endDraw();
    pg.dispose();
  }

  boolean isLetterNode(int x, int y) {
    if (x < 0 || x >= cols || y < 0 || y >= rows) return false;
    return letterMask[x][y];
  }

boolean isLetterGate(CircuitGate g) {
    return isLetterNode(g.x1, g.y1) && isLetterNode(g.x2, g.y2);
  }

  void buildCircuit() {
    openBias = pOpenBias.value;
    updateLetterGrid(config.CIRCUIT_TEXT);
    
    rightGates = new CircuitGate[cols - 1][rows];
    downGates = new CircuitGate[cols][rows - 1];
    reachable = new boolean[cols][rows];

    for (int x = 0; x < cols - 1; x++) {
      for (int y = 0; y < rows; y++) {
        boolean letter = isLetterNode(x, y) && isLetterNode(x + 1, y);
        boolean exists = letter || (random(1) < 0.18);
        boolean gateOpen = letter ? true : random(1) < openBias;
        rightGates[x][y] = new CircuitGate(x, y, x + 1, y, exists, gateOpen);
      }
    }

    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows - 1; y++) {
        boolean letter = isLetterNode(x, y) && isLetterNode(x, y + 1);
        boolean exists = letter || (random(1) < 0.12);
        boolean gateOpen = letter ? true : random(1) < openBias;
        downGates[x][y] = new CircuitGate(x, y, x, y + 1, exists, gateOpen);
      }
    }

    forceBackbonePath();
    refreshFlowState();
  }

  void forceBackbonePath() {
    int x = 0; int y = 0;
    while (x < cols - 1 || y < rows - 1) {
      if (x < cols - 1 && y < rows - 1) {
        if (random(1) < 0.5) { CircuitGate g = rightGates[x][y]; g.exists = true; g.isOpen = true; x++; }
        else { CircuitGate g = downGates[x][y]; g.exists = true; g.isOpen = true; y++; }
      } else if (x < cols - 1) { CircuitGate g = rightGates[x][y]; g.exists = true; g.isOpen = true; x++; }
      else { CircuitGate g = downGates[x][y]; g.exists = true; g.isOpen = true; y++; }
    }
  }

  void triggerBeatPulse(float bass, float high) {
    beatFlash = 1.0;
    int toggles = round((4 + (int) map(constrain(bass, 0, 25), 0, 25, 0, 9)) * pChaos.value);
    for (int i = 0; i < toggles; i++) toggleRandomGate();
    if (high > 7.0) for (int i = 0; i < 2; i++) toggleRandomGate();
  }

  void toggleRandomGate() {
    if (random(1) < 0.5) {
      int x = (int) random(cols - 1); int y = (int) random(rows);
      CircuitGate g = rightGates[x][y]; if (g.exists && !isLetterGate(g)) g.isOpen = !g.isOpen;
    } else {
      int x = (int) random(cols); int y = (int) random(rows - 1);
      CircuitGate g = downGates[x][y]; if (g.exists && !isLetterGate(g)) g.isOpen = !g.isOpen;
    }
  }

  // Flood-fill queue kept between calls (it runs every frame); each cell is
  // queued at most once, so cols * rows always fits.
  int[] reachQueueX = new int[0], reachQueueY = new int[0];

  void markReachable() {
    for (int x = 0; x < cols; x++) for (int y = 0; y < rows; y++) reachable[x][y] = false;
    int capacity = cols * rows;
    if (reachQueueX.length < capacity) { reachQueueX = new int[capacity]; reachQueueY = new int[capacity]; }
    int[] qx = reachQueueX; int[] qy = reachQueueY;
    int head = 0; int tail = 0;

    // Batteries: every 8 columns, all rows act as power source
    for (int x = 0; x < cols; x += 8) {
      for (int y = 0; y < rows; y++) {
        reachable[x][y] = true; qx[tail] = x; qy[tail] = y; tail++;
      }
    }
    // Letters always lit: seed every letter node as source
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) {
        if (isLetterNode(x, y) && !reachable[x][y]) {
          reachable[x][y] = true; qx[tail] = x; qy[tail] = y; tail++;
        }
      }
    }

    while (head < tail) {
      int cx = qx[head]; int cy = qy[head]; head++;
      if (cx > 0) {
        CircuitGate g = rightGates[cx - 1][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx - 1][cy]) { reachable[cx - 1][cy] = true; qx[tail] = cx - 1; qy[tail] = cy; tail++; }
      }
      if (cx < cols - 1) {
        CircuitGate g = rightGates[cx][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx + 1][cy]) { reachable[cx + 1][cy] = true; qx[tail] = cx + 1; qy[tail] = cy; tail++; }
      }
      if (cy > 0) {
        CircuitGate g = downGates[cx][cy - 1];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx][cy - 1]) { reachable[cx][cy - 1] = true; qx[tail] = cx; qy[tail] = cy - 1; tail++; }
      }
      if (cy < rows - 1) {
        CircuitGate g = downGates[cx][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx][cy + 1]) { reachable[cx][cy + 1] = true; qx[tail] = cx; qy[tail] = cy + 1; tail++; }
      }
    }
  }

  void refreshFlowState() { markReachable(); hasCompletePath = reachable[cols - 1][rows - 1]; if (hasCompletePath) lampGlow = 1.0; }

  float gateTargetGlow(CircuitGate g) {
    if (!g.exists) return 0.0;
    if (debugOverrideOpen) return 1.0;
    boolean e1 = reachable[g.x1][g.y1]; boolean e2 = reachable[g.x2][g.y2];
    if (g.isOpen && e1 && e2) return 1.0;
    if (g.isOpen && (e1 || e2)) return 0.35;
    return 0.06;
  }

  void updateVisualState() {
    for (int x = 0; x < cols - 1; x++) for (int y = 0; y < rows; y++) {
      CircuitGate g = rightGates[x][y];
      g.openVis = lerp(g.openVis, g.isOpen ? 1.0 : 0.0, ease(0.2));
      g.glow = lerp(g.glow, gateTargetGlow(g), ease(0.2));
    }
    for (int x = 0; x < cols; x++) for (int y = 0; y < rows - 1; y++) {
      CircuitGate g = downGates[x][y];
      g.openVis = lerp(g.openVis, g.isOpen ? 1.0 : 0.0, ease(0.2));
      g.glow = lerp(g.glow, gateTargetGlow(g), ease(0.2));
    }
    lampGlow = hasCompletePath ? min(1.0, lampGlow + stepAt60(0.08)) : lampGlow * decay(0.93);
    beatFlash *= decay(0.84);
  }

void drawGridNodes(PGraphics pg, float originX, float originY, float stepX, float stepY) {
    pg.noStroke();
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) {
        float px = originX + x * stepX; float py = originY + y * stepY;
        boolean energised = reachable[x][y];
        boolean isLetter = isLetterNode(x, y);
        float r = energised ? (isLetter ? 7.0 : 4.0) : 3.0; // Scale nodes
        
        // (Battery column dots removed - flow itself shows energy)
        if (x == cols - 1 && y == rows - 1) {
          float lamp = constrain(lampGlow * 255.0, 0, 255);
          pg.fill(30, 255, 220, 80 + lamp); // Gold Lamp
          pg.ellipse(px, py, 32 + lampGlow * 12.0, 32 + lampGlow * 12.0);
          pg.fill(50, 255, 240, 130 + lamp * 0.45);
          pg.ellipse(px, py, 15 + lampGlow * 5.0, 15 + lampGlow * 5.0);
        }
        if (energised) {
          if (isLetter) pg.fill(30, 255, 240, 240); // Neon Letter
          else pg.fill(150, 255, 240, 180); // Dimmer Wire
        } else {
          if (isLetter) pg.fill(30, 120, 120, 120);
          else pg.fill(60, 80, 80, 110);
        }
        pg.ellipse(px, py, r * 2.2, r * 2.2);
        if (isLetter) {
          pg.stroke(0, 0, 0, 80);
          pg.strokeWeight(1);
          pg.ellipse(px, py, r * 2.8, r * 2.8);
          pg.noStroke();
        }
      }
    }
  }

  void drawGate(PGraphics pg, CircuitGate g, float originX, float originY, float stepX, float stepY) {
    if (!g.exists) return;
    float x1 = originX + g.x1 * stepX; float y1 = originY + g.y1 * stepY;
    float x2 = originX + g.x2 * stepX; float y2 = originY + g.y2 * stepY;
    float cx = (x1 + x2) * 0.5; float cy = (y1 + y2) * 0.5;
    float bright = 80 + g.glow * 175 + beatFlash * 40;
    float alpha = 70 + g.glow * 150;
    
    boolean isLet = isLetterGate(g);
    float baseW = max(1.2, (2.0 + g.glow * 1.5) * (12.0/cols));
    if (isLet) {
      pg.strokeWeight(baseW * 2.5);
      pg.stroke(30, 255, bright, min(255, alpha * 1.4));
    } else {
      pg.strokeWeight(baseW);
      pg.stroke(150, 255, bright, alpha * 0.6);
    }
    
    float gap = 12.0 * (1.0 - g.openVis) * (12.0/cols);
    if (abs(x2 - x1) > abs(y2 - y1)) {
      pg.line(x1, y1, cx - gap, cy); pg.line(cx + gap, cy, x2, y2);
      if (g.glow > 0.2) {
        float base = animationFrames() * 0.12 * pPulseSpeed.value;
        int n = 3;
        for (int s = 0; s < n; s++) {
          float p = (base + s / (float)n) % 1.0;
          float sx = lerp(x1, x2, p);
          // tail (dim cyan)
          pg.strokeWeight(isLet ? 4 : 3);
          pg.stroke(130, 200, 255, 120 * g.glow);
          float tx = lerp(x1, x2, (p - 0.06 + 1.0) % 1.0);
          pg.line(tx, y1, sx, y1);
          // head (bright white)
          pg.strokeWeight(isLet ? 7 : 5);
          pg.stroke(0, 0, 255, 240 * g.glow);
          pg.line(sx - 4, y1, sx + 4, y1);
        }
      }
      if (gap > 1.0) { pg.noStroke(); pg.fill(0, 180, 120, 190); pg.rectMode(CENTER); pg.rect(cx, cy, 4 * (12.0/cols), 11 * (12.0/cols)); }
    } else {
      pg.line(x1, y1, cx, cy - gap); pg.line(cx, cy + gap, x2, y2);
      if (g.glow > 0.2) {
        float base = animationFrames() * 0.12 * pPulseSpeed.value;
        int n = 3;
        for (int s = 0; s < n; s++) {
          float p = (base + s / (float)n) % 1.0;
          float sy = lerp(y1, y2, p);
          pg.strokeWeight(isLet ? 4 : 3);
          pg.stroke(130, 200, 255, 120 * g.glow);
          float ty = lerp(y1, y2, (p - 0.06 + 1.0) % 1.0);
          pg.line(x1, ty, x1, sy);
          pg.strokeWeight(isLet ? 7 : 5);
          pg.stroke(0, 0, 255, 240 * g.glow);
          pg.line(x1, sy - 4, x1, sy + 4);
        }
      }
      if (gap > 1.0) { pg.noStroke(); pg.fill(0, 180, 120, 190); pg.rectMode(CENTER); pg.rect(cx, cy, 11 * (12.0/cols), 4 * (12.0/cols)); }
    }
  }

  void drawScene(PGraphics pg) {
    if (beatOnce()) triggerBeatPulse(analyzer.bass, analyzer.high);
    if (oneSecond.ready() && random(1) < 0.8) toggleRandomGate();
    refreshFlowState(); updateVisualState();
    pg.background(4, 10, 16);
    pg.colorMode(HSB, 255);
    
    float padX = pg.width * 0.05; float padY = pg.height * 0.14;
    float stepX = (pg.width - padX * 2.0) / (cols - 1); float stepY = (pg.height - padY * 2.0) / (rows - 1);
    pg.noStroke(); pg.fill(6, 25, 28, 190); pg.rectMode(CORNER); pg.rect(padX - 20, padY - 20, stepX * (cols-1) + 40, stepY * (rows-1) + 40, 24);
    
    for (int x = 0; x < cols - 1; x++) for (int y = 0; y < rows; y++) drawGate(pg, rightGates[x][y], padX, padY, stepX, stepY);
    for (int x = 0; x < cols; x++) for (int y = 0; y < rows - 1; y++) drawGate(pg, downGates[x][y], padX, padY, stepX, stepY);
    drawGridNodes(pg, padX, padY, stepX, stepY);
    sceneHUD(pg, "Circuit Maze: \"" + config.CIRCUIT_TEXT + "\"", new String[]{
      "Beat toggles random gates   Grid: " + cols + "x" + rows,
      "Complete path: " + (hasCompletePath ? "YES \u2014 lamp lit" : "NO"),
      debugOverrideOpen ? "[FORCE ON OVERRIDE ACTIVE]" : "A rebuild  X pulse  Y force-open toggle",
      "speed " + nf(pPulseSpeed.value,1,2) + "  chaos " + nf(pChaos.value,1,2)
        + "  open-bias " + nf(pOpenBias.value,1,2)
    });
  }

  void onEnter() { buildCircuit(); }
  void onExit() {}
  boolean rendersEveryFrame() { return true; }
  void applyController(Controller c) {
    if (c.aJustPressed) buildCircuit();
    if (c.xJustPressed) triggerBeatPulse(analyzer.bass, analyzer.high);
    if (c.yJustPressed) debugOverrideOpen = !debugOverrideOpen;
    // A/X/Y are taken, so sticks are mapped by hand rather than via
    // routeParamsToSticks (which would bind A to a knob reset).
    float dz = 0.12;
    float lx = (c.lx - width  * 0.5) / (width  * 0.5);
    float ly = (c.ly - height * 0.5) / (height * 0.5);
    float rx = (c.rx - width  * 0.5) / (width  * 0.5);
    if (abs(lx) > dz) pPulseSpeed.nudgeNorm(lx * 0.02);
    if (abs(ly) > dz) pChaos.nudgeNorm(-ly * 0.02);
    if (abs(rx) > dz) pOpenBias.nudgeNorm(rx * 0.02);
  }
  void handleKey(char k) {
    if (k == 'r' || k == 'R') { buildCircuit(); return; }
    if (k == 'f' || k == 'F') { debugOverrideOpen = !debugOverrideOpen; return; }
    if (k == ' ') { triggerBeatPulse(analyzer.bass, analyzer.high); return; }
    handleParamKey(k);
  }

  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== Dynamic Circuit Maze ===",
      "Text: " + config.CIRCUIT_TEXT,
      "R: Regenerate Maze",
      "F: Force ON (Debug)",
      "SPACE: Force Pulse",
      "LStick: pulse speed / beat chaos   RStick \u2194: open-bias (next regen)"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Regenerate circuit"),
      new ControllerLayout("X", "Manual pulse"),
      new ControllerLayout("Y", "Toggle Force ON"),
      new ControllerLayout("LStick \u2194", "Pulse animation speed"),
      new ControllerLayout("LStick \u2195", "Beat chaos (gates toggled per beat)"),
      new ControllerLayout("RStick \u2194", "Open bias for the next regenerate (A)"),
    };
  }
}
