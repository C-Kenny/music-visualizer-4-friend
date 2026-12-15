// ShortcutStrip - a row of key "chips" (key in a box, then what it does),
// wrapping onto more rows when it runs out of width. For test scenes that
// should show their own controls on screen.
//
// items: { {"1-5", "solo"}, {"SPACE", "loop"}, ... }. Returns the height used.
float drawShortcutStrip(PGraphics pg, String heading, String[][] items, float x, float y, float maxWidth, float ts) {
  final float TEXT_SIZE = 13 * ts, CHIP_PAD = 6 * ts, GAP = 14 * ts, ROW_HEIGHT = 24 * ts;
  pg.textSize(TEXT_SIZE);
  pg.textAlign(LEFT, CENTER);
  float headingWidth = pg.textWidth(heading) + GAP;
  float cursorX = x + headingWidth, cursorY = y;
  pg.noStroke();
  pg.fill(110);
  pg.text(heading, x, cursorY + ROW_HEIGHT / 2);
  for (String[] item : items) {
    float keyWidth = pg.textWidth(item[0]) + 2 * CHIP_PAD;
    float itemWidth = keyWidth + CHIP_PAD + pg.textWidth(item[1]);
    if (cursorX + itemWidth > x + maxWidth && cursorX > x + headingWidth) {
      cursorX = x + headingWidth;
      cursorY += ROW_HEIGHT;
    }
    pg.stroke(150);
    pg.strokeWeight(1 * ts);
    pg.fill(35);
    hudRoundRect(pg, cursorX, cursorY + 3 * ts, keyWidth, ROW_HEIGHT - 6 * ts, 4 * ts);
    pg.noStroke();
    pg.fill(235);
    pg.text(item[0], cursorX + CHIP_PAD, cursorY + ROW_HEIGHT / 2);
    pg.fill(150);
    pg.text(item[1], cursorX + keyWidth + CHIP_PAD, cursorY + ROW_HEIGHT / 2);
    cursorX += itemWidth + GAP;
  }
  return cursorY - y + ROW_HEIGHT;
}
