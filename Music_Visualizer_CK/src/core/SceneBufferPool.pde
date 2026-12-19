// Shared off-screen buffers for scenes that draw into their own PGraphics.
//
// Why: a scene that does createGraphics() in onEnter() and dispose() in
// onExit() makes a fresh GPU buffer on every visit. dispose() frees the
// framebuffer and its textures, but Processing frees the rest of an
// off-screen renderer (vertex buffers, its GL context state) only when the
// Java object is garbage collected, and the heap is too quiet for that to
// happen often. Over a long show that is tens of MB per round of scenes.
//
// The pool keeps one buffer per (size, renderer, smoothing) and lends it out.
// Only one scene draws live at a time (the outgoing scene of a transition is
// a frozen snapshot), so a handful of buffers serves every scene, and the
// memory is the same as one scene holding its own buffer while on screen.
//
//   onEnter():  buf = sceneBuffers.borrow(this, buf, w, h, P3D, 4);
//   drawScene(): buf = sceneBuffers.borrow(this, buf, pg.width, pg.height, P3D, 4);
//   onExit():   sceneBuffers.release(buf); buf = null;
//
// borrow() is cheap when the scene already holds a matching buffer, so it can
// sit at the top of drawScene() to follow a window resize.

final int POOL_NO_SMOOTH = 0;

class SceneBufferPool {
  // Free buffers, waiting for a scene to borrow them.
  ArrayList<PGraphics> idle = new ArrayList<PGraphics>();
  // Buffers a scene holds right now, with what they were made as.
  java.util.IdentityHashMap<PGraphics, String> made = new java.util.IdentityHashMap<PGraphics, String>();
  java.util.IdentityHashMap<PGraphics, Object> lentTo = new java.util.IdentityHashMap<PGraphics, Object>();

  String keyOf(int w, int h, String renderer, int smoothLevel) {
    return w + "x" + h + " " + renderer + " smooth" + smoothLevel;
  }

  // Returns a buffer of that shape for `owner`. Pass the buffer the scene
  // holds now (or null): kept when it already fits, swapped when not.
  PGraphics borrow(Object owner, PGraphics current, int w, int h, String renderer, int smoothLevel) {
    String wanted = keyOf(w, h, renderer, smoothLevel);
    if (current != null) {
      if (wanted.equals(made.get(current))) return current;
      release(current);
    }
    for (int i = 0; i < idle.size(); i++) {
      PGraphics candidate = idle.get(i);
      if (wanted.equals(made.get(candidate))) {
        idle.remove(i);
        lentTo.put(candidate, owner);
        return candidate;
      }
    }
    PGraphics fresh = createGraphics(w, h, renderer);
    if (smoothLevel > POOL_NO_SMOOTH) fresh.smooth(smoothLevel);
    else fresh.noSmooth();
    made.put(fresh, wanted);
    lentTo.put(fresh, owner);
    dropStaleSizes(w, h);
    return fresh;
  }

  // Gives the buffer back. Safe with null or a buffer the pool did not make.
  void release(PGraphics buffer) {
    if (buffer == null || lentTo.remove(buffer) == null) return;
    if (!idle.contains(buffer)) idle.add(buffer);
  }

  // After a window resize the old-size idle buffers are never wanted again.
  void dropStaleSizes(int w, int h) {
    String size = w + "x" + h + " ";
    for (int i = idle.size() - 1; i >= 0; i--) {
      PGraphics old = idle.get(i);
      if (!made.get(old).startsWith(size)) {
        idle.remove(i);
        made.remove(old);
        old.dispose();
      }
    }
  }

  int count() { return made.size(); }
}

SceneBufferPool sceneBuffers = new SceneBufferPool();
