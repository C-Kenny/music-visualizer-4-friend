/**
 * DisplayManager - runtime display selection and fullscreen for live shows.
 *
 * Hotkeys (wired in main keyPressed()):
 *   F11           toggle "fill current display" mode (borderless-style fullscreen)
 *   Ctrl+1..9     move window to display N (1-indexed in UI, 0-indexed internally)
 *
 * Persists last display index + fullscreen flag in Music_Visualizer_CK/.display
 * so the window comes up on the projector automatically next launch.
 *
 * Note: P3D's true OS-fullscreen toggle requires a sketch restart (fullScreen()
 * is settings()-only). This class instead resizes the window to fill the chosen
 * display's bounds - same visual result for venue use, fully runtime-toggleable.
 */
import java.awt.GraphicsEnvironment;
import java.awt.GraphicsDevice;
import java.awt.Rectangle;

class DisplayManager {
  final String PREFS_FILE = ".display";

  volatile int lastDisplay = 0;       // 0-indexed
  volatile boolean fullscreen = false;
  volatile boolean moving = false;

  Rectangle[] displays() {
    GraphicsDevice[] gds = GraphicsEnvironment.getLocalGraphicsEnvironment().getScreenDevices();
    Rectangle[] out = new Rectangle[gds.length];
    for (int i = 0; i < gds.length; i++) {
      out[i] = gds[i].getDefaultConfiguration().getBounds();
    }
    return out;
  }

  int displayCount() { return displays().length; }

  void moveTo(int idx) {
    requestMove(idx, fullscreen);
  }

  void toggleFullscreen() {
    requestMove(lastDisplay, !fullscreen);
  }

  void requestMove(int idx, boolean fillDisplay) {
    if (moving) return;
    final boolean previous = fullscreen;
    try {
      Rectangle[] r = displays();
      if (r.length == 0) return;
      final int target = Math.max(0, Math.min(idx, r.length - 1));
      final Rectangle bounds = r[target];
      final int w = fillDisplay ? bounds.width : bounds.width * 3 / 4;
      final int h = fillDisplay ? bounds.height : bounds.height * 3 / 4;
      final int x = bounds.x + (bounds.width - w) / 2;
      final int y = bounds.y + (bounds.height - h) / 2;
      Object nativeSurface = surface.getNative();
      if (!(nativeSurface instanceof com.jogamp.newt.opengl.GLWindow)) {
        println("[DISPLAY] No live NEWT window");
        return;
      }
      final com.jogamp.newt.opengl.GLWindow window = (com.jogamp.newt.opengl.GLWindow) nativeSurface;
      moving = true;
      fullscreen = fillDisplay;  // visible immediately to the strobe safety check
      // Calling PSurfaceJOGL.setSize inside draw re-enters X11 ConfigureNotify
      // with the GL lock held. Resize like a normal window drag on NEWT's EDT.
      // Processing's reshape listener updates sketch and graphics dimensions.
      boolean queued = window.getScreen().getDisplay().getEDTUtil().invoke(false, new Runnable() {
        public void run() {
          try {
            // A window merely sized to the display keeps its title bar and
            // sits under the taskbar. Ask the window manager for real
            // fullscreen (_NET_WM_STATE_FULLSCREEN on X11, as Processing's own
            // fullScreen() does): NEWT fills the monitor the window is on, so
            // move it onto the target display first.
            if (fillDisplay) {
              if (window.isFullscreen()) window.setFullscreen(false);
              window.setPosition(x, y);
              window.setSize(w, h);
              window.setFullscreen(true);
            } else {
              if (window.isFullscreen()) window.setFullscreen(false);
              window.setSize(w, h);
              window.setPosition(x, y);
            }
            window.setPointerVisible(!fillDisplay);
            lastDisplay = target;
          } catch (RuntimeException failed) {
            fullscreen = previous;
            println("[DISPLAY] Window change failed: " + failed);
            moving = false;
            return;
          }
          try {
            savePref();
            println("[DISPLAY] moved to display " + (target + 1) + (fillDisplay ? " fullscreen" : " windowed"));
          } catch (RuntimeException failed) {
            println("[DISPLAY] Could not persist display choice: " + failed);
          } finally {
            moving = false;
          }
        }
      });
      if (!queued) throw new IllegalStateException("Window queue unavailable");
    } catch (RuntimeException failed) {
      fullscreen = previous;
      moving = false;
      println("[DISPLAY] Could not request window change: " + failed);
    }
  }

  void initFromPrefs() {
    loadPref();
    Rectangle[] r = displays();
    if (r.length == 0) return;
    if (lastDisplay >= r.length) lastDisplay = 0;
    if (lastDisplay != 0 || fullscreen) moveTo(lastDisplay);
  }

  void savePref() {
    saveStrings(userDataPath(PREFS_FILE), new String[]{
      "display="    + lastDisplay,
      "fullscreen=" + (fullscreen ? "1" : "0")
    });
  }

  void loadPref() {
    try {
      String[] lines = loadStrings(userDataPath(PREFS_FILE));
      if (lines == null) return;
      for (String raw : lines) {
        String line = raw.trim();
        if (line.startsWith("display=")) {
          try { lastDisplay = Integer.parseInt(line.substring(8).trim()); }
          catch (Exception ignored) {}
        } else if (line.startsWith("fullscreen=")) {
          fullscreen = line.substring(11).trim().equals("1");
        }
      }
    } catch (Exception ignored) {}
  }
}
