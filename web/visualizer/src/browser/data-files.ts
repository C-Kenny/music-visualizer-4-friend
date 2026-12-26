// Fetches the desktop sketch's data files for the browser. A scene reads them
// from assets synchronously, so the app downloads them all first (as the tests
// do from disk) and decodes pictures through the browser's own image decoder.
import { assets } from '../processing/assets';
import { PImage } from '../processing/index';

const SKIPPED = /\.(gif|wav|jpg|svg)$/i;

export async function loadBrowserAssets(): Promise<void> {
  const manifestUrl = new URL('data-files.json', document.baseURI);
  const response = await fetch(manifestUrl);
  if (!response.ok) throw new Error(`Could not read the data file list (${response.status})`);
  const names = (await response.json()) as string[];
  const base = new URL('data/', document.baseURI);
  assets.source = {
    async read(path) {
      const file = await fetch(new URL(path, base));
      if (!file.ok) throw new Error(`HTTP ${file.status} for ${path}`);
      return new Uint8Array(await file.arrayBuffer());
    },
    async decodeImage(bytes) {
      const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer]));
      return PImage.fromBitmap(bitmap);
    },
  };
  assets.names = names;
  await assets.prepare(names.filter((name) => !SKIPPED.test(name)));
}
