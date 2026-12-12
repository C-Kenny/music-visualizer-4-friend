/**
 * FrameMetrics - records how smoothly every scene runs, for the whole session.
 *
 * FrameBudget (F8) shows the last fraction of a second. This keeps the whole
 * story, so after a show you can ask "which scenes struggled on this laptop,
 * and why". Always on; costs a few array writes per frame.
 *
 * What it measures, per rendered frame (draw() runs far more often than the
 * 60 Hz scene renders; the draws in between only show the last picture again):
 *   interval   time from one scene render to the next. This is what the
 *              audience sees (it includes waiting for the graphics card and the
 *              screen), so it is what "slow" is judged by. ~16.7 ms when smooth.
 *   phases     the CPU time of each part of draw() (audio, input, scene, postfx,
 *              compose, hud) summed over every draw() in that gap, from
 *              FrameBudget, to explain WHY a frame was slow.
 *
 * What it keeps, per scene:
 *   a histogram of intervals in 1 ms steps (so percentiles cost nothing to keep),
 *   frame count, time on screen, slow and hitch counts, worst frame, and the
 *   average of each phase.
 * Plus a list of every slow frame (scene, when, interval, phases, and whether
 * it came right after a scene switch).
 *
 * Files, in the user data folder under metrics/ (one pair per session):
 *   frames-<start time>.json   per-scene summary, rewritten every FLUSH_SECONDS and at exit
 *   slow-<start time>.csv      one line per slow frame, appended
 * Read them with:   python3 scripts/frame_report.py   (newest session by default)
 */
class FrameMetrics {
  final float SLOW_MS = 1000.0 / 30;         // slower than 30 fps: a visible stutter
  final float HITCH_MS = 100;                // a tenth of a second or worse: a visible freeze
  final int   HISTOGRAM_MS = 250;            // 1 ms buckets up to this; slower lands in the last one
  final float FLUSH_SECONDS = 30;
  final int   SWITCH_FRAMES = 10;            // frames this soon after a scene switch are marked "switch"
  final int   SLOW_LOG_LIMIT = 5000;         // stop logging slow frames past this many (a broken scene can't fill the disk)

  class SceneStats {
    String name;
    long frames = 0, slow = 0, hitches = 0;
    double seconds = 0;
    float worstMs = 0;
    long[] histogram = new long[HISTOGRAM_MS + 1];
    double[] phaseUsTotal = new double[FrameBudget.N_PHASES];

    float percentile(float share) {
      if (frames == 0) return 0;
      long wanted = (long) Math.ceil(frames * share), seen = 0;
      for (int ms = 0; ms <= HISTOGRAM_MS; ms++) {
        seen += histogram[ms];
        if (seen >= wanted) return ms + 1;   // bucket ms holds intervals in [ms, ms+1)
      }
      return HISTOGRAM_MS;
    }
  }

  SceneStats[] stats = new SceneStats[SCENE_COUNT];
  ArrayList<String> pendingSlowLines = new ArrayList<String>();
  long slowLogged = 0;
  int lastScene = -1, framesSinceSwitch = 0;
  int lastFlushMs = 0;
  final String sessionStamp = new java.text.SimpleDateFormat("yyyy-MM-dd_HH-mm-ss").format(new java.util.Date());
  final long sessionStartMs = System.currentTimeMillis();
  boolean shutdownHookAdded = false;

  String metricsDir() { return userDataDir() + java.io.File.separator + "metrics"; }

  // Called once per completed frame by FrameBudget.
  synchronized void recordFrame(int scene, long intervalUs, long[] phaseUs) {
    if (scene < 0 || scene >= SCENE_COUNT) return;
    if (scene != lastScene) { lastScene = scene; framesSinceSwitch = 0; }
    else framesSinceSwitch++;
    SceneStats st = stats[scene];
    if (st == null) {
      st = stats[scene] = new SceneStats();
      st.name = (scenes != null && scenes[scene] != null) ? scenes[scene].getClass().getSimpleName() : ("scene" + scene);
    }
    float ms = intervalUs / 1000.0;
    st.frames++;
    st.seconds += intervalUs / 1e6;
    st.histogram[min(HISTOGRAM_MS, (int) ms)]++;
    st.worstMs = max(st.worstMs, ms);
    for (int i = 0; i < FrameBudget.N_PHASES; i++) st.phaseUsTotal[i] += phaseUs[i];
    if (ms >= SLOW_MS) {
      st.slow++;
      if (ms >= HITCH_MS) st.hitches++;
      if (slowLogged < SLOW_LOG_LIMIT) {
        slowLogged++;
        StringBuilder line = new StringBuilder();
        line.append((System.currentTimeMillis() - sessionStartMs) / 1000.0).append(',')
            .append(scene).append(',').append(st.name).append(',')
            .append(String.format(java.util.Locale.ROOT, "%.1f", ms)).append(',')
            .append(framesSinceSwitch < SWITCH_FRAMES ? "switch" : "");
        for (int i = 0; i < FrameBudget.N_PHASES; i++) {
          line.append(',').append(String.format(java.util.Locale.ROOT, "%.1f", phaseUs[i] / 1000.0));
        }
        pendingSlowLines.add(line.toString());
      }
    }
    if (millis() - lastFlushMs > FLUSH_SECONDS * 1000) {
      lastFlushMs = millis();
      flushInBackground();
    }
    if (!shutdownHookAdded) {
      shutdownHookAdded = true;
      Runtime.getRuntime().addShutdownHook(new Thread(new Runnable() { public void run() { flush(); } }));
    }
  }

  // For the F8 panel: a one-line summary of the scene on screen.
  synchronized String summaryFor(int scene) {
    if (scene < 0 || scene >= SCENE_COUNT || stats[scene] == null) return "no frames yet";
    SceneStats st = stats[scene];
    return String.format(java.util.Locale.ROOT, "p95 %.0f p99 %.0f ms  slow %d/%d",
                         st.percentile(0.95), st.percentile(0.99), st.slow, st.frames);
  }

  // Writing files is slow; never do it on the render thread.
  void flushInBackground() {
    Thread t = new Thread(new Runnable() { public void run() { flush(); } }, "FrameMetrics-flush");
    t.setDaemon(true);
    t.start();
  }

  void flush() {
    String json;
    ArrayList<String> lines;
    synchronized (this) {
      json = toJson();
      lines = pendingSlowLines;
      pendingSlowLines = new ArrayList<String>();
    }
    try {
      java.io.File dir = new java.io.File(metricsDir());
      dir.mkdirs();
      java.nio.file.Files.write(new java.io.File(dir, "frames-" + sessionStamp + ".json").toPath(),
                                json.getBytes(java.nio.charset.StandardCharsets.UTF_8));
      java.io.File csv = new java.io.File(dir, "slow-" + sessionStamp + ".csv");
      boolean fresh = !csv.exists();
      java.io.FileWriter out = new java.io.FileWriter(csv, true);
      if (fresh) {
        out.write("seconds_into_session,scene,name,interval_ms,after_switch");
        for (String label : frameBudget.LABELS) out.write("," + label + "_ms");
        out.write("\n");
      }
      for (String line : lines) out.write(line + "\n");
      out.close();
    } catch (Exception e) {
      println("[FrameMetrics] could not save: " + e.getMessage());
    }
  }

  String toJson() {
    StringBuilder j = new StringBuilder();
    j.append("{\n  \"session\": \"").append(sessionStamp).append("\",\n");
    j.append("  \"window\": \"").append(width).append('x').append(height).append("\",\n");
    j.append("  \"slow_ms\": ").append(String.format(java.util.Locale.ROOT, "%.1f", SLOW_MS)).append(",\n");
    j.append("  \"hitch_ms\": ").append(HITCH_MS).append(",\n");
    j.append("  \"phases\": [");
    for (int i = 0; i < FrameBudget.N_PHASES; i++) j.append(i > 0 ? ", " : "").append('"').append(frameBudget.LABELS[i]).append('"');
    j.append("],\n  \"scenes\": [");
    boolean first = true;
    for (int s = 0; s < SCENE_COUNT; s++) {
      SceneStats st = stats[s];
      if (st == null) continue;
      j.append(first ? "\n" : ",\n");
      first = false;
      j.append(String.format(java.util.Locale.ROOT,
        "    {\"scene\": %d, \"name\": \"%s\", \"frames\": %d, \"seconds\": %.1f, \"p50_ms\": %.0f, \"p95_ms\": %.0f, \"p99_ms\": %.0f, \"worst_ms\": %.1f, \"slow\": %d, \"hitches\": %d, \"avg_phase_ms\": [",
        s, st.name, st.frames, st.seconds, st.percentile(0.5), st.percentile(0.95), st.percentile(0.99), st.worstMs, st.slow, st.hitches));
      for (int i = 0; i < FrameBudget.N_PHASES; i++) {
        j.append(i > 0 ? ", " : "").append(String.format(java.util.Locale.ROOT, "%.2f", st.phaseUsTotal[i] / 1000.0 / max(1, st.frames)));
      }
      j.append("]}");
    }
    j.append("\n  ]\n}\n");
    return j.toString();
  }
}
