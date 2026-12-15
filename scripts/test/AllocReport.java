// AllocReport.java - how much memory does one scene allocate per drawn frame?
//
//   java scripts/test/AllocReport.java <recording.jfr> <window-start-epoch-ns>
//        <window-end-epoch-ns> <draws-in-window> <fps> [generated-sketch.java] [top-sites]
//
// Run by alloc-profile.sh (single-file source launch, JDK 11+, no build). Reads
// the Java Flight Recorder allocation samples (jdk.ObjectAllocationSample: the
// "weight" of each sample is the bytes it stands for, so the weights add up to
// the real allocation) inside the measuring window, which spans an exact
// number of pretend-time draws. Prints:
//   - bytes per drawn frame caused by the scene (stack has a drawScene frame)
//   - bytes per drawn frame on the whole render thread (scene + main loop + HUD)
//   - MB/s at the given frame rate, garbage collections in the window
//   - the top allocation sites in sketch code, with the generated Java line
// The last line is machine-readable for ranking ("ALLOC scene=...").
import java.nio.file.*;
import java.util.*;
import jdk.jfr.consumer.*;

public class AllocReport {
  static final String SKETCH_CLASS_PREFIX = "Music_Visualizer_CK";
  static final String SCENE_DRAW_METHOD = "drawScene";
  // Test-mode picture saving is the measuring tool, not the scene: left out.
  static final String MEASURING_TOOL_CLASS = "SpeedTestMode";
  static final int DEFAULT_TOP_SITES = 8;
  static final double BYTES_PER_MEGABYTE = 1024.0 * 1024.0;
  static final double BYTES_PER_KILOBYTE = 1024.0;
  static final double NANOS_PER_MILLI = 1_000_000.0;

  public static void main(String[] args) throws Exception {
    if (args.length < 5) {
      System.err.println("usage: AllocReport <jfr> <start-ns> <end-ns> <draws> <fps> [java-source] [top]");
      System.exit(64);
    }
    Path recording = Paths.get(args[0]);
    long windowStart = Long.parseLong(args[1]);
    long windowEnd = Long.parseLong(args[2]);
    long draws = Long.parseLong(args[3]);
    int fps = Integer.parseInt(args[4]);
    List<String> sourceLines = (args.length > 5 && Files.exists(Paths.get(args[5])))
        ? Files.readAllLines(Paths.get(args[5])) : Collections.emptyList();
    int topSites = args.length > 6 ? Integer.parseInt(args[6]) : DEFAULT_TOP_SITES;

    long sceneBytes = 0;
    Map<Long, Long> bytesByThread = new HashMap<>();
    Long sceneThread = null;
    Map<String, Long> bytesBySite = new HashMap<>();
    // Render-thread allocation outside the scene (main loop, HUDs, overlays),
    // kept per thread until the scene's thread is known.
    Map<Long, Map<String, Long>> outsideSceneByThread = new HashMap<>();
    int collections = 0;
    double longestPauseMillis = 0;
    double totalPauseMillis = 0;

    for (RecordedEvent event : RecordingFile.readAllEvents(recording)) {
      long at = event.getStartTime().getEpochSecond() * 1_000_000_000L + event.getStartTime().getNano();
      if (at < windowStart || at > windowEnd) continue;
      String type = event.getEventType().getName();
      if (type.equals("jdk.GarbageCollection")) {
        collections++;
        double pauseMillis = event.getDuration("sumOfPauses").toNanos() / NANOS_PER_MILLI;
        totalPauseMillis += pauseMillis;
        longestPauseMillis = Math.max(longestPauseMillis, pauseMillis);
        continue;
      }
      if (!type.equals("jdk.ObjectAllocationSample")) continue;
      RecordedThread thread = event.getThread("eventThread");
      RecordedStackTrace stack = event.getStackTrace();
      if (thread == null || stack == null) continue;
      if (stackHasClass(stack, MEASURING_TOOL_CLASS)) continue;
      long weight = event.getLong("weight");
      bytesByThread.merge(thread.getId(), weight, Long::sum);
      if (!stackHasMethod(stack, SCENE_DRAW_METHOD)) {
        outsideSceneByThread.computeIfAbsent(thread.getId(), id -> new HashMap<>())
            .merge(siteOf(stack, sourceLines) + "  [" + event.getClass("objectClass").getName() + "]", weight, Long::sum);
        continue;
      }
      sceneThread = thread.getId();
      sceneBytes += weight;
      String allocatedType = event.getClass("objectClass").getName();
      bytesBySite.merge(siteOf(stack, sourceLines) + "  [" + allocatedType + "]", weight, Long::sum);
    }

    long threadBytes = sceneThread == null ? 0 : bytesByThread.get(sceneThread);
    double scenePerDraw = draws > 0 ? (double) sceneBytes / draws : 0;
    double threadPerDraw = draws > 0 ? (double) threadBytes / draws : 0;
    System.out.printf("scene allocation:  %8.1f KB per drawn frame = %6.2f MB/s at %d fps%n",
        scenePerDraw / BYTES_PER_KILOBYTE, scenePerDraw * fps / BYTES_PER_MEGABYTE, fps);
    System.out.printf("render thread all: %8.1f KB per drawn frame = %6.2f MB/s at %d fps%n",
        threadPerDraw / BYTES_PER_KILOBYTE, threadPerDraw * fps / BYTES_PER_MEGABYTE, fps);
    System.out.printf("garbage collections in window: %d, total pause %.1f ms, longest %.1f ms (%d draws)%n",
        collections, totalPauseMillis, longestPauseMillis, draws);
    System.out.println("top allocation sites (KB per drawn frame):");
    printTopSites(bytesBySite, draws, topSites);
    if (sceneThread != null && outsideSceneByThread.containsKey(sceneThread)) {
      System.out.println("top render-thread sites outside the scene (KB per drawn frame):");
      printTopSites(outsideSceneByThread.get(sceneThread), draws, topSites);
    }
    System.out.printf(Locale.ROOT, "ALLOC sceneBytesPerDraw=%.0f threadBytesPerDraw=%.0f sceneMBps=%.3f threadMBps=%.3f gcs=%d longestPauseMs=%.1f%n",
        scenePerDraw, threadPerDraw, scenePerDraw * fps / BYTES_PER_MEGABYTE,
        threadPerDraw * fps / BYTES_PER_MEGABYTE, collections, longestPauseMillis);
  }

  static void printTopSites(Map<String, Long> bytesBySite, long draws, int topSites) {
    bytesBySite.entrySet().stream()
        .sorted((a, b) -> Long.compare(b.getValue(), a.getValue()))
        .limit(topSites)
        .forEach(site -> System.out.printf("  %8.2f  %s%n", site.getValue() / (double) Math.max(1, draws) / BYTES_PER_KILOBYTE, site.getKey()));
  }

  static boolean stackHasMethod(RecordedStackTrace stack, String methodName) {
    for (RecordedFrame frame : stack.getFrames()) {
      if (frame.getMethod() != null && methodName.equals(frame.getMethod().getName())) return true;
    }
    return false;
  }

  static boolean stackHasClass(RecordedStackTrace stack, String classSuffix) {
    for (RecordedFrame frame : stack.getFrames()) {
      if (frame.getMethod() != null && frame.getMethod().getType().getName().endsWith("$" + classSuffix)) return true;
    }
    return false;
  }

  // The first sketch-code frame from the top (the allocating line, or the
  // sketch line that called into Processing / Java that allocated), plus the
  // library call it made, when a library did the allocating.
  static String siteOf(RecordedStackTrace stack, List<String> sourceLines) {
    String libraryEntry = null;
    for (RecordedFrame frame : stack.getFrames()) {
      if (frame.getMethod() == null) continue;
      String className = frame.getMethod().getType().getName();
      String method = frame.getMethod().getName();
      if (!className.startsWith(SKETCH_CLASS_PREFIX)) {
        libraryEntry = shortName(className) + "." + method;
        continue;
      }
      int line = frame.getLineNumber();
      String code = (line > 0 && line <= sourceLines.size()) ? sourceLines.get(line - 1).trim() : "";
      return shortName(className) + "." + method + ":" + line
          + (libraryEntry != null ? " -> " + libraryEntry : "")
          + (code.isEmpty() ? "" : "  | " + code);
    }
    return "(no sketch frame) " + libraryEntry;
  }

  static String shortName(String className) {
    int dollar = className.lastIndexOf('$');
    int dot = className.lastIndexOf('.');
    return className.substring(Math.max(dollar, dot) + 1);
  }
}
