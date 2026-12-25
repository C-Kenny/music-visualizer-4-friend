// Processing's load functions. The files were fetched before the scene started
// (assets.ts), so these answer at once, or with null when a file does not exist.
import { assets } from './assets';
import { PImage } from './image';
import { JSONArray, JSONObject } from './json';
import { PShader } from './shader';
import { readObj, type PShape, type ShapeStyle } from './shape';

const PLAIN_STYLE: ShapeStyle = { fill: 0xffffffff | 0, stroke: null, weight: 1 } as unknown as ShapeStyle;

export const fileExists = (path: string) => assets.has(path);
export const loadBytes = (path: string) => assets.file(path);

export function loadStrings(path: string): string[] | null {
  const text = assets.text(path);
  if (text === null) return null;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** Everyone gets their own picture to change; the pixels are copied only then. */
export function loadImage(path: string): PImage | null {
  return assets.image(path);
}

export function loadShader(fragmentPath: string, vertexPath?: string): PShader {
  const fragment = assets.text(fragmentPath);
  const vertex = vertexPath ? assets.text(vertexPath) : null;
  if (fragment === null || (vertexPath && vertex === null)) throw new Error(`Shader not found: ${fragmentPath} ${vertexPath ?? ''}`);
  return new PShader(fragment, vertex, fragmentPath.replace(/^.*\//, ''));
}

export function loadShape(path: string): PShape | null {
  const text = assets.text(path);
  return text === null ? null : readObj(text, PLAIN_STYLE);
}

export function loadJSONObject(path: string): JSONObject | null {
  const text = assets.text(path);
  return text === null ? null : JSONObject.parse(text);
}
export function loadJSONArray(path: string): JSONArray | null {
  const text = assets.text(path);
  return text === null ? null : JSONArray.parse(text);
}
