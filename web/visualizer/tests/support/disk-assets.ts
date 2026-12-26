// Reads the scenes' files from the desktop's data folder, for tests in Node.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { assets, type FileSource } from '../../src/processing/assets';
import { PImage } from '../../src/processing/index';

export const DATA_FOLDER = new URL('../../../../Music_Visualizer_CK/data/', import.meta.url).pathname;

const source: FileSource = {
  read: async (path) => new Uint8Array(readFileSync(join(DATA_FOLDER, path))),
  decodeImage: async (bytes) => decodePng(bytes),
};

export async function loadEveryFile(): Promise<void> {
  assets.source = source;
  assets.names = readdirSync(DATA_FOLDER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(DATA_FOLDER, join(entry.parentPath, entry.name)));
  await assets.prepare(assets.names.filter((name) => !/\.(gif|wav|jpg|svg)$/.test(name)));
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Eight bits per channel, not interlaced: every picture in the data folder. */
export function decodePng(bytes: Uint8Array): PImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  const [depth, kind, , , interlaced] = bytes.subarray(24, 29);
  if (depth !== 8 || interlaced) throw new Error('only plain 8-bit PNG files');
  const parts: Uint8Array[] = [];
  let palette = new Uint8Array(),
    seeThrough = new Uint8Array();
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'IDAT') parts.push(body);
    if (name === 'PLTE') palette = body as Uint8Array<ArrayBuffer>;
    if (name === 'tRNS') seeThrough = body as Uint8Array<ArrayBuffer>;
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const size = CHANNELS[kind],
    stride = width * size;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const left = i >= size ? rows[y * stride + i - size] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + i] : 0;
      const corner = i >= size && y > 0 ? rows[(y - 1) * stride + i - size] : 0;
      const guess = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      rows[y * stride + i] = raw[y * (stride + 1) + 1 + i] + guess;
    }
  }
  const pixels = new Int32Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    const [a, b, c, d] = rows.subarray(i * size, i * size + size);
    const [red, green, blue, alpha] =
      kind === 0
        ? [a, a, a, 255]
        : kind === 4
          ? [a, a, a, b]
          : kind === 2
            ? [a, b, c, 255]
            : kind === 6
              ? [a, b, c, d]
              : [palette[a * 3], palette[a * 3 + 1], palette[a * 3 + 2], seeThrough[a] ?? 255];
    pixels[i] = (alpha << 24) | (red << 16) | (green << 8) | blue;
  }
  return PImage.fromPixels(width, height, pixels);
}

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}
