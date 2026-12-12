/**
 * ReefGenerator - grows a whole reef around the fish's box, for the 3D views.
 *
 * The hand-placed cast (UnderwaterReefScene.configure) only fills the box the
 * fish swim in. Once the camera can turn round, the rest of the sea floor
 * looked empty, so this fills it, the same way every time for each country.
 *
 * HOW IT DECIDES WHAT GOES WHERE
 *   1. Lay a grid over the sea floor and visit every cell. Pick one random
 *      spot inside each cell ("jittered grid"), so things are spread out
 *      evenly but never line up in rows.
 *   2. Ask two smooth "maps" how forest-y and how rocky that spot is. Each
 *      map is a few slow sine waves added together, so it rises and falls in
 *      broad patches across the floor: kelp forests here, rocky ground there,
 *      open sand in between.
 *   3. Roll a die against those numbers to choose: kelp, a boulder (sometimes
 *      a big stretched outcrop), a sea fan, a sponge clump, a seabed animal,
 *      or nothing.
 *   4. Keep clear lanes: no tall things on the orbit camera's circle, or
 *      right next to the portal, so the camera is not stuck behind a wall of kelp.
 *
 * A fixed seed (from the scene's title) means the same reef grows every time.
 * It uses its own random number generator, so it never changes anything else
 * that uses random().
 */

final int PROP_KELP = 0, PROP_STRAP = 1, PROP_BOULDER = 2, PROP_FAN = 3, PROP_SPONGE = 4, PROP_CRITTER = 5;

class ReefProp {
  int kind, critterKind;
  float x, z, size, seed, yaw, stretch = 1;
  int colourA, colourB, colourC;
}

class ReefGenerator {
  final float CELL_SIZE = 155;               // one grid cell, in world units
  final float GROW_PAST_BOX = 1900;          // how far past the fish's box the reef goes
  final int   MAX_KELP = 220;                // enough for forests without slowing things down

  // How the two maps turn into chances (per cell).
  final float FOREST_FROM = 0.50, FOREST_TO = 0.72;     // map value where forest starts and is full
  final float ROCKY_FROM = 0.45, ROCKY_TO = 0.75;
  final float KELP_CHANCE_OUTSIDE = 0.85, KELP_CHANCE_IN_BOX = 0.30;   // the fish's box stays more open
  final float STRAP_UNDER_FOREST = 0.35;     // extra low kelp clumps under the forests
  final float BOULDER_CHANCE = 0.45;         // times how rocky it is
  final float OUTCROP_SHARE = 0.12;          // of boulders, this many are big stretched outcrops
  final float FAN_CHANCE = 0.06, FAN_ROCKY_BONUS = 0.10;
  final float SPONGE_CHANCE = 0.06;
  final float CRITTER_CHANCE = 0.22;

  // Clear lanes.
  final float ORBIT_LANE_HALF_WIDTH = 260;
  final float PORTAL_CLEARING = 320;

  java.util.Random rng;

  float chance() { return rng.nextFloat(); }
  float between(float low, float high) { return low + (high - low) * rng.nextFloat(); }

  // A smooth map over the floor, roughly 0..1, different for each 'offset'.
  float patchiness(float x, float z, float offset) {
    return 0.5
      + 0.22 * sin(x * 0.0021 + offset) * cos(z * 0.0017 + offset * 1.3)
      + 0.18 * sin((x * 0.8 - z) * 0.0034 + offset * 2.1)
      + 0.10 * sin((x + z * 1.3) * 0.0071 + offset * 0.7);
  }

  float rampBetween(float rampStart, float rampEnd, float v) {
    float t = constrain((v - rampStart) / (rampEnd - rampStart), 0, 1);
    return t * t * (3 - 2 * t);
  }

  ArrayList<ReefProp> grow(UnderwaterReefScene reef, float orbitCentreX, float orbitCentreZ, float orbitRadius,
                           float portalX, float portalZ) {
    rng = new java.util.Random(reef.title.hashCode());
    ArrayList<ReefProp> props = new ArrayList<ReefProp>();
    int kelpCount = 0;
    float width = reef.worldWidth, depth = reef.WORLD_DEPTH;

    for (float cellX = -GROW_PAST_BOX; cellX < width + GROW_PAST_BOX; cellX += CELL_SIZE) {
      for (float cellZ = -GROW_PAST_BOX; cellZ < depth + GROW_PAST_BOX; cellZ += CELL_SIZE) {
        float x = cellX + chance() * CELL_SIZE, z = cellZ + chance() * CELL_SIZE;
        boolean inBox = x > 0 && x < width && z > 0 && z < depth;
        float forest = rampBetween(FOREST_FROM, FOREST_TO, patchiness(x, z, 0.0));
        float rocky = rampBetween(ROCKY_FROM, ROCKY_TO, patchiness(x, z, 5.3));
        float fromOrbitCentre = dist(x, z, orbitCentreX, orbitCentreZ);
        boolean onOrbitLane = abs(fromOrbitCentre - orbitRadius) < ORBIT_LANE_HALF_WIDTH;
        boolean nearPortal = dist(x, z, portalX, portalZ) < PORTAL_CLEARING;
        boolean tallAllowed = !onOrbitLane && !nearPortal;

        float kelpChance = tallAllowed && kelpCount < MAX_KELP ? forest * (inBox ? KELP_CHANCE_IN_BOX : KELP_CHANCE_OUTSIDE) : 0;
        float boulderChance = rocky * BOULDER_CHANCE;
        float fanChance = tallAllowed ? FAN_CHANCE + FAN_ROCKY_BONUS * rocky : 0;
        float roll = chance();

        if (roll < kelpChance) {
          ReefProp p = make(PROP_KELP, x, z, between(420, 780));
          p.colourA = lerpColor(reef.kelpStalk, 0xFF000000, between(0, 0.25));
          p.colourB = lerpColor(reef.kelpLeaf, reef.kelpStalk, between(0, 0.35));
          props.add(p);
          kelpCount++;
        } else if ((roll -= kelpChance) < boulderChance) {
          boolean outcrop = chance() < OUTCROP_SHARE;
          ReefProp p = make(PROP_BOULDER, x, z, outcrop ? between(180, 320) : between(40, 170));
          p.stretch = outcrop ? between(1.4, 2.4) : between(0.9, 1.3);
          p.colourA = lerpColor(reef.rockColour, reef.floorColour, between(0, 0.5));
          props.add(p);
        } else if ((roll -= boulderChance) < fanChance) {
          ReefProp p = make(PROP_FAN, x, z, between(140, 260));
          p.colourA = reef.fanColours[rng.nextInt(reef.fanColours.length)];
          props.add(p);
        } else if ((roll -= fanChance) < SPONGE_CHANCE) {
          ReefProp p = make(PROP_SPONGE, x, z, between(70, 140));
          p.colourA = reef.spongeColours[rng.nextInt(reef.spongeColours.length)];
          props.add(p);
        } else if ((roll -= SPONGE_CHANCE) < CRITTER_CHANCE && reef.critters.size() > 0) {
          // Borrow the look of one of the country's own seabed animals.
          ReefCritter template = reef.critters.get(rng.nextInt(reef.critters.size()));
          ReefProp p = make(PROP_CRITTER, x, z, template.size * between(0.7, 1.3));
          p.critterKind = template.kind;
          p.colourA = template.colourA; p.colourB = template.colourB; p.colourC = template.colourC;
          props.add(p);
        }

        if (forest > 0.3 && chance() < STRAP_UNDER_FOREST * forest) {
          ReefProp p = make(PROP_STRAP, x + between(-50, 50), z + between(-50, 50), between(160, 300));
          p.colourA = reef.kelpStalk;
          p.colourB = reef.kelpLeaf;
          props.add(p);
        }
      }
    }
    println("[ReefGenerator] grew " + props.size() + " things, " + kelpCount + " kelp");
    return props;
  }

  ReefProp make(int kind, float x, float z, float size) {
    ReefProp p = new ReefProp();
    p.kind = kind;
    p.x = x; p.z = z; p.size = size;
    p.seed = chance() * 100;
    p.yaw = chance() * TWO_PI;
    return p;
  }
}
