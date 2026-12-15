// HudRoundRect - rounded HUD boxes without per-frame garbage.
//
// Why: rect(x, y, w, h, radius) with a fill goes through Processing's GLU
// polygon tessellator on every call, which allocates several objects per
// outline point. The HUD draws a handful of these boxes every frame on every
// scene, about 45 MB/s of garbage at 144 Hz (scripts/docker.sh alloc), which
// feeds the garbage-collection pauses that drop frames.
//
// How: the first time a box of a given size and style is drawn, build it once
// as a retained PShape (Processing's own createShape(RECT...), so the same
// tessellation and the same corners) and keep it. Later frames only move and
// draw it. Slots are compared field by field, so a cache hit allocates
// nothing. Boxes whose size changes every frame (a level bar) would just churn
// the cache: draw those with plain rect().
//
// Use: hudRoundRect(g, x, y, w, h, radius) in place of g.rect(x, y, w, h, radius).
// Falls back to rect() for anything it does not handle (non-CORNER rectMode,
// non-OpenGL renderer), so it is always safe to call.

final HudRoundRectCache hudRoundRects = new HudRoundRectCache();

void hudRoundRect(PGraphics target, float x, float y, float w, float h, float radius) {
  hudRoundRects.draw(target, x, y, w, h, radius);
}

void hudRoundRect(float x, float y, float w, float h, float radius) {
  hudRoundRects.draw(g, x, y, w, h, radius);
}

class HudRoundRectCache {
  // Distinct boxes on screen at once (every badge, panel and menu row style).
  // More than this only costs a rebuild, never a wrong picture.
  static final int SLOT_COUNT = 48;
  static final int OPAQUE_ALPHA = 255;

  final PGraphics[] owner     = new PGraphics[SLOT_COUNT];
  final float[]     width     = new float[SLOT_COUNT];
  final float[]     height    = new float[SLOT_COUNT];
  final float[]     radius    = new float[SLOT_COUNT];
  final boolean[]   hasFill   = new boolean[SLOT_COUNT];
  final int[]       fillColor = new int[SLOT_COUNT];
  final boolean[]   hasStroke = new boolean[SLOT_COUNT];
  final int[]       strokeColor  = new int[SLOT_COUNT];
  final float[]     strokeWeight = new float[SLOT_COUNT];
  final PShape[]    shape     = new PShape[SLOT_COUNT];
  final long[]      lastUsed  = new long[SLOT_COUNT];
  long useCounter = 0;
  int builds = 0;   // how many shapes were made (a number that keeps climbing = churn)

  void draw(PGraphics target, float x, float y, float w, float h, float r) {
    // A see-through outline draws its corner joins slightly differently as a
    // retained shape (a few single pixels per box), so those keep rect():
    // only opaque outlines and no-outline boxes are cached, which match rect()
    // pixel for pixel (checked side by side in the Docker toolchain).
    boolean seeThroughStroke = target.stroke && (target.strokeColor >>> 24) != OPAQUE_ALPHA;
    if (!(target instanceof PGraphicsOpenGL) || target.rectMode != CORNER || w <= 0 || h <= 0 || seeThroughStroke) {
      target.rect(x, y, w, h, r);
      return;
    }
    int slot = find(target, w, h, r);
    if (slot < 0) slot = build(target, w, h, r);
    lastUsed[slot] = ++useCounter;
    target.shape(shape[slot], x, y);
  }

  int find(PGraphics target, float w, float h, float r) {
    for (int i = 0; i < SLOT_COUNT; i++) {
      if (shape[i] != null && owner[i] == target && width[i] == w && height[i] == h && radius[i] == r
          && hasFill[i] == target.fill && hasStroke[i] == target.stroke
          && (!target.fill || fillColor[i] == target.fillColor)
          && (!target.stroke || (strokeColor[i] == target.strokeColor && strokeWeight[i] == target.strokeWeight))) {
        return i;
      }
    }
    return -1;
  }

  int build(PGraphics target, float w, float h, float r) {
    int slot = 0;
    for (int i = 0; i < SLOT_COUNT; i++) {
      if (shape[i] == null) { slot = i; break; }
      if (lastUsed[i] < lastUsed[slot]) slot = i;
    }
    // The shape copies the target's current fill and stroke when it is made.
    shape[slot]        = target.createShape(RECT, 0, 0, w, h, r);
    owner[slot]        = target;
    width[slot]        = w;
    height[slot]       = h;
    radius[slot]       = r;
    hasFill[slot]      = target.fill;
    fillColor[slot]    = target.fillColor;
    hasStroke[slot]    = target.stroke;
    strokeColor[slot]  = target.strokeColor;
    strokeWeight[slot] = target.strokeWeight;
    builds++;
    return slot;
  }

  // A buffer that is replaced (window resize, scene buffer recreated) must
  // not keep old shapes alive or match a new buffer by accident.
  void forget(PGraphics target) {
    for (int i = 0; i < SLOT_COUNT; i++) if (owner[i] == target) { shape[i] = null; owner[i] = null; }
  }
}

// A rounded bar whose width changes every frame (a level meter), so it cannot
// be cached: built from pieces Processing draws without the tessellator
// (plain rects, and circles drawn as triangle fans). Pieces overlap, so this
// is only exact for an opaque fill with no outline; anything else uses rect().
void hudRoundBar(float x, float y, float w, float h, float radius) {
  PGraphics target = g;
  boolean opaqueFillOnly = target.fill && !target.stroke
                        && (target.fillColor >>> 24) == HudRoundRectCache.OPAQUE_ALPHA;
  float r = min(radius, min(w, h) / 2);
  if (!opaqueFillOnly || target.rectMode != CORNER || r <= 0) {
    target.rect(x, y, w, h, radius);
    return;
  }
  int savedEllipseMode = target.ellipseMode;
  target.ellipseMode(CENTER);
  float diameter = r * 2;
  target.rect(x + r, y, w - diameter, h);                    // middle, full height
  target.rect(x, y + r, r, h - diameter);                    // left edge between the corners
  target.rect(x + w - r, y + r, r, h - diameter);            // right edge between the corners
  target.ellipse(x + r, y + r, diameter, diameter);          // the four corners
  target.ellipse(x + w - r, y + r, diameter, diameter);
  target.ellipse(x + r, y + h - r, diameter, diameter);
  target.ellipse(x + w - r, y + h - r, diameter, diameter);
  target.ellipseMode(savedEllipseMode);
}
