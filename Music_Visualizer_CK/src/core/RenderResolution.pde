/**
 * RenderResolution - how big the sketch window (and so every scene's picture) is.
 *
 * The window size chosen at launch is the size every scene renders at for the
 * whole run: F11 fullscreen only stretches that picture to fill the display.
 * So a smaller size here is the way to make a slow machine keep up, and to
 * preview a 1080p venue laptop on a bigger development screen.
 *
 * Where the size comes from, first match wins:
 *   1. a sketch argument     --resolution=1920x1080   (./show.sh passes it through)
 *   2. the file .resolution  one line: 1920x1080      (in the user data folder, like .display)
 *   3. otherwise             the whole display, less room for the taskbar
 * The word "auto" in either place also means "the whole display".
 * A size bigger than the display is shrunk to fit it.
 */

final String RESOLUTION_FILE = ".resolution";
final String RESOLUTION_ARG = "--resolution=";
final int    TASKBAR_ROOM = 80;      // pixels left free below a full-height window

// "1920x1080" -> {1920, 1080}; anything else (including "auto") -> null.
int[] parseResolution(String text) {
  if (text == null) return null;
  String[] parts = text.trim().toLowerCase().split("x");
  if (parts.length != 2) return null;
  try {
    int w = Integer.parseInt(parts[0].trim()), h = Integer.parseInt(parts[1].trim());
    if (w > 0 && h > 0) return new int[] { w, h };
  } catch (NumberFormatException e) { }
  return null;
}

// The size asked for, or null to fill the display. Safe to call from settings().
int[] requestedResolution() {
  if (args != null) {
    for (String arg : args) {
      if (arg.startsWith(RESOLUTION_ARG)) return parseResolution(arg.substring(RESOLUTION_ARG.length()));
    }
  }
  int[] fromSettings = settingsResolution();   // Window size setting (AppSettings.pde)
  if (fromSettings != null) return fromSettings;
  try {
    java.io.File f = new java.io.File(userDataPath(RESOLUTION_FILE));
    if (f.exists()) {
      String[] lines = loadStrings(f.getAbsolutePath());
      if (lines != null && lines.length > 0) return parseResolution(lines[0]);
    }
  } catch (Exception e) {
    println("[RESOLUTION] could not read " + RESOLUTION_FILE + ": " + e.getMessage());
  }
  return null;
}

// The window size to open with, given the display's size.
int[] chooseWindowSize(int displayW, int displayH) {
  int[] asked = requestedResolution();
  int w = displayW, h = displayH;
  if (asked != null) {
    w = min(asked[0], displayW);
    h = min(asked[1], displayH);
  }
  if (h >= displayH) h = displayH - TASKBAR_ROOM;     // a full-height window would sit under the taskbar
  println("[RESOLUTION] " + w + "x" + h + (asked == null ? " (whole display)" : " (asked for " + asked[0] + "x" + asked[1] + ")"));
  return new int[] { w, h };
}
