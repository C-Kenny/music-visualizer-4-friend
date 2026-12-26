// Turns outlines (what beginShape()..endShape() collects) into triangles, line
// strips and dots, the way Processing's P3D renderer does. No graphics card
// here: the results are plain number lists the renderer uploads.
import {
  LINES,
  LINE_LOOP,
  LINE_STRIP,
  POINTS,
  POLYGON,
  QUADS,
  QUAD_STRIP,
  ROUND,
  TRIANGLES,
  TRIANGLE_FAN,
  TRIANGLE_STRIP,
  TWO_PI,
} from './constants';
import { toBytes } from './color';
import type { PMatrix3D } from './matrix';
import { triangulate } from './triangulate';

const FIRST_CAPACITY = 1024;
// Thinner lines get no corner joins, and neither do very long outlines (as in Processing).
const THINNEST_JOINED_LINE = 2;
const LONGEST_JOINED_OUTLINE = 5000;
const FEWEST_DOT_CORNERS = 20;
const MOST_DOT_CORNERS = 200;
const DOT_PIXELS_PER_CORNER = 10;

type List = Float32Array | Uint32Array | Int32Array;
function grown<T extends List>(list: T, wanted: number): T {
  if (wanted <= list.length) return list;
  const bigger = new (list.constructor as new (size: number) => T)(Math.max(wanted, list.length * 2));
  bigger.set(list as any);
  return bigger;
}

// Filled triangles: corners, and three indices per triangle.
export class Fills {
  positions = new Float32Array(FIRST_CAPACITY * 3);
  normals = new Float32Array(FIRST_CAPACITY * 3);
  texturePlaces = new Float32Array(FIRST_CAPACITY * 2);
  colors = new Uint32Array(FIRST_CAPACITY);
  ambients = new Uint32Array(FIRST_CAPACITY);
  speculars = new Uint32Array(FIRST_CAPACITY);
  emissives = new Uint32Array(FIRST_CAPACITY);
  shines = new Float32Array(FIRST_CAPACITY);
  indices = new Uint32Array(FIRST_CAPACITY * 3);
  count = 0;
  indexCount = 0;

  clear(): void {
    this.count = this.indexCount = 0;
  }
  reserve(corners: number, indices: number): void {
    const wanted = this.count + corners;
    if (wanted > this.colors.length) {
      this.positions = grown(this.positions, wanted * 3);
      this.normals = grown(this.normals, wanted * 3);
      this.texturePlaces = grown(this.texturePlaces, wanted * 2);
      this.colors = grown(this.colors, wanted);
      this.ambients = grown(this.ambients, wanted);
      this.speculars = grown(this.speculars, wanted);
      this.emissives = grown(this.emissives, wanted);
      this.shines = grown(this.shines, wanted);
    }
    this.indices = grown(this.indices, this.indexCount + indices);
  }
  triangle(a: number, b: number, c: number): void {
    const { indices } = this;
    indices[this.indexCount++] = a;
    indices[this.indexCount++] = b;
    indices[this.indexCount++] = c;
  }
}

// Lines: four corners each. The graphics card moves them apart by `directions`
// (towards the other end, and half the thickness), so a line keeps its width
// in pixels at any distance.
export class Lines {
  positions = new Float32Array(FIRST_CAPACITY * 3);
  directions = new Float32Array(FIRST_CAPACITY * 4);
  colors = new Uint32Array(FIRST_CAPACITY);
  indices = new Uint32Array(FIRST_CAPACITY * 2);
  count = 0;
  indexCount = 0;

  clear(): void {
    this.count = this.indexCount = 0;
  }
  reserve(corners: number, indices: number): void {
    const wanted = this.count + corners;
    if (wanted > this.colors.length) {
      this.positions = grown(this.positions, wanted * 3);
      this.directions = grown(this.directions, wanted * 4);
      this.colors = grown(this.colors, wanted);
    }
    this.indices = grown(this.indices, this.indexCount + indices);
  }
  corner(x: number, y: number, z: number, towardsX: number, towardsY: number, towardsZ: number, halfWidth: number, color: number): void {
    const at = this.count++;
    this.positions[at * 3] = x;
    this.positions[at * 3 + 1] = y;
    this.positions[at * 3 + 2] = z;
    this.directions[at * 4] = towardsX;
    this.directions[at * 4 + 1] = towardsY;
    this.directions[at * 4 + 2] = towardsZ;
    this.directions[at * 4 + 3] = halfWidth;
    this.colors[at] = color;
  }
  triangle(a: number, b: number, c: number): void {
    const { indices } = this;
    indices[this.indexCount++] = a;
    indices[this.indexCount++] = b;
    indices[this.indexCount++] = c;
  }
}

// Dots: a small fan that always faces the viewer; `offsets` are in pixels.
export class Dots {
  positions = new Float32Array(FIRST_CAPACITY * 3);
  offsets = new Float32Array(FIRST_CAPACITY * 2);
  colors = new Uint32Array(FIRST_CAPACITY);
  indices = new Uint32Array(FIRST_CAPACITY * 3);
  count = 0;
  indexCount = 0;

  clear(): void {
    this.count = this.indexCount = 0;
  }
  add(x: number, y: number, z: number, size: number, color: number, isRound: boolean): void {
    const corners = isRound
      ? Math.min(MOST_DOT_CORNERS, Math.max(FEWEST_DOT_CORNERS, Math.trunc((TWO_PI * size) / DOT_PIXELS_PER_CORNER)))
      : 4;
    const wanted = this.count + corners;
    if (wanted > this.colors.length) {
      this.positions = grown(this.positions, wanted * 3);
      this.offsets = grown(this.offsets, wanted * 2);
      this.colors = grown(this.colors, wanted);
    }
    this.indices = grown(this.indices, this.indexCount + (corners - 2) * 3);
    const first = this.count;
    const radius = isRound ? size / 2 : (size / 2) * Math.SQRT2;
    const turned = isRound ? 0 : Math.PI / 4;
    for (let i = 0; i < corners; i++) {
      const angle = turned + (i * TWO_PI) / corners;
      const at = this.count++;
      this.positions[at * 3] = x;
      this.positions[at * 3 + 1] = y;
      this.positions[at * 3 + 2] = z;
      this.offsets[at * 2] = Math.cos(angle) * radius;
      this.offsets[at * 2 + 1] = Math.sin(angle) * radius;
      this.colors[at] = color;
      if (i > 1) {
        this.indices[this.indexCount++] = first;
        this.indices[this.indexCount++] = at - 1;
        this.indices[this.indexCount++] = at;
      }
    }
  }
}

export interface Triangles {
  fills: Fills;
  lines: Lines;
  dots: Dots;
}

// What a corner looks like, set by fill(), stroke() and friends.
export interface CornerStyle {
  fillColor: number;
  strokeColor: number;
  strokeWeight: number;
  ambientColor: number;
  specularColor: number;
  emissiveColor: number;
  shininess: number;
}

// The corners collected between beginShape() and endShape().
export class Outline {
  kind = POLYGON;
  count = 0;
  x = new Float32Array(FIRST_CAPACITY);
  y = new Float32Array(FIRST_CAPACITY);
  z = new Float32Array(FIRST_CAPACITY);
  u = new Float32Array(FIRST_CAPACITY);
  v = new Float32Array(FIRST_CAPACITY);
  normals = new Float32Array(FIRST_CAPACITY * 3);
  fill = new Int32Array(FIRST_CAPACITY);
  stroke = new Int32Array(FIRST_CAPACITY);
  weight = new Float32Array(FIRST_CAPACITY);
  ambient = new Int32Array(FIRST_CAPACITY);
  specular = new Int32Array(FIRST_CAPACITY);
  emissive = new Int32Array(FIRST_CAPACITY);
  shine = new Float32Array(FIRST_CAPACITY);
  contourStarts: number[] = [];
  normalX = 0;
  normalY = 0;
  normalZ = 1;
  hasOwnNormals = false;

  begin(kind: number): void {
    this.kind = kind;
    this.count = 0;
    this.contourStarts.length = 0;
    this.normalX = this.normalY = 0;
    this.normalZ = 1;
    this.hasOwnNormals = false;
  }
  normal(x: number, y: number, z: number): void {
    this.normalX = x;
    this.normalY = y;
    this.normalZ = z;
    this.hasOwnNormals = true;
  }
  add(x: number, y: number, z: number, u: number, v: number, style: CornerStyle): void {
    const at = this.count++;
    if (at >= this.x.length) this.grow();
    this.x[at] = x;
    this.y[at] = y;
    this.z[at] = z;
    this.u[at] = u;
    this.v[at] = v;
    this.normals[at * 3] = this.normalX;
    this.normals[at * 3 + 1] = this.normalY;
    this.normals[at * 3 + 2] = this.normalZ;
    this.fill[at] = style.fillColor;
    this.stroke[at] = style.strokeColor;
    this.weight[at] = style.strokeWeight;
    this.ambient[at] = style.ambientColor;
    this.specular[at] = style.specularColor;
    this.emissive[at] = style.emissiveColor;
    this.shine[at] = style.shininess;
  }
  private grow(): void {
    const wanted = this.x.length * 2;
    for (const name of ['x', 'y', 'z', 'u', 'v', 'fill', 'stroke', 'weight', 'ambient', 'specular', 'emissive', 'shine'] as const) {
      (this as any)[name] = grown(this[name], wanted);
    }
    this.normals = grown(this.normals, wanted * 3);
  }
  // A copy that takes only the room it needs, for shapes that are kept.
  copy(): Outline {
    const kept = new Outline();
    Object.assign(kept, this);
    for (const name of ['x', 'y', 'z', 'u', 'v', 'fill', 'stroke', 'weight', 'ambient', 'specular', 'emissive', 'shine'] as const) {
      (kept as any)[name] = this[name].slice(0, Math.max(1, this.count));
    }
    kept.normals = this.normals.slice(0, Math.max(1, this.count) * 3);
    kept.contourStarts = this.contourStarts.slice();
    return kept;
  }

  // Appends this outline to `into`. `place` moves the corners (null: leave them).
  build(into: Triangles, place: PMatrix3D | null, hasFill: boolean, hasStroke: boolean, isClosed: boolean, strokeCap: number): void {
    const n = this.count;
    if (n === 0) return;
    if (this.kind === POINTS) {
      if (hasStroke) this.buildDots(into.dots, place, strokeCap);
      return;
    }
    const isLine = this.kind === LINES || this.kind === LINE_STRIP || this.kind === LINE_LOOP;
    if (hasFill && !isLine) this.buildFill(into.fills, place);
    if (hasStroke) this.buildLines(into.lines, place, isClosed);
  }

  private buildDots(into: Dots, place: PMatrix3D | null, strokeCap: number): void {
    const grows = place ? place.lengthScale() : 1;
    for (let i = 0; i < this.count; i++) {
      const x = this.x[i],
        y = this.y[i],
        z = this.z[i];
      const color = toBytes(this.stroke[i]);
      if (place)
        into.add(place.multX(x, y, z), place.multY(x, y, z), place.multZ(x, y, z), this.weight[i] * grows, color, strokeCap === ROUND);
      else into.add(x, y, z, this.weight[i], color, strokeCap === ROUND);
    }
  }

  private buildFill(into: Fills, place: PMatrix3D | null): void {
    const n = this.count;
    if (n < 3) return;
    const first = into.count;
    into.reserve(n, n * 6);
    if (!this.hasOwnNormals) this.flatNormals();
    const inverse = place ? place.get() : null;
    if (inverse && !inverse.invert()) inverse.reset();
    const { positions, normals } = into;
    for (let i = 0; i < n; i++) {
      const at = first + i;
      const x = this.x[i],
        y = this.y[i],
        z = this.z[i];
      const nx = this.normals[i * 3],
        ny = this.normals[i * 3 + 1],
        nz = this.normals[i * 3 + 2];
      if (place) {
        positions[at * 3] = place.multX(x, y, z);
        positions[at * 3 + 1] = place.multY(x, y, z);
        positions[at * 3 + 2] = place.multZ(x, y, z);
        normals[at * 3] = nx * inverse.m00 + ny * inverse.m10 + nz * inverse.m20;
        normals[at * 3 + 1] = nx * inverse.m01 + ny * inverse.m11 + nz * inverse.m21;
        normals[at * 3 + 2] = nx * inverse.m02 + ny * inverse.m12 + nz * inverse.m22;
      } else {
        positions[at * 3] = x;
        positions[at * 3 + 1] = y;
        positions[at * 3 + 2] = z;
        normals[at * 3] = nx;
        normals[at * 3 + 1] = ny;
        normals[at * 3 + 2] = nz;
      }
      into.texturePlaces[at * 2] = this.u[i];
      into.texturePlaces[at * 2 + 1] = this.v[i];
      into.colors[at] = toBytes(this.fill[i]);
      into.ambients[at] = toBytes(this.ambient[i]);
      into.speculars[at] = toBytes(this.specular[i]);
      into.emissives[at] = toBytes(this.emissive[i]);
      into.shines[at] = this.shine[i];
    }
    into.count += n;
    switch (this.kind) {
      case TRIANGLES:
        for (let i = 0; i + 2 < n; i += 3) into.triangle(first + i, first + i + 1, first + i + 2);
        break;
      case TRIANGLE_FAN:
        for (let i = 1; i + 1 < n; i++) into.triangle(first, first + i, first + i + 1);
        break;
      case TRIANGLE_STRIP:
        for (let i = 0; i + 2 < n; i++) {
          if (i % 2 === 0) into.triangle(first + i, first + i + 1, first + i + 2);
          else into.triangle(first + i + 1, first + i, first + i + 2);
        }
        break;
      case QUADS:
        for (let i = 0; i + 3 < n; i += 4) {
          into.triangle(first + i, first + i + 1, first + i + 2);
          into.triangle(first + i + 2, first + i + 3, first + i);
        }
        break;
      case QUAD_STRIP:
        for (let i = 0; i + 3 < n; i += 2) {
          into.triangle(first + i, first + i + 1, first + i + 3);
          into.triangle(first + i, first + i + 3, first + i + 2);
        }
        break;
      default:
        triangulate(this, into, first);
    }
  }

  // Without normal() calls each face gets its own direction.
  private flatNormals(): void {
    const n = this.count;
    switch (this.kind) {
      case TRIANGLES:
        for (let i = 0; i + 2 < n; i += 3) this.face(i, i + 1, i + 2);
        break;
      case TRIANGLE_FAN:
        for (let i = 1; i + 1 < n; i++) this.face(0, i, i + 1);
        break;
      case TRIANGLE_STRIP:
        for (let i = 0; i + 2 < n; i++) i % 2 === 0 ? this.face(i, i + 1, i + 2) : this.face(i + 1, i, i + 2);
        break;
      case QUADS:
        for (let i = 0; i + 3 < n; i += 4) (this.face(i, i + 1, i + 2), this.face(i + 2, i + 3, i));
        break;
      case QUAD_STRIP:
        for (let i = 0; i + 3 < n; i += 2) (this.face(i, i + 1, i + 3), this.face(i, i + 3, i + 2));
        break;
      default: {
        this.face(0, 1, 2);
        for (let i = 3; i < n; i++) this.normals.copyWithin(i * 3, 0, 3);
      }
    }
  }
  private face(a: number, b: number, c: number): void {
    const { x, y, z, normals } = this;
    const px = x[c] - x[b],
      py = y[c] - y[b],
      pz = z[c] - z[b];
    const qx = x[a] - x[b],
      qy = y[a] - y[b],
      qz = z[a] - z[b];
    let nx = py * qz - qy * pz,
      ny = pz * qx - qz * px,
      nz = px * qy - qx * py;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    for (const i of [a, b, c]) {
      normals[i * 3] = nx;
      normals[i * 3 + 1] = ny;
      normals[i * 3 + 2] = nz;
    }
  }

  private buildLines(into: Lines, place: PMatrix3D | null, isClosed: boolean): void {
    const n = this.count;
    pen.start(this, into, place);
    switch (this.kind) {
      case LINES:
        for (let i = 0; i + 1 < n; i += 2) pen.path(i, i + 1);
        break;
      case LINE_STRIP:
        pen.run(0, n, false);
        break;
      case LINE_LOOP:
        pen.run(0, n, true);
        break;
      case TRIANGLES:
        for (let i = 0; i + 2 < n; i += 3) pen.path(i, i + 1, i + 2, i);
        break;
      case TRIANGLE_FAN:
        for (let i = 1; i + 1 < n; i++) pen.path(0, i, i + 1, 0);
        break;
      case TRIANGLE_STRIP:
        for (let i = 0; i + 2 < n; i++) pen.path(i, i + 1, i + 2, i);
        break;
      case QUADS:
        for (let i = 0; i + 3 < n; i += 4) pen.path(i, i + 1, i + 2, i + 3, i);
        break;
      case QUAD_STRIP:
        for (let i = 0; i + 3 < n; i += 2) pen.path(i, i + 1, i + 3, i + 2, i);
        break;
      default: {
        const starts = [0, ...this.contourStarts, n];
        for (let part = 0; part + 1 < starts.length; part++) pen.run(starts[part], starts[part + 1], isClosed || starts.length > 2);
      }
    }
  }
}

// Draws connected lines from corner to corner, with a filled-in join between them.
class Pen {
  private outline!: Outline;
  private into!: Lines;
  private place: PMatrix3D | null = null;
  private grows = 1;
  private joins = false;
  private previousEnd = -1;
  private at = [0, 0, 0, 0, 0, 0];

  start(outline: Outline, into: Lines, place: PMatrix3D | null): void {
    this.outline = outline;
    this.into = into;
    this.place = place;
    this.grows = place ? place.lengthScale() : 1;
    this.joins = outline.weight[0] * this.grows >= THINNEST_JOINED_LINE && outline.count <= LONGEST_JOINED_OUTLINE;
  }
  path(...corners: number[]): void {
    this.previousEnd = -1;
    for (let i = 1; i < corners.length; i++) this.segment(corners[i - 1], corners[i]);
  }
  run(from: number, to: number, isClosed: boolean): void {
    if (to - from < 2) return;
    this.previousEnd = -1;
    const firstCorner = this.into.count;
    for (let i = from + 1; i < to; i++) this.segment(i - 1, i);
    if (!isClosed) return;
    this.segment(to - 1, from);
    if (this.joins) this.join(from, firstCorner);
  }
  private segment(from: number, to: number): void {
    const { outline, into, place, at } = this;
    into.reserve(5, 12);
    this.locate(from, 0, place);
    this.locate(to, 3, place);
    const first = into.count;
    if (this.previousEnd >= 0 && this.joins) this.join(from, first + 1);
    const start = into.count;
    const [ax, ay, az, bx, by, bz] = at;
    const startHalf = (outline.weight[from] * this.grows) / 2;
    const endHalf = (outline.weight[to] * this.grows) / 2;
    const startColor = toBytes(outline.stroke[from]);
    const endColor = toBytes(outline.stroke[to]);
    into.corner(ax, ay, az, bx - ax, by - ay, bz - az, startHalf, startColor);
    into.corner(ax, ay, az, bx - ax, by - ay, bz - az, -startHalf, startColor);
    into.corner(bx, by, bz, ax - bx, ay - by, az - bz, -endHalf, endColor);
    into.corner(bx, by, bz, ax - bx, ay - by, az - bz, endHalf, endColor);
    into.triangle(start, start + 1, start + 2);
    into.triangle(start + 2, start + 1, start + 3);
    this.previousEnd = start + 2;
  }
  // Fills the wedge between the last line's end and the next line's start.
  private join(corner: number, nextStart: number): void {
    const { into, at } = this;
    into.reserve(1, 6);
    this.locate(corner, 0, this.place);
    const middle = into.count;
    into.corner(at[0], at[1], at[2], 0, 0, 0, 0, toBytes(this.outline.stroke[corner]));
    into.triangle(middle, this.previousEnd, nextStart);
    into.triangle(middle, this.previousEnd + 1, nextStart + 1);
  }
  private locate(corner: number, slot: number, place: PMatrix3D | null): void {
    const x = this.outline.x[corner],
      y = this.outline.y[corner],
      z = this.outline.z[corner];
    this.at[slot] = place ? place.multX(x, y, z) : x;
    this.at[slot + 1] = place ? place.multY(x, y, z) : y;
    this.at[slot + 2] = place ? place.multZ(x, y, z) : z;
  }
}
const pen = new Pen();
