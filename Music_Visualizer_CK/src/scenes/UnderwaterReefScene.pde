/**
 * UnderwaterReefScene - a living rocky reef, drawn entirely from formulas.
 *
 * This file is the engine. NZReefScene and CanadaReefScene (bottom of this
 * file) only choose the cast: which fish, which seabed creatures, which
 * colours. To add another country, copy one of them and change the cast.
 *
 * Layers, back to front: water colour, light shafts, a far seabed with far
 * kelp, the near seabed with kelp, seabed creatures, fish and jellyfish,
 * nearest kelp, and drifting plankton.
 *
 * THE WATER (two shaders in data/shaders/):
 *   reef_water.glsl  the open water: colour fading with depth (red first),
 *                    the rippling surface seen from below, and god rays
 *   reef_post.glsl   runs over the finished picture: moving caustic light
 *                    lines and a slight refraction wobble
 *   If either shader fails to load, the old flat gradient and shafts are used.
 *
 * DEPTH (parallax): the camera drifts slowly side to side and bobs. Far layers
 * move less than near ones, the way a real scene shifts when you move your
 * head. That difference is what makes the picture read as 3D.
 *
 * FISH BEHAVIOUR (the "boids" idea, three tiny rules per fish):
 *   separation  steer away from a neighbour that is too close
 *   alignment   steer toward the average direction of the school
 *   cohesion    steer toward the middle of the school
 * plus: flee from predators, stay in a preferred depth, wander a little.
 * Every rule just adds to the fish's acceleration; the school emerges.
 *
 * THE MUSIC:
 *   bass  schools pull tighter (bait ball) and swim with bigger strokes
 *   mid   the kelp sways more
 *   high  the plankton sparkles
 *   beat  a burst of swimming speed and a jelly squeeze
 *
 * Keys: f = startle (predators lunge, schools scatter), e = show names,
 *       b = fishing lure on or off, v = camera: orbit, snorkel, side or macro view,
 *       t = dive into the portal (3D views; see ReefPortal).
 *       (Controller: A, Y, X, and B for the camera; right stick turns it.)
 *
 * THE LURE: a fishing lure swoops along a Bezier curve, one swoop per beat.
 * Species that like it (lureInterest) follow and circle it; too close and
 * they dart away. Each species also listens to its own band of the music:
 * deep animals to the bass, small quick fish to the highs.
 *
 * DROPS (from the DropPredictor scan): a build-up, then the drop, then a settle.
 *   build-up  schools ball up, predators circle, light dims
 *   the drop  predators lunge, schools burst apart, kelp whips, light blazes softly
 */

// What kind of seabed creature (used by ReefCritter).
// Which part of the music a species responds to.
final int BAND_BASS = 0, BAND_MID = 1, BAND_HIGH = 2;
final int CRITTER_STAR = 0, CRITTER_URCHIN = 1, CRITTER_ANEMONE = 2, CRITTER_SHELL = 3;
// Each species' own move on the beat (FishGroup.dance):
//   DART   small schooling fish: a quick burst forward and a roll that flashes their silver sides
//   BOB    up on one beat, down on the next, in time
//   LUNGE  predators: a big surge forward, but only on heavy bass hits
//   HOP    bottom fish: sit, then hop up off the bottom on a bass hit
//   ARC    dolphins: a long rise on one beat, a dive on the next (porpoising)
final int DANCE_NONE = 0, DANCE_DART = 1, DANCE_BOB = 2, DANCE_LUNGE = 3, DANCE_HOP = 4, DANCE_ARC = 5;

class FishGroup {
  String name;
  FishLook look;
  int count;
  float size;            // body length in world units (the world is 1000 units tall)
  float cruiseSpeed;     // world units per second
  float yLow, yHigh;     // preferred depth band, 0 = surface, 1000 = bottom of the screen
  boolean schooling, predator;
  float fleeRadius = 340;
  int   band = BAND_MID;        // the frequencies this species reacts to
  float lureInterest = 0.5;     // 0 = ignores a fishing lure, 1 = cannot resist it
  float turnX = 0, turnY = 0, turnZ = 0;   // the school's shared turn, chosen afresh on each beat
  int dance = DANCE_NONE;
  FishGroup(String name, FishLook look, int count, float size, float cruiseSpeed,
            float yLow, float yHigh, boolean schooling, boolean predator) {
    this.name = name; this.look = look; this.count = count; this.size = size;
    this.cruiseSpeed = cruiseSpeed; this.yLow = yLow; this.yHigh = yHigh;
    this.schooling = schooling; this.predator = predator;
  }
}

class ReefFish {
  FishGroup group;
  float x, y, z, vx, vy, vz, phase, pitch, seed, alarm;
  float pace, wanderRate;  // individual cruise multiplier and steering rhythm (radians/sec)
  float roll, burst;   // dance moves: sideways roll (radians) and extra speed allowed (0..1), both fading
  float depth;    // z as a share of the world's depth: 0 = far back, 1 = front (for the side view)
}

class ReefPlant {
  boolean isStrap;                                   // false = giant kelp with blades, true = strap kelp clump
  float xFraction, depth, height, phaseOffset;     // depth: 0 = far away, 1 = in your face
}

class ReefCritter {
  int kind;
  float xFraction, zFraction, size, seed;
  int colourA, colourB, colourC;
}

class ReefJelly {
  float xFraction, zFraction, homeY, y, size, phase, driftSpeed;
  float lift, liftSpeed;   // the push upward from each pulse on the beat (a spring pulls it back)
  // Each jelly's own character, so they never move in step:
  float pulseRate;         // its resting pulse speed
  float thrust;            // how hard it pushes on a beat
  float homeZ, roamRate, roamSeed;   // it wanders toward and away from the viewer at its own pace
  float pulseIn = -1;      // seconds until it answers the last beat (-1 = nothing pending)
  float kick = 0;          // a burst of faster pulsing after it answers, fading
  float squeeze = 0;       // its bell's squeeze, eased toward the kick (no snapping)
}

class UnderwaterReefScene implements IScene {
  MathSprites sprites = new MathSprites();

  // The world is always 1000 units tall; its width follows the screen shape.
  // It is also WORLD_DEPTH deep (z, 0 = back, WORLD_DEPTH = front): the fish
  // swim in all three directions. The side view squashes z into size and fog;
  // the orbit and snorkel views (Reef3DView) show it for real.
  final float WORLD_HEIGHT = 1000;
  final float WORLD_DEPTH = 1400;
  final float WORLD_WIDTH_3D = WORLD_HEIGHT * 16.0 / 9.0;   // the 3D views' fixed world width (a 16:9 screen's)
  final float DEPTH_EDGE_MARGIN = 120;             // like EDGE_MARGIN, front and back
  final float WANDER_DEPTH_STRENGTH = 16;          // wander nudges toward and away from the viewer
  final float BEAT_TURN_RISE = 0.3;                // how much a beat turn tilts up or down
  final float PHASE_PER_SECOND = 1.0;
  final float MAX_FRAME_SECONDS = 0.05;
  final int PLANKTON_COUNT = 140;

  // ---- tuning numbers, all in one place --------------------------------------------
  // Sizes and distances are in world units (the world is 1000 units tall).

  // How the music is smoothed (0..1 per frame; smaller = slower, calmer).
  final float BASS_SMOOTHING = 0.08, MID_SMOOTHING = 0.08, HIGH_SMOOTHING = 0.10;
  final float BEAT_FADE_PER_FRAME = 0.90;          // the beat pulse shrinks to 90% each frame
  final float STARTLE_FADE_PER_SECOND = 0.7;       // a startle lasts about 1.4 seconds

  // Schooling rules.
  final float NEIGHBOUR_RANGE = 300;               // fish further apart than this ignore each other
  final float PERSONAL_SPACE_SCHOOLMATE = 1.0;     // as a multiple of body length
  final float PERSONAL_SPACE_OTHER_SPECIES = 1.6;
  final float SEPARATION_STRENGTH = 260;           // how hard fish push apart when too close
  final float COHESION_STRENGTH = 38;              // pull toward the school's middle
  final float BASS_COHESION_BOOST = 2.2;           // extra pull at full bass (bait ball)
  final float ALIGNMENT_STRENGTH = 1.6;            // how quickly a fish matches its school's direction

  // Predators and prey.
  final float FLEE_STRENGTH = 520;
  final float STARTLE_FLEE_RANGE_BOOST = 0.8;      // predators scare from 80% further away when startled
  final float PREDATOR_SIZE_ADVANTAGE = 1.4;       // a fish only fears something this much longer than itself
  final float PREY_MAX_SIZE_RATIO = 0.7;           // a predator only chases fish this fraction of its size
  final float CHASE_STRENGTH = 34;
  final float STARTLE_CHASE_BOOST = 60;

  // Wandering, depth and edges.
  final float WANDER_SIDEWAYS_STRENGTH = 18, WANDER_VERTICAL_STRENGTH = 10;
  final float WANDER_TURN_RATE = 0.35;             // radians per second the wander direction drifts
  final float WANDER_VERTICAL_SLOWDOWN = 0.8;
  final float DEPTH_BAND_SPRING = 1.6;             // pull back toward the preferred depth band
  final float EDGE_MARGIN = 90;
  final float EDGE_SPRING = 2.5;

  // Speed.
  final float SLOWEST_SPEED_FRACTION = 0.45;       // fish never go slower than this share of cruising speed
  final float BEAT_SPEED_BOOST = 0.5, ALARM_SPEED_BOOST = 0.9, STARTLE_SPEED_BOOST = 0.6;
  final float ALARM_FADE_PER_SECOND = 1.5;
  final float MAX_PITCH_RADIANS = 0.6, PITCH_EASE = 0.1;
  final float TAIL_BEATS_BASE = 2.0, TAIL_BEATS_PER_SPEED = 0.045;   // tail beats per second

  // Drawing.
  final float KELP_SWAY_BASE = 0.10, KELP_SWAY_PER_MID = 0.12;
  final float FAR_PLANT_LIMIT = 0.45, MID_PLANT_LIMIT = 0.75;      // depth cut-offs between kelp layers
  final float NEAREST_PLANT_LIMIT = 1.01;
  final float STRAP_KELP_SHARE = 0.0;              // fraction of plants that are low strap-kelp clumps
  final float STRAP_KELP_HEIGHT_SHARE = 0.65;      // strap clumps grow this fraction of the giant kelp height
  final float KELP_SIZE_FARTHEST = 0.55, KELP_SIZE_RANGE = 0.7;
  final float KELP_CLARITY_FARTHEST = 0.25;        // how much of its true colour far kelp keeps
  final float PLANKTON_SPEED_BASE = 6, PLANKTON_SPEED_PER_MID = 14, PLANKTON_BOB = 4;
  final float PLANKTON_SIZE = 2.4;
  final int   SHAFT_COUNT = 6;
  final float SHAFT_BASE_ALPHA = 16, SHAFT_ALPHA_WOBBLE = 10, SHAFT_ALPHA_PER_HIGH = 14;
  final int   WATER_BANDS = 28;
  final float SEABED_NEAR_BASE = 880, SEABED_FAR_BASE = 770;
  final float NAME_TEXT_SIZE = 26;
  final float JELLY_PULSE_RATE = 2.2;               // pulses per second, in radians
  final float JELLY_DRIFT_MIN = 0.004, JELLY_DRIFT_MAX = 0.010;   // screen widths per second
  final float JELLY_WRAP_MARGIN = 0.10;
  final float JELLY_BOB_HEIGHT = 18;                // how far each pulse lifts the jelly
  final float JELLY_SLOW_ROAM = 40, JELLY_ROAM_RATE = 0.2;   // slow up and down wandering

  // Dances on the beat (world units per second added to the swim, radians of roll).
  final float DART_BURST = 140, DART_ROLL = 0.9;
  final float BOB_KICK = 70;
  final float LUNGE_BURST = 230, LUNGE_BASS = 0.45;
  final float HOP_KICK = 130, HOP_FORWARD = 40, HOP_BASS = 0.35;
  final float ARC_RISE = 160, ARC_DIVE = 100, ARC_FORWARD = 60;
  final float DANCE_SPEED_ROOM = 1.2;              // a dance burst may go this much past normal top speed
  final float DANCE_FADE_PER_SECOND = 4.0;         // roll and burst die away in about a quarter second
  // Jellyfish: each pulse on the beat (big ones every second beat) lifts them; a spring settles them back.
  final float JELLY_THRUST = 140, JELLY_SPRING = 6, JELLY_DAMPING = 3;
  final float JELLY_THRUST_SPREAD = 0.4;           // each jelly pushes 60%..140% as hard
  final float JELLY_PULSE_SPREAD = 0.25;           // and pulses 75%..125% as fast
  final float JELLY_ANSWER_CHANCE = 0.75;          // share of beats a jelly answers at all
  final float JELLY_ANSWER_DELAY = 0.35;           // seconds: answers come up to this late
  final float JELLY_KICK_FADE = 3.0;               // per second
  final float JELLY_SQUEEZE_EASE = 10.0;           // per second
  final float JELLY_LEFTWARD_SHARE = 0.4;          // this share of jellies drift the other way
  final float JELLY_DEPTH_ROAM = 0.12;             // share of the depth they wander toward / away
  final float JELLY_DEPTH_ROAM_RATE = 0.05;        // radians per second (each jelly 50%..150% of this)
  final int   BEATS_REMEMBERED = 8;                // the 3D plants feel this many recent beats (reef_world_vert.glsl)
  final float BIG_JELLY_SIZE = 140;
  // Kelp rocks one way on a beat and back the other on the next.
  final float KELP_BEAT_LEAN = 0.10, KELP_BASS_LEAN = 0.12;   // share of plant height at the top
  final float KELP_LEAN_EASE = 0.06;               // how quickly it swings over (per frame)
  final float BLADE_FLUTTER_PER_HIGH = 1.5;
  // Starfish turn a small step on each beat, as if walking in time.
  final float STAR_STEP = 0.12, STAR_STEP_EASE = 0.15;

  // The beat as a conductor.
  final float BEAT_TURN_STRENGTH = 90;             // shared push when a school changes heading on a beat
  final float BEAT_JELLY_RATE = 6.0;               // extra jelly pulse speed on a beat
  final float BEAT_KELP_WHIP = 2.2;                // extra kelp wave speed on a beat
  final float BEAT_SWAY_BOOST = 0.05;              // extra kelp lean on a beat
  final float BEAT_TURN_WOBBLE = 0.6;              // how far from straight sideways a school's new heading can be (radians)

  // Species and frequency bands.
  final float BAND_SPEED_BOOST = 0.45;             // a species swims this much faster at full volume in its band
  final float BAND_SWELL = 0.10;                   // and grows this much
  final float BAND_EFFORT = 0.5;                   // and beats its tail this much harder
  final float CRITTER_BASS_SWELL = 0.08;           // seabed animals pulse with the bass

  // The fishing lure.
  final float LURE_AGGRO_RANGE = 420;              // fish this close take interest
  final float LURE_PULL = 120;                     // how hard interested fish swim toward it
  final float LURE_CIRCLE_STRENGTH = 60;           // sideways push so fish circle it, not pile on
  final float LURE_NIBBLE_RADIUS = 60;             // plus half the fish's length: closer than this they dart away
  final float LURE_NIBBLE_PUSH = 400;
  final float LURE_STARTLE_LIMIT = 0.4;            // a startled reef ignores the lure
  // The lure hangs from a boat drifting slowly on the surface. Each beat it is
  // given a new spot to swim to (near the boat) and a small upward tug, and it
  // gets there on a spring, so it never jumps or changes direction instantly:
  //     acceleration = LURE_SPRING * (target - position) - LURE_DAMPING * velocity
  final float LURE_REACH = 320;                    // new spots are at most this far from the boat, sideways
  final float LURE_SPRING = 1.6;                   // how hard it is pulled toward its spot
  final float LURE_DAMPING = 2.2;                  // how quickly its swinging settles (higher = calmer)
  final float LURE_MAX_SPEED = 220;                // world units per second, never faster
  final float LURE_TUG = 50;                       // upward flick on each beat (world units per second)
  final float LURE_IDLE_SEGMENT = 2.5;             // with no beat, pick a new spot after this long
  final float LURE_FACING_EASE = 3.0;              // per second: how quickly it turns to face where it swims
  final float LURE_LONGEST_STEP = 0.05;            // seconds: a long frame is split so the spring stays steady
  final float BOAT_DRIFT_SPEED = 0.025;            // the boat's wandering (cycles per second, roughly)
  final float BOAT_MARGIN = 0.2;                   // keep the boat this share of the reef in from its edges
  final float LURE_TOP_Y = 140, LURE_BOTTOM_Y = 640;
  final float LURE_SIDE_MARGIN = 0.12;             // keep the lure this share of the width from each edge
  final float LURE_SIZE = 46;
  final float LURE_LINE_WIDTH = 2, LURE_LINE_SAG = 18;
  final float LURE_LINE_SWAY_RATE = 0.6;           // the line's slow sway (radians per second)
  final float LURE_LINE_DRAG = 0.25;               // seconds: the line's middle trails behind a moving lure
  final float LURE_LINE_TOP_Y = -60;
  final float LURE_WIGGLE_RATE = 9;
  final float LURE_GLOW_FADE = 0.90;
  final float LURE_START_X = 0.5, LURE_START_Y = 300;
  final float BEAT_INTERVAL_EASE = 0.3;            // how quickly the lure's tempo follows the song
  final float MIN_BEAT_GAP = 0.25, MAX_BEAT_GAP = 2.0;   // seconds between beats we believe

  // Drops: build-up, event, settle.
  final float DROP_BUILD_SECONDS = 8;              // how early the build-up starts
  final float BUILD_COHESION_BOOST = 1.5;          // schools ball up as a drop nears
  final float BUILD_ORBIT_STRENGTH = 70;           // predators circle the school
  final float BUILD_SHAFT_DIM = 0.5;               // light shafts dim before the drop...
  final float DROP_SCATTER_SPEED = 260;            // ...then everything bursts apart
  final float DROP_AFTERGLOW_FADE = 0.5;           // per second
  final float DROP_SHAFT_BOOST = 40;               // ...and the shafts blaze softly
  final float DROP_KELP_WHIP = 5;
  final float DROP_KICK_FADE_PER_FRAME = 0.97;
  final float DROP_JUMP_IGNORE_MS = 1500;          // a bigger jump in song position is a seek, not a drop

  // The water shaders.
  final float RAY_BASE_STRENGTH = 1.0;             // god rays at rest
  final float RAY_DROP_BOOST = 2.5;                // extra god-ray light just after a drop
  final float WOBBLE_PIXELS = 2.0;                 // refraction sway at full knob

  // The drifting camera (world units and radians per second).
  final float CAMERA_DRIFT = 55, CAMERA_DRIFT_RATE = 0.045;
  final float CAMERA_BOB = 14, CAMERA_BOB_RATE = 0.07;
  // How much each layer follows the camera: far things barely move, near things move most.
  final float PARALLAX_FAR = 0.30, PARALLAX_SEABED = 0.70, PARALLAX_ANIMALS = 0.85, PARALLAX_NEAREST = 1.30;
  final float PARALLAX_PLANKTON_MIN = 0.4;         // plus each speck's own depth (0.3..1)
  final float FLOOR_DRAW_MARGIN = 140;             // draw the seabed this far past each edge so drift never shows a gap
  final float PLANKTON_FAR_LIMIT = 0.55, PLANKTON_MID_LIMIT = 0.8;   // depth cut-offs between speck sizes
  final float PLANKTON_NEAR_SIZE = 2.2;            // nearest specks this many times bigger, and fainter

  // Light on the animals and plants (see MathSprites "lighting").
  final float SUNLIGHT_FALLOFF = 1.2;              // sunlight at depth y = exp(-falloff * y / 1000)
  final float SUNLIGHT_BUILD_DIM = 0.35;           // the reef darkens a little as a drop nears
  final float SUNLIGHT_DROP_BOOST = 0.6;           // and flares after it
  final float PLANT_LIGHT_FAR = 0.55;              // far kelp gets this share of the light
  // Fish depth: nearer fish are bigger, clearer and shift more with the camera.
  final float FISH_FAR_SCALE = 0.78, FISH_NEAR_SCALE = 1.12;
  final float FISH_FAR_FOG = 0.38;                 // how much the farthest fish fade into the water
  final float FISH_DEPTH_PARALLAX = 0.45;          // extra camera shift between the farthest and nearest fish
  // Shadows on the seabed, under each fish.
  final float SHADOW_FADE_HEIGHT = 650;            // no shadow from fish higher than this above the floor
  final float SHADOW_ALPHA = 75;
  final float SHADOW_SPREAD = 0.0012;              // higher fish cast wider, softer shadows (per world unit)
  final float SHADOW_SLANT = 0.22;                 // the sun is up-left, so shadows fall a little to the right
  final float SHADOW_FLATNESS = 0.16;              // shadow height as a share of its width

  // Colours (0xAARRGGBB), set by each environment.
  String title = "Reef";
  int waterTop = 0xFF0E5A6E, waterBottom = 0xFF031B2B;
  int kelpStalk = 0xFF8C6A1E, kelpLeaf = 0xFFB98C2B;
  int floorColour = 0xFF1B2C2E, farFloorColour = 0xFF0C2A33, rockColour = 0xFF263A3C;
  int shaftColour = 0xFFBFEFFF;
  int jellyBell = 0x99D9E8FF, jellyGlow = 0xFFBFD8FF;
  // The grown reef in the 3D views (ReefGenerator) picks from these.
  int[] fanColours = { 0xFFE0602A, 0xFFC0304A, 0xFFE8A040 };
  int[] spongeColours = { 0xFFE0B040, 0xFFD06A3A, 0xFFB8A070 };

  ArrayList<FishGroup> groups = new ArrayList<FishGroup>();
  ArrayList<ReefFish> fish = new ArrayList<ReefFish>();
  ArrayList<ReefFish> drawOrder = new ArrayList<ReefFish>();   // the same fish, far to near (side view)
  java.util.Comparator<ReefFish> farToNear = new java.util.Comparator<ReefFish>() {
    public int compare(ReefFish a, ReefFish b) { return Float.compare(a.z, b.z); }
  };
  ArrayList<ReefPlant> plants = new ArrayList<ReefPlant>();
  ArrayList<ReefCritter> critters = new ArrayList<ReefCritter>();
  ArrayList<ReefJelly> jellies = new ArrayList<ReefJelly>();
  float[] rockFractions = new float[9];
  float[] planktonX = new float[PLANKTON_COUNT], planktonY = new float[PLANKTON_COUNT], planktonDepth = new float[PLANKTON_COUNT];

  boolean configured = false, spawned = false, showNames = false, lureOn = true;
  float worldWidth = 1778;
  float time = 0, kelpPhase = 0, smoothBass = 0, smoothMid = 0, smoothHigh = 0, beatKick = 0, startle = 0;
  int beatCount = 0;
  float kelpLeanTarget = 0, kelpLeanNow = 0, starTurnTarget = 0, starTurn = 0;
  float[] recentBeatTimes = { -100, -100, -100, -100, -100, -100, -100, -100 };   // newest first
  float[] recentBeatPush = new float[8];
  long lastNs = -1;

  // Drops.
  float dropBuild = 0, dropAfterglow = 0, dropKick = 0;
  int lastSongPositionMs = -1;

  // The lure rides a cubic Bezier curve: four points (start, two pulls, end).
  float lureX = 0, lureY = 0, lureZ = 0, lureWiggle = 0, lureGlow = 0;
  float lureVX = 0, lureVY = 0, lureVZ = 0;   // how fast it moves (the 3D views point it this way)
  boolean lureFacingRight = true, lureStarted = false;
  float lureTargetX, lureTargetY, lureTargetZ, lureSpeedX, lureSpeedY, lureSpeedZ;
  float boatX, boatZ, boatHeading, lastLureTarget = -10;
  float beatInterval = 0.5, lastBeatTime = -10;
  FishLook lureLook, orcaLook, dolphinLook, copperLook;

  SceneParam pSpeed = new SceneParam("speed", "Swim Speed", 0.3, 2.0, 1.0);
  SceneParam pSway  = new SceneParam("sway",  "Kelp Sway",  0.0, 2.0, 1.0);
  SceneParam pCaustics = new SceneParam("caustics", "Caustic Light", 0.0, 2.0, 1.0);
  SceneParam pWobble    = new SceneParam("wobble",   "Water Wobble",  0.0, 2.0, 1.0);
  SceneParam pDrift     = new SceneParam("drift",    "Camera Drift",  0.0, 2.0, 1.0);
  SceneParam[] params = { pSpeed, pSway, pCaustics, pWobble, pDrift };

  // How the reef is shown: a camera circling it, a snorkeller floating
  // through it (both drawn by Reef3DView), or the flat side view.
  final int VIEW_ORBIT = 0, VIEW_SNORKEL = 1, VIEW_SIDE = 2, VIEW_MACRO = 3;
  final String[] VIEW_NAMES = { "orbit", "snorkel", "side", "macro" };
  int view = VIEW_ORBIT;
  Reef3DView view3D;
  // In 3D the seabed carries its own caustics, so the screen-wide ones are lighter.
  final float CAUSTICS_ON_SCREEN_IN_3D = 0.12;   // low: the 3D reef lays its own caustics on the world (reef_world_frag.glsl); a strong screen net looks see-through

  PShader waterShader, postShader;
  ShaderCanvas waterCanvas = new ShaderCanvas();
  boolean shadersFailed = false;
  float cameraX = 0, cameraY = 0;

  // Subclasses fill in the cast here.
  void configure() {}

  // The reef's own random numbers. Same formula as Processing's random(), so
  // randomSeed(11) grows exactly the same reef, but no other code takes numbers
  // from it: the reef can be grown on the background thread (prepareOffThread)
  // while the startup screen keeps calling random() on the draw thread.
  final java.util.Random reefRandom = new java.util.Random();
  void randomSeed(long seed) { reefRandom.setSeed(seed); }
  float random(float high) {
    if (high == 0 || high != high) return 0;
    float value;
    do { value = reefRandom.nextFloat() * high; } while (value == high);
    return value;
  }
  float random(float low, float high) {
    if (low >= high) return low;
    float value;
    do { value = random(high - low) + low; } while (value == high);
    return value;
  }

  // Grown once; synchronized because the background thread may be doing it.
  synchronized void growOnce() {
    if (configured) return;
    randomSeed(11);
    configure();
    configured = true;
  }

  FishLook makeLureLook() { return new FishLook(0.20, 0.50, 0.60, 0.26, 0.22, 0xFFD80883, 0xFFFF93D9, 0xFF7418B7); }

  // Startup screen, background thread: grow the reef and build its 3D shapes
  // (all Java work), so warmUp() on the draw thread only compiles shaders and
  // uploads. The 3D views use a fixed world width, set here as drawScene would.
  void prepareOffThread() {
    if (backgroundShapeOwner == null) return;
    growOnce();
    synchronized (this) {
      if (lureLook == null) lureLook = makeLureLook();
      if (view3D == null) view3D = new Reef3DView(this);
      if (view != VIEW_SIDE) worldWidth = WORLD_WIDTH_3D;
    }
    view3D.buildAhead(backgroundShapeOwner);
  }

  void onEnter() {
    growOnce();
    lureLook = makeLureLook();
    sprites.lit = true;
    synchronized (this) { if (view3D == null) view3D = new Reef3DView(this); }
    view3D.portal.sceneEntered();
    lastNs = -1;
    loadWaterShaders();
  }

  void loadWaterShaders() {
    if (shadersFailed || (waterShader != null && postShader != null)) return;
    try {
      waterShader = loadShader("shaders/reef_water.glsl");
      postShader  = loadShader("shaders/reef_post.glsl");
      waterCanvas.restartClock();
    } catch (Exception e) {
      println("[Reef] water shaders failed, using flat water: " + e.getMessage());
      shadersFailed = true;
      waterShader = postShader = null;
    }
  }

  // Shaders want colours as three 0..1 numbers.
  void setShaderColour(PShader s, String name, int colour) {
    s.set(name, red(colour) / 255.0, green(colour) / 255.0, blue(colour) / 255.0);
  }
  // Build the 3D reef, upload it to the graphics card and compile every shader now
  // (about half a second per reef), instead of on the first frame of a live switch.
  final int WARM_UP_FRAMES = 2;

  boolean needsWarmUp() { return true; }

  void warmUp(PGraphics pg) {
    onEnter();
    for (int i = 0; i < WARM_UP_FRAMES; i++) {
      pg.beginDraw();
      drawScene(pg);
      pg.endDraw();
    }
    if (view3D != null) view3D.portal.warmUp(pg);
    onExit();
  }

  void onExit() {
    holdingForward = holdingBack = holdingLeft = holdingRight = false;
    dragging = false;
  }

  // ---- building the cast ---------------------------------------------------------

  void addForest(int count, float minHeight, float maxHeight) {
    for (int i = 0; i < count; i++) {
      ReefPlant p = new ReefPlant();
      p.xFraction = (i + random(0.2, 0.9)) / count;
      p.depth = random(1);
      p.height = random(minHeight, maxHeight);
      p.phaseOffset = random(TWO_PI);
      p.isStrap = random(1) < STRAP_KELP_SHARE;
      plants.add(p);
    }
  }

  void addCritter(int kind, float xFraction, float size, int a, int b, int c) {
    ReefCritter r = new ReefCritter();
    r.kind = kind; r.xFraction = xFraction; r.size = size; r.colourA = a; r.colourB = b; r.colourC = c;
    r.seed = random(TWO_PI);
    r.zFraction = hashFraction(r.seed * 91.7);   // from the seed, so adding depth leaves the side view unchanged
    critters.add(r);
  }

  void addJelly(float xFraction, float y, float size) {
    ReefJelly j = new ReefJelly();
    j.xFraction = xFraction; j.homeY = y; j.y = y; j.size = size; j.phase = random(TWO_PI);
    j.driftSpeed = random(JELLY_DRIFT_MIN, JELLY_DRIFT_MAX) * (random(1) < JELLY_LEFTWARD_SHARE ? -1 : 1);
    j.zFraction = 0.15 + 0.7 * hashFraction(j.phase * 53.1);
    j.homeZ = j.zFraction;
    j.pulseRate = JELLY_PULSE_RATE * random(1 - JELLY_PULSE_SPREAD, 1 + JELLY_PULSE_SPREAD);
    j.thrust = JELLY_THRUST * random(1 - JELLY_THRUST_SPREAD, 1 + JELLY_THRUST_SPREAD);
    j.roamRate = JELLY_DEPTH_ROAM_RATE * random(0.5, 1.5);
    j.roamSeed = random(TWO_PI);
    jellies.add(j);
  }

  void addRocks() {
    for (int i = 0; i < rockFractions.length; i++) rockFractions[i] = (i + random(0.2, 0.8)) / rockFractions.length;
    for (int i = 0; i < PLANKTON_COUNT; i++) {
      planktonX[i] = random(1) * 1800;
      planktonY[i] = random(WORLD_HEIGHT);
      planktonDepth[i] = random(0.3, 1.0);
    }
  }

  // A steady 0..1 number from any input: same input, same answer. Used to
  // give things a depth without calling random(), which would reshuffle the
  // rest of the cast.
  float hashFraction(float n) {
    float v = sin(n) * 43758.5453;
    return v - floor(v);
  }

  FishGroup addGroup(String name, FishLook look, int count, float size, float speed,
                     float yLow, float yHigh, boolean schooling, boolean predator, int band, float lureInterest) {
    FishGroup g = new FishGroup(name, look, count, size, speed, yLow, yHigh, schooling, predator);
    g.band = band;
    g.lureInterest = lureInterest;
    groups.add(g);
    return g;
  }

  // Fish need the screen width to be placed, so this runs on the first frame.
  void spawnFish() {
    fish.clear();
    for (FishGroup g : groups) {
      float centreX = random(0.2, 0.8) * worldWidth;
      float centreY = random(g.yLow, g.yHigh);
      float centreZ = WORLD_DEPTH * (0.3 + 0.4 * hashFraction(centreX));
      for (int i = 0; i < g.count; i++) {
        ReefFish f = new ReefFish();
        f.group = g;
        float spread = g.schooling ? g.size * 2.2 : worldWidth * 0.3;
        f.x = constrain(centreX + random(-spread, spread), 90, worldWidth - 90);
        f.y = constrain(centreY + random(-spread * 0.5, spread * 0.5), g.yLow, g.yHigh);
        f.z = constrain(centreZ + spread * (hashFraction(i * 7.3 + centreX) * 2 - 1), DEPTH_EDGE_MARGIN, WORLD_DEPTH - DEPTH_EDGE_MARGIN);
        float heading = random(TWO_PI);
        f.vx = cos(heading) * g.cruiseSpeed * 0.7;
        f.vy = sin(heading) * g.cruiseSpeed * 0.2;
        f.vz = sin(heading * 1.7) * g.cruiseSpeed * 0.5;
        f.phase = random(TWO_PI);
        f.seed = random(TWO_PI);
        // Use the existing seed so the rest of the reef spawns as before.
        f.pace = 1.0 + 0.16 * sin(f.seed);
        f.wanderRate = WANDER_TURN_RATE * (1.0 + 0.4 * cos(f.seed * 3));
        f.depth = f.z / WORLD_DEPTH;
        fish.add(f);
      }
    }
    drawOrder.clear();
    drawOrder.addAll(fish);
    spawned = true;
  }

  // ---- the seabed ----------------------------------------------------------------

  // Height of the near seabed at world position x: a few sine waves of
  // different size added together make a believable rocky bump line.
  float floorY(float x) {
    return SEABED_NEAR_BASE + 26 * sin(x * 0.006 + 1.3) + 15 * sin(x * 0.017 + 4.0) + 7 * sin(x * 0.041);
  }
  float farFloorY(float x) {
    return SEABED_FAR_BASE + 22 * sin(x * 0.004 + 0.4) + 10 * sin(x * 0.013 + 2.0);
  }

  // ---- the frame -------------------------------------------------------------------

  // The reef draws on every screen refresh (144 Hz on a 144 Hz display), so
  // everything moves by elapsed time. The tuning numbers below were written as
  // "per frame at 60 fps"; these convert them for a frame of any length:
  //   ease:  lerp(x, target, k) per 60 fps frame  ->  1 - (1 - k)^(seconds * 60)
  //   fade:  x *= f per 60 fps frame              ->  f^(seconds * 60)
  final float TUNED_AT_FPS = 60;
  float frameSeconds = 0;
  float ease(float perFrameAt60) { return 1 - pow(1 - perFrameAt60, frameSeconds * TUNED_AT_FPS); }
  float fade(float perFrameAt60) { return pow(perFrameAt60, frameSeconds * TUNED_AT_FPS); }

  // A beat stays "on" for a whole 60 Hz logic tick, which can span two or three
  // of our frames: act on it once.
  int lastBeatTick = -1;
  boolean beatThisTick() {
    if (!analyzer.isBeat || config.logicalFrameCount == lastBeatTick) return false;
    lastBeatTick = config.logicalFrameCount;
    return true;
  }
  boolean beatNow = false;

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    // nanoTime, not millis(): at 144 Hz a frame is 6.9 ms, and whole milliseconds
    // would flip between 6 and 7, making every movement stutter by +-14%.
    long now = frameNanos();  // real nanoTime, or pretend time in the speed test
    float dt = lastNs < 0 ? 0 : min((now - lastNs) / 1e9f, MAX_FRAME_SECONDS);
    lastNs = now;
    time += dt;
    frameSeconds = dt;
    beatNow = beatThisTick();
    smoothBass = lerp(smoothBass, analyzer.bass, ease(BASS_SMOOTHING));
    smoothMid  = lerp(smoothMid,  analyzer.mid,  ease(MID_SMOOTHING));
    smoothHigh = lerp(smoothHigh, analyzer.high, ease(HIGH_SMOOTHING));
    beatKick *= fade(BEAT_FADE_PER_FRAME);
    if (beatNow) beatKick = 1.0;
    startle = max(0, startle - dt * STARTLE_FADE_PER_SECOND);
    if (beatNow) conductBeat();
    updateDrops(dt);
    dropKick *= fade(DROP_KICK_FADE_PER_FRAME);
    kelpPhase += dt * PHASE_PER_SECOND * (0.8 + 0.8 * smoothMid + BEAT_KELP_WHIP * beatKick + DROP_KELP_WHIP * dropKick);

    kelpLeanNow = lerp(kelpLeanNow, kelpLeanTarget, ease(KELP_LEAN_EASE));
    starTurn = lerp(starTurn, starTurnTarget, ease(STAR_STEP_EASE));
    sprites.beat = beatKick;
    sprites.kelpLeanAmount = kelpLeanNow * pSway.value;
    sprites.bladeFlutter = 1.0 + BLADE_FLUTTER_PER_HIGH * smoothHigh;

    // The side view stretches the world to the screen's shape. The 3D views use one
    // fixed shape instead: the reef's layout is grown from the world's width, so if
    // it followed the screen, every window resize (startup, F11) would grow and
    // upload a whole new reef (about half a second each) and change how it looks.
    float scaleToScreen = pg.height / WORLD_HEIGHT;
    worldWidth = (view == VIEW_SIDE) ? pg.width / scaleToScreen : WORLD_WIDTH_3D;
    if (!spawned) spawnFish();

    updateFish(dt);
    updateJellies(dt);
    updatePlankton(dt);
    updateLure(dt);
    cameraX = CAMERA_DRIFT * pDrift.value * sin(time * CAMERA_DRIFT_RATE);
    cameraY = CAMERA_BOB * pDrift.value * sin(time * CAMERA_BOB_RATE + 1.0);

    if (waterShader == null && !shadersFailed) loadWaterShaders();
    if (view != VIEW_SIDE) {
      if (view3D == null) view3D = new Reef3DView(this);
      if (!view3D.portal.busy()) {
        view3D.swim(dt, (holdingForward ? 1 : 0) - (holdingBack ? 1 : 0), (holdingRight ? 1 : 0) - (holdingLeft ? 1 : 0));
      }
      view3D.draw(pg, dt, view);
      return;
    }
    boolean shaded = !shadersFailed;
    if (shaded) shaded = drawShaderWater(pg);
    if (!shaded) drawWater(pg);

    pg.pushMatrix();
    pg.scale(scaleToScreen);
    if (!shaded) drawShafts(pg);
    enterLayer(pg, PARALLAX_FAR);
    drawFarFloor(pg);
    drawPlants(pg, 0.0, FAR_PLANT_LIMIT);
    pg.popMatrix();
    enterLayer(pg, PARALLAX_SEABED);
    drawNearFloor(pg);
    drawPlants(pg, FAR_PLANT_LIMIT, MID_PLANT_LIMIT);
    drawCritters(pg);
    drawFishShadows(pg);
    pg.popMatrix();
    enterLayer(pg, PARALLAX_ANIMALS);
    drawFishAndJellies(pg);
    pg.popMatrix();
    enterLayer(pg, PARALLAX_NEAREST);
    drawPlants(pg, MID_PLANT_LIMIT, NEAREST_PLANT_LIMIT);
    pg.popMatrix();
    drawPlankton(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);

    if (shaded) applyWaterPost(pg);

    // Names go on after the water pass so the text stays crisp.
    if (showNames) {
      pg.pushMatrix();
      pg.scale(scaleToScreen);
      enterLayer(pg, PARALLAX_ANIMALS);
      drawNames(pg);
      pg.popMatrix();
      pg.popMatrix();
    }
  }

  // Shift the drawing by the camera, scaled by how near this layer is.
  // Pair every call with pg.popMatrix().
  void enterLayer(PGraphics pg, float parallax) {
    pg.pushMatrix();
    pg.translate(-cameraX * parallax, -cameraY * parallax);
  }

  // The camera drift in screen heights, which is what the shaders measure in.
  float cameraShiftForShader() {
    if (view != VIEW_SIDE && view3D != null) return view3D.shaderShift();
    return cameraX * PARALLAX_SEABED / WORLD_HEIGHT;
  }

  // How much sunlight reaches world depth y (1 at the surface, less below).
  float sunlightAt(float y) {
    float light = exp(-SUNLIGHT_FALLOFF * y / WORLD_HEIGHT);
    light *= (1.0 - SUNLIGHT_BUILD_DIM * dropBuild) * (1.0 + SUNLIGHT_DROP_BOOST * dropAfterglow);
    return constrain(light, 0, 1);
  }

  int waterColourAt(float y) {
    return lerpColor(waterTop, waterBottom, constrain(y / WORLD_HEIGHT, 0, 1));
  }

  float fishScale(ReefFish f) {
    return lerp(FISH_FAR_SCALE, FISH_NEAR_SCALE, f.depth);
  }

  // Soft dark ovals on the seabed under each fish: two layered ovals, a wide
  // faint one and a smaller darker one, so the edge looks soft.
  void drawFishShadows(PGraphics pg) {
    pg.noStroke();
    for (ReefFish f : fish) {
      float floorHere = floorY(f.x);
      float heightAboveFloor = floorHere - f.y;
      if (heightAboveFloor < 0 || heightAboveFloor > SHADOW_FADE_HEIGHT) continue;
      float strength = (1.0 - heightAboveFloor / SHADOW_FADE_HEIGHT) * sunlightAt(0);
      float width = f.group.size * fishScale(f) * (1.0 + heightAboveFloor * SHADOW_SPREAD);
      float x = f.x + heightAboveFloor * SHADOW_SLANT;
      pg.fill(0, SHADOW_ALPHA * 0.5 * strength);
      pg.ellipse(x, floorHere, width * 1.3, width * 1.3 * SHADOW_FLATNESS);
      pg.fill(0, SHADOW_ALPHA * strength);
      pg.ellipse(x, floorHere, width * 0.8, width * 0.8 * SHADOW_FLATNESS);
    }
  }

  float rayStrength() {
    return RAY_BASE_STRENGTH * (1.0 - BUILD_SHAFT_DIM * dropBuild) + RAY_DROP_BOOST * dropAfterglow;
  }

  // The open water, drawn by reef_water.glsl. Returns false if the shader broke.
  boolean drawShaderWater(PGraphics pg) {
    try {
      setShaderColour(waterShader, "u_waterTop", waterTop);
      setShaderColour(waterShader, "u_waterBottom", waterBottom);
      setShaderColour(waterShader, "u_lightColour", shaftColour);
      waterShader.set("u_rayStrength", rayStrength());
      waterShader.set("u_cameraShift", cameraShiftForShader());
      pg.resetShader();
      waterCanvas.draw(pg, waterShader, null);
      return true;
    } catch (RuntimeException e) {
      println("[Reef] water shader error, using flat water: " + e.getMessage());
      shadersFailed = true;
      pg.resetShader();
      return false;
    }
  }

  // Caustics and refraction wobble over the finished picture (reef_post.glsl).
  void applyWaterPost(PGraphics pg) {
    try {
      postShader.set("u_resolution", float(pg.pixelWidth), float(pg.pixelHeight));
      postShader.set("u_time", time);
      postShader.set("u_beat", beatKick);
      postShader.set("u_bass", smoothBass);
      setShaderColour(postShader, "u_lightColour", shaftColour);
      postShader.set("u_caustics", pCaustics.value * (view == VIEW_SIDE ? 1.0 : CAUSTICS_ON_SCREEN_IN_3D));
      postShader.set("u_wobble", WOBBLE_PIXELS * pWobble.value);
      postShader.set("u_cameraShift", cameraShiftForShader());
      pg.filter(postShader);
    } catch (RuntimeException e) {
      println("[Reef] water post shader error, skipping it: " + e.getMessage());
      shadersFailed = true;
    }
  }

  // ---- the beat, drops and the lure -------------------------------------------------

  // Each beat, every school picks one new shared heading (mostly sideways).
  // They all feel the same push, so the whole school turns together.
  void conductBeat() {
    beatCount++;
    boolean evenBeat = beatCount % 2 == 0;
    for (ReefFish f : fish) dance(f, evenBeat);
    for (ReefJelly j : jellies) {
      boolean big = j.size >= BIG_JELLY_SIZE;
      if ((!big || evenBeat) && random(1) < JELLY_ANSWER_CHANCE) j.pulseIn = random(JELLY_ANSWER_DELAY);
    }
    float rock = (evenBeat ? 1 : -1) * (KELP_BEAT_LEAN + KELP_BASS_LEAN * smoothBass);
    kelpLeanTarget = rock;
    // Remember this beat for the 3D plants, newest first.
    for (int i = BEATS_REMEMBERED - 1; i > 0; i--) {
      recentBeatTimes[i] = recentBeatTimes[i - 1];
      recentBeatPush[i] = recentBeatPush[i - 1];
    }
    recentBeatTimes[0] = time;
    recentBeatPush[0] = rock;
    starTurnTarget += STAR_STEP;
    danceSchools();
  }

  // One fish's move on this beat, by its species' dance.
  void dance(ReefFish f, boolean evenBeat) {
    float speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) + 0.001;
    float aheadX = f.vx / speed, aheadY = f.vy / speed, aheadZ = f.vz / speed;
    switch (f.group.dance) {
      case DANCE_DART:
        f.vx += aheadX * DART_BURST; f.vy += aheadY * DART_BURST; f.vz += aheadZ * DART_BURST;
        f.roll = (evenBeat ? 1 : -1) * DART_ROLL;
        f.burst = 1;
        break;
      case DANCE_BOB:
        f.vy += (evenBeat ? -1 : 1) * BOB_KICK;
        f.burst = 0.5;
        break;
      case DANCE_LUNGE:
        if (smoothBass < LUNGE_BASS) break;
        f.vx += aheadX * LUNGE_BURST; f.vz += aheadZ * LUNGE_BURST;
        f.burst = 1;
        break;
      case DANCE_HOP:
        if (smoothBass < HOP_BASS) break;
        f.vy -= HOP_KICK;
        f.vx += aheadX * HOP_FORWARD; f.vz += aheadZ * HOP_FORWARD;
        f.burst = 1;
        break;
      case DANCE_ARC:
        f.vy += evenBeat ? -ARC_RISE : ARC_DIVE;
        f.vx += aheadX * ARC_FORWARD; f.vz += aheadZ * ARC_FORWARD;
        f.burst = 0.7;
        break;
    }
  }

  void danceSchools() {
    for (FishGroup g : groups) {
      if (!g.schooling) continue;
      // Mostly sideways (as seen from the side), swinging toward or away from us by up to BEAT_TURN_WOBBLE.
      float heading = random(-BEAT_TURN_WOBBLE, BEAT_TURN_WOBBLE) + (random(1) < 0.5 ? 0 : PI);
      g.turnX = cos(heading);
      g.turnZ = sin(heading);
      g.turnY = random(-BEAT_TURN_RISE, BEAT_TURN_RISE);
    }
  }

  void updateDrops(float dt) {
    dropBuild = 0;
    if (dropPredictor != null && dropPredictor.isReady && audio.player != null) {
      int position = audio.player.position();
      dropBuild = dropPredictor.majorImminentDropFactor(position, DROP_BUILD_SECONDS);
      boolean normalPlayback = lastSongPositionMs >= 0 && position > lastSongPositionMs
                               && position - lastSongPositionMs < DROP_JUMP_IGNORE_MS;
      if (normalPlayback) {
        for (float dropTime : dropPredictor.majorDropTimes) {
          if (lastSongPositionMs < dropTime && dropTime <= position) triggerDrop();
        }
      }
      lastSongPositionMs = position;
    }
    dropAfterglow = max(0, dropAfterglow - dt * DROP_AFTERGLOW_FADE);
  }

  // The drop: predators lunge and the schools burst apart, jellies pulse,
  // the kelp whips and the light shafts blaze softly, then it all settles.
  void triggerDrop() {
    startle = 1.0;
    dropAfterglow = 1.0;
    dropKick = 1.0;
    for (ReefFish f : fish) {
      if (f.group.predator) continue;
      f.vx += random(-1, 1) * DROP_SCATTER_SPEED;
      f.vy += random(-1, 1) * DROP_SCATTER_SPEED * 0.5;
      f.vz += random(-1, 1) * DROP_SCATTER_SPEED;
    }
    for (ReefJelly j : jellies) j.pulseIn = random(JELLY_ANSWER_DELAY);   // every jelly answers a drop, each in its own time
  }

  float bezierPoint(float a, float b, float c, float d, float t) {
    float u = 1.0 - t;
    return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  }

  // The boat wanders over the middle of the reef along a slow, never-repeating loop
  // (two sine waves per axis at unrelated speeds), pointing the way it drifts.
  float crewPulse, crewDrive;
  void updateBoat(float dt) {
    float t = time * BOAT_DRIFT_SPEED * TWO_PI;
    float spanX = worldWidth * (0.5 - BOAT_MARGIN), spanZ = WORLD_DEPTH * (0.5 - BOAT_MARGIN);
    float x = worldWidth * 0.5 + spanX * (0.7 * sin(t) + 0.3 * sin(t * 2.3 + 1.0));
    float z = WORLD_DEPTH * 0.5 + spanZ * (0.7 * sin(t * 0.8 + 2.0) + 0.3 * sin(t * 1.9));
    // Steer along the analytic tangent, including at very small frame intervals.
    float dx = spanX * (.7*cos(t) + .69*cos(t*2.3 + 1));
    float dz = spanZ * (.56*cos(t*.8 + 2) + .57*cos(t*1.9));
    float turn = atan2(dz, dx) - boatHeading;
    boatHeading += constrain(atan2(sin(turn), cos(turn)), -dt*.65, dt*.65);
    boatX = x;
    boatZ = z;
  }

  // A fresh spot for the lure: somewhere below the boat, within reach of the line.
  void pickLureTarget(boolean tug) {
    lureTargetX = constrain(boatX + random(-1, 1) * LURE_REACH, LURE_SIDE_MARGIN * worldWidth, (1 - LURE_SIDE_MARGIN) * worldWidth);
    lureTargetZ = constrain(boatZ + random(-1, 1) * LURE_REACH, 0.1 * WORLD_DEPTH, 0.9 * WORLD_DEPTH);
    lureTargetY = random(LURE_TOP_Y, LURE_BOTTOM_Y);
    if (tug) lureSpeedY -= LURE_TUG;
    lastLureTarget = time;
  }

  void lureHalo(PGraphics pg, float x, float y) {
    float pulse = .18 + .82 * lureGlow;
    for (int ring = 10; ring > 0; ring--) {
      float radius = ring * .1;
      float diameter = LURE_SIZE * (.24 + radius * (1.12 + .42*pulse));
      pg.fill(255, 24 + 64*(1-radius), 162 + 60*(1-radius), 12*pulse*(1-radius*radius));
      pg.ellipse(x, y, diameter, diameter);
    }
  }

  void updateLure(float dt) {
    updateBoat(dt);
    // Two damped stages keep both the pose and its velocity continuous on a beat.
    crewDrive = lerp(crewDrive, beatKick, 1-exp(-18*dt));
    crewPulse = lerp(crewPulse, crewDrive, 1-exp(-13*dt));
    if (!lureStarted) {
      lureX = boatX;
      lureY = LURE_START_Y;
      lureZ = boatZ;
      lureStarted = true;
      pickLureTarget(false);
    }
    lureGlow *= fade(LURE_GLOW_FADE);
    if (beatNow) {
      float gap = time - lastBeatTime;
      if (gap > MIN_BEAT_GAP && gap < MAX_BEAT_GAP) beatInterval = lerp(beatInterval, gap, BEAT_INTERVAL_EASE);
      lastBeatTime = time;
      lureGlow = 1.0;
      pickLureTarget(true);                     // a new spot (and a little tug) per beat
    } else if (time - lastLureTarget > LURE_IDLE_SEGMENT) {
      pickLureTarget(false);                    // no beat: keep wandering anyway
    }

    // The spring, in short steps so a slow frame can't make it overshoot.
    float left = dt;
    while (left > 0) {
      float step = min(left, LURE_LONGEST_STEP);
      lureSpeedX += (LURE_SPRING * (lureTargetX - lureX) - LURE_DAMPING * lureSpeedX) * step;
      lureSpeedY += (LURE_SPRING * (lureTargetY - lureY) - LURE_DAMPING * lureSpeedY) * step;
      lureSpeedZ += (LURE_SPRING * (lureTargetZ - lureZ) - LURE_DAMPING * lureSpeedZ) * step;
      float speed = sqrt(lureSpeedX * lureSpeedX + lureSpeedY * lureSpeedY + lureSpeedZ * lureSpeedZ);
      if (speed > LURE_MAX_SPEED) {
        float slow = LURE_MAX_SPEED / speed;
        lureSpeedX *= slow; lureSpeedY *= slow; lureSpeedZ *= slow;
      }
      lureX += lureSpeedX * step;
      lureY += lureSpeedY * step;
      lureZ += lureSpeedZ * step;
      left -= step;
    }

    // Facing: turn gradually toward the way it is swimming (the 3D views point it along lureV*).
    float ease = 1.0 - exp(-dt * LURE_FACING_EASE);
    lureVX = lerp(lureVX, lureSpeedX, ease);
    lureVY = lerp(lureVY, lureSpeedY, ease);
    lureVZ = lerp(lureVZ, lureSpeedZ, ease);
    if (abs(lureVX) > 5) lureFacingRight = lureVX > 0;
    lureWiggle += dt * LURE_WIGGLE_RATE;
  }

  // ---- fish simulation -------------------------------------------------------------

  // Every rule works in 3D: distances and pushes have an x, y and z part.
  void updateFish(float dt) {
    if (dt <= 0) return;
    float speedScale = pSpeed.value * (1.0 + BEAT_SPEED_BOOST * beatKick);
    float tightness = smoothBass;

    for (ReefFish f : fish) {
      FishGroup g = f.group;
      float ax = 0, ay = 0, az = 0;
      int mates = 0;
      float centreX = 0, centreY = 0, centreZ = 0, meanVx = 0, meanVy = 0, meanVz = 0;
      float alarm = 0;

      for (ReefFish o : fish) {
        if (o == f) continue;
        float dx = f.x - o.x, dy = f.y - o.y, dz = f.z - o.z;
        float d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > NEIGHBOUR_RANGE * NEIGHBOUR_RANGE) continue;
        float d = sqrt(d2) + 0.01;
        boolean sameSchool = (o.group == g) && g.schooling;
        if (sameSchool) {
          mates++;
          centreX += o.x; centreY += o.y; centreZ += o.z;
          meanVx += o.vx; meanVy += o.vy; meanVz += o.vz;
        }
        // Separation (strong inside the personal space, from anyone).
        float personalSpace = g.size * (sameSchool ? PERSONAL_SPACE_SCHOOLMATE : PERSONAL_SPACE_OTHER_SPECIES);
        if (d < personalSpace) {
          float push = (1.0 - d / personalSpace) * SEPARATION_STRENGTH;
          ax += dx / d * push;
          ay += dy / d * push;
          az += dz / d * push;
        }
      }
      if (mates > 0) {
        centreX /= mates; centreY /= mates; centreZ /= mates;
        meanVx /= mates; meanVy /= mates; meanVz /= mates;
        float toCentreX = centreX - f.x, toCentreY = centreY - f.y, toCentreZ = centreZ - f.z;
        float toCentre = sqrt(toCentreX * toCentreX + toCentreY * toCentreY + toCentreZ * toCentreZ) + 0.01;
        float cohesion = COHESION_STRENGTH * (1.0 + BASS_COHESION_BOOST * tightness + BUILD_COHESION_BOOST * dropBuild);   // bass and a coming drop pull the school together
        ax += toCentreX / toCentre * cohesion;
        ay += toCentreY / toCentre * cohesion;
        az += toCentreZ / toCentre * cohesion;
        ax += (meanVx - f.vx) * ALIGNMENT_STRENGTH;
        ay += (meanVy - f.vy) * ALIGNMENT_STRENGTH;
        az += (meanVz - f.vz) * ALIGNMENT_STRENGTH;
      }

      // Predators: smaller fish run, predators chase.
      if (!g.predator) {
        for (ReefFish p : fish) {
          if (!p.group.predator) continue;
          float dx = f.x - p.x, dy = f.y - p.y, dz = f.z - p.z;
          float range = p.group.fleeRadius * (1.0 + STARTLE_FLEE_RANGE_BOOST * startle);
          float d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
          if (d < range && p.group.size > g.size * PREDATOR_SIZE_ADVANTAGE) {
            float fear = 1.0 - d / range;
            ax += dx / d * FLEE_STRENGTH * fear;
            ay += dy / d * FLEE_STRENGTH * fear;
            az += dz / d * FLEE_STRENGTH * fear;
            alarm = max(alarm, fear);
          }
        }
      } else {
        ReefFish target = null;
        float best = 1e9;
        for (ReefFish prey : fish) {
          if (prey.group.predator || prey.group.size > g.size * PREY_MAX_SIZE_RATIO) continue;
          float dx = prey.x - f.x, dy = prey.y - f.y, dz = prey.z - f.z;
          float d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < best) { best = d2; target = prey; }
        }
        if (target != null) {
          float dx = target.x - f.x, dy = target.y - f.y, dz = target.z - f.z;
          float d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
          float chase = CHASE_STRENGTH + STARTLE_CHASE_BOOST * startle;
          // Circling grows as a drop nears: a sideways push, round the prey in the level plane.
          ax += dx / d * chase - dz / d * BUILD_ORBIT_STRENGTH * dropBuild;
          ay += dy / d * chase;
          az += dz / d * chase + dx / d * BUILD_ORBIT_STRENGTH * dropBuild;
        }
      }

      // The school's shared turn on the beat.
      if (g.schooling) {
        ax += g.turnX * BEAT_TURN_STRENGTH * beatKick;
        ay += g.turnY * BEAT_TURN_STRENGTH * beatKick;
        az += g.turnZ * BEAT_TURN_STRENGTH * beatKick;
      }

      // The lure: interested species swim toward it and circle it; too close and they dart off.
      if (lureOn && g.lureInterest > 0 && startle < LURE_STARTLE_LIMIT) {
        float dx = lureX - f.x, dy = lureY - f.y, dz = lureZ - f.z;
        float d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
        float range = LURE_AGGRO_RANGE * (0.5 + 0.5 * g.lureInterest);
        float nibbleRadius = LURE_NIBBLE_RADIUS + g.size * 0.5;
        if (d < nibbleRadius) {
          ax -= dx / d * LURE_NIBBLE_PUSH;
          ay -= dy / d * LURE_NIBBLE_PUSH;
          az -= dz / d * LURE_NIBBLE_PUSH;
          f.alarm = max(f.alarm, 0.5);
        } else if (d < range) {
          float circleDirection = (sin(f.seed * 10) > 0) ? 1 : -1;
          ax += dx / d * LURE_PULL * g.lureInterest - dz / d * LURE_CIRCLE_STRENGTH * circleDirection;
          ay += dy / d * LURE_PULL * g.lureInterest;
          az += dz / d * LURE_PULL * g.lureInterest + dx / d * LURE_CIRCLE_STRENGTH * circleDirection;
        }
      }

      // Wander: a slowly turning nudge so nothing swims in a dead straight line.
      float wander = f.seed + time * f.wanderRate;
      ax += cos(wander) * WANDER_SIDEWAYS_STRENGTH;
      ay += sin(wander * WANDER_VERTICAL_SLOWDOWN) * WANDER_VERTICAL_STRENGTH;
      az += sin(wander + f.seed) * WANDER_DEPTH_STRENGTH;

      // Weave across the school heading without pushing the whole school
      // forward. Darters turn quickly, bobbers make longer climbs and dives.
      if (mates > 0) {
        float weave = f.seed + time * f.wanderRate * (g.dance == DANCE_DART ? 6 : 3);
        float turn = sin(weave) * 0.85;
        ax -= meanVz * turn;
        az += meanVx * turn;
        float lift = g.dance == DANCE_BOB ? 0.55 : 0.32;
        ay += cos(weave + f.seed) * g.cruiseSpeed * lift;
      }

      // Stay inside the preferred depth band and the edges of the world.
      if (f.y < g.yLow)  ay += (g.yLow - f.y) * DEPTH_BAND_SPRING;
      if (f.y > g.yHigh) ay -= (f.y - g.yHigh) * DEPTH_BAND_SPRING;
      if (f.x < EDGE_MARGIN)               ax += (EDGE_MARGIN - f.x) * EDGE_SPRING;
      if (f.x > worldWidth - EDGE_MARGIN)  ax -= (f.x - (worldWidth - EDGE_MARGIN)) * EDGE_SPRING;
      if (f.z < DEPTH_EDGE_MARGIN)               az += (DEPTH_EDGE_MARGIN - f.z) * EDGE_SPRING;
      if (f.z > WORLD_DEPTH - DEPTH_EDGE_MARGIN) az -= (f.z - (WORLD_DEPTH - DEPTH_EDGE_MARGIN)) * EDGE_SPRING;

      // Move.
      f.alarm = max(f.alarm - dt * ALARM_FADE_PER_SECOND, alarm);
      f.vx += ax * dt;
      f.vy += ay * dt;
      f.vz += az * dt;
      float speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) + 0.001;
      float bandLevel = bandLevelFor(g);
      float cruise = g.cruiseSpeed * f.pace;
      float fastest = cruise * speedScale * (1.0 + ALARM_SPEED_BOOST * f.alarm + STARTLE_SPEED_BOOST * startle + BAND_SPEED_BOOST * bandLevel
                                                    + DANCE_SPEED_ROOM * f.burst);
      float danceFade = exp(-dt * DANCE_FADE_PER_SECOND);
      f.burst *= danceFade;
      f.roll *= danceFade;
      float slowest = min(fastest, cruise * SLOWEST_SPEED_FRACTION);
      float limited = constrain(speed, slowest, fastest);
      f.vx *= limited / speed;
      f.vy *= limited / speed;
      f.vz *= limited / speed;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.depth = constrain(f.z / WORLD_DEPTH, 0, 1);

      float level = sqrt(f.vx * f.vx + f.vz * f.vz);   // speed along the level, so turning toward the viewer does not tip the fish
      float wantedPitch = constrain(atan2(f.vy, level + 0.01), -MAX_PITCH_RADIANS, MAX_PITCH_RADIANS);
      f.pitch = lerp(f.pitch, wantedPitch, ease(PITCH_EASE));
      f.phase += dt * (TAIL_BEATS_BASE * f.pace + limited * TAIL_BEATS_PER_SPEED);
    }
  }

  // Jellyfish drift sideways with the current and bob gently around their own
  // home depth; each pulse nudges them up, then they sink back a little.
  // How loud the part of the music this species listens to is right now.
  float bandLevelFor(FishGroup g) {
    if (g.band == BAND_BASS) return smoothBass;
    if (g.band == BAND_HIGH) return smoothHigh;
    return smoothMid;
  }

  void updateJellies(float dt) {
    for (ReefJelly j : jellies) {
      if (j.pulseIn >= 0) {
        j.pulseIn -= dt;
        if (j.pulseIn < 0) { j.liftSpeed -= j.thrust; j.kick = 1; }
      }
      j.kick *= exp(-dt * JELLY_KICK_FADE);
      j.squeeze = lerp(j.squeeze, j.kick, 1 - exp(-dt * JELLY_SQUEEZE_EASE));
      j.phase += dt * (j.pulseRate + BEAT_JELLY_RATE * j.squeeze);
      j.xFraction += dt * j.driftSpeed;
      if (j.xFraction > 1.0 + JELLY_WRAP_MARGIN) j.xFraction = -JELLY_WRAP_MARGIN;
      if (j.xFraction < -JELLY_WRAP_MARGIN) j.xFraction = 1.0 + JELLY_WRAP_MARGIN;
      j.zFraction = constrain(j.homeZ + JELLY_DEPTH_ROAM * sin(time * j.roamRate + j.roamSeed), 0.05, 0.95);
      float pulse = 0.5 + 0.5 * sin(j.phase);
      // Spring: pulled back toward no lift, slowed by damping, so each beat's push rises then settles.
      j.liftSpeed += (-JELLY_SPRING * j.lift - JELLY_DAMPING * j.liftSpeed) * dt;
      j.lift += j.liftSpeed * dt;
      j.y = j.homeY + j.lift - JELLY_BOB_HEIGHT * pulse + JELLY_SLOW_ROAM * sin(time * JELLY_ROAM_RATE + j.homeY);
    }
  }

  void updatePlankton(float dt) {
    for (int i = 0; i < PLANKTON_COUNT; i++) {
      planktonX[i] += dt * (PLANKTON_SPEED_BASE + PLANKTON_SPEED_PER_MID * smoothMid) * planktonDepth[i];
      planktonY[i] += dt * PLANKTON_BOB * sin(time * 0.6 + i);
      if (planktonX[i] > worldWidth + 20) planktonX[i] = -20;
      if (planktonY[i] > WORLD_HEIGHT) planktonY[i] = 0;
      if (planktonY[i] < 0) planktonY[i] = WORLD_HEIGHT;
    }
  }

  // ---- drawing ----------------------------------------------------------------------

  void drawWater(PGraphics pg) {
    pg.noStroke();
    for (int b = 0; b < WATER_BANDS; b++) {
      pg.fill(lerpColor(waterTop, waterBottom, b / float(WATER_BANDS - 1)));
      pg.rect(0, pg.height * b / WATER_BANDS, pg.width, pg.height / WATER_BANDS + 1);
    }
  }

  // Sunlight slanting down: tall narrow trapezoids, wider at the bottom, faint.
  void drawShafts(PGraphics pg) {
    pg.noStroke();
    for (int i = 0; i < SHAFT_COUNT; i++) {
      float top = worldWidth * (0.05 + i * 0.18) + 40 * sin(time * 0.15 + i * 1.7);
      float lean = 160 + 40 * sin(time * 0.1 + i);
      float strength = (SHAFT_BASE_ALPHA + SHAFT_ALPHA_WOBBLE * sin(time * 0.4 + i * 2.1) + SHAFT_ALPHA_PER_HIGH * smoothHigh) * (1.0 - BUILD_SHAFT_DIM * dropBuild)
                       + DROP_SHAFT_BOOST * dropAfterglow;
      pg.fill(red(shaftColour), green(shaftColour), blue(shaftColour), strength);
      pg.quad(top, 0, top + 70, 0, top + 70 + lean + 120, 780, top + lean - 60, 780);
    }
  }

  void drawFarFloor(PGraphics pg) {
    pg.noStroke();
    pg.fill(farFloorColour);
    pg.beginShape();
    pg.vertex(-FLOOR_DRAW_MARGIN, WORLD_HEIGHT + FLOOR_DRAW_MARGIN);
    for (float x = -FLOOR_DRAW_MARGIN; x <= worldWidth + FLOOR_DRAW_MARGIN; x += 40) pg.vertex(x, farFloorY(x));
    pg.vertex(worldWidth + FLOOR_DRAW_MARGIN, WORLD_HEIGHT + FLOOR_DRAW_MARGIN);
    pg.endShape(CLOSE);
  }

  void drawNearFloor(PGraphics pg) {
    pg.noStroke();
    pg.fill(floorColour);
    pg.beginShape();
    pg.vertex(-FLOOR_DRAW_MARGIN, WORLD_HEIGHT + FLOOR_DRAW_MARGIN);
    for (float x = -FLOOR_DRAW_MARGIN; x <= worldWidth + FLOOR_DRAW_MARGIN; x += 30) pg.vertex(x, floorY(x));
    pg.vertex(worldWidth + FLOOR_DRAW_MARGIN, WORLD_HEIGHT + FLOOR_DRAW_MARGIN);
    pg.endShape(CLOSE);
    pg.fill(rockColour);
    for (int i = 0; i < rockFractions.length; i++) {
      float x = rockFractions[i] * worldWidth;
      float size = 70 + 50 * sin(i * 2.7 + 1);
      pg.ellipse(x, floorY(x) + size * 0.1, size * 1.6, size * 0.9);
    }
  }

  // Draw the plants whose depth falls in [from, to). Far plants sit on the far
  // seabed, are smaller, and fade toward the water colour (fog).
  void drawPlants(PGraphics pg, float minDepth, float maxDepth) {
    int fogColour = lerpColor(waterTop, waterBottom, 0.55);
    float sway = (KELP_SWAY_BASE + KELP_SWAY_PER_MID * smoothMid + BEAT_SWAY_BOOST * beatKick) * pSway.value;
    for (ReefPlant p : plants) {
      if (p.depth < minDepth || p.depth >= maxDepth) continue;
      float x = p.xFraction * worldWidth;
      float baseY = (p.depth < FAR_PLANT_LIMIT) ? farFloorY(x) + 6 : floorY(x) + 8;
      float size = p.height * (KELP_SIZE_FARTHEST + KELP_SIZE_RANGE * p.depth);
      float clarity = KELP_CLARITY_FARTHEST + (1.0 - KELP_CLARITY_FARTHEST) * p.depth;
      pg.pushMatrix();
      pg.translate(x, baseY);
      sprites.lightAmount = sunlightAt(baseY - size * 0.5) * lerp(PLANT_LIGHT_FAR, 1.0, clarity);
      sprites.fogAmount = 0;
      int stalkShade = lerpColor(fogColour, kelpStalk, clarity);
      int leafShade = lerpColor(fogColour, kelpLeaf, clarity);
      if (p.isStrap) sprites.strapKelp(pg, size * STRAP_KELP_HEIGHT_SHARE, kelpPhase + p.phaseOffset, sway, stalkShade, leafShade);
      else           sprites.kelp(pg, size, kelpPhase + p.phaseOffset, sway, stalkShade, leafShade);
      pg.popMatrix();
    }
  }

  void drawCritters(PGraphics pg) {
    for (ReefCritter r : critters) {
      float x = r.xFraction * worldWidth;
      pg.pushMatrix();
      pg.translate(x, floorY(x) - r.size * 0.12);
      sprites.lightAmount = sunlightAt(floorY(x));
      sprites.fogAmount = 0;
      pg.scale(1.0 + CRITTER_BASS_SWELL * smoothBass);
      switch (r.kind) {
        case CRITTER_STAR:    pg.rotate(r.seed + starTurn * (r.seed > PI ? 1 : -1)); sprites.starfish(pg, r.size, 5, 0, r.colourA, r.colourB); break;
        case CRITTER_URCHIN:  sprites.urchin(pg, r.size, kelpPhase + r.seed, r.colourA, r.colourB); break;
        case CRITTER_ANEMONE: sprites.anemone(pg, r.size, kelpPhase + r.seed, r.colourA, r.colourB, r.colourC); break;
        case CRITTER_SHELL:   pg.rotate(r.seed * 0.3); sprites.shell(pg, r.size, 0.18, r.colourA, r.colourB, 2.4); break;
      }
      pg.popMatrix();
    }
  }

  // How hard a fish is working its tail: faster, scared, loud bass or its own band.
  float swimEffort(ReefFish f) {
    float speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz);
    float bassEffort = constrain(smoothBass * 1.3, 0, 1);
    return constrain(speed / (f.group.cruiseSpeed * 1.4), 0, 1) * 0.7 + 0.3 * bassEffort + 0.4 * f.alarm + BAND_EFFORT * bandLevelFor(f.group);
  }

  void drawFishAndJellies(PGraphics pg) {
    for (ReefJelly j : jellies) {
      pg.pushMatrix();
      pg.translate(j.xFraction * worldWidth, j.y);
      sprites.jellyfish(pg, j.size, j.phase, j.squeeze, jellyBell, jellyGlow, 8);
      pg.popMatrix();
    }
    java.util.Collections.sort(drawOrder, farToNear);   // far fish first, so near ones pass in front
    for (ReefFish f : drawOrder) {
      FishGroup g = f.group;
      float level = bandLevelFor(g);
      float effort = swimEffort(f);
      pg.pushMatrix();
      pg.translate(f.x - cameraX * (f.depth - 0.5) * FISH_DEPTH_PARALLAX, f.y - cameraY * (f.depth - 0.5) * FISH_DEPTH_PARALLAX);
      pg.scale(fishScale(f) * (1.0 + BAND_SWELL * level));
      sprites.lightAmount = sunlightAt(f.y);
      sprites.fogColour = waterColourAt(f.y);
      sprites.fogAmount = FISH_FAR_FOG * (1.0 - f.depth);
      if (f.vx >= 0) { pg.rotate(f.pitch); pg.scale(-1, 1); }
      else           { pg.rotate(-f.pitch); }
      sprites.fish(pg, g.look, g.size, f.phase, effort);
      pg.popMatrix();
    }
    sprites.fogAmount = 0;
    if (lureOn) drawLure(pg);
  }

  // The fishing line comes down from the boat above the screen, with a little
  // sag that swings and trails, and the lure faces the way it is travelling.
  void drawLure(PGraphics pg) {
    final int linePoints = 9;
    float[] xs = new float[linePoints + 1], ys = new float[linePoints + 1];
    for (int i = 0; i <= linePoints; i++) {
      float along = i / float(linePoints);
      xs[i] = lerp(boatX, lureX, along) + LURE_LINE_SAG * sin(along * PI) * sin(time * LURE_LINE_SWAY_RATE)
              - lureVX * LURE_LINE_DRAG * sin(along * PI);
      ys[i] = lerp(LURE_LINE_TOP_Y, lureY, along);
    }
    pg.noStroke();
    pg.fill(235, 245, 255, 150);
    sprites.ribbon(pg, xs, ys, LURE_LINE_WIDTH, LURE_LINE_WIDTH);
    lureHalo(pg, lureX, lureY);
    pg.pushMatrix();
    pg.translate(lureX, lureY);
    sprites.lightAmount = sunlightAt(lureY);
    if (lureFacingRight) pg.scale(-1, 1);
    sprites.fish(pg, lureLook, LURE_SIZE, lureWiggle, 1.0);
    pg.popMatrix();
  }

  // One name per kind of creature, hung above the first fish of each group.
  void drawNames(PGraphics pg) {
    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    pg.textAlign(CENTER, BOTTOM);
    pg.textSize(NAME_TEXT_SIZE);
    for (FishGroup g : groups) {
      for (ReefFish f : fish) {
        if (f.group != g) continue;
        pg.fill(0, 140);
        pg.text(g.name, f.x + 1, f.y - g.size * 0.45 + 1);
        pg.fill(235, 245, 255, 230);
        pg.text(g.name, f.x, f.y - g.size * 0.45);
        break;
      }
    }
    pg.popStyle();
  }

  // Specks in three depth groups: far ones small and faint, near ones big and
  // soft. Each speck also shifts with the camera by its own depth.
  void drawPlankton(PGraphics pg) {
    float glow = 70 + 140 * smoothHigh;
    drawPlanktonGroup(pg, 0.0, PLANKTON_FAR_LIMIT, PLANKTON_SIZE * 0.7, glow * 0.6);
    drawPlanktonGroup(pg, PLANKTON_FAR_LIMIT, PLANKTON_MID_LIMIT, PLANKTON_SIZE, glow);
    drawPlanktonGroup(pg, PLANKTON_MID_LIMIT, NEAREST_PLANT_LIMIT, PLANKTON_SIZE * PLANKTON_NEAR_SIZE, glow * 0.55);
    pg.noStroke();
  }

  void drawPlanktonGroup(PGraphics pg, float minDepth, float maxDepth, float size, float alpha) {
    pg.stroke(220, 240, 255, alpha);
    pg.strokeWeight(size);
    pg.beginShape(POINTS);
    for (int i = 0; i < PLANKTON_COUNT; i++) {
      if (planktonDepth[i] < minDepth || planktonDepth[i] >= maxDepth) continue;
      float parallax = PARALLAX_PLANKTON_MIN + planktonDepth[i];
      pg.vertex(planktonX[i] - cameraX * parallax, planktonY[i] - cameraY * parallax);
    }
    pg.endShape();
  }

  // ---- input ---------------------------------------------------------------------------

  final float STICK_DEAD_ZONE = 0.12;

  // Free swim (3D views): WASD held to move, left mouse drag to look.
  boolean holdingForward, holdingBack, holdingLeft, holdingRight;
  boolean dragging = false;
  float dragX, dragY;

  // Swimming only exists in 3D: from the side view, switch to snorkel first.
  Reef3DView swimView() {
    if (view == VIEW_SIDE) view = VIEW_SNORKEL;
    if (view3D == null) view3D = new Reef3DView(this);
    return view3D;
  }

  void setHeld(char k, boolean down) {
    char c = Character.toLowerCase(k);
    if (c == 'w') holdingForward = down;
    else if (c == 's') holdingBack = down;
    else if (c == 'a') holdingLeft = down;
    else if (c == 'd') holdingRight = down;
    else return;
    if (down) swimView().startFreeSwim();
  }

  void handleKeyReleased(char k) { setHeld(k, false); }

  // These keys mean something here, so the sketch's global shortcuts
  // ('w' Math Wave, 's' pause song, 'v' Explainer, 't' tunnel background) must not also fire.
  boolean claimsKey(char k) { return "wasdWASDvtT".indexOf(k) >= 0; }

  void handleMousePressed(int button, float x, float y) {
    if (button != LEFT) return;
    dragging = true;
    dragX = x; dragY = y;
    swimView().startFreeSwim();
  }

  void handleMouseDragged(int button, float x, float y) {
    if (!dragging) return;
    swimView().lookBy(x - dragX, y - dragY);
    dragX = x; dragY = y;
  }

  void handleMouseReleased(int button) { if (button == LEFT) dragging = false; }

  void cycleView() {
    view = (view + 1) % VIEW_NAMES.length;
    if (view3D != null) view3D.freeSwim = false;   // a new view starts on its own camera path
    if (view == VIEW_SIDE && view3D != null) view3D.portal.cancel();
    println("[Reef] view: " + VIEW_NAMES[view]);
  }

  // The portal only exists in the 3D views; from the side view, go to snorkel first.
  // Pressed again during a trip, it takes you back out.
  void diveIntoPortal() {
    if (view3D != null && view3D.portal.busy()) { view3D.portal.leaveEarly(); return; }
    if (view == VIEW_SIDE) view = VIEW_SNORKEL;
    if (view3D == null) view3D = new Reef3DView(this);
    view3D.portal.requestTrip();
  }

  void applyController(Controller c) {
    if (c.aJustPressed) startle = 1.0;
    if (c.yJustPressed) showNames = !showNames;
    if (c.xJustPressed) lureOn = !lureOn;
    if (c.bJustPressed) cycleView();
    if (c.rightStickClickJustPressed) diveIntoPortal();
    if (view3D != null) {
      float turn = map(c.rx, 0, width, -1, 1), tilt = map(c.ry, 0, height, -1, 1);
      view3D.stickTurn = abs(turn) > STICK_DEAD_ZONE ? turn : 0;
      view3D.stickTilt = abs(tilt) > STICK_DEAD_ZONE ? tilt : 0;
    }
  }
  void handleKey(char k) {
    if (k == 'f' || k == 'F') startle = 1.0;
    else if (k == 'e' || k == 'E') showNames = !showNames;
    else if (k == 'b' || k == 'B') lureOn = !lureOn;
    else if (k == 'v') cycleView();
    else if (k == 't' || k == 'T') diveIntoPortal();
    else setHeld(k, true);
  }
  SceneParam[] getParams() { return params; }

  String[] getCodeLines() {
    return new String[] {
      "=== " + title + " ===",
      "boids: accel = sep + align + cohesion + flee + wander",
      "  separation  push away if d < personal space",
      "  alignment   (average velocity - my velocity) * k",
      "  cohesion    toward school centre, k grows with bass",
      "swim wave: bend(u) = amp * u^2 * sin(2 pi k u - phase)",
      "kelp: lean(y) = sway * y^1.3 * sin(3y - phase)",
      "floor(x) = 880 + 26 sin(.006x) + 15 sin(.017x) + ...",
      "fog = 0.93 * (1 - e^(-distance / 1900))",
      "view: " + VIEW_NAMES[view] + "   (v / B to change)"
    };
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A", "Startle the reef"),
      new ControllerLayout("X", "Lure on / off (B)"),
      new ControllerLayout("Y", "Show / hide names (E)"),
      new ControllerLayout("B", "Camera: orbit / snorkel / side / macro (V)"),
      new ControllerLayout("RStick", "Turn / tilt camera, click: dive into the portal (T)"),
      new ControllerLayout("WASD", "Swim (keyboard), left-drag mouse to look")
    };
  }
}

// ======================================================================================
// New Zealand: a temperate rocky reef with golden kelp, snapper and kingfish.
// ======================================================================================
class NZReefScene extends UnderwaterReefScene {
  void configure() {
    title = "New Zealand Reef";
    waterTop = 0xFF107DC0; waterBottom = 0xFF041C46;
    kelpStalk = 0xFF9A7420; kelpLeaf = 0xFFC9983A;
    floorColour = 0xFF556467; farFloorColour = 0xFF0B3036; rockColour = 0xFF584054;
    shaftColour = 0xFFC8F3F0;
    jellyBell = 0x99E6D6FF; jellyGlow = 0xFFD9C8FF;
    fanColours = new int[] { 0xFFE8502A, 0xFFD8D0C0, 0xFFC03040 };       // red and white gorgonians
    spongeColours = new int[] { 0xFFE8B030, 0xFFD87038, 0xFF9A5AA0 };

    FishLook moki = new FishLook(.39, .61, .62, .20, .24, 0xFFB55837, 0xFFFFCC96, 0xFF963425);
    moki.stripes = 6;
    moki.finHeight = .32;
    FishLook snapper = new FishLook(0.30, 0.55, 0.75, 0.28, 0.28, 0xFFD9707A, 0xFFF4CFC4, 0xFFC4545F);
    FishLook perch   = new FishLook(0.26, 0.50, 0.70, 0.26, 0.24, 0xFFF2894A, 0xFFFFD1A0, 0xFFD0602A);
    FishLook blueCod = new FishLook(0.22, 0.50, 0.60, 0.22, 0.20, 0xFF5E7FA0, 0xFFB5C6D6, 0xFF456482);
    FishLook king    = new FishLook(0.14, 0.50, 0.55, 0.24, 0.20, 0xFF6F8FA6, 0xFFE8EFF4, 0xFFE6C84A);
    king.finHeight = 0.9;
    FishLook dolphin = new FishLook(0.20, 0.45, 0.50, 0.20, 0.28, 0xFF77848D, 0xFFF6F7FF, 0xFF162231);
    dolphinLook = dolphin;
    dolphin.finHeight = .58;

    //        name,                look,   count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    addGroup("Red moki", moki, 6, 106, 46, 360, 675, true, false, BAND_MID, .35).dance = DANCE_BOB;
    addGroup("Blue cod",            blueCod,  4,  96,  38, 640, 800, false, false, BAND_BASS, 0.3).dance = DANCE_HOP;
    addGroup("Butterfly perch",     perch,   16,  48,  62, 250, 560, true,  false, BAND_HIGH, 0.6).dance = DANCE_DART;
    addGroup("Snapper",             snapper, 14,  66,  78, 300, 640, true,  false, BAND_MID,  1.0).dance = DANCE_BOB;
    addGroup("Hector's dolphin",    dolphin,  3, 220,  90, 180, 520, false, false, BAND_HIGH, 0.4).dance = DANCE_ARC;
    addGroup("Yellowtail kingfish", king,     1, 170, 100, 260, 600, false, true,  BAND_BASS, 1.0).dance = DANCE_LUNGE;

    FishLook maomao = new FishLook(0.32, 0.5, 0.7, 0.24, 0.26, 0xFF176BD4, 0xFF80EFFF, 0xFF2051AB);
    addGroup("Blue maomao", maomao, 36, 74, 86, 270, 510, true, false, BAND_HIGH, 0.35).dance = DANCE_DART;
    addForest(24, 220, 390);
    addCritter(CRITTER_SHELL, 0.12, 70, 0xFF8FD6C8, 0xFF2E6F73, 0);
    addCritter(CRITTER_SHELL, 0.47, 60, 0xFF7FC8D6, 0xFF2A6270, 0);
    addCritter(CRITTER_SHELL, 0.83, 75, 0xFF9FE0C8, 0xFF2E7060, 0);
    for (int i = 0; i < 7; i++) addCritter(CRITTER_URCHIN, (i + random(0.3, 0.7)) / 7, random(46, 64), 0xFF5B2A5E, 0xFF8E4A8C, 0);
    addCritter(CRITTER_STAR, 0.30, 90, 0xFFE0792A, 0xFFFFE0B0, 0);
    addCritter(CRITTER_STAR, 0.66, 80, 0xFFD64A6A, 0xFFFFD9A0, 0);
    addJelly(0.25, 300, 120); addJelly(0.58, 480, 100); addJelly(0.85, 220, 130);
    addRocks();
  }
}

// ======================================================================================
// Canada, Pacific coast: a cold bull-kelp forest with salmon, rockfish and orcas.
// ======================================================================================
class CanadaReefScene extends UnderwaterReefScene {
  void configure() {
    title = "Canada Pacific Reef";
    waterTop = 0xFF407D57; waterBottom = 0xFF072721;
    kelpStalk = 0xFF74511D; kelpLeaf = 0xFFD09F34;
    floorColour = 0xFF18262A; farFloorColour = 0xFF0A2A2C; rockColour = 0xFF753E58;
    shaftColour = 0xFFD2F5DC;
    jellyBell = 0xAAFF9A6A; jellyGlow = 0xFFFFC09A;
    fanColours = new int[] { 0xFFF0A0B8, 0xFFE8E0D8, 0xFFE07050 };       // pink and white soft corals
    spongeColours = new int[] { 0xFFE8D8A0, 0xFFE0A040, 0xFFC86848 };

    FishLook copper = new FishLook(.36, .65, .42, .16, .21, 0xFF79532D, 0xFFFFBD66, 0xFFC78035);
    copperLook = copper;
    copper.bodyWidth = .63;
    copper.finHeight = .43;
    FishLook salmon  = new FishLook(0.18, 0.50, 0.55, 0.24, 0.20, 0xFF8EA6B4, 0xFFE6EEF2, 0xFF5E7686);
    FishLook herring = new FishLook(0.14, 0.50, 0.60, 0.26, 0.20, 0xFF9CB8C8, 0xFFEAF2F6, 0xFF6C8898);
    FishLook rock    = new FishLook(0.30, 0.55, 0.90, 0.24, 0.25, 0xFFE0782C, 0xFFF3C58E, 0xFFB45614);
    rock.stripes = 3;
    FishLook orca    = new FishLook(0.20, 0.50, 0.60, 0.18, 0.30, 0xFF14181E, 0xFFF2F4F6, 0xFF0C0F14);
    orcaLook = orca;
    orca.finHeight = 1.23;

    //        name,                look,    count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    addGroup("Copper rockfish", copper, 5, 116, 35, 420, 740, false, false, BAND_BASS, .22).dance = DANCE_HOP;
    addGroup("Yelloweye rockfish", rock,      4,  88,  36, 600, 800, false, false, BAND_BASS, 0.3).dance = DANCE_HOP;
    addGroup("Pacific herring",    herring,  26,  38,  70, 240, 600, true,  false, BAND_HIGH, 0.5).dance = DANCE_DART;
    addGroup("Pacific salmon",     salmon,   12,  74,  80, 300, 620, true,  false, BAND_MID,  1.0).dance = DANCE_BOB;
    addGroup("Orca",               orca,      2, 390,  96, 220, 560, false, true,  BAND_BASS, 0.1).dance = DANCE_LUNGE;

    addForest(38, 420, 700);
    for (int i = 0; i < 9; i++) addCritter(CRITTER_STAR, (i + random(0.2, 0.8)) / 9, random(70, 110),
        (i % 3 == 0) ? 0xFF8A4A9A : 0xFFE0792A, 0xFFFFE0B0, 0);
    for (int i = 0; i < 6; i++) addCritter(CRITTER_URCHIN, (i + random(0.3, 0.7)) / 6, random(52, 70), 0xFF8A2A36, 0xFFB84856, 0);
    for (int i = 0; i < 5; i++) addCritter(CRITTER_ANEMONE, (i + random(0.3, 0.7)) / 5, random(80, 120), 0xFFE8E2D6, 0xFFFFF4E6, 0xFFFFFFFF);
    addJelly(0.2, 280, 150); addJelly(0.55, 460, 130); addJelly(0.82, 330, 160);
    addRocks();
  }
}
