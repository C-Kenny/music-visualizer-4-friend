// Fills free-form polygons. Simple ones become a fan; stars, dents and holes go
// through libtess, a port of the GLU tessellator the desktop version uses.
import libtess from 'libtess';
import type { Fills, Outline } from './geometry';

export function triangulate(outline: Outline, into: Fills, first: number): void {
  const n = outline.count;
  if (outline.contourStarts.length === 0 && isConvex(outline)) {
    for (let i = 1; i + 1 < n; i++) into.triangle(first, first + i, first + i + 1);
    return;
  }
  target = into;
  corners.length = 0;
  const starts = [0, ...outline.contourStarts, n];
  tessellator ??= makeTessellator();
  if (isFlat(outline)) tessellator.gluTessNormal(0, 0, 1);
  else tessellator.gluTessNormal(0, 0, 0);
  tessellator.gluTessBeginPolygon(null);
  for (let part = 0; part + 1 < starts.length; part++) {
    tessellator.gluTessBeginContour();
    for (let i = starts[part]; i < starts[part + 1]; i++) {
      // A corner at no place at all (0 / 0 in a scene) would stop the whole picture.
      if (Number.isNaN(outline.x[i] + outline.y[i] + outline.z[i])) continue;
      // Double precision copies: libtess gives up on corners it cannot tell apart.
      tessellator.gluTessVertex([outline.x[i], outline.y[i], outline.z[i]], first + i);
    }
    tessellator.gluTessEndContour();
  }
  tessellator.gluTessEndPolygon();
  into.reserve(0, corners.length);
  for (let i = 0; i + 2 < corners.length; i += 3) into.triangle(corners[i], corners[i + 1], corners[i + 2]);
}

let target: Fills;
const corners: number[] = [];
let tessellator: any = null;

function makeTessellator(): any {
  const made = new libtess.GluTesselator();
  const { gluEnum, windingRule } = libtess;
  made.gluTessProperty(gluEnum.GLU_TESS_WINDING_RULE, windingRule.GLU_TESS_WINDING_NONZERO);
  made.gluTessCallback(gluEnum.GLU_TESS_VERTEX, (corner: number) => corners.push(corner));
  made.gluTessCallback(gluEnum.GLU_TESS_BEGIN, () => {});
  made.gluTessCallback(gluEnum.GLU_TESS_EDGE_FLAG, () => {}); // asks for plain triangles, no fans or strips
  made.gluTessCallback(gluEnum.GLU_TESS_ERROR, () => {});
  made.gluTessCallback(gluEnum.GLU_TESS_COMBINE, addCrossing);
  return made;
}

// Two edges cross: make a corner there, mixed from the edges' ends. The place
// is mixed from the placed corners, so it is right whatever matrix was used.
function addCrossing(_at: number[], from: number[], shares: number[]): number {
  target.reserve(1, 0);
  const made = target.count++;
  const mix = (list: Float32Array, size: number) => {
    for (let part = 0; part < size; part++) {
      let sum = 0;
      for (let i = 0; i < 4; i++) if (shares[i]) sum += list[from[i] * size + part] * shares[i];
      list[made * size + part] = sum;
    }
  };
  mix(target.positions, 3);
  mix(target.normals, 3);
  mix(target.texturePlaces, 2);
  mix(target.shines, 1);
  for (const list of [target.colors, target.ambients, target.speculars, target.emissives]) {
    let mixed = 0;
    for (let shift = 0; shift < 32; shift += 8) {
      let sum = 0;
      for (let i = 0; i < 4; i++) if (shares[i]) sum += ((list[from[i]] >>> shift) & 255) * shares[i];
      mixed |= Math.min(255, sum) << shift;
    }
    list[made] = mixed;
  }
  return made;
}

function isFlat(outline: Outline): boolean {
  for (let i = 1; i < outline.count; i++) if (outline.z[i] !== outline.z[0]) return false;
  return true;
}

// Always turning the same way, and going round only once.
function isConvex(outline: Outline): boolean {
  const { x, y, count: n } = outline;
  if (n <= 3) return true;
  if (!isFlat(outline)) return false;
  let turning = 0;
  let sidewaysFlips = 0;
  let lastSideways = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n,
      k = (i + 2) % n;
    const ax = x[j] - x[i],
      ay = y[j] - y[i];
    const turn = ax * (y[k] - y[j]) - ay * (x[k] - x[j]);
    if (turn !== 0) {
      if (turning !== 0 && turn > 0 !== turning > 0) return false;
      turning = turn;
    }
    if (ax !== 0) {
      if (lastSideways !== 0 && ax > 0 !== lastSideways > 0 && ++sidewaysFlips > 2) return false;
      lastSideways = ax;
    }
  }
  return true;
}
