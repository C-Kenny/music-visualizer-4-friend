// In-app song browser: folders and songs in one list, type to search,
// keyboard, mouse and controller. Plain Java file listing, so it works the
// same on Linux and Windows (drives are listed above the top folder). The
// startup screen draws it; it plays a song through fileSelected(), like the
// system picker, so next/previous track keep working.
//
// Keys: Up/Down (PageUp/PageDown, Home/End) move, Enter or Right opens or
// plays, Backspace or Left goes up a folder (or clears the search), letters
// search. Mouse: hover, click, wheel scrolls, right click goes up.
// Controller: D-pad (hold to scroll), A open/play, B up/close, X random,
// LT/RT a page up/down.
class SongBrowser {
  static final int KIND_RANDOM = 0, KIND_LIVE = 1, KIND_OTHER_FOLDER = 2, KIND_UP = 3,
                   KIND_FOLDER = 4, KIND_SONG = 5, KIND_DRIVE = 6;
  class Entry {
    int kind; String label; File file;
    Entry(int kind, String label, File file) { this.kind = kind; this.label = label; this.file = file; }
  }

  final String[] SONG_EXTENSIONS = { ".mp3", ".wav", ".aiff", ".aif" };
  final String FOLDER_FILE = "song_browser_folder.txt";   // the last folder, in the user data folder
  boolean isOpen;
  File folder;                 // null = the list of drives / top folders
  ArrayList<Entry> all = new ArrayList<Entry>();     // this folder, unfiltered
  ArrayList<Entry> shown = new ArrayList<Entry>();   // after the search
  String search = "";
  int selected;
  float scroll, scrollTarget;  // first visible row, eased
  int visibleRows = 10;
  String note = "";            // one line of feedback ("No songs here", ...)

  // Held D-pad repeats after a short wait, like a held key.
  final float REPEAT_DELAY_SECONDS = 0.35f, REPEAT_EVERY_SECONDS = 0.06f;
  float heldSeconds, repeatClock;
  boolean ltWasDown, rtWasDown;
  final float TRIGGER_DOWN = 0.5f;

  // Row boxes in window fractions, for the mouse (set while drawing).
  float listLeft, listRight, listTop, rowHeightShare;
  float lastMouseX = -1, lastMouseY = -1;

  void show() {
    isOpen = true;
    search = "";
    note = "";
    File start = null;
    String saved = readStartupText(FOLDER_FILE);
    if (!saved.isEmpty() && new File(saved).isDirectory()) start = new File(saved);
    else if (config.SONG_TO_VISUALIZE != null && new File(config.SONG_TO_VISUALIZE).isFile())
      start = new File(config.SONG_TO_VISUALIZE).getParentFile();
    else start = defaultMusicFolder();
    enter(start, null);
  }

  void close() { isOpen = false; }

  File defaultMusicFolder() {
    File home = new File(System.getProperty("user.home"));
    File music = new File(home, "Music");
    if (music.isDirectory()) return music;
    File oneDrive = new File(home, "OneDrive" + File.separator + "Music");   // Windows with OneDrive
    if (oneDrive.isDirectory()) return oneDrive;
    return home;
  }

  // Show `dir`; `cameFrom` (a child folder) stays selected after going up.
  void enter(File dir, File cameFrom) {
    folder = dir;
    search = "";
    all.clear();
    if (folder == null) {
      all.add(new Entry(KIND_FOLDER, "Music", defaultMusicFolder()));
      all.add(new Entry(KIND_FOLDER, "Home", new File(System.getProperty("user.home"))));
      for (File root : File.listRoots()) all.add(new Entry(KIND_DRIVE, root.getPath(), root));
    } else {
      all.add(new Entry(KIND_RANDOM, "Random song from this folder", folder));
      all.add(new Entry(KIND_UP, "Up one folder", folder.getParentFile()));
      File[] files = folder.listFiles();
      ArrayList<Entry> folders = new ArrayList<Entry>(), songs = new ArrayList<Entry>();
      if (files != null) {
        for (File f : files) {
          if (f.isHidden() || f.getName().startsWith(".")) continue;
          if (f.isDirectory()) folders.add(new Entry(KIND_FOLDER, f.getName(), f));
          else if (isSong(f)) songs.add(new Entry(KIND_SONG, songLabel(f), f));
        }
      }
      java.util.Comparator<Entry> byName = (a, b) -> a.label.compareToIgnoreCase(b.label);
      java.util.Collections.sort(folders, byName);
      java.util.Collections.sort(songs, byName);
      all.addAll(folders);
      all.addAll(songs);
      note = songs.isEmpty() && folders.isEmpty() ? "No songs or folders here" : "";
    }
    all.add(new Entry(KIND_OTHER_FOLDER, "Choose a folder with the system window...", null));
    all.add(new Entry(KIND_LIVE, "Live audio and other sources...", null));
    applySearch();
    selected = firstUsefulRow();
    if (cameFrom != null) for (int i = 0; i < shown.size(); i++) if (cameFrom.equals(shown.get(i).file)) selected = i;
    scroll = scrollTarget = Math.max(0, selected - visibleRows / 2);
  }

  // Open on the playing song when it is here, else the first folder or song.
  int firstUsefulRow() {
    for (int i = 0; i < shown.size(); i++)
      if (shown.get(i).kind == KIND_SONG && shown.get(i).file.getAbsolutePath().equals(config.SONG_TO_VISUALIZE)) return i;
    for (int i = 0; i < shown.size(); i++) if (shown.get(i).kind == KIND_FOLDER || shown.get(i).kind == KIND_SONG) return i;
    return 0;
  }

  boolean isSong(File f) {
    String name = f.getName().toLowerCase(java.util.Locale.ROOT);
    for (String ext : SONG_EXTENSIONS) if (name.endsWith(ext)) return true;
    return false;
  }

  String songLabel(File f) {
    String name = f.getName();
    int dot = name.lastIndexOf('.');
    return dot > 0 ? name.substring(0, dot) : name;
  }

  // Searching shows only folders and songs whose names hold every typed word.
  void applySearch() {
    shown.clear();
    String[] words = search.trim().toLowerCase(java.util.Locale.ROOT).split("\\s+");
    for (Entry e : all) {
      if (search.trim().isEmpty()) { shown.add(e); continue; }
      if (e.kind != KIND_FOLDER && e.kind != KIND_SONG) continue;
      String label = e.label.toLowerCase(java.util.Locale.ROOT);
      boolean match = true;
      for (String w : words) if (!label.contains(w)) { match = false; break; }
      if (match) shown.add(e);
    }
    selected = Math.min(selected, Math.max(0, shown.size() - 1));
  }

  // ── Actions ────────────────────────────────────────────────────────────
  void move(int step) {
    if (shown.isEmpty()) return;
    selected = constrain(selected + step, 0, shown.size() - 1);
  }

  void choose() {
    if (shown.isEmpty()) return;
    Entry e = shown.get(selected);
    switch (e.kind) {
      case KIND_FOLDER: case KIND_DRIVE: enter(e.file, null); break;
      case KIND_UP: goUp(); break;
      case KIND_RANDOM: playRandomHere(); break;
      case KIND_SONG: play(e.file); break;
      case KIND_OTHER_FOLDER:
        // System window (GTK on Linux, Explorer on Windows); its answer
        // arrives in songBrowserFolderChosen() below.
        selectFolder("Choose a music folder", "songBrowserFolderChosen");
        break;
      case KIND_LIVE:
        close();
        if (audioSwitcher != null && !audioSwitcher.isOpen) audioSwitcher.toggle();
        break;
    }
  }

  void back() {
    if (!search.isEmpty()) { search = ""; applySearch(); return; }
    if (folder == null) { close(); return; }
    goUp();
  }

  void goUp() {
    if (folder == null) return;
    File from = folder;
    enter(folder.getParentFile(), from);
  }

  // Scanning a big folder for next/previous track can take a moment: it
  // runs off the draw thread, like the system picker's answer does.
  void play(final File song) {
    rememberFolder();
    new Thread(() -> fileSelected(song), "Song browser load").start();
    note = "Playing " + songLabel(song);
    close();
  }

  void playRandomHere() {
    rememberFolder();
    final File here = folder;
    new Thread(() -> folderSelected(here), "Song browser random").start();
    close();
  }

  void rememberFolder() { if (folder != null) writeStartupText(FOLDER_FILE, folder.getAbsolutePath()); }

  // ── Input ──────────────────────────────────────────────────────────────
  // While open it takes every typed character for the search, except Tab
  // (all scenes) and Esc (the kill switch), which stay global.
  boolean claimsKey(char k) { return isOpen && k != TAB && k != ESC; }

  void handleKey(char k) {
    if (k == CODED) {
      if (keyCode == UP) move(-1);
      else if (keyCode == DOWN) move(1);
      else if (keyCode == java.awt.event.KeyEvent.VK_PAGE_UP) move(-visibleRows);
      else if (keyCode == java.awt.event.KeyEvent.VK_PAGE_DOWN) move(visibleRows);
      else if (keyCode == java.awt.event.KeyEvent.VK_HOME) selected = 0;
      else if (keyCode == java.awt.event.KeyEvent.VK_END) selected = Math.max(0, shown.size() - 1);
      else if (keyCode == RIGHT) { if (!shown.isEmpty() && isFolderLike(shown.get(selected))) choose(); }
      else if (keyCode == LEFT) back();
      return;
    }
    if (k == ENTER || k == RETURN) { choose(); return; }
    if (k == BACKSPACE) {
      if (search.isEmpty()) back();
      else { search = search.substring(0, search.length() - 1); applySearch(); }
      return;
    }
    if (k == ' ' && clickForwardedAsSpace) return;   // a mouse click, not typing
    if (k >= ' ' && k != DELETE) {
      search += k;
      applySearch();
      selected = 0;
    }
  }

  boolean isFolderLike(Entry e) { return e.kind == KIND_FOLDER || e.kind == KIND_DRIVE || e.kind == KIND_UP; }

  void applyController(Controller c) {
    float dt = frameClock.frameSeconds;
    if (c.dpadUpJustPressed) move(-1);
    if (c.dpadDownJustPressed) move(1);
    if (c.dpadUpHeld || c.dpadDownHeld) {
      heldSeconds += dt;
      repeatClock += dt;
      if (heldSeconds > REPEAT_DELAY_SECONDS && repeatClock >= REPEAT_EVERY_SECONDS) {
        repeatClock = 0;
        move(c.dpadUpHeld ? -1 : 1);
      }
    } else {
      heldSeconds = repeatClock = 0;
    }
    if (c.dpadRightJustPressed && !shown.isEmpty() && isFolderLike(shown.get(selected))) choose();
    if (c.dpadLeftJustPressed) back();
    if (c.aJustPressed) choose();
    if (c.bJustPressed) back();
    if (c.xJustPressed && folder != null) playRandomHere();
    boolean ltDown = c.lt > TRIGGER_DOWN, rtDown = c.rt > TRIGGER_DOWN;
    if (ltDown && !ltWasDown) move(-visibleRows);
    if (rtDown && !rtWasDown) move(visibleRows);
    ltWasDown = ltDown;
    rtWasDown = rtDown;
  }

  void handleMousePressed(int button, float x, float y) {
    if (button == RIGHT) { back(); return; }
    int hit = rowAt(x, y);
    if (hit < 0) return;
    selected = hit;
    choose();
  }

  void handleMouseWheel(int delta) {
    scrollTarget = constrain(scrollTarget + delta * 3, 0, Math.max(0, shown.size() - visibleRows));
  }

  int rowAt(float x, float y) {
    float fx = x / width, fy = y / height;
    if (fx < listLeft || fx > listRight || fy < listTop || rowHeightShare <= 0) return -1;
    int i = (int) Math.floor((fy - listTop) / rowHeightShare + scroll);
    return i >= 0 && i < shown.size() && i < scroll + visibleRows ? i : -1;
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  void draw(PGraphics pg, float left, float top, float right, float bottom,
            color text, color accent) {
    float dt = frameClock.frameSeconds;
    int titlePx = Math.round(constrain(pg.height * 0.034f, 18, 48));
    int rowPx = Math.round(constrain(pg.height * 0.022f, 13, 30));
    int smallPx = Math.round(rowPx * 0.8f);
    float w = right - left;

    pg.textAlign(LEFT, TOP);
    pg.textFont(uiFont(titlePx));
    pg.fill(text);
    pg.text("Choose music", left, top);

    // Where we are, then the search box.
    pg.textFont(uiFont(smallPx));
    pg.fill(text, 170);
    String where = folder == null ? "Drives and top folders" : folder.getAbsolutePath();
    pg.text(fitTextTail(pg, where, w), left, top + titlePx * 1.5f);
    float searchTop = top + titlePx * 1.5f + smallPx * 1.8f;
    float searchH = rowPx * 1.9f;
    pg.noStroke();
    pg.fill(0, 0, 0, 70);
    pg.rect(left, searchTop, w, searchH, rowPx * 0.3f);
    pg.textFont(uiFont(rowPx));
    boolean caretOn = (millis() / 500) % 2 == 0;
    if (search.isEmpty()) { pg.fill(text, 120); pg.text("Type to search this folder", left + rowPx * 0.6f, searchTop + rowPx * 0.45f); }
    else { pg.fill(text); pg.text(search + (caretOn ? "|" : ""), left + rowPx * 0.6f, searchTop + rowPx * 0.45f); }

    // The list.
    float footerH = smallPx * 3.4f;
    float firstRowTop = searchTop + searchH + rowPx * 0.8f;
    float rowH = rowPx * 1.75f;
    visibleRows = Math.max(3, (int) ((bottom - footerH - firstRowTop) / rowH));
    if (selected < scrollTarget) scrollTarget = selected;
    if (selected >= scrollTarget + visibleRows) scrollTarget = selected - visibleRows + 1;
    scrollTarget = constrain(scrollTarget, 0, Math.max(0, shown.size() - visibleRows));
    scroll = lerp(scroll, scrollTarget, 1 - exp(-18 * dt));
    if (Math.abs(scroll - scrollTarget) < 0.01f) scroll = scrollTarget;

    listLeft = left / pg.width;
    listRight = right / pg.width;
    listTop = firstRowTop / pg.height;
    rowHeightShare = rowH / pg.height;
    followHover();

    int first = (int) Math.floor(scroll);
    pg.textFont(uiFont(rowPx));
    for (int i = first; i < Math.min(shown.size(), first + visibleRows + 1); i++) {
      float y = firstRowTop + (i - scroll) * rowH;
      if (y < firstRowTop - rowH * 0.5f || y > firstRowTop + (visibleRows - 0.5f) * rowH) continue;
      Entry e = shown.get(i);
      boolean here = i == selected;
      if (here) {
        pg.fill(0, 0, 0, 70);
        pg.rect(left, y, w, rowH * 0.92f, rowPx * 0.25f);
        pg.fill(accent);
        pg.rect(left, y, rowPx * 0.22f, rowH * 0.92f);
      }
      float iconX = left + rowPx * 0.9f, iconY = y + rowH * 0.46f;
      drawIcon(pg, e.kind, iconX, iconY, rowPx, text, accent,
               e.kind == KIND_SONG && e.file.getAbsolutePath().equals(config.SONG_TO_VISUALIZE));
      pg.fill(text, here ? 255 : (e.kind == KIND_SONG || e.kind == KIND_FOLDER || e.kind == KIND_DRIVE ? 210 : 160));
      pg.text(fitText(pg, e.label, w - rowPx * 2.6f), left + rowPx * 1.9f, y + (rowH - rowPx) * 0.38f);
    }
    if (shown.isEmpty()) { pg.fill(text, 160); pg.text("Nothing matches \"" + search + "\"", left + rowPx, firstRowTop); }
    else if (!note.isEmpty() && search.isEmpty()) { pg.fill(text, 160); pg.text(note, left + rowPx * 1.9f, firstRowTop + shown.size() * rowH); }

    // Scroll bar, only when the list does not fit.
    if (shown.size() > visibleRows) {
      float barTop = firstRowTop, barH = visibleRows * rowH;
      float thumbH = Math.max(rowPx, barH * visibleRows / shown.size());
      float thumbTop = barTop + (barH - thumbH) * scroll / Math.max(1, shown.size() - visibleRows);
      pg.fill(0, 0, 0, 50);
      pg.rect(right + rowPx * 0.4f, barTop, rowPx * 0.25f, barH, rowPx * 0.12f);
      pg.fill(text, 150);
      pg.rect(right + rowPx * 0.4f, thumbTop, rowPx * 0.25f, thumbH, rowPx * 0.12f);
    }

    pg.textFont(uiFont(smallPx));
    pg.fill(text, 140);
    pg.text(fitText(pg, "Enter/A: open or play   Backspace/B: back   X: random here", w), left, bottom - footerH + smallPx * 0.4f);
    pg.text(fitText(pg, "Mouse: click to open, wheel to scroll, right click to go back", w), left, bottom - footerH + smallPx * 1.7f);
  }

  // Simple drawn icons: no font has to carry special symbols on every OS.
  void drawIcon(PGraphics pg, int kind, float x, float y, float px, color text, color accent, boolean playing) {
    pg.pushStyle();
    pg.noStroke();
    float s = px * 0.55f;
    if (kind == KIND_FOLDER || kind == KIND_DRIVE) {
      pg.fill(text, 200);
      pg.rect(x - s * 0.6f, y - s * 0.45f, s * 0.5f, s * 0.2f, s * 0.05f);   // tab
      pg.rect(x - s * 0.6f, y - s * 0.3f, s * 1.2f, s * 0.8f, s * 0.1f);
    } else if (kind == KIND_SONG) {
      pg.fill(playing ? accent : color(red(text), green(text), blue(text), 200));
      pg.ellipse(x - s * 0.15f, y + s * 0.25f, s * 0.55f, s * 0.42f);         // a note: head and stem
      pg.rect(x + s * 0.08f, y - s * 0.5f, s * 0.12f, s * 0.75f);
      pg.rect(x + s * 0.08f, y - s * 0.5f, s * 0.38f, s * 0.12f);
    } else if (kind == KIND_UP) {
      pg.fill(text, 170);
      pg.triangle(x, y - s * 0.5f, x - s * 0.45f, y + s * 0.1f, x + s * 0.45f, y + s * 0.1f);
      pg.rect(x - s * 0.12f, y, s * 0.24f, s * 0.5f);
    } else if (kind == KIND_RANDOM) {
      pg.fill(accent);
      pg.rect(x - s * 0.45f, y - s * 0.45f, s * 0.9f, s * 0.9f, s * 0.18f);   // a die
      pg.fill(text);
      pg.ellipse(x - s * 0.2f, y - s * 0.2f, s * 0.18f, s * 0.18f);
      pg.ellipse(x + s * 0.2f, y + s * 0.2f, s * 0.18f, s * 0.18f);
    } else {
      pg.fill(text, 150);
      pg.ellipse(x, y, s * 0.35f, s * 0.35f);
    }
    pg.popStyle();
  }

  void followHover() {
    if (mouseX == lastMouseX && mouseY == lastMouseY) return;
    lastMouseX = mouseX;
    lastMouseY = mouseY;
    int hit = rowAt(mouseX, mouseY);
    if (hit >= 0) selected = hit;
  }

  String fitText(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth(cut + "...") > maxWidth) cut = cut.substring(0, cut.length() - 1);
    return cut + "...";
  }

  // Long paths keep their end (the folder you are in), not their start.
  String fitTextTail(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth("..." + cut) > maxWidth) cut = cut.substring(1);
    return "..." + cut;
  }
}

SongBrowser songBrowser = new SongBrowser();

// selectFolder() answers here (on the AWT thread); the draw thread reads
// the new folder on its next frame through songBrowser.enter().
volatile File songBrowserPickedFolder = null;
void songBrowserFolderChosen(File chosen) {
  if (chosen == null) return;
  songBrowserPickedFolder = chosen.isDirectory() ? chosen : chosen.getParentFile();
}

// Fonts made at the exact pixel size they are drawn at, so text stays sharp
// (a small font scaled up is blurry). "SansSerif" is DejaVu Sans on Linux
// and Arial on Windows. Made once per size, then reused.
java.util.HashMap<Integer, PFont> uiFonts = new java.util.HashMap<Integer, PFont>();
PFont uiFont(int px) {
  PFont f = uiFonts.get(px);
  if (f == null) {
    f = createFont("SansSerif", px, true);
    uiFonts.put(px, f);
  }
  return f;
}
