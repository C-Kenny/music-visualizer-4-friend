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
class Reef3DView {
  UnderwaterReefScene reef;

  // ---- camera ------------------------------------------------------------------------
  final float FIELD_OF_VIEW = PI / 3.0;           // 60 degrees top to bottom
  final float NEAR_CLIP = 4, FAR_CLIP = 14000;
  final float CAMERA_EASE_PER_SECOND = 2.5;       // how fast the camera settles after a jump (view change)

  final float ORBIT_SPEED = 0.045;                // radians per second at Camera Drift 1
  final float ORBIT_BASS_BOOST = 0.6;             // circles a little faster on heavy bass
  final float ORBIT_RADIUS = 1500;
  final float ORBIT_BREATH = 160, ORBIT_BREATH_RATE = 0.09;   // slowly moves in and out
  final float ORBIT_DROP_PUSH = 450;              // swoops in on a drop
  final float ORBIT_EYE_Y = 380, ORBIT_EYE_BOB = 70, ORBIT_EYE_BOB_RATE = 0.13;
  final float ORBIT_LOOK_Y = 560;

  final float SNORKEL_SPEED = 0.035;              // radians of path per second at Camera Drift 1
  final float SNORKEL_BEAT_PUSH = 0.6;            // a little surge forward on each beat
  final float SNORKEL_PATH_WIDTH = 0.36, SNORKEL_PATH_DEPTH = 0.34;   // share of the box the loop covers
  final float SNORKEL_EYE_Y = 360, SNORKEL_EYE_SWAY = 70;
  final float SNORKEL_LOOK_AHEAD = 0.25;          // how far along the path the camera aims
  final float SNORKEL_GLANCE = 0.6, SNORKEL_GLANCE_RATE = 0.11;   // looking left and right
  final float SNORKEL_NOD = 0.12, SNORKEL_NOD_RATE = 0.07;        // looking up and down
  final float SNORKEL_BOB = 6, SNORKEL_BOB_RATE = 0.9;            // breathing bob

  // Free swim: WASD moves, dragging with the left mouse button looks around.
  // With no input for FREE_SWIM_IDLE_SECONDS the camera glides back to its own path.
  final float FREE_SWIM_SPEED = 420;              // world units per second
  final float FREE_SWIM_LOOK_PER_PIXEL = 0.005;   // radians of turn per pixel of mouse drag
  final float FREE_SWIM_PITCH_LIMIT = 1.35;       // can't look further up or down than this (radians)
  final float FREE_SWIM_IDLE_SECONDS = 12;
  final float FREE_SWIM_SURFACE_GAP = 60;         // stay this far below the surface
  final float FREE_SWIM_GROUND_GAP = 45;          // and this far above the seabed
  final float FREE_SWIM_ROAM = 1800;              // how far past the reef's edge you may swim
  final float LOOK_DISTANCE = 300;                // the camera aims at a point this far ahead

  final float STICK_TURN_RATE = 1.2;              // radians per second at full stick
  final float STICK_TILT = 0.45;                  // radians of look up/down at full stick
  final float STICK_HEIGHT = 260;                 // orbit: camera height change at full stick
  final float STICK_EASE = 0.08;

  // ---- fog and light -----------------------------------------------------------------
  float FOG_DISTANCE = 1900;
  final float FOG_MAX = 0.93;
  final float FOG_CURVE = 1.6;                    // above 1: nearby things stay clear, far things still vanish
  // Same per-channel fading as reef_water.glsl, so fogged things melt into the background.
  final float FADE_RED = 0.55, FADE_GREEN = 0.22, FADE_BLUE = 0.12;
  final float YAW_TO_SHADER_SHIFT = 0.8;          // turning the camera slides the water pattern this much

  // ---- seabed -------------------------------------------------------------------------
  final int FLOOR_COLUMNS = 46, FLOOR_ROWS = 42;
  final float FLOOR_EXTEND = 2600;                // seabed reaches this far past the reef on every side
  final float HILL_RISE_PER_UNIT = 0.2;           // outside the reef the ground slopes up into hills
  final float HILL_MAX_RISE = 520;
  final float SAND_PATCH_SCALE = 0.0021;
  final float CAUSTIC_TILE_WORLD = 340;           // world units one caustic picture covers
  final int   CAUSTIC_TILE_PIXELS = 256;
  final float CAUSTIC_FLOOR_STRENGTH = 0.55;

  // ---- creatures ---------------------------------------------------------------------
  final float KELP_SCALE_3D = 1.05;
  final float KELP_CLIP_DISTANCE = 110;           // kelp this close to the camera is skipped (it would fill the screen)
  final float BOULDER_SCALE = 1.3;
  final float SHADOW_LENGTH_SHARE = 1.0, SHADOW_WIDTH_SHARE = 0.32;
  final float SHADOW_SLANT_Z = 0.12;              // the sun is also slightly in front
  final int   LURE_LINE_POINTS = 16;
  // The boat the line hangs from, seen from below as a dark shape on the bright surface.
  final float BOAT_LENGTH = 380, BOAT_BEAM = 120;
  final float BOAT_BOW_SHARE = 0.6;               // the front 60% tapers to the pointed bow
  final float BOAT_STERN_NARROWING = 0.1;         // the back end is 10% narrower than the widest point
  final int   BOAT_OUTLINE_POINTS = 18;           // per side
  final float BOAT_SURFACE_Y = 0;                 // the waterline: people stand here (above is negative y)
  final float BOAT_HULL_DRAFT = 44;                // the hull's underside sits this far below the surface
  final float WATERLINE_GROW = 1.03;              // a faint rim of churned water round the hull, this much bigger
  final float WATERLINE_BLUR = 22;
  final float WATERLINE_ALPHA = 35;
  final float CREW_SOLIDITY = 0.8;                // people seen through the surface: this share silhouette, the rest surface colour
  final int   CREW_SEEN_THROUGH = 0xFFBFE6E0;     // the bright surface they are seen through
  final float BOAT_DARKNESS = 0.18;               // share of the water's colour left in the silhouette
  final float BOAT_ROCK = 0.04, BOAT_ROCK_RATE = 0.7;   // gentle side-to-side rocking (radians, per second)
  final float BOAT_FOG_SHARE = 0.6;               // only this much of the fog: the bright surface shows it up
  final float BOAT_SHADOW_ALPHA = 0.7;            // the seabed shadow, as a share of the fish shadows' strength
  final float BOAT_SHADOW_BLUR_PER_DEPTH = 0.12;  // the shadow softens the further down the seabed is
  final float BOAT_SHADOW_GROW_PER_DEPTH = 0.0004;
  // People on the boat, flat silhouettes turned to face the camera (y up is negative).
  final float PERSON_HEIGHT = 110;                // feet to top of head
  final float PERSON_LIMB = 9;                    // arm and leg thickness
  final int   RAVER_COUNT = 4;
  final float RAVER_FIRST_ALONG = 0.32, RAVER_LAST_ALONG = 0.68;   // where they stand, bow (0) to stern (1)
  final float RAVER_SIDE_SPREAD = 0.22;           // share of the beam they sway out to either side
  final float RAVER_BOUNCE = 12;                  // how far they dip on each beat
  final float RAVER_PUMP = 45;                    // how high a fist pump goes on the beat
  final float RAVER_SWAY = 0.18, RAVER_SWAY_RATE = 2.2;   // hips swaying between beats (radians, per second)
  // The angler: sitting at the stern, rod held out over the side and up.
  final float ANGLER_ALONG = 0.86;
  final float ANGLER_SIDE = 0.32;                 // share of the beam out from the middle (toward the rod side)
  final float ANGLER_SEAT_DROP = 40;              // sitting: this much lower than standing
  final float ROD_LENGTH = 240;
  final float ROD_RAISE = 0.55;                   // radians above level
  final float ROD_SWEEP_BACK = 0.35;              // radians swept back from straight out to the side
  final float ROD_FLEX = 0.08;                    // the tip dips this many units per unit/s the lure pulls down
  final float ROD_FLEX_LIMIT = 25;
  final float PLANKTON_SIZE_3D = 2.6;
  final float PLANKTON_BOX = 1800;                // specks fill a box this big that travels with the camera
  final float PLANKTON_DRIFT = 9;                 // world units per second the water carries them

  // ---- the grown reef (ReefGenerator) ---------------------------------------------------
  final float DRAW_DISTANCE = 4400;               // past this, things are lost in the fog: skip them
  final float LOW_DETAIL_FOG = 0.40;              // this foggy or more: draw the cheap version
  final float BEHIND_CAMERA_COS = 0.25;           // skip things further than this off to the side (cos of the angle)
  final float SIZE_TO_DISTANCE = 30;              // skip things further than 30x their size away (they would be a few pixels)

  float camX, camY, camZ, lookX, lookY, lookZ;
  boolean cameraPlaced = false;
  float orbitAngle = 0, snorkelTravel = 0;
  float stickTurn = 0, stickTilt = 0, stickTiltEased = 0, manualYaw = 0;
  float unwrappedYaw = 0, previousYaw = 0;
  boolean freeSwim = false;
  float swimYaw = 0, swimPitch = 0, lastSwimInput = -1000;

  PShader causticShader;
  PGraphics causticTile;
  boolean causticFailed = false;

  float[][] floorY, floorNX, floorNY, floorNZ;
  float floorBuiltForWidth = -1;
  float[] planktonZ;
  ArrayList<ReefProp> props;
  ReefPortal portal;

  // The fast path: shapes built once (ReefMeshes) and lit, fogged and moved by
  // data/shaders/reef_world_*.glsl. If the shader fails, the old per-frame drawing is used.
  PShader worldShader;
  ReefMeshes meshes;
  boolean meshesFailed = false;
  final float WORLD_GLINT = 0.25, FISH_GLINT = 1.0;

  // Names: where each group's first fish lands on screen.
  float[] nameScreenX, nameScreenY;
  boolean[] nameVisible;

  Reef3DView(UnderwaterReefScene reef) {
    this.reef = reef;
    if (reef instanceof NZReefScene) FOG_DISTANCE = 3100;
    portal = new ReefPortal(reef, this);
  }

  // ---- camera ---------------------------------------------------------------------------

  // ---- free swim ------------------------------------------------------------------------

  // Take over from the automatic camera, starting from exactly where it is now.
  void startFreeSwim() {
    if (!freeSwim) {
      float dx = lookX - camX, dy = lookY - camY, dz = lookZ - camZ;
      swimYaw = atan2(dx, dz);
      swimPitch = atan2(dy, sqrt(dx * dx + dz * dz));
      freeSwim = true;
    }
    lastSwimInput = reef.time;
  }

  // Mouse drag: right turns right, down looks down.
  void lookBy(float pixelsRight, float pixelsDown) {
    startFreeSwim();
    swimYaw -= pixelsRight * FREE_SWIM_LOOK_PER_PIXEL;
    swimPitch = constrain(swimPitch + pixelsDown * FREE_SWIM_LOOK_PER_PIXEL, -FREE_SWIM_PITCH_LIMIT, FREE_SWIM_PITCH_LIMIT);
  }

  // forward / right: -1, 0 or 1 from the held keys. Forward follows where you look (up and down too).
  void swim(float dt, float forward, float right) {
    if (forward == 0 && right == 0) return;
    startFreeSwim();
    float aheadX = sin(swimYaw) * cos(swimPitch), aheadY = sin(swimPitch), aheadZ = cos(swimYaw) * cos(swimPitch);
    float rightX = -cos(swimYaw), rightZ = sin(swimYaw);
    float step = FREE_SWIM_SPEED * dt / max(1, sqrt(forward * forward + right * right));
    camX += (aheadX * forward + rightX * right) * step;
    camY += aheadY * forward * step;
    camZ += (aheadZ * forward + rightZ * right) * step;
    camX = constrain(camX, -FREE_SWIM_ROAM, reef.worldWidth + FREE_SWIM_ROAM);
    camZ = constrain(camZ, -FREE_SWIM_ROAM, reef.WORLD_DEPTH + FREE_SWIM_ROAM);
    camY = constrain(camY, FREE_SWIM_SURFACE_GAP, groundAt(camX, camZ) - FREE_SWIM_GROUND_GAP);
  }

  void updateCamera(float dt, int view) {
    if (freeSwim && reef.time - lastSwimInput > FREE_SWIM_IDLE_SECONDS) freeSwim = false;   // glide back
    if (freeSwim) {
      lookX = camX + sin(swimYaw) * cos(swimPitch) * LOOK_DISTANCE;
      lookY = camY + sin(swimPitch) * LOOK_DISTANCE;
      lookZ = camZ + cos(swimYaw) * cos(swimPitch) * LOOK_DISTANCE;
      trackYaw();
      return;
    }
    float drift = reef.pDrift.value;
    float t = reef.time;
    stickTiltEased = lerp(stickTiltEased, stickTilt, reef.ease(STICK_EASE));
    float targetX, targetY, targetZ, targetLookX, targetLookY, targetLookZ;
    float centreX = reef.worldWidth * 0.5, centreZ = reef.WORLD_DEPTH * 0.5;

    // Look at one of the actual animals planted by this regional scene.
    // Use the normal water, fog, shadows, and beat shader at close range.
    ReefCritter focusAnimal=null;
    if (view == reef.VIEW_MACRO) {
      int wantedKind=reef instanceof NZReefScene ? CRITTER_URCHIN : CRITTER_ANEMONE;
      for (ReefCritter animal : reef.critters) {
        if (animal.kind==wantedKind && (focusAnimal==null ||
            abs(animal.xFraction-.5)<abs(focusAnimal.xFraction-.5))) focusAnimal=animal;
      }
    }
    if (focusAnimal!=null) {
      orbitAngle+=dt*(.095*drift + STICK_TURN_RATE*stickTurn);
      float span=focusAnimal.size;
      float reach=span*(1.76+.13*sin(t*.35));
      targetLookX=focusAnimal.xFraction*reef.worldWidth;
      targetLookZ=focusAnimal.zFraction*reef.WORLD_DEPTH;
      float bed=groundAt(targetLookX,targetLookZ);
      targetLookY=bed-span*(focusAnimal.kind==CRITTER_URCHIN?.31:.46);
      targetX=targetLookX+reach*sin(orbitAngle);
      targetZ=targetLookZ+reach*cos(orbitAngle);
      targetY=min(bed-span*(1.08-.45*stickTiltEased),groundAt(targetX,targetZ)-.4*span);
    } else if (view == reef.VIEW_ORBIT) {
      orbitAngle += dt * (ORBIT_SPEED * drift * (1.0 + ORBIT_BASS_BOOST * reef.smoothBass) + STICK_TURN_RATE * stickTurn);
      float radius = ORBIT_RADIUS + ORBIT_BREATH * sin(t * ORBIT_BREATH_RATE) - ORBIT_DROP_PUSH * reef.dropKick;
      targetX = centreX + radius * sin(orbitAngle);
      targetZ = centreZ + radius * cos(orbitAngle);
      targetY = ORBIT_EYE_Y + ORBIT_EYE_BOB * sin(t * ORBIT_EYE_BOB_RATE) + STICK_HEIGHT * stickTiltEased;
      targetLookX = centreX;
      targetLookY = ORBIT_LOOK_Y;
      targetLookZ = centreZ;
    } else {
      snorkelTravel += dt * SNORKEL_SPEED * drift * (1.0 + SNORKEL_BEAT_PUSH * reef.beatKick);
      manualYaw += dt * STICK_TURN_RATE * stickTurn;
      float[] here = snorkelPoint(snorkelTravel);
      float[] ahead = snorkelPoint(snorkelTravel + SNORKEL_LOOK_AHEAD);
      targetX = here[0];
      targetY = here[1] + SNORKEL_BOB * sin(t * SNORKEL_BOB_RATE);
      targetZ = here[2];
      float forwardYaw = atan2(ahead[0] - here[0], ahead[2] - here[2]);
      float yaw = forwardYaw + SNORKEL_GLANCE * sin(t * SNORKEL_GLANCE_RATE) + manualYaw;
      float pitch = SNORKEL_NOD * sin(t * SNORKEL_NOD_RATE) + STICK_TILT * stickTiltEased;
      targetLookX = targetX + sin(yaw) * cos(pitch) * 300;
      targetLookY = targetY + sin(pitch) * 300;
      targetLookZ = targetZ + cos(yaw) * cos(pitch) * 300;
    }

    if (!cameraPlaced) {
      camX = targetX; camY = targetY; camZ = targetZ;
      lookX = targetLookX; lookY = targetLookY; lookZ = targetLookZ;
      cameraPlaced = true;
    }
    float ease = 1.0 - exp(-dt * CAMERA_EASE_PER_SECOND);
    camX = lerp(camX, targetX, ease);   camY = lerp(camY, targetY, ease);   camZ = lerp(camZ, targetZ, ease);
    lookX = lerp(lookX, targetLookX, ease); lookY = lerp(lookY, targetLookY, ease); lookZ = lerp(lookZ, targetLookZ, ease);

    trackYaw();
  }

  // Keep a running total of how far the camera has turned (no jump at +-180 degrees),
  // so the water shaders can slide their patterns smoothly as we turn.
  void trackYaw() {
    float yawNow = atan2(lookX - camX, lookZ - camZ);
    float change = yawNow - previousYaw;
    while (change > PI) change -= TWO_PI;
    while (change < -PI) change += TWO_PI;
    unwrappedYaw += change;
    previousYaw = yawNow;
  }

  // A figure-eight loop through the reef box: x goes round once while z goes round twice.
  float[] snorkelPoint(float s) {
    return new float[] {
      reef.worldWidth * (0.5 + SNORKEL_PATH_WIDTH * sin(s)),
      SNORKEL_EYE_Y + SNORKEL_EYE_SWAY * sin(1.3 * s + 1.0),
      reef.WORLD_DEPTH * (0.5 + SNORKEL_PATH_DEPTH * sin(2.0 * s + 0.6))
    };
  }

  float shaderShift() { return -unwrappedYaw * YAW_TO_SHADER_SHIFT; }

  // ---- fog -------------------------------------------------------------------------------

  float distanceTo(float x, float y, float z) {
    float dx = x - camX, dy = y - camY, dz = z - camZ;
    return sqrt(dx * dx + dy * dy + dz * dz);
  }

  float fogAt(float distance) {
    return FOG_MAX * (1.0 - exp(-pow(distance / FOG_DISTANCE, FOG_CURVE)));
  }

  // The water colour behind something at world height y, matching reef_water.glsl.
  int waterSeenAt(float y) {
    float depth = constrain(y / reef.WORLD_HEIGHT, 0, 1);
    float blend = depth * depth * (3 - 2 * depth);
    int c = lerpColor(reef.waterTop, reef.waterBottom, blend);
    float r = ((c >> 16) & 0xFF) * exp(-FADE_RED * depth);
    float g = ((c >> 8) & 0xFF) * exp(-FADE_GREEN * depth);
    float b = (c & 0xFF) * exp(-FADE_BLUE * depth);
    return 0xFF000000 | ((int) r << 16) | ((int) g << 8) | (int) b;
  }

  // Set the sprite painter up for something at (x, y, z).
  void lightAndFog(float x, float y, float z) {
    MathSprites sp = reef.sprites;
    sp.lightAmount = reef.sunlightAt(y);
    sp.fogColour = waterSeenAt(y);
    sp.fogAmount = fogAt(distanceTo(x, y, z));
    float d = distanceTo(x, y, z) + 0.001;
    sp.viewX = (camX - x) / d; sp.viewY = (camY - y) / d; sp.viewZ = (camZ - z) / d;
  }

  // Turn a flat picture about the vertical axis so it faces the camera.
  float faceCamera(float x, float z) {
    return atan2(camX - x, camZ - z);
  }

  // ---- the seabed ---------------------------------------------------------------------

  float groundAt(float x, float z) {
    float y = reef.floorY(x) + 22 * sin(z * 0.0045 + 0.7) + 12 * sin((x + z) * 0.009);
    float outsideX = max(0, max(-x, x - reef.worldWidth));
    float outsideZ = max(0, max(-z, z - reef.WORLD_DEPTH));
    float outside = sqrt(outsideX * outsideX + outsideZ * outsideZ);
    float bumpy = 0.7 + 0.3 * sin(x * 0.002 + z * 0.003);
    return y - min(HILL_MAX_RISE, outside * HILL_RISE_PER_UNIT) * bumpy;
  }

  float floorXAt(int column) {
    return lerp(-FLOOR_EXTEND, reef.worldWidth + FLOOR_EXTEND, column / float(FLOOR_COLUMNS));
  }
  float floorZAt(int row) {
    return lerp(-FLOOR_EXTEND, reef.WORLD_DEPTH + FLOOR_EXTEND, row / float(FLOOR_ROWS));
  }

  // Heights and slopes never change, so they are worked out once.
  void buildFloor() {
    floorY = new float[FLOOR_COLUMNS + 1][FLOOR_ROWS + 1];
    floorNX = new float[FLOOR_COLUMNS + 1][FLOOR_ROWS + 1];
    floorNY = new float[FLOOR_COLUMNS + 1][FLOOR_ROWS + 1];
    floorNZ = new float[FLOOR_COLUMNS + 1][FLOOR_ROWS + 1];
    float probe = 20;
    for (int c = 0; c <= FLOOR_COLUMNS; c++) {
      for (int r = 0; r <= FLOOR_ROWS; r++) {
        float x = floorXAt(c), z = floorZAt(r);
        floorY[c][r] = groundAt(x, z);
        // The normal points away from the ground: built from how steeply it rises in x and z.
        float slopeX = (groundAt(x + probe, z) - groundAt(x - probe, z)) / (2 * probe);
        float slopeZ = (groundAt(x, z + probe) - groundAt(x, z - probe)) / (2 * probe);
        float len = sqrt(slopeX * slopeX + 1 + slopeZ * slopeZ);
        floorNX[c][r] = slopeX / len;
        floorNY[c][r] = -1 / len;
        floorNZ[c][r] = slopeZ / len;
      }
    }
    planktonZ = new float[reef.PLANKTON_COUNT];
    for (int i = 0; i < planktonZ.length; i++) planktonZ[i] = reef.hashFraction(i * 12.9898 + 0.3) * reef.WORLD_DEPTH;
    props = new ReefGenerator().grow(reef, reef.worldWidth * 0.5, reef.WORLD_DEPTH * 0.5, ORBIT_RADIUS,
                                     reef.worldWidth * 0.5, reef.WORLD_DEPTH * 0.5);
    floorBuiltForWidth = reef.worldWidth;
    meshes = null;   // rebuilt on the next frame, for the new layout
  }

  // Background thread (startup screen): the floor and every shape, built and
  // tessellated through the background renderer (BackgroundShapes.pde). If the
  // draw thread reaches the reef first it waits on the lock, then finds them.
  void buildAhead(PGraphics owner) {
    synchronized (reef) {
      if (floorY == null || floorBuiltForWidth != reef.worldWidth) buildFloor();
      if (meshes != null || meshesFailed) return;
      try {
        ReefMeshes built = new ReefMeshes(reef, this);
        built.build(owner);
        tessellateNow(built.still);
        tessellateNow(built.sway);
        tessellateNow(built.lureShape);
        for (PShape fish : built.fishShapes.values()) tessellateNow(fish);
        meshes = built;
      } catch (RuntimeException e) {
        println("[Reef3D] background build failed, building on first use: " + e.getMessage());
      }
    }
  }

  boolean meshesReady(PGraphics pg) {
    if (meshesFailed) return false;
    try {
      if (worldShader == null) worldShader = loadShader("shaders/reef_world_frag.glsl", "shaders/reef_world_vert.glsl");
      if (meshes == null) {
        synchronized (reef) {
          if (meshes == null) {
            ReefMeshes built = new ReefMeshes(reef, this);
            built.build(pg);
            meshes = built;
          }
        }
      }
      return true;
    } catch (RuntimeException e) {
      println("[Reef3D] fast reef failed, drawing the slow way: " + e.getMessage());
      meshesFailed = true;
      return false;
    }
  }

  void setColourUniform(String name, int c) {
    worldShader.set(name, ((c >> 16) & 0xFF) / 255.0, ((c >> 8) & 0xFF) / 255.0, (c & 0xFF) / 255.0);
  }

  // Everything the shader needs this frame (the per-fish numbers are set per fish).
  void setWorldUniforms(PGraphics pg) {
    MathSprites sp = reef.sprites;
    worldShader.set("u_viewToWorld", ((PGraphicsOpenGL) pg).cameraInv);
    worldShader.set("u_cameraWorld", camX, camY, camZ);
    float len = sqrt(sp.SUN3_X * sp.SUN3_X + sp.SUN3_Y * sp.SUN3_Y + sp.SUN3_Z * sp.SUN3_Z);
    worldShader.set("u_sun", sp.SUN3_X / len, sp.SUN3_Y / len, sp.SUN3_Z / len);
    worldShader.set("u_lightScale", (1.0 - reef.SUNLIGHT_BUILD_DIM * reef.dropBuild) * (1.0 + reef.SUNLIGHT_DROP_BOOST * reef.dropAfterglow));
    setColourUniform("u_waterTop", reef.waterTop);
    setColourUniform("u_waterBottom", reef.waterBottom);
    worldShader.set("u_fogDistance", FOG_DISTANCE);
    worldShader.set("u_fogMax", FOG_MAX);
    worldShader.set("u_fogCurve", FOG_CURVE);
    worldShader.set("u_time", reef.time);
    worldShader.set("u_caustics", reef.pCaustics.value);
    worldShader.set("u_ambient", sp.AMBIENT);
    worldShader.set("u_diffuse", sp.DIFFUSE);
    worldShader.set("u_glintSharpness", sp.GLINT_SHARPNESS);
    // No instant beat boost here: it made every plant jump at once. The beat reaches
    // the plants through the per-plant pushes below instead.
    float sway = (reef.KELP_SWAY_BASE + reef.KELP_SWAY_PER_MID * reef.smoothMid) * reef.pSway.value;
    worldShader.set("u_kelpPhase", reef.kelpPhase);
    worldShader.set("u_sway", sway);
    float[] ages = new float[reef.BEATS_REMEMBERED], pushes = new float[reef.BEATS_REMEMBERED];
    for (int i = 0; i < reef.BEATS_REMEMBERED; i++) {
      ages[i] = reef.time - reef.recentBeatTimes[i];
      pushes[i] = reef.recentBeatPush[i] * reef.pSway.value;
    }
    worldShader.set("u_beatAges", ages, 1);
    worldShader.set("u_beatPush", pushes, 1);
    worldShader.set("u_beat", reef.beatKick);       // caustic flash only (reef_world_frag.glsl)
  }

  // The fast reef: two big shapes for everything that grows, one shape per fish.
  void drawWithShader(PGraphics pg) {
    pg.lights();                       // makes Processing hand the shader each corner's normal
    setWorldUniforms(pg);
    pg.shader(worldShader);
    worldShader.set("u_mode", 0.0);
    worldShader.set("u_glint", WORLD_GLINT);
    pg.shape(meshes.still);
    pg.shape(meshes.sway);

    worldShader.set("u_mode", 1.0);
    worldShader.set("u_glint", FISH_GLINT);
    for (ReefFish f : reef.fish) {
      drawFishShape(pg, meshes.fishShapes.get(f.group), f.group.look, f.group.size, f.phase, reef.swimEffort(f),
                    f.x, f.y, f.z, yawFor(f.vx, f.vz), -f.pitch, f.roll, 1.0 + reef.BAND_SWELL * reef.bandLevelFor(f.group));
    }
    if (reef.lureOn) {
      worldShader.set("u_mode", 2.0);  // iridescent lure
      drawFishShape(pg, meshes.lureShape, reef.lureLook, reef.LURE_SIZE, reef.lureWiggle, 1.0, reef.lureX, reef.lureY, reef.lureZ,
                    yawFor(reef.lureVX, reef.lureVZ), pitchFor(reef.lureVX, reef.lureVY, reef.lureVZ), 0, 1.0);
    }
    pg.resetShader();
    pg.noLights();
  }

  void drawFishShape(PGraphics pg, PShape shape, FishLook look, float size, float phase, float effort,
                     float x, float y, float z, float yaw, float pitch, float roll, float scale) {
    if (shape == null) return;
    worldShader.set("u_fishPhase", phase);
    worldShader.set("u_fishAmplitude", size * (0.04 + 0.05 * effort));
    worldShader.set("u_fishWaves", look.swimWaves);
    worldShader.set("u_fishSize", size);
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
  boolean inView(float x, float y, float z, float reach) {
    float dx = x - camX, dy = y - camY, dz = z - camZ;
    float d = sqrt(dx * dx + dy * dy + dz * dz);
    if (d > DRAW_DISTANCE + reach || d > reach * SIZE_TO_DISTANCE) return false;
    if (d < reach * 1.5) return true;
    float fx = lookX - camX, fy = lookY - camY, fz = lookZ - camZ;
    float flen = sqrt(fx * fx + fy * fy + fz * fz) + 0.001;
    return (dx * fx + dy * fy + dz * fz) / (d * flen) > BEHIND_CAMERA_COS - reach / d;
  }

  void drawSeabed(PGraphics pg) {
    MathSprites sp = reef.sprites;
    sp.fogAmount = 0;
    pg.noStroke();
    for (int r = 0; r < FLOOR_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int c = 0; c <= FLOOR_COLUMNS; c++) {
        for (int k = 0; k <= 1; k++) {
          int row = r + k;
          float x = floorXAt(c), z = floorZAt(row), y = floorY[c][row];
          float sand = 0.5 + 0.5 * sin(x * SAND_PATCH_SCALE + 1.7) * sin(z * SAND_PATCH_SCALE * 1.3 + 0.4);
          int base = lerpColor(reef.floorColour, reef.rockColour, sand);
          sp.lightAmount = reef.sunlightAt(y);
          sp.fogColour = waterSeenAt(y);
          sp.fogAmount = fogAt(distanceTo(x, y, z));
          pg.fill(sp.shade(base, sp.sunlight3(floorNX[c][row], floorNY[c][row], floorNZ[c][row]), 0));
          pg.vertex(x, y, z);
        }
      }
      pg.endShape();
    }
  }

  // Paint the caustic picture into a small square, then lay it over the seabed again,
  // added on top as light (ADD), tiled every CAUSTIC_TILE_WORLD units and faded by fog.
  void drawSeabedCaustics(PGraphics pg) {
    if (causticFailed || reef.pCaustics.value <= 0) return;
    try {
      if (causticShader == null) causticShader = loadShader("shaders/reef_caustic_tile.glsl");
      if (causticTile == null) causticTile = createGraphics(CAUSTIC_TILE_PIXELS, CAUSTIC_TILE_PIXELS, P2D);
      causticTile.beginDraw();
      causticShader.set("u_resolution", float(causticTile.pixelWidth), float(causticTile.pixelHeight));
      causticShader.set("u_time", reef.time);
      causticShader.set("u_beat", reef.beatKick);
      causticTile.shader(causticShader);
      causticTile.noStroke();
      causticTile.rect(0, 0, causticTile.width, causticTile.height);
      causticTile.resetShader();
      causticTile.endDraw();
    } catch (RuntimeException e) {
      println("[Reef3D] caustic shader failed, seabed without caustics: " + e.getMessage());
      causticFailed = true;
      return;
    }

    int light = reef.shaftColour;
    float lr = (light >> 16) & 0xFF, lg = (light >> 8) & 0xFF, lb = light & 0xFF;
    pg.blendMode(ADD);
    pg.hint(DISABLE_DEPTH_MASK);
    pg.textureMode(NORMAL);
    pg.textureWrap(REPEAT);
    pg.noStroke();
    for (int r = 0; r < FLOOR_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      pg.texture(causticTile);
      for (int c = 0; c <= FLOOR_COLUMNS; c++) {
        for (int k = 0; k <= 1; k++) {
          int row = r + k;
          float x = floorXAt(c), z = floorZAt(row), y = floorY[c][row];
          float strength = CAUSTIC_FLOOR_STRENGTH * reef.pCaustics.value * reef.sunlightAt(y)
                           * (1.0 - fogAt(distanceTo(x, y, z)) / FOG_MAX);
          pg.tint(lr * strength, lg * strength, lb * strength);
          pg.vertex(x, y, z, x / CAUSTIC_TILE_WORLD, z / CAUSTIC_TILE_WORLD);
        }
      }
      pg.endShape();
    }
    pg.noTint();
    pg.textureWrap(CLAMP);
    pg.hint(ENABLE_DEPTH_MASK);
    pg.blendMode(BLEND);
  }

  void drawBoulders(PGraphics pg) {
    for (int i = 0; i < reef.rockFractions.length; i++) {
      float x = reef.rockFractions[i] * reef.worldWidth;
      float z = reef.hashFraction(i * 3.1 + 0.5) * reef.WORLD_DEPTH;
      float size = (70 + 50 * sin(i * 2.7 + 1)) * BOULDER_SCALE;
      float y = groundAt(x, z) + size * 0.15;
      lightAndFog(x, y, z);
      pg.pushMatrix();
      pg.translate(x, y, z);
      reef.sprites.boulder(pg, size, i * 1.7, reef.rockColour);
      pg.popMatrix();
    }
  }

  // ---- creatures -----------------------------------------------------------------------

  void drawShadows(PGraphics pg) {
    pg.noStroke();
    pg.hint(DISABLE_DEPTH_MASK);
    for (ReefFish f : reef.fish) {
      float ground = groundAt(f.x, f.z);
      float heightAboveGround = ground - f.y;
      if (heightAboveGround < 0 || heightAboveGround > reef.SHADOW_FADE_HEIGHT) continue;
      float strength = (1.0 - heightAboveGround / reef.SHADOW_FADE_HEIGHT) * reef.sunlightAt(0)
                       * (1.0 - fogAt(distanceTo(f.x, ground, f.z)) / FOG_MAX);
      float length = f.group.size * SHADOW_LENGTH_SHARE * (1.0 + heightAboveGround * reef.SHADOW_SPREAD);
      float heading = atan2(f.vz, f.vx);
      float sx = f.x + heightAboveGround * reef.SHADOW_SLANT, sz = f.z + heightAboveGround * SHADOW_SLANT_Z;
      pg.pushMatrix();
      pg.translate(sx, groundAt(sx, sz) - 3, sz);
      pg.rotateY(-heading);
      pg.rotateX(HALF_PI);
      pg.fill(0, reef.SHADOW_ALPHA * 0.5 * strength);
      pg.ellipse(0, 0, length * 1.3, length * 1.3 * SHADOW_WIDTH_SHARE);
      pg.fill(0, reef.SHADOW_ALPHA * strength);
      pg.ellipse(0, 0, length * 0.8, length * 0.8 * SHADOW_WIDTH_SHARE);
      pg.popMatrix();
    }
    pg.hint(ENABLE_DEPTH_MASK);
  }

  void drawCritters(PGraphics pg) {
    for (ReefCritter r : reef.critters) {
      drawOneCritter(pg, r.kind, r.xFraction * reef.worldWidth, r.zFraction * reef.WORLD_DEPTH, r.size, r.seed,
                     r.colourA, r.colourB, r.colourC);
    }
  }

  void drawOneCritter(PGraphics pg, int kind, float x, float z, float size, float seed, int a, int b, int c) {
    MathSprites sp = reef.sprites;
    float ground = groundAt(x, z);
    if (!inView(x, ground, z, size)) return;
    lightAndFog(x, ground, z);
    sp.lowDetail = sp.fogAmount > LOW_DETAIL_FOG;
    pg.pushMatrix();
    if (kind == CRITTER_STAR) {
      // Starfish lie flat on the ground, and turn a step on each beat.
      pg.translate(x, ground - 2, z);
      pg.rotateX(HALF_PI);
      pg.rotate(seed + reef.starTurn * (seed % TWO_PI > PI ? 1 : -1));
      pg.scale(1.0 + reef.CRITTER_BASS_SWELL * reef.smoothBass);
      sp.starfish(pg, size, 5, 0, a, b);
    } else {
      pg.translate(x, ground - size * (kind == CRITTER_URCHIN ? 0.22 : 0.12), z);
      pg.rotateY(faceCamera(x, z));
      pg.scale(1.0 + reef.CRITTER_BASS_SWELL * reef.smoothBass);
      if (kind == CRITTER_URCHIN)        sp.urchin(pg, size, reef.kelpPhase + seed, a, b);
      else if (kind == CRITTER_ANEMONE)  sp.anemone(pg, size, reef.kelpPhase + seed, a, b, c);
      else { pg.rotate(seed * 0.3); sp.shell(pg, size, 0.18, a, b, 2.4); }
    }
    pg.popMatrix();
    sp.lowDetail = false;
  }

  // Everything ReefGenerator grew.
  void drawProps(PGraphics pg) {
    MathSprites sp = reef.sprites;
    float sway = (reef.KELP_SWAY_BASE + reef.KELP_SWAY_PER_MID * reef.smoothMid + reef.BEAT_SWAY_BOOST * reef.beatKick) * reef.pSway.value;
    for (ReefProp p : props) {
      drawOneProp(pg, p, sway);
    }
    sp.lowDetail = false;
  }

  void drawOneProp(PGraphics pg, ReefProp p, float sway) {
    MathSprites sp = reef.sprites;
    {
      if (p.kind == PROP_CRITTER) {
        drawOneCritter(pg, p.critterKind, p.x, p.z, p.size, p.seed, p.colourA, p.colourB, p.colourC);
        return;
      }
      float ground = groundAt(p.x, p.z);
      boolean tall = p.kind == PROP_KELP || p.kind == PROP_STRAP || p.kind == PROP_FAN;
      float middleY = tall ? ground - p.size * 0.5 : ground;
      if (!inView(p.x, middleY, p.z, p.size * p.stretch)) return;
      if (tall && distanceTo(p.x, middleY, p.z) < KELP_CLIP_DISTANCE) return;
      lightAndFog(p.x, middleY, p.z);
      sp.lowDetail = sp.fogAmount > LOW_DETAIL_FOG;
      pg.pushMatrix();
      switch (p.kind) {
        case PROP_KELP:
          pg.translate(p.x, ground + 8, p.z);
          pg.rotateY(faceCamera(p.x, p.z));
          sp.kelp(pg, p.size, reef.kelpPhase + p.seed, sway, p.colourA, p.colourB);
          break;
        case PROP_STRAP:
          pg.translate(p.x, ground + 4, p.z);
          pg.rotateY(faceCamera(p.x, p.z));
          sp.strapKelp(pg, p.size, reef.kelpPhase + p.seed, sway, p.colourA, p.colourB);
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
          sp.seaFan(pg, p.size, p.seed, reef.kelpPhase, p.colourA);
          break;
        case PROP_SPONGE:
          pg.translate(p.x, ground + 4, p.z);
          sp.tubeSponge(pg, p.size, p.seed, p.colourA);
          break;
      }
      pg.popMatrix();
    }
  }

  void drawPlants(PGraphics pg) {
    MathSprites sp = reef.sprites;
    float sway = (reef.KELP_SWAY_BASE + reef.KELP_SWAY_PER_MID * reef.smoothMid + reef.BEAT_SWAY_BOOST * reef.beatKick) * reef.pSway.value;
    for (ReefPlant p : reef.plants) {
      float x = p.xFraction * reef.worldWidth, z = p.depth * reef.WORLD_DEPTH;
      float base = groundAt(x, z) + 8;
      float size = p.height * KELP_SCALE_3D;
      if (distanceTo(x, base - size * 0.5, z) < KELP_CLIP_DISTANCE) continue;
      if (!inView(x, base - size * 0.5, z, size)) continue;
      lightAndFog(x, base - size * 0.5, z);
      sp.lowDetail = sp.fogAmount > LOW_DETAIL_FOG;
      pg.pushMatrix();
      pg.translate(x, base, z);
      pg.rotateY(faceCamera(x, z));
      if (p.isStrap) sp.strapKelp(pg, size * reef.STRAP_KELP_HEIGHT_SHARE, reef.kelpPhase + p.phaseOffset, sway, reef.kelpStalk, reef.kelpLeaf);
      else           sp.kelp(pg, size, reef.kelpPhase + p.phaseOffset, sway, reef.kelpStalk, reef.kelpLeaf);
      pg.popMatrix();
    }
    sp.lowDetail = false;
  }

  // Which way a fish points, from its velocity. In fish3D the nose is local -x;
  // rotateY(yaw) turns it to (-cos yaw, 0, sin yaw), so yaw = atan2(vz, -vx).
  float yawFor(float vx, float vz) { return atan2(vz, -vx); }

  // Nose up or down: rotateZ(pitch) turns the nose to y = -sin(pitch), and y is down.
  float pitchFor(float vx, float vy, float vz) {
    float speed = sqrt(vx * vx + vy * vy + vz * vz) + 0.001;
    return constrain(-asin(constrain(vy / speed, -1, 1)), -reef.MAX_PITCH_RADIANS, reef.MAX_PITCH_RADIANS);
  }

  void drawFish(PGraphics pg) {
    for (ReefFish f : reef.fish) {
      lightAndFog(f.x, f.y, f.z);
      pg.pushMatrix();
      pg.translate(f.x, f.y, f.z);
      pg.scale(1.0 + reef.BAND_SWELL * reef.bandLevelFor(f.group));
      reef.sprites.fish3D(pg, f.group.look, f.group.size, f.phase, reef.swimEffort(f),
                          yawFor(f.vx, f.vz), -f.pitch, f.roll);
      pg.popMatrix();
    }
  }

  void drawLure(PGraphics pg) {
    if (!reef.lureOn) return;
    drawLureLine(pg);
    lightAndFog(reef.lureX, reef.lureY, reef.lureZ);
    pg.pushMatrix();
    pg.translate(reef.lureX, reef.lureY, reef.lureZ);
    reef.sprites.fish3D(pg, reef.lureLook, reef.LURE_SIZE, reef.lureWiggle, 1.0,
                        yawFor(reef.lureVX, reef.lureVZ), pitchFor(reef.lureVX, reef.lureVY, reef.lureVZ));
    pg.popMatrix();
  }

  // The fishing line: from the boat down to the lure. It bows gently, swings
  // slowly, and its middle trails behind the lure when the lure swims.
  void drawLureLine(PGraphics pg) {
    if (!reef.lureOn) return;
    float[] tip = rodTip();
    // Clip the line at the surface when the rod is hidden by reflection.
    float entry = camY < 0.65 * distanceTo(reef.boatX, 0, reef.boatZ)
        ? constrain(-tip[1] / max(1, reef.lureY-tip[1]), 0, 1) : 0;
    float topX = lerp(tip[0], reef.lureX, entry), topY = lerp(tip[1], reef.lureY, entry), topZ = lerp(tip[2], reef.lureZ, entry);
    float sway = reef.LURE_LINE_SAG * sin(reef.time * reef.LURE_LINE_SWAY_RATE);
    float bendX = (topX + reef.lureX) * 0.5 - reef.lureVX * reef.LURE_LINE_DRAG + sway;
    float bendY = (topY + reef.lureY) * 0.5 - reef.lureVY * reef.LURE_LINE_DRAG;
    float bendZ = (topZ + reef.lureZ) * 0.5 - reef.lureVZ * reef.LURE_LINE_DRAG;
    pg.noFill();
    pg.stroke(205, 236, 240, 95);
    pg.strokeWeight(1.5);
    pg.beginShape();
    for (int i = 0; i <= LURE_LINE_POINTS; i++) {
      float t = i / float(LURE_LINE_POINTS), u = 1 - t;
      // A curve that starts at the boat, ends at the lure and is pulled toward the bend point.
      pg.vertex(u * u * topX + 2 * u * t * bendX + t * t * reef.lureX,
                u * u * topY + 2 * u * t * bendY + t * t * reef.lureY,
                u * u * topZ + 2 * u * t * bendZ + t * t * reef.lureZ);
    }
    pg.endShape();
    pg.noStroke();
  }

  // Half the boat's width at 'along' (0 bow .. 1 stern): a pointed bow widening
  // to full width, then a slightly narrower, square-ish stern.
  float boatHalfWidth(float along) {
    float bow = sqrt(sin(HALF_PI * min(along / BOAT_BOW_SHARE, 1)));
    float stern = 1 - BOAT_STERN_NARROWING * max(0, (along - BOAT_BOW_SHARE) / (1 - BOAT_BOW_SHARE));
    return 0.5 * BOAT_BEAM * bow * stern;
  }

  // The boat's outline, as a flat shape with a solid middle and an edge that fades out
  // over 'blur' units. onGround: lay every point on the seabed instead of at height y.
  void drawBoatShape(PGraphics pg, float cx, float y, float cz, float heading, float grow, float blur,
                     boolean onGround, int colour, float alpha) {
    int sides = BOAT_OUTLINE_POINTS * 2;
    float[] ox = new float[sides], oz = new float[sides], outX = new float[sides], outZ = new float[sides];
    float along0 = cos(heading), across0 = sin(heading);
    for (int i = 0; i < sides; i++) {
      boolean leftSide = i < BOAT_OUTLINE_POINTS;
      float along = leftSide ? i / (float) (BOAT_OUTLINE_POINTS - 1) : 1 - (i - BOAT_OUTLINE_POINTS) / (float) (BOAT_OUTLINE_POINTS - 1);
      float forward = (0.5 - along) * BOAT_LENGTH * grow;           // + toward the bow
      float side = (leftSide ? 1 : -1) * boatHalfWidth(along) * grow;
      ox[i] = cx + along0 * forward - across0 * side;
      oz[i] = cz + across0 * forward + along0 * side;
      float dx = ox[i] - cx, dz = oz[i] - cz, len = max(0.001, sqrt(dx * dx + dz * dz));
      outX[i] = ox[i] + dx / len * blur;
      outZ[i] = oz[i] + dz / len * blur;
    }
    float r = (colour >> 16) & 0xFF, g = (colour >> 8) & 0xFF, b = colour & 0xFF;
    pg.noStroke();
    pg.beginShape(TRIANGLE_FAN);
    pg.fill(r, g, b, alpha);
    pg.vertex(cx, onGround ? groundAt(cx, cz) - 3 : y, cz);
    for (int i = 0; i <= sides; i++) {
      int k = i % sides;
      pg.vertex(ox[k], onGround ? groundAt(ox[k], oz[k]) - 3 : y, oz[k]);
    }
    pg.endShape();
    if (blur <= 0) return;
    pg.beginShape(TRIANGLE_STRIP);
    for (int i = 0; i <= sides; i++) {
      int k = i % sides;
      pg.fill(r, g, b, alpha);
      pg.vertex(ox[k], onGround ? groundAt(ox[k], oz[k]) - 3 : y, oz[k]);
      pg.fill(r, g, b, 0);
      pg.vertex(outX[k], onGround ? groundAt(outX[k], outZ[k]) - 3 : y, outZ[k]);
    }
    pg.endShape();
  }

  // A point on the boat, from the boat's own directions (forward toward the bow,
  // side to its left) to world x, z.
  float boatToWorldX(float forward, float side) {
    return reef.boatX + cos(boatHeadingNow) * forward - sin(boatHeadingNow) * side;
  }
  float boatToWorldZ(float forward, float side) {
    return reef.boatZ + sin(boatHeadingNow) * forward + cos(boatHeadingNow) * side;
  }
  // 'along' (0 bow .. 1 stern) to the boat's forward distance.
  float boatForward(float along) { return (0.5 - along) * BOAT_LENGTH; }

  float boatHeadingNow = 0;

  float[] anglerSeat() {
    float forward = boatForward(ANGLER_ALONG), side = ANGLER_SIDE * BOAT_BEAM;
    return new float[] { boatToWorldX(forward, side), BOAT_SURFACE_Y, boatToWorldZ(forward, side) };
  }

  // Where the angler holds the rod, and where its tip is: out over the side, swept
  // back a little and raised; the tip dips when the lure pulls down.
  float[] rodGrip() {
    float[] seat = anglerSeat();
    return new float[] { seat[0], seat[1] - (PERSON_HEIGHT - ANGLER_SEAT_DROP) * 0.55, seat[2] };
  }

  float[] rodTip() {
    float[] grip = rodGrip();
    float out = ROD_LENGTH * cos(ROD_RAISE);
    float forward = -out * sin(ROD_SWEEP_BACK), side = out * cos(ROD_SWEEP_BACK);
    float tipX = grip[0] + cos(boatHeadingNow) * forward - sin(boatHeadingNow) * side;
    float tipZ = grip[2] + sin(boatHeadingNow) * forward + cos(boatHeadingNow) * side;
    float pull = constrain(reef.lureSpeedY * ROD_FLEX, -ROD_FLEX_LIMIT, ROD_FLEX_LIMIT);
    return new float[] { tipX, grip[1] - ROD_LENGTH * sin(ROD_RAISE) + pull, tipZ };
  }

  // One limb: a thin flat bar between two points in the figure's own flat plane.
  void limb(PGraphics pg, float x1, float y1, float x2, float y2, float thickness) {
    float dx = x2 - x1, dy = y2 - y1, len = max(0.001, sqrt(dx * dx + dy * dy));
    float nx = -dy / len * thickness * 0.5, ny = dx / len * thickness * 0.5;
    pg.beginShape(QUADS);
    pg.vertex(x1 + nx, y1 + ny, 0); pg.vertex(x2 + nx, y2 + ny, 0);
    pg.vertex(x2 - nx, y2 - ny, 0); pg.vertex(x1 - nx, y1 - ny, 0);
    pg.endShape();
    pg.ellipse(x1, y1, thickness, thickness);       // round ends, so joints meet smoothly
    pg.ellipse(x2, y2, thickness, thickness);
  }

  // A person standing (or sitting) at world x, y, z, turned to face the camera.
  //   dip       how far they bend their knees (bounce)
  //   lean      how far their body tilts (radians, sway)
  //   leftHand / rightHand   hand heights above the shoulder (0 = hanging down, >0 = raised)
  //   sitting   legs folded forward, holding something out in front
  void person(PGraphics pg, float x, float y, float z, float dip, float lean, float leftHand, float rightHand, boolean sitting) {
    float h = PERSON_HEIGHT, t = PERSON_LIMB;
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.rotateY(faceCamera(x, z));
    float hipY = sitting ? -t : -h * 0.45 + dip;
    float shoulderX = sin(lean) * h * 0.35, shoulderY = hipY - cos(lean) * h * 0.35;
    if (sitting) {
      limb(pg, 0, hipY, h * 0.25, hipY, t);                 // thighs forward
      limb(pg, h * 0.25, hipY, h * 0.25, 0, t);             // shins down
    } else {
      float knee = dip * 0.6;
      limb(pg, 0, hipY, -h * 0.08 - knee, -h * 0.22, t);    // left leg, knees out when dipping
      limb(pg, -h * 0.08 - knee, -h * 0.22, -h * 0.1, 0, t);
      limb(pg, 0, hipY, h * 0.08 + knee, -h * 0.22, t);
      limb(pg, h * 0.08 + knee, -h * 0.22, h * 0.1, 0, t);
    }
    limb(pg, 0, hipY, shoulderX, shoulderY, t * 1.8);        // body
    float headY = shoulderY - h * 0.085;           // overlaps the top of the body: no floating head
    pg.ellipse(shoulderX * 1.1, headY, h * 0.15, h * 0.17);
    if (sitting) {
      limb(pg, shoulderX, shoulderY + t, shoulderX + h * 0.22, shoulderY + h * 0.08, t);   // both arms out to the rod
    } else {
      float elbowDrop = h * 0.12, reach = h * 0.3;
      float lx = shoulderX - h * 0.12, rx = shoulderX + h * 0.12;
      limb(pg, shoulderX, shoulderY + t, lx, shoulderY + elbowDrop - leftHand * 0.5, t);
      limb(pg, lx, shoulderY + elbowDrop - leftHand * 0.5, lx - h * 0.04, shoulderY + reach - leftHand * 1.6, t);
      limb(pg, shoulderX, shoulderY + t, rx, shoulderY + elbowDrop - rightHand * 0.5, t);
      limb(pg, rx, shoulderY + elbowDrop - rightHand * 0.5, rx + h * 0.04, shoulderY + reach - rightHand * 1.6, t);
    }
    pg.popMatrix();
  }

  // The crew: ravers dancing to the music, and the angler at the stern with the rod.
  // Half the ravers pump their fists on the beat; the others wave both arms in turn.
  void drawCrew(PGraphics pg, int colour) {
    pg.noStroke();
    pg.fill(colour);
    float kick = reef.crewPulse;
    for (int i = 0; i < RAVER_COUNT; i++) {
      float along = lerp(RAVER_FIRST_ALONG, RAVER_LAST_ALONG, i / (float) max(1, RAVER_COUNT - 1));
      float wander = sin(reef.time * 0.4 + i * 2.1) * RAVER_SIDE_SPREAD * BOAT_BEAM;
      float x = boatToWorldX(boatForward(along), wander), z = boatToWorldZ(boatForward(along), wander);
      float lean = RAVER_SWAY * sin(reef.time * RAVER_SWAY_RATE + i * 1.7);
      float left, right;
      if (i % 2 == 0) {
        left = RAVER_PUMP * kick;                                   // fist pump
        right = RAVER_PUMP * 0.3 * kick;
      } else {
        float wave = sin(reef.time * RAVER_SWAY_RATE * 1.5 + i);   // arms up, waving side to side
        left = RAVER_PUMP * (0.6 + 0.4 * wave);
        right = RAVER_PUMP * (0.6 - 0.4 * wave);
      }
      person(pg, x, BOAT_SURFACE_Y, z, RAVER_BOUNCE * kick, lean, left, right, false);
    }
    float[] seat = anglerSeat();
    person(pg, seat[0], seat[1], seat[2], 0, 0, 0, 0, true);
    float[] grip = rodGrip(), tip = rodTip();
    pg.stroke(colour);
    pg.strokeWeight(2.5);
    pg.line(grip[0], grip[1], grip[2], tip[0], tip[1], tip[2]);
    pg.noStroke();
  }

  // Mirror Tide's swept gunwale and copper stripe, viewed from the keel.
  // Each strip follows one chine from the stem to the transom.
  void hullPoint(PGraphics pg, float along, int band, int side) {
    float bow = pow(1-along, 4);
    float beam = boatHalfWidth(along) * (1 - 0.32*bow);
    float width = band == 0 ? 0 : band == 1 ? 0.71 : band == 2 ? 0.94 : 1;
    float draft = BOAT_HULL_DRAFT * (1-bow) * (1-0.25*along);
    float y = band == 0 ? draft : band == 1 ? 0.58*draft : band == 2 ? -9*bow : -4-14*bow-2*sq(2*along-1);
    pg.vertex(boatForward(along), y, side*beam*width);
  }

  void drawHull(PGraphics pg, int water, float fog) {
    pg.pushMatrix();
    pg.translate(reef.boatX, 2*sin(reef.time*1.4), reef.boatZ);
    pg.rotateY(-boatHeadingNow);
    // Expanding arcs around the waterline. Keep these level as the hull rolls.
    pg.hint(DISABLE_DEPTH_MASK);
    pg.noStroke();
    for (int ring = 0; ring < 3; ring++) {
      float age = (reef.time*0.34 + ring/3.0) % 1;
      float opacity = 112*sq(1-age)*(1-fog);
      pg.beginShape(QUAD_STRIP);
      for (int k = 0; k <= 88; k++) {
        float a = TWO_PI*k/88;
        float ripple = sin(a*9 + reef.time*2) + 0.5*cos(a*17 - reef.time);
        float expansion = 5 + age*108 + 5*ripple;
        float x = (BOAT_LENGTH*0.51+expansion)*cos(a);
        float z = (BOAT_BEAM*0.56+expansion)*sin(a);
        pg.fill(190, 246, 239, opacity*(0.6+0.38*ripple));
        pg.vertex(x, 1, z);
        pg.fill(190, 246, 239, 0);
        pg.vertex(x+12*cos(a), 1, z+12*sin(a));
      }
      pg.endShape();
    }
    pg.hint(ENABLE_DEPTH_MASK);
    pg.rotateX(0.07*sin(reef.time*1.1));
    pg.noStroke();
    for (int side = -1; side <= 1; side += 2) {
      for (int band = 0; band < 3; band++) {
        int paint = band == 2 ? 0xFF996747 : band == 1 ? 0xFF214452 : 0xFF09172A;
        if (side < 0) paint = lerpColor(paint, 0xFF02091B, 0.42);
        pg.fill(lerpColor(paint, water, fog*0.75));
        pg.beginShape(QUAD_STRIP);
        for (int i = 0; i <= BOAT_OUTLINE_POINTS; i++) {
          float u = i / (float) BOAT_OUTLINE_POINTS;
          hullPoint(pg, u, band, side);
          hullPoint(pg, u, band+1, side);
        }
        pg.endShape();
      }
    }
    pg.fill(lerpColor(0xFF101C2A, water, fog));
    pg.beginShape(TRIANGLE_FAN);
    for (int k = 0; k <= 3; k++) hullPoint(pg, 1, k, 1);
    for (int k = 3; k >= 1; k--) hullPoint(pg, 1, k, -1);
    pg.endShape();
    pg.popMatrix();
  }

  // The boat seen from below, and its soft shadow on the seabed (cast a little
  // sideways, like the fish shadows, because the sun is not straight overhead).
  void drawBoat(PGraphics pg) {
    if (!reef.lureOn) return;
    float heading = reef.boatHeading + BOAT_ROCK * sin(reef.time * BOAT_ROCK_RATE);
    boatHeadingNow = heading;
    pg.hint(DISABLE_DEPTH_MASK);

    float ground = groundAt(reef.boatX, reef.boatZ);
    float sx = reef.boatX + ground * reef.SHADOW_SLANT, sz = reef.boatZ + ground * SHADOW_SLANT_Z;
    float shadowFade = 1.0 - fogAt(distanceTo(sx, ground, sz)) / FOG_MAX;
    drawBoatShape(pg, sx, 0, sz, heading, 1 + ground * BOAT_SHADOW_GROW_PER_DEPTH, ground * BOAT_SHADOW_BLUR_PER_DEPTH, true,
                  0xFF000000, reef.SHADOW_ALPHA * BOAT_SHADOW_ALPHA * reef.sunlightAt(0) * shadowFade);

    int water = waterSeenAt(0);
    int dark = lerpColor(0xFF000000, water, BOAT_DARKNESS);
    float fog = fogAt(distanceTo(reef.boatX, 0, reef.boatZ)) * BOAT_FOG_SHARE;
    int silhouette = lerpColor(dark, water, fog);
    // Waterline: the surface right round a floating hull is churned and bright.
    drawBoatShape(pg, reef.boatX, 0, reef.boatZ, heading, WATERLINE_GROW, WATERLINE_BLUR, false,
                  0xFFFFFFFF, WATERLINE_ALPHA * (1 - fog));
    pg.hint(ENABLE_DEPTH_MASK);
    drawHull(pg, water, fog);
    // Above-water details disappear outside Snell's window.
    float incidence = camY / max(1, distanceTo(reef.boatX, 0, reef.boatZ));
    float visible = constrain((incidence - 0.65) / 0.14, 0, 1);
    if (visible > 0) {
      int crewColour = lerpColor(CREW_SEEN_THROUGH, silhouette, CREW_SOLIDITY * visible);
      drawCrew(pg, lerpColor(crewColour, water, fog));
    }
  }

  // See-through things: drawn last, far to near, without writing depth, so
  // they never hide what is behind them.
  final int JELLY_TENTACLES_3D = 14;

  // Keep a value inside a box of size 'box' centred on 'centre', wrapping round
  // like a screen-saver star field: as the camera moves, specks that fall
  // behind reappear ahead, so the water is always full of them.
  float wrapAround(float value, float centre, float box) {
    float offset = value - centre;
    return centre + offset - box * floor(offset / box + 0.5);
  }

  void drawSeeThrough(PGraphics pg) {
    pg.hint(DISABLE_DEPTH_MASK);
    ArrayList<ReefJelly> order = new ArrayList<ReefJelly>(reef.jellies);
    java.util.Collections.sort(order, new java.util.Comparator<ReefJelly>() {
      public int compare(ReefJelly a, ReefJelly b) {
        return Float.compare(distanceTo(b.xFraction * reef.worldWidth, b.y, b.zFraction * reef.WORLD_DEPTH),
                             distanceTo(a.xFraction * reef.worldWidth, a.y, a.zFraction * reef.WORLD_DEPTH));
      }
    });
    for (ReefJelly j : order) {
      float x = j.xFraction * reef.worldWidth, z = j.zFraction * reef.WORLD_DEPTH;
      lightAndFog(x, j.y, z);
      pg.pushMatrix();
      pg.translate(x, j.y, z);
      reef.sprites.jellyfish3D(pg, j.size, j.phase, j.squeeze, reef.jellyBell, reef.jellyGlow, JELLY_TENTACLES_3D);
      pg.popMatrix();
    }
    reef.sprites.fogAmount = 0;
    if (portal.busy()) portal.drawHalo(pg);

    // The lure's glow on each beat.
    if (reef.lureOn) {
      pg.pushMatrix();
      pg.translate(reef.lureX, reef.lureY, reef.lureZ);
      pg.rotateY(faceCamera(reef.lureX, reef.lureZ));
      pg.noStroke();
      reef.lureHalo(pg, 0, 0);
      pg.popMatrix();
    }

    // Plankton specks (points stay the same size on screen, so fade far ones).
    pg.strokeWeight(PLANKTON_SIZE_3D);
    pg.beginShape(POINTS);
    float glow = 70 + 140 * reef.smoothHigh;
    for (int i = 0; i < reef.PLANKTON_COUNT; i++) {
      float drift = reef.time * PLANKTON_DRIFT;
      float x = wrapAround(reef.hashFraction(i * 3.17 + 1.1) * PLANKTON_BOX + drift, camX, PLANKTON_BOX);
      float y = wrapAround(reef.planktonY[i], camY, PLANKTON_BOX);
      float z = wrapAround(planktonZ[i] + drift * 0.4, camZ, PLANKTON_BOX);
      if (y < 0) continue;                         // above the surface
      pg.stroke(220, 240, 255, glow * (1.0 - fogAt(distanceTo(x, y, z)) / FOG_MAX));
      pg.vertex(x, y, z);
    }
    pg.endShape();
    pg.noStroke();
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // Where each group's first fish is on screen, worked out while the 3D camera is set.
  void findNames(PGraphics pg) {
    int groups = reef.groups.size();
    if (nameScreenX == null || nameScreenX.length != groups) {
      nameScreenX = new float[groups]; nameScreenY = new float[groups]; nameVisible = new boolean[groups];
    }
    float forwardX = lookX - camX, forwardY = lookY - camY, forwardZ = lookZ - camZ;
    for (int g = 0; g < groups; g++) {
      nameVisible[g] = false;
      FishGroup group = reef.groups.get(g);
      for (ReefFish f : reef.fish) {
        if (f.group != group) continue;
        float y = f.y - group.size * 0.45;
        boolean inFront = (f.x - camX) * forwardX + (y - camY) * forwardY + (f.z - camZ) * forwardZ > 0;
        if (inFront) {
          nameScreenX[g] = pg.screenX(f.x, y, f.z);
          nameScreenY[g] = pg.screenY(f.x, y, f.z);
          nameVisible[g] = true;
        }
        break;
      }
    }
  }

  void drawNames(PGraphics pg) {
    if (!hudAllowed()) return;   // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    if (nameScreenX == null) return;
    pg.pushStyle();
    pg.textAlign(CENTER, BOTTOM);
    pg.textSize(reef.NAME_TEXT_SIZE * pg.height / reef.WORLD_HEIGHT);
    for (int g = 0; g < nameScreenX.length; g++) {
      if (!nameVisible[g]) continue;
      String name = reef.groups.get(g).name;
      pg.fill(0, 140);
      pg.text(name, nameScreenX[g] + 1, nameScreenY[g] + 1);
      pg.fill(235, 245, 255, 230);
      pg.text(name, nameScreenX[g], nameScreenY[g]);
    }
    pg.popStyle();
  }

  // ---- the sea surface ------------------------------------------------------------------

  // A real flat surface at y = 0, seen from below (data/shaders/reef_surface_*.glsl), so
  // the boat floats on something instead of hanging in open water. It writes no depth:
  // everything else draws over it, and the people on the boat show through it.
  PShader surfaceShader;
  boolean surfaceFailed = false;
  final float SURFACE_REACH = 7000;               // the square reaches this far from the camera each way
  final float SURFACE_FOG_SHARE = 0.55;           // the surface only takes this much of the haze

  void drawSurface(PGraphics pg) {
    if (surfaceFailed) return;
    try {
      if (surfaceShader == null) surfaceShader = loadShader("shaders/reef_surface_frag.glsl", "shaders/reef_surface_vert.glsl");
      surfaceShader.set("u_viewToWorld", ((PGraphicsOpenGL) pg).cameraInv);
      surfaceShader.set("u_cameraWorld", camX, camY, camZ);
      int top = reef.waterTop, light = reef.shaftColour;
      surfaceShader.set("u_waterTop", ((top >> 16) & 0xFF) / 255.0, ((top >> 8) & 0xFF) / 255.0, (top & 0xFF) / 255.0);
      surfaceShader.set("u_lightColour", ((light >> 16) & 0xFF) / 255.0, ((light >> 8) & 0xFF) / 255.0, (light & 0xFF) / 255.0);
      surfaceShader.set("u_time", reef.time);
      surfaceShader.set("u_fogDistance", FOG_DISTANCE);
      surfaceShader.set("u_fogCurve", FOG_CURVE);
      surfaceShader.set("u_fogShare", SURFACE_FOG_SHARE);
    } catch (RuntimeException e) {
      println("[Reef3D] sea surface shader failed, skipping it: " + e.getMessage());
      surfaceFailed = true;
      return;
    }
    pg.hint(DISABLE_DEPTH_MASK);
    pg.shader(surfaceShader);
    pg.noStroke();
    pg.fill(255);
    pg.beginShape(QUADS);
    pg.vertex(camX - SURFACE_REACH, 0, camZ - SURFACE_REACH);
    pg.vertex(camX + SURFACE_REACH, 0, camZ - SURFACE_REACH);
    pg.vertex(camX + SURFACE_REACH, 0, camZ + SURFACE_REACH);
    pg.vertex(camX - SURFACE_REACH, 0, camZ + SURFACE_REACH);
    pg.endShape();
    pg.resetShader();
    pg.hint(ENABLE_DEPTH_MASK);
  }

  // ---- the frame -----------------------------------------------------------------------

  void draw(PGraphics pg, float dt, int view) {
    synchronized (reef) { if (floorY == null || floorBuiltForWidth != reef.worldWidth) buildFloor(); }
    updateCamera(dt, view);
    portal.update(dt, view);
    if (portal.drivesCamera()) portal.steerCamera();

    // Inside the portal: just the tunnel (and the water's wobble over it).
    if (portal.phase == portal.PHASE_INSIDE) {
      pg.camera();
      pg.perspective();
      pg.hint(DISABLE_DEPTH_TEST);
      portal.drawInside(pg);
      if (!reef.shadersFailed) reef.applyWaterPost(pg);
      pg.hint(ENABLE_DEPTH_TEST);
      return;
    }

    // The open water first, flat on the screen, with depth testing off so it
    // never hides anything. background() also clears the depth buffer.
    pg.background(reef.waterBottom);
    pg.camera();
    pg.perspective();
    pg.hint(DISABLE_DEPTH_TEST);
    boolean shaded = !reef.shadersFailed && reef.drawShaderWater(pg);
    if (!shaded) reef.drawWater(pg);
    pg.flush();
    // The flat water backdrop must never occlude 3D animals.
    PGL depthGL = pg.beginPGL();
    depthGL.clear(PGL.DEPTH_BUFFER_BIT);
    pg.endPGL();
    pg.hint(ENABLE_DEPTH_TEST);

    pg.perspective(FIELD_OF_VIEW, pg.width / (float) pg.height, NEAR_CLIP, FAR_CLIP);
    pg.camera(camX, camY, camZ, lookX, lookY, lookZ, 0, 1, 0);
    pg.noLights();
    pg.blendMode(BLEND);
    drawSurface(pg);

    if (meshesReady(pg)) {
      drawWithShader(pg);
      drawSeabedCaustics(pg);
      drawShadows(pg);
      drawBoat(pg);
      drawLureLine(pg);
    } else {
      drawSeabed(pg);
      drawSeabedCaustics(pg);
      drawShadows(pg);
      drawBoat(pg);
      drawBoulders(pg);
      drawCritters(pg);
      drawProps(pg);
      drawPlants(pg);
      drawFish(pg);
      drawLure(pg);
    }
    // Keep the forest visible between trips, including the centre of the orbit.
    if (portal.busy()) portal.drawRing(pg);
    drawSeeThrough(pg);
    if (reef.showNames) findNames(pg);
    reef.sprites.fogAmount = 0;

    // Back to the flat screen for the water pass and the names.
    pg.camera();
    pg.perspective();
    pg.hint(DISABLE_DEPTH_TEST);
    if (portal.phase == portal.PHASE_EXIT) portal.drawExitFade(pg);
    if (shaded) reef.applyWaterPost(pg);
    if (reef.showNames) drawNames(pg);
    pg.hint(ENABLE_DEPTH_TEST);
  }
}
