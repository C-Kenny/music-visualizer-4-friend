/**
 * FrameWatchdog - detects render-thread stalls and attributes them to the
 * scene that was on screen when the stall began.
 *
 * Why a watchdog when SceneGuard already wraps draw in try/catch?
 * SceneGuard catches *exceptions*. A scene that hangs in an infinite loop or
 * blocks on I/O never throws - the render thread just stops. The watchdog
 * runs on its own daemon thread, polling a volatile timestamp updated at the
 * top of every draw(). If the gap exceeds STALL_THRESHOLD_MS, the stall is
 * recorded.
 *
 * The watchdog cannot interrupt the animation thread (doing so would corrupt
 * the GL context). It can only react when draw() resumes. On resume, the
 * main loop calls consumeStall() and, if a stall was flagged, charges a
 * failure to the suspect scene via SceneGuard and force-switches to a safe
 * scene. Repeated stalls eventually blacklist the scene.
 *
 * If draw() never resumes (HARD_STALL_THRESHOLD_MS) and show.sh is
 * supervising, the watchdog asks for a full process restart instead.
 *
 * Timing is wall-clock-free and frame-rate-free: the gap is measured with
 * System.nanoTime() (a clock that never jumps; currentTimeMillis() jumps when
 * the laptop's clock syncs to the network, which could fake a 20 s freeze and
 * restart the show). A normal frame at any refresh rate (6.9 ms at 144 Hz,
 * 11-17 ms at 60-90 fps) is hundreds of times shorter than the threshold.
 *
 * Whole-process pauses are not blamed on the scene: a long garbage-collection
 * pause or the laptop sleeping freezes this thread too, so its own sleep
 * overshoots. That overshoot is subtracted from the render gap, so only time
 * the render thread was stuck while everything else ran counts as a stall.
 */
class FrameWatchdog {
  static final long STALL_THRESHOLD_MS = 2000;
  static final long POLL_MS            = 500;
  // A stall this long is not a slow scene, it is a dead render thread
  // (deadlock, driver hang). Nothing inside the sketch can fix that, so when
  // show.sh is supervising we exit and let it relaunch us into the saved
  // session. Without a supervisor we keep waiting, as before.
  static final long HARD_STALL_THRESHOLD_MS = 20000;
  // This thread oversleeping by more than this means the whole process was
  // paused (GC, suspend), not just the render thread. Thread.sleep normally
  // overshoots by a few milliseconds.
  static final long PROCESS_PAUSE_TOLERANCE_MS = 250;
  static final long NANOS_PER_MS = 1000000L;

  volatile long    lastTickNanos   = 0;   // System.nanoTime() at the top of the last draw()
  volatile int     lastSceneId     = -1;
  volatile boolean stallReported   = false;
  volatile long    stallDurationMs = 0;
  volatile boolean loadingScreen   = false; // startup warm-up running: slow frames are expected
  volatile int     stallSceneId    = -1;

  Thread           thread;
  volatile boolean running = false;

  void start() {
    if (running) return;
    running    = true;
    lastTickNanos = System.nanoTime();
    thread = new Thread(new Runnable() {
      public void run() {
        long pausedNanos   = 0;              // process-wide pause time since tickSeen
        long tickSeen      = lastTickNanos;  // the draw() timestamp the pause credit belongs to
        while (running) {
          long sleepStart = System.nanoTime();
          try { Thread.sleep(POLL_MS); } catch (InterruptedException ie) { return; }
          long now = System.nanoTime();

          // A new draw() since the last poll: the old pause credit is spent.
          long tick = lastTickNanos;
          if (tick != tickSeen) { tickSeen = tick; pausedNanos = 0; }
          long oversleptNanos = (now - sleepStart) - POLL_MS * NANOS_PER_MS;
          if (oversleptNanos > PROCESS_PAUSE_TOLERANCE_MS * NANOS_PER_MS) pausedNanos += oversleptNanos;

          // Session resume point is written here so the disk write never
          // lands on the render thread.
          if (sessionState != null) sessionState.persistIfDue();

          long gap = (now - tick - pausedNanos) / NANOS_PER_MS;
          if (gap > HARD_STALL_THRESHOLD_MS && isOutputWindowVisible()) {
            requestSupervisedRestart("render thread frozen for " + gap + "ms in scene " + lastSceneId);
          }
          if (gap > STALL_THRESHOLD_MS && !stallReported && loadingScreen) {
            stallReported = true;   // cleared by forgiveLoadingFrame(), never blamed on a scene
            System.err.println("[WATCHDOG] startup warm-up frame took " + gap + "ms (expected, not counted)");
          } else if (gap > STALL_THRESHOLD_MS && !stallReported) {
            stallReported   = true;
            stallDurationMs = gap;
            stallSceneId    = lastSceneId;
            System.err.println("[WATCHDOG] frame stall " + gap
                               + "ms in scene " + stallSceneId);
            logRenderStack(gap);
          }
        }
      }
    }, "FrameWatchdog");
    thread.setDaemon(true);
    thread.start();
  }

  void stop() {
    running = false;
    if (thread != null) thread.interrupt();
  }

  // A loading-screen frame (startup warm-up) is slow on purpose: restart the
  // clock and drop any stall it caused, so the scene on screen is not blamed
  // (it used to collect a failure on every launch). The 20 s hard limit still
  // applies while the warm-up runs.
  void forgiveLoadingFrame(int sceneId) {
    tick(sceneId);
    stallReported = false;
  }

  // Called at the very top of draw() every frame.
  void tick(int sceneId) {
    lastTickNanos = System.nanoTime();
    lastSceneId   = sceneId;
  }

  // Walk every live thread, find the Processing animation thread, and dump
  // its stack to crash_log.txt. The animation thread is what's actually stuck
  // - knowing where helps diagnose whether it's a scene loop, a blocking I/O
  // call, or something deeper in the render pipeline.
  void logRenderStack(long gap) {
    try {
      Thread render = null;
      for (Thread t : Thread.getAllStackTraces().keySet()) {
        String name = t.getName();
        if (name.contains("Animation") || name.contains("AWT-EventQueue")) {
          render = t;
          if (name.contains("Animation")) break;
        }
      }
      if (render == null) return;
      java.io.FileWriter  fw = new java.io.FileWriter(userDataPath("crash_log.txt"), true);
      java.io.PrintWriter pw = new java.io.PrintWriter(fw);
      pw.println("=== " + new java.util.Date()
               + "  WATCHDOG stall " + gap + "ms"
               + "  scene=" + lastSceneId
               + "  thread=" + render.getName() + " ===");
      for (StackTraceElement e : render.getStackTrace()) {
        pw.println("    at " + e);
      }
      pw.println();
      pw.close();
      fw.close();
    } catch (Throwable ignored) {}
  }

  // One-shot: returns true exactly once after a stall is reported.
  boolean consumeStall() {
    if (!stallReported) return false;
    stallReported = false;
    return true;
  }
}
