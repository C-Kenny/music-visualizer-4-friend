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
 *   phases     the elapsed time of each part of draw() (audio, input, scene, postfx,
 *              compose, hud) summed over every draw() in that gap, from
 *              FrameBudget, to explain WHY a frame was slow.
 *
 * What it keeps, per scene:
 *   a histogram of intervals in 1 ms steps (so percentiles cost nothing to keep),
 *   frame count, time on screen, slow and hitch counts, worst frame, and the
 *   average of each phase.
 * "missed" counts frames that took more than MISSED_FACTOR times the scene's
 * own typical (median) frame: a dropped refresh. At 144 Hz a frame has 6.9 ms,
 * so a 14 ms frame is a visible judder long before it is "slow" (33 ms). The
 * scene's own median is the yardstick, so it works on any display rate
 * without having to know it, and a 60 Hz scene on a 144 Hz screen is not
 * flagged for being steady at 60 (its p50 shows that).
 * Plus a list of every slow frame (scene, when, interval, phases, and whether
 * it came right after a scene switch).
 *
 * Files, in the user data folder under metrics/ (one pair per session):
 *   frames-<start time>.json   per-scene summary, rewritten every FLUSH_SECONDS and at exit
 *   slow-<start time>.csv      one line per slow frame, appended
 * Read them with:   python3 scripts/frame_report.py   (newest session by default)
 */
class FrameMetrics {
  static final String RELEASE_BUILD_ID = "development";
  final float SLOW_MS = 1000.0 / 30;         // slower than 30 fps: a visible stutter
  final float HITCH_MS = 100;                // a tenth of a second or worse: a visible freeze
  final int   HISTOGRAM_MS = 250;            // 1 ms buckets up to this; slower lands in the last one
  final float FLUSH_SECONDS = 30;
  final int   SWITCH_FRAMES = 10;            // frames this soon after a scene switch are marked "switch"
  final int   SLOW_LOG_LIMIT = 5000;         // stop logging slow frames past this many (a broken scene can't fill the disk)
  final float MISSED_FACTOR = 1.5;           // longer than 1.5 typical frames: at least one refresh was missed
  final int   MEDIAN_REFRESH_FRAMES = 120;   // re-read a scene's median every this many frames (cheap histogram walk)
  final int   MEDIAN_WARMUP_FRAMES = 60;     // no "missed" verdicts until a scene has this many frames

  class SceneStats {
    String name;
    long frames = 0, slow = 0, hitches = 0, missed = 0;
    float typicalMs = 0;                      // median frame, refreshed every MEDIAN_REFRESH_FRAMES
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

    // Median to a fraction of a millisecond (interpolated inside its 1 ms
    // bucket): 6.9 ms at 144 Hz must not round up to 7, or 1.5x of it would
    // let a missed refresh through.
    float median() {
      if (frames == 0) return 0;
      double wanted = frames * 0.5;
      long seen = 0;
      for (int ms = 0; ms <= HISTOGRAM_MS; ms++) {
        if (histogram[ms] > 0 && seen + histogram[ms] >= wanted) {
          return ms + (float) ((wanted - seen) / histogram[ms]);
        }
        seen += histogram[ms];
      }
      return HISTOGRAM_MS;
    }
  }

  SceneStats[] stats = new SceneStats[SCENE_COUNT];
  // Append-only for the session. The writer can read a published prefix
  // outside the render lock because existing rows are never overwritten.
  final float[] slowSeconds = new float[SLOW_LOG_LIMIT];
  final int[] slowScene = new int[SLOW_LOG_LIMIT];
  final float[] slowMs = new float[SLOW_LOG_LIMIT];
  final boolean[] slowSwitch = new boolean[SLOW_LOG_LIMIT];
  final long[] slowGapUs = new long[SLOW_LOG_LIMIT];
  final long[] slowCpuUs = new long[SLOW_LOG_LIMIT];
  final long[] slowPhaseUs = new long[SLOW_LOG_LIMIT * FrameBudget.N_PHASES];
  int slowLogged = 0, slowFlushed = 0;
  int lastScene = -1, framesSinceSwitch = 0;
  int lastFlushMs = 0;
  final String sessionStamp = new java.text.SimpleDateFormat("yyyy-MM-dd_HH-mm-ss").format(new java.util.Date());
  final long sessionStartMs = System.currentTimeMillis();
  boolean shutdownHookAdded = false;

  String metricsDir() { return userDataDir() + java.io.File.separator + "metrics"; }

  // Called once per completed frame by FrameBudget.
  synchronized void recordFrame(int scene, long intervalUs, long[] phaseUs, long cpuUs, long gapUs) {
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
    if (st.frames % MEDIAN_REFRESH_FRAMES == 0 || st.typicalMs == 0) st.typicalMs = st.median();
    if (st.frames > MEDIAN_WARMUP_FRAMES && ms > st.typicalMs * MISSED_FACTOR) st.missed++;
    if (ms >= SLOW_MS) {
      st.slow++;
      if (ms >= HITCH_MS) st.hitches++;
      if (slowLogged < SLOW_LOG_LIMIT) {
        int row = slowLogged++;
        slowSeconds[row] = (System.currentTimeMillis() - sessionStartMs) / 1000.0;
        slowScene[row] = scene;
        slowMs[row] = ms;
        slowCpuUs[row] = cpuUs;
        slowGapUs[row] = gapUs;
        slowSwitch[row] = framesSinceSwitch < SWITCH_FRAMES;
        System.arraycopy(phaseUs, 0, slowPhaseUs, row * FrameBudget.N_PHASES, FrameBudget.N_PHASES);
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
    return String.format(java.util.Locale.ROOT, "p50 %.1f p95 %.0f p99 %.0f ms  missed %d slow %d/%d",
                         st.typicalMs, st.percentile(0.95), st.percentile(0.99), st.missed, st.slow, st.frames);
  }

  // Writing files is slow; never do it on the render thread.
  void flushInBackground() {
    Thread t = new Thread(new Runnable() { public void run() { flush(); } }, "FrameMetrics-flush");
    t.setDaemon(true);
    t.start();
  }

  void flush() {
    String json;
    String runtime = runtimeMetrics();
    int first, end;
    synchronized (this) {
      json = toJson(runtime);
      first = slowFlushed;
      end = slowFlushed = slowLogged;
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
        out.write(",draw_cpu_ms,between_draws_ms\n");
      }
      StringBuilder line = new StringBuilder(128);
      for (int row = first; row < end; row++) {
        line.setLength(0);
        int scene = slowScene[row];
        line.append(slowSeconds[row]).append(',').append(scene).append(',').append(stats[scene].name)
            .append(',').append(String.format(java.util.Locale.ROOT, "%.1f", slowMs[row])).append(',')
            .append(slowSwitch[row] ? "switch" : "");
        for (int i = 0; i < FrameBudget.N_PHASES; i++) {
          long us = slowPhaseUs[row * FrameBudget.N_PHASES + i];
          line.append(',').append(String.format(java.util.Locale.ROOT, "%.1f", us / 1000.0));
        }
        line.append(',');
        if (slowCpuUs[row] >= 0) line.append(slowCpuUs[row] / 1000.0);
        line.append(',').append(slowGapUs[row] / 1000.0);
        out.write(line.append('\n').toString());
      }
      out.close();
    } catch (Exception e) {
      println("[FrameMetrics] could not save: " + e.getMessage());
    }
  }

  // Only called by the writer. MXBean counters cover the JVM lifetime.
  // Collection time is not a stop-the-world pause measurement.
  String runtimeMetrics() {
    try {
      java.lang.management.MemoryUsage heap = java.lang.management.ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
      long collections = 0, gcMs = 0;
      for (java.lang.management.GarbageCollectorMXBean bean : java.lang.management.ManagementFactory.getGarbageCollectorMXBeans()) {
        long count = bean.getCollectionCount(), timeMs = bean.getCollectionTime();
        if (count >= 0) collections += count;
        if (timeMs >= 0) gcMs += timeMs;
      }
      return "  \"heap_used_bytes\": " + heap.getUsed() + ", \"heap_max_bytes\": " + heap.getMax()
          + ", \"gc_count\": " + collections + ", \"gc_time_ms\": " + gcMs + ",\n";
    } catch (RuntimeException unavailable) {
      return "";
    }
  }

  String toJson(String runtime) {
    StringBuilder j = new StringBuilder();
    j.append("{\n  \"session\": \"").append(sessionStamp).append("\",\n");
    j.append("  \"window\": \"").append(width).append('x').append(height).append("\",\n");
    j.append("  \"build\": \"").append(RELEASE_BUILD_ID).append("\",\n").append(runtime);
    // Smoke tests and fixed-step captures are not someone watching: the
    // screen-time report (scripts/scene_time.py) leaves them out.
    j.append("  \"automated\": ").append(SMOKE_TEST_MODE || frameClock.isFixed() || "1".equals(System.getenv(SOAK_ENV))).append(",\n");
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
        "    {\"scene\": %d, \"name\": \"%s\", \"frames\": %d, \"seconds\": %.1f, \"p50_ms\": %.0f, \"p95_ms\": %.0f, \"p99_ms\": %.0f, \"worst_ms\": %.1f, \"slow\": %d, \"hitches\": %d, \"missed\": %d, \"typical_ms\": %.2f, \"avg_phase_ms\": [",
        s, st.name, st.frames, st.seconds, st.percentile(0.5), st.percentile(0.95), st.percentile(0.99), st.worstMs, st.slow, st.hitches, st.missed, st.median()));
      for (int i = 0; i < FrameBudget.N_PHASES; i++) {
        j.append(i > 0 ? ", " : "").append(String.format(java.util.Locale.ROOT, "%.2f", st.phaseUsTotal[i] / 1000.0 / max(1, st.frames)));
      }
      j.append("]}");
    }
    j.append("\n  ]\n}\n");
    return j.toString();
  }
}
