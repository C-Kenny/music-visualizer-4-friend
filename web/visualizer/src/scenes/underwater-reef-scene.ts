import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { frameNanos } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { FishLook, MathSprites } from '../core/math-sprites';
import { SceneParam } from '../core/scene-param';
import { ShaderCanvas } from '../core/shader-canvas';
import {
  BLEND,
  BOTTOM,
  CENTER,
  CLOSE,
  LEFT,
  PGraphics,
  PI,
  POINTS,
  PShader,
  TWO_PI,
  abs,
  atan2,
  constrain,
  cos,
  exp,
  floor,
  int,
  lerp,
  loadShader,
  map,
  max,
  min,
  pow,
  println,
  sin,
  sineLeftover,
  sqrt,
} from '../processing/index';
import { JavaRandom } from '../processing/java';
import { Reef3DView } from './reef-3d-view';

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
export const BAND_BASS = 0;
export const BAND_MID = 1;
export const BAND_HIGH = 2;
export const CRITTER_STAR = 0;
export const CRITTER_URCHIN = 1;
export const CRITTER_ANEMONE = 2;
export const CRITTER_SHELL = 3;
// Each species' own move on the beat (FishGroup.dance):
//   DART   small schooling fish: a quick burst forward and a roll that flashes their silver sides
//   BOB    up on one beat, down on the next, in time
//   LUNGE  predators: a big surge forward, but only on heavy bass hits
//   HOP    bottom fish: sit, then hop up off the bottom on a bass hit
//   ARC    dolphins: a long rise on one beat, a dive on the next (porpoising)
export const DANCE_NONE = 0;
export const DANCE_DART = 1;
export const DANCE_BOB = 2;
export const DANCE_LUNGE = 3;
export const DANCE_HOP = 4;
export const DANCE_ARC = 5;

export class FishGroup {
  name!: string;
  look!: FishLook;
  count = 0;
  size = 0; // body length in world units (the world is 1000 units tall)
  cruiseSpeed = 0; // world units per second
  yLow = 0; // preferred depth band, 0 = surface, 1000 = bottom of the screen
  yHigh = 0;
  schooling = false;
  predator = false;
  fleeRadius = 340;
  band = BAND_MID; // the frequencies this species reacts to
  lureInterest = 0.5; // 0 = ignores a fishing lure, 1 = cannot resist it
  turnX = 0; // the school's shared turn, chosen afresh on each beat
  turnY = 0;
  turnZ = 0;
  dance = DANCE_NONE;
  constructor(
    name: string,
    look: FishLook,
    count: number,
    size: number,
    cruiseSpeed: number,
    yLow: number,
    yHigh: number,
    schooling: boolean,
    predator: boolean,
  ) {
    this.name = name;
    this.look = look;
    this.count = count;
    this.size = size;
    this.cruiseSpeed = cruiseSpeed;
    this.yLow = yLow;
    this.yHigh = yHigh;
    this.schooling = schooling;
    this.predator = predator;
  }
}

export class ReefFish {
  group!: FishGroup;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  phase = 0;
  pitch = 0;
  seed = 0;
  alarm = 0;
  pace = 0; // individual cruise multiplier and steering rhythm (radians/sec)
  wanderRate = 0;
  roll = 0; // dance moves: sideways roll (radians) and extra speed allowed (0..1), both fading
  burst = 0;
  depth = 0; // z as a share of the world's depth: 0 = far back, 1 = front (for the side view)
}

export class ReefPlant {
  isStrap = false; // false = giant kelp with blades, true = strap kelp clump
  xFraction = 0; // depth: 0 = far away, 1 = in your face
  depth = 0;
  height = 0;
  phaseOffset = 0;
}

export class ReefCritter {
  kind = 0;
  xFraction = 0;
  zFraction = 0;
  size = 0;
  seed = 0;
  colourA = 0;
  colourB = 0;
  colourC = 0;
}

export class ReefJelly {
  xFraction = 0;
  zFraction = 0;
  homeY = 0;
  y = 0;
  size = 0;
  phase = 0;
  driftSpeed = 0;
  lift = 0; // the push upward from each pulse on the beat (a spring pulls it back)
  liftSpeed = 0;
  // Each jelly's own character, so they never move in step:
  pulseRate = 0; // its resting pulse speed
  thrust = 0; // how hard it pushes on a beat
  homeZ = 0; // it wanders toward and away from the viewer at its own pace
  roamRate = 0;
  roamSeed = 0;
  pulseIn = -1; // seconds until it answers the last beat (-1 = nothing pending)
  kick = 0; // a burst of faster pulsing after it answers, fading
  squeeze = 0; // its bell's squeeze, eased toward the kick (no snapping)
}

export class UnderwaterReefScene extends IScene {
  sprites = new MathSprites();

  // The world is always 1000 units tall; its width follows the screen shape.
  // It is also WORLD_DEPTH deep (z, 0 = back, WORLD_DEPTH = front): the fish
  // swim in all three directions. The side view squashes z into size and fog;
  // the orbit and snorkel views (Reef3DView) show it for real.
  readonly WORLD_HEIGHT = 1000;
  readonly WORLD_DEPTH = 1400;
  readonly WORLD_WIDTH_3D = (this.WORLD_HEIGHT * 16.0) / 9.0; // the 3D views' fixed world width (a 16:9 screen's)
  readonly DEPTH_EDGE_MARGIN = 120; // like EDGE_MARGIN, front and back
  readonly WANDER_DEPTH_STRENGTH = 16; // wander nudges toward and away from the viewer
  readonly BEAT_TURN_RISE = 0.3; // how much a beat turn tilts up or down
  readonly PHASE_PER_SECOND = 1.0;
  readonly MAX_FRAME_SECONDS = 0.05;
  readonly PLANKTON_COUNT = 140;

  // ---- tuning numbers, all in one place --------------------------------------------
  // Sizes and distances are in world units (the world is 1000 units tall).

  // How the music is smoothed (0..1 per frame; smaller = slower, calmer).
  readonly BASS_SMOOTHING = 0.08;
  readonly MID_SMOOTHING = 0.08;
  readonly HIGH_SMOOTHING = 0.1;
  readonly BEAT_FADE_PER_FRAME = 0.9; // the beat pulse shrinks to 90% each frame
  readonly STARTLE_FADE_PER_SECOND = 0.7; // a startle lasts about 1.4 seconds

  // Schooling rules.
  readonly NEIGHBOUR_RANGE = 300; // fish further apart than this ignore each other
  readonly PERSONAL_SPACE_SCHOOLMATE = 1.0; // as a multiple of body length
  readonly PERSONAL_SPACE_OTHER_SPECIES = 1.6;
  readonly SEPARATION_STRENGTH = 260; // how hard fish push apart when too close
  readonly COHESION_STRENGTH = 38; // pull toward the school's middle
  readonly BASS_COHESION_BOOST = 2.2; // extra pull at full bass (bait ball)
  readonly ALIGNMENT_STRENGTH = 1.6; // how quickly a fish matches its school's direction

  // Predators and prey.
  readonly FLEE_STRENGTH = 520;
  readonly STARTLE_FLEE_RANGE_BOOST = 0.8; // predators scare from 80% further away when startled
  readonly PREDATOR_SIZE_ADVANTAGE = 1.4; // a fish only fears something this much longer than itself
  readonly PREY_MAX_SIZE_RATIO = 0.7; // a predator only chases fish this fraction of its size
  readonly CHASE_STRENGTH = 34;
  readonly STARTLE_CHASE_BOOST = 60;

  // Wandering, depth and edges.
  readonly WANDER_SIDEWAYS_STRENGTH = 18;
  readonly WANDER_VERTICAL_STRENGTH = 10;
  readonly WANDER_TURN_RATE = 0.35; // radians per second the wander direction drifts
  readonly WANDER_VERTICAL_SLOWDOWN = 0.8;
  readonly DEPTH_BAND_SPRING = 1.6; // pull back toward the preferred depth band
  readonly EDGE_MARGIN = 90;
  readonly EDGE_SPRING = 2.5;

  // Speed.
  readonly SLOWEST_SPEED_FRACTION = 0.45; // fish never go slower than this share of cruising speed
  readonly BEAT_SPEED_BOOST = 0.5;
  readonly ALARM_SPEED_BOOST = 0.9;
  readonly STARTLE_SPEED_BOOST = 0.6;
  readonly ALARM_FADE_PER_SECOND = 1.5;
  readonly MAX_PITCH_RADIANS = 0.6;
  readonly PITCH_EASE = 0.1;
  readonly TAIL_BEATS_BASE = 2.0; // tail beats per second
  readonly TAIL_BEATS_PER_SPEED = 0.045;

  // Drawing.
  readonly KELP_SWAY_BASE = 0.1;
  readonly KELP_SWAY_PER_MID = 0.12;
  readonly FAR_PLANT_LIMIT = 0.45; // depth cut-offs between kelp layers
  readonly MID_PLANT_LIMIT = 0.75;
  readonly NEAREST_PLANT_LIMIT = 1.01;
  readonly STRAP_KELP_SHARE = 0.0; // fraction of plants that are low strap-kelp clumps
  readonly STRAP_KELP_HEIGHT_SHARE = 0.65; // strap clumps grow this fraction of the giant kelp height
  readonly KELP_SIZE_FARTHEST = 0.55;
  readonly KELP_SIZE_RANGE = 0.7;
  readonly KELP_CLARITY_FARTHEST = 0.25; // how much of its true colour far kelp keeps
  readonly PLANKTON_SPEED_BASE = 6;
  readonly PLANKTON_SPEED_PER_MID = 14;
  readonly PLANKTON_BOB = 4;
  readonly PLANKTON_SIZE = 2.4;
  readonly SHAFT_COUNT = 6;
  readonly SHAFT_BASE_ALPHA = 16;
  readonly SHAFT_ALPHA_WOBBLE = 10;
  readonly SHAFT_ALPHA_PER_HIGH = 14;
  readonly WATER_BANDS = 28;
  readonly SEABED_NEAR_BASE = 880;
  readonly SEABED_FAR_BASE = 770;
  readonly NAME_TEXT_SIZE = 26;
  readonly JELLY_PULSE_RATE = 2.2; // pulses per second, in radians
  readonly JELLY_DRIFT_MIN = 0.004; // screen widths per second
  readonly JELLY_DRIFT_MAX = 0.01;
  readonly JELLY_WRAP_MARGIN = 0.1;
  readonly JELLY_BOB_HEIGHT = 18; // how far each pulse lifts the jelly
  readonly JELLY_SLOW_ROAM = 40; // slow up and down wandering
  readonly JELLY_ROAM_RATE = 0.2;

  // Dances on the beat (world units per second added to the swim, radians of roll).
  readonly DART_BURST = 140;
  readonly DART_ROLL = 0.9;
  readonly BOB_KICK = 70;
  readonly LUNGE_BURST = 230;
  readonly LUNGE_BASS = 0.45;
  readonly HOP_KICK = 130;
  readonly HOP_FORWARD = 40;
  readonly HOP_BASS = 0.35;
  readonly ARC_RISE = 160;
  readonly ARC_DIVE = 100;
  readonly ARC_FORWARD = 60;
  readonly DANCE_SPEED_ROOM = 1.2; // a dance burst may go this much past normal top speed
  readonly DANCE_FADE_PER_SECOND = 4.0; // roll and burst die away in about a quarter second
  // Jellyfish: each pulse on the beat (big ones every second beat) lifts them; a spring settles them back.
  readonly JELLY_THRUST = 140;
  readonly JELLY_SPRING = 6;
  readonly JELLY_DAMPING = 3;
  readonly JELLY_THRUST_SPREAD = 0.4; // each jelly pushes 60%..140% as hard
  readonly JELLY_PULSE_SPREAD = 0.25; // and pulses 75%..125% as fast
  readonly JELLY_ANSWER_CHANCE = 0.75; // share of beats a jelly answers at all
  readonly JELLY_ANSWER_DELAY = 0.35; // seconds: answers come up to this late
  readonly JELLY_KICK_FADE = 3.0; // per second
  readonly JELLY_SQUEEZE_EASE = 10.0; // per second
  readonly JELLY_LEFTWARD_SHARE = 0.4; // this share of jellies drift the other way
  readonly JELLY_DEPTH_ROAM = 0.12; // share of the depth they wander toward / away
  readonly JELLY_DEPTH_ROAM_RATE = 0.05; // radians per second (each jelly 50%..150% of this)
  readonly BEATS_REMEMBERED = 8; // the 3D plants feel this many recent beats (reef_world_vert.glsl)
  readonly BIG_JELLY_SIZE = 140;
  // Kelp rocks one way on a beat and back the other on the next.
  readonly KELP_BEAT_LEAN = 0.1; // share of plant height at the top
  readonly KELP_BASS_LEAN = 0.12;
  readonly KELP_LEAN_EASE = 0.06; // how quickly it swings over (per frame)
  readonly BLADE_FLUTTER_PER_HIGH = 1.5;
  // Starfish turn a small step on each beat, as if walking in time.
  readonly STAR_STEP = 0.12;
  readonly STAR_STEP_EASE = 0.15;

  // The beat as a conductor.
  readonly BEAT_TURN_STRENGTH = 90; // shared push when a school changes heading on a beat
  readonly BEAT_JELLY_RATE = 6.0; // extra jelly pulse speed on a beat
  readonly BEAT_KELP_WHIP = 2.2; // extra kelp wave speed on a beat
  readonly BEAT_SWAY_BOOST = 0.05; // extra kelp lean on a beat
  readonly BEAT_TURN_WOBBLE = 0.6; // how far from straight sideways a school's new heading can be (radians)

  // Species and frequency bands.
  readonly BAND_SPEED_BOOST = 0.45; // a species swims this much faster at full volume in its band
  readonly BAND_SWELL = 0.1; // and grows this much
  readonly BAND_EFFORT = 0.5; // and beats its tail this much harder
  readonly CRITTER_BASS_SWELL = 0.08; // seabed animals pulse with the bass

  // The fishing lure.
  readonly LURE_AGGRO_RANGE = 420; // fish this close take interest
  readonly LURE_PULL = 120; // how hard interested fish swim toward it
  readonly LURE_CIRCLE_STRENGTH = 60; // sideways push so fish circle it, not pile on
  readonly LURE_NIBBLE_RADIUS = 60; // plus half the fish's length: closer than this they dart away
  readonly LURE_NIBBLE_PUSH = 400;
  readonly LURE_STARTLE_LIMIT = 0.4; // a startled reef ignores the lure
  // The lure hangs from a boat drifting slowly on the surface. Each beat it is
  // given a new spot to swim to (near the boat) and a small upward tug, and it
  // gets there on a spring, so it never jumps or changes direction instantly:
  //     acceleration = LURE_SPRING * (target - position) - LURE_DAMPING * velocity
  readonly LURE_REACH = 320; // new spots are at most this far from the boat, sideways
  readonly LURE_SPRING = 1.6; // how hard it is pulled toward its spot
  readonly LURE_DAMPING = 2.2; // how quickly its swinging settles (higher = calmer)
  readonly LURE_MAX_SPEED = 220; // world units per second, never faster
  readonly LURE_TUG = 50; // upward flick on each beat (world units per second)
  readonly LURE_IDLE_SEGMENT = 2.5; // with no beat, pick a new spot after this long
  readonly LURE_FACING_EASE = 3.0; // per second: how quickly it turns to face where it swims
  readonly LURE_LONGEST_STEP = 0.05; // seconds: a long frame is split so the spring stays steady
  readonly BOAT_DRIFT_SPEED = 0.025; // the boat's wandering (cycles per second, roughly)
  readonly BOAT_MARGIN = 0.2; // keep the boat this share of the reef in from its edges
  readonly LURE_TOP_Y = 140;
  readonly LURE_BOTTOM_Y = 640;
  readonly LURE_SIDE_MARGIN = 0.12; // keep the lure this share of the width from each edge
  readonly LURE_SIZE = 46;
  readonly LURE_LINE_WIDTH = 2;
  readonly LURE_LINE_SAG = 18;
  readonly LURE_LINE_SWAY_RATE = 0.6; // the line's slow sway (radians per second)
  readonly LURE_LINE_DRAG = 0.25; // seconds: the line's middle trails behind a moving lure
  readonly LURE_LINE_TOP_Y = -60;
  readonly LURE_WIGGLE_RATE = 9;
  readonly LURE_GLOW_FADE = 0.9;
  readonly LURE_START_X = 0.5;
  readonly LURE_START_Y = 300;
  readonly BEAT_INTERVAL_EASE = 0.3; // how quickly the lure's tempo follows the song
  readonly MIN_BEAT_GAP = 0.25; // seconds between beats we believe
  readonly MAX_BEAT_GAP = 2.0;

  // Drops: build-up, event, settle.
  readonly DROP_BUILD_SECONDS = 8; // how early the build-up starts
  readonly BUILD_COHESION_BOOST = 1.5; // schools ball up as a drop nears
  readonly BUILD_ORBIT_STRENGTH = 70; // predators circle the school
  readonly BUILD_SHAFT_DIM = 0.5; // light shafts dim before the drop...
  readonly DROP_SCATTER_SPEED = 260; // ...then everything bursts apart
  readonly DROP_AFTERGLOW_FADE = 0.5; // per second
  readonly DROP_SHAFT_BOOST = 40; // ...and the shafts blaze softly
  readonly DROP_KELP_WHIP = 5;
  readonly DROP_KICK_FADE_PER_FRAME = 0.97;
  readonly DROP_JUMP_IGNORE_MS = 1500; // a bigger jump in song position is a seek, not a drop

  // The water shaders.
  readonly RAY_BASE_STRENGTH = 1.0; // god rays at rest
  readonly RAY_DROP_BOOST = 2.5; // extra god-ray light just after a drop
  readonly WOBBLE_PIXELS = 2.0; // refraction sway at full knob

  // The drifting camera (world units and radians per second).
  readonly CAMERA_DRIFT = 55;
  readonly CAMERA_DRIFT_RATE = 0.045;
  readonly CAMERA_BOB = 14;
  readonly CAMERA_BOB_RATE = 0.07;
  // How much each layer follows the camera: far things barely move, near things move most.
  readonly PARALLAX_FAR = 0.3;
  readonly PARALLAX_SEABED = 0.7;
  readonly PARALLAX_ANIMALS = 0.85;
  readonly PARALLAX_NEAREST = 1.3;
  readonly PARALLAX_PLANKTON_MIN = 0.4; // plus each speck's own depth (0.3..1)
  readonly FLOOR_DRAW_MARGIN = 140; // draw the seabed this far past each edge so drift never shows a gap
  readonly PLANKTON_FAR_LIMIT = 0.55; // depth cut-offs between speck sizes
  readonly PLANKTON_MID_LIMIT = 0.8;
  readonly PLANKTON_NEAR_SIZE = 2.2; // nearest specks this many times bigger, and fainter

  // Light on the animals and plants (see MathSprites "lighting").
  readonly SUNLIGHT_FALLOFF = 1.2; // sunlight at depth y = exp(-falloff * y / 1000)
  readonly SUNLIGHT_BUILD_DIM = 0.35; // the reef darkens a little as a drop nears
  readonly SUNLIGHT_DROP_BOOST = 0.6; // and flares after it
  readonly PLANT_LIGHT_FAR = 0.55; // far kelp gets this share of the light
  // Fish depth: nearer fish are bigger, clearer and shift more with the camera.
  readonly FISH_FAR_SCALE = 0.78;
  readonly FISH_NEAR_SCALE = 1.12;
  readonly FISH_FAR_FOG = 0.38; // how much the farthest fish fade into the water
  readonly FISH_DEPTH_PARALLAX = 0.45; // extra camera shift between the farthest and nearest fish
  // Shadows on the seabed, under each fish.
  readonly SHADOW_FADE_HEIGHT = 650; // no shadow from fish higher than this above the floor
  readonly SHADOW_ALPHA = 75;
  readonly SHADOW_SPREAD = 0.0012; // higher fish cast wider, softer shadows (per world unit)
  readonly SHADOW_SLANT = 0.22; // the sun is up-left, so shadows fall a little to the right
  readonly SHADOW_FLATNESS = 0.16; // shadow height as a share of its width

  // Colours (0xAARRGGBB), set by each environment.
  title = 'Reef';
  waterTop = 0xff0e5a6e | 0;
  waterBottom = 0xff031b2b | 0;
  kelpStalk = 0xff8c6a1e | 0;
  kelpLeaf = 0xffb98c2b | 0;
  floorColour = 0xff1b2c2e | 0;
  farFloorColour = 0xff0c2a33 | 0;
  rockColour = 0xff263a3c | 0;
  shaftColour = 0xffbfefff | 0;
  jellyBell = 0x99d9e8ff | 0;
  jellyGlow = 0xffbfd8ff | 0;
  // The grown reef in the 3D views (ReefGenerator) picks from these.
  fanColours: Int32Array = Int32Array.of(0xffe0602a | 0, 0xffc0304a | 0, 0xffe8a040 | 0);
  spongeColours: Int32Array = Int32Array.of(0xffe0b040 | 0, 0xffd06a3a | 0, 0xffb8a070 | 0);

  groups: FishGroup[] = [];
  fish: ReefFish[] = [];
  drawOrder: ReefFish[] = []; // the same fish, far to near (side view)
  farToNear = (a: ReefFish, b: ReefFish) => {
    return a.z - b.z;
  };
  plants: ReefPlant[] = [];
  critters: ReefCritter[] = [];
  jellies: ReefJelly[] = [];
  rockFractions: Float32Array = new Float32Array(9);
  planktonX: Float32Array = new Float32Array(this.PLANKTON_COUNT);
  planktonY: Float32Array = new Float32Array(this.PLANKTON_COUNT);
  planktonDepth: Float32Array = new Float32Array(this.PLANKTON_COUNT);

  configured = false;

  spawned = false;

  showNames = false;

  lureOn = true;
  worldWidth = 1778;
  time = 0;
  kelpPhase = 0;
  smoothBass = 0;
  smoothMid = 0;
  smoothHigh = 0;
  beatKick = 0;
  startle = 0;
  beatCount = 0;
  kelpLeanTarget = 0;
  kelpLeanNow = 0;
  starTurnTarget = 0;
  starTurn = 0;
  recentBeatTimes: Float32Array = Float32Array.of(-100, -100, -100, -100, -100, -100, -100, -100); // newest first
  recentBeatPush: Float32Array = new Float32Array(8);
  lastNs = -1;

  // Drops.
  dropBuild = 0;
  dropAfterglow = 0;
  dropKick = 0;
  lastSongPositionMs = -1;

  // The lure rides a cubic Bezier curve: four points (start, two pulls, end).
  lureX = 0;
  lureY = 0;
  lureZ = 0;
  lureWiggle = 0;
  lureGlow = 0;
  lureVX = 0; // how fast it moves (the 3D views point it this way)
  lureVY = 0;
  lureVZ = 0;
  lureFacingRight = true;
  lureStarted = false;
  lureTargetX = 0;
  lureTargetY = 0;
  lureTargetZ = 0;
  lureSpeedX = 0;
  lureSpeedY = 0;
  lureSpeedZ = 0;
  boatX = 0;
  boatZ = 0;
  boatHeading = 0;
  lastLureTarget = -10;
  beatInterval = 0.5;
  lastBeatTime = -10;
  lureLook!: FishLook;
  orcaLook!: FishLook;
  dolphinLook!: FishLook;
  copperLook!: FishLook;

  pSpeed = new SceneParam('speed', 'Swim Speed', 0.3, 2.0, 1.0);
  pSway = new SceneParam('sway', 'Kelp Sway', 0.0, 2.0, 1.0);
  pCaustics = new SceneParam('caustics', 'Caustic Light', 0.0, 2.0, 1.0);
  pWobble = new SceneParam('wobble', 'Water Wobble', 0.0, 2.0, 1.0);
  pDrift = new SceneParam('drift', 'Camera Drift', 0.0, 2.0, 1.0);
  params: SceneParam[] = [this.pSpeed, this.pSway, this.pCaustics, this.pWobble, this.pDrift];

  // How the reef is shown: a camera circling it, a snorkeller floating
  // through it (both drawn by Reef3DView), or the flat side view.
  readonly VIEW_ORBIT = 0;
  readonly VIEW_SNORKEL = 1;
  readonly VIEW_SIDE = 2;
  readonly VIEW_MACRO = 3;
  readonly VIEW_NAMES: string[] = ['orbit', 'snorkel', 'side', 'macro'];
  view = this.VIEW_ORBIT;
  view3D!: Reef3DView;
  // In 3D the seabed carries its own caustics, so the screen-wide ones are lighter.
  readonly CAUSTICS_ON_SCREEN_IN_3D = 0.12; // low: the 3D reef lays its own caustics on the world (reef_world_frag.glsl); a strong screen net looks see-through

  waterShader!: PShader;

  postShader!: PShader;
  waterCanvas = new ShaderCanvas();
  shadersFailed = false;
  cameraX = 0;
  cameraY = 0;

  // Subclasses fill in the cast here.
  configure(): void {}

  // The reef's own random numbers. Same formula as Processing's random(), so
  // randomSeed(11) grows exactly the same reef, but no other code takes numbers
  // from it: the reef can be grown on the background thread (prepareOffThread)
  // while the startup screen keeps calling random() on the draw thread.
  readonly reefRandom = new JavaRandom();
  randomSeed(seed: number): void {
    this.reefRandom.setSeed(seed);
  }
  random(high: number): number {
    if (high === 0 || high !== high) return 0;
    let value: number;
    do {
      value = Math.fround(this.reefRandom.nextFloat() * Math.fround(high));
    } while (value === high);
    return value;
  }
  randomWithLowHigh(low: number, high: number): number {
    [low, high] = [Math.fround(low), Math.fround(high)];
    if (low >= high) return low;
    let value: number;
    do {
      value = Math.fround(this.random(Math.fround(high - low)) + low);
    } while (value === high);
    return value;
  }

  // Grown once; synchronized because the background thread may be doing it.
  growOnce(): void {
    if (this.configured) return;
    this.randomSeed(11);
    this.configure();
    this.configured = true;
  }

  makeLureLook(): FishLook {
    return new FishLook(0.2, 0.5, 0.6, 0.26, 0.22, 0xffd80883 | 0, 0xffff93d9 | 0, 0xff7418b7 | 0);
  }

  onEnter(): void {
    this.growOnce();
    this.lureLook = this.makeLureLook();
    this.sprites.lit = true;
    {
      if (this.view3D == null) this.view3D = new Reef3DView(this);
    }
    this.view3D.portal.sceneEntered();
    this.lastNs = -1;
    this.loadWaterShaders();
  }

  loadWaterShaders(): void {
    if (this.shadersFailed || (this.waterShader != null && this.postShader != null)) return;
    try {
      this.waterShader = loadShader('shaders/reef_water.glsl');
      this.postShader = loadShader('shaders/reef_post.glsl');
      this.waterCanvas.restartClock();
    } catch (e) {
      println('[Reef] water shaders failed, using flat water: ' + e.message);
      this.shadersFailed = true;
      this.waterShader = this.postShader = null;
    }
  }

  // Shaders want colours as three 0..1 numbers.
  setShaderColour(s: PShader, name: string, colour: number): void {
    s.set(name, app.g.red(colour) / 255.0, app.g.green(colour) / 255.0, app.g.blue(colour) / 255.0);
  }
  // Build the 3D reef, upload it to the graphics card and compile every shader now
  // (about half a second per reef), instead of on the first frame of a live switch.
  readonly WARM_UP_FRAMES = 2;

  needsWarmUp(): boolean {
    return true;
  }

  warmUp(pg: PGraphics): void {
    this.onEnter();
    for (let i = 0; i < this.WARM_UP_FRAMES; i++) {
      pg.beginDraw();
      this.drawScene(pg);
      pg.endDraw();
    }
    if (this.view3D != null) this.view3D.portal.warmUp(pg);
    this.onExit();
  }

  onExit(): void {
    this.holdingForward = this.holdingBack = this.holdingLeft = this.holdingRight = false;
    this.dragging = false;
  }

  // ---- building the cast ---------------------------------------------------------

  addForest(count: number, minHeight: number, maxHeight: number): void {
    for (let i = 0; i < count; i++) {
      const p = new ReefPlant();
      p.xFraction = (i + this.randomWithLowHigh(0.2, 0.9)) / count;
      p.depth = this.random(1);
      p.height = this.randomWithLowHigh(minHeight, maxHeight);
      p.phaseOffset = this.random(TWO_PI);
      p.isStrap = this.random(1) < this.STRAP_KELP_SHARE;
      this.plants.push(p);
    }
  }

  addCritter(kind: number, xFraction: number, size: number, a: number, b: number, c: number): void {
    const r = new ReefCritter();
    r.kind = kind;
    r.xFraction = xFraction;
    r.size = size;
    r.colourA = a;
    r.colourB = b;
    r.colourC = c;
    r.seed = this.random(TWO_PI);
    r.zFraction = this.hashFraction(r.seed * Math.fround(91.7)); // from the seed, so adding depth leaves the side view unchanged
    this.critters.push(r);
  }

  addJelly(xFraction: number, y: number, size: number): void {
    const j = new ReefJelly();
    j.xFraction = xFraction;
    j.homeY = y;
    j.y = y;
    j.size = size;
    j.phase = this.random(TWO_PI);
    j.driftSpeed =
      this.randomWithLowHigh(this.JELLY_DRIFT_MIN, this.JELLY_DRIFT_MAX) * (this.random(1) < this.JELLY_LEFTWARD_SHARE ? -1 : 1);
    j.zFraction = 0.15 + 0.7 * this.hashFraction(j.phase * Math.fround(53.1));
    j.homeZ = j.zFraction;
    j.pulseRate = this.JELLY_PULSE_RATE * this.randomWithLowHigh(1 - this.JELLY_PULSE_SPREAD, 1 + this.JELLY_PULSE_SPREAD);
    j.thrust = this.JELLY_THRUST * this.randomWithLowHigh(1 - this.JELLY_THRUST_SPREAD, 1 + this.JELLY_THRUST_SPREAD);
    j.roamRate = this.JELLY_DEPTH_ROAM_RATE * this.randomWithLowHigh(0.5, 1.5);
    j.roamSeed = this.random(TWO_PI);
    this.jellies.push(j);
  }

  addRocks(): void {
    for (let i = 0; i < this.rockFractions.length; i++)
      this.rockFractions[i] = (i + this.randomWithLowHigh(0.2, 0.8)) / this.rockFractions.length;
    for (let i = 0; i < this.PLANKTON_COUNT; i++) {
      this.planktonX[i] = this.random(1) * 1800;
      this.planktonY[i] = this.random(this.WORLD_HEIGHT);
      this.planktonDepth[i] = this.randomWithLowHigh(0.3, 1.0);
    }
  }

  // A steady 0..1 number from any input: same input, same answer. Used to
  // give things a depth without calling random(), which would reshuffle the
  // rest of the cast.
  hashFraction(n: number): number {
    return sineLeftover(n);
  }

  addGroup(
    name: string,
    look: FishLook,
    count: number,
    size: number,
    speed: number,
    yLow: number,
    yHigh: number,
    schooling: boolean,
    predator: boolean,
    band: number,
    lureInterest: number,
  ): FishGroup {
    const g = new FishGroup(name, look, count, size, speed, yLow, yHigh, schooling, predator);
    g.band = band;
    g.lureInterest = lureInterest;
    this.groups.push(g);
    return g;
  }

  // Fish need the screen width to be placed, so this runs on the first frame.
  spawnFish(): void {
    this.fish.length = 0;
    for (const g of this.groups) {
      const centreX = Math.fround(this.randomWithLowHigh(0.2, 0.8) * Math.fround(this.worldWidth));
      const centreY = this.randomWithLowHigh(g.yLow, g.yHigh);
      const centreZ = this.WORLD_DEPTH * (0.3 + 0.4 * this.hashFraction(centreX));
      for (let i = 0; i < g.count; i++) {
        const f = new ReefFish();
        f.group = g;
        const spread = Math.fround(g.schooling ? g.size * Math.fround(2.2) : this.worldWidth * Math.fround(0.3));
        f.x = constrain(centreX + this.randomWithLowHigh(-spread, spread), 90, this.worldWidth - 90);
        f.y = constrain(centreY + this.randomWithLowHigh(-spread * 0.5, spread * 0.5), g.yLow, g.yHigh);
        f.z = constrain(
          centreZ + spread * (this.hashFraction(Math.fround(i * Math.fround(7.3)) + centreX) * 2 - 1),
          this.DEPTH_EDGE_MARGIN,
          this.WORLD_DEPTH - this.DEPTH_EDGE_MARGIN,
        );
        const heading = this.random(TWO_PI);
        f.vx = cos(heading) * g.cruiseSpeed * 0.7;
        f.vy = sin(heading) * g.cruiseSpeed * 0.2;
        f.vz = sin(heading * 1.7) * g.cruiseSpeed * 0.5;
        f.phase = this.random(TWO_PI);
        f.seed = this.random(TWO_PI);
        // Use the existing seed so the rest of the reef spawns as before.
        f.pace = 1.0 + 0.16 * sin(f.seed);
        f.wanderRate = this.WANDER_TURN_RATE * (1.0 + 0.4 * cos(f.seed * 3));
        f.depth = f.z / this.WORLD_DEPTH;
        this.fish.push(f);
      }
    }
    this.drawOrder.length = 0;
    this.drawOrder.push(...this.fish);
    this.spawned = true;
  }

  // ---- the seabed ----------------------------------------------------------------

  // Height of the near seabed at world position x: a few sine waves of
  // different size added together make a believable rocky bump line.
  floorY(x: number): number {
    return this.SEABED_NEAR_BASE + 26 * sin(x * 0.006 + 1.3) + 15 * sin(x * 0.017 + 4.0) + 7 * sin(x * 0.041);
  }
  farFloorY(x: number): number {
    return this.SEABED_FAR_BASE + 22 * sin(x * 0.004 + 0.4) + 10 * sin(x * 0.013 + 2.0);
  }

  // ---- the frame -------------------------------------------------------------------

  // The reef draws on every screen refresh (144 Hz on a 144 Hz display), so
  // everything moves by elapsed time. The tuning numbers below were written as
  // "per frame at 60 fps"; these convert them for a frame of any length:
  //   ease:  lerp(x, target, k) per 60 fps frame  ->  1 - (1 - k)^(seconds * 60)
  //   fade:  x *= f per 60 fps frame              ->  f^(seconds * 60)
  readonly TUNED_AT_FPS = 60;
  frameSeconds = 0;
  ease(perFrameAt60: number): number {
    return 1 - pow(1 - perFrameAt60, this.frameSeconds * this.TUNED_AT_FPS);
  }
  fade(perFrameAt60: number): number {
    return pow(perFrameAt60, this.frameSeconds * this.TUNED_AT_FPS);
  }

  // A beat stays "on" for a whole 60 Hz logic tick, which can span two or three
  // of our frames: act on it once.
  lastBeatTick = -1;
  beatThisTick(): boolean {
    if (!app.analyzer.isBeat || app.config.logicalFrameCount === this.lastBeatTick) return false;
    this.lastBeatTick = app.config.logicalFrameCount;
    return true;
  }
  beatNow = false;

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // nanoTime, not millis(): at 144 Hz a frame is 6.9 ms, and whole milliseconds
    // would flip between 6 and 7, making every movement stutter by +-14%.
    const now = frameNanos(); // real nanoTime, or pretend time in the speed test
    const dt = this.lastNs < 0 ? 0 : min((now - this.lastNs) / 1e9, this.MAX_FRAME_SECONDS);
    this.lastNs = now;
    this.time += dt;
    this.frameSeconds = dt;
    this.beatNow = this.beatThisTick();
    this.smoothBass = lerp(this.smoothBass, app.analyzer.bass, this.ease(this.BASS_SMOOTHING));
    this.smoothMid = lerp(this.smoothMid, app.analyzer.mid, this.ease(this.MID_SMOOTHING));
    this.smoothHigh = lerp(this.smoothHigh, app.analyzer.high, this.ease(this.HIGH_SMOOTHING));
    this.beatKick *= this.fade(this.BEAT_FADE_PER_FRAME);
    if (this.beatNow) this.beatKick = 1.0;
    this.startle = max(0, this.startle - dt * this.STARTLE_FADE_PER_SECOND);
    if (this.beatNow) this.conductBeat();
    this.updateDrops(dt);
    this.dropKick *= this.fade(this.DROP_KICK_FADE_PER_FRAME);
    this.kelpPhase +=
      dt * this.PHASE_PER_SECOND * (0.8 + 0.8 * this.smoothMid + this.BEAT_KELP_WHIP * this.beatKick + this.DROP_KELP_WHIP * this.dropKick);

    this.kelpLeanNow = lerp(this.kelpLeanNow, this.kelpLeanTarget, this.ease(this.KELP_LEAN_EASE));
    this.starTurn = lerp(this.starTurn, this.starTurnTarget, this.ease(this.STAR_STEP_EASE));
    this.sprites.beat = this.beatKick;
    this.sprites.kelpLeanAmount = this.kelpLeanNow * this.pSway.value;
    this.sprites.bladeFlutter = 1.0 + this.BLADE_FLUTTER_PER_HIGH * this.smoothHigh;

    // The side view stretches the world to the screen's shape. The 3D views use one
    // fixed shape instead: the reef's layout is grown from the world's width, so if
    // it followed the screen, every window resize (startup, F11) would grow and
    // upload a whole new reef (about half a second each) and change how it looks.
    const scaleToScreen = pg.height / this.WORLD_HEIGHT;
    this.worldWidth = this.view === this.VIEW_SIDE ? pg.width / scaleToScreen : this.WORLD_WIDTH_3D;
    if (!this.spawned) this.spawnFish();

    this.updateFish(dt);
    this.updateJellies(dt);
    this.updatePlankton(dt);
    this.updateLure(dt);
    this.cameraX = this.CAMERA_DRIFT * this.pDrift.value * sin(this.time * this.CAMERA_DRIFT_RATE);
    this.cameraY = this.CAMERA_BOB * this.pDrift.value * sin(this.time * this.CAMERA_BOB_RATE + 1.0);

    if (this.waterShader == null && !this.shadersFailed) this.loadWaterShaders();
    if (this.view !== this.VIEW_SIDE) {
      if (this.view3D == null) this.view3D = new Reef3DView(this);
      if (!this.view3D.portal.busy()) {
        this.view3D.swim(
          dt,
          (this.holdingForward ? 1 : 0) - (this.holdingBack ? 1 : 0),
          (this.holdingRight ? 1 : 0) - (this.holdingLeft ? 1 : 0),
        );
      }
      this.view3D.draw(pg, dt, this.view);
      return;
    }
    let shaded = !this.shadersFailed;
    if (shaded) shaded = this.drawShaderWater(pg);
    if (!shaded) this.drawWater(pg);

    pg.pushMatrix();
    pg.scale(scaleToScreen);
    if (!shaded) this.drawShafts(pg);
    this.enterLayer(pg, this.PARALLAX_FAR);
    this.drawFarFloor(pg);
    this.drawPlants(pg, 0.0, this.FAR_PLANT_LIMIT);
    pg.popMatrix();
    this.enterLayer(pg, this.PARALLAX_SEABED);
    this.drawNearFloor(pg);
    this.drawPlants(pg, this.FAR_PLANT_LIMIT, this.MID_PLANT_LIMIT);
    this.drawCritters(pg);
    this.drawFishShadows(pg);
    pg.popMatrix();
    this.enterLayer(pg, this.PARALLAX_ANIMALS);
    this.drawFishAndJellies(pg);
    pg.popMatrix();
    this.enterLayer(pg, this.PARALLAX_NEAREST);
    this.drawPlants(pg, this.MID_PLANT_LIMIT, this.NEAREST_PLANT_LIMIT);
    pg.popMatrix();
    this.drawPlankton(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);

    if (shaded) this.applyWaterPost(pg);

    // Names go on after the water pass so the text stays crisp.
    if (this.showNames) {
      pg.pushMatrix();
      pg.scale(scaleToScreen);
      this.enterLayer(pg, this.PARALLAX_ANIMALS);
      this.drawNames(pg);
      pg.popMatrix();
      pg.popMatrix();
    }
  }

  // Shift the drawing by the camera, scaled by how near this layer is.
  // Pair every call with pg.popMatrix().
  enterLayer(pg: PGraphics, parallax: number): void {
    pg.pushMatrix();
    pg.translate(-this.cameraX * parallax, -this.cameraY * parallax);
  }

  // The camera drift in screen heights, which is what the shaders measure in.
  cameraShiftForShader(): number {
    if (this.view !== this.VIEW_SIDE && this.view3D != null) return this.view3D.shaderShift();
    return (this.cameraX * this.PARALLAX_SEABED) / this.WORLD_HEIGHT;
  }

  // How much sunlight reaches world depth y (1 at the surface, less below).
  sunlightAt(y: number): number {
    let light = exp((-this.SUNLIGHT_FALLOFF * y) / this.WORLD_HEIGHT);
    light *= (1.0 - this.SUNLIGHT_BUILD_DIM * this.dropBuild) * (1.0 + this.SUNLIGHT_DROP_BOOST * this.dropAfterglow);
    return constrain(light, 0, 1);
  }

  waterColourAt(y: number): number {
    return app.g.lerpColor(this.waterTop, this.waterBottom, constrain(y / this.WORLD_HEIGHT, 0, 1));
  }

  fishScale(f: ReefFish): number {
    return lerp(this.FISH_FAR_SCALE, this.FISH_NEAR_SCALE, f.depth);
  }

  // Soft dark ovals on the seabed under each fish: two layered ovals, a wide
  // faint one and a smaller darker one, so the edge looks soft.
  drawFishShadows(pg: PGraphics): void {
    pg.noStroke();
    for (const f of this.fish) {
      const floorHere = this.floorY(f.x);
      const heightAboveFloor = floorHere - f.y;
      if (heightAboveFloor < 0 || heightAboveFloor > this.SHADOW_FADE_HEIGHT) continue;
      const strength = (1.0 - heightAboveFloor / this.SHADOW_FADE_HEIGHT) * this.sunlightAt(0);
      const width = f.group.size * this.fishScale(f) * (1.0 + heightAboveFloor * this.SHADOW_SPREAD);
      const x = f.x + heightAboveFloor * this.SHADOW_SLANT;
      pg.fill(0, this.SHADOW_ALPHA * 0.5 * strength);
      pg.ellipse(x, floorHere, width * 1.3, width * 1.3 * this.SHADOW_FLATNESS);
      pg.fill(0, this.SHADOW_ALPHA * strength);
      pg.ellipse(x, floorHere, width * 0.8, width * 0.8 * this.SHADOW_FLATNESS);
    }
  }

  rayStrength(): number {
    return this.RAY_BASE_STRENGTH * (1.0 - this.BUILD_SHAFT_DIM * this.dropBuild) + this.RAY_DROP_BOOST * this.dropAfterglow;
  }

  // The open water, drawn by reef_water.glsl. Returns false if the shader broke.
  drawShaderWater(pg: PGraphics): boolean {
    try {
      this.setShaderColour(this.waterShader, 'u_waterTop', this.waterTop);
      this.setShaderColour(this.waterShader, 'u_waterBottom', this.waterBottom);
      this.setShaderColour(this.waterShader, 'u_lightColour', this.shaftColour);
      this.waterShader.set('u_rayStrength', this.rayStrength());
      this.waterShader.set('u_cameraShift', this.cameraShiftForShader());
      pg.resetShader();
      this.waterCanvas.draw(pg, this.waterShader, null);
      return true;
    } catch (e) {
      println('[Reef] water shader error, using flat water: ' + e.message);
      this.shadersFailed = true;
      pg.resetShader();
      return false;
    }
  }

  // Caustics and refraction wobble over the finished picture (reef_post.glsl).
  applyWaterPost(pg: PGraphics): void {
    try {
      this.postShader.set('u_resolution', pg.pixelWidth, pg.pixelHeight);
      this.postShader.set('u_time', this.time);
      this.postShader.set('u_beat', this.beatKick);
      this.postShader.set('u_bass', this.smoothBass);
      this.setShaderColour(this.postShader, 'u_lightColour', this.shaftColour);
      this.postShader.set('u_caustics', this.pCaustics.value * (this.view === this.VIEW_SIDE ? 1.0 : this.CAUSTICS_ON_SCREEN_IN_3D));
      this.postShader.set('u_wobble', this.WOBBLE_PIXELS * this.pWobble.value);
      this.postShader.set('u_cameraShift', this.cameraShiftForShader());
      pg.filter(this.postShader);
    } catch (e) {
      println('[Reef] water post shader error, skipping it: ' + e.message);
      this.shadersFailed = true;
    }
  }

  // ---- the beat, drops and the lure -------------------------------------------------

  // Each beat, every school picks one new shared heading (mostly sideways).
  // They all feel the same push, so the whole school turns together.
  conductBeat(): void {
    this.beatCount++;
    const evenBeat = this.beatCount % 2 === 0;
    for (const f of this.fish) this.dance(f, evenBeat);
    for (const j of this.jellies) {
      const big = j.size >= this.BIG_JELLY_SIZE;
      if ((!big || evenBeat) && this.random(1) < this.JELLY_ANSWER_CHANCE) j.pulseIn = this.random(this.JELLY_ANSWER_DELAY);
    }
    const rock = (evenBeat ? 1 : -1) * (this.KELP_BEAT_LEAN + this.KELP_BASS_LEAN * this.smoothBass);
    this.kelpLeanTarget = rock;
    // Remember this beat for the 3D plants, newest first.
    for (let i = this.BEATS_REMEMBERED - 1; i > 0; i--) {
      this.recentBeatTimes[i] = this.recentBeatTimes[i - 1];
      this.recentBeatPush[i] = this.recentBeatPush[i - 1];
    }
    this.recentBeatTimes[0] = this.time;
    this.recentBeatPush[0] = rock;
    this.starTurnTarget += this.STAR_STEP;
    this.danceSchools();
  }

  // One fish's move on this beat, by its species' dance.
  dance(f: ReefFish, evenBeat: boolean): void {
    const speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) + 0.001;
    const aheadX = f.vx / speed;
    const aheadY = f.vy / speed;
    const aheadZ = f.vz / speed;
    switch (f.group.dance) {
      case DANCE_DART:
        f.vx += aheadX * this.DART_BURST;
        f.vy += aheadY * this.DART_BURST;
        f.vz += aheadZ * this.DART_BURST;
        f.roll = (evenBeat ? 1 : -1) * this.DART_ROLL;
        f.burst = 1;
        break;
      case DANCE_BOB:
        f.vy += (evenBeat ? -1 : 1) * this.BOB_KICK;
        f.burst = 0.5;
        break;
      case DANCE_LUNGE:
        if (this.smoothBass < this.LUNGE_BASS) break;
        f.vx += aheadX * this.LUNGE_BURST;
        f.vz += aheadZ * this.LUNGE_BURST;
        f.burst = 1;
        break;
      case DANCE_HOP:
        if (this.smoothBass < this.HOP_BASS) break;
        f.vy -= this.HOP_KICK;
        f.vx += aheadX * this.HOP_FORWARD;
        f.vz += aheadZ * this.HOP_FORWARD;
        f.burst = 1;
        break;
      case DANCE_ARC:
        f.vy += evenBeat ? -this.ARC_RISE : this.ARC_DIVE;
        f.vx += aheadX * this.ARC_FORWARD;
        f.vz += aheadZ * this.ARC_FORWARD;
        f.burst = 0.7;
        break;
    }
  }

  danceSchools(): void {
    for (const g of this.groups) {
      if (!g.schooling) continue;
      // Mostly sideways (as seen from the side), swinging toward or away from us by up to BEAT_TURN_WOBBLE.
      const heading = this.randomWithLowHigh(-this.BEAT_TURN_WOBBLE, this.BEAT_TURN_WOBBLE) + (this.random(1) < 0.5 ? 0 : PI);
      g.turnX = cos(heading);
      g.turnZ = sin(heading);
      g.turnY = this.randomWithLowHigh(-this.BEAT_TURN_RISE, this.BEAT_TURN_RISE);
    }
  }

  updateDrops(dt: number): void {
    this.dropBuild = 0;
    if (app.dropPredictor != null && app.dropPredictor.isReady && app.audio.player != null) {
      const position = app.audio.player.position();
      this.dropBuild = app.dropPredictor.majorImminentDropFactor(position, this.DROP_BUILD_SECONDS);
      const normalPlayback =
        this.lastSongPositionMs >= 0 && position > this.lastSongPositionMs && position - this.lastSongPositionMs < this.DROP_JUMP_IGNORE_MS;
      if (normalPlayback) {
        for (const dropTime of app.dropPredictor.majorDropTimes) {
          if (this.lastSongPositionMs < dropTime && dropTime <= position) this.triggerDrop();
        }
      }
      this.lastSongPositionMs = position;
    }
    this.dropAfterglow = max(0, this.dropAfterglow - dt * this.DROP_AFTERGLOW_FADE);
  }

  // The drop: predators lunge and the schools burst apart, jellies pulse,
  // the kelp whips and the light shafts blaze softly, then it all settles.
  triggerDrop(): void {
    this.startle = 1.0;
    this.dropAfterglow = 1.0;
    this.dropKick = 1.0;
    for (const f of this.fish) {
      if (f.group.predator) continue;
      f.vx += this.randomWithLowHigh(-1, 1) * this.DROP_SCATTER_SPEED;
      f.vy += this.randomWithLowHigh(-1, 1) * this.DROP_SCATTER_SPEED * 0.5;
      f.vz += this.randomWithLowHigh(-1, 1) * this.DROP_SCATTER_SPEED;
    }
    for (const j of this.jellies) j.pulseIn = this.random(this.JELLY_ANSWER_DELAY); // every jelly answers a drop, each in its own time
  }

  bezierPoint(a: number, b: number, c: number, d: number, t: number): number {
    const u = 1.0 - t;
    return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  }

  // The boat wanders over the middle of the reef along a slow, never-repeating loop
  // (two sine waves per axis at unrelated speeds), pointing the way it drifts.
  crewPulse = 0;
  crewDrive = 0;
  updateBoat(dt: number): void {
    const t = this.time * this.BOAT_DRIFT_SPEED * TWO_PI;
    const spanX = this.worldWidth * (0.5 - this.BOAT_MARGIN);
    const spanZ = this.WORLD_DEPTH * (0.5 - this.BOAT_MARGIN);
    const x = this.worldWidth * 0.5 + spanX * (0.7 * sin(t) + 0.3 * sin(t * 2.3 + 1.0));
    const z = this.WORLD_DEPTH * 0.5 + spanZ * (0.7 * sin(t * 0.8 + 2.0) + 0.3 * sin(t * 1.9));
    // Steer along the analytic tangent, including at very small frame intervals.
    const dx = spanX * (0.7 * cos(t) + 0.69 * cos(t * 2.3 + 1));
    const dz = spanZ * (0.56 * cos(t * 0.8 + 2) + 0.57 * cos(t * 1.9));
    const turn = atan2(dz, dx) - this.boatHeading;
    this.boatHeading += constrain(atan2(sin(turn), cos(turn)), -dt * 0.65, dt * 0.65);
    this.boatX = x;
    this.boatZ = z;
  }

  // A fresh spot for the lure: somewhere below the boat, within reach of the line.
  pickLureTarget(tug: boolean): void {
    this.lureTargetX = constrain(
      this.boatX + this.randomWithLowHigh(-1, 1) * this.LURE_REACH,
      this.LURE_SIDE_MARGIN * this.worldWidth,
      (1 - this.LURE_SIDE_MARGIN) * this.worldWidth,
    );
    this.lureTargetZ = constrain(
      this.boatZ + this.randomWithLowHigh(-1, 1) * this.LURE_REACH,
      0.1 * this.WORLD_DEPTH,
      0.9 * this.WORLD_DEPTH,
    );
    this.lureTargetY = this.randomWithLowHigh(this.LURE_TOP_Y, this.LURE_BOTTOM_Y);
    if (tug) this.lureSpeedY -= this.LURE_TUG;
    this.lastLureTarget = this.time;
  }

  lureHalo(pg: PGraphics, x: number, y: number): void {
    const pulse = 0.18 + 0.82 * this.lureGlow;
    for (let ring = 10; ring > 0; ring--) {
      const radius = ring * 0.1;
      const diameter = this.LURE_SIZE * (0.24 + radius * (1.12 + 0.42 * pulse));
      pg.fill(255, 24 + 64 * (1 - radius), 162 + 60 * (1 - radius), 12 * pulse * (1 - radius * radius));
      pg.ellipse(x, y, diameter, diameter);
    }
  }

  updateLure(dt: number): void {
    this.updateBoat(dt);
    // Two damped stages keep both the pose and its velocity continuous on a beat.
    this.crewDrive = lerp(this.crewDrive, this.beatKick, 1 - exp(-18 * dt));
    this.crewPulse = lerp(this.crewPulse, this.crewDrive, 1 - exp(-13 * dt));
    if (!this.lureStarted) {
      this.lureX = this.boatX;
      this.lureY = this.LURE_START_Y;
      this.lureZ = this.boatZ;
      this.lureStarted = true;
      this.pickLureTarget(false);
    }
    this.lureGlow *= this.fade(this.LURE_GLOW_FADE);
    if (this.beatNow) {
      const gap = this.time - this.lastBeatTime;
      if (gap > this.MIN_BEAT_GAP && gap < this.MAX_BEAT_GAP) this.beatInterval = lerp(this.beatInterval, gap, this.BEAT_INTERVAL_EASE);
      this.lastBeatTime = this.time;
      this.lureGlow = 1.0;
      this.pickLureTarget(true); // a new spot (and a little tug) per beat
    } else if (this.time - this.lastLureTarget > this.LURE_IDLE_SEGMENT) {
      this.pickLureTarget(false); // no beat: keep wandering anyway
    }

    // The spring, in short steps so a slow frame can't make it overshoot.
    let left = dt;
    while (left > 0) {
      const step = min(left, this.LURE_LONGEST_STEP);
      this.lureSpeedX += (this.LURE_SPRING * (this.lureTargetX - this.lureX) - this.LURE_DAMPING * this.lureSpeedX) * step;
      this.lureSpeedY += (this.LURE_SPRING * (this.lureTargetY - this.lureY) - this.LURE_DAMPING * this.lureSpeedY) * step;
      this.lureSpeedZ += (this.LURE_SPRING * (this.lureTargetZ - this.lureZ) - this.LURE_DAMPING * this.lureSpeedZ) * step;
      const speed = sqrt(this.lureSpeedX * this.lureSpeedX + this.lureSpeedY * this.lureSpeedY + this.lureSpeedZ * this.lureSpeedZ);
      if (speed > this.LURE_MAX_SPEED) {
        const slow = this.LURE_MAX_SPEED / speed;
        this.lureSpeedX *= slow;
        this.lureSpeedY *= slow;
        this.lureSpeedZ *= slow;
      }
      this.lureX += this.lureSpeedX * step;
      this.lureY += this.lureSpeedY * step;
      this.lureZ += this.lureSpeedZ * step;
      left -= step;
    }

    // Facing: turn gradually toward the way it is swimming (the 3D views point it along lureV*).
    const ease = 1.0 - exp(-dt * this.LURE_FACING_EASE);
    this.lureVX = lerp(this.lureVX, this.lureSpeedX, ease);
    this.lureVY = lerp(this.lureVY, this.lureSpeedY, ease);
    this.lureVZ = lerp(this.lureVZ, this.lureSpeedZ, ease);
    if (abs(this.lureVX) > 5) this.lureFacingRight = this.lureVX > 0;
    this.lureWiggle += dt * this.LURE_WIGGLE_RATE;
  }

  // ---- fish simulation -------------------------------------------------------------

  // Every rule works in 3D: distances and pushes have an x, y and z part.
  updateFish(dt: number): void {
    if (dt <= 0) return;
    const speedScale = this.pSpeed.value * (1.0 + this.BEAT_SPEED_BOOST * this.beatKick);
    const tightness = this.smoothBass;

    for (const f of this.fish) {
      const g = f.group;
      let ax = 0;
      let ay = 0;
      let az = 0;
      let mates = 0;
      let centreX = 0;
      let centreY = 0;
      let centreZ = 0;
      let meanVx = 0;
      let meanVy = 0;
      let meanVz = 0;
      let alarm = 0;

      for (const o of this.fish) {
        if (o === f) continue;
        const dx = f.x - o.x;
        const dy = f.y - o.y;
        const dz = f.z - o.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > this.NEIGHBOUR_RANGE * this.NEIGHBOUR_RANGE) continue;
        const d = sqrt(d2) + 0.01;
        const sameSchool = o.group === g && g.schooling;
        if (sameSchool) {
          mates++;
          centreX += o.x;
          centreY += o.y;
          centreZ += o.z;
          meanVx += o.vx;
          meanVy += o.vy;
          meanVz += o.vz;
        }
        // Separation (strong inside the personal space, from anyone).
        const personalSpace = g.size * (sameSchool ? this.PERSONAL_SPACE_SCHOOLMATE : this.PERSONAL_SPACE_OTHER_SPECIES);
        if (d < personalSpace) {
          const push = (1.0 - d / personalSpace) * this.SEPARATION_STRENGTH;
          ax += (dx / d) * push;
          ay += (dy / d) * push;
          az += (dz / d) * push;
        }
      }
      if (mates > 0) {
        centreX /= mates;
        centreY /= mates;
        centreZ /= mates;
        meanVx /= mates;
        meanVy /= mates;
        meanVz /= mates;
        const toCentreX = centreX - f.x;
        const toCentreY = centreY - f.y;
        const toCentreZ = centreZ - f.z;
        const toCentre = sqrt(toCentreX * toCentreX + toCentreY * toCentreY + toCentreZ * toCentreZ) + 0.01;
        const cohesion = this.COHESION_STRENGTH * (1.0 + this.BASS_COHESION_BOOST * tightness + this.BUILD_COHESION_BOOST * this.dropBuild); // bass and a coming drop pull the school together
        ax += (toCentreX / toCentre) * cohesion;
        ay += (toCentreY / toCentre) * cohesion;
        az += (toCentreZ / toCentre) * cohesion;
        ax += (meanVx - f.vx) * this.ALIGNMENT_STRENGTH;
        ay += (meanVy - f.vy) * this.ALIGNMENT_STRENGTH;
        az += (meanVz - f.vz) * this.ALIGNMENT_STRENGTH;
      }

      // Predators: smaller fish run, predators chase.
      if (!g.predator) {
        for (const p of this.fish) {
          if (!p.group.predator) continue;
          const dx = f.x - p.x;
          const dy = f.y - p.y;
          const dz = f.z - p.z;
          const range = p.group.fleeRadius * (1.0 + this.STARTLE_FLEE_RANGE_BOOST * this.startle);
          const d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
          if (d < range && p.group.size > g.size * this.PREDATOR_SIZE_ADVANTAGE) {
            const fear = 1.0 - d / range;
            ax += (dx / d) * this.FLEE_STRENGTH * fear;
            ay += (dy / d) * this.FLEE_STRENGTH * fear;
            az += (dz / d) * this.FLEE_STRENGTH * fear;
            alarm = max(alarm, fear);
          }
        }
      } else {
        let target: ReefFish = null;
        let best = 1e9;
        for (const prey of this.fish) {
          if (prey.group.predator || prey.group.size > g.size * this.PREY_MAX_SIZE_RATIO) continue;
          const dx = prey.x - f.x;
          const dy = prey.y - f.y;
          const dz = prey.z - f.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < best) {
            best = d2;
            target = prey;
          }
        }
        if (target != null) {
          const dx = target.x - f.x;
          const dy = target.y - f.y;
          const dz = target.z - f.z;
          const d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
          const chase = this.CHASE_STRENGTH + this.STARTLE_CHASE_BOOST * this.startle;
          // Circling grows as a drop nears: a sideways push, round the prey in the level plane.
          ax += (dx / d) * chase - (dz / d) * this.BUILD_ORBIT_STRENGTH * this.dropBuild;
          ay += (dy / d) * chase;
          az += (dz / d) * chase + (dx / d) * this.BUILD_ORBIT_STRENGTH * this.dropBuild;
        }
      }

      // The school's shared turn on the beat.
      if (g.schooling) {
        ax += g.turnX * this.BEAT_TURN_STRENGTH * this.beatKick;
        ay += g.turnY * this.BEAT_TURN_STRENGTH * this.beatKick;
        az += g.turnZ * this.BEAT_TURN_STRENGTH * this.beatKick;
      }

      // The lure: interested species swim toward it and circle it; too close and they dart off.
      if (this.lureOn && g.lureInterest > 0 && this.startle < this.LURE_STARTLE_LIMIT) {
        const dx = this.lureX - f.x;
        const dy = this.lureY - f.y;
        const dz = this.lureZ - f.z;
        const d = sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
        const range = this.LURE_AGGRO_RANGE * (0.5 + 0.5 * g.lureInterest);
        const nibbleRadius = this.LURE_NIBBLE_RADIUS + g.size * 0.5;
        if (d < nibbleRadius) {
          ax -= (dx / d) * this.LURE_NIBBLE_PUSH;
          ay -= (dy / d) * this.LURE_NIBBLE_PUSH;
          az -= (dz / d) * this.LURE_NIBBLE_PUSH;
          f.alarm = max(f.alarm, 0.5);
        } else if (d < range) {
          const circleDirection = sin(f.seed * 10) > 0 ? 1 : -1;
          ax += (dx / d) * this.LURE_PULL * g.lureInterest - (dz / d) * this.LURE_CIRCLE_STRENGTH * circleDirection;
          ay += (dy / d) * this.LURE_PULL * g.lureInterest;
          az += (dz / d) * this.LURE_PULL * g.lureInterest + (dx / d) * this.LURE_CIRCLE_STRENGTH * circleDirection;
        }
      }

      // Wander: a slowly turning nudge so nothing swims in a dead straight line.
      const wander = f.seed + this.time * f.wanderRate;
      ax += cos(wander) * this.WANDER_SIDEWAYS_STRENGTH;
      ay += sin(wander * this.WANDER_VERTICAL_SLOWDOWN) * this.WANDER_VERTICAL_STRENGTH;
      az += sin(wander + f.seed) * this.WANDER_DEPTH_STRENGTH;

      // Weave across the school heading without pushing the whole school
      // forward. Darters turn quickly, bobbers make longer climbs and dives.
      if (mates > 0) {
        const weave = f.seed + this.time * f.wanderRate * (g.dance === DANCE_DART ? 6 : 3);
        const turn = sin(weave) * 0.85;
        ax -= meanVz * turn;
        az += meanVx * turn;
        const lift = g.dance === DANCE_BOB ? 0.55 : 0.32;
        ay += cos(weave + f.seed) * g.cruiseSpeed * lift;
      }

      // Stay inside the preferred depth band and the edges of the world.
      if (f.y < g.yLow) ay += (g.yLow - f.y) * this.DEPTH_BAND_SPRING;
      if (f.y > g.yHigh) ay -= (f.y - g.yHigh) * this.DEPTH_BAND_SPRING;
      if (f.x < this.EDGE_MARGIN) ax += (this.EDGE_MARGIN - f.x) * this.EDGE_SPRING;
      if (f.x > this.worldWidth - this.EDGE_MARGIN) ax -= (f.x - (this.worldWidth - this.EDGE_MARGIN)) * this.EDGE_SPRING;
      if (f.z < this.DEPTH_EDGE_MARGIN) az += (this.DEPTH_EDGE_MARGIN - f.z) * this.EDGE_SPRING;
      if (f.z > this.WORLD_DEPTH - this.DEPTH_EDGE_MARGIN) az -= (f.z - (this.WORLD_DEPTH - this.DEPTH_EDGE_MARGIN)) * this.EDGE_SPRING;

      // Move.
      f.alarm = max(f.alarm - dt * this.ALARM_FADE_PER_SECOND, alarm);
      f.vx += ax * dt;
      f.vy += ay * dt;
      f.vz += az * dt;
      const speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) + 0.001;
      const bandLevel = this.bandLevelFor(g);
      const cruise = g.cruiseSpeed * f.pace;
      const fastest =
        cruise *
        speedScale *
        (1.0 +
          this.ALARM_SPEED_BOOST * f.alarm +
          this.STARTLE_SPEED_BOOST * this.startle +
          this.BAND_SPEED_BOOST * bandLevel +
          this.DANCE_SPEED_ROOM * f.burst);
      const danceFade = exp(-dt * this.DANCE_FADE_PER_SECOND);
      f.burst *= danceFade;
      f.roll *= danceFade;
      const slowest = min(fastest, cruise * this.SLOWEST_SPEED_FRACTION);
      const limited = constrain(speed, slowest, fastest);
      f.vx *= limited / speed;
      f.vy *= limited / speed;
      f.vz *= limited / speed;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.depth = constrain(f.z / this.WORLD_DEPTH, 0, 1);

      const level = sqrt(f.vx * f.vx + f.vz * f.vz); // speed along the level, so turning toward the viewer does not tip the fish
      const wantedPitch = constrain(atan2(f.vy, level + 0.01), -this.MAX_PITCH_RADIANS, this.MAX_PITCH_RADIANS);
      f.pitch = lerp(f.pitch, wantedPitch, this.ease(this.PITCH_EASE));
      f.phase += dt * (this.TAIL_BEATS_BASE * f.pace + limited * this.TAIL_BEATS_PER_SPEED);
    }
  }

  // Jellyfish drift sideways with the current and bob gently around their own
  // home depth; each pulse nudges them up, then they sink back a little.
  // How loud the part of the music this species listens to is right now.
  bandLevelFor(g: FishGroup): number {
    if (g.band === BAND_BASS) return this.smoothBass;
    if (g.band === BAND_HIGH) return this.smoothHigh;
    return this.smoothMid;
  }

  updateJellies(dt: number): void {
    for (const j of this.jellies) {
      if (j.pulseIn >= 0) {
        j.pulseIn -= dt;
        if (j.pulseIn < 0) {
          j.liftSpeed -= j.thrust;
          j.kick = 1;
        }
      }
      j.kick *= exp(-dt * this.JELLY_KICK_FADE);
      j.squeeze = lerp(j.squeeze, j.kick, 1 - exp(-dt * this.JELLY_SQUEEZE_EASE));
      j.phase += dt * (j.pulseRate + this.BEAT_JELLY_RATE * j.squeeze);
      j.xFraction += dt * j.driftSpeed;
      if (j.xFraction > 1.0 + this.JELLY_WRAP_MARGIN) j.xFraction = -this.JELLY_WRAP_MARGIN;
      if (j.xFraction < -this.JELLY_WRAP_MARGIN) j.xFraction = 1.0 + this.JELLY_WRAP_MARGIN;
      j.zFraction = constrain(j.homeZ + this.JELLY_DEPTH_ROAM * sin(this.time * j.roamRate + j.roamSeed), 0.05, 0.95);
      const pulse = 0.5 + 0.5 * sin(j.phase);
      // Spring: pulled back toward no lift, slowed by damping, so each beat's push rises then settles.
      j.liftSpeed += (-this.JELLY_SPRING * j.lift - this.JELLY_DAMPING * j.liftSpeed) * dt;
      j.lift += j.liftSpeed * dt;
      j.y = j.homeY + j.lift - this.JELLY_BOB_HEIGHT * pulse + this.JELLY_SLOW_ROAM * sin(this.time * this.JELLY_ROAM_RATE + j.homeY);
    }
  }

  updatePlankton(dt: number): void {
    for (let i = 0; i < this.PLANKTON_COUNT; i++) {
      this.planktonX[i] += dt * (this.PLANKTON_SPEED_BASE + this.PLANKTON_SPEED_PER_MID * this.smoothMid) * this.planktonDepth[i];
      this.planktonY[i] += dt * this.PLANKTON_BOB * sin(this.time * 0.6 + i);
      if (this.planktonX[i] > this.worldWidth + 20) this.planktonX[i] = -20;
      if (this.planktonY[i] > this.WORLD_HEIGHT) this.planktonY[i] = 0;
      if (this.planktonY[i] < 0) this.planktonY[i] = this.WORLD_HEIGHT;
    }
  }

  // ---- drawing ----------------------------------------------------------------------

  drawWater(pg: PGraphics): void {
    pg.noStroke();
    for (let b = 0; b < this.WATER_BANDS; b++) {
      pg.fill(app.g.lerpColor(this.waterTop, this.waterBottom, b / (this.WATER_BANDS - 1)));
      pg.rect(0, int((pg.height * b) / this.WATER_BANDS), pg.width, int(pg.height / this.WATER_BANDS) + 1);
    }
  }

  // Sunlight slanting down: tall narrow trapezoids, wider at the bottom, faint.
  drawShafts(pg: PGraphics): void {
    pg.noStroke();
    for (let i = 0; i < this.SHAFT_COUNT; i++) {
      const top = this.worldWidth * (0.05 + i * 0.18) + 40 * sin(this.time * 0.15 + i * 1.7);
      const lean = 160 + 40 * sin(this.time * 0.1 + i);
      const strength =
        (this.SHAFT_BASE_ALPHA + this.SHAFT_ALPHA_WOBBLE * sin(this.time * 0.4 + i * 2.1) + this.SHAFT_ALPHA_PER_HIGH * this.smoothHigh) *
          (1.0 - this.BUILD_SHAFT_DIM * this.dropBuild) +
        this.DROP_SHAFT_BOOST * this.dropAfterglow;
      pg.fill(app.g.red(this.shaftColour), app.g.green(this.shaftColour), app.g.blue(this.shaftColour), strength);
      pg.quad(top, 0, top + 70, 0, top + 70 + lean + 120, 780, top + lean - 60, 780);
    }
  }

  drawFarFloor(pg: PGraphics): void {
    pg.noStroke();
    pg.fill(this.farFloorColour);
    pg.beginShape();
    pg.vertex(-this.FLOOR_DRAW_MARGIN, this.WORLD_HEIGHT + this.FLOOR_DRAW_MARGIN);
    for (let x = -this.FLOOR_DRAW_MARGIN; x <= this.worldWidth + this.FLOOR_DRAW_MARGIN; x += 40) pg.vertex(x, this.farFloorY(x));
    pg.vertex(this.worldWidth + this.FLOOR_DRAW_MARGIN, this.WORLD_HEIGHT + this.FLOOR_DRAW_MARGIN);
    pg.endShape(CLOSE);
  }

  drawNearFloor(pg: PGraphics): void {
    pg.noStroke();
    pg.fill(this.floorColour);
    pg.beginShape();
    pg.vertex(-this.FLOOR_DRAW_MARGIN, this.WORLD_HEIGHT + this.FLOOR_DRAW_MARGIN);
    for (let x = -this.FLOOR_DRAW_MARGIN; x <= this.worldWidth + this.FLOOR_DRAW_MARGIN; x += 30) pg.vertex(x, this.floorY(x));
    pg.vertex(this.worldWidth + this.FLOOR_DRAW_MARGIN, this.WORLD_HEIGHT + this.FLOOR_DRAW_MARGIN);
    pg.endShape(CLOSE);
    pg.fill(this.rockColour);
    for (let i = 0; i < this.rockFractions.length; i++) {
      const x = this.rockFractions[i] * this.worldWidth;
      const size = 70 + 50 * sin(i * 2.7 + 1);
      pg.ellipse(x, this.floorY(x) + size * 0.1, size * 1.6, size * 0.9);
    }
  }

  // Draw the plants whose depth falls in [from, to). Far plants sit on the far
  // seabed, are smaller, and fade toward the water colour (fog).
  drawPlants(pg: PGraphics, minDepth: number, maxDepth: number): void {
    const fogColour = app.g.lerpColor(this.waterTop, this.waterBottom, 0.55);
    const sway = (this.KELP_SWAY_BASE + this.KELP_SWAY_PER_MID * this.smoothMid + this.BEAT_SWAY_BOOST * this.beatKick) * this.pSway.value;
    for (const p of this.plants) {
      if (p.depth < minDepth || p.depth >= maxDepth) continue;
      const x = p.xFraction * this.worldWidth;
      const baseY = p.depth < this.FAR_PLANT_LIMIT ? this.farFloorY(x) + 6 : this.floorY(x) + 8;
      const size = p.height * (this.KELP_SIZE_FARTHEST + this.KELP_SIZE_RANGE * p.depth);
      const clarity = this.KELP_CLARITY_FARTHEST + (1.0 - this.KELP_CLARITY_FARTHEST) * p.depth;
      pg.pushMatrix();
      pg.translate(x, baseY);
      this.sprites.lightAmount = this.sunlightAt(baseY - size * 0.5) * lerp(this.PLANT_LIGHT_FAR, 1.0, clarity);
      this.sprites.fogAmount = 0;
      const stalkShade = app.g.lerpColor(fogColour, this.kelpStalk, clarity);
      const leafShade = app.g.lerpColor(fogColour, this.kelpLeaf, clarity);
      if (p.isStrap)
        this.sprites.strapKelp(pg, size * this.STRAP_KELP_HEIGHT_SHARE, this.kelpPhase + p.phaseOffset, sway, stalkShade, leafShade);
      else this.sprites.kelp(pg, size, this.kelpPhase + p.phaseOffset, sway, stalkShade, leafShade);
      pg.popMatrix();
    }
  }

  drawCritters(pg: PGraphics): void {
    for (const r of this.critters) {
      const x = r.xFraction * this.worldWidth;
      pg.pushMatrix();
      pg.translate(x, this.floorY(x) - r.size * 0.12);
      this.sprites.lightAmount = this.sunlightAt(this.floorY(x));
      this.sprites.fogAmount = 0;
      pg.scale(1.0 + this.CRITTER_BASS_SWELL * this.smoothBass);
      switch (r.kind) {
        case CRITTER_STAR:
          pg.rotate(r.seed + this.starTurn * (r.seed > PI ? 1 : -1));
          this.sprites.starfish(pg, r.size, 5, 0, r.colourA, r.colourB);
          break;
        case CRITTER_URCHIN:
          this.sprites.urchin(pg, r.size, this.kelpPhase + r.seed, r.colourA, r.colourB);
          break;
        case CRITTER_ANEMONE:
          this.sprites.anemone(pg, r.size, this.kelpPhase + r.seed, r.colourA, r.colourB, r.colourC);
          break;
        case CRITTER_SHELL:
          pg.rotate(r.seed * 0.3);
          this.sprites.shell(pg, r.size, 0.18, r.colourA, r.colourB, 2.4);
          break;
      }
      pg.popMatrix();
    }
  }

  // How hard a fish is working its tail: faster, scared, loud bass or its own band.
  swimEffort(f: ReefFish): number {
    const speed = sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz);
    const bassEffort = constrain(this.smoothBass * 1.3, 0, 1);
    return (
      constrain(speed / (f.group.cruiseSpeed * 1.4), 0, 1) * 0.7 +
      0.3 * bassEffort +
      0.4 * f.alarm +
      this.BAND_EFFORT * this.bandLevelFor(f.group)
    );
  }

  drawFishAndJellies(pg: PGraphics): void {
    for (const j of this.jellies) {
      pg.pushMatrix();
      pg.translate(j.xFraction * this.worldWidth, j.y);
      this.sprites.jellyfish(pg, j.size, j.phase, j.squeeze, this.jellyBell, this.jellyGlow, 8);
      pg.popMatrix();
    }
    this.drawOrder.sort(this.farToNear); // far fish first, so near ones pass in front
    for (const f of this.drawOrder) {
      const g = f.group;
      const level = this.bandLevelFor(g);
      const effort = this.swimEffort(f);
      pg.pushMatrix();
      pg.translate(
        f.x - this.cameraX * (f.depth - 0.5) * this.FISH_DEPTH_PARALLAX,
        f.y - this.cameraY * (f.depth - 0.5) * this.FISH_DEPTH_PARALLAX,
      );
      pg.scale(this.fishScale(f) * (1.0 + this.BAND_SWELL * level));
      this.sprites.lightAmount = this.sunlightAt(f.y);
      this.sprites.fogColour = this.waterColourAt(f.y);
      this.sprites.fogAmount = this.FISH_FAR_FOG * (1.0 - f.depth);
      if (f.vx >= 0) {
        pg.rotate(f.pitch);
        pg.scale(-1, 1);
      } else {
        pg.rotate(-f.pitch);
      }
      this.sprites.fish(pg, g.look, g.size, f.phase, effort);
      pg.popMatrix();
    }
    this.sprites.fogAmount = 0;
    if (this.lureOn) this.drawLure(pg);
  }

  // The fishing line comes down from the boat above the screen, with a little
  // sag that swings and trails, and the lure faces the way it is travelling.
  drawLure(pg: PGraphics): void {
    const linePoints = 9;
    const xs: Float32Array = new Float32Array(linePoints + 1);
    const ys: Float32Array = new Float32Array(linePoints + 1);
    for (let i = 0; i <= linePoints; i++) {
      const along = i / linePoints;
      xs[i] =
        lerp(this.boatX, this.lureX, along) +
        this.LURE_LINE_SAG * sin(along * PI) * sin(this.time * this.LURE_LINE_SWAY_RATE) -
        this.lureVX * this.LURE_LINE_DRAG * sin(along * PI);
      ys[i] = lerp(this.LURE_LINE_TOP_Y, this.lureY, along);
    }
    pg.noStroke();
    pg.fill(235, 245, 255, 150);
    this.sprites.ribbon(pg, xs, ys, this.LURE_LINE_WIDTH, this.LURE_LINE_WIDTH);
    this.lureHalo(pg, this.lureX, this.lureY);
    pg.pushMatrix();
    pg.translate(this.lureX, this.lureY);
    this.sprites.lightAmount = this.sunlightAt(this.lureY);
    if (this.lureFacingRight) pg.scale(-1, 1);
    this.sprites.fish(pg, this.lureLook, this.LURE_SIZE, this.lureWiggle, 1.0);
    pg.popMatrix();
  }

  // One name per kind of creature, hung above the first fish of each group.
  drawNames(pg: PGraphics): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    pg.textAlign(CENTER, BOTTOM);
    pg.textSize(this.NAME_TEXT_SIZE);
    for (const g of this.groups) {
      for (const f of this.fish) {
        if (f.group !== g) continue;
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
  drawPlankton(pg: PGraphics): void {
    const glow = 70 + 140 * this.smoothHigh;
    this.drawPlanktonGroup(pg, 0.0, this.PLANKTON_FAR_LIMIT, this.PLANKTON_SIZE * 0.7, glow * 0.6);
    this.drawPlanktonGroup(pg, this.PLANKTON_FAR_LIMIT, this.PLANKTON_MID_LIMIT, this.PLANKTON_SIZE, glow);
    this.drawPlanktonGroup(
      pg,
      this.PLANKTON_MID_LIMIT,
      this.NEAREST_PLANT_LIMIT,
      this.PLANKTON_SIZE * this.PLANKTON_NEAR_SIZE,
      glow * 0.55,
    );
    pg.noStroke();
  }

  drawPlanktonGroup(pg: PGraphics, minDepth: number, maxDepth: number, size: number, alpha: number): void {
    pg.stroke(220, 240, 255, alpha);
    pg.strokeWeight(size);
    pg.beginShape(POINTS);
    for (let i = 0; i < this.PLANKTON_COUNT; i++) {
      if (this.planktonDepth[i] < minDepth || this.planktonDepth[i] >= maxDepth) continue;
      const parallax = this.PARALLAX_PLANKTON_MIN + this.planktonDepth[i];
      pg.vertex(this.planktonX[i] - this.cameraX * parallax, this.planktonY[i] - this.cameraY * parallax);
    }
    pg.endShape();
  }

  // ---- input ---------------------------------------------------------------------------

  readonly STICK_DEAD_ZONE = 0.12;

  // Free swim (3D views): WASD held to move, left mouse drag to look.
  holdingForward = false;
  holdingBack = false;
  holdingLeft = false;
  holdingRight = false;
  dragging = false;
  dragX = 0;
  dragY = 0;

  // Swimming only exists in 3D: from the side view, switch to snorkel first.
  swimView(): Reef3DView {
    if (this.view === this.VIEW_SIDE) this.view = this.VIEW_SNORKEL;
    if (this.view3D == null) this.view3D = new Reef3DView(this);
    return this.view3D;
  }

  setHeld(k: string, down: boolean): void {
    const c = k.toLowerCase();
    if (c === 'w') this.holdingForward = down;
    else if (c === 's') this.holdingBack = down;
    else if (c === 'a') this.holdingLeft = down;
    else if (c === 'd') this.holdingRight = down;
    else return;
    if (down) this.swimView().startFreeSwim();
  }

  handleKeyReleased(k: string): void {
    this.setHeld(k, false);
  }

  // These keys mean something here, so the sketch's global shortcuts
  // ('w' Math Wave, 's' pause song, 'v' Explainer, 't' tunnel background) must not also fire.
  claimsKey(k: string): boolean {
    return 'wasdWASDvtT'.indexOf(k) >= 0;
  }

  handleMousePressed(button: number, x: number, y: number): void {
    if (button !== LEFT) return;
    this.dragging = true;
    this.dragX = x;
    this.dragY = y;
    this.swimView().startFreeSwim();
  }

  handleMouseDragged(button: number, x: number, y: number): void {
    if (!this.dragging) return;
    this.swimView().lookBy(x - this.dragX, y - this.dragY);
    this.dragX = x;
    this.dragY = y;
  }

  handleMouseReleased(button: number): void {
    if (button === LEFT) this.dragging = false;
  }

  cycleView(): void {
    this.view = (this.view + 1) % this.VIEW_NAMES.length;
    if (this.view3D != null) this.view3D.freeSwim = false; // a new view starts on its own camera path
    if (this.view === this.VIEW_SIDE && this.view3D != null) this.view3D.portal.cancel();
    println('[Reef] view: ' + this.VIEW_NAMES[this.view]);
  }

  // The portal only exists in the 3D views; from the side view, go to snorkel first.
  // Pressed again during a trip, it takes you back out.
  diveIntoPortal(): void {
    if (this.view3D != null && this.view3D.portal.busy()) {
      this.view3D.portal.leaveEarly();
      return;
    }
    if (this.view === this.VIEW_SIDE) this.view = this.VIEW_SNORKEL;
    if (this.view3D == null) this.view3D = new Reef3DView(this);
    this.view3D.portal.requestTrip();
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.startle = 1.0;
    if (c.yJustPressed) this.showNames = !this.showNames;
    if (c.xJustPressed) this.lureOn = !this.lureOn;
    if (c.bJustPressed) this.cycleView();
    if (c.rightStickClickJustPressed) this.diveIntoPortal();
    if (this.view3D != null) {
      const turn = map(c.rx, 0, app.width, -1, 1);
      const tilt = map(c.ry, 0, app.height, -1, 1);
      this.view3D.stickTurn = abs(turn) > this.STICK_DEAD_ZONE ? turn : 0;
      this.view3D.stickTilt = abs(tilt) > this.STICK_DEAD_ZONE ? tilt : 0;
    }
  }
  handleKey(k: string): void {
    if (k === 'f' || k === 'F') this.startle = 1.0;
    else if (k === 'e' || k === 'E') this.showNames = !this.showNames;
    else if (k === 'b' || k === 'B') this.lureOn = !this.lureOn;
    else if (k === 'v') this.cycleView();
    else if (k === 't' || k === 'T') this.diveIntoPortal();
    else this.setHeld(k, true);
  }
  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== ' + this.title + ' ===',
      'boids: accel = sep + align + cohesion + flee + wander',
      '  separation  push away if d < personal space',
      '  alignment   (average velocity - my velocity) * k',
      '  cohesion    toward school centre, k grows with bass',
      'swim wave: bend(u) = amp * u^2 * sin(2 pi k u - phase)',
      'kelp: lean(y) = sway * y^1.3 * sin(3y - phase)',
      'floor(x) = 880 + 26 sin(.006x) + 15 sin(.017x) + ...',
      'fog = 0.93 * (1 - e^(-distance / 1900))',
      'view: ' + this.VIEW_NAMES[this.view] + '   (v / B to change)',
    ];
  }
  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A', 'Startle the reef'),
      new ControllerLayout('X', 'Lure on / off (B)'),
      new ControllerLayout('Y', 'Show / hide names (E)'),
      new ControllerLayout('B', 'Camera: orbit / snorkel / side / macro (V)'),
      new ControllerLayout('RStick', 'Turn / tilt camera, click: dive into the portal (T)'),
      new ControllerLayout('WASD', 'Swim (keyboard), left-drag mouse to look'),
    ];
  }
}

// ======================================================================================
// New Zealand: a temperate rocky reef with golden kelp, snapper and kingfish.
// ======================================================================================
export class NZReefScene extends UnderwaterReefScene {
  configure(): void {
    this.title = 'New Zealand Reef';
    this.waterTop = 0xff107dc0 | 0;
    this.waterBottom = 0xff041c46 | 0;
    this.kelpStalk = 0xff9a7420 | 0;
    this.kelpLeaf = 0xffc9983a | 0;
    this.floorColour = 0xff556467 | 0;
    this.farFloorColour = 0xff0b3036 | 0;
    this.rockColour = 0xff584054 | 0;
    this.shaftColour = 0xffc8f3f0 | 0;
    this.jellyBell = 0x99e6d6ff | 0;
    this.jellyGlow = 0xffd9c8ff | 0;
    this.fanColours = Int32Array.of(0xffe8502a | 0, 0xffd8d0c0 | 0, 0xffc03040 | 0); // red and white gorgonians
    this.spongeColours = Int32Array.of(0xffe8b030 | 0, 0xffd87038 | 0, 0xff9a5aa0 | 0);

    const moki = new FishLook(0.39, 0.61, 0.62, 0.2, 0.24, 0xffb55837 | 0, 0xffffcc96 | 0, 0xff963425 | 0);
    moki.stripes = 6;
    moki.finHeight = 0.32;
    const snapper = new FishLook(0.3, 0.55, 0.75, 0.28, 0.28, 0xffd9707a | 0, 0xfff4cfc4 | 0, 0xffc4545f | 0);
    const perch = new FishLook(0.26, 0.5, 0.7, 0.26, 0.24, 0xfff2894a | 0, 0xffffd1a0 | 0, 0xffd0602a | 0);
    const blueCod = new FishLook(0.22, 0.5, 0.6, 0.22, 0.2, 0xff5e7fa0 | 0, 0xffb5c6d6 | 0, 0xff456482 | 0);
    const king = new FishLook(0.14, 0.5, 0.55, 0.24, 0.2, 0xff6f8fa6 | 0, 0xffe8eff4 | 0, 0xffe6c84a | 0);
    king.finHeight = 0.9;
    const dolphin = new FishLook(0.2, 0.45, 0.5, 0.2, 0.28, 0xff77848d | 0, 0xfff6f7ff | 0, 0xff162231 | 0);
    this.dolphinLook = dolphin;
    dolphin.finHeight = 0.58;

    //        name,                look,   count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    this.addGroup('Red moki', moki, 6, 106, 46, 360, 675, true, false, BAND_MID, 0.35).dance = DANCE_BOB;
    this.addGroup('Blue cod', blueCod, 4, 96, 38, 640, 800, false, false, BAND_BASS, 0.3).dance = DANCE_HOP;
    this.addGroup('Butterfly perch', perch, 16, 48, 62, 250, 560, true, false, BAND_HIGH, 0.6).dance = DANCE_DART;
    this.addGroup('Snapper', snapper, 14, 66, 78, 300, 640, true, false, BAND_MID, 1.0).dance = DANCE_BOB;
    this.addGroup("Hector's dolphin", dolphin, 3, 220, 90, 180, 520, false, false, BAND_HIGH, 0.4).dance = DANCE_ARC;
    this.addGroup('Yellowtail kingfish', king, 1, 170, 100, 260, 600, false, true, BAND_BASS, 1.0).dance = DANCE_LUNGE;

    const maomao = new FishLook(0.32, 0.5, 0.7, 0.24, 0.26, 0xff176bd4 | 0, 0xff80efff | 0, 0xff2051ab | 0);
    this.addGroup('Blue maomao', maomao, 36, 74, 86, 270, 510, true, false, BAND_HIGH, 0.35).dance = DANCE_DART;
    this.addForest(24, 220, 390);
    this.addCritter(CRITTER_SHELL, 0.12, 70, 0xff8fd6c8 | 0, 0xff2e6f73 | 0, 0);
    this.addCritter(CRITTER_SHELL, 0.47, 60, 0xff7fc8d6 | 0, 0xff2a6270 | 0, 0);
    this.addCritter(CRITTER_SHELL, 0.83, 75, 0xff9fe0c8 | 0, 0xff2e7060 | 0, 0);
    for (let i = 0; i < 7; i++)
      this.addCritter(
        CRITTER_URCHIN,
        (i + this.randomWithLowHigh(0.3, 0.7)) / 7,
        this.randomWithLowHigh(46, 64),
        0xff5b2a5e | 0,
        0xff8e4a8c | 0,
        0,
      );
    this.addCritter(CRITTER_STAR, 0.3, 90, 0xffe0792a | 0, 0xffffe0b0 | 0, 0);
    this.addCritter(CRITTER_STAR, 0.66, 80, 0xffd64a6a | 0, 0xffffd9a0 | 0, 0);
    this.addJelly(0.25, 300, 120);
    this.addJelly(0.58, 480, 100);
    this.addJelly(0.85, 220, 130);
    this.addRocks();
  }
}

// ======================================================================================
// Canada, Pacific coast: a cold bull-kelp forest with salmon, rockfish and orcas.
// ======================================================================================
export class CanadaReefScene extends UnderwaterReefScene {
  configure(): void {
    this.title = 'Canada Pacific Reef';
    this.waterTop = 0xff407d57 | 0;
    this.waterBottom = 0xff072721 | 0;
    this.kelpStalk = 0xff74511d | 0;
    this.kelpLeaf = 0xffd09f34 | 0;
    this.floorColour = 0xff18262a | 0;
    this.farFloorColour = 0xff0a2a2c | 0;
    this.rockColour = 0xff753e58 | 0;
    this.shaftColour = 0xffd2f5dc | 0;
    this.jellyBell = 0xaaff9a6a | 0;
    this.jellyGlow = 0xffffc09a | 0;
    this.fanColours = Int32Array.of(0xfff0a0b8 | 0, 0xffe8e0d8 | 0, 0xffe07050 | 0); // pink and white soft corals
    this.spongeColours = Int32Array.of(0xffe8d8a0 | 0, 0xffe0a040 | 0, 0xffc86848 | 0);

    const copper = new FishLook(0.36, 0.65, 0.42, 0.16, 0.21, 0xff79532d | 0, 0xffffbd66 | 0, 0xffc78035 | 0);
    this.copperLook = copper;
    copper.bodyWidth = 0.63;
    copper.finHeight = 0.43;
    const salmon = new FishLook(0.18, 0.5, 0.55, 0.24, 0.2, 0xff8ea6b4 | 0, 0xffe6eef2 | 0, 0xff5e7686 | 0);
    const herring = new FishLook(0.14, 0.5, 0.6, 0.26, 0.2, 0xff9cb8c8 | 0, 0xffeaf2f6 | 0, 0xff6c8898 | 0);
    const rock = new FishLook(0.3, 0.55, 0.9, 0.24, 0.25, 0xffe0782c | 0, 0xfff3c58e | 0, 0xffb45614 | 0);
    rock.stripes = 3;
    const orca = new FishLook(0.2, 0.5, 0.6, 0.18, 0.3, 0xff14181e | 0, 0xfff2f4f6 | 0, 0xff0c0f14 | 0);
    this.orcaLook = orca;
    orca.finHeight = 1.23;

    //        name,                look,    count, size, speed, yLow, yHigh, school, predator, band,      lureInterest
    this.addGroup('Copper rockfish', copper, 5, 116, 35, 420, 740, false, false, BAND_BASS, 0.22).dance = DANCE_HOP;
    this.addGroup('Yelloweye rockfish', rock, 4, 88, 36, 600, 800, false, false, BAND_BASS, 0.3).dance = DANCE_HOP;
    this.addGroup('Pacific herring', herring, 26, 38, 70, 240, 600, true, false, BAND_HIGH, 0.5).dance = DANCE_DART;
    this.addGroup('Pacific salmon', salmon, 12, 74, 80, 300, 620, true, false, BAND_MID, 1.0).dance = DANCE_BOB;
    this.addGroup('Orca', orca, 2, 390, 96, 220, 560, false, true, BAND_BASS, 0.1).dance = DANCE_LUNGE;

    this.addForest(38, 420, 700);
    for (let i = 0; i < 9; i++)
      this.addCritter(
        CRITTER_STAR,
        (i + this.randomWithLowHigh(0.2, 0.8)) / 9,
        this.randomWithLowHigh(70, 110),
        i % 3 === 0 ? 0xff8a4a9a | 0 : 0xffe0792a | 0,
        0xffffe0b0 | 0,
        0,
      );
    for (let i = 0; i < 6; i++)
      this.addCritter(
        CRITTER_URCHIN,
        (i + this.randomWithLowHigh(0.3, 0.7)) / 6,
        this.randomWithLowHigh(52, 70),
        0xff8a2a36 | 0,
        0xffb84856 | 0,
        0,
      );
    for (let i = 0; i < 5; i++)
      this.addCritter(
        CRITTER_ANEMONE,
        (i + this.randomWithLowHigh(0.3, 0.7)) / 5,
        this.randomWithLowHigh(80, 120),
        0xffe8e2d6 | 0,
        0xfffff4e6 | 0,
        0xffffffff | 0,
      );
    this.addJelly(0.2, 280, 150);
    this.addJelly(0.55, 460, 130);
    this.addJelly(0.82, 330, 160);
    this.addRocks();
  }
}
