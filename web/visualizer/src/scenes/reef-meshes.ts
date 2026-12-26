import { millis } from '../core/frame-clock';
import { app } from '../core/app';
import { FishLook, MathSprites } from '../core/math-sprites';
import {
  HALF_PI,
  PGraphics,
  PI,
  PShape,
  TRIANGLES,
  TWO_PI,
  abs,
  asin,
  constrain,
  cos,
  exp,
  int,
  lerp,
  max,
  min,
  pow,
  println,
  sin,
  sq,
  sqrt,
} from '../processing/index';
import { Reef3DView } from './reef-3d-view';
import { PROP_BOULDER, PROP_CRITTER, PROP_FAN, PROP_KELP, PROP_SPONGE, PROP_STRAP } from './reef-generator';
import { ReefSpecimen } from './reef-specimen';
import {
  CRITTER_ANEMONE,
  CRITTER_STAR,
  CRITTER_URCHIN,
  CanadaReefScene,
  FishGroup,
  NZReefScene,
  UnderwaterReefScene,
} from './underwater-reef-scene';

/**
 * ReefMeshes - builds the 3D reef's shapes ONCE, so the graphics card can
 * keep them and redraw them every frame without the CPU's help.
 *
 * Every shape is a long list of triangles. Each corner of each triangle
 * carries its colour (unlit: the shader lights it), the direction its surface
 * faces (its "normal", for lighting), and a 'motion' record telling the
 * shader how it may move (see data/shaders/reef_world_vert.glsl):
 *     bend    0 at a plant's root, growing toward the tip
 *     wave    its own timing in the travelling sway wave
 *     height  its plant's height (sway is a share of that)
 *     push    how far it pushes outward along its normal on each beat
 *
 * Three kinds of mesh:
 *   still   the seabed, boulders, sponges, shells, starfish, the bodies of
 *           urchins and anemones (nothing here moves, except starfish arms
 *           and urchin spines lifting on the beat)
 *   sway    every kelp, strap kelp, sea fan and anemone tentacle
 *   fish    one per species, built at rest; the shader adds the swim wave
 *
 * The shapes copy the look of the MathSprites drawings, but in real 3D: kelp
 * blades grow out around the stalk in every direction instead of facing the
 * camera, urchins are balls with spines all over, and so on.
 */

export class MeshVertex {
  x = 0;
  y = 0;
  z = 0;
  nx = 0;
  ny = 0;
  nz = 0;
  colour = 0;
  bend = 0;
  wave = 0;
  height = 0;
  push = 0;

  constructor(x: number, y: number, z: number, nx: number, ny: number, nz: number, colour: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    const len = sqrt(nx * nx + ny * ny + nz * nz) + 0.000001;
    this.nx = nx / len;
    this.ny = ny / len;
    this.nz = nz / len;
    this.colour = colour;
  }

  moves(bend: number, wave: number, height: number, push: number): MeshVertex {
    this.bend = bend;
    this.wave = wave;
    this.height = height;
    this.push = push;
    return this;
  }
}

export class MeshBuilder {
  shape!: PShape;
  corners = 0;
  // A number 0..1 unique to the thing being built (one kelp, one urchin...). Every corner
  // carries it, so the shader can give each thing its own beat timing, direction and strength.
  identity = 0;

  constructor(pg: PGraphics) {
    this.shape = pg.createShape();
    this.shape.beginShape(TRIANGLES);
    this.shape.noStroke();
  }

  put(v: MeshVertex): void {
    this.shape.fill(v.colour);
    this.shape.normal(v.nx, v.ny, v.nz);
    this.shape.attrib('motion', v.bend, v.wave, v.height, v.push);
    this.shape.attrib('identity', this.identity);
    this.shape.vertex(v.x, v.y, v.z);
    this.corners++;
  }

  triangle(a: MeshVertex, b: MeshVertex, c: MeshVertex): void {
    this.put(a);
    this.put(b);
    this.put(c);
  }
  quad(a: MeshVertex, b: MeshVertex, c: MeshVertex, d: MeshVertex): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  // Join two rows of corners into a band of triangles.
  band(a: MeshVertex[], b: MeshVertex[]): void {
    for (let i = 0; i < a.length - 1; i++) this.quad(a[i], a[i + 1], b[i + 1], b[i]);
  }

  // A flat-ish fan: every edge corner joined to one middle corner.
  fan(middle: MeshVertex, edge: MeshVertex[], closed: boolean): void {
    const n = edge.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) this.triangle(middle, edge[i], edge[(i + 1) % n]);
  }

  finish(): PShape {
    this.shape.endShape();
    return this.shape;
  }
}

export class ReefMeshes {
  specimen!: ReefSpecimen;
  reef!: UnderwaterReefScene;
  view!: Reef3DView;
  sp!: MathSprites;

  still!: PShape;

  sway!: PShape;
  fishShapes: Map<FishGroup, PShape> = new Map();
  lureShape!: PShape;

  // Shape detail (more = smoother, more triangles).
  readonly STALK_SIDES = 5;
  readonly STALK_SEGMENTS = 14;
  readonly BLADE_SEGMENTS = 8;
  readonly BOULDER_RINGS = 6;
  readonly BOULDER_SEGMENTS = 11;
  readonly URCHIN_SPINES = 34;
  readonly URCHIN_RINGS = 5;
  readonly URCHIN_SEGMENTS = 10;
  readonly ANEMONE_TENTACLES = 16;
  readonly TENTACLE_SEGMENTS = 5;
  readonly STAR_POINTS = 60;
  readonly SHELL_POINTS = 70;
  readonly SPONGE_SIDES = 9;
  readonly FAN_LEVELS = 6;
  readonly FISH_RING = 12;
  // Fish corners tell the shader which part they belong to (in 'motion' bend; see reef_world_frag.glsl).
  readonly FISH_PART_FIN = 1;
  readonly FISH_PART_EYE = 2;

  // How things move on the beat (world units, as a share of their size).
  readonly SPINE_BRISTLE = 0.14;
  readonly TENTACLE_OPEN = 0.16;
  readonly STAR_ARM_LIFT = 0.06;
  readonly BLADE_TIP_EXTRA_BEND = 0.12; // blade tips bend a little more than where they join the stalk
  readonly BLADE_WAVE_ALONG = 1.2; // blade tips flap a little out of step with their base
  readonly CURL_LIFT = 0.25; // a blade's midrib sits this share of its half-width above its edges

  constructor(reef: UnderwaterReefScene, view: Reef3DView) {
    this.reef = reef;
    this.view = view;
    this.sp = reef.sprites;
    if (reef instanceof NZReefScene) this.specimen = new ReefSpecimen('kina.txt', false);
    if (reef instanceof CanadaReefScene) this.specimen = new ReefSpecimen('anemone.txt', true);
  }

  // Golden-ratio steps spread consecutive things evenly over 0..1, so neighbours differ.
  readonly IDENTITY_STEP = 0.6180339;
  thingsBuilt = 0;

  nextThing(a: MeshBuilder, b: MeshBuilder): void {
    this.thingsBuilt++;
    a.identity = b.identity = (this.thingsBuilt * this.IDENTITY_STEP) % 1.0;
  }

  build(pg: PGraphics): void {
    const started = millis();
    const s = new MeshBuilder(pg);
    const w = new MeshBuilder(pg);
    this.thingsBuilt = 0;

    this.seabed(s);
    if (this.reef instanceof NZReefScene) this.volcanicArch(s);
    // The hand-placed cast in the fish's box.
    for (let i = 0; i < this.reef.rockFractions.length; i++) {
      const x = this.reef.rockFractions[i] * this.reef.worldWidth;
      const z = this.reef.hashFraction(i * 3.1 + 0.5) * this.reef.WORLD_DEPTH;
      const size = (70 + 50 * sin(i * 2.7 + 1)) * this.view.BOULDER_SCALE;
      this.nextThing(s, w);
      this.boulder(s, x, this.view.groundAt(x, z) + size * 0.15, z, size, i * 1.7, this.reef.rockColour, 0, 1);
    }
    for (const r of this.reef.critters) {
      this.nextThing(s, w);
      this.critter(
        s,
        w,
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
    for (const p of this.reef.plants) {
      const x = p.xFraction * this.reef.worldWidth;
      const z = p.depth * this.reef.WORLD_DEPTH;
      const size = p.height * this.view.KELP_SCALE_3D;
      this.nextThing(s, w);
      if (p.isStrap)
        this.strapKelp(
          w,
          x,
          this.view.groundAt(x, z) + 6,
          z,
          size * this.reef.STRAP_KELP_HEIGHT_SHARE,
          p.phaseOffset,
          this.reef.kelpStalk,
          this.reef.kelpLeaf,
        );
      else this.kelp(w, x, this.view.groundAt(x, z) + 8, z, size, p.phaseOffset, this.reef.kelpStalk, this.reef.kelpLeaf);
    }
    // Everything ReefGenerator grew.
    for (const p of this.view.props) {
      const ground = this.view.groundAt(p.x, p.z);
      this.nextThing(s, w);
      switch (p.kind) {
        case PROP_KELP:
          this.kelp(w, p.x, ground + 8, p.z, p.size, p.seed, p.colourA, p.colourB);
          break;
        case PROP_STRAP:
          this.strapKelp(w, p.x, ground + 4, p.z, p.size, p.seed, p.colourA, p.colourB);
          break;
        case PROP_BOULDER:
          this.boulder(s, p.x, ground + p.size * 0.15, p.z, p.size, p.seed, p.colourA, p.yaw, p.stretch);
          break;
        case PROP_FAN:
          this.seaFan(w, p.x, ground + 4, p.z, p.size, p.seed, p.yaw, p.colourA);
          break;
        case PROP_SPONGE:
          this.sponge(s, p.x, ground + 4, p.z, p.size, p.seed, p.colourA);
          break;
        case PROP_CRITTER:
          this.critter(s, w, p.critterKind, p.x, p.z, p.size, p.seed, p.colourA, p.colourB, p.colourC);
          break;
      }
    }
    this.still = s.finish();
    this.sway = w.finish();

    for (const g of this.reef.groups) this.fishShapes.set(g, this.fish(pg, g.look, g.size));
    this.lureShape = this.fish(pg, this.reef.lureLook, this.reef.LURE_SIZE);
    println('[ReefMeshes] built ' + s.corners + ' still + ' + w.corners + ' swaying corners in ' + (millis() - started) + ' ms');
  }

  // ---- the seabed ------------------------------------------------------------------------

  seabed(b: MeshBuilder): void {
    let previous: MeshVertex[] = null;
    for (let r = 0; r <= this.view.FLOOR_ROWS; r++) {
      const row: MeshVertex[] = new Array<MeshVertex>(this.view.FLOOR_COLUMNS + 1).fill(null);
      for (let c = 0; c <= this.view.FLOOR_COLUMNS; c++) {
        const x = this.view.floorXAt(c);
        const z = this.view.floorZAt(r);
        const sand = 0.5 + 0.5 * sin(x * this.view.SAND_PATCH_SCALE + 1.7) * sin(z * this.view.SAND_PATCH_SCALE * 1.3 + 0.4);
        row[c] = new MeshVertex(
          x,
          this.view.floorY[c][r],
          z,
          this.view.floorNX[c][r],
          this.view.floorNY[c][r],
          this.view.floorNZ[c][r],
          app.g.lerpColor(this.reef.floorColour, this.reef.rockColour, sand),
        );
      }
      if (previous != null) b.band(previous, row);
      previous = row;
    }
  }

  // ---- rocks and sponges -----------------------------------------------------------------

  // A continuous, eroded basalt span behind the open swimming lane.
  volcanicArch(b: MeshBuilder): void {
    // Buttresses tie the opening into the surrounding reef.
    for (let side = -1; side <= 1; side += 2) {
      for (let k = 0; k < 7; k++) {
        const x = this.reef.worldWidth * 0.5 + side * (940 + k * 143);
        const z = -235 + 190 * sin(k * 2.1 + side);
        const size = 540 + 210 * cos(1.6 * k + side);
        this.boulder(b, x, this.view.groundAt(x, z) + 85, z, size, k + side, this.reef.rockColour, k, 0.85);
      }
    }
    let prev: MeshVertex[] = null;
    for (let i = 0; i <= 48; i++) {
      const a = (PI * i) / 48;
      const ring: MeshVertex[] = new Array<MeshVertex>(25).fill(null);
      for (let j = 0; j <= 24; j++) {
        const v = (TWO_PI * j) / 24;
        const crust = sin(17 * a + 3 * v) * cos(7 * v - 9 * a);
        const r = 175 + 165 * sq(cos(a)) + 32 * sin(11 * a + v) + 34 * crust;
        const nx = cos(a) * cos(v);
        const ny = -sin(a) * cos(v);
        const x = this.reef.worldWidth * 0.5 + 685 * cos(a) + nx * r;
        const y = 1100 - 940 * sin(a) + ny * r;
        const z = -160 + 90 * sin(4 * a) + r * sin(v);
        const tintRock = app.g.lerpColor(0xff201d32 | 0, 0xff9e4452 | 0, constrain(crust + 0.25, 0, 1));
        ring[j] = new MeshVertex(x, y, z, nx, ny, sin(v), tintRock);
      }
      if (prev != null) b.band(prev, ring);
      prev = ring;
    }
  }

  // A squashed lumpy ball (same formula as MathSprites.boulder), turned by yaw and
  // stretched along its own length.
  boulder(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, colour: number, yaw: number, stretch: number): void {
    const cosYaw = cos(yaw);
    const sinYaw = sin(yaw);
    let previous: MeshVertex[] = null;
    for (let r = 0; r <= this.BOULDER_RINGS; r++) {
      const ring: MeshVertex[] = new Array<MeshVertex>(this.BOULDER_SEGMENTS + 1).fill(null);
      for (let s = 0; s <= this.BOULDER_SEGMENTS; s++) {
        const lat = (HALF_PI * r) / this.BOULDER_RINGS;
        const lon = (TWO_PI * s) / this.BOULDER_SEGMENTS;
        const bump = 1.0 + 0.18 * sin(lon * 3 + seed) * cos(lat * 2) + 0.1 * sin(lon * 5 + seed * 2.3);
        const nx = cos(lat) * cos(lon);
        const ny = -sin(lat);
        const nz = cos(lat) * sin(lon);
        const lx = nx * size * bump * stretch;
        const ly = ny * size * 0.6 * bump;
        const lz = nz * size * 0.8 * bump;
        const snx = nx / stretch; // stretching flattens the slope along x
        ring[s] = new MeshVertex(
          x + lx * cosYaw + lz * sinYaw,
          y + ly,
          z - lx * sinYaw + lz * cosYaw,
          snx * cosYaw + nz * sinYaw,
          ny,
          -snx * sinYaw + nz * cosYaw,
          colour,
        );
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
  }

  sponge(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, colour: number): void {
    const tubes = 3 + int(this.sp.fanHash(seed) * 3);
    for (let t = 0; t < tubes; t++) {
      const ox = x + size * 0.35 * (this.sp.fanHash(seed + t * 1.7) - 0.5);
      const oz = z + size * 0.35 * (this.sp.fanHash(seed + t * 2.3) - 0.5);
      const tall = size * (0.5 + 0.5 * this.sp.fanHash(seed + t * 3.1));
      const r = size * (0.08 + 0.05 * this.sp.fanHash(seed + t * 4.7));
      const bottom: MeshVertex[] = new Array<MeshVertex>(this.SPONGE_SIDES + 1).fill(null);
      const top: MeshVertex[] = new Array<MeshVertex>(this.SPONGE_SIDES + 1).fill(null);
      const lid: MeshVertex[] = new Array<MeshVertex>(this.SPONGE_SIDES).fill(null);
      for (let s = 0; s <= this.SPONGE_SIDES; s++) {
        const a = (TWO_PI * s) / this.SPONGE_SIDES;
        const cx = cos(a);
        const cz = sin(a);
        bottom[s] = new MeshVertex(ox + cx * r, y, oz + cz * r, cx, 0, cz, app.g.lerpColor(colour, 0xff000000 | 0, 0.15));
        top[s] = new MeshVertex(ox + cx * r * 1.15, y - tall, oz + cz * r * 1.15, cx, -0.3, cz, colour);
        if (s < this.SPONGE_SIDES) lid[s] = new MeshVertex(ox + cx * r, y - tall - 0.5, oz + cz * r, 0, -1, 0, 0xff140c08 | 0);
      }
      b.band(bottom, top);
      b.fan(new MeshVertex(ox, y - tall - 0.5, oz, 0, -1, 0, 0xff140c08 | 0), lid, true); // the dark opening
    }
  }

  // ---- seabed animals ----------------------------------------------------------------------

  critter(
    still: MeshBuilder,
    sway: MeshBuilder,
    kind: number,
    x: number,
    z: number,
    size: number,
    seed: number,
    a: number,
    b: number,
    c: number,
  ): void {
    const ground = this.view.groundAt(x, z);
    if (this.specimen != null && this.specimen.faces != null && kind === (this.specimen.plume ? CRITTER_ANEMONE : CRITTER_URCHIN)) {
      // A patch of plumose anemones grows in the shelter of its neighbours.
      if (this.specimen.plume && size >= 90) {
        for (let n = 0; n < 2; n++) {
          const dx = x + size * 0.48 * cos(seed + n * 2.5);
          const dz = z + size * 0.48 * sin(seed + n * 2.5);
          this.specimen.place(sway, dx, this.view.groundAt(dx, dz) + 2, dz, size * (0.52 + 0.18 * n), seed + n + 1);
        }
      }
      this.specimen.place(this.specimen.plume ? sway : still, x, ground + size * 0.035, z, size, seed);
      return;
    }
    if (kind === CRITTER_STAR) this.starfish(still, x, ground - 2, z, size, seed, a, b);
    else if (kind === CRITTER_URCHIN) this.urchin(still, x, ground - size * 0.12, z, size, seed, a, b);
    else if (kind === CRITTER_ANEMONE) this.anemone(still, sway, x, ground, z, size, seed, a, b, c);
    else this.shell(still, x, ground - 1.5, z, size, seed, a, b);
  }

  // The rose-curve star from MathSprites, lying flat with its middle raised.
  // On the beat its arm tips lift (push along their upward normals).
  starfish(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, bodyColour: number, tipColour: number): void {
    const floorRadius = 0.4;
    const sharpness = 2.5;
    const arms = 5;
    const edge: MeshVertex[] = new Array<MeshVertex>(this.STAR_POINTS).fill(null);
    for (let i = 0; i < this.STAR_POINTS; i++) {
      const angle = (TWO_PI * i) / this.STAR_POINTS;
      const armShare = pow(abs(cos((arms * (angle + seed)) / 2)), sharpness);
      const r = 0.5 * size * (floorRadius + (1 - floorRadius) * armShare);
      const cx = cos(angle);
      const cz = sin(angle);
      edge[i] = new MeshVertex(
        x + r * cx,
        y,
        z + r * cz,
        cx * 0.5,
        -1,
        cz * 0.5,
        app.g.lerpColor(bodyColour, tipColour, 0.35 * armShare),
      ).moves(0, 0, 0, size * this.STAR_ARM_LIFT * armShare);
    }
    b.fan(new MeshVertex(x, y - size * 0.08, z, 0, -1, 0, bodyColour), edge, true);
  }

  // A ball with spines all over its top. Spine directions are spread evenly by
  // the "golden angle" (each one turned 137.5 degrees from the last), the same
  // trick sunflowers use to pack seeds. Spine tips push out on the beat (bristle).
  urchin(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, bodyColour: number, spineColour: number): void {
    const bodyRadius = size * 0.21;
    const cy = y - bodyRadius * 0.6;
    let previous: MeshVertex[] = null;
    for (let r = 0; r <= this.URCHIN_RINGS; r++) {
      const ring: MeshVertex[] = new Array<MeshVertex>(this.URCHIN_SEGMENTS + 1).fill(null);
      for (let s = 0; s <= this.URCHIN_SEGMENTS; s++) {
        const lat = -HALF_PI + (PI * 0.75 * r) / this.URCHIN_RINGS; // from the top down past the middle
        const lon = (TWO_PI * s) / this.URCHIN_SEGMENTS;
        const nx = cos(lat) * cos(lon);
        const ny = sin(lat);
        const nz = cos(lat) * sin(lon);
        ring[s] = new MeshVertex(x + nx * bodyRadius, cy + ny * bodyRadius, z + nz * bodyRadius, nx, ny, nz, bodyColour);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
    const goldenAngle = PI * (3 - sqrt(5));
    for (let i = 0; i < this.URCHIN_SPINES; i++) {
      const upShare = 1.0 - (0.85 * i) / this.URCHIN_SPINES; // 1 = straight up, toward 0.15 = nearly sideways
      const lat = asin(upShare);
      const lon = i * goldenAngle + seed;
      const dx = cos(lat) * cos(lon);
      const dy = -sin(lat);
      const dz = cos(lat) * sin(lon);
      const length = size * (0.42 + 0.12 * sin(i * 2.3 + seed));
      this.spine(
        b,
        x + dx * bodyRadius,
        cy + dy * bodyRadius,
        z + dz * bodyRadius,
        dx,
        dy,
        dz,
        length,
        size * 0.028,
        spineColour,
        size * this.SPINE_BRISTLE,
      );
    }
  }

  // A thin three-sided cone. Its normals point along the spine, so the beat
  // push makes the tip reach further out.
  spine(
    b: MeshBuilder,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    length: number,
    baseRadius: number,
    colour: number,
    push: number,
  ): void {
    // Two directions across the spine.
    let ax = -dz;
    const ay = 0;
    let az = dx;
    let alen = sqrt(ax * ax + az * az);
    if (alen < 0.01) {
      ax = 1;
      az = 0;
      alen = 1;
    }
    ax /= alen;
    az /= alen;
    const bx = dy * az - dz * ay;
    const by = dz * ax - dx * az;
    const bz = dx * ay - dy * ax;
    const tip = new MeshVertex(x + dx * length, y + dy * length, z + dz * length, dx, dy, dz, colour).moves(0, 0, 0, push);
    const base: MeshVertex[] = new Array<MeshVertex>(3).fill(null);
    for (let k = 0; k < 3; k++) {
      const a = (TWO_PI * k) / 3;
      const ox = (cos(a) * ax + sin(a) * bx) * baseRadius;
      const oy = (cos(a) * ay + sin(a) * by) * baseRadius;
      const oz = (cos(a) * az + sin(a) * bz) * baseRadius;
      base[k] = new MeshVertex(x + ox, y + oy, z + oz, dx, dy, dz, app.g.lerpColor(colour, 0xff000000 | 0, 0.3));
    }
    for (let k = 0; k < 3; k++) b.triangle(base[k], base[(k + 1) % 3], tip);
  }

  // A stump with a crown of tentacles. The stump never moves (still mesh);
  // the tentacles sway gently and open outward on the beat (sway mesh).
  anemone(
    still: MeshBuilder,
    sway: MeshBuilder,
    x: number,
    y: number,
    z: number,
    size: number,
    seed: number,
    stumpColour: number,
    tentacleColour: number,
    tipColour: number,
  ): void {
    const stumpHeight = size * 0.45;
    const stumpRadius = size * 0.12;
    const bottom: MeshVertex[] = new Array<MeshVertex>(this.SPONGE_SIDES + 1).fill(null);
    const top: MeshVertex[] = new Array<MeshVertex>(this.SPONGE_SIDES + 1).fill(null);
    for (let s = 0; s <= this.SPONGE_SIDES; s++) {
      const a = (TWO_PI * s) / this.SPONGE_SIDES;
      bottom[s] = new MeshVertex(x + cos(a) * stumpRadius * 1.2, y, z + sin(a) * stumpRadius * 1.2, cos(a), 0, sin(a), stumpColour);
      top[s] = new MeshVertex(x + cos(a) * stumpRadius, y - stumpHeight, z + sin(a) * stumpRadius, cos(a), -0.2, sin(a), stumpColour);
    }
    still.band(bottom, top);
    const crownY = y - stumpHeight;
    const tentacleLength = size * 0.42;
    for (let t = 0; t < this.ANEMONE_TENTACLES; t++) {
      const around = (TWO_PI * t) / this.ANEMONE_TENTACLES + seed;
      const outX = cos(around);
      const outZ = sin(around);
      const lean = 0.5 + 0.3 * sin(t * 2.1 + seed); // 0 = straight up, 1 = flat outward
      let dirX = outX * lean;
      let dirY = -(1 - lean * 0.6);
      let dirZ = outZ * lean;
      const dlen = sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ);
      dirX /= dlen;
      dirY /= dlen;
      dirZ /= dlen;
      const sx = x + outX * stumpRadius * 0.8;
      const sz = z + outZ * stumpRadius * 0.8;
      // A thin strip facing sideways, each corner pushing outward on the beat.
      const sideX = -outZ;
      const sideZ = outX;
      const left: MeshVertex[] = new Array<MeshVertex>(this.TENTACLE_SEGMENTS + 1).fill(null);
      const right: MeshVertex[] = new Array<MeshVertex>(this.TENTACLE_SEGMENTS + 1).fill(null);
      for (let i = 0; i <= this.TENTACLE_SEGMENTS; i++) {
        const along = i / this.TENTACLE_SEGMENTS;
        const px = sx + dirX * tentacleLength * along;
        const py = crownY + dirY * tentacleLength * along;
        const pz = sz + dirZ * tentacleLength * along;
        const half = size * 0.022 * (1 - 0.7 * along);
        const c = along > 0.85 ? tipColour : tentacleColour;
        const bend = pow(along, 1.3) * 0.25;
        const wave = seed + t * 0.9 + along * 3;
        const push = size * this.TENTACLE_OPEN * along;
        left[i] = new MeshVertex(px - sideX * half, py, pz - sideZ * half, outX, -0.3, outZ, c).moves(bend, wave, size, push);
        right[i] = new MeshVertex(px + sideX * half, py, pz + sideZ * half, outX, -0.3, outZ, c).moves(bend, wave, size, push);
      }
      sway.band(left, right);
    }
  }

  // The log-spiral shell from MathSprites, lying flat on the sand.
  shell(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, shellColour: number, stripeColour: number): void {
    const tightness = 0.18;
    const turns = 2.4;
    const endAngle = TWO_PI * turns;
    const scaleToSize = (size * 0.5) / exp(tightness * endAngle);
    const oneTurnSmaller = exp(-tightness * TWO_PI);
    const outer: MeshVertex[] = new Array<MeshVertex>(this.SHELL_POINTS + 1).fill(null);
    const inner: MeshVertex[] = new Array<MeshVertex>(this.SHELL_POINTS + 1).fill(null);
    for (let i = 0; i <= this.SHELL_POINTS; i++) {
      const angle = (endAngle * i) / this.SHELL_POINTS;
      const ro = scaleToSize * exp(tightness * angle);
      const ri = ro * oneTurnSmaller;
      const turn = angle + seed;
      const c = app.g.lerpColor(stripeColour, shellColour, i / this.SHELL_POINTS);
      const dome = (size * 0.06 * i) / this.SHELL_POINTS;
      outer[i] = new MeshVertex(x + ro * cos(turn), y - dome, z + ro * sin(turn), 0, -1, 0, c);
      inner[i] = new MeshVertex(x + ri * cos(turn), y - dome * 1.3, z + ri * sin(turn), 0, -1, 0, c);
    }
    b.band(outer, inner);
  }

  // ---- plants ---------------------------------------------------------------------------------

  // Giant kelp in real 3D: a round stalk with blades growing out all round it,
  // each turned 137.5 degrees from the last (the golden angle again), and a
  // crown of blades at the top.
  kelp(b: MeshBuilder, x: number, y: number, z: number, height: number, seed: number, stalkColour: number, leafColour: number): void {
    if (this.reef instanceof NZReefScene) {
      // Low, spreading kelp leaves the channel and arch open.
      this.strapKelp(b, x, y, z, height * 0.46, seed, stalkColour, leafColour);
      return;
    }
    // Leave a window through the canopy over the central channel.
    if (abs(x - this.reef.worldWidth * 0.5) < 300 && z > this.reef.WORLD_DEPTH * 0.35) {
      this.strapKelp(b, x, y, z, height * 0.21, seed, stalkColour, leafColour);
      return;
    }
    height = min(y - 95 - 34 * sin(seed), height * 1.46);
    const bottomRadius = max(3, height * 0.0175);
    const topRadius = max(2, height * 0.0075);
    let previous: MeshVertex[] = null;
    for (let i = 0; i <= this.STALK_SEGMENTS; i++) {
      const up = i / this.STALK_SEGMENTS;
      const cx = x + height * 0.03 * sin(up * 2 + seed);
      const cy = y - up * height;
      const r = i === this.STALK_SEGMENTS ? height * 0.019 : lerp(bottomRadius, topRadius, up) * 0.72;
      const ring: MeshVertex[] = new Array<MeshVertex>(this.STALK_SIDES + 1).fill(null);
      for (let s = 0; s <= this.STALK_SIDES; s++) {
        const a = (TWO_PI * s) / this.STALK_SIDES;
        ring[s] = new MeshVertex(
          cx + cos(a) * r,
          cy,
          z + sin(a) * r,
          cos(a),
          0,
          sin(a),
          app.g.lerpColor(app.g.lerpColor(stalkColour, 0xff000000 | 0, 0.3), stalkColour, up),
        ).moves(pow(up, 1.3), up * 3 + seed, height, 0);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
    // Bull kelp carries its blades at the surface on a single long stipe.
    const crownX = x + height * 0.03 * sin(2 + seed);
    for (let k = 0; k < 12; k++) {
      const yaw = seed + k * 2.4;
      this.blade(
        b,
        crownX,
        y - height,
        z,
        yaw,
        -0.29 - 0.25 * sin(k + seed),
        height * (0.32 + 0.09 * cos(k)),
        height * 0.065,
        seed + k,
        seed,
        app.g.lerpColor(stalkColour, leafColour, 0.58 + 0.31 * sin(k)),
        1,
        height,
      );
    }
  }

  // One leaf-shaped blade, pointing out at 'yaw' around the stalk and 'raise'
  // above level. Width follows MathSprites.blade:
  //     width(t) = maxWidth * sin(pi * t^0.65) * (1 + ruffle * sin(18 t + seed))
  // Its middle (midrib) sits a little above its edges, so it is curled and
  // catches the light differently on each half.
  // 'seed' shapes this blade's ruffles; 'plantSeed' is its plant's sway timing, so the
  // blade's root moves in step with the stalk it grows from and never drifts off it.
  blade(
    b: MeshBuilder,
    x0: number,
    y0: number,
    z0: number,
    yaw: number,
    raise: number,
    length: number,
    maxWidth: number,
    seed: number,
    plantSeed: number,
    colour: number,
    upOnPlant: number,
    plantHeight: number,
  ): void {
    const dirX = cos(yaw) * cos(raise);
    const dirY = -sin(raise);
    const dirZ = sin(yaw) * cos(raise);
    const sideX = -sin(yaw); // level, across the blade
    const sideZ = cos(yaw);
    // The blade's face direction: across x along.
    const faceX = sideZ * dirY;
    const faceY = sideX * dirZ - sideZ * dirX;
    const faceZ = -sideX * dirY;
    const edgeA: MeshVertex[] = new Array<MeshVertex>(this.BLADE_SEGMENTS + 1).fill(null);
    const mid: MeshVertex[] = new Array<MeshVertex>(this.BLADE_SEGMENTS + 1).fill(null);
    const edgeB: MeshVertex[] = new Array<MeshVertex>(this.BLADE_SEGMENTS + 1).fill(null);
    for (let k = 0; k <= this.BLADE_SEGMENTS; k++) {
      const t = k / this.BLADE_SEGMENTS;
      const ruffle = length * 0.07 * t * sin(t * 5 + seed);
      const px = x0 + dirX * length * t + faceX * ruffle;
      const py = y0 + dirY * length * t + faceY * ruffle;
      const pz = z0 + dirZ * length * t + faceZ * ruffle;
      const half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + this.sp.BLADE_RUFFLE * sin(t * 18 + seed));
      const lift = half * this.CURL_LIFT;
      const c = app.g.lerpColor(colour, 0xffffffff | 0, 0.08 * t);
      const bend = pow(upOnPlant, 1.3) + this.BLADE_TIP_EXTRA_BEND * t;
      const wave = upOnPlant * 3 + plantSeed + this.BLADE_WAVE_ALONG * t;
      edgeA[k] = new MeshVertex(px - sideX * half, py, pz - sideZ * half, faceX - sideX * 0.6, faceY, faceZ - sideZ * 0.6, c).moves(
        bend,
        wave,
        plantHeight,
        0,
      );
      mid[k] = new MeshVertex(px + faceX * lift, py + faceY * lift, pz + faceZ * lift, faceX, faceY, faceZ, c).moves(
        bend,
        wave,
        plantHeight,
        0,
      );
      edgeB[k] = new MeshVertex(px + sideX * half, py, pz + sideZ * half, faceX + sideX * 0.6, faceY, faceZ + sideZ * 0.6, c).moves(
        bend,
        wave,
        plantHeight,
        0,
      );
    }
    b.band(edgeA, mid);
    b.band(mid, edgeB);
  }

  // Low strap kelp: a clump of long wavy straps from one holdfast, fanning out.
  strapKelp(b: MeshBuilder, x: number, y: number, z: number, height: number, seed: number, baseColour: number, tipColour: number): void {
    const straps = this.sp.STRAP_COUNT;
    for (let s = 0; s < straps; s++) {
      const yaw = seed + (TWO_PI * s) / straps;
      const raise = HALF_PI - 0.25 - 0.2 * (s % 3);
      this.blade(
        b,
        x,
        y,
        z,
        yaw,
        raise,
        height * (0.75 + 0.05 * (s % 3)),
        height * 0.085,
        seed + s * 0.9,
        seed,
        app.g.lerpColor(baseColour, tipColour, 0.2 + 0.15 * (s % 3)),
        0.0,
        height,
      );
    }
  }

  // A sea fan: the branching tree from MathSprites.seaFan, built into one flat
  // sheet facing 'yaw'. Higher twigs sway more.
  seaFan(b: MeshBuilder, x: number, y: number, z: number, size: number, seed: number, yaw: number, colour: number): void {
    this.fanBranch(b, x, y, z, cos(yaw), sin(yaw), 0, 0, -HALF_PI, size * 0.34, size * 0.045, this.FAN_LEVELS, seed, seed, size, colour);
  }

  // 'seed' picks this twig's angles; 'fanSeed' is the whole fan's sway timing, shared by
  // every twig so each one moves with the branch it grows from and the joints stay joined.
  fanBranch(
    b: MeshBuilder,
    x: number,
    y: number,
    z: number,
    acrossX: number,
    acrossZ: number,
    px: number,
    py: number,
    angle: number,
    length: number,
    width: number,
    level: number,
    seed: number,
    fanSeed: number,
    size: number,
    colour: number,
  ): void {
    const endX = px + cos(angle) * length;
    const endY = py + sin(angle) * length;
    const sideX = -sin(angle) * width * 0.5;
    const sideY = cos(angle) * width * 0.5;
    const faceX = -acrossZ;
    const faceZ = acrossX;
    const corners: MeshVertex[] = new Array<MeshVertex>(4).fill(null);
    const flat: Float32Array[] = [
      Float32Array.of(px + sideX, py + sideY),
      Float32Array.of(px - sideX, py - sideY),
      Float32Array.of(endX - sideX * 0.7, endY - sideY * 0.7),
      Float32Array.of(endX + sideX * 0.7, endY + sideY * 0.7),
    ];
    for (let i = 0; i < 4; i++) {
      const upShare = constrain(-flat[i][1] / size, 0, 1);
      corners[i] = new MeshVertex(x + acrossX * flat[i][0], y + flat[i][1], z + acrossZ * flat[i][0], faceX, 0, faceZ, colour).moves(
        pow(upShare, 1.3),
        fanSeed * 0.3 + upShare * 2,
        size,
        0,
      );
    }
    b.quad(corners[0], corners[1], corners[2], corners[3]);
    if (level <= 1) return;
    const spreadLeft = 0.3 + 0.3 * this.sp.fanHash(seed + level * 3.1 + px * 0.01);
    const spreadRight = 0.3 + 0.3 * this.sp.fanHash(seed + level * 7.7 + py * 0.01);
    this.fanBranch(
      b,
      x,
      y,
      z,
      acrossX,
      acrossZ,
      endX,
      endY,
      angle - spreadLeft,
      length * 0.74,
      width * 0.68,
      level - 1,
      seed + 1.3,
      fanSeed,
      size,
      colour,
    );
    this.fanBranch(
      b,
      x,
      y,
      z,
      acrossX,
      acrossZ,
      endX,
      endY,
      angle + spreadRight,
      length * 0.74,
      width * 0.68,
      level - 1,
      seed + 2.9,
      fanSeed,
      size,
      colour,
    );
  }

  // ---- fish -----------------------------------------------------------------------------------

  // The body, fins and eyes of MathSprites.fish3D, built still and straight.
  // Same local axes: x along the body (nose at -x), y down, z out of the side.
  fish(pg: PGraphics, look: FishLook, size: number): PShape {
    const b = new MeshBuilder(pg);
    let previous: MeshVertex[] = null;
    const flukes = look === this.reef.orcaLook || look === this.reef.dolphinLook;
    const step = 1.0 / this.sp.BODY_POINTS;
    for (let i = 0; i <= this.sp.BODY_POINTS; i++) {
      const u = i * step;
      const x = size * (u - 0.5);
      const up = this.sp.fishTop(look, size, u);
      const down = this.sp.fishBottom(look, size, u);
      const halfWidth = (up + down) * 0.5 * look.bodyWidth;
      const uAhead = min(1, u + step);
      const uBehind = max(0, u - step);
      const thickAhead = this.sp.fishTop(look, size, uAhead) + this.sp.fishBottom(look, size, uAhead);
      const thickBehind = this.sp.fishTop(look, size, uBehind) + this.sp.fishBottom(look, size, uBehind);
      const slope = (0.5 * (thickAhead - thickBehind)) / (size * (uAhead - uBehind) + 0.0001);
      let stripeDark = 0;
      for (let s = 1; s <= look.stripes; s++) {
        const stripeU = this.sp.STRIPE_FIRST + (this.sp.STRIPE_SPAN * s) / (look.stripes + 1.0);
        const d = (u - stripeU) / this.sp.STRIPE_SPREAD_3D;
        stripeDark = max(stripeDark, exp(-d * d));
      }
      const ring: MeshVertex[] = new Array<MeshVertex>(this.FISH_RING + 1).fill(null);
      for (let k = 0; k <= this.FISH_RING; k++) {
        const a = (TWO_PI * k) / this.FISH_RING;
        const v = sin(a);
        const across = cos(a);
        const radiusY = v < 0 ? up : down;
        let countershade = constrain((v - this.sp.COUNTERSHADE_FROM) / (this.sp.COUNTERSHADE_TO - this.sp.COUNTERSHADE_FROM), 0, 1);
        countershade = countershade * countershade * (3 - 2 * countershade);
        let c = app.g.lerpColor(
          app.g.lerpColor(look.body, look.belly, countershade),
          0xff000000 | 0,
          this.sp.STRIPE_DARKEN_3D * stripeDark,
        );
        // Markings run around both flanks, so they survive turns and rolls.
        if (look === this.reef.orcaLook) {
          if (sq((u - 0.24) / 0.096) + sq((v + 0.32) / 0.34) < 1) c = 0xfff5fbff | 0;
          if (sq((u - 0.64) / 0.11) + sq((v + 0.82) / 0.29) < 1) c = 0xff8794a1 | 0;
        } else if (look === this.reef.dolphinLook && (u < 0.14 || u > 0.82 || (u < 0.32 && abs(v) < 0.22))) {
          c = 0xff182532 | 0;
        } else if (look === this.reef.copperLook && u > 0.33 && abs(v) < 0.1) {
          c = 0xffffe3a6 | 0;
        }
        ring[k] = new MeshVertex(x, v * radiusY, across * halfWidth, -slope, v / max(radiusY, 0.5), across / max(halfWidth, 0.5), c);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }

    // Tail: upright, rooted inside the body.
    const rootX = size * (this.sp.TAIL_ROOT_U - 0.5);
    const rootUp = this.sp.fishTop(look, size, this.sp.TAIL_ROOT_U) * this.sp.TAIL_ROOT_THICKNESS;
    const rootDown = this.sp.fishBottom(look, size, this.sp.TAIL_ROOT_U) * this.sp.TAIL_ROOT_THICKNESS;
    const tipX = size * (0.5 + look.tailLength);
    const spread = size * look.tailSpread;
    const rootTop = new MeshVertex(rootX, -rootUp, 0, 0, 0, 1, look.fin).moves(this.FISH_PART_FIN, 0, 0, 0);
    const rootBottom = new MeshVertex(rootX, rootDown, 0, 0, 0, 1, look.fin).moves(this.FISH_PART_FIN, 0, 0, 0);
    const notch = new MeshVertex(size * (0.5 + look.tailLength * this.sp.TAIL_NOTCH), 0, 0, 0, 0, 1, look.fin).moves(
      this.FISH_PART_FIN,
      0,
      0,
      0,
    );
    const upperTip = new MeshVertex(tipX, -spread, 0, 0, 0, 1, app.g.lerpColor(look.fin, 0xffffffff | 0, 0.1)).moves(
      this.FISH_PART_FIN,
      0,
      0,
      0,
    );
    const lowerTip = new MeshVertex(tipX, spread, 0, 0, 0, 1, app.g.lerpColor(look.fin, 0xffffffff | 0, 0.1)).moves(
      this.FISH_PART_FIN,
      0,
      0,
      0,
    );
    if (flukes) {
      // Cetaceans carry their flukes horizontally across the body.
      for (const corner of [rootTop, rootBottom, upperTip, lowerTip, notch]) {
        corner.z = corner.y;
        corner.y = 0;
        corner.ny = -1;
        corner.nz = 0;
      }
    }
    b.triangle(rootTop, upperTip, notch);
    b.triangle(rootTop, notch, rootBottom);
    b.triangle(rootBottom, notch, lowerTip);

    // Back fin: base along the back, sunk inside, swept tip.
    const tipU = lerp(this.sp.BACK_FIN_START, this.sp.BACK_FIN_END, this.sp.BACK_FIN_TIP);
    const finTip = new MeshVertex(
      size * (tipU - 0.5),
      -this.sp.fishTop(look, size, tipU) - size * look.bellyDepth * look.finHeight,
      0,
      0,
      0,
      1,
      app.g.lerpColor(look.fin, 0xffffffff | 0, 0.1),
    ).moves(this.FISH_PART_FIN, 0, 0, 0);
    const base: MeshVertex[] = new Array<MeshVertex>(this.sp.BACK_FIN_BASE_POINTS).fill(null);
    for (let i = 0; i < base.length; i++) {
      const u = lerp(this.sp.BACK_FIN_START, this.sp.BACK_FIN_END, i / (base.length - 1));
      base[i] = new MeshVertex(
        size * (u - 0.5),
        -this.sp.fishTop(look, size, u) * (1.0 - this.sp.FIN_ROOT_SINK),
        0,
        0,
        0,
        1,
        look.fin,
      ).moves(this.FISH_PART_FIN, 0, 0, 0);
    }
    b.fan(finTip, base, false);

    // Side fins, one each side, swept back and out.
    const sideX = size * (this.sp.SIDE_FIN_U - 0.5);
    const sideY = this.sp.fishBottom(look, size, this.sp.SIDE_FIN_U) * 0.15;
    const sideHalfWidth =
      (this.sp.fishTop(look, size, this.sp.SIDE_FIN_U) + this.sp.fishBottom(look, size, this.sp.SIDE_FIN_U)) * 0.5 * look.bodyWidth;
    const length = size * this.sp.SIDE_FIN_LENGTH;
    const width = size * this.sp.SIDE_FIN_WIDTH;
    for (let side = -1; side <= 1; side += 2) {
      const baseZ = side * sideHalfWidth * 0.8;
      const root = new MeshVertex(sideX, sideY, baseZ, 0, 1, 0, look.fin).moves(this.FISH_PART_FIN, 0, 0, 0);
      const m1 = new MeshVertex(sideX + length * 0.5, sideY + width, baseZ + side * length * 0.25, 0, 1, 0, look.fin).moves(
        this.FISH_PART_FIN,
        0,
        0,
        0,
      );
      const tip = new MeshVertex(sideX + length, sideY + length * 0.3, baseZ + side * length * 0.5, 0, 1, 0, look.fin).moves(
        this.FISH_PART_FIN,
        0,
        0,
        0,
      );
      const m2 = new MeshVertex(sideX + length * 0.6, sideY - width * 0.4, baseZ + side * length * 0.3, 0, 1, 0, look.fin).moves(
        this.FISH_PART_FIN,
        0,
        0,
        0,
      );
      b.quad(root, m1, tip, m2);
    }

    // Eyes: a white disc and a dark pupil on each side.
    const eyeU = 0.1;
    const eyeX = size * (eyeU - 0.5);
    const eyeY = -size * look.bellyDepth * 0.15;
    const eyeHalfWidth = (this.sp.fishTop(look, size, eyeU) + this.sp.fishBottom(look, size, eyeU)) * 0.5 * look.bodyWidth;
    for (let side = -1; side <= 1; side += 2) {
      const z = side * (eyeHalfWidth + size * 0.004);
      this.eyeDisc(b, eyeX, eyeY, z, size * 0.035, side, 0xffffffff | 0);
      this.eyeDisc(b, eyeX - size * 0.008, eyeY, z + side * size * 0.003, size * 0.018, side, 0xff0a0a0a | 0);
    }
    return b.finish();
  }

  eyeDisc(b: MeshBuilder, x: number, y: number, z: number, radius: number, side: number, colour: number): void {
    const points = 10;
    const edge: MeshVertex[] = new Array<MeshVertex>(points).fill(null);
    for (let k = 0; k < points; k++) {
      const a = (TWO_PI * k) / points;
      edge[k] = new MeshVertex(x + radius * cos(a), y + radius * sin(a), z, 0, 0, side, colour).moves(this.FISH_PART_EYE, 0, 0, 0);
    }
    b.fan(new MeshVertex(x, y, z, 0, 0, side, colour).moves(this.FISH_PART_EYE, 0, 0, 0), edge, true);
  }
}
