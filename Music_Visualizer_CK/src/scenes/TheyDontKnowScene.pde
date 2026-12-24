/**
 * TheyDontKnowScene - the party diorama, rebuilt from Blender meshes.
 *
 * A lonely guest in a party hat stands apart from the crowd with a red cup.
 * Around him: nine dancers, string lights, a snack table, a plant, a stack of
 * speakers with neon rings and a disco ball. The camera is the view from the
 * doorway; a thought bubble carries his dry one-line observations.
 *
 * Assets (made by tools/they_dont_know.py, see documentation/blender_pipeline.md):
 *   data/theydontknow/theydontknow.json    manifest: pivots, figure layout, budget
 *   data/theydontknow/meshes/*.obj         Y-up triangles, metres, baked light in
 *                                          "v x y z r g b" vertex colours, no UVs
 *   data/theydontknow/shaders/party.*      neon rim, self-lit bulbs, haze
 * TDKRig.pde reads the OBJ text itself because Processing's loadShape() drops
 * vertex colours. Everything is loaded once in warmUp(); per frame the CPU
 * only pushes matrix transforms and a few shader uniforms.
 *
 * All motion is a function of elapsed time (scene time, ease(), beatOnce()),
 * so the picture is the same at 60 and 144 Hz. Drawn cost: about 44,000
 * triangles in about 31 draw calls, inside the laptop budget.
 */
class TheyDontKnowScene implements IScene {

  final String TDK_MESH_FOLDER = "theydontknow/meshes/";
  final String TDK_SHADER_FOLDER = "theydontknow/shaders/";
  final String TDK_MANIFEST = "theydontknow/theydontknow.json";
  final String[] TDK_WORLD_PARTS = { "floor", "room", "lights", "speaker", "speaker_led", "plant", "table" };
  final String[] TDK_VARIANTS = { "a", "b", "c" };

  // Fresh, short, character-driven lines. No song lyrics, no in-jokes about
  // the code, no personal details. The joke stays "they don't know ...".
  final String[] QUOTES = {
    "they don't know I came for the cheese",
    "they don't know I'm leaving at nine",
    "they don't know the dip is my masterpiece",
    "they don't know I rehearsed this nod",
    "they don't know I'm the designated driver",
    "they don't know the plant is my plus one",
    "they don't know I only came for the dog",
    "they don't know I have already peaked",
    "they don't know the playlist is on shuffle",
    "they don't know I'm standing in the good spot",
    "they don't know I taught them that move",
    "they don't know I can hear the fridge hum",
    "they don't know I already said goodbye",
    "they don't know this hat was a compromise"
  };

  // Camera: the generator's preview view (doorway, slightly above the crowd).
  final float CAMERA_EYE_X = 0.55, CAMERA_EYE_Y = 2.10, CAMERA_EYE_Z = 6.90;
  final float CAMERA_AIM_X = 0.25, CAMERA_AIM_Y = 1.35, CAMERA_AIM_Z = -0.80;
  final float FIELD_OF_VIEW = PI / 4.4, NEAR_CLIP = 0.05, FAR_CLIP = 60;
  final float CAMERA_SWAY_SECONDS = 29, CAMERA_HEIGHT_SECONDS = 37, CAMERA_DISTANCE_SECONDS = 43;
  final float CAMERA_SWAY = 0.16, CAMERA_HEIGHT_SWAY = 0.09, CAMERA_DISTANCE_SWAY = 0.22;

  // Dance: seconds per cycle, kept slow enough to read at 144 Hz.
  final float BOUNCE_SECONDS = 0.85, ARM_SECONDS = 1.7, SHIMMY_SECONDS = 3.1;
  final float BOUNCE_HEIGHT = 0.17, ARM_SWING = 0.30, BODY_LEAN = 0.05;
  final float LONELY_SWAY_SECONDS = 6.5, LONELY_SIP_SECONDS = 11.0;
  final float DISCO_SPIN_SECONDS = 14;
  final float FLASH_FADE_PER_SECOND = 4.2;
  final float QUOTE_APPEAR_SECONDS = 0.45;

  // Live knobs (ParamRouter spine - sticks, keyboard, web, idle autopilot).
  final SceneParam pHype  = new SceneParam("hype",  "Crowd Hype",       0,    2.5, 1);
  final SceneParam pGlow  = new SceneParam("glow",  "Neon Glow",        0,    2,   0.8);
  final SceneParam pHaze  = new SceneParam("haze",  "Room Haze",        0,    1.5, 0.65);
  final SceneParam pThink = new SceneParam("think", "Thought Cycle (s)", 2,    10,  6.5);
  final SceneParam[] params = { pHype, pGlow, pHaze, pThink };

  PShader partyShader;
  PShape staticMesh, lonelyBody, lonelyArm, discoBall;
  final PShape[] dancerBody = new PShape[3], dancerArm = new PShape[3];
  final float[] shoulderX = new float[3], shoulderY = new float[3], shoulderZ = new float[3];
  TDKFigure lonely;
  TDKFigure[] crowd;
  float lonelyShoulderX, lonelyShoulderY, lonelyShoulderZ;
  float ballX, ballY, ballZ;
  JSONObject manifest;
  int drawnTriangles;
  boolean meshesFromBlender;

  float time, bass, mid, high, warmth, beatFlash, quoteTimer;
  int quoteIndex;
  final float[] neon = new float[3];

  boolean rendersEveryFrame() { return true; }
  boolean needsWarmUp() { return true; }
  SceneParam[] getParams() { return params; }

  void warmUp(PGraphics pg) {
    onEnter();
    pg.beginDraw();
    try { drawScene(pg); } finally { pg.endDraw(); }
  }

  void onEnter() {
    if (partyShader == null) {
      partyShader = loadShader(TDK_SHADER_FOLDER + "party.frag", TDK_SHADER_FOLDER + "party.vert");
    }
    time = 0; bass = mid = high = warmth = beatFlash = quoteTimer = 0;
    quoteIndex = (int) random(QUOTES.length);
  }
  void onExit() {}
  void handleKey(char k) { handleParamKey(k); }
  void applyController(Controller c) { routeParamsToSticks(c, params); }

  // ── Loading the diorama (once, behind the startup screen) ─────────────────

  void buildDiorama(PGraphics pg) {
    readLayout();

    TDKMeshBuilder world = new TDKMeshBuilder();
    boolean foundAll = true;
    for (int i = 0; i < TDK_WORLD_PARTS.length; i++) {
      String name = TDK_WORLD_PARTS[i];
      world.use(kindOf(name), i * 0.31);
      if (!world.appendObj(TDK_MESH_FOLDER + name + ".obj")) foundAll = false;
    }
    staticMesh = world.build(pg);

    lonelyBody = loadPart(pg, "lonely_body", 0.11);
    lonelyArm = loadPart(pg, "lonely_arm", 0.53);
    for (int i = 0; i < TDK_VARIANTS.length; i++) {
      dancerBody[i] = loadPart(pg, "dancer_" + TDK_VARIANTS[i] + "_body", 0.7 + i * 0.19);
      dancerArm[i] = loadPart(pg, "dancer_" + TDK_VARIANTS[i] + "_arm", 1.3 + i * 0.19);
    }
    discoBall = loadPart(pg, "disco_ball", 2.4);
    meshesFromBlender = foundAll && lonelyBody != null && discoBall != null;

    drawnTriangles = manifest != null && manifest.hasKey("drawn_triangles")
      ? manifest.getInt("drawn_triangles") : 44346;
    println("[TheyDontKnow] " + (meshesFromBlender ? "Blender meshes" : "some meshes missing")
      + ", " + drawnTriangles + " triangles per frame, "
      + drawCallCount() + " draw calls");
  }

  // Static world mesh, the lonely body and arm, three PShapes per dancer, and
  // the disco ball.
  int drawCallCount() { return 4 + (crowd == null ? 0 : crowd.length * 3); }

  PShape loadPart(PGraphics pg, String name, float seed) {
    TDKMeshBuilder builder = new TDKMeshBuilder();
    builder.use(kindOf(name), seed);
    if (!builder.appendObj(TDK_MESH_FOLDER + name + ".obj")) return null;
    return builder.build(pg);
  }

  int kindOf(String name) {
    if (manifest != null && manifest.hasKey("files")) {
      JSONObject files = manifest.getJSONObject("files");
      if (files.hasKey(name)) return files.getJSONObject(name).getInt("kind");
    }
    if (name.equals("floor")) return 2;
    if (name.equals("disco_ball")) return 4;
    if (name.equals("lights") || name.equals("speaker_led")) return 1;
    return 0;
  }

  // Layout comes from the generator's manifest, so the scene and the Blender
  // preview always agree. The fallbacks match tools/they_dont_know.py.
  void readLayout() {
    manifest = createInput(TDK_MANIFEST) == null ? null : loadJSONObject(TDK_MANIFEST);
    lonelyShoulderX = 0.235; lonelyShoulderY = 1.46; lonelyShoulderZ = 0;
    shoulderX[0] = 0.19; shoulderY[0] = 1.37; shoulderZ[0] = 0;
    shoulderX[1] = 0.18; shoulderY[1] = 1.35; shoulderZ[1] = 0;
    shoulderX[2] = 0.19; shoulderY[2] = 1.37; shoulderZ[2] = 0;
    ballX = 0.95; ballY = 3.55; ballZ = -1.35;
    lonely = new TDKFigure("lonely", -1.85, 0.75, 0.28, 1, 0.7);
    crowd = defaultCrowd();

    JSONObject pivots = manifest != null && manifest.hasKey("pivots")
      ? manifest.getJSONObject("pivots") : null;
    if (pivots != null) {
      if (pivots.hasKey("lonely_shoulder")) {
        JSONArray p = pivots.getJSONArray("lonely_shoulder");
        lonelyShoulderX = p.getFloat(0); lonelyShoulderY = p.getFloat(1); lonelyShoulderZ = p.getFloat(2);
      }
      if (pivots.hasKey("dancer_shoulder")) {
        JSONObject shoulders = pivots.getJSONObject("dancer_shoulder");
        for (int i = 0; i < TDK_VARIANTS.length; i++) {
          String variant = TDK_VARIANTS[i];
          if (!shoulders.hasKey(variant)) continue;
          JSONArray p = shoulders.getJSONArray(variant);
          shoulderX[i] = p.getFloat(0); shoulderY[i] = p.getFloat(1); shoulderZ[i] = p.getFloat(2);
        }
      }
      if (pivots.hasKey("disco_ball")) {
        JSONArray p = pivots.getJSONArray("disco_ball");
        ballX = p.getFloat(0); ballY = p.getFloat(1); ballZ = p.getFloat(2);
      }
    }
    if (manifest != null && manifest.hasKey("figures")) {
      JSONObject figures = manifest.getJSONObject("figures");
      if (figures.hasKey("lonely")) lonely = figureFromJson(figures.getJSONObject("lonely"), "lonely");
      if (figures.hasKey("crowd")) {
        JSONArray entries = figures.getJSONArray("crowd");
        crowd = new TDKFigure[entries.size()];
        for (int i = 0; i < entries.size(); i++) {
          crowd[i] = figureFromJson(entries.getJSONObject(i), "a");
        }
      }
    }
  }

  TDKFigure figureFromJson(JSONObject entry, String defaultVariant) {
    String variant = entry.hasKey("variant") ? entry.getString("variant") : defaultVariant;
    float x = -1.85, z = 0.75;
    if (entry.hasKey("pos")) {
      JSONArray pos = entry.getJSONArray("pos");
      x = pos.getFloat(0); z = pos.getFloat(1);
    }
    float yaw = entry.hasKey("yaw") ? entry.getFloat("yaw") : 0;
    float figureScale = entry.hasKey("scale") ? entry.getFloat("scale") : 1;
    float phase = entry.hasKey("phase") ? entry.getFloat("phase") : 0;
    return new TDKFigure(variant, x, z, yaw, figureScale, phase);
  }

  TDKFigure[] defaultCrowd() {
    return new TDKFigure[] {
      new TDKFigure("a",  0.35, -2.75, -0.22, 1.00, 0.00),
      new TDKFigure("b",  1.25, -2.95,  0.14, 0.97, 0.37),
      new TDKFigure("c",  2.15, -2.45, -0.30, 1.03, 0.71),
      new TDKFigure("a",  3.00, -1.95,  0.36, 0.98, 0.18),
      new TDKFigure("c", -0.35, -1.75,  0.20, 0.96, 0.55),
      new TDKFigure("b",  0.75, -1.50, -0.12, 1.02, 0.83),
      new TDKFigure("a",  1.75, -1.22,  0.24, 1.00, 0.29),
      new TDKFigure("b",  2.62, -0.80, -0.20, 0.95, 0.64),
      new TDKFigure("c",  0.05, -0.68,  0.30, 0.99, 0.92)
    };
  }

  // ── Every frame ───────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    if (partyShader == null) onEnter();
    if (staticMesh == null) buildDiorama(pg);
    float dt = frameClock.frameSeconds;
    time += dt;
    listen(dt);
    quoteTimer += dt;
    if (quoteTimer > pThink.value) {
      quoteTimer = 0;
      quoteIndex = (quoteIndex + 1) % QUOTES.length;
    }
    render(pg);
  }

  void listen(float dt) {
    float bassTarget = analyzer != null ? constrain(analyzer.bass, 0, 1) : 0;
    float midTarget = analyzer != null ? constrain(analyzer.mid, 0, 1) : 0;
    float highTarget = analyzer != null ? constrain(analyzer.high, 0, 1) : 0;
    float masterTarget = analyzer != null ? constrain(analyzer.master, 0, 1) : 0;
    bass = lerp(bass, bassTarget, ease(0.25));
    mid = lerp(mid, midTarget, ease(0.18));
    high = lerp(high, highTarget, ease(0.18));
    warmth = lerp(warmth, masterTarget, ease(0.12));
    if (beatOnce()) beatFlash = 1;
    beatFlash *= exp(-dt * FLASH_FADE_PER_SECOND);
    // Hue drifts slowly; the music only lifts brightness, so the palette never
    // flickers between frames at a high refresh rate.
    tdkHsv(0.83 + 0.06 * sin(TWO_PI * time / 41), 0.72, 0.55 + 0.35 * high + 0.3 * beatFlash);
  }

  // HSB (all 0..1) to RGB, written into the reusable neon array.
  void tdkHsv(float h, float saturation, float brightness) {
    h -= floor(h);
    float sector = h * 6, f = sector - floor(sector);
    float p = brightness * (1 - saturation);
    float q = brightness * (1 - saturation * f);
    float t = brightness * (1 - saturation * (1 - f));
    int which = (int) floor(sector) % 6;
    neon[0] = which == 0 || which == 5 ? brightness : which == 1 ? q : which == 4 ? t : p;
    neon[1] = which == 1 || which == 2 ? brightness : which == 0 ? t : which == 3 ? q : p;
    neon[2] = which == 3 || which == 4 ? brightness : which == 2 ? t : which == 5 ? q : p;
  }

  void render(PGraphics pg) {
    float sway = CAMERA_SWAY * sin(TWO_PI * time / CAMERA_SWAY_SECONDS);
    float eyeY = CAMERA_EYE_Y + CAMERA_HEIGHT_SWAY * sin(TWO_PI * time / CAMERA_HEIGHT_SECONDS);
    float eyeZ = CAMERA_EYE_Z + CAMERA_DISTANCE_SWAY * sin(TWO_PI * time / CAMERA_DISTANCE_SECONDS);

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.background(6, 4, 18);
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.noLights();
      pg.noStroke();
      // Stage coordinates are Y up in metres; Processing is Y down, so flip once.
      pg.perspective(FIELD_OF_VIEW, pg.width / (float) pg.height, NEAR_CLIP, FAR_CLIP);
      pg.camera(CAMERA_EYE_X + sway, -eyeY, eyeZ,
                CAMERA_AIM_X, -CAMERA_AIM_Y, CAMERA_AIM_Z, 0, 1, 0);
      pg.scale(1, -1, 1);
      pg.shapeMode(CORNER);

      partyShader.set("uTime", time);
      partyShader.set("uPulse", beatFlash);
      partyShader.set("uWarmth", warmth);
      partyShader.set("uGlow", pGlow.value);
      partyShader.set("uHaze", pHaze.value);
      partyShader.set("uNeon", neon[0], neon[1], neon[2]);
      pg.shader(partyShader);

      pg.shape(staticMesh);
      drawLonely(pg);
      for (TDKFigure figure : crowd) drawDancer(pg, figure);
      drawDiscoBall(pg);

      pg.resetShader();
      pg.blendMode(BLEND);
      pg.camera();
      pg.perspective();
    } finally {
      pg.resetShader();
      pg.blendMode(BLEND);
      pg.camera();
      pg.perspective();
      pg.popMatrix();
      pg.popStyle();
    }
    // Plain 2D overlay, drawn after the 3D camera is put away.
    drawThoughtBubble(pg, QUOTES[quoteIndex]);
  }

  // The lonely guest: barely moving, one slow sip of the red cup.
  void drawLonely(PGraphics pg) {
    float lonelySway = 0.012 * sin(TWO_PI * time / LONELY_SWAY_SECONDS);
    float sip = pow(max(0, sin(TWO_PI * (time - 3) / LONELY_SIP_SECONDS)), 6);
    pg.pushMatrix();
    pg.translate(lonely.x + lonelySway, 0, lonely.z);
    pg.rotateY(lonely.yaw);
    pg.scale(lonely.scale);
    if (lonelyBody != null) pg.shape(lonelyBody);
    if (lonelyArm != null) {
      pg.pushMatrix();
      pg.translate(lonelyShoulderX, lonelyShoulderY, lonelyShoulderZ);
      pg.rotateX(-sip * 0.85);
      pg.shape(lonelyArm);
      pg.popMatrix();
    }
    pg.popMatrix();
  }

  // A dancer: bounce on the bass, lean on the mid, two arms swinging about
  // their shoulder pivots. All of it comes from time and smoothed audio.
  void drawDancer(PGraphics pg, TDKFigure figure) {
    int slot = variantSlot(figure.variant);
    if (dancerBody[slot] == null || dancerArm[slot] == null) return;
    float energy = constrain(bass * pHype.value, 0, 1.5);
    float phase = figure.phase * TWO_PI;
    float beatWave = max(0, sin(TWO_PI * time / BOUNCE_SECONDS + phase));
    float bounce = BOUNCE_HEIGHT * energy * beatWave * beatWave;
    float lean = BODY_LEAN * mid * sin(TWO_PI * time / SHIMMY_SECONDS + phase);
    float swing = ARM_SWING * (0.35 + energy) * sin(TWO_PI * time / ARM_SECONDS + phase);

    pg.pushMatrix();
    pg.translate(figure.x, bounce, figure.z);
    pg.rotateY(figure.yaw + 0.06 * sin(TWO_PI * time / SHIMMY_SECONDS + phase));
    pg.rotateZ(lean);
    pg.scale(figure.scale);
    pg.shape(dancerBody[slot]);

    float shoulder = shoulderX[slot];
    for (int side = 1; side >= -1; side -= 2) {
      pg.pushMatrix();
      pg.translate(side * shoulder, shoulderY[slot], shoulderZ[slot]);
      if (side < 0) pg.scale(-1, 1, 1);
      pg.rotateZ(side > 0 ? swing : -swing);
      pg.shape(dancerArm[slot]);
      pg.popMatrix();
    }
    pg.popMatrix();
  }

  int variantSlot(String variant) {
    for (int i = 0; i < TDK_VARIANTS.length; i++) {
      if (TDK_VARIANTS[i].equals(variant)) return i;
    }
    return 0;
  }

  void drawDiscoBall(PGraphics pg) {
    if (discoBall == null) return;
    pg.pushMatrix();
    pg.translate(ballX, ballY, ballZ);
    pg.rotateY(TWO_PI * time / DISCO_SPIN_SECONDS);
    pg.shape(discoBall);
    pg.popMatrix();
  }

  // The thought bubble uses plain 2D primitives so the text stays crisp and
  // visually separate from the 3D diorama.
  void drawThoughtBubble(PGraphics pg, String text) {
    pg.pushStyle();
    pg.blendMode(BLEND);
    if (monoFont != null) pg.textFont(monoFont);
    float fontSize = min(24 * uiScale(), pg.width * 0.016);
    pg.textSize(fontSize);
    pg.textAlign(CENTER, CENTER);
    float pad = fontSize * 1.1;
    float bubbleWidth = min(pg.textWidth(text) + pad * 2, pg.width * 0.92);
    float bubbleHeight = pg.textAscent() + pg.textDescent() + pad * 2;
    float bx = pg.width * 0.32, by = pg.height * 0.14;
    float tx = pg.width * 0.24, ty = pg.height * 0.40;
    float appear = constrain(quoteTimer / QUOTE_APPEAR_SECONDS, 0, 1);

    pg.stroke(24, 20, 34, 230 * appear);
    pg.strokeWeight(max(1, 2.2 * uiScale()));
    pg.fill(255, 248, 233, 246 * appear);
    pg.ellipse(bx, by, bubbleWidth, bubbleHeight);
    pg.fill(255, 248, 233, 246 * appear);
    for (int i = 1; i <= 4; i++) {
      float t = i / 5.0;
      float px = lerp(bx - bubbleWidth * 0.18, tx, t);
      float py = lerp(by + bubbleHeight * 0.42, ty, t);
      float dot = lerp(fontSize * 0.95, fontSize * 0.3, t);
      pg.ellipse(px, py, dot, dot);
    }
    pg.noStroke();
    pg.fill(24, 20, 34, 255 * appear);
    pg.text(text, bx, by - fontSize * 0.05);
    pg.popStyle();
  }

  String[] getCodeLines() {
    return new String[] {
      "They Dont Know   " + (meshesFromBlender ? "Blender diorama" : "placeholder / missing meshes"),
      "meshes " + drawnTriangles + " triangles, " + drawCallCount() + " draw calls",
      "bass " + nf(bass, 1, 2) + "  mid " + nf(mid, 1, 2) + "  high " + nf(high, 1, 2),
      "thought " + (quoteIndex + 1) + "/" + QUOTES.length + "  every " + nf(pThink.value, 1, 1) + " s",
      "< > select knob, - + nudge" };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick X/Y", "Crowd hype / neon glow"),
      new ControllerLayout("RStick X/Y", "Room haze / thought cycle"),
      new ControllerLayout("A", "Reset knobs") };
  }
}
