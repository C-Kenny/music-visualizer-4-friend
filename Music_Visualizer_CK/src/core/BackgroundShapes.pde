// Building 3D shapes on a background thread, so the startup screen never
// freezes while heavy scenes prepare. See documentation/background_loading.md.
//
// A shape's slow part is Java work in Processing: adding the corners and
// cutting them into triangles ("tessellating"). Every PShape does that with
// its renderer's Tessellator, and an offscreen renderer does NOT have its
// own: Processing hands it the main window's (getPrimaryPG().tessellator).
// So the background thread gets a tiny offscreen renderer that is never drawn
// into, and a fresh Tessellator of its own, set by reflection before any
// shape is made. Without that second step both threads share one tessellator
// and corrupt each other: on the user's GPU the reef's shapes failed
// (splitRawIndices ArrayIndexOutOfBounds) and so did the startup screen's own
// drawing. Docker race test, 12 big shapes built while the main thread
// tessellates every frame: shared tessellator 11 worker + 4 main-thread
// errors; own tessellator 0 + 0.
//
// The shapes it builds draw normally into any other renderer; the first draw
// only uploads the finished triangles to the graphics card. Measured in
// Docker (100,000 triangles): built on the draw thread 272 ms of frozen
// frames; built here, 30 ms on the draw thread.

PGraphics backgroundShapeOwner;   // made on the draw thread, then used by the background thread only

// Call on the draw thread before the background thread starts: the renderer
// needs one beginDraw() there to get its OpenGL handle.
// If it cannot have its own tessellator, there is no background renderer and
// every scene builds its shapes on the draw thread, as before.
void makeBackgroundShapeOwner() {
  if (backgroundShapeOwner != null) return;
  PGraphics owner = createGraphics(8, 8, P3D);
  owner.beginDraw();
  owner.endDraw();
  try {
    java.lang.reflect.Field field = processing.opengl.PGraphicsOpenGL.class.getDeclaredField("tessellator");
    field.setAccessible(true);
    Class<?> tessellatorClass = Class.forName("processing.opengl.PGraphicsOpenGL$Tessellator");
    java.lang.reflect.Constructor<?> make = tessellatorClass.getDeclaredConstructor();
    make.setAccessible(true);
    field.set(owner, make.newInstance());
    if (field.get(owner) == field.get(g)) throw new IllegalStateException("still shares the window's tessellator");
    backgroundShapeOwner = owner;
  } catch (Exception e) {
    println("[BackgroundShapes] no private tessellator (" + e + "): shapes build on the draw thread");
  }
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
