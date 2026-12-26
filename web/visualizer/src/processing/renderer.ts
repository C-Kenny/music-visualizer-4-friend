// Draws what a PGraphics has listed, with three.js.
//
// The order of the list is the order on screen, so every step becomes one mesh
// and three.js is told not to sort. Steps of one canvas share their buffers:
// each only draws its own range. Everything that differs from step to step
// (blending, depth, shader values) is set just before the step is drawn.
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  CustomBlending,
  DataTexture,
  DoubleSide,
  DstColorFactor,
  DynamicDrawUsage,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  MaxEquation,
  Mesh as ThreeMesh,
  MinEquation,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  OneFactor,
  OneMinusDstColorFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  RawShaderMaterial,
  RepeatWrapping,
  ReverseSubtractEquation,
  RGBAFormat,
  Scene,
  SrcAlphaFactor,
  SrcColorFactor,
  Texture,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
  ZeroFactor,
  type BlendingDstFactor,
  type BlendingEquation,
  type BlendingSrcFactor,
} from 'three';
import { alphaOf, blueOf, greenOf, redOf, toBytes } from './color';
import { ADD, BLEND, DARKEST, EXCLUSION, LIGHTEST, MULTIPLY, REPLACE, RGB, SCREEN, SUBTRACT } from './constants';
import { FlashLimiter, HOLD_LEVELS } from '../core/flash-limiter';
import type { PFont } from './font';
import type { Dots, Fills, Lines } from './geometry';
import * as glsl from './glsl';
import { PGraphics, type DrawStep, type Letter, type Light, type Renderer } from './graphics';
import { PImage } from './image';
import { LetterPainter } from './letters';
import type { PMatrix3D } from './matrix';
import { toModernGlsl, type PShader } from './shader';
import type { Mesh } from './shape';

const BYTE = 255;
const COLOR_PARTS = 4;
// Lines are drawn this much nearer to the viewer than the surfaces they outline.
const LINE_PULL = 0.99;
const PROBE_WIDTH = 64;
const PROBE_HEIGHT = 36;
const PROBE_FRAGMENT = `
uniform sampler2D picture;
varying vec2 place;
void main() {
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 spot = (vec2(float(x), float(y)) - 1.5) / 4.0 / vec2(${PROBE_WIDTH}.0, ${PROBE_HEIGHT}.0);
    sum += texture2D(picture, place + spot).rgb;
  }
  gl_FragColor = vec4(sum / 16.0, 1.0);
}`;
const HOLD_FRAGMENT = `
uniform sampler2D picture;
uniform sampler2D shown;
uniform float hold;
varying vec2 place;
void main() {
  gl_FragColor = vec4(mix(texture2D(picture, place).rgb, texture2D(shown, place).rgb, hold), 1.0);
}`;

type Blend = [BlendingEquation, BlendingSrcFactor, BlendingDstFactor, BlendingSrcFactor, BlendingDstFactor];
const USUAL_BLEND: Blend = [AddEquation, SrcAlphaFactor, OneMinusSrcAlphaFactor, OneFactor, OneFactor];
// Processing's blendMode() numbers, in the terms of the graphics card.
const BLENDS = new Map<number, Blend>([
  [REPLACE, [AddEquation, OneFactor, ZeroFactor, OneFactor, ZeroFactor]],
  [BLEND, USUAL_BLEND],
  [ADD, [AddEquation, SrcAlphaFactor, OneFactor, OneFactor, OneFactor]],
  [SUBTRACT, [ReverseSubtractEquation, SrcAlphaFactor, OneFactor, OneFactor, OneFactor]],
  [LIGHTEST, [MaxEquation, OneFactor, OneFactor, OneFactor, OneFactor]],
  [DARKEST, [MinEquation, OneFactor, OneFactor, OneFactor, OneFactor]],
  [EXCLUSION, [AddEquation, OneMinusDstColorFactor, OneMinusSrcColorFactor, OneFactor, OneFactor]],
  [MULTIPLY, [AddEquation, ZeroFactor, SrcColorFactor, OneFactor, OneFactor]],
  [SCREEN, [AddEquation, OneMinusDstColorFactor, OneFactor, OneFactor, OneFactor]],
]);

type Lists = { fills: Fills; lines: Lines; dots: Dots };
type Kind = 'fill' | 'line' | 'dot';

// name, numbers per corner, and whether they are colour bytes
const FILL_LISTS = [
  ['position', 3, 'positions'],
  ['normal', 3, 'normals'],
  ['texCoord', 2, 'texturePlaces'],
  ['color', COLOR_PARTS, 'colors'],
  ['ambient', COLOR_PARTS, 'ambients'],
  ['specular', COLOR_PARTS, 'speculars'],
  ['emissive', COLOR_PARTS, 'emissives'],
  ['shininess', 1, 'shines'],
] as const;
const LINE_LISTS = [
  ['position', 3, 'positions'],
  ['direction', 4, 'directions'],
  ['color', COLOR_PARTS, 'colors'],
] as const;
const DOT_LISTS = [
  ['position', 3, 'positions'],
  ['offset', 2, 'offsets'],
  ['color', COLOR_PARTS, 'colors'],
] as const;

// One set of corner lists on the graphics card. The lists only grow, so the
// buffers are replaced when a list was, and otherwise just refilled.
class Buffers {
  geometry = new BufferGeometry();
  private uploaded: ArrayLike<number> | null = null;

  constructor(private readonly names: readonly (readonly [string, number, string])[]) {}

  fill(list: Fills | Lines | Dots): void {
    if (list.indexCount === 0) return;
    if (this.uploaded !== list.indices || this.geometry.attributes.position.array !== list.positions) this.replace(list);
    const { geometry } = this;
    for (const [name, size] of this.names) refill(geometry.attributes[name] as BufferAttribute, list.count * size);
    refill(geometry.index!, list.indexCount);
  }
  private replace(list: Fills | Lines | Dots): void {
    this.geometry.dispose();
    this.geometry = new BufferGeometry();
    for (const [name, size, source] of this.names) {
      const values = (list as any)[source] as Float32Array | Uint32Array;
      const attribute =
        values instanceof Uint32Array ? new BufferAttribute(new Uint8Array(values.buffer), size, true) : new BufferAttribute(values, size);
      this.geometry.setAttribute(name, attribute.setUsage(DynamicDrawUsage));
    }
    this.geometry.setIndex(new BufferAttribute(list.indices, 1).setUsage(DynamicDrawUsage));
    this.uploaded = list.indices;
  }
}
function refill(attribute: BufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count);
  attribute.needsUpdate = true;
}

class BufferSet {
  readonly fill = new Buffers(FILL_LISTS);
  readonly line = new Buffers(LINE_LISTS);
  readonly dot = new Buffers(DOT_LISTS);
  version = -1;

  upload({ fills, lines, dots }: Lists): void {
    this.fill.fill(fills);
    this.line.fill(lines);
    this.dot.fill(dots);
  }
  dispose(): void {
    for (const { geometry } of [this.fill, this.line, this.dot]) geometry.dispose();
  }
}

class Surface {
  readonly buffers = new BufferSet();
  readonly target: WebGLRenderTarget;
  constructor(width: number, height: number, samples: number) {
    this.target = newTarget(width, height, samples, true);
  }
  dispose(): void {
    this.target.dispose();
    this.buffers.dispose();
  }
}
const newTarget = (width: number, height: number, samples: number, depthBuffer: boolean) =>
  new WebGLRenderTarget(width, height, {
    samples,
    depthBuffer,
    colorSpace: NoColorSpace,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  });

type Pixels = { width: number; height: number; data: Uint8Array };
interface Uploaded {
  texture: Texture;
  version: number;
}
interface Program {
  material: RawShaderMaterial;
  names: Set<string>;
}

// One step of the list, as three.js wants it.
class StepMesh extends ThreeMesh<BufferGeometry, RawShaderMaterial> {
  step: DrawStep | null = null;
  clears: DrawStep[] = [];
  canvas: PGraphics | null = null;
  /** Stands in for the canvas's own picture while it draws itself. */
  ownPicture: Texture | null = null;

  constructor(private readonly owner: ThreeRenderer) {
    super();
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
    this.matrixWorldAutoUpdate = false;
  }
  override onBeforeRender = () => this.owner.prepare(this);
}

export class ThreeRenderer implements Renderer {
  private readonly surfaces = new WeakMap<PGraphics, Surface>();
  private readonly uploads = new WeakMap<PImage, Uploaded>();
  private readonly kept = new WeakMap<Mesh, BufferSet>();
  private readonly builtIn = new Map<string, Program>();
  private readonly own = new WeakMap<PShader, Program>();
  private readonly wraps = new WeakMap<Texture, boolean>();
  // Pictures the scenes forget about must also leave the graphics card.
  private readonly cleaner = new FinalizationRegistry<{ dispose(): void }>((left) => left.dispose());
  private readonly letters = new LetterPainter();
  private readonly scene = new Scene();
  private readonly eye = new Camera();
  private readonly spare: StepMesh[] = [];
  private spareUsed = 0;
  private scratch: WebGLRenderTarget | null = null;
  private readonly wholeCanvas = wholeCanvasGeometry();
  private readonly copier: ThreeMesh<BufferGeometry, RawShaderMaterial>;
  private readonly copyScene = new Scene();
  private readonly passScene = new Scene();
  private readonly passMesh: ThreeMesh<BufferGeometry, RawShaderMaterial>;
  private readonly probeMaterial: RawShaderMaterial;
  private readonly holdMaterial: RawShaderMaterial;
  private readonly probePixels = new Uint8Array(PROBE_WIDTH * PROBE_HEIGHT * 4);
  private guardEnabled: boolean | null = null;
  private guardWidth = 0;
  private guardHeight = 0;
  private limiter: FlashLimiter | null = null;
  private probeTarget: WebGLRenderTarget | null = null;
  private shownTarget: WebGLRenderTarget | null = null;
  private nextShownTarget: WebGLRenderTarget | null = null;
  private hold = 0;
  private readonly transform = new Float32Array(16);
  private readonly normalPart = new Float32Array(9);

  constructor(readonly three: WebGLRenderer) {
    three.autoClear = false;
    three.sortObjects = false;
    for (const scene of [this.scene, this.copyScene, this.passScene]) scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
    this.eye.matrixAutoUpdate = this.eye.matrixWorldAutoUpdate = false;
    this.copier = new ThreeMesh(this.wholeCanvas, newMaterial(glsl.COPY_VERTEX, glsl.COPY_FRAGMENT, { picture: { value: null } }));
    this.copier.frustumCulled = false;
    Object.assign(this.copier.material, { depthTest: false, depthWrite: false });
    this.copyScene.add(this.copier);
    this.probeMaterial = passMaterial(glsl.COPY_VERTEX, PROBE_FRAGMENT, { picture: { value: null } });
    this.holdMaterial = passMaterial(glsl.COPY_VERTEX, HOLD_FRAGMENT, { picture: { value: null }, shown: { value: null }, hold: { value: 0 } });
    this.passMesh = new ThreeMesh(this.wholeCanvas, this.probeMaterial);
    this.passMesh.frustumCulled = false;
    this.passMesh.matrixAutoUpdate = this.passMesh.matrixWorldAutoUpdate = false;
    this.passScene.add(this.passMesh);
  }

  /** How much of the previous frame the guard held back on the last show(). */
  get lastHold(): number {
    return this.hold;
  }

  letter(font: PFont, letter: string, pixels: number): Letter {
    return this.letters.letter(font, letter, pixels);
  }

  // ── A canvas ──
  run(canvas: PGraphics): void {
    if (canvas.steps.length === 0) return;
    const surface = this.surfaceOf(canvas);
    surface.buffers.upload(canvas);
    let clears: DrawStep[] = [];
    for (const step of canvas.steps) {
      if (step.kind === 'clear' || step.kind === 'clearDepth') {
        clears.push(step);
        continue;
      }
      const drawsItself = step.kind === 'filter' || step.texture === canvas || usesPicture(step, canvas);
      if (drawsItself) {
        if (clears.length > 0) (this.addClears(canvas, clears), (clears = []));
        this.drawWaiting(surface);
        this.copy(surface.target.texture, this.scratchFor(canvas));
      }
      const mesh = this.nextMesh(canvas, step, clears);
      mesh.ownPicture = drawsItself ? this.scratch!.texture : null;
      mesh.geometry = this.geometryFor(surface, step);
      mesh.material = this.programFor(step).material;
      clears = [];
      if (drawsItself) this.drawWaiting(surface);
    }
    if (clears.length > 0) this.addClears(canvas, clears);
    this.drawWaiting(surface);
  }
  private addClears(canvas: PGraphics, clears: DrawStep[]): void {
    const mesh = this.nextMesh(canvas, null, clears);
    mesh.geometry = NOTHING;
    mesh.material = this.program('fill').material;
  }
  private nextMesh(canvas: PGraphics, step: DrawStep | null, clears: DrawStep[]): StepMesh {
    const mesh = (this.spare[this.spareUsed] ??= new StepMesh(this));
    this.spareUsed++;
    mesh.canvas = canvas;
    mesh.step = step;
    mesh.clears = clears;
    this.scene.children.push(mesh);
    return mesh;
  }
  private drawWaiting(surface: Surface): void {
    if (this.scene.children.length === 0) return;
    this.three.setRenderTarget(surface.target);
    this.three.render(this.scene, this.eye);
    this.three.state.disable(this.three.getContext().SCISSOR_TEST);
    // Forget the steps, so nothing keeps old canvases alive.
    for (let i = 0; i < this.spareUsed; i++) this.spare[i].step = this.spare[i].canvas = null;
    this.scene.children.length = 0;
    this.spareUsed = 0;
  }
  private geometryFor(surface: Surface, step: DrawStep): BufferGeometry {
    if (step.kind === 'filter') return this.wholeCanvas;
    const kind = step.kind as Kind;
    return step.mesh ? this.keptBuffers(step.mesh)[kind].geometry : surface.buffers[kind].geometry;
  }
  private keptBuffers(mesh: Mesh): BufferSet {
    let buffers = this.kept.get(mesh);
    if (!buffers) {
      this.kept.set(mesh, (buffers = new BufferSet()));
      this.cleaner.register(mesh, buffers);
    }
    if (buffers.version !== mesh.version) {
      buffers.upload(mesh);
      buffers.version = mesh.version;
      for (const [name, { size, values }] of mesh.attributes)
        if (mesh.fills.indexCount > 0) buffers.fill.geometry.setAttribute(name, new BufferAttribute(values, size));
    }
    return buffers;
  }

  /** Called by three.js right before it draws a step. */
  prepare(mesh: StepMesh): void {
    const { state } = this.three;
    const gl = this.three.getContext();
    const canvas = mesh.canvas!;
    for (const { kind, color, clip, writesDepth } of mesh.clears) {
      this.clipTo(clip, canvas);
      const wipesDepth = kind === 'clearDepth' || writesDepth;
      if (wipesDepth) state.buffers.depth.setMask(true);
      if (kind === 'clear') {
        state.buffers.color.setMask(true);
        state.buffers.color.setClear(redOf(color) / BYTE, greenOf(color) / BYTE, blueOf(color) / BYTE, alphaOf(color) / BYTE, false);
      }
      gl.clear((kind === 'clear' ? gl.COLOR_BUFFER_BIT : 0) | (wipesDepth ? gl.DEPTH_BUFFER_BIT : 0));
    }
    const { step, material, geometry } = mesh;
    if (!step) return;
    this.clipTo(step.clip, canvas);
    const isFilter = step.kind === 'filter';
    if (!isFilter) geometry.setDrawRange(step.first, step.count);
    material.depthTest = step.testsDepth && !isFilter;
    material.depthWrite = step.writesDepth && !isFilter;
    const blend = BLENDS.get(isFilter ? REPLACE : step.blend) ?? USUAL_BLEND;
    [material.blendEquation, material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha] = blend;
    this.setValues(mesh, step, this.programFor(step));
    material.uniformsNeedUpdate = true;
  }
  private clipTo(clip: DrawStep['clip'], canvas: PGraphics): void {
    const { state } = this.three;
    const gl = this.three.getContext();
    if (!clip) return state.disable(gl.SCISSOR_TEST);
    const [x, y, width, height] = clip;
    state.enable(gl.SCISSOR_TEST);
    state.scissor(
      CLIP.set(Math.round(x), Math.round(canvas.height - y - height), Math.max(0, Math.round(width)), Math.max(0, Math.round(height))),
    );
  }

  // ── Shader values ──
  private setValues(mesh: StepMesh, step: DrawStep, { material, names }: Program): void {
    const { uniforms } = material;
    const canvas = mesh.canvas!;
    const set = (name: string, value: () => unknown) => {
      if (names.has(name)) uniforms[name].value = value();
    };
    if (step.uniforms) {
      for (const [name, { value }] of step.uniforms) {
        if (!names.has(name)) continue; // the graphics card's compiler may drop it, and scenes set it anyway
        uniforms[name].value = value instanceof PImage ? this.pictureFor(value, mesh, step.repeats) : value;
      }
    }
    const isFilter = step.kind === 'filter';
    const modelview = isFilter ? null : step.modelview;
    set('transformMatrix', () =>
      isFilter ? IDENTITY : modelview ? this.multiplied(step.projection, modelview) : step.projection.toColumns(),
    );
    set('modelviewMatrix', () => modelview?.toColumns() ?? IDENTITY);
    set('sketchProjection', () => step.projection.toColumns());
    set('sketchNormals', () => (modelview ? this.normalsOf(modelview) : IDENTITY_3));
    set('viewport', () => [0, 0, canvas.width, canvas.height]);
    set('resolution', () => [canvas.width, canvas.height]);
    set('perspective', () => (step.thickensNearby ? 1 : 0));
    set('scale', () => (step.projection.m33 === 1 ? [1, 1, LINE_PULL] : [LINE_PULL, LINE_PULL, LINE_PULL]));
    const picture = isFilter ? canvas : step.texture;
    if (picture) {
      set('mainTexture', () => this.pictureFor(picture, mesh, step.repeats));
      set('texOffset', () => [1 / picture.width, 1 / picture.height]);
    }
    // Canvases are stored bottom row first, loaded pictures top row first.
    set('texMatrix', () => (picture instanceof PGraphics ? UPSIDE_DOWN : IDENTITY));
    if (names.has('lightCount')) setLights(uniforms, step.lights ?? []);
  }
  private multiplied(projection: PMatrix3D, modelview: PMatrix3D): Float32Array {
    const both = projection.get();
    both.apply(modelview);
    return both.toColumns(this.transform);
  }
  // Directions need the inverse, turned over; otherwise stretching tilts them.
  private normalsOf(modelview: PMatrix3D): Float32Array {
    const m = modelview.get();
    m.invert();
    this.normalPart.set([m.m00, m.m01, m.m02, m.m10, m.m11, m.m12, m.m20, m.m21, m.m22]);
    return this.normalPart;
  }

  // ── Programs ──
  private programFor(step: DrawStep): Program {
    const { shader } = step;
    if (!shader) {
      if (step.kind !== 'fill') return this.program(step.kind as Kind);
      return this.program(`fill${step.texture ? ' textured' : ''}${step.lights ? ' lit' : ''}`);
    }
    let program = this.own.get(shader);
    if (!program) {
      const vertex = shader.vertex ?? (step.kind === 'line' ? glsl.LINE_VERTEX : glsl.FILL_VERTEX);
      this.own.set(shader, (program = newProgram(vertex, shader.fragment, shader.name)));
      this.cleaner.register(shader, program.material);
    }
    return program;
  }
  private program(name: string): Program {
    let program = this.builtIn.get(name);
    if (!program) {
      const [vertex, fragment] = BUILT_IN[name];
      this.builtIn.set(name, (program = newProgram(vertex, fragment, name)));
    }
    return program;
  }

  // ── Pictures ──
  private pictureFor(image: PImage, mesh: StepMesh, repeats: boolean): Texture {
    const texture = image === mesh.canvas ? (mesh.ownPicture ?? this.textureOf(image)) : this.textureOf(image);
    this.wrap(texture, repeats);
    return texture;
  }
  // three.js fixes a texture's edges when it first uploads it; scenes switch them per shape.
  private wrap(texture: Texture, repeats: boolean): void {
    if ((this.wraps.get(texture) ?? false) === repeats) return;
    this.wraps.set(texture, repeats);
    texture.wrapS = texture.wrapT = repeats ? RepeatWrapping : ClampToEdgeWrapping;
    const onCard = (this.three.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!onCard) return;
    const gl = this.three.getContext();
    this.three.state.bindTexture(gl.TEXTURE_2D, onCard);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, side, repeats ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  }
  private textureOf(image: PImage): Texture {
    if (image instanceof PGraphics) return this.surfaceOf(image).target.texture;
    let uploaded = this.uploads.get(image);
    if (uploaded?.version === image.version) return uploaded.texture;
    const isSameSize =
      uploaded && (uploaded.texture.image as Pixels).width === image.width && (uploaded.texture.image as Pixels).height === image.height;
    if (uploaded && !(isSameSize && uploaded.texture instanceof DataTexture && !image.bitmap)) {
      uploaded.texture.dispose();
      uploaded = undefined;
    }
    if (!uploaded) {
      const texture = image.bitmap
        ? new Texture(image.bitmap as ImageBitmap)
        : new DataTexture(new Uint8Array(image.width * image.height * COLOR_PARTS), image.width, image.height);
      texture.format = RGBAFormat;
      texture.colorSpace = NoColorSpace;
      texture.flipY = false;
      texture.magFilter = LinearFilter;
      texture.minFilter = image.hasSmallCopies ? LinearMipmapLinearFilter : LinearFilter;
      texture.generateMipmaps = image.hasSmallCopies;
      this.uploads.set(image, (uploaded = { texture, version: 0 }));
      this.cleaner.register(image, texture);
    }
    if (!image.bitmap) writeBytes(image, (uploaded.texture.image as Pixels).data);
    uploaded.version = image.version;
    uploaded.texture.needsUpdate = true;
    return uploaded.texture;
  }
  private surfaceOf(canvas: PGraphics): Surface {
    let surface = this.surfaces.get(canvas);
    if (surface && (surface.target.width !== canvas.width || surface.target.height !== canvas.height)) {
      surface.dispose();
      surface = undefined;
    }
    if (!surface) {
      // One sample is the same as none, but costs a second copy of the canvas.
      this.surfaces.set(canvas, (surface = new Surface(canvas.width, canvas.height, canvas.samples > 1 ? canvas.samples : 0)));
      this.cleaner.register(canvas, surface, surface);
      this.three.setRenderTarget(surface.target);
      this.three.setClearColor(0, 0);
      this.three.clear();
    }
    return surface;
  }
  release(canvas: PGraphics): void {
    const surface = this.surfaces.get(canvas);
    if (!surface) return;
    this.cleaner.unregister(surface);
    surface.dispose();
    this.surfaces.delete(canvas);
  }

  readPixels(canvas: PGraphics, into: Int32Array): void {
    const { width, height } = canvas;
    const bytes = new Uint8Array(into.length * COLOR_PARTS);
    this.three.readRenderTargetPixels(this.surfaceOf(canvas).target, 0, 0, width, height, bytes);
    const packed = new Uint32Array(bytes.buffer);
    for (let row = 0; row < height; row++) {
      const from = (height - 1 - row) * width;
      for (let column = 0; column < width; column++) into[row * width + column] = toBytes(packed[from + column]); // red and blue swap places both ways
    }
  }

  // ── Copies ──
  private scratchFor({ width, height }: PGraphics): WebGLRenderTarget {
    if (this.scratch?.width !== width || this.scratch.height !== height) {
      this.scratch?.dispose();
      this.scratch = newTarget(width, height, 0, false);
    }
    return this.scratch;
  }
  private copy(from: Texture, into: WebGLRenderTarget | null): void {
    const { material } = this.copier;
    const [equation, source, destination] = BLENDS.get(REPLACE)!;
    Object.assign(material, {
      blendEquation: equation,
      blendSrc: source,
      blendDst: destination,
      blendSrcAlpha: source,
      blendDstAlpha: destination,
    });
    material.uniforms.picture.value = from;
    material.uniformsNeedUpdate = true;
    this.three.setRenderTarget(into);
    this.three.render(this.copyScene, this.eye);
    material.uniforms.picture.value = null;
  }
  private renderPass(material: RawShaderMaterial, target: WebGLRenderTarget, values: Record<string, Texture | number>): void {
    for (const [name, value] of Object.entries(values)) material.uniforms[name].value = value;
    material.uniformsNeedUpdate = true;
    this.passMesh.material = material;
    this.three.setRenderTarget(target);
    this.three.render(this.passScene, this.eye);
  }

  private resetGuard(): void {
    this.shownTarget?.dispose();
    this.nextShownTarget?.dispose();
    this.probeTarget?.dispose();
    this.shownTarget = this.nextShownTarget = this.probeTarget = null;
    this.limiter = null;
    this.hold = 0;
    this.guardWidth = this.guardHeight = 0;
  }

  /**
   * Puts a finished canvas on the page. With the guard on, a small probe is
   * read back, FlashLimiter decides how much of the previous picture to keep,
   * and the result is mixed before it reaches the screen (StrobeSafety.pde).
   */
  show(canvas: PGraphics, guard?: { enabled: boolean; seconds: number }): void {
    let texture = this.surfaceOf(canvas).target.texture;
    if (guard?.enabled) {
      if (this.guardEnabled !== true || this.guardWidth !== canvas.width || this.guardHeight !== canvas.height) {
        this.resetGuard();
        this.guardEnabled = true;
        this.guardWidth = canvas.width;
        this.guardHeight = canvas.height;
        this.shownTarget = newTarget(canvas.width, canvas.height, 0, false);
        this.nextShownTarget = newTarget(canvas.width, canvas.height, 0, false);
        this.limiter = new FlashLimiter(PROBE_WIDTH, PROBE_HEIGHT);
      }
      this.probeTarget ??= newTarget(PROBE_WIDTH, PROBE_HEIGHT, 0, false);
      this.renderPass(this.probeMaterial, this.probeTarget, { picture: texture });
      // Waits for the GPU on purpose: the decision has to come before showing.
      this.three.readRenderTargetPixels(this.probeTarget, 0, 0, PROBE_WIDTH, PROBE_HEIGHT, this.probePixels);
      this.hold = this.limiter!.decide(this.probePixels, guard!.seconds) / HOLD_LEVELS;
      this.renderPass(this.holdMaterial, this.nextShownTarget!, {
        picture: texture,
        shown: this.shownTarget!.texture,
        hold: this.hold,
      });
      [this.shownTarget, this.nextShownTarget] = [this.nextShownTarget, this.shownTarget];
      texture = this.shownTarget!.texture;
    } else if (this.guardEnabled !== false) {
      this.resetGuard();
      this.guardEnabled = false;
    }
    this.copy(texture, null);
  }
}

const CLIP = new Vector4();
const NOTHING = new BufferGeometry();
NOTHING.setAttribute('position', new BufferAttribute(new Float32Array(3), 3));
NOTHING.setDrawRange(0, 0);
const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const IDENTITY_3 = Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);
const UPSIDE_DOWN = Float32Array.of(1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1);

const BUILT_IN: Record<string, [vertex: string, fragment: string]> = {
  fill: [glsl.FILL_VERTEX, glsl.COLOR_FRAGMENT],
  'fill textured': [glsl.FILL_VERTEX, glsl.TEXTURE_FRAGMENT],
  'fill lit': [glsl.LIT_VERTEX, glsl.LIT_COLOR_FRAGMENT],
  'fill textured lit': [glsl.LIT_VERTEX, glsl.LIT_TEXTURE_FRAGMENT],
  line: [glsl.LINE_VERTEX, glsl.COLOR_FRAGMENT],
  dot: [glsl.DOT_VERTEX, glsl.COLOR_FRAGMENT],
};

// Two triangles over everything, with the canvas's own corners for shaders that ask.
function wholeCanvasGeometry(): BufferGeometry {
  const made = new BufferGeometry();
  made.setAttribute('position', new BufferAttribute(Float32Array.of(-1, 1, 0, 1, 1, 0, 1, -1, 0, -1, -1, 0), 3));
  made.setAttribute('texCoord', new BufferAttribute(Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1), 2));
  made.setAttribute('color', new BufferAttribute(new Uint8Array(16).fill(BYTE), COLOR_PARTS, true));
  made.setIndex([0, 1, 2, 0, 2, 3]);
  return made;
}

function newProgram(vertex: string, fragment: string, name: string): Program {
  const uniforms: Record<string, { value: unknown }> = {};
  const sources = [toModernGlsl(vertex, true), toModernGlsl(fragment, false)];
  for (const source of sources) for (const [each, value] of uniformsIn(source)) uniforms[each] = { value };
  const material = newMaterial(vertex, fragment, uniforms);
  material.name = name;
  return { material, names: new Set(Object.keys(uniforms)) };
}
function newMaterial(vertex: string, fragment: string, uniforms: Record<string, { value: unknown }>): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: toModernGlsl(vertex, true),
    fragmentShader: toModernGlsl(fragment, false),
    uniforms,
    transparent: true, // keeps every step in one list, in our order
    side: DoubleSide,
    forceSinglePass: true,
    blending: CustomBlending,
  });
}

// Full-canvas passes that overwrite, so they need no blending or depth.
function passMaterial(vertex: string, fragment: string, uniforms: Record<string, { value: unknown }>): RawShaderMaterial {
  const material = newMaterial(vertex, fragment, uniforms);
  Object.assign(material, { depthTest: false, depthWrite: false, transparent: false, blending: NoBlending });
  return material;
}

// A uniform nobody set is zero in Processing, so each needs a zero of its own kind.
const PARTS: Record<string, number> = { vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, mat2: 4, mat3: 9, mat4: 16 };
export function* uniformsIn(source: string): Generator<[name: string, zero: unknown]> {
  const plain = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const sizes = new Map(
    Array.from(plain.matchAll(/(?:#define\s+(\w+)\s+|const\s+int\s+(\w+)\s*=\s*)(\d+)/g), (m) => [m[1] ?? m[2], Number(m[3])]),
  );
  for (const [, type, list] of plain.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g)) {
    for (const each of list.split(',')) {
      const [, name, length] = /(\w+)\s*(?:\[\s*(\w+)\s*\])?/.exec(each)!;
      if (type.startsWith('sampler')) yield [name, null];
      else {
        const count = (PARTS[type] ?? 1) * (length ? (sizes.get(length) ?? Number(length)) : 1);
        yield [name, count === 1 && !length ? 0 : new Float32Array(count)];
      }
    }
  }
}

function usesPicture(step: DrawStep, image: PImage): boolean {
  if (!step.uniforms) return false;
  for (const { value } of step.uniforms.values()) if (value === image) return true;
  return false;
}

function setLights(uniforms: Record<string, { value: any }>, lights: Light[]): void {
  uniforms.lightCount.value = lights.length;
  const put = (name: string, part: keyof Light, size: number) => {
    const list = uniforms[name]?.value as Float32Array | undefined;
    if (list) lights.forEach((light, i) => list.set(light[part], i * size));
  };
  put('lightPosition', 'position', 4);
  put('lightNormal', 'direction', 3);
  put('lightAmbient', 'ambient', 3);
  put('lightDiffuse', 'diffuse', 3);
  put('lightSpecular', 'specular', 3);
  put('lightFalloff', 'falloff', 3);
  put('lightSpot', 'spot', 2);
}

function writeBytes(image: PImage, into: Uint8Array): void {
  const { pixels, format } = image;
  const packed = new Uint32Array(into.buffer);
  const solid = format === RGB ? 0xff000000 : 0;
  for (let i = 0; i < pixels.length; i++) packed[i] = toBytes(pixels[i] | solid);
}
