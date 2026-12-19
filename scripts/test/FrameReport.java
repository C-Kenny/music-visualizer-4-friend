// java scripts/test/FrameReport.java .docker-out/frames-.../frames.jfr
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import jdk.jfr.consumer.*;

public class FrameReport {
  static class Frame {
    final Instant start;
    Instant end;
    final int number;
    final long thread;
    long ns;
    final Map<String, Long> bytes = new HashMap<>();
    Frame(RecordedEvent e) {
      start = e.getStartTime();
      end = e.getEndTime();
      number = e.getInt("number");
      thread = e.getThread().getJavaThreadId();
      ns = e.getDuration().toNanos();
    }
  }

  static String marker(RecordedEvent event) {
    if (event.getStackTrace() == null) return "no stack";
    for (RecordedFrame f : event.getStackTrace().getFrames()) {
      RecordedMethod method = f.getMethod();
      String owner = method.getType().getName();
      if (owner.startsWith("Music_Visualizer_CK"))
        return owner.substring(owner.lastIndexOf('$') + 1) + "." + method.getName() + ":" + f.getLineNumber();
    }
    return "outside sketch";
  }

  public static void main(String[] args) throws Exception {
    Locale.setDefault(Locale.ROOT);
    Path file = Path.of(args[0]);
    List<RecordedEvent> pauses = new ArrayList<>();
    TreeMap<Instant, Frame> frames = new TreeMap<>();
    try (RecordingFile recording = new RecordingFile(file)) {
      while (recording.hasMoreEvents()) {
        RecordedEvent e = recording.readEvent();
        if (e.getEventType().getName().equals("jdk.GCPhasePause")) pauses.add(e);
        if (e.getEventType().getName().equals("Music_Visualizer_CK$DrawInterval"))
          frames.put(e.getStartTime(), new Frame(e));
      }
    }
    long duration = frames.values().stream().mapToLong(f -> f.ns).sum();
    if (frames.isEmpty())
      throw new IllegalArgumentException("Need 20 seconds of DrawInterval events from frame-capture.sh");
    long elapsed = java.time.Duration.between(frames.firstKey(), frames.lastEntry().getValue().end).toNanos();
    if (elapsed < 19_990_000_000L || duration > elapsed || duration < elapsed * .98)
      throw new IllegalStateException("Missing or overlapping draw intervals");
    // Include the marker overhead in each start-to-start interval.
    Map.Entry<Instant, Frame> previous = null;
    for (var current : frames.entrySet()) {
      if (previous != null) {
        if (current.getValue().number != previous.getValue().number + 1)
          throw new IllegalStateException("Missing draw marker");
        previous.getValue().end = current.getKey();
        previous.getValue().ns = java.time.Duration.between(previous.getKey(), current.getKey()).toNanos();
      }
      previous = current;
    }
    List<Frame> slow = new ArrayList<>(frames.values());
    slow.sort(Comparator.comparingLong((Frame f) -> f.ns).reversed());
    int tail = (slow.size() + 99) / 100;
    double meanTail = slow.stream().limit(tail).mapToLong(f -> f.ns).average().orElseThrow();
    System.out.printf("%d draws over %.3f s, %.2f FPS, 1%% low %.2f FPS (slowest %d mean %.2f ms)%n",
        slow.size(), elapsed / 1e9, slow.size() * 1e9 / elapsed, 1e9 / meanTail, tail, meanTail / 1e6);
    // JFR chunks can arrive out of order. Match by timestamp and thread.
    try (RecordingFile recording = new RecordingFile(file)) {
      while (recording.hasMoreEvents()) {
        RecordedEvent e = recording.readEvent();
        if (!e.getEventType().getName().equals("jdk.ObjectAllocationSample")) continue;
        var entry = frames.floorEntry(e.getStartTime());
        if (entry == null) continue;
        Frame f = entry.getValue();
        if (e.getStartTime().isBefore(f.end) && e.getThread().getJavaThreadId() == f.thread)
          f.bytes.merge(marker(e), e.getLong("weight"), Long::sum);
      }
    }
    for (Frame f : slow.subList(0, Math.min(15, slow.size()))) {
      long pauseNs = 0;
      for (RecordedEvent pause : pauses) {
        Instant start = f.start.isAfter(pause.getStartTime()) ? f.start : pause.getStartTime();
        Instant end = f.end.isBefore(pause.getEndTime()) ? f.end : pause.getEndTime();
        if (end.isAfter(start)) pauseNs += java.time.Duration.between(start, end).toNanos();
      }
      System.out.printf("draw %d %.3f ms, GC overlap %.3f ms, sampled allocation weights (KiB)%n",
          f.number, f.ns / 1e6, pauseNs / 1e6);
      if (f.bytes.isEmpty()) System.out.println("  no samples");
      f.bytes.entrySet().stream().sorted(Map.Entry.<String,Long>comparingByValue().reversed())
        .limit(5).forEach(e -> System.out.printf("  %9.1f  %s%n", e.getValue() / 1024.0, e.getKey()));
    }
  }
}
