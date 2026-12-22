/**
 * KartRaceScene - six AI karts racing a looping 3D circuit, driven by the music.
 *
 * What reacts to what:
 *   terrain      rolls like a sea; bass sets how tall the waves are and how
 *                fast they flow, mids send ripples out from the track
 *   drops        every kart fires its boost at once, the camera kicks back
 *                and the kart_rush shader streaks the picture
 *   build-ups    (file playback) the predicted drop is what fires the boost
 *   beats        drivers may hop, charge slides and cash in gold sound bars
 *                for a boost. Last place gets a push
 *                (keeps the pack tight so overtakes keep happening)
 *
 * The karts drive themselves: they brake for corners, take the inside line,
 * and move over to pass a slower kart ahead. Nothing here is a real race -
 * it never ends, and the trailing karts are quietly helped along.
 *
 * World units: Processing's Y axis points DOWN, so "height h above the
 * ground" is stored as y = -h throughout.
 */
class KartRaceScene implements IScene {

  // ── Track shape ──────────────────────────────────────────────────────────
  static final int   TRACK_SAMPLES     = 1440;  // points around the loop (about 13 units apart)
  static final float TRACK_RADIUS      = 2600;  // a lap is roughly 19,000 units - over half a minute
  static final float TRACK_HALF_WIDTH  = 150;   // room for five karts abreast
  static final float TRACK_HILL_HEIGHT = 70;
  static final float KERB_WIDTH        = 12;
  static final int   KERB_STRIPE_SAMPLES = 4;   // samples per kerb colour block
  static final float TRACK_LIFT        = 3;     // track sits this far above the terrain under it

  // ── Terrain ──────────────────────────────────────────────────────────────
  // Only a square window of ground around the camera is drawn and animated;
  // it slides along with the race and its edge is hidden by the haze. What
  // the window needs to know about the (much bigger) track comes from a
  // lookup grid covering the whole circuit, filled in once at start-up.
  static final int   TERRAIN_CELLS       = 56;  // cells per side of the drawn window
  static final float TERRAIN_CELL_SIZE   = 70;
  static final float TERRAIN_AHEAD_BIAS  = 500; // window is centred this far in front of the camera
  static final int   LOOKUP_HALF_CELLS   = 86;  // lookup grid reaches this many cells out from the centre
  static final float TERRAIN_NOISE_SCALE = 0.0022;
  static final float TERRAIN_WAVE_HEIGHT = 260;
  static final float TERRAIN_FLAT_NEAR   = TRACK_HALF_WIDTH * 1.3;  // fully flat inside this distance of the track
  static final float TERRAIN_WILD_BEYOND = TRACK_HALF_WIDTH * 4.5;  // fully music-driven beyond this distance
  static final float RIPPLE_SPACING      = 0.012;
  static final float RIPPLE_HEIGHT       = 34;

  // ── Karts ────────────────────────────────────────────────────────────────
  static final int   KART_COUNT          = 6;
  static final float KART_BASE_SPEED     = 520;  // world units per second
  static final float KART_BOOST_SPEED_UP = 1.65;
  static final float KART_LENGTH         = 54;
  static final float KART_WIDTH          = 34;
  static final float KART_BODY_HEIGHT    = 12;
  static final float WHEEL_SIZE          = 14;
  static final float USABLE_LANE_WIDTH   = TRACK_HALF_WIDTH - KART_WIDTH * 0.7;
  // Lanes run from -1 to +1 across the usable road, so this is "one kart
  // width plus a little air" expressed in lanes.
  static final float SAME_LANE_GAP       = KART_WIDTH * 1.15 / USABLE_LANE_WIDTH;
  static final float CORNER_BRAKING      = 9;    // how hard a tight corner cuts speed
  static final float MAX_CORNER_SLOWDOWN = 0.5;
  static final float FORM_SWING          = 0.10;  // each driver's pace wanders this much (total) over time
  static final float FORM_CHANGE_SPEED   = 0.04;  // how quickly good and bad spells come and go
  static final float PASSING_DISTANCE    = 150;  // start moving over when this close behind
  static final float INSIDE_LINE_PULL    = 0.45; // how far a corner drags a kart off its own line (0..1)
  static final float ALONGSIDE_DISTANCE  = KART_LENGTH * 1.4; // closer than this along the road = side by side
  static final float BUMPER_BACK_OFF     = 0.97;  // boxed in behind a kart: drop to just under its speed
  static final float MAX_BODY_LEAN       = 0.10;  // radians of roll while changing lane
  static final float LEAN_PER_LANE_SPEED = 0.25;  // roll per (lane widths per second) of sideways movement
  static final float LEAN_EASE           = 0.08;
  static final float CATCH_UP_HELP       = 0.05; // extra speed for last place, less for others
  static final float HOP_LAUNCH_SPEED    = 95;
  static final float HOP_GRAVITY         = 520;
  static final int   TRAIL_POINTS        = 14;
  static final long  DRIVER_DECISIONS_SEED = 202;  // driver k rolls its dice from seed + k
  // The race itself (driving, bumping, beats, drops) steps once per 60 Hz
  // logic tick, exactly as it was tuned; drawing slides each kart between its
  // last two tick positions so the karts still glide at 144 fps.
  static final float RACE_TICK_SECONDS   = 1 / 60.0;
  static final int   MAX_CATCH_UP_TICKS  = 6;    // after a hitch, at most this many race steps in one frame

  static final float DROP_BOOST_SECONDS     = 2.6;
  static final float BEAT_BOOST_SECONDS     = 0.8;
  static final float PAD_BOOST_SECONDS      = 0.6;
  static final float MANUAL_BOOST_SECONDS   = 1.6;
  static final float DROP_LOOKAHEAD_SECONDS = 4;
  static final float DROP_ARMED_ABOVE       = 0.85; // charge level that means "drop is about to land"
  static final float DROP_FIRED_BELOW       = 0.2;
  static final float FALLBACK_DROP_COOLDOWN_SECONDS = 8;
  static final float FALLBACK_DROP_BASS     = 0.8;
  static final float FALLBACK_DROP_JUMP     = 1.6;  // bass must exceed its own recent average by this factor

  // ── Camera ───────────────────────────────────────────────────────────────
  static final float CAMERA_HOLD_SECONDS  = 14;
  static final float CAMERA_BACK          = 300;
  static final float CAMERA_UP            = 135;
  static final float CAMERA_LOOK_AHEAD    = 200;
  static final float CAMERA_FOLLOW_EASE   = 0.08;
  static final float CAMERA_BASE_FOV      = PI / 3.0;
  static final float CAMERA_BOOST_FOV     = 0.3;
  static final float CAMERA_NEAR          = 10;
  static final float CAMERA_FAR           = 7000;
  static final float HELI_HEIGHT          = 620;
  static final float HELI_RADIUS          = 420;
  static final int   HELI_EVERY_NTH_CUT   = 3;     // every third camera cut is the helicopter view
  static final float DROP_SHAKE           = 14;

  // ── Scenery ──────────────────────────────────────────────────────────────
  static final int   BOOST_PAD_COUNT  = 12;
  static final int   BOOST_PAD_SAMPLES = 6;       // pad length along the track
  static final String DEFAULT_SKY        = "auto_nebula";  // generated in code, so always available
  static final float SKY_TURN_PER_SECOND = 0.012;  // slow drift so the sky is never static
  static final float SKY_BASE_BRIGHTNESS = 150;    // 0..255, dimmed so the neon track stays the star
  static final float SKY_BASS_BRIGHTNESS = 70;
  static final float SKY_DROP_BRIGHTNESS = 35;
  static final float HAZE_STARTS_AT      = 650;    // distance from camera where ground starts fading
  static final float HAZE_FULL_AT        = 1850;   // ... and where it has fully dissolved into the sky
  // Powerslides: in a proper corner the kart swings its tail out, throws
  // sparks and smoke, and stores up a boost that fires when it straightens.
  static final float DRIFT_STARTS_AT_TURN   = 0.024; // how sharp the road ahead must be to start sliding (about a fifth of the lap qualifies)
  static final float DRIFT_ENDS_AT_TURN     = 0.016; // ... and how gentle before the slide ends
  static final float DRIFT_EASE             = 0.10;
  static final float DRIFT_RUNS_WIDE        = 0.3;   // lanes the kart is carried toward the outside
  static final float DRIFT_FULL_CHARGE_SECONDS = 1.8;
  static final float DRIFT_MIN_CHARGE_SECONDS  = 0.6; // shorter slides earn nothing
  static final float DRIFT_EXIT_BOOST_SECONDS  = 0.8; // boost for a fully charged slide
  static final float FRONT_WHEEL_COUNTER_STEER = 0.8;

  // Jumps.
  static final int   RAMP_COUNT          = 5;
  static final int   RAMP_SAMPLES        = 5;      // ramp length along the track
  static final float RAMP_HEIGHT         = 16;
  static final int   RAMP_CLEARANCE_SAMPLES = 24;  // keep ramps this far from boost pads
  static final float RAMP_LAUNCH_SPEED   = 250;    // upward speed leaving a ramp
  static final float AIRBORNE_ABOVE      = 2;      // hop height that counts as "in the air"
  static final float HARD_LANDING_HEIGHT = 14;     // peak height that earns a squash and a dust cloud
  static final float AIR_PITCH_PER_SPEED = 0.0012; // nose up while rising, down while falling
  static final float MAX_AIR_PITCH       = 0.32;
  static final float LANDING_SQUASH      = 0.3;    // how much the body flattens on touchdown

  // Bumping.
  static final float BUMP_LENGTH         = KART_LENGTH * 0.95; // closer than this nose to tail = touching
  static final float BUMP_BOUNCE         = 0.85;   // lanes per second a side-swipe knocks each kart away
  static final float BUMP_BOUNCE_FADE    = 6;      // how quickly that knock dies away (per second)
  static final float KERB_BOUNCE         = 0.45;
  static final float SHUNT_SLOWDOWN      = 0.9;    // the kart behind keeps this much of the front kart's speed
  static final float JOLT_ROLL           = 0.2;    // radians of body rock from a hit
  static final float JOLT_FADE           = 7;
  static final float BUMP_SPARK_COOLDOWN_SECONDS = 0.15;

  // Sparks and smoke share one fixed pool, reused round-robin, so heavy
  // moments never allocate (and so never stutter).
  static final int   MAX_PARTICLES       = 1400;
  static final float SPARK_GRAVITY       = 420;
  static final float SPARK_LIFE_SECONDS  = 0.45;
  static final float SPARK_STREAK        = 0.035;  // spark is drawn as a line this many seconds of travel long
  static final float SMOKE_LIFE_SECONDS  = 0.95;
  static final float SMOKE_START_SIZE    = 6;
  static final float SMOKE_GROWTH        = 20;     // units per second
  static final float SMOKE_OPACITY       = 80;     // 0..255 at birth
  static final float DRIFT_SMOKE_CHANCE  = 0.2;    // chance per rear wheel per race step of a puff
  static final int   SMOKE_TEXTURE_SIZE  = 64;
  static final float SMOKE_RISE          = 26;
  static final int   DRIFT_SPARKS_PER_WHEEL = 2;

  // Individuality. Every driver rolls their own value inside each of these
  // ranges once, at the start, so no two react to the same thing in the
  // same way or at the same moment.
  static final float MIN_HOP_CHANCE = 0.12, MAX_HOP_CHANCE = 0.55;        // chance of hopping on any one beat
  static final float MAX_HOP_DELAY_SECONDS = 0.22;                         // how late after the beat a hop may come
  static final float MIN_REACTION_SECONDS = 0.0, MAX_REACTION_SECONDS = 0.45; // delay before hitting boost on a drop
  static final float MIN_DRIFT_EAGERNESS = 0.75, MAX_DRIFT_EAGERNESS = 1.5;  // above 1 = needs a sharper bend to slide
  static final float MIN_SLIP_ANGLE = 0.3, MAX_SLIP_ANGLE = 0.72;
  static final int   MIN_LOOKAHEAD_SAMPLES = 8, MAX_LOOKAHEAD_SAMPLES = 22; // how early they read a corner
  static final float MIN_LANE_EASE = 0.022, MAX_LANE_EASE = 0.055;         // lazy or twitchy steering
  static final float MIN_JUMP_POWER = 0.78, MAX_JUMP_POWER = 1.25;
  static final float JUMP_POWER_LUCK = 0.12;      // extra spread on every individual jump
  static final float MIN_SHOWBOATING = 0.0, MAX_SHOWBOATING = 0.9;         // chance of a mid-air trick
  static final float TRICK_MIN_AIR_SECONDS = 0.6; // tricks only on jumps long enough to finish them

  static final int   FLAME_RINGS         = 6;      // cross-sections along each exhaust flame
  static final int   FLAME_SIDES         = 8;
  static final float FLAME_RADIUS        = 7;
  static final float FLAME_IDLE_LENGTH   = 0.22;   // in kart lengths: the small flame when not boosting
  static final float FLAME_BOOST_LENGTH  = 1.1;    // extra kart lengths at full boost
  static final float FLAME_FLICKER_SPEED = 14;

  // Live knobs (controller sticks, keyboard, web sliders via ParamRouter).
  SceneParam pPace   = new SceneParam("pace",   "Race Pace",       0.4, 2.0, 1.0);
  SceneParam pRelief = new SceneParam("relief", "Terrain Height",  0.0, 2.5, 1.0);
  SceneParam pCamera = new SceneParam("camera", "Camera Distance", 0.5, 2.5, 1.0);
  SceneParam pRush   = new SceneParam("rush",   "Speed Blur",      0.0, 2.0, 1.0);
  SceneParam[] params = { pPace, pRelief, pCamera, pRush };

  // Track, precomputed once. Index = sample number around the loop.
  float[] trackX = new float[TRACK_SAMPLES], trackY = new float[TRACK_SAMPLES], trackZ = new float[TRACK_SAMPLES];
  float[] forwardX = new float[TRACK_SAMPLES], forwardY = new float[TRACK_SAMPLES], forwardZ = new float[TRACK_SAMPLES];
  float[] rightX = new float[TRACK_SAMPLES], rightZ = new float[TRACK_SAMPLES];
  float[] turnAmount = new float[TRACK_SAMPLES];     // signed: positive = bends to the right
  float[] sampleSpacing = new float[TRACK_SAMPLES];  // distance to the next sample
  float averageSpacing;

  // Whole-circuit lookup grid, per corner: how far it is from the track and
  // the track height there. Filled in once; the track never moves.
  int       lookupCorners = LOOKUP_HALF_CELLS * 2 + 1;
  float[][] distanceToTrack = new float[lookupCorners][lookupCorners];
  float[][] nearestTrackY   = new float[lookupCorners][lookupCorners];
  // The drawn window: this frame's heights, and which lookup cell its first
  // corner sits on (it moves in whole cells so the ground never swims).
  int       terrainCorners = TERRAIN_CELLS + 1;
  float[][] terrainY       = new float[terrainCorners][terrainCorners];
  int       windowFirstColumn = 0, windowFirstRow = 0;
  float     terrainFlow = 0;

  Kart[] karts = new Kart[KART_COUNT];
  int[]  raceOrder = new int[KART_COUNT];   // kart indices, leader first
  int[]  padSamples = new int[BOOST_PAD_COUNT];
  int[]  rampSamples = new int[RAMP_COUNT];   // where each ramp starts
  // Spark colour shows how charged a powerslide is: cool, warm, then hot.
  final int[] DRIFT_SPARK_COLOURS = { color(90, 220, 255), color(255, 220, 70), color(255, 80, 200) };

  // Particle pool (see MAX_PARTICLES). Index = slot; a slot is alive while age < life.
  float[]   particleX = new float[MAX_PARTICLES], particleY = new float[MAX_PARTICLES], particleZ = new float[MAX_PARTICLES];
  float[]   particleSpeedX = new float[MAX_PARTICLES], particleSpeedY = new float[MAX_PARTICLES], particleSpeedZ = new float[MAX_PARTICLES];
  float[]   particleAge = new float[MAX_PARTICLES], particleLife = new float[MAX_PARTICLES], particleSize = new float[MAX_PARTICLES];
  int[]     particleColour = new int[MAX_PARTICLES];
  boolean[] particleIsSmoke = new boolean[MAX_PARTICLES];
  int       nextParticleSlot = 0;
  // Sparks and smoke get their own random generator, and each driver another
  // (see Kart.decisions), so how many sparks fly never changes what a driver
  // decides, and the shared random() sequence is left alone.
  final long EFFECTS_RANDOM_SEED = 101;
  java.util.Random effectsRandom = new java.util.Random(EFFECTS_RANDOM_SEED);
  float effectRandomBetween(float low, float high) { return low + effectsRandom.nextFloat() * (high - low); }
  // Which way is "right" and "up" on screen, so smoke puffs can face the camera.
  float screenRightX, screenRightY, screenRightZ, screenUpX, screenUpY, screenUpZ;
  final String[] KART_NAMES = { "VOLT", "EMBER", "FIZZ", "NOVA", "MOSS", "PIX" };
  // Each driver is good at something different, so the order keeps changing
  // with the road: the quick ones on the straights give it back in the bends.
  //                                    VOLT  EMBER FIZZ  NOVA  MOSS  PIX
  final float[] KART_STRAIGHT_PACE  = { 1.07, 0.93, 1.00, 1.12, 0.88, 1.03 };  // top speed, 1 = average
  final float[] KART_CORNER_CAUTION = { 1.25, 0.70, 1.00, 1.45, 0.55, 0.85 };  // braking for bends, lower = braver
  final float[] KART_BOOST_KICK     = { 1.00, 1.10, 0.92, 0.95, 1.15, 1.05 };  // how much a boost gives them
  final int[] KART_COLOURS = {
    color(60, 220, 255), color(255, 110, 40), color(255, 70, 190),
    color(250, 230, 70), color(90, 240, 120), color(170, 120, 255)
  };

  PGraphics worldBuffer;   // 3D world renders here, then goes through the shader
  // Sky: any installed skybox (venue packs or the generated auto_* ones).
  Skybox   sky = new Skybox();
  String[] skyNames;
  int      skyIndex = -1;       // -1 = not chosen yet
  boolean  skyFailed = false;   // true = fall back to the plain colour sky
  float    skyTurn = 0;
  final int HAZE_COLOUR = color(46, 20, 78);   // the colour distant ground fades into
  PShader   rushShader;
  PImage    smokeTexture;   // soft round blob, made in code - gives smoke its fuzzy edge
  boolean   shaderFailed = false;

  float raceSeconds = 0;     // this scene's own clock for looks (separate from the global sceneSeconds())
  float raceTickSeconds = 0; // the race's own clock, counted in whole logic ticks
  int   lastRaceTick = -1;   // logic tick the race last stepped on (-1 = not yet)
  float secondsSinceRaceStep = 0;
  float beatPulse = 0;            // 1 on a beat, fades out
  float dropCharge = 0, previousDropCharge = 0;
  float slowBass = 0;
  float secondsSinceDrop = 100;
  float dropFlash = 0;            // 1 at a drop, fades out
  float cameraShake = 0;
  float screenBoost = 0;          // smoothed boost of the camera kart, feeds FOV + shader

  int     cameraKart = 0;
  int     cameraCuts = 0;
  boolean helicopterView = false;
  float   secondsOnCamera = 0;
  float   eyeX, eyeY, eyeZ, lookX, lookY, lookZ;
  boolean cameraPlaced = false;

  // Two independent sound bars per row. Ramp clearance leaves room after each pad.
  static final int BAR_OFFSET = 16;
  static final float BAR_LANE = 0.55;
  float[] barReadyAt = new float[2 * BOOST_PAD_COUNT];
  boolean trackReady = false;

  void ensureTrack() {
    if (trackReady) return;
    buildTrack();
    measureTerrainAgainstTrack();
    for (int pad = 0; pad < BOOST_PAD_COUNT; pad++) {
      padSamples[pad] = (int) ((pad + 0.5) * TRACK_SAMPLES / BOOST_PAD_COUNT);
    }
    for (int ramp = 0; ramp < RAMP_COUNT; ramp++) {
      int sample = (int) ((ramp + 0.8) * TRACK_SAMPLES / RAMP_COUNT) % TRACK_SAMPLES;
      while (!clearOfScenery(sample)) sample = (sample + 1) % TRACK_SAMPLES;
      rampSamples[ramp] = sample;
    }
    resetRace();
    trackReady = true;
  }

  // ── Setup ────────────────────────────────────────────────────────────────

  // A long, lumpy loop: a big circle whose radius and height wobble with
  // several sine waves of different lengths, giving fast sweepers, esses,
  // tighter bends and rolling hills. Because the radius only ever wobbles
  // in and out, the road can never cross itself.
  void buildTrack() {
    for (int i = 0; i < TRACK_SAMPLES; i++) {
      float angle  = TWO_PI * i / TRACK_SAMPLES;
      float radius = TRACK_RADIUS * (1 + 0.20 * sin(2 * angle + 0.6) + 0.13 * sin(3 * angle + 2.1)
                                       + 0.08 * sin(5 * angle) + 0.05 * sin(8 * angle + 1.3) + 0.025 * sin(13 * angle + 4.0));
      float height = TRACK_HILL_HEIGHT * 1.3 * sin(3 * angle + 1.0) + TRACK_HILL_HEIGHT * 0.9 * sin(5 * angle)
                     + TRACK_HILL_HEIGHT * 0.5 * sin(9 * angle + 2.0);
      trackX[i] = radius * cos(angle);
      trackZ[i] = radius * sin(angle);
      trackY[i] = -height;
    }
    float totalLength = 0;
    for (int i = 0; i < TRACK_SAMPLES; i++) {
      int next = (i + 1) % TRACK_SAMPLES, previous = (i + TRACK_SAMPLES - 1) % TRACK_SAMPLES;
      PVector ahead = new PVector(trackX[next] - trackX[previous], trackY[next] - trackY[previous], trackZ[next] - trackZ[previous]);
      ahead.normalize();
      forwardX[i] = ahead.x; forwardY[i] = ahead.y; forwardZ[i] = ahead.z;
      float flatLength = sqrt(ahead.x * ahead.x + ahead.z * ahead.z);
      rightX[i] =  ahead.z / flatLength;
      rightZ[i] = -ahead.x / flatLength;
      sampleSpacing[i] = dist(trackX[i], trackY[i], trackZ[i], trackX[next], trackY[next], trackZ[next]);
      totalLength += sampleSpacing[i];
    }
    averageSpacing = totalLength / TRACK_SAMPLES;
    for (int i = 0; i < TRACK_SAMPLES; i++) {
      int next = (i + 1) % TRACK_SAMPLES;
      turnAmount[i] = (forwardX[next] - forwardX[i]) * rightX[i] + (forwardZ[next] - forwardZ[i]) * rightZ[i];
    }
  }

  // World position of a lookup-grid corner (the grid is centred on the origin).
  float lookupX(int column) { return (column - LOOKUP_HALF_CELLS) * TERRAIN_CELL_SIZE; }
  float lookupZ(int row)    { return (row    - LOOKUP_HALF_CELLS) * TERRAIN_CELL_SIZE; }
  // Ground far outside the circuit reuses the values at the grid's edge.
  int   insideLookup(int cell) { return constrain(cell, 0, lookupCorners - 1); }

  // The track never moves, so "how close is this bit of ground to the road"
  // is worked out once here instead of every frame.
  void measureTerrainAgainstTrack() {
    for (int column = 0; column < lookupCorners; column++) {
      for (int row = 0; row < lookupCorners; row++) {
        float x = lookupX(column), z = lookupZ(row);
        float closest = Float.MAX_VALUE;
        int   closestSample = 0;
        for (int i = 0; i < TRACK_SAMPLES; i++) {
          float dx = trackX[i] - x, dz = trackZ[i] - z;
          float squared = dx * dx + dz * dz;
          if (squared < closest) { closest = squared; closestSample = i; }
        }
        distanceToTrack[column][row] = sqrt(closest);
        nearestTrackY[column][row]   = trackY[closestSample];
      }
    }
  }

  // Shortest way round the loop between two samples.
  int samplesApart(int a, int b) {
    int apart = abs(a - b) % TRACK_SAMPLES;
    return min(apart, TRACK_SAMPLES - apart);
  }

  boolean clearOfScenery(int sample) {
    for (int pad : padSamples) if (samplesApart(sample, pad) < RAMP_CLEARANCE_SAMPLES) return false;
    return true;
  }

  // How far a ramp lifts the road at this point of the lap (0 off a ramp).
  float rampLiftAt(float trackPosition) {
    for (int start : rampSamples) {
      float into = (trackPosition - start + TRACK_SAMPLES) % TRACK_SAMPLES;
      if (into < RAMP_SAMPLES) return RAMP_HEIGHT * into / RAMP_SAMPLES;
    }
    return 0;
  }

  void resetRace() {
    for (int k = 0; k < KART_COUNT; k++) {
      karts[k] = new Kart(k);
      raceOrder[k] = k;
    }
    cameraPlaced = false;
    secondsOnCamera = 0;
    helicopterView = false;
  }

  // Generate the default sky before the first race, on the GL thread.
  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) {
    ensureTrack();
    ensureResources(pg);
    // Processing allocates buffers, uploads textures and compiles shaders on
    // first draw. Render a stationary grid without advancing any race ticks.
    for (Kart kart : karts) kart.placeForDrawing(0);
    updateCamera(0);
    updateTerrain(0);
    float previousTurn = skyTurn;
    pg.beginDraw();
    try { renderRace(pg); }
    finally {
      skyTurn = previousTurn;
      cameraPlaced = false;
      pg.endDraw();
    }
  }

  void ensureResources(PGraphics pg) {
    if (worldBuffer == null || worldBuffer.width != pg.width || worldBuffer.height != pg.height) {
      worldBuffer = createGraphics(pg.width, pg.height, P3D);
      worldBuffer.smooth(4);
    }
    if (smokeTexture == null) smokeTexture = makeSmokeTexture();
    if (skyIndex < 0) {
      skyNames = discoverSkyboxNames();
      int wanted = 0;
      for (int i = 0; i < skyNames.length; i++) if (skyNames[i].equals(DEFAULT_SKY)) wanted = i;
      loadSky(wanted);
    }
    if (rushShader == null && !shaderFailed) {
      try {
        rushShader = loadShader("kart_rush.glsl");
      } catch (Throwable t) {
        // The race still looks fine unshaded - never let a shader problem
        // take the whole scene down.
        shaderFailed = true;
        println("[KartRace] kart_rush.glsl unavailable, running without it: " + t.getMessage());
      }
    }
  }

  // White disc that is solid in the middle and fades smoothly to nothing
  // at the rim. Tinted and stretched over each smoke puff.
  PImage makeSmokeTexture() {
    PImage blob = createImage(SMOKE_TEXTURE_SIZE, SMOKE_TEXTURE_SIZE, ARGB);
    blob.loadPixels();
    float centre = (SMOKE_TEXTURE_SIZE - 1) / 2.0;
    for (int row = 0; row < SMOKE_TEXTURE_SIZE; row++) {
      for (int column = 0; column < SMOKE_TEXTURE_SIZE; column++) {
        float fromCentre = dist(column, row, centre, centre) / centre;   // 0 middle, 1 rim
        float solid = constrain(1 - fromCentre, 0, 1);
        blob.pixels[row * SMOKE_TEXTURE_SIZE + column] = color(255, 255, 255, 255 * solid * solid);
      }
    }
    blob.updatePixels();
    return blob;
  }

  void loadSky(int index) {
    if (skyNames == null || skyNames.length == 0) { skyIndex = 0; skyFailed = true; return; }
    skyIndex = ((index % skyNames.length) + skyNames.length) % skyNames.length;
    try {
      sky = new Skybox();
      loadSkyboxByName(sky, skyNames[skyIndex]);
      skyFailed = !sky.loaded;
    } catch (Throwable t) {
      skyFailed = true;   // plain colour sky still works
      println("[KartRace] sky " + skyNames[skyIndex] + " unavailable: " + t.getMessage());
    }
  }

  void nextSky() { loadSky(skyIndex + 1); }

  // ── Per-frame ────────────────────────────────────────────────────────────

  void drawScene(PGraphics pg) {
    ensureTrack();
    ensureResources(pg);

    // Looks (glows, flames, camera, sparks) move by the shared frame clock.
    float frameSeconds = constrain(frameClock.frameSeconds, 0.001, 0.05);
    raceSeconds += frameSeconds;

    // The race steps once for every logic tick since the last frame (none on
    // most frames at 144 fps, one at 60, a few after a hitch). The first
    // frame after entering races the current tick only; tick 0 means no tick
    // (and no audio analysis) has run yet, so there is nothing to race.
    if (lastRaceTick < 0) lastRaceTick = max(0, config.logicalFrameCount - 1);
    int ticksDue = constrain(config.logicalFrameCount - lastRaceTick, 0, MAX_CATCH_UP_TICKS);
    lastRaceTick = config.logicalFrameCount;
    for (int step = 0; step < ticksDue; step++) stepRace(step == ticksDue - 1);
    secondsSinceRaceStep = (ticksDue > 0) ? 0 : secondsSinceRaceStep + frameSeconds;
    float betweenTicks = constrain(secondsSinceRaceStep / RACE_TICK_SECONDS, 0, 1);
    for (Kart kart : karts) kart.placeForDrawing(betweenTicks);

    fadeMusicFlashes(frameSeconds);
    updateParticles(frameSeconds);
    updateCamera(frameSeconds);
    updateTerrain(frameSeconds);   // after the camera: the ground window follows it

    renderRace(pg);
  }

  void renderRace(PGraphics pg) {
    worldBuffer.beginDraw();
    try {
      drawWorld(worldBuffer);
    } finally {
      worldBuffer.endDraw();   // never leave the buffer mid-draw if a draw call throws
    }

    // Blit the world through the speed shader, then HUD on top (unshaded).
    pg.camera();
    pg.perspective();
    pg.noLights();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.background(0);
    boolean useShader = (rushShader != null);
    if (useShader) {
      rushShader.set("u_boost", constrain(screenBoost + dropFlash * 0.5, 0, 1));
      rushShader.set("u_bass", constrain(analyzer.bass, 0, 1));
      rushShader.set("u_intensity", pRush.value);
      rushShader.set("u_time", raceSeconds);
      pg.shader(rushShader);
    }
    pg.image(worldBuffer, 0, 0);
    if (useShader) pg.resetShader();
    drawHud(pg);
    pg.hint(ENABLE_DEPTH_TEST);
  }

  // fps-tick: one race step per 60 Hz logic tick (see drawScene)
  void stepRace(boolean latestTick) {
    for (Kart kart : karts) kart.startTick();
    listenToMusic(latestTick);
    updateRace(RACE_TICK_SECONDS);
    raceTickSeconds += RACE_TICK_SECONDS;
  }

  void fadeMusicFlashes(float frameSeconds) {
    beatPulse = max(0, beatPulse - frameSeconds * 3);
    dropFlash = max(0, dropFlash - frameSeconds * 0.7);
    cameraShake = max(0, cameraShake - frameSeconds * DROP_SHAKE);
  }

  // Runs on race steps. The analyser only holds the latest tick, so a beat
  // counts only on the step for that tick, never twice when catching up.
  void listenToMusic(boolean latestTick) {
    boolean beat = analyzer.isBeat && latestTick;
    if (beat) {
      beatPulse = 1;
      for (Kart kart : karts) kart.hearBeat();
      karts[raceOrder[KART_COUNT - 1]].boost(BEAT_BOOST_SECONDS);   // last place gets a push
    }
    secondsSinceDrop += RACE_TICK_SECONDS;
    slowBass = lerp(slowBass, analyzer.bass, 0.02);

    // Predicted drops (file playback only - live input cannot look ahead).
    previousDropCharge = dropCharge;
    boolean canPredict = dropPredictor != null && audio != null && !audio.isDeviceInput();
    dropCharge = canPredict ? dropPredictor.imminentDropFactor(audio.getPosition(), DROP_LOOKAHEAD_SECONDS) : 0;
    boolean predictedDropLanded = previousDropCharge > DROP_ARMED_ABOVE && dropCharge < DROP_FIRED_BELOW;

    // Fallback for live input and unpredicted moments: a beat where the bass
    // suddenly towers over its own recent average.
    boolean bassSlam = beat && analyzer.bass > FALLBACK_DROP_BASS
                       && analyzer.bass > slowBass * FALLBACK_DROP_JUMP
                       && secondsSinceDrop > FALLBACK_DROP_COOLDOWN_SECONDS;

    if (predictedDropLanded || bassSlam) fireDrop();
  }

  void fireDrop() {
    secondsSinceDrop = 0;
    dropFlash = 1;
    cameraShake = DROP_SHAKE;
    for (Kart kart : karts) kart.boostAfterReacting(DROP_BOOST_SECONDS);
    cutCameraTo(raceOrder[0], false);   // drops always show the leader, up close
  }

  void updateRace(float frameSeconds) {
    for (Kart kart : karts) kart.update(frameSeconds);
    resolveBumps();

    // Race order, leader first (insertion sort - six karts).
    for (int i = 1; i < KART_COUNT; i++) {
      int moving = raceOrder[i];
      int slot = i - 1;
      while (slot >= 0 && karts[raceOrder[slot]].distanceRaced() < karts[moving].distanceRaced()) {
        raceOrder[slot + 1] = raceOrder[slot];
        slot--;
      }
      raceOrder[slot + 1] = moving;
    }
    for (int place = 0; place < KART_COUNT; place++) karts[raceOrder[place]].place = place;
  }

  // Karts are solid. Any two that overlap are pushed apart along whichever
  // direction they overlap least: side by side they bounce off sideways,
  // nose to tail the one behind is checked and the one in front is shunted.
  void resolveBumps() {
    for (int first = 0; first < KART_COUNT; first++) {
      for (int second = first + 1; second < KART_COUNT; second++) {
        Kart a = karts[first], b = karts[second];
        float along = a.samplesAhead(b) * averageSpacing;           // positive: b is in front of a
        float across = (b.lane - a.lane) * USABLE_LANE_WIDTH;        // positive: b is to the right of a
        if (abs(along) >= BUMP_LENGTH || abs(across) >= KART_WIDTH) continue;
        if (abs(a.hopHeight - b.hopHeight) > KART_BODY_HEIGHT * 2.5) continue;   // one is jumping over the other

        float overlapAcross = KART_WIDTH - abs(across), overlapAlong = BUMP_LENGTH - abs(along);
        if (overlapAcross / KART_WIDTH < overlapAlong / BUMP_LENGTH) {
          int bIsOnThe = (across > 0 || (across == 0 && b.index > a.index)) ? 1 : -1;
          float push = overlapAcross / USABLE_LANE_WIDTH / 2;
          a.knockSideways(-bIsOnThe, push);
          b.knockSideways( bIsOnThe, push);
        } else {
          Kart behind = (along > 0) ? a : b, inFront = (along > 0) ? b : a;
          behind.trackPosition -= overlapAlong / averageSpacing;
          if (behind.trackPosition < 0) { behind.trackPosition += TRACK_SAMPLES; behind.lap--; }
          float closingSpeed = behind.speed;
          behind.speed  = min(behind.speed, inFront.speed * SHUNT_SLOWDOWN);
          inFront.speed = max(inFront.speed, closingSpeed * 0.98);
        }
        a.refreshPlacement();
        b.refreshPlacement();
        if (a.secondsSinceBump > BUMP_SPARK_COOLDOWN_SECONDS) {
          a.secondsSinceBump = 0;
          b.secondsSinceBump = 0;
          emitSparkBurst((a.x + b.x) / 2, (a.y + b.y) / 2 - KART_BODY_HEIGHT, (a.z + b.z) / 2, 14, color(255, 235, 170));
        }
      }
    }
  }

  // ── Sparks and smoke ─────────────────────────────────────────────────────

  void emitParticle(boolean smoke, float x, float y, float z, float speedX, float speedY, float speedZ,
                    float life, float size, int colour) {
    int slot = nextParticleSlot;
    nextParticleSlot = (nextParticleSlot + 1) % MAX_PARTICLES;   // oldest slot gets reused
    particleIsSmoke[slot] = smoke;
    particleX[slot] = x; particleY[slot] = y; particleZ[slot] = z;
    particleSpeedX[slot] = speedX; particleSpeedY[slot] = speedY; particleSpeedZ[slot] = speedZ;
    particleAge[slot] = 0; particleLife[slot] = life; particleSize[slot] = size; particleColour[slot] = colour;
  }

  void emitSparkBurst(float x, float y, float z, int count, int colour) {
    for (int i = 0; i < count; i++) {
      emitParticle(false, x, y, z, effectRandomBetween(-170, 170), effectRandomBetween(-220, -40), effectRandomBetween(-170, 170),
                   SPARK_LIFE_SECONDS * effectRandomBetween(0.6, 1.2), 0, colour);
    }
  }

  void emitSmokePuff(float x, float y, float z, int count, float spread) {
    for (int i = 0; i < count; i++) {
      float shade = effectRandomBetween(150, 215);
      emitParticle(true, x + effectRandomBetween(-spread, spread), y, z + effectRandomBetween(-spread, spread),
                   effectRandomBetween(-spread, spread), -effectRandomBetween(5, 25), effectRandomBetween(-spread, spread),
                   SMOKE_LIFE_SECONDS * effectRandomBetween(0.7, 1.2), SMOKE_START_SIZE * effectRandomBetween(0.7, 1.3), color(shade, shade, shade + 20));
    }
  }

  void updateParticles(float frameSeconds) {
    for (int slot = 0; slot < MAX_PARTICLES; slot++) {
      if (particleAge[slot] >= particleLife[slot]) continue;
      particleAge[slot] += frameSeconds;
      particleX[slot] += particleSpeedX[slot] * frameSeconds;
      particleY[slot] += particleSpeedY[slot] * frameSeconds;
      particleZ[slot] += particleSpeedZ[slot] * frameSeconds;
      if (particleIsSmoke[slot]) {
        float slowing = max(0, 1 - 2 * frameSeconds);        // smoke hangs where it was left
        particleSpeedX[slot] *= slowing;
        particleSpeedZ[slot] *= slowing;
        particleSpeedY[slot] = -SMOKE_RISE;
        particleSize[slot] += SMOKE_GROWTH * frameSeconds;
      } else {
        particleSpeedY[slot] += SPARK_GRAVITY * frameSeconds;   // +Y is down
      }
    }
  }

  // Soft round puffs: each is a square facing the camera, wearing the
  // fuzzy-edged blob texture, fading and swelling as it ages.
  void drawSmoke(PGraphics world) {
    if (smokeTexture == null) return;
    world.noStroke();
    world.textureMode(NORMAL);
    world.beginShape(QUADS);
    world.texture(smokeTexture);
    for (int slot = 0; slot < MAX_PARTICLES; slot++) {
      if (!particleIsSmoke[slot] || particleAge[slot] >= particleLife[slot]) continue;
      float lifeLeft = 1 - particleAge[slot] / particleLife[slot];
      float half = particleSize[slot];
      world.tint(particleColour[slot], SMOKE_OPACITY * lifeLeft);
      float x = particleX[slot], y = particleY[slot], z = particleZ[slot];
      for (int corner = 0; corner < 4; corner++) {
        float textureAcross = (corner == 0 || corner == 3) ? 0 : 1;
        float textureDown   = (corner < 2) ? 0 : 1;
        float acrossScreen = (textureAcross * 2 - 1) * half, upScreen = (textureDown * 2 - 1) * half;
        world.vertex(x + screenRightX * acrossScreen + screenUpX * upScreen,
                     y + screenRightY * acrossScreen + screenUpY * upScreen,
                     z + screenRightZ * acrossScreen + screenUpZ * upScreen,
                     textureAcross, textureDown);
      }
    }
    world.endShape();
    world.noTint();
    world.textureMode(IMAGE);   // what Skybox.draw and everything else expects
  }

  // Sparks are short bright streaks along their direction of travel.
  void drawSparks(PGraphics world) {
    world.strokeWeight(2);
    world.beginShape(LINES);
    for (int slot = 0; slot < MAX_PARTICLES; slot++) {
      if (particleIsSmoke[slot] || particleAge[slot] >= particleLife[slot]) continue;
      float lifeLeft = 1 - particleAge[slot] / particleLife[slot];
      world.stroke(particleColour[slot], 255 * lifeLeft);
      world.vertex(particleX[slot], particleY[slot], particleZ[slot]);
      world.vertex(particleX[slot] - particleSpeedX[slot] * SPARK_STREAK,
                   particleY[slot] - particleSpeedY[slot] * SPARK_STREAK,
                   particleZ[slot] - particleSpeedZ[slot] * SPARK_STREAK);
    }
    world.endShape();
    world.noStroke();
  }

  void updateTerrain(float frameSeconds) {
    terrainFlow += frameSeconds * (0.12 + analyzer.bass * 0.9);
    float waveHeight = TERRAIN_WAVE_HEIGHT * pRelief.value * (0.35 + analyzer.bass * 1.4);
    float rippleHeight = RIPPLE_HEIGHT * analyzer.mid * pRelief.value;

    // Slide the window so it sits around the camera, a little ahead of it.
    float viewX = lookX - eyeX, viewZ = lookZ - eyeZ;
    float viewLength = max(1, sqrt(viewX * viewX + viewZ * viewZ));
    float centreX = eyeX + viewX / viewLength * TERRAIN_AHEAD_BIAS;
    float centreZ = eyeZ + viewZ / viewLength * TERRAIN_AHEAD_BIAS;
    windowFirstColumn = round(centreX / TERRAIN_CELL_SIZE) + LOOKUP_HALF_CELLS - TERRAIN_CELLS / 2;
    windowFirstRow    = round(centreZ / TERRAIN_CELL_SIZE) + LOOKUP_HALF_CELLS - TERRAIN_CELLS / 2;

    for (int column = 0; column < terrainCorners; column++) {
      for (int row = 0; row < terrainCorners; row++) {
        int lookupColumn = windowFirstColumn + column, lookupRow = windowFirstRow + row;
        float fromTrack = distanceToTrack[insideLookup(lookupColumn)][insideLookup(lookupRow)];
        float wildness = constrain((fromTrack - TERRAIN_FLAT_NEAR) / (TERRAIN_WILD_BEYOND - TERRAIN_FLAT_NEAR), 0, 1);
        wildness = wildness * wildness * (3 - 2 * wildness);   // ease in and out
        float waves = (noise(lookupX(lookupColumn) * TERRAIN_NOISE_SCALE + 50,
                             lookupZ(lookupRow) * TERRAIN_NOISE_SCALE + terrainFlow) - 0.35) * waveHeight;
        float ripples = sin(fromTrack * RIPPLE_SPACING - raceSeconds * 3) * rippleHeight;
        float roadside = nearestTrackY[insideLookup(lookupColumn)][insideLookup(lookupRow)] + TRACK_LIFT;
        terrainY[column][row] = lerp(roadside, -(waves + ripples), wildness);
      }
    }
  }

  // ── Camera ───────────────────────────────────────────────────────────────

  void cutCameraTo(int kartIndex, boolean helicopter) {
    cameraKart = kartIndex;
    helicopterView = helicopter;
    secondsOnCamera = 0;
    cameraCuts++;
  }

  void nextCamera() {
    boolean helicopter = (cameraCuts + 1) % HELI_EVERY_NTH_CUT == 0;
    cutCameraTo((cameraKart + 1) % KART_COUNT, helicopter);
  }

  void updateCamera(float frameSeconds) {
    secondsOnCamera += frameSeconds;
    if (secondsOnCamera > CAMERA_HOLD_SECONDS) nextCamera();

    Kart star = karts[cameraKart];
    float wantEyeX, wantEyeY, wantEyeZ;
    if (helicopterView) {
      float orbit = raceSeconds * 0.25;
      wantEyeX = star.x + cos(orbit) * HELI_RADIUS * pCamera.value;
      wantEyeZ = star.z + sin(orbit) * HELI_RADIUS * pCamera.value;
      wantEyeY = star.y - HELI_HEIGHT * pCamera.value;
    } else {
      float back = CAMERA_BACK * pCamera.value * (1 + star.boostLevel * 0.25);
      wantEyeX = star.x - star.headingX * back;
      wantEyeZ = star.z - star.headingZ * back;
      wantEyeY = star.y - CAMERA_UP * pCamera.value;
    }
    float wantLookX = star.x + star.headingX * CAMERA_LOOK_AHEAD;
    float wantLookY = star.y - KART_BODY_HEIGHT;
    float wantLookZ = star.z + star.headingZ * CAMERA_LOOK_AHEAD;

    if (!cameraPlaced) {
      eyeX = wantEyeX; eyeY = wantEyeY; eyeZ = wantEyeZ;
      lookX = wantLookX; lookY = wantLookY; lookZ = wantLookZ;
      cameraPlaced = true;
    }
    // Easing (rather than snapping) turns every camera cut into a swoop.
    eyeX = lerp(eyeX, wantEyeX, ease(CAMERA_FOLLOW_EASE));
    eyeY = lerp(eyeY, wantEyeY, ease(CAMERA_FOLLOW_EASE));
    eyeZ = lerp(eyeZ, wantEyeZ, ease(CAMERA_FOLLOW_EASE));
    lookX = lerp(lookX, wantLookX, ease(CAMERA_FOLLOW_EASE * 2));
    lookY = lerp(lookY, wantLookY, ease(CAMERA_FOLLOW_EASE * 2));
    lookZ = lerp(lookZ, wantLookZ, ease(CAMERA_FOLLOW_EASE * 2));

    screenBoost = lerp(screenBoost, helicopterView ? 0 : star.boostLevel, ease(0.1));
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  void drawWorld(PGraphics world) {
    // Night sky that warms up with the bass and flashes on a drop.
    world.background(8 + analyzer.bass * 22 + dropFlash * 60, 6 + dropFlash * 30, 26 + analyzer.bass * 30 + dropFlash * 40);
    world.hint(ENABLE_DEPTH_TEST);

    float shakeX = (noise(raceSeconds * 30) - 0.5) * 2 * cameraShake;
    float shakeY = (noise(raceSeconds * 30 + 99) - 0.5) * 2 * cameraShake;
    world.camera(eyeX + shakeX, eyeY + shakeY, eyeZ, lookX, lookY, lookZ, 0, 1, 0);
    world.perspective(CAMERA_BASE_FOV + screenBoost * CAMERA_BOOST_FOV,
                      (float) world.width / world.height, CAMERA_NEAR, CAMERA_FAR);

    // Screen-right and screen-up in world terms (for camera-facing smoke).
    PVector view = new PVector(lookX - eyeX, lookY - eyeY, lookZ - eyeZ);
    view.normalize();
    PVector screenRight = view.cross(new PVector(0, 1, 0));
    screenRight.normalize();
    PVector screenUp = screenRight.cross(view);
    screenRightX = screenRight.x; screenRightY = screenRight.y; screenRightZ = screenRight.z;
    screenUpX = screenUp.x; screenUpY = screenUp.y; screenUpZ = screenUp.z;

    drawSky(world);
    world.noLights();
    drawTerrain(world);
    drawTrack(world);
    drawBoostPads(world);
    drawRamps(world);
    drawSoundBars(world);

    world.ambientLight(95, 95, 120);
    world.directionalLight(255, 240, 225, 0.3, 1, -0.4);   // from above (+Y is down)
    for (Kart kart : karts) kart.draw(world);

    // Glowing parts last and unlit. (Processing allows only 8 lights per
    // frame, so lighting is switched on once above and off once here.)
    // Additive blending makes overlapping flame layers add up to a hot
    // white core, the way real fire photographs. Depth writes are off so
    // the see-through layers do not hide each other.
    world.noLights();
    world.hint(DISABLE_DEPTH_MASK);
    drawSmoke(world);            // ordinary blending: smoke should dim what is behind it
    world.blendMode(ADD);
    for (Kart kart : karts) {
      kart.drawTrail(world);
      kart.drawFlames(world);
    }
    drawSparks(world);
    world.blendMode(BLEND);
    world.hint(ENABLE_DEPTH_MASK);
  }

  // The sky box is centred on the camera so it never gets closer, which is
  // what makes it read as "infinitely far away" behind the hills. It turns
  // slowly, and brightens with the bass and on drops.
  void drawSky(PGraphics world) {
    if (skyFailed || !sky.loaded) return;   // background colour already drawn
    skyTurn += SKY_TURN_PER_SECOND * frameClock.frameSeconds * (1 + analyzer.bass * 2);
    float brightness = constrain(SKY_BASE_BRIGHTNESS + analyzer.bass * SKY_BASS_BRIGHTNESS
                                 + dropFlash * SKY_DROP_BRIGHTNESS, 0, 255);
    world.pushMatrix();
    world.translate(eyeX, eyeY, eyeZ);
    world.rotateY(skyTurn);
    world.tint(brightness, brightness * 0.92, brightness);
    sky.draw(world);
    world.noTint();
    world.popMatrix();
  }

  // 0 near the camera, 1 at the horizon. Fading far ground into the haze
  // colour is what gives the landscape its sense of distance.
  float hazeAt(float x, float y, float z) {
    float fromCamera = dist(x, y, z, eyeX, eyeY, eyeZ);
    return constrain((fromCamera - HAZE_STARTS_AT) / (HAZE_FULL_AT - HAZE_STARTS_AT), 0, 1);
  }

  // Dark-to-neon colour ramp by height: deep violet valleys, magenta slopes,
  // cyan crests.
  int terrainColour(float height, float brightness) {
    float level = constrain(height / (TERRAIN_WAVE_HEIGHT * 0.9) + 0.35, 0, 1);
    int low = color(40, 20, 110), middle = color(230, 50, 170), high = color(70, 235, 255);
    int ramp = (level < 0.5) ? lerpColor(low, middle, level * 2) : lerpColor(middle, high, (level - 0.5) * 2);
    return color(red(ramp) * brightness, green(ramp) * brightness, blue(ramp) * brightness);
  }

  void drawTerrain(PGraphics world) {
    float lineGlow = 0.55 + analyzer.high * 0.45 + beatPulse * 0.2;
    world.strokeWeight(1);
    for (int row = 0; row < TERRAIN_CELLS; row++) {
      world.beginShape(TRIANGLE_STRIP);
      for (int column = 0; column < terrainCorners; column++) {
        for (int step = 0; step < 2; step++) {
          int r = row + step;
          float x = lookupX(windowFirstColumn + column), y = terrainY[column][r], z = lookupZ(windowFirstRow + r);
          float haze = hazeAt(x, y, z);
          // Fade colour toward the haze AND fade out, so the far edge of
          // the window dissolves into the sky instead of ending in a line.
          float solid = 255 * (1 - haze * haze);
          world.stroke(lerpColor(terrainColour(-y, lineGlow), HAZE_COLOUR, haze), solid);
          world.fill(lerpColor(terrainColour(-y, 0.22), HAZE_COLOUR, haze * 0.85), solid);
          world.vertex(x, y, z);
        }
      }
      world.endShape();
    }
  }

  void drawTrack(PGraphics world) {
    world.noStroke();
    // Tarmac, with a band of light that runs around the lap and jumps on beats.
    float lightHead = (raceSeconds * 60) % TRACK_SAMPLES;
    world.beginShape(QUAD_STRIP);
    for (int step = 0; step <= TRACK_SAMPLES; step++) {
      int i = step % TRACK_SAMPLES;
      float behindLight = (lightHead - i + TRACK_SAMPLES) % TRACK_SAMPLES;
      float glow = max(0, 1 - behindLight / 30.0) * (0.4 + beatPulse * 0.6);
      int sector = (i * BOOST_PAD_COUNT / TRACK_SAMPLES) % 3;
      world.fill((sector == 0 ? 68 : 24) + glow * 90,
                 (sector == 1 ? 62 : 24) + glow * 120,
                 (sector == 2 ? 92 : 60) + glow * 150);
      addTrackEdgePair(world, i, -TRACK_HALF_WIDTH, TRACK_HALF_WIDTH, 0);
    }
    world.endShape();

    // Kerbs: alternating blocks down both edges, brighter with the mids.
    float kerbGlow = 0.5 + analyzer.mid * 0.5;
    for (int side = -1; side <= 1; side += 2) {
      world.beginShape(QUAD_STRIP);
      for (int step = 0; step <= TRACK_SAMPLES; step++) {
        int i = step % TRACK_SAMPLES;
        boolean bright = (i / KERB_STRIPE_SAMPLES) % 2 == 0;
        if (bright) world.fill(255 * kerbGlow, 255 * kerbGlow, 255 * kerbGlow);
        else {
          int sector = (i * BOOST_PAD_COUNT / TRACK_SAMPLES) % 3;
          world.fill((sector == 1 ? 25 : 255) * kerbGlow,
                     (sector == 0 ? 45 : 215) * kerbGlow,
                     (sector == 2 ? 35 : 245) * kerbGlow);
        }
        float inner = side * TRACK_HALF_WIDTH, outer = side * (TRACK_HALF_WIDTH + KERB_WIDTH);
        addTrackEdgePair(world, i, inner, outer, 1);
      }
      world.endShape();
    }

    // Start / finish line: one row of checkers across the road.
    int checkers = 10;
    float checkerWidth = TRACK_HALF_WIDTH * 2 / checkers;
    world.beginShape(QUADS);
    for (int c = 0; c < checkers; c++) {
      world.fill(c % 2 == 0 ? 245 : 15);
      float left = -TRACK_HALF_WIDTH + c * checkerWidth, right = left + checkerWidth;
      trackVertex(world, 0, left, 2); trackVertex(world, 0, right, 2);
      trackVertex(world, 2, right, 2); trackVertex(world, 2, left, 2);
    }
    world.endShape();
  }

  // One point on the track surface: `sample` around the loop, `sideways`
  // units to the right of the centre line, `lift` units above the tarmac.
  void trackVertex(PGraphics world, int sample, float sideways, float lift) {
    world.vertex(trackX[sample] + rightX[sample] * sideways,
                 trackY[sample] - lift,
                 trackZ[sample] + rightZ[sample] * sideways);
  }

  void addTrackEdgePair(PGraphics world, int sample, float sidewaysA, float sidewaysB, float lift) {
    trackVertex(world, sample, sidewaysA, lift);
    trackVertex(world, sample, sidewaysB, lift);
  }

  // Three bouncing equalizer columns. The same symbol rides above the
  // driver from collection until the beat, even in the overhead view.
  void soundBar(PGraphics world, float phase) {
    for (int column = -1; column <= 1; column++) {
      float tall = (column == 0 ? 32 : 19) + 5 * sin(phase + column * 2) + 9 * beatPulse;
      world.pushMatrix();
      world.translate(column * 11, -tall * 0.5, 0);
      world.fill(255, 155 + 70 * beatPulse, 24);
      world.box(8, tall, 9);
      world.translate(0, -tall * 0.5, 0);
      world.fill(255, 255, 195);
      world.box(8, 5, 9);
      world.popMatrix();
    }
  }

  void drawSoundBars(PGraphics world) {
    for (int slot = 0; slot < barReadyAt.length; slot++) {
      if (raceTickSeconds < barReadyAt[slot]) continue;
      int i = padSamples[slot / 2] + BAR_OFFSET;
      if (sq(trackX[i] - eyeX) + sq(trackZ[i] - eyeZ) > sq(HAZE_FULL_AT)) continue;
      float offset = barLane(slot) * USABLE_LANE_WIDTH;
      float phase = raceSeconds * 6 + slot;
      world.pushMatrix();
      world.translate(trackX[i] + rightX[i] * offset, trackY[i] - 16 - 5 * sin(phase),
                      trackZ[i] + rightZ[i] * offset);
      world.rotateY(atan2(forwardX[i], forwardZ[i]) + 0.45 * sin(phase));
      soundBar(world, phase);
      world.popMatrix();
    }
    for (Kart kart : karts) {
      if (kart.barSeconds <= 0) continue;
      world.pushMatrix();
      world.translate(kart.x, kart.y - 54, kart.z);
      world.rotateY(atan2(kart.headingX, kart.headingZ));
      world.scale(0.7);
      soundBar(world, raceSeconds * 9);
      world.popMatrix();
    }
  }

  float barLane(int slot) { return slot % 2 == 0 ? -BAR_LANE : BAR_LANE; }

  void drawBoostPads(PGraphics world) {
    world.noStroke();
    float glow = 0.45 + beatPulse * 0.55;
    world.beginShape(QUADS);
    for (int pad = 0; pad < BOOST_PAD_COUNT; pad++) {
      for (int stripe = 0; stripe < BOOST_PAD_SAMPLES; stripe += 2) {
        int from = (padSamples[pad] + stripe) % TRACK_SAMPLES, until = (from + 1) % TRACK_SAMPLES;
        world.fill(60 * glow, 255 * glow, 220 * glow);
        float half = TRACK_HALF_WIDTH * 0.55;
        trackVertex(world, from, -half, 2);  trackVertex(world, from, half, 2);
        trackVertex(world, until, half, 2);  trackVertex(world, until, -half, 2);
      }
    }
    world.endShape();
  }

  // Jump ramps: a wedge across the whole road with warning stripes that
  // flash on the beat.
  void drawRamps(PGraphics world) {
    world.noStroke();
    float glow = 0.55 + beatPulse * 0.45;
    int stripes = 8;
    float stripeWidth = TRACK_HALF_WIDTH * 2 / stripes;
    world.beginShape(QUADS);
    for (int start : rampSamples) {
      int end = (start + RAMP_SAMPLES) % TRACK_SAMPLES;
      for (int stripe = 0; stripe < stripes; stripe++) {
        float left = -TRACK_HALF_WIDTH + stripe * stripeWidth, right = left + stripeWidth;
        if (stripe % 2 == 0) world.fill(255 * glow, 210 * glow, 40 * glow);
        else                 world.fill(40, 30, 60);
        trackVertex(world, start, left, 1);            trackVertex(world, start, right, 1);
        trackVertex(world, end, right, RAMP_HEIGHT);   trackVertex(world, end, left, RAMP_HEIGHT);
      }
      // Back wall, so the ramp reads as a solid block from the far side.
      world.fill(255 * glow, 60 * glow, 160 * glow);
      trackVertex(world, end, -TRACK_HALF_WIDTH, RAMP_HEIGHT); trackVertex(world, end, TRACK_HALF_WIDTH, RAMP_HEIGHT);
      trackVertex(world, end, TRACK_HALF_WIDTH, 0);            trackVertex(world, end, -TRACK_HALF_WIDTH, 0);
    }
    world.endShape();
  }

  void drawHud(PGraphics pg) {
    pg.pushStyle();
    float textHeight = 13 * uiScale(), lineHeight = textHeight * 1.45, margin = 10 * uiScale();
    float panelWidth = 190 * uiScale();
    pg.rectMode(CORNER);
    pg.noStroke();
    pg.fill(0, 150);
    pg.rect(margin, margin, panelWidth, lineHeight * (KART_COUNT + 1) + margin);
    pg.textSize(textHeight);
    pg.textAlign(LEFT, TOP);
    pg.fill(255);
    pg.text("LAP " + max(1, karts[raceOrder[0]].lap + 1), margin * 2, margin * 1.5);
    for (int place = 0; place < KART_COUNT; place++) {
      Kart kart = karts[raceOrder[place]];
      float rowY = margin * 1.5 + lineHeight * (place + 1);
      pg.fill(kart.colour);
      pg.rect(margin * 2, rowY + textHeight * 0.15, textHeight * 0.8, textHeight * 0.8);
      pg.fill(kart.index == cameraKart ? 255 : 190);
      pg.text((place + 1) + "  " + kart.name + (kart.boostLevel > 0.3 ? "  >>" : ""), margin * 2 + textHeight * 1.3, rowY);
    }

    pg.popStyle();
  }

  // ── Scene plumbing ───────────────────────────────────────────────────────

  void onEnter() {
    cameraPlaced = false;
    lastRaceTick = -1;   // time spent on other scenes is not raced through
  }

  void onExit() {}

  // The race steps on logic ticks; everything drawn moves by elapsed time.
  boolean rendersEveryFrame() { return true; }

  void applyController(Controller c) {
    routeParamsToSticks(c, params);   // sticks = the four knobs, A = reset
    if (c.yJustPressed) boostEveryone();
    if (c.xJustPressed) nextCamera();
    if (c.bJustPressed) nextSky();
  }

  void handleKey(char k) {
    if (k == ' ') { boostEveryone(); return; }   // also fired by a mouse click
    if (k == 'k' || k == 'K') { nextSky(); return; }
    handleParamKey(k);
  }

  void boostEveryone() {
    ensureTrack();
    for (Kart kart : karts) kart.boost(MANUAL_BOOST_SECONDS);
  }

  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== Kart Race ===",
      "// six self-driving karts on a looping circuit",
      "speed  = base * pace * cornerBraking * (1 + bass/4)",
      "lane   = inside of the next corner, unless passing",
      "drop   -> every kart boosts, camera kicks back",
      "gold bars -> boost on the next beat",
      "beat   -> charge slides, hop, push last place",
      "corner -> powerslide: sparks, smoke, boost on exit",
      "ramps  -> jump; karts are solid and bump apart",
      "ground = noise(x, z + flow) * bass, flat near the road"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick ↔", "Race pace"),
      new ControllerLayout("LStick ↕", "Terrain height"),
      new ControllerLayout("RStick ↔", "Camera distance"),
      new ControllerLayout("RStick ↕", "Speed blur"),
      new ControllerLayout("Y Button", "Boost every kart"),
      new ControllerLayout("X Button", "Next camera"),
      new ControllerLayout("B Button", "Next sky"),
      new ControllerLayout("A Button", "Reset knobs")
    };
  }

  // ── One kart ─────────────────────────────────────────────────────────────

  class Kart {
    int    index;
    String name;
    int    colour;
    float  straightPace, cornerCaution, boostKick;   // this driver's strengths (see KART_* tables)
    float  favouriteLane;         // where this driver sits when nothing else matters

    float  trackPosition;         // in samples, 0..TRACK_SAMPLES
    int    lap = -1;              // becomes 0 the first time the start line is crossed
    int    place = 0;
    float  lane, laneTarget;      // -1 = left edge, +1 = right edge
    float  speed = KART_BASE_SPEED * 0.6;
    float  boostSecondsLeft = 0;
    float  boostLevel = 0;        // smoothed 0..1, drives flames, trail, camera
    float  hopHeight = 0, hopSpeed = 0;
    float  wheelTurn = 0;
    float  lean = 0;              // body roll while changing lane
    int    lastPadSample = -1;
    int[]  sideOfKart = new int[KART_COUNT];   // per rival: +1 pass on their right, -1 left, 0 not near
    // This driver's own dice for hops, reactions, jump power and tricks.
    java.util.Random decisions;
    float decide(float low, float high) { return low + decisions.nextFloat() * (high - low); }

    // Personal style (rolled once in the constructor).
    float   hopChance, reactionSeconds, driftEagerness, slipAngle, laneEase, jumpPower, showboating;
    int     lookaheadSamples;
    float   hopInSeconds = -1;      // countdown to a hop this driver has decided to do (-1 = none)
    float   boostInSeconds = -1;    // countdown to a boost they are about to trigger (-1 = none)
    float   boostSecondsQueued = 0;
    // Mid-air trick for the current jump: 0 none, otherwise a full turn
    // about one axis, spread across the time in the air.
    static final int TRICK_NONE = 0, TRICK_SPIN = 1, TRICK_BARREL_ROLL = 2, TRICK_FLIP = 3;
    int     trick = TRICK_NONE;
    int     trickDirection = 1;
    float   airSeconds = 0, airSecondsExpected = 1;

    boolean drifting = false;
    int     driftDirection = 0;   // +1 sliding through a right-hander, -1 a left-hander
    float   driftAmount = 0;      // smoothed 0..1, how far the tail is out
    float   driftChargeSeconds = 0;
    float   knockSpeed = 0;       // sideways speed from a bump, in lanes per second, fading out
    float   joltRoll = 0;         // body rock from a bump, fading out
    float   secondsSinceBump = 10;
    int     lastRampSample = -1;
    boolean airborne = false;
    float   peakAirHeight = 0;
    float   landingSquash = 0;    // 1 at touchdown, fading out

    // World placement, refreshed every update.
    float x, y, z, headingX, headingY, headingZ;
    // Where the kart was at the previous race step, for drawing in between.
    float previousTrackPosition, previousLane, previousHopHeight;
    float[][] trail = new float[TRAIL_POINTS][3];
    int trailHead = 0;

    Kart(int index) {
      this.index = index;
      decisions = new java.util.Random(DRIVER_DECISIONS_SEED + index);
      name   = KART_NAMES[index % KART_NAMES.length];
      colour = KART_COLOURS[index % KART_COLOURS.length];
      straightPace  = KART_STRAIGHT_PACE[index % KART_STRAIGHT_PACE.length];
      cornerCaution = KART_CORNER_CAUTION[index % KART_CORNER_CAUTION.length];
      boostKick     = KART_BOOST_KICK[index % KART_BOOST_KICK.length];
      hopChance        = rollTrait(1, MIN_HOP_CHANCE, MAX_HOP_CHANCE);
      reactionSeconds  = rollTrait(2, MIN_REACTION_SECONDS, MAX_REACTION_SECONDS);
      driftEagerness   = rollTrait(3, MIN_DRIFT_EAGERNESS, MAX_DRIFT_EAGERNESS);
      slipAngle        = rollTrait(4, MIN_SLIP_ANGLE, MAX_SLIP_ANGLE);
      laneEase         = rollTrait(5, MIN_LANE_EASE, MAX_LANE_EASE);
      jumpPower        = rollTrait(6, MIN_JUMP_POWER, MAX_JUMP_POWER);
      showboating      = rollTrait(7, MIN_SHOWBOATING, MAX_SHOWBOATING);
      lookaheadSamples = round(rollTrait(8, MIN_LOOKAHEAD_SAMPLES, MAX_LOOKAHEAD_SAMPLES));
      favouriteLane = map(index, 0, KART_COUNT - 1, -0.7, 0.7);
      // Start grid: two-by-two behind the line, left and right of centre.
      lane = laneTarget = (index % 2 == 0) ? -0.45 : 0.45;
      trackPosition = TRACK_SAMPLES - 3 - (index / 2) * 7;
      place = index;
      refreshPlacement();
      startTick();
      for (float[] point : trail) { point[0] = x; point[1] = y; point[2] = z; }
    }

    float distanceRaced() { return lap * TRACK_SAMPLES + trackPosition; }

    // Start of a race step: remember where the kart is, and put x, y, z back
    // on its real position (drawing moved them in between).
    void startTick() {
      previousTrackPosition = trackPosition;
      previousLane = lane;
      previousHopHeight = hopHeight;
      refreshPlacement();
    }

    // Each drawn frame: place the kart part-way from its previous race step
    // to its latest one, and let the newest trail point follow it.
    void placeForDrawing(float betweenTicks) {
      float moved = trackPosition - previousTrackPosition;
      if (moved < -TRACK_SAMPLES / 2.0) moved += TRACK_SAMPLES;   // crossed the start line
      if (moved >  TRACK_SAMPLES / 2.0) moved -= TRACK_SAMPLES;
      float drawnPosition = (previousTrackPosition + moved * betweenTicks + TRACK_SAMPLES) % TRACK_SAMPLES;
      placeAt(drawnPosition, lerp(previousLane, lane, betweenTicks), lerp(previousHopHeight, hopHeight, betweenTicks));
      trail[trailHead][0] = x - headingX * KART_LENGTH * 0.5;
      trail[trailHead][1] = y - KART_BODY_HEIGHT;
      trail[trailHead][2] = z - headingZ * KART_LENGTH * 0.5;
    }

    void boost(float seconds) { boostSecondsLeft = max(boostSecondsLeft, seconds); }

    // A repeatable "dice roll" for one trait of this driver: the same kart
    // always gets the same personality, but each kart and each trait differ.
    float rollTrait(int trait, float lowest, float highest) {
      float scrambled = sin(index * 12.9898 + trait * 78.233) * 43758.547;
      float zeroToOne = scrambled - floor(scrambled);
      return lerp(lowest, highest, zeroToOne);
    }

    float barSeconds = 0;

    // Aim for the nearer available lane before applying traffic avoidance.
    void chaseBar() {
      if (barSeconds > 0 || airborne) return;
      for (int row = 0; row < BOOST_PAD_COUNT; row++) {
        float gap = (padSamples[row] + BAR_OFFSET - trackPosition + TRACK_SAMPLES) % TRACK_SAMPLES;
        if (gap > 28) continue;
        int slot = row * 2 + (lane < 0 ? 0 : 1);
        if (raceTickSeconds < barReadyAt[slot]) slot ^= 1;
        if (raceTickSeconds >= barReadyAt[slot]) {
          laneTarget = lerp(laneTarget, barLane(slot), constrain((28 - gap) / 12, 0, 1));
        }
        return;
      }
    }

    void collectBar(float advance) {
      if (barSeconds > 0 || hopHeight > 45) return;
      for (int row = 0; row < BOOST_PAD_COUNT; row++) {
        float gap = (padSamples[row] + BAR_OFFSET - trackPosition + TRACK_SAMPLES) % TRACK_SAMPLES;
        if (gap > advance) continue;
        int slot = row * 2 + (lane < 0 ? 0 : 1);
        if (raceTickSeconds >= barReadyAt[slot] && abs(lane - barLane(slot)) * USABLE_LANE_WIDTH < 33) {
          barReadyAt[slot] = raceTickSeconds + 3;
          barSeconds = 1.5;
        }
        return;
      }
    }

    void spendBar() {
      barSeconds = 0;
      boostSecondsLeft = min(DROP_BOOST_SECONDS, boostSecondsLeft + 1.1);
    }

    void hearBeat() {
      if (barSeconds > 0) spendBar();
      if (drifting) driftChargeSeconds += 0.3;
      if (decide(0, 1) < hopChance && hopInSeconds < 0) hopInSeconds = decide(0, MAX_HOP_DELAY_SECONDS);
    }

    // Asked to boost by the music (a drop): each driver reacts in their own time.
    void boostAfterReacting(float seconds) {
      boostSecondsQueued = seconds;
      boostInSeconds = reactionSeconds * decide(0.7, 1.3);
    }

    void hop() { if (hopHeight <= 0.01) hopSpeed = HOP_LAUNCH_SPEED * decide(0.7, 1.25); }

    // Counts down the hop / boost this driver has decided on.
    void actOnDecisions(float frameSeconds) {
      if (hopInSeconds >= 0) {
        hopInSeconds -= frameSeconds;
        if (hopInSeconds < 0) hop();
      }
      if (boostInSeconds >= 0) {
        boostInSeconds -= frameSeconds;
        if (boostInSeconds < 0) boost(boostSecondsQueued);
      }
    }

    // Leaving a ramp: everyone gets a different amount of air, and the
    // show-offs sometimes throw a trick if the jump is long enough.
    void launchOffRamp() {
      hopSpeed = RAMP_LAUNCH_SPEED * jumpPower * (1 + decide(-JUMP_POWER_LUCK, JUMP_POWER_LUCK));
      airSeconds = 0;
      airSecondsExpected = 2 * hopSpeed / HOP_GRAVITY;
      trick = TRICK_NONE;
      if (airSecondsExpected > TRICK_MIN_AIR_SECONDS && decide(0, 1) < showboating) {
        trick = 1 + decisions.nextInt(3);          // spin, barrel roll or flip
        trickDirection = decisions.nextBoolean() ? 1 : -1;
      }
    }

    // How far through its one full turn the current trick is, in radians.
    float trickAngle() {
      if (trick == TRICK_NONE || !airborne) return 0;
      float progress = constrain(airSeconds / airSecondsExpected, 0, 1);
      float eased = progress * progress * (3 - 2 * progress);   // start and finish gently
      return trickDirection * TWO_PI * eased;
    }

    // Hit from the side: moved clear at once, then bounced further away.
    void knockSideways(int direction, float lanesToMove) {
      lane = constrain(lane + direction * lanesToMove, -1, 1);
      knockSpeed = direction * BUMP_BOUNCE;
      joltRoll = direction * JOLT_ROLL;
    }

    float rearWheelX(int side) { return x - headingX * KART_LENGTH * 0.36 + headingZ * side * KART_WIDTH * 0.58; }
    float rearWheelZ(int side) { return z - headingZ * KART_LENGTH * 0.36 - headingX * side * KART_WIDTH * 0.58; }

    // Powerslide: start when the road ahead is sharp enough, keep sliding
    // until it has clearly straightened (two thresholds, so it cannot
    // flicker on and off), and pay out the stored boost at the end.
    void updateDrift(float frameSeconds, float sharpestTurn, float turnDirection) {
      boolean onTheGround = !airborne;
      if (!drifting && onTheGround && sharpestTurn > DRIFT_STARTS_AT_TURN * driftEagerness) {
        drifting = true;
        driftDirection = (turnDirection > 0) ? 1 : -1;
        driftChargeSeconds = 0;
      } else if (drifting && (sharpestTurn < DRIFT_ENDS_AT_TURN * driftEagerness || !onTheGround)) {
        drifting = false;
        if (driftChargeSeconds > DRIFT_MIN_CHARGE_SECONDS) {
          boost(DRIFT_EXIT_BOOST_SECONDS * min(1, driftChargeSeconds / DRIFT_FULL_CHARGE_SECONDS));
        }
      }
      driftAmount = lerp(driftAmount, drifting ? 1 : 0, DRIFT_EASE);
      if (!drifting) return;

      driftChargeSeconds += frameSeconds;
      int chargeStage = min(DRIFT_SPARK_COLOURS.length - 1,
                            (int) (driftChargeSeconds / DRIFT_FULL_CHARGE_SECONDS * DRIFT_SPARK_COLOURS.length));
      for (int side = -1; side <= 1; side += 2) {
        float wheelX = rearWheelX(side), wheelZ = rearWheelZ(side);
        for (int spark = 0; spark < DRIFT_SPARKS_PER_WHEEL; spark++) {
          // Thrown backwards and out of the corner, with a little lift.
          emitParticle(false, wheelX, y - 2, wheelZ,
                       -headingX * speed * 0.2 - headingZ * driftDirection * effectRandomBetween(30, 130),
                       -effectRandomBetween(40, 150),
                       -headingZ * speed * 0.2 + headingX * driftDirection * effectRandomBetween(30, 130),
                       SPARK_LIFE_SECONDS * effectRandomBetween(0.5, 1), 0, DRIFT_SPARK_COLOURS[chargeStage]);
        }
        if (effectsRandom.nextFloat() < DRIFT_SMOKE_CHANCE) emitSmokePuff(wheelX, y - 4, wheelZ, 1, 6);
      }
    }

    void update(float frameSeconds) {
      int here = (int) trackPosition % TRACK_SAMPLES;

      // How sharp, and which way, is the road just ahead?
      float sharpestTurn = 0, turnDirection = 0;
      actOnDecisions(frameSeconds);
      for (int ahead = 1; ahead <= lookaheadSamples; ahead++) {
        float turn = turnAmount[(here + ahead) % TRACK_SAMPLES];
        turnDirection += turn;
        sharpestTurn = max(sharpestTurn, abs(turn));
      }

      // Speed: brake for corners, ride the bass, help the back of the pack.
      float cornerSlowdown = constrain(sharpestTurn * CORNER_BRAKING * cornerCaution, 0, MAX_CORNER_SLOWDOWN);
      // Good and bad spells: a slow private wobble in each driver's pace.
      float form = 1 + (noise(raceTickSeconds * FORM_CHANGE_SPEED, index * 7.3) - 0.5) * FORM_SWING;
      float catchUp = 1 + CATCH_UP_HELP * place / (float) (KART_COUNT - 1);
      float wantedSpeed = KART_BASE_SPEED * pPace.value * straightPace * form * catchUp
                          * (1 - cornerSlowdown) * (1 + analyzer.bass * 0.25);
      boostSecondsLeft = max(0, boostSecondsLeft - frameSeconds);
      boolean boosting = boostSecondsLeft > 0;
      if (boosting) wantedSpeed *= 1 + (KART_BOOST_SPEED_UP - 1) * boostKick;
      boostLevel = lerp(boostLevel, boosting ? 1 : 0, boosting ? 0.25 : 0.06);

      updateDrift(frameSeconds, sharpestTurn, turnDirection);

      // Lane: hug the inside of the corner, otherwise settle on a favourite
      // line. A powerslide carries the kart wide, toward the outside.
      float insideLine = constrain(turnDirection * 12, -0.8, 0.8);
      laneTarget = lerp(favouriteLane, insideLine, constrain(sharpestTurn * 40, 0, 1) * INSIDE_LINE_PULL);
      laneTarget -= driftDirection * driftAmount * DRIFT_RUNS_WIDE;

      if (barSeconds > 0) {
        barSeconds -= frameSeconds;
        if (barSeconds <= 0) spendBar();   // quiet passage
      }
      chaseBar();

      // Other karts. Anyone alongside, or close ahead, claims their strip of
      // road: our wanted lane is pushed just far enough to clear them, on
      // the side we picked when they first came into range. Keeping to that
      // one side is what stops two karts dithering left-right around each
      // other.
      float bumperSpeedLimit = Float.MAX_VALUE;
      for (Kart other : karts) {
        if (other == this) continue;
        float gapAhead = samplesAhead(other) * averageSpacing;
        boolean inRange = gapAhead > -ALONGSIDE_DISTANCE && gapAhead < PASSING_DISTANCE;
        if (!inRange) { sideOfKart[other.index] = 0; continue; }
        if (sideOfKart[other.index] == 0) {
          if (abs(lane - other.lane) > 0.05) sideOfKart[other.index] = (lane > other.lane) ? 1 : -1;
          else                               sideOfKart[other.index] = (other.lane > 0) ? -1 : 1;   // roomier side
        }
        if (sideOfKart[other.index] > 0) laneTarget = max(laneTarget, other.lane + SAME_LANE_GAP);
        else                             laneTarget = min(laneTarget, other.lane - SAME_LANE_GAP);
        // No room to get round and right on their bumper: hold station.
        boolean stillBlocked = abs(other.lane - lane) < SAME_LANE_GAP * 0.8;
        // (A boosting kart does not lift - it barges in and bumps.)
        if (stillBlocked && !boosting && gapAhead > 0 && gapAhead < KART_LENGTH * 1.3) {
          wantedSpeed = min(wantedSpeed, other.speed);
          bumperSpeedLimit = min(bumperSpeedLimit, other.speed * BUMPER_BACK_OFF);
        }
      }
      laneTarget = constrain(laneTarget, -1, 1);

      // The limit is applied at once (not eased in) so a boosting kart can
      // never drive through the back of the one it is stuck behind.
      speed = min(lerp(speed, wantedSpeed, 0.06), bumperSpeedLimit);
      float previousLane = lane;
      if (!airborne) lane = lerp(lane, laneTarget, laneEase);   // no steering in mid-air
      // Leftover sideways speed from a bump, and bouncing off the kerbs.
      lane += knockSpeed * frameSeconds;
      knockSpeed *= max(0, 1 - BUMP_BOUNCE_FADE * frameSeconds);
      joltRoll   *= max(0, 1 - JOLT_FADE * frameSeconds);
      secondsSinceBump += frameSeconds;
      if (abs(lane) > 1) {
        int kerbSide = (lane > 0) ? 1 : -1;
        lane = kerbSide;
        knockSpeed = -kerbSide * KERB_BOUNCE;
        joltRoll = -kerbSide * JOLT_ROLL * 0.6;
      }
      // Body roll follows sideways speed, heavily smoothed and capped so it
      // reads as weight transfer rather than a twitch.
      float laneSpeed = (lane - previousLane) / frameSeconds;
      lean = lerp(lean, constrain(laneSpeed * LEAN_PER_LANE_SPEED, -MAX_BODY_LEAN, MAX_BODY_LEAN), LEAN_EASE);

      // Advance along the loop.
      float advance = speed * frameSeconds / sampleSpacing[here];
      collectBar(advance);
      trackPosition += advance;
      if (trackPosition >= TRACK_SAMPLES) { trackPosition -= TRACK_SAMPLES; lap++; }
      wheelTurn += speed * frameSeconds / (WHEEL_SIZE * 0.5);

      // Boost pads: a short boost the first time each pad is touched per lap.
      for (int pad = 0; pad < BOOST_PAD_COUNT; pad++) {
        int since = ((int) trackPosition - padSamples[pad] + TRACK_SAMPLES) % TRACK_SAMPLES;
        if (since < BOOST_PAD_SAMPLES && lastPadSample != padSamples[pad] && abs(lane) < 0.6) {
          lastPadSample = padSamples[pad];
          boost(PAD_BOOST_SECONDS);
        }
      }

      // Ramps: launched off the lip, once per ramp per lap.
      for (int start : rampSamples) {
        int lip = (start + RAMP_SAMPLES - 1) % TRACK_SAMPLES;
        if ((int) trackPosition == lip && lastRampSample != start) {
          lastRampSample = start;
          launchOffRamp();
        }
      }

      // Flight: beat hops and ramp jumps share the same up-then-down arc.
      hopHeight += hopSpeed * frameSeconds;
      hopSpeed  -= HOP_GRAVITY * frameSeconds;
      if (hopHeight < 0) { hopHeight = 0; hopSpeed = 0; }
      boolean wasAirborne = airborne;
      airborne = hopHeight > AIRBORNE_ABOVE;
      if (airborne) {
        peakAirHeight = max(peakAirHeight, hopHeight);
        airSeconds += frameSeconds;
      }
      landingSquash = max(0, landingSquash - frameSeconds * 4);
      refreshPlacement();
      if (wasAirborne && !airborne) {
        if (peakAirHeight > HARD_LANDING_HEIGHT) {   // a real jump, not a beat hop
          landingSquash = 1;
          emitSmokePuff(x, y - 3, z, 10, 26);
          emitSparkBurst(x, y - 2, z, 8, color(255, 200, 120));
        }
        peakAirHeight = 0;
        trick = TRICK_NONE;
      }
      // The trail keeps one point per race step; between steps the newest
      // point follows the drawn kart (placeForDrawing).
      trailHead = (trailHead + 1) % TRAIL_POINTS;
      trail[trailHead][0] = x - headingX * KART_LENGTH * 0.5;
      trail[trailHead][1] = y - KART_BODY_HEIGHT;
      trail[trailHead][2] = z - headingZ * KART_LENGTH * 0.5;
    }

    // How many samples `other` is ahead of this kart around the loop
    // (negative = behind), taking the lap wrap-around into account.
    float samplesAhead(Kart other) {
      float gap = other.trackPosition - trackPosition;
      if (gap >  TRACK_SAMPLES / 2.0) gap -= TRACK_SAMPLES;
      if (gap < -TRACK_SAMPLES / 2.0) gap += TRACK_SAMPLES;
      return gap;
    }

    void refreshPlacement() { placeAt(trackPosition, lane, hopHeight); }

    void placeAt(float position, float laneHere, float hopHere) {
      int   from = (int) position % TRACK_SAMPLES, until = (from + 1) % TRACK_SAMPLES;
      float between = position - (int) position;
      float sideways = laneHere * USABLE_LANE_WIDTH;
      float sideX = lerp(rightX[from], rightX[until], between), sideZ = lerp(rightZ[from], rightZ[until], between);
      x = lerp(trackX[from], trackX[until], between) + sideX * sideways;
      z = lerp(trackZ[from], trackZ[until], between) + sideZ * sideways;
      y = lerp(trackY[from], trackY[until], between) - rampLiftAt(position) - hopHere;
      headingX = lerp(forwardX[from], forwardX[until], between);
      headingY = lerp(forwardY[from], forwardY[until], between);
      headingZ = lerp(forwardZ[from], forwardZ[until], between);
    }

    // Moves the drawing origin to this kart: +Z is forward, -Y is up.
    void moveToKart(PGraphics world) {
      world.translate(x, y, z);
      // Face along the road; in a powerslide the nose points into the corner.
      world.rotateY(atan2(headingX, headingZ) + driftDirection * driftAmount * slipAngle
                    + (trick == TRICK_SPIN ? trickAngle() : 0));
      // Nose up on climbs, and up-then-down through a jump.
      float airPitch = airborne ? constrain(hopSpeed * AIR_PITCH_PER_SPEED, -MAX_AIR_PITCH, MAX_AIR_PITCH) : 0;
      world.rotateX(asin(constrain(-headingY, -1, 1)) + airPitch + (trick == TRICK_FLIP ? trickAngle() : 0));
      world.rotateZ(lean + joltRoll + (trick == TRICK_BARREL_ROLL ? trickAngle() : 0));
      // Touchdown: briefly flatter and wider.
      world.scale(1 + landingSquash * LANDING_SQUASH * 0.5, 1 - landingSquash * LANDING_SQUASH, 1);
    }

    void draw(PGraphics world) {
      world.pushMatrix();
      moveToKart(world);
      world.noStroke();

      float rideHeight = WHEEL_SIZE * 0.5;
      // Chassis + nose + engine cover.
      world.fill(colour);
      world.pushMatrix();
      world.translate(0, -rideHeight - KART_BODY_HEIGHT * 0.5, 0);
      world.box(KART_WIDTH, KART_BODY_HEIGHT, KART_LENGTH);
      world.translate(0, 0, KART_LENGTH * 0.5);
      world.box(KART_WIDTH * 0.55, KART_BODY_HEIGHT * 0.7, KART_LENGTH * 0.3);
      world.popMatrix();

      // Rear wing.
      world.fill(red(colour) * 0.6, green(colour) * 0.6, blue(colour) * 0.6);
      world.pushMatrix();
      world.translate(0, -rideHeight - KART_BODY_HEIGHT * 2.1, -KART_LENGTH * 0.45);
      world.box(KART_WIDTH * 1.15, 3, 12);
      world.popMatrix();

      // Driver: body + helmet.
      world.fill(235);
      world.pushMatrix();
      world.translate(0, -rideHeight - KART_BODY_HEIGHT * 1.5, -KART_LENGTH * 0.1);
      world.box(KART_WIDTH * 0.45, KART_BODY_HEIGHT, KART_LENGTH * 0.25);
      world.translate(0, -KART_BODY_HEIGHT * 0.95, 0);
      world.fill(colour);
      world.sphereDetail(8);
      world.sphere(KART_BODY_HEIGHT * 0.62);
      world.popMatrix();

      // Wheels.
      world.fill(22);
      for (int side = -1; side <= 1; side += 2) {
        for (int axle = -1; axle <= 1; axle += 2) {
          world.pushMatrix();
          world.translate(side * KART_WIDTH * 0.58, -rideHeight, axle * KART_LENGTH * 0.36);
          // Front wheels steer against the slide, the classic opposite-lock look.
          if (axle > 0) world.rotateY(-driftDirection * driftAmount * slipAngle * FRONT_WHEEL_COUNTER_STEER);
          world.rotateX(wheelTurn);
          world.box(WHEEL_SIZE * 0.6, WHEEL_SIZE, WHEEL_SIZE);
          world.popMatrix();
        }
      }

      world.popMatrix();
    }

    // Twin exhaust flames. Each is three nested teardrops - a wide red-orange
    // outer flame, a yellow middle and a short blue-white core - that lick
    // sideways and change length every frame. A small flame always burns;
    // boosting stretches it to well over a kart length.
    void drawFlames(PGraphics world) {
      float rideHeight = WHEEL_SIZE * 0.5;
      float flicker = 0.75 + noise(raceSeconds * FLAME_FLICKER_SPEED, index * 10) * 0.5;
      float length = KART_LENGTH * (FLAME_IDLE_LENGTH + boostLevel * FLAME_BOOST_LENGTH) * flicker;
      float width  = FLAME_RADIUS * (0.6 + boostLevel * 0.6);
      world.pushMatrix();
      moveToKart(world);
      world.noStroke();
      for (int side = -1; side <= 1; side += 2) {
        world.pushMatrix();
        world.translate(side * KART_WIDTH * 0.25, -rideHeight - KART_BODY_HEIGHT * 0.5, -KART_LENGTH * 0.5);
        float seed = index * 10 + side;
        drawFlameLayer(world, length,        width,        255,  70,  20, 150, seed);
        drawFlameLayer(world, length * 0.72, width * 0.62, 255, 190,  50, 190, seed + 3);
        drawFlameLayer(world, length * 0.40, width * 0.32, 170, 220, 255, 230, seed + 6);
        world.popMatrix();
      }
      world.popMatrix();
    }

    // One teardrop of flame pointing backwards (-Z) from the exhaust. It is
    // fat just behind the nozzle, tapers to a point, fades toward the tip,
    // and its centre line wanders more the further back it goes.
    void drawFlameLayer(PGraphics world, float length, float radius,
                        float red, float green, float blue, float alpha, float seed) {
      for (int ring = 0; ring < FLAME_RINGS; ring++) {
        world.beginShape(QUAD_STRIP);
        for (int side = 0; side <= FLAME_SIDES; side++) {
          float around = TWO_PI * side / FLAME_SIDES;
          for (int end = 0; end < 2; end++) {
            float along = (ring + end) / (float) FLAME_RINGS;            // 0 at the nozzle, 1 at the tip
            float thickness = radius * sin(PI * (0.18 + 0.82 * along));  // bulge, then taper to nothing
            float wander = radius * 1.6 * along;
            float offsetX = (noise(raceSeconds * FLAME_FLICKER_SPEED, along * 3, seed) - 0.5) * wander;
            float offsetY = (noise(raceSeconds * FLAME_FLICKER_SPEED, along * 3, seed + 50) - 0.5) * wander;
            world.fill(red, green, blue, alpha * (1 - along * 0.85));
            world.vertex(offsetX + cos(around) * thickness, offsetY + sin(around) * thickness, -length * along);
          }
        }
        world.endShape();
      }
    }

    // Light ribbon behind the kart: faint normally, bright while boosting.
    void drawTrail(PGraphics world) {
      float strength = 0.15 + boostLevel * 0.85;
      float halfWidth = KART_WIDTH * 0.35;
      world.noStroke();
      world.beginShape(QUAD_STRIP);
      for (int age = 0; age < TRAIL_POINTS; age++) {
        float[] point = trail[(trailHead - age + TRAIL_POINTS) % TRAIL_POINTS];
        float fade = 1 - age / (float) (TRAIL_POINTS - 1);
        world.fill(red(colour), green(colour), blue(colour), 220 * fade * strength);
        world.vertex(point[0] - headingZ * halfWidth, point[1], point[2] + headingX * halfWidth);
        world.vertex(point[0] + headingZ * halfWidth, point[1], point[2] - headingX * halfWidth);
      }
      world.endShape();
    }
  }
}
