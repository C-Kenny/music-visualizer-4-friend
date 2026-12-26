import { app } from '../core/app';
import { stepAt60 } from '../core/frame-clock';
import { PGraphics, PI, PImage, RGB, cos, int, sin, sqrt } from '../processing/index';

export class Plasma {
  buffer!: PImage;
  pal!: Int32Array;
  plasma_bubble_size = 0;
  t = 0;

  // Two circular origins that drift slowly around the canvas
  cx1 = 0;
  cy1 = 0;
  cx2 = 0;
  cy2 = 0;

  constructor() {
    this.pal = new Int32Array(app.config.PLASMA_SIZE);
    let s1: number;
    let s2: number;
    for (let i = 0; i < app.config.PLASMA_SIZE; i++) {
      s1 = sin((i * PI) / 25);
      s2 = sin((i * PI) / 50 + PI / 4);
      const r_color = 128 + s1 * 128;
      const g_color = app.random(0, 255);
      const b_color = app.random(0, 255);
      this.pal[i] = app.g.color(r_color, g_color, b_color);
    }
    this.plasma_bubble_size = app.random(24.0, 128.0);
    this.buffer = app.createImage(app.width, app.height, RGB);
    this.cx1 = app.width * 0.5;
    this.cy1 = app.height * 0.5;
    this.cx2 = app.width * 0.25;
    this.cy2 = app.height * 0.75;
  }

  draw(pg: PGraphics, plasmaSeed: number): void {
    // Fixed-size internal buffer - plasma inner loop is O(w*h) with per-pixel
    // sqrt; scaling the buffer with pg tanked fps at stage resolution (900→15).
    // 640×360 stretched via P3D bilinear stays smooth and keeps cost constant.
    const BMAX_W = 640;
    const BMAX_H = 360;
    const aspect = pg.width / pg.height;
    const bw = aspect >= BMAX_W / BMAX_H ? BMAX_W : int(BMAX_H * aspect);
    const bh = aspect >= BMAX_W / BMAX_H ? int(BMAX_W / aspect) : BMAX_H;
    if (this.buffer == null || this.buffer.width !== bw || this.buffer.height !== bh) {
      this.buffer = app.createImage(bw, bh, RGB);
      this.cx1 = bw * 0.5;
      this.cy1 = bh * 0.5;
      this.cx2 = bw * 0.25;
      this.cy2 = bh * 0.75;
    }

    this.t += stepAt60(0.5);
    const bs = this.plasma_bubble_size / 2.0; // scale to half-res space

    this.cx1 = bw * (0.5 + 0.38 * sin(this.t * 0.007));
    this.cy1 = bh * (0.5 + 0.38 * cos(this.t * 0.005));
    this.cx2 = bw * (0.5 + 0.38 * cos(this.t * 0.009 + 1.3));
    this.cy2 = bh * (0.5 + 0.38 * sin(this.t * 0.006 + 2.1));

    this.buffer.loadPixels();
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const dx1 = x - this.cx1;
        const dy1 = y - this.cy1;
        const dx2 = x - this.cx2;
        const dy2 = y - this.cy2;
        const d1 = sqrt(dx1 * dx1 + dy1 * dy1);
        const d2 = sqrt(dx2 * dx2 + dy2 * dy2);

        const v =
          int(
            127.5 + 127.5 * sin(x / bs) + (127.5 + 127.5 * cos(y / bs)) + (127.5 + 127.5 * sin(d1 / bs)) + (127.5 + 127.5 * cos(d2 / bs)),
          ) >> 2;

        const c = this.pal[(v + plasmaSeed) & (app.config.PLASMA_SIZE - 1)];
        this.buffer.pixels[y * bw + x] = 0xff000000 | 0 | (c & 0xffffff);
      }
    }
    this.buffer.updatePixels();
    pg.pushMatrix();
    pg.image(this.buffer, 0, 0, pg.width, pg.height);
    pg.popMatrix();
  }
}
