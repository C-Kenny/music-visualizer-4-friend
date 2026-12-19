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
// reflection; if a Processing update renames it, the shape just tessellates on
// its first draw as before (slower, never broken).
java.lang.reflect.Method tessellateMethod;
boolean tessellateUnavailable = false;

void tessellateNow(PShape shape) {
  if (shape == null || tessellateUnavailable || !(shape instanceof processing.opengl.PShapeOpenGL)) return;
  try {
    if (tessellateMethod == null) {
      tessellateMethod = processing.opengl.PShapeOpenGL.class.getDeclaredMethod("updateTessellation");
      tessellateMethod.setAccessible(true);
    }
    tessellateMethod.invoke(shape);
  } catch (Exception e) {
    tessellateUnavailable = true;
    Throwable cause = e instanceof java.lang.reflect.InvocationTargetException && e.getCause() != null ? e.getCause() : e;
    println("[BackgroundShapes] cannot tessellate ahead (" + cause + "), shapes tessellate on first draw");
    StackTraceElement[] where = cause.getStackTrace();
    for (int i = 0; i < Math.min(8, where.length); i++) println("[BackgroundShapes]   at " + where[i]);
  }
}
