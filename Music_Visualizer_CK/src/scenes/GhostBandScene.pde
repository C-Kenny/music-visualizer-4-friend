// GhostBandScene - an empty neon stage where the instruments play themselves.
//
//   kick drum   front skin bulges, beater swings      analyzer.kick
//   snare       top skin jumps                        analyzer.snare
//   hi-hat, crash  tilt on their stands and wobble    analyzer.hats
//   speakers    cones pump                            analyzer.bassLine
//   microphone  head glows                            analyzer.vocals
//
// Ghost hands play the snare, hi-hat and crash with glowing sticks
// (GhostBandPerformer.pde, GhostBandGroove.pde). They play ALONG like a
// drummer joining a DJ set: listen for at least 5 s, nod to the beat, count
// in with the sticks, then play a learned groove on the beat grid (every
// stroke scheduled ahead, so contact lands on the beat). A tempo change makes
// them back off and listen again. Once locked, the kick pedal follows the
// grid too; before that it reacts to detected kicks.
//
// When a lane is unsure (no hits, constant hits, jittery level) its
// instrument only glows softly from a slow average and its strokes stay
// small: see GhostLaneTrust.
//
// Cost: the stage is ONE mesh built at warm-up (GhostBandRig.pde); per frame
// the CPU computes ~10 spring values and sends them as uniforms, and the vertex
// shader moves the parts. All characters are one more mesh, skinned on the GPU
// (GhostBandCharacter.pde). Four draw calls: haze backdrop, stage, ghosts, light beams.
//
// Assets (all optional, missing parts get placeholders):
//   data/ghostband/meshes/ghostband.json   manifest: part name -> file, pivot, radius, ...
//   data/ghostband/meshes/*.obj            OBJ, Y up, metres, floor at y=0, audience at +Z,
//                                          moving parts relative to their pivot
//   data/ghostband/hands/ghost_hands.json  character rig (bones, limbs, sockets) + skinned OBJ;
//                                          missing = placeholder hands built in code
//   data/ghostband/shaders/                stage.vert/.frag, beams.vert/.frag, backdrop.glsl, ghost.vert/.frag
class GhostBandScene implements IScene {
  final String MESH_FOLDER = "ghostband/meshes/";
  final String SHADER_FOLDER = "ghostband/shaders/";
  final String MANIFEST = MESH_FOLDER + "ghostband.json";
  final String BAND_FOLDER = "ghostband/";
  final String[] DEFAULT_CHARACTERS = { "hands/ghost_hands.json" };   // in BAND_FOLDER; the manifest may list "characters"

  // Motion feel. Hertz = wobbles per second, damping 0 rings forever, 1 never overshoots.
  final float KICK_SKIN_HERTZ = 7, KICK_SKIN_DAMPING = .42, KICK_SKIN_PUSH = .55;   // push = metres per second added per hit
  final float BEATER_HERTZ = 4.5, BEATER_DAMPING = .55, BEATER_SWING = 9;           // radians per second per hit
  final float BEATER_REST_ANGLE = -.35, BEATER_FURTHEST_BACK = -.06;
  final float SNARE_SKIN_HERTZ = 11, SNARE_SKIN_DAMPING = .38, SNARE_SKIN_PUSH = .4;
  final float HIHAT_HERTZ = 2.4, HIHAT_DAMPING = .12, HIHAT_TILT = 1.3;
  final float CYMBAL_HERTZ = 1.6, CYMBAL_DAMPING = .08, CYMBAL_TILT = .8;
  final float SKIN_MOST_BULGE = .05;        // metres, keeps a hard hit from turning the skin inside out
  final float CYMBAL_MOST_TILT = .5;        // radians, about 30 degrees
  final float CONE_TRAVEL = .035;           // metres a speaker cone moves at full bass
  final float KICK_SHARE_OF_CONES = .45;
  final float CONE_ATTACK_PER_SECOND = 28, CONE_RELEASE_PER_SECOND = 7;
  final float UNSURE_DRIFT = .35;           // share of a slow average an unsure instrument still shows
  final float FLASH_FADE_PER_SECOND = 5;
  final float RING_SPEED = 3.2, RING_FADE_PER_SECOND = 1.6;   // floor ripple from the kick drum
  final float IDLE_BREATH_SECONDS = 7;      // the empty stage's slow ghostly breathing
  final float CRASH_TILT = 1.4;             // radians per second per crash stroke
  final float CYMBAL_SHARE_OF_HATS = .3;    // the crash still shivers a little with the hi-hat
  final float ACCENT_LIFT = .16;            // master level this far above its average + a kick = an accent (crash)
  final float ACCENT_TRUST = .35, CRASH_REST_SECONDS = 2.5;
  final float MASTER_AVERAGE_PER_SECOND = .4;
  final float GHOST_HUE_SHIFT = -.3;        // from the kit's pink toward violet-blue

  // Camera: low, front-left of the kit (the star), so the mic and speakers sit to its
  // right and nothing hides the kick drum's face. Slowly wandering, never square-on.
  final float CAMERA_SIDE_ANGLE = -.55, CAMERA_ORBIT_RANGE = .8, CAMERA_SWAY = .2;
  final float CAMERA_HEIGHT = 1.35, CAMERA_HEIGHT_SWAY = .22, CAMERA_DISTANCE = 3.9, CAMERA_DISTANCE_SWAY = .3;
  final float SWAY_SECONDS = 41, HEIGHT_SECONDS = 29, DISTANCE_SECONDS = 53, WANDER_SECONDS = 67;
  final float LOOK_CENTRE = -.6, LOOK_HEIGHT = .75, LOOK_DEPTH = -.8, LOOK_WANDER = .55, COMPOSITION_SHIFT = .65;
  final float FIELD_OF_VIEW = PI / 3.6, NEAR_CLIP = .05, FAR_CLIP = 60;
  final float CAMERA_FOLLOW = .05;          // per 60 fps frame, through ease()

  final SceneParam orbit = new SceneParam("orbit", "Camera orbit", -1, 1, 0);
  final SceneParam response = new SceneParam("response", "Response strength", .3, 1.8, 1);
  final SceneParam hue = new SceneParam("hue", "Neon hue", 0, 1, .88);
  final SceneParam haze = new SceneParam("haze", "Haze", 0, 1, .6);
  final SceneParam ghostGlow = new SceneParam("ghostGlow", "Ghost brightness", .8, 3, 1.8);
  final SceneParam[] params = { orbit, response, hue, haze, ghostGlow };

  // Parts with the placeholder layout (stage metres, Y up). The manifest can move pivots.
  final GhostPart[] parts = new GhostPart[GHOST_PART_COUNT];
  PShape stage, beams;
  PShader stageShader, beamShader, backdropShader, ghostShader;

  // Characters (ghost hands for now) and what they play.
  final GhostCast cast = new GhostCast();
  final GhostPerformer performer = new GhostPerformer();
  GhostStrikePoint[] strikePoints = new GhostStrikePoint[0];
  int[] strikeParts = new int[0];           // per strike point: the GhostPart it moves with, -1 = none
  final boolean[] laneHits = new boolean[GHOST_LANE_COUNT];
  final float[] laneTrust = new float[GHOST_LANE_COUNT], laneStrength = new float[GHOST_LANE_COUNT];
  final float[] ghostTint = new float[4];
  float masterAverage, lastCrash = -99;
  int kickSwungFor = GHOST_NO_SLOT, kickSkinFor = GHOST_NO_SLOT;   // the scheduled kick each spring already started for
  float beaterLead, kickSkinLead;    // seconds from a spring's strike to its furthest swing (the contact)

  final GhostSpring kickSkin = new GhostSpring(KICK_SKIN_HERTZ, KICK_SKIN_DAMPING);
  final GhostSpring beater = new GhostSpring(BEATER_HERTZ, BEATER_DAMPING);
  final GhostSpring snareSkin = new GhostSpring(SNARE_SKIN_HERTZ, SNARE_SKIN_DAMPING);
  final GhostSpring hihat = new GhostSpring(HIHAT_HERTZ, HIHAT_DAMPING);
  final GhostSpring cymbal = new GhostSpring(CYMBAL_HERTZ, CYMBAL_DAMPING);
  final GhostLaneTrust kickTrust = new GhostLaneTrust(), snareTrust = new GhostLaneTrust(),
    hatsTrust = new GhostLaneTrust(), bassTrust = new GhostLaneTrust(), vocalTrust = new GhostLaneTrust();

  // Uniform data, filled in place every frame (no allocation).
  final float[] swing = new float[GHOST_PART_COUNT * 4];
  final float[] push = new float[GHOST_PART_COUNT * 4];
  final float[] partGlow = new float[GHOST_PART_COUNT];
  final float[] groupColour = new float[GHOST_GROUP_COUNT * 4];
  final float[] beamColour = new float[3 * 4];
  final float[] rgb = new float[3];

  float time, cameraOrbit, conePush, kickFlash, snareFlash, hatsFlash, ringAge = 99, ringStrength;
  float ringX, ringZ;
  boolean meshesFromBlender;

  GhostBandScene() {
    parts[GHOST_PART_STATIC]     = new GhostPart(GHOST_PART_STATIC, "static", GHOST_GROUP_KIT);
    parts[GHOST_PART_KICK_SKIN]  = new GhostPart(GHOST_PART_KICK_SKIN, "kick_skin", GHOST_GROUP_KIT).pivot(-1.2, .3, -.6).push(0, 0, 1, .28);
    parts[GHOST_PART_BEATER]     = new GhostPart(GHOST_PART_BEATER, "kick_beater", GHOST_GROUP_KIT).pivot(-1.2, .05, -1.25).axis(1, 0, 0);
    parts[GHOST_PART_BEATER].restAngle = BEATER_REST_ANGLE;
    parts[GHOST_PART_SNARE_SKIN] = new GhostPart(GHOST_PART_SNARE_SKIN, "snare_skin", GHOST_GROUP_KIT).pivot(-.75, .67, -1.1).push(0, 1, 0, .18);
    parts[GHOST_PART_HIHAT]      = new GhostPart(GHOST_PART_HIHAT, "hihat_top|hihat", GHOST_GROUP_KIT).pivot(-.3, .95, -1.2).axis(1, 0, .35);
    parts[GHOST_PART_CYMBAL]     = new GhostPart(GHOST_PART_CYMBAL, "crash|cymbal", GHOST_GROUP_KIT).pivot(-1.8, 1.35, -1.1).axis(.3, 0, 1);
    parts[GHOST_PART_CONE]       = new GhostPart(GHOST_PART_CONE, "speaker_cone", GHOST_GROUP_SPEAKERS).push(0, 0, 1, .18);
    parts[GHOST_PART_MIC_HEAD]   = new GhostPart(GHOST_PART_MIC_HEAD, "mic_head", GHOST_GROUP_MIC).pivot(.6, 1.55, .6);
    parts[GHOST_PART_FLOOR]      = new GhostPart(GHOST_PART_FLOOR, "floor", GHOST_GROUP_STAGE);
    parts[GHOST_PART_NEON]       = new GhostPart(GHOST_PART_NEON, "neon", GHOST_GROUP_STAGE);
  }

  // Placeholder speaker cone centres, used if the manifest gives none.
  float[][] coneCentres = { { 2.4, .25, -.94 }, { 2.4, .65, -.94 }, { 2.4, 1.15, -.94 }, { 2.4, 1.55, -.94 } };
  float[][] coneTurns;   // per cone rest rotation from the manifest (axis xyz, radians)

  SceneParam[] getParams() { return params; }
  boolean rendersEveryFrame() { return true; }
  boolean needsWarmUp() { return true; }
  String sceneGroup() { return "Production (concert)"; }

  void warmUp(PGraphics pg) {
    onEnter();
    pg.beginDraw();
    try { drawScene(pg); } finally { pg.endDraw(); }
  }

  void onEnter() {
    if (stageShader == null) {
      stageShader = loadShader(SHADER_FOLDER + "stage.frag", SHADER_FOLDER + "stage.vert");
      beamShader = loadShader(SHADER_FOLDER + "beams.frag", SHADER_FOLDER + "beams.vert");
      backdropShader = loadShader(SHADER_FOLDER + "backdrop.glsl");
      ghostShader = loadShader(SHADER_FOLDER + "ghost.frag", SHADER_FOLDER + "ghost.vert");
    }
    kickSkin.reset(); beater.reset(); snareSkin.reset(); hihat.reset(); cymbal.reset();
    kickTrust.reset(); snareTrust.reset(); hatsTrust.reset(); bassTrust.reset(); vocalTrust.reset();
    time = 0; conePush = kickFlash = snareFlash = hatsFlash = ringStrength = 0; ringAge = 99;
    cameraOrbit = orbit.value;
    masterAverage = 0; lastCrash = -99;
    kickSwungFor = kickSkinFor = GHOST_NO_SLOT;
    beaterLead = secondsToPeak(BEATER_HERTZ, BEATER_DAMPING);
    kickSkinLead = secondsToPeak(KICK_SKIN_HERTZ, KICK_SKIN_DAMPING);
    performer.reset(time);
  }
  void onExit() {}

  // ── Building the stage (once) ──────────────────────────────────────────────

  void buildStage(PGraphics pg) {
    GhostMeshBuilder mesh = new GhostMeshBuilder();
    JSONObject manifest = readManifest();
    JSONObject entries = manifest != null && manifest.hasKey("parts") ? manifest.getJSONObject("parts") : null;
    if (entries != null) readPivots(entries);
    moveMicAside();

    buildFloor(mesh);
    boolean blenderStatic = appendPart(mesh, entries, parts[GHOST_PART_STATIC], true);
    if (!blenderStatic) buildPlaceholderStatic(mesh);
    if (!appendPart(mesh, entries, parts[GHOST_PART_KICK_SKIN], false)) buildPlaceholderKickSkin(mesh);
    if (!appendPart(mesh, entries, parts[GHOST_PART_BEATER], false)) buildPlaceholderBeater(mesh);
    if (!appendPart(mesh, entries, parts[GHOST_PART_SNARE_SKIN], false)) buildPlaceholderSnareSkin(mesh);
    if (!appendPart(mesh, entries, parts[GHOST_PART_HIHAT], false)) buildPlaceholderCymbal(mesh, parts[GHOST_PART_HIHAT], .18, true);
    if (!appendPart(mesh, entries, parts[GHOST_PART_CYMBAL], false)) buildPlaceholderCymbal(mesh, parts[GHOST_PART_CYMBAL], .24, false);
    if (!appendCones(mesh, entries)) buildPlaceholderCones(mesh);
    if (!appendPart(mesh, entries, parts[GHOST_PART_MIC_HEAD], false)) buildPlaceholderMicHead(mesh);
    appendPart(mesh, entries, parts[GHOST_PART_NEON], true);
    meshesFromBlender = blenderStatic;
    stage = mesh.build(pg);
    beams = buildBeams(pg);
    GhostPart skin = parts[GHOST_PART_KICK_SKIN];
    ringX = skin.pivotX; ringZ = skin.pivotZ;
    println("[GhostBand] stage mesh: " + mesh.vertexCount() / 3 + " triangles, " + (blenderStatic ? "Blender meshes" : "placeholders"));
    buildStrikePoints(entries);
    buildCast(pg, manifest);
  }

  // ── Characters ─────────────────────────────────────────────────────────────

  // Where sticks land: the manifest's "strike" per part, or a guess from the pivots.
  void buildStrikePoints(JSONObject entries) {
    final float SNARE_TOWARD_PLAYER = .04, HAT_BOW = .1, HAT_TOP = .02, CRASH_EDGE = .19;
    String[] names = { "snare_skin", "hihat_top", "crash" };
    int[] partOf = { GHOST_PART_SNARE_SKIN, GHOST_PART_HIHAT, GHOST_PART_CYMBAL };
    // Local spots (the part's own frame, before its rest tilt), toward the drummer (-Z).
    float[][] guesses = { { 0, 0, -SNARE_TOWARD_PLAYER }, { 0, HAT_TOP, -HAT_BOW }, { 0, 0, -CRASH_EDGE } };
    strikePoints = new GhostStrikePoint[names.length];
    strikeParts = new int[names.length];
    GhostMeshBuilder turner = new GhostMeshBuilder();
    for (int i = 0; i < names.length; i++) {
      GhostPart part = parts[partOf[i]];
      JSONObject entry = entries != null && entries.hasKey(names[i]) ? entries.getJSONObject(names[i]) : null;
      JSONObject strike = entry != null && entry.hasKey("strike") && !entry.isNull("strike") ? entry.getJSONObject("strike") : null;
      float[] point = vector3(strike, "point"), normal = vector3(strike, "normal");
      if (point == null) {
        float[] local = turner.turned(guesses[i][0], guesses[i][1], guesses[i][2], part.turnX, part.turnY, part.turnZ, part.turnRadians);
        point = new float[] { part.pivotX + local[0], part.pivotY + local[1], part.pivotZ + local[2] };
      }
      if (normal == null) normal = turner.turned(0, 1, 0, part.turnX, part.turnY, part.turnZ, part.turnRadians);
      strikePoints[i] = new GhostStrikePoint(names[i], point[0], point[1], point[2], normal[0], normal[1], normal[2]);
      strikeParts[i] = partOf[i];
    }
  }

  // Loads every character file (or builds placeholder hands) into one cast.
  void buildCast(PGraphics pg, JSONObject manifest) {
    String[] files = DEFAULT_CHARACTERS;
    if (manifest != null && manifest.hasKey("characters") && !manifest.isNull("characters")) files = manifest.getJSONArray("characters").getStringArray();
    for (String file : files) cast.load(BAND_FOLDER + file);
    if (cast.limbList.isEmpty()) {
      GhostStrikePoint hat = strikePoints[1], snare = strikePoints[0];
      cast.buildPlaceholderHands(new String[] { "left", "right" },
        new float[][] { { hat.restX, hat.restY, hat.restZ }, { snare.restX, snare.restY, snare.restZ } },
        new String[][] { { "hihat_top", "snare_skin" }, { "snare_skin", "crash", "hihat_top" } });
    }
    cast.finish(pg);
    performer.cast(cast, strikePoints, cast.laneParts);
    performer.reset(time);
  }

  // Lanes -> strokes -> instrument reactions, then aim every limb.
  void perform(float dt) {
    for (int i = 0; i < strikePoints.length; i++) {
      GhostPart part = parts[strikeParts[i]];
      strikePoints[i].follow(part.pivotX, part.pivotY, part.pivotZ, part.axisX, part.axisY, part.axisZ, swing[part.index * 4 + 3]);
    }
    float strength = response.value;
    masterAverage += (analyzer.master - masterAverage) * (1 - exp(-dt * MASTER_AVERAGE_PER_SECOND));
    boolean accent = kickTrust.hitNow && kickTrust.trust > ACCENT_TRUST
      && analyzer.master - masterAverage > ACCENT_LIFT && time - lastCrash > CRASH_REST_SECONDS;
    if (accent) lastCrash = time;
    laneHits[GHOST_LANE_SNARE] = snareTrust.hitNow;
    laneHits[GHOST_LANE_HATS] = hatsTrust.hitNow;
    laneHits[GHOST_LANE_ACCENT] = accent;
    laneTrust[GHOST_LANE_SNARE] = snareTrust.trust;
    laneTrust[GHOST_LANE_HATS] = hatsTrust.trust;
    laneTrust[GHOST_LANE_ACCENT] = max(kickTrust.trust, hatsTrust.trust);
    for (int lane = 0; lane < GHOST_LANE_COUNT; lane++) laneStrength[lane] = (.25 + .75 * laneTrust[lane]) * min(1.2, strength);
    performer.update(time, dt, time, laneHits, laneStrength, kickTrust.hitNow, strength);
    float snare = performer.soundNow[GHOST_LANE_SNARE], hats = performer.soundNow[GHOST_LANE_HATS], crash = performer.soundNow[GHOST_LANE_ACCENT];
    if (snare > 0) {
      snareSkin.strike(SNARE_SKIN_PUSH * snare);
      snareFlash = max(snareFlash, snare);
    }
    if (hats > 0) {
      hihat.strike(HIHAT_TILT * hats);
      cymbal.strike(CYMBAL_TILT * CYMBAL_SHARE_OF_HATS * hats * (cymbal.offset > 0 ? -1 : 1));
      hatsFlash = max(hatsFlash, hats);
    }
    if (crash > 0) {
      cymbal.strike(CRASH_TILT * crash * (cymbal.offset > 0 ? -1 : 1));
      hatsFlash = max(hatsFlash, crash);
    }
  }

  // Playing along: the pedal is scheduled on the grid. A spring reaches its
  // furthest swing a little after it is struck, so each one is struck that
  // much BEFORE the planned contact: beater and skin meet on the beat.
  void playScheduledKick(float dt, float strength) {
    int slot = performer.kickSlot;
    float halfFrame = dt * .5;
    if (slot != GHOST_NO_SLOT) {
      if (slot != kickSwungFor && time + halfFrame >= performer.kickAt - beaterLead) {
        beater.strike(BEATER_SWING * min(1.2, strength) * performer.kickStrength);
        kickSwungFor = slot;
      }
      if (slot != kickSkinFor && time + halfFrame >= performer.kickAt - kickSkinLead) {
        kickSkin.strike(KICK_SKIN_PUSH * strength * performer.kickStrength);
        kickSkinFor = slot;
      }
    }
    float kick = performer.kickContactNow;
    if (kick > 0) {
      kickFlash = max(kickFlash, kick);
      ringAge = 0;
      ringStrength = kick;
    }
  }

  // A spring struck from rest swings out furthest after this many seconds.
  float secondsToPeak(float hertz, float damping) {
    float settle = sqrt(1 - damping * damping);
    return atan2(settle, damping) / (TWO_PI * hertz * settle);
  }

  JSONObject readManifest() {
    if (createInput(MANIFEST) == null) return null;   // not exported yet: placeholders
    try { return loadJSONObject(MANIFEST); }
    catch (RuntimeException broken) {
      println("[GhostBand] manifest unreadable, using placeholders: " + broken.getMessage());
      return null;
    }
  }

  // The manifest entry for a part. Names can have aliases: "hihat_top|hihat".
  JSONObject entryFor(JSONObject entries, GhostPart part) {
    if (entries == null) return null;
    for (String name : split(part.manifestName, '|')) if (entries.hasKey(name)) return entries.getJSONObject(name);
    return null;
  }

  float[] vector3(JSONObject entry, String key) {
    JSONArray values = entry != null && entry.hasKey(key) ? entry.getJSONArray(key) : null;
    return values != null && values.size() == 3 ? values.getFloatArray() : null;
  }

  // Reads pivots, rest rotations, motion axes and radii from the manifest
  // (contract v1 by ghost-blender). Motion axes are in the part's own frame,
  // so they are turned by the rest rotation like the vertices are.
  void readPivots(JSONObject entries) {
    for (GhostPart part : parts) {
      JSONObject entry = entryFor(entries, part);
      if (entry == null) continue;
      float[] pivot = vector3(entry, "pivot");
      if (pivot != null) part.pivot(pivot[0], pivot[1], pivot[2]);
      readRestRotation(entry, part);
      JSONObject motion = entry.hasKey("motion") ? entry.getJSONObject("motion") : null;
      float[] axis = vector3(motion, "axis");
      if (axis == null) axis = vector3(entry, "axis");
      boolean pushes = part.index == GHOST_PART_KICK_SKIN || part.index == GHOST_PART_SNARE_SKIN || part.index == GHOST_PART_CONE;
      if (pushes && entry.hasKey("radius")) part.bulgeRadius = entry.getFloat("radius");
      String type = motion != null && motion.hasKey("type") ? motion.getString("type") : "";
      boolean swings = type.equals("swing") || type.equals("wobble");
      if (!pushes && !swings) axis = null;   // e.g. the hi-hat "slide": keep the scene's own tilt axis
      if (motion != null && motion.hasKey("max_bulge")) part.mostPush = motion.getFloat("max_bulge");
      if (motion != null && motion.hasKey("travel")) part.mostPush = motion.getFloat("travel");
      if (motion != null && motion.hasKey("max_degrees")) part.mostSwing = radians(motion.getFloat("max_degrees"));
      if (axis != null) {
        float[] turnedAxis = new GhostMeshBuilder().turned(axis[0], axis[1], axis[2], part.turnX, part.turnY, part.turnZ, part.turnRadians);
        if (pushes) part.push(turnedAxis[0], turnedAxis[1], turnedAxis[2], part.bulgeRadius);
        else part.axis(turnedAxis[0], turnedAxis[1], turnedAxis[2]);
      }
      if (motion != null && motion.hasKey("strike_degrees")) part.strikeSign = motion.getFloat("strike_degrees") < 0 ? -1 : 1;
      if (part.index == GHOST_PART_BEATER) part.restAngle = 0;   // Blender bakes the lean into rest_rotation
    }
    // Speaker cone centres (used for the cones, their beam and rim colours).
    JSONObject cone = entries.hasKey("speaker_cone") ? entries.getJSONObject("speaker_cone") : null;
    JSONArray instances = cone != null && cone.hasKey("instances") ? cone.getJSONArray("instances") : null;
    if (instances != null && instances.size() > 0) {
      coneCentres = new float[instances.size()][];
      coneTurns = new float[instances.size()][];
      for (int i = 0; i < instances.size(); i++) {
        JSONObject asObject = instances.get(i) instanceof JSONObject ? instances.getJSONObject(i) : null;
        coneCentres[i] = asObject != null ? vector3(asObject, "pivot") : instances.getJSONArray(i).getFloatArray();
        GhostPart turn = new GhostPart(GHOST_PART_CONE, "", GHOST_GROUP_SPEAKERS);
        if (asObject != null) readRestRotation(asObject, turn);
        coneTurns[i] = new float[] { turn.turnX, turn.turnY, turn.turnZ, turn.turnRadians };
      }
      // The cones all face the same way, so the first one's turn aims the shared push.
      GhostPart cones = parts[GHOST_PART_CONE];
      float[] t = coneTurns[0];
      float[] aimed = new GhostMeshBuilder().turned(cones.pushX, cones.pushY, cones.pushZ, t[0], t[1], t[2], t[3]);
      cones.push(aimed[0], aimed[1], aimed[2], cones.bulgeRadius);
    }
  }

  void readRestRotation(JSONObject entry, GhostPart part) {
    JSONObject rest = entry.hasKey("rest_rotation") && !entry.isNull("rest_rotation") ? entry.getJSONObject("rest_rotation") : null;
    float[] axis = vector3(rest, "axis");
    if (axis == null || !rest.hasKey("degrees")) return;
    float length = max(1e-6, sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]));
    part.turnX = axis[0] / length; part.turnY = axis[1] / length; part.turnZ = axis[2] / length;
    part.turnRadians = radians(rest.getFloat("degrees"));
  }

  // Appends a part's OBJ if the manifest lists it and the file exists.
  boolean appendPart(GhostMeshBuilder mesh, JSONObject entries, GhostPart part, boolean stageCoordinates) {
    JSONObject entry = entryFor(entries, part);
    if (entry == null || !entry.hasKey("file")) return false;
    mesh.use(part);
    int before = mesh.vertexCount();
    float x = stageCoordinates ? 0 : part.pivotX, y = stageCoordinates ? 0 : part.pivotY, z = stageCoordinates ? 0 : part.pivotZ;
    boolean found = mesh.appendObj(MESH_FOLDER + entry.getString("file"), x, y, z, part.turnX, part.turnY, part.turnZ, part.turnRadians);
    if (!found) { println("[GhostBand] missing " + entry.getString("file") + ", placeholder used"); return false; }
    if (stageCoordinates) { moveMicVertices(mesh, before); groupByNearestInstrument(mesh, before); }
    boolean emissive = entry.hasKey("emissive") && !entry.isNull("emissive") && entry.getBoolean("emissive");
    if (emissive) for (int i = before; i < mesh.vertexCount(); i++) mesh.looks.set(i * 2 + 1, 1);
    return true;
  }

  // Speaker cones: one OBJ, drawn at every listed centre.
  boolean appendCones(GhostMeshBuilder mesh, JSONObject entries) {
    JSONObject entry = entryFor(entries, parts[GHOST_PART_CONE]);
    if (entry == null || !entry.hasKey("file") || coneTurns == null) return false;
    for (int i = 0; i < coneCentres.length; i++) {
      float[] at = coneCentres[i], turn = coneTurns[i];
      mesh.use(parts[GHOST_PART_CONE], at[0], at[1], at[2]);
      if (!mesh.appendObj(MESH_FOLDER + entry.getString("file"), at[0], at[1], at[2], turn[0], turn[1], turn[2], turn[3])) return false;
    }
    return true;
  }

  // The mic stood right in the camera's line to the speakers and hid them, so the
  // whole mic (stand in static.obj and neon.obj, head, beam) moves a little left and forward.
  final float MIC_SHIFT_X = -.55, MIC_SHIFT_Z = .1;
  final float MIC_STAND_RADIUS = .17;       // every static vertex this close to the stand's pole is part of the mic
  float micOldX = Float.NaN, micOldZ;

  void moveMicAside() {
    GhostPart head = parts[GHOST_PART_MIC_HEAD];
    micOldX = head.pivotX; micOldZ = head.pivotZ;
    head.pivot(head.pivotX + MIC_SHIFT_X, head.pivotY, head.pivotZ + MIC_SHIFT_Z);
  }
  void moveMicVertices(GhostMeshBuilder mesh, int from) {
    if (Float.isNaN(micOldX)) return;
    for (int i = from; i < mesh.vertexCount(); i++) {
      float x = mesh.positions.get(i * 3), z = mesh.positions.get(i * 3 + 2);
      if (dist(x, z, micOldX, micOldZ) > MIC_STAND_RADIUS) continue;
      mesh.positions.set(i * 3, x + MIC_SHIFT_X);
      mesh.positions.set(i * 3 + 2, z + MIC_SHIFT_Z);
      mesh.pivots.set(i * 3, mesh.pivots.get(i * 3) + MIC_SHIFT_X);
      mesh.pivots.set(i * 3 + 2, mesh.pivots.get(i * 3 + 2) + MIC_SHIFT_Z);
    }
  }

  // Blender's static.obj holds every still piece; colour each vertex's rim by
  // the instrument it stands closest to (kit, speakers, mic), or the stage.
  void groupByNearestInstrument(GhostMeshBuilder mesh, int from) {
    final float NEAR_ENOUGH = 1.6;
    float kitX = parts[GHOST_PART_SNARE_SKIN].pivotX, kitZ = parts[GHOST_PART_SNARE_SKIN].pivotZ;
    float speakerX = coneCentres[0][0], speakerZ = coneCentres[0][2];
    float micX = parts[GHOST_PART_MIC_HEAD].pivotX, micZ = parts[GHOST_PART_MIC_HEAD].pivotZ;
    for (int i = from; i < mesh.vertexCount(); i++) {
      float x = mesh.positions.get(i * 3), z = mesh.positions.get(i * 3 + 2);
      float toKit = dist(x, z, kitX, kitZ), toSpeakers = dist(x, z, speakerX, speakerZ), toMic = dist(x, z, micX, micZ);
      int group = GHOST_GROUP_STAGE;
      float nearest = NEAR_ENOUGH;
      if (toKit < nearest) { nearest = toKit; group = GHOST_GROUP_KIT; }
      if (toSpeakers < nearest) { nearest = toSpeakers; group = GHOST_GROUP_SPEAKERS; }
      if (toMic < nearest) group = GHOST_GROUP_MIC;
      mesh.looks.set(i * 2, group);
    }
  }

  // The stage platform (always built here, not in Blender) with a neon front edge.
  void buildFloor(GhostMeshBuilder mesh) {
    final float LEFT = -4.6, RIGHT = 4.6, BACK = -3.2, FRONT = 2.3, THICKNESS = .35, STRIP = .03;
    mesh.use(parts[GHOST_PART_FLOOR]);
    mesh.colour(0x0f0c13);
    mesh.quad(LEFT, 0, FRONT, RIGHT, 0, FRONT, RIGHT, 0, BACK, LEFT, 0, BACK);
    mesh.use(parts[GHOST_PART_STATIC]);
    mesh.group = GHOST_GROUP_STAGE;
    mesh.colour(0x0c0a10);
    mesh.quad(LEFT, -THICKNESS, FRONT, RIGHT, -THICKNESS, FRONT, RIGHT, 0, FRONT, LEFT, 0, FRONT);
    mesh.use(parts[GHOST_PART_NEON]);
    mesh.emissive = true;
    mesh.colour(0xffffff);
    mesh.box(0, -STRIP, FRONT + STRIP / 2, RIGHT - LEFT, STRIP, STRIP);
    mesh.box(0, STRIP / 2, BACK + 1.1, RIGHT - LEFT - 1.2, STRIP, STRIP);   // a dim far line, for depth
  }

  void buildPlaceholderStatic(GhostMeshBuilder mesh) {
    final int SIDES = 24, THIN_SIDES = 8;
    final int SHELL = 0x3a1734, CHROME = 0x6c6c78, CABINET = 0x141318, GRILLE = 0x24232a;
    GhostPart kick = parts[GHOST_PART_KICK_SKIN], snare = parts[GHOST_PART_SNARE_SKIN];
    GhostPart hat = parts[GHOST_PART_HIHAT], crash = parts[GHOST_PART_CYMBAL], mic = parts[GHOST_PART_MIC_HEAD];
    mesh.use(parts[GHOST_PART_STATIC]);
    mesh.group = GHOST_GROUP_KIT;
    // Kick drum shell, back skin and a neon hoop.
    mesh.colour(SHELL);
    mesh.tube(kick.pivotX, kick.pivotY, kick.pivotZ - .4, kick.pivotX, kick.pivotY, kick.pivotZ - .005, .28, SIDES, false);
    mesh.colour(0xbab4aa);
    mesh.disc(kick.pivotX, kick.pivotY, kick.pivotZ - .4, 0, 0, -1, .28, 0, 1, SIDES);
    mesh.emissive = true; mesh.colour(0xffffff);
    mesh.tube(kick.pivotX, kick.pivotY, kick.pivotZ - .02, kick.pivotX, kick.pivotY, kick.pivotZ + .005, .292, SIDES, false);
    mesh.emissive = false;
    // Snare shell and stand.
    mesh.colour(SHELL);
    mesh.tube(snare.pivotX, snare.pivotY - .14, snare.pivotZ, snare.pivotX, snare.pivotY - .003, snare.pivotZ, .18, SIDES, false);
    mesh.colour(CHROME);
    mesh.tube(snare.pivotX, 0, snare.pivotZ, snare.pivotX, snare.pivotY - .14, snare.pivotZ, .012, THIN_SIDES, false);
    // Floor tom, so the kit reads as a kit.
    mesh.colour(SHELL);
    mesh.tube(-1.75, .1, -1.45, -1.75, .5, -1.45, .2, SIDES, true);
    // Cymbal stands (tip just below each pivot).
    mesh.colour(CHROME);
    mesh.tube(hat.pivotX, 0, hat.pivotZ, hat.pivotX, hat.pivotY - .03, hat.pivotZ, .01, THIN_SIDES, false);
    mesh.tube(crash.pivotX, 0, crash.pivotZ, crash.pivotX, crash.pivotY - .02, crash.pivotZ, .01, THIN_SIDES, false);
    // Speaker stack: two cabinets, front at z = -0.95.
    mesh.group = GHOST_GROUP_SPEAKERS;
    mesh.colour(CABINET);
    mesh.box(2.4, .45, -1.2, .6, .9, .5);
    mesh.box(2.4, 1.35, -1.2, .6, .9, .5);
    mesh.colour(GRILLE);
    for (float[] c : coneCentres) mesh.disc(c[0], c[1], c[2] - .005, 0, 0, 1, .2, 0, 1, SIDES);
    mesh.emissive = true; mesh.colour(0xffffff);
    mesh.box(2.4, .9, -.948, .6, .012, .012);
    mesh.box(2.4, 1.8, -.948, .6, .012, .012);
    mesh.emissive = false;
    // Mic stand: round base, pole, a short angled handle.
    mesh.group = GHOST_GROUP_MIC;
    mesh.colour(CHROME);
    mesh.disc(mic.pivotX, .01, mic.pivotZ, 0, 1, 0, .14, 0, 1, SIDES);
    mesh.tube(mic.pivotX, 0, mic.pivotZ, mic.pivotX, mic.pivotY - .25, mic.pivotZ, .011, THIN_SIDES, false);
    mesh.colour(0x1c1c22);
    mesh.tube(mic.pivotX, mic.pivotY - .25, mic.pivotZ, mic.pivotX, mic.pivotY - .05, mic.pivotZ + .03, .018, THIN_SIDES, true);
  }

  void buildPlaceholderKickSkin(GhostMeshBuilder mesh) {
    GhostPart skin = parts[GHOST_PART_KICK_SKIN];
    mesh.use(skin);
    mesh.colour(0xcfc8bc);
    mesh.disc(skin.pivotX, skin.pivotY, skin.pivotZ, 0, 0, 1, skin.bulgeRadius, 0, 6, 28);
  }

  void buildPlaceholderBeater(GhostMeshBuilder mesh) {
    GhostPart part = parts[GHOST_PART_BEATER];
    mesh.use(part);
    float x = part.pivotX, y = part.pivotY, z = part.pivotZ;
    mesh.colour(0x6c6c78);
    mesh.tube(x, y, z, x, y + .32, z, .007, 6, false);
    mesh.colour(0xd8d0c4);
    mesh.ball(x, y + .34, z, .035, 5, 8);
    mesh.colour(0x2a2a30);
    mesh.box(x, .015, z - .12, .09, .02, .28);   // the pedal plate stays with the beater, it is tiny
  }

  void buildPlaceholderSnareSkin(GhostMeshBuilder mesh) {
    GhostPart skin = parts[GHOST_PART_SNARE_SKIN];
    mesh.use(skin);
    mesh.colour(0xd6d0c6);
    mesh.disc(skin.pivotX, skin.pivotY, skin.pivotZ, 0, 1, 0, skin.bulgeRadius, 0, 5, 24);
  }

  // A brass dish (two for the hi-hat), slightly domed, with a neon edge.
  void buildPlaceholderCymbal(GhostMeshBuilder mesh, GhostPart part, float radius, boolean pair) {
    final float DOME = .02;
    mesh.use(part);
    mesh.colour(0x9c7a34);
    mesh.disc(part.pivotX, part.pivotY, part.pivotZ, 0, 1, 0, radius, -DOME, 3, 28);
    mesh.disc(part.pivotX, part.pivotY - .002, part.pivotZ, 0, -1, 0, radius, DOME, 3, 28);
    if (pair) {
      mesh.disc(part.pivotX, part.pivotY - .03, part.pivotZ, 0, -1, 0, radius, DOME, 3, 28);
      mesh.disc(part.pivotX, part.pivotY - .028, part.pivotZ, 0, 1, 0, radius, -DOME, 3, 28);
    }
    mesh.emissive = true; mesh.colour(0xffffff);
    mesh.tube(part.pivotX, part.pivotY - .004, part.pivotZ, part.pivotX, part.pivotY + .002, part.pivotZ, radius, 28, false);
    mesh.emissive = false;
  }

  void buildPlaceholderCones(GhostMeshBuilder mesh) {
    for (float[] c : coneCentres) {
      mesh.use(parts[GHOST_PART_CONE], c[0], c[1], c[2]);
      mesh.colour(0x2c2b33);
      mesh.disc(c[0], c[1], c[2], 0, 0, 1, parts[GHOST_PART_CONE].bulgeRadius, .06, 4, 24);
      mesh.colour(0x7a7884);
      mesh.disc(c[0], c[1], c[2] + .002, 0, 0, 1, .045, -.02, 2, 16);   // dust cap
    }
  }

  void buildPlaceholderMicHead(GhostMeshBuilder mesh) {
    GhostPart head = parts[GHOST_PART_MIC_HEAD];
    mesh.use(head);
    mesh.colour(0x9a9aa6);
    mesh.ball(head.pivotX, head.pivotY, head.pivotZ + .03, .05, 8, 14);
  }

  // Three soft light cones hanging from an unseen truss, one per instrument.
  PShape buildBeams(PGraphics pg) {
    final float TRUSS_HEIGHT = 4.4, FLOOR_RADIUS = .95, SOURCE_RADIUS = .06;
    final int SIDES = 20;
    float[][] targets = {
      { parts[GHOST_PART_SNARE_SKIN].pivotX - .2, parts[GHOST_PART_SNARE_SKIN].pivotZ + .2 },
      { coneCentres[0][0], coneCentres[0][2] + .4 },
      { parts[GHOST_PART_MIC_HEAD].pivotX, parts[GHOST_PART_MIC_HEAD].pivotZ } };
    float[] sourceOffsetX = { .4, -.5, -.3 };
    PShape shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    shape.fill(255);
    for (int beam = 0; beam < targets.length; beam++) {
      float topX = targets[beam][0] + sourceOffsetX[beam], topZ = targets[beam][1] - .8;
      float bottomX = targets[beam][0], bottomZ = targets[beam][1];
      for (int i = 0; i < SIDES; i++) {
        float a0 = TWO_PI * i / SIDES, a1 = TWO_PI * (i + 1) / SIDES;
        float[][] ring = {
          { topX + cos(a0) * SOURCE_RADIUS, TRUSS_HEIGHT, topZ + sin(a0) * SOURCE_RADIUS, 0, cos(a0), sin(a0) },
          { bottomX + cos(a0) * FLOOR_RADIUS, 0, bottomZ + sin(a0) * FLOOR_RADIUS, 1, cos(a0), sin(a0) },
          { bottomX + cos(a1) * FLOOR_RADIUS, 0, bottomZ + sin(a1) * FLOOR_RADIUS, 1, cos(a1), sin(a1) },
          { topX + cos(a1) * SOURCE_RADIUS, TRUSS_HEIGHT, topZ + sin(a1) * SOURCE_RADIUS, 0, cos(a1), sin(a1) } };
        int[] order = { 0, 1, 2, 0, 2, 3 };
        for (int k : order) {
          shape.attrib("beam", beam, ring[k][3]);   // which beam, 0 at the lamp .. 1 on the floor
          shape.normal(ring[k][4], 0, ring[k][5]);
          shape.vertex(ring[k][0], ring[k][1], ring[k][2]);
        }
      }
    }
    shape.endShape();
    return shape;
  }

  // ── Every frame ────────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    if (stageShader == null) onEnter();
    if (stage == null) buildStage(pg);
    float dt = frameClock.frameSeconds;
    time += dt;
    listen(dt);
    fillUniforms();
    cast.pose();
    render(pg);
  }

  void listen(float dt) {
    // Bring existing motion to this frame before applying contacts at time.
    kickSkin.advance(dt); beater.advance(dt); snareSkin.advance(dt); hihat.advance(dt); cymbal.advance(dt);
    float flashFade = exp(-dt * FLASH_FADE_PER_SECOND);
    kickFlash *= flashFade; snareFlash *= flashFade; hatsFlash *= flashFade;
    ringAge += dt;

    kickTrust.update(analyzer.kick, dt);
    snareTrust.update(analyzer.snare, dt);
    hatsTrust.update(analyzer.hats, dt);
    bassTrust.update(analyzer.bassLine, dt);
    vocalTrust.update(analyzer.vocals, dt);
    float strength = response.value;
    // Before the band plays along, the kick drum reacts to detected kicks.
    if (kickTrust.hitNow && !performer.kickFromGrid()) {
      float sure = .25 + .75 * kickTrust.trust;
      kickSkin.strike(KICK_SKIN_PUSH * strength * sure);
      beater.strike(BEATER_SWING * min(1.2, strength) * sure);
      kickFlash = max(kickFlash, sure);
      ringAge = 0;
      ringStrength = sure;
    }
    perform(dt);   // snare, hi-hat and crash: played by the ghost hands
    playScheduledKick(dt, strength);
    // Speaker cones follow the bass line level: fast out, slower back.
    // The bass lane is the least reliable one, so the kick also shoves the cones (real speakers do that too).
    float bass = constrain(bassTrust.lift() * (UNSURE_DRIFT + (1 - UNSURE_DRIFT) * bassTrust.calmness()) * bassTrust.presence() + KICK_SHARE_OF_CONES * kickFlash, 0, 1);
    float rate = bass > conePush ? CONE_ATTACK_PER_SECOND : CONE_RELEASE_PER_SECOND;
    conePush += (bass - conePush) * (1 - exp(-dt * rate));
    cameraOrbit = lerp(cameraOrbit, orbit.value, ease(CAMERA_FOLLOW));
  }

  void fillUniforms() {
    float strength = response.value;
    for (int i = 0; i < GHOST_PART_COUNT; i++) {
      GhostPart part = parts[i];
      setVector(swing, i, part.axisX, part.axisY, part.axisZ, 0);
      setVector(push, i, part.pushX, part.pushY, part.pushZ, 0);
      partGlow[i] = 0;
    }
    // Unsure lanes still drift with their slow average, but gently.
    float kickDrift = (1 - kickTrust.trust) * UNSURE_DRIFT * kickTrust.softLevel * SKIN_MOST_BULGE * strength;
    float snareDrift = (1 - snareTrust.trust) * UNSURE_DRIFT * snareTrust.softLevel * SKIN_MOST_BULGE * strength;
    float kickMost = limit(parts[GHOST_PART_KICK_SKIN].mostPush, SKIN_MOST_BULGE);
    float snareMost = limit(parts[GHOST_PART_SNARE_SKIN].mostPush, SKIN_MOST_BULGE);
    push[GHOST_PART_KICK_SKIN * 4 + 3] = constrain(kickSkin.offset + kickDrift, -kickMost * .5, kickMost);
    push[GHOST_PART_SNARE_SKIN * 4 + 3] = constrain(snareSkin.offset + snareDrift, -snareMost * .5, snareMost);
    push[GHOST_PART_CONE * 4 + 3] = conePush * limit(parts[GHOST_PART_CONE].mostPush, CONE_TRAVEL) * min(1.4, strength);
    GhostPart beaterPart = parts[GHOST_PART_BEATER];
    swing[GHOST_PART_BEATER * 4 + 3] = beaterPart.restAngle + beaterPart.strikeSign * max(beater.offset, BEATER_FURTHEST_BACK);
    float hihatMost = limit(parts[GHOST_PART_HIHAT].mostSwing, CYMBAL_MOST_TILT);
    float cymbalMost = limit(parts[GHOST_PART_CYMBAL].mostSwing, CYMBAL_MOST_TILT);
    swing[GHOST_PART_HIHAT * 4 + 3] = constrain(hihat.offset, -hihatMost, hihatMost);
    swing[GHOST_PART_CYMBAL * 4 + 3] = constrain(cymbal.offset, -cymbalMost, cymbalMost);

    // Glow: a sure hit flashes; an unsure lane glows softly from its slow average.
    float breath = .5 + .5 * sin(TWO_PI * time / IDLE_BREATH_SECONDS);
    partGlow[GHOST_PART_KICK_SKIN] = kickFlash + (1 - kickTrust.trust) * .5 * kickTrust.softLevel;
    partGlow[GHOST_PART_BEATER] = kickFlash * .6;
    partGlow[GHOST_PART_SNARE_SKIN] = snareFlash + (1 - snareTrust.trust) * .5 * snareTrust.softLevel;
    partGlow[GHOST_PART_HIHAT] = hatsFlash + (1 - hatsTrust.trust) * .4 * hatsTrust.softLevel;
    partGlow[GHOST_PART_CYMBAL] = hatsFlash * .7 + (1 - hatsTrust.trust) * .3 * hatsTrust.softLevel;
    partGlow[GHOST_PART_CONE] = conePush * .8;
    float voice = .25 * vocalTrust.softLevel + .75 * vocalTrust.lift();   // a dim presence, brighter when the voice rises
    partGlow[GHOST_PART_MIC_HEAD] = 2.2 * voice * (UNSURE_DRIFT + (1 - UNSURE_DRIFT) * vocalTrust.calmness());
    for (int i = 0; i < GHOST_PART_COUNT; i++) partGlow[i] *= min(1.4, strength);

    // Neon colours: kit at the chosen hue, speakers opposite, mic warm in between.
    float baseHue = hue.value;
    neon(groupColour, GHOST_GROUP_KIT, baseHue, .8, 1, .35 + .15 * breath);
    neon(groupColour, GHOST_GROUP_SPEAKERS, baseHue - .36, .85, 1, .3 + .4 * conePush);
    neon(groupColour, GHOST_GROUP_MIC, baseHue + .24, .7, 1, .3 + .15 * breath);
    neon(groupColour, GHOST_GROUP_STAGE, baseHue - .12, .6, .9, .25 + .25 * analyzer.master);
    neon(beamColour, 0, baseHue, .7, 1, .1 + .35 * kickFlash + .05 * breath);
    neon(beamColour, 1, baseHue - .36, .7, 1, .08 + .3 * conePush);
    neon(beamColour, 2, baseHue + .24, .5, 1, .08 + .35 * partGlow[GHOST_PART_MIC_HEAD] / 2.2);
    // The ghosts take a cooler shade of the kit's neon (rgb, w unused).
    neon(ghostTint, 0, baseHue + GHOST_HUE_SHIFT, .55, 1, 0);
  }

  // The manifest's limit when it gives one, else the scene's own.
  float limit(float fromManifest, float sceneDefault) { return fromManifest > 0 ? fromManifest : sceneDefault; }

  void setVector(float[] into, int index, float x, float y, float z, float w) {
    into[index * 4] = x; into[index * 4 + 1] = y; into[index * 4 + 2] = z; into[index * 4 + 3] = w;
  }

  // Hue/saturation/brightness (all 0..1) to RGB, written in place.
  void neon(float[] into, int index, float h, float saturation, float brightness, float glow) {
    h = h - floor(h);
    float sector = h * 6, f = sector - floor(sector);
    float p = brightness * (1 - saturation), q = brightness * (1 - saturation * f), t = brightness * (1 - saturation * (1 - f));
    int which = (int) floor(sector) % 6;
    float r = which == 0 || which == 5 ? brightness : which == 1 ? q : which == 4 ? t : p;
    float g = which == 1 || which == 2 ? brightness : which == 0 ? t : which == 3 ? q : p;
    float b = which == 3 || which == 4 ? brightness : which == 2 ? t : which == 5 ? q : p;
    setVector(into, index, r, g, b, glow);
  }

  void render(PGraphics pg) {
    float yaw = CAMERA_SIDE_ANGLE + cameraOrbit * CAMERA_ORBIT_RANGE + CAMERA_SWAY * sin(TWO_PI * time / SWAY_SECONDS);
    float height = CAMERA_HEIGHT + CAMERA_HEIGHT_SWAY * sin(TWO_PI * time / HEIGHT_SECONDS);
    float distance = CAMERA_DISTANCE + CAMERA_DISTANCE_SWAY * sin(TWO_PI * time / DISTANCE_SECONDS);
    float lookX = LOOK_CENTRE + LOOK_WANDER * sin(TWO_PI * time / WANDER_SECONDS);
    // Aim a little to the right of the band, so it sits off-centre in the picture.
    float rightX = cos(yaw), rightZ = -sin(yaw);
    float aimX = lookX + rightX * COMPOSITION_SHIFT, aimZ = LOOK_DEPTH + rightZ * COMPOSITION_SHIFT;
    float eyeX = lookX + sin(yaw) * distance, eyeZ = LOOK_DEPTH + cos(yaw) * distance;

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.background(0);
      pg.hint(DISABLE_DEPTH_TEST);
      pg.noLights(); pg.noStroke(); pg.fill(255);
      backdropShader.set("resolution", (float) pg.pixelWidth, (float) pg.pixelHeight);
      backdropShader.set("look", time, haze.value, yaw, analyzer.master);
      backdropShader.set("kitColour", groupColour[0], groupColour[1], groupColour[2]);
      backdropShader.set("speakerColour", groupColour[4], groupColour[5], groupColour[6]);
      pg.shader(backdropShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_TEST);

      // Stage coordinates are Y up in metres; Processing is Y down, so flip once here.
      pg.perspective(FIELD_OF_VIEW, pg.width / (float) pg.height, NEAR_CLIP, FAR_CLIP);
      pg.camera(eyeX, -height, eyeZ, aimX, -LOOK_HEIGHT, aimZ, 0, 1, 0);
      pg.scale(1, -1, 1);
      pg.lights();
      stageShader.set("swing", swing, 4);
      stageShader.set("push", push, 4);
      stageShader.set("partGlow", partGlow, 1);
      stageShader.set("groupColour", groupColour, 4);
      stageShader.set("ring", ringX, ringZ, ringAge * RING_SPEED, ringStrength * exp(-ringAge * RING_FADE_PER_SECOND) * min(1.4, response.value));
      stageShader.set("haze", haze.value);
      pg.shader(stageShader);
      pg.shapeMode(CORNER);
      pg.shape(stage);
      pg.resetShader();

      // Ghosts and light beams: added on top like light. Solid drums still hide
      // them (depth test on), but they never hide anything (depth mask off).
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      ghostShader.set("tint", ghostTint[0], ghostTint[1], ghostTint[2]);
      ghostShader.set("look", time, performer.presence, haze.value, ghostGlow.value);
      cast.draw(pg, ghostShader);
      beamShader.set("beamColour", beamColour, 4);
      beamShader.set("haze", haze.value);
      pg.shader(beamShader);
      pg.shape(beams);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.camera();
      pg.perspective();
      pg.popMatrix();
      pg.popStyle();
    }
  }

  // ── Input ──────────────────────────────────────────────────────────────────

  // Everything plays at once: a ghostly "boo" for the A button, Space or a click.
  void spook() {
    kickSkin.strike(KICK_SKIN_PUSH * response.value);
    beater.strike(BEATER_SWING);
    snareSkin.strike(SNARE_SKIN_PUSH * response.value);
    hihat.strike(HIHAT_TILT * response.value);
    cymbal.strike(CYMBAL_TILT * response.value);
    kickFlash = snareFlash = hatsFlash = 1;
    ringAge = 0; ringStrength = 1;
    performer.spook(time);
  }

  void applyController(Controller c) {
    // Controller axes are in screen coordinates, including the virtual pad.
    orbit.nudgeNorm((2 * c.lx / width - 1) * .02);
    response.nudgeNorm((1 - 2 * c.ry / height) * .016);
    hue.nudgeNorm((2 * c.rx / width - 1) * .008);
    if (c.aJustPressed) spook();
  }
  boolean claimsKey(char k) { return " jlkuyrx".indexOf(k) >= 0; }
  void handleKey(char k) {
    if (k == ' ' && !clickForwardedAsSpace) spook();
    if (k == 'j' || k == 'l') orbit.nudgeNorm(k == 'j' ? -.08 : .08);
    if (k == 'k' || k == 'u') hue.nudgeNorm(k == 'k' ? -.04 : .04);
    if (k == 'y' || k == 'r') response.nudgeNorm(k == 'y' ? -.1 : .1);
    if (k == 'x') for (SceneParam param : params) param.reset();
  }
  void handleMousePressed(int button, float x, float y) { if (button == LEFT) spook(); }
  void handleMouseDragged(int button, float x, float y) { orbit.nudgeNorm((mouseX - pmouseX) * .002); }

  String[] getCodeLines() {
    return new String[] {
      "Ghost Band   " + (meshesFromBlender ? "Blender stage" : "placeholder stage"),
      "trust  kick " + nf(kickTrust.trust, 1, 2) + "  snare " + nf(snareTrust.trust, 1, 2) + "  hats " + nf(hatsTrust.trust, 1, 2),
      "ghosts " + cast.source + ", " + cast.limbs.length + " limbs, " + cast.triangles + " triangles",
      "drummer " + performer.status(),
      "groove  hats " + performer.groove.patternLine(GHOST_LEARN_HATS) + "  snare " + performer.groove.patternLine(GHOST_LEARN_SNARE)
        + "  kick " + performer.groove.patternLine(GHOST_LEARN_KICK) + "   (x learned, o basic)",
      "Space boo   j/l orbit   k/u hue   y/r response   x reset" };
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick", "Camera orbit"),
      new ControllerLayout("RStick", "Neon hue / response"),
      new ControllerLayout("A", "Everything plays at once") };
  }
}
