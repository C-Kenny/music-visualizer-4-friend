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
 *       b = fishing lure on or off.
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
  float turnX = 0, turnY = 0;   // the school's shared turn, chosen afresh on each beat
  FishGroup(String name, FishLook look, int count, float size, float cruiseSpeed,
            float yLow, float yHigh, boolean schooling, boolean predator) {
    this.name = name; this.look = look; this.count = count; this.size = size;
    this.cruiseSpeed = cruiseSpeed; this.yLow = yLow; this.yHigh = yHigh;
    this.schooling = schooling; this.predator = predator;
  }
}

class ReefFish {
  FishGroup group;
  float x, y, vx, vy, phase, pitch, seed, alarm;
}

class ReefPlant {
  boolean isStrap;                                   // false = giant kelp with blades, true = strap kelp clump
  float xFraction, depth, height, phaseOffset;     // depth: 0 = far away, 1 = in your face
}

class ReefCritter {
  int kind;
  float xFraction, size, seed;
  int colourA, colourB, colourC;
}

class ReefJelly {
  float xFraction, homeY, y, size, phase, driftSpeed;
}

class UnderwaterReefScene implements IScene {
  MathSprites sprites = new MathSprites();

  // The world is always 1000 units tall; its width follows the screen shape.
  final float WORLD_HEIGHT = 1000;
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
  final float LURE_MIN_SEGMENT = 0.35, LURE_MAX_SEGMENT = 1.4;   // seconds per swoop (matched to the beat)
  final float LURE_IDLE_SEGMENT = 2.0;             // with no beat, start a new swoop after this long
  final float LURE_SWING = 220;                    // how wide the curve bulges
  final float LURE_TOP_Y = 140, LURE_BOTTOM_Y = 640;
  final float LURE_SIDE_MARGIN = 0.12;             // keep the lure this share of the width from each edge
  final float LURE_SIZE = 46;
  final float LURE_LINE_WIDTH = 2, LURE_LINE_SAG = 30;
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

  // Colours (0xAARRGGBB), set by each environment.
  String title = "Reef";
  int waterTop = 0xFF0E5A6E, waterBottom = 0xFF031B2B;
  int kelpStalk = 0xFF8C6A1E, kelpLeaf = 0xFFB98C2B;
  int floorColour = 0xFF1B2C2E, farFloorColour = 0xFF0C2A33, rockColour = 0xFF263A3C;
  int shaftColour = 0xFFBFEFFF;
  int jellyBell = 0x99D9E8FF, jellyGlow = 0xFFBFD8FF;

  ArrayList<FishGroup> groups = new ArrayList<FishGroup>();
  ArrayList<ReefFish> fish = new ArrayList<ReefFish>();
  ArrayList<ReefPlant> plants = new ArrayList<ReefPlant>();
  ArrayList<ReefCritter> critters = new ArrayList<ReefCritter>();
  ArrayList<ReefJelly> jellies = new ArrayList<ReefJelly>();
  float[] rockFractions = new float[9];
  float[] planktonX = new float[PLANKTON_COUNT], planktonY = new float[PLANKTON_COUNT], planktonDepth = new float[PLANKTON_COUNT];

  boolean configured = false, spawned = false, showNames = false, lureOn = true;
  float worldWidth = 1778;
  float time = 0, kelpPhase = 0, smoothBass = 0, smoothMid = 0, smoothHigh = 0, beatKick = 0, startle = 0;
  int lastMs = -1;

  // Drops.
  float dropBuild = 0, dropAfterglow = 0, dropKick = 0;
  int lastSongPositionMs = -1;

  // The lure rides a cubic Bezier curve: four points (start, two pulls, end).
  float lureX = 0, lureY = 0, lureWiggle = 0, lureGlow = 0;
  boolean lureFacingRight = true, lureStarted = false;
  float[] curveX = new float[4], curveY = new float[4];
  float curveProgress = 1, curveSeconds = 1, beatInterval = 0.5, lastBeatTime = -10;
  FishLook lureLook;

  SceneParam pSpeed = new SceneParam("speed", "Swim Speed", 0.3, 2.0, 1.0);
  SceneParam pSway  = new SceneParam("sway",  "Kelp Sway",  0.0, 2.0, 1.0);
  SceneParam[] params = { pSpeed, pSway };

  // Subclasses fill in the cast here.
  void configure() {}

  void onEnter() {
    if (!configured) {
      randomSeed(11);
      configure();
      configured = true;
    }
    lureLook = new FishLook(0.20, 0.50, 0.60, 0.26, 0.22, 0xFFE8D060, 0xFFFFF4C0, 0xFFD03030);
    lastMs = -1;
  }
  void onExit() {}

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
    critters.add(r);
  }

  void addJelly(float xFraction, float y, float size) {
    ReefJelly j = new ReefJelly();
    j.xFraction = xFraction; j.homeY = y; j.y = y; j.size = size; j.phase = random(TWO_PI);
    j.driftSpeed = random(JELLY_DRIFT_MIN, JELLY_DRIFT_MAX);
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
      for (int i = 0; i < g.count; i++) {
        ReefFish f = new ReefFish();
        f.group = g;
        float spread = g.schooling ? g.size * 2.2 : worldWidth * 0.3;
        f.x = constrain(centreX + random(-spread, spread), 90, worldWidth - 90);
        f.y = constrain(centreY + random(-spread * 0.5, spread * 0.5), g.yLow, g.yHigh);
        float heading = random(TWO_PI);
        f.vx = cos(heading) * g.cruiseSpeed * 0.7;
        f.vy = sin(heading) * g.cruiseSpeed * 0.2;
        f.phase = random(TWO_PI);
        f.seed = random(TWO_PI);
        fish.add(f);
      }
    }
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

  void drawScene(PGraphics pg) {
    int now = millis();
    float dt = lastMs < 0 ? 0 : min((now - lastMs) / 1000.0, MAX_FRAME_SECONDS);
    lastMs = now;
    time += dt;
    smoothBass = lerp(smoothBass, analyzer.bass, BASS_SMOOTHING);
    smoothMid  = lerp(smoothMid,  analyzer.mid,  MID_SMOOTHING);
    smoothHigh = lerp(smoothHigh, analyzer.high, HIGH_SMOOTHING);
    beatKick *= BEAT_FADE_PER_FRAME;
    if (analyzer.isBeat) beatKick = 1.0;
    startle = max(0, startle - dt * STARTLE_FADE_PER_SECOND);
    if (analyzer.isBeat) conductBeat();
    updateDrops(dt);
    dropKick *= DROP_KICK_FADE_PER_FRAME;
    kelpPhase += dt * PHASE_PER_SECOND * (0.8 + 0.8 * smoothMid + BEAT_KELP_WHIP * beatKick + DROP_KELP_WHIP * dropKick);

    float scaleToScreen = pg.height / WORLD_HEIGHT;
    worldWidth = pg.width / scaleToScreen;
    if (!spawned) spawnFish();

    updateFish(dt);
    updateJellies(dt);
    updatePlankton(dt);
    updateLure(dt);

    drawWater(pg);
    pg.pushMatrix();
    pg.scale(scaleToScreen);
    drawShafts(pg);
    drawFarFloor(pg);
    drawPlants(pg, 0.0, FAR_PLANT_LIMIT);
    drawNearFloor(pg);
    drawPlants(pg, FAR_PLANT_LIMIT, MID_PLANT_LIMIT);
    drawCritters(pg);
    drawFishAndJellies(pg);
    drawPlants(pg, MID_PLANT_LIMIT, NEAREST_PLANT_LIMIT);
    drawPlankton(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  // ---- the beat, drops and the lure -------------------------------------------------

  // Each beat, every school picks one new shared heading (mostly sideways).
  // They all feel the same push, so the whole school turns together.
  void conductBeat() {
    for (FishGroup g : groups) {
      if (!g.schooling) continue;
      float heading = random(-BEAT_TURN_WOBBLE, BEAT_TURN_WOBBLE) + (random(1) < 0.5 ? 0 : PI);
      g.turnX = cos(heading);
      g.turnY = sin(heading);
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
    }
    for (ReefJelly j : jellies) j.phase += PI;
  }

  float bezierPoint(float a, float b, float c, float d, float t) {
    float u = 1.0 - t;
    return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  }

  // Start a new swoop: from where the lure is now to a fresh spot, with two
  // pull points that make the path bulge and curl.
  void startLureSwoop() {
    curveX[0] = lureX;  curveY[0] = lureY;
    curveX[3] = random(LURE_SIDE_MARGIN, 1 - LURE_SIDE_MARGIN) * worldWidth;
    curveY[3] = random(LURE_TOP_Y, LURE_BOTTOM_Y);
    curveX[1] = curveX[0] + random(-1, 1) * LURE_SWING;
    curveY[1] = curveY[0] + random(-1, 1) * LURE_SWING;
    curveX[2] = curveX[3] + random(-1, 1) * LURE_SWING;
    curveY[2] = curveY[3] + random(-1, 1) * LURE_SWING;
    curveProgress = 0;
    curveSeconds = constrain(beatInterval * (1.0 - 0.4 * dropBuild), LURE_MIN_SEGMENT, LURE_MAX_SEGMENT);
  }

  void updateLure(float dt) {
    if (!lureStarted) {
      lureX = LURE_START_X * worldWidth;
      lureY = LURE_START_Y;
      lureStarted = true;
      startLureSwoop();
    }
    lureGlow *= LURE_GLOW_FADE;
    if (analyzer.isBeat) {
      float gap = time - lastBeatTime;
      if (gap > MIN_BEAT_GAP && gap < MAX_BEAT_GAP) beatInterval = lerp(beatInterval, gap, BEAT_INTERVAL_EASE);
      lastBeatTime = time;
      lureGlow = 1.0;
      startLureSwoop();                         // one swoop per beat
    } else if (curveProgress >= 1.0 && time - lastBeatTime > LURE_IDLE_SEGMENT) {
      startLureSwoop();                         // no beat: keep wandering anyway
    }
    curveProgress = min(1.0, curveProgress + dt / curveSeconds);
    float eased = curveProgress * curveProgress * (3.0 - 2.0 * curveProgress);   // slow start, slow end
    float newX = bezierPoint(curveX[0], curveX[1], curveX[2], curveX[3], eased);
    float newY = bezierPoint(curveY[0], curveY[1], curveY[2], curveY[3], eased);
    if (abs(newX - lureX) > 0.05) lureFacingRight = newX > lureX;
    lureX = newX;
    lureY = newY;
    lureWiggle += dt * LURE_WIGGLE_RATE;
  }

  // ---- fish simulation -------------------------------------------------------------

  void updateFish(float dt) {
    if (dt <= 0) return;
    float speedScale = pSpeed.value * (1.0 + BEAT_SPEED_BOOST * beatKick);
    float tightness = smoothBass;

    for (ReefFish f : fish) {
      FishGroup g = f.group;
      float ax = 0, ay = 0;
      int mates = 0;
      float centreX = 0, centreY = 0, meanVx = 0, meanVy = 0;
      float alarm = 0;

      for (ReefFish o : fish) {
        if (o == f) continue;
        float dx = f.x - o.x, dy = f.y - o.y;
        float d2 = dx * dx + dy * dy;
        if (d2 > NEIGHBOUR_RANGE * NEIGHBOUR_RANGE) continue;
        float d = sqrt(d2) + 0.01;
        boolean sameSchool = (o.group == g) && g.schooling;
        if (sameSchool) {
          mates++;
          centreX += o.x; centreY += o.y; meanVx += o.vx; meanVy += o.vy;
        }
        // Separation (strong inside the personal space, from anyone).
        float personalSpace = g.size * (sameSchool ? PERSONAL_SPACE_SCHOOLMATE : PERSONAL_SPACE_OTHER_SPECIES);
        if (d < personalSpace) {
          float push = (1.0 - d / personalSpace) * SEPARATION_STRENGTH;
          ax += dx / d * push;
          ay += dy / d * push;
        }
      }
      if (mates > 0) {
        centreX /= mates; centreY /= mates; meanVx /= mates; meanVy /= mates;
        float toCentreX = centreX - f.x, toCentreY = centreY - f.y;
        float toCentre = sqrt(toCentreX * toCentreX + toCentreY * toCentreY) + 0.01;
        float cohesion = COHESION_STRENGTH * (1.0 + BASS_COHESION_BOOST * tightness + BUILD_COHESION_BOOST * dropBuild);   // bass and a coming drop pull the school together
        ax += toCentreX / toCentre * cohesion;
        ay += toCentreY / toCentre * cohesion;
        ax += (meanVx - f.vx) * ALIGNMENT_STRENGTH;
        ay += (meanVy - f.vy) * ALIGNMENT_STRENGTH;
      }

      // Predators: smaller fish run, predators chase.
      if (!g.predator) {
        for (ReefFish p : fish) {
          if (!p.group.predator) continue;
          float dx = f.x - p.x, dy = f.y - p.y;
          float range = p.group.fleeRadius * (1.0 + STARTLE_FLEE_RANGE_BOOST * startle);
          float d = sqrt(dx * dx + dy * dy) + 0.01;
          if (d < range && p.group.size > g.size * PREDATOR_SIZE_ADVANTAGE) {
            float fear = 1.0 - d / range;
            ax += dx / d * FLEE_STRENGTH * fear;
            ay += dy / d * FLEE_STRENGTH * fear;
            alarm = max(alarm, fear);
          }
        }
      } else {
        ReefFish target = null;
        float best = 1e9;
        for (ReefFish prey : fish) {
          if (prey.group.predator || prey.group.size > g.size * PREY_MAX_SIZE_RATIO) continue;
          float dx = prey.x - f.x, dy = prey.y - f.y;
          float d2 = dx * dx + dy * dy;
          if (d2 < best) { best = d2; target = prey; }
        }
        if (target != null) {
          float dx = target.x - f.x, dy = target.y - f.y;
          float d = sqrt(dx * dx + dy * dy) + 0.01;
          float chase = CHASE_STRENGTH + STARTLE_CHASE_BOOST * startle;
          ax += dx / d * chase - dy / d * BUILD_ORBIT_STRENGTH * dropBuild;     // circling grows as a drop nears
          ay += dy / d * chase + dx / d * BUILD_ORBIT_STRENGTH * dropBuild;
        }
      }

      // The school's shared turn on the beat.
      if (g.schooling) {
        ax += g.turnX * BEAT_TURN_STRENGTH * beatKick;
        ay += g.turnY * BEAT_TURN_STRENGTH * beatKick;
      }

      // The lure: interested species swim toward it and circle it; too close and they dart off.
      if (lureOn && g.lureInterest > 0 && startle < LURE_STARTLE_LIMIT) {
        float dx = lureX - f.x, dy = lureY - f.y;
        float d = sqrt(dx * dx + dy * dy) + 0.01;
        float range = LURE_AGGRO_RANGE * (0.5 + 0.5 * g.lureInterest);
        float nibbleRadius = LURE_NIBBLE_RADIUS + g.size * 0.5;
        if (d < nibbleRadius) {
          ax -= dx / d * LURE_NIBBLE_PUSH;
          ay -= dy / d * LURE_NIBBLE_PUSH;
          f.alarm = max(f.alarm, 0.5);
        } else if (d < range) {
          float circleDirection = (sin(f.seed * 10) > 0) ? 1 : -1;
          ax += dx / d * LURE_PULL * g.lureInterest - dy / d * LURE_CIRCLE_STRENGTH * circleDirection;
          ay += dy / d * LURE_PULL * g.lureInterest + dx / d * LURE_CIRCLE_STRENGTH * circleDirection;
        }
      }

      // Wander: a slowly turning nudge so nothing swims in a dead straight line.
      float wander = f.seed + time * WANDER_TURN_RATE;
      ax += cos(wander) * WANDER_SIDEWAYS_STRENGTH;
      ay += sin(wander * WANDER_VERTICAL_SLOWDOWN) * WANDER_VERTICAL_STRENGTH;

      // Stay inside the preferred depth band and the screen edges.
      if (f.y < g.yLow)  ay += (g.yLow - f.y) * DEPTH_BAND_SPRING;
      if (f.y > g.yHigh) ay -= (f.y - g.yHigh) * DEPTH_BAND_SPRING;
      if (f.x < EDGE_MARGIN)               ax += (EDGE_MARGIN - f.x) * EDGE_SPRING;
      if (f.x > worldWidth - EDGE_MARGIN)  ax -= (f.x - (worldWidth - EDGE_MARGIN)) * EDGE_SPRING;

      // Move.
      f.alarm = max(f.alarm - dt * ALARM_FADE_PER_SECOND, alarm);
      f.vx += ax * dt;
      f.vy += ay * dt;
      float speed = sqrt(f.vx * f.vx + f.vy * f.vy) + 0.001;
      float bandLevel = bandLevelFor(g);
      float fastest = g.cruiseSpeed * speedScale * (1.0 + ALARM_SPEED_BOOST * f.alarm + STARTLE_SPEED_BOOST * startle + BAND_SPEED_BOOST * bandLevel);
      float slowest = g.cruiseSpeed * SLOWEST_SPEED_FRACTION;
      float limited = constrain(speed, slowest, fastest);
      f.vx *= limited / speed;
      f.vy *= limited / speed;
      f.x += f.vx * dt;
      f.y += f.vy * dt;

      float wantedPitch = constrain(atan2(f.vy, abs(f.vx) + 0.01), -MAX_PITCH_RADIANS, MAX_PITCH_RADIANS);
      f.pitch = lerp(f.pitch, wantedPitch, PITCH_EASE);
      f.phase += dt * (TAIL_BEATS_BASE + limited * TAIL_BEATS_PER_SPEED);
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
      j.phase += dt * (JELLY_PULSE_RATE + BEAT_JELLY_RATE * beatKick);
      j.xFraction += dt * j.driftSpeed;
      if (j.xFraction > 1.0 + JELLY_WRAP_MARGIN) j.xFraction = -JELLY_WRAP_MARGIN;
      float pulse = 0.5 + 0.5 * sin(j.phase);
      j.y = j.homeY - JELLY_BOB_HEIGHT * pulse + JELLY_SLOW_ROAM * sin(time * JELLY_ROAM_RATE + j.homeY);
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
    pg.vertex(-20, WORLD_HEIGHT + 20);
    for (float x = -20; x <= worldWidth + 20; x += 40) pg.vertex(x, farFloorY(x));
    pg.vertex(worldWidth + 20, WORLD_HEIGHT + 20);
    pg.endShape(CLOSE);
  }

  void drawNearFloor(PGraphics pg) {
    pg.noStroke();
    pg.fill(floorColour);
    pg.beginShape();
    pg.vertex(-20, WORLD_HEIGHT + 20);
    for (float x = -20; x <= worldWidth + 20; x += 30) pg.vertex(x, floorY(x));
    pg.vertex(worldWidth + 20, WORLD_HEIGHT + 20);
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
  void drawPlants(PGraphics pg, float from, float to) {
    int fogColour = lerpColor(waterTop, waterBottom, 0.55);
    float sway = (KELP_SWAY_BASE + KELP_SWAY_PER_MID * smoothMid + BEAT_SWAY_BOOST * beatKick) * pSway.value;
    for (ReefPlant p : plants) {
      if (p.depth < from || p.depth >= to) continue;
      float x = p.xFraction * worldWidth;
      float baseY = (p.depth < FAR_PLANT_LIMIT) ? farFloorY(x) + 6 : floorY(x) + 8;
      float size = p.height * (KELP_SIZE_FARTHEST + KELP_SIZE_RANGE * p.depth);
      float clarity = KELP_CLARITY_FARTHEST + (1.0 - KELP_CLARITY_FARTHEST) * p.depth;
      pg.pushMatrix();
      pg.translate(x, baseY);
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
      pg.scale(1.0 + CRITTER_BASS_SWELL * smoothBass);
      switch (r.kind) {
        case CRITTER_STAR:    pg.rotate(r.seed); sprites.starfish(pg, r.size, 5, 0, r.colourA, r.colourB); break;
        case CRITTER_URCHIN:  sprites.urchin(pg, r.size, kelpPhase + r.seed, r.colourA, r.colourB); break;
        case CRITTER_ANEMONE: sprites.anemone(pg, r.size, kelpPhase + r.seed, r.colourA, r.colourB, r.colourC); break;
        case CRITTER_SHELL:   pg.rotate(r.seed * 0.3); sprites.shell(pg, r.size, 0.18, r.colourA, r.colourB, 2.4); break;
      }
      pg.popMatrix();
    }
  }

  void drawFishAndJellies(PGraphics pg) {
    for (ReefJelly j : jellies) {
      pg.pushMatrix();
      pg.translate(j.xFraction * worldWidth, j.y);
      sprites.jellyfish(pg, j.size, j.phase, beatKick, jellyBell, jellyGlow, 8);
      pg.popMatrix();
    }
    float bassEffort = constrain(smoothBass * 1.3, 0, 1);
    for (ReefFish f : fish) {
      FishGroup g = f.group;
      float speed = sqrt(f.vx * f.vx + f.vy * f.vy);
      float level = bandLevelFor(g);
      float effort = constrain(speed / (g.cruiseSpeed * 1.4), 0, 1) * 0.7 + 0.3 * bassEffort + 0.4 * f.alarm + BAND_EFFORT * level;
      pg.pushMatrix();
      pg.translate(f.x, f.y);
      pg.scale(1.0 + BAND_SWELL * level);
      if (f.vx >= 0) { pg.rotate(f.pitch); pg.scale(-1, 1); }
      else           { pg.rotate(-f.pitch); }
      sprites.fish(pg, g.look, g.size, f.phase, effort);
      pg.popMatrix();
    }
    if (lureOn) drawLure(pg);
    if (showNames) drawNames(pg);
  }

  // The fishing line comes down from above the screen, with a little sag
  // that swings, and the lure faces the way it is travelling.
  void drawLure(PGraphics pg) {
    final int linePoints = 9;
    float[] xs = new float[linePoints + 1], ys = new float[linePoints + 1];
    for (int i = 0; i <= linePoints; i++) {
      float along = i / float(linePoints);
      xs[i] = lerp(lureX, lureX, along) + LURE_LINE_SAG * sin(along * PI) * sin(time * 1.7);
      ys[i] = lerp(LURE_LINE_TOP_Y, lureY, along);
    }
    pg.noStroke();
    pg.fill(235, 245, 255, 150);
    sprites.ribbon(pg, xs, ys, LURE_LINE_WIDTH, LURE_LINE_WIDTH);
    if (lureGlow > 0.02) {
      pg.fill(255, 240, 180, 90 * lureGlow);
      pg.ellipse(lureX, lureY, LURE_SIZE * (1.6 + lureGlow), LURE_SIZE * (1.6 + lureGlow));
    }
    pg.pushMatrix();
    pg.translate(lureX, lureY);
    if (lureFacingRight) pg.scale(-1, 1);
    sprites.fish(pg, lureLook, LURE_SIZE, lureWiggle, 1.0);
    pg.popMatrix();
  }

  // One name per kind of creature, hung above the first fish of each group.
  void drawNames(PGraphics pg) {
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

  void drawPlankton(PGraphics pg) {
    pg.stroke(220, 240, 255, 70 + 140 * smoothHigh);
    pg.strokeWeight(PLANKTON_SIZE);
    pg.beginShape(POINTS);
    for (int i = 0; i < PLANKTON_COUNT; i++) pg.vertex(planktonX[i], planktonY[i]);
    pg.endShape();
    pg.noStroke();
  }

  // ---- input ---------------------------------------------------------------------------

  void applyController(Controller c) {
    if (c.aJustPressed) startle = 1.0;
    if (c.yJustPressed) showNames = !showNames;
    if (c.xJustPressed) lureOn = !lureOn;
  }
  void handleKey(char k) {
    if (k == 'f' || k == 'F') startle = 1.0;
    else if (k == 'e' || k == 'E') showNames = !showNames;
    else if (k == 'b' || k == 'B') lureOn = !lureOn;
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
      "floor(x) = 880 + 26 sin(.006x) + 15 sin(.017x) + ..."
    };
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A Button", "Startle the reef"),
      new ControllerLayout("X Button", "Lure on / off (B)"),
      new ControllerLayout("Y Button", "Show / hide names (E)")
    };
  }
}

// ======================================================================================
// New Zealand: a temperate rocky reef with golden kelp, snapper and kingfish.
// ======================================================================================
class NZReefScene extends UnderwaterReefScene {
  void configure() {
    title = "New Zealand Reef";
    waterTop = 0xFF127A86; waterBottom = 0xFF042233;
    kelpStalk = 0xFF9A7420; kelpLeaf = 0xFFC9983A;
    floorColour = 0xFF1A2A2B; farFloorColour = 0xFF0B3036; rockColour = 0xFF2A3F3F;
    shaftColour = 0xFFC8F3F0;
    jellyBell = 0x99E6D6FF; jellyGlow = 0xFFD9C8FF;

    FishLook snapper = new FishLook(0.30, 0.55, 0.75, 0.28, 0.28, 0xFFD9707A, 0xFFF4CFC4, 0xFFC4545F);
    FishLook perch   = new FishLook(0.26, 0.50, 0.70, 0.26, 0.24, 0xFFF2894A, 0xFFFFD1A0, 0xFFD0602A);
    FishLook blueCod = new FishLook(0.22, 0.50, 0.60, 0.22, 0.20, 0xFF5E7FA0, 0xFFB5C6D6, 0xFF456482);
    FishLook king    = new FishLook(0.14, 0.50, 0.55, 0.24, 0.20, 0xFF6F8FA6, 0xFFE8EFF4, 0xFFE6C84A);
    king.finHeight = 0.9;
    FishLook dolphin = new FishLook(0.20, 0.45, 0.50, 0.20, 0.28, 0xFF98A6B2, 0xFFE9EEF2, 0xFF7A8794);
    dolphin.finHeight = 0.9;

    //        name,                look,   count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    addGroup("Blue cod",            blueCod,  4,  96,  38, 640, 800, false, false, BAND_BASS, 0.3);
    addGroup("Butterfly perch",     perch,   16,  48,  62, 250, 560, true,  false, BAND_HIGH, 0.6);
    addGroup("Snapper",             snapper, 14,  66,  78, 300, 640, true,  false, BAND_MID,  1.0);
    addGroup("Hector's dolphin",    dolphin,  1, 190,  90, 180, 520, false, false, BAND_HIGH, 0.4);
    addGroup("Yellowtail kingfish", king,     1, 170, 100, 260, 600, false, true,  BAND_BASS, 1.0);

    addForest(34, 380, 620);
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
    waterTop = 0xFF1B6258; waterBottom = 0xFF031820;
    kelpStalk = 0xFF626018; kelpLeaf = 0xFF8C8A2A;
    floorColour = 0xFF18262A; farFloorColour = 0xFF0A2A2C; rockColour = 0xFF263A3E;
    shaftColour = 0xFFD2F5DC;
    jellyBell = 0xAAFF9A6A; jellyGlow = 0xFFFFC09A;

    FishLook salmon  = new FishLook(0.18, 0.50, 0.55, 0.24, 0.20, 0xFF8EA6B4, 0xFFE6EEF2, 0xFF5E7686);
    FishLook herring = new FishLook(0.14, 0.50, 0.60, 0.26, 0.20, 0xFF9CB8C8, 0xFFEAF2F6, 0xFF6C8898);
    FishLook rock    = new FishLook(0.30, 0.55, 0.90, 0.24, 0.25, 0xFFE0782C, 0xFFF3C58E, 0xFFB45614);
    rock.stripes = 3;
    FishLook orca    = new FishLook(0.20, 0.50, 0.60, 0.18, 0.30, 0xFF14181E, 0xFFF2F4F6, 0xFF0C0F14);
    orca.finHeight = 1.7;

    //        name,                look,    count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    addGroup("Yelloweye rockfish", rock,      4,  88,  36, 600, 800, false, false, BAND_BASS, 0.3);
    addGroup("Pacific herring",    herring,  26,  38,  70, 240, 600, true,  false, BAND_HIGH, 0.5);
    addGroup("Pacific salmon",     salmon,   12,  74,  80, 300, 620, true,  false, BAND_MID,  1.0);
    addGroup("Orca",               orca,      1, 360,  96, 220, 560, false, true,  BAND_BASS, 0.1);

    addForest(38, 420, 700);
    for (int i = 0; i < 9; i++) addCritter(CRITTER_STAR, (i + random(0.2, 0.8)) / 9, random(70, 110),
        (i % 3 == 0) ? 0xFF8A4A9A : 0xFFE0792A, 0xFFFFE0B0, 0);
    for (int i = 0; i < 6; i++) addCritter(CRITTER_URCHIN, (i + random(0.3, 0.7)) / 6, random(52, 70), 0xFF8A2A36, 0xFFB84856, 0);
    for (int i = 0; i < 5; i++) addCritter(CRITTER_ANEMONE, (i + random(0.3, 0.7)) / 5, random(80, 120), 0xFFE8E2D6, 0xFFFFF4E6, 0xFFFFFFFF);
    addJelly(0.2, 280, 150); addJelly(0.55, 460, 130); addJelly(0.82, 330, 160);
    addRocks();
  }
}
