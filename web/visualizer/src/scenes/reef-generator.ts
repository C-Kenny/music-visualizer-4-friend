import { app } from '../core/app';
import { TWO_PI, abs, constrain, cos, dist, println, sin } from '../processing/index';
import { JavaRandom, textHash } from '../processing/java';
import { UnderwaterReefScene } from './underwater-reef-scene';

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

export const PROP_KELP = 0;

export const PROP_STRAP = 1;

export const PROP_BOULDER = 2;

export const PROP_FAN = 3;

export const PROP_SPONGE = 4;

export const PROP_CRITTER = 5;

export class ReefProp {
  kind = 0;
  critterKind = 0;
  x = 0;
  z = 0;
  size = 0;
  seed = 0;
  yaw = 0;
  stretch = 1;
  colourA = 0;
  colourB = 0;
  colourC = 0;
}

export class ReefGenerator {
  readonly CELL_SIZE = 155; // one grid cell, in world units
  readonly GROW_PAST_BOX = 1900; // how far past the fish's box the reef goes
  readonly MAX_KELP = 220; // enough for forests without slowing things down

  // How the two maps turn into chances (per cell).
  readonly FOREST_FROM = 0.5; // map value where forest starts and is full
  readonly FOREST_TO = 0.72;
  readonly ROCKY_FROM = 0.45;
  readonly ROCKY_TO = 0.75;
  readonly KELP_CHANCE_OUTSIDE = 0.85; // the fish's box stays more open
  readonly KELP_CHANCE_IN_BOX = 0.3;
  readonly STRAP_UNDER_FOREST = 0.35; // extra low kelp clumps under the forests
  readonly BOULDER_CHANCE = 0.45; // times how rocky it is
  readonly OUTCROP_SHARE = 0.12; // of boulders, this many are big stretched outcrops
  readonly FAN_CHANCE = 0.06;
  readonly FAN_ROCKY_BONUS = 0.1;
  readonly SPONGE_CHANCE = 0.06;
  readonly CRITTER_CHANCE = 0.22;

  // Clear lanes.
  readonly ORBIT_LANE_HALF_WIDTH = 260;
  readonly PORTAL_CLEARING = 320;

  rng!: JavaRandom;

  chance(): number {
    return this.rng.nextFloat();
  }
  between(low: number, high: number): number {
    return low + (high - low) * this.rng.nextFloat();
  }

  // A smooth map over the floor, roughly 0..1, different for each 'offset'.
  patchiness(x: number, z: number, offset: number): number {
    return (
      0.5 +
      0.22 * sin(x * 0.0021 + offset) * cos(z * 0.0017 + offset * 1.3) +
      0.18 * sin((x * 0.8 - z) * 0.0034 + offset * 2.1) +
      0.1 * sin((x + z * 1.3) * 0.0071 + offset * 0.7)
    );
  }

  rampBetween(rampStart: number, rampEnd: number, v: number): number {
    const t = constrain((v - rampStart) / (rampEnd - rampStart), 0, 1);
    return t * t * (3 - 2 * t);
  }

  grow(
    reef: UnderwaterReefScene,
    orbitCentreX: number,
    orbitCentreZ: number,
    orbitRadius: number,
    portalX: number,
    portalZ: number,
  ): ReefProp[] {
    this.rng = new JavaRandom(textHash(reef.title));
    const props: ReefProp[] = [];
    let kelpCount = 0;
    const width = reef.worldWidth;
    const depth = reef.WORLD_DEPTH;

    for (let cellX = -this.GROW_PAST_BOX; cellX < width + this.GROW_PAST_BOX; cellX += this.CELL_SIZE) {
      for (let cellZ = -this.GROW_PAST_BOX; cellZ < depth + this.GROW_PAST_BOX; cellZ += this.CELL_SIZE) {
        const x = cellX + this.chance() * this.CELL_SIZE;
        const z = cellZ + this.chance() * this.CELL_SIZE;
        const inBox = x > 0 && x < width && z > 0 && z < depth;
        const forest = this.rampBetween(this.FOREST_FROM, this.FOREST_TO, this.patchiness(x, z, 0.0));
        const rocky = this.rampBetween(this.ROCKY_FROM, this.ROCKY_TO, this.patchiness(x, z, 5.3));
        const fromOrbitCentre = dist(x, z, orbitCentreX, orbitCentreZ);
        const onOrbitLane = abs(fromOrbitCentre - orbitRadius) < this.ORBIT_LANE_HALF_WIDTH;
        const nearPortal = dist(x, z, portalX, portalZ) < this.PORTAL_CLEARING;
        const tallAllowed = !onOrbitLane && !nearPortal;

        const kelpChance =
          tallAllowed && kelpCount < this.MAX_KELP ? forest * (inBox ? this.KELP_CHANCE_IN_BOX : this.KELP_CHANCE_OUTSIDE) : 0;
        const boulderChance = rocky * this.BOULDER_CHANCE;
        const fanChance = tallAllowed ? this.FAN_CHANCE + this.FAN_ROCKY_BONUS * rocky : 0;
        let roll = this.chance();

        if (roll < kelpChance) {
          const p = this.make(PROP_KELP, x, z, this.between(420, 780));
          p.colourA = app.g.lerpColor(reef.kelpStalk, 0xff000000 | 0, this.between(0, 0.25));
          p.colourB = app.g.lerpColor(reef.kelpLeaf, reef.kelpStalk, this.between(0, 0.35));
          props.push(p);
          kelpCount++;
        } else if ((roll -= kelpChance) < boulderChance) {
          const outcrop = this.chance() < this.OUTCROP_SHARE;
          const p = this.make(PROP_BOULDER, x, z, outcrop ? this.between(180, 320) : this.between(40, 170));
          p.stretch = outcrop ? this.between(1.4, 2.4) : this.between(0.9, 1.3);
          p.colourA = app.g.lerpColor(reef.rockColour, reef.floorColour, this.between(0, 0.5));
          props.push(p);
        } else if ((roll -= boulderChance) < fanChance) {
          const p = this.make(PROP_FAN, x, z, this.between(140, 260));
          p.colourA = reef.fanColours[this.rng.nextInt(reef.fanColours.length)];
          props.push(p);
        } else if ((roll -= fanChance) < this.SPONGE_CHANCE) {
          const p = this.make(PROP_SPONGE, x, z, this.between(70, 140));
          p.colourA = reef.spongeColours[this.rng.nextInt(reef.spongeColours.length)];
          props.push(p);
        } else if ((roll -= this.SPONGE_CHANCE) < this.CRITTER_CHANCE && reef.critters.length > 0) {
          // Borrow the look of one of the country's own seabed animals.
          const template = reef.critters[this.rng.nextInt(reef.critters.length)];
          const p = this.make(PROP_CRITTER, x, z, template.size * this.between(0.7, 1.3));
          p.critterKind = template.kind;
          p.colourA = template.colourA;
          p.colourB = template.colourB;
          p.colourC = template.colourC;
          props.push(p);
        }

        if (forest > 0.3 && this.chance() < this.STRAP_UNDER_FOREST * forest) {
          const p = this.make(PROP_STRAP, x + this.between(-50, 50), z + this.between(-50, 50), this.between(160, 300));
          p.colourA = reef.kelpStalk;
          p.colourB = reef.kelpLeaf;
          props.push(p);
        }
      }
    }
    println('[ReefGenerator] grew ' + props.length + ' things, ' + kelpCount + ' kelp');
    return props;
  }

  make(kind: number, x: number, z: number, size: number): ReefProp {
    const p = new ReefProp();
    p.kind = kind;
    p.x = x;
    p.z = z;
    p.size = size;
    p.seed = this.chance() * 100;
    p.yaw = this.chance() * TWO_PI;
    return p;
  }
}
