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
class GarbageFreeBezierFill {
  // Outline points per bezier segment is pg.bezierDetail (Processing default
  // 20); this many fit before the buffers grow (they grow once, not per frame).
  static final int STARTING_POINT_CAPACITY = 64;

  float[] pointX = new float[STARTING_POINT_CAPACITY];
  float[] pointY = new float[STARTING_POINT_CAPACITY];
  int pointCount = 0;

  // Processing's bezier basis (PGraphics.bezierBasisMatrix) times its forward
  // differencing matrix (PGraphics.splineForward), rebuilt when the detail
  // changes, like PGraphics.bezierDetail().
  final PMatrix3D bezierBasis = new PMatrix3D(-1,  3, -3,  1,
                                               3, -6,  3,  0,
                                              -3,  3,  0,  0,
                                               1,  0,  0,  0);
  final PMatrix3D stepMatrix = new PMatrix3D();
  int stepMatrixDetail = -1;

  void beginOutline(float startX, float startY) {
    pointCount = 0;
    addPoint(startX, startY);
  }

  // Appends the points Processing would make for bezierVertex(...) from the
  // last point, with the same arithmetic as PGraphicsOpenGL's tessellator
  // (Tessellator.addBezierVertex), so the outline is the one it would draw.
  void bezierTo(PGraphics pg, float control1X, float control1Y,
                float control2X, float control2Y, float endX, float endY) {
    int detail = pg.bezierDetail;
    prepareStepMatrix(detail);
    PMatrix3D m = stepMatrix;
    float x1 = pointX[pointCount - 1];
    float y1 = pointY[pointCount - 1];
    float xStep1 = m.m10 * x1 + m.m11 * control1X + m.m12 * control2X + m.m13 * endX;
    float xStep2 = m.m20 * x1 + m.m21 * control1X + m.m22 * control2X + m.m23 * endX;
    float xStep3 = m.m30 * x1 + m.m31 * control1X + m.m32 * control2X + m.m33 * endX;
    float yStep1 = m.m10 * y1 + m.m11 * control1Y + m.m12 * control2Y + m.m13 * endY;
    float yStep2 = m.m20 * y1 + m.m21 * control1Y + m.m22 * control2Y + m.m23 * endY;
    float yStep3 = m.m30 * y1 + m.m31 * control1Y + m.m32 * control2Y + m.m33 * endY;
    for (int step = 0; step < detail; step++) {
      x1 += xStep1; xStep1 += xStep2; xStep2 += xStep3;
      y1 += yStep1; yStep1 += yStep2; yStep2 += yStep3;
      addPoint(x1, y1);
    }
  }

  // The outline as a fan from its first point. Exact only for a CONVEX
  // outline (every triangle from the first point stays inside, none overlap).
  void fillConvexOutline(PGraphics pg) {
    pg.beginShape(TRIANGLE_FAN);
    for (int i = 0; i < pointCount; i++) pg.vertex(pointX[i], pointY[i]);
    pg.endShape();
  }

  // The outline as a strip between its first half and its second half walked
  // backwards. Exact for an outline that goes out along one side and back
  // along the other (point i faces point count-1-i) with both sides moving the
  // same way across, like a petal or leaf: each strip step is one slice of the
  // area, and no two slices overlap.
  void fillTwoSidedOutline(PGraphics pg) {
    pg.beginShape(TRIANGLE_STRIP);
    for (int i = 0, j = pointCount - 1; i <= j; i++, j--) {
      pg.vertex(pointX[i], pointY[i]);
      if (j != i) pg.vertex(pointX[j], pointY[j]);
    }
    pg.endShape();
  }

  void prepareStepMatrix(int detail) {
    if (detail == stepMatrixDetail) return;
    stepMatrixDetail = detail;
    // Same as PGraphics.splineForward(detail, matrix) then matrix.apply(basis).
    float f = 1.0f / detail;
    float ff = f * f;
    float fff = ff * f;
    stepMatrix.set(0,        0,      0, 1,
                   fff,      ff,     f, 0,
                   6 * fff,  2 * ff, 0, 0,
                   6 * fff,  0,      0, 0);
    stepMatrix.apply(bezierBasis);
  }

  void addPoint(float x, float y) {
    if (pointCount == pointX.length) {
      pointX = expand(pointX);
      pointY = expand(pointY);
    }
    pointX[pointCount] = x;
    pointY[pointCount] = y;
    pointCount++;
  }
}
