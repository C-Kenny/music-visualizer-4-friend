/**
 * SoakProbe - long-run soak test hooks for scripts/test/soak.sh. Everything
 * here does nothing unless MV_SOAK=1 is set, so normal runs and shows are
 * unchanged (the overrides at the bottom only add one boolean check).
 *
 * A live show runs for hours and switches scenes hundreds of times. A scene
 * that makes a new offscreen buffer, shader or thread on every visit without
 * letting go of the old one leaks a little each time, and after enough
 * switches the show stutters (garbage collection) or dies (out of memory,
 * out of file handles, out of GL memory). The soak test makes those leaks
 * visible in minutes instead of hours:
 *
 *   - it steps through every scene in turn, again and again, with real scene
 *     switches (onExit, onEnter and the crossfade), the way the performer's
 *     bumpers do (switchSceneDirect)
 *   - just before leaving each scene it forces a garbage collection and
 *     writes one CSV row: heap in use after the collection, garbage
 *     collection totals, live threads, open files, process memory, GL objects
 *     Processing still tracks, and how many buffers / images / shaders the
 *     scene made during its visit
 *   - after MV_SOAK_SECONDS (or MV_SOAK_CYCLES full rounds) it quits cleanly
 *
 * scripts/test/soak-report.py turns the CSV into a verdict.
 *
 * It hooks itself into Processing's "pre" event (runs on the render thread
 * right before every draw()), so Music_Visualizer_CK.pde needs no change.
 *
 * Environment (set by soak.sh):
 *   MV_SOAK=1                 turn the probe on
 *   MV_SOAK_CSV               CSV file to write          (default soak.csv in the sketch folder)
 *   MV_SOAK_DWELL_SECONDS     time on each scene         (default 6)
 *   MV_SOAK_SECONDS           total run time, then quit  (default 1800)
 *   MV_SOAK_CYCLES            quit after this many full rounds (default: no limit)
 *   MV_SOAK_SCENES            only these scenes, numbers or names, e.g. "worm,54" (default: all)
 *   MV_SOAK_START_SECONDS     wait this long after start before the first switch (default 5)
 */

final String SOAK_ENV                  = "MV_SOAK";
final String SOAK_CSV_ENV              = "MV_SOAK_CSV";
final String SOAK_DWELL_ENV            = "MV_SOAK_DWELL_SECONDS";
final String SOAK_TOTAL_ENV            = "MV_SOAK_SECONDS";
final String SOAK_CYCLES_ENV           = "MV_SOAK_CYCLES";
final String SOAK_SCENES_ENV           = "MV_SOAK_SCENES";
final String SOAK_START_ENV            = "MV_SOAK_START_SECONDS";
final float  SOAK_DEFAULT_DWELL_SECONDS = 6;
final float  SOAK_DEFAULT_TOTAL_SECONDS = 1800;   // 30 minutes
final float  SOAK_DEFAULT_START_SECONDS = 5;      // let startup (warm-up, first song) settle
// After the forced collection, wait a moment before measuring so objects with
// cleanup hooks (GL resources are weak references) have been noticed as dead.
final float  SOAK_SETTLE_SECONDS        = 0.75;
final int    SOAK_GC_ROUNDS             = 2;      // a second pass catches what the first one freed
final float  BYTES_PER_MB               = 1024f * 1024f;
final float  KB_PER_MB                  = 1024f;

boolean soakEnabled = "1".equals(System.getenv(SOAK_ENV));
SoakProbe soakProbe = soakEnabled ? new SoakProbe() : null;

// The probe runs as a Processing "pre" listener, which Processing calls by
// reflection, so the class and the method have to be public.
public class SoakProbe {
  final float dwellSeconds = envFloat(SOAK_DWELL_ENV, SOAK_DEFAULT_DWELL_SECONDS);
  final float totalSeconds = envFloat(SOAK_TOTAL_ENV, SOAK_DEFAULT_TOTAL_SECONDS);
  final float startSeconds = envFloat(SOAK_START_ENV, SOAK_DEFAULT_START_SECONDS);
  final int   cycleLimit   = (int) envFloat(SOAK_CYCLES_ENV, 0);
  final String csvPath     = System.getenv(SOAK_CSV_ENV);

  java.io.PrintWriter csv;
  long startNanos = -1;
  long sceneShownSinceNanos = -1;
  long settleUntilNanos = -1;          // > 0 while waiting after the forced collection
  int[] sceneList;                     // scene ids to cycle through
  int nextListIndex = 0;
  int cycle = 0;                       // full rounds completed
  int visits = 0;
  boolean finished = false;
  int sceneOnScreen = -1;
  boolean firstSwitchDone = false;
  long heapAfterCollectionBytes = 0;   // measured right after the forced collection, before the scene makes new garbage

  // Made by the scene on screen during the current visit (see the overrides below).
  int visitBuffers = 0, visitImages = 0, visitShaders = 0;
  int totalBuffers = 0, totalImages = 0, totalShaders = 0;

  java.lang.reflect.Field glResourceList;   // PGraphicsOpenGL's private list of GL objects

  SoakProbe() {
    registerMethod("pre", this);
    try {
      glResourceList = processing.opengl.PGraphicsOpenGL.class.getDeclaredField("reachableWeakReferences");
      glResourceList.setAccessible(true);
    } catch (Throwable t) {
      println("[SOAK] GL object count unavailable: " + t);
    }
    println("[SOAK] on: dwell " + dwellSeconds + " s, total " + totalSeconds + " s"
            + (cycleLimit > 0 ? ", " + cycleLimit + " cycles" : ""));
  }

  float envFloat(String name, float fallback) {
    String value = System.getenv(name);
    if (value == null || value.trim().isEmpty()) return fallback;
    try { return Float.parseFloat(value.trim()); } catch (NumberFormatException e) { return fallback; }
  }

  float secondsSince(long nanos) { return (System.nanoTime() - nanos) / 1e9f; }

  // Called by Processing before every draw(), on the render thread.
  public void pre() {
    if (finished) return;
    try {
      step();
    } catch (Throwable t) {
      if (isThreadStopSignal(t)) throw (Error) t;
      println("[SOAK] probe error: " + t);
    }
  }

  void step() {
    if (startNanos < 0) startNanos = System.nanoTime();
    if (scenes == null || sceneSwitcher == null || sceneGuard == null) return;
    if (sceneList == null) {
      sceneList = resolveScenes(System.getenv(SOAK_SCENES_ENV));
      openCsv();
      println("[SOAK] cycling " + sceneList.length + " scenes");
    }
    if (secondsSince(startNanos) < startSeconds) return;
    if (!firstSwitchDone) {
      // Start the first cycle on the first listed scene, so every cycle has
      // exactly the listed scenes in it.
      firstSwitchDone = true;
      if (sceneList.length == 0) { println("[SOAK] no scenes to cycle"); finish(); return; }
      nextListIndex = 1 % sceneList.length;
      if (sceneList[0] != config.STATE) switchWithCounting(sceneList[0]);
      else beginVisit();
      return;
    }

    // A scene change we did not ask for (SceneGuard skipping a broken scene)
    // starts a new visit too.
    if (config.STATE != sceneOnScreen) beginVisit();

    if (settleUntilNanos > 0) {
      if (System.nanoTime() < settleUntilNanos) return;
      settleUntilNanos = -1;
      writeSample();
      if (isDone()) { finish(); return; }
      switchToNextScene();
      return;
    }
    if (secondsSince(sceneShownSinceNanos) >= dwellSeconds) {
      for (int i = 0; i < SOAK_GC_ROUNDS; i++) System.gc();
      heapAfterCollectionBytes = java.lang.management.ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed();
      settleUntilNanos = System.nanoTime() + (long) (SOAK_SETTLE_SECONDS * 1e9f);
    }
  }

  void beginVisit() {
    visitBuffers = visitImages = visitShaders = 0;
    markSceneShown();
  }

  void markSceneShown() {
    sceneOnScreen = config.STATE;
    sceneShownSinceNanos = System.nanoTime();
    settleUntilNanos = -1;
  }

  // The counts start before the switch, so what onEnter() makes counts for
  // the scene that made it.
  void switchWithCounting(int next) {
    visitBuffers = visitImages = visitShaders = 0;
    switchSceneDirect(next);
    markSceneShown();
  }

  boolean isDone() {
    if (secondsSince(startNanos) >= totalSeconds) return true;
    return cycleLimit > 0 && cycle >= cycleLimit;
  }

  void switchToNextScene() {
    int next = -1;
    for (int tries = 0; tries < sceneList.length; tries++) {
      int candidateIndex = nextListIndex;
      int candidate = sceneList[candidateIndex];
      nextListIndex = (nextListIndex + 1) % sceneList.length;
      if (candidateIndex == 0) {   // back to the first scene: a full cycle is done
        cycle++;
        println("[SOAK] cycle " + cycle + " done after " + nf(secondsSince(startNanos), 0, 0) + " s");
        logThreadGroups();
        if (isDone()) { finish(); return; }
      }
      if (!sceneGuard.isBlacklisted(candidate)) { next = candidate; break; }
    }
    if (next < 0) { println("[SOAK] every scene is blacklisted"); finish(); return; }
    visits++;
    if (next == config.STATE) { beginVisit(); return; }   // a one-scene list
    // The new visit starts before the switch, so what onEnter() makes counts
    // for the scene that made it.
    switchWithCounting(next);
  }

  void finish() {
    finished = true;
    println("[SOAK] done: " + visits + " visits, " + cycle + " cycles, "
            + nf(secondsSince(startNanos), 0, 0) + " s");
    logThreadGroups();
    if (csv != null) csv.close();
    exit();
  }

  // ── scene list ────────────────────────────────────────────────────────────
  int[] resolveScenes(String wanted) {
    IntList ids = new IntList();
    if (wanted == null || wanted.trim().isEmpty()) {
      for (int i = 0; i < SCENE_COUNT; i++) if (scenes[i] != null) ids.append(i);
      return ids.array();
    }
    for (String token : splitTokens(wanted, ", ")) {
      int id = sceneIdFor(token);
      if (id >= 0) ids.append(id);
      else println("[SOAK] no scene matches '" + token + "'");
    }
    return ids.array();
  }

  int sceneIdFor(String token) {
    try {
      int id = Integer.parseInt(token);
      return (id >= 0 && id < SCENE_COUNT && scenes[id] != null) ? id : -1;
    } catch (NumberFormatException notANumber) { }
    String wantedName = simplifiedName(token);
    for (int i = 0; i < SCENE_COUNT; i++) {
      if (scenes[i] != null && simplifiedName(sceneClassName(i)).equals(wantedName)) return i;
    }
    return -1;
  }

  String simplifiedName(String name) {
    String simple = name.toLowerCase().replace("_", "");
    return simple.endsWith("scene") ? simple.substring(0, simple.length() - "scene".length()) : simple;
  }

  String sceneClassName(int id) {
    return (id >= 0 && id < SCENE_COUNT && scenes[id] != null) ? scenes[id].getClass().getSimpleName() : "none";
  }

  // ── measuring ─────────────────────────────────────────────────────────────
  void openCsv() {
    String path = (csvPath != null && !csvPath.isEmpty()) ? csvPath : sketchPath("soak.csv");
    try {
      csv = new java.io.PrintWriter(new java.io.FileWriter(path, false));
      csv.println("elapsed_s,cycle,visit,scene_id,scene,heap_used_mb,heap_committed_mb,heap_max_mb,"
                  + "nonheap_mb,direct_buffers_mb,rss_mb,gc_count,gc_time_ms,threads,open_files,"
                  + "gl_live,gl_pending,gl_textures,gl_framebuffers,gl_shaders,gl_vertex_buffers,"
                  + "visit_buffers,visit_images,visit_shaders,total_buffers,total_images,total_shaders,"
                  + "blacklisted,fps");
      csv.flush();
      println("[SOAK] writing " + path);
    } catch (java.io.IOException e) {
      println("[SOAK] cannot write " + path + ": " + e);
    }
  }

  void writeSample() {
    java.lang.management.MemoryMXBean memory = java.lang.management.ManagementFactory.getMemoryMXBean();
    java.lang.management.MemoryUsage heap = memory.getHeapMemoryUsage();
    long gcCount = 0, gcMillis = 0;
    for (java.lang.management.GarbageCollectorMXBean gc : java.lang.management.ManagementFactory.getGarbageCollectorMXBeans()) {
      gcCount += Math.max(0, gc.getCollectionCount());
      gcMillis += Math.max(0, gc.getCollectionTime());
    }
    long directBytes = 0;
    for (java.lang.management.BufferPoolMXBean pool : java.lang.management.ManagementFactory.getPlatformMXBeans(java.lang.management.BufferPoolMXBean.class)) {
      if ("direct".equals(pool.getName())) directBytes = pool.getMemoryUsed();
    }
    int threads = java.lang.management.ManagementFactory.getThreadMXBean().getThreadCount();
    String[] openFiles = new java.io.File("/proc/self/fd").list();
    int[] gl = countGlObjects();
    int blacklistedCount = sceneGuard.blacklistedNames().size();

    StringBuilder row = new StringBuilder();
    row.append(nf(secondsSince(startNanos), 0, 1)).append(',')
       .append(cycle).append(',').append(visits).append(',')
       .append(sceneOnScreen).append(',').append(sceneClassName(sceneOnScreen)).append(',')
       .append(mb(heapAfterCollectionBytes)).append(',').append(mb(heap.getCommitted())).append(',')
       .append(mb(heap.getMax())).append(',').append(mb(memory.getNonHeapMemoryUsage().getUsed())).append(',')
       .append(mb(directBytes)).append(',').append(nf(residentMemoryMb(), 0, 1)).append(',')
       .append(gcCount).append(',').append(gcMillis).append(',')
       .append(threads).append(',').append(openFiles == null ? -1 : openFiles.length).append(',');
    for (int value : gl) row.append(value).append(',');
    row.append(visitBuffers).append(',').append(visitImages).append(',').append(visitShaders).append(',')
       .append(totalBuffers).append(',').append(totalImages).append(',').append(totalShaders).append(',')
       .append(blacklistedCount).append(',').append(nf(frameRate, 0, 1));
    if (csv != null) { csv.println(row); csv.flush(); }
  }

  String mb(long bytes) { return nf(bytes / BYTES_PER_MB, 0, 1); }

  // Process memory as the OS sees it. Under software GL (Docker) textures and
  // framebuffers live here too, so GL leaks show up even when the heap is flat.
  float residentMemoryMb() {
    try {
      for (String line : java.nio.file.Files.readAllLines(java.nio.file.Paths.get("/proc/self/status"))) {
        if (line.startsWith("VmRSS:")) return Float.parseFloat(splitTokens(line, " \t")[1]) / KB_PER_MB;
      }
    } catch (Throwable ignored) { }
    return -1;
  }

  // { live, pending clean-up, textures, framebuffers, shaders, vertex buffers }
  // from Processing's own list of GL objects. "live" ones are still in use
  // after the forced collection; "pending" ones are dead but not yet freed
  // (Processing frees at most ten of those per GL object it creates).
  int[] countGlObjects() {
    int[] counts = { -1, -1, 0, 0, 0, 0 };
    if (glResourceList == null) return counts;
    try {
      java.util.List<?> tracked = (java.util.List<?>) glResourceList.get(null);
      Object[] snapshot;
      synchronized (tracked) { snapshot = tracked.toArray(); }
      int live = 0, pending = 0;
      for (Object item : snapshot) {
        java.lang.ref.Reference<?> resource = (java.lang.ref.Reference<?>) item;
        if (resource.get() == null) { pending++; continue; }
        live++;
        String kind = item.getClass().getSimpleName();
        if (kind.endsWith("Texture")) counts[2]++;
        else if (kind.endsWith("FrameBuffer")) counts[3]++;
        else if (kind.endsWith("Shader")) counts[4]++;
        else if (kind.endsWith("VertexBuffer")) counts[5]++;
      }
      counts[0] = live;
      counts[1] = pending;
    } catch (Throwable t) {
      println("[SOAK] GL object count failed: " + t);
      glResourceList = null;
    }
    return counts;
  }

  // Thread names with the numbers taken out ("pool-3-thread-7" -> "pool-#-thread-#"),
  // counted, so a thread that is started on every visit stands out in the log.
  void logThreadGroups() {
    java.util.TreeMap<String, Integer> groups = new java.util.TreeMap<String, Integer>();
    for (Thread thread : Thread.getAllStackTraces().keySet()) {
      String group = thread.getName().replaceAll("[0-9]+", "#");
      Integer seen = groups.get(group);
      groups.put(group, seen == null ? 1 : seen + 1);
    }
    StringBuilder line = new StringBuilder("[SOAK] threads cycle=" + cycle + ":");
    for (java.util.Map.Entry<String, Integer> entry : groups.entrySet()) {
      line.append(' ').append(entry.getKey().replace(' ', '_')).append('=').append(entry.getValue());
    }
    println(line);
  }

  void countBuffer() { visitBuffers++; totalBuffers++; }
  void countImage()  { visitImages++;  totalImages++; }
  void countShader() { visitShaders++; totalShaders++; }
}

// Soak mode: count what the scene on screen makes. The narrowest overloads,
// which the other PApplet overloads call, so each call is counted once.
// Calls on a PGraphics (pg.loadShader) are not counted.
public PGraphics createGraphics(int w, int h, String renderer, String path) {
  if (soakProbe != null) soakProbe.countBuffer();
  return super.createGraphics(w, h, renderer, path);
}

public PImage loadImage(String filename, String extension) {
  if (soakProbe != null) soakProbe.countImage();
  return super.loadImage(filename, extension);
}

public PShader loadShader(String fragFilename) {
  if (soakProbe != null) soakProbe.countShader();
  return super.loadShader(fragFilename);
}

public PShader loadShader(String fragFilename, String vertFilename) {
  if (soakProbe != null) soakProbe.countShader();
  return super.loadShader(fragFilename, vertFilename);
}
