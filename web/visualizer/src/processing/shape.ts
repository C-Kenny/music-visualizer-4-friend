// A shape that is built once and drawn many times (Processing's PShape).
import { BOX, CLOSE, ELLIPSE, GROUP, POLYGON, RECT, ROUND, SPHERE } from './constants';
import { Dots, Fills, Lines, Outline, type CornerStyle } from './geometry';
import { ColorMode } from './color';
import type { PImage } from './image';
import { PMatrix3D } from './matrix';
import { addBox, addEllipse, addRect, addSphere } from './solids';

export interface Attribute {
  size: number;
  values: Float32Array;
}
/** Everything the renderer uploads for one kept shape. */
export interface Mesh {
  fills: Fills;
  lines: Lines;
  dots: Dots;
  attributes: Map<string, Attribute>;
  texture: PImage | null;
  /** Goes up when the mesh changes and must be uploaded again. */
  version: number;
}

export interface ShapeStyle extends CornerStyle {
  hasFill: boolean;
  hasStroke: boolean;
  strokeCap: number;
}

const BEZIER_CORNERS = 3;
const BEZIER_STEPS = 20;

export class PShape {
  name = '';
  width = 0;
  height = 0;
  readonly children: PShape[] = [];
  private outline: Outline | null = null;
  private isClosed = false;
  private usesOwnStyle = true;
  private moved: PMatrix3D | null = null;
  private image: PImage | null = null;
  private imageMode01 = false;
  private attributes = new Map<string, Attribute>();
  private pendingAttributes = new Map<string, number[]>();
  private mesh: Mesh | null = null;
  private styleOfMesh = '';
  private isVisible = true;

  constructor(
    readonly kind: number,
    private style: ShapeStyle,
    given: number[] = [],
    private readonly colors = new ColorMode(),
  ) {
    if (kind === GROUP) return;
    this.outline = new Outline();
    this.outline.begin(POLYGON);
    if (kind === RECT) addRect(this.outline, this.style, given[0], given[1], given[2], given[3], given[4] ?? 0);
    else if (kind === ELLIPSE) addEllipse(this.outline, this.style, given[0], given[1], given[2], given[3], KEPT_ELLIPSE_CORNERS);
    else if (kind === SPHERE) addSphere(this.outline, this.style, given[0], KEPT_SPHERE_DETAIL, KEPT_SPHERE_DETAIL);
    else if (kind === BOX) addBox(this.outline, this.style, given[0], given[1] ?? given[0], given[2] ?? given[0]);
    this.isClosed = kind === RECT;
    this.isPreset = kind === RECT || kind === ELLIPSE;
  }
  private isPreset = false;
  // Curves are kept as many short lines, but count as the corners the scene gave.
  private cornersSaved = 0;

  // ── Building ──
  beginShape(kind: number = POLYGON): void {
    this.outline!.begin(kind);
  }
  endShape(mode?: number): void {
    this.isClosed = mode === CLOSE;
    this.outline = this.outline!.copy();
    for (const [name, attribute] of this.attributes)
      ((attribute.values = attribute.values.slice(0, this.outline.count * attribute.size)), this.attributes.set(name, attribute));
  }
  beginContour(): void {
    this.outline!.contourStarts.push(this.outline!.count);
  }
  endContour(): void {}
  normal(x: number, y: number, z: number): void {
    this.outline!.normal(x, y, z);
  }
  texture(image: PImage): void {
    this.image = image;
  }
  textureMode(mode: number): void {
    this.imageMode01 = mode === 1;
  }
  vertex(x: number, y: number, a?: number, b?: number, c?: number): void {
    const [z, u, v] = c !== undefined ? [a!, b!, c] : b !== undefined ? [0, a!, b] : [a ?? 0, 0, 0];
    const scale = this.image && !this.imageMode01 ? [1 / this.image.width, 1 / this.image.height] : [1, 1];
    const at = this.outline!.count;
    this.outline!.add(x, y, z, u * scale[0], v * scale[1], this.style);
    for (const [name, values] of this.pendingAttributes) this.writeAttribute(name, at, values);
  }
  bezierVertex(x2: number, y2: number, x3: number, y3: number, x4: number, y4: number): void {
    this.cornersSaved += BEZIER_STEPS - BEZIER_CORNERS;
    const x1 = this.outline!.x[this.outline!.count - 1],
      y1 = this.outline!.y[this.outline!.count - 1];
    for (let step = 1; step <= BEZIER_STEPS; step++) {
      const t = step / BEZIER_STEPS,
        left = 1 - t;
      const mix = (a: number, b: number, c: number, d: number) =>
        a * left ** 3 + 3 * b * t * left ** 2 + 3 * c * t ** 2 * left + d * t ** 3;
      this.vertex(mix(x1, x2, x3, x4), mix(y1, y2, y3, y4));
    }
  }
  // Extra numbers per corner for the scene's own vertex shader; like fill(),
  // they stay set until changed.
  attrib(name: string, ...values: number[]): void {
    this.pendingAttributes.set(name, values);
  }
  private writeAttribute(name: string, at: number, values: number[]): void {
    let attribute = this.attributes.get(name);
    if (!attribute) this.attributes.set(name, (attribute = { size: values.length, values: new Float32Array(256 * values.length) }));
    const { size } = attribute;
    if ((at + 1) * size > attribute.values.length) {
      const bigger = new Float32Array(attribute.values.length * 2);
      bigger.set(attribute.values);
      attribute.values = bigger;
    }
    for (let i = 0; i < size; i++) attribute.values[at * size + i] = values[i];
  }

  addChild(child: PShape): void {
    this.children.push(child);
  }
  getChild(at: number): PShape {
    return this.children[at];
  }
  getChildCount(): number {
    return this.children.length;
  }
  getVertexCount(): number {
    return this.isPreset ? 0 : (this.outline?.count ?? 0) - this.cornersSaved;
  }
  getVertexX(at: number): number {
    return this.outline!.x[at];
  }
  getVertexY(at: number): number {
    return this.outline!.y[at];
  }
  getVertexZ(at: number): number {
    return this.outline!.z[at];
  }

  // ── Style ──
  // Colours for the corners that follow, in the colour mode of the canvas that made the shape.
  fill(a: number, b?: number, c?: number, d?: number): void {
    this.fillWith(this.colors.read(a, b, c, d));
  }
  stroke(a: number, b?: number, c?: number, d?: number): void {
    this.strokeWith(this.colors.read(a, b, c, d));
  }
  specular(a: number, b?: number, c?: number): void {
    this.specularWith(this.colors.read(a, b, c));
  }
  emissive(a: number, b?: number, c?: number): void {
    this.emissiveWith(this.colors.read(a, b, c));
  }
  colorMode(mode: number, x?: number, y?: number, z?: number, a?: number): void {
    this.colors.set(mode, x, y, z, a);
  }
  noFill(): void {
    this.changeStyle({ hasFill: false });
  }
  noStroke(): void {
    this.changeStyle({ hasStroke: false });
  }
  fillWith(color: number): void {
    this.changeStyle({ hasFill: true, fillColor: color, ambientColor: color });
  }
  strokeWith(color: number): void {
    this.changeStyle({ hasStroke: true, strokeColor: color });
  }
  strokeWeight(weight: number): void {
    this.changeStyle({ strokeWeight: weight });
  }
  specularWith(color: number): void {
    this.changeStyle({ specularColor: color });
  }
  emissiveWith(color: number): void {
    this.changeStyle({ emissiveColor: color });
  }
  shininess(amount: number): void {
    this.changeStyle({ shininess: amount });
  }
  private changeStyle(change: Partial<ShapeStyle>): void {
    this.style = { ...this.style, ...change };
  }

  setFill(color: number | boolean): void {
    this.restyle(
      typeof color === 'boolean' ? { hasFill: color } : { hasFill: true, fillColor: color, ambientColor: color },
      this.outline?.fill,
      color,
    );
  }
  setStroke(color: number | boolean): void {
    this.restyle(typeof color === 'boolean' ? { hasStroke: color } : { hasStroke: true, strokeColor: color }, this.outline?.stroke, color);
  }
  setStrokeWeight(weight: number): void {
    this.restyle({ strokeWeight: weight }, this.outline?.weight, weight);
  }
  private restyle(change: Partial<ShapeStyle>, list: Int32Array | Float32Array | undefined, value: number | boolean): void {
    this.changeStyle(change);
    if (typeof value === 'number') list?.fill(value);
    this.styleOfMesh = '';
    for (const child of this.children)
      child.restyle(
        change,
        change.strokeWeight !== undefined
          ? child.outline?.weight
          : change.fillColor !== undefined
            ? child.outline?.fill
            : child.outline?.stroke,
        value,
      );
  }
  setTexture(image: PImage): void {
    this.image = image;
    this.styleOfMesh = '';
  }
  setVisible(isVisible: boolean): void {
    this.isVisible = isVisible;
  }

  /** Drawn with the colours set on the canvas instead of its own. */
  disableStyle(): void {
    this.usesOwnStyle = false;
    for (const child of this.children) child.disableStyle();
  }
  enableStyle(): void {
    this.usesOwnStyle = true;
    for (const child of this.children) child.enableStyle();
  }

  // ── Moving the shape itself ──
  private moving(): PMatrix3D {
    return (this.moved ??= new PMatrix3D());
  }
  translate(x: number, y: number, z = 0): void {
    this.moving().translate(x, y, z);
  }
  rotate(angle: number, x = 0, y = 0, z = 1): void {
    this.moving().rotate(angle, x, y, z);
  }
  rotateX(angle: number): void {
    this.moving().rotateX(angle);
  }
  rotateY(angle: number): void {
    this.moving().rotateY(angle);
  }
  rotateZ(angle: number): void {
    this.moving().rotateZ(angle);
  }
  scale(x: number, y = x, z = x): void {
    this.moving().scale(x, y, z);
  }
  resetMatrix(): void {
    this.moved = null;
  }

  /** Hands every visible part to `draw`, with its own movement. */
  eachPart(current: ShapeStyle, draw: (mesh: Mesh, moved: PMatrix3D | null) => void, above: PMatrix3D | null = null): void {
    if (!this.isVisible) return;
    let place = above;
    if (this.moved) {
      place = above ? above.get() : new PMatrix3D();
      place.apply(this.moved);
    }
    const mesh = this.outline && this.outline.count > 0 ? this.meshFor(current) : null;
    if (mesh) draw(mesh, place);
    for (const child of this.children) child.eachPart(current, draw, place);
  }

  private meshFor(current: ShapeStyle): Mesh {
    const style = this.usesOwnStyle ? this.style : current;
    const key = this.usesOwnStyle
      ? 'own'
      : [
          style.hasFill,
          style.hasStroke,
          style.fillColor,
          style.strokeColor,
          style.strokeWeight,
          style.ambientColor,
          style.specularColor,
          style.emissiveColor,
          style.shininess,
        ].join();
    if (this.mesh && this.styleOfMesh === key) return this.mesh;
    const outline = this.outline!;
    if (!this.usesOwnStyle) {
      outline.fill.fill(style.fillColor);
      outline.stroke.fill(style.strokeColor);
      outline.weight.fill(style.strokeWeight);
      outline.ambient.fill(style.ambientColor);
      outline.specular.fill(style.specularColor);
      outline.emissive.fill(style.emissiveColor);
      outline.shine.fill(style.shininess);
    }
    const mesh = (this.mesh ??= {
      fills: new Fills(),
      lines: new Lines(),
      dots: new Dots(),
      attributes: this.attributes,
      texture: null,
      version: 0,
    });
    mesh.fills.clear();
    mesh.lines.clear();
    mesh.dots.clear();
    mesh.texture = this.image;
    mesh.version++;
    outline.build(mesh, null, style.hasFill || this.image !== null, style.hasStroke, this.isClosed, ROUND);
    this.styleOfMesh = key;
    return mesh;
  }
}
const KEPT_ELLIPSE_CORNERS = 72;
const KEPT_SPHERE_DETAIL = 30;

// The parts of the OBJ format our models use: corners, normals, texture places, faces.
export function readObj(text: string, style: ShapeStyle): PShape {
  const points: number[][] = [],
    normals: number[][] = [],
    places: number[][] = [];
  const triangles = new Outline();
  const TRIANGLES = 9;
  triangles.begin(TRIANGLES);
  for (const line of text.split('\n')) {
    const [word, ...rest] = line.trim().split(/\s+/);
    if (word === 'v') points.push(rest.map(Number));
    else if (word === 'vn') normals.push(rest.map(Number));
    else if (word === 'vt') places.push(rest.map(Number));
    else if (word === 'f') {
      const corners = rest.map((corner) => corner.split('/').map((index) => parseInt(index, 10)));
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const [point, place, normal] of [corners[0], corners[i], corners[i + 1]]) {
          const at = <T>(list: T[], index: number) => list[index > 0 ? index - 1 : list.length + index];
          if (normal) triangles.normal(...(at(normals, normal) as [number, number, number]));
          const [u, v] = place ? at(places, place) : [0, 0];
          const [x, y, z] = at(points, point);
          triangles.add(x, y, z, u, v, style);
        }
      }
    }
  }
  const shape = new PShape(POLYGON, { ...style, hasStroke: false, hasFill: true });
  (shape as any).outline = triangles.copy();
  return shape;
}
