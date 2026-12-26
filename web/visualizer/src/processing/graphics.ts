// The canvas scenes draw on: Processing's PGraphics, written for the web.
//
// It keeps the drawing state (colours, matrices, modes), turns shapes into
// triangles and lists what has to be drawn. A renderer (renderer.ts, three.js)
// then draws the list. Without a renderer everything still runs, which is how
// the parity tests compare scenes with the desktop in plain Node.
//
// Like Processing it collects shapes until something forces them out ("flush"):
// fills are drawn first, then lines, then dots. Scenes were tuned with that order.
import {
  BASELINE,
  BLEND,
  BOTTOM,
  CENTER,
  CHORD,
  CLAMP,
  CLOSE,
  CORNER,
  CORNERS,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  DISABLE_STROKE_PERSPECTIVE,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  ENABLE_STROKE_PERSPECTIVE,
  GROUP,
  IMAGE,
  LEFT,
  LINES,
  MITER,
  NORMAL,
  OPEN,
  P2D,
  PIE,
  POINTS,
  POLYGON,
  QUADS,
  RADIUS,
  RIGHT,
  ROUND,
  TOP,
  TRIANGLES,
  TWO_PI,
} from './constants';
import { assets } from './assets';
import { ColorMode } from './color';
import { PFont } from './font';
import { Dots, Fills, Lines, Outline } from './geometry';
import { PImage } from './image';
import { PMatrix3D } from './matrix';
import { PShader, type Uniform } from './shader';
import { PShape, readObj, type Mesh, type ShapeStyle } from './shape';
import { addBox, addEllipse, addPie, addRect, addSphere } from './solids';

const CAMERA_ANGLE = Math.PI / 3;
const NEAR_SHARE = 0.1;
const FAR_TIMES = 10;
const FLUSH_CORNERS = 32768;
const FEWEST_ELLIPSE_CORNERS = 20;
const MOST_ELLIPSE_CORNERS = 200;
const ELLIPSE_PIXELS_PER_CORNER = 10;
const ANGLE_STEPS = 720;
const FIRST_SPHERE_DETAIL = 30;
const FIRST_CURVE_DETAIL = 20;
const FIRST_SMOOTHING = 2;
const LINE_SPACING = 1.275;
const MOST_LIGHTS = 8;

export interface Light {
  /** x, y, z in the viewer's space; w is 0 for light from far away. */
  position: [number, number, number, number];
  direction: [number, number, number];
  ambient: [number, number, number];
  diffuse: [number, number, number];
  specular: [number, number, number];
  falloff: [number, number, number];
  spot: [number, number];
}

/** One step for the renderer. */
export interface DrawStep {
  kind: 'fill' | 'line' | 'dot' | 'clear' | 'clearDepth' | 'filter';
  first: number;
  count: number;
  mesh: Mesh | null;
  modelview: PMatrix3D | null;
  projection: PMatrix3D;
  texture: PImage | null;
  repeats: boolean;
  shader: PShader | null;
  uniforms: Map<string, Uniform> | null;
  lights: Light[] | null;
  blend: number;
  testsDepth: boolean;
  writesDepth: boolean;
  thickensNearby: boolean;
  clip: [number, number, number, number] | null;
  color: number;
  state: number;
}

export interface Renderer {
  /** Draws and empties `canvas.steps`. */
  run(canvas: PGraphics): void;
  readPixels(canvas: PGraphics, into: Int32Array): void;
  release(canvas: PGraphics): void;
  /** Letters as pictures: null when there is nothing to paint with. */
  letter(font: PFont, letter: string, pixels: number): Letter | null;
}
export interface Letter {
  page: PImage;
  /** Where on the page, 0..1. */
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  /** Where on the canvas, from the pen position, at size 1. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Style extends ShapeStyle {
  strokeJoin: number;
  hasTint: boolean;
  tintColor: number;
  hasOwnAmbient: boolean;
  imageMode: number;
  rectMode: number;
  ellipseMode: number;
  shapeMode: number;
  blend: number;
  colorMode: ColorMode;
  font: PFont;
  textSize: number;
  textLeading: number;
  textAlignX: number;
  textAlignY: number;
}
const firstStyle = (): Style => ({
  hasFill: true,
  fillColor: -1,
  hasStroke: true,
  strokeColor: 0xff000000 | 0,
  strokeWeight: 1,
  strokeCap: ROUND,
  strokeJoin: MITER,
  hasTint: false,
  tintColor: -1,
  ambientColor: -1,
  hasOwnAmbient: false,
  specularColor: 0xff7d7d7d | 0,
  emissiveColor: 0xff000000 | 0,
  shininess: 1,
  imageMode: CORNER,
  rectMode: CORNER,
  ellipseMode: CENTER,
  shapeMode: CORNER,
  blend: BLEND,
  colorMode: new ColorMode(),
  font: new PFont('SansSerif', 12),
  textSize: 12,
  textLeading: 0,
  textAlignX: LEFT,
  textAlignY: BASELINE,
});

type Matrix16 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

const waiting = new Set<PGraphics>();

export class PGraphics extends PImage {
  /** Set once by the app; null in tests. */
  static renderer: Renderer | null = null;

  readonly is2D: boolean;
  samples = FIRST_SMOOTHING;
  steps: DrawStep[] = [];
  fills = new Fills();
  lines = new Lines();
  dots = new Dots();

  modelview = new PMatrix3D();
  projection = new PMatrix3D();
  private camera3D = new PMatrix3D();
  /** From the viewer's space back to the scene's. */
  get cameraInv(): PMatrix3D {
    const back = this.camera3D.get();
    back.invert();
    return back;
  }
  private matrices: PMatrix3D[] = [];
  private style = firstStyle();
  private styles: Style[] = [];
  private outline = new Outline();
  private picture: PImage | null = null;
  private textureNormal = false;
  private repeats = false;
  private polyShader: PShader | null = null;
  private lineShader: PShader | null = null;
  private lightList: Light[] | null = null;
  private falloff: [number, number, number] = [1, 0, 0];
  private specularLight: [number, number, number] = [0, 0, 0];
  private testsDepth = true;
  private writesDepth = true;
  private thickensNearby = false;
  private clipped: [number, number, number, number] | null = null;
  private sphereAround = FIRST_SPHERE_DETAIL;
  private sphereDown = FIRST_SPHERE_DETAIL;
  private bezierSteps = FIRST_CURVE_DETAIL;
  private curveSteps = FIRST_CURVE_DETAIL;
  private tightness = 0;
  private curvePoints: [number, number, number][] = [];
  // What was already turned into steps, and which texture each run of fills uses.
  private flushedFills = 0;
  private flushedLines = 0;
  private flushedDots = 0;
  private runs: { texture: PImage | null; repeats: boolean; first: number }[] = [];
  private state = 0;
  /** Canvases whose picture the listed steps will read. */
  private uses = new Set<PImage>();
  isDrawing = false;

  constructor(width: number, height: number, kind = 'processing.opengl.PGraphics3D') {
    super(width, height);
    this.is2D = kind === P2D;
    this.testsDepth = !this.is2D;
    this.resetView();
  }

  // ── A frame ──
  beginDraw(): void {
    this.isDrawing = true;
    this.matrices.length = 0;
    this.styles.length = 0;
    this.resetView();
    this.lightList = null;
    this.falloff = [1, 0, 0];
    this.specularLight = [0, 0, 0];
    this.outline.begin(POLYGON);
    this.state++;
    this.addStep('clearDepth', 0, 0, null);
  }
  /** What is already drawn no longer hides anything. */
  clearDepth(): void {
    this.flush();
    this.addStep('clearDepth', 0, 0, null);
    this.blendMode(BLEND); // Processing's endPGL() does this too
  }
  endDraw(): void {
    this.flush();
    this.run();
    this.isDrawing = false;
  }
  private resetView(): void {
    const away = this.height / 2 / Math.tan(CAMERA_ANGLE / 2);
    this.perspective(CAMERA_ANGLE, this.width / this.height, away * NEAR_SHARE, away * FAR_TIMES);
    this.camera(this.width / 2, this.height / 2, away, this.width / 2, this.height / 2, 0, 0, 1, 0);
  }

  /** Sends waiting shapes on their way: fills, then lines, then dots. */
  flush(): void {
    if (this.fills.indexCount > this.flushedFills) {
      for (let i = 0; i < this.runs.length; i++) {
        const { texture, repeats, first } = this.runs[i];
        const end = i + 1 < this.runs.length ? this.runs[i + 1].first : this.fills.indexCount;
        if (end > first) this.addStep('fill', first, end - first, texture, repeats);
      }
      this.flushedFills = this.fills.indexCount;
    }
    this.runs.length = 0;
    if (this.lines.indexCount > this.flushedLines) {
      this.addStep('line', this.flushedLines, this.lines.indexCount - this.flushedLines, null);
      this.flushedLines = this.lines.indexCount;
    }
    if (this.dots.indexCount > this.flushedDots) {
      this.addStep('dot', this.flushedDots, this.dots.indexCount - this.flushedDots, null);
      this.flushedDots = this.dots.indexCount;
    }
  }
  /** Draws everything listed so far. */
  run(): void {
    this.flush();
    // Whoever still has to draw this canvas's old picture goes first.
    for (const other of waiting) if (other !== this && other.uses.has(this)) other.run();
    PGraphics.renderer?.run(this);
    waiting.delete(this);
    this.uses.clear();
    this.steps.length = 0;
    this.fills.clear();
    this.lines.clear();
    this.dots.clear();
    this.flushedFills = this.flushedLines = this.flushedDots = 0;
    this.list = null;
  }

  private addStep(kind: DrawStep['kind'], first: number, count: number, texture: PImage | null, repeats = false): void {
    const last = this.steps[this.steps.length - 1];
    if (
      last &&
      last.kind === kind &&
      last.state === this.state &&
      last.texture === texture &&
      last.repeats === repeats &&
      !last.mesh &&
      last.first + last.count === first
    ) {
      last.count += count;
      return;
    }
    this.steps.push(this.step(kind, first, count, texture, repeats));
  }
  private step(kind: DrawStep['kind'], first: number, count: number, texture: PImage | null, repeats: boolean): DrawStep {
    const shader = kind === 'fill' ? this.polyShader : kind === 'line' ? this.lineShader : null;
    if (shader) for (const { value } of shader.uniforms.values()) if (value instanceof PImage) this.noteUse(value);
    return {
      kind,
      first,
      count,
      texture,
      repeats,
      shader,
      uniforms: shader ? new Map(shader.uniforms) : null,
      mesh: null,
      modelview: null,
      projection: this.projection,
      lights: this.lightList,
      blend: this.style.blend,
      testsDepth: this.testsDepth,
      writesDepth: this.writesDepth,
      thickensNearby: this.thickensNearby,
      clip: this.clipped,
      color: 0,
      state: this.state,
    };
  }

  private paint(color: number): void {
    // Nothing drawn before a full wipe can be seen, but a depth wipe must stay.
    this.flush();
    const step = this.step('clear', 0, 0, null, false);
    step.color = color;
    this.steps.push(step);
  }
  background(...given: any[]): void {
    if (given[0] instanceof PImage) {
      this.paint(0xff000000);
      this.pushAll();
      this.resetView();
      this.blendMode(BLEND);
      this.noTint();
      this.style.imageMode = CORNER;
      this.image(given[0], 0, 0, this.width, this.height);
      this.popAll();
      return;
    }
    const [a, b, c, d] = given;
    this.paint(this.style.colorMode.read(a, b, c, d));
  }
  clear(): void {
    this.paint(0);
  }

  // ── Colours ──
  colorMode(mode: number, x?: number, y?: number, z?: number, a?: number): void {
    this.style.colorMode.set(mode, x, y, z, a);
  }
  color(a: number, b?: number, c?: number, d?: number): number {
    return this.style.colorMode.read(a, b, c, d);
  }
  red(color: number): number {
    return this.style.colorMode.red(color);
  }
  green(color: number): number {
    return this.style.colorMode.green(color);
  }
  blue(color: number): number {
    return this.style.colorMode.blue(color);
  }
  alpha(color: number): number {
    return this.style.colorMode.alpha(color);
  }
  hue(color: number): number {
    return this.style.colorMode.hue(color);
  }
  saturation(color: number): number {
    return this.style.colorMode.saturation(color);
  }
  brightness(color: number): number {
    return this.style.colorMode.brightness(color);
  }
  lerpColor(from: number, to: number, part: number): number {
    return this.style.colorMode.lerp(from, to, part);
  }

  fill(a: number, b?: number, c?: number, d?: number): void {
    this.style.hasFill = true;
    this.style.fillColor = this.style.colorMode.read(a, b, c, d);
    if (!this.style.hasOwnAmbient) this.style.ambientColor = this.style.fillColor;
  }
  noFill(): void {
    this.style.hasFill = false;
  }
  stroke(a: number, b?: number, c?: number, d?: number): void {
    this.style.hasStroke = true;
    this.style.strokeColor = this.style.colorMode.read(a, b, c, d);
  }
  noStroke(): void {
    this.style.hasStroke = false;
  }
  strokeWeight(weight: number): void {
    this.style.strokeWeight = weight;
  }
  strokeCap(cap: number): void {
    this.style.strokeCap = cap;
  }
  strokeJoin(join: number): void {
    this.style.strokeJoin = join;
  }
  tint(a: number, b?: number, c?: number, d?: number): void {
    this.style.hasTint = true;
    this.style.tintColor = this.style.colorMode.read(a, b, c, d);
  }
  noTint(): void {
    this.style.hasTint = false;
  }
  ambient(a: number, b?: number, c?: number): void {
    this.style.hasOwnAmbient = true;
    this.style.ambientColor = this.style.colorMode.read(a, b, c);
  }
  specular(a: number, b?: number, c?: number): void {
    this.style.specularColor = this.style.colorMode.read(a, b, c);
  }
  emissive(a: number, b?: number, c?: number): void {
    this.style.emissiveColor = this.style.colorMode.read(a, b, c);
  }
  shininess(amount: number): void {
    this.style.shininess = amount;
  }

  // ── Modes ──
  rectMode(mode: number): void {
    this.style.rectMode = mode;
  }
  ellipseMode(mode: number): void {
    this.style.ellipseMode = mode;
  }
  imageMode(mode: number): void {
    this.style.imageMode = mode;
  }
  shapeMode(mode: number): void {
    this.style.shapeMode = mode;
  }
  blendMode(mode: number): void {
    if (mode === this.style.blend) return;
    this.flush();
    this.style.blend = mode;
    this.state++;
  }
  hint(which: number): void {
    this.flush();
    this.state++;
    switch (which) {
      case DISABLE_DEPTH_TEST:
        this.testsDepth = false;
        break;
      case ENABLE_DEPTH_TEST:
        this.testsDepth = true;
        break;
      case DISABLE_DEPTH_MASK:
        this.writesDepth = false;
        break;
      case ENABLE_DEPTH_MASK:
        this.writesDepth = true;
        break;
      case ENABLE_STROKE_PERSPECTIVE:
        this.thickensNearby = true;
        break;
      case DISABLE_STROKE_PERSPECTIVE:
        this.thickensNearby = false;
        break;
    }
  }
  smooth(samples = FIRST_SMOOTHING): void {
    this.samples = samples;
  }
  noSmooth(): void {
    this.samples = 0;
  }
  clip(x: number, y: number, width: number, height: number): void {
    this.flush();
    this.state++;
    if (this.style.imageMode === CENTER) ((x -= width / 2), (y -= height / 2));
    this.clipped = [x, y, width, height];
  }
  noClip(): void {
    this.flush();
    this.state++;
    this.clipped = null;
  }

  pushStyle(): void {
    this.styles.push({ ...this.style, colorMode: this.style.colorMode.copy() });
  }
  popStyle(): void {
    const back = this.styles.pop();
    if (!back) return;
    this.blendMode(back.blend);
    this.style = back;
  }
  pushMatrix(): void {
    this.matrices.push(this.modelview.get());
  }
  popMatrix(): void {
    const back = this.matrices.pop();
    if (back) this.modelview = back;
  }
  push(): void {
    this.pushStyle();
    this.pushMatrix();
  }
  pop(): void {
    this.popStyle();
    this.popMatrix();
  }
  private pushAll(): void {
    this.pushStyle();
    this.pushMatrix();
    this.kept.push([this.projection, this.camera3D.get()]);
  }
  private popAll(): void {
    this.popMatrix();
    this.popStyle();
    const [projection, camera] = this.kept.pop()!;
    this.setProjection(projection);
    this.camera3D = camera;
  }
  private kept: [PMatrix3D, PMatrix3D][] = [];

  // ── Matrices ──
  translate(x: number, y: number, z = 0): void {
    this.modelview.translate(x, y, z);
  }
  scale(x: number, y = x, z?: number): void {
    this.modelview.scale(x, y, z ?? (arguments.length === 1 ? x : 1));
  }
  rotate(angle: number, x = 0, y = 0, z = 1): void {
    x === 0 && y === 0 && z === 1 ? this.modelview.rotateZ(angle) : this.modelview.rotate(angle, x, y, z);
  }
  rotateX(angle: number): void {
    this.modelview.rotateX(angle);
  }
  rotateY(angle: number): void {
    this.modelview.rotateY(angle);
  }
  rotateZ(angle: number): void {
    this.modelview.rotateZ(angle);
  }
  shearX(angle: number): void {
    this.modelview.shearX(angle);
  }
  shearY(angle: number): void {
    this.modelview.shearY(angle);
  }
  resetMatrix(): void {
    this.modelview.reset();
  }
  applyMatrix(first: PMatrix3D | number, ...rest: number[]): void {
    if (first instanceof PMatrix3D) this.modelview.apply(first);
    else if (rest.length === 5)
      this.modelview.apply(new PMatrix3D(first, rest[0], 0, rest[1], rest[2], rest[3], 0, rest[4], 0, 0, 1, 0, 0, 0, 0, 1));
    else this.modelview.apply(new PMatrix3D(...([first, ...rest] as Matrix16)));
  }
  getMatrix(into?: PMatrix3D): PMatrix3D {
    if (!into) return this.modelview.get();
    into.set(this.modelview);
    return into;
  }
  setMatrix(matrix: PMatrix3D): void {
    this.modelview.set(matrix);
  }

  camera(
    eyeX: number,
    eyeY: number,
    eyeZ: number,
    centerX: number,
    centerY: number,
    centerZ: number,
    upX: number,
    upY: number,
    upZ: number,
  ): void;
  camera(): void;
  camera(...given: number[]): void {
    if (given.length === 0) {
      const away = this.height / 2 / Math.tan(CAMERA_ANGLE / 2);
      return this.camera(this.width / 2, this.height / 2, away, this.width / 2, this.height / 2, 0, 0, 1, 0);
    }
    const [eyeX, eyeY, eyeZ, centerX, centerY, centerZ, upX, upY, upZ] = given;
    let zx = eyeX - centerX,
      zy = eyeY - centerY,
      zz = eyeZ - centerZ;
    const far = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
    zx /= far;
    zy /= far;
    zz /= far;
    let xx = upY * zz - upZ * zy,
      xy = upZ * zx - upX * zz,
      xz = upX * zy - upY * zx;
    let yx = zy * xz - zz * xy,
      yy = zz * xx - zx * xz,
      yz = zx * xy - zy * xx;
    const wide = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= wide;
    xy /= wide;
    xz /= wide;
    const tall = Math.sqrt(yx * yx + yy * yy + yz * yz) || 1;
    yx /= tall;
    yy /= tall;
    yz /= tall;
    this.camera3D.set(xx, xy, xz, 0, yx, yy, yz, 0, zx, zy, zz, 0, 0, 0, 0, 1);
    this.camera3D.translate(-eyeX, -eyeY, -eyeZ);
    this.modelview.set(this.camera3D);
  }
  perspective(angle?: number, aspect?: number, near?: number, far?: number): void {
    const away = this.height / 2 / Math.tan(CAMERA_ANGLE / 2);
    angle ??= CAMERA_ANGLE;
    aspect ??= this.width / this.height;
    near ??= away * NEAR_SHARE;
    far ??= away * FAR_TIMES;
    const top = near * Math.tan(angle / 2);
    this.frustum(-top * aspect, top * aspect, -top, top, near, far);
  }
  frustum(left: number, right: number, bottom: number, top: number, near: number, far: number): void {
    const twice = 2 * near,
      wide = right - left,
      high = top - bottom,
      deep = far - near;
    this.setProjection(
      new PMatrix3D(
        twice / wide,
        0,
        (right + left) / wide,
        0,
        0,
        -twice / high,
        (top + bottom) / high,
        0,
        0,
        0,
        -(far + near) / deep,
        -(twice * far) / deep,
        0,
        0,
        -1,
        0,
      ),
    );
  }
  ortho(
    left = -this.width / 2,
    right = this.width / 2,
    bottom = -this.height / 2,
    top = this.height / 2,
    near = 0,
    far = (this.height / 2 / Math.tan(CAMERA_ANGLE / 2)) * FAR_TIMES,
  ): void {
    this.setProjection(
      new PMatrix3D(
        2 / (right - left),
        0,
        0,
        -(right + left) / (right - left),
        0,
        -2 / (top - bottom),
        0,
        -(top + bottom) / (top - bottom),
        0,
        0,
        -2 / (far - near),
        -(far + near) / (far - near),
        0,
        0,
        0,
        1,
      ),
    );
  }
  // Replaced, never changed in place: steps already listed keep the old one.
  private setProjection(matrix: PMatrix3D): void {
    this.flush();
    this.state++;
    this.projection = matrix;
  }
  screenX(x: number, y: number, z = 0): number {
    return this.onScreen(x, y, z)[0];
  }
  screenY(x: number, y: number, z = 0): number {
    return this.onScreen(x, y, z)[1];
  }
  screenZ(x: number, y: number, z = 0): number {
    return this.onScreen(x, y, z)[2];
  }
  private onScreen(x: number, y: number, z: number): [number, number, number] {
    const m = this.modelview,
      p = this.projection;
    const ex = m.multX(x, y, z),
      ey = m.multY(x, y, z),
      ez = m.multZ(x, y, z),
      ew = m.multW(x, y, z);
    const w = p.multW(ex, ey, ez, ew) || 1;
    return [
      (this.width * (1 + p.multX(ex, ey, ez, ew) / w)) / 2,
      this.height - (this.height * (1 + p.multY(ex, ey, ez, ew) / w)) / 2,
      (1 + p.multZ(ex, ey, ez, ew) / w) / 2,
    ];
  }
  private inWorld(x: number, y: number, z: number): [number, number, number] {
    const back = this.camera3D.get();
    back.invert();
    back.apply(this.modelview);
    return [back.multX(x, y, z), back.multY(x, y, z), back.multZ(x, y, z)];
  }
  modelX(x: number, y: number, z: number): number {
    return this.inWorld(x, y, z)[0];
  }
  modelY(x: number, y: number, z: number): number {
    return this.inWorld(x, y, z)[1];
  }
  modelZ(x: number, y: number, z: number): number {
    return this.inWorld(x, y, z)[2];
  }

  // ── Free shapes ──
  beginShape(kind: number = POLYGON): void {
    this.outline.begin(kind);
    this.curvePoints.length = 0;
    this.picture = null;
  }
  endShape(mode: number = OPEN): void {
    this.build(mode === CLOSE);
  }
  beginContour(): void {
    this.outline.contourStarts.push(this.outline.count);
  }
  endContour(): void {}
  normal(x: number, y: number, z: number): void {
    this.outline.normal(x, y, z);
  }
  texture(image: PImage): void {
    this.picture = image;
  }
  noTexture(): void {
    this.picture = null;
  }
  textureMode(mode: number): void {
    this.textureNormal = mode === NORMAL;
  }
  textureWrap(mode: number): void {
    if (this.repeats === (mode !== CLAMP)) return;
    this.flush();
    this.repeats = mode !== CLAMP;
  }
  vertex(x: number, y: number): void;
  vertex(x: number, y: number, z: number): void;
  vertex(x: number, y: number, u: number, v: number): void;
  vertex(x: number, y: number, z: number, u: number, v: number): void;
  vertex(x: number, y: number, a?: number, b?: number, c?: number): void {
    if (c !== undefined) this.corner(x, y, a!, b!, c);
    else if (b !== undefined) this.corner(x, y, 0, a!, b);
    else this.corner(x, y, a ?? 0, 0, 0);
  }
  private corner(x: number, y: number, z: number, u: number, v: number): void {
    if (!this.picture) return this.outline.add(x, y, z, u, v, this.style);
    if (!this.textureNormal) ((u /= this.picture.width), (v /= this.picture.height));
    const { fillColor } = this.style;
    this.style.fillColor = this.style.hasTint ? this.style.tintColor : -1;
    this.outline.add(x, y, z, u, v, this.style);
    this.style.fillColor = fillColor;
  }
  bezierVertex(x2: number, y2: number, x3: number, y3: number, x4: number, y4: number): void;
  bezierVertex(x2: number, y2: number, z2: number, x3: number, y3: number, z3: number, x4: number, y4: number, z4: number): void;
  bezierVertex(...given: number[]): void {
    const [x2, y2, z2, x3, y3, z3, x4, y4, z4] =
      given.length === 9 ? given : [given[0], given[1], 0, given[2], given[3], 0, given[4], given[5], 0];
    const at = this.outline.count - 1;
    const x1 = this.outline.x[at],
      y1 = this.outline.y[at],
      z1 = this.outline.z[at];
    for (let step = 1; step <= this.bezierSteps; step++) {
      const t = step / this.bezierSteps;
      this.corner(this.bezierPoint(x1, x2, x3, x4, t), this.bezierPoint(y1, y2, y3, y4, t), this.bezierPoint(z1, z2, z3, z4, t), 0, 0);
    }
  }
  quadraticVertex(cx: number, cy: number, x: number, y: number): void {
    const at = this.outline.count - 1;
    const x1 = this.outline.x[at],
      y1 = this.outline.y[at],
      z1 = this.outline.z[at];
    this.bezierVertex(x1 + ((cx - x1) * 2) / 3, y1 + ((cy - y1) * 2) / 3, z1, x + ((cx - x) * 2) / 3, y + ((cy - y) * 2) / 3, z1, x, y, z1);
  }
  curveVertex(x: number, y: number, z = 0): void {
    const points = this.curvePoints;
    points.push([x, y, z]);
    if (points.length < 4) return;
    const [a, b, c, d] = points.slice(-4);
    if (points.length === 4) this.corner(b[0], b[1], b[2], 0, 0);
    for (let step = 1; step <= this.curveSteps; step++) {
      const t = step / this.curveSteps;
      this.corner(
        this.curvePoint(a[0], b[0], c[0], d[0], t),
        this.curvePoint(a[1], b[1], c[1], d[1], t),
        this.curvePoint(a[2], b[2], c[2], d[2], t),
        0,
        0,
      );
    }
  }
  get bezierDetailNow(): number {
    return this.bezierSteps;
  }
  bezierDetail(steps: number): void {
    this.bezierSteps = steps;
  }
  curveDetail(steps: number): void {
    this.curveSteps = steps;
  }
  curveTightness(amount: number): void {
    this.tightness = amount;
  }
  bezierPoint(a: number, b: number, c: number, d: number, t: number): number {
    const left = 1 - t;
    return a * left * left * left + 3 * b * t * left * left + 3 * c * t * t * left + d * t * t * t;
  }
  bezierTangent(a: number, b: number, c: number, d: number, t: number): number {
    return 3 * t * t * (-a + 3 * b - 3 * c + d) + 6 * t * (a - 2 * b + c) + 3 * (-a + b);
  }
  curvePoint(a: number, b: number, c: number, d: number, t: number): number {
    const s = (1 - this.tightness) / 2;
    const near = s * (c - a),
      far = s * (d - b);
    const t2 = t * t,
      t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * near + (-2 * t3 + 3 * t2) * c + (t3 - t2) * far;
  }

  private build(isClosed: boolean): void {
    const { style, outline, picture } = this;
    const hasFill = style.hasFill || picture !== null;
    if (hasFill) this.noteTexture(picture);
    outline.build(this, this.modelview, hasFill, style.hasStroke, isClosed, style.strokeCap);
    if (this.is2D || this.fills.count > FLUSH_CORNERS || this.lines.count > FLUSH_CORNERS || this.dots.count > FLUSH_CORNERS) this.flush();
  }
  private noteTexture(texture: PImage | null): void {
    const last = this.runs[this.runs.length - 1];
    if (!last || last.texture !== texture || last.repeats !== this.repeats)
      this.runs.push({ texture, repeats: this.repeats, first: this.fills.indexCount });
    this.noteUse(texture);
  }

  private noteUse(image: PImage | null): void {
    if (!(image instanceof PGraphics) || image === this) return;
    if (image.steps.length > 0 || image.isDrawing) image.run();
    this.uses.add(image);
    waiting.add(this);
  }

  // ── Ready-made shapes ──
  point(x: number, y: number, z = 0): void {
    this.beginShape(POINTS);
    this.corner(x, y, z, 0, 0);
    this.build(false);
  }
  line(x1: number, y1: number, x2: number, y2: number): void;
  line(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): void;
  line(a: number, b: number, c: number, d: number, e?: number, f?: number): void {
    this.beginShape(LINES);
    if (f === undefined) (this.corner(a, b, 0, 0, 0), this.corner(c, d, 0, 0, 0));
    else (this.corner(a, b, c, 0, 0), this.corner(d, e!, f, 0, 0));
    this.build(false);
  }
  triangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    this.beginShape(TRIANGLES);
    this.corner(x1, y1, 0, 0, 0);
    this.corner(x2, y2, 0, 0, 0);
    this.corner(x3, y3, 0, 0, 0);
    this.build(false);
  }
  quad(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number): void {
    this.beginShape(QUADS);
    this.corner(x1, y1, 0, 0, 0);
    this.corner(x2, y2, 0, 0, 0);
    this.corner(x3, y3, 0, 0, 0);
    this.corner(x4, y4, 0, 0, 0);
    this.build(false);
  }
  // x, y, width, height of the corner-based rectangle the given mode means.
  private boxOf(mode: number, a: number, b: number, c: number, d: number): [number, number, number, number] {
    if (mode === CORNERS) return [Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)];
    if (mode === RADIUS) return [a - Math.abs(c), b - Math.abs(d), Math.abs(c) * 2, Math.abs(d) * 2];
    if (mode === CENTER) return [a - Math.abs(c) / 2, b - Math.abs(d) / 2, Math.abs(c), Math.abs(d)];
    return [c < 0 ? a + c : a, d < 0 ? b + d : b, Math.abs(c), Math.abs(d)];
  }
  rect(a: number, b: number, c: number, d: number, ...rounding: number[]): void {
    this.picture = null;
    addRect(this.outline, this.style, ...this.boxOf(this.style.rectMode, a, b, c, d), ...rounding);
    this.build(true);
  }
  square(x: number, y: number, size: number): void {
    this.rect(x, y, size, size);
  }
  ellipse(a: number, b: number, c: number, d: number): void {
    this.picture = null;
    const box = this.boxOf(this.style.ellipseMode, a, b, c, d);
    addEllipse(this.outline, this.style, ...box, this.cornersFor(...box));
    this.build(true);
  }
  circle(x: number, y: number, size: number): void {
    this.ellipse(x, y, size, size);
  }
  private cornersFor(x: number, y: number, width: number, height: number): number {
    const [x1, y1] = this.onScreen(x, y, 0);
    const [x2, y2] = this.onScreen(x + width, y + height, 0);
    const size = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    const wanted = Math.trunc((TWO_PI * size) / ELLIPSE_PIXELS_PER_CORNER);
    return Math.min(MOST_ELLIPSE_CORNERS, Math.max(FEWEST_ELLIPSE_CORNERS, wanted || 0));
  }
  arc(a: number, b: number, c: number, d: number, start: number, stop: number, mode = 0): void {
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) return;
    while (start < 0) ((start += TWO_PI), (stop += TWO_PI));
    if (stop - start > TWO_PI) stop = start + TWO_PI;
    const step = TWO_PI / ANGLE_STEPS;
    start = Math.trunc(start / step + 0.5) * step;
    stop = Math.trunc(stop / step + 0.5) * step;
    const box = this.boxOf(this.style.ellipseMode, a, b, c, d);
    const corners = this.cornersFor(...box);
    const { hasStroke } = this.style;
    const isPie = mode === 0 || mode === PIE;
    this.picture = null;
    if (this.style.hasFill) {
      addPie(this.outline, this.style, ...box, start, stop, corners, isPie);
      this.style.hasStroke = false;
      this.build(false);
      this.style.hasStroke = hasStroke;
    }
    if (!hasStroke) return;
    const { hasFill } = this.style;
    addPie(this.outline, this.style, ...box, start, stop, corners, mode === PIE);
    this.outline.kind = POLYGON;
    this.style.hasFill = false;
    this.build(mode === PIE || mode === CHORD);
    this.style.hasFill = hasFill;
  }
  bezier(...given: number[]): void {
    const [x1, y1, z1, x2, y2, z2, x3, y3, z3, x4, y4, z4] =
      given.length === 12 ? given : [given[0], given[1], 0, given[2], given[3], 0, given[4], given[5], 0, given[6], given[7], 0];
    this.beginShape();
    this.corner(x1, y1, z1, 0, 0);
    this.bezierVertex(x2, y2, z2, x3, y3, z3, x4, y4, z4);
    this.build(false);
  }
  curve(...given: number[]): void {
    const size = given.length / 4;
    this.beginShape();
    for (let i = 0; i < 4; i++) this.curveVertex(given[i * size], given[i * size + 1], size === 3 ? given[i * size + 2] : 0);
    this.build(false);
  }
  box(width: number, height = width, depth = width): void {
    this.picture = null;
    addBox(this.outline, this.style, width, height, depth);
    this.build(true);
  }
  sphereDetail(around: number, down = around): void {
    this.sphereAround = Math.max(3, around);
    this.sphereDown = Math.max(2, down);
  }
  sphere(radius: number): void {
    this.picture = null;
    addSphere(this.outline, this.style, radius, this.sphereAround, this.sphereDown);
    this.build(true);
  }

  // ── Pictures ──
  image(image: PImage, a: number, b: number, c?: number, d?: number, u1 = 0, v1 = 0, u2 = image.width, v2 = image.height): void {
    if (!image || image.width <= 0 || image.height <= 0) return;
    let x1 = a,
      y1 = b,
      x2: number,
      y2: number;
    c ??= image.width;
    d ??= image.height;
    if (this.style.imageMode === CORNERS) ((x2 = c), (y2 = d));
    else if (this.style.imageMode === CENTER)
      ((x1 = a - Math.abs(c) / 2), (y1 = b - Math.abs(d) / 2), (x2 = x1 + Math.abs(c)), (y2 = y1 + Math.abs(d)));
    else {
      if (c < 0) ((x1 += c), (c = -c));
      if (d < 0) ((y1 += d), (d = -d));
      x2 = x1 + c;
      y2 = y1 + d;
    }
    const { hasStroke } = this.style;
    const { textureNormal } = this;
    this.style.hasStroke = false;
    this.textureNormal = false;
    this.beginShape(QUADS);
    this.picture = image;
    this.normal(0, 0, 1);
    this.corner(x1, y1, 0, u1, v1);
    this.corner(x1, y2, 0, u1, v2);
    this.corner(x2, y2, 0, u2, v2);
    this.corner(x2, y1, 0, u2, v1);
    this.build(false);
    this.style.hasStroke = hasStroke;
    this.textureNormal = textureNormal;
    this.picture = null;
  }

  // ── Kept shapes ──
  createShape(kind: number = -1, ...given: number[]): PShape {
    const style: ShapeStyle = { ...this.style };
    return new PShape(kind === -1 ? POLYGON : kind, style, given, this.style.colorMode.copy());
  }
  loadShape(path: string): PShape {
    const text = assets.text(path);
    return text === null ? null! : readObj(text, { ...this.style, hasFill: true, hasStroke: false });
  }
  shape(shape: PShape, x = 0, y = 0, width?: number, height?: number): void {
    if (!shape) return;
    this.flush();
    this.pushMatrix();
    if (this.style.shapeMode === CENTER && width !== undefined) ((x -= width / 2), (y -= height! / 2));
    if (x !== 0 || y !== 0) this.translate(x, y);
    if (width !== undefined && shape.width) this.scale(width / shape.width, height! / shape.height);
    shape.eachPart(this.style, (mesh, moved) => {
      const place = this.modelview.get();
      if (moved) place.apply(moved);
      const parts: [DrawStep['kind'], number, PImage | null][] = [
        ['fill', mesh.fills.indexCount, mesh.texture],
        ['line', mesh.lines.indexCount, null],
        ['dot', mesh.dots.indexCount, null],
      ];
      for (const [kind, count, texture] of parts) {
        if (count === 0) continue;
        const step = this.step(kind, 0, count, texture, this.repeats);
        step.mesh = mesh;
        step.modelview = place;
        this.steps.push(step);
      }
    });
    this.popMatrix();
  }

  // ── Light ──
  lights(): void {
    this.falloff = [1, 0, 0];
    this.specularLight = [0, 0, 0];
    const half = this.style.colorMode;
    this.style.colorMode = new ColorMode();
    this.ambientLight(128, 128, 128);
    this.directionalLight(128, 128, 128, 0, 0, -1);
    this.style.colorMode = half;
  }
  noLights(): void {
    this.flush();
    this.state++;
    this.lightList = null;
  }
  private addLight(light: Partial<Light>): void {
    if (!this.lightList) (this.flush(), this.state++);
    if (this.lightList && this.lightList.length >= MOST_LIGHTS) return;
    this.lightList = [
      ...(this.lightList ?? []),
      {
        position: [0, 0, 0, 0],
        direction: [0, 0, 0],
        ambient: [0, 0, 0],
        diffuse: [0, 0, 0],
        specular: [0, 0, 0],
        falloff: this.falloff,
        spot: [-1, 0],
        ...light,
      },
    ];
  }
  private parts(a: number, b: number, c: number): [number, number, number] {
    const color = this.style.colorMode.read(a, b, c);
    return [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
  }
  private place(x: number, y: number, z: number): [number, number, number, number] {
    return [this.modelview.multX(x, y, z), this.modelview.multY(x, y, z), this.modelview.multZ(x, y, z), 1];
  }
  private aim(x: number, y: number, z: number): [number, number, number] {
    const m = this.modelview.get();
    m.invert();
    const nx = x * m.m00 + y * m.m10 + z * m.m20,
      ny = x * m.m01 + y * m.m11 + z * m.m21,
      nz = x * m.m02 + y * m.m12 + z * m.m22;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return [nx / length, ny / length, nz / length];
  }
  ambientLight(a: number, b: number, c: number, x = 0, y = 0, z = 0): void {
    this.addLight({ position: this.place(x, y, z), ambient: this.parts(a, b, c) });
  }
  directionalLight(a: number, b: number, c: number, x: number, y: number, z: number): void {
    this.addLight({ direction: this.aim(x, y, z), diffuse: this.parts(a, b, c), specular: this.specularLight, falloff: [1, 0, 0] });
  }
  pointLight(a: number, b: number, c: number, x: number, y: number, z: number): void {
    this.addLight({ position: this.place(x, y, z), diffuse: this.parts(a, b, c), specular: this.specularLight });
  }
  spotLight(
    a: number,
    b: number,
    c: number,
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    angle: number,
    concentration: number,
  ): void {
    this.addLight({
      position: this.place(x, y, z),
      direction: this.aim(nx, ny, nz),
      diffuse: this.parts(a, b, c),
      specular: this.specularLight,
      spot: [Math.max(0, Math.cos(angle)), concentration],
    });
  }
  lightFalloff(constant: number, linear: number, quadratic: number): void {
    this.falloff = [constant, linear, quadratic];
  }
  lightSpecular(a: number, b: number, c: number): void {
    this.specularLight = this.parts(a, b, c);
  }

  // ── Shaders ──
  loadShader(fragment: string, vertex?: string): PShader {
    const source = assets.text(fragment);
    if (source === null) throw new Error(`Missing shader ${fragment}`);
    return new PShader(source, vertex ? assets.text(vertex) : null, fragment);
  }
  shader(shader: PShader, kind = TRIANGLES): void {
    this.flush();
    this.state++;
    if (kind === LINES) this.lineShader = shader;
    else this.polyShader = shader;
  }
  resetShader(kind = TRIANGLES): void {
    this.flush();
    this.state++;
    if (kind === LINES) this.lineShader = null;
    else this.polyShader = null;
  }
  // Redraws the whole canvas through a shader.
  override filter(shader: PShader): void;
  override filter(kind: number, amount?: number): void;
  override filter(how: PShader | number, amount?: number): void {
    if (typeof how === 'number') {
      this.loadPixels();
      super.filter(how, amount);
      return;
    }
    this.flush();
    const step = this.step('filter', 0, 0, null, false);
    step.shader = how;
    step.uniforms = new Map(how.uniforms);
    for (const { value } of how.uniforms.values()) if (value instanceof PImage) this.noteUse(value);
    this.steps.push(step);
  }

  // ── Words ──
  textFont(font: PFont, size = font?.size): void {
    if (!font) return;
    this.style.font = font;
    this.textSize(size);
  }
  textSize(size: number): void {
    this.style.textSize = size;
    this.style.textLeading = (this.textAscent() + this.textDescent()) * LINE_SPACING;
  }
  textLeading(gap: number): void {
    this.style.textLeading = gap;
  }
  textMode(_mode: number): void {}
  textAlign(across: number, down = BASELINE): void {
    this.style.textAlignX = across;
    this.style.textAlignY = down;
  }
  textAscent(): number {
    return this.style.font.ascent() * this.style.textSize;
  }
  textDescent(): number {
    return this.style.font.descent() * this.style.textSize;
  }
  textWidth(text: string | number): number {
    let widest = 0;
    for (const line of String(text).split('\n')) {
      let width = 0;
      for (const letter of line) width += this.style.font.widthOf(letter, this.style.textSize);
      widest = Math.max(widest, width);
    }
    return widest;
  }
  text(what: string | number, x: number, y: number, a?: number, b?: number): void {
    const text = typeof what === 'number' && !Number.isInteger(what) ? what.toFixed(3) : String(what);
    if (b !== undefined) return this.textBox(text, ...this.boxOf(this.style.rectMode, x, y, a!, b));
    const lines = text.split('\n');
    const extra = (lines.length - 1) * this.style.textLeading;
    if (this.style.textAlignY === CENTER) y += (this.textAscent() - extra) / 2;
    else if (this.style.textAlignY === TOP) y += this.textAscent();
    else if (this.style.textAlignY === BOTTOM) y -= this.textDescent() + extra;
    for (const line of lines) {
      this.textLine(line, x, y, a ?? 0);
      y += this.style.textLeading;
    }
  }
  private textBox(text: string, x: number, y: number, width: number, height: number): void {
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(' ')) {
        const longer = line ? `${line} ${word}` : word;
        if (line && this.textWidth(longer) > width) (lines.push(line), (line = word));
        else line = longer;
      }
      lines.push(line);
    }
    const { textAlignX, textAlignY, textLeading } = this.style;
    const fitting = lines.slice(0, Math.max(1, Math.floor(height / textLeading)));
    const at = textAlignX === CENTER ? x + width / 2 : textAlignX === RIGHT ? x + width : x;
    const used = this.textAscent() + (fitting.length - 1) * textLeading;
    let baseline = y + this.textAscent();
    if (textAlignY === CENTER) baseline = y + this.textAscent() + (height - used) / 2;
    else if (textAlignY === BOTTOM) baseline = y + height - this.textDescent() - (fitting.length - 1) * textLeading;
    for (const line of fitting) {
      this.textLine(line, at, baseline, 0);
      baseline += textLeading;
    }
  }
  private textLine(line: string, x: number, y: number, z: number): void {
    const { renderer } = PGraphics;
    const { font, textSize, textAlignX, hasStroke, hasTint, tintColor, fillColor } = this.style;
    if (!renderer) return;
    if (textAlignX === CENTER) x -= this.textWidth(line) / 2;
    else if (textAlignX === RIGHT) x -= this.textWidth(line);
    const pixels = textSize * this.modelview.lengthScale();
    const { textureNormal, repeats } = this;
    this.style.hasStroke = false;
    this.style.hasTint = true;
    this.style.tintColor = fillColor;
    this.textureNormal = true;
    this.repeats = false;
    for (const letter of line) {
      const painted = letter === ' ' ? null : renderer.letter(font, letter, pixels);
      if (painted) {
        this.beginShape(QUADS);
        this.picture = painted.page;
        const left = x + painted.left * textSize,
          right = x + painted.right * textSize,
          top = y + painted.top * textSize,
          bottom = y + painted.bottom * textSize;
        this.corner(left, top, z, painted.u1, painted.v1);
        this.corner(right, top, z, painted.u2, painted.v1);
        this.corner(right, bottom, z, painted.u2, painted.v2);
        this.corner(left, bottom, z, painted.u1, painted.v2);
        this.build(false);
      }
      x += font.widthOf(letter, textSize);
    }
    this.picture = null;
    this.textureNormal = textureNormal;
    this.repeats = repeats;
    this.style.hasStroke = hasStroke;
    this.style.hasTint = hasTint;
    this.style.tintColor = tintColor;
  }

  // ── Pixels ──
  override loadPixels(): void {
    this.run();
    this.list = new Int32Array(this.width * this.height);
    PGraphics.renderer?.readPixels(this, this.list);
  }
  override get pixels(): Int32Array {
    if (!this.list) this.loadPixels();
    return this.list!;
  }
  override set pixels(list: Int32Array) {
    this.list = list;
  }
  /** Puts changed `pixels` back on the canvas. */
  override updatePixels(): void {
    if (!this.list) return;
    const changed = PImage.fromPixels(this.width, this.height, this.list.slice());
    this.background(changed);
  }
  save(_name: string): boolean {
    return false;
  }
  dispose(): void {
    PGraphics.renderer?.release(this);
  }
}
