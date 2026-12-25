// Circuit Maze: switches open and close to spell the circuit text.
//
// Every link of the lattice is a knife switch. On a run of beats the scene
// goes round: a random maze route from battery to lamp, each letter alone,
// then the whole text. Only switches move; the light follows because current
// can only pass closed ones. SwitchLattice.pde holds that logic.
//
// Meshes come from tools/circuit_assets.py. Two shapes are built once per
// text; small textures carry each link's state, so nothing is rebuilt while
// playing. Every animation moves by elapsed time.
class CircuitMazeScene implements IScene {
  static final int STATE_SIDE = 64;                // room for 4096 links
  static final int BEATS_MAZE = 6, BEATS_LETTER = 4, BEATS_TEXT = 8;
  static final int MAX_SOLO_LETTERS = 6;           // longer texts skip the solos
  static final float SILENT_BEAT_SECONDS = 0.6f;   // keeps the show going without beats
  static final float SILENCE_AFTER_SECONDS = 1.8f;
  static final float HINGE_AT = 0.26f, CONTACT_AT = 0.74f;   // along a link; also in the shaders
  static final float GLOW_REACH = 0.62f;           // cells of light around a wire
  static final float LIGHT_Z = 0.19f;              // just above the switch knobs
  static final float PULSE_CELLS_PER_SECOND = 38f;
  static final float BATTERY_SCALE = 0.13f, LAMP_SCALE = 0.85f;

  SwitchLattice lattice;
  int step = 0, beatsLeft = BEATS_TEXT;
  boolean holdText = false;

  SceneParam pFlow  = new SceneParam("speed", "Signal Speed", 0.3, 3.0, 1);
  SceneParam pChaos = new SceneParam("chaos", "Idle switches flicking", 0, 3.0, 1);
  SceneParam pPace  = new SceneParam("pace", "Beats per picture", 0.5, 3.0, 1);
  SceneParam[] params = { pFlow, pChaos, pPace };

  CircuitMeshes meshes = new CircuitMeshes();
  PShape metalShape, lightShape, batteryShape, lampShape;
  PGraphics shapeOwner;
  boolean shapesDirty = true;
  PShader backShader, metalShader, lightShader, partsShader, lampShader;
  PImage stateImage, runImage, tintImage;

  float sceneTime = 0f, flowCells = 0f, pulseCells = 1000f;
  float bass = 0f, mid = 0f, high = 0f, beatFlash = 0f;
  float sinceBeat = 0f, silentClock = 0f, lastSnareHit = 0f;

  final int RAIL_TINT = color(255, 160, 60);
  final int MAZE_TINT = color(170, 90, 255);
  final int[] LETTER_TINTS = { color(40, 225, 255), color(255, 70, 150), color(120, 255, 110), color(255, 215, 70) };

  CircuitMazeScene() {}

  // ── The show ────────────────────────────────────────────────────────────

  int soloCount() {
    int letters = lattice.strokes.size();
    return letters > 1 && letters <= MAX_SOLO_LETTERS ? letters : 0;
  }

  // Order: whole text, maze, letter by letter, and round again.
  void showStep(int newStep) {
    step = newStep % (2 + soloCount());
    int beats;
    if (step == 0) {
      lattice.planLetters(-1);
      beats = BEATS_TEXT;
    } else if (step == 1) {
      lattice.planMaze();
      beats = BEATS_MAZE;
    } else {
      lattice.planLetters(step - 2);
      beats = BEATS_LETTER;
    }
    beatsLeft = max(1, round(beats * pPace.value));
  }

  void countBeat() {
    beatFlash = 1f;
    pulseCells = 0f;
    if (holdText) return;
    beatsLeft--;
    if (beatsLeft <= 0) showStep(step + 1);
  }

  void updateMusic(float dt) {
    bass = lerp(bass, constrain(analyzer.bass, 0f, 1f), ease(0.30f));
    mid = lerp(mid, constrain(analyzer.mid, 0f, 1f), ease(0.30f));
    high = lerp(high, constrain(analyzer.high, 0f, 1f), ease(0.30f));
    beatFlash *= decay(0.88f);
    sceneTime += dt;
    flowCells += dt * (4f + 7f * bass) * pFlow.value;
    pulseCells = min(1000f, pulseCells + dt * PULSE_CELLS_PER_SECOND * pFlow.value);
    sinceBeat += dt;
    if (beatOnce()) {
      sinceBeat = 0f;
      silentClock = 0f;
      countBeat();
      lattice.flickIdle(round(10 * pChaos.value));
    } else if (sinceBeat > SILENCE_AFTER_SECONDS) {
      silentClock += dt;
      if (silentClock >= SILENT_BEAT_SECONDS) {
        silentClock -= SILENT_BEAT_SECONDS;
        countBeat();
      }
    }
    // sinceHit falls back to 0 on a new hit.
    if (analyzer.snare.sinceHit < lastSnareHit) lattice.flickIdle(round(16 * pChaos.value));
    lastSnareHit = analyzer.snare.sinceHit;
  }

  // ── Building ────────────────────────────────────────────────────────────

  void buildLattice() {
    lattice = new SwitchLattice(config.CIRCUIT_TEXT);
    shapesDirty = true;
    showStep(0);
  }

  void ensureShapes(PGraphics pg) {
    if (meshes.isEmpty()) {
      meshes.load("circuitmaze/lattice.obj");
      meshes.load("circuitboard/components.obj");
      meshes.load("circuitboard/lamp.obj");
      backShader = loadShader("circuitmaze/panel.glsl");
      metalShader = loadShader("circuitmaze/metal.frag", "circuitmaze/metal.vert");
      lightShader = loadShader("circuitmaze/light.frag", "circuitmaze/light.vert");
      partsShader = loadShader("circuitboard/parts.frag", "circuitboard/parts.vert");
      lampShader = loadShader("circuitboard/lamp.frag", "circuitboard/mesh.vert");
      stateImage = createImage(STATE_SIDE, STATE_SIDE, ARGB);
      runImage = createImage(STATE_SIDE, STATE_SIDE, ARGB);
      tintImage = createImage(STATE_SIDE, STATE_SIDE, ARGB);
    }
    if (lattice == null) buildLattice();
    if (shapeOwner != pg) {
      shapeOwner = pg;
      batteryShape = pg.createShape();
      meshes.beginTriangles(batteryShape);
      meshes.add(batteryShape, meshes.get("battery"), 0, 0, -1, 0, true);
      batteryShape.endShape();
      lampShape = pg.createShape();
      meshes.beginTriangles(lampShape);
      meshes.add(lampShape, meshes.get("lamp"), 0, 0, 0, 0, false);
      lampShape.endShape();
      shapesDirty = true;
    }
    if (!shapesDirty) return;
    shapesDirty = false;
    metalShape = buildMetalShape(pg);
    lightShape = buildLightShape(pg);
  }

  PShape buildMetalShape(PGraphics pg) {
    PShape shape = pg.createShape();
    meshes.beginTriangles(shape);
    for (LatticeLink link : lattice.links) {
      if (link.fixedWire) {
        addPiece(shape, "wire", link, 0f, 1f, false);
        continue;
      }
      addPiece(shape, "wire", link, 0f, HINGE_AT, false);
      addPiece(shape, "blade", link, HINGE_AT, CONTACT_AT, true);
      addPiece(shape, "clip", link, CONTACT_AT, CONTACT_AT, false);
      addPiece(shape, "wire", link, CONTACT_AT, 1f, false);
    }
    CircuitMesh post = meshes.get("post");
    float[] normal = new float[3];
    for (int n = 0; n < lattice.nodeX.size(); n++) {
      for (int i = 0; i + 2 < post.tris.length; i += 3) {
        if (!meshes.faceNormal(post, i, normal)) continue;
        for (int k = 0; k < 3; k++) {
          int v = post.tris[i + k];
          shape.attrib("a_look", post.look[v * 4], post.look[v * 4 + 1], post.look[v * 4 + 2], post.look[v * 4 + 3]);
          shape.attrib("a_link", -1f, 0f, 0f, 0f);
          shape.attrib("a_hinge", 0f, 0f, 0f, 0f);
          shape.normal(normal[0], normal[1], normal[2]);
          shape.vertex(lattice.nodeX.get(n) + post.pos[v * 3], lattice.nodeY.get(n) + post.pos[v * 3 + 1], post.pos[v * 3 + 2]);
        }
      }
    }
    shape.endShape();
    return shape;
  }

  // Lays one mesh along a link between two fractions of its length. a_link:
  // link id, fraction along. a_hinge: hinge point, and which way the blade
  // swings (0 = does not move).
  void addPiece(PShape shape, String meshName, LatticeLink link, float start, float end, boolean swings) {
    CircuitMesh m = meshes.get(meshName);
    float ax = lattice.nodeX.get(link.nodeA), ay = lattice.nodeY.get(link.nodeA);
    float dirX = (lattice.nodeX.get(link.nodeB) - ax) / link.cells;
    float dirY = (lattice.nodeY.get(link.nodeB) - ay) / link.cells;
    float stretch = end > start ? (end - start) * link.cells : 1f;
    float hingeX = ax + dirX * HINGE_AT * link.cells, hingeY = ay + dirY * HINGE_AT * link.cells;
    float swing = swings ? (link.id % 2 == 0 ? 1f : -1f) : 0f;
    float[] normal = new float[3];
    for (int i = 0; i + 2 < m.tris.length; i += 3) {
      if (!meshes.faceNormal(m, i, normal)) continue;
      for (int k = 0; k < 3; k++) {
        int v = m.tris[i + k];
        float along = start * link.cells + m.pos[v * 3] * stretch, across = m.pos[v * 3 + 1];
        shape.attrib("a_look", m.look[v * 4], m.look[v * 4 + 1], m.look[v * 4 + 2], m.look[v * 4 + 3]);
        shape.attrib("a_link", link.id, along / link.cells, 0f, 0f);
        shape.attrib("a_hinge", hingeX, hingeY, swing, 0f);
        shape.normal(dirX * normal[0] - dirY * normal[1], dirY * normal[0] + dirX * normal[1], normal[2]);
        shape.vertex(ax + dirX * along - dirY * across, ay + dirY * along + dirX * across, m.pos[v * 3 + 2]);
      }
    }
  }

  // Light around each link, in three quads so the middle one swings with the
  // blade.
  PShape buildLightShape(PGraphics pg) {
    PShape shape = pg.createShape();
    meshes.beginTriangles(shape);
    for (LatticeLink link : lattice.links) {
      float reach = GLOW_REACH / link.cells;
      if (link.fixedWire) {
        addLightQuad(shape, link, -reach, 1f + reach, 0f);
        continue;
      }
      addLightQuad(shape, link, -reach, HINGE_AT, 0f);
      addLightQuad(shape, link, HINGE_AT, CONTACT_AT, link.id % 2 == 0 ? 1f : -1f);
      addLightQuad(shape, link, CONTACT_AT, 1f + reach, 0f);
    }
    shape.endShape();
    return shape;
  }

  void addLightQuad(PShape shape, LatticeLink link, float start, float end, float swing) {
    float ax = lattice.nodeX.get(link.nodeA), ay = lattice.nodeY.get(link.nodeA);
    float dirX = (lattice.nodeX.get(link.nodeB) - ax) / link.cells;
    float dirY = (lattice.nodeY.get(link.nodeB) - ay) / link.cells;
    float hingeX = ax + dirX * HINGE_AT * link.cells, hingeY = ay + dirY * HINGE_AT * link.cells;
    float[] along = { start, end, end, start, end, start };
    float[] across = { -1, -1, 1, -1, 1, 1 };
    for (int i = 0; i < 6; i++) {
      float u = along[i] * link.cells, v = across[i] * GLOW_REACH;
      shape.attrib("a_link", link.id, along[i], v, link.cells);
      shape.attrib("a_hinge", hingeX, hingeY, swing, link.fixedWire ? 1f : 0f);
      shape.vertex(ax + dirX * u - dirY * v, ay + dirY * u + dirX * v, LIGHT_Z);
    }
  }

  // ── Per-link textures ───────────────────────────────────────────────────

  int tintOf(LatticeLink link) {
    if (link.role == ROLE_LETTER) return LETTER_TINTS[link.letter % LETTER_TINTS.length];
    return link.role == ROLE_MAZE ? MAZE_TINT : RAIL_TINT;
  }

  void writeTextures() {
    stateImage.loadPixels();
    runImage.loadPixels();
    tintImage.loadPixels();
    for (int i = 0; i < min(lattice.links.size(), STATE_SIDE * STATE_SIDE); i++) {
      LatticeLink link = lattice.links.get(i);
      float a = lattice.glow[link.nodeA], b = lattice.glow[link.nodeB];
      stateImage.pixels[i] = 0xFF000000 | (round(link.closed * 255f) << 16) | (round(a * 255f) << 8) | round(b * 255f);
      runImage.pixels[i] = 0xFF000000 | (min(255, round(lattice.run[link.nodeA])) << 16)
        | (min(255, round(lattice.run[link.nodeB])) << 8) | (link.role == ROLE_LETTER ? 255 : 0);
      // Idle links keep their last colour while their light fades out.
      if (link.role != ROLE_IDLE) tintImage.pixels[i] = tintOf(link);
    }
    stateImage.updatePixels();
    runImage.updatePixels();
    tintImage.updatePixels();
  }

  void setTextures(PShader shader) {
    shader.set("u_state", stateImage);
    shader.set("u_run", runImage);
    shader.set("u_tint", tintImage);
    shader.set("u_side", (float) STATE_SIDE);
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    ensureShapes(pg);
    updateMusic(frameClock.frameSeconds);
    lattice.update(frameClock.frameSeconds);
    writeTextures();
    float lampPower = lattice.lampGlow();

    // background() is also what clears the depth buffer.
    pg.background(0);
    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.noStroke();
      pg.fill(255);
      pg.rectMode(CORNER);
      pg.shapeMode(CORNER);
      pg.hint(DISABLE_DEPTH_TEST);
      pg.hint(DISABLE_DEPTH_MASK);
      backShader.set("u_res", (float) pg.width, (float) pg.height);
      backShader.set("u_time", sceneTime);
      backShader.set("u_bass", bass);
      backShader.set("u_beat", beatFlash);
      pg.shader(backShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);

      // The picture includes the battery on the left and the return wire below.
      float left = -2.3f, right = lattice.columns + 0.4f, top = -1.0f, bottom = lattice.rows + 0.4f;
      float across = (right - left) * 1.12f, down = (bottom - top) * 1.14f;
      float cell = min(pg.width / across, pg.height / down);
      pg.translate(pg.width * 0.5f, pg.height * 0.5f, 0f);
      pg.rotateX(0.13f + 0.04f * sin(sceneTime * 0.31f));
      pg.rotateY(0.10f * sin(sceneTime * 0.23f));
      pg.scale(cell);
      pg.translate(-(left + right) * 0.5f, -(top + bottom) * 0.5f, 0f);
      // The mesh shaders declare PROCESSING_LIGHT_SHADER, so Processing only
      // uses them while lights are on.
      pg.lights();

      setTextures(metalShader);
      pg.shader(metalShader);
      pg.shape(metalShape);

      partsShader.set("u_state", stateImage);
      partsShader.set("u_stateSide", (float) STATE_SIDE);
      partsShader.set("u_speaker", -9f);
      partsShader.set("u_beat", beatFlash);
      pg.shader(partsShader);
      pg.pushMatrix();
      // Turned a quarter so its + pin meets the first post.
      pg.translate(-9f * BATTERY_SCALE, SwitchLattice.BOTTOM_ROW + BATTERY_SCALE, 0f);
      pg.rotate(-HALF_PI);
      pg.scale(BATTERY_SCALE);
      pg.shape(batteryShape);
      pg.popMatrix();

      lampShader.set("u_time", sceneTime);
      lampShader.set("u_flow", flowCells * 0.08f);
      lampShader.set("u_bass", bass);
      lampShader.set("u_beat", beatFlash);
      lampShader.set("u_lamp", lampPower);
      pg.shader(lampShader);
      pg.pushMatrix();
      pg.translate(lattice.nodeX.get(lattice.lampNode), lattice.nodeY.get(lattice.lampNode), 0f);
      pg.scale(LAMP_SCALE);
      pg.shape(lampShape);
      pg.popMatrix();

      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      setTextures(lightShader);
      lightShader.set("u_flow", flowCells);
      lightShader.set("u_pulse", pulseCells);
      lightShader.set("u_beat", beatFlash);
      lightShader.set("u_bass", bass);
      pg.shader(lightShader);
      pg.shape(lightShape);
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
      "Current only passes closed switches",
      "Now: " + (step == 0 ? "whole text" : step == 1 ? "maze route" : "letter " + (step - 1)),
      "Lamp: " + (lampPower > 0.5f ? "LIT - circuit complete" : "off"),
      holdText ? "[TEXT HELD]" : beatsLeft + " beats to the next picture",
      "A next   X pulse   Y hold the text"
    });
  }

  // ── Lifecycle and input ─────────────────────────────────────────────────

  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) { ensureShapes(pg); }

  void onEnter() {
    if (lattice == null || !lattice.text.equals(config.CIRCUIT_TEXT.toUpperCase())) buildLattice();
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void nextPicture() {
    holdText = false;
    showStep(step + 1);
  }

  void toggleHold() {
    holdText = !holdText;
    if (holdText) showStep(0);
  }

  void applyController(Controller c) {
    if (lattice == null) return;
    if (c.aJustPressed) nextPicture();
    if (c.xJustPressed) pulseCells = 0f;
    if (c.yJustPressed) toggleHold();
    // A/X/Y are taken, so sticks are mapped by hand rather than via
    // routeParamsToSticks (which would bind A to a knob reset).
    float deadZone = 0.12f;
    float lx = (c.lx - width * 0.5f) / (width * 0.5f);
    float ly = (c.ly - height * 0.5f) / (height * 0.5f);
    float rx = (c.rx - width * 0.5f) / (width * 0.5f);
    if (abs(lx) > deadZone) pFlow.nudgeNorm(lx * 0.02f);
    if (abs(ly) > deadZone) pChaos.nudgeNorm(-ly * 0.02f);
    if (abs(rx) > deadZone) pPace.nudgeNorm(rx * 0.02f);
  }

  void handleKey(char k) {
    if (lattice == null) return;
    if (k == 'r' || k == 'R') nextPicture();
    else if (k == 'f' || k == 'F') toggleHold();
    else if (k == ' ') pulseCells = 0f;
    else handleParamKey(k);
  }

  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== Circuit Maze ===",
      "Text: " + config.CIRCUIT_TEXT,
      "Every link is a switch. Current leaves the battery",
      "and only passes closed ones, so moving switches",
      "is what draws the letters.",
      "R: next picture   F: hold the text   SPACE: pulse"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Next picture"),
      new ControllerLayout("X", "Manual pulse"),
      new ControllerLayout("Y", "Hold the whole text"),
      new ControllerLayout("LStick \u2194", "Signal speed"),
      new ControllerLayout("LStick \u2195", "Idle switches flicking"),
      new ControllerLayout("RStick \u2194", "Beats per picture"),
    };
  }
}
