// A picture made of 0xAARRGGBB numbers, as in Processing.
import { ALPHA, ARGB, BLUR, DILATE, ERODE, GRAY, INVERT, OPAQUE, POSTERIZE, RGB, THRESHOLD } from './constants';
import { alphaOf, blueOf, greenOf, pack, redOf } from './color';

export class PImage {
  width: number;
  height: number;
  format: number;
  pixelDensity = 1;
  /** Drawn small, use ready-made smaller copies (mipmaps), as the desktop does. */
  hasSmallCopies = true;
  /** Goes up when the pixels change, so the renderer knows to upload them again. */
  version = 1;
  protected list: Int32Array | null = null;
  /** A decoded picture the browser can hand to the graphics card directly. */
  bitmap: CanvasImageSource | null = null;

  constructor(width = 0, height = 0, format: number = ARGB) {
    this.width = Math.trunc(width);
    this.height = Math.trunc(height);
    this.format = format;
  }
  static fromPixels(width: number, height: number, pixels: Int32Array): PImage {
    const made = new PImage(width, height);
    made.list = pixels;
    return made;
  }
  static fromBitmap(bitmap: ImageBitmap): PImage {
    const made = new PImage(bitmap.width, bitmap.height);
    made.bitmap = bitmap;
    return made;
  }

  get pixelWidth(): number {
    return this.width;
  }
  get pixelHeight(): number {
    return this.height;
  }
  get pixels(): Int32Array {
    if (!this.list) {
      this.list = new Int32Array(this.width * this.height);
      if (this.bitmap) this.readBitmap();
      else if (this.format === RGB) this.list.fill(0xff000000 | 0);
    }
    return this.list;
  }
  set pixels(list: Int32Array) {
    this.list = list;
  }
  private readBitmap(): void {
    const canvas = new OffscreenCanvas(this.width, this.height);
    const pen = canvas.getContext('2d', { willReadFrequently: true })!;
    pen.drawImage(this.bitmap!, 0, 0);
    const { data } = pen.getImageData(0, 0, this.width, this.height);
    for (let i = 0; i < this.list!.length; i++) this.list![i] = pack(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]);
  }

  loadPixels(): void {
    void this.pixels;
  }
  updatePixels(..._area: number[]): void {
    this.bitmap = null; // the numbers are the truth from here on
    this.version++;
  }

  get(): PImage;
  get(x: number, y: number): number;
  get(x: number, y: number, width: number, height: number): PImage;
  get(x?: number, y?: number, width?: number, height?: number): PImage | number {
    if (x === undefined) return this.get(0, 0, this.width, this.height);
    x = Math.trunc(x);
    y = Math.trunc(y!);
    if (width === undefined) {
      if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
      const color = this.pixels[y * this.width + x];
      return this.format === RGB ? color | 0xff000000 : color;
    }
    const part = new PImage(width, height!, this.format);
    const { pixels } = this;
    const into = part.pixels;
    for (let row = 0; row < part.height; row++) {
      for (let column = 0; column < part.width; column++) {
        const fromX = x + column,
          fromY = y + row;
        if (fromX >= 0 && fromY >= 0 && fromX < this.width && fromY < this.height)
          into[row * part.width + column] = pixels[fromY * this.width + fromX];
      }
    }
    return part;
  }
  copyImage(): PImage {
    return this.get(0, 0, this.width, this.height);
  }
  set(x: number, y: number, what: number | PImage): void {
    x = Math.trunc(x);
    y = Math.trunc(y);
    if (what instanceof PImage) {
      for (let row = 0; row < what.height; row++)
        for (let column = 0; column < what.width; column++) this.put(x + column, y + row, what.pixels[row * what.width + column]);
    } else this.put(x, y, what);
    this.updatePixels();
  }
  private put(x: number, y: number, color: number): void {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.pixels[y * this.width + x] = color;
  }

  copy(): PImage;
  copy(...area: [number, number, number, number, number, number, number, number]): void;
  copy(from: PImage, ...area: [number, number, number, number, number, number, number, number]): void;
  copy(...given: any[]): PImage | void {
    if (given.length === 0) return this.copyImage();
    const from: PImage = given[0] instanceof PImage ? given.shift() : this;
    const [sx, sy, sw, sh, dx, dy, dw, dh] = given as number[];
    const source = from.pixels;
    const taken = from === this ? source.slice() : source;
    for (let row = 0; row < dh; row++) {
      for (let column = 0; column < dw; column++) {
        const fromX = sx + Math.floor((column * sw) / dw),
          fromY = sy + Math.floor((row * sh) / dh);
        if (fromX >= 0 && fromY >= 0 && fromX < from.width && fromY < from.height)
          this.put(dx + column, dy + row, taken[fromY * from.width + fromX]);
      }
    }
    this.updatePixels();
  }

  resize(width: number, height: number): void {
    if (width === 0) width = Math.round((this.width * height) / this.height);
    if (height === 0) height = Math.round((this.height * width) / this.width);
    const source = this.pixels;
    const made = new Int32Array(width * height);
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++)
        made[row * width + column] = averageOf(
          source,
          this.width,
          this.height,
          (column * this.width) / width,
          (row * this.height) / height,
          this.width / width,
          this.height / height,
        );
    }
    this.width = width;
    this.height = height;
    this.list = made;
    this.updatePixels();
  }

  // The blue part of the mask becomes this picture's alpha.
  mask(by: PImage | Int32Array): void {
    const shape = by instanceof PImage ? by.pixels : by;
    const { pixels } = this;
    for (let i = 0; i < pixels.length; i++) pixels[i] = ((shape[i] & 255) << 24) | (pixels[i] & 0xffffff);
    this.format = ARGB;
    this.updatePixels();
  }

  filter(kind: number, amount?: number): void {
    const { pixels } = this;
    const each = (change: (color: number) => number) => {
      for (let i = 0; i < pixels.length; i++) pixels[i] = change(pixels[i]);
    };
    const greyOf = (color: number) => (77 * redOf(color) + 151 * greenOf(color) + 28 * blueOf(color)) >> 8;
    switch (kind) {
      case BLUR:
        boxBlur(this, amount ?? 1);
        break;
      case GRAY:
        each((color) => {
          const grey = greyOf(color);
          return pack(grey, grey, grey, alphaOf(color));
        });
        break;
      case INVERT:
        each((color) => color ^ 0xffffff);
        break;
      case OPAQUE:
        each((color) => color | 0xff000000);
        break;
      case THRESHOLD:
        each(
          (color) =>
            (color & 0xff000000) |
            (Math.max(redOf(color), greenOf(color), blueOf(color)) >= Math.trunc((amount ?? 0.5) * 255) ? 0xffffff : 0),
        );
        break;
      case POSTERIZE: {
        const step = (value: number) => Math.trunc((((value * amount!) >> 8) * 255) / (amount! - 1));
        each((color) => pack(step(redOf(color)), step(greenOf(color)), step(blueOf(color)), alphaOf(color)));
        break;
      }
      case ERODE:
      case DILATE:
        grow(this, kind === DILATE);
        break;
    }
    this.updatePixels();
  }
}

function averageOf(source: Int32Array, width: number, height: number, x: number, y: number, across: number, down: number): number {
  let red = 0,
    green = 0,
    blue = 0,
    alpha = 0,
    seen = 0;
  const lastX = Math.min(width, Math.max(Math.floor(x) + 1, Math.floor(x + across)));
  const lastY = Math.min(height, Math.max(Math.floor(y) + 1, Math.floor(y + down)));
  for (let row = Math.floor(y); row < lastY; row++) {
    for (let column = Math.floor(x); column < lastX; column++) {
      const color = source[row * width + column];
      red += redOf(color);
      green += greenOf(color);
      blue += blueOf(color);
      alpha += alphaOf(color);
      seen++;
    }
  }
  return pack(red / seen, green / seen, blue / seen, alpha / seen);
}

// Processing's blur: weights fall off with the square of the distance.
function boxBlur(image: PImage, amount: number): void {
  const reach = Math.min(248, Math.max(1, Math.trunc(amount * 3.5)));
  const weights = Array.from({ length: 1 + reach * 2 }, (_, i) => {
    const from = reach - Math.abs(reach - i);
    return from * from;
  });
  const pass = (stepAcross: number, stepDown: number) => {
    const { pixels, width, height } = image;
    const from = pixels.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let red = 0,
          green = 0,
          blue = 0,
          alpha = 0,
          sum = 0;
        for (let i = 0; i < weights.length; i++) {
          const px = x + (i - reach) * stepAcross,
            py = y + (i - reach) * stepDown;
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          const color = from[py * width + px];
          red += redOf(color) * weights[i];
          green += greenOf(color) * weights[i];
          blue += blueOf(color) * weights[i];
          alpha += alphaOf(color) * weights[i];
          sum += weights[i];
        }
        pixels[y * width + x] = pack(red / sum, green / sum, blue / sum, image.format === ALPHA ? 255 : alpha / sum);
      }
    }
  };
  pass(1, 0);
  pass(0, 1);
}

function grow(image: PImage, brighter: boolean): void {
  const { pixels, width, height } = image;
  const from = pixels.slice();
  const light = (color: number) => 77 * redOf(color) + 151 * greenOf(color) + 28 * blueOf(color);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let best = from[y * width + x];
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const px = Math.min(width - 1, Math.max(0, x + dx)),
          py = Math.min(height - 1, Math.max(0, y + dy));
        const color = from[py * width + px];
        if (brighter ? light(color) > light(best) : light(color) < light(best)) best = color;
      }
      pixels[y * width + x] = best;
    }
  }
}
