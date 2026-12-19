// "Choose music" menu of the startup screen: a few plain choices, never a
// file list (people should not need to know where their music lives, and a
// big library is hard to scroll). Songs and folders are picked in the
// matrix-styled window (MatrixFileChooser.pde), the same on Linux and Windows.
// A second page manages the music library (MusicLibrary.pde): folders on any
// drive that Random and auto-advance draw from together.
//
// Keys: Up/Down move, Enter or Right chooses, Backspace or Left goes back.
// Mouse: hover, click, wheel moves, right click back. Controller: D-pad,
// A choose, B back.
class SongBrowser {
  static final int KIND_RANDOM = 0, KIND_PICK_SONG = 1, KIND_PICK_FOLDER = 2, KIND_LIBRARY = 3,
                   KIND_LIVE = 4, KIND_BACK = 5, KIND_LIBRARY_FOLDER = 6, KIND_ADD_FOLDER = 7;
  class Row {
    int kind, folderIndex; String label, detail; boolean dim;
    Row(int kind, String label, String detail) { this.kind = kind; this.label = label; this.detail = detail; }
  }
  boolean isOpen;
  boolean onLibraryPage;
  ArrayList<Row> rows = new ArrayList<Row>();
  int selected;
  int confirmRemove = -1;   // library folder waiting for a second press to be removed
  String note = "";

  // Row boxes in window fractions, for the mouse (set while drawing).
  float listLeft, listRight, listTop, rowHeightShare;
  float lastMouseX = -1, lastMouseY = -1;

  void show() {
    isOpen = true;
    onLibraryPage = false;
    selected = 0;
    note = "";
    if (musicLibrary.songCount < 0) musicLibrary.recount();
  }

  void close() { isOpen = false; confirmRemove = -1; }

  void back() {
    if (onLibraryPage) { onLibraryPage = false; selected = KIND_LIBRARY; confirmRemove = -1; note = ""; }
    else close();
  }

  File defaultMusicFolder() {
    File home = new File(System.getProperty("user.home"));
    File music = new File(home, "Music");
    if (music.isDirectory()) return music;
    File oneDrive = new File(home, "OneDrive" + File.separator + "Music");   // Windows with OneDrive
    if (oneDrive.isDirectory()) return oneDrive;
    return home;
  }

  // Rebuilt every frame: cheap, and the library and its count change underneath.
  void buildRows() {
    rows.clear();
    if (!onLibraryPage) {
      rows.add(new Row(KIND_RANDOM, "Random song", "From your whole music library: " + musicLibrary.describe()));
      rows.add(new Row(KIND_PICK_SONG, "Choose a song...", "Opens a window to find one song, on any drive"));
      rows.add(new Row(KIND_PICK_FOLDER, "Choose a folder to shuffle...", "Plays every song in one folder, in random order"));
      rows.add(new Row(KIND_LIBRARY, "Music folders...", "Where your music is, on any drive: " + musicLibrary.describe()));
      rows.add(new Row(KIND_LIVE, "Live audio and other sources...", "Listen to what this computer plays, or a microphone"));
      rows.add(new Row(KIND_BACK, "Back", ""));
    } else {
      ArrayList<File> folders = musicLibrary.folders();
      for (int i = 0; i < folders.size(); i++) {
        File f = folders.get(i);
        boolean on = musicLibrary.connected(f);
        Row r = new Row(KIND_LIBRARY_FOLDER, f.getAbsolutePath(),
          confirmRemove == i ? "Press again to remove it from the library (no files are deleted)"
          : on ? "Connected   Enter to remove" : "Not connected: skipped until the drive is back   Enter to remove");
        r.folderIndex = i;
        r.dim = !on;
        rows.add(r);
      }
      rows.add(new Row(KIND_ADD_FOLDER, "Add a folder...", "Any drive: USB disks, a second hard drive, a network share"));
      rows.add(new Row(KIND_BACK, "Back", ""));
    }
    selected = constrain(selected, 0, rows.size() - 1);
  }

  void move(int step) {
    buildRows();
    selected = Math.floorMod(selected + step, rows.size());
    confirmRemove = -1;
  }

  void choose() {
    buildRows();
    Row r = rows.get(selected);
    switch (r.kind) {
      case KIND_RANDOM:      musicLibrary.playRandom(); close(); break;
      case KIND_PICK_SONG:   openMatrixChooser(CHOOSE_SONG); note = "Pick a song in the window"; break;
      case KIND_PICK_FOLDER: openMatrixChooser(CHOOSE_SHUFFLE_FOLDER); note = "Pick a folder in the window"; break;
      case KIND_LIBRARY:     onLibraryPage = true; selected = 0; note = ""; break;
      case KIND_ADD_FOLDER:  openMatrixChooser(CHOOSE_LIBRARY_FOLDER); note = "Pick a folder in the window"; break;
      case KIND_LIBRARY_FOLDER:
        if (confirmRemove == r.folderIndex) {
          note = "Removed " + r.label;
          musicLibrary.remove(r.folderIndex);
          confirmRemove = -1;
        } else {
          confirmRemove = r.folderIndex;
        }
        break;
      case KIND_LIVE:
        close();
        if (audioSwitcher != null && !audioSwitcher.isOpen) audioSwitcher.toggle();
        break;
      case KIND_BACK: back(); break;
    }
  }

  // ── Input ──────────────────────────────────────────────────────────────
  boolean claimsKey(char k) {
    if (!isOpen) return false;
    if (k == ENTER || k == RETURN || k == BACKSPACE || k == ' ') return true;
    return k == CODED && (keyCode == UP || keyCode == DOWN || keyCode == LEFT || keyCode == RIGHT);
  }

  void handleKey(char k) {
    if (matrixChooserOpen) return;
    if (k == CODED) {
      if (keyCode == UP) move(-1);
      else if (keyCode == DOWN) move(1);
      else if (keyCode == RIGHT) choose();
      else if (keyCode == LEFT) back();
      return;
    }
    if (k == ' ' && clickForwardedAsSpace) return;   // a mouse click, handled below
    if (k == ENTER || k == RETURN || k == ' ') choose();
    if (k == BACKSPACE) back();
  }

  void applyController(Controller c) {
    if (matrixChooserOpen) return;
    if (c.dpadUpJustPressed) move(-1);
    if (c.dpadDownJustPressed) move(1);
    if (c.aJustPressed || c.dpadRightJustPressed) choose();
    if (c.bJustPressed || c.dpadLeftJustPressed) back();
  }

  void handleMousePressed(int button, float x, float y) {
    if (matrixChooserOpen) return;
    if (button == RIGHT) { back(); return; }
    int hit = rowAt(x, y);
    if (hit < 0) return;
    selected = hit;
    choose();
  }

  void handleMouseWheel(int delta) { move(delta > 0 ? 1 : -1); }

  int rowAt(float x, float y) {
    float fx = x / width, fy = y / height;
    if (fx < listLeft || fx > listRight || fy < listTop || rowHeightShare <= 0) return -1;
    int i = (int) Math.floor((fy - listTop) / rowHeightShare);
    return i >= 0 && i < rows.size() ? i : -1;
  }

  void followHover() {
    if (mouseX == lastMouseX && mouseY == lastMouseY) return;
    lastMouseX = mouseX;
    lastMouseY = mouseY;
    int hit = rowAt(mouseX, mouseY);
    if (hit >= 0 && hit != selected) { selected = hit; confirmRemove = -1; }
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  void draw(PGraphics pg, float left, float top, float right, color text, color accent) {
    buildRows();
    int titlePx = Math.round(constrain(pg.height * 0.034f, 18, 48));
    int rowPx = Math.round(constrain(pg.height * 0.024f, 14, 32));
    int smallPx = Math.round(rowPx * 0.68f);
    float w = right - left;

    pg.textAlign(LEFT, TOP);
    pg.textFont(uiFont(titlePx));
    pg.fill(text);
    pg.text(onLibraryPage ? "Music folders" : "Choose music", left, top);
    pg.textFont(uiFont(smallPx));
    pg.fill(text, 170);
    String sub;
    if (onLibraryPage) sub = "Random song and the next track draw from all of these";
    else {
      String playing = config.SONG_NAME == null || config.SONG_NAME.isEmpty() ? "nothing yet" : config.SONG_NAME;
      if (audio != null && audio.isDeviceInput()) playing = "live audio";
      sub = "Now playing: " + playing;
    }
    pg.text(fitText(pg, sub, w), left, top + titlePx * 1.5f);

    float firstRowTop = top + titlePx * 1.5f + smallPx * 2.6f;
    float rowH = rowPx * 2.9f;
    listLeft = left / pg.width;
    listRight = right / pg.width;
    listTop = firstRowTop / pg.height;
    rowHeightShare = rowH / pg.height;
    followHover();

    pg.noStroke();
    for (int i = 0; i < rows.size(); i++) {
      Row r = rows.get(i);
      float y = firstRowTop + i * rowH;
      boolean here = i == selected;
      if (here) {
        pg.fill(0, 0, 0, 70);
        pg.rect(left, y, w, rowH * 0.9f, rowPx * 0.25f);
        pg.fill(r.kind == KIND_LIBRARY_FOLDER && confirmRemove == r.folderIndex ? color(230, 150, 60) : accent);
        pg.rect(left, y, rowPx * 0.22f, rowH * 0.9f);
      }
      drawIcon(pg, r.kind, left + rowPx * 1.0f, y + rowH * 0.45f, rowPx, text, accent);
      pg.fill(text, r.dim ? 120 : here ? 255 : 200);
      pg.textFont(uiFont(rowPx));
      String label = r.kind == KIND_LIBRARY_FOLDER ? fitTextTail(pg, r.label, w - rowPx * 2.6f) : fitText(pg, r.label, w - rowPx * 2.6f);
      pg.text(label, left + rowPx * 2.1f, y + rowH * 0.14f);
      if (!r.detail.isEmpty()) {
        pg.fill(text, here ? 190 : 130);
        pg.textFont(uiFont(smallPx));
        pg.text(fitText(pg, r.detail, w - rowPx * 2.6f), left + rowPx * 2.1f, y + rowH * 0.14f + rowPx * 1.35f);
      }
    }

    float footTop = firstRowTop + rows.size() * rowH + smallPx;
    pg.textFont(uiFont(smallPx));
    if (!matrixChooserOpen && note.startsWith("Pick")) note = "";
    if (matrixChooserOpen || !note.isEmpty()) {
      pg.fill(text, 220);
      pg.text(fitText(pg, matrixChooserOpen && note.isEmpty() ? "A window is open" : note, w), left, footTop);
      footTop += smallPx * 1.8f;
    }
    pg.fill(text, 140);
    pg.text(fitText(pg, "Enter/A: choose   Backspace/B: back   Mouse: click, right click back", w), left, footTop);
  }

  // Simple drawn icons: no font has to carry special symbols on every OS.
  void drawIcon(PGraphics pg, int kind, float x, float y, float px, color text, color accent) {
    pg.pushStyle();
    pg.noStroke();
    float s = px * 0.6f;
    if (kind == KIND_RANDOM) {
      pg.fill(accent);
      pg.rect(x - s * 0.45f, y - s * 0.45f, s * 0.9f, s * 0.9f, s * 0.18f);   // a die
      pg.fill(text);
      pg.ellipse(x - s * 0.2f, y - s * 0.2f, s * 0.18f, s * 0.18f);
      pg.ellipse(x, y, s * 0.18f, s * 0.18f);
      pg.ellipse(x + s * 0.2f, y + s * 0.2f, s * 0.18f, s * 0.18f);
    } else if (kind == KIND_PICK_SONG) {
      pg.fill(text, 210);
      pg.ellipse(x - s * 0.15f, y + s * 0.25f, s * 0.55f, s * 0.42f);         // a note: head and stem
      pg.rect(x + s * 0.08f, y - s * 0.5f, s * 0.12f, s * 0.75f);
      pg.rect(x + s * 0.08f, y - s * 0.5f, s * 0.38f, s * 0.12f);
    } else if (kind == KIND_PICK_FOLDER || kind == KIND_LIBRARY || kind == KIND_LIBRARY_FOLDER) {
      pg.fill(text, 210);
      pg.rect(x - s * 0.6f, y - s * 0.45f, s * 0.5f, s * 0.2f, s * 0.05f);   // tab
      pg.rect(x - s * 0.6f, y - s * 0.3f, s * 1.2f, s * 0.8f, s * 0.1f);
    } else if (kind == KIND_LIVE) {
      pg.fill(text, 210);
      for (int bar = 0; bar < 4; bar++) {                                    // level bars
        float h = s * (0.35f + 0.2f * bar);
        pg.rect(x - s * 0.5f + bar * s * 0.28f, y + s * 0.4f - h, s * 0.18f, h);
      }
    } else if (kind == KIND_ADD_FOLDER) {
      pg.fill(accent);
      pg.rect(x - s * 0.45f, y - s * 0.1f, s * 0.9f, s * 0.2f);              // a plus
      pg.rect(x - s * 0.1f, y - s * 0.45f, s * 0.2f, s * 0.9f);
    } else {
      pg.fill(text, 170);
      pg.triangle(x - s * 0.5f, y, x, y - s * 0.4f, x, y + s * 0.4f);          // back arrow
      pg.rect(x, y - s * 0.12f, s * 0.5f, s * 0.24f);
    }
    pg.popStyle();
  }

  // Long paths keep their end (the folder's own name), not their start.
  String fitTextTail(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth("..." + cut) > maxWidth) cut = cut.substring(1);
    return "..." + cut;
  }

  String fitText(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth(cut + "...") > maxWidth) cut = cut.substring(0, cut.length() - 1);
    return cut + "...";
  }
}

SongBrowser songBrowser = new SongBrowser();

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
