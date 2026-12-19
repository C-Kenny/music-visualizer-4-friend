// The Settings page of the startup screen: every setting of AppSettings, in
// its group, as "Label  < value >" rows. Built from the declarations, so a
// new setting shows up here by itself.
// Up/Down (D-pad) pick a row, Left/Right change it, Enter/A steps it,
// Backspace/B goes back. Mouse: hover, click the left or right part of a
// row (or right click) to step back or forward, wheel to scroll.
class SettingsPage {
  boolean isOpen;
  ArrayList<Setting> rows = new ArrayList<Setting>();   // one per setting, in order
  int selected;
  float scroll, scrollTarget;
  int visibleRows = 8;

  // Row boxes in window fractions, for the mouse (set while drawing).
  float listLeft, listRight, splitX;
  float[] rowTop = new float[0], rowBottom = new float[0];
  float lastMouseX = -1, lastMouseY = -1;
  float backLeft, backRight, backTop, backBottom;   // the Back button, window fractions

  void show() {
    isOpen = true;
    rows.clear();
    rows.addAll(appSettings.all.values());
    selected = 0;
    scroll = scrollTarget = 0;
  }

  void close() { isOpen = false; }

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
      else if (keyCode == LEFT) change(-1);
      else if (keyCode == RIGHT) change(1);
      return;
    }
    if (k == ' ' && clickForwardedAsSpace) return;   // a mouse click, handled below
    if (k == ENTER || k == RETURN || k == ' ') change(1);
    if (k == BACKSPACE) close();
  }

  void applyController(Controller c) {
    if (c.dpadUpJustPressed) move(-1);
    if (c.dpadDownJustPressed) move(1);
    if (c.dpadLeftJustPressed) change(-1);
    if (c.dpadRightJustPressed || c.aJustPressed) change(1);
    if (c.bJustPressed) close();
  }

  void handleMousePressed(int button, float x, float y) {
    float fx = x / width, fy = y / height;
    if (fx >= backLeft && fx <= backRight && fy >= backTop && fy <= backBottom) { close(); return; }
    int hit = rowAt(x, y);
    if (hit < 0) { if (button == RIGHT) close(); return; }
    selected = hit;
    change(button == RIGHT || x / width < splitX ? -1 : 1);
  }

  void handleMouseWheel(int delta) { move(delta > 0 ? 1 : -1); }

  void move(int step) { selected = constrain(selected + step, 0, rows.size() - 1); }

  void change(int step) {
    if (rows.isEmpty()) return;
    appSettings.step(rows.get(selected).key, step);
  }

  int rowAt(float x, float y) {
    float fx = x / width, fy = y / height;
    if (fx < listLeft || fx > listRight) return -1;
    for (int i = 0; i < rowTop.length && i < rows.size(); i++) if (fy >= rowTop[i] && fy <= rowBottom[i]) return i;
    return -1;
  }

  void followHover() {
    if (mouseX == lastMouseX && mouseY == lastMouseY) return;
    lastMouseX = mouseX;
    lastMouseY = mouseY;
    int hit = rowAt(mouseX, mouseY);
    if (hit >= 0) selected = hit;
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  void draw(PGraphics pg, float left, float top, float right, float bottom, color text, color accent) {
    float dt = frameClock.frameSeconds;
    int titlePx = Math.round(constrain(pg.height * 0.034f, 18, 48));
    int rowPx = Math.round(constrain(pg.height * 0.022f, 13, 30));
    int smallPx = Math.round(rowPx * 0.7f);
    int groupPx = Math.round(rowPx * 0.68f);
    float w = right - left;
    float valueX = left + w * 0.5f;

    pg.textAlign(LEFT, TOP);
    pg.textFont(uiFont(titlePx));
    pg.fill(text);
    pg.text("Settings", left, top);
    // Back, top right: the mouse's way out (keys and pad use Backspace / B).
    pg.textFont(uiFont(rowPx));
    String back = "Back";
    float backW = pg.textWidth(back) + rowPx * 1.6f, backH = rowPx * 1.9f;
    float bx = right - backW, by = top + (titlePx - backH) * 0.5f;
    boolean overBack = mouseX / (float) width >= bx / pg.width && mouseX / (float) width <= right / pg.width
                    && mouseY / (float) height >= by / pg.height && mouseY / (float) height <= (by + backH) / pg.height;
    pg.noStroke();
    pg.fill(0, 0, 0, overBack ? 110 : 60);
    pg.rect(bx, by, backW, backH, rowPx * 0.3f);
    pg.fill(text, overBack ? 255 : 200);
    pg.text(back, bx + rowPx * 0.8f, by + (backH - rowPx) * 0.42f);
    backLeft = bx / pg.width; backRight = right / pg.width; backTop = by / pg.height; backBottom = (by + backH) / pg.height;
    pg.textFont(uiFont(titlePx));
    pg.textFont(uiFont(smallPx));
    pg.fill(text, 170);
    pg.text(fitText(pg, "Saved for this computer only", w), left, top + titlePx * 1.5f);

    // Rows with group headings above the first setting of each group.
    float listTop = top + titlePx * 1.5f + smallPx * 2.6f;
    float footerH = smallPx * 3;
    float rowH = rowPx * 2.6f, headH = groupPx * 2.4f;
    float[] y = new float[rows.size()];
    float cursor = 0;
    String group = "";
    for (int i = 0; i < rows.size(); i++) {
      if (!rows.get(i).group.equals(group)) { group = rows.get(i).group; cursor += headH; }
      y[i] = cursor;
      cursor += rowH;
    }
    // Keep the selected row in view; ease the scroll.
    float viewH = bottom - footerH - listTop;
    if (selected < rows.size()) {
      float selTop = y[selected] - headH, selBottom = y[selected] + rowH;
      if (selTop < scrollTarget) scrollTarget = selTop;
      if (selBottom > scrollTarget + viewH) scrollTarget = selBottom - viewH;
    }
    scrollTarget = constrain(scrollTarget, 0, Math.max(0, cursor - viewH));
    scroll = lerp(scroll, scrollTarget, 1 - exp(-16 * dt));

    listLeft = left / pg.width;
    listRight = right / pg.width;
    splitX = (valueX + w * 0.25f) / pg.width;
    if (rowTop.length != rows.size()) { rowTop = new float[rows.size()]; rowBottom = new float[rows.size()]; }
    followHover();

    group = "";
    pg.noStroke();
    for (int i = 0; i < rows.size(); i++) {
      Setting s = rows.get(i);
      float rowY = listTop + y[i] - scroll;
      boolean visible = rowY >= listTop - 1 && rowY + rowH <= listTop + viewH + 1;
      rowTop[i] = visible ? rowY / pg.height : -1;
      rowBottom[i] = visible ? (rowY + rowH * 0.92f) / pg.height : -1;
      if (!s.group.equals(group)) {
        group = s.group;
        float headY = rowY - headH;
        if (headY >= listTop - 1 && headY + headH <= listTop + viewH + 1) {
          pg.fill(text, 150);   // headings in the text colour: red on grey is hard to read
          pg.textFont(uiFont(groupPx));
          pg.text(group.toUpperCase(java.util.Locale.ROOT), left + rowPx * 0.6f, headY + groupPx * 0.9f);
        }
      }
      if (!visible) continue;
      boolean here = i == selected;
      String locked = appSettings.lockedBy(s);
      if (here) {
        pg.fill(0, 0, 0, 70);
        pg.rect(left, rowY, w, rowH * 0.92f, rowPx * 0.25f);
        pg.fill(accent);
        pg.rect(left, rowY, rowPx * 0.22f, rowH * 0.92f);
      }
      pg.fill(text, here ? 255 : 210);
      pg.textFont(uiFont(rowPx));
      pg.text(fitText(pg, s.label, valueX - left - rowPx * 1.6f), left + rowPx * 0.8f, rowY + rowH * 0.12f);
      String value = s.labelFor(appSettings.get(s.key));
      pg.fill(text, locked != null ? 140 : here ? 255 : 210);
      pg.text(fitText(pg, locked != null ? value : "<  " + value + "  >", right - valueX), valueX, rowY + rowH * 0.12f);
      // The second line: why it is locked, when it applies, or what it does.
      String note = locked != null ? "Set by " + locked + " for this run"
        : appSettings.changedSinceLaunch(s) ? "Takes effect when you next start the visualizer"
        : s.help;
      pg.fill(text, appSettings.changedSinceLaunch(s) ? 230 : here ? 170 : 120);
      pg.textFont(uiFont(smallPx));
      pg.text(fitText(pg, note, w - rowPx * 1.6f), left + rowPx * 0.8f, rowY + rowH * 0.12f + rowPx * 1.3f);
    }

    // Scroll bar when the list is longer than the view.
    if (cursor > viewH) {
      float thumbH = Math.max(rowPx, viewH * viewH / cursor);
      float thumbTop = listTop + (viewH - thumbH) * scroll / Math.max(1, cursor - viewH);
      pg.fill(0, 0, 0, 50);
      pg.rect(right + rowPx * 0.4f, listTop, rowPx * 0.25f, viewH, rowPx * 0.12f);
      pg.fill(text, 150);
      pg.rect(right + rowPx * 0.4f, thumbTop, rowPx * 0.25f, thumbH, rowPx * 0.12f);
    }

    if (appSettings.anyRestartPending()) {
      pg.fill(text, 220);
      pg.textFont(uiFont(smallPx));
      pg.text(fitText(pg, "Some changes take effect when you next start the visualizer", w), left, bottom - footerH + smallPx * 0.6f);
    }
  }

  String fitText(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth(cut + "...") > maxWidth) cut = cut.substring(0, cut.length() - 1);
    return cut + "...";
  }
}

SettingsPage settingsPage = new SettingsPage();
