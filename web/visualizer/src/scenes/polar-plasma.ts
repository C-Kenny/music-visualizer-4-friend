import { app } from '../core/app';
import { PGraphics, PI, PImage, RGB, atan2, cos, int, pow, sin, sqrt } from '../processing/index';

export class PolarPlasma {
  buffer!: PImage;
  radius!: Int32Array;
  angle!: Int32Array;
  sinePalette!: Int32Array;
  fsin1!: Int32Array;
  fsin2!: Int32Array;
  rang = 0;
  d2r = 0;
  d2b = 0;

  constructor() {
    this.rang = 512;
    this.d2r = 180 / PI;
    this.d2b = (this.rang * this.d2r) / 360;
    this.sinePalette = new Int32Array(256);

    for (let i = 0; i < 256; i++) {
      const r = int((cos((i * 2.0 * PI) / 256.0) + 1) * 32);
      const g = int(sin((i * 2.0 * PI) / 512.0) * 255 * cos((i * 2.0 * PI) / 1024.0));
      const b = int(sin((i * 2.0 * PI) / 512.0) * 255);
      this.sinePalette[i] = app.g.color(r, g, b);
    }
    this.init(app.width, app.height);
  }

  init(w: number, h: number): void {
    const screenSize = w * h;
    const xc = int(w / 2);
    const yc = int(h / 2);
    this.radius = new Int32Array(screenSize);
    this.angle = new Int32Array(screenSize);
    this.fsin1 = new Int32Array(w * 4);
    this.fsin2 = new Int32Array(w * 4);
    this.buffer = app.createImage(w, h, RGB);

    let count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const xs = x - xc;
        const ys = y - yc;
        this.radius[count] = int(sqrt(pow(xs, 2) + pow(ys, 2)));
        this.angle[count] = int(atan2(xs, ys) * this.d2b);
        count++;
      }
    }

    const l = 0.25;
    for (let x = 0; x < this.fsin1.length; x++) {
      this.fsin1[x] = int(cos(x / (l * this.d2b)) * 48 + 64);
      this.fsin2[x] = int(sin(x / ((l * this.d2b) / 2)) * 40 + 48);
    }
  }

  draw(pg: PGraphics): void {
    // Cap internal buffer - polar plasma inner loop is O(w*h) per frame and
    // the radius/angle init tables are even more expensive. Stage-size buffers
    // dragged fps from 900→15. Stretched via pg.image with bilinear.
    const BMAX_W = 640;
    const BMAX_H = 360;
    const aspect = pg.width / pg.height;
    const bw = aspect >= BMAX_W / BMAX_H ? BMAX_W : int(BMAX_H * aspect);
    const bh = aspect >= BMAX_W / BMAX_H ? int(BMAX_W / aspect) : BMAX_H;
    if (this.buffer == null || this.buffer.width !== bw || this.buffer.height !== bh) {
      this.init(bw, bh);
    }
    const k = app.config.logicalFrameCount & 0xff;
    this.buffer.loadPixels();
    for (let i = 0; i < this.buffer.pixels.length; i++) {
      if (i >= this.radius.length) break;
      const c = this.sinePalette[(this.angle[i] + this.fsin1[this.radius[i] + this.fsin2[this.radius[i]] + k]) & 0xff];
      this.buffer.pixels[i] = 0xff000000 | 0 | (c & 0xffffff);
    }
    this.buffer.updatePixels();

    // Draw independently of any preceding pg.translate() offsets to prevent cutoff
    pg.pushMatrix();
    pg.image(this.buffer, 0, 0, pg.width, pg.height);
    pg.popMatrix();
  }
}
