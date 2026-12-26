import { app } from '../core/app';
import { PGraphics, PShape, TRIANGLES, fileExists, int, loadStrings, max, split, splitTokens, sqrt } from '../processing/index';

// TDKRig - the mesh loader for the They Dont Know party diorama.
//
// Blender exports Y-up triangles with baked light in their vertex colours
// (v x y z r g b). Processing's loadShape() drops those colours, so this
// reads the OBJ text itself, once in warmUp(), and stores the colours and
// normals in a PShape. Nothing is parsed or allocated during the show.
//
// Files marked "local" in theydontknow.json are relative to a pivot (a
// figure's feet or an arm's shoulder); the scene places them with matrix
// transforms. Files in world coordinates are merged into one static PShape
// to keep draw calls low.
//
// The "party" attribute tells the shader what a vertex is: 0 = solid surface,
// 1 = something that glows by itself (bulbs, speaker LEDs), 2 = floor,
// 4 = disco ball. Its second number is a per-part seed for the sparkle.

export class TDKMeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colours: number[] = [];
  readonly party: number[] = [];

  kind = 0;
  seed = 0;

  use(kind: number, seed: number): void {
    this.kind = kind;
    this.seed = seed;
  }

  vertexCount(): number {
    return int(this.positions.length / 3);
  }

  corner(x: number, y: number, z: number, nx: number, ny: number, nz: number, red: number, green: number, blue: number): void {
    this.positions.push(x);
    this.positions.push(y);
    this.positions.push(z);
    this.normals.push(nx);
    this.normals.push(ny);
    this.normals.push(nz);
    this.colours.push(red);
    this.colours.push(green);
    this.colours.push(blue);
    this.party.push(this.kind);
    this.party.push(this.seed);
  }

  // Only used when a file has no vn lines; the OBJ generator always writes one
  // normal per vertex, so this is a safety net rather than the normal path.
  triangle(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    red: number,
    green: number,
    blue: number,
  ): void {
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
    this.corner(ax, ay, az, nx, ny, nz, red, green, blue);
    this.corner(bx, by, bz, nx, ny, nz, red, green, blue);
    this.corner(cx, cy, cz, nx, ny, nz, red, green, blue);
  }

  build(pg: PGraphics): PShape {
    const mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    const count = this.vertexCount();
    for (let i = 0; i < count; i++) {
      const three = i * 3;
      const two = i * 2;
      mesh.fill(this.colours[three] * 255, this.colours[three + 1] * 255, this.colours[three + 2] * 255);
      mesh.normal(this.normals[three], this.normals[three + 1], this.normals[three + 2]);
      mesh.attrib('party', this.party[two], this.party[two + 1]);
      mesh.vertex(this.positions[three], this.positions[three + 1], this.positions[three + 2]);
    }
    mesh.endShape();
    return mesh;
  }

  // Append one Blender OBJ. Returns false when the file is missing, so a
  // partial asset drop cannot crash the sketch on startup.
  appendObj(path: string): boolean {
    const rows = !fileExists(path) ? null : loadStrings(path);
    if (rows == null) return false;
    const points = [];
    const pointColours = [];
    const pointNormals = [];
    for (const row of rows) {
      if (row.startsWith('v ')) {
        const f = splitTokens(row);
        points.push(parseFloat(f[1]));
        points.push(parseFloat(f[2]));
        points.push(parseFloat(f[3]));
        const coloured = f.length >= 7;
        pointColours.push(coloured ? parseFloat(f[4]) : 0.5);
        pointColours.push(coloured ? parseFloat(f[5]) : 0.5);
        pointColours.push(coloured ? parseFloat(f[6]) : 0.5);
      } else if (row.startsWith('vn ')) {
        const f = splitTokens(row);
        pointNormals.push(parseFloat(f[1]));
        pointNormals.push(parseFloat(f[2]));
        pointNormals.push(parseFloat(f[3]));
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
        // Fan triangulation; the generator writes triangles only.
        for (let i = 1; i + 1 < corners; i++) {
          const tri: Int32Array = Int32Array.of(0, i, i + 1);
          const smooth = normalIndex[0] >= 0 && normalIndex[i] >= 0 && normalIndex[i + 1] >= 0;
          if (!smooth) {
            const a = vertexIndex[0] * 3;
            const b = vertexIndex[i] * 3;
            const c = vertexIndex[i + 1] * 3;
            this.triangle(
              points[a],
              points[a + 1],
              points[a + 2],
              points[b],
              points[b + 1],
              points[b + 2],
              points[c],
              points[c + 1],
              points[c + 2],
              pointColours[a],
              pointColours[a + 1],
              pointColours[a + 2],
            );
            continue;
          }
          for (const k of tri) {
            const v = vertexIndex[k] * 3;
            const n = normalIndex[k] * 3;
            this.corner(
              points[v],
              points[v + 1],
              points[v + 2],
              pointNormals[n],
              pointNormals[n + 1],
              pointNormals[n + 2],
              pointColours[v],
              pointColours[v + 1],
              pointColours[v + 2],
            );
          }
        }
      }
    }
    return true;
  }

  // OBJ counts from 1; negative numbers count back from the latest entry.
  objIndex(field: string, countSoFar: number): number {
    const number_ = int(field);
    return number_ < 0 ? countSoFar + number_ : number_ - 1;
  }
}

// One figure from the manifest: position on the floor (x, z), facing, size and
// its own place in the dance so the crowd never moves in lockstep.
export class TDKFigure {
  variant!: string;
  x = 0;
  z = 0;
  yaw = 0;
  scale = 0;
  phase = 0;

  constructor(variant: string, x: number, z: number, yaw: number, scale: number, phase: number) {
    this.variant = variant;
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.scale = scale;
    this.phase = phase;
  }
}
