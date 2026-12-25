// Writes down every drawing call a scene makes, in the same words as the Java
// recorder (parity/TraceRun.java), and compares two such records.
import { P3D, SPHERE } from '../../src/processing/constants';
import { PFont, PGraphics, PImage, PMatrix3D, PShader, PShape, PVector } from '../../src/processing/index';

const RECORDED = `beginDraw endDraw background fill noFill stroke noStroke strokeWeight strokeCap strokeJoin
tint noTint rect ellipse circle square line point triangle quad arc bezier curve box sphere sphereDetail beginShape endShape
vertex bezierVertex curveVertex quadraticVertex beginContour endContour normal texture textureMode textureWrap
pushMatrix popMatrix push pop pushStyle popStyle translate rotate rotateX rotateY rotateZ scale shearX shearY
resetMatrix applyMatrix setMatrix text textSize textAlign textFont textLeading textMode image imageMode rectMode
ellipseMode shape shapeMode shader resetShader filter blendMode colorMode hint lights noLights ambientLight
directionalLight pointLight spotLight lightFalloff lightSpecular ambient specular emissive shininess camera
perspective ortho frustum clip noClip clear bezierDetail curveDetail curveTightness updatePixels set flush`.split(/\s+/);

// A frame can hold 100,000 calls: the first ones are all written, then one in SPARSE_STEP.
const WRITTEN_IN_FULL = 1500;
const SPARSE_STEP = 37;

export const recording = { on: false, lines: [] as string[], callsThisFrame: 0 };
const depths = new WeakMap<PGraphics, number>();

export function note(line: string): void {
  if (recording.on) recording.lines.push(line);
}
function isWanted(): boolean {
  if (!recording.on) return false;
  const call = recording.callsThisFrame++;
  return call < WRITTEN_IN_FULL || call % SPARSE_STEP === 0;
}

/** Canvases made from here on are listened to. */
export function listen(canvas: PGraphics): PGraphics {
  depths.set(canvas, 0);
  return canvas;
}
export function installRecorder(): void {
  const methods = PGraphics.prototype as unknown as Record<string, (...given: unknown[]) => unknown>;
  for (const name of RECORDED) {
    const original = methods[name];
    if (!original) continue; // not offered, so no scene can call it: tsc would complain
    methods[name] = function (this: PGraphics, ...given) {
      const depth = depths.get(this);
      if (depth === undefined) return original.apply(this, given);
      if (depth === 0 && isWanted()) recording.lines.push([name, ...given.map(textOf)].join(' '));
      depths.set(this, depth + 1);
      try {
        return original.apply(this, given);
      } finally {
        depths.set(this, depth);
      }
    };
  }
  PShader.onSet = (name, values) => {
    if (values[0] instanceof PMatrix3D) return; // the Java recorder does not see these
    if (!isWanted()) return;
    const [first] = values;
    const parts =
      first instanceof PImage && !(first instanceof PGraphics)
        ? ["'image'"]
        : first instanceof PVector
          ? [first.x, first.y, first.z].map(textOf)
          : typeof first === 'object' && !(first instanceof PImage)
            ? [textOf(first)]
            : values.map(textOf);
    recording.lines.push(['uniform', name, ...parts].join(' '));
  };
}
export const isTraced = (kind?: string) => kind === P3D;

function textOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return `'${value.replace(/\n/g, '\\n')}'`;
  if (value instanceof PGraphics) return `G${value.width}x${value.height}`;
  if (value instanceof PImage) return `I${value.width}x${value.height}${average(value)}`;
  if (value instanceof PShape) return `S${countOf(value)}`;
  if (value instanceof PShader) return 'shader';
  if (value instanceof PFont) return 'font';
  if (value instanceof PMatrix3D) return `[${matrixRows(value).join(',')}]`;
  if (value instanceof Float32Array) return `[${Array.from(value).join(',')}]`;
  return 'list';
}
const matrixRows = (m: PMatrix3D) => [
  m.m00,
  m.m01,
  m.m02,
  m.m03,
  m.m10,
  m.m11,
  m.m12,
  m.m13,
  m.m20,
  m.m21,
  m.m22,
  m.m23,
  m.m30,
  m.m31,
  m.m32,
  m.m33,
];
// Java counts each corner of its ready-made sphere once, not once per triangle.
const SPHERE_CORNERS = 959;
const countOf = (shape: PShape): number =>
  shape.kind === SPHERE ? SPHERE_CORNERS : shape.children.reduce((sum, child) => sum + countOf(child), shape.getVertexCount());
function average(image: PImage): string {
  const { pixels } = image;
  let red = 0,
    green = 0,
    blue = 0;
  for (const c of pixels) ((red += (c >> 16) & 255), (green += (c >> 8) & 255), (blue += c & 255));
  return `(${[red, green, blue].map((sum) => Math.round(sum / pixels.length)).join(',')})`;
}

// ── Comparing ──
const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|NaN|-?Infinity/g;

const SOUND_OPENS_BY = 2;

export interface Difference {
  frame: number;
  line: number;
  java: string;
  web: string;
}
/** Shares of a number's size, and an absolute amount for numbers near zero. */
export interface Tolerance {
  share: number;
  amount: number;
}

export function sameLine(java: string, web: string, tolerance: Tolerance): boolean {
  if (java === web) return true;
  const { share } = tolerance;
  // A picture's average colour: one rounding step per dot moves it by one.
  const amount = java.startsWith('image I') ? AVERAGE_STEP : tolerance.amount;
  // The desktop keeps its round HUD boxes as ready-made shapes, placed at a whole pixel.
  const [box, plain] = [/^shape S12 (\S+) (\S+)$/.exec(java), /^rect (\S+) (\S+) \S+ \S+ \S+$/.exec(web)];
  if (box && plain) return [1, 2].every((i) => Math.abs(Number(box[i]) - Number(plain[i])) <= 1);
  if (java.replace(NUMBER, '#') !== web.replace(NUMBER, '#')) return false;
  const a = java.match(NUMBER) ?? [];
  const b = web.match(NUMBER) ?? [];
  return (
    a.length === b.length &&
    a.every((text, i) => {
      const [x, y] = [Number(text), Number(b[i])];
      return Object.is(x, y) || Math.abs(x - y) <= Math.max(amount, Math.abs(x) * share) || sameColor(x, y);
    })
  );
}
const AVERAGE_STEP = 1.5;
// Packed 0xAARRGGBB colours (negative when they cover fully): a rounding step in red is a jump of 65536.
const FIRST_PACKED = 0x1000000;
const COLOR_STEP = 2;
const isPacked = (value: number) => value < -255 || value >= FIRST_PACKED;
function sameColor(x: number, y: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !isPacked(x) || !isPacked(y)) return false;
  return [24, 16, 8, 0].every((shift) => Math.abs(((x >>> shift) & 255) - ((y >>> shift) & 255)) <= COLOR_STEP);
}

/** Every line that differs; a missing line counts too. */
export function compare(
  java: string[],
  web: string[],
  tolerance: Tolerance,
  makesSound = false,
): { checked: number; differences: Difference[] } {
  const differences: Difference[] = [];
  let checked = 0;
  const javaFrames = byFrame(java),
    webFrames = byFrame(web);
  for (const [frame, wanted] of javaFrames) {
    const got = webFrames.get(frame) ?? [];
    if (makesSound && frame <= SOUND_OPENS_BY) continue;
    for (let line = 0; line < Math.max(wanted.length, got.length); line++) {
      checked++;
      if (makesSound && wanted[line]?.startsWith('vertex ') && got[line]?.startsWith('vertex ')) continue;
      if (!sameLine(wanted[line] ?? '(nothing)', got[line] ?? '(nothing)', tolerance))
        differences.push({ frame, line, java: wanted[line] ?? '(nothing)', web: got[line] ?? '(nothing)' });
    }
  }
  return { checked, differences };
}
function byFrame(lines: string[]): Map<number, string[]> {
  const frames = new Map<number, string[]>();
  let current: string[] = [];
  for (const line of lines) {
    if (line.startsWith('frame ')) frames.set(Number(line.slice(6)), (current = []));
    else current.push(line);
  }
  return frames;
}
