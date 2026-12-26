import { millis } from './frame-clock';
import { app } from './app';
import { Skybox } from './skybox';
import { PImage, RGB, TWO_PI, constrain, cos, floor, int, lerp, map, max, min, println, sq, sqrt } from '../processing/index';
import { floorMod, textHash } from '../processing/java';

/**
 * ProceduralSkybox - copyright-free cubemaps generated at runtime, plus the
 * path routing that lets venues drop in their own licensed skybox packs.
 *
 * Why: the bundled media/skyboxes/ assets have unclear licensing, so they are
 * gitignored and must NOT ship in releases (.deb etc). Instead:
 *
 *   1. User-supplied packs - <userDataDir>/skyboxes/<name>/px.png..nz.png.
 *      The venue provides assets THEY have rights to. User dir shadows any
 *      same-named bundled pack.
 *   2. Generated fallbacks - three "auto_*" skyboxes below are pure code, so
 *      skybox scenes always have something to show on a fresh install.
 *
 * Seamlessness: every pixel is colored purely as a function of its view
 * DIRECTION on the unit sphere. Face corner tables are copied verbatim from
 * Skybox.draw()'s cube geometry, so adjacent faces sample identical directions
 * along shared edges - no visible seams, and orientation matches loaded packs.
 *
 * Cost: each style renders once per run (~0.9M px), then is cached. Palettes
 * are seeded from the first song's name, so every show gets its own tint.
 */

export const AUTO_SKYBOX_NAMES: string[] = ['auto_stars', 'auto_nebula', 'auto_horizon'];
export const AUTO_SKYBOX_FACE_SIZE = 384;

export const _autoSkyboxCache: Map<string, PImage[]> = new Map();

export function isAutoSkybox(name: string): boolean {
  return name != null && name.startsWith('auto_');
}

// Packs the venue has the rights to: skyboxes/<name>/px.png ... nz.png beside the app's files.
export const SKYBOX_FOLDER = 'skyboxes/';

// The one loader every call site should use: routes auto_* names to the
// generator, everything else to disk (user dir first, then bundled).
export function loadSkyboxByName(box: Skybox, name: string): void {
  if (isAutoSkybox(name)) {
    box.faces = autoSkyboxFaces(name);
    box.loaded = true;
    return;
  }
  box.load(SKYBOX_FOLDER + name);
}

// ── Generation ───────────────────────────────────────────────────────────────

export function autoSkyboxFaces(name: string): PImage[] {
  const cached = _autoSkyboxCache.get(name) ?? null;
  if (cached != null) return cached;

  const t0 = millis();
  // Palette hue seeded by the current song so each show gets its own cast.
  // floorMod: hashCode() may be negative (abs(MIN_VALUE) is too).
  const songHash = textHash(app.config.SONG_NAME == null ? 'x' : app.config.SONG_NAME);
  const seedHue = floorMod(songHash, 360) / 360.0;

  const faces: PImage[] = new Array<PImage>(6).fill(null);
  for (let f = 0; f < 6; f++) {
    faces[f] = renderAutoFace(name, f, seedHue);
  }
  _autoSkyboxCache.set(name, faces);
  println('[ProceduralSkybox] generated ' + name + ' in ' + (millis() - t0) + 'ms');
  return faces;
}

// Face corner tables - same order Skybox stores faces (px,nx,py,ny,pz,nz) and
// the same cube corners Skybox.draw() textures them onto (TL,TR,BR,BL).
export const AUTO_FACE_CORNERS: Float32Array[][] = [
  [Float32Array.of(-1, -1, -1), Float32Array.of(1, -1, -1), Float32Array.of(1, 1, -1), Float32Array.of(-1, 1, -1)],
  [Float32Array.of(1, -1, 1), Float32Array.of(-1, -1, 1), Float32Array.of(-1, 1, 1), Float32Array.of(1, 1, 1)],
  [Float32Array.of(-1, -1, 1), Float32Array.of(1, -1, 1), Float32Array.of(1, -1, -1), Float32Array.of(-1, -1, -1)],
  [Float32Array.of(-1, 1, -1), Float32Array.of(1, 1, -1), Float32Array.of(1, 1, 1), Float32Array.of(-1, 1, 1)],
  [Float32Array.of(1, -1, -1), Float32Array.of(1, -1, 1), Float32Array.of(1, 1, 1), Float32Array.of(1, 1, -1)],
  [Float32Array.of(-1, -1, 1), Float32Array.of(-1, -1, -1), Float32Array.of(-1, 1, -1), Float32Array.of(-1, 1, 1)],
];
// px → front  (-Z)
// nx → back   (+Z)
// py → ceiling(-Y)
// ny → floor  (+Y)
// pz → right  (+X)
// nz → left   (-X)

export function renderAutoFace(style: string, faceIndex: number, seedHue: number): PImage {
  const n = AUTO_SKYBOX_FACE_SIZE;
  const img = app.createImage(n, n, RGB);
  img.loadPixels();

  const tl = AUTO_FACE_CORNERS[faceIndex][0];
  const tr = AUTO_FACE_CORNERS[faceIndex][1];
  const br = AUTO_FACE_CORNERS[faceIndex][2];
  const bl = AUTO_FACE_CORNERS[faceIndex][3];

  for (let j = 0; j < n; j++) {
    const v = j / (n - 1);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      // Bilinear corner blend → direction on the cube, then normalize.
      let dx = lerp(lerp(tl[0], tr[0], u), lerp(bl[0], br[0], u), v);
      let dy = lerp(lerp(tl[1], tr[1], u), lerp(bl[1], br[1], u), v);
      let dz = lerp(lerp(tl[2], tr[2], u), lerp(bl[2], br[2], u), v);
      const len = sqrt(dx * dx + dy * dy + dz * dz);
      dx /= len;
      dy /= len;
      dz /= len;

      let rgb: number;
      if (style === 'auto_stars') rgb = autoStarsPixel(dx, dy, dz, seedHue);
      else if (style === 'auto_nebula') rgb = autoNebulaPixel(dx, dy, dz, seedHue);
      else rgb = autoHorizonPixel(dx, dy, dz, seedHue);
      img.pixels[j * n + i] = rgb;
    }
  }
  img.updatePixels();
  return img;
}

// Cheap deterministic 3D-cell hash → 0..1. Stars must NOT use noise(): they
// need hard points, and we must not disturb the sketch's global noise field.
export function autoCellHash(x: number, y: number, z: number): number {
  let h = (((Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0) + Math.imul(z, 1274126177)) | 0;
  h = Math.imul(h ^ (h >> 13), 1103515245);
  return ((h ^ (h >> 16)) & 0x7fffffff) / 0x7fffffff;
}

// STARS - two layers of hashed point stars + a whisper of milky tint.
export function autoStarsPixel(dx: number, dy: number, dz: number, seedHue: number): number {
  let bright = 0;

  // layer: (cellScale, starRadius, density)
  for (let layer = 0; layer < 2; layer++) {
    const cells = layer === 0 ? 44 : 16;
    const radius = layer === 0 ? 0.1 : 0.16; // in cell units
    const chance = layer === 0 ? 0.18 : 0.1;
    const cx = floor(dx * cells);
    const cy = floor(dy * cells);
    const cz = floor(dz * cells);
    const gate = autoCellHash(cx + layer * 911, cy, cz);
    if (gate < chance) {
      // star sits at a hashed offset inside the cell
      const sx = cx + autoCellHash(cx, cy + 7, cz);
      const sy = cy + autoCellHash(cx + 3, cy, cz + 5);
      const sz = cz + autoCellHash(cx + 9, cy + 1, cz);
      const ex = dx * cells - sx;
      const ey = dy * cells - sy;
      const ez = dz * cells - sz;
      const d2 = ex * ex + ey * ey + ez * ez;
      const core = max(0, 1 - sqrt(d2) / radius);
      bright = max(bright, core * core * (0.5 + 0.5 * autoCellHash(cx, cy, cz + 13)));
    }
  }

  // faint band of galaxy haze (continuous over the sphere ⇒ seamless)
  let haze = app.noise(dx * 1.6 + 31.7, dy * 1.6 + 47.2, dz * 1.6 + 11.9);
  haze = max(0, haze - 0.52) * 0.55;

  const r = bright * 255 + haze * 70 * (0.6 + seedHue * 0.4);
  const g = bright * 245 + haze * 60;
  const b = bright * 235 + haze * 110 * (1.2 - seedHue * 0.4);
  return 0xff000000 | 0 | (min(255, int(r)) << 16) | (min(255, int(g)) << 8) | min(255, int(b));
}

// NEBULA - 4-octave fbm over the sphere mapped through a 3-stop palette.
export function autoNebulaPixel(dx: number, dy: number, dz: number, seedHue: number): number {
  let amp = 0.5;
  let freq = 1.3;
  let sum = 0;
  for (let o = 0; o < 4; o++) {
    sum += app.noise(dx * freq + 91.3, dy * freq + 12.7, dz * freq + 55.1) * amp;
    freq *= 2.1;
    amp *= 0.5;
  }
  const t = constrain(map(sum, 0.25, 0.75, 0, 1), 0, 1);

  // Palette: near-black → deep seeded hue → hot core. HSB done by hand so we
  // don't depend on the caller's colorMode.
  const hue = (seedHue + 0.55 * t) % 1.0;
  const briL = t * t * 200; // dark sky stays dark
  let r = briL * (0.6 + 0.4 * cos(TWO_PI * hue));
  let g = briL * (0.45 + 0.4 * cos(TWO_PI * (hue + 0.33)));
  let b = briL * (0.7 + 0.3 * cos(TWO_PI * (hue + 0.66)));

  // sprinkle stars on top so it reads as space, not smoke
  const sRGB = autoStarsPixel(dx, dy, dz, seedHue);
  r = min(255, r + ((sRGB >> 16) & 0xff) * 0.8);
  g = min(255, g + ((sRGB >> 8) & 0xff) * 0.8);
  b = min(255, b + (sRGB & 0xff) * 0.8);
  return 0xff000000 | 0 | (int(r) << 16) | (int(g) << 8) | int(b);
}

// HORIZON - synthwave: gradient sky, sun disk with scanlines, neon floor grid.
// Processing Y points DOWN, so dy<0 is sky and dy>0 is ground.
export function autoHorizonPixel(dx: number, dy: number, dz: number, seedHue: number): number {
  let r: number;
  let g: number;
  let b: number;
  if (dy <= 0) {
    const up = -dy; // 0 horizon → 1 zenith
    r = lerp(70, 8, up);
    g = lerp(20, 4, up);
    b = lerp(90, 30, up); // dusk purple

    // sun: fixed direction just above the horizon toward -Z
    const sunDot = dx * 0 + dy * 0.2 + dz * -0.98; // dot(d, sunDir)
    if (sunDot > 0.965) {
      const core = map(sunDot, 0.965, 1.0, 0, 1);
      const scanline = dy > -0.06 && (int(dy * 220) & 1) === 0;
      if (!scanline) {
        r = lerp(r, 255, core);
        g = lerp(g, 120 + 100 * (1 - core), core);
        b = lerp(b, 40, core * 0.9);
      }
    }
  } else {
    // ground: project direction onto the floor plane, draw grid lines
    const gx = (dx / dy) * 1.4;
    const gz = (dz / dy) * 1.4;
    const fade = constrain(dy * 2.2, 0, 1); // dim toward the horizon
    // A texel covers more grid space as the view approaches grazing.
    // Integrate each stripe across that footprint instead of point sampling.
    const texel = 2.8 / ((AUTO_SKYBOX_FACE_SIZE - 1) * dy);
    const halfWidth = 0.035 * (0.4 + dy);
    const cx = horizonStripe(gx, halfWidth, texel * sqrt(1 + sq(dx / dy)));
    const cz = horizonStripe(gz, halfWidth, texel * sqrt(1 + sq(dz / dy)));
    const coverage = cx + cz - cx * cz;
    const hue = (seedHue + 0.5) % 1.0;
    r = lerp(10, 120 + 135 * hue, coverage) * fade;
    g = lerp(4, 40, coverage) * fade;
    b = lerp(18, 255 - 100 * hue, coverage) * fade;
  }
  return 0xff000000 | 0 | (int(constrain(r, 0, 255)) << 16) | (int(constrain(g, 0, 255)) << 8) | int(constrain(b, 0, 255));
}

// Area under a periodic unit-height stripe from 0 to x, including negative x.
export function horizonStripeArea(x: number, widthInCells: number): number {
  const cell = floor(x);
  return cell * widthInCells + min(x - cell, widthInCells);
}

export function horizonStripe(coord: number, halfWidth: number, footprint: number): number {
  if (footprint >= 2) return 2 * halfWidth;
  const start = coord + halfWidth - footprint * 0.5;
  const area = horizonStripeArea(start + footprint, 2 * halfWidth) - horizonStripeArea(start, 2 * halfWidth);
  return constrain(lerp(area / footprint, 2 * halfWidth, max(0, footprint - 1)), 0, 1);
}
