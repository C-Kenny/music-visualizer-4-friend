import { app } from '../core/app';
import { newTick } from '../core/frame-clock';
import { InstrumentLane } from '../core/instrument-lanes';
import {
  PGraphics,
  PI,
  PShape,
  TRIANGLES,
  TWO_PI,
  abs,
  constrain,
  cos,
  exp,
  fileExists,
  int,
  lerp,
  loadStrings,
  max,
  sin,
  split,
  splitTokens,
  sqrt,
} from '../processing/index';

// GhostBandRig - the geometry and motion helpers behind GhostBandScene.
//
// Everything on the stage becomes ONE PShape, built once at warm-up. Each
// vertex carries a few extra numbers (which part it belongs to, the part's
// pivot, how much a drum skin bulges there), so the vertex shader can swing,
// tilt and push the moving parts from a handful of uniforms. The CPU never
// touches a vertex after warm-up: per frame it only sends ~40 numbers.
//
// Meshes come from Blender (data/ghostband/meshes/ghostband.json, see
// documentation in GhostBandScene.pde). Any part whose file is missing is
// drawn as a simple placeholder with the same pivot, so the scene works
// before, during and after the Blender work.

// Part numbers. They index the uniform arrays in data/ghostband/shaders/stage.vert.
export const GHOST_PART_STATIC = 0;
export const GHOST_PART_KICK_SKIN = 1;
export const GHOST_PART_BEATER = 2;
export const GHOST_PART_SNARE_SKIN = 3;
export const GHOST_PART_HIHAT = 4;
export const GHOST_PART_CYMBAL = 5;
export const GHOST_PART_CONE = 6;
export const GHOST_PART_MIC_HEAD = 7;
export const GHOST_PART_FLOOR = 8;
export const GHOST_PART_NEON = 9;
export const GHOST_PART_COUNT = 10; // must match PARTS in stage.vert

// Neon colour groups: which instrument's colour a vertex's rim light takes.
export const GHOST_GROUP_KIT = 0;
export const GHOST_GROUP_SPEAKERS = 1;
export const GHOST_GROUP_MIC = 2;
export const GHOST_GROUP_STAGE = 3;
export const GHOST_GROUP_COUNT = 4; // must match GROUPS in stage.vert

// One moving (or still) part of the band: where it turns and which way it is pushed.
export class GhostPart {
  index = 0;
  manifestName!: string;
  pivotX = 0;
  pivotY = 0;
  pivotZ = 0;
  axisX = 0; // swing axis (unit length)
  axisY = 1;
  axisZ = 0;
  pushX = 0; // direction a skin or cone moves (unit length)
  pushY = 0;
  pushZ = 0;
  bulgeRadius = 0; // 0 = moves rigidly, no bulge
  restAngle = 0; // swing angle when nothing plays (placeholder beater leans back)
  strikeSign = 1; // which way a hit swings it
  mostPush = -1; // limits from the manifest (metres, radians); -1 = the scene's own
  mostSwing = -1;
  turnX = 0; // manifest rest_rotation, baked into the vertices
  turnY = 1;
  turnZ = 0;
  turnRadians = 0;
  group = 0;

  constructor(index: number, manifestName: string, group: number) {
    this.index = index;
    this.manifestName = manifestName;
    this.group = group;
  }
  pivot(x: number, y: number, z: number): GhostPart {
    this.pivotX = x;
    this.pivotY = y;
    this.pivotZ = z;
    return this;
  }
  axis(x: number, y: number, z: number): GhostPart {
    const length = max(1e-6, sqrt(x * x + y * y + z * z));
    this.axisX = x / length;
    this.axisY = y / length;
    this.axisZ = z / length;
    return this;
  }
  push(x: number, y: number, z: number, radius: number): GhostPart {
    const length = max(1e-6, sqrt(x * x + y * y + z * z));
    this.pushX = x / length;
    this.pushY = y / length;
    this.pushZ = z / length;
    this.bulgeRadius = radius;
    return this;
  }
}

// Collects triangles with their rig data, then turns them into one PShape.
export class GhostMeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colours: number[] = [];
  readonly pivots: number[] = [];
  readonly rigs: number[] = []; // part, bulge weight, bulge slope, unused
  readonly looks: number[] = []; // colour group, glows by itself (0/1)

  part!: GhostPart;
  partPivotX = 0; // the pivot of THIS copy (speaker cones repeat)
  partPivotY = 0;
  partPivotZ = 0;
  group = 0;
  emissive = false;
  red = 0.5;
  green = 0.5;
  blue = 0.5;

  useWithPartPivotXPivotYPivotZ(part: GhostPart, pivotX: number, pivotY: number, pivotZ: number): void {
    this.part = part;
    this.partPivotX = pivotX;
    this.partPivotY = pivotY;
    this.partPivotZ = pivotZ;
    this.group = part.group;
    this.emissive = false;
  }
  use(part: GhostPart): void {
    this.useWithPartPivotXPivotYPivotZ(part, part.pivotX, part.pivotY, part.pivotZ);
  }
  colour(rgb: number): void {
    this.red = ((rgb >> 16) & 255) / 255.0;
    this.green = ((rgb >> 8) & 255) / 255.0;
    this.blue = (rgb & 255) / 255.0;
  }

  vertexCount(): number {
    return int(this.positions.length / 3);
  }

  // A corner of a triangle, in stage coordinates (metres, Y up).
  corner(x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    this.positions.push(x);
    this.positions.push(y);
    this.positions.push(z);
    this.normals.push(nx);
    this.normals.push(ny);
    this.normals.push(nz);
    this.colours.push(this.red);
    this.colours.push(this.green);
    this.colours.push(this.blue);
    this.pivots.push(this.partPivotX);
    this.pivots.push(this.partPivotY);
    this.pivots.push(this.partPivotZ);
    // How far a skin bulges here: 1 at the centre, 0 at the rim (a dome).
    let weight = 0;
    let slope = 0;
    if (this.part.bulgeRadius > 0) {
      const localX = x - this.partPivotX;
      const localY = y - this.partPivotY;
      const localZ = z - this.partPivotZ;
      const along = localX * this.part.pushX + localY * this.part.pushY + localZ * this.part.pushZ;
      const acrossX = localX - along * this.part.pushX;
      const acrossY = localY - along * this.part.pushY;
      const acrossZ = localZ - along * this.part.pushZ;
      const fromCentre = sqrt(acrossX * acrossX + acrossY * acrossY + acrossZ * acrossZ) / this.part.bulgeRadius;
      weight = max(0, 1 - fromCentre * fromCentre);
      slope = 2 / (this.part.bulgeRadius * this.part.bulgeRadius); // steepness of the dome, tilts the normals
    }
    this.rigs.push(this.part.index);
    this.rigs.push(weight);
    this.rigs.push(slope);
    this.rigs.push(0);
    this.looks.push(this.group);
    this.looks.push(this.emissive ? 1 : 0);
  }

  triangle(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): void {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz));
    nx /= length;
    ny /= length;
    nz /= length;
    this.corner(ax, ay, az, nx, ny, nz);
    this.corner(bx, by, bz, nx, ny, nz);
    this.corner(cx, cy, cz, nx, ny, nz);
  }

  build(pg: PGraphics): PShape {
    const mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    const count = this.vertexCount();
    for (let i = 0; i < count; i++) {
      const three = i * 3;
      const four = i * 4;
      const two = i * 2;
      mesh.fill(this.colours[three] * 255, this.colours[three + 1] * 255, this.colours[three + 2] * 255);
      mesh.attrib('pivot', this.pivots[three], this.pivots[three + 1], this.pivots[three + 2]);
      mesh.attrib('rig', this.rigs[four], this.rigs[four + 1], this.rigs[four + 2], this.rigs[four + 3]);
      mesh.attrib('look', this.looks[two], this.looks[two + 1]);
      mesh.normal(this.normals[three], this.normals[three + 1], this.normals[three + 2]);
      mesh.vertex(this.positions[three], this.positions[three + 1], this.positions[three + 2]);
    }
    mesh.endShape();
    return mesh;
  }

  // ── Simple solids for placeholders (smooth normals where it matters) ──────

  // Two unit vectors at right angles to axis, so circles can be drawn around it.
  basis(ax: number, ay: number, az: number): Float32Array {
    let upX = 0;
    let upY = 1;
    const upZ = 0;
    if (abs(ay) > 0.9) {
      upX = 1;
      upY = 0;
    }
    let ux = ay * upZ - az * upY;
    let uy = az * upX - ax * upZ;
    let uz = ax * upY - ay * upX;
    const ul = sqrt(ux * ux + uy * uy + uz * uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = ay * uz - az * uy;
    const vy = az * ux - ax * uz;
    const vz = ax * uy - ay * ux;
    return Float32Array.of(ux, uy, uz, vx, vy, vz);
  }

  // A tube from point a to point b (drum shells, stands, mic handle).
  tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number, sides: number, capped: boolean): void {
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    const length = sqrt(dx * dx + dy * dy + dz * dz);
    dx /= length;
    dy /= length;
    dz /= length;
    const b = this.basis(dx, dy, dz);
    for (let i = 0; i < sides; i++) {
      const a0 = (TWO_PI * i) / sides;
      const a1 = (TWO_PI * (i + 1)) / sides;
      const c0 = cos(a0);
      const s0 = sin(a0);
      const c1 = cos(a1);
      const s1 = sin(a1);
      const n0x = b[0] * c0 + b[3] * s0;
      const n0y = b[1] * c0 + b[4] * s0;
      const n0z = b[2] * c0 + b[5] * s0;
      const n1x = b[0] * c1 + b[3] * s1;
      const n1y = b[1] * c1 + b[4] * s1;
      const n1z = b[2] * c1 + b[5] * s1;
      this.corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, n0x, n0y, n0z);
      this.corner(bx + n0x * radius, by + n0y * radius, bz + n0z * radius, n0x, n0y, n0z);
      this.corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, n1x, n1y, n1z);
      this.corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, n0x, n0y, n0z);
      this.corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, n1x, n1y, n1z);
      this.corner(ax + n1x * radius, ay + n1y * radius, az + n1z * radius, n1x, n1y, n1z);
      if (capped) {
        this.corner(bx, by, bz, dx, dy, dz);
        this.corner(bx + n0x * radius, by + n0y * radius, bz + n0z * radius, dx, dy, dz);
        this.corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, dx, dy, dz);
        this.corner(ax, ay, az, -dx, -dy, -dz);
        this.corner(ax + n1x * radius, ay + n1y * radius, az + n1z * radius, -dx, -dy, -dz);
        this.corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, -dx, -dy, -dz);
      }
    }
  }

  // A flat disc split into rings, so the vertex shader has points to bulge.
  // depth > 0 makes a dish whose centre sits that far behind the rim (speaker cone).
  disc(
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    radius: number,
    depth: number,
    rings: number,
    sides: number,
  ): void {
    const b = this.basis(nx, ny, nz);
    for (let ring = 0; ring < rings; ring++) {
      const inner = ring / rings;
      const outer = (ring + 1) / rings;
      const innerBack = depth * (1 - inner);
      const outerBack = depth * (1 - outer);
      for (let i = 0; i < sides; i++) {
        const a0 = (TWO_PI * i) / sides;
        const a1 = (TWO_PI * (i + 1)) / sides;
        const c0 = cos(a0);
        const s0 = sin(a0);
        const c1 = cos(a1);
        const s1 = sin(a1);
        const r0 = inner * radius;
        const r1 = outer * radius;
        const p0x = cx + (b[0] * c0 + b[3] * s0) * r0 - nx * innerBack;
        const p0y = cy + (b[1] * c0 + b[4] * s0) * r0 - ny * innerBack;
        const p0z = cz + (b[2] * c0 + b[5] * s0) * r0 - nz * innerBack;
        const p1x = cx + (b[0] * c1 + b[3] * s1) * r0 - nx * innerBack;
        const p1y = cy + (b[1] * c1 + b[4] * s1) * r0 - ny * innerBack;
        const p1z = cz + (b[2] * c1 + b[5] * s1) * r0 - nz * innerBack;
        const p2x = cx + (b[0] * c0 + b[3] * s0) * r1 - nx * outerBack;
        const p2y = cy + (b[1] * c0 + b[4] * s0) * r1 - ny * outerBack;
        const p2z = cz + (b[2] * c0 + b[5] * s0) * r1 - nz * outerBack;
        const p3x = cx + (b[0] * c1 + b[3] * s1) * r1 - nx * outerBack;
        const p3y = cy + (b[1] * c1 + b[4] * s1) * r1 - ny * outerBack;
        const p3z = cz + (b[2] * c1 + b[5] * s1) * r1 - nz * outerBack;
        if (ring > 0) {
          this.corner(p0x, p0y, p0z, nx, ny, nz);
          this.corner(p2x, p2y, p2z, nx, ny, nz);
          this.corner(p3x, p3y, p3z, nx, ny, nz);
        }
        this.corner(p0x, p0y, p0z, nx, ny, nz);
        this.corner(p3x, p3y, p3z, nx, ny, nz);
        this.corner(p1x, p1y, p1z, nx, ny, nz);
      }
    }
  }

  // An axis-aligned box from its centre and full sizes.
  box(cx: number, cy: number, cz: number, width: number, height: number, depth: number): void {
    const x0 = cx - width / 2;
    const x1 = cx + width / 2;
    const y0 = cy - height / 2;
    const y1 = cy + height / 2;
    const z0 = cz - depth / 2;
    const z1 = cz + depth / 2;
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1); // front
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0); // back
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0); // top
    this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1); // bottom
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1); // right
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0); // left
  }
  quad(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
  ): void {
    this.triangle(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.triangle(ax, ay, az, cx, cy, cz, dx, dy, dz);
  }

  // A low-poly ball with smooth normals (mic head).
  ball(cx: number, cy: number, cz: number, radius: number, bands: number, sides: number): void {
    for (let band = 0; band < bands; band++) {
      const t0 = (PI * band) / bands;
      const t1 = (PI * (band + 1)) / bands;
      for (let i = 0; i < sides; i++) {
        const a0 = (TWO_PI * i) / sides;
        const a1 = (TWO_PI * (i + 1)) / sides;
        const p: Float32Array = Float32Array.of(
          sin(t0) * cos(a0),
          cos(t0),
          sin(t0) * sin(a0),
          sin(t1) * cos(a0),
          cos(t1),
          sin(t1) * sin(a0),
          sin(t1) * cos(a1),
          cos(t1),
          sin(t1) * sin(a1),
          sin(t0) * cos(a1),
          cos(t0),
          sin(t0) * sin(a1),
        );
        const order: Int32Array = Int32Array.of(0, 1, 2, 0, 2, 3);
        for (const k of order)
          this.corner(cx + p[k * 3] * radius, cy + p[k * 3 + 1] * radius, cz + p[k * 3 + 2] * radius, p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
      }
    }
  }

  // ── Blender OBJ (triangles; optional "v x y z r g b" vertex colours) ─────
  // Vertices in the file are relative to the part's pivot, so the same file
  // can be placed several times (speaker cones). Returns false if missing.
  // Same, first turning the file's vertices about the pivot (the part's
  // rest_rotation from the manifest), so the shader only adds the motion.
  appendObj(
    path: string,
    offsetX: number,
    offsetY: number,
    offsetZ: number,
    axisX: number = 0,
    axisY: number = 1,
    axisZ: number = 0,
    radians: number = 0,
  ): boolean {
    const rows = !fileExists(path) ? null : loadStrings(path);
    if (rows == null) return false;
    const points = [];
    const pointColours = [];
    const pointNormals = [];
    for (const row of rows) {
      if (row.startsWith('v ')) {
        const f = splitTokens(row);
        const p = this.turned(parseFloat(f[1]), parseFloat(f[2]), parseFloat(f[3]), axisX, axisY, axisZ, radians);
        points.push(p[0]);
        points.push(p[1]);
        points.push(p[2]);
        const coloured = f.length >= 7;
        pointColours.push(coloured ? parseFloat(f[4]) : 0.5);
        pointColours.push(coloured ? parseFloat(f[5]) : 0.5);
        pointColours.push(coloured ? parseFloat(f[6]) : 0.5);
      } else if (row.startsWith('vn ')) {
        const f = splitTokens(row);
        const n = this.turned(parseFloat(f[1]), parseFloat(f[2]), parseFloat(f[3]), axisX, axisY, axisZ, radians);
        pointNormals.push(n[0]);
        pointNormals.push(n[1]);
        pointNormals.push(n[2]);
      } else if (row.startsWith('f ')) {
        const f = splitTokens(row);
        const corners = f.length - 1;
        const vertexIndex: Int32Array = new Int32Array(corners);
        const normalIndex: Int32Array = new Int32Array(corners);
        for (let i = 0; i < corners; i++) {
          const parts = split(f[i + 1], '/');
          vertexIndex[i] = this.objIndex(parts[0], int(points.length / 3));
          normalIndex[i] = parts.length >= 3 && parts[2].length > 0 ? this.objIndex(parts[2], int(pointNormals.length / 3)) : -1;
        }
        for (let i = 1; i + 1 < corners; i++) {
          // fan: works for triangles and convex polygons
          const tri: Int32Array = Int32Array.of(0, i, i + 1);
          const smooth = normalIndex[0] >= 0 && normalIndex[i] >= 0 && normalIndex[i + 1] >= 0;
          if (!smooth) {
            const a = vertexIndex[0] * 3;
            const b = vertexIndex[i] * 3;
            const c = vertexIndex[i + 1] * 3;
            this.red = pointColours[a];
            this.green = pointColours[a + 1];
            this.blue = pointColours[a + 2];
            this.triangle(
              points[a] + offsetX,
              points[a + 1] + offsetY,
              points[a + 2] + offsetZ,
              points[b] + offsetX,
              points[b + 1] + offsetY,
              points[b + 2] + offsetZ,
              points[c] + offsetX,
              points[c + 1] + offsetY,
              points[c + 2] + offsetZ,
            );
            continue;
          }
          for (const k of tri) {
            const v = vertexIndex[k] * 3;
            const n = normalIndex[k] * 3;
            this.red = pointColours[v];
            this.green = pointColours[v + 1];
            this.blue = pointColours[v + 2];
            this.corner(
              points[v] + offsetX,
              points[v + 1] + offsetY,
              points[v + 2] + offsetZ,
              pointNormals[n],
              pointNormals[n + 1],
              pointNormals[n + 2],
            );
          }
        }
      }
    }
    return true;
  }
  // Turn (x, y, z) about a unit axis by an angle (Rodrigues' formula, as in stage.vert).
  turned(x: number, y: number, z: number, ax: number, ay: number, az: number, radians: number): Float32Array {
    if (radians === 0) return Float32Array.of(x, y, z);
    const c = cos(radians);
    const s = sin(radians);
    const along = (ax * x + ay * y + az * z) * (1 - c);
    return Float32Array.of(
      x * c + (ay * z - az * y) * s + ax * along,
      y * c + (az * x - ax * z) * s + ay * along,
      z * c + (ax * y - ay * x) * s + az * along,
    );
  }
  // OBJ counts from 1; negative numbers count back from the latest entry.
  objIndex(field: string, countSoFar: number): number {
    const number_ = int(field);
    return number_ < 0 ? countSoFar + number_ : number_ - 1;
  }
}

// A drum skin, beater or cymbal on a spring: kicked by hits, settles by itself.
// Advanced with the exact formula for a damped spring, so any frame length
// (60, 144, 240 Hz) lands on the same curve. No per-frame "* 0.9" here.
export class GhostSpring {
  hertz = 0; // wobbles per second; 0 = rings forever, 1 = no overshoot
  damping = 0;
  offset = 0;
  speed = 0;

  constructor(hertz: number, damping: number) {
    this.hertz = hertz;
    this.damping = constrain(damping, 0.01, 0.95);
  }
  strike(addedSpeed: number): void {
    this.speed += addedSpeed;
  }

  advance(seconds: number): void {
    if (seconds <= 0) return;
    const natural = TWO_PI * this.hertz;
    const fade = this.damping * natural;
    const wobble = natural * sqrt(1 - this.damping * this.damping);
    const shrink = exp(-fade * seconds);
    const c = cos(wobble * seconds);
    const s = sin(wobble * seconds);
    const sineShare = (this.speed + fade * this.offset) / wobble;
    const nextOffset = shrink * (this.offset * c + sineShare * s);
    const nextSpeed = shrink * (this.speed * c - (fade * sineShare + wobble * this.offset) * s);
    this.offset = nextOffset;
    this.speed = nextSpeed;
  }
  reset(): void {
    this.offset = this.speed = 0;
  }
}

// How much to believe one instrument lane right now. A lane that fires hits
// at a sensible pace and whose level moves smoothly earns trust; a lane that
// never fires, fires constantly, or jitters every tick is "unsure", and its
// instrument then only glows softly from a slow average (an honest ghost glow
// instead of a flicker).
export const GHOST_HIT_RATE_WINDOW_SECONDS = 2.5;
export const GHOST_TOO_FEW_HITS_PER_SECOND = 0.25;
export const GHOST_ENOUGH_HITS_PER_SECOND = 0.9;
export const GHOST_BUSY_HITS_PER_SECOND = 5.5;
export const GHOST_NOISE_HITS_PER_SECOND = 9;
export const GHOST_CALM_CHANGE_PER_TICK = 0.05;
export const GHOST_JITTERY_CHANGE_PER_TICK = 0.18;
export const GHOST_JITTER_AVERAGING_PER_TICK = 0.08;
export const GHOST_TRUST_SETTLE_PER_SECOND = 0.8;
export const GHOST_STEADY_FOLLOW_PER_SECOND = 12;
export const GHOST_UNSURE_FOLLOW_PER_SECOND = 1.8;
// Lane levels sit near full whenever anything plays (lane bench, 2026-12-16),
// so parts react to the level rising ABOVE its own recent average instead.
export const GHOST_BASELINE_FOLLOW_PER_SECOND = 0.5;
export const GHOST_SMALLEST_HEADROOM = 0.15;
// The lane's own confidence (InstrumentLanes, ~0 when its instrument seems absent)
// scales trust down to this floor, so a missing instrument does not get strokes.
export const GHOST_LANE_CONFIDENCE_FLOOR = 0.4;

export class GhostLaneTrust {
  hitRate = 0; // hits per second, averaged over a few seconds
  jitter = 0; // average tick-to-tick change of the level
  previousLevel = 0;
  trust = 0; // 0 unsure .. 1 confident
  softLevel = 0; // level, smoothed more when the lane is jittery
  baseline = 0; // the level's average over the last couple of seconds
  hitNow = false; // a hit on this drawn frame (once per hit)
  confidence = 0; // the lane's own "my instrument plays" 0..1, already smoothed

  update(lane: InstrumentLane, seconds: number): void {
    this.hitNow = lane.hit && newTick();
    this.confidence = constrain(lane.confidence, 0, 1);
    this.hitRate *= exp(-seconds / GHOST_HIT_RATE_WINDOW_SECONDS);
    if (this.hitNow) this.hitRate += 1 / GHOST_HIT_RATE_WINDOW_SECONDS; // fps-ok: hitNow is once per hit (newTick)
    if (newTick()) {
      // the level only changes on 60 Hz ticks, so measure jitter per tick
      const change = abs(lane.level - this.previousLevel);
      this.previousLevel = lane.level;
      this.jitter += (change - this.jitter) * GHOST_JITTER_AVERAGING_PER_TICK; // fps-ok: once per 60 Hz tick
    }
    const pace =
      this.smoothStep(GHOST_TOO_FEW_HITS_PER_SECOND, GHOST_ENOUGH_HITS_PER_SECOND, this.hitRate) *
      (1 - this.smoothStep(GHOST_BUSY_HITS_PER_SECOND, GHOST_NOISE_HITS_PER_SECOND, this.hitRate));
    const calm = 1 - this.smoothStep(GHOST_CALM_CHANGE_PER_TICK, GHOST_JITTERY_CHANGE_PER_TICK, this.jitter);
    const target = pace * (0.5 + 0.5 * calm) * this.presence();
    this.trust += (target - this.trust) * (1 - exp(-seconds * GHOST_TRUST_SETTLE_PER_SECOND));
    const follow = lerp(GHOST_UNSURE_FOLLOW_PER_SECOND, GHOST_STEADY_FOLLOW_PER_SECOND, calm);
    this.softLevel += (constrain(lane.level, 0, 1) - this.softLevel) * (1 - exp(-seconds * follow));
    this.baseline += (this.softLevel - this.baseline) * (1 - exp(-seconds * GHOST_BASELINE_FOLLOW_PER_SECOND));
  }
  // 0..1: how far the level stands above its recent average, scaled by the room left above it.
  lift(): number {
    return constrain((this.softLevel - this.baseline) / max(GHOST_SMALLEST_HEADROOM, 1 - this.baseline), 0, 1);
  }
  // For level-driven parts (speaker cones, mic): smooth level matters, not hits.
  calmness(): number {
    return 1 - this.smoothStep(GHOST_CALM_CHANGE_PER_TICK, GHOST_JITTERY_CHANGE_PER_TICK, this.jitter);
  }

  smoothStep(edge0: number, edge1: number, x: number): number {
    const t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }
  // FLOOR..1 from the lane's confidence: fades a level-driven part when its instrument seems absent.
  presence(): number {
    return GHOST_LANE_CONFIDENCE_FLOOR + (1 - GHOST_LANE_CONFIDENCE_FLOOR) * this.confidence;
  }
  reset(): void {
    this.hitRate = this.jitter = this.previousLevel = this.trust = this.softLevel = this.baseline = this.confidence = 0;
    this.hitNow = false;
  }
}
