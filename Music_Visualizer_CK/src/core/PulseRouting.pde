// PulseRouting - choose which PulseAudio/PipeWire source the live input listens
// to WITHOUT changing the computer's settings.
//
// Java only sees ALSA's "default" capture device, which the ALSA Pulse plugin
// connects to the system's default source (usually the microphone). The old
// way to listen to something else was `pactl set-default-source`: that changed
// the default for every app on the machine and had to be put back on exit, so
// a crash or a forced stop left the mic default pointing at a monitor.
//
// Now: the visualizer opens its capture stream as usual, then moves ONLY its
// own stream (matched by our process id) with `pactl move-source-output`.
// The system default input is never changed, so a crash leaves nothing to
// restore. One side effect: WirePlumber remembers the last move for "ALSA
// plug-in [java]" capture streams. That is why the stream is ALWAYS routed
// explicitly (to the chosen source, else to the current system default), so
// a remembered target can never redirect a later launch.
//
// Launch-time shortcut: `./run.sh live` (or `./show.sh live`) also exports
// PULSE_SOURCE, which libpulse reads per process, so the stream opens on the
// speaker monitor straight away and the move below is a no-op.
//
// Every pactl call is time-limited (TimedShell.pde), so a stuck sound server
// costs at most a short pause, never a frozen picture.

// Source the live capture should use; null = the system default (no routing).
String chosenCaptureSource = null;

// MV_LISTEN_TO=speakers (set by `./run.sh live`): listen to whatever this
// computer is playing, i.e. the monitor of the default output.
final String LISTEN_TO_SPEAKERS = "speakers";

/** Called once in setup(): applies MV_LISTEN_TO from the launch scripts. */
void applyLaunchListenChoice() {
  String listenTo = System.getenv("MV_LISTEN_TO");
  if (listenTo == null || !LISTEN_TO_SPEAKERS.equalsIgnoreCase(listenTo.trim())) return;
  String monitor = speakerMonitorSourceName();
  if (monitor == null) {
    println("[Audio] listen to speakers: could not find the default output's monitor (no pactl?) - using the default input");
    return;
  }
  chosenCaptureSource = monitor;
  println("[Audio] listening to what this computer plays: " + monitor);
}

/** The monitor of the default output, e.g. "alsa_output.pci-...analog-stereo.monitor". */
String speakerMonitorSourceName() {
  if (!isLinuxForPulse()) return null;
  String sink = runShellWithTimeout("pactl get-default-sink", PACTL_TIME_LIMIT_MS);
  if (sink == null || sink.trim().length() == 0) return null;
  return sink.trim() + ".monitor";
}

/** Pick a source for the live input (null = back to the system default). */
void chooseCaptureSource(String sourceName) {
  chosenCaptureSource = sourceName;
  println("[Audio] live input source -> " + (sourceName != null ? sourceName : "system default"));
}

/**
 * Move this process's capture stream(s) to chosenCaptureSource. Call after a
 * DEVICE-mode line opens. No-op when nothing is chosen, on non-Linux, or when
 * the stream is already there.
 */
void routeLiveCaptureToChosenSource() {
  if (!isLinuxForPulse()) return;
  // Nothing chosen = follow the system default input. Routed explicitly
  // because PipeWire's WirePlumber remembers the last move for "ALSA plug-in
  // [java]" capture streams and would otherwise replay an old choice (e.g.
  // the speaker monitor) on a plain `device` launch.
  String target = chosenCaptureSource;
  if (target == null) {
    String systemDefault = runShellWithTimeout("pactl get-default-source", PACTL_TIME_LIMIT_MS);
    if (systemDefault == null || systemDefault.trim().length() == 0) return;
    target = systemDefault.trim();
  }
  String listing = runShellWithTimeout("pactl list source-outputs", PACTL_TIME_LIMIT_MS);
  if (listing == null) return;
  String targetIndex = sourceIndexForName(target);
  String ourProcessId = String.valueOf(ProcessHandle.current().pid());

  // Plain-text format (works on every pactl version, JSON needs 16+):
  //   Source Output #2418
  //       Source: 91
  //           application.process.id = "92673"
  String streamIndex = null;
  String streamSource = null;
  int moved = 0;
  for (String rawLine : listing.split("\n")) {
    String line = rawLine.trim();
    if (line.startsWith("Source Output #")) {
      streamIndex = line.substring("Source Output #".length()).trim();
      streamSource = null;
    } else if (line.startsWith("Source:")) {
      streamSource = line.substring("Source:".length()).trim();
    } else if (line.startsWith("application.process.id") && streamIndex != null) {
      boolean ours = line.endsWith("\"" + ourProcessId + "\"");
      boolean alreadyThere = targetIndex != null && targetIndex.equals(streamSource);
      if (ours && !alreadyThere && streamIndex.matches("[0-9]+")) {
        if (runShellWithTimeout("pactl move-source-output " + streamIndex + " " + shellQuoteArgument(target),
            PACTL_TIME_LIMIT_MS) != null) moved++;
      }
      streamIndex = null;
    }
  }
  if (moved > 0) println("[Audio] live input moved to " + target);
}

// "pactl list short sources" -> index for a source name, or null.
String sourceIndexForName(String sourceName) {
  String sources = runShellWithTimeout("pactl list short sources", PACTL_TIME_LIMIT_MS);
  if (sources == null) return null;
  for (String line : sources.split("\n")) {
    String[] columns = line.trim().split("\\s+");
    if (columns.length >= 2 && columns[1].equals(sourceName)) return columns[0];
  }
  return null;
}

boolean isLinuxForPulse() {
  return System.getProperty("os.name", "").toLowerCase().contains("linux");
}

String shellQuoteArgument(String text) {
  return "'" + text.replace("'", "'\\''") + "'";
}
