import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { ease, frameClock } from '../../core/frame-clock';
import { IScene } from '../../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../../core/param-router';
import { loadSkyboxByName } from '../../core/procedural-skybox';
import { SceneParam } from '../../core/scene-param';
import { Skybox } from '../../core/skybox';
import {
  ADD,
  ARGB,
  BLEND,
  CORNER,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  IMAGE,
  LEFT,
  LINES,
  NORMAL,
  P3D,
  PGraphics,
  PI,
  PImage,
  PShader,
  PVector,
  QUADS,
  QUAD_STRIP,
  TOP,
  TRIANGLE_STRIP,
  TWO_PI,
  abs,
  asin,
  atan2,
  constrain,
  cos,
  dist,
  floor,
  int,
  lerp,
  loadShader,
  map,
  max,
  min,
  println,
  round,
  sin,
  sineHash,
  sq,
  sqrt,
} from '../../processing/index';
import { JavaRandom } from '../../processing/java';
import { discoverSkyboxNames } from '../skybox-picker';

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
export class KartRaceScene extends IScene {
  // ── Track shape ──────────────────────────────────────────────────────────
  static readonly TRACK_SAMPLES = 1440; // points around the loop (about 13 units apart)
  static readonly TRACK_RADIUS = 2600; // a lap is roughly 19,000 units - over half a minute
  static readonly TRACK_HALF_WIDTH = 150; // room for five karts abreast
  static readonly TRACK_HILL_HEIGHT = 70;
  static readonly KERB_WIDTH = 12;
  static readonly KERB_STRIPE_SAMPLES = 4; // samples per kerb colour block
  static readonly TRACK_LIFT = 3; // track sits this far above the terrain under it

  // ── Terrain ──────────────────────────────────────────────────────────────
  // Only a square window of ground around the camera is drawn and animated;
  // it slides along with the race and its edge is hidden by the haze. What
  // the window needs to know about the (much bigger) track comes from a
  // lookup grid covering the whole circuit, filled in once at start-up.
  static readonly TERRAIN_CELLS = 56; // cells per side of the drawn window
  static readonly TERRAIN_CELL_SIZE = 70;
  static readonly TERRAIN_AHEAD_BIAS = 500; // window is centred this far in front of the camera
  static readonly LOOKUP_HALF_CELLS = 86; // lookup grid reaches this many cells out from the centre
  static readonly TERRAIN_NOISE_SCALE = 0.0022;
  static readonly TERRAIN_WAVE_HEIGHT = 260;
  static readonly TERRAIN_FLAT_NEAR = KartRaceScene.TRACK_HALF_WIDTH * 1.3; // fully flat inside this distance of the track
  static readonly TERRAIN_WILD_BEYOND = KartRaceScene.TRACK_HALF_WIDTH * 4.5; // fully music-driven beyond this distance
  static readonly RIPPLE_SPACING = 0.012;
  static readonly RIPPLE_HEIGHT = 34;

  // ── Karts ────────────────────────────────────────────────────────────────
  static readonly KART_COUNT = 6;
  static readonly KART_BASE_SPEED = 520; // world units per second
  static readonly KART_BOOST_SPEED_UP = 1.65;
  static readonly KART_LENGTH = 54;
  static readonly KART_WIDTH = 34;
  static readonly KART_BODY_HEIGHT = 12;
  static readonly WHEEL_SIZE = 14;
  static readonly USABLE_LANE_WIDTH = KartRaceScene.TRACK_HALF_WIDTH - KartRaceScene.KART_WIDTH * 0.7;
  // Lanes run from -1 to +1 across the usable road, so this is "one kart
  // width plus a little air" expressed in lanes.
  static readonly SAME_LANE_GAP = (KartRaceScene.KART_WIDTH * 1.15) / KartRaceScene.USABLE_LANE_WIDTH;
  static readonly CORNER_BRAKING = 9; // how hard a tight corner cuts speed
  static readonly MAX_CORNER_SLOWDOWN = 0.5;
  static readonly FORM_SWING = 0.1; // each driver's pace wanders this much (total) over time
  static readonly FORM_CHANGE_SPEED = 0.04; // how quickly good and bad spells come and go
  static readonly PASSING_DISTANCE = 150; // start moving over when this close behind
  static readonly INSIDE_LINE_PULL = 0.45; // how far a corner drags a kart off its own line (0..1)
  static readonly ALONGSIDE_DISTANCE = KartRaceScene.KART_LENGTH * 1.4; // closer than this along the road = side by side
  static readonly BUMPER_BACK_OFF = 0.97; // boxed in behind a kart: drop to just under its speed
  static readonly MAX_BODY_LEAN = 0.1; // radians of roll while changing lane
  static readonly LEAN_PER_LANE_SPEED = 0.25; // roll per (lane widths per second) of sideways movement
  static readonly LEAN_EASE = 0.08;
  static readonly CATCH_UP_HELP = 0.05; // extra speed for last place, less for others
  static readonly HOP_LAUNCH_SPEED = 95;
  static readonly HOP_GRAVITY = 520;
  static readonly TRAIL_POINTS = 14;
  static readonly DRIVER_DECISIONS_SEED = 202; // driver k rolls its dice from seed + k
  // The race itself (driving, bumping, beats, drops) steps once per 60 Hz
  // logic tick, exactly as it was tuned; drawing slides each kart between its
  // last two tick positions so the karts still glide at 144 fps.
  static readonly RACE_TICK_SECONDS = Math.fround(1 / 60.0);
  static readonly MAX_CATCH_UP_TICKS = 6; // after a hitch, at most this many race steps in one frame

  static readonly DROP_BOOST_SECONDS = 2.6;
  static readonly BEAT_BOOST_SECONDS = 0.8;
  static readonly PAD_BOOST_SECONDS = 0.6;
  static readonly MANUAL_BOOST_SECONDS = 1.6;
  static readonly DROP_LOOKAHEAD_SECONDS = 4;
  static readonly DROP_ARMED_ABOVE = 0.85; // charge level that means "drop is about to land"
  static readonly DROP_FIRED_BELOW = 0.2;
  static readonly FALLBACK_DROP_COOLDOWN_SECONDS = 8;
  static readonly FALLBACK_DROP_BASS = 0.8;
  static readonly FALLBACK_DROP_JUMP = 1.6; // bass must exceed its own recent average by this factor

  // ── Camera ───────────────────────────────────────────────────────────────
  static readonly CAMERA_HOLD_SECONDS = 14;
  static readonly CAMERA_BACK = 300;
  static readonly CAMERA_UP = 135;
  static readonly CAMERA_LOOK_AHEAD = 200;
  static readonly CAMERA_FOLLOW_EASE = 0.08;
  static readonly CAMERA_BASE_FOV = PI / 3.0;
  static readonly CAMERA_BOOST_FOV = 0.3;
  static readonly CAMERA_NEAR = 10;
  static readonly CAMERA_FAR = 7000;
  static readonly HELI_HEIGHT = 620;
  static readonly HELI_RADIUS = 420;
  static readonly HELI_EVERY_NTH_CUT = 3; // every third camera cut is the helicopter view
  static readonly DROP_SHAKE = 14;

  // ── Scenery ──────────────────────────────────────────────────────────────
  static readonly BOOST_PAD_COUNT = 12;
  static readonly BOOST_PAD_SAMPLES = 6; // pad length along the track
  static readonly DEFAULT_SKY = 'auto_nebula'; // generated in code, so always available
  static readonly SKY_TURN_PER_SECOND = 0.012; // slow drift so the sky is never static
  static readonly SKY_BASE_BRIGHTNESS = 150; // 0..255, dimmed so the neon track stays the star
  static readonly SKY_BASS_BRIGHTNESS = 70;
  static readonly SKY_DROP_BRIGHTNESS = 35;
  static readonly HAZE_STARTS_AT = 650; // distance from camera where ground starts fading
  static readonly HAZE_FULL_AT = 1850; // ... and where it has fully dissolved into the sky
  // Powerslides: in a proper corner the kart swings its tail out, throws
  // sparks and smoke, and stores up a boost that fires when it straightens.
  static readonly DRIFT_STARTS_AT_TURN = 0.024; // how sharp the road ahead must be to start sliding (about a fifth of the lap qualifies)
  static readonly DRIFT_ENDS_AT_TURN = 0.016; // ... and how gentle before the slide ends
  static readonly DRIFT_EASE = 0.1;
  static readonly DRIFT_RUNS_WIDE = 0.3; // lanes the kart is carried toward the outside
  static readonly DRIFT_FULL_CHARGE_SECONDS = 1.8;
  static readonly DRIFT_MIN_CHARGE_SECONDS = 0.6; // shorter slides earn nothing
  static readonly DRIFT_EXIT_BOOST_SECONDS = 0.8; // boost for a fully charged slide
  static readonly FRONT_WHEEL_COUNTER_STEER = 0.8;

  // Jumps.
  static readonly RAMP_COUNT = 5;
  static readonly RAMP_SAMPLES = 5; // ramp length along the track
  static readonly RAMP_HEIGHT = 16;
  static readonly RAMP_CLEARANCE_SAMPLES = 24; // keep ramps this far from boost pads
  static readonly RAMP_LAUNCH_SPEED = 250; // upward speed leaving a ramp
  static readonly AIRBORNE_ABOVE = 2; // hop height that counts as "in the air"
  static readonly HARD_LANDING_HEIGHT = 14; // peak height that earns a squash and a dust cloud
  static readonly AIR_PITCH_PER_SPEED = 0.0012; // nose up while rising, down while falling
  static readonly MAX_AIR_PITCH = 0.32;
  static readonly LANDING_SQUASH = 0.3; // how much the body flattens on touchdown

  // Bumping.
  static readonly BUMP_LENGTH = KartRaceScene.KART_LENGTH * 0.95; // closer than this nose to tail = touching
  static readonly BUMP_BOUNCE = 0.85; // lanes per second a side-swipe knocks each kart away
  static readonly BUMP_BOUNCE_FADE = 6; // how quickly that knock dies away (per second)
  static readonly KERB_BOUNCE = 0.45;
  static readonly SHUNT_SLOWDOWN = 0.9; // the kart behind keeps this much of the front kart's speed
  static readonly JOLT_ROLL = 0.2; // radians of body rock from a hit
  static readonly JOLT_FADE = 7;
  static readonly BUMP_SPARK_COOLDOWN_SECONDS = 0.15;

  // Sparks and smoke share one fixed pool, reused round-robin, so heavy
  // moments never allocate (and so never stutter).
  static readonly MAX_PARTICLES = 1400;
  static readonly SPARK_GRAVITY = 420;
  static readonly SPARK_LIFE_SECONDS = 0.45;
  static readonly SPARK_STREAK = 0.035; // spark is drawn as a line this many seconds of travel long
  static readonly SMOKE_LIFE_SECONDS = 0.95;
  static readonly SMOKE_START_SIZE = 6;
  static readonly SMOKE_GROWTH = 20; // units per second
  static readonly SMOKE_OPACITY = 80; // 0..255 at birth
  static readonly DRIFT_SMOKE_CHANCE = 0.2; // chance per rear wheel per race step of a puff
  static readonly SMOKE_TEXTURE_SIZE = 64;
  static readonly SMOKE_RISE = 26;
  static readonly DRIFT_SPARKS_PER_WHEEL = 2;

  // Individuality. Every driver rolls their own value inside each of these
  // ranges once, at the start, so no two react to the same thing in the
  // same way or at the same moment.
  static readonly MIN_HOP_CHANCE = 0.12; // chance of hopping on any one beat
  static readonly MAX_HOP_CHANCE = 0.55;
  static readonly MAX_HOP_DELAY_SECONDS = 0.22; // how late after the beat a hop may come
  static readonly MIN_REACTION_SECONDS = 0.0; // delay before hitting boost on a drop
  static readonly MAX_REACTION_SECONDS = 0.45;
  static readonly MIN_DRIFT_EAGERNESS = 0.75; // above 1 = needs a sharper bend to slide
  static readonly MAX_DRIFT_EAGERNESS = 1.5;
  static readonly MIN_SLIP_ANGLE = 0.3;
  static readonly MAX_SLIP_ANGLE = 0.72;
  static readonly MIN_LOOKAHEAD_SAMPLES = 8; // how early they read a corner
  static readonly MAX_LOOKAHEAD_SAMPLES = 22;
  static readonly MIN_LANE_EASE = 0.022; // lazy or twitchy steering
  static readonly MAX_LANE_EASE = 0.055;
  static readonly MIN_JUMP_POWER = 0.78;
  static readonly MAX_JUMP_POWER = 1.25;
  static readonly JUMP_POWER_LUCK = 0.12; // extra spread on every individual jump
  static readonly MIN_SHOWBOATING = 0.0; // chance of a mid-air trick
  static readonly MAX_SHOWBOATING = 0.9;
  static readonly TRICK_MIN_AIR_SECONDS = 0.6; // tricks only on jumps long enough to finish them

  static readonly FLAME_RINGS = 6; // cross-sections along each exhaust flame
  static readonly FLAME_SIDES = 8;
  static readonly FLAME_RADIUS = 7;
  static readonly FLAME_IDLE_LENGTH = 0.22; // in kart lengths: the small flame when not boosting
  static readonly FLAME_BOOST_LENGTH = 1.1; // extra kart lengths at full boost
  static readonly FLAME_FLICKER_SPEED = 14;

  // Live knobs (controller sticks, keyboard, web sliders via ParamRouter).
  pPace = new SceneParam('pace', 'Race Pace', 0.4, 2.0, 1.0);
  pRelief = new SceneParam('relief', 'Terrain Height', 0.0, 2.5, 1.0);
  pCamera = new SceneParam('camera', 'Camera Distance', 0.5, 2.5, 1.0);
  pRush = new SceneParam('rush', 'Speed Blur', 0.0, 2.0, 1.0);
  params: SceneParam[] = [this.pPace, this.pRelief, this.pCamera, this.pRush];

  // Track, precomputed once. Index = sample number around the loop.
  trackX: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  trackY: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  trackZ: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  forwardX: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  forwardY: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  forwardZ: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  rightX: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  rightZ: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES);
  turnAmount: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES); // signed: positive = bends to the right
  sampleSpacing: Float32Array = new Float32Array(KartRaceScene.TRACK_SAMPLES); // distance to the next sample
  averageSpacing = 0;

  // Whole-circuit lookup grid, per corner: how far it is from the track and
  // the track height there. Filled in once; the track never moves.
  lookupCorners = KartRaceScene.LOOKUP_HALF_CELLS * 2 + 1;
  distanceToTrack: Float32Array[] = Array.from({ length: this.lookupCorners }, () => new Float32Array(this.lookupCorners));
  nearestTrackY: Float32Array[] = Array.from({ length: this.lookupCorners }, () => new Float32Array(this.lookupCorners));
  // The drawn window: this frame's heights, and which lookup cell its first
  // corner sits on (it moves in whole cells so the ground never swims).
  terrainCorners = KartRaceScene.TERRAIN_CELLS + 1;
  terrainY: Float32Array[] = Array.from({ length: this.terrainCorners }, () => new Float32Array(this.terrainCorners));
  windowFirstColumn = 0;
  windowFirstRow = 0;
  terrainFlow = 0;

  karts: Kart[] = new Array<Kart>(KartRaceScene.KART_COUNT).fill(null);
  raceOrder: Int32Array = new Int32Array(KartRaceScene.KART_COUNT); // kart indices, leader first
  padSamples: Int32Array = new Int32Array(KartRaceScene.BOOST_PAD_COUNT);
  rampSamples: Int32Array = new Int32Array(KartRaceScene.RAMP_COUNT); // where each ramp starts
  // Spark colour shows how charged a powerslide is: cool, warm, then hot.
  readonly DRIFT_SPARK_COLOURS: Int32Array = Int32Array.of(app.g.color(90, 220, 255), app.g.color(255, 220, 70), app.g.color(255, 80, 200));

  // Particle pool (see MAX_PARTICLES). Index = slot; a slot is alive while age < life.
  particleX: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleY: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleZ: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleSpeedX: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleSpeedY: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleSpeedZ: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleAge: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleLife: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleSize: Float32Array = new Float32Array(KartRaceScene.MAX_PARTICLES);
  particleColour: Int32Array = new Int32Array(KartRaceScene.MAX_PARTICLES);
  particleIsSmoke: boolean[] = new Array<boolean>(KartRaceScene.MAX_PARTICLES).fill(false);
  nextParticleSlot = 0;
  // Sparks and smoke get their own random generator, and each driver another
  // (see Kart.decisions), so how many sparks fly never changes what a driver
  // decides, and the shared random() sequence is left alone.
  readonly EFFECTS_RANDOM_SEED = 101;
  effectsRandom = new JavaRandom(this.EFFECTS_RANDOM_SEED);
  effectRandomBetween(low: number, high: number): number {
    return low + this.effectsRandom.nextFloat() * (high - low);
  }
  // Which way is "right" and "up" on screen, so smoke puffs can face the camera.
  screenRightX = 0;
  screenRightY = 0;
  screenRightZ = 0;
  screenUpX = 0;
  screenUpY = 0;
  screenUpZ = 0;
  readonly KART_NAMES: string[] = ['VOLT', 'EMBER', 'FIZZ', 'NOVA', 'MOSS', 'PIX'];
  // Each driver is good at something different, so the order keeps changing
  // with the road: the quick ones on the straights give it back in the bends.
  //                                    VOLT  EMBER FIZZ  NOVA  MOSS  PIX
  readonly KART_STRAIGHT_PACE: Float32Array = Float32Array.of(1.07, 0.93, 1.0, 1.12, 0.88, 1.03); // top speed, 1 = average
  readonly KART_CORNER_CAUTION: Float32Array = Float32Array.of(1.25, 0.7, 1.0, 1.45, 0.55, 0.85); // braking for bends, lower = braver
  readonly KART_BOOST_KICK: Float32Array = Float32Array.of(1.0, 1.1, 0.92, 0.95, 1.15, 1.05); // how much a boost gives them
  readonly KART_COLOURS: Int32Array = Int32Array.of(
    app.g.color(60, 220, 255),
    app.g.color(255, 110, 40),
    app.g.color(255, 70, 190),
    app.g.color(250, 230, 70),
    app.g.color(90, 240, 120),
    app.g.color(170, 120, 255),
  );

  worldBuffer!: PGraphics; // 3D world renders here, then goes through the shader
  // Sky: any installed skybox (venue packs or the generated auto_* ones).
  sky = new Skybox();
  skyNames!: string[];
  skyIndex = -1; // -1 = not chosen yet
  skyFailed = false; // true = fall back to the plain colour sky
  skyTurn = 0;
  readonly HAZE_COLOUR = app.g.color(46, 20, 78); // the colour distant ground fades into
  rushShader!: PShader;
  smokeTexture!: PImage; // soft round blob, made in code - gives smoke its fuzzy edge
  shaderFailed = false;

  raceSeconds = 0; // this scene's own clock for looks (separate from the global sceneSeconds())
  raceTickSeconds = 0; // the race's own clock, counted in whole logic ticks
  lastRaceTick = -1; // logic tick the race last stepped on (-1 = not yet)
  secondsSinceRaceStep = 0;
  beatPulse = 0; // 1 on a beat, fades out
  dropCharge = 0;
  previousDropCharge = 0;
  slowBass = 0;
  secondsSinceDrop = 100;
  dropFlash = 0; // 1 at a drop, fades out
  cameraShake = 0;
  screenBoost = 0; // smoothed boost of the camera kart, feeds FOV + shader

  cameraKart = 0;
  cameraCuts = 0;
  helicopterView = false;
  secondsOnCamera = 0;
  eyeX = 0;
  eyeY = 0;
  eyeZ = 0;
  lookX = 0;
  lookY = 0;
  lookZ = 0;
  cameraPlaced = false;

  // Two independent sound bars per row. Ramp clearance leaves room after each pad.
  static readonly BAR_OFFSET = 16;
  static readonly BAR_LANE = 0.55;
  barReadyAt: Float32Array = new Float32Array(2 * KartRaceScene.BOOST_PAD_COUNT);
  trackReady = false;

  ensureTrack(): void {
    if (this.trackReady) return;
    this.buildTrack();
    this.measureTerrainAgainstTrack();
    for (let pad = 0; pad < KartRaceScene.BOOST_PAD_COUNT; pad++) {
      this.padSamples[pad] = int(((pad + 0.5) * KartRaceScene.TRACK_SAMPLES) / KartRaceScene.BOOST_PAD_COUNT);
    }
    for (let ramp = 0; ramp < KartRaceScene.RAMP_COUNT; ramp++) {
      let sample = int(((ramp + 0.8) * KartRaceScene.TRACK_SAMPLES) / KartRaceScene.RAMP_COUNT) % KartRaceScene.TRACK_SAMPLES;
      while (!this.clearOfScenery(sample)) sample = (sample + 1) % KartRaceScene.TRACK_SAMPLES;
      this.rampSamples[ramp] = sample;
    }
    this.resetRace();
    this.trackReady = true;
  }

  // ── Setup ────────────────────────────────────────────────────────────────

  // A long, lumpy loop: a big circle whose radius and height wobble with
  // several sine waves of different lengths, giving fast sweepers, esses,
  // tighter bends and rolling hills. Because the radius only ever wobbles
  // in and out, the road can never cross itself.
  buildTrack(): void {
    for (let i = 0; i < KartRaceScene.TRACK_SAMPLES; i++) {
      const angle = Math.fround((TWO_PI * i) / KartRaceScene.TRACK_SAMPLES);
      const radius =
        KartRaceScene.TRACK_RADIUS *
        (1 +
          0.2 * sin(2 * angle + 0.6) +
          0.13 * sin(3 * angle + 2.1) +
          0.08 * sin(5 * angle) +
          0.05 * sin(8 * angle + 1.3) +
          0.025 * sin(13 * angle + 4.0));
      const height =
        KartRaceScene.TRACK_HILL_HEIGHT * 1.3 * sin(3 * angle + 1.0) +
        KartRaceScene.TRACK_HILL_HEIGHT * 0.9 * sin(5 * angle) +
        KartRaceScene.TRACK_HILL_HEIGHT * 0.5 * sin(9 * angle + 2.0);
      this.trackX[i] = Math.fround(radius) * cos(angle);
      this.trackZ[i] = Math.fround(radius) * sin(angle);
      this.trackY[i] = -height;
    }
    let totalLength = 0;
    for (let i = 0; i < KartRaceScene.TRACK_SAMPLES; i++) {
      const next = (i + 1) % KartRaceScene.TRACK_SAMPLES;
      const previous = (i + KartRaceScene.TRACK_SAMPLES - 1) % KartRaceScene.TRACK_SAMPLES;
      const ahead = new PVector(
        this.trackX[next] - this.trackX[previous],
        this.trackY[next] - this.trackY[previous],
        this.trackZ[next] - this.trackZ[previous],
      );
      ahead.normalize();
      this.forwardX[i] = ahead.x;
      this.forwardY[i] = ahead.y;
      this.forwardZ[i] = ahead.z;
      const flatLength = sqrt(ahead.x * ahead.x + ahead.z * ahead.z);
      this.rightX[i] = ahead.z / flatLength;
      this.rightZ[i] = -ahead.x / flatLength;
      this.sampleSpacing[i] = dist(this.trackX[i], this.trackY[i], this.trackZ[i], this.trackX[next], this.trackY[next], this.trackZ[next]);
      totalLength = Math.fround(totalLength + this.sampleSpacing[i]);
    }
    this.averageSpacing = Math.fround(totalLength / KartRaceScene.TRACK_SAMPLES);
    for (let i = 0; i < KartRaceScene.TRACK_SAMPLES; i++) {
      const next = (i + 1) % KartRaceScene.TRACK_SAMPLES;
      this.turnAmount[i] =
        (this.forwardX[next] - this.forwardX[i]) * this.rightX[i] + (this.forwardZ[next] - this.forwardZ[i]) * this.rightZ[i];
    }
  }

  // World position of a lookup-grid corner (the grid is centred on the origin).
  lookupX(column: number): number {
    return (column - KartRaceScene.LOOKUP_HALF_CELLS) * KartRaceScene.TERRAIN_CELL_SIZE;
  }
  lookupZ(row: number): number {
    return (row - KartRaceScene.LOOKUP_HALF_CELLS) * KartRaceScene.TERRAIN_CELL_SIZE;
  }
  // Ground far outside the circuit reuses the values at the grid's edge.
  insideLookup(cell: number): number {
    return constrain(cell, 0, this.lookupCorners - 1);
  }

  // The track never moves, so "how close is this bit of ground to the road"
  // is worked out once here instead of every frame.
  measureTerrainAgainstTrack(): void {
    for (let column = 0; column < this.lookupCorners; column++) {
      for (let row = 0; row < this.lookupCorners; row++) {
        const x = this.lookupX(column);
        const z = this.lookupZ(row);
        let closest = Number.MAX_VALUE;
        let closestSample = 0;
        for (let i = 0; i < KartRaceScene.TRACK_SAMPLES; i++) {
          const dx = Math.fround(this.trackX[i] - x);
          const dz = Math.fround(this.trackZ[i] - z);
          const squared = Math.fround(Math.fround(dx * dx) + Math.fround(dz * dz)); // 32 bits: ties go to the first sample
          if (squared < closest) {
            closest = squared;
            closestSample = i;
          }
        }
        this.distanceToTrack[column][row] = sqrt(closest);
        this.nearestTrackY[column][row] = this.trackY[closestSample];
      }
    }
  }

  // Shortest way round the loop between two samples.
  samplesApart(a: number, b: number): number {
    const apart = abs(a - b) % KartRaceScene.TRACK_SAMPLES;
    return min(apart, KartRaceScene.TRACK_SAMPLES - apart);
  }

  clearOfScenery(sample: number): boolean {
    for (const pad of this.padSamples) if (this.samplesApart(sample, pad) < KartRaceScene.RAMP_CLEARANCE_SAMPLES) return false;
    return true;
  }

  // How far a ramp lifts the road at this point of the lap (0 off a ramp).
  rampLiftAt(trackPosition: number): number {
    for (const start of this.rampSamples) {
      const into = (trackPosition - start + KartRaceScene.TRACK_SAMPLES) % KartRaceScene.TRACK_SAMPLES;
      if (into < KartRaceScene.RAMP_SAMPLES) return (KartRaceScene.RAMP_HEIGHT * into) / KartRaceScene.RAMP_SAMPLES;
    }
    return 0;
  }

  resetRace(): void {
    for (let k = 0; k < KartRaceScene.KART_COUNT; k++) {
      this.karts[k] = new Kart(this, k);
      this.raceOrder[k] = k;
    }
    this.cameraPlaced = false;
    this.secondsOnCamera = 0;
    this.helicopterView = false;
  }

  // Generate the default sky before the first race, on the GL thread.
  needsWarmUp(): boolean {
    return true;
  }
  warmUp(pg: PGraphics): void {
    this.ensureTrack();
    this.ensureResources(pg);
    // Processing allocates buffers, uploads textures and compiles shaders on
    // first draw. Render a stationary grid without advancing any race ticks.
    for (const kart of this.karts) kart.placeForDrawing(0);
    this.updateCamera(0);
    this.updateTerrain(0);
    const previousTurn = this.skyTurn;
    pg.beginDraw();
    try {
      this.renderRace(pg);
    } finally {
      this.skyTurn = previousTurn;
      this.cameraPlaced = false;
      pg.endDraw();
    }
  }

  ensureResources(pg: PGraphics): void {
    if (this.worldBuffer == null || this.worldBuffer.width !== pg.width || this.worldBuffer.height !== pg.height) {
      this.worldBuffer = app.createGraphics(pg.width, pg.height, P3D);
      this.worldBuffer.smooth(4);
    }
    if (this.smokeTexture == null) this.smokeTexture = this.makeSmokeTexture();
    if (this.skyIndex < 0) {
      this.skyNames = discoverSkyboxNames();
      let wanted = 0;
      for (let i = 0; i < this.skyNames.length; i++) if (this.skyNames[i] === KartRaceScene.DEFAULT_SKY) wanted = i;
      this.loadSky(wanted);
    }
    if (this.rushShader == null && !this.shaderFailed) {
      try {
        this.rushShader = loadShader('kart_rush.glsl');
      } catch (t) {
        // The race still looks fine unshaded - never let a shader problem
        // take the whole scene down.
        this.shaderFailed = true;
        println('[KartRace] kart_rush.glsl unavailable, running without it: ' + t.message);
      }
    }
  }

  // White disc that is solid in the middle and fades smoothly to nothing
  // at the rim. Tinted and stretched over each smoke puff.
  makeSmokeTexture(): PImage {
    const blob = app.createImage(KartRaceScene.SMOKE_TEXTURE_SIZE, KartRaceScene.SMOKE_TEXTURE_SIZE, ARGB);
    blob.loadPixels();
    const centre = (KartRaceScene.SMOKE_TEXTURE_SIZE - 1) / 2.0;
    for (let row = 0; row < KartRaceScene.SMOKE_TEXTURE_SIZE; row++) {
      for (let column = 0; column < KartRaceScene.SMOKE_TEXTURE_SIZE; column++) {
        const fromCentre = dist(column, row, centre, centre) / centre; // 0 middle, 1 rim
        const solid = constrain(1 - fromCentre, 0, 1);
        blob.pixels[row * KartRaceScene.SMOKE_TEXTURE_SIZE + column] = app.g.color(255, 255, 255, 255 * solid * solid);
      }
    }
    blob.updatePixels();
    return blob;
  }

  loadSky(index: number): void {
    if (this.skyNames == null || this.skyNames.length === 0) {
      this.skyIndex = 0;
      this.skyFailed = true;
      return;
    }
    this.skyIndex = ((index % this.skyNames.length) + this.skyNames.length) % this.skyNames.length;
    try {
      this.sky = new Skybox();
      loadSkyboxByName(this.sky, this.skyNames[this.skyIndex]);
      this.skyFailed = !this.sky.loaded;
    } catch (t) {
      this.skyFailed = true; // plain colour sky still works
      println('[KartRace] sky ' + this.skyNames[this.skyIndex] + ' unavailable: ' + t.message);
    }
  }

  nextSky(): void {
    this.loadSky(this.skyIndex + 1);
  }

  // ── Per-frame ────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    this.ensureTrack();
    this.ensureResources(pg);

    // Looks (glows, flames, camera, sparks) move by the shared frame clock.
    const frameSeconds = Math.fround(constrain(frameClock.frameSeconds, 0.001, 0.05));
    this.raceSeconds = Math.fround(this.raceSeconds + frameSeconds);

    // The race steps once for every logic tick since the last frame (none on
    // most frames at 144 fps, one at 60, a few after a hitch). The first
    // frame after entering races the current tick only; tick 0 means no tick
    // (and no audio analysis) has run yet, so there is nothing to race.
    if (this.lastRaceTick < 0) this.lastRaceTick = max(0, app.config.logicalFrameCount - 1);
    const ticksDue = constrain(app.config.logicalFrameCount - this.lastRaceTick, 0, KartRaceScene.MAX_CATCH_UP_TICKS);
    this.lastRaceTick = app.config.logicalFrameCount;
    for (let step = 0; step < ticksDue; step++) this.stepRace(step === ticksDue - 1);
    this.secondsSinceRaceStep = ticksDue > 0 ? 0 : this.secondsSinceRaceStep + frameSeconds;
    const betweenTicks = constrain(this.secondsSinceRaceStep / KartRaceScene.RACE_TICK_SECONDS, 0, 1);
    for (const kart of this.karts) kart.placeForDrawing(betweenTicks);

    this.fadeMusicFlashes(frameSeconds);
    this.updateParticles(frameSeconds);
    this.updateCamera(frameSeconds);
    this.updateTerrain(frameSeconds); // after the camera: the ground window follows it

    this.renderRace(pg);
  }

  renderRace(pg: PGraphics): void {
    this.worldBuffer.beginDraw();
    try {
      this.drawWorld(this.worldBuffer);
    } finally {
      this.worldBuffer.endDraw(); // never leave the buffer mid-draw if a draw call throws
    }

    // Blit the world through the speed shader, then HUD on top (unshaded).
    pg.camera();
    pg.perspective();
    pg.noLights();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.background(0);
    const useShader = this.rushShader != null;
    if (useShader) {
      this.rushShader.set('u_boost', constrain(this.screenBoost + this.dropFlash * 0.5, 0, 1));
      this.rushShader.set('u_bass', constrain(app.analyzer.bass, 0, 1));
      this.rushShader.set('u_intensity', this.pRush.value);
      this.rushShader.set('u_time', this.raceSeconds);
      pg.shader(this.rushShader);
    }
    pg.image(this.worldBuffer, 0, 0);
    if (useShader) pg.resetShader();
    this.drawHud(pg);
    pg.hint(ENABLE_DEPTH_TEST);
  }

  // fps-tick: one race step per 60 Hz logic tick (see drawScene)
  stepRace(latestTick: boolean): void {
    for (const kart of this.karts) kart.startTick();
    this.listenToMusic(latestTick);
    this.updateRace(KartRaceScene.RACE_TICK_SECONDS);
    this.raceTickSeconds = Math.fround(this.raceTickSeconds + KartRaceScene.RACE_TICK_SECONDS);
  }

  fadeMusicFlashes(frameSeconds: number): void {
    this.beatPulse = max(0, this.beatPulse - frameSeconds * 3);
    this.dropFlash = max(0, this.dropFlash - frameSeconds * 0.7);
    this.cameraShake = max(0, this.cameraShake - frameSeconds * KartRaceScene.DROP_SHAKE);
  }

  // Runs on race steps. The analyser only holds the latest tick, so a beat
  // counts only on the step for that tick, never twice when catching up.
  listenToMusic(latestTick: boolean): void {
    const beat = app.analyzer.isBeat && latestTick;
    if (beat) {
      this.beatPulse = 1;
      for (const kart of this.karts) kart.hearBeat();
      this.karts[this.raceOrder[KartRaceScene.KART_COUNT - 1]].boost(KartRaceScene.BEAT_BOOST_SECONDS); // last place gets a push
    }
    this.secondsSinceDrop = Math.fround(this.secondsSinceDrop + KartRaceScene.RACE_TICK_SECONDS);
    this.slowBass = lerp(this.slowBass, app.analyzer.bass, 0.02);

    // Predicted drops (file playback only - live input cannot look ahead).
    this.previousDropCharge = this.dropCharge;
    const canPredict = app.dropPredictor != null && app.audio != null && !app.audio.isDeviceInput();
    this.dropCharge = canPredict ? app.dropPredictor.imminentDropFactor(app.audio.getPosition(), KartRaceScene.DROP_LOOKAHEAD_SECONDS) : 0;
    const predictedDropLanded =
      this.previousDropCharge > KartRaceScene.DROP_ARMED_ABOVE && this.dropCharge < KartRaceScene.DROP_FIRED_BELOW;

    // Fallback for live input and unpredicted moments: a beat where the bass
    // suddenly towers over its own recent average.
    const bassSlam =
      beat &&
      app.analyzer.bass > KartRaceScene.FALLBACK_DROP_BASS &&
      app.analyzer.bass > this.slowBass * KartRaceScene.FALLBACK_DROP_JUMP &&
      this.secondsSinceDrop > KartRaceScene.FALLBACK_DROP_COOLDOWN_SECONDS;

    if (predictedDropLanded || bassSlam) this.fireDrop();
  }

  fireDrop(): void {
    this.secondsSinceDrop = 0;
    this.dropFlash = 1;
    this.cameraShake = KartRaceScene.DROP_SHAKE;
    for (const kart of this.karts) kart.boostAfterReacting(KartRaceScene.DROP_BOOST_SECONDS);
    this.cutCameraTo(this.raceOrder[0], false); // drops always show the leader, up close
  }

  updateRace(frameSeconds: number): void {
    for (const kart of this.karts) kart.update(frameSeconds);
    this.resolveBumps();

    // Race order, leader first (insertion sort - six karts).
    for (let i = 1; i < KartRaceScene.KART_COUNT; i++) {
      const moving = this.raceOrder[i];
      let slot = i - 1;
      while (slot >= 0 && this.karts[this.raceOrder[slot]].distanceRaced() < this.karts[moving].distanceRaced()) {
        this.raceOrder[slot + 1] = this.raceOrder[slot];
        slot--;
      }
      this.raceOrder[slot + 1] = moving;
    }
    for (let place = 0; place < KartRaceScene.KART_COUNT; place++) this.karts[this.raceOrder[place]].place = place;
  }

  // Karts are solid. Any two that overlap are pushed apart along whichever
  // direction they overlap least: side by side they bounce off sideways,
  // nose to tail the one behind is checked and the one in front is shunted.
  resolveBumps(): void {
    for (let first = 0; first < KartRaceScene.KART_COUNT; first++) {
      for (let second = first + 1; second < KartRaceScene.KART_COUNT; second++) {
        const a = this.karts[first];
        const b = this.karts[second];
        const along = a.samplesAhead(b) * this.averageSpacing; // positive: b is in front of a
        const across = (b.lane - a.lane) * KartRaceScene.USABLE_LANE_WIDTH; // positive: b is to the right of a
        if (abs(along) >= KartRaceScene.BUMP_LENGTH || abs(across) >= KartRaceScene.KART_WIDTH) continue;
        if (abs(a.hopHeight - b.hopHeight) > KartRaceScene.KART_BODY_HEIGHT * 2.5) continue; // one is jumping over the other

        const overlapAcross = KartRaceScene.KART_WIDTH - abs(across);

        const overlapAlong = KartRaceScene.BUMP_LENGTH - abs(along);
        if (overlapAcross / KartRaceScene.KART_WIDTH < overlapAlong / KartRaceScene.BUMP_LENGTH) {
          const bIsOnThe = across > 0 || (across === 0 && b.index > a.index) ? 1 : -1;
          const push = overlapAcross / KartRaceScene.USABLE_LANE_WIDTH / 2;
          a.knockSideways(-bIsOnThe, push);
          b.knockSideways(bIsOnThe, push);
        } else {
          const behind = along > 0 ? a : b;
          const inFront = along > 0 ? b : a;
          behind.trackPosition -= overlapAlong / this.averageSpacing;
          if (behind.trackPosition < 0) {
            behind.trackPosition += KartRaceScene.TRACK_SAMPLES;
            behind.lap--;
          }
          const closingSpeed = behind.speed;
          behind.speed = min(behind.speed, inFront.speed * KartRaceScene.SHUNT_SLOWDOWN);
          inFront.speed = max(inFront.speed, closingSpeed * 0.98);
        }
        a.refreshPlacement();
        b.refreshPlacement();
        if (a.secondsSinceBump > KartRaceScene.BUMP_SPARK_COOLDOWN_SECONDS) {
          a.secondsSinceBump = 0;
          b.secondsSinceBump = 0;
          this.emitSparkBurst(
            (a.x + b.x) / 2,
            (a.y + b.y) / 2 - KartRaceScene.KART_BODY_HEIGHT,
            (a.z + b.z) / 2,
            14,
            app.g.color(255, 235, 170),
          );
        }
      }
    }
  }

  // ── Sparks and smoke ─────────────────────────────────────────────────────

  emitParticle(
    smoke: boolean,
    x: number,
    y: number,
    z: number,
    speedX: number,
    speedY: number,
    speedZ: number,
    life: number,
    size: number,
    colour: number,
  ): void {
    const slot = this.nextParticleSlot;
    this.nextParticleSlot = (this.nextParticleSlot + 1) % KartRaceScene.MAX_PARTICLES; // oldest slot gets reused
    this.particleIsSmoke[slot] = smoke;
    this.particleX[slot] = x;
    this.particleY[slot] = y;
    this.particleZ[slot] = z;
    this.particleSpeedX[slot] = speedX;
    this.particleSpeedY[slot] = speedY;
    this.particleSpeedZ[slot] = speedZ;
    this.particleAge[slot] = 0;
    this.particleLife[slot] = life;
    this.particleSize[slot] = size;
    this.particleColour[slot] = colour;
  }

  emitSparkBurst(x: number, y: number, z: number, count: number, colour: number): void {
    for (let i = 0; i < count; i++) {
      this.emitParticle(
        false,
        x,
        y,
        z,
        this.effectRandomBetween(-170, 170),
        this.effectRandomBetween(-220, -40),
        this.effectRandomBetween(-170, 170),
        KartRaceScene.SPARK_LIFE_SECONDS * this.effectRandomBetween(0.6, 1.2),
        0,
        colour,
      );
    }
  }

  emitSmokePuff(x: number, y: number, z: number, count: number, spread: number): void {
    for (let i = 0; i < count; i++) {
      const shade = this.effectRandomBetween(150, 215);
      this.emitParticle(
        true,
        x + this.effectRandomBetween(-spread, spread),
        y,
        z + this.effectRandomBetween(-spread, spread),
        this.effectRandomBetween(-spread, spread),
        -this.effectRandomBetween(5, 25),
        this.effectRandomBetween(-spread, spread),
        KartRaceScene.SMOKE_LIFE_SECONDS * this.effectRandomBetween(0.7, 1.2),
        KartRaceScene.SMOKE_START_SIZE * this.effectRandomBetween(0.7, 1.3),
        app.g.color(shade, shade, shade + 20),
      );
    }
  }

  updateParticles(frameSeconds: number): void {
    for (let slot = 0; slot < KartRaceScene.MAX_PARTICLES; slot++) {
      if (this.particleAge[slot] >= this.particleLife[slot]) continue;
      this.particleAge[slot] += frameSeconds;
      this.particleX[slot] += this.particleSpeedX[slot] * frameSeconds;
      this.particleY[slot] += this.particleSpeedY[slot] * frameSeconds;
      this.particleZ[slot] += this.particleSpeedZ[slot] * frameSeconds;
      if (this.particleIsSmoke[slot]) {
        const slowing = max(0, 1 - 2 * frameSeconds); // smoke hangs where it was left
        this.particleSpeedX[slot] *= slowing;
        this.particleSpeedZ[slot] *= slowing;
        this.particleSpeedY[slot] = -KartRaceScene.SMOKE_RISE;
        this.particleSize[slot] += KartRaceScene.SMOKE_GROWTH * frameSeconds;
      } else {
        this.particleSpeedY[slot] += KartRaceScene.SPARK_GRAVITY * frameSeconds; // +Y is down
      }
    }
  }

  // Soft round puffs: each is a square facing the camera, wearing the
  // fuzzy-edged blob texture, fading and swelling as it ages.
  drawSmoke(world: PGraphics): void {
    if (this.smokeTexture == null) return;
    world.noStroke();
    world.textureMode(NORMAL);
    world.beginShape(QUADS);
    world.texture(this.smokeTexture);
    for (let slot = 0; slot < KartRaceScene.MAX_PARTICLES; slot++) {
      if (!this.particleIsSmoke[slot] || this.particleAge[slot] >= this.particleLife[slot]) continue;
      const lifeLeft = 1 - this.particleAge[slot] / this.particleLife[slot];
      const half = this.particleSize[slot];
      world.tint(this.particleColour[slot], KartRaceScene.SMOKE_OPACITY * lifeLeft);
      const x = this.particleX[slot];
      const y = this.particleY[slot];
      const z = this.particleZ[slot];
      for (let corner = 0; corner < 4; corner++) {
        const textureAcross = corner === 0 || corner === 3 ? 0 : 1;
        const textureDown = corner < 2 ? 0 : 1;
        const acrossScreen = (textureAcross * 2 - 1) * half;
        const upScreen = (textureDown * 2 - 1) * half;
        world.vertex(
          x + this.screenRightX * acrossScreen + this.screenUpX * upScreen,
          y + this.screenRightY * acrossScreen + this.screenUpY * upScreen,
          z + this.screenRightZ * acrossScreen + this.screenUpZ * upScreen,
          textureAcross,
          textureDown,
        );
      }
    }
    world.endShape();
    world.noTint();
    world.textureMode(IMAGE); // what Skybox.draw and everything else expects
  }

  // Sparks are short bright streaks along their direction of travel.
  drawSparks(world: PGraphics): void {
    world.strokeWeight(2);
    world.beginShape(LINES);
    for (let slot = 0; slot < KartRaceScene.MAX_PARTICLES; slot++) {
      if (this.particleIsSmoke[slot] || this.particleAge[slot] >= this.particleLife[slot]) continue;
      const lifeLeft = 1 - this.particleAge[slot] / this.particleLife[slot];
      world.stroke(this.particleColour[slot], 255 * lifeLeft);
      world.vertex(this.particleX[slot], this.particleY[slot], this.particleZ[slot]);
      world.vertex(
        this.particleX[slot] - this.particleSpeedX[slot] * KartRaceScene.SPARK_STREAK,
        this.particleY[slot] - this.particleSpeedY[slot] * KartRaceScene.SPARK_STREAK,
        this.particleZ[slot] - this.particleSpeedZ[slot] * KartRaceScene.SPARK_STREAK,
      );
    }
    world.endShape();
    world.noStroke();
  }

  updateTerrain(frameSeconds: number): void {
    this.terrainFlow = Math.fround(this.terrainFlow + frameSeconds * (0.12 + app.analyzer.bass * 0.9));
    const waveHeight = KartRaceScene.TERRAIN_WAVE_HEIGHT * this.pRelief.value * (0.35 + app.analyzer.bass * 1.4);
    const rippleHeight = KartRaceScene.RIPPLE_HEIGHT * app.analyzer.mid * this.pRelief.value;

    // Slide the window so it sits around the camera, a little ahead of it.
    const viewX = this.lookX - this.eyeX;
    const viewZ = this.lookZ - this.eyeZ;
    const viewLength = max(1, sqrt(viewX * viewX + viewZ * viewZ));
    const centreX = this.eyeX + (viewX / viewLength) * KartRaceScene.TERRAIN_AHEAD_BIAS;
    const centreZ = this.eyeZ + (viewZ / viewLength) * KartRaceScene.TERRAIN_AHEAD_BIAS;
    this.windowFirstColumn =
      round(centreX / KartRaceScene.TERRAIN_CELL_SIZE) + KartRaceScene.LOOKUP_HALF_CELLS - int(KartRaceScene.TERRAIN_CELLS / 2);
    this.windowFirstRow =
      round(centreZ / KartRaceScene.TERRAIN_CELL_SIZE) + KartRaceScene.LOOKUP_HALF_CELLS - int(KartRaceScene.TERRAIN_CELLS / 2);

    for (let column = 0; column < this.terrainCorners; column++) {
      for (let row = 0; row < this.terrainCorners; row++) {
        const lookupColumn = this.windowFirstColumn + column;
        const lookupRow = this.windowFirstRow + row;
        const fromTrack = this.distanceToTrack[this.insideLookup(lookupColumn)][this.insideLookup(lookupRow)];
        let wildness = constrain(
          (fromTrack - KartRaceScene.TERRAIN_FLAT_NEAR) / (KartRaceScene.TERRAIN_WILD_BEYOND - KartRaceScene.TERRAIN_FLAT_NEAR),
          0,
          1,
        );
        wildness = wildness * wildness * (3 - 2 * wildness); // ease in and out
        const waves =
          (app.noise(
            Math.fround(this.lookupX(lookupColumn) * Math.fround(KartRaceScene.TERRAIN_NOISE_SCALE)) + 50,
            Math.fround(this.lookupZ(lookupRow) * Math.fround(KartRaceScene.TERRAIN_NOISE_SCALE)) + Math.fround(this.terrainFlow),
          ) -
            0.35) *
          waveHeight;
        const ripples = sin(fromTrack * KartRaceScene.RIPPLE_SPACING - this.raceSeconds * 3) * rippleHeight;
        const roadside = this.nearestTrackY[this.insideLookup(lookupColumn)][this.insideLookup(lookupRow)] + KartRaceScene.TRACK_LIFT;
        this.terrainY[column][row] = lerp(roadside, -(waves + ripples), wildness);
      }
    }
  }

  // ── Camera ───────────────────────────────────────────────────────────────

  cutCameraTo(kartIndex: number, helicopter: boolean): void {
    this.cameraKart = kartIndex;
    this.helicopterView = helicopter;
    this.secondsOnCamera = 0;
    this.cameraCuts++;
  }

  nextCamera(): void {
    const helicopter = (this.cameraCuts + 1) % KartRaceScene.HELI_EVERY_NTH_CUT === 0;
    this.cutCameraTo((this.cameraKart + 1) % KartRaceScene.KART_COUNT, helicopter);
  }

  updateCamera(frameSeconds: number): void {
    this.secondsOnCamera = Math.fround(this.secondsOnCamera + frameSeconds);
    if (this.secondsOnCamera > KartRaceScene.CAMERA_HOLD_SECONDS) this.nextCamera();

    const star = this.karts[this.cameraKart];
    let wantEyeX: number;
    let wantEyeY: number;
    let wantEyeZ: number;
    if (this.helicopterView) {
      const orbit = this.raceSeconds * 0.25;
      wantEyeX = star.x + cos(orbit) * KartRaceScene.HELI_RADIUS * this.pCamera.value;
      wantEyeZ = star.z + sin(orbit) * KartRaceScene.HELI_RADIUS * this.pCamera.value;
      wantEyeY = star.y - KartRaceScene.HELI_HEIGHT * this.pCamera.value;
    } else {
      const back = KartRaceScene.CAMERA_BACK * this.pCamera.value * (1 + star.boostLevel * 0.25);
      wantEyeX = star.x - star.headingX * back;
      wantEyeZ = star.z - star.headingZ * back;
      wantEyeY = star.y - KartRaceScene.CAMERA_UP * this.pCamera.value;
    }
    const wantLookX = star.x + star.headingX * KartRaceScene.CAMERA_LOOK_AHEAD;
    const wantLookY = star.y - KartRaceScene.KART_BODY_HEIGHT;
    const wantLookZ = star.z + star.headingZ * KartRaceScene.CAMERA_LOOK_AHEAD;

    if (!this.cameraPlaced) {
      this.eyeX = wantEyeX;
      this.eyeY = wantEyeY;
      this.eyeZ = wantEyeZ;
      this.lookX = wantLookX;
      this.lookY = wantLookY;
      this.lookZ = wantLookZ;
      this.cameraPlaced = true;
    }
    // Easing (rather than snapping) turns every camera cut into a swoop.
    this.eyeX = lerp(this.eyeX, wantEyeX, ease(KartRaceScene.CAMERA_FOLLOW_EASE));
    this.eyeY = lerp(this.eyeY, wantEyeY, ease(KartRaceScene.CAMERA_FOLLOW_EASE));
    this.eyeZ = lerp(this.eyeZ, wantEyeZ, ease(KartRaceScene.CAMERA_FOLLOW_EASE));
    this.lookX = lerp(this.lookX, wantLookX, ease(KartRaceScene.CAMERA_FOLLOW_EASE * 2));
    this.lookY = lerp(this.lookY, wantLookY, ease(KartRaceScene.CAMERA_FOLLOW_EASE * 2));
    this.lookZ = lerp(this.lookZ, wantLookZ, ease(KartRaceScene.CAMERA_FOLLOW_EASE * 2));

    this.screenBoost = lerp(this.screenBoost, this.helicopterView ? 0 : star.boostLevel, ease(0.1));
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  drawWorld(world: PGraphics): void {
    // Night sky that warms up with the bass and flashes on a drop.
    world.background(
      8 + app.analyzer.bass * 22 + this.dropFlash * 60,
      6 + this.dropFlash * 30,
      26 + app.analyzer.bass * 30 + this.dropFlash * 40,
    );
    world.hint(ENABLE_DEPTH_TEST);

    const shakeX = (app.noise(this.raceSeconds * 30) - 0.5) * 2 * this.cameraShake;
    const shakeY = (app.noise(this.raceSeconds * 30 + 99) - 0.5) * 2 * this.cameraShake;
    world.camera(this.eyeX + shakeX, this.eyeY + shakeY, this.eyeZ, this.lookX, this.lookY, this.lookZ, 0, 1, 0);
    world.perspective(
      KartRaceScene.CAMERA_BASE_FOV + this.screenBoost * KartRaceScene.CAMERA_BOOST_FOV,
      world.width / world.height,
      KartRaceScene.CAMERA_NEAR,
      KartRaceScene.CAMERA_FAR,
    );

    // Screen-right and screen-up in world terms (for camera-facing smoke).
    const view = new PVector(this.lookX - this.eyeX, this.lookY - this.eyeY, this.lookZ - this.eyeZ);
    view.normalize();
    const screenRight = view.cross(new PVector(0, 1, 0));
    screenRight.normalize();
    const screenUp = screenRight.cross(view);
    this.screenRightX = screenRight.x;
    this.screenRightY = screenRight.y;
    this.screenRightZ = screenRight.z;
    this.screenUpX = screenUp.x;
    this.screenUpY = screenUp.y;
    this.screenUpZ = screenUp.z;

    this.drawSky(world);
    world.noLights();
    this.drawTerrain(world);
    this.drawTrack(world);
    this.drawBoostPads(world);
    this.drawRamps(world);
    this.drawSoundBars(world);

    world.ambientLight(95, 95, 120);
    world.directionalLight(255, 240, 225, 0.3, 1, -0.4); // from above (+Y is down)
    for (const kart of this.karts) kart.draw(world);

    // Glowing parts last and unlit. (Processing allows only 8 lights per
    // frame, so lighting is switched on once above and off once here.)
    // Additive blending makes overlapping flame layers add up to a hot
    // white core, the way real fire photographs. Depth writes are off so
    // the see-through layers do not hide each other.
    world.noLights();
    world.hint(DISABLE_DEPTH_MASK);
    this.drawSmoke(world); // ordinary blending: smoke should dim what is behind it
    world.blendMode(ADD);
    for (const kart of this.karts) {
      kart.drawTrail(world);
      kart.drawFlames(world);
    }
    this.drawSparks(world);
    world.blendMode(BLEND);
    world.hint(ENABLE_DEPTH_MASK);
  }

  // The sky box is centred on the camera so it never gets closer, which is
  // what makes it read as "infinitely far away" behind the hills. It turns
  // slowly, and brightens with the bass and on drops.
  drawSky(world: PGraphics): void {
    if (this.skyFailed || !this.sky.loaded) return; // background colour already drawn
    this.skyTurn = Math.fround(this.skyTurn + KartRaceScene.SKY_TURN_PER_SECOND * frameClock.frameSeconds * (1 + app.analyzer.bass * 2));
    const brightness = constrain(
      KartRaceScene.SKY_BASE_BRIGHTNESS +
        app.analyzer.bass * KartRaceScene.SKY_BASS_BRIGHTNESS +
        this.dropFlash * KartRaceScene.SKY_DROP_BRIGHTNESS,
      0,
      255,
    );
    world.pushMatrix();
    world.translate(this.eyeX, this.eyeY, this.eyeZ);
    world.rotateY(this.skyTurn);
    world.tint(brightness, brightness * 0.92, brightness);
    this.sky.draw(world);
    world.noTint();
    world.popMatrix();
  }

  // 0 near the camera, 1 at the horizon. Fading far ground into the haze
  // colour is what gives the landscape its sense of distance.
  hazeAt(x: number, y: number, z: number): number {
    const fromCamera = dist(x, y, z, this.eyeX, this.eyeY, this.eyeZ);
    return constrain((fromCamera - KartRaceScene.HAZE_STARTS_AT) / (KartRaceScene.HAZE_FULL_AT - KartRaceScene.HAZE_STARTS_AT), 0, 1);
  }

  // Dark-to-neon colour ramp by height: deep violet valleys, magenta slopes,
  // cyan crests.
  terrainColour(height: number, brightness: number): number {
    const level = constrain(height / (KartRaceScene.TERRAIN_WAVE_HEIGHT * 0.9) + 0.35, 0, 1);
    const low = app.g.color(40, 20, 110);
    const middle = app.g.color(230, 50, 170);
    const high = app.g.color(70, 235, 255);
    const ramp = level < 0.5 ? app.g.lerpColor(low, middle, level * 2) : app.g.lerpColor(middle, high, (level - 0.5) * 2);
    return app.g.color(app.g.red(ramp) * brightness, app.g.green(ramp) * brightness, app.g.blue(ramp) * brightness);
  }

  drawTerrain(world: PGraphics): void {
    const lineGlow = 0.55 + app.analyzer.high * 0.45 + this.beatPulse * 0.2;
    world.strokeWeight(1);
    for (let row = 0; row < KartRaceScene.TERRAIN_CELLS; row++) {
      world.beginShape(TRIANGLE_STRIP);
      for (let column = 0; column < this.terrainCorners; column++) {
        for (let step = 0; step < 2; step++) {
          const r = row + step;
          const x = this.lookupX(this.windowFirstColumn + column);
          const y = this.terrainY[column][r];
          const z = this.lookupZ(this.windowFirstRow + r);
          const haze = this.hazeAt(x, y, z);
          // Fade colour toward the haze AND fade out, so the far edge of
          // the window dissolves into the sky instead of ending in a line.
          const solid = 255 * (1 - haze * haze);
          world.stroke(app.g.lerpColor(this.terrainColour(-y, lineGlow), this.HAZE_COLOUR, haze), solid);
          world.fill(app.g.lerpColor(this.terrainColour(-y, 0.22), this.HAZE_COLOUR, haze * 0.85), solid);
          world.vertex(x, y, z);
        }
      }
      world.endShape();
    }
  }

  drawTrack(world: PGraphics): void {
    world.noStroke();
    // Tarmac, with a band of light that runs around the lap and jumps on beats.
    const lightHead = Math.fround(this.raceSeconds * 60) % KartRaceScene.TRACK_SAMPLES;
    world.beginShape(QUAD_STRIP);
    for (let step = 0; step <= KartRaceScene.TRACK_SAMPLES; step++) {
      const i = step % KartRaceScene.TRACK_SAMPLES;
      const behindLight = Math.fround(lightHead - i + KartRaceScene.TRACK_SAMPLES) % KartRaceScene.TRACK_SAMPLES;
      const glow = max(0, 1 - behindLight / 30.0) * (0.4 + this.beatPulse * 0.6);
      const sector = int((i * KartRaceScene.BOOST_PAD_COUNT) / KartRaceScene.TRACK_SAMPLES) % 3;
      world.fill((sector === 0 ? 68 : 24) + glow * 90, (sector === 1 ? 62 : 24) + glow * 120, (sector === 2 ? 92 : 60) + glow * 150);
      this.addTrackEdgePair(world, i, -KartRaceScene.TRACK_HALF_WIDTH, KartRaceScene.TRACK_HALF_WIDTH, 0);
    }
    world.endShape();

    // Kerbs: alternating blocks down both edges, brighter with the mids.
    const kerbGlow = 0.5 + app.analyzer.mid * 0.5;
    for (let side = -1; side <= 1; side += 2) {
      world.beginShape(QUAD_STRIP);
      for (let step = 0; step <= KartRaceScene.TRACK_SAMPLES; step++) {
        const i = step % KartRaceScene.TRACK_SAMPLES;
        const bright = int(i / KartRaceScene.KERB_STRIPE_SAMPLES) % 2 === 0;
        if (bright) world.fill(255 * kerbGlow, 255 * kerbGlow, 255 * kerbGlow);
        else {
          const sector = int((i * KartRaceScene.BOOST_PAD_COUNT) / KartRaceScene.TRACK_SAMPLES) % 3;
          world.fill((sector === 1 ? 25 : 255) * kerbGlow, (sector === 0 ? 45 : 215) * kerbGlow, (sector === 2 ? 35 : 245) * kerbGlow);
        }
        const inner = side * KartRaceScene.TRACK_HALF_WIDTH;
        const outer = side * (KartRaceScene.TRACK_HALF_WIDTH + KartRaceScene.KERB_WIDTH);
        this.addTrackEdgePair(world, i, inner, outer, 1);
      }
      world.endShape();
    }

    // Start / finish line: one row of checkers across the road.
    const checkers = 10;
    const checkerWidth = (KartRaceScene.TRACK_HALF_WIDTH * 2) / checkers;
    world.beginShape(QUADS);
    for (let c = 0; c < checkers; c++) {
      world.fill(c % 2 === 0 ? 245 : 15);
      const left = -KartRaceScene.TRACK_HALF_WIDTH + c * checkerWidth;
      const right = left + checkerWidth;
      this.trackVertex(world, 0, left, 2);
      this.trackVertex(world, 0, right, 2);
      this.trackVertex(world, 2, right, 2);
      this.trackVertex(world, 2, left, 2);
    }
    world.endShape();
  }

  // One point on the track surface: `sample` around the loop, `sideways`
  // units to the right of the centre line, `lift` units above the tarmac.
  trackVertex(world: PGraphics, sample: number, sideways: number, lift: number): void {
    world.vertex(
      this.trackX[sample] + this.rightX[sample] * sideways,
      this.trackY[sample] - lift,
      this.trackZ[sample] + this.rightZ[sample] * sideways,
    );
  }

  addTrackEdgePair(world: PGraphics, sample: number, sidewaysA: number, sidewaysB: number, lift: number): void {
    this.trackVertex(world, sample, sidewaysA, lift);
    this.trackVertex(world, sample, sidewaysB, lift);
  }

  // Three bouncing equalizer columns. The same symbol rides above the
  // driver from collection until the beat, even in the overhead view.
  soundBar(world: PGraphics, phase: number): void {
    for (let column = -1; column <= 1; column++) {
      const tall = (column === 0 ? 32 : 19) + 5 * sin(phase + column * 2) + 9 * this.beatPulse;
      world.pushMatrix();
      world.translate(column * 11, -tall * 0.5, 0);
      world.fill(255, 155 + 70 * this.beatPulse, 24);
      world.box(8, tall, 9);
      world.translate(0, -tall * 0.5, 0);
      world.fill(255, 255, 195);
      world.box(8, 5, 9);
      world.popMatrix();
    }
  }

  drawSoundBars(world: PGraphics): void {
    for (let slot = 0; slot < this.barReadyAt.length; slot++) {
      if (this.raceTickSeconds < this.barReadyAt[slot]) continue;
      const i = this.padSamples[int(slot / 2)] + KartRaceScene.BAR_OFFSET;
      if (sq(this.trackX[i] - this.eyeX) + sq(this.trackZ[i] - this.eyeZ) > sq(KartRaceScene.HAZE_FULL_AT)) continue;
      const offset = this.barLane(slot) * KartRaceScene.USABLE_LANE_WIDTH;
      const phase = this.raceSeconds * 6 + slot;
      world.pushMatrix();
      world.translate(
        this.trackX[i] + this.rightX[i] * offset,
        this.trackY[i] - 16 - 5 * sin(phase),
        this.trackZ[i] + this.rightZ[i] * offset,
      );
      world.rotateY(atan2(this.forwardX[i], this.forwardZ[i]) + 0.45 * sin(phase));
      this.soundBar(world, phase);
      world.popMatrix();
    }
    for (const kart of this.karts) {
      if (kart.barSeconds <= 0) continue;
      world.pushMatrix();
      world.translate(kart.x, kart.y - 54, kart.z);
      world.rotateY(atan2(kart.headingX, kart.headingZ));
      world.scale(0.7);
      this.soundBar(world, this.raceSeconds * 9);
      world.popMatrix();
    }
  }

  barLane(slot: number): number {
    return slot % 2 === 0 ? -KartRaceScene.BAR_LANE : KartRaceScene.BAR_LANE;
  }

  drawBoostPads(world: PGraphics): void {
    world.noStroke();
    const glow = 0.45 + this.beatPulse * 0.55;
    world.beginShape(QUADS);
    for (let pad = 0; pad < KartRaceScene.BOOST_PAD_COUNT; pad++) {
      for (let stripe = 0; stripe < KartRaceScene.BOOST_PAD_SAMPLES; stripe += 2) {
        const from = (this.padSamples[pad] + stripe) % KartRaceScene.TRACK_SAMPLES;
        const until = (from + 1) % KartRaceScene.TRACK_SAMPLES;
        world.fill(60 * glow, 255 * glow, 220 * glow);
        const half = KartRaceScene.TRACK_HALF_WIDTH * 0.55;
        this.trackVertex(world, from, -half, 2);
        this.trackVertex(world, from, half, 2);
        this.trackVertex(world, until, half, 2);
        this.trackVertex(world, until, -half, 2);
      }
    }
    world.endShape();
  }

  // Jump ramps: a wedge across the whole road with warning stripes that
  // flash on the beat.
  drawRamps(world: PGraphics): void {
    world.noStroke();
    const glow = 0.55 + this.beatPulse * 0.45;
    const stripes = 8;
    const stripeWidth = (KartRaceScene.TRACK_HALF_WIDTH * 2) / stripes;
    world.beginShape(QUADS);
    for (const start of this.rampSamples) {
      const end = (start + KartRaceScene.RAMP_SAMPLES) % KartRaceScene.TRACK_SAMPLES;
      for (let stripe = 0; stripe < stripes; stripe++) {
        const left = -KartRaceScene.TRACK_HALF_WIDTH + stripe * stripeWidth;
        const right = left + stripeWidth;
        if (stripe % 2 === 0) world.fill(255 * glow, 210 * glow, 40 * glow);
        else world.fill(40, 30, 60);
        this.trackVertex(world, start, left, 1);
        this.trackVertex(world, start, right, 1);
        this.trackVertex(world, end, right, KartRaceScene.RAMP_HEIGHT);
        this.trackVertex(world, end, left, KartRaceScene.RAMP_HEIGHT);
      }
      // Back wall, so the ramp reads as a solid block from the far side.
      world.fill(255 * glow, 60 * glow, 160 * glow);
      this.trackVertex(world, end, -KartRaceScene.TRACK_HALF_WIDTH, KartRaceScene.RAMP_HEIGHT);
      this.trackVertex(world, end, KartRaceScene.TRACK_HALF_WIDTH, KartRaceScene.RAMP_HEIGHT);
      this.trackVertex(world, end, KartRaceScene.TRACK_HALF_WIDTH, 0);
      this.trackVertex(world, end, -KartRaceScene.TRACK_HALF_WIDTH, 0);
    }
    world.endShape();
  }

  drawHud(pg: PGraphics): void {
    pg.pushStyle();
    const textHeight = 13 * app.uiScale();
    const lineHeight = textHeight * 1.45;
    const margin = 10 * app.uiScale();
    const panelWidth = 190 * app.uiScale();
    pg.rectMode(CORNER);
    pg.noStroke();
    pg.fill(0, 150);
    pg.rect(margin, margin, panelWidth, lineHeight * (KartRaceScene.KART_COUNT + 1) + margin);
    pg.textSize(textHeight);
    pg.textAlign(LEFT, TOP);
    pg.fill(255);
    pg.text('LAP ' + max(1, this.karts[this.raceOrder[0]].lap + 1), margin * 2, margin * 1.5);
    for (let place = 0; place < KartRaceScene.KART_COUNT; place++) {
      const kart = this.karts[this.raceOrder[place]];
      const rowY = margin * 1.5 + lineHeight * (place + 1);
      pg.fill(kart.colour);
      pg.rect(margin * 2, rowY + textHeight * 0.15, textHeight * 0.8, textHeight * 0.8);
      pg.fill(kart.index === this.cameraKart ? 255 : 190);
      pg.text(place + 1 + '  ' + kart.name + (kart.boostLevel > 0.3 ? '  >>' : ''), margin * 2 + textHeight * 1.3, rowY);
    }

    pg.popStyle();
  }

  // ── Scene plumbing ───────────────────────────────────────────────────────

  onEnter(): void {
    this.cameraPlaced = false;
    this.lastRaceTick = -1; // time spent on other scenes is not raced through
  }

  onExit(): void {}

  // The race steps on logic ticks; everything drawn moves by elapsed time.
  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    routeParamsToSticks(c, this.params); // sticks = the four knobs, A = reset
    if (c.yJustPressed) this.boostEveryone();
    if (c.xJustPressed) this.nextCamera();
    if (c.bJustPressed) this.nextSky();
  }

  handleKey(k: string): void {
    if (k === ' ') {
      this.boostEveryone();
      return;
    } // also fired by a mouse click
    if (k === 'k' || k === 'K') {
      this.nextSky();
      return;
    }
    handleParamKey(k);
  }

  boostEveryone(): void {
    this.ensureTrack();
    for (const kart of this.karts) kart.boost(KartRaceScene.MANUAL_BOOST_SECONDS);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Kart Race ===',
      '// six self-driving karts on a looping circuit',
      'speed  = base * pace * cornerBraking * (1 + bass/4)',
      'lane   = inside of the next corner, unless passing',
      'drop   -> every kart boosts, camera kicks back',
      'gold bars -> boost on the next beat',
      'beat   -> charge slides, hop, push last place',
      'corner -> powerslide: sparks, smoke, boost on exit',
      'ramps  -> jump; karts are solid and bump apart',
      'ground = noise(x, z + flow) * bass, flat near the road',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Race pace'),
      new ControllerLayout('LStick ↕', 'Terrain height'),
      new ControllerLayout('RStick ↔', 'Camera distance'),
      new ControllerLayout('RStick ↕', 'Speed blur'),
      new ControllerLayout('Y Button', 'Boost every kart'),
      new ControllerLayout('X Button', 'Next camera'),
      new ControllerLayout('B Button', 'Next sky'),
      new ControllerLayout('A Button', 'Reset knobs'),
    ];
  }
}

export class Kart {
  index = 0;
  name!: string;
  colour = 0;
  straightPace = 0; // this driver's strengths (see KART_* tables)
  cornerCaution = 0;
  boostKick = 0;
  favouriteLane = 0; // where this driver sits when nothing else matters

  trackPosition = 0; // in samples, 0..TRACK_SAMPLES
  lap = -1; // becomes 0 the first time the start line is crossed
  place = 0;
  lane = 0; // -1 = left edge, +1 = right edge
  laneTarget = 0;
  speed = KartRaceScene.KART_BASE_SPEED * 0.6;
  boostSecondsLeft = 0;
  boostLevel = 0; // smoothed 0..1, drives flames, trail, camera
  hopHeight = 0;
  hopSpeed = 0;
  wheelTurn = 0;
  lean = 0; // body roll while changing lane
  lastPadSample = -1;
  sideOfKart: Int32Array = new Int32Array(KartRaceScene.KART_COUNT); // per rival: +1 pass on their right, -1 left, 0 not near
  // This driver's own dice for hops, reactions, jump power and tricks.
  decisions!: JavaRandom;
  decide(low: number, high: number): number {
    return low + this.decisions.nextFloat() * (high - low);
  }

  // Personal style (rolled once in the constructor).
  hopChance = 0;
  reactionSeconds = 0;
  driftEagerness = 0;
  slipAngle = 0;
  laneEase = 0;
  jumpPower = 0;
  showboating = 0;
  lookaheadSamples = 0;
  hopInSeconds = -1; // countdown to a hop this driver has decided to do (-1 = none)
  boostInSeconds = -1; // countdown to a boost they are about to trigger (-1 = none)
  boostSecondsQueued = 0;
  // Mid-air trick for the current jump: 0 none, otherwise a full turn
  // about one axis, spread across the time in the air.
  static readonly TRICK_NONE = 0;
  static readonly TRICK_SPIN = 1;
  static readonly TRICK_BARREL_ROLL = 2;
  static readonly TRICK_FLIP = 3;
  trick = Kart.TRICK_NONE;
  trickDirection = 1;
  airSeconds = 0;
  airSecondsExpected = 1;

  drifting = false;
  driftDirection = 0; // +1 sliding through a right-hander, -1 a left-hander
  driftAmount = 0; // smoothed 0..1, how far the tail is out
  driftChargeSeconds = 0;
  knockSpeed = 0; // sideways speed from a bump, in lanes per second, fading out
  joltRoll = 0; // body rock from a bump, fading out
  secondsSinceBump = 10;
  lastRampSample = -1;
  airborne = false;
  peakAirHeight = 0;
  landingSquash = 0; // 1 at touchdown, fading out

  // World placement, refreshed every update.
  x = 0;
  y = 0;
  z = 0;
  headingX = 0;
  headingY = 0;
  headingZ = 0;
  // Where the kart was at the previous race step, for drawing in between.
  previousTrackPosition = 0;
  previousLane = 0;
  previousHopHeight = 0;
  trail: Float32Array[] = Array.from({ length: KartRaceScene.TRAIL_POINTS }, () => new Float32Array(3));
  trailHead = 0;

  constructor(
    readonly outer: KartRaceScene,
    index: number,
  ) {
    this.index = index;
    this.decisions = new JavaRandom(KartRaceScene.DRIVER_DECISIONS_SEED + index);
    this.name = this.outer.KART_NAMES[index % this.outer.KART_NAMES.length];
    this.colour = this.outer.KART_COLOURS[index % this.outer.KART_COLOURS.length];
    this.straightPace = this.outer.KART_STRAIGHT_PACE[index % this.outer.KART_STRAIGHT_PACE.length];
    this.cornerCaution = this.outer.KART_CORNER_CAUTION[index % this.outer.KART_CORNER_CAUTION.length];
    this.boostKick = this.outer.KART_BOOST_KICK[index % this.outer.KART_BOOST_KICK.length];
    this.hopChance = this.rollTrait(1, KartRaceScene.MIN_HOP_CHANCE, KartRaceScene.MAX_HOP_CHANCE);
    this.reactionSeconds = this.rollTrait(2, KartRaceScene.MIN_REACTION_SECONDS, KartRaceScene.MAX_REACTION_SECONDS);
    this.driftEagerness = this.rollTrait(3, KartRaceScene.MIN_DRIFT_EAGERNESS, KartRaceScene.MAX_DRIFT_EAGERNESS);
    this.slipAngle = this.rollTrait(4, KartRaceScene.MIN_SLIP_ANGLE, KartRaceScene.MAX_SLIP_ANGLE);
    this.laneEase = this.rollTrait(5, KartRaceScene.MIN_LANE_EASE, KartRaceScene.MAX_LANE_EASE);
    this.jumpPower = this.rollTrait(6, KartRaceScene.MIN_JUMP_POWER, KartRaceScene.MAX_JUMP_POWER);
    this.showboating = this.rollTrait(7, KartRaceScene.MIN_SHOWBOATING, KartRaceScene.MAX_SHOWBOATING);
    this.lookaheadSamples = round(this.rollTrait(8, KartRaceScene.MIN_LOOKAHEAD_SAMPLES, KartRaceScene.MAX_LOOKAHEAD_SAMPLES));
    this.favouriteLane = map(index, 0, KartRaceScene.KART_COUNT - 1, -0.7, 0.7);
    // Start grid: two-by-two behind the line, left and right of centre.
    this.lane = this.laneTarget = index % 2 === 0 ? -0.45 : 0.45;
    this.trackPosition = KartRaceScene.TRACK_SAMPLES - 3 - int(index / 2) * 7;
    this.place = index;
    this.refreshPlacement();
    this.startTick();
    for (const point of this.trail) {
      point[0] = this.x;
      point[1] = this.y;
      point[2] = this.z;
    }
  }

  distanceRaced(): number {
    return this.lap * KartRaceScene.TRACK_SAMPLES + this.trackPosition;
  }

  // Start of a race step: remember where the kart is, and put x, y, z back
  // on its real position (drawing moved them in between).
  startTick(): void {
    this.previousTrackPosition = this.trackPosition;
    this.previousLane = this.lane;
    this.previousHopHeight = this.hopHeight;
    this.refreshPlacement();
  }

  // Each drawn frame: place the kart part-way from its previous race step
  // to its latest one, and let the newest trail point follow it.
  placeForDrawing(betweenTicks: number): void {
    let moved = this.trackPosition - this.previousTrackPosition;
    if (moved < -KartRaceScene.TRACK_SAMPLES / 2.0) moved += KartRaceScene.TRACK_SAMPLES; // crossed the start line
    if (moved > KartRaceScene.TRACK_SAMPLES / 2.0) moved -= KartRaceScene.TRACK_SAMPLES;
    const drawnPosition = (this.previousTrackPosition + moved * betweenTicks + KartRaceScene.TRACK_SAMPLES) % KartRaceScene.TRACK_SAMPLES;
    this.placeAt(
      drawnPosition,
      lerp(this.previousLane, this.lane, betweenTicks),
      lerp(this.previousHopHeight, this.hopHeight, betweenTicks),
    );
    this.trail[this.trailHead][0] = this.x - this.headingX * KartRaceScene.KART_LENGTH * 0.5;
    this.trail[this.trailHead][1] = this.y - KartRaceScene.KART_BODY_HEIGHT;
    this.trail[this.trailHead][2] = this.z - this.headingZ * KartRaceScene.KART_LENGTH * 0.5;
  }

  boost(seconds: number): void {
    this.boostSecondsLeft = max(this.boostSecondsLeft, seconds);
  }

  // A repeatable "dice roll" for one trait of this driver: the same kart
  // always gets the same personality, but each kart and each trait differ.
  rollTrait(trait: number, lowest: number, highest: number): number {
    return lerp(lowest, highest, sineHash(this.index, trait));
  }

  barSeconds = 0;

  // Aim for the nearer available lane before applying traffic avoidance.
  chaseBar(): void {
    if (this.barSeconds > 0 || this.airborne) return;
    for (let row = 0; row < KartRaceScene.BOOST_PAD_COUNT; row++) {
      const gap =
        (this.outer.padSamples[row] + KartRaceScene.BAR_OFFSET - this.trackPosition + KartRaceScene.TRACK_SAMPLES) %
        KartRaceScene.TRACK_SAMPLES;
      if (gap > 28) continue;
      let slot = row * 2 + (this.lane < 0 ? 0 : 1);
      if (this.outer.raceTickSeconds < this.outer.barReadyAt[slot]) slot ^= 1;
      if (this.outer.raceTickSeconds >= this.outer.barReadyAt[slot]) {
        this.laneTarget = lerp(this.laneTarget, this.outer.barLane(slot), constrain((28 - gap) / 12, 0, 1));
      }
      return;
    }
  }

  collectBar(advance: number): void {
    if (this.barSeconds > 0 || this.hopHeight > 45) return;
    for (let row = 0; row < KartRaceScene.BOOST_PAD_COUNT; row++) {
      const gap =
        (this.outer.padSamples[row] + KartRaceScene.BAR_OFFSET - this.trackPosition + KartRaceScene.TRACK_SAMPLES) %
        KartRaceScene.TRACK_SAMPLES;
      if (gap > advance) continue;
      const slot = row * 2 + (this.lane < 0 ? 0 : 1);
      if (
        this.outer.raceTickSeconds >= this.outer.barReadyAt[slot] &&
        abs(this.lane - this.outer.barLane(slot)) * KartRaceScene.USABLE_LANE_WIDTH < 33
      ) {
        this.outer.barReadyAt[slot] = this.outer.raceTickSeconds + 3;
        this.barSeconds = 1.5;
      }
      return;
    }
  }

  spendBar(): void {
    this.barSeconds = 0;
    this.boostSecondsLeft = min(KartRaceScene.DROP_BOOST_SECONDS, this.boostSecondsLeft + 1.1);
  }

  hearBeat(): void {
    if (this.barSeconds > 0) this.spendBar();
    if (this.drifting) this.driftChargeSeconds += 0.3;
    if (this.decide(0, 1) < this.hopChance && this.hopInSeconds < 0)
      this.hopInSeconds = this.decide(0, KartRaceScene.MAX_HOP_DELAY_SECONDS);
  }

  // Asked to boost by the music (a drop): each driver reacts in their own time.
  boostAfterReacting(seconds: number): void {
    this.boostSecondsQueued = seconds;
    this.boostInSeconds = this.reactionSeconds * this.decide(0.7, 1.3);
  }

  hop(): void {
    if (this.hopHeight <= 0.01) this.hopSpeed = KartRaceScene.HOP_LAUNCH_SPEED * this.decide(0.7, 1.25);
  }

  // Counts down the hop / boost this driver has decided on.
  actOnDecisions(frameSeconds: number): void {
    if (this.hopInSeconds >= 0) {
      this.hopInSeconds = Math.fround(this.hopInSeconds - frameSeconds);
      if (this.hopInSeconds < 0) this.hop();
    }
    if (this.boostInSeconds >= 0) {
      this.boostInSeconds = Math.fround(this.boostInSeconds - frameSeconds);
      if (this.boostInSeconds < 0) this.boost(this.boostSecondsQueued);
    }
  }

  // Leaving a ramp: everyone gets a different amount of air, and the
  // show-offs sometimes throw a trick if the jump is long enough.
  launchOffRamp(): void {
    this.hopSpeed =
      KartRaceScene.RAMP_LAUNCH_SPEED * this.jumpPower * (1 + this.decide(-KartRaceScene.JUMP_POWER_LUCK, KartRaceScene.JUMP_POWER_LUCK));
    this.airSeconds = 0;
    this.airSecondsExpected = (2 * this.hopSpeed) / KartRaceScene.HOP_GRAVITY;
    this.trick = Kart.TRICK_NONE;
    if (this.airSecondsExpected > KartRaceScene.TRICK_MIN_AIR_SECONDS && this.decide(0, 1) < this.showboating) {
      this.trick = 1 + this.decisions.nextInt(3); // spin, barrel roll or flip
      this.trickDirection = this.decisions.nextBoolean() ? 1 : -1;
    }
  }

  // How far through its one full turn the current trick is, in radians.
  trickAngle(): number {
    if (this.trick === Kart.TRICK_NONE || !this.airborne) return 0;
    const progress = constrain(this.airSeconds / this.airSecondsExpected, 0, 1);
    const eased = progress * progress * (3 - 2 * progress); // start and finish gently
    return this.trickDirection * TWO_PI * eased;
  }

  // Hit from the side: moved clear at once, then bounced further away.
  knockSideways(direction: number, lanesToMove: number): void {
    this.lane = constrain(this.lane + direction * lanesToMove, -1, 1);
    this.knockSpeed = direction * KartRaceScene.BUMP_BOUNCE;
    this.joltRoll = direction * KartRaceScene.JOLT_ROLL;
  }

  rearWheelX(side: number): number {
    return this.x - this.headingX * KartRaceScene.KART_LENGTH * 0.36 + this.headingZ * side * KartRaceScene.KART_WIDTH * 0.58;
  }
  rearWheelZ(side: number): number {
    return this.z - this.headingZ * KartRaceScene.KART_LENGTH * 0.36 - this.headingX * side * KartRaceScene.KART_WIDTH * 0.58;
  }

  // Powerslide: start when the road ahead is sharp enough, keep sliding
  // until it has clearly straightened (two thresholds, so it cannot
  // flicker on and off), and pay out the stored boost at the end.
  updateDrift(frameSeconds: number, sharpestTurn: number, turnDirection: number): void {
    const onTheGround = !this.airborne;
    if (!this.drifting && onTheGround && sharpestTurn > KartRaceScene.DRIFT_STARTS_AT_TURN * this.driftEagerness) {
      this.drifting = true;
      this.driftDirection = turnDirection > 0 ? 1 : -1;
      this.driftChargeSeconds = 0;
    } else if (this.drifting && (sharpestTurn < KartRaceScene.DRIFT_ENDS_AT_TURN * this.driftEagerness || !onTheGround)) {
      this.drifting = false;
      if (this.driftChargeSeconds > KartRaceScene.DRIFT_MIN_CHARGE_SECONDS) {
        this.boost(KartRaceScene.DRIFT_EXIT_BOOST_SECONDS * min(1, this.driftChargeSeconds / KartRaceScene.DRIFT_FULL_CHARGE_SECONDS));
      }
    }
    this.driftAmount = lerp(this.driftAmount, this.drifting ? 1 : 0, KartRaceScene.DRIFT_EASE);
    if (!this.drifting) return;

    this.driftChargeSeconds = Math.fround(this.driftChargeSeconds + frameSeconds);
    const chargeStage = min(
      this.outer.DRIFT_SPARK_COLOURS.length - 1,
      int((this.driftChargeSeconds / KartRaceScene.DRIFT_FULL_CHARGE_SECONDS) * this.outer.DRIFT_SPARK_COLOURS.length),
    );
    for (let side = -1; side <= 1; side += 2) {
      const wheelX = this.rearWheelX(side);
      const wheelZ = this.rearWheelZ(side);
      for (let spark = 0; spark < KartRaceScene.DRIFT_SPARKS_PER_WHEEL; spark++) {
        // Thrown backwards and out of the corner, with a little lift.
        this.outer.emitParticle(
          false,
          wheelX,
          this.y - 2,
          wheelZ,
          -this.headingX * this.speed * 0.2 - this.headingZ * this.driftDirection * this.outer.effectRandomBetween(30, 130),
          -this.outer.effectRandomBetween(40, 150),
          -this.headingZ * this.speed * 0.2 + this.headingX * this.driftDirection * this.outer.effectRandomBetween(30, 130),
          KartRaceScene.SPARK_LIFE_SECONDS * this.outer.effectRandomBetween(0.5, 1),
          0,
          this.outer.DRIFT_SPARK_COLOURS[chargeStage],
        );
      }
      if (this.outer.effectsRandom.nextFloat() < KartRaceScene.DRIFT_SMOKE_CHANCE)
        this.outer.emitSmokePuff(wheelX, this.y - 4, wheelZ, 1, 6);
    }
  }

  update(frameSeconds: number): void {
    const here = int(this.trackPosition) % KartRaceScene.TRACK_SAMPLES;

    // How sharp, and which way, is the road just ahead?
    let sharpestTurn = 0;
    let turnDirection = 0;
    this.actOnDecisions(frameSeconds);
    for (let ahead = 1; ahead <= this.lookaheadSamples; ahead++) {
      const turn = this.outer.turnAmount[(here + ahead) % KartRaceScene.TRACK_SAMPLES];
      turnDirection += turn;
      sharpestTurn = max(sharpestTurn, abs(turn));
    }

    // Speed: brake for corners, ride the bass, help the back of the pack.
    const cornerSlowdown = constrain(
      sharpestTurn * KartRaceScene.CORNER_BRAKING * this.cornerCaution,
      0,
      KartRaceScene.MAX_CORNER_SLOWDOWN,
    );
    // Good and bad spells: a slow private wobble in each driver's pace.
    const form =
      1 +
      (app.noise(this.outer.raceTickSeconds * KartRaceScene.FORM_CHANGE_SPEED, this.index * Math.fround(7.3)) - 0.5) *
        KartRaceScene.FORM_SWING;
    const catchUp = 1 + (KartRaceScene.CATCH_UP_HELP * this.place) / (KartRaceScene.KART_COUNT - 1);
    let wantedSpeed =
      KartRaceScene.KART_BASE_SPEED *
      this.outer.pPace.value *
      this.straightPace *
      form *
      catchUp *
      (1 - cornerSlowdown) *
      (1 + app.analyzer.bass * 0.25);
    this.boostSecondsLeft = max(0, this.boostSecondsLeft - frameSeconds);
    const boosting = this.boostSecondsLeft > 0;
    if (boosting) wantedSpeed *= 1 + (KartRaceScene.KART_BOOST_SPEED_UP - 1) * this.boostKick;
    this.boostLevel = lerp(this.boostLevel, boosting ? 1 : 0, boosting ? 0.25 : 0.06);

    this.updateDrift(frameSeconds, sharpestTurn, turnDirection);

    // Lane: hug the inside of the corner, otherwise settle on a favourite
    // line. A powerslide carries the kart wide, toward the outside.
    const insideLine = constrain(turnDirection * 12, -0.8, 0.8);
    this.laneTarget = lerp(this.favouriteLane, insideLine, constrain(sharpestTurn * 40, 0, 1) * KartRaceScene.INSIDE_LINE_PULL);
    this.laneTarget = Math.fround(this.laneTarget - this.driftDirection * this.driftAmount * KartRaceScene.DRIFT_RUNS_WIDE);

    if (this.barSeconds > 0) {
      this.barSeconds = Math.fround(this.barSeconds - frameSeconds);
      if (this.barSeconds <= 0) this.spendBar(); // quiet passage
    }
    this.chaseBar();

    // Other karts. Anyone alongside, or close ahead, claims their strip of
    // road: our wanted lane is pushed just far enough to clear them, on
    // the side we picked when they first came into range. Keeping to that
    // one side is what stops two karts dithering left-right around each
    // other.
    let bumperSpeedLimit = Number.MAX_VALUE;
    for (const other of this.outer.karts) {
      if (other === this) continue;
      const gapAhead = this.samplesAhead(other) * this.outer.averageSpacing;
      const inRange = gapAhead > -KartRaceScene.ALONGSIDE_DISTANCE && gapAhead < KartRaceScene.PASSING_DISTANCE;
      if (!inRange) {
        this.sideOfKart[other.index] = 0;
        continue;
      }
      if (this.sideOfKart[other.index] === 0) {
        if (abs(this.lane - other.lane) > 0.05) this.sideOfKart[other.index] = this.lane > other.lane ? 1 : -1;
        else this.sideOfKart[other.index] = other.lane > 0 ? -1 : 1; // roomier side
      }
      if (this.sideOfKart[other.index] > 0) this.laneTarget = max(this.laneTarget, other.lane + KartRaceScene.SAME_LANE_GAP);
      else this.laneTarget = min(this.laneTarget, other.lane - KartRaceScene.SAME_LANE_GAP);
      // No room to get round and right on their bumper: hold station.
      const stillBlocked = abs(other.lane - this.lane) < KartRaceScene.SAME_LANE_GAP * 0.8;
      // (A boosting kart does not lift - it barges in and bumps.)
      if (stillBlocked && !boosting && gapAhead > 0 && gapAhead < KartRaceScene.KART_LENGTH * 1.3) {
        wantedSpeed = min(wantedSpeed, other.speed);
        bumperSpeedLimit = min(bumperSpeedLimit, other.speed * KartRaceScene.BUMPER_BACK_OFF);
      }
    }
    this.laneTarget = constrain(this.laneTarget, -1, 1);

    // The limit is applied at once (not eased in) so a boosting kart can
    // never drive through the back of the one it is stuck behind.
    this.speed = min(lerp(this.speed, wantedSpeed, 0.06), bumperSpeedLimit);
    const previousLane = this.lane;
    if (!this.airborne) this.lane = lerp(this.lane, this.laneTarget, this.laneEase); // no steering in mid-air
    // Leftover sideways speed from a bump, and bouncing off the kerbs.
    this.lane = Math.fround(this.lane + this.knockSpeed * frameSeconds);
    this.knockSpeed = Math.fround(this.knockSpeed * max(0, 1 - KartRaceScene.BUMP_BOUNCE_FADE * frameSeconds));
    this.joltRoll = Math.fround(this.joltRoll * max(0, 1 - KartRaceScene.JOLT_FADE * frameSeconds));
    this.secondsSinceBump = Math.fround(this.secondsSinceBump + frameSeconds);
    if (abs(this.lane) > 1) {
      const kerbSide = this.lane > 0 ? 1 : -1;
      this.lane = kerbSide;
      this.knockSpeed = -kerbSide * KartRaceScene.KERB_BOUNCE;
      this.joltRoll = -kerbSide * KartRaceScene.JOLT_ROLL * 0.6;
    }
    // Body roll follows sideways speed, heavily smoothed and capped so it
    // reads as weight transfer rather than a twitch.
    const laneSpeed = (this.lane - previousLane) / frameSeconds;
    this.lean = lerp(
      this.lean,
      constrain(laneSpeed * KartRaceScene.LEAN_PER_LANE_SPEED, -KartRaceScene.MAX_BODY_LEAN, KartRaceScene.MAX_BODY_LEAN),
      KartRaceScene.LEAN_EASE,
    );

    // Advance along the loop.
    const advance = (this.speed * frameSeconds) / this.outer.sampleSpacing[here];
    this.collectBar(advance);
    this.trackPosition = Math.fround(this.trackPosition + advance);
    if (this.trackPosition >= KartRaceScene.TRACK_SAMPLES) {
      this.trackPosition = Math.fround(this.trackPosition - KartRaceScene.TRACK_SAMPLES);
      this.lap++;
    }
    this.wheelTurn = Math.fround(this.wheelTurn + (this.speed * frameSeconds) / (KartRaceScene.WHEEL_SIZE * 0.5));

    // Boost pads: a short boost the first time each pad is touched per lap.
    for (let pad = 0; pad < KartRaceScene.BOOST_PAD_COUNT; pad++) {
      const since = (int(this.trackPosition) - this.outer.padSamples[pad] + KartRaceScene.TRACK_SAMPLES) % KartRaceScene.TRACK_SAMPLES;
      if (since < KartRaceScene.BOOST_PAD_SAMPLES && this.lastPadSample !== this.outer.padSamples[pad] && abs(this.lane) < 0.6) {
        this.lastPadSample = this.outer.padSamples[pad];
        this.boost(KartRaceScene.PAD_BOOST_SECONDS);
      }
    }

    // Ramps: launched off the lip, once per ramp per lap.
    for (const start of this.outer.rampSamples) {
      const lip = (start + KartRaceScene.RAMP_SAMPLES - 1) % KartRaceScene.TRACK_SAMPLES;
      if (int(this.trackPosition) === lip && this.lastRampSample !== start) {
        this.lastRampSample = start;
        this.launchOffRamp();
      }
    }

    // Flight: beat hops and ramp jumps share the same up-then-down arc.
    this.hopHeight = Math.fround(this.hopHeight + this.hopSpeed * frameSeconds);
    this.hopSpeed = Math.fround(this.hopSpeed - KartRaceScene.HOP_GRAVITY * frameSeconds);
    if (this.hopHeight < 0) {
      this.hopHeight = 0;
      this.hopSpeed = 0;
    }
    const wasAirborne = this.airborne;
    this.airborne = this.hopHeight > KartRaceScene.AIRBORNE_ABOVE;
    if (this.airborne) {
      this.peakAirHeight = max(this.peakAirHeight, this.hopHeight);
      this.airSeconds = Math.fround(this.airSeconds + frameSeconds);
    }
    this.landingSquash = max(0, this.landingSquash - frameSeconds * 4);
    this.refreshPlacement();
    if (wasAirborne && !this.airborne) {
      if (this.peakAirHeight > KartRaceScene.HARD_LANDING_HEIGHT) {
        // a real jump, not a beat hop
        this.landingSquash = 1;
        this.outer.emitSmokePuff(this.x, this.y - 3, this.z, 10, 26);
        this.outer.emitSparkBurst(this.x, this.y - 2, this.z, 8, app.g.color(255, 200, 120));
      }
      this.peakAirHeight = 0;
      this.trick = Kart.TRICK_NONE;
    }
    // The trail keeps one point per race step; between steps the newest
    // point follows the drawn kart (placeForDrawing).
    this.trailHead = (this.trailHead + 1) % KartRaceScene.TRAIL_POINTS;
    this.trail[this.trailHead][0] = this.x - this.headingX * KartRaceScene.KART_LENGTH * 0.5;
    this.trail[this.trailHead][1] = this.y - KartRaceScene.KART_BODY_HEIGHT;
    this.trail[this.trailHead][2] = this.z - this.headingZ * KartRaceScene.KART_LENGTH * 0.5;
  }

  // How many samples `other` is ahead of this kart around the loop
  // (negative = behind), taking the lap wrap-around into account.
  samplesAhead(other: Kart): number {
    let gap = other.trackPosition - this.trackPosition;
    if (gap > KartRaceScene.TRACK_SAMPLES / 2.0) gap -= KartRaceScene.TRACK_SAMPLES;
    if (gap < -KartRaceScene.TRACK_SAMPLES / 2.0) gap += KartRaceScene.TRACK_SAMPLES;
    return gap;
  }

  refreshPlacement(): void {
    this.placeAt(this.trackPosition, this.lane, this.hopHeight);
  }

  placeAt(position: number, laneHere: number, hopHere: number): void {
    const from = int(position) % KartRaceScene.TRACK_SAMPLES;
    const until = (from + 1) % KartRaceScene.TRACK_SAMPLES;
    const between = position - int(position);
    const sideways = laneHere * KartRaceScene.USABLE_LANE_WIDTH;
    const sideX = lerp(this.outer.rightX[from], this.outer.rightX[until], between);
    const sideZ = lerp(this.outer.rightZ[from], this.outer.rightZ[until], between);
    this.x = lerp(this.outer.trackX[from], this.outer.trackX[until], between) + sideX * sideways;
    this.z = lerp(this.outer.trackZ[from], this.outer.trackZ[until], between) + sideZ * sideways;
    this.y = lerp(this.outer.trackY[from], this.outer.trackY[until], between) - this.outer.rampLiftAt(position) - hopHere;
    this.headingX = lerp(this.outer.forwardX[from], this.outer.forwardX[until], between);
    this.headingY = lerp(this.outer.forwardY[from], this.outer.forwardY[until], between);
    this.headingZ = lerp(this.outer.forwardZ[from], this.outer.forwardZ[until], between);
  }

  // Moves the drawing origin to this kart: +Z is forward, -Y is up.
  moveToKart(world: PGraphics): void {
    world.translate(this.x, this.y, this.z);
    // Face along the road; in a powerslide the nose points into the corner.
    world.rotateY(
      atan2(this.headingX, this.headingZ) +
        this.driftDirection * this.driftAmount * this.slipAngle +
        (this.trick === Kart.TRICK_SPIN ? this.trickAngle() : 0),
    );
    // Nose up on climbs, and up-then-down through a jump.
    const airPitch = this.airborne
      ? constrain(this.hopSpeed * KartRaceScene.AIR_PITCH_PER_SPEED, -KartRaceScene.MAX_AIR_PITCH, KartRaceScene.MAX_AIR_PITCH)
      : 0;
    world.rotateX(asin(constrain(-this.headingY, -1, 1)) + airPitch + (this.trick === Kart.TRICK_FLIP ? this.trickAngle() : 0));
    world.rotateZ(this.lean + this.joltRoll + (this.trick === Kart.TRICK_BARREL_ROLL ? this.trickAngle() : 0));
    // Touchdown: briefly flatter and wider.
    world.scale(1 + this.landingSquash * KartRaceScene.LANDING_SQUASH * 0.5, 1 - this.landingSquash * KartRaceScene.LANDING_SQUASH, 1);
  }

  draw(world: PGraphics): void {
    world.pushMatrix();
    this.moveToKart(world);
    world.noStroke();

    const rideHeight = KartRaceScene.WHEEL_SIZE * 0.5;
    // Chassis + nose + engine cover.
    world.fill(this.colour);
    world.pushMatrix();
    world.translate(0, -rideHeight - KartRaceScene.KART_BODY_HEIGHT * 0.5, 0);
    world.box(KartRaceScene.KART_WIDTH, KartRaceScene.KART_BODY_HEIGHT, KartRaceScene.KART_LENGTH);
    world.translate(0, 0, KartRaceScene.KART_LENGTH * 0.5);
    world.box(KartRaceScene.KART_WIDTH * 0.55, KartRaceScene.KART_BODY_HEIGHT * 0.7, KartRaceScene.KART_LENGTH * 0.3);
    world.popMatrix();

    // Rear wing.
    world.fill(app.g.red(this.colour) * 0.6, app.g.green(this.colour) * 0.6, app.g.blue(this.colour) * 0.6);
    world.pushMatrix();
    world.translate(0, -rideHeight - KartRaceScene.KART_BODY_HEIGHT * 2.1, -KartRaceScene.KART_LENGTH * 0.45);
    world.box(KartRaceScene.KART_WIDTH * 1.15, 3, 12);
    world.popMatrix();

    // Driver: body + helmet.
    world.fill(235);
    world.pushMatrix();
    world.translate(0, -rideHeight - KartRaceScene.KART_BODY_HEIGHT * 1.5, -KartRaceScene.KART_LENGTH * 0.1);
    world.box(KartRaceScene.KART_WIDTH * 0.45, KartRaceScene.KART_BODY_HEIGHT, KartRaceScene.KART_LENGTH * 0.25);
    world.translate(0, -KartRaceScene.KART_BODY_HEIGHT * 0.95, 0);
    world.fill(this.colour);
    world.sphereDetail(8);
    world.sphere(KartRaceScene.KART_BODY_HEIGHT * 0.62);
    world.popMatrix();

    // Wheels.
    world.fill(22);
    for (let side = -1; side <= 1; side += 2) {
      for (let axle = -1; axle <= 1; axle += 2) {
        world.pushMatrix();
        world.translate(side * KartRaceScene.KART_WIDTH * 0.58, -rideHeight, axle * KartRaceScene.KART_LENGTH * 0.36);
        // Front wheels steer against the slide, the classic opposite-lock look.
        if (axle > 0) world.rotateY(-this.driftDirection * this.driftAmount * this.slipAngle * KartRaceScene.FRONT_WHEEL_COUNTER_STEER);
        world.rotateX(this.wheelTurn);
        world.box(KartRaceScene.WHEEL_SIZE * 0.6, KartRaceScene.WHEEL_SIZE, KartRaceScene.WHEEL_SIZE);
        world.popMatrix();
      }
    }

    world.popMatrix();
  }

  // Twin exhaust flames. Each is three nested teardrops - a wide red-orange
  // outer flame, a yellow middle and a short blue-white core - that lick
  // sideways and change length every frame. A small flame always burns;
  // boosting stretches it to well over a kart length.
  drawFlames(world: PGraphics): void {
    const rideHeight = KartRaceScene.WHEEL_SIZE * 0.5;
    const flicker = 0.75 + app.noise(this.outer.raceSeconds * KartRaceScene.FLAME_FLICKER_SPEED, this.index * 10) * 0.5;
    const length =
      KartRaceScene.KART_LENGTH * (KartRaceScene.FLAME_IDLE_LENGTH + this.boostLevel * KartRaceScene.FLAME_BOOST_LENGTH) * flicker;
    const width = KartRaceScene.FLAME_RADIUS * (0.6 + this.boostLevel * 0.6);
    world.pushMatrix();
    this.moveToKart(world);
    world.noStroke();
    for (let side = -1; side <= 1; side += 2) {
      world.pushMatrix();
      world.translate(
        side * KartRaceScene.KART_WIDTH * 0.25,
        -rideHeight - KartRaceScene.KART_BODY_HEIGHT * 0.5,
        -KartRaceScene.KART_LENGTH * 0.5,
      );
      const seed = this.index * 10 + side;
      this.drawFlameLayer(world, length, width, 255, 70, 20, 150, seed);
      this.drawFlameLayer(world, length * 0.72, width * 0.62, 255, 190, 50, 190, seed + 3);
      this.drawFlameLayer(world, length * 0.4, width * 0.32, 170, 220, 255, 230, seed + 6);
      world.popMatrix();
    }
    world.popMatrix();
  }

  // One teardrop of flame pointing backwards (-Z) from the exhaust. It is
  // fat just behind the nozzle, tapers to a point, fades toward the tip,
  // and its centre line wanders more the further back it goes.
  drawFlameLayer(
    world: PGraphics,
    length: number,
    radius: number,
    redValue: number,
    greenValue: number,
    blueValue: number,
    alpha: number,
    seed: number,
  ): void {
    for (let ring = 0; ring < KartRaceScene.FLAME_RINGS; ring++) {
      world.beginShape(QUAD_STRIP);
      for (let side = 0; side <= KartRaceScene.FLAME_SIDES; side++) {
        const around = (TWO_PI * side) / KartRaceScene.FLAME_SIDES;
        for (let end = 0; end < 2; end++) {
          const along = (ring + end) / KartRaceScene.FLAME_RINGS; // 0 at the nozzle, 1 at the tip
          const thickness = radius * sin(PI * (0.18 + 0.82 * along)); // bulge, then taper to nothing
          const wander = radius * 1.6 * along;
          const offsetX = (app.noise(this.outer.raceSeconds * KartRaceScene.FLAME_FLICKER_SPEED, along * 3, seed) - 0.5) * wander;
          const offsetY = (app.noise(this.outer.raceSeconds * KartRaceScene.FLAME_FLICKER_SPEED, along * 3, seed + 50) - 0.5) * wander;
          world.fill(redValue, greenValue, blueValue, alpha * (1 - along * 0.85));
          world.vertex(offsetX + cos(around) * thickness, offsetY + sin(around) * thickness, -length * along);
        }
      }
      world.endShape();
    }
  }

  // Light ribbon behind the kart: faint normally, bright while boosting.
  drawTrail(world: PGraphics): void {
    const strength = 0.15 + this.boostLevel * 0.85;
    const halfWidth = KartRaceScene.KART_WIDTH * 0.35;
    world.noStroke();
    world.beginShape(QUAD_STRIP);
    for (let age = 0; age < KartRaceScene.TRAIL_POINTS; age++) {
      const point = this.trail[(this.trailHead - age + KartRaceScene.TRAIL_POINTS) % KartRaceScene.TRAIL_POINTS];
      const fade = 1 - age / (KartRaceScene.TRAIL_POINTS - 1);
      world.fill(app.g.red(this.colour), app.g.green(this.colour), app.g.blue(this.colour), 220 * fade * strength);
      world.vertex(point[0] - this.headingZ * halfWidth, point[1], point[2] + this.headingX * halfWidth);
      world.vertex(point[0] + this.headingZ * halfWidth, point[1], point[2] - this.headingX * halfWidth);
    }
    world.endShape();
  }
}
