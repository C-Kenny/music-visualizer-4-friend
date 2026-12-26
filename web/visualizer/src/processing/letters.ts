// Letters as small pictures. Each letter is painted once per font and size with
// the browser's own text painter, onto shared pages the graphics card keeps.
import type { PFont } from './font';
import type { Letter } from './graphics';
import { PImage } from './image';

const PAGE_SIZE = 1024;
const GAP = 2; // keeps neighbours out of each other's soft edges
// Letters are painted at one of these heights and scaled a little from there.
const HEIGHTS = [10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64, 80, 96, 128, 192, 256];
const ALPHA_BYTE = 3;
const WHITE = 0xffffff;

class Page extends PImage {
  private x = GAP;
  private y = GAP;
  private rowHeight = 0;

  constructor() {
    super(PAGE_SIZE, PAGE_SIZE);
    this.hasSmallCopies = false;
  }
  /** Finds room for one letter, or null when the page is full. */
  place(width: number, height: number): [number, number] | null {
    if (this.x + width + GAP > PAGE_SIZE) {
      this.x = GAP;
      this.y += this.rowHeight + GAP;
      this.rowHeight = 0;
    }
    if (this.y + height + GAP > PAGE_SIZE) return null;
    const spot: [number, number] = [this.x, this.y];
    this.x += width + GAP;
    this.rowHeight = Math.max(this.rowHeight, height);
    return spot;
  }
}

export class LetterPainter {
  private readonly letters = new Map<string, Letter>();
  private page = new Page();
  private readonly pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;

  letter(font: PFont, letter: string, pixels: number): Letter {
    const height = HEIGHTS.find((each) => each >= pixels) ?? HEIGHTS[HEIGHTS.length - 1];
    const key = `${font.name}|${height}|${letter}`;
    let painted = this.letters.get(key);
    if (!painted) this.letters.set(key, (painted = this.paint(font.css(height), letter, height)));
    return painted;
  }

  private paint(css: string, letter: string, size: number): Letter {
    const { pen } = this;
    pen.font = css;
    const measured = pen.measureText(letter);
    const left = Math.floor(-measured.actualBoundingBoxLeft) - 1;
    const top = Math.floor(-measured.actualBoundingBoxAscent) - 1;
    const width = Math.max(1, Math.ceil(measured.actualBoundingBoxRight) + 1 - left);
    const height = Math.max(1, Math.ceil(measured.actualBoundingBoxDescent) + 1 - top);
    pen.canvas.width = width; // also wipes the canvas and forgets the font
    pen.canvas.height = height;
    pen.font = css;
    pen.fillStyle = '#fff';
    pen.fillText(letter, -left, -top);
    const { data } = pen.getImageData(0, 0, width, height);

    let spot = this.page.place(width, height);
    if (!spot) {
      this.page = new Page();
      spot = this.page.place(width, height)!;
    }
    const [x, y] = spot;
    const { page } = this;
    const { pixels } = page;
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++)
        pixels[(y + row) * PAGE_SIZE + x + column] = (data[(row * width + column) * 4 + ALPHA_BYTE] << 24) | WHITE;
    }
    page.updatePixels();
    return {
      page,
      u1: x / PAGE_SIZE,
      v1: y / PAGE_SIZE,
      u2: (x + width) / PAGE_SIZE,
      v2: (y + height) / PAGE_SIZE,
      left: left / size,
      top: top / size,
      right: (left + width) / size,
      bottom: (top + height) / size,
    };
  }
}
