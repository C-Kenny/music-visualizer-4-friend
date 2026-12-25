// The small part of Processing's 2D drawing the scenes need (shapes, curves,
// lines, a matrix stack), collected into one mesh for fills and one for strokes.
//
// Two meshes, not painter's order, because P3D nudges strokes towards the
// camera: on the desktop every outline lies on top of every fill, whatever was
// drawn first. That is why the waveform shows through the fins.
import * as THREE from '../../vendor/three.module.min.js';

const FLOATS_PER_VERTEX = 2;
const COLOUR_CHANNELS = 4;
const MITER_LIMIT = 4;
const CURVE_SEGMENTS = 10; // the scene's bezierDetail(10)

export const BLEND_MODES = ['BLEND', 'ADD', 'SUBTRACT', 'EXCLUSION', 'DIFFERENCE', 'MULTIPLY', 'SCREEN', 'REPLACE'];

const VERTEX_SHADER = `
in vec2 position;
in vec4 colour;
uniform float side;
out vec4 vColour;
void main() {
  vColour = colour;
  gl_Position = vec4(position.x / side * 2.0 - 1.0, 1.0 - position.y / side * 2.0, 0.0, 1.0);
}`;
const FRAGMENT_SHADER = `
precision highp float;
in vec4 vColour;
out vec4 outColour;
void main() { outColour = vec4(vColour.rgb * vColour.a, vColour.a); }`;

// The same GPU formulas as Processing's blendMode(), for premultiplied colour.
// DIFFERENCE has no such formula: Processing's P3D warns and keeps BLEND.
function applyBlendMode(material, name) {
  const { OneFactor, ZeroFactor, OneMinusSrcAlphaFactor, OneMinusSrcColorFactor, OneMinusDstColorFactor, DstColorFactor } = THREE;
  const [source, destination, equation = THREE.AddEquation] = {
    ADD: [OneFactor, OneFactor],
    SUBTRACT: [OneFactor, OneFactor, THREE.ReverseSubtractEquation],
    EXCLUSION: [OneMinusDstColorFactor, OneMinusSrcColorFactor],
    MULTIPLY: [DstColorFactor, OneMinusSrcAlphaFactor],
    SCREEN: [OneFactor, OneMinusSrcColorFactor],
    REPLACE: [OneFactor, ZeroFactor],
  }[name] ?? [OneFactor, OneMinusSrcAlphaFactor];
  material.blendSrc = source;
  material.blendDst = destination;
  material.blendEquation = equation;
}

class VertexList {
  constructor(capacity, side) {
    this.capacity = capacity;
    this.count = 0;
    this.positions = new THREE.BufferAttribute(new Float32Array(capacity * FLOATS_PER_VERTEX), FLOATS_PER_VERTEX);
    this.colours = new THREE.BufferAttribute(new Uint8Array(capacity * COLOUR_CHANNELS), COLOUR_CHANNELS, true);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    this.colours.setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('colour', this.colours);
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: { side: { value: side } },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.CustomBlending,
      // Leave the picture's own alpha at 1 in every mode.
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation,
    });
    applyBlendMode(this.material, 'BLEND');
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  triangle(ax, ay, bx, by, cx, cy, [red, green, blue, alpha = 255]) {
    if (this.count + 3 > this.capacity) return;
    this.positions.array.set([ax, ay, bx, by, cx, cy], this.count * FLOATS_PER_VERTEX);
    for (let i = 0; i < 3; i++) this.colours.array.set([red, green, blue, alpha], (this.count + i) * COLOUR_CHANNELS);
    this.count += 3;
  }

  upload() {
    this.mesh.geometry.setDrawRange(0, this.count);
    this.mesh.visible = this.count > 0;
    for (const attribute of [this.positions, this.colours]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

export class ShapeBatch {
  constructor(side, { fillVertices, strokeVertices }) {
    this.fills = new VertexList(fillVertices, side);
    this.strokes = new VertexList(strokeVertices, side);
    // In drawing order: strokes on top.
    this.meshes = [this.fills.mesh, this.strokes.mesh];
    this.begin();
  }

  begin() {
    this.fills.count = 0;
    this.strokes.count = 0;
    this.matrix = [1, 0, 0, 1, 0, 0]; // x' = a x + c y + e, y' = b x + d y + f
    this.saved = [];
  }

  end(blendMode) {
    for (const list of [this.fills, this.strokes]) {
      applyBlendMode(list.material, blendMode);
      list.upload();
    }
  }

  // Runs draw with its own copy of the matrix (pushMatrix / popMatrix).
  within(draw) {
    this.saved.push([...this.matrix]);
    draw();
    this.matrix = this.saved.pop();
  }

  translate(x, y) {
    const [a, b, c, d, e, f] = this.matrix;
    this.matrix = [a, b, c, d, a * x + c * y + e, b * x + d * y + f];
  }

  scale(x, y = x) {
    const [a, b, c, d, e, f] = this.matrix;
    this.matrix = [a * x, b * x, c * y, d * y, e, f];
  }

  rotate(radians) {
    const [a, b, c, d, e, f] = this.matrix;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    this.matrix = [a * cosine + c * sine, b * cosine + d * sine, c * cosine - a * sine, d * cosine - b * sine, e, f];
  }

  // points: flat [x0, y0, x1, y1, ...]. fill / stroke: [r, g, b, alpha 0..255] or null.
  shape(points, { fill = null, stroke = null, weight = 1, closed = false }) {
    const [a, b, c, d, e, f] = this.matrix;
    const placed = new Array(points.length);
    for (let i = 0; i < points.length; i += 2) {
      placed[i] = a * points[i] + c * points[i + 1] + e;
      placed[i + 1] = b * points[i] + d * points[i + 1] + f;
    }
    if (fill) this.fillPlaced(placed, fill);
    // Stroke weight grows with the matrix, as in P3D.
    if (stroke) this.strokePlaced(placed, stroke, weight * Math.sqrt(Math.abs(a * d - b * c)), closed);
  }

  bezier([x0, y0, x1, y1, x2, y2, x3, y3], style) {
    const points = [];
    for (let i = 0; i <= CURVE_SEGMENTS; i++) {
      const t = i / CURVE_SEGMENTS;
      const u = 1 - t;
      const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      points.push(w0 * x0 + w1 * x1 + w2 * x2 + w3 * x3, w0 * y0 + w1 * y1 + w2 * y2 + w3 * y3);
    }
    this.shape(points, style);
  }

  // Fan of triangles: every filled shape here is convex.
  fillPlaced(points, colour) {
    for (let i = 2; i + 3 < points.length; i += 2) {
      this.fills.triangle(points[0], points[1], points[i], points[i + 1], points[i + 2], points[i + 3], colour);
    }
  }

  // A line of constant width: mitred corners, flat ends.
  strokePlaced(points, colour, weight, closed) {
    const kept = [];
    for (let i = 0; i < points.length; i += 2) {
      const last = kept.at(-1);
      if (!last || Math.hypot(points[i] - last[0], points[i + 1] - last[1]) > 1e-4) kept.push([points[i], points[i + 1]]);
    }
    const count = kept.length;
    if (count < 2) return;
    const segments = closed ? count : count - 1;
    const half = weight / 2;
    const normals = [];
    for (let i = 0; i < segments; i++) {
      const [ax, ay] = kept[i];
      const [bx, by] = kept[(i + 1) % count];
      const length = Math.hypot(bx - ax, by - ay) || 1;
      normals.push([-(by - ay) / length, (bx - ax) / length]);
    }
    const offsets = kept.map((_, i) => {
      const before = normals[i === 0 ? (closed ? segments - 1 : 0) : i - 1];
      const after = normals[i === count - 1 && !closed ? segments - 1 : i];
      const sumX = before[0] + after[0];
      const sumY = before[1] + after[1];
      const square = sumX * sumX + sumY * sumY;
      const stretch = square < 1e-6 ? 0 : 2 / square;
      const miter = Math.sqrt(square) * stretch;
      const limited = miter > MITER_LIMIT ? (stretch * MITER_LIMIT) / miter : stretch;
      return [sumX * limited * half, sumY * limited * half];
    });
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % count;
      const [ax, ay] = kept[i];
      const [bx, by] = kept[next];
      const [aox, aoy] = offsets[i];
      const [box, boy] = offsets[next];
      this.strokes.triangle(ax + aox, ay + aoy, ax - aox, ay - aoy, bx + box, by + boy, colour);
      this.strokes.triangle(bx + box, by + boy, ax - aox, ay - aoy, bx - box, by - boy, colour);
    }
  }
}
