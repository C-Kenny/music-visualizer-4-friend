// AutoSwitcher - beat-synced auto scene switching on major drops.
//
// Gated by dropPredictor: only fires when majorImminentDropFactor crosses
// a threshold. Has cooldown + recent-history so switches feel deliberate
// instead of random. Five modes, toggled via L3 / F9, cycled via R3 / Shift+F9.

class AutoSwitcher {

  // ── Modes ─────────────────────────────────────────────────────────────────
  // (no `static` - Processing classes are inner classes of PApplet)
  final int MODE_OFF            = 0;
  final int MODE_FAVS_ONLY      = 1;
  final int MODE_FAVS_WEIGHTED  = 2;
  final int MODE_SEQUENTIAL     = 3;
  final int MODE_RANDOM_ALL     = 4;
  final int MODE_COUNT          = 5;

  final String[] MODE_LABELS = {
    "OFF", "FAVS ONLY", "FAVS WEIGHTED", "SEQUENTIAL", "RANDOM"
  };

  // ── Tuning ────────────────────────────────────────────────────────────────
  final float DROP_THRESHOLD   = 0.55;    // majorImminentDropFactor gate
  final int   COOLDOWN_SECONDS = 60;      // between switches
  // Counted in 60 Hz logic ticks (config.logicalFrameCount), not drawn
  // frames: at 144 fps frameCount runs 2.4 times faster than the clock.
  final int   TICKS_PER_SECOND = 60;
  final int   COOLDOWN_TICKS   = COOLDOWN_SECONDS * TICKS_PER_SECOND;
  final int   HISTORY_SIZE     = 3;       // avoid last N scenes on pick
  final int   FAV_WEIGHT       = 3;       // weighted mode multiplier

  // ── State ─────────────────────────────────────────────────────────────────
  int     mode            = MODE_FAVS_WEIGHTED; // default when enabled
  boolean enabled         = false;
  int     lastSwitchTick  = -COOLDOWN_TICKS; // logic tick of the last switch; starts ready
  java.util.Deque<Integer> recent = new java.util.ArrayDeque<Integer>();

  // ── Public API ────────────────────────────────────────────────────────────
  void toggleEnabled() {
    enabled = !enabled;
    if (enabled) lastSwitchTick = config.logicalFrameCount; // grace period after enabling
  }

  void cycleMode() {
    mode = (mode + 1) % MODE_COUNT;
    if (mode == MODE_OFF) mode = MODE_FAVS_ONLY; // OFF is handled by enabled flag
  }

  // Called every logical tick. Triggers switchScene() when drop detected.
  void tick() {
    if (!enabled) return;
    if (dropPredictor == null || !dropPredictor.isReady) return;
    if (config.logicalFrameCount - lastSwitchTick < COOLDOWN_TICKS) return;
    if (pendingScene >= 0) return; // switch already queued
    // A scene out of rotation (startup screen, debug tools) was opened on
    // purpose: a drop must not carry the user away from it.
    if (config.STATE >= 0 && config.STATE < SCENE_COUNT && !scenes[config.STATE].inRotation()) return;

    if (audio == null || audio.player == null) return;
    float imminence = dropPredictor.majorImminentDropFactor(audio.player.position(), 4.0);
    if (imminence < DROP_THRESHOLD) return;

    int next = pickNext();
    if (next < 0 || next == config.STATE) return;

    switchScene(next);
    lastSwitchTick = config.logicalFrameCount;
    recent.addLast(next);
    while (recent.size() > HISTORY_SIZE) recent.removeFirst();
  }

  // ── Scene picking ─────────────────────────────────────────────────────────
  int pickNext() {
    ArrayList<Integer> order = sceneSwitcher.activeOrder;
    HashSet<Integer> favs    = sceneSwitcher.favourites;
    if (order.isEmpty()) return -1;

    switch (mode) {
      case MODE_SEQUENTIAL: {
        int next = sceneSwitcher.nextScene(config.STATE);
        // Skip blacklisted
        int guard = 0;
        while (sceneGuard != null && sceneGuard.isBlacklisted(next) && guard++ < order.size()) {
          next = sceneSwitcher.nextScene(next);
        }
        return next;
      }
      case MODE_FAVS_ONLY: {
        ArrayList<Integer> pool = new ArrayList<Integer>();
        for (int s : favs) if (order.contains(s) && s != config.STATE && !isBlocked(s)) pool.add(s);
        if (pool.isEmpty()) {
          // Fallback: any fav except current, ignoring history
          for (int s : favs) {
            if (order.contains(s) && s != config.STATE
                && (sceneGuard == null || !sceneGuard.isBlacklisted(s))) pool.add(s);
          }
        }
        if (pool.isEmpty()) return -1;
        return pool.get((int) random(pool.size()));
      }
      case MODE_FAVS_WEIGHTED: {
        ArrayList<Integer> pool = new ArrayList<Integer>();
        for (int s : order) {
          if (s == config.STATE || isBlocked(s)) continue;
          int w = favs.contains(s) ? FAV_WEIGHT : 1;
          for (int i = 0; i < w; i++) pool.add(s);
        }
        if (pool.isEmpty()) return -1;
        return pool.get((int) random(pool.size()));
      }
      case MODE_RANDOM_ALL: {
        ArrayList<Integer> pool = new ArrayList<Integer>();
        for (int s : order) if (s != config.STATE && !isBlocked(s)) pool.add(s);
        if (pool.isEmpty()) return -1;
        return pool.get((int) random(pool.size()));
      }
    }
    return -1;
  }

  boolean isBlocked(int sceneIdx) {
    if (sceneGuard != null && sceneGuard.isBlacklisted(sceneIdx)) return true;
    return recent.contains(sceneIdx);
  }

  // ── HUD ───────────────────────────────────────────────────────────────────
  String hudLine() {
    if (!enabled) return null;
    int ticksLeft = COOLDOWN_TICKS - (config.logicalFrameCount - lastSwitchTick);
    int secsLeft = max(0, (ticksLeft + TICKS_PER_SECOND - 1) / TICKS_PER_SECOND); // round up
    String label = padRight(MODE_LABELS[mode], 13);
    String right = (secsLeft > 0) ? ("cd " + nf(secsLeft, 3) + "s  ") : "  READY  ";
    return "AUTO " + label + right;
  }

  String padRight(String s, int n) {
    StringBuilder sb = new StringBuilder(s);
    while (sb.length() < n) sb.append(' ');
    return sb.toString();
  }
}
