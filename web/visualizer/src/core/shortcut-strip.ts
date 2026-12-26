import { CENTER, LEFT, PGraphics } from '../processing/index';

// ShortcutStrip - a row of key "chips" (key in a box, then what it does),
// wrapping onto more rows when it runs out of width. For test scenes that
// should show their own controls on screen.
//
// items: { {"1-5", "solo"}, {"SPACE", "loop"}, ... }. Returns the height used.
export function drawShortcutStrip(
  pg: PGraphics,
  heading: string,
  items: string[][],
  x: number,
  y: number,
  maxWidth: number,
  ts: number,
): number {
  const TEXT_SIZE = 13 * ts;
  const CHIP_PAD = 6 * ts;
  const GAP = 14 * ts;
  const ROW_HEIGHT = 24 * ts;
  pg.textSize(TEXT_SIZE);
  pg.textAlign(LEFT, CENTER);
  const headingWidth = pg.textWidth(heading) + GAP;
  let cursorX = x + headingWidth;
  let cursorY = y;
  pg.noStroke();
  pg.fill(110);
  pg.text(heading, x, cursorY + ROW_HEIGHT / 2);
  for (const item of items) {
    const keyWidth = pg.textWidth(item[0]) + 2 * CHIP_PAD;
    const itemWidth = keyWidth + CHIP_PAD + pg.textWidth(item[1]);
    if (cursorX + itemWidth > x + maxWidth && cursorX > x + headingWidth) {
      cursorX = x + headingWidth;
      cursorY += ROW_HEIGHT;
    }
    pg.stroke(150);
    pg.strokeWeight(1 * ts);
    pg.fill(35);
    pg.rect(cursorX, cursorY + 3 * ts, keyWidth, ROW_HEIGHT - 6 * ts, 4 * ts);
    pg.noStroke();
    pg.fill(235);
    pg.text(item[0], cursorX + CHIP_PAD, cursorY + ROW_HEIGHT / 2);
    pg.fill(150);
    pg.text(item[1], cursorX + keyWidth + CHIP_PAD, cursorY + ROW_HEIGHT / 2);
    cursorX += itemWidth + GAP;
  }
  return cursorY - y + ROW_HEIGHT;
}
