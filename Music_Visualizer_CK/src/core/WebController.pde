// WebController - phone/web input merged across many simultaneous clients.
//
// Each client (identified by its handshake clientId) writes into its own slot.
// applyTo() aggregates across all non-spectator, non-banned clients each frame:
//   sticks   → sum then clamp to unit circle (idle clients contribute 0)
//   triggers → max across clients (matches "any client pulls it = pulled")
//   buttons  → OR of held state across clients
//   edges    → fires once if ANY client tapped that frame
//
// Button vocabulary (case-insensitive):
//   A B X Y - face buttons
//   LB RB - shoulder bumpers
//   BACK START - menu buttons
//   DUP DDOWN DLEFT DRIGHT - D-pad
//
// "down" both holds the button AND fires the rising edge once - matches
// physical-controller semantics so scenes that only check `*JustPressed`
// react to a phone tap.
//
// Scenes that want per-role input (e.g. one phone owns "fins", another owns
// "diamonds") can call getRoleSticks(role) instead of consuming the aggregate.

import java.util.concurrent.ConcurrentHashMap;

class PerClientInput {
  // Sticks (-1..1)
  volatile float lx = 0, ly = 0, rx = 0, ry = 0;
  volatile long lastStickMs = 0;

  // Triggers (0..1)
  volatile float lt = 0, rt = 0;

  // Buttons - parallel arrays indexed by BTN_NAMES.
  // held[i]  = currently down
  // edge[i]  = pending rising-edge event (consumed once on applyTo)
  volatile boolean[] held = new boolean[WebController.BTN_COUNT];
  volatile boolean[] edge = new boolean[WebController.BTN_COUNT];
}

class WebController {
  static final int STICK_TIMEOUT_MS = 500;

  // Button numbers. Held/edge arrays are indexed by these, and BTN_NAMES
  // must list the names in the same order (the phone page sends the names).
  static final int BTN_A          = 0;
  static final int BTN_B          = 1;
  static final int BTN_X          = 2;
  static final int BTN_Y          = 3;
  static final int BTN_LB         = 4;
  static final int BTN_RB         = 5;
  static final int BTN_BACK       = 6;
  static final int BTN_START      = 7;
  static final int BTN_DPAD_UP    = 8;
  static final int BTN_DPAD_DOWN  = 9;
  static final int BTN_DPAD_LEFT  = 10;
  static final int BTN_DPAD_RIGHT = 11;
  static final int BTN_COUNT      = 12;

  final String[] BTN_NAMES = {
    "A", "B", "X", "Y",
    "LB", "RB",
    "BACK", "START",
    "DUP", "DDOWN", "DLEFT", "DRIGHT"
  };

  ConcurrentHashMap<String, PerClientInput> inputs = new ConcurrentHashMap<String, PerClientInput>();

  PerClientInput slot(String clientId) {
    if (clientId == null) clientId = "_anon";
    PerClientInput p = inputs.get(clientId);
    if (p == null) {
      p = new PerClientInput();
      inputs.put(clientId, p);
    }
    return p;
  }

  int btnIndex(String name) {
    if (name == null) return -1;
    for (int i = 0; i < BTN_NAMES.length; i++) {
      if (BTN_NAMES[i].equalsIgnoreCase(name)) return i;
    }
    return -1;
  }

  void setSticks(String clientId, float lx, float ly, float rx, float ry) {
    PerClientInput p = slot(clientId);
    p.lx = lx; p.ly = ly; p.rx = rx; p.ry = ry;
    p.lastStickMs = System.currentTimeMillis();
  }

  void setTrigger(String clientId, String which, float value) {
    PerClientInput p = slot(clientId);
    if (value < 0) value = 0; if (value > 1) value = 1;
    if ("L".equalsIgnoreCase(which)) p.lt = value;
    else if ("R".equalsIgnoreCase(which)) p.rt = value;
  }

  void setButton(String clientId, String btn, String action) {
    int idx = btnIndex(btn);
    if (idx < 0) return;
    PerClientInput p = slot(clientId);
    if (action.equals("down"))      { p.held[idx] = true;  p.edge[idx] = true; }
    else if (action.equals("up"))   { p.held[idx] = false; }
    else if (action.equals("tap"))  { p.edge[idx] = true; }
  }

  void removeClient(String clientId) {
    if (clientId != null) inputs.remove(clientId);
  }

  // True if any client has fresh stick data, held button, or pulled trigger.
  boolean isActive() {
    long now = System.currentTimeMillis();
    for (java.util.Map.Entry<String, PerClientInput> e : inputs.entrySet()) {
      if (!isContributing(e.getKey())) continue;
      PerClientInput p = e.getValue();
      if ((now - p.lastStickMs) < STICK_TIMEOUT_MS) return true;
      if (p.lt > 0 || p.rt > 0) return true;
      for (int i = 0; i < p.held.length; i++) if (p.held[i]) return true;
    }
    return false;
  }

  // Skip spectators and banned clients.
  boolean isContributing(String clientId) {
    if (clientRegistry == null) return true;
    ClientInfo info = clientRegistry.byId.get(clientId);
    if (info == null) return true;
    if (clientRegistry.bannedIds.contains(clientId)) return false;
    if ("spectator".equals(info.role)) return false;
    if ("admin".equals(info.role)) return true; // operator bypasses queue

    if (webQueueManager != null && webQueueManager.activeDriverId != null) {
      return webQueueManager.isActiveDriver(clientId);
    }
    return true;
  }

  // Aggregate sticks across contributing clients with fresh stick data.
  void aggregateSticks(float[] out) {
    float lx = 0, ly = 0, rx = 0, ry = 0;
    long now = System.currentTimeMillis();
    for (java.util.Map.Entry<String, PerClientInput> e : inputs.entrySet()) {
      if (!isContributing(e.getKey())) continue;
      PerClientInput p = e.getValue();
      if ((now - p.lastStickMs) >= STICK_TIMEOUT_MS) continue;
      lx += p.lx; ly += p.ly; rx += p.rx; ry += p.ry;
    }
    out[0] = clamp1(lx); out[1] = clamp1(ly);
    out[2] = clamp1(rx); out[3] = clamp1(ry);
  }

  float clamp1(float v) { return v < -1 ? -1 : (v > 1 ? 1 : v); }

  // Per-role aggregate - for scenes that want partial control assignments.
  float[] getRoleSticks(String role) {
    float lx = 0, ly = 0, rx = 0, ry = 0;
    long now = System.currentTimeMillis();
    for (java.util.Map.Entry<String, PerClientInput> e : inputs.entrySet()) {
      String id = e.getKey();
      if (!isContributing(id)) continue;
      ClientInfo info = clientRegistry == null ? null : clientRegistry.byId.get(id);
      String r = info == null ? "primary" : info.role;
      if (!role.equals(r)) continue;
      PerClientInput p = e.getValue();
      if ((now - p.lastStickMs) >= STICK_TIMEOUT_MS) continue;
      lx += p.lx; ly += p.ly; rx += p.rx; ry += p.ry;
    }
    return new float[] { clamp1(lx), clamp1(ly), clamp1(rx), clamp1(ry) };
  }

  // Held state from the previous frame, so a phone button going up can be
  // reported as a "just released" edge. Scene switching (LB/RB) and several
  // other actions fire on release, so without this the phone's bumpers did
  // nothing even though sticks and held buttons worked.
  boolean[] previousHeld = new boolean[BTN_COUNT];

  // Only applyTo on the render thread uses these. Keep previousHeld
  // independent so the last client disconnect still emits releases.
  private final boolean[] orHeld = new boolean[BTN_COUNT];
  private final boolean[] orEdge = new boolean[BTN_COUNT];
  private final float[] agg = new float[4];

  void applyTo(Controller c) {
    long now = System.currentTimeMillis();

    // Sticks
    boolean anyFreshStick = false;
    for (java.util.Map.Entry<String, PerClientInput> e : inputs.entrySet()) {
      if (!isContributing(e.getKey())) continue;
      if ((now - e.getValue().lastStickMs) < STICK_TIMEOUT_MS) { anyFreshStick = true; break; }
    }
    if (anyFreshStick) {
      aggregateSticks(agg);
      c.lx = map(agg[0], -1, 1, 0, width);
      c.ly = map(agg[1], -1, 1, 0, height);
      c.rx = map(agg[2], -1, 1, 0, width);
      c.ry = map(agg[3], -1, 1, 0, height);
    }

    // Triggers + buttons in one pass
    float lt = 0, rt = 0;
    java.util.Arrays.fill(orHeld, false);
    java.util.Arrays.fill(orEdge, false);
    for (java.util.Map.Entry<String, PerClientInput> e : inputs.entrySet()) {
      if (!isContributing(e.getKey())) continue;
      PerClientInput p = e.getValue();
      if (p.lt > lt) lt = p.lt;
      if (p.rt > rt) rt = p.rt;
      for (int i = 0; i < orHeld.length; i++) {
        if (p.held[i]) orHeld[i] = true;
        if (p.edge[i]) { orEdge[i] = true; p.edge[i] = false; }
      }
    }
    if (lt > c.lt) c.lt = lt;
    if (rt > c.rt) c.rt = rt;
    applyButtons(c, orHeld, orEdge);
  }

  // Copy one phone button's state onto the matching named Controller fields.
  // This switch is the only place that knows which Controller field belongs
  // to which button; everything else works with button numbers.
  //   isHeld      the button is down right now
  //   wasPressed  it went down since the last frame
  //   wasReleased it went up since the last frame
  void applyButton(Controller c, int button, boolean isHeld, boolean wasPressed, boolean wasReleased) {
    switch (button) {
      case BTN_A:
        if (isHeld) c.aButton = true;
        if (wasPressed) { c.aJustPressed = true; c.aWasChorded = false; }
        if (wasReleased) c.aJustReleased = true;
        break;
      case BTN_B:
        if (isHeld) c.bButton = true;
        if (wasPressed) { c.bJustPressed = true; c.bWasChorded = false; }
        if (wasReleased) c.bJustReleased = true;
        break;
      case BTN_X:
        if (isHeld) c.xButton = true;
        if (wasPressed) { c.xJustPressed = true; c.xWasChorded = false; }
        if (wasReleased) c.xJustReleased = true;
        break;
      case BTN_Y:
        if (isHeld) c.yButton = true;
        if (wasPressed) { c.yJustPressed = true; c.yWasChorded = false; }
        if (wasReleased) c.yJustReleased = true;
        break;
      case BTN_LB:
        if (isHeld) c.lbButton = true;
        if (wasPressed) { c.lbJustPressed = true; c.lbWasChorded = false; }
        if (wasReleased) c.lbJustReleased = true;
        break;
      case BTN_RB:
        if (isHeld) c.rbButton = true;
        if (wasPressed) { c.rbJustPressed = true; c.rbWasChorded = false; }
        if (wasReleased) c.rbJustReleased = true;
        break;
      case BTN_BACK:
        if (isHeld) c.backButton = true;
        if (wasPressed) { c.backJustPressed = true; c.backWasChorded = false; }
        if (wasReleased) c.backJustReleased = true;
        break;
      case BTN_START:
        if (isHeld) c.startButton = true;
        if (wasPressed) { c.startJustPressed = true; c.startWasChorded = false; }
        if (wasReleased) c.startJustReleased = true;
        break;
      case BTN_DPAD_UP:
        if (isHeld) c.dpadUpHeld = true;
        if (wasPressed) { c.dpadUpJustPressed = true; c.dUpWasChorded = false; }
        if (wasReleased) c.dpadUpJustReleased = true;
        break;
      case BTN_DPAD_DOWN:
        if (isHeld) c.dpadDownHeld = true;
        if (wasPressed) { c.dpadDownJustPressed = true; c.dDownWasChorded = false; }
        if (wasReleased) c.dpadDownJustReleased = true;
        break;
      case BTN_DPAD_LEFT:
        if (isHeld) c.dpadLeftHeld = true;
        if (wasPressed) { c.dpadLeftJustPressed = true; c.dLeftWasChorded = false; }
        if (wasReleased) c.dpadLeftJustReleased = true;
        break;
      case BTN_DPAD_RIGHT:
        if (isHeld) c.dpadRightHeld = true;
        if (wasPressed) { c.dpadRightJustPressed = true; c.dRightWasChorded = false; }
        if (wasReleased) c.dpadRightJustReleased = true;
        break;
    }
  }

  // Work out press / release for every button, then hand each to applyButton().
  //   heldNow[i]      down this frame (any contributing phone)
  //   pressedEdge[i]  a press arrived since the last frame
  void applyButtons(Controller c, boolean[] heldNow, boolean[] pressedEdge) {
    for (int button = 0; button < BTN_COUNT; button++) {
      boolean wentUp = previousHeld[button] && !heldNow[button];
      // A tap shorter than one frame shows up as a press that is never held.
      boolean quickTap = pressedEdge[button] && !heldNow[button];
      applyButton(c, button, heldNow[button], pressedEdge[button], wentUp || quickTap);
      previousHeld[button] = heldNow[button];
    }
  }
}
