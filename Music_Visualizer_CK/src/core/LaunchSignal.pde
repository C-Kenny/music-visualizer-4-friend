// LaunchSignal - tells show.sh the visualizer is on screen, so it can close
// its "starting" window (scripts/lib/launch-progress.sh, issue #61).
//
// show.sh sets MV_LAUNCH_READY_FILE to a path; the first time anything is
// visible (the startup dialog, the file picker or the first frame) we create
// that file. Once only: later calls return at once, with no file access.
// Without the variable (run.sh, installed builds) nothing happens. A failure
// to write is logged and ignored: the window then closes on its own timeout.

final String LAUNCH_READY_FILE_VARIABLE = "MV_LAUNCH_READY_FILE";
boolean launchReadySignalled = false;

void signalLaunchReady(String whatIsVisible) {
  if (launchReadySignalled) return;
  launchReadySignalled = true;
  String readyPath = System.getenv(LAUNCH_READY_FILE_VARIABLE);
  if (readyPath == null || readyPath.isEmpty()) return;
  try {
    java.nio.file.Files.write(java.nio.file.Paths.get(readyPath),
                              (whatIsVisible + "\n").getBytes("UTF-8"));
  } catch (Exception e) {
    println("[launch] could not write the ready file " + readyPath + ": " + e);
  }
}
