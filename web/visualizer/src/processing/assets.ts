// Files the scenes read (pictures, shaders, models, word lists).
//
// The desktop reads a file the moment it needs it. A browser has to fetch it
// first, so the app fetches a scene's files before it starts the scene, and the
// scene then reads them from here straight away, with the same code as before.
import type { PImage } from './image';

type Bytes = Uint8Array;

export interface FileSource {
  read(path: string): Promise<Bytes>;
  decodeImage(bytes: Bytes, path: string): Promise<PImage>;
}

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

export class Assets {
  private bytes = new Map<string, Bytes>();
  private images = new Map<string, PImage>();
  private pending = new Map<string, Promise<void>>();
  source: FileSource | null = null;

  async prepare(paths: Iterable<string>): Promise<void> {
    await Promise.all(Array.from(paths, (path) => this.fetchOnce(path)));
  }
  private fetchOnce(path: string): Promise<void> {
    let work = this.pending.get(path);
    if (!work) {
      work = this.fetch(path).catch((problem) => {
        this.pending.delete(path); // a later visit may try again
        console.warn(`Missing file ${path}:`, problem);
      });
      this.pending.set(path, work);
    }
    return work;
  }
  private async fetch(path: string): Promise<void> {
    if (!this.source) throw new Error('no file source set');
    const bytes = await this.source.read(path);
    if (IMAGE.test(path)) this.images.set(path, await this.source.decodeImage(bytes, path));
    else this.bytes.set(path, bytes);
  }

  /** Every file the app was built with, so a scene can look through a folder. */
  names: string[] = [];
  list(folder: string): string[] {
    return this.names.filter((name) => name.startsWith(folder)).sort();
  }

  has(path: string): boolean {
    return this.bytes.has(clean(path)) || this.images.has(clean(path));
  }
  file(path: string): Bytes | null {
    return this.bytes.get(clean(path)) ?? null;
  }
  text(path: string): string | null {
    const bytes = this.file(path);
    return bytes && new TextDecoder().decode(bytes);
  }
  // Each caller gets its own picture object, but they share one set of pixels until changed.
  image(path: string): PImage | null {
    return this.images.get(clean(path)) ?? null;
  }
}
const clean = (path: string) => path.replace(/^(\.?\/)?(data\/)?/, '');

export const assets = new Assets();
