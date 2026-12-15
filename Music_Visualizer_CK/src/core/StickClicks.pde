// Resolve the physical stick buttons before scenes see any press edges.
// A tap resolves on release. A held single resolves after the chord window.
class StickClicks {
  static final int LEFT = 1, RIGHT = 2, BOTH = LEFT | RIGHT;
  static final int WINDOW_MS = 125;
  int pending, started, held;
  boolean consumed, toggle;

  void reset() {
    pending = held = 0;
    consumed = toggle = false;
  }

  int poll(boolean left, boolean right, int now) {
    int down = (left ? LEFT : 0) | (right ? RIGHT : 0);
    toggle = false;
    if (consumed) {
      if (down == 0) consumed = false;
      return 0;
    }
    // Once a single was delivered, never reinterpret that hold as a chord.
    held &= down;
    if (held != 0) return held = down;
    int tap = 0;
    if (pending != 0 && (pending & down) == 0) {
      tap = pending;
      pending = 0;
    }
    if (down == BOTH) {
      consumed = toggle = true;
      pending = 0;
    } else if (down != 0) {
      if (pending == 0) {
        pending = down;
        started = now;
      } else if (now - started >= WINDOW_MS) {
        held = pending;
        pending = 0;
      }
    }
    return tap | held;
  }
}
