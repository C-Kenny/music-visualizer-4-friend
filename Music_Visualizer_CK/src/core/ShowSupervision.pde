/**
 * Show supervision - the layer that keeps the picture up when something
 * outside a scene goes wrong.
 *
 * SceneGuard already contains a scene that throws. This file covers the rest:
 *
 *   RenderGuard   - catches anything thrown by the frame as a whole (audio,
 *                   input, post-FX, HUD), keeps the kill switch working, and
 *                   asks for a restart if frames keep failing.
 *   SessionState  - remembers scene / audio source / song position on disk so
 *                   a restarted sketch comes back where it left off instead
 *                   of on the startup dialog.
 *   requestSupervisedRestart() - exits with a code that show.sh treats as
 *                   "start me again".
 *
 * Restarting only happens when show.sh launched us (MV_SUPERVISED=1). Under
 * plain ./run.sh nothing here ever exits the sketch.
 */

// Exit code show.sh reads as "relaunch immediately and resume the session".
final int EXIT_CODE_RESTART_REQUESTED = 70;
// How long the cleanup thread may take before we stop waiting and exit anyway.
final int RESTART_CLEANUP_TIMEOUT_MS  = 2000;
// show.sh counts crashes that happen soon after launch. From this many on,
// the scene we crashed on is not restored (it may be what keeps killing us).
final int RAPID_RESTARTS_BEFORE_SCENE_RESET = 2;

volatile boolean restartAlreadyRequested = false;

boolean isSupervised() {
  return "1".equals(System.getenv("MV_SUPERVISED"));
}

int rapidRestartCount() {
  try { return Integer.parseInt(System.getenv("MV_RAPID_RESTARTS")); }
  catch (Exception notSetOrNotANumber) { return 0; }
}

// True for the JVM's own "this thread is being stopped" signal, which must
// never be swallowed or counted as a failure (it shows up at shutdown).
boolean isThreadStopSignal(Throwable t) {
  return t != null && "java.lang.ThreadDeath".equals(t.getClass().getName());
}

// Safe to call from any thread. Returns false (and does nothing) when no
// supervisor is running, because exiting would then just end the show.
boolean requestSupervisedRestart(final String reason) {
  if (!isSupervised() || SMOKE_TEST_MODE) return false;
  if (restartAlreadyRequested) return true;
  restartAlreadyRequested = true;
  System.err.println("[SUPERVISOR] asking show.sh for a restart: " + reason);
  logSubsystemCrash("restart-request", new RuntimeException(reason));

  // Child processes (ffmpeg, MediaMTX) would outlive a hard exit, so stop
  // them first - but on a helper thread with a deadline, since the render
  // thread they normally run on may be the thing that is frozen.
  Thread cleanup = new Thread(new Runnable() {
    public void run() {
      try { if (sessionState != null) sessionState.persist(); } catch (Throwable ignored) {}
      try { if (recorder != null && recorder.running) recorder.stop(); } catch (Throwable ignored) {}
      try { if (streamer != null && streamer.running) streamer.stop(); } catch (Throwable ignored) {}
    }
  }, "RestartCleanup");
  cleanup.setDaemon(true);
  cleanup.start();
  try { cleanup.join(RESTART_CLEANUP_TIMEOUT_MS); } catch (InterruptedException ignored) {}

  // halt() rather than exit(): exit() runs Processing's dispose path on a
  // GL context that may already be broken, and can hang forever.
  Runtime.getRuntime().halt(EXIT_CODE_RESTART_REQUESTED);
  return true;
}

// Whether the output window is actually on screen. A minimised window stops
// receiving draw() calls, which looks exactly like a frozen render thread to
// the watchdog - this lets it tell the two apart. Assumes visible on doubt.
boolean isOutputWindowVisible() {
  try {
    Object nativeWindow = surface.getNative();
    if (nativeWindow instanceof com.jogamp.newt.opengl.GLWindow) {
      return ((com.jogamp.newt.opengl.GLWindow) nativeWindow).isVisible();
    }
  } catch (Throwable ignored) {}
  return true;
}

class RenderGuard {
  // ~3 seconds of back-to-back failed frames at 60 fps. One bad frame is a
  // glitch; this many in a row means the loop is not going to heal itself.
  static final int  FAILED_FRAMES_BEFORE_RESTART = 180;
  static final long LOG_INTERVAL_MS              = 5000;
  // Deeper than Processing's own style (64) and matrix (32) stacks.
  static final int  MAX_STACK_UNWIND             = 64;

  int    consecutiveFailures = 0;
  long   totalFailures       = 0;
  long   lastLogMs           = 0;
  String lastError           = "";

  void frameSucceeded() {
    consecutiveFailures = 0;
  }

  void frameFailed(Throwable t) {
    if (isThreadStopSignal(t)) throw (Error) t;
    // The smoke test exists to surface exactly these - let it crash loudly.
    if (SMOKE_TEST_MODE) throw new RuntimeException(t);
    consecutiveFailures++;
    totalFailures++;
    lastError = t.getClass().getSimpleName() + ": " + t.getMessage();

    long now = System.currentTimeMillis();
    if (now - lastLogMs > LOG_INTERVAL_MS) {
      lastLogMs = now;
      System.err.println("[GUARD] frame failed outside a scene (" + totalFailures
                         + " total, " + consecutiveFailures + " in a row): " + lastError);
      logSubsystemCrash("frame", t);
    }

    restoreCanvasState();
    drawKillSwitchOnly();

    if (consecutiveFailures >= FAILED_FRAMES_BEFORE_RESTART) {
      requestSupervisedRestart(consecutiveFailures + " failed frames in a row: " + lastError);
    }
  }

  // The frame died part-way, so pushStyle()/pushMatrix() calls may be left
  // without their matching pop. Unwind them, otherwise the leftover depth
  // builds up frame after frame until Processing itself starts throwing.
  void restoreCanvasState() {
    for (int i = 0; i < MAX_STACK_UNWIND; i++) {
      try { popStyle(); } catch (Throwable stackIsEmpty) { break; }
    }
    for (int i = 0; i < MAX_STACK_UNWIND; i++) {
      try { popMatrix(); } catch (Throwable stackIsEmpty) { break; }
    }
    try { blendMode(BLEND); noTint(); } catch (Throwable ignored) {}
  }

  // Whatever else broke, Esc / Back+Start must still black the output.
  void drawKillSwitchOnly() {
    try {
      if (killSwitch == null) return;
      killSwitch.tick();
      killSwitch.draw();
    } catch (Throwable ignored) {}
  }
}

class SessionState {
  static final String FILE_NAME           = "session_state.txt";
  static final long   PERSIST_INTERVAL_MS = 2000;

  // Written by the render thread (capture), read by the watchdog thread (persist).
  volatile int    sceneId         = -1;
  // As read from disk: load() runs before the scenes exist, so a new scene's
  // class name is turned into a number later, in sceneToRestore().
  String  savedSceneKey = "";
  volatile String audioMode       = "FILE";
  volatile String songPath        = "";
  volatile int    songPositionMs  = 0;
  volatile String audioDeviceName = "";

  boolean resumed       = false;  // true once load() restored a previous session
  long    lastPersistMs = 0;
  String  lastWritten   = "";

  // show.sh sets MV_RESUME=1 only when relaunching after a crash. A normal
  // first launch always starts fresh.
  boolean resumeRequested() {
    return "1".equals(System.getenv("MV_RESUME")) && !SMOKE_TEST_MODE;
  }

  // Cheap field copies only - called every frame on the render thread.
  void capture() {
    if (config == null) return;
    sceneId   = config.STATE;
    audioMode = config.AUDIO_INPUT_MODE;
    songPath  = (config.SONG_TO_VISUALIZE == null) ? "" : config.SONG_TO_VISUALIZE;
    Audio current = audio;
    boolean liveInput = (current != null && current.isDeviceInput());
    songPositionMs = (current == null || liveInput) ? 0 : current.getPosition();
    if (liveInput && config.audioDeviceSelector != null) {
      audioDeviceName = config.audioDeviceSelector.getSelectedDeviceName();
    }
  }

  void persistIfDue() {
    long now = System.currentTimeMillis();
    if (now - lastPersistMs < PERSIST_INTERVAL_MS) return;
    lastPersistMs = now;
    persist();
  }

  // Disk write - keep it off the render thread. Writes a temp file and then
  // renames it, so a crash mid-write can never leave a half-written state.
  void persist() {
    if (sceneId < 0) return;  // nothing captured yet
    String body = "scene="       + sceneKey(sceneId) + "\n"
                + "audioMode="   + audioMode       + "\n"
                + "songPath="    + songPath        + "\n"
                + "positionMs="  + songPositionMs  + "\n"
                + "audioDevice=" + audioDeviceName + "\n";
    if (body.equals(lastWritten)) return;
    try {
      java.nio.file.Path target = java.nio.file.Paths.get(userDataPath(FILE_NAME));
      java.nio.file.Path temp   = java.nio.file.Paths.get(userDataPath(FILE_NAME + ".tmp"));
      java.nio.file.Files.write(temp, body.getBytes("UTF-8"));
      java.nio.file.Files.move(temp, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
      lastWritten = body;
    } catch (Throwable ignored) {
      // Losing a resume point is never worth disturbing the show.
    }
  }

  // Reads the last saved session. Returns false (start fresh) on any problem.
  boolean load() {
    try {
      java.io.File saved = new java.io.File(userDataPath(FILE_NAME));
      if (!saved.exists()) return false;
      String[] lines = loadStrings(saved.getAbsolutePath());
      if (lines == null) return false;
      for (String line : lines) {
        int split = line.indexOf('=');
        if (split < 0) continue;
        String name  = line.substring(0, split).trim();
        String value = line.substring(split + 1).trim();
        if (name.equals("scene"))            savedSceneKey   = value;
        else if (name.equals("audioMode"))   audioMode       = value;
        else if (name.equals("songPath"))    songPath        = value;
        else if (name.equals("positionMs"))  songPositionMs  = Integer.parseInt(value);
        else if (name.equals("audioDevice")) audioDeviceName = value;
      }
      resumed = true;
      println("[RESUME] restoring session: scene=" + savedSceneKey + " audio=" + audioMode
              + (audioMode.equals("FILE") ? " song=" + songPath + " @" + songPositionMs + "ms" : ""));
      return true;
    } catch (Throwable t) {
      System.err.println("[RESUME] could not read saved session, starting fresh: " + t.getMessage());
      return false;
    }
  }

  // The scene to come back on, or -1 to use the normal starting scene. Not
  // restored when we keep crashing right after launch - the saved scene is
  // then the prime suspect.
  int sceneToRestore() {
    if (!resumed) return -1;
    if (rapidRestartCount() >= RAPID_RESTARTS_BEFORE_SCENE_RESET) {
      println("[RESUME] repeated quick crashes - not restoring scene " + savedSceneKey);
      return -1;
    }
    int restored = sceneIdFromKey(savedSceneKey);
    if (restored < 0) println("[RESUME] saved scene " + savedSceneKey + " no longer exists - starting fresh");
    return restored;
  }

  // Re-select the capture device we were listening to, matched by name
  // because device order can change between launches.
  void restoreAudioDevice() {
    if (!resumed || config.audioDeviceSelector == null || audioDeviceName.length() == 0) return;
    int index = config.audioDeviceSelector.deviceNames.indexOf(audioDeviceName);
    if (index < 0) return;
    config.audioDeviceSelector.selectDevice(index);
    config.SELECTED_AUDIO_DEVICE_INDEX = index;
  }
}
