import { app } from '../core/app';
import { FishLook } from '../core/math-sprites';
import {
  ADD,
  BLEND,
  BOTTOM,
  CENTER,
  CLAMP,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  HALF_PI,
  NORMAL,
  P2D,
  PGraphics,
  PI,
  POINTS,
  PShader,
  PShape,
  QUADS,
  QUAD_STRIP,
  REPEAT,
  TRIANGLE_FAN,
  TRIANGLE_STRIP,
  TWO_PI,
  abs,
  asin,
  atan2,
  constrain,
  cos,
  exp,
  floor,
  int,
  lerp,
  loadShader,
  max,
  min,
  pow,
  println,
  sin,
  sq,
  sqrt,
} from '../processing/index';
import { PROP_BOULDER, PROP_CRITTER, PROP_FAN, PROP_KELP, PROP_SPONGE, PROP_STRAP, ReefGenerator, ReefProp } from './reef-generator';
import { ReefMeshes } from './reef-meshes';
import { ReefPortal } from './reef-portal';
import {
  CRITTER_ANEMONE,
  CRITTER_STAR,
  CRITTER_URCHIN,
  NZReefScene,
  ReefCritter,
  ReefJelly,
  UnderwaterReefScene,
} from './underwater-reef-scene';

/**
 * Reef3DView - the reef seen in real 3D, by a camera that moves around it.
 *
 * UnderwaterReefScene runs the reef (fish, kelp, music, drops, the lure) in a
 * box that is worldWidth wide, 1000 tall and WORLD_DEPTH deep. The side view
 * draws that box from the front as flat layers. This class draws the same box
 * from a moving camera instead:
 *
 *   ORBIT    the camera circles the reef slowly, always looking at its middle
 *   SNORKEL  the camera floats through the reef along a looping figure-eight,
 *            looking ahead and glancing around, like a snorkeller drifting
 *
 * The right stick turns the camera (orbit: round the reef and up or down;
 * snorkel: looks around).
 *
 * WHAT MAKES IT LOOK 3D
 *   - Real perspective: things further away are smaller and move less.
 *   - Fish are solid bodies (MathSprites.fish3D) lit by a sun above, so they
 *     shade correctly from any side.
 *   - Kelp, jellies and seabed animals are flat pictures that turn to face
 *     the camera ("billboards"), the classic trick for plants in games.
 *   - The seabed is a hilly 3D surface with caustic light lines fixed to it.
 *   - Fog: everything fades into the water colour with distance.
 *     fog = FOG_MAX * (1 - e^(-distance / FOG_DISTANCE))
 *   - Soft shadows under the fish, on the seabed.
 *
 * Coordinates: same as the reef: x across, y DOWN (0 = surface), z depth.
 */
export class Reef3DView {
  reef!: UnderwaterReefScene;

  // ---- camera ------------------------------------------------------------------------
  readonly FIELD_OF_VIEW = PI / 3.0; // 60 degrees top to bottom
  readonly NEAR_CLIP = 4;
  readonly FAR_CLIP = 14000;
  readonly CAMERA_EASE_PER_SECOND = 2.5; // how fast the camera settles after a jump (view change)

  readonly ORBIT_SPEED = 0.045; // radians per second at Camera Drift 1
  readonly ORBIT_BASS_BOOST = 0.6; // circles a little faster on heavy bass
  readonly ORBIT_RADIUS = 1500;
  readonly ORBIT_BREATH = 160; // slowly moves in and out
  readonly ORBIT_BREATH_RATE = 0.09;
  readonly ORBIT_DROP_PUSH = 450; // swoops in on a drop
  readonly ORBIT_EYE_Y = 380;
  readonly ORBIT_EYE_BOB = 70;
  readonly ORBIT_EYE_BOB_RATE = 0.13;
  readonly ORBIT_LOOK_Y = 560;

  readonly SNORKEL_SPEED = 0.035; // radians of path per second at Camera Drift 1
  readonly SNORKEL_BEAT_PUSH = 0.6; // a little surge forward on each beat
  readonly SNORKEL_PATH_WIDTH = 0.36; // share of the box the loop covers
  readonly SNORKEL_PATH_DEPTH = 0.34;
  readonly SNORKEL_EYE_Y = 360;
  readonly SNORKEL_EYE_SWAY = 70;
  readonly SNORKEL_LOOK_AHEAD = 0.25; // how far along the path the camera aims
  readonly SNORKEL_GLANCE = 0.6; // looking left and right
  readonly SNORKEL_GLANCE_RATE = 0.11;
  readonly SNORKEL_NOD = 0.12; // looking up and down
  readonly SNORKEL_NOD_RATE = 0.07;
  readonly SNORKEL_BOB = 6; // breathing bob
  readonly SNORKEL_BOB_RATE = 0.9;

  // Free swim: WASD moves, dragging with the left mouse button looks around.
  // With no input for FREE_SWIM_IDLE_SECONDS the camera glides back to its own path.
  readonly FREE_SWIM_SPEED = 420; // world units per second
  readonly FREE_SWIM_LOOK_PER_PIXEL = 0.005; // radians of turn per pixel of mouse drag
  readonly FREE_SWIM_PITCH_LIMIT = 1.35; // can't look further up or down than this (radians)
  readonly FREE_SWIM_IDLE_SECONDS = 12;
  readonly FREE_SWIM_SURFACE_GAP = 60; // stay this far below the surface
  readonly FREE_SWIM_GROUND_GAP = 45; // and this far above the seabed
  readonly FREE_SWIM_ROAM = 1800; // how far past the reef's edge you may swim
  readonly LOOK_DISTANCE = 300; // the camera aims at a point this far ahead

  readonly STICK_TURN_RATE = 1.2; // radians per second at full stick
  readonly STICK_TILT = 0.45; // radians of look up/down at full stick
  readonly STICK_HEIGHT = 260; // orbit: camera height change at full stick
  readonly STICK_EASE = 0.08;

  // ---- fog and light -----------------------------------------------------------------
  FOG_DISTANCE = 1900;
  readonly FOG_MAX = 0.93;
  readonly FOG_CURVE = 1.6; // above 1: nearby things stay clear, far things still vanish
  // Same per-channel fading as reef_water.glsl, so fogged things melt into the background.
  readonly FADE_RED = 0.55;
  readonly FADE_GREEN = 0.22;
  readonly FADE_BLUE = 0.12;
  readonly YAW_TO_SHADER_SHIFT = 0.8; // turning the camera slides the water pattern this much

  // ---- seabed -------------------------------------------------------------------------
  readonly FLOOR_COLUMNS = 46;
  readonly FLOOR_ROWS = 42;
  readonly FLOOR_EXTEND = 2600; // seabed reaches this far past the reef on every side
  readonly HILL_RISE_PER_UNIT = 0.2; // outside the reef the ground slopes up into hills
  readonly HILL_MAX_RISE = 520;
  readonly SAND_PATCH_SCALE = 0.0021;
  readonly CAUSTIC_TILE_WORLD = 340; // world units one caustic picture covers
  readonly CAUSTIC_TILE_PIXELS = 256;
  readonly CAUSTIC_FLOOR_STRENGTH = 0.55;

  // ---- creatures ---------------------------------------------------------------------
  readonly KELP_SCALE_3D = 1.05;
  readonly KELP_CLIP_DISTANCE = 110; // kelp this close to the camera is skipped (it would fill the screen)
  readonly BOULDER_SCALE = 1.3;
  readonly SHADOW_LENGTH_SHARE = 1.0;
  readonly SHADOW_WIDTH_SHARE = 0.32;
  readonly SHADOW_SLANT_Z = 0.12; // the sun is also slightly in front
  readonly LURE_LINE_POINTS = 16;
  // The boat the line hangs from, seen from below as a dark shape on the bright surface.
  readonly BOAT_LENGTH = 380;
  readonly BOAT_BEAM = 120;
  readonly BOAT_BOW_SHARE = 0.6; // the front 60% tapers to the pointed bow
  readonly BOAT_STERN_NARROWING = 0.1; // the back end is 10% narrower than the widest point
  readonly BOAT_OUTLINE_POINTS = 18; // per side
  readonly BOAT_SURFACE_Y = 0; // the waterline: people stand here (above is negative y)
  readonly BOAT_HULL_DRAFT = 44; // the hull's underside sits this far below the surface
  readonly WATERLINE_GROW = 1.03; // a faint rim of churned water round the hull, this much bigger
  readonly WATERLINE_BLUR = 22;
  readonly WATERLINE_ALPHA = 35;
  readonly CREW_SOLIDITY = 0.8; // people seen through the surface: this share silhouette, the rest surface colour
  readonly CREW_SEEN_THROUGH = 0xffbfe6e0 | 0; // the bright surface they are seen through
  readonly BOAT_DARKNESS = 0.18; // share of the water's colour left in the silhouette
  readonly BOAT_ROCK = 0.04; // gentle side-to-side rocking (radians, per second)
  readonly BOAT_ROCK_RATE = 0.7;
  readonly BOAT_FOG_SHARE = 0.6; // only this much of the fog: the bright surface shows it up
  readonly BOAT_SHADOW_ALPHA = 0.7; // the seabed shadow, as a share of the fish shadows' strength
  readonly BOAT_SHADOW_BLUR_PER_DEPTH = 0.12; // the shadow softens the further down the seabed is
  readonly BOAT_SHADOW_GROW_PER_DEPTH = 0.0004;
  // People on the boat, flat silhouettes turned to face the camera (y up is negative).
  readonly PERSON_HEIGHT = 110; // feet to top of head
  readonly PERSON_LIMB = 9; // arm and leg thickness
  readonly RAVER_COUNT = 4;
  readonly RAVER_FIRST_ALONG = 0.32; // where they stand, bow (0) to stern (1)
  readonly RAVER_LAST_ALONG = 0.68;
  readonly RAVER_SIDE_SPREAD = 0.22; // share of the beam they sway out to either side
  readonly RAVER_BOUNCE = 12; // how far they dip on each beat
  readonly RAVER_PUMP = 45; // how high a fist pump goes on the beat
  readonly RAVER_SWAY = 0.18; // hips swaying between beats (radians, per second)
  readonly RAVER_SWAY_RATE = 2.2;
  // The angler: sitting at the stern, rod held out over the side and up.
  readonly ANGLER_ALONG = 0.86;
  readonly ANGLER_SIDE = 0.32; // share of the beam out from the middle (toward the rod side)
  readonly ANGLER_SEAT_DROP = 40; // sitting: this much lower than standing
  readonly ROD_LENGTH = 240;
  readonly ROD_RAISE = 0.55; // radians above level
  readonly ROD_SWEEP_BACK = 0.35; // radians swept back from straight out to the side
  readonly ROD_FLEX = 0.08; // the tip dips this many units per unit/s the lure pulls down
  readonly ROD_FLEX_LIMIT = 25;
  readonly PLANKTON_SIZE_3D = 2.6;
  readonly PLANKTON_BOX = 1800; // specks fill a box this big that travels with the camera
  readonly PLANKTON_DRIFT = 9; // world units per second the water carries them

  // ---- the grown reef (ReefGenerator) ---------------------------------------------------
  readonly DRAW_DISTANCE = 4400; // past this, things are lost in the fog: skip them
  readonly LOW_DETAIL_FOG = 0.4; // this foggy or more: draw the cheap version
  readonly BEHIND_CAMERA_COS = 0.25; // skip things further than this off to the side (cos of the angle)
  readonly SIZE_TO_DISTANCE = 30; // skip things further than 30x their size away (they would be a few pixels)

  camX = 0;

  camY = 0;

  camZ = 0;

  lookX = 0;

  lookY = 0;

  lookZ = 0;
  cameraPlaced = false;
  orbitAngle = 0;
  snorkelTravel = 0;
  stickTurn = 0;
  stickTilt = 0;
  stickTiltEased = 0;
  manualYaw = 0;
  unwrappedYaw = 0;
  previousYaw = 0;
  freeSwim = false;
  swimYaw = 0;
  swimPitch = 0;
  lastSwimInput = -1000;

  causticShader!: PShader;
  causticTile!: PGraphics;
  causticFailed = false;

  floorY!: Float32Array[];

  floorNX!: Float32Array[];

  floorNY!: Float32Array[];

  floorNZ!: Float32Array[];
  floorBuiltForWidth = -1;
  planktonZ!: Float32Array;
  props!: ReefProp[];
  portal!: ReefPortal;

  // The fast path: shapes built once (ReefMeshes) and lit, fogged and moved by
  // data/shaders/reef_world_*.glsl. If the shader fails, the old per-frame drawing is used.
  worldShader!: PShader;
  meshes!: ReefMeshes;
  meshesFailed = false;
  readonly WORLD_GLINT = 0.25;
  readonly FISH_GLINT = 1.0;

  // Names: where each group's first fish lands on screen.
  nameScreenX!: Float32Array;
  nameScreenY!: Float32Array;
  nameVisible!: boolean[];

  constructor(reef: UnderwaterReefScene) {
    this.reef = reef;
    if (reef instanceof NZReefScene) this.FOG_DISTANCE = 3100;
    this.portal = new ReefPortal(reef, this);
  }

  // ---- camera ---------------------------------------------------------------------------

  // ---- free swim ------------------------------------------------------------------------

  // Take over from the automatic camera, starting from exactly where it is now.
  startFreeSwim(): void {
    if (!this.freeSwim) {
      const dx = this.lookX - this.camX;
      const dy = this.lookY - this.camY;
      const dz = this.lookZ - this.camZ;
      this.swimYaw = atan2(dx, dz);
      this.swimPitch = atan2(dy, sqrt(dx * dx + dz * dz));
      this.freeSwim = true;
    }
    this.lastSwimInput = this.reef.time;
  }

  // Mouse drag: right turns right, down looks down.
  lookBy(pixelsRight: number, pixelsDown: number): void {
    this.startFreeSwim();
    this.swimYaw -= pixelsRight * this.FREE_SWIM_LOOK_PER_PIXEL;
    this.swimPitch = constrain(
      this.swimPitch + pixelsDown * this.FREE_SWIM_LOOK_PER_PIXEL,
      -this.FREE_SWIM_PITCH_LIMIT,
      this.FREE_SWIM_PITCH_LIMIT,
    );
  }

  // forward / right: -1, 0 or 1 from the held keys. Forward follows where you look (up and down too).
  swim(dt: number, forward: number, right: number): void {
    if (forward === 0 && right === 0) return;
    this.startFreeSwim();
    const aheadX = sin(this.swimYaw) * cos(this.swimPitch);
    const aheadY = sin(this.swimPitch);
    const aheadZ = cos(this.swimYaw) * cos(this.swimPitch);
    const rightX = -cos(this.swimYaw);
    const rightZ = sin(this.swimYaw);
    const step = (this.FREE_SWIM_SPEED * dt) / max(1, sqrt(forward * forward + right * right));
    this.camX += (aheadX * forward + rightX * right) * step;
    this.camY += aheadY * forward * step;
    this.camZ += (aheadZ * forward + rightZ * right) * step;
    this.camX = constrain(this.camX, -this.FREE_SWIM_ROAM, this.reef.worldWidth + this.FREE_SWIM_ROAM);
    this.camZ = constrain(this.camZ, -this.FREE_SWIM_ROAM, this.reef.WORLD_DEPTH + this.FREE_SWIM_ROAM);
    this.camY = constrain(this.camY, this.FREE_SWIM_SURFACE_GAP, this.groundAt(this.camX, this.camZ) - this.FREE_SWIM_GROUND_GAP);
  }

  updateCamera(dt: number, view: number): void {
    if (this.freeSwim && this.reef.time - this.lastSwimInput > this.FREE_SWIM_IDLE_SECONDS) this.freeSwim = false; // glide back
    if (this.freeSwim) {
      this.lookX = this.camX + sin(this.swimYaw) * cos(this.swimPitch) * this.LOOK_DISTANCE;
      this.lookY = this.camY + sin(this.swimPitch) * this.LOOK_DISTANCE;
      this.lookZ = this.camZ + cos(this.swimYaw) * cos(this.swimPitch) * this.LOOK_DISTANCE;
      this.trackYaw();
      return;
    }
    const drift = this.reef.pDrift.value;
    const t = this.reef.time;
    this.stickTiltEased = lerp(this.stickTiltEased, this.stickTilt, this.reef.ease(this.STICK_EASE));
    let targetX: number;
    let targetY: number;
    let targetZ: number;
    let targetLookX: number;
    let targetLookY: number;
    let targetLookZ: number;
    const centreX = this.reef.worldWidth * 0.5;
    const centreZ = this.reef.WORLD_DEPTH * 0.5;

    // Look at one of the actual animals planted by this regional scene.
    // Use the normal water, fog, shadows, and beat shader at close range.
    let focusAnimal: ReefCritter = null;
    if (view === this.reef.VIEW_MACRO) {
      const wantedKind = this.reef instanceof NZReefScene ? CRITTER_URCHIN : CRITTER_ANEMONE;
      for (const animal of this.reef.critters) {
        if (animal.kind === wantedKind && (focusAnimal == null || abs(animal.xFraction - 0.5) < abs(focusAnimal.xFraction - 0.5)))
          focusAnimal = animal;
      }
    }
    if (focusAnimal != null) {
      this.orbitAngle += dt * (0.095 * drift + this.STICK_TURN_RATE * this.stickTurn);
      const span = focusAnimal.size;
      const reach = span * (1.76 + 0.13 * sin(t * 0.35));
      targetLookX = focusAnimal.xFraction * this.reef.worldWidth;
      targetLookZ = focusAnimal.zFraction * this.reef.WORLD_DEPTH;
      const bed = this.groundAt(targetLookX, targetLookZ);
      targetLookY = bed - span * (focusAnimal.kind === CRITTER_URCHIN ? 0.31 : 0.46);
      targetX = targetLookX + reach * sin(this.orbitAngle);
      targetZ = targetLookZ + reach * cos(this.orbitAngle);
      targetY = min(bed - span * (1.08 - 0.45 * this.stickTiltEased), this.groundAt(targetX, targetZ) - 0.4 * span);
    } else if (view === this.reef.VIEW_ORBIT) {
      this.orbitAngle +=
        dt * (this.ORBIT_SPEED * drift * (1.0 + this.ORBIT_BASS_BOOST * this.reef.smoothBass) + this.STICK_TURN_RATE * this.stickTurn);
      const radius = this.ORBIT_RADIUS + this.ORBIT_BREATH * sin(t * this.ORBIT_BREATH_RATE) - this.ORBIT_DROP_PUSH * this.reef.dropKick;
      targetX = centreX + radius * sin(this.orbitAngle);
      targetZ = centreZ + radius * cos(this.orbitAngle);
      targetY = this.ORBIT_EYE_Y + this.ORBIT_EYE_BOB * sin(t * this.ORBIT_EYE_BOB_RATE) + this.STICK_HEIGHT * this.stickTiltEased;
      targetLookX = centreX;
      targetLookY = this.ORBIT_LOOK_Y;
      targetLookZ = centreZ;
    } else {
      this.snorkelTravel += dt * this.SNORKEL_SPEED * drift * (1.0 + this.SNORKEL_BEAT_PUSH * this.reef.beatKick);
      this.manualYaw += dt * this.STICK_TURN_RATE * this.stickTurn;
      const here = this.snorkelPoint(this.snorkelTravel);
      const ahead = this.snorkelPoint(this.snorkelTravel + this.SNORKEL_LOOK_AHEAD);
      targetX = here[0];
      targetY = here[1] + this.SNORKEL_BOB * sin(t * this.SNORKEL_BOB_RATE);
      targetZ = here[2];
      const forwardYaw = atan2(ahead[0] - here[0], ahead[2] - here[2]);
      const yaw = forwardYaw + this.SNORKEL_GLANCE * sin(t * this.SNORKEL_GLANCE_RATE) + this.manualYaw;
      const pitch = this.SNORKEL_NOD * sin(t * this.SNORKEL_NOD_RATE) + this.STICK_TILT * this.stickTiltEased;
      targetLookX = targetX + sin(yaw) * cos(pitch) * 300;
      targetLookY = targetY + sin(pitch) * 300;
      targetLookZ = targetZ + cos(yaw) * cos(pitch) * 300;
    }

    if (!this.cameraPlaced) {
      this.camX = targetX;
      this.camY = targetY;
      this.camZ = targetZ;
      this.lookX = targetLookX;
      this.lookY = targetLookY;
      this.lookZ = targetLookZ;
      this.cameraPlaced = true;
    }
    const ease = 1.0 - exp(-dt * this.CAMERA_EASE_PER_SECOND);
    this.camX = lerp(this.camX, targetX, ease);
    this.camY = lerp(this.camY, targetY, ease);
    this.camZ = lerp(this.camZ, targetZ, ease);
    this.lookX = lerp(this.lookX, targetLookX, ease);
    this.lookY = lerp(this.lookY, targetLookY, ease);
    this.lookZ = lerp(this.lookZ, targetLookZ, ease);

    this.trackYaw();
  }

  // Keep a running total of how far the camera has turned (no jump at +-180 degrees),
  // so the water shaders can slide their patterns smoothly as we turn.
  trackYaw(): void {
    const yawNow = atan2(this.lookX - this.camX, this.lookZ - this.camZ);
    let change = yawNow - this.previousYaw;
    while (change > PI) change -= TWO_PI;
    while (change < -PI) change += TWO_PI;
    this.unwrappedYaw += change;
    this.previousYaw = yawNow;
  }

  // A figure-eight loop through the reef box: x goes round once while z goes round twice.
  snorkelPoint(s: number): Float32Array {
    return Float32Array.of(
      this.reef.worldWidth * (0.5 + this.SNORKEL_PATH_WIDTH * sin(s)),
      this.SNORKEL_EYE_Y + this.SNORKEL_EYE_SWAY * sin(1.3 * s + 1.0),
      this.reef.WORLD_DEPTH * (0.5 + this.SNORKEL_PATH_DEPTH * sin(2.0 * s + 0.6)),
    );
  }

  shaderShift(): number {
    return -this.unwrappedYaw * this.YAW_TO_SHADER_SHIFT;
  }

  // ---- fog -------------------------------------------------------------------------------

  distanceTo(x: number, y: number, z: number): number {
    const dx = x - this.camX;
    const dy = y - this.camY;
    const dz = z - this.camZ;
    return sqrt(dx * dx + dy * dy + dz * dz);
  }

  fogAt(distance: number): number {
    return this.FOG_MAX * (1.0 - exp(-pow(distance / this.FOG_DISTANCE, this.FOG_CURVE)));
  }

  // The water colour behind something at world height y, matching reef_water.glsl.
  waterSeenAt(y: number): number {
    const depth = constrain(y / this.reef.WORLD_HEIGHT, 0, 1);
    const blend = depth * depth * (3 - 2 * depth);
    const c = app.g.lerpColor(this.reef.waterTop, this.reef.waterBottom, blend);
    const r = ((c >> 16) & 0xff) * exp(-this.FADE_RED * depth);
    const g = ((c >> 8) & 0xff) * exp(-this.FADE_GREEN * depth);
    const b = (c & 0xff) * exp(-this.FADE_BLUE * depth);
    return 0xff000000 | 0 | (int(r) << 16) | (int(g) << 8) | int(b);
  }

  // Set the sprite painter up for something at (x, y, z).
  lightAndFog(x: number, y: number, z: number): void {
    const sp = this.reef.sprites;
    sp.lightAmount = this.reef.sunlightAt(y);
    sp.fogColour = this.waterSeenAt(y);
    sp.fogAmount = this.fogAt(this.distanceTo(x, y, z));
    const d = this.distanceTo(x, y, z) + 0.001;
    sp.viewX = (this.camX - x) / d;
    sp.viewY = (this.camY - y) / d;
    sp.viewZ = (this.camZ - z) / d;
  }

  // Turn a flat picture about the vertical axis so it faces the camera.
  faceCamera(x: number, z: number): number {
    return atan2(this.camX - x, this.camZ - z);
  }

  // ---- the seabed ---------------------------------------------------------------------

  groundAt(x: number, z: number): number {
    const y = this.reef.floorY(x) + 22 * sin(z * 0.0045 + 0.7) + 12 * sin((x + z) * 0.009);
    const outsideX = max(0, max(-x, x - this.reef.worldWidth));
    const outsideZ = max(0, max(-z, z - this.reef.WORLD_DEPTH));
    const outside = sqrt(outsideX * outsideX + outsideZ * outsideZ);
    const bumpy = 0.7 + 0.3 * sin(x * 0.002 + z * 0.003);
    return y - min(this.HILL_MAX_RISE, outside * this.HILL_RISE_PER_UNIT) * bumpy;
  }

  floorXAt(column: number): number {
    return lerp(-this.FLOOR_EXTEND, this.reef.worldWidth + this.FLOOR_EXTEND, column / this.FLOOR_COLUMNS);
  }
  floorZAt(row: number): number {
    return lerp(-this.FLOOR_EXTEND, this.reef.WORLD_DEPTH + this.FLOOR_EXTEND, row / this.FLOOR_ROWS);
  }

  // Heights and slopes never change, so they are worked out once.
  buildFloor(): void {
    this.floorY = Array.from({ length: this.FLOOR_COLUMNS + 1 }, () => new Float32Array(this.FLOOR_ROWS + 1));
    this.floorNX = Array.from({ length: this.FLOOR_COLUMNS + 1 }, () => new Float32Array(this.FLOOR_ROWS + 1));
    this.floorNY = Array.from({ length: this.FLOOR_COLUMNS + 1 }, () => new Float32Array(this.FLOOR_ROWS + 1));
    this.floorNZ = Array.from({ length: this.FLOOR_COLUMNS + 1 }, () => new Float32Array(this.FLOOR_ROWS + 1));
    const probe = 20;
    for (let c = 0; c <= this.FLOOR_COLUMNS; c++) {
      for (let r = 0; r <= this.FLOOR_ROWS; r++) {
        const x = this.floorXAt(c);
        const z = this.floorZAt(r);
        this.floorY[c][r] = this.groundAt(x, z);
        // The normal points away from the ground: built from how steeply it rises in x and z.
        const slopeX = (this.groundAt(x + probe, z) - this.groundAt(x - probe, z)) / (2 * probe);
        const slopeZ = (this.groundAt(x, z + probe) - this.groundAt(x, z - probe)) / (2 * probe);
        const len = sqrt(slopeX * slopeX + 1 + slopeZ * slopeZ);
        this.floorNX[c][r] = slopeX / len;
        this.floorNY[c][r] = -1 / len;
        this.floorNZ[c][r] = slopeZ / len;
      }
    }
    this.planktonZ = new Float32Array(this.reef.PLANKTON_COUNT);
    for (let i = 0; i < this.planktonZ.length; i++)
      this.planktonZ[i] = this.reef.hashFraction(Math.fround(i * Math.fround(12.9898)) + Math.fround(0.3)) * this.reef.WORLD_DEPTH;
    this.props = new ReefGenerator().grow(
      this.reef,
      this.reef.worldWidth * 0.5,
      this.reef.WORLD_DEPTH * 0.5,
      this.ORBIT_RADIUS,
      this.reef.worldWidth * 0.5,
      this.reef.WORLD_DEPTH * 0.5,
    );
    this.floorBuiltForWidth = this.reef.worldWidth;
    this.meshes = null; // rebuilt on the next frame, for the new layout
  }

  meshesReady(pg: PGraphics): boolean {
    if (this.meshesFailed) return false;
    try {
      if (this.worldShader == null) this.worldShader = loadShader('shaders/reef_world_frag.glsl', 'shaders/reef_world_vert.glsl');
      if (this.meshes == null) {
        {
          if (this.meshes == null) {
            const built = new ReefMeshes(this.reef, this);
            built.build(pg);
            this.meshes = built;
          }
        }
      }
      return true;
    } catch (e) {
      println('[Reef3D] fast reef failed, drawing the slow way: ' + e.message);
      this.meshesFailed = true;
      return false;
    }
  }

  setColourUniform(name: string, c: number): void {
    this.worldShader.set(name, ((c >> 16) & 0xff) / 255.0, ((c >> 8) & 0xff) / 255.0, (c & 0xff) / 255.0);
  }

  // Everything the shader needs this frame (the per-fish numbers are set per fish).
  setWorldUniforms(pg: PGraphics): void {
    const sp = this.reef.sprites;
    this.worldShader.set('u_viewToWorld', pg.cameraInv);
    this.worldShader.set('u_cameraWorld', this.camX, this.camY, this.camZ);
    const len = sqrt(sp.SUN3_X * sp.SUN3_X + sp.SUN3_Y * sp.SUN3_Y + sp.SUN3_Z * sp.SUN3_Z);
    this.worldShader.set('u_sun', sp.SUN3_X / len, sp.SUN3_Y / len, sp.SUN3_Z / len);
    this.worldShader.set(
      'u_lightScale',
      (1.0 - this.reef.SUNLIGHT_BUILD_DIM * this.reef.dropBuild) * (1.0 + this.reef.SUNLIGHT_DROP_BOOST * this.reef.dropAfterglow),
    );
    this.setColourUniform('u_waterTop', this.reef.waterTop);
    this.setColourUniform('u_waterBottom', this.reef.waterBottom);
    this.worldShader.set('u_fogDistance', this.FOG_DISTANCE);
    this.worldShader.set('u_fogMax', this.FOG_MAX);
    this.worldShader.set('u_fogCurve', this.FOG_CURVE);
    this.worldShader.set('u_time', this.reef.time);
    this.worldShader.set('u_caustics', this.reef.pCaustics.value);
    this.worldShader.set('u_ambient', sp.AMBIENT);
    this.worldShader.set('u_diffuse', sp.DIFFUSE);
    this.worldShader.set('u_glintSharpness', sp.GLINT_SHARPNESS);
    // No instant beat boost here: it made every plant jump at once. The beat reaches
    // the plants through the per-plant pushes below instead.
    const sway = (this.reef.KELP_SWAY_BASE + this.reef.KELP_SWAY_PER_MID * this.reef.smoothMid) * this.reef.pSway.value;
    this.worldShader.set('u_kelpPhase', this.reef.kelpPhase);
    this.worldShader.set('u_sway', sway);
    const ages: Float32Array = new Float32Array(this.reef.BEATS_REMEMBERED);
    const pushes: Float32Array = new Float32Array(this.reef.BEATS_REMEMBERED);
    for (let i = 0; i < this.reef.BEATS_REMEMBERED; i++) {
      ages[i] = this.reef.time - this.reef.recentBeatTimes[i];
      pushes[i] = this.reef.recentBeatPush[i] * this.reef.pSway.value;
    }
    this.worldShader.set('u_beatAges', ages, 1);
    this.worldShader.set('u_beatPush', pushes, 1);
    this.worldShader.set('u_beat', this.reef.beatKick); // caustic flash only (reef_world_frag.glsl)
  }

  // The fast reef: two big shapes for everything that grows, one shape per fish.
  drawWithShader(pg: PGraphics): void {
    pg.lights(); // makes Processing hand the shader each corner's normal
    this.setWorldUniforms(pg);
    pg.shader(this.worldShader);
    this.worldShader.set('u_mode', 0.0);
    this.worldShader.set('u_glint', this.WORLD_GLINT);
    pg.shape(this.meshes.still);
    pg.shape(this.meshes.sway);

    this.worldShader.set('u_mode', 1.0);
    this.worldShader.set('u_glint', this.FISH_GLINT);
    for (const f of this.reef.fish) {
      this.drawFishShape(
        pg,
        this.meshes.fishShapes.get(f.group) ?? null,
        f.group.look,
        f.group.size,
        f.phase,
        this.reef.swimEffort(f),
        f.x,
        f.y,
        f.z,
        this.yawFor(f.vx, f.vz),
        -f.pitch,
        f.roll,
        1.0 + this.reef.BAND_SWELL * this.reef.bandLevelFor(f.group),
      );
    }
    if (this.reef.lureOn) {
      this.worldShader.set('u_mode', 2.0); // iridescent lure
      this.drawFishShape(
        pg,
        this.meshes.lureShape,
        this.reef.lureLook,
        this.reef.LURE_SIZE,
        this.reef.lureWiggle,
        1.0,
        this.reef.lureX,
        this.reef.lureY,
        this.reef.lureZ,
        this.yawFor(this.reef.lureVX, this.reef.lureVZ),
        this.pitchFor(this.reef.lureVX, this.reef.lureVY, this.reef.lureVZ),
        0,
        1.0,
      );
    }
    pg.resetShader();
    pg.noLights();
  }

  drawFishShape(
    pg: PGraphics,
    shape: PShape,
    look: FishLook,
    size: number,
    phase: number,
    effort: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    roll: number,
    scale: number,
  ): void {
    if (shape == null) return;
    this.worldShader.set('u_fishPhase', phase);
    this.worldShader.set('u_fishAmplitude', size * (0.04 + 0.05 * effort));
    this.worldShader.set('u_fishWaves', look.swimWaves);
    this.worldShader.set('u_fishSize', size);
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.scale(scale);
    pg.rotateY(yaw);
    pg.rotateZ(pitch);
    pg.rotateX(roll);
    pg.shape(shape);
    pg.popMatrix();
  }

  // Worth drawing? Not if it is lost in the fog or off to the side or behind
  // the camera. 'reach' is how big it is, so big things near the edge still show.
  inView(x: number, y: number, z: number, reach: number): boolean {
    const dx = x - this.camX;
    const dy = y - this.camY;
    const dz = z - this.camZ;
    const d = sqrt(dx * dx + dy * dy + dz * dz);
    if (d > this.DRAW_DISTANCE + reach || d > reach * this.SIZE_TO_DISTANCE) return false;
    if (d < reach * 1.5) return true;
    const fx = this.lookX - this.camX;
    const fy = this.lookY - this.camY;
    const fz = this.lookZ - this.camZ;
    const flen = sqrt(fx * fx + fy * fy + fz * fz) + 0.001;
    return (dx * fx + dy * fy + dz * fz) / (d * flen) > this.BEHIND_CAMERA_COS - reach / d;
  }

  drawSeabed(pg: PGraphics): void {
    const sp = this.reef.sprites;
    sp.fogAmount = 0;
    pg.noStroke();
    for (let r = 0; r < this.FLOOR_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let c = 0; c <= this.FLOOR_COLUMNS; c++) {
        for (let k = 0; k <= 1; k++) {
          const row = r + k;
          const x = this.floorXAt(c);
          const z = this.floorZAt(row);
          const y = this.floorY[c][row];
          const sand = 0.5 + 0.5 * sin(x * this.SAND_PATCH_SCALE + 1.7) * sin(z * this.SAND_PATCH_SCALE * 1.3 + 0.4);
          const base = app.g.lerpColor(this.reef.floorColour, this.reef.rockColour, sand);
          sp.lightAmount = this.reef.sunlightAt(y);
          sp.fogColour = this.waterSeenAt(y);
          sp.fogAmount = this.fogAt(this.distanceTo(x, y, z));
          pg.fill(sp.shade(base, sp.sunlight3(this.floorNX[c][row], this.floorNY[c][row], this.floorNZ[c][row]), 0));
          pg.vertex(x, y, z);
        }
      }
      pg.endShape();
    }
  }

  // Paint the caustic picture into a small square, then lay it over the seabed again,
  // added on top as light (ADD), tiled every CAUSTIC_TILE_WORLD units and faded by fog.
  drawSeabedCaustics(pg: PGraphics): void {
    if (this.causticFailed || this.reef.pCaustics.value <= 0) return;
    try {
      if (this.causticShader == null) this.causticShader = loadShader('shaders/reef_caustic_tile.glsl');
      if (this.causticTile == null) this.causticTile = app.createGraphics(this.CAUSTIC_TILE_PIXELS, this.CAUSTIC_TILE_PIXELS, P2D);
      this.causticTile.beginDraw();
      this.causticShader.set('u_resolution', this.causticTile.pixelWidth, this.causticTile.pixelHeight);
      this.causticShader.set('u_time', this.reef.time);
      this.causticShader.set('u_beat', this.reef.beatKick);
      this.causticTile.shader(this.causticShader);
      this.causticTile.noStroke();
      this.causticTile.rect(0, 0, this.causticTile.width, this.causticTile.height);
      this.causticTile.resetShader();
      this.causticTile.endDraw();
    } catch (e) {
      println('[Reef3D] caustic shader failed, seabed without caustics: ' + e.message);
      this.causticFailed = true;
      return;
    }

    const light = this.reef.shaftColour;
    const lr = (light >> 16) & 0xff;
    const lg = (light >> 8) & 0xff;
    const lb = light & 0xff;
    pg.blendMode(ADD);
    pg.hint(DISABLE_DEPTH_MASK);
    pg.textureMode(NORMAL);
    pg.textureWrap(REPEAT);
    pg.noStroke();
    for (let r = 0; r < this.FLOOR_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      pg.texture(this.causticTile);
      for (let c = 0; c <= this.FLOOR_COLUMNS; c++) {
        for (let k = 0; k <= 1; k++) {
          const row = r + k;
          const x = this.floorXAt(c);
          const z = this.floorZAt(row);
          const y = this.floorY[c][row];
          const strength =
            this.CAUSTIC_FLOOR_STRENGTH *
            this.reef.pCaustics.value *
            this.reef.sunlightAt(y) *
            (1.0 - this.fogAt(this.distanceTo(x, y, z)) / this.FOG_MAX);
          pg.tint(lr * strength, lg * strength, lb * strength);
          pg.vertex(x, y, z, x / this.CAUSTIC_TILE_WORLD, z / this.CAUSTIC_TILE_WORLD);
        }
      }
      pg.endShape();
    }
    pg.noTint();
    pg.textureWrap(CLAMP);
    pg.hint(ENABLE_DEPTH_MASK);
    pg.blendMode(BLEND);
  }

  drawBoulders(pg: PGraphics): void {
    for (let i = 0; i < this.reef.rockFractions.length; i++) {
      const x = this.reef.rockFractions[i] * this.reef.worldWidth;
      const z = this.reef.hashFraction(Math.fround(i * Math.fround(3.1)) + 0.5) * this.reef.WORLD_DEPTH;
      const size = (70 + 50 * sin(i * 2.7 + 1)) * this.BOULDER_SCALE;
      const y = this.groundAt(x, z) + size * 0.15;
      this.lightAndFog(x, y, z);
      pg.pushMatrix();
      pg.translate(x, y, z);
      this.reef.sprites.boulder(pg, size, i * 1.7, this.reef.rockColour);
      pg.popMatrix();
    }
  }

  // ---- creatures -----------------------------------------------------------------------

  drawShadows(pg: PGraphics): void {
    pg.noStroke();
    pg.hint(DISABLE_DEPTH_MASK);
    for (const f of this.reef.fish) {
      const ground = this.groundAt(f.x, f.z);
      const heightAboveGround = ground - f.y;
      if (heightAboveGround < 0 || heightAboveGround > this.reef.SHADOW_FADE_HEIGHT) continue;
      const strength =
        (1.0 - heightAboveGround / this.reef.SHADOW_FADE_HEIGHT) *
        this.reef.sunlightAt(0) *
        (1.0 - this.fogAt(this.distanceTo(f.x, ground, f.z)) / this.FOG_MAX);
      const length = f.group.size * this.SHADOW_LENGTH_SHARE * (1.0 + heightAboveGround * this.reef.SHADOW_SPREAD);
      const heading = atan2(f.vz, f.vx);
      const sx = f.x + heightAboveGround * this.reef.SHADOW_SLANT;
      const sz = f.z + heightAboveGround * this.SHADOW_SLANT_Z;
      pg.pushMatrix();
      pg.translate(sx, this.groundAt(sx, sz) - 3, sz);
      pg.rotateY(-heading);
      pg.rotateX(HALF_PI);
      pg.fill(0, this.reef.SHADOW_ALPHA * 0.5 * strength);
      pg.ellipse(0, 0, length * 1.3, length * 1.3 * this.SHADOW_WIDTH_SHARE);
      pg.fill(0, this.reef.SHADOW_ALPHA * strength);
      pg.ellipse(0, 0, length * 0.8, length * 0.8 * this.SHADOW_WIDTH_SHARE);
      pg.popMatrix();
    }
    pg.hint(ENABLE_DEPTH_MASK);
  }

  drawCritters(pg: PGraphics): void {
    for (const r of this.reef.critters) {
      this.drawOneCritter(
        pg,
        r.kind,
        r.xFraction * this.reef.worldWidth,
        r.zFraction * this.reef.WORLD_DEPTH,
        r.size,
        r.seed,
        r.colourA,
        r.colourB,
        r.colourC,
      );
    }
  }

  drawOneCritter(pg: PGraphics, kind: number, x: number, z: number, size: number, seed: number, a: number, b: number, c: number): void {
    const sp = this.reef.sprites;
    const ground = this.groundAt(x, z);
    if (!this.inView(x, ground, z, size)) return;
    this.lightAndFog(x, ground, z);
    sp.lowDetail = sp.fogAmount > this.LOW_DETAIL_FOG;
    pg.pushMatrix();
    if (kind === CRITTER_STAR) {
      // Starfish lie flat on the ground, and turn a step on each beat.
      pg.translate(x, ground - 2, z);
      pg.rotateX(HALF_PI);
      pg.rotate(seed + this.reef.starTurn * (seed % TWO_PI > PI ? 1 : -1));
      pg.scale(1.0 + this.reef.CRITTER_BASS_SWELL * this.reef.smoothBass);
      sp.starfish(pg, size, 5, 0, a, b);
    } else {
      pg.translate(x, ground - size * (kind === CRITTER_URCHIN ? 0.22 : 0.12), z);
      pg.rotateY(this.faceCamera(x, z));
      pg.scale(1.0 + this.reef.CRITTER_BASS_SWELL * this.reef.smoothBass);
      if (kind === CRITTER_URCHIN) sp.urchin(pg, size, this.reef.kelpPhase + seed, a, b);
      else if (kind === CRITTER_ANEMONE) sp.anemone(pg, size, this.reef.kelpPhase + seed, a, b, c);
      else {
        pg.rotate(seed * 0.3);
        sp.shell(pg, size, 0.18, a, b, 2.4);
      }
    }
    pg.popMatrix();
    sp.lowDetail = false;
  }

  // Everything ReefGenerator grew.
  drawProps(pg: PGraphics): void {
    const sp = this.reef.sprites;
    const sway =
      (this.reef.KELP_SWAY_BASE + this.reef.KELP_SWAY_PER_MID * this.reef.smoothMid + this.reef.BEAT_SWAY_BOOST * this.reef.beatKick) *
      this.reef.pSway.value;
    for (const p of this.props) {
      this.drawOneProp(pg, p, sway);
    }
    sp.lowDetail = false;
  }

  drawOneProp(pg: PGraphics, p: ReefProp, sway: number): void {
    const sp = this.reef.sprites;
    {
      if (p.kind === PROP_CRITTER) {
        this.drawOneCritter(pg, p.critterKind, p.x, p.z, p.size, p.seed, p.colourA, p.colourB, p.colourC);
        return;
      }
      const ground = this.groundAt(p.x, p.z);
      const tall = p.kind === PROP_KELP || p.kind === PROP_STRAP || p.kind === PROP_FAN;
      const middleY = tall ? ground - p.size * 0.5 : ground;
      if (!this.inView(p.x, middleY, p.z, p.size * p.stretch)) return;
      if (tall && this.distanceTo(p.x, middleY, p.z) < this.KELP_CLIP_DISTANCE) return;
      this.lightAndFog(p.x, middleY, p.z);
      sp.lowDetail = sp.fogAmount > this.LOW_DETAIL_FOG;
      pg.pushMatrix();
      switch (p.kind) {
        case PROP_KELP:
          pg.translate(p.x, ground + 8, p.z);
          pg.rotateY(this.faceCamera(p.x, p.z));
          sp.kelp(pg, p.size, this.reef.kelpPhase + p.seed, sway, p.colourA, p.colourB);
          break;
        case PROP_STRAP:
          pg.translate(p.x, ground + 4, p.z);
          pg.rotateY(this.faceCamera(p.x, p.z));
          sp.strapKelp(pg, p.size, this.reef.kelpPhase + p.seed, sway, p.colourA, p.colourB);
          break;
        case PROP_BOULDER:
          pg.translate(p.x, ground + p.size * 0.15, p.z);
          pg.rotateY(p.yaw);
          pg.scale(p.stretch, 1, 1);
          sp.boulder(pg, p.size, p.seed, p.colourA);
          break;
        case PROP_FAN:
          // Sea fans are flat sheets with their own fixed direction: seen edge-on they almost vanish, like real ones.
          pg.translate(p.x, ground + 4, p.z);
          pg.rotateY(p.yaw);
          sp.seaFan(pg, p.size, p.seed, this.reef.kelpPhase, p.colourA);
          break;
        case PROP_SPONGE:
          pg.translate(p.x, ground + 4, p.z);
          sp.tubeSponge(pg, p.size, p.seed, p.colourA);
          break;
      }
      pg.popMatrix();
    }
  }

  drawPlants(pg: PGraphics): void {
    const sp = this.reef.sprites;
    const sway =
      (this.reef.KELP_SWAY_BASE + this.reef.KELP_SWAY_PER_MID * this.reef.smoothMid + this.reef.BEAT_SWAY_BOOST * this.reef.beatKick) *
      this.reef.pSway.value;
    for (const p of this.reef.plants) {
      const x = p.xFraction * this.reef.worldWidth;
      const z = p.depth * this.reef.WORLD_DEPTH;
      const base = this.groundAt(x, z) + 8;
      const size = p.height * this.KELP_SCALE_3D;
      if (this.distanceTo(x, base - size * 0.5, z) < this.KELP_CLIP_DISTANCE) continue;
      if (!this.inView(x, base - size * 0.5, z, size)) continue;
      this.lightAndFog(x, base - size * 0.5, z);
      sp.lowDetail = sp.fogAmount > this.LOW_DETAIL_FOG;
      pg.pushMatrix();
      pg.translate(x, base, z);
      pg.rotateY(this.faceCamera(x, z));
      if (p.isStrap)
        sp.strapKelp(
          pg,
          size * this.reef.STRAP_KELP_HEIGHT_SHARE,
          this.reef.kelpPhase + p.phaseOffset,
          sway,
          this.reef.kelpStalk,
          this.reef.kelpLeaf,
        );
      else sp.kelp(pg, size, this.reef.kelpPhase + p.phaseOffset, sway, this.reef.kelpStalk, this.reef.kelpLeaf);
      pg.popMatrix();
    }
    sp.lowDetail = false;
  }

  // Which way a fish points, from its velocity. In fish3D the nose is local -x;
  // rotateY(yaw) turns it to (-cos yaw, 0, sin yaw), so yaw = atan2(vz, -vx).
  yawFor(vx: number, vz: number): number {
    return atan2(vz, -vx);
  }

  // Nose up or down: rotateZ(pitch) turns the nose to y = -sin(pitch), and y is down.
  pitchFor(vx: number, vy: number, vz: number): number {
    const speed = sqrt(vx * vx + vy * vy + vz * vz) + 0.001;
    return constrain(-asin(constrain(vy / speed, -1, 1)), -this.reef.MAX_PITCH_RADIANS, this.reef.MAX_PITCH_RADIANS);
  }

  drawFish(pg: PGraphics): void {
    for (const f of this.reef.fish) {
      this.lightAndFog(f.x, f.y, f.z);
      pg.pushMatrix();
      pg.translate(f.x, f.y, f.z);
      pg.scale(1.0 + this.reef.BAND_SWELL * this.reef.bandLevelFor(f.group));
      this.reef.sprites.fish3D(pg, f.group.look, f.group.size, f.phase, this.reef.swimEffort(f), this.yawFor(f.vx, f.vz), -f.pitch, f.roll);
      pg.popMatrix();
    }
  }

  drawLure(pg: PGraphics): void {
    if (!this.reef.lureOn) return;
    this.drawLureLine(pg);
    this.lightAndFog(this.reef.lureX, this.reef.lureY, this.reef.lureZ);
    pg.pushMatrix();
    pg.translate(this.reef.lureX, this.reef.lureY, this.reef.lureZ);
    this.reef.sprites.fish3D(
      pg,
      this.reef.lureLook,
      this.reef.LURE_SIZE,
      this.reef.lureWiggle,
      1.0,
      this.yawFor(this.reef.lureVX, this.reef.lureVZ),
      this.pitchFor(this.reef.lureVX, this.reef.lureVY, this.reef.lureVZ),
    );
    pg.popMatrix();
  }

  // The fishing line: from the boat down to the lure. It bows gently, swings
  // slowly, and its middle trails behind the lure when the lure swims.
  drawLureLine(pg: PGraphics): void {
    if (!this.reef.lureOn) return;
    const tip = this.rodTip();
    // Clip the line at the surface when the rod is hidden by reflection.
    const entry =
      this.camY < 0.65 * this.distanceTo(this.reef.boatX, 0, this.reef.boatZ)
        ? constrain(-tip[1] / max(1, this.reef.lureY - tip[1]), 0, 1)
        : 0;
    const topX = lerp(tip[0], this.reef.lureX, entry);
    const topY = lerp(tip[1], this.reef.lureY, entry);
    const topZ = lerp(tip[2], this.reef.lureZ, entry);
    const sway = this.reef.LURE_LINE_SAG * sin(this.reef.time * this.reef.LURE_LINE_SWAY_RATE);
    const bendX = (topX + this.reef.lureX) * 0.5 - this.reef.lureVX * this.reef.LURE_LINE_DRAG + sway;
    const bendY = (topY + this.reef.lureY) * 0.5 - this.reef.lureVY * this.reef.LURE_LINE_DRAG;
    const bendZ = (topZ + this.reef.lureZ) * 0.5 - this.reef.lureVZ * this.reef.LURE_LINE_DRAG;
    pg.noFill();
    pg.stroke(205, 236, 240, 95);
    pg.strokeWeight(1.5);
    pg.beginShape();
    for (let i = 0; i <= this.LURE_LINE_POINTS; i++) {
      const t = i / this.LURE_LINE_POINTS;
      const u = 1 - t;
      // A curve that starts at the boat, ends at the lure and is pulled toward the bend point.
      pg.vertex(
        u * u * topX + 2 * u * t * bendX + t * t * this.reef.lureX,
        u * u * topY + 2 * u * t * bendY + t * t * this.reef.lureY,
        u * u * topZ + 2 * u * t * bendZ + t * t * this.reef.lureZ,
      );
    }
    pg.endShape();
    pg.noStroke();
  }

  // Half the boat's width at 'along' (0 bow .. 1 stern): a pointed bow widening
  // to full width, then a slightly narrower, square-ish stern.
  boatHalfWidth(along: number): number {
    const bow = sqrt(sin(HALF_PI * min(along / this.BOAT_BOW_SHARE, 1)));
    const stern = 1 - this.BOAT_STERN_NARROWING * max(0, (along - this.BOAT_BOW_SHARE) / (1 - this.BOAT_BOW_SHARE));
    return 0.5 * this.BOAT_BEAM * bow * stern;
  }

  // The boat's outline, as a flat shape with a solid middle and an edge that fades out
  // over 'blur' units. onGround: lay every point on the seabed instead of at height y.
  drawBoatShape(
    pg: PGraphics,
    cx: number,
    y: number,
    cz: number,
    heading: number,
    grow: number,
    blur: number,
    onGround: boolean,
    colour: number,
    alpha: number,
  ): void {
    const sides = this.BOAT_OUTLINE_POINTS * 2;
    const ox: Float32Array = new Float32Array(sides);
    const oz: Float32Array = new Float32Array(sides);
    const outX: Float32Array = new Float32Array(sides);
    const outZ: Float32Array = new Float32Array(sides);
    const along0 = cos(heading);
    const across0 = sin(heading);
    for (let i = 0; i < sides; i++) {
      const leftSide = i < this.BOAT_OUTLINE_POINTS;
      const along = leftSide ? i / (this.BOAT_OUTLINE_POINTS - 1) : 1 - (i - this.BOAT_OUTLINE_POINTS) / (this.BOAT_OUTLINE_POINTS - 1);
      const forward = (0.5 - along) * this.BOAT_LENGTH * grow; // + toward the bow
      const side = (leftSide ? 1 : -1) * this.boatHalfWidth(along) * grow;
      ox[i] = cx + along0 * forward - across0 * side;
      oz[i] = cz + across0 * forward + along0 * side;
      const dx = ox[i] - cx;
      const dz = oz[i] - cz;
      const len = max(0.001, sqrt(dx * dx + dz * dz));
      outX[i] = ox[i] + (dx / len) * blur;
      outZ[i] = oz[i] + (dz / len) * blur;
    }
    const r = (colour >> 16) & 0xff;
    const g = (colour >> 8) & 0xff;
    const b = colour & 0xff;
    pg.noStroke();
    pg.beginShape(TRIANGLE_FAN);
    pg.fill(r, g, b, alpha);
    pg.vertex(cx, onGround ? this.groundAt(cx, cz) - 3 : y, cz);
    for (let i = 0; i <= sides; i++) {
      const k = i % sides;
      pg.vertex(ox[k], onGround ? this.groundAt(ox[k], oz[k]) - 3 : y, oz[k]);
    }
    pg.endShape();
    if (blur <= 0) return;
    pg.beginShape(TRIANGLE_STRIP);
    for (let i = 0; i <= sides; i++) {
      const k = i % sides;
      pg.fill(r, g, b, alpha);
      pg.vertex(ox[k], onGround ? this.groundAt(ox[k], oz[k]) - 3 : y, oz[k]);
      pg.fill(r, g, b, 0);
      pg.vertex(outX[k], onGround ? this.groundAt(outX[k], outZ[k]) - 3 : y, outZ[k]);
    }
    pg.endShape();
  }

  // A point on the boat, from the boat's own directions (forward toward the bow,
  // side to its left) to world x, z.
  boatToWorldX(forward: number, side: number): number {
    return this.reef.boatX + cos(this.boatHeadingNow) * forward - sin(this.boatHeadingNow) * side;
  }
  boatToWorldZ(forward: number, side: number): number {
    return this.reef.boatZ + sin(this.boatHeadingNow) * forward + cos(this.boatHeadingNow) * side;
  }
  // 'along' (0 bow .. 1 stern) to the boat's forward distance.
  boatForward(along: number): number {
    return (0.5 - along) * this.BOAT_LENGTH;
  }

  boatHeadingNow = 0;

  anglerSeat(): Float32Array {
    const forward = this.boatForward(this.ANGLER_ALONG);
    const side = this.ANGLER_SIDE * this.BOAT_BEAM;
    return Float32Array.of(this.boatToWorldX(forward, side), this.BOAT_SURFACE_Y, this.boatToWorldZ(forward, side));
  }

  // Where the angler holds the rod, and where its tip is: out over the side, swept
  // back a little and raised; the tip dips when the lure pulls down.
  rodGrip(): Float32Array {
    const seat = this.anglerSeat();
    return Float32Array.of(seat[0], seat[1] - (this.PERSON_HEIGHT - this.ANGLER_SEAT_DROP) * 0.55, seat[2]);
  }

  rodTip(): Float32Array {
    const grip = this.rodGrip();
    const out = this.ROD_LENGTH * cos(this.ROD_RAISE);
    const forward = -out * sin(this.ROD_SWEEP_BACK);
    const side = out * cos(this.ROD_SWEEP_BACK);
    const tipX = grip[0] + cos(this.boatHeadingNow) * forward - sin(this.boatHeadingNow) * side;
    const tipZ = grip[2] + sin(this.boatHeadingNow) * forward + cos(this.boatHeadingNow) * side;
    const pull = constrain(this.reef.lureSpeedY * this.ROD_FLEX, -this.ROD_FLEX_LIMIT, this.ROD_FLEX_LIMIT);
    return Float32Array.of(tipX, grip[1] - this.ROD_LENGTH * sin(this.ROD_RAISE) + pull, tipZ);
  }

  // One limb: a thin flat bar between two points in the figure's own flat plane.
  limb(pg: PGraphics, x1: number, y1: number, x2: number, y2: number, thickness: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = max(0.001, sqrt(dx * dx + dy * dy));
    const nx = (-dy / len) * thickness * 0.5;
    const ny = (dx / len) * thickness * 0.5;
    pg.beginShape(QUADS);
    pg.vertex(x1 + nx, y1 + ny, 0);
    pg.vertex(x2 + nx, y2 + ny, 0);
    pg.vertex(x2 - nx, y2 - ny, 0);
    pg.vertex(x1 - nx, y1 - ny, 0);
    pg.endShape();
    pg.ellipse(x1, y1, thickness, thickness); // round ends, so joints meet smoothly
    pg.ellipse(x2, y2, thickness, thickness);
  }

  // A person standing (or sitting) at world x, y, z, turned to face the camera.
  //   dip       how far they bend their knees (bounce)
  //   lean      how far their body tilts (radians, sway)
  //   leftHand / rightHand   hand heights above the shoulder (0 = hanging down, >0 = raised)
  //   sitting   legs folded forward, holding something out in front
  person(
    pg: PGraphics,
    x: number,
    y: number,
    z: number,
    dip: number,
    lean: number,
    leftHand: number,
    rightHand: number,
    sitting: boolean,
  ): void {
    const h = this.PERSON_HEIGHT;
    const t = this.PERSON_LIMB;
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.rotateY(this.faceCamera(x, z));
    const hipY = sitting ? -t : -h * 0.45 + dip;
    const shoulderX = sin(lean) * h * 0.35;
    const shoulderY = hipY - cos(lean) * h * 0.35;
    if (sitting) {
      this.limb(pg, 0, hipY, h * 0.25, hipY, t); // thighs forward
      this.limb(pg, h * 0.25, hipY, h * 0.25, 0, t); // shins down
    } else {
      const knee = dip * 0.6;
      this.limb(pg, 0, hipY, -h * 0.08 - knee, -h * 0.22, t); // left leg, knees out when dipping
      this.limb(pg, -h * 0.08 - knee, -h * 0.22, -h * 0.1, 0, t);
      this.limb(pg, 0, hipY, h * 0.08 + knee, -h * 0.22, t);
      this.limb(pg, h * 0.08 + knee, -h * 0.22, h * 0.1, 0, t);
    }
    this.limb(pg, 0, hipY, shoulderX, shoulderY, t * 1.8); // body
    const headY = shoulderY - h * 0.085; // overlaps the top of the body: no floating head
    pg.ellipse(shoulderX * 1.1, headY, h * 0.15, h * 0.17);
    if (sitting) {
      this.limb(pg, shoulderX, shoulderY + t, shoulderX + h * 0.22, shoulderY + h * 0.08, t); // both arms out to the rod
    } else {
      const elbowDrop = h * 0.12;
      const reach = h * 0.3;
      const lx = shoulderX - h * 0.12;
      const rx = shoulderX + h * 0.12;
      this.limb(pg, shoulderX, shoulderY + t, lx, shoulderY + elbowDrop - leftHand * 0.5, t);
      this.limb(pg, lx, shoulderY + elbowDrop - leftHand * 0.5, lx - h * 0.04, shoulderY + reach - leftHand * 1.6, t);
      this.limb(pg, shoulderX, shoulderY + t, rx, shoulderY + elbowDrop - rightHand * 0.5, t);
      this.limb(pg, rx, shoulderY + elbowDrop - rightHand * 0.5, rx + h * 0.04, shoulderY + reach - rightHand * 1.6, t);
    }
    pg.popMatrix();
  }

  // The crew: ravers dancing to the music, and the angler at the stern with the rod.
  // Half the ravers pump their fists on the beat; the others wave both arms in turn.
  drawCrew(pg: PGraphics, colour: number): void {
    pg.noStroke();
    pg.fill(colour);
    const kick = this.reef.crewPulse;
    for (let i = 0; i < this.RAVER_COUNT; i++) {
      const along = lerp(this.RAVER_FIRST_ALONG, this.RAVER_LAST_ALONG, i / max(1, this.RAVER_COUNT - 1));
      const wander = sin(this.reef.time * 0.4 + i * 2.1) * this.RAVER_SIDE_SPREAD * this.BOAT_BEAM;
      const x = this.boatToWorldX(this.boatForward(along), wander);
      const z = this.boatToWorldZ(this.boatForward(along), wander);
      const lean = this.RAVER_SWAY * sin(this.reef.time * this.RAVER_SWAY_RATE + i * 1.7);
      let left: number;
      let right: number;
      if (i % 2 === 0) {
        left = this.RAVER_PUMP * kick; // fist pump
        right = this.RAVER_PUMP * 0.3 * kick;
      } else {
        const wave = sin(this.reef.time * this.RAVER_SWAY_RATE * 1.5 + i); // arms up, waving side to side
        left = this.RAVER_PUMP * (0.6 + 0.4 * wave);
        right = this.RAVER_PUMP * (0.6 - 0.4 * wave);
      }
      this.person(pg, x, this.BOAT_SURFACE_Y, z, this.RAVER_BOUNCE * kick, lean, left, right, false);
    }
    const seat = this.anglerSeat();
    this.person(pg, seat[0], seat[1], seat[2], 0, 0, 0, 0, true);
    const grip = this.rodGrip();
    const tip = this.rodTip();
    pg.stroke(colour);
    pg.strokeWeight(2.5);
    pg.line(grip[0], grip[1], grip[2], tip[0], tip[1], tip[2]);
    pg.noStroke();
  }

  // Mirror Tide's swept gunwale and copper stripe, viewed from the keel.
  // Each strip follows one chine from the stem to the transom.
  hullPoint(pg: PGraphics, along: number, band: number, side: number): void {
    const bow = pow(1 - along, 4);
    const beam = this.boatHalfWidth(along) * (1 - 0.32 * bow);
    const width = band === 0 ? 0 : band === 1 ? 0.71 : band === 2 ? 0.94 : 1;
    const draft = this.BOAT_HULL_DRAFT * (1 - bow) * (1 - 0.25 * along);
    const y = band === 0 ? draft : band === 1 ? 0.58 * draft : band === 2 ? -9 * bow : -4 - 14 * bow - 2 * sq(2 * along - 1);
    pg.vertex(this.boatForward(along), y, side * beam * width);
  }

  drawHull(pg: PGraphics, water: number, fog: number): void {
    pg.pushMatrix();
    pg.translate(this.reef.boatX, 2 * sin(this.reef.time * 1.4), this.reef.boatZ);
    pg.rotateY(-this.boatHeadingNow);
    // Expanding arcs around the waterline. Keep these level as the hull rolls.
    pg.hint(DISABLE_DEPTH_MASK);
    pg.noStroke();
    for (let ring = 0; ring < 3; ring++) {
      const age = (this.reef.time * 0.34 + ring / 3.0) % 1;
      const opacity = 112 * sq(1 - age) * (1 - fog);
      pg.beginShape(QUAD_STRIP);
      for (let k = 0; k <= 88; k++) {
        const a = (TWO_PI * k) / 88;
        const ripple = sin(a * 9 + this.reef.time * 2) + 0.5 * cos(a * 17 - this.reef.time);
        const expansion = 5 + age * 108 + 5 * ripple;
        const x = (this.BOAT_LENGTH * 0.51 + expansion) * cos(a);
        const z = (this.BOAT_BEAM * 0.56 + expansion) * sin(a);
        pg.fill(190, 246, 239, opacity * (0.6 + 0.38 * ripple));
        pg.vertex(x, 1, z);
        pg.fill(190, 246, 239, 0);
        pg.vertex(x + 12 * cos(a), 1, z + 12 * sin(a));
      }
      pg.endShape();
    }
    pg.hint(ENABLE_DEPTH_MASK);
    pg.rotateX(0.07 * sin(this.reef.time * 1.1));
    pg.noStroke();
    for (let side = -1; side <= 1; side += 2) {
      for (let band = 0; band < 3; band++) {
        let paint = band === 2 ? 0xff996747 | 0 : band === 1 ? 0xff214452 | 0 : 0xff09172a | 0;
        if (side < 0) paint = app.g.lerpColor(paint, 0xff02091b | 0, 0.42);
        pg.fill(app.g.lerpColor(paint, water, fog * 0.75));
        pg.beginShape(QUAD_STRIP);
        for (let i = 0; i <= this.BOAT_OUTLINE_POINTS; i++) {
          const u = i / this.BOAT_OUTLINE_POINTS;
          this.hullPoint(pg, u, band, side);
          this.hullPoint(pg, u, band + 1, side);
        }
        pg.endShape();
      }
    }
    pg.fill(app.g.lerpColor(0xff101c2a | 0, water, fog));
    pg.beginShape(TRIANGLE_FAN);
    for (let k = 0; k <= 3; k++) this.hullPoint(pg, 1, k, 1);
    for (let k = 3; k >= 1; k--) this.hullPoint(pg, 1, k, -1);
    pg.endShape();
    pg.popMatrix();
  }

  // The boat seen from below, and its soft shadow on the seabed (cast a little
  // sideways, like the fish shadows, because the sun is not straight overhead).
  drawBoat(pg: PGraphics): void {
    if (!this.reef.lureOn) return;
    const heading = this.reef.boatHeading + this.BOAT_ROCK * sin(this.reef.time * this.BOAT_ROCK_RATE);
    this.boatHeadingNow = heading;
    pg.hint(DISABLE_DEPTH_MASK);

    const ground = this.groundAt(this.reef.boatX, this.reef.boatZ);
    const sx = this.reef.boatX + ground * this.reef.SHADOW_SLANT;
    const sz = this.reef.boatZ + ground * this.SHADOW_SLANT_Z;
    const shadowFade = 1.0 - this.fogAt(this.distanceTo(sx, ground, sz)) / this.FOG_MAX;
    this.drawBoatShape(
      pg,
      sx,
      0,
      sz,
      heading,
      1 + ground * this.BOAT_SHADOW_GROW_PER_DEPTH,
      ground * this.BOAT_SHADOW_BLUR_PER_DEPTH,
      true,
      0xff000000 | 0,
      this.reef.SHADOW_ALPHA * this.BOAT_SHADOW_ALPHA * this.reef.sunlightAt(0) * shadowFade,
    );

    const water = this.waterSeenAt(0);
    const dark = app.g.lerpColor(0xff000000 | 0, water, this.BOAT_DARKNESS);
    const fog = this.fogAt(this.distanceTo(this.reef.boatX, 0, this.reef.boatZ)) * this.BOAT_FOG_SHARE;
    const silhouette = app.g.lerpColor(dark, water, fog);
    // Waterline: the surface right round a floating hull is churned and bright.
    this.drawBoatShape(
      pg,
      this.reef.boatX,
      0,
      this.reef.boatZ,
      heading,
      this.WATERLINE_GROW,
      this.WATERLINE_BLUR,
      false,
      0xffffffff | 0,
      this.WATERLINE_ALPHA * (1 - fog),
    );
    pg.hint(ENABLE_DEPTH_MASK);
    this.drawHull(pg, water, fog);
    // Above-water details disappear outside Snell's window.
    const incidence = this.camY / max(1, this.distanceTo(this.reef.boatX, 0, this.reef.boatZ));
    const visible = constrain((incidence - 0.65) / 0.14, 0, 1);
    if (visible > 0) {
      const crewColour = app.g.lerpColor(this.CREW_SEEN_THROUGH, silhouette, this.CREW_SOLIDITY * visible);
      this.drawCrew(pg, app.g.lerpColor(crewColour, water, fog));
    }
  }

  // See-through things: drawn last, far to near, without writing depth, so
  // they never hide what is behind them.
  readonly JELLY_TENTACLES_3D = 14;

  // Keep a value inside a box of size 'box' centred on 'centre', wrapping round
  // like a screen-saver star field: as the camera moves, specks that fall
  // behind reappear ahead, so the water is always full of them.
  wrapAround(value: number, centre: number, box: number): number {
    const offset = value - centre;
    return centre + offset - box * floor(offset / box + 0.5);
  }

  drawSeeThrough(pg: PGraphics): void {
    const self = this;
    pg.hint(DISABLE_DEPTH_MASK);
    const order: ReefJelly[] = [...this.reef.jellies];
    order.sort((a: ReefJelly, b: ReefJelly) => {
      return (
        this.distanceTo(b.xFraction * this.reef.worldWidth, b.y, b.zFraction * this.reef.WORLD_DEPTH) -
        this.distanceTo(a.xFraction * this.reef.worldWidth, a.y, a.zFraction * this.reef.WORLD_DEPTH)
      );
    });
    for (const j of order) {
      const x = j.xFraction * this.reef.worldWidth;
      const z = j.zFraction * this.reef.WORLD_DEPTH;
      this.lightAndFog(x, j.y, z);
      pg.pushMatrix();
      pg.translate(x, j.y, z);
      this.reef.sprites.jellyfish3D(pg, j.size, j.phase, j.squeeze, this.reef.jellyBell, this.reef.jellyGlow, this.JELLY_TENTACLES_3D);
      pg.popMatrix();
    }
    this.reef.sprites.fogAmount = 0;
    if (this.portal.busy()) this.portal.drawHalo(pg);

    // The lure's glow on each beat.
    if (this.reef.lureOn) {
      pg.pushMatrix();
      pg.translate(this.reef.lureX, this.reef.lureY, this.reef.lureZ);
      pg.rotateY(this.faceCamera(this.reef.lureX, this.reef.lureZ));
      pg.noStroke();
      this.reef.lureHalo(pg, 0, 0);
      pg.popMatrix();
    }

    // Plankton specks (points stay the same size on screen, so fade far ones).
    pg.strokeWeight(this.PLANKTON_SIZE_3D);
    pg.beginShape(POINTS);
    const glow = 70 + 140 * this.reef.smoothHigh;
    for (let i = 0; i < this.reef.PLANKTON_COUNT; i++) {
      const drift = this.reef.time * this.PLANKTON_DRIFT;
      const x = this.wrapAround(
        this.reef.hashFraction(Math.fround(i * Math.fround(3.17)) + Math.fround(1.1)) * this.PLANKTON_BOX + drift,
        this.camX,
        this.PLANKTON_BOX,
      );
      const y = this.wrapAround(this.reef.planktonY[i], this.camY, this.PLANKTON_BOX);
      const z = this.wrapAround(this.planktonZ[i] + drift * 0.4, this.camZ, this.PLANKTON_BOX);
      if (y < 0) continue; // above the surface
      pg.stroke(220, 240, 255, glow * (1.0 - this.fogAt(this.distanceTo(x, y, z)) / this.FOG_MAX));
      pg.vertex(x, y, z);
    }
    pg.endShape();
    pg.noStroke();
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // Where each group's first fish is on screen, worked out while the 3D camera is set.
  findNames(pg: PGraphics): void {
    const groups = this.reef.groups.length;
    if (this.nameScreenX == null || this.nameScreenX.length !== groups) {
      this.nameScreenX = new Float32Array(groups);
      this.nameScreenY = new Float32Array(groups);
      this.nameVisible = new Array<boolean>(groups).fill(false);
    }
    const forwardX = this.lookX - this.camX;
    const forwardY = this.lookY - this.camY;
    const forwardZ = this.lookZ - this.camZ;
    for (let g = 0; g < groups; g++) {
      this.nameVisible[g] = false;
      const group = this.reef.groups[g];
      for (const f of this.reef.fish) {
        if (f.group !== group) continue;
        const y = f.y - group.size * 0.45;
        const inFront = (f.x - this.camX) * forwardX + (y - this.camY) * forwardY + (f.z - this.camZ) * forwardZ > 0;
        if (inFront) {
          this.nameScreenX[g] = pg.screenX(f.x, y, f.z);
          this.nameScreenY[g] = pg.screenY(f.x, y, f.z);
          this.nameVisible[g] = true;
        }
        break;
      }
    }
  }

  drawNames(pg: PGraphics): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    if (this.nameScreenX == null) return;
    pg.pushStyle();
    pg.textAlign(CENTER, BOTTOM);
    pg.textSize((this.reef.NAME_TEXT_SIZE * pg.height) / this.reef.WORLD_HEIGHT);
    for (let g = 0; g < this.nameScreenX.length; g++) {
      if (!this.nameVisible[g]) continue;
      const name = this.reef.groups[g].name;
      pg.fill(0, 140);
      pg.text(name, this.nameScreenX[g] + 1, this.nameScreenY[g] + 1);
      pg.fill(235, 245, 255, 230);
      pg.text(name, this.nameScreenX[g], this.nameScreenY[g]);
    }
    pg.popStyle();
  }

  // ---- the sea surface ------------------------------------------------------------------

  // A real flat surface at y = 0, seen from below (data/shaders/reef_surface_*.glsl), so
  // the boat floats on something instead of hanging in open water. It writes no depth:
  // everything else draws over it, and the people on the boat show through it.
  surfaceShader!: PShader;
  surfaceFailed = false;
  readonly SURFACE_REACH = 7000; // the square reaches this far from the camera each way
  readonly SURFACE_FOG_SHARE = 0.55; // the surface only takes this much of the haze

  drawSurface(pg: PGraphics): void {
    if (this.surfaceFailed) return;
    try {
      if (this.surfaceShader == null) this.surfaceShader = loadShader('shaders/reef_surface_frag.glsl', 'shaders/reef_surface_vert.glsl');
      this.surfaceShader.set('u_viewToWorld', pg.cameraInv);
      this.surfaceShader.set('u_cameraWorld', this.camX, this.camY, this.camZ);
      const top = this.reef.waterTop;
      const light = this.reef.shaftColour;
      this.surfaceShader.set('u_waterTop', ((top >> 16) & 0xff) / 255.0, ((top >> 8) & 0xff) / 255.0, (top & 0xff) / 255.0);
      this.surfaceShader.set('u_lightColour', ((light >> 16) & 0xff) / 255.0, ((light >> 8) & 0xff) / 255.0, (light & 0xff) / 255.0);
      this.surfaceShader.set('u_time', this.reef.time);
      this.surfaceShader.set('u_fogDistance', this.FOG_DISTANCE);
      this.surfaceShader.set('u_fogCurve', this.FOG_CURVE);
      this.surfaceShader.set('u_fogShare', this.SURFACE_FOG_SHARE);
    } catch (e) {
      println('[Reef3D] sea surface shader failed, skipping it: ' + e.message);
      this.surfaceFailed = true;
      return;
    }
    pg.hint(DISABLE_DEPTH_MASK);
    pg.shader(this.surfaceShader);
    pg.noStroke();
    pg.fill(255);
    pg.beginShape(QUADS);
    pg.vertex(this.camX - this.SURFACE_REACH, 0, this.camZ - this.SURFACE_REACH);
    pg.vertex(this.camX + this.SURFACE_REACH, 0, this.camZ - this.SURFACE_REACH);
    pg.vertex(this.camX + this.SURFACE_REACH, 0, this.camZ + this.SURFACE_REACH);
    pg.vertex(this.camX - this.SURFACE_REACH, 0, this.camZ + this.SURFACE_REACH);
    pg.endShape();
    pg.resetShader();
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // ---- the frame -----------------------------------------------------------------------

  draw(pg: PGraphics, dt: number, view: number): void {
    {
      if (this.floorY == null || this.floorBuiltForWidth !== this.reef.worldWidth) this.buildFloor();
    }
    this.updateCamera(dt, view);
    this.portal.update(dt, view);
    if (this.portal.drivesCamera()) this.portal.steerCamera();

    // Inside the portal: just the tunnel (and the water's wobble over it).
    if (this.portal.phase === this.portal.PHASE_INSIDE) {
      pg.camera();
      pg.perspective();
      pg.hint(DISABLE_DEPTH_TEST);
      this.portal.drawInside(pg);
      if (!this.reef.shadersFailed) this.reef.applyWaterPost(pg);
      pg.hint(ENABLE_DEPTH_TEST);
      return;
    }

    // The open water first, flat on the screen, with depth testing off so it
    // never hides anything. background() also clears the depth buffer.
    pg.background(this.reef.waterBottom);
    pg.camera();
    pg.perspective();
    pg.hint(DISABLE_DEPTH_TEST);
    const shaded = !this.reef.shadersFailed && this.reef.drawShaderWater(pg);
    if (!shaded) this.reef.drawWater(pg);
    pg.flush();
    // The flat water backdrop must never occlude 3D animals.
    pg.clearDepth();
    pg.hint(ENABLE_DEPTH_TEST);

    pg.perspective(this.FIELD_OF_VIEW, pg.width / pg.height, this.NEAR_CLIP, this.FAR_CLIP);
    pg.camera(this.camX, this.camY, this.camZ, this.lookX, this.lookY, this.lookZ, 0, 1, 0);
    pg.noLights();
    pg.blendMode(BLEND);
    this.drawSurface(pg);

    if (this.meshesReady(pg)) {
      this.drawWithShader(pg);
      this.drawSeabedCaustics(pg);
      this.drawShadows(pg);
      this.drawBoat(pg);
      this.drawLureLine(pg);
    } else {
      this.drawSeabed(pg);
      this.drawSeabedCaustics(pg);
      this.drawShadows(pg);
      this.drawBoat(pg);
      this.drawBoulders(pg);
      this.drawCritters(pg);
      this.drawProps(pg);
      this.drawPlants(pg);
      this.drawFish(pg);
      this.drawLure(pg);
    }
    // Keep the forest visible between trips, including the centre of the orbit.
    if (this.portal.busy()) this.portal.drawRing(pg);
    this.drawSeeThrough(pg);
    if (this.reef.showNames) this.findNames(pg);
    this.reef.sprites.fogAmount = 0;

    // Back to the flat screen for the water pass and the names.
    pg.camera();
    pg.perspective();
    pg.hint(DISABLE_DEPTH_TEST);
    if (this.portal.phase === this.portal.PHASE_EXIT) this.portal.drawExitFade(pg);
    if (shaded) this.reef.applyWaterPost(pg);
    if (this.reef.showNames) this.drawNames(pg);
    pg.hint(ENABLE_DEPTH_TEST);
  }
}
