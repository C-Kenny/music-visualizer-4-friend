// TimedShell - run a short shell command (pactl and friends) with a hard time
// limit, so a stuck sound server can never freeze setup() or draw().
//
// Why this exists: a plain ProcessBuilder + readLine() waits as long as the
// child does. When PulseAudio/PipeWire stops answering, `pactl` never exits,
// and the thread that called it (often the drawing thread) hangs forever.
// Reproduced in Docker on 2026-12-13: with the sound server frozen at launch,
// setup() never finished. See documentation/production_readiness_for_live_shows.md.
//
// Usage:
//   String output = runShellWithTimeout("pactl get-default-sink", PACTL_TIME_LIMIT_MS);
//   if (output == null) { ... command failed or ran out of time, skip it ... }

// pactl normally answers in a few milliseconds. Two seconds is far beyond a
// healthy server and short enough that a dead one costs one short pause.
final long PACTL_TIME_LIMIT_MS = 2000;
// After the command exits (or is killed), how long to wait for the output
// reader to finish collecting what was already printed.
final long OUTPUT_DRAIN_LIMIT_MS = 200;

/**
 * Runs `command` through `sh -c`, with stderr merged into stdout.
 * Returns everything it printed, or null if it could not start, failed, or
 * ran past `timeLimitMs` (in which case it and its children are killed).
 * Never blocks the caller for much longer than `timeLimitMs`.
 */
String runShellWithTimeout(String command, long timeLimitMs) {
  Process process;
  try {
    process = new ProcessBuilder("sh", "-c", command).redirectErrorStream(true).start();
  } catch (Exception couldNotStart) {
    return null;
  }

  // Read output on a side thread: readLine() itself is what blocks forever
  // when the child hangs, so the caller must never call it directly.
  final StringBuilder collectedOutput = new StringBuilder();
  final java.io.InputStream outputStream = process.getInputStream();
  Thread outputReader = new Thread(new Runnable() {
    public void run() {
      try {
        java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(outputStream));
        String line;
        while ((line = reader.readLine()) != null) {
          synchronized (collectedOutput) { collectedOutput.append(line).append('\n'); }
        }
      } catch (Exception streamClosed) {
        // The process was killed or closed its output; nothing more to read.
      }
    }
  }, "TimedShell-output");
  // Daemon: a reader stuck on a dead pipe must never keep the app from quitting.
  outputReader.setDaemon(true);
  outputReader.start();

  boolean finishedInTime;
  try {
    finishedInTime = process.waitFor(timeLimitMs, java.util.concurrent.TimeUnit.MILLISECONDS);
  } catch (InterruptedException interrupted) {
    Thread.currentThread().interrupt();
    finishedInTime = false;
  }

  if (!finishedInTime) {
    // Kill pactl itself as well as the `sh` wrapper: killing only the shell
    // would leave pactl holding the output pipe open.
    java.util.Iterator<ProcessHandle> children = process.descendants().iterator();
    while (children.hasNext()) children.next().destroyForcibly();
    process.destroyForcibly();
    println("[Shell] gave up after " + timeLimitMs + " ms (sound server not answering?): " + command);
    return null;
  }

  try {
    outputReader.join(OUTPUT_DRAIN_LIMIT_MS);
  } catch (InterruptedException interrupted) {
    Thread.currentThread().interrupt();
  }
  if (process.exitValue() != 0) return null;
  synchronized (collectedOutput) { return collectedOutput.toString(); }
}
