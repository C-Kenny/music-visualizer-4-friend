// Building 3D shapes on a background thread, so the startup screen never
// freezes while heavy scenes prepare. See documentation/background_loading.md.
//
// A shape's slow part is Java work in Processing: adding the corners and
// cutting them into triangles ("tessellating"). Every PShape does that with
// its renderer's one Tessellator, so two threads must never build through the
// same renderer. The background thread therefore gets its own renderer, a
// tiny offscreen one that is never drawn into; the shapes it builds draw
// normally into any other renderer. The first draw then only uploads the
// finished triangles to the graphics card, which is quick.
//
// Measured in Docker on Processing 4.5.2 (100,000 triangles): built on the
// draw thread 272 ms of frozen frames; built here, 30 ms on the draw thread.

PGraphics backgroundShapeOwner;   // made on the draw thread, then used by the background thread only

// Call on the draw thread before the background thread starts: the renderer
// needs one beginDraw() there to get its OpenGL handle.
void makeBackgroundShapeOwner() {
  if (backgroundShapeOwner != null) return;
  backgroundShapeOwner = createGraphics(8, 8, P3D);
  backgroundShapeOwner.beginDraw();
  backgroundShapeOwner.endDraw();
}

// Cut a finished shape into triangles now, on this thread, instead of on its
// first draw. Processing keeps that step to itself, so it is reached by
// reflection. Failing is always safe: the shape is marked to tessellate again
// and its first draw on the draw thread does it, as before this file existed
// (slower, never broken). updateTessellation runs tessellate, aggregate and
// initModified, then asks for buffers; an exception half way would leave a
// shape that says "tessellated" with no buffers, which is why it is reset.
java.lang.reflect.Method tessellateMethod, retessellateMethod;
boolean tessellateUnavailable = false;   // Processing renamed the methods: stop trying
int tessellateFailures = 0;

void tessellateNow(PShape shape) {
  if (shape == null || tessellateUnavailable || !(shape instanceof processing.opengl.PShapeOpenGL)) return;
  try {
    if (tessellateMethod == null) {
      tessellateMethod = processing.opengl.PShapeOpenGL.class.getDeclaredMethod("updateTessellation");
      tessellateMethod.setAccessible(true);
      retessellateMethod = processing.opengl.PShapeOpenGL.class.getDeclaredMethod("markForTessellation");
      retessellateMethod.setAccessible(true);
    }
  } catch (Exception missing) {
    tessellateUnavailable = true;
    println("[BackgroundShapes] Processing has no updateTessellation here, shapes tessellate on first draw");
    return;
  }
  try {
    tessellateMethod.invoke(shape);
  } catch (Exception e) {
    Throwable cause = e instanceof java.lang.reflect.InvocationTargetException && e.getCause() != null ? e.getCause() : e;
    if (tessellateFailures++ < 3) {   // the first few, with where they came from
      println("[BackgroundShapes] cannot tessellate ahead (" + cause + "), this shape tessellates on first draw");
      StackTraceElement[] where = cause.getStackTrace();
      for (int i = 0; i < Math.min(8, where.length); i++) println("[BackgroundShapes]   at " + where[i]);
    }
    try { retessellateMethod.invoke(shape); }
    catch (Exception notReset) { println("[BackgroundShapes] could not reset a shape: " + notReset); }
  }
}
