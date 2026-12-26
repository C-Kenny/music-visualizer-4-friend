import { PGraphics, PMatrix3D, TRIANGLE_FAN, TRIANGLE_STRIP } from '../processing/index';

// GarbageFreeBezierFill - fills bezier outlines without Processing's polygon
// tessellator, which makes garbage on every call.
//
// Why: a filled beginShape() / bezier() goes through the GLU tessellator
// (jogamp.opengl.glu), which allocates a GLUvertex, GLUhalfEdge and a double[]
// copy for every outline point, every frame. HeartGridScene made 3.5 MB of
// garbage per frame this way and VoidBloomScene 1 MB, so 500 MB/s at 144 Hz:
// a garbage-collection pause every second or two, each long enough to drop a
// frame (scripts/docker.sh alloc measures it).
//
// How: compute the outline points exactly as Processing does (same forward
// differencing, same float arithmetic, same pg.bezierDetail) into reusable
// arrays, then draw the same area as plain triangles (TRIANGLE_FAN or
// TRIANGLE_STRIP), which Processing draws without the tessellator. Only for
// shapes whose area those triangles cover exactly once (see each method), so
// translucent fills blend the same. Strokes are not drawn here: draw them with
// the usual noFill() call, which never touches the tessellator either.
export class GarbageFreeBezierFill {
  // Outline points per bezier segment is pg.bezierDetail (Processing default
  // 20); this many fit before the buffers grow (they grow once, not per frame).
  static readonly STARTING_POINT_CAPACITY = 64;

  pointX: Float32Array = new Float32Array(GarbageFreeBezierFill.STARTING_POINT_CAPACITY);
  pointY: Float32Array = new Float32Array(GarbageFreeBezierFill.STARTING_POINT_CAPACITY);
  pointCount = 0;

  // Processing's bezier basis (PGraphics.bezierBasisMatrix) times its forward
  // differencing matrix (PGraphics.splineForward), rebuilt when the detail
  // changes, like PGraphics.bezierDetail().
  readonly bezierBasis = new PMatrix3D(-1, 3, -3, 1, 3, -6, 3, 0, -3, 3, 0, 0, 1, 0, 0, 0);
  readonly stepMatrix = new PMatrix3D();
  stepMatrixDetail = -1;

  beginOutline(startX: number, startY: number): void {
    this.pointCount = 0;
    this.addPoint(startX, startY);
  }

  // Appends the points Processing would make for bezierVertex(...) from the
  // last point, with the same arithmetic as PGraphicsOpenGL's tessellator
  // (Tessellator.addBezierVertex), so the outline is the one it would draw.
  bezierTo(pg: PGraphics, control1X: number, control1Y: number, control2X: number, control2Y: number, endX: number, endY: number): void {
    const detail = pg.bezierDetailNow;
    this.prepareStepMatrix(pg.bezierDetailNow);
    const m = this.stepMatrix;
    let x1 = this.pointX[this.pointCount - 1];
    let y1 = this.pointY[this.pointCount - 1];
    let xStep1 = m.m10 * x1 + m.m11 * control1X + m.m12 * control2X + m.m13 * endX;
    let xStep2 = m.m20 * x1 + m.m21 * control1X + m.m22 * control2X + m.m23 * endX;
    const xStep3 = m.m30 * x1 + m.m31 * control1X + m.m32 * control2X + m.m33 * endX;
    let yStep1 = m.m10 * y1 + m.m11 * control1Y + m.m12 * control2Y + m.m13 * endY;
    let yStep2 = m.m20 * y1 + m.m21 * control1Y + m.m22 * control2Y + m.m23 * endY;
    const yStep3 = m.m30 * y1 + m.m31 * control1Y + m.m32 * control2Y + m.m33 * endY;
    for (let step = 0; step < detail; step++) {
      x1 += xStep1;
      xStep1 += xStep2;
      xStep2 += xStep3;
      y1 += yStep1;
      yStep1 += yStep2;
      yStep2 += yStep3;
      this.addPoint(x1, y1);
    }
  }

  // The outline as a fan from its first point. Exact only for a CONVEX
  // outline (every triangle from the first point stays inside, none overlap).
  fillConvexOutline(pg: PGraphics): void {
    pg.beginShape(TRIANGLE_FAN);
    for (let i = 0; i < this.pointCount; i++) pg.vertex(this.pointX[i], this.pointY[i]);
    pg.endShape();
  }

  // The outline as a strip between its first half and its second half walked
  // backwards. Exact for an outline that goes out along one side and back
  // along the other (point i faces point count-1-i) with both sides moving the
  // same way across, like a petal or leaf: each strip step is one slice of the
  // area, and no two slices overlap.
  fillTwoSidedOutline(pg: PGraphics): void {
    pg.beginShape(TRIANGLE_STRIP);
    for (let i = 0, j = this.pointCount - 1; i <= j; i++, j--) {
      pg.vertex(this.pointX[i], this.pointY[i]);
      if (j !== i) pg.vertex(this.pointX[j], this.pointY[j]);
    }
    pg.endShape();
  }

  prepareStepMatrix(detail: number): void {
    if (detail === this.stepMatrixDetail) return;
    this.stepMatrixDetail = detail;
    // Same as PGraphics.splineForward(detail, matrix) then matrix.apply(basis).
    const f = 1.0 / detail;
    const ff = f * f;
    const fff = ff * f;
    this.stepMatrix.set(0, 0, 0, 1, fff, ff, f, 0, 6 * fff, 2 * ff, 0, 0, 6 * fff, 0, 0, 0);
    this.stepMatrix.apply(this.bezierBasis);
  }

  addPoint(x: number, y: number): void {
    if (this.pointCount === this.pointX.length) {
      this.pointX = twiceAsLong(this.pointX);
      this.pointY = twiceAsLong(this.pointY);
    }
    this.pointX[this.pointCount] = x;
    this.pointY[this.pointCount] = y;
    this.pointCount++;
  }
}

function twiceAsLong(list: Float32Array): Float32Array {
  const longer = new Float32Array(list.length * 2);
  longer.set(list);
  return longer;
}
