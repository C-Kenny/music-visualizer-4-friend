// A shader and the values it was given. Compiling and drawing is the renderer's
// job; scenes only call set().
import { PImage } from './image';
import { PMatrix3D, PVector } from './matrix';

export type ShaderValue = number | boolean | Float32Array | Int32Array | PImage | PMatrix3D;
export interface Uniform {
  /** How many numbers: 1 for a float, 2 for a vec2... */
  size: number;
  value: number | number[] | Float32Array | PImage;
}

export class PShader {
  readonly uniforms = new Map<string, Uniform>();
  /** Called with each set(); the parity tests listen here. */
  static onSet: ((name: string, values: unknown[]) => void) | null = null;

  constructor(
    readonly fragment: string,
    readonly vertex: string | null = null,
    readonly name = 'shader',
  ) {}

  set(name: string, ...given: any[]): void {
    PShader.onSet?.(name, given);
    const [first] = given;
    let value: Uniform['value'];
    let size = given.length;
    if (first instanceof PVector) ((value = [first.x, first.y, first.z]), (size = 3));
    else if (first instanceof PMatrix3D) ((value = first.toColumns()), (size = 16));
    else if (first instanceof PImage) ((value = first), (size = 1));
    else if (typeof first === 'object') ((value = Float32Array.from(first as ArrayLike<number>)), (size = given[1] ?? 1));
    else value = given.length === 1 ? Number(first) : given.map(Number);
    this.uniforms.set(name, { size, value });
  }
}

// The desktop's shaders are old-style GLSL; browsers want GLSL ES 3.00.
// `isVertex`: vertex programs pass "varying" values out, fragment programs take them in.
export function toModernGlsl(source: string, isVertex: boolean): string {
  let text = source
    .replace(/^\s*#version.*$/gm, '')
    .replace(/^\s*#extension.*$/gm, '')
    .replace(/#ifdef GL_ES[\s\S]*?#endif/g, '')
    .replace(/^\s*precision\s+\w+\s+\w+\s*;/gm, '')
    .replace(/\btexture\b(?!2D|\s*\()/g, 'mainTexture')
    .replace(/\btexture2D(Lod)?\s*\(/g, (_, lod) => (lod ? 'textureLod(' : 'texture('))
    // three.js writes its own values into uniforms with these names.
    .replace(/\bprojectionMatrix\b/g, 'sketchProjection')
    .replace(/\bnormalMatrix\b/g, 'sketchNormals')
    .replace(/\battribute\b/g, 'in')
    .replace(/\bvarying\b/g, isVertex ? 'out' : 'in');
  if (!isVertex) text = 'out vec4 finalColor;\n' + text.replace(/\bgl_FragColor\b/g, 'finalColor');
  return 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\n' + text;
}
