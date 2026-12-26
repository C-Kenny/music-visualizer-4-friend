import { app } from '../../core/app';
import { CENTER, CORNER, HSB, PGraphics, constrain, int, min } from '../../processing/index';
import { FractalParams, FractalRenderer } from './fractal-renderer';

/**
 * MandelbrotRenderer - escape-time fractal rendered to a low-res PGraphics
 * buffer, then upscaled. Owns its own pan/zoom state since those are not
 * driven by audio (interactive). Caller wires controller input via the
 * pan()/zoom()/setView() helpers.
 *
 * Bass adds iteration headroom (more detail at the boundary).
 * Mid breathes the zoom slightly for organic motion.
 */
export class MandelbrotRenderer extends FractalRenderer {
  buf!: PGraphics;
  bw = 240;
  bh = 180;
  cx = -0.5;
  cy = 0.0;
  zoom = 1.0;

  name(): string {
    return 'Mandelbrot';
  }

  pan(dx: number, dy: number): void {
    this.cx += dx / this.zoom;
    this.cy += dy / this.zoom;
  }
  zoomBy(factor: number): void {
    this.zoom = constrain(this.zoom * factor, 0.3, 5000.0);
  }
  setView(cx: number, cy: number, zoom: number): void {
    this.cx = cx;
    this.cy = cy;
    this.zoom = zoom;
  }

  draw(pg: PGraphics, p: FractalParams): void {
    if (this.buf == null) this.buf = app.createGraphics(this.bw, this.bh);
    const maxIter = 60 + int(p.bass * 120);
    const z = this.zoom * (1.0 + p.mid * 0.3);

    this.buf.beginDraw();
    this.buf.loadPixels();
    this.buf.colorMode(HSB, 360, 255, 255);
    for (let py = 0; py < this.bh; py++) {
      for (let px = 0; px < this.bw; px++) {
        const x0 = this.cx + ((px - this.bw * 0.5) * (3.0 / this.bw)) / z;
        const y0 = this.cy + ((py - this.bh * 0.5) * (3.0 / this.bw)) / z;
        let zx = 0;
        let zy = 0;
        let it = 0;
        while (zx * zx + zy * zy < 4 && it < maxIter) {
          const t = zx * zx - zy * zy + x0;
          zy = 2 * zx * zy + y0;
          zx = t;
          it++;
        }
        const c = it === maxIter ? this.buf.color(0, 0, 0) : this.buf.color((p.hueShift + it * 6) % 360, 220, 255);
        this.buf.pixels[py * this.bw + px] = c;
      }
    }
    this.buf.updatePixels();
    this.buf.endDraw();

    const drawW = min(pg.width, pg.height) * 0.75;
    const drawH = (drawW * this.bh) / this.bw;
    pg.imageMode(CENTER);
    pg.image(this.buf, 0, 0, drawW, drawH);
    pg.imageMode(CORNER);
  }
}
