import { app } from '../core/app';
import {
  JSONObject,
  PGraphics,
  PI,
  PShader,
  PShape,
  TRIANGLES,
  TWO_PI,
  abs,
  constrain,
  cos,
  dist,
  fileExists,
  int,
  lerp,
  loadJSONObject,
  loadStrings,
  max,
  println,
  sin,
  split,
  splitTokens,
  sqrt,
} from '../processing/index';
import { arraycopy } from '../processing/java';
import { GHOST_LANE_COUNT, GHOST_LANE_DEFAULT_PARTS, GHOST_LANE_NAMES } from './ghost-band-performer';
import { GhostMeshBuilder } from './ghost-band-rig';

// GhostBandCharacter - characters made of bones, drawn with skinning on the GPU.
//
// A character is a mesh plus a skeleton. Every vertex follows at most two
// bones (with two weights that add up to 1). Per frame the CPU only works out
// where each bone is (a few dozen numbers) and sends them as uniforms; the
// vertex shader (data/ghostband/shaders/ghost.vert) moves every vertex. All
// characters share ONE mesh and ONE draw call.
//
// Format (agreed with ghost-hands-blender, 2026-12-16):
//   <name>.json   { format: "ghostband-character", version: 1, units: "m",
//                   bones:   [{ name, parent (index or -1), head: [x,y,z], ... }]   parents first
//                   sockets: { <name>: { bone, position: [x,y,z], contact_radius } }
//                   limbs:   [{ name, bones: [root, joint, riders...], tip_socket,
//                               targets: [part names, preferred first], home, bend: [x,y,z],
//                               root_travel }]
//                   meshes:  [{ file, blend: "translucent" | "emissive" }]
//                   offset:  [x,y,z] optional, moves the whole character on the stage }
//   <mesh>.obj    v x y z r g b / vn nx ny nz / vb b0 b1 w0 w1 / va opacity / f a//a b//b c//c
// All positions are the rest pose in stage coordinates (metres, +Y up, audience +Z).
// Bones at rest are NOT rotated (their axes are the stage axes), so a bone's
// pose is a turn about its head plus where its head is now.
//
// A limb is a two-bone chain the scene aims with IK: bones[0] is the root
// (an elbow: ghosts have no upper arm, so it floats), bones[1] the joint (a
// wrist), the tip socket the end (a stick tip). Any other bone rides rigidly
// on its parent. Nothing here knows about hands or drums: a different
// character is a different file.

export const GHOST_MOST_BONES = 24; // must match MOST_BONES in ghost.vert
export const GHOST_ROWS_PER_BONE = 12; // a 3x4 matrix: three rows of (turn, move)
export const GHOST_DEFAULT_CONTACT_RADIUS = 0.01;
export const GHOST_DEFAULT_ROOT_TRAVEL = 0.25;

export class GhostBone {
  name!: string;
  parent = -1; // index in the cast, -1 = none
  headX = 0; // rest pose, stage metres
  headY = 0;
  headZ = 0;
  limb = -1; // the limb this bone belongs to (for its glow), -1 = none
  glowShare = 0; // how much of the limb's hit glow it shows
  posedByLimb = false; // limb roots and joints are aimed; the rest ride on their parent
}

// A two-bone chain: root -> joint -> tip. Solved analytically: with two bone
// lengths and a target there is exactly one bend in a chosen plane.
export class GhostLimb {
  name!: string;
  root = 0; // bone indices in the cast
  joint = 0;
  restRootX = 0;
  restRootY = 0;
  restRootZ = 0;
  restJointX = 0;
  restJointY = 0;
  restJointZ = 0;
  restTipX = 0;
  restTipY = 0;
  restTipZ = 0;
  upperLength = 0;
  lowerLength = 0;
  bendX = 0; // which way the joint bulges (a wrist rides above the line)
  bendY = 1;
  bendZ = 0;
  contactRadius = GHOST_DEFAULT_CONTACT_RADIUS;
  rootTravel = GHOST_DEFAULT_ROOT_TRAVEL;
  targets: string[] = new Array<string>(0).fill(null); // parts it can play, preferred first
  home = '';
  readonly restUpperFrame: Float32Array = new Float32Array(9);
  readonly restLowerFrame: Float32Array = new Float32Array(9);

  // Aimed every frame by the performer (stage metres).
  rootX = 0;
  rootY = 0;
  rootZ = 0;
  tipX = 0;
  tipY = 0;
  tipZ = 0;
  // Solved: where the joint ended up.
  jointX = 0;
  jointY = 0;
  jointZ = 0;
  glow = 0; // 0..1 hit flash, shown on the bones that ride on the joint
  lastPoleX = 0;
  lastPoleY = 1;
  lastPoleZ = 0;

  // Called once the rest positions are known.
  prepare(): void {
    this.upperLength = dist(this.restRootX, this.restRootY, this.restRootZ, this.restJointX, this.restJointY, this.restJointZ);
    this.lowerLength = dist(this.restJointX, this.restJointY, this.restJointZ, this.restTipX, this.restTipY, this.restTipZ);
    const ux = this.restJointX - this.restRootX;
    const uy = this.restJointY - this.restRootY;
    const uz = this.restJointZ - this.restRootZ;
    const lx = this.restTipX - this.restJointX;
    const ly = this.restTipY - this.restJointY;
    const lz = this.restTipZ - this.restJointZ;
    // The plane the rest pose bends in. Straight rest pose: use the bend direction instead.
    let nx = uy * lz - uz * ly;
    let ny = uz * lx - ux * lz;
    let nz = ux * ly - uy * lx;
    if (sqrt(nx * nx + ny * ny + nz * nz) < 1e-6) {
      nx = this.bendY * uz - this.bendZ * uy;
      ny = this.bendZ * ux - this.bendX * uz;
      nz = this.bendX * uy - this.bendY * ux;
    }
    this.frame(this.restUpperFrame, ux, uy, uz, nx, ny, nz);
    this.frame(this.restLowerFrame, lx, ly, lz, nx, ny, nz);
    this.rootX = this.restRootX;
    this.rootY = this.restRootY;
    this.rootZ = this.restRootZ;
    this.tipX = this.restTipX;
    this.tipY = this.restTipY;
    this.tipZ = this.restTipZ;
    this.lastPoleX = this.bendX;
    this.lastPoleY = this.bendY;
    this.lastPoleZ = this.bendZ;
  }

  // The bend direction the rest pose itself shows (when the file gives none):
  // from the root-to-tip line toward the joint.
  bendFromRest(): void {
    let dx = this.restTipX - this.restRootX;
    let dy = this.restTipY - this.restRootY;
    let dz = this.restTipZ - this.restRootZ;
    const length = max(1e-6, sqrt(dx * dx + dy * dy + dz * dz));
    dx /= length;
    dy /= length;
    dz /= length;
    const jx = this.restJointX - this.restRootX;
    const jy = this.restJointY - this.restRootY;
    const jz = this.restJointZ - this.restRootZ;
    const along = jx * dx + jy * dy + jz * dz;
    const px = jx - along * dx;
    const py = jy - along * dy;
    const pz = jz - along * dz;
    const side = sqrt(px * px + py * py + pz * pz);
    if (side > 1e-4) {
      this.bendX = px / side;
      this.bendY = py / side;
      this.bendZ = pz / side;
    }
  }

  reach(): number {
    return this.upperLength + this.lowerLength;
  }

  // Two-bone IK. Law of cosines: the triangle root-joint-tip has sides
  // upper, lower and the root-to-tip distance, so the angle at the root is known.
  // The joint goes to the "bend" side of the root-to-tip line.
  solve(rows: Float32Array): void {
    let dx = this.tipX - this.rootX;
    let dy = this.tipY - this.rootY;
    let dz = this.tipZ - this.rootZ;
    let distance = sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < 1e-5) {
      dx = this.restTipX - this.restRootX;
      dy = this.restTipY - this.restRootY;
      dz = this.restTipZ - this.restRootZ;
      distance = max(1e-5, sqrt(dx * dx + dy * dy + dz * dz));
    }
    dx /= distance;
    dy /= distance;
    dz /= distance;
    const NEARLY = 0.999;
    const shortest = abs(this.upperLength - this.lowerLength) + 1e-4;
    const reachable = constrain(distance, shortest, this.reach() * NEARLY);
    // The bend direction, minus its part along the reach line.
    const along = this.bendX * dx + this.bendY * dy + this.bendZ * dz;
    let px = this.bendX - along * dx;
    let py = this.bendY - along * dy;
    let pz = this.bendZ - along * dz;
    const side = sqrt(px * px + py * py + pz * pz);
    if (side < 1e-4) {
      px = this.lastPoleX;
      py = this.lastPoleY;
      pz = this.lastPoleZ;
    } else {
      px /= side;
      py /= side;
      pz /= side;
      this.lastPoleX = px;
      this.lastPoleY = py;
      this.lastPoleZ = pz;
    }
    // pointing straight along the bend: keep the last plane
    const cosRoot = constrain(
      (this.upperLength * this.upperLength + reachable * reachable - this.lowerLength * this.lowerLength) /
        (2 * this.upperLength * reachable),
      -1,
      1,
    );
    const sinRoot = sqrt(1 - cosRoot * cosRoot);
    this.jointX = this.rootX + (dx * cosRoot + px * sinRoot) * this.upperLength;
    this.jointY = this.rootY + (dy * cosRoot + py * sinRoot) * this.upperLength;
    this.jointZ = this.rootZ + (dz * cosRoot + pz * sinRoot) * this.upperLength;
    const endX = this.rootX + dx * reachable;
    const endY = this.rootY + dy * reachable;
    const endZ = this.rootZ + dz * reachable;
    // Plane normal of the posed chain (same sense as the rest frame's upper x lower).
    const nx = py * dz - pz * dy;
    const ny = pz * dx - px * dz;
    const nz = px * dy - py * dx;
    this.writeTurn(
      rows,
      this.root,
      this.restUpperFrame,
      this.jointX - this.rootX,
      this.jointY - this.rootY,
      this.jointZ - this.rootZ,
      nx,
      ny,
      nz,
      this.restRootX,
      this.restRootY,
      this.restRootZ,
      this.rootX,
      this.rootY,
      this.rootZ,
    );
    this.writeTurn(
      rows,
      this.joint,
      this.restLowerFrame,
      endX - this.jointX,
      endY - this.jointY,
      endZ - this.jointZ,
      nx,
      ny,
      nz,
      this.restJointX,
      this.restJointY,
      this.restJointZ,
      this.jointX,
      this.jointY,
      this.jointZ,
    );
  }

  // An orthonormal frame (three columns): the bone direction, the bend-plane normal, and their cross product.
  frame(into: Float32Array, ux: number, uy: number, uz: number, nx: number, ny: number, nz: number): void {
    const ul = max(1e-9, sqrt(ux * ux + uy * uy + uz * uz));
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const along = nx * ux + ny * uy + nz * uz; // make the normal exactly square to the bone
    nx -= along * ux;
    ny -= along * uy;
    nz -= along * uz;
    const nl = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz));
    nx /= nl;
    ny /= nl;
    nz /= nl;
    into[0] = ux;
    into[1] = uy;
    into[2] = uz;
    into[3] = nx;
    into[4] = ny;
    into[5] = nz;
    into[6] = uy * nz - uz * ny;
    into[7] = uz * nx - ux * nz;
    into[8] = ux * ny - uy * nx;
  }

  readonly posedFrame: Float32Array = new Float32Array(9);
  // Bone matrix = the turn that carries the rest frame onto the posed frame
  // (posed * rest transposed), about the rest head, then moved to the head now.
  writeTurn(
    rows: Float32Array,
    bone: number,
    restFrame: Float32Array,
    ux: number,
    uy: number,
    uz: number,
    nx: number,
    ny: number,
    nz: number,
    restX: number,
    restY: number,
    restZ: number,
    nowX: number,
    nowY: number,
    nowZ: number,
  ): void {
    this.frame(this.posedFrame, ux, uy, uz, nx, ny, nz);
    const at = bone * GHOST_ROWS_PER_BONE;
    for (let i = 0; i < 3; i++) {
      let r0 = 0;
      let r1 = 0;
      let r2 = 0;
      for (let column = 0; column < 3; column++) {
        const posed = this.posedFrame[column * 3 + i];
        r0 += posed * restFrame[column * 3];
        r1 += posed * restFrame[column * 3 + 1];
        r2 += posed * restFrame[column * 3 + 2];
      }
      const now = i === 0 ? nowX : i === 1 ? nowY : nowZ;
      rows[at + i * 4] = r0;
      rows[at + i * 4 + 1] = r1;
      rows[at + i * 4 + 2] = r2;
      rows[at + i * 4 + 3] = now - (r0 * restX + r1 * restY + r2 * restZ);
    }
  }

  plays(part: string): boolean {
    if (this.targets.length === 0) return true;
    for (const target of this.targets) if (target === part) return true;
    return false;
  }
  // 0 for the first (preferred) target, 1 for the next, ...
  preferenceOf(part: string): number {
    for (let i = 0; i < this.targets.length; i++) if (this.targets[i] === part) return i;
    return this.targets.length;
  }
}

// Collects skinned triangles, then turns them into one PShape.
export class GhostSkinMeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colours: number[] = [];
  readonly skins: number[] = []; // bone 0, bone 1, weight 0, weight 1
  readonly ghosts: number[] = []; // opacity, self-lit
  // Paint state for the placeholder solids.
  boneA = 0;
  boneB = 0;
  weightB = 0;
  opacity = 1;
  selfLit = 0;
  red = 0.6;
  green = 0.7;
  blue = 0.8;
  // Tube style: along the tube (t = 0..1) weight moves to boneB from blendFrom, opacity rises over fadeLength.
  blendFrom = 2;
  blendMost = 0;
  fadeLength = 0;

  vertexCount(): number {
    return int(this.positions.length / 3);
  }

  corner(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    b0: number = this.boneA,
    b1: number = this.boneB,
    w1: number = this.weightB,
    alpha: number = this.opacity,
  ): void {
    this.positions.push(x);
    this.positions.push(y);
    this.positions.push(z);
    this.normals.push(nx);
    this.normals.push(ny);
    this.normals.push(nz);
    this.colours.push(this.red);
    this.colours.push(this.green);
    this.colours.push(this.blue);
    this.skins.push(b0);
    this.skins.push(b1);
    this.skins.push(1 - w1);
    this.skins.push(w1);
    this.ghosts.push(alpha);
    this.ghosts.push(this.selfLit);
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
      mesh.attrib('skin', this.skins[four], this.skins[four + 1], this.skins[four + 2], this.skins[four + 3]);
      mesh.attrib('ghost', this.ghosts[two], this.ghosts[two + 1]);
      mesh.normal(this.normals[three], this.normals[three + 1], this.normals[three + 2]);
      mesh.vertex(this.positions[three], this.positions[three + 1], this.positions[three + 2]);
    }
    mesh.endShape();
    return mesh;
  }

  // A tube from a to b (radius changing along it), split into rings so it can bend.
  tube(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radiusA: number,
    radiusB: number,
    sides: number,
    segments: number,
  ): void {
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    const length = max(1e-6, sqrt(dx * dx + dy * dy + dz * dz));
    dx /= length;
    dy /= length;
    dz /= length;
    const b = new GhostMeshBuilder().basis(dx, dy, dz);
    for (let segment = 0; segment < segments; segment++) {
      const t0 = segment / segments;
      const t1 = (segment + 1) / segments;
      for (let i = 0; i < sides; i++) {
        const a0 = (TWO_PI * i) / sides;
        const a1 = (TWO_PI * (i + 1)) / sides;
        this.ring(ax, ay, az, dx, dy, dz, length, b, t0, a0, radiusA, radiusB);
        this.ring(ax, ay, az, dx, dy, dz, length, b, t1, a0, radiusA, radiusB);
        this.ring(ax, ay, az, dx, dy, dz, length, b, t1, a1, radiusA, radiusB);
        this.ring(ax, ay, az, dx, dy, dz, length, b, t0, a0, radiusA, radiusB);
        this.ring(ax, ay, az, dx, dy, dz, length, b, t1, a1, radiusA, radiusB);
        this.ring(ax, ay, az, dx, dy, dz, length, b, t0, a1, radiusA, radiusB);
      }
    }
  }
  ring(
    ax: number,
    ay: number,
    az: number,
    dx: number,
    dy: number,
    dz: number,
    length: number,
    b: Float32Array,
    t: number,
    angle: number,
    radiusA: number,
    radiusB: number,
  ): void {
    const c = cos(angle);
    const s = sin(angle);
    const nx = b[0] * c + b[3] * s;
    const ny = b[1] * c + b[4] * s;
    const nz = b[2] * c + b[5] * s;
    const radius = lerp(radiusA, radiusB, t);
    const w1 = this.blendMost * constrain((t - this.blendFrom) / max(1e-6, 1 - this.blendFrom), 0, 1);
    const alpha = this.fadeLength > 0 ? this.opacity * constrain(t / this.fadeLength, 0, 1) : this.opacity;
    this.corner(
      ax + dx * length * t + nx * radius,
      ay + dy * length * t + ny * radius,
      az + dz * length * t + nz * radius,
      nx,
      ny,
      nz,
      this.boneA,
      this.boneB,
      w1,
      alpha,
    );
  }

  // A ball stretched along one axis (a fist around the stick, a bead).
  ball(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    stretch: number,
    ax: number,
    ay: number,
    az: number,
    bands: number,
    sides: number,
  ): void {
    const b = new GhostMeshBuilder().basis(ax, ay, az);
    for (let band = 0; band < bands; band++) {
      const t0 = (PI * band) / bands;
      const t1 = (PI * (band + 1)) / bands;
      for (let i = 0; i < sides; i++) {
        const a0 = (TWO_PI * i) / sides;
        const a1 = (TWO_PI * (i + 1)) / sides;
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a0);
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a0);
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a1);
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a0);
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a1);
        this.ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a1);
      }
    }
  }
  ballCorner(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    stretch: number,
    ax: number,
    ay: number,
    az: number,
    b: Float32Array,
    polar: number,
    around: number,
  ): void {
    const along = cos(polar);
    const out = sin(polar);
    const c = cos(around);
    const s = sin(around);
    const nx = ax * along + (b[0] * c + b[3] * s) * out;
    const ny = ay * along + (b[1] * c + b[4] * s) * out;
    const nz = az * along + (b[2] * c + b[5] * s) * out;
    const x = cx + ax * along * radius * stretch + (b[0] * c + b[3] * s) * out * radius;
    const y = cy + ay * along * radius * stretch + (b[1] * c + b[4] * s) * out * radius;
    const z = cz + az * along * radius * stretch + (b[2] * c + b[5] * s) * out * radius;
    this.corner(x, y, z, nx, ny, nz);
  }

  // Skinned OBJ: v (with colour), vn, vb, va, f. Bone numbers are shifted by firstBone
  // (the character's place in the cast). Returns false if the file is missing or broken.
  appendObj(
    path: string,
    firstBone: number,
    boneCount: number,
    selfLitValue: number,
    offsetX: number,
    offsetY: number,
    offsetZ: number,
  ): boolean {
    const rows = !fileExists(path) ? null : loadStrings(path);
    if (rows == null) {
      println('[GhostBand] character mesh missing: ' + path);
      return false;
    }
    const points = [];
    const pointColours = [];
    const pointNormals = [];
    const pointSkins = [];
    const pointOpacity = [];
    const before = this.vertexCount();
    this.selfLit = selfLitValue;
    for (const row of rows) {
      const f = splitTokens(row);
      if (f.length === 0) continue;
      if (f[0] === 'v' && f.length >= 4) {
        points.push(parseFloat(f[1]) + offsetX);
        points.push(parseFloat(f[2]) + offsetY);
        points.push(parseFloat(f[3]) + offsetZ);
        const coloured = f.length >= 7;
        pointColours.push(coloured ? parseFloat(f[4]) : 0.6);
        pointColours.push(coloured ? parseFloat(f[5]) : 0.7);
        pointColours.push(coloured ? parseFloat(f[6]) : 0.8);
      } else if (f[0] === 'vn' && f.length >= 4) {
        pointNormals.push(parseFloat(f[1]));
        pointNormals.push(parseFloat(f[2]));
        pointNormals.push(parseFloat(f[3]));
      } else if (f[0] === 'vb' && f.length >= 5) {
        const b0 = int(f[1]);
        const b1 = int(f[2]);
        let w0 = parseFloat(f[3]);
        let w1 = parseFloat(f[4]);
        if (b0 < 0 || b1 < 0 || b0 >= boneCount || b1 >= boneCount || Number.isNaN(w0) || Number.isNaN(w1)) {
          println('[GhostBand] bad bone line in ' + path + ': ' + row);
          return this.rollBack(before);
        }
        let total = w0 + w1;
        if (total <= 0) {
          w0 = 1;
          w1 = 0;
          total = 1;
        }
        pointSkins.push(b0 + firstBone);
        pointSkins.push(b1 + firstBone);
        pointSkins.push(w0 / total);
        pointSkins.push(w1 / total);
      } else if (f[0] === 'va' && f.length >= 2) {
        pointOpacity.push(constrain(parseFloat(f[1]), 0, 1));
      } else if (f[0] === 'f') {
        const corners = f.length - 1;
        if (corners < 3) continue;
        const pointCount = int(points.length / 3);
        const first = this.objCorner(f[1], pointCount);
        let previous = this.objCorner(f[2], pointCount);
        for (let i = 3; i <= corners; i++) {
          // fan: triangles and convex polygons
          const next = this.objCorner(f[i], pointCount);
          if (first < 0 || previous < 0 || next < 0) {
            println('[GhostBand] bad face in ' + path);
            return this.rollBack(before);
          }
          if (
            !this.skinnedCorner(first, points, pointColours, pointNormals, pointSkins, pointOpacity) ||
            !this.skinnedCorner(previous, points, pointColours, pointNormals, pointSkins, pointOpacity) ||
            !this.skinnedCorner(next, points, pointColours, pointNormals, pointSkins, pointOpacity)
          ) {
            println('[GhostBand] ' + path + ' needs one vn and one vb per v');
            return this.rollBack(before);
          }
          previous = next;
        }
      }
    }
    this.selfLit = 0;
    return this.vertexCount() > before;
  }

  skinnedCorner(
    v: number,
    points: number[],
    pointColours: number[],
    pointNormals: number[],
    pointSkins: number[],
    pointOpacity: number[],
  ): boolean {
    if (v * 3 + 2 >= pointNormals.length || v * 4 + 3 >= pointSkins.length) return false;
    this.red = pointColours[v * 3];
    this.green = pointColours[v * 3 + 1];
    this.blue = pointColours[v * 3 + 2];
    const alpha = v < pointOpacity.length ? pointOpacity[v] : 1;
    this.corner(
      points[v * 3],
      points[v * 3 + 1],
      points[v * 3 + 2],
      pointNormals[v * 3],
      pointNormals[v * 3 + 1],
      pointNormals[v * 3 + 2],
      int(pointSkins[v * 4]),
      int(pointSkins[v * 4 + 1]),
      pointSkins[v * 4 + 3],
      alpha,
    );
    return true;
  }

  // "12//12" or "12/5/12" or "12": the point number (OBJ counts from 1, negative = from the end).
  objCorner(field: string, countSoFar: number): number {
    const number_ = int(split(field, '/')[0]);
    const index = number_ < 0 ? countSoFar + number_ : number_ - 1;
    return index >= 0 && index < countSoFar ? index : -1;
  }

  // Drops what a broken file added, so a half-read character never shows.
  rollBack(vertices: number): boolean {
    this.selfLit = 0;
    while (this.vertexCount() > vertices) {
      this.positions.splice(this.positions.length - 1, 1)[0];
      this.positions.splice(this.positions.length - 1, 1)[0];
      this.positions.splice(this.positions.length - 1, 1)[0];
      this.normals.splice(this.normals.length - 1, 1)[0];
      this.normals.splice(this.normals.length - 1, 1)[0];
      this.normals.splice(this.normals.length - 1, 1)[0];
      this.colours.splice(this.colours.length - 1, 1)[0];
      this.colours.splice(this.colours.length - 1, 1)[0];
      this.colours.splice(this.colours.length - 1, 1)[0];
      for (let i = 0; i < 4; i++) this.skins.splice(this.skins.length - 1, 1)[0];
      this.ghosts.splice(this.ghosts.length - 1, 1)[0];
      this.ghosts.splice(this.ghosts.length - 1, 1)[0];
    }
    return false;
  }
}

// Every character on the stage: one skeleton list, one mesh, one draw call.
export class GhostCast {
  readonly boneList: GhostBone[] = [];
  readonly limbList: GhostLimb[] = [];
  bones: GhostBone[] = new Array<GhostBone>(0).fill(null);
  limbs: GhostLimb[] = new Array<GhostLimb>(0).fill(null);
  readonly boneRows: Float32Array = new Float32Array(GHOST_MOST_BONES * GHOST_ROWS_PER_BONE);
  readonly boneGlow: Float32Array = new Float32Array(GHOST_MOST_BONES);
  readonly mesh = new GhostSkinMeshBuilder();
  shape!: PShape;
  triangles = 0;
  source = 'none';
  readonly laneParts: string[] = GHOST_LANE_DEFAULT_PARTS.slice(); // lane -> part, a character file may override
  driftX = 0; // the whole cast floats a little (bones that no limb aims)
  driftY = 0;
  driftZ = 0;

  isEmpty(): boolean {
    return this.limbs.length === 0 || this.shape == null;
  }

  // Loads one character file. On any problem nothing of it is kept.
  load(jsonPath: string): boolean {
    if (!fileExists(jsonPath)) return false;
    let rig: JSONObject;
    try {
      rig = loadJSONObject(jsonPath);
    } catch (broken) {
      println('[GhostBand] character unreadable: ' + jsonPath + ' ' + broken.message);
      return false;
    }
    const folder = jsonPath.substring(0, jsonPath.lastIndexOf('/') + 1);
    const firstBone = this.boneList.length;
    const firstLimb = this.limbList.length;
    const firstVertex = this.mesh.vertexCount();
    try {
      const offset = this.triple(rig, 'offset');
      const ox = offset != null ? offset[0] : 0;
      const oy = offset != null ? offset[1] : 0;
      const oz = offset != null ? offset[2] : 0;
      const boneArray = rig.getJSONArray('bones');
      if (boneArray == null || firstBone + boneArray.size() > GHOST_MOST_BONES)
        throw new Error('no bones, or more than ' + GHOST_MOST_BONES + ' in the cast');
      for (let i = 0; i < boneArray.size(); i++) {
        const entry = boneArray.getJSONObject(i);
        const bone = new GhostBone();
        bone.name = entry.getString('name', 'bone' + i);
        const parent = entry.getInt('parent', -1);
        if (parent >= i) throw new Error('bone ' + bone.name + ' listed before its parent');
        bone.parent = parent < 0 ? -1 : parent + firstBone;
        const head = this.triple(entry, 'head');
        if (head == null) throw new Error('bone ' + bone.name + ' has no head');
        bone.headX = head[0] + ox;
        bone.headY = head[1] + oy;
        bone.headZ = head[2] + oz;
        this.boneList.push(bone);
      }
      const sockets = rig.getJSONObject('sockets');
      const limbArray = rig.getJSONArray('limbs');
      if (sockets == null || limbArray == null) throw new Error('no sockets or limbs');
      for (let i = 0; i < limbArray.size(); i++) {
        const entry = limbArray.getJSONObject(i);
        const chain = entry.getJSONArray('bones');
        const tip = sockets.getJSONObject(entry.getString('tip_socket', ''));
        if (chain == null || chain.size() < 2 || tip == null) throw new Error('limb ' + i + ' needs two bones and a tip socket');
        const limb = new GhostLimb();
        limb.name = entry.getString('name', 'limb' + i);
        limb.root = this.boneIndex(chain.getInt(0), firstBone);
        limb.joint = this.boneIndex(chain.getInt(1), firstBone);
        const tipAt = this.triple(tip, 'position');
        if (tipAt == null) throw new Error('tip socket of ' + limb.name + ' has no position');
        limb.contactRadius = tip.getFloat('contact_radius', GHOST_DEFAULT_CONTACT_RADIUS);
        const root = this.boneList[limb.root];
        const joint = this.boneList[limb.joint];
        limb.restRootX = root.headX;
        limb.restRootY = root.headY;
        limb.restRootZ = root.headZ;
        limb.restJointX = joint.headX;
        limb.restJointY = joint.headY;
        limb.restJointZ = joint.headZ;
        limb.restTipX = tipAt[0] + ox;
        limb.restTipY = tipAt[1] + oy;
        limb.restTipZ = tipAt[2] + oz;
        const bend = this.triple(entry, 'bend');
        if (bend != null) this.setBend(limb, bend[0], bend[1], bend[2]);
        else limb.bendFromRest();
        limb.rootTravel = entry.getFloat('root_travel', GHOST_DEFAULT_ROOT_TRAVEL);
        const targets = entry.getJSONArray('targets');
        limb.targets = targets != null ? targets.getStringArray() : new Array<string>(0).fill(null);
        limb.home = entry.getString('home', limb.targets.length > 0 ? limb.targets[0] : '');
        this.limbList.push(limb);
      }
      const performer = rig.hasKey('performer') ? rig.getJSONObject('performer') : null;
      const lanes = performer != null && performer.hasKey('lanes') ? performer.getJSONObject('lanes') : null;
      for (let lane = 0; lanes != null && lane < GHOST_LANE_COUNT; lane++)
        if (lanes.hasKey(GHOST_LANE_NAMES[lane])) this.laneParts[lane] = lanes.getString(GHOST_LANE_NAMES[lane]);
      const meshes = rig.getJSONArray('meshes');
      if (meshes == null || meshes.size() === 0) throw new Error('no meshes');
      for (let i = 0; i < meshes.size(); i++) {
        const entry = meshes.getJSONObject(i);
        const selfLit = entry.getString('blend', 'translucent') === 'emissive' ? 1 : 0;
        if (!this.mesh.appendObj(folder + entry.getString('file', ''), firstBone, boneArray.size(), selfLit, ox, oy, oz))
          throw new Error('mesh ' + entry.getString('file', '?') + ' missing or broken');
      }
    } catch (broken) {
      println('[GhostBand] character skipped (' + jsonPath + '): ' + broken.message);
      while (this.boneList.length > firstBone) this.boneList.splice(this.boneList.length - 1, 1)[0];
      while (this.limbList.length > firstLimb) this.limbList.splice(this.limbList.length - 1, 1)[0];
      this.mesh.rollBack(firstVertex);
      return false;
    }
    this.source = 'Blender characters';
    return true;
  }

  boneIndex(local: number, firstBone: number): number {
    const index = local + firstBone;
    if (local < 0 || index >= this.boneList.length) throw new Error('bone ' + local + ' does not exist');
    return index;
  }
  triple(entry: JSONObject, key: string): Float32Array {
    const values = entry != null && entry.hasKey(key) && !entry.isNull(key) ? entry.getJSONArray(key) : null;
    return values != null && values.size() === 3 ? values.getFloatArray() : null;
  }
  setBend(limb: GhostLimb, x: number, y: number, z: number): void {
    const length = max(1e-6, sqrt(x * x + y * y + z * z));
    limb.bendX = x / length;
    limb.bendY = y / length;
    limb.bendZ = z / length;
  }

  // Turns the lists into arrays, works out which bones show which limb's glow,
  // and uploads the mesh. Call once after loading (or building placeholders).
  finish(pg: PGraphics): void {
    this.bones = this.boneList.slice();
    this.limbs = this.limbList.slice();
    const FOREARM_GLOW_SHARE = 0.35;
    for (let i = 0; i < this.limbs.length; i++) {
      this.limbs[i].prepare();
      this.bones[this.limbs[i].root].limb = i;
      this.bones[this.limbs[i].root].glowShare = FOREARM_GLOW_SHARE;
      this.bones[this.limbs[i].root].posedByLimb = true;
      this.bones[this.limbs[i].joint].limb = i;
      this.bones[this.limbs[i].joint].glowShare = 1;
      this.bones[this.limbs[i].joint].posedByLimb = true;
    }
    for (const bone of this.bones) {
      // riders (stick, fingers) glow with the bone they ride on
      if (bone.limb < 0 && bone.parent >= 0 && this.bones[bone.parent].limb >= 0) {
        bone.limb = this.bones[bone.parent].limb;
        bone.glowShare = this.bones[bone.parent].glowShare;
      }
    }
    for (let i = 0; i < GHOST_MOST_BONES; i++) this.setIdentity(i);
    this.triangles = int(this.mesh.vertexCount() / 3);
    this.shape = this.limbs.length > 0 && this.triangles > 0 ? this.mesh.build(pg) : null;
    println(
      '[GhostBand] cast: ' +
        this.limbs.length +
        ' limbs, ' +
        this.bones.length +
        ' bones, ' +
        this.triangles +
        ' triangles (' +
        this.source +
        ')',
    );
  }

  setIdentity(bone: number): void {
    const at = bone * GHOST_ROWS_PER_BONE;
    for (let i = 0; i < GHOST_ROWS_PER_BONE; i++) this.boneRows[at + i] = 0;
    this.boneRows[at] = 1;
    this.boneRows[at + 5] = 1;
    this.boneRows[at + 10] = 1;
  }

  // After the performer aimed every limb: solve them, then let every other bone ride on its parent.
  pose(): void {
    for (const limb of this.limbs) limb.solve(this.boneRows);
    for (let i = 0; i < this.bones.length; i++) {
      const bone = this.bones[i];
      const at = i * GHOST_ROWS_PER_BONE;
      if (!bone.posedByLimb) {
        if (bone.parent >= 0) arraycopy(this.boneRows, bone.parent * GHOST_ROWS_PER_BONE, this.boneRows, at, GHOST_ROWS_PER_BONE);
        else {
          this.setIdentity(i);
          this.boneRows[at + 3] = this.driftX;
          this.boneRows[at + 7] = this.driftY;
          this.boneRows[at + 11] = this.driftZ;
        }
      }
      this.boneGlow[i] = bone.limb >= 0 ? this.limbs[bone.limb].glow * bone.glowShare : 0;
    }
  }

  // ── Placeholder: two ghost forearms with glowing sticks, built in code ──
  // Same bones, sockets and limbs as the Blender file, so the performer code
  // cannot tell the difference. homes: per hand the strike point it rests over.
  buildPlaceholderHands(names: string[], homes: Float32Array[], targets: string[][]): void {
    const FOREARM = 0.27;
    const WRIST_TO_TIP = 0.38;
    const GRIP = 0.07;
    const STICK_BEHIND_GRIP = 0.09;
    const HOVER = 0.12;
    const ELBOW_BACK = 0.42;
    const ELBOW_UP = 0.22;
    const ELBOW_OUT = 0.12;
    const SIDES = 10;
    const SEGMENTS = 8;
    for (let hand = 0; hand < names.length; hand++) {
      const home = homes[hand];
      const outward = hand === 0 ? 1 : -1; // drummer's left is the audience's right (+X)
      const tipX = home[0];
      const tipY = home[1] + HOVER;
      const tipZ = home[2];
      const elbowX = home[0] + outward * ELBOW_OUT;
      const elbowY = home[1] + ELBOW_UP;
      const elbowZ = home[2] - ELBOW_BACK;
      const limb = new GhostLimb();
      limb.name = names[hand];
      limb.targets = targets[hand];
      limb.home = targets[hand][0];
      limb.restRootX = elbowX;
      limb.restRootY = elbowY;
      limb.restRootZ = elbowZ;
      limb.restTipX = tipX;
      limb.restTipY = tipY;
      limb.restTipZ = tipZ;
      limb.upperLength = FOREARM;
      limb.lowerLength = WRIST_TO_TIP;
      limb.rootX = elbowX;
      limb.rootY = elbowY;
      limb.rootZ = elbowZ;
      limb.tipX = tipX;
      limb.tipY = tipY;
      limb.tipZ = tipZ;
      // Where the wrist sits at rest: solve the IK once on a scratch matrix.
      limb.root = 0;
      limb.joint = 1;
      limb.solve(new Float32Array(2 * GHOST_ROWS_PER_BONE));
      const wristX = limb.jointX;
      const wristY = limb.jointY;
      const wristZ = limb.jointZ;
      let sx = tipX - wristX;
      let sy = tipY - wristY;
      let sz = tipZ - wristZ;
      const sl = sqrt(sx * sx + sy * sy + sz * sz);
      sx /= sl;
      sy /= sl;
      sz /= sl;
      const gripX = wristX + sx * GRIP;
      const gripY = wristY + sy * GRIP;
      const gripZ = wristZ + sz * GRIP;
      const forearm = this.addBone(names[hand] + '_forearm', -1, elbowX, elbowY, elbowZ);
      const palm = this.addBone(names[hand] + '_hand', forearm, wristX, wristY, wristZ);
      const stick = this.addBone(names[hand] + '_stick', palm, gripX, gripY, gripZ);
      limb.root = forearm;
      limb.joint = palm;
      limb.restJointX = wristX;
      limb.restJointY = wristY;
      limb.restJointZ = wristZ;
      limb.bendFromRest();
      this.limbList.push(limb);

      // Forearm: misty at the elbow, solid at the wrist, bends half with the hand at the wrist.
      this.mesh.red = 0.55;
      this.mesh.green = 0.7;
      this.mesh.blue = 0.85;
      this.mesh.boneA = forearm;
      this.mesh.boneB = palm;
      this.mesh.opacity = 0.9;
      this.mesh.selfLit = 0;
      this.mesh.blendFrom = 0.65;
      this.mesh.blendMost = 0.5;
      this.mesh.fadeLength = 0.6;
      this.mesh.tube(elbowX, elbowY, elbowZ, wristX, wristY, wristZ, 0.05, 0.033, SIDES, SEGMENTS);
      this.mesh.blendFrom = 2;
      this.mesh.blendMost = 0;
      this.mesh.fadeLength = 0;
      // A fist around the stick.
      this.mesh.boneA = palm;
      this.mesh.boneB = palm;
      this.mesh.weightB = 0;
      this.mesh.opacity = 0.95;
      this.mesh.ball(wristX + sx * GRIP * 0.6, wristY + sy * GRIP * 0.6, wristZ + sz * GRIP * 0.6, 0.04, 1.4, sx, sy, sz, 6, 10);
      // The glowing stick and its bead.
      this.mesh.boneA = stick;
      this.mesh.boneB = stick;
      this.mesh.opacity = 1;
      this.mesh.selfLit = 1;
      this.mesh.red = 1;
      this.mesh.green = 1;
      this.mesh.blue = 1;
      this.mesh.tube(
        gripX - sx * STICK_BEHIND_GRIP,
        gripY - sy * STICK_BEHIND_GRIP,
        gripZ - sz * STICK_BEHIND_GRIP,
        tipX,
        tipY,
        tipZ,
        0.008,
        0.0055,
        8,
        3,
      );
      this.mesh.ball(tipX, tipY, tipZ, limb.contactRadius, 1.3, sx, sy, sz, 4, 8);
      this.mesh.selfLit = 0;
    }
    this.source = 'placeholder hands';
  }

  addBone(name: string, parent: number, x: number, y: number, z: number): number {
    const bone = new GhostBone();
    bone.name = name;
    bone.parent = parent;
    bone.headX = x;
    bone.headY = y;
    bone.headZ = z;
    this.boneList.push(bone);
    return this.boneList.length - 1;
  }

  draw(pg: PGraphics, shader: PShader): void {
    if (this.isEmpty()) return;
    shader.set('boneRows', this.boneRows, 4);
    shader.set('boneGlow', this.boneGlow, 1);
    pg.shader(shader);
    pg.shape(this.shape);
    pg.resetShader();
  }
}
