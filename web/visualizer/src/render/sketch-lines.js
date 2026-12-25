// Hand-drawn lines, replacing the Handy library's HandyRenderer (Java2D only).
// Same idea and presets: each line is drawn twice, its ends nudged and its
// middle bowed by random amounts. The same seed gives the same wobble, so lines
// hold still until the seed changes.
import { seededRandom } from '../core/random.js';

// Seeds are the ones OriginalScene.pde gives h, h1 and h2.
export const SKETCH_STYLES = [
  { name: 'Water and ink', roughness: 3, weight: 1.5, stroke: [0, 0, 0, 255], seed: 117 },
  { name: 'Marker', roughness: 1.5, weight: 5, stroke: [0, 0, 0, 160], seed: 322 },
  { name: 'Pencil line', roughness: 1, weight: 2, stroke: null, seed: 420 },
];

const PASSES = 2;
const NUDGE_PER_ROUGHNESS = 2.2; // picture units, on the 1080-unit square
const BOW_SHARE = 0.012; // of the line's length, per unit of roughness
const ELLIPSE_POINTS = 28;

export class SketchLines {
  constructor(shapes, style, seed) {
    this.shapes = shapes;
    this.style = style;
    this.random = seededRandom(seed);
  }

  nudge(amount) { return (this.random() * 2 - 1) * amount; }

  polygon(points, stroke) {
    const count = points.length / 2;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      this.line(points[i * 2], points[i * 2 + 1], points[next * 2], points[next * 2 + 1], stroke);
    }
  }

  line(ax, ay, bx, by, stroke) {
    const { roughness, weight } = this.style;
    const nudge = roughness * NUDGE_PER_ROUGHNESS;
    const bow = Math.hypot(bx - ax, by - ay) * BOW_SHARE * roughness;
    for (let pass = 0; pass < PASSES; pass++) {
      const middleX = (ax + bx) / 2 + this.nudge(bow);
      const middleY = (ay + by) / 2 + this.nudge(bow);
      this.shapes.bezier(
        [ax + this.nudge(nudge), ay + this.nudge(nudge), middleX, middleY, middleX, middleY, bx + this.nudge(nudge), by + this.nudge(nudge)],
        { stroke: this.style.stroke ?? stroke, weight },
      );
    }
  }

  circle(centreX, centreY, radius, stroke) {
    const { roughness, weight } = this.style;
    const nudge = roughness * NUDGE_PER_ROUGHNESS;
    for (let pass = 0; pass < PASSES; pass++) {
      const points = [];
      for (let i = 0; i < ELLIPSE_POINTS; i++) {
        const angle = (i / ELLIPSE_POINTS) * 2 * Math.PI;
        const wobbled = radius + this.nudge(nudge);
        points.push(centreX + Math.cos(angle) * wobbled, centreY + Math.sin(angle) * wobbled);
      }
      this.shapes.shape(points, { stroke: this.style.stroke ?? stroke, weight, closed: true });
    }
  }
}
