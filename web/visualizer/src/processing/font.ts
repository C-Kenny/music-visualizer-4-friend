// Font names and letter sizes. Letters are painted by the renderer; widths are
// needed without one too, so they come from here.
export class PFont {
  constructor(
    readonly name: string,
    readonly size: number,
    readonly smooth = true,
  ) {}

  get isMonospaced(): boolean {
    return /mono|courier/i.test(this.name);
  }
  // The desktop has no Arial and falls back to plain letters there.
  get isBold(): boolean {
    return /bold/i.test(this.name) && !/^arial/i.test(this.name);
  }
  /** For the browser's text painter, at `pixels` tall. */
  css(pixels: number): string {
    const family = this.isMonospaced ? '"DejaVu Sans Mono", monospace' : '"DejaVu Sans", Arial, sans-serif';
    return `${this.isBold ? 'bold ' : ''}${pixels}px ${family}`;
  }
  /** Width of one letter in pixels. Java rounds each letter to whole pixels, so columns line up there. */
  widthOf(letter: string, size: number): number {
    return Math.round(this.shareOf(letter) * size);
  }
  private shareOf(letter: string): number {
    if (this.isMonospaced) return MONOSPACED_WIDTH;
    const widths = this.isBold ? BOLD_WIDTHS : PLAIN_WIDTHS;
    return (widths[letter.charCodeAt(0) - FIRST_LETTER] ?? USUAL_WIDTH) / 100;
  }
  ascent(): number {
    return ASCENT;
  }
  descent(): number {
    return this.isMonospaced || this.isBold ? DESCENT : PLAIN_DESCENT;
  }

  static list(): string[] {
    return ['Monospaced', 'SansSerif'];
  }
}

// DejaVu Sans Mono at 15 px, the size the desktop creates its font at.
const MONOSPACED_WIDTH = 9 / 15;
const ASCENT = 11 / 15;
const DESCENT = 3 / 15;
const PLAIN_DESCENT = 4 / 15;
// DejaVu Sans, printable ASCII from the space on, in hundredths of the size.
const FIRST_LETTER = 32;
const USUAL_WIDTH = 60;
const PLAIN_WIDTHS = [
  32, 40, 46, 84, 64, 95, 78, 27, 39, 39, 50, 84, 32, 36, 32, 34, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 34, 34, 84, 84, 84, 53, 100, 68,
  69, 70, 77, 63, 58, 77, 75, 30, 30, 66, 56, 86, 75, 79, 60, 79, 69, 63, 61, 73, 68, 99, 68, 61, 69, 39, 34, 39, 84, 50, 50, 61, 63, 55,
  63, 62, 35, 63, 63, 28, 28, 58, 28, 97, 63, 61, 63, 63, 41, 52, 39, 63, 59, 82, 59, 59, 52, 64, 34, 64, 84,
];
const BOLD_WIDTHS = [
  35, 46, 52, 84, 70, 100, 87, 31, 46, 46, 52, 84, 38, 42, 38, 37, 70, 70, 70, 70, 70, 70, 70, 70, 70, 70, 40, 40, 84, 84, 84, 58, 100, 77,
  76, 73, 83, 68, 68, 82, 84, 37, 37, 77, 64, 100, 84, 85, 73, 85, 77, 72, 68, 81, 77, 110, 77, 72, 73, 46, 37, 46, 84, 50, 50, 67, 72, 59,
  72, 68, 44, 72, 71, 34, 34, 67, 34, 104, 71, 69, 72, 72, 49, 60, 48, 71, 65, 92, 65, 65, 58, 71, 37, 71, 84,
];
