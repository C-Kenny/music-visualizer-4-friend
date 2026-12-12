// StallReporter.pde - writes a full thread dump if a piece of work runs too long.
//
// Why: when the sketch freezes, the useful question is "which thread is
// waiting for which lock, held by whom?". External tools (jcmd, jstack,
// kill -3) can't reach the sketch under the Processing snap: its private /tmp
// hides the attach socket and the CLI swallows the JVM's own dump. So the
// sketch watches itself: a daemon thread sleeps for the time limit and, if the
// work has not reported done by then, writes every thread's stack plus its
// lock ownership to a file in the user data folder.
//
// Usage:
//   StallReporter stall = new StallReporter("audio_device_probe", 8000);
//   ... work that might hang ...
//   stall.done();

class StallReporter {
  final String label;
  final long timeLimitMs;
  volatile boolean finished = false;

  StallReporter(String label, long timeLimitMs) {
    this.label = label;
    this.timeLimitMs = timeLimitMs;
    Thread watcher = new Thread(new Runnable() {
      public void run() { waitThenReport(); }
    }, "stall-reporter-" + label);
    watcher.setDaemon(true);  // never keeps the JVM alive
    watcher.start();
  }

  void done() {
    finished = true;
  }

  void waitThenReport() {
    try {
      Thread.sleep(timeLimitMs);
    } catch (InterruptedException ignored) {
      return;
    }
    if (finished) return;
    String path = userDataPath("stall_" + label + ".txt");
    String[] dump = threadDumpWithLocks();
    saveStrings(path, dump);
    println("[STALL] '" + label + "' still running after " + timeLimitMs
      + " ms. Thread dump with locks written to " + path);
  }
}

// Every live thread's stack, with the locks it holds and the lock it is
// waiting for, in the same spirit as jstack -l.
String[] threadDumpWithLocks() {
  java.lang.management.ThreadMXBean threads = java.lang.management.ManagementFactory.getThreadMXBean();
  boolean includeLocks = true;
  java.lang.management.ThreadInfo[] all = threads.dumpAllThreads(includeLocks, includeLocks);
  ArrayList<String> lines = new ArrayList<String>();
  lines.add("Thread dump at " + new java.util.Date());
  long[] deadlocked = threads.findDeadlockedThreads();
  lines.add("Deadlocked threads found by the JVM: " + (deadlocked == null ? 0 : deadlocked.length));
  for (java.lang.management.ThreadInfo info : all) {
    lines.add("");
    lines.add("\"" + info.getThreadName() + "\" state=" + info.getThreadState()
      + (info.getLockName() != null ? " waiting for " + info.getLockName()
         + (info.getLockOwnerName() != null ? " held by \"" + info.getLockOwnerName() + "\"" : "") : ""));
    // ThreadInfo.toString() cuts stacks at 8 frames; print them all ourselves.
    java.lang.management.MonitorInfo[] heldMonitors = info.getLockedMonitors();
    StackTraceElement[] stack = info.getStackTrace();
    for (int depth = 0; depth < stack.length; depth++) {
      lines.add("    at " + stack[depth]);
      for (java.lang.management.MonitorInfo monitor : heldMonitors) {
        if (monitor.getLockedStackDepth() == depth) lines.add("      - holds " + monitor);
      }
    }
    for (java.lang.management.LockInfo synchronizer : info.getLockedSynchronizers()) {
      lines.add("      - holds lock " + synchronizer);
    }
  }
  return lines.toArray(new String[0]);
}
