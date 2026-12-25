// Circuit Maze (#84 remake): a glowing PCB where live traces, Blender-made
// components and a goal lamp react to the music.
//
// Kept from the original scene: the maze grid traced from CIRCUIT_TEXT, gates
// that open and close, a flood fill that decides which traces are powered,
// the beat toggling random gates and the lamp at the goal node lighting when
// a path reaches it.
//
// New look: the board is drawn in 3D from Blender meshes
// (data/circuitmaze/*.obj, built by tools/circuit_maze_assets.py) with
// custom shaders: an emerald solder-mask board with gold trim and grid
// guides, static chips/capacitors/LEDs on the border, small LED domes on
// every cell of the circuit text, a pedestal lamp at the goal node and
// glowing traces with signal packets racing along powered copper. A full
// screen backdrop shader paints the dark bench behind the board.
//
// Frame-rate independence: every animation is driven by frameClock.frameSeconds
// (ease/decay/Every/beatOnce), and the scene draws on every refresh.
class CircuitGate {
  int x1, y1, x2, y2;
  int id;             // index in the gate state texture
  boolean exists;
  boolean isOpen;
  float openVis;      // 0 closed .. 1 open, eased for the shader
  float e1, e2;       // eased power at each endpoint (0 or 1)

  CircuitGate(int x1, int y1, int x2, int y2, boolean exists, boolean isOpen) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.exists = exists;
    this.isOpen = isOpen;
  }
}

// One Blender OBJ: positions and per-vertex colour/material in the board
// frame (X right, Y down the screen, Z out of the board), plus triangles.
class CircuitMesh {
  float[] pos;   // x, y, z per vertex
  float[] look;  // r, g, b, material per vertex (variation done by the loaders)
  int[] tris;    // triangle vertex indices
}

class CircuitMazeScene implements IScene {
  int cols = 24;
  int rows = 14;

  CircuitGate[][] rightGates;
  CircuitGate[][] downGates;
  CircuitGate[] gatesList;
  boolean[][] reachable;
  boolean[][] letterMask;
  // The text the mask was traced from: the mask is only redrawn when it
  // changes, not on every visit or regenerate (each trace made a buffer + font).
  String letterMaskText = null;
  PFont letterFont;

  boolean hasCompletePath = false;
  float lampGlow = 0f;
  float beatFlash = 0f;
  boolean debugOverrideOpen = false;

  float openBias = 0.72f;
  Every oneSecond = new Every(1.0f);   // a random gate may flip once a second

  // A/X/Y already have jobs (regen/pulse/debug), so sticks map by hand in
  // applyController rather than via routeParamsToSticks' default A-reset.
  SceneParam pPulseSpeed = new SceneParam("speed", "Pulse Speed", 0.3, 3.0, 1);
  SceneParam pChaos      = new SceneParam("chaos", "Beat Chaos",  0.3, 3.0, 1);
  SceneParam pOpenBias   = new SceneParam("open",  "Open Bias (next regen)", 0.3, 0.95, 0.72);
  SceneParam[] params = { pPulseSpeed, pChaos, pOpenBias };

  // ── Board layout (cell units: one grid step) ────────────────────────────
  float halfW = 12.8f, halfH = 8.32f;   // board half extents in cells
  float marginX = 1.3f, marginY = 1.82f;
  float goalX = 11.5f, goalY = 6.5f;

  // ── Rendering state ─────────────────────────────────────────────────────
  CircuitMesh boardMesh, partsMesh, lampMesh, ledMesh;
  PShape boardShape, partsShape, lampShape, ledShape, traceShape;
  PGraphics shapeOwner;
  PImage gateState;
  int stateSide = 32;
  boolean circuitDirty = true;

  PShader backdropShader, boardShader, partsShader, traceShader, ledShader, lampShader;

  // ── Animation state (all advanced by elapsed time) ──────────────────────
  float sceneTime = 0f;   // seconds since the scene started (shader time)
  float flowClock = 0f;   // cycles of signal-flow travel along the traces
  float bass = 0f, mid = 0f, high = 0f;

  final float LAMP_SCALE = 0.72f;
  final float LED_SCALE = 0.155f;
  final float TRACE_Z = 0.035f;
  final float TRACE_HALF_WIDTH = 0.33f;
  final float MIN_MARGIN_X = 0.9f;
  final float MIN_MARGIN_Y = 1.0f;
  final float BOARD_ASPECT_Y = 0.65f;

  CircuitMazeScene() {}

  // ── Maze logic (kept from the original scene) ───────────────────────────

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

  // Fit the board to the grid. The board mesh keeps its fixed 2 : 1.3 shape;
  // the margins absorb the difference so the border strips with the static
  // parts always stay outside the grid.
  void layOutBoard() {
    float gridW = cols - 1;
    float gridH = rows - 1;
    float aspect = 1f / BOARD_ASPECT_Y;
    float byWidth = gridW * 0.5f + MIN_MARGIN_X;
    float byHeight = aspect * (gridH * 0.5f + MIN_MARGIN_Y);
    float byBorder = (gridH * 0.5f + 0.15f) / 0.52f;   // border parts start at |y| = 0.55
    halfW = max(byWidth, max(byHeight, byBorder));
    halfH = halfW * BOARD_ASPECT_Y;
    marginX = halfW - gridW * 0.5f;
    marginY = halfH - gridH * 0.5f;
    goalX = gridW * 0.5f;
    goalY = gridH * 0.5f;
  }

  void buildCircuit() {
    openBias = pOpenBias.value;
    updateLetterGrid(config.CIRCUIT_TEXT);
    layOutBoard();

    rightGates = new CircuitGate[cols - 1][rows];
    downGates = new CircuitGate[cols][rows - 1];
    reachable = new boolean[cols][rows];
    int total = (cols - 1) * rows + cols * (rows - 1);
    gatesList = new CircuitGate[total];
    int nextId = 0;

    for (int x = 0; x < cols - 1; x++) {
      for (int y = 0; y < rows; y++) {
        boolean letter = isLetterNode(x, y) && isLetterNode(x + 1, y);
        boolean exists = letter || (random(1) < 0.18f);
        boolean gateOpen = letter ? true : random(1) < openBias;
        CircuitGate g = new CircuitGate(x, y, x + 1, y, exists, gateOpen);
        g.id = nextId;
        gatesList[nextId++] = g;
        rightGates[x][y] = g;
      }
    }
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows - 1; y++) {
        boolean letter = isLetterNode(x, y) && isLetterNode(x, y + 1);
        boolean exists = letter || (random(1) < 0.12f);
        boolean gateOpen = letter ? true : random(1) < openBias;
        CircuitGate g = new CircuitGate(x, y, x, y + 1, exists, gateOpen);
        g.id = nextId;
        gatesList[nextId++] = g;
        downGates[x][y] = g;
      }
    }

    forceBackbonePath();
    createStateTexture(total);
    lampGlow = 0f;
    beatFlash = 0f;
    refreshFlowState();
    for (int i = 0; i < gatesList.length; i++) {
      CircuitGate g = gatesList[i];
      g.openVis = g.isOpen ? 1f : 0f;
      g.e1 = (g.exists && reachable[g.x1][g.y1]) ? 1f : 0f;
      g.e2 = (g.exists && reachable[g.x2][g.y2]) ? 1f : 0f;
    }
    circuitDirty = true;
  }

  void forceBackbonePath() {
    int x = 0;
    int y = 0;
    while (x < cols - 1 || y < rows - 1) {
      if (x < cols - 1 && y < rows - 1) {
        if (random(1) < 0.5f) {
          CircuitGate g = rightGates[x][y];
          g.exists = true;
          g.isOpen = true;
          x++;
        } else {
          CircuitGate g = downGates[x][y];
          g.exists = true;
          g.isOpen = true;
          y++;
        }
      } else if (x < cols - 1) {
        CircuitGate g = rightGates[x][y];
        g.exists = true;
        g.isOpen = true;
        x++;
      } else {
        CircuitGate g = downGates[x][y];
        g.exists = true;
        g.isOpen = true;
        y++;
      }
    }
  }

  void triggerBeatPulse(float bassLevel, float highLevel) {
    beatFlash = 1f;
    float bassNorm = constrain(bassLevel, 0f, 1f);
    int toggles = round((3f + 7f * bassNorm) * pChaos.value);
    for (int i = 0; i < toggles; i++) toggleRandomGate();
    if (highLevel > 0.55f) {
      toggleRandomGate();
      toggleRandomGate();
    }
  }

  void toggleRandomGate() {
    if (random(1) < 0.5f) {
      int x = (int) random(cols - 1);
      int y = (int) random(rows);
      CircuitGate g = rightGates[x][y];
      if (g.exists && !isLetterGate(g)) g.isOpen = !g.isOpen;
    } else {
      int x = (int) random(cols);
      int y = (int) random(rows - 1);
      CircuitGate g = downGates[x][y];
      if (g.exists && !isLetterGate(g)) g.isOpen = !g.isOpen;
    }
  }

  // Flood-fill queue kept between calls (it runs every frame); each cell is
  // queued at most once, so cols * rows always fits.
  int[] reachQueueX = new int[0], reachQueueY = new int[0];

  void markReachable() {
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) reachable[x][y] = false;
    }
    int capacity = cols * rows;
    if (reachQueueX.length < capacity) {
      reachQueueX = new int[capacity];
      reachQueueY = new int[capacity];
    }
    int[] qx = reachQueueX;
    int[] qy = reachQueueY;
    int head = 0;
    int tail = 0;

    // Batteries: every 8 columns, all rows act as power source.
    for (int x = 0; x < cols; x += 8) {
      for (int y = 0; y < rows; y++) {
        reachable[x][y] = true;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
      }
    }
    // Letters always lit: seed every letter node as source.
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) {
        if (isLetterNode(x, y) && !reachable[x][y]) {
          reachable[x][y] = true;
          qx[tail] = x;
          qy[tail] = y;
          tail++;
        }
      }
    }

    while (head < tail) {
      int cx = qx[head];
      int cy = qy[head];
      head++;
      if (cx > 0) {
        CircuitGate g = rightGates[cx - 1][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx - 1][cy]) {
          reachable[cx - 1][cy] = true;
          qx[tail] = cx - 1;
          qy[tail] = cy;
          tail++;
        }
      }
      if (cx < cols - 1) {
        CircuitGate g = rightGates[cx][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx + 1][cy]) {
          reachable[cx + 1][cy] = true;
          qx[tail] = cx + 1;
          qy[tail] = cy;
          tail++;
        }
      }
      if (cy > 0) {
        CircuitGate g = downGates[cx][cy - 1];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx][cy - 1]) {
          reachable[cx][cy - 1] = true;
          qx[tail] = cx;
          qy[tail] = cy - 1;
          tail++;
        }
      }
      if (cy < rows - 1) {
        CircuitGate g = downGates[cx][cy];
        if (g.exists && (g.isOpen || debugOverrideOpen) && !reachable[cx][cy + 1]) {
          reachable[cx][cy + 1] = true;
          qx[tail] = cx;
          qy[tail] = cy + 1;
          tail++;
        }
      }
    }
  }

  void refreshFlowState() {
    markReachable();
    hasCompletePath = reachable[cols - 1][rows - 1];
  }

  // ── Animation (elapsed-time driven) ─────────────────────────────────────

  void updateVisualState(float dt) {
    float openRate = ease(0.20f);
    float powerRate = ease(0.18f);
    for (int i = 0; i < gatesList.length; i++) {
      CircuitGate g = gatesList[i];
      g.openVis = lerp(g.openVis, g.isOpen ? 1f : 0f, openRate);
      float t1 = (g.exists && reachable[g.x1][g.y1]) ? 1f : 0f;
      float t2 = (g.exists && reachable[g.x2][g.y2]) ? 1f : 0f;
      g.e1 = lerp(g.e1, t1, powerRate);
      g.e2 = lerp(g.e2, t2, powerRate);
    }
    hasCompletePath = reachable[cols - 1][rows - 1];
    lampGlow = lerp(lampGlow, hasCompletePath ? 1f : 0f, ease(0.07f));
    beatFlash *= decay(0.86f);
    bass = lerp(bass, constrain(analyzer.bass, 0f, 1f), ease(0.30f));
    mid = lerp(mid, constrain(analyzer.mid, 0f, 1f), ease(0.30f));
    high = lerp(high, constrain(analyzer.high, 0f, 1f), ease(0.30f));
    sceneTime += dt;
    flowClock += dt * (0.24f + 0.38f * bass + 0.85f * beatFlash) * pPulseSpeed.value;
  }

  // ── Mesh and shader loading ─────────────────────────────────────────────

  // Parse a circuitmaze OBJ: `v x y z r g b m` and `f a b c`. The file is
  // Y-up; the inverse turn puts it back in the board frame the meshes were
  // authored in (X right, Y down, Z out of the board).
  CircuitMesh loadMesh(String name) {
    String[] rows = loadStrings("circuitmaze/" + name);
    FloatList pos = new FloatList();
    FloatList look = new FloatList();
    IntList tris = new IntList();
    int[] indexMap = new int[rows.length + 1];
    int count = 0;
    for (int i = 0; i < rows.length; i++) {
      String row = rows[i];
      if (row.startsWith("v ")) {
        String[] f = splitTokens(row);
        float ox = float(f[1]), oy = float(f[2]), oz = float(f[3]);
        pos.append(ox);
        pos.append(-oz);
        pos.append(oy);
        look.append(float(f[4]));
        look.append(float(f[5]));
        look.append(float(f[6]));
        look.append(float(f[7]));
        count++;
        indexMap[count] = count - 1;
      } else if (row.startsWith("f ")) {
        String[] f = splitTokens(row);
        tris.append(indexMap[int(f[1])]);
        tris.append(indexMap[int(f[2])]);
        tris.append(indexMap[int(f[3])]);
      }
    }
    CircuitMesh mesh = new CircuitMesh();
    mesh.pos = pos.array();
    mesh.look = look.array();
    mesh.tris = tris.array();
    return mesh;
  }

  void loadAssets() {
    if (boardMesh == null) {
      boardMesh = loadMesh("board.obj");
      partsMesh = loadMesh("parts.obj");
      lampMesh = loadMesh("lamp.obj");
      ledMesh = loadMesh("led.obj");
    }
    if (backdropShader == null) {
      backdropShader = loadShader("circuitmaze/backdrop.glsl");
      boardShader = loadShader("circuitmaze/board.frag", "circuitmaze/mesh.vert");
      partsShader = loadShader("circuitmaze/parts.frag", "circuitmaze/mesh.vert");
      traceShader = loadShader("circuitmaze/trace.frag", "circuitmaze/trace.vert");
      ledShader = loadShader("circuitmaze/led.frag", "circuitmaze/led.vert");
      lampShader = loadShader("circuitmaze/lamp.frag", "circuitmaze/mesh.vert");
    }
  }

  PShape buildMeshShape(PGraphics pg, CircuitMesh m) {
    PShape shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    float[] p = m.pos;
    float[] l = m.look;
    int[] t = m.tris;
    for (int i = 0; i + 2 < t.length; i += 3) {
      int ia = t[i], ib = t[i + 1], ic = t[i + 2];
      int pa = ia * 3, pb = ib * 3, pc = ic * 3;
      float ux = p[pb] - p[pa], uy = p[pb + 1] - p[pa + 1], uz = p[pb + 2] - p[pa + 2];
      float vx = p[pc] - p[pa], vy = p[pc + 1] - p[pa + 1], vz = p[pc + 2] - p[pa + 2];
      float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      float len = sqrt(nx * nx + ny * ny + nz * nz);
      if (len < 1e-9f) continue;
      nx /= len;
      ny /= len;
      nz /= len;
      for (int k = 0; k < 3; k++) {
        int v = t[i + k];
        shape.attrib("a_look", l[v * 4], l[v * 4 + 1], l[v * 4 + 2], l[v * 4 + 3]);
        shape.normal(nx, ny, nz);
        shape.vertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
      }
    }
    shape.endShape();
    return shape;
  }

  void createStateTexture(int totalGates) {
    int side = 8;
    while (side * side < totalGates) side *= 2;
    stateSide = side;
    gateState = createImage(stateSide, stateSide, RGB);
    gateState.loadPixels();
    for (int i = 0; i < gateState.pixels.length; i++) gateState.pixels[i] = 0xFF000000;
    gateState.updatePixels();
    // The trace shader samples each gate at the exact centre of its texel,
    // so default linear texture filtering never mixes two gate states.
  }

  // Write the eased gate state (open amount, power at both ends) to the
  // texture the trace shader samples. 1 pixel per gate, so toggling gates
  // never rebuilds any geometry.
  void writeGateState() {
    if (gateState == null) return;
    gateState.loadPixels();
    int[] px = gateState.pixels;
    for (int i = 0; i < gatesList.length; i++) {
      CircuitGate g = gatesList[i];
      int r = (int) (constrain(g.openVis, 0f, 1f) * 255f + 0.5f);
      int gg = (int) (constrain(g.e1, 0f, 1f) * 255f + 0.5f);
      int b = (int) (constrain(g.e2, 0f, 1f) * 255f + 0.5f);
      px[g.id] = 0xFF000000 | (r << 16) | (gg << 8) | b;
    }
    gateState.updatePixels();
  }

  // Trace ribbons: one quad per existing gate, centred on the edge between
  // its two nodes, floating just above the board. Attributes carry a phase
  // that flows through adjacent gates (x + y + along) plus the gate id.
  void buildTraceShape(PGraphics pg) {
    PShape shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();

    float hw = TRACE_HALF_WIDTH;
    float z = TRACE_Z;
    float gridOffX = (cols - 1) * 0.5f;
    float gridOffY = (rows - 1) * 0.5f;

    for (int x = 0; x < cols - 1; x++) {
      for (int y = 0; y < rows; y++) {
        CircuitGate g = rightGates[x][y];
        if (!g.exists) continue;
        float ax = x - gridOffX, ay = y - gridOffY;
        emitTraceQuad(shape, g, ax, ay, ax + 1f, ay, hw, z, x + y, x + y + 1);
      }
    }
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows - 1; y++) {
        CircuitGate g = downGates[x][y];
        if (!g.exists) continue;
        float ax = x - gridOffX, ay = y - gridOffY;
        emitTraceQuad(shape, g, ax, ay, ax, ay + 1f, hw, z, x + y, x + y + 1);
      }
    }
    shape.endShape();
    traceShape = shape;
  }

  void emitTraceQuad(PShape shape, CircuitGate g, float ax, float ay, float bx, float by,
                     float hw, float z, float phase0, float phase1) {
    float dx = bx - ax, dy = by - ay;
    float perpX = -dy, perpY = dx;    // unit length: gates are one cell long
    float letter = isLetterGate(g) ? 1f : 0f;
    float seed = gateSeed(g);
    // Corner order: A-, B-, B+, A- (tri 1), A-, B+, A+ (tri 2).
    float[] px = { ax - perpX * hw, bx - perpX * hw, bx + perpX * hw,
                   ax - perpX * hw, bx + perpX * hw, ax + perpX * hw };
    float[] py = { ay - perpY * hw, by - perpY * hw, by + perpY * hw,
                   ay - perpY * hw, by + perpY * hw, ay + perpY * hw };
    float[] across = { -1f, -1f, 1f, -1f, 1f, 1f };
    float[] along = { 0f, 1f, 1f, 0f, 1f, 0f };
    float[] phase = { phase0, phase1, phase1, phase0, phase1, phase0 };
    for (int i = 0; i < 6; i++) {
      shape.attrib("a_uv", phase[i], across[i], seed, 0f);
      shape.attrib("a_gate", g.id, letter, along[i], 0f);
      shape.vertex(px[i], py[i], z);
    }
  }

  float gateSeed(CircuitGate g) {
    return hash2(g.x1, g.y1, g.x2, g.y2);
  }

  float nodeSeed(float a, float b, float c, float d) {
    return hash2(a, b, c, d);
  }

  float hash2(float a, float b, float c, float d) {
    float h = sin(a * 12.9898f + b * 78.233f + c * 37.719f + d * 4.1414f) * 43758.5453f;
    return h - floor(h);
  }

  // LED domes on every cell of the circuit text, merged into one mesh.
  // Rebuilt only when the maze layout changes (text width or rebuild).
  void buildLedShape(PGraphics pg) {
    PShape shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    CircuitMesh t = ledMesh;
    float scale = LED_SCALE;
    float gridOffX = (cols - 1) * 0.5f;
    float gridOffY = (rows - 1) * 0.5f;
    for (int x = 0; x < cols; x++) {
      for (int y = 0; y < rows; y++) {
        if (!isLetterNode(x, y)) continue;
        float ox = x - gridOffX;
        float oy = y - gridOffY;
        float phase = x * 0.37f + y * 0.23f;
        float seed = nodeSeed(x, y, 0f, 0f);
        for (int i = 0; i + 2 < t.tris.length; i += 3) {
          int ia = t.tris[i], ib = t.tris[i + 1], ic = t.tris[i + 2];
          int pa = ia * 3, pb = ib * 3, pc = ic * 3;
          float ux = t.pos[pb] - t.pos[pa], uy = t.pos[pb + 1] - t.pos[pa + 1], uz = t.pos[pb + 2] - t.pos[pa + 2];
          float vx = t.pos[pc] - t.pos[pa], vy = t.pos[pc + 1] - t.pos[pa + 1], vz = t.pos[pc + 2] - t.pos[pa + 2];
          float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          float len = sqrt(nx * nx + ny * ny + nz * nz);
          if (len < 1e-9f) continue;
          nx /= len;
          ny /= len;
          nz /= len;
          for (int k = 0; k < 3; k++) {
            int v = t.tris[i + k] * 3;
            shape.attrib("a_led", phase, seed, 0f, 0f);
            shape.normal(nx, ny, nz);
            shape.vertex(ox + t.pos[v] * scale, oy + t.pos[v + 1] * scale, TRACE_Z + t.pos[v + 2] * scale);
          }
        }
      }
    }
    shape.endShape();
    ledShape = shape;
  }

  void buildCircuitShapes(PGraphics pg) {
    buildLedShape(pg);
    buildTraceShape(pg);
    circuitDirty = false;
  }

  void ensureAssets(PGraphics pg) {
    loadAssets();
    if (shapeOwner != pg) {
      shapeOwner = pg;
      boardShape = buildMeshShape(pg, boardMesh);
      partsShape = buildMeshShape(pg, partsMesh);
      lampShape = buildMeshShape(pg, lampMesh);
      circuitDirty = true;
    }
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  float fitScale(PGraphics pg, float tiltX) {
    float projectedHalfH = halfH * cos(tiltX);
    float byWidth = pg.width * 0.86f / (2f * halfW);
    float byHeight = pg.height * 0.80f / (2f * max(0.1f, projectedHalfH));
    return min(byWidth, byHeight);
  }

  // Set exactly the uniforms each shader declares, so no missing-uniform
  // warnings reach the console.
  void setBackdropUniforms() {
    backdropShader.set("u_time", sceneTime);
    backdropShader.set("u_bass", bass);
    backdropShader.set("u_mid", mid);
    backdropShader.set("u_high", high);
    backdropShader.set("u_beat", beatFlash);
    backdropShader.set("u_lamp", lampGlow);
  }

  void setBoardUniforms() {
    boardShader.set("u_time", sceneTime);
    boardShader.set("u_flow", flowClock);
    boardShader.set("u_bass", bass);
    boardShader.set("u_beat", beatFlash);
    boardShader.set("u_lamp", lampGlow);
    boardShader.set("u_grid", cols - 1, rows - 1, marginX, marginY);
    boardShader.set("u_goal", goalX, goalY);
  }

  void setPartsUniforms() {
    partsShader.set("u_time", sceneTime);
    partsShader.set("u_flow", flowClock);
    partsShader.set("u_bass", bass);
    partsShader.set("u_beat", beatFlash);
  }

  void setTraceUniforms() {
    traceShader.set("u_flow", flowClock);
    traceShader.set("u_bass", bass);
    traceShader.set("u_mid", mid);
    traceShader.set("u_beat", beatFlash);
    traceShader.set("u_state", gateState);
    traceShader.set("u_stateSide", (float) stateSide);
  }

  void setLedUniforms() {
    ledShader.set("u_time", sceneTime);
    ledShader.set("u_flow", flowClock);
    ledShader.set("u_bass", bass);
    ledShader.set("u_high", high);
    ledShader.set("u_beat", beatFlash);
  }

  void setLampUniforms() {
    lampShader.set("u_time", sceneTime);
    lampShader.set("u_flow", flowClock);
    lampShader.set("u_bass", bass);
    lampShader.set("u_beat", beatFlash);
    lampShader.set("u_lamp", lampGlow);
  }

  void drawScene(PGraphics pg) {
    ensureAssets(pg);
    if (rightGates == null) onEnter();
    if (circuitDirty || traceShape == null || ledShape == null) buildCircuitShapes(pg);

    float dt = frameClock.frameSeconds;
    if (beatOnce()) triggerBeatPulse(analyzer.bass, analyzer.high);
    // One-off choice on the once-a-second timer, not a per-frame probability.
    if (oneSecond.ready() && random(1) < 0.8f) toggleRandomGate(); // fps-ok: one choice per second
    refreshFlowState();
    updateVisualState(dt);
    writeGateState();

    // background() is what clears the depth buffer. Without it the swaying
    // board is hidden behind its own depth from earlier frames, and more of
    // it disappears every second.
    pg.background(0);
    pg.pushStyle();
    pg.pushMatrix();
    try {
      // Backdrop behind the board. With the depth test off the rect would
      // still write to the depth buffer, clipping the tilted board behind
      // its plane; keep depth writes off for this pass too.
      pg.hint(DISABLE_DEPTH_TEST);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.noStroke();
      pg.fill(255);
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      pg.shapeMode(CORNER);
      backdropShader.set("u_res", (float) pg.width, (float) pg.height);
      setBackdropUniforms();
      pg.shader(backdropShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);

      // Board frame: X right, Y down, Z out of the board toward the viewer.
      float tiltX = 0.20f + 0.018f * sin(sceneTime * 0.33f);
      float swayY = 0.05f * sin(sceneTime * 0.24f);
      float unit = fitScale(pg, tiltX);
      pg.pushMatrix();
      pg.translate(pg.width * 0.5f, pg.height * 0.53f, 0f);
      pg.rotateX(tiltX);
      pg.rotateY(swayY);
      pg.scale(unit);
      // Our shaders declare PROCESSING_LIGHT_SHADER, so Processing only
      // chooses them for the meshes while lights are on. noLights() makes it
      // fall back to the white default shader for every shape.
      pg.lights();

      // Board and static parts are authored in the normalised mesh frame
      // (X -1..1, Y -0.65..0.65, Z out); one uniform scale maps them to cells.
      pg.pushMatrix();
      pg.scale(halfW);
      pg.shader(boardShader);
      setBoardUniforms();
      pg.shape(boardShape);
      pg.shader(partsShader);
      setPartsUniforms();
      pg.shape(partsShape);
      pg.popMatrix();

      // Live traces on top of the board, additive so powered copper glows.
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.shader(traceShader);
      setTraceUniforms();
      pg.shape(traceShape);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);

      // LED domes on the circuit text.
      pg.shader(ledShader);
      setLedUniforms();
      pg.shape(ledShape);

      // Goal lamp, standing on the goal node.
      pg.pushMatrix();
      pg.translate(goalX, goalY, 0.03f);
      pg.scale(LAMP_SCALE);
      pg.shader(lampShader);
      setLampUniforms();
      pg.shape(lampShape);
      pg.popMatrix();

      pg.resetShader();
      pg.popMatrix();
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.popMatrix();
      pg.popStyle();
    }

    sceneHUD(pg, "Circuit Maze: \"" + config.CIRCUIT_TEXT + "\"", new String[]{
      "Beat toggles random gates   Grid: " + cols + "x" + rows,
      "Complete path: " + (hasCompletePath ? "YES - lamp lit" : "NO"),
      debugOverrideOpen ? "[FORCE ON OVERRIDE ACTIVE]" : "A rebuild  X pulse  Y force-open toggle",
      "speed " + nf(pPulseSpeed.value, 1, 2) + "  chaos " + nf(pChaos.value, 1, 2)
        + "  open-bias " + nf(pOpenBias.value, 1, 2)
    });
  }

  // ── Lifecycle and input ─────────────────────────────────────────────────

  boolean needsWarmUp() { return true; }

  void warmUp(PGraphics pg) {
    ensureAssets(pg);
    onEnter();
    buildCircuitShapes(pg);
  }

  void onEnter() {
    if (boardMesh == null) loadAssets();
    buildCircuit();
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void applyController(Controller c) {
    if (c.aJustPressed) buildCircuit();
    if (c.xJustPressed) triggerBeatPulse(analyzer.bass, analyzer.high);
    if (c.yJustPressed) debugOverrideOpen = !debugOverrideOpen;
    // A/X/Y are taken, so sticks are mapped by hand rather than via
    // routeParamsToSticks (which would bind A to a knob reset).
    float dz = 0.12f;
    float lx = (c.lx - width * 0.5f) / (width * 0.5f);
    float ly = (c.ly - height * 0.5f) / (height * 0.5f);
    float rx = (c.rx - width * 0.5f) / (width * 0.5f);
    if (abs(lx) > dz) pPulseSpeed.nudgeNorm(lx * 0.02f);
    if (abs(ly) > dz) pChaos.nudgeNorm(-ly * 0.02f);
    if (abs(rx) > dz) pOpenBias.nudgeNorm(rx * 0.02f);
  }

  void handleKey(char k) {
    if (k == 'r' || k == 'R') {
      buildCircuit();
      return;
    }
    if (k == 'f' || k == 'F') {
      debugOverrideOpen = !debugOverrideOpen;
      return;
    }
    if (k == ' ') {
      triggerBeatPulse(analyzer.bass, analyzer.high);
      return;
    }
    handleParamKey(k);
  }

  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== Circuit Maze ===",
      "Text: " + config.CIRCUIT_TEXT,
      "R: Regenerate Maze",
      "F: Force ON (Debug)",
      "SPACE: Force Pulse",
      "LStick: pulse speed / beat chaos   RStick: open-bias (next regen)",
      "Powered traces carry signal pulses; the goal lamp burns when the path completes."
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
