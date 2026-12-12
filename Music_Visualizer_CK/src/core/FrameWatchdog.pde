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
 */
class FrameWatchdog {
  static final long STALL_THRESHOLD_MS = 2000;
  static final long POLL_MS            = 500;
  // A stall this long is not a slow scene, it is a dead render thread
  // (deadlock, driver hang). Nothing inside the sketch can fix that, so when
  // show.sh is supervising we exit and let it relaunch us into the saved
  // session. Without a supervisor we keep waiting, as before.
  static final long HARD_STALL_THRESHOLD_MS = 20000;

  volatile long    lastTickMs      = 0;
  volatile int     lastSceneId     = -1;
  volatile boolean stallReported   = false;
  volatile long    stallDurationMs = 0;
  volatile int     stallSceneId    = -1;

  Thread           thread;
  volatile boolean running = false;

  void start() {
    if (running) return;
    running    = true;
    lastTickMs = System.currentTimeMillis();
    thread = new Thread(new Runnable() {
      public void run() {
        while (running) {
          try { Thread.sleep(POLL_MS); } catch (InterruptedException ie) { return; }
          // Session resume point is written here so the disk write never
          // lands on the render thread.
          if (sessionState != null) sessionState.persistIfDue();

          long now = System.currentTimeMillis();
          long gap = now - lastTickMs;
          if (gap > HARD_STALL_THRESHOLD_MS && isOutputWindowVisible()) {
            requestSupervisedRestart("render thread frozen for " + gap + "ms in scene " + lastSceneId);
          }
          if (gap > STALL_THRESHOLD_MS && !stallReported) {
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

  // Called at the very top of draw() every frame.
  void tick(int sceneId) {
    lastTickMs  = System.currentTimeMillis();
    lastSceneId = sceneId;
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
