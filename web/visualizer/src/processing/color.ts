// Colours are one whole number, 0xAARRGGBB, as in Processing. Java's ints are
// signed, so opaque colours are negative; both spellings mean the same here.
import { HSB, RGB } from './constants';

export const alphaOf = (color: number) => (color >>> 24) & 255;
export const redOf = (color: number) => (color >> 16) & 255;
export const greenOf = (color: number) => (color >> 8) & 255;
export const blueOf = (color: number) => color & 255;
export const pack = (red: number, green: number, blue: number, alpha = 255) => (alpha << 24) | (red << 16) | (green << 8) | blue;

// 0xAARRGGBB to the byte order graphics cards read: red first.
export const toBytes = (color: number) => (color & 0xff00ff00) | ((color >> 16) & 255) | ((color & 255) << 16);

const share = (value: number, most: number) => (value <= 0 ? 0 : value >= most ? 1 : value / most);

// java.awt.Color.HSBtoRGB, but with values 0..1 out.
function hsbParts(hue: number, saturation: number, brightness: number): [number, number, number] {
  if (saturation === 0) return [brightness, brightness, brightness];
  const sixth = (hue - Math.floor(hue)) * 6;
  const part = sixth - Math.floor(sixth);
  const p = brightness * (1 - saturation);
  const q = brightness * (1 - saturation * part);
  const t = brightness * (1 - saturation * (1 - part));
  switch (Math.floor(sixth)) {
    case 0:
      return [brightness, t, p];
    case 1:
      return [q, brightness, p];
    case 2:
      return [p, brightness, t];
    case 3:
      return [p, q, brightness];
    case 4:
      return [t, p, brightness];
    default:
      return [brightness, p, q];
  }
}
export function hsbToColor(hue: number, saturation: number, brightness: number): number {
  const [red, green, blue] = hsbParts(hue, saturation, brightness);
  return pack(Math.trunc(red * 255 + 0.5), Math.trunc(green * 255 + 0.5), Math.trunc(blue * 255 + 0.5));
}
// java.awt.Color.RGBtoHSB
export function colorToHsb(color: number): [number, number, number] {
  const red = redOf(color),
    green = greenOf(color),
    blue = blueOf(color);
  const most = Math.max(red, green, blue);
  const spread = most - Math.min(red, green, blue);
  if (spread === 0) return [0, 0, most / 255];
  const redGap = (most - red) / spread,
    greenGap = (most - green) / spread,
    blueGap = (most - blue) / spread;
  let hue = red === most ? blueGap - greenGap : green === most ? 2 + redGap - blueGap : 4 + greenGap - redGap;
  hue /= 6;
  return [hue < 0 ? hue + 1 : hue, spread / most, most / 255];
}

export class ColorMode {
  mode: number = RGB;
  maxX = 255;
  maxY = 255;
  maxZ = 255;
  maxA = 255;

  set(mode: number, x?: number, y?: number, z?: number, a?: number): void {
    this.mode = mode;
    if (x === undefined) return;
    this.maxX = x;
    this.maxY = y ?? x;
    this.maxZ = z ?? x;
    if (y === undefined) this.maxA = x;
    else if (a !== undefined) this.maxA = a;
  }
  copy(): ColorMode {
    return Object.assign(new ColorMode(), this);
  }

  // Everything fill() and color() accept: grey, grey and alpha, a packed
  // colour, a packed colour and alpha, three parts, three parts and alpha.
  read(a: number, b?: number, c?: number, d?: number): number {
    if (c === undefined) {
      const packed = a | 0;
      const isGrey = !Number.isInteger(a) || ((packed & 0xff000000) === 0 && Math.abs(a) <= 0xffffff);
      if (isGrey) {
        const grey = Math.trunc(share(a, this.maxX) * 255);
        return pack(grey, grey, grey, b === undefined ? 255 : Math.trunc(share(b, this.maxA) * 255));
      }
      if (b === undefined || b === this.maxA) return packed;
      return (packed & 0xffffff) | (Math.trunc(alphaOf(packed) * share(b, this.maxA)) << 24);
    }
    const x = share(a, this.maxX),
      y = share(b, this.maxY),
      z = share(c, this.maxZ);
    const [red, green, blue] = this.mode === HSB ? hsbParts(x, y, z) : [x, y, z];
    const alpha = d === undefined ? 255 : Math.trunc(share(d, this.maxA) * 255);
    return pack(Math.trunc(red * 255), Math.trunc(green * 255), Math.trunc(blue * 255), alpha);
  }

  red(color: number): number {
    return (redOf(color) / 255) * this.maxX;
  }
  green(color: number): number {
    return (greenOf(color) / 255) * this.maxY;
  }
  blue(color: number): number {
    return (blueOf(color) / 255) * this.maxZ;
  }
  alpha(color: number): number {
    return (alphaOf(color) / 255) * this.maxA;
  }
  hue(color: number): number {
    return colorToHsb(color)[0] * this.maxX;
  }
  saturation(color: number): number {
    return colorToHsb(color)[1] * this.maxY;
  }
  brightness(color: number): number {
    return colorToHsb(color)[2] * this.maxZ;
  }

  lerp(from: number, to: number, part: number): number {
    part = part < 0 ? 0 : part > 1 ? 1 : part;
    const alpha = Math.round(alphaOf(from) + part * (alphaOf(to) - alphaOf(from)));
    if (this.mode === HSB) {
      const a = colorToHsb(from),
        b = colorToHsb(to);
      const mixed = hsbToColor(a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part, a[2] + (b[2] - a[2]) * part);
      return (alpha << 24) | (mixed & 0xffffff);
    }
    const mix = (channel: (color: number) => number) => Math.round(channel(from) + part * (channel(to) - channel(from)));
    return pack(mix(redOf), mix(greenOf), mix(blueOf), alpha);
  }
}
