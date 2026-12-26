// Vite setup for the browser visualizer. In development and production builds
// the sketch's data files are served at /data/ along with a generated list of
// their names, so the asset layer can fetch what scenes ask for by path.
import { copyFileSync, createReadStream, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const SITE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(SITE, '../../Music_Visualizer_CK/data');
const MANIFEST_PATH = '/data-files.json';

function dataNames(dir = DATA_DIR, base = ''): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relativePath = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) names.push(...dataNames(join(dir, entry.name), relativePath));
    else if (entry.isFile()) names.push(relativePath);
  }
  return names.sort();
}

function dataPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'visualizer-data',
    configResolved(config) {
      outDir = resolve(SITE, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = decodeURIComponent((request.url ?? '').split('?')[0]);
        if (path === MANIFEST_PATH) {
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-cache');
          response.end(JSON.stringify(dataNames()));
          return;
        }
        if (!path.startsWith('/data/')) return next();
        const name = path.slice('/data/'.length);
        const file = resolve(DATA_DIR, name);
        if (!file.startsWith(DATA_DIR) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return next();
        response.setHeader('Cache-Control', 'no-cache');
        createReadStream(file).pipe(response);
      });
    },
    writeBundle() {
      mkdirSync(join(outDir, 'data'), { recursive: true });
      writeFileSync(join(outDir, 'data-files.json'), JSON.stringify(dataNames()));
      const copy = (dir = DATA_DIR, base = '') => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const relativePath = base ? `${base}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            mkdirSync(join(outDir, 'data', relativePath), { recursive: true });
            copy(join(dir, entry.name), relativePath);
          } else if (entry.isFile()) {
            mkdirSync(join(outDir, 'data', dirname(relativePath)), { recursive: true });
            copyFileSync(join(dir, entry.name), join(outDir, 'data', relativePath));
          }
        }
      };
      copy();
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [dataPlugin()],
  build: { target: 'es2022' },
  server: { host: '127.0.0.1' },
});
