// The few Java library calls the ported scenes still make, under one roof.
import { colorToHsb, hsbToColor } from './color';
export { JavaRandom } from './random';

export class StringBuilder {
  private text: string;
  constructor(first?: string | number) {
    this.text = typeof first === 'string' ? first : '';
  }
  append(more: unknown): this {
    this.text += String(more);
    return this;
  }
  insert(at: number, more: unknown): this {
    this.text = this.text.slice(0, at) + String(more) + this.text.slice(at);
    return this;
  }
  length(): number {
    return this.text.length;
  }
  setLength(size: number): void {
    this.text = this.text.slice(0, size);
  }
  charAt(at: number): string {
    return this.text[at];
  }
  deleteCharAt(at: number): this {
    this.text = this.text.slice(0, at) + this.text.slice(at + 1);
    return this;
  }
  reverse(): this {
    this.text = [...this.text].reverse().join('');
    return this;
  }
  toString(): string {
    return this.text;
  }
}

// A fraction inside text: Java prints 32-bit numbers with as few digits as
// needed and always a decimal point ("2.0", "0.1").
export function floatText(value: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity';
  const single = Math.fround(value);
  for (let digits = 1; digits <= 9; digits++) {
    const text = String(Number(single.toPrecision(digits)));
    if (Math.fround(Number(text)) === single) return Number.isInteger(Number(text)) ? Number(text).toFixed(1) : text;
  }
  return String(single);
}

// String.format for the patterns the scenes use: %d %s %f %x %c %b %%, with
// flags, width and places.
export function format(pattern: unknown, ...values: any[]): string {
  if (typeof pattern !== 'string') pattern = values.shift(); // String.format(Locale, ...)
  let next = 0;
  return (pattern as string).replace(
    /%([-+0, #]*)(\d+)?(?:\.(\d+))?([dsfxXcbe%n])/g,
    (_, flags: string, width: string, places: string, kind: string) => {
      if (kind === '%') return '%';
      if (kind === 'n') return '\n';
      const value = values[next++];
      let text: string;
      if (kind === 'f') text = Math.abs(value).toFixed(places === undefined ? 6 : Number(places));
      else if (kind === 'e') text = Math.abs(value).toExponential(places === undefined ? 6 : Number(places));
      else if (kind === 'd') text = String(Math.abs(Math.trunc(Number(value))));
      else if (kind === 'x' || kind === 'X') text = (value >>> 0).toString(16);
      else text = String(value);
      if (kind === 'X') text = text.toUpperCase();
      if (kind === 's' && places !== undefined) text = text.slice(0, Number(places));
      if (flags.includes(',')) text = text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      const sign = 'dfe'.includes(kind) ? (value < 0 ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') : '';
      const size = Number(width ?? 0);
      if (flags.includes('-')) return (sign + text).padEnd(size);
      return flags.includes('0') ? sign + text.padStart(size - sign.length, '0') : (sign + text).padStart(size);
    },
  );
}

type List = any[] | Float32Array | Int32Array | Uint8Array | Float64Array | Int16Array;
export function arraycopy(from: List, fromAt: number, to: List, toAt: number, count: number): void {
  if (from === to && fromAt < toAt) for (let i = count - 1; i >= 0; i--) to[toAt + i] = from[fromAt + i];
  else for (let i = 0; i < count; i++) to[toAt + i] = from[fromAt + i];
}
export function copyOf<T extends List>(list: T, size: number): T {
  const made: any = Array.isArray(list) ? new Array(size).fill(null) : new (list.constructor as any)(size);
  for (let i = 0; i < Math.min(size, list.length); i++) made[i] = list[i];
  return made;
}
export function sortRange(list: List, from: number, to: number): void {
  const part = Array.from(list.slice(from, to) as any).sort((a: any, b: any) => a - b);
  for (let i = 0; i < part.length; i++) list[from + i] = part[i] as any;
}
export const arraysEqual = (a: List, b: List) =>
  a === b || (a != null && b != null && a.length === b.length && Array.from(a as any[]).every((value, i) => value === b[i]));
export const listText = (list: List) => `[${Array.from(list as any[]).join(', ')}]`;
export function arrayHash(list: List): number {
  let hash = 1;
  for (const value of list as any[]) hash = (Math.imul(31, hash) + (value | 0)) | 0;
  return hash;
}

// Clocks and settings. Test mode is switched on by the parity tests.
export const environment = new Map<string, string>();
export const nanoTime = () => clock.nanos();
export const clock = { nanos: () => performance.now() * 1e6 };
export const getenv = (name: string): string => environment.get(name) ?? null;
export const getProperty = (name: string, otherwise: string = null): string => environment.get(name) ?? otherwise;

export const floorMod = (value: number, by: number) => ((value % by) + by) % by;
export const floorDiv = (value: number, by: number) => Math.floor(value / by);
export function parseInteger(text: string, base = 10): number {
  if (text == null || !/^[-+]?[0-9a-z]+$/i.test(text)) throw new Error(`not a whole number: ${text}`);
  const value = parseInt(text, base);
  if (Number.isNaN(value)) throw new Error(`not a whole number: ${text}`);
  return value;
}
export function parseReal(text: string): number {
  const value = Number(text);
  if (text == null || text.trim() === '' || Number.isNaN(value)) throw new Error(`not a number: ${text}`);
  return value;
}
export function bitCount(value: number): number {
  let count = 0;
  for (value >>>= 0; value; value &= value - 1) count++;
  return count;
}

export function shuffle(list: any[], random: { nextInt(bound: number): number }): void {
  for (let i = list.length; i > 1; i--) swap(list, i - 1, random.nextInt(i));
}
export function swap(list: any[], a: number, b: number): void {
  [list[a], list[b]] = [list[b], list[a]];
}
// Java's split() takes a pattern and drops empty parts at the end.
export function splitText(text: string, pattern: string | RegExp, limit = 0): string[] {
  const by = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
  if (limit > 0) {
    const parts: string[] = [];
    let rest = text;
    while (parts.length < limit - 1) {
      const found = by.exec(rest);
      if (!found) break;
      parts.push(rest.slice(0, found.index));
      rest = rest.slice(found.index + found[0].length);
    }
    return [...parts, rest];
  }
  const parts = text.split(by);
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}
export function textHash(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return hash;
}
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Set.add(): true when it was not there yet. */
export function addNew<T>(set: Set<T>, value: T): boolean {
  if (set.has(value)) return false;
  set.add(value);
  return true;
}
export function removeItem<T>(list: T[], value: T): boolean {
  const at = list.indexOf(value);
  if (at >= 0) list.splice(at, 1);
  return at >= 0;
}
export function removeIf<T>(list: T[], unwanted: (item: T) => boolean): boolean {
  let kept = 0;
  for (const item of list) if (!unwanted(item)) list[kept++] = item;
  const removed = kept < list.length;
  list.length = kept;
  return removed;
}
/** Map.remove(): the value that was there, or null. */
export function takeOut<K, V>(map: Map<K, V>, key: K): V | null {
  const value = map.get(key) ?? null;
  map.delete(key);
  return value;
}
export const classOf = (thing: object) => ({
  name: thing.constructor.name,
  getSimpleName: () => thing.constructor.name,
  getName: () => thing.constructor.name,
});

export const isLetter = (letter: string) => /\p{L}/u.test(letter);
export const isDigit = (letter: string) => /\d/.test(letter);
export const isLetterOrDigit = (letter: string) => /[\p{L}\d]/u.test(letter);
export const isUpperCase = (letter: string) => letter !== letter.toLowerCase();
export const isLowerCase = (letter: string) => letter !== letter.toUpperCase();
export const isWhitespace = (letter: string) => /\s/.test(letter);

export { hsbToColor as HSBtoRGB, colorToHsb as RGBtoHSB };
