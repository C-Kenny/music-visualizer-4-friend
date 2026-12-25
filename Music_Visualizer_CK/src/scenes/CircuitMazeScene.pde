// Circuit Maze (#84, second remake): a circuit board that works. One battery
// powers everything; every lit trace leads back to it, and every part is
// wired to something. CircuitBoard.pde holds the wiring and the router.
//
// What the music does: each instrument drives its own row of LEDs through a
// transistor, the display shows the sound behind the circuit text, the
// speaker cone moves with the bass, and beats flip the maze switches. The
// goal lamp lights while a closed route leads through all three stages.
//
// Meshes come from tools/circuit_maze_assets.py. Copper, silkscreen and part
// shadows are flat quads shaped in trace.frag. A small texture carries the
// power, pulse and level of every net, so nothing is rebuilt while playing.
//
// Every animation moves by elapsed time, so the scene draws on every refresh.

// One object from an OBJ file, in the board frame (X right, Y down the
// screen, Z out of the board).
class CircuitMesh {
  float[] pos;   // x, y, z per vertex
  float[] look;  // r, g, b, material per vertex
  int[] tris;
}

class CircuitMazeScene implements IScene {
  static final float BOARD_HALF_WIDTH = 54f;      // cells; the mesh is 2 x 1.3
  static final float COPPER_Z = 0.05f;
  static final float GLOW_REACH = 1.3f;           // cells of glow around copper
  static final float LAMP_SCALE = 4.2f;
  static final float DISPLAY_X = 2f, DISPLAY_Y = -19f, DISPLAY_Z = 1.62f;
  static final float DISPLAY_HALF_W = 26.6f, DISPLAY_HALF_H = 9.6f;
  static final int DOT_COLUMNS = 61, DOT_ROWS = 22;
  static final int MATERIAL_EMISSIVE = 1;
  static final int STATE_SIDE = 16;               // room for 256 nets and parts
  static final float PULSE_RANGE = 255f;          // cells a pulse position can encode

  CircuitBoard circuit;
  boolean forceClosed = false;
  boolean shapesDirty = true;

  SceneParam pFlow  = new SceneParam("speed", "Signal Speed", 0.3, 3.0, 1);
  SceneParam pChaos = new SceneParam("chaos", "Switches per beat", 0.3, 3.0, 1);
  SceneParam pOpenBias = new SceneParam("open", "Closed switches (next board)", 0.1, 0.95, 0.5);
  SceneParam[] params = { pFlow, pChaos, pOpenBias };

  HashMap<String, CircuitMesh> meshes = new HashMap<String, CircuitMesh>();
  PShape boardShape, lampShape, partsShape, copperShape, glowShape, displayShape;
  PGraphics shapeOwner;
  PShader backdropShader, boardShader, partsShader, traceShader, displayShader, lampShader;
  PImage stateImage, textDots;
  String textDotsFor = null;
  PFont textFont;

  float sceneTime = 0f, flowCells = 0f;
  float bass = 0f, mid = 0f, high = 0f, beatFlash = 0f;
  float[] laneLevel = new float[CircuitBoard.CHANNELS];
  float[] laneSinceHit = new float[CircuitBoard.CHANNELS];

  CircuitMazeScene() {}

  // ── Building ────────────────────────────────────────────────────────────

  void buildCircuit() {
    circuit = new CircuitBoard();
    circuit.build(pOpenBias.value);
    if (circuit.unroutedCount > 0) {
      println("[CircuitMaze] " + circuit.unroutedCount + " connections found no route");
    }
    if (stateImage == null) stateImage = createImage(STATE_SIDE, STATE_SIDE, ARGB);
    updateTextDots(config.CIRCUIT_TEXT);
    shapesDirty = true;
  }

  // The circuit text as one pixel per display dot. Redrawn only when the
  // text changes (each redraw makes a buffer).
  void updateTextDots(String text) {
    if (textDots != null && text.equals(textDotsFor)) return;
    textDotsFor = text;
    int scale = 8;
    PGraphics big = createGraphics(DOT_COLUMNS * scale, DOT_ROWS * scale);
    big.beginDraw();
    big.background(0);
    big.fill(255);
    big.textAlign(CENTER, CENTER);
    if (textFont == null) textFont = createFont("Arial Bold", 64);
    big.textFont(textFont);
    float size = big.height * 0.95f;
    big.textSize(size);
    float widest = big.width * 0.92f;
    if (big.textWidth(text) > widest) big.textSize(size * widest / big.textWidth(text));
    big.text(text, big.width * 0.5f, big.height * 0.43f);
    big.loadPixels();
    textDots = createImage(DOT_COLUMNS, DOT_ROWS, RGB);
    textDots.loadPixels();
    for (int x = 0; x < DOT_COLUMNS; x++) {
      for (int y = 0; y < DOT_ROWS; y++) {
        float sum = 0;
        for (int sx = 0; sx < scale; sx++) {
          for (int sy = 0; sy < scale; sy++) {
            sum += brightness(big.pixels[(y * scale + sy) * big.width + x * scale + sx]);
          }
        }
        textDots.pixels[y * DOT_COLUMNS + x] = sum / (scale * scale) > 120 ? color(255) : color(0);
      }
    }
    textDots.updatePixels();
    big.endDraw();
    big.dispose();
  }

  // ── Meshes ──────────────────────────────────────────────────────────────

  // `o name`, `v x y z r g b material`, `f a b c`. The file is Y-up; the
  // inverse turn puts it back in the board frame.
  void loadMeshes(String fileName) {
    FloatList pos = new FloatList(), look = new FloatList();
    IntList tris = new IntList();
    String name = null;
    int count = 0, firstOfPart = 0;
    for (String row : loadStrings("circuitmaze/" + fileName)) {
      String[] f = splitTokens(row);
      if (f.length == 0) continue;
      if (f[0].equals("o")) {
        storeMesh(name, pos, look, tris);
        name = f[1];
        firstOfPart = count;
        pos.clear();
        look.clear();
        tris.clear();
      } else if (f[0].equals("v")) {
        pos.append(float(f[1]));
        pos.append(-float(f[3]));
        pos.append(float(f[2]));
        for (int k = 4; k < 8; k++) look.append(float(f[k]));
        count++;
      } else if (f[0].equals("f")) {
        for (int k = 1; k < 4; k++) tris.append(int(f[k]) - 1 - firstOfPart);
      }
    }
    storeMesh(name, pos, look, tris);
  }

  void storeMesh(String name, FloatList pos, FloatList look, IntList tris) {
    if (name == null) return;
    CircuitMesh mesh = new CircuitMesh();
    mesh.pos = pos.array();
    mesh.look = look.array();
    mesh.tris = tris.array();
    meshes.put(name, mesh);
  }

  void loadAssets() {
    if (meshes.isEmpty()) {
      loadMeshes("board.obj");
      loadMeshes("components.obj");
      loadMeshes("lamp.obj");
    }
    if (backdropShader == null) {
      backdropShader = loadShader("circuitmaze/backdrop.glsl");
      boardShader = loadShader("circuitmaze/board.frag", "circuitmaze/mesh.vert");
      partsShader = loadShader("circuitmaze/parts.frag", "circuitmaze/parts.vert");
      traceShader = loadShader("circuitmaze/trace.frag", "circuitmaze/trace.vert");
      displayShader = loadShader("circuitmaze/display.frag", "circuitmaze/mesh.vert");
      lampShader = loadShader("circuitmaze/lamp.frag", "circuitmaze/mesh.vert");
    }
  }

  void ensureShapes(PGraphics pg) {
    loadAssets();
    if (circuit == null) buildCircuit();
    if (shapeOwner != pg) {
      shapeOwner = pg;
      boardShape = pg.createShape();
      beginTriangles(boardShape);
      addMesh(boardShape, meshes.get("board"), 0, 0, 0, 0, false);
      boardShape.endShape();
      lampShape = pg.createShape();
      beginTriangles(lampShape);
      addMesh(lampShape, meshes.get("lamp"), 0, 0, 0, 0, false);
      lampShape.endShape();
      displayShape = buildDisplayShape(pg);
      shapesDirty = true;
    }
    if (!shapesDirty) return;
    shapesDirty = false;
    partsShape = pg.createShape();
    beginTriangles(partsShape);
    for (CircuitPart part : circuit.parts) {
      addMesh(partsShape, meshes.get(part.kind), part.x, part.y, part.stateId, part.tint, true);
    }
    partsShape.endShape();
    copperShape = buildCopperShape(pg, false);
    glowShape = buildCopperShape(pg, true);
  }

  void beginTriangles(PShape shape) {
    shape.beginShape(TRIANGLES);
    shape.noStroke();
  }

  // Appends one mesh, flat shaded. Placed parts also carry the state that
  // lights them; their emissive faces take the part's own colour.
  void addMesh(PShape shape, CircuitMesh m, float x, float y, int stateId, int tint, boolean placed) {
    float[] p = m.pos, l = m.look;
    for (int i = 0; i + 2 < m.tris.length; i += 3) {
      int a = m.tris[i] * 3, b = m.tris[i + 1] * 3, c = m.tris[i + 2] * 3;
      float ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      float vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      float len = sqrt(nx * nx + ny * ny + nz * nz);
      if (len < 1e-9f) continue;
      for (int k = 0; k < 3; k++) {
        int v = m.tris[i + k];
        int material = round(l[v * 4 + 3]);
        if (placed && material == MATERIAL_EMISSIVE) {
          shape.attrib("a_look", red(tint) / 255f, green(tint) / 255f, blue(tint) / 255f, material);
        } else {
          shape.attrib("a_look", l[v * 4], l[v * 4 + 1], l[v * 4 + 2], material);
        }
        if (placed) shape.attrib("a_state", stateId, 0f);
        shape.normal(nx / len, ny / len, nz / len);
        shape.vertex(x + p[v * 3], y + p[v * 3 + 1], p[v * 3 + 2]);
      }
    }
  }

  PShape buildDisplayShape(PGraphics pg) {
    PShape shape = pg.createShape();
    beginTriangles(shape);
    float[] cornerX = { -1, 1, 1, -1, 1, -1 }, cornerY = { -1, -1, 1, -1, 1, 1 };
    for (int i = 0; i < 6; i++) {
      shape.attrib("a_look", cornerX[i] * 0.5f + 0.5f, cornerY[i] * 0.5f + 0.5f, 0f, 0f);
      shape.normal(0, 0, 1);
      shape.vertex(DISPLAY_X + cornerX[i] * DISPLAY_HALF_W, DISPLAY_Y + cornerY[i] * DISPLAY_HALF_H, DISPLAY_Z);
    }
    shape.endShape();
    return shape;
  }

  // Shadows and back copper first, then front copper, pads and lettering.
  final int[] LAYER_ORDER = {
    COPPER_BACK, COPPER_SHADOW, COPPER_TRACE, COPPER_PAD, COPPER_VIA, COPPER_SILK
  };

  // glow: only the copper that can light up, with room around it for light.
  PShape buildCopperShape(PGraphics pg, boolean glow) {
    PShape shape = pg.createShape();
    beginTriangles(shape);
    for (int kind : LAYER_ORDER) {
      for (CopperPiece piece : circuit.copper) {
        if (piece.kind != kind) continue;
        if (glow && (piece.net == null || piece.net.ground)) continue;
        addCopper(shape, piece, glow);
      }
    }
    shape.endShape();
    return shape;
  }

  // One quad per piece. a_seg holds the position inside the piece (across,
  // along, length, half width); the fragment shader cuts the rounded shape.
  // A shadow is a box instead: x2/y2 are its half size.
  void addCopper(PShape shape, CopperPiece piece, boolean glow) {
    boolean box = piece.kind == COPPER_SHADOW;
    float halfWidth = box ? piece.x2 : piece.halfWidth;
    float length = box ? piece.y2 : dist(piece.x1, piece.y1, piece.x2, piece.y2);
    float dirX = 1f, dirY = 0f;
    if (!box && length > 0f) {
      dirX = (piece.x2 - piece.x1) / length;
      dirY = (piece.y2 - piece.y1) / length;
    }
    float reach = box ? 1.5f : (glow ? GLOW_REACH : 0.12f);
    float alongMin = box ? -halfWidth - reach : -halfWidth - reach;
    float alongMax = box ? halfWidth + reach : length + halfWidth + reach;
    float side = box ? length + reach : halfWidth + reach;
    boolean lights = piece.net != null && !piece.net.ground;
    int tint = piece.net == null ? 0 : piece.net.tint;
    float[] along = { alongMin, alongMax, alongMax, alongMin, alongMax, alongMin };
    float[] across = { -side, -side, side, -side, side, side };
    for (int i = 0; i < 6; i++) {
      shape.attrib("a_seg", across[i], along[i], length, halfWidth);
      shape.attrib("a_info", lights ? piece.net.stateId : -1f, piece.startDistance, piece.kind, 0f);
      shape.attrib("a_tint", red(tint) / 255f, green(tint) / 255f, blue(tint) / 255f);
      shape.vertex(piece.x1 + dirX * along[i] - dirY * across[i],
                   piece.y1 + dirY * along[i] + dirX * across[i], COPPER_Z);
    }
  }

  // ── Music ───────────────────────────────────────────────────────────────

  void updateMusic(float dt) {
    InstrumentLane[] lanes = {
      analyzer.kick, analyzer.bassLine, analyzer.snare, analyzer.vocals, analyzer.hats
    };
    for (int c = 0; c < lanes.length; c++) {
      float loud = constrain(lanes[c].level, 0f, 1f);
      laneLevel[c] = lerp(laneLevel[c], loud, ease(loud > laneLevel[c] ? 0.5f : 0.14f));
      // sinceHit falls back to 0 on a new hit: one pulse per hit.
      if (lanes[c].sinceHit < laneSinceHit[c]) {
        circuit.startPulse(circuit.channelNets[c]);
        if (c == 1) circuit.startPulse(circuit.speakerNet);
        if (c == 4) circuit.startPulses(circuit.memoryNets);
      }
      laneSinceHit[c] = lanes[c].sinceHit;
    }
    bass = lerp(bass, constrain(analyzer.bass, 0f, 1f), ease(0.30f));
    mid = lerp(mid, constrain(analyzer.mid, 0f, 1f), ease(0.30f));
    high = lerp(high, constrain(analyzer.high, 0f, 1f), ease(0.30f));
    beatFlash *= decay(0.88f);
    if (beatOnce()) triggerBeat();
    sceneTime += dt;
    flowCells += dt * (9f + 14f * bass) * pFlow.value;
  }

  void triggerBeat() {
    beatFlash = 1f;
    circuit.startPulse(circuit.batteryNet);
    circuit.startPulse(circuit.railNet);
    circuit.startPulses(circuit.displayNets);
    circuit.startPulses(circuit.headerNets);
    circuit.startPulses(circuit.mazeNets);
    int flips = max(1, round(1.4f * pChaos.value));
    for (int i = 0; i < flips; i++) circuit.toggleRandomSwitch();
  }

  // One pixel per net or part: red power, green pulse position, blue level.
  void writeState() {
    stateImage.loadPixels();
    for (int i = 0; i < min(circuit.stateCount, stateImage.pixels.length); i++) {
      int powerByte = round(constrain(circuit.power.get(i), 0f, 1f) * 255f);
      int pulseByte = round(min(circuit.pulse.get(i), PULSE_RANGE));
      int levelByte = round(constrain(circuit.level.get(i), 0f, 1f) * 255f);
      stateImage.pixels[i] = 0xFF000000 | (powerByte << 16) | (pulseByte << 8) | levelByte;
    }
    stateImage.updatePixels();
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    ensureShapes(pg);
    updateMusic(frameClock.frameSeconds);
    circuit.update(frameClock.frameSeconds, laneLevel, forceClosed);
    writeState();
    float lampPower = circuit.power.get(circuit.lampState);

    // background() is also what clears the depth buffer.
    pg.background(0);
    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.hint(DISABLE_DEPTH_TEST);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.noStroke();
      pg.fill(255);
      pg.rectMode(CORNER);
      pg.shapeMode(CORNER);
      backdropShader.set("u_res", (float) pg.width, (float) pg.height);
      backdropShader.set("u_time", sceneTime);
      backdropShader.set("u_bass", bass);
      backdropShader.set("u_mid", mid);
      backdropShader.set("u_high", high);
      backdropShader.set("u_beat", beatFlash);
      backdropShader.set("u_lamp", lampPower);
      pg.shader(backdropShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);

      float cell = min(pg.width * 0.90f / (2f * BOARD_HALF_WIDTH), pg.height * 0.84f / (1.3f * BOARD_HALF_WIDTH));
      pg.translate(pg.width * 0.5f, pg.height * 0.5f, 0f);
      pg.rotateX(0.30f + 0.03f * sin(sceneTime * 0.33f));
      pg.rotateY(0.07f * sin(sceneTime * 0.24f));
      pg.scale(cell);
      // The mesh shaders declare PROCESSING_LIGHT_SHADER, so Processing only
      // uses them while lights are on.
      pg.lights();

      pg.pushMatrix();
      pg.scale(BOARD_HALF_WIDTH);
      boardShader.set("u_half", BOARD_HALF_WIDTH);
      boardShader.set("u_lamp", lampPower);
      boardShader.set("u_beat", beatFlash);
      boardShader.set("u_goal", circuit.lampCellX, circuit.lampCellY);
      boardShader.set("u_screen", DISPLAY_X, DISPLAY_Y);
      pg.shader(boardShader);
      pg.shape(boardShape);
      pg.popMatrix();

      // Copper lies on the board: tested against depth, never written, so
      // overlapping quads cannot hide each other.
      pg.hint(DISABLE_DEPTH_MASK);
      drawCopper(pg, copperShape, 0f);
      pg.hint(ENABLE_DEPTH_MASK);

      partsShader.set("u_state", stateImage);
      partsShader.set("u_stateSide", (float) STATE_SIDE);
      partsShader.set("u_beat", beatFlash);
      partsShader.set("u_speaker", (float) circuit.speakerNet.stateId);
      pg.shader(partsShader);
      pg.shape(partsShape);

      displayShader.set("u_text", textDots);
      displayShader.set("u_dots", (float) DOT_COLUMNS, (float) DOT_ROWS);
      displayShader.set("u_time", sceneTime);
      displayShader.set("u_beat", beatFlash);
      displayShader.set("u_low", laneLevel[0], laneLevel[1], laneLevel[2]);
      displayShader.set("u_top", laneLevel[3], laneLevel[4]);
      pg.shader(displayShader);
      pg.shape(displayShape);

      pg.pushMatrix();
      pg.translate(circuit.lampCellX, circuit.lampCellY, 0f);
      pg.scale(LAMP_SCALE);
      lampShader.set("u_time", sceneTime);
      lampShader.set("u_flow", flowCells * 0.05f);
      lampShader.set("u_bass", bass);
      lampShader.set("u_beat", beatFlash);
      lampShader.set("u_lamp", lampPower);
      pg.shader(lampShader);
      pg.shape(lampShape);
      pg.popMatrix();

      // Light from live copper, added last so it also spills onto parts' feet.
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      drawCopper(pg, glowShape, 1f);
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
      "Battery > regulator > chip > LEDs, display, speaker, switches",
      "LED rows: kick, bass, snare, vocals, hats",
      "Lamp: " + (circuit.lampLit ? "LIT - a route is closed" : "off - no closed route"),
      forceClosed ? "[ALL SWITCHES HELD CLOSED]" : "Beats flip switches",
      "A new board   X pulse   Y hold all switches closed"
    });
  }

  void drawCopper(PGraphics pg, PShape shape, float glow) {
    traceShader.set("u_state", stateImage);
    traceShader.set("u_stateSide", (float) STATE_SIDE);
    traceShader.set("u_flow", flowCells);
    traceShader.set("u_beat", beatFlash);
    traceShader.set("u_glow", glow);
    pg.shader(traceShader);
    pg.shape(shape);
  }

  // ── Lifecycle and input ─────────────────────────────────────────────────

  boolean needsWarmUp() { return true; }

  void warmUp(PGraphics pg) {
    ensureShapes(pg);
  }

  void onEnter() {
    if (circuit == null || !config.CIRCUIT_TEXT.equals(textDotsFor)) buildCircuit();
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void applyController(Controller c) {
    if (circuit == null) return;
    if (c.aJustPressed) buildCircuit();
    if (c.xJustPressed) triggerBeat();
    if (c.yJustPressed) forceClosed = !forceClosed;
    // A/X/Y are taken, so sticks are mapped by hand rather than via
    // routeParamsToSticks (which would bind A to a knob reset).
    float deadZone = 0.12f;
    float lx = (c.lx - width * 0.5f) / (width * 0.5f);
    float ly = (c.ly - height * 0.5f) / (height * 0.5f);
    float rx = (c.rx - width * 0.5f) / (width * 0.5f);
    if (abs(lx) > deadZone) pFlow.nudgeNorm(lx * 0.02f);
    if (abs(ly) > deadZone) pChaos.nudgeNorm(-ly * 0.02f);
    if (abs(rx) > deadZone) pOpenBias.nudgeNorm(rx * 0.02f);
  }

  void handleKey(char k) {
    if (k == 'r' || k == 'R') buildCircuit();
    else if (k == 'f' || k == 'F') forceClosed = !forceClosed;
    else if (k == ' ') { if (circuit != null) triggerBeat(); }
    else handleParamKey(k);
  }

  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== Circuit Maze ===",
      "Text: " + config.CIRCUIT_TEXT,
      "One battery powers every lit trace.",
      "Each instrument lights its own LED row.",
      "The lamp needs a closed switch in all three stages.",
      "R: new board   F: hold switches closed   SPACE: pulse"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "New board"),
      new ControllerLayout("X", "Manual pulse"),
      new ControllerLayout("Y", "Hold all switches closed"),
      new ControllerLayout("LStick \u2194", "Signal speed"),
      new ControllerLayout("LStick \u2195", "Switches flipped per beat"),
      new ControllerLayout("RStick \u2194", "Closed switches on the next board (A)"),
    };
  }
}
