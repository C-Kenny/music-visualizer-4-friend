// What Node does not have, or does in another order than Java.
import { AudioBuffer } from '../../src/core/audio';
import { SoundBoard } from '../../src/audio/sound-board';
import { PGraphics } from '../../src/processing/index';
import { readdirSync, readFileSync } from 'node:fs';
import { decodePng } from './disk-assets';

/** A sound output that nobody hears. */
export function installQuietSoundBoard(): void {
  SoundBoard.open = (blockSize) => {
    const voice = { stop() {} };
    return {
      mix: new AudioBuffer(new Float32Array(blockSize)),
      sampleRate: 44100,
      listen() {},
      setVolume() {},
      play: () => voice,
      tone: (shape: string, frequency: number, loudness: number) => ({ shape, frequency, loudness }),
      close() {},
    } as unknown as SoundBoard;
  };
}

/** Java's HashSet hands its texts back in the order of their hash codes. */
export class JavaHashSet extends Set<string> {
  private static readonly FEWEST_BUCKETS = 16;
  private static readonly FULLNESS = 0.75;

  override *[Symbol.iterator](): SetIterator<string> {
    let buckets = JavaHashSet.FEWEST_BUCKETS;
    // Java's table only grows, so it has the size of the fullest moment.
    while (this.most > buckets * JavaHashSet.FULLNESS) buckets *= 2;
    const slot = (text: string) => {
      let hash = 0;
      for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
      return (hash ^ (hash >>> 16)) & (buckets - 1);
    };
    yield* [...super.values()]
      .map((text, i) => [slot(text), i, text] as const)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .map(([, , text]) => text);
  }
  override add(text: string): this {
    super.add(text);
    this.most = Math.max(this.most ?? 0, this.size);
    return this;
  }
  private most: number;
}

/**
 * Two scenes write words on a canvas and read the pixels back, to weave them or
 * to build walls from them. Nothing paints in Node, so they get the pictures
 * the desktop version read, in the same order (golden/letters).
 */
export function installRecordedLetters(scene: string): void {
  const folder = new URL('../golden/letters/', import.meta.url);
  const waiting = readdirSync(folder)
    .filter((file) => file.startsWith(`${scene}Scene.`))
    .sort()
    .map((file) => decodePng(new Uint8Array(readFileSync(new URL(file, folder)))));
  PGraphics.renderer = {
    run(canvas) {
      canvas.steps.length = 0;
    },
    readPixels(canvas, into) {
      // By size as well as order: a scene played for the second time still has
      // some of its pictures and does not read those again.
      const next = waiting.findIndex((picture) => picture.width === canvas.width && picture.height === canvas.height);
      if (next >= 0) into.set(waiting.splice(next, 1)[0].pixels);
    },
    release() {},
    letter: () => null,
  };
}
