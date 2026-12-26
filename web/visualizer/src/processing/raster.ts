// Paints flat shapes into a picture without the graphics card: small stencils
// whose pixels a scene reads at once (Claude Loom's woven pictures). Works in
// tests too. Every pixel is sampled 8 x 8 times, like Java's own painter.
import { BLEND, JAVA2D } from './constants';
import { PGraphics } from './graphics';
import { PImage } from './image';

const SAMPLES = 8;
const EVERY_SAMPLE = SAMPLES * SAMPLES;

export function paintPicture(width: number, height: number, draw: (g: PGraphics) => void): PImage {
  const g = new PGraphics(width, height, JAVA2D);
  g.beginDraw();
  draw(g);
  g.flush();
  const pixels = new Int32Array(width * height);
  for (const step of g.steps) {
    if (step.kind === 'clear') pixels.fill(step.color);
    if (step.kind === 'fill') paintTriangles(g, step.first, step.count, step.blend === BLEND, pixels);
  }
  g.steps.length = 0;
  return PImage.fromPixels(width, height, pixels);
}

function paintTriangles(g: PGraphics, first: number, count: number, blends: boolean, pixels: Int32Array): void {
  const { fills, projection, width, height } = g;
  const wide = width * SAMPLES;
  const high = height * SAMPLES;
  const covered = new Uint8Array(wide * high);
  let left = wide,
    right = 0,
    top = high,
    bottom = 0;
  const place = (corner: number): [number, number] => {
    const [x, y, z] = fills.positions.subarray(corner * 3, corner * 3 + 3);
    const { m00, m01, m02, m03, m10, m11, m12, m13, m30, m31, m32, m33 } = projection;
    const w = m30 * x + m31 * y + m32 * z + m33;
    return [((m00 * x + m01 * y + m02 * z + m03) / w + 1) * 0.5 * wide, (1 + (m10 * x + m11 * y + m12 * z + m13) / w) * 0.5 * high];
  };
  let color = fills.colors[fills.indices[first]] | 0;
  const settle = () => {
    for (let y = Math.floor(top / SAMPLES); y < Math.min(height, Math.ceil(bottom / SAMPLES)); y++)
      for (let x = Math.floor(left / SAMPLES); x < Math.min(width, Math.ceil(right / SAMPLES)); x++) {
        let hits = 0;
        for (let sy = 0; sy < SAMPLES; sy++)
          for (let sx = 0; sx < SAMPLES; sx++) hits += covered[(y * SAMPLES + sy) * wide + x * SAMPLES + sx];
        if (hits) pixels[y * width + x] = mix(pixels[y * width + x], color, hits / EVERY_SAMPLE, blends);
      }
    covered.fill(0);
    ((left = wide), (right = 0), (top = high), (bottom = 0));
  };
  for (let i = first; i < first + count; i += 3) {
    const own = fills.colors[fills.indices[i]] | 0;
    if (own !== color) {
      settle();
      color = own;
    }
    const corners = [place(fills.indices[i]), place(fills.indices[i + 1]), place(fills.indices[i + 2])];
    const ys = corners.map((corner) => corner[1]);
    const from = Math.max(0, Math.ceil(Math.min(...ys) - 0.5));
    const until = Math.min(high, Math.ceil(Math.max(...ys) - 0.5));
    for (let y = from; y < until; y++) {
      let start = Infinity,
        end = -Infinity;
      for (let side = 0; side < 3; side++) {
        const [ax, ay] = corners[side];
        const [bx, by] = corners[(side + 1) % 3];
        if (ay <= y + 0.5 === by <= y + 0.5) continue;
        const x = ax + ((y + 0.5 - ay) / (by - ay)) * (bx - ax);
        start = Math.min(start, x);
        end = Math.max(end, x);
      }
      const a = Math.max(0, Math.ceil(start - 0.5));
      const b = Math.min(wide, Math.ceil(end - 0.5));
      if (b <= a) continue;
      covered.fill(1, y * wide + a, y * wide + b);
      ((left = Math.min(left, a)), (right = Math.max(right, b)), (top = Math.min(top, y)), (bottom = Math.max(bottom, y + 1)));
    }
  }
  settle();
}

/** `blends` false replaces what was there, which is how a hole is cut. */
function mix(under: number, over: number, coverage: number, blends: boolean): number {
  const overAlpha = (over >>> 24) / 255;
  const underAlpha = (under >>> 24) / 255;
  const share = blends ? overAlpha * coverage : coverage;
  const alpha = blends ? share + underAlpha * (1 - share) : overAlpha * coverage + underAlpha * (1 - coverage);
  if (alpha <= 0) return 0;
  const part = (shift: number) => {
    const a = (over >>> shift) & 255;
    const b = (under >>> shift) & 255;
    return Math.round((a * overAlpha * coverage + b * underAlpha * (1 - share)) / alpha) & 255;
  };
  return (Math.round(alpha * 255) << 24) | (part(16) << 16) | (part(8) << 8) | part(0) | 0;
}
