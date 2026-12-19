// "Choose music" menu of the startup screen: a few plain choices, never a
// file list (people should not need to know where their music lives, and a
// big library is hard to scroll). Songs and folders are picked in the
// matrix-styled window (MatrixFileChooser.pde), the same on Linux and Windows.
//
// Keys: Up/Down move, Enter or Right chooses, Backspace, Left or Esc-free
// "Back" row returns. Mouse: hover, click, right click back.
// Controller: D-pad, A choose, B back.
class SongBrowser {
  static final int KIND_RANDOM = 0, KIND_PICK_SONG = 1, KIND_PICK_FOLDER = 2, KIND_LIVE = 3, KIND_BACK = 4;
  final String[] LABELS = { "Random song", "Choose a song...", "Choose a folder to shuffle...",
                            "Live audio and other sources...", "Back" };
  final String[] DETAILS = { "", "Opens a window to find one song", "Plays every song in a folder, in random order",
                             "Listen to what this computer plays, or a microphone", "" };
  boolean isOpen;
  int selected;
  String note = "";

  // Row boxes in window fractions, for the mouse (set while drawing).
  float listLeft, listRight, listTop, rowHeightShare;
  float lastMouseX = -1, lastMouseY = -1;

  void show() {
    isOpen = true;
    selected = 0;
    note = "";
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

  // The folder of the last pick, else Music: where Random draws from.
  File lastMusicFolder() {
    String saved = readStartupText(MATRIX_CHOOSER_FOLDER_FILE);
    return !saved.isEmpty() && new File(saved).isDirectory() ? new File(saved) : defaultMusicFolder();
  }

  String detail(int kind) {
    if (kind == KIND_RANDOM) return "From " + lastMusicFolder().getName() + " and the folders inside it";
    return DETAILS[kind];
  }

  void move(int step) { selected = Math.floorMod(selected + step, LABELS.length); }

  void choose() {
    switch (selected) {
      case KIND_RANDOM:
        final File here = lastMusicFolder();
        new Thread(() -> folderSelected(here), "Random song").start();   // scanning can take a moment
        close();
        break;
      case KIND_PICK_SONG:   openMatrixChooser(false); note = "Pick a song in the window"; break;
      case KIND_PICK_FOLDER: openMatrixChooser(true);  note = "Pick a folder in the window"; break;
      case KIND_LIVE:
        close();
        if (audioSwitcher != null && !audioSwitcher.isOpen) audioSwitcher.toggle();
        break;
      case KIND_BACK: close(); break;
    }
  }

  // ── Input ──────────────────────────────────────────────────────────────
  boolean claimsKey(char k) {
    if (!isOpen) return false;
    if (k == ENTER || k == RETURN || k == BACKSPACE || k == ' ') return true;
    return k == CODED && (keyCode == UP || keyCode == DOWN || keyCode == LEFT || keyCode == RIGHT);
  }

  void handleKey(char k) {
    if (k == CODED) {
      if (keyCode == UP) move(-1);
      else if (keyCode == DOWN) move(1);
      else if (keyCode == RIGHT) choose();
      else if (keyCode == LEFT) close();
      return;
    }
    if (k == ' ' && clickForwardedAsSpace) return;   // a mouse click, handled below
    if (k == ENTER || k == RETURN || k == ' ') choose();
    if (k == BACKSPACE) close();
  }

  void applyController(Controller c) {
    if (c.dpadUpJustPressed) move(-1);
    if (c.dpadDownJustPressed) move(1);
    if (c.aJustPressed || c.dpadRightJustPressed) choose();
    if (c.bJustPressed || c.dpadLeftJustPressed) close();
  }

  void handleMousePressed(int button, float x, float y) {
    if (button == RIGHT) { close(); return; }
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
    return i >= 0 && i < LABELS.length ? i : -1;
  }

  void followHover() {
    if (mouseX == lastMouseX && mouseY == lastMouseY) return;
    lastMouseX = mouseX;
    lastMouseY = mouseY;
    int hit = rowAt(mouseX, mouseY);
    if (hit >= 0) selected = hit;
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  void draw(PGraphics pg, float left, float top, float right, color text, color accent) {
    int titlePx = Math.round(constrain(pg.height * 0.034f, 18, 48));
    int rowPx = Math.round(constrain(pg.height * 0.026f, 14, 34));
    int smallPx = Math.round(rowPx * 0.68f);
    float w = right - left;

    pg.textAlign(LEFT, TOP);
    pg.textFont(uiFont(titlePx));
    pg.fill(text);
    pg.text("Choose music", left, top);
    pg.textFont(uiFont(smallPx));
    pg.fill(text, 170);
    String playing = config.SONG_NAME == null || config.SONG_NAME.isEmpty() ? "nothing yet" : config.SONG_NAME;
    if (audio != null && audio.isDeviceInput()) playing = "live audio";
    pg.text(fitText(pg, "Now playing: " + playing, w), left, top + titlePx * 1.5f);

    float firstRowTop = top + titlePx * 1.5f + smallPx * 2.6f;
    float rowH = rowPx * 2.9f;
    listLeft = left / pg.width;
    listRight = right / pg.width;
    listTop = firstRowTop / pg.height;
    rowHeightShare = rowH / pg.height;
    followHover();

    pg.noStroke();
    for (int i = 0; i < LABELS.length; i++) {
      float y = firstRowTop + i * rowH;
      boolean here = i == selected;
      if (here) {
        pg.fill(0, 0, 0, 70);
        pg.rect(left, y, w, rowH * 0.9f, rowPx * 0.25f);
        pg.fill(accent);
        pg.rect(left, y, rowPx * 0.22f, rowH * 0.9f);
      }
      drawIcon(pg, i, left + rowPx * 1.0f, y + rowH * 0.45f, rowPx, text, accent);
      pg.fill(text, here ? 255 : 200);
      pg.textFont(uiFont(rowPx));
      pg.text(fitText(pg, LABELS[i], w - rowPx * 2.6f), left + rowPx * 2.1f, y + rowH * 0.14f);
      String d = detail(i);
      if (!d.isEmpty()) {
        pg.fill(text, here ? 190 : 130);
        pg.textFont(uiFont(smallPx));
        pg.text(fitText(pg, d, w - rowPx * 2.6f), left + rowPx * 2.1f, y + rowH * 0.14f + rowPx * 1.35f);
      }
    }

    float footTop = firstRowTop + LABELS.length * rowH + smallPx;
    pg.textFont(uiFont(smallPx));
    if (matrixChooserOpen || !note.isEmpty()) {
      pg.fill(text, 220);
      pg.text(matrixChooserOpen ? (note.isEmpty() ? "A window is open" : note) : note, left, footTop);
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
    } else if (kind == KIND_PICK_FOLDER) {
      pg.fill(text, 210);
      pg.rect(x - s * 0.6f, y - s * 0.45f, s * 0.5f, s * 0.2f, s * 0.05f);   // tab
      pg.rect(x - s * 0.6f, y - s * 0.3f, s * 1.2f, s * 0.8f, s * 0.1f);
    } else if (kind == KIND_LIVE) {
      pg.fill(text, 210);
      for (int bar = 0; bar < 4; bar++) {                                    // level bars
        float h = s * (0.35f + 0.2f * bar);
        pg.rect(x - s * 0.5f + bar * s * 0.28f, y + s * 0.4f - h, s * 0.18f, h);
      }
    } else {
      pg.fill(text, 170);
      pg.triangle(x - s * 0.5f, y, x, y - s * 0.4f, x, y + s * 0.4f);          // back arrow
      pg.rect(x, y - s * 0.12f, s * 0.5f, s * 0.24f);
    }
    pg.popStyle();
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
