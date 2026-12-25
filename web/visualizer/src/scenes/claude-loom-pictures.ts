import { assets } from '../processing/assets';
import { paintPicture } from '../processing/raster';
import { app } from '../core/app';
import { Emblem } from '../core/emblem';
import {
  BLEND,
  CLOSE,
  HALF_PI,
  PImage,
  REPLACE,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  loadImage,
  max,
  println,
  round,
  sin,
} from '../processing/index';
import { floorMod } from '../processing/java';

// Pictures the Claude Loom can weave, read as punched cards.
//
// Built-in shapes are drawn in code, so they ship with nothing. Any PNG, JPG
// or GIF the user drops into <user data>/loom/ joins them: bring your own,
// like skyboxes. Logos and artwork belong to their owners, so those files
// are never shipped or committed.
//
// A picture becomes an ink grid: one 0..1 value per thread crossing, each
// the average of its block of the image (one sampled pixel per cell would
// shred thin strokes). Transparent images use their alpha as ink; opaque
// ones use the contrast against their corner colour, so a dark logo on white
// and a white logo on black both work.

export class LoomPicture {
  name!: string;
  image!: PImage;
  inkCache!: Float32Array[]; // built on first use, for the grid size last asked
  colourCache!: Int32Array[]; // each cell's average inked colour
  cachedColumns = -1;
  constructor(name: string, image: PImage) {
    this.name = name;
    this.image = image;
  }
}

/** Pictures the venue puts here are woven too. */
const LOOM_FOLDER = 'loom/';

export class LoomPictures {
  static readonly SHAPE_SIZE = 256; // built-in shapes are drawn this big
  static readonly FEWEST_ROWS = 8;
  static readonly INK_FROM_CONTRAST = 1.0 / 255;

  all: LoomPicture[] = [];
  builtInCount = 0;

  folder(): string {
    return LOOM_FOLDER;
  }

  load(): void {
    this.all.length = 0;
    this.addBuiltIns();
    this.builtInCount = this.all.length;
    this.addUserFiles();
    println('[LOOM] pictures: ' + this.builtInCount + ' built in, ' + (this.all.length - this.builtInCount) + ' from ' + this.folder());
  }

  size(): number {
    return this.all.length;
  }
  get(i: number): LoomPicture {
    return this.all[floorMod(i, this.all.length)];
  }

  addUserFiles(): void {
    for (const path of assets.list(LOOM_FOLDER)) {
      const image = loadImage(path);
      if (image == null) continue;
      const name = path
        .replace(LOOM_FOLDER, '')
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]/g, ' ');
      this.all.push(new LoomPicture(name, image));
    }
  }

  // ── Built-in shapes, white on transparent ─────────────────────────────────

  addBuiltIns(): void {
    // First: the friend's Halo 3 character emblem, drawn from the vector
    // layers in Emblem.pde (crisper than media/h3_emblem.jpg's 70 px).
    this.all.push(new LoomPicture('emblem', this.drawEmblem()));
    this.all.push(new LoomPicture('heart', this.drawShape(0)));
    this.all.push(new LoomPicture('star', this.drawShape(1)));
    this.all.push(new LoomPicture('sunburst', this.drawShape(2)));
    this.all.push(new LoomPicture('crescent moon', this.drawShape(3)));
    this.all.push(new LoomPicture('diamond lattice', this.drawShape(4)));
  }

  drawEmblem(): PImage {
    return paintPicture(LoomPictures.SHAPE_SIZE, LoomPictures.SHAPE_SIZE, (g) => {
      g.background(0, 0);
      new Emblem().drawLayers(g, LoomPictures.SHAPE_SIZE / 2.0, LoomPictures.SHAPE_SIZE / 2.0, LoomPictures.SHAPE_SIZE, 0, 0, 0);
    });
  }

  drawShape(which: number): PImage {
    const c = LoomPictures.SHAPE_SIZE / 2.0;
    const s = LoomPictures.SHAPE_SIZE;
    return paintPicture(LoomPictures.SHAPE_SIZE, LoomPictures.SHAPE_SIZE, (g) => {
      g.background(0, 0);
      g.noStroke();
      g.fill(255);
      switch (which) {
        case 0: {
          // heart: two lobes and a point
          g.beginShape();
          g.vertex(c, s * 0.3);
          g.bezierVertex(c, s * 0.1, s * 0.05, s * 0.12, s * 0.08, s * 0.4);
          g.bezierVertex(s * 0.1, s * 0.6, c, s * 0.78, c, s * 0.92);
          g.bezierVertex(c, s * 0.78, s * 0.9, s * 0.6, s * 0.92, s * 0.4);
          g.bezierVertex(s * 0.95, s * 0.12, c, s * 0.1, c, s * 0.3);
          g.endShape(CLOSE);
          break;
        }
        case 1: {
          // five-pointed star
          g.beginShape();
          for (let i = 0; i < 10; i++) {
            const r = (i % 2 === 0 ? 0.46 : 0.19) * s;
            const a = -HALF_PI + (i * TWO_PI) / 10;
            g.vertex(c + r * cos(a), c + r * sin(a));
          }
          g.endShape(CLOSE);
          break;
        }
        case 2: {
          // sunburst: a disc with tapered rays
          g.ellipse(c, c, s * 0.34, s * 0.34);
          const rays = 12;
          for (let i = 0; i < rays; i++) {
            const a = (i * TWO_PI) / rays;
            const w = 0.09;
            g.triangle(
              c + s * 0.2 * cos(a - w),
              c + s * 0.2 * sin(a - w),
              c + s * 0.2 * cos(a + w),
              c + s * 0.2 * sin(a + w),
              c + s * 0.48 * cos(a),
              c + s * 0.48 * sin(a),
            );
          }
          break;
        }
        case 3: {
          // crescent: a disc with a disc cut out of it
          g.ellipse(c, c, s * 0.84, s * 0.84);
          g.fill(0, 0);
          g.blendMode(REPLACE);
          g.ellipse(c + s * 0.2, c - s * 0.08, s * 0.7, s * 0.7);
          g.blendMode(BLEND);
          break;
        }
        default: {
          // diamond lattice: rows of lozenges, a classic woven motif
          const across = 4;
          const cell = s / across;
          for (let y = 0; y < across; y++) {
            for (let x = 0; x < across; x++) {
              const cx = (x + 0.5) * cell;
              const cy = (y + 0.5) * cell;
              const r = cell * 0.42;
              g.quad(cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy);
            }
          }
        }
      }
    });
  }

  // ── Picture to ink grid ───────────────────────────────────────────────────

  // columns wide; rows follow the image's shape, corrected for crossings
  // that are not square (cellWidthPerDepth = cell width / pick depth).
  inkGrid(pic: LoomPicture, columns: number, cellWidthPerDepth: number, mostRows: number): Float32Array[] {
    if (pic.inkCache != null && pic.cachedColumns === columns) return pic.inkCache;
    const img = pic.image;
    img.loadPixels();
    const rows = constrain(round(((columns * img.height) / img.width) * cellWidthPerDepth), LoomPictures.FEWEST_ROWS, mostRows);
    const corner = img.pixels[0];
    const transparentBackground = app.g.alpha(corner) < 128;
    const cornerLight = app.g.brightness(corner);

    const ink: Float32Array[] = Array.from({ length: rows }, () => new Float32Array(columns));
    const colour: Int32Array[] = Array.from({ length: rows }, () => new Int32Array(columns));
    let strongest = 1e-3;
    for (let r = 0; r < rows; r++) {
      const y0 = int((r * img.height) / rows);
      const y1 = max(y0 + 1, int(((r + 1) * img.height) / rows));
      for (let col = 0; col < columns; col++) {
        const x0 = int((col * img.width) / columns);
        const x1 = max(x0 + 1, int(((col + 1) * img.width) / columns));
        let sum = 0;
        let redValue = 0;
        let greenValue = 0;
        let blueValue = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const p = img.pixels[y * img.width + x];
            const a = app.g.alpha(p) / 255.0;
            const pixelInk = transparentBackground ? a : a * abs(app.g.brightness(p) - cornerLight) * LoomPictures.INK_FROM_CONTRAST;
            sum += pixelInk;
            redValue += app.g.red(p) * pixelInk;
            greenValue += app.g.green(p) * pixelInk;
            blueValue += app.g.blue(p) * pixelInk;
          }
        }
        ink[r][col] = sum / ((y1 - y0) * (x1 - x0));
        colour[r][col] = sum > 0 ? app.g.color(redValue / sum, greenValue / sum, blueValue / sum) : app.g.color(0);
        strongest = max(strongest, ink[r][col]);
      }
    }
    // Faint artwork still weaves at full strength.
    for (let r = 0; r < rows; r++) for (let col = 0; col < columns; col++) ink[r][col] /= strongest;
    pic.inkCache = ink;
    pic.colourCache = colour;
    pic.cachedColumns = columns;
    return ink;
  }
}
