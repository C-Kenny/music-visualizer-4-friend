/**
 * SceneRegistry - the one place every scene is listed.
 *
 * ADDING A SCENE (the whole job):
 *   1. Create its file, e.g. src/scenes/MyScene.pde, implementing IScene.
 *   2. Add ONE line to registerNewScenes() below, in ALPHABETICAL order of
 *      class name:   r.add(new MyScene());
 *   3. Optional, in the scene's own file: override inRotation(),
 *      sceneGroup(), claimsDpad() or claimsKey() (see IScene.pde).
 * No ID constant, no SCENE_COUNT, no SCENE_ORDER, no SceneGroups edit, no
 * special case in the main file.
 *
 * Why alphabetical: two people (or agents) adding scenes at the same time then
 * edit different lines, and git merges both changes without a conflict. Lines
 * all appended at the bottom would collide every time.
 *
 * Scene numbers:
 *   - The original scenes keep their fixed numbers (SceneIds.pde), because old
 *     setlists, saved preferences, MIDI notes and phone clients use them. That
 *     list is closed: never add a constant to it.
 *   - New scenes are numbered after them, in the order listed below. Adding a
 *     scene can therefore move another new scene's number, so nothing saves
 *     those numbers: saved files use sceneKey(), which is the class name for
 *     a new scene. Setlists and .devscene accept names too.
 */

final int FIXED_ID_SCENE_COUNT = 66;   // SCENE_RIP (0) .. SCENE_INSTRUMENT_LAB (65); never grows

// Set by registerScenes() at the start of setup(); read everywhere after.
int   SCENE_COUNT = 0;  // array length, including retired slots
int   registeredSceneCount = 0;
int[] SCENE_ORDER = new int[0];   // LB/RB and number-key cycling order

class SceneRegistry {
  final IScene[] fixedIdScenes = new IScene[FIXED_ID_SCENE_COUNT];
  final ArrayList<IScene> newScenes = new ArrayList<IScene>();

  // Keep retired slots empty so old numeric keys cannot select another scene.
  final boolean[] retired = new boolean[FIXED_ID_SCENE_COUNT];

  void retire(int id) {
    if (fixedIdScenes[id] != null || retired[id]) throw new IllegalStateException("duplicate fixed id " + id);
    retired[id] = true;
  }

  void fixed(int id, IScene scene) {
    if (id < 0 || id >= FIXED_ID_SCENE_COUNT) throw new IllegalArgumentException("fixed scene id out of range: " + id);
    if (retired[id] || fixedIdScenes[id] != null) throw new IllegalStateException("two scenes registered with fixed id " + id);
    fixedIdScenes[id] = scene;
  }

  void add(IScene scene) { newScenes.add(scene); }
}

// The original scenes, at their fixed numbers. Closed list: new scenes go in
// registerNewScenes() below.
void registerFixedIdScenes(SceneRegistry r) {
  r.retire(SCENE_RIP);
  r.fixed(SCENE_ORIGINAL,          new OriginalScene(this));
  r.fixed(SCENE_HEART_GRID,        new HeartGridScene());
  r.fixed(SCENE_SHAPES_3D,         new Shapes3DScene());
  r.fixed(SCENE_CATS_CRADLE,       new CatsCradleScene());
  r.fixed(SCENE_OSCILLOSCOPE,      new OscilloscopeScene());
  r.retire(SCENE_TABLE_TENNIS);
  r.fixed(SCENE_PRISM_CODEX,       new PrismCodexScene());
  r.retire(SCENE_PARTICLE_FOUNTAIN);
  r.retire(SCENE_HALO2_LOGO);
  r.fixed(SCENE_AURORA_RIBBONS,    new AuroraRibbonsScene());
  r.retire(SCENE_RADIAL_FFT);
  r.fixed(SCENE_SPIROGRAPH,        new SpirographScene());
  r.fixed(SCENE_GRAVITY_STRINGS,   new GravityStringsScene());
  r.fixed(SCENE_NEURAL_WEAVE,      new NeuralWeaveScene());
  r.fixed(SCENE_SHOAL_LUMINA,      new ShoalLuminaScene());
  r.retire(SCENE_ANTIGRAVITY);
  r.fixed(SCENE_FRACTAL,           new FractalScene());
  r.fixed(SCENE_SHADER,            new ShaderScene());
  r.fixed(SCENE_WORM,              new WormScene());
  r.retire(SCENE_FFT_WORM);
  r.fixed(SCENE_DEEP_SPACE,        new DeepSpaceScene());
  r.fixed(SCENE_CYBER_GRID,        new CyberGridScene());
  r.fixed(SCENE_RECURSIVE_MANDALA, new RecursiveMandalaScene());
  r.fixed(SCENE_KALEIDOSCOPE,      new KaleidoscopeScene());
  r.fixed(SCENE_TABLE_TENNIS_3D,   new TableTennis3DScene());
  r.fixed(SCENE_VOID_BLOOM,        new VoidBloomScene());
  r.fixed(SCENE_CIRCUIT_MAZE,      new CircuitMazeScene());
  r.fixed(SCENE_MAZE_PUZZLE,       new MazePuzzleScene());
  r.fixed(SCENE_LISSAJOUS_KNOT,    new LissajousKnotScene());
  r.fixed(SCENE_FLUID_SIM,         new FluidSimScene());
  r.retire(SCENE_HOURGLASS);
  r.fixed(SCENE_SACRED_GEOMETRY,   new SacredGeometryScene());
  r.fixed(SCENE_MATH_WAVE,         new MathWaveScene());
  r.fixed(SCENE_TORUS_KNOT,        new TorusKnotScene());
  r.fixed(SCENE_ROSE_CURVE,        new RoseCurveScene());
  r.fixed(SCENE_SRI_YANTRA,        new SriYantraScene());
  r.fixed(SCENE_NET_OF_BEING,      new NetOfBeingScene());
  r.fixed(SCENE_PSYCHEDELIC_EYE,   new PsychedelicEyeScene());
  r.fixed(SCENE_COSMIC_LATTICE,    new CosmicLatticeScene());
  r.fixed(SCENE_ORIGINAL_3D,       new Original3DScene());
  r.fixed(SCENE_DOT_MANDALA,       new DotMandalaScene());
  r.fixed(SCENE_MERKABA_STAR,      new MerkabaStarScene());
  r.fixed(SCENE_PENTAGONAL_VORTEX, new PentagonalVortexScene());
  r.retire(SCENE_TUNNEL_YANTRA);
  r.fixed(SCENE_EXPLAINER,         new VisualizerExplainerScene());
  r.fixed(SCENE_CHLADNI_PLATE,     new ChladniPlateScene());
  r.fixed(SCENE_STRANGE_ATTRACTOR, new StrangeAttractorScene());
  r.fixed(SCENE_SACRED_FRACTALS,   new SacredFractalsScene());
  r.fixed(SCENE_THEY_DONT_KNOW,    new TheyDontKnowScene());
  r.fixed(SCENE_LIVE_CODE,         new LiveCodeScene());
  r.fixed(SCENE_SILHOUETTE_PAINTING, new SilhouettePaintingScene());
  r.fixed(SCENE_HYPERSPACE_BLOOM,  new HyperspaceBloomScene());
  r.fixed(SCENE_TT_SIM_LAB,        new TableTennisSimScene());
  r.fixed(SCENE_SIM_CUBE,          new SimCubeScene());
  r.fixed(SCENE_FABLE_MURMURATION, new FableMurmurationScene());
  r.retire(SCENE_SPATIAL_ORBIT);
  r.fixed(SCENE_PARALYZED,         new ParalyzedScene());
  r.fixed(SCENE_KART_RACE,         new KartRaceScene());
  r.fixed(SCENE_SHADER_TUNNEL,     new ShaderTunnelScene());
  r.fixed(SCENE_COAST_GLOBE,       new CoastGlobeScene());
  r.retire(SCENE_SPRITE_LAB);
  r.fixed(SCENE_NZ_REEF,           new NZReefScene());
  r.fixed(SCENE_CANADA_REEF,       new CanadaReefScene());
  r.fixed(SCENE_BEAT_DEBUG,        new BeatDebugScene());
  r.fixed(SCENE_INSTRUMENT_LAB,    new InstrumentLabScene());
}

// New scenes: ONE line each, ALPHABETICAL by class name (see the top of this file).
void registerNewScenes(SceneRegistry r) {
  r.add(new AfterglowScene());
  r.add(new AstraScene());
  r.add(new CircuitBoardScene());
  r.add(new ClaudeLoomScene());
  r.add(new GhostBandScene());
  r.add(new GlassChoirScene());
  r.add(new HaloEmblemScene(this));
  r.add(new MeridianScene());
  r.add(new MilkDropScene());
  r.add(new MirrorTideScene());
  r.add(new MuseumScene());
  r.add(new OctaveEarthScene());
  r.add(new PresetLabScene());
  r.add(new SeedlightScene());
  r.add(new StartupScene());
}

// Builds scenes[], SCENE_COUNT and SCENE_ORDER. Called once, first thing in
// the scene part of setup().
void registerScenes() {
  SceneRegistry r = new SceneRegistry();
  registerFixedIdScenes(r);
  registerNewScenes(r);

  SCENE_COUNT = FIXED_ID_SCENE_COUNT + r.newScenes.size();
  scenes = new IScene[SCENE_COUNT];
  for (int id = 0; id < FIXED_ID_SCENE_COUNT; id++) {
    if (r.retired[id]) continue;
    scenes[id] = r.fixedIdScenes[id];
    if (scenes[id] == null) System.err.println("[SCENES] no scene registered for fixed id " + id);
  }
  String previousName = "";
  HashSet<String> seen = new HashSet<String>();
  for (int i = 0; i < r.newScenes.size(); i++) {
    IScene scene = r.newScenes.get(i);
    String name = scene.getClass().getSimpleName();
    if (!seen.add(name)) System.err.println("[SCENES] " + name + " is registered twice");
    if (name.compareToIgnoreCase(previousName) < 0) {
      // Not fatal, but out-of-order lines bring back merge conflicts.
      System.err.println("[SCENES] registerNewScenes(): " + name + " is out of alphabetical order");
    }
    previousName = name;
    scenes[FIXED_ID_SCENE_COUNT + i] = scene;
  }

  // Rotation: the curated order of the original scenes, then every new scene
  // that wants to be in it, in registry order.
  IntList order = new IntList();
  for (int id : CURATED_SCENE_ORDER) order.append(id);
  for (int id = FIXED_ID_SCENE_COUNT; id < SCENE_COUNT; id++) {
    if (scenes[id].inRotation()) order.append(id);
  }
  SCENE_ORDER = order.array();
  registeredSceneCount = 0;
  for (IScene scene : scenes) if (scene != null) registeredSceneCount++;
  println("[SCENES] " + registeredSceneCount + " scenes (" + r.newScenes.size() + " new), " + SCENE_ORDER.length + " in rotation");
}

// How a scene is written in saved files (.scene_prefs, session_state.txt):
// its fixed number for the original scenes (so older builds still read it),
// its class name for a new scene (its number can change).
String sceneKey(int id) {
  if (id < 0 || id >= SCENE_COUNT || scenes == null || scenes[id] == null) return String.valueOf(id);
  if (id < FIXED_ID_SCENE_COUNT) return String.valueOf(id);
  return scenes[id].getClass().getSimpleName();
}

// The scene a saved key names: a number, or an exact class name. -1 if none
// (e.g. a scene that has since been removed).
int sceneIdFromKey(String key) {
  if (key == null) return -1;
  key = key.trim();
  if (key.isEmpty() || scenes == null) return -1;
  try {
    int id = Integer.parseInt(key);
    return (id >= 0 && id < SCENE_COUNT && scenes[id] != null) ? id : -1;
  } catch (NumberFormatException notANumber) {}
  for (int id = 0; id < SCENE_COUNT; id++) {
    if (scenes[id] != null && scenes[id].getClass().getSimpleName().equals(key)) return id;
  }
  return -1;
}

// "AstraScene" -> "Astra", "TableTennis3DScene" -> "Table Tennis 3D".
String sceneDisplayName(int id) {
  if (id < 0 || id >= SCENE_COUNT || scenes[id] == null) return "Scene " + id;
  String raw = scenes[id].getClass().getSimpleName();
  if (raw.endsWith("Scene")) raw = raw.substring(0, raw.length() - "Scene".length());
  return raw.replaceAll("([a-z])([A-Z0-9])", "$1 $2").trim();
}
