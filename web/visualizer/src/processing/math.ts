// Processing's maths and text helpers. Processing keeps fractions in 32 bits and
// JavaScript in 64. Most scenes cannot tell, but simulations and tie-breaks can:
// one last digit decides which way a swarm turns. So these functions take and
// return 32-bit numbers, as on the desktop.
import { DEG_TO_RAD, RAD_TO_DEG } from './constants';

const { fround } = Math;
export const { abs, floor, ceil } = Math;
export const sin = (angle: number) => fround(Math.sin(fround(angle)));
export const cos = (angle: number) => fround(Math.cos(fround(angle)));
export const tan = (angle: number) => fround(Math.tan(fround(angle)));
export const asin = (value: number) => fround(Math.asin(fround(value)));
export const acos = (value: number) => fround(Math.acos(fround(value)));
export const atan = (value: number) => fround(Math.atan(fround(value)));
export const atan2 = (y: number, x: number) => fround(Math.atan2(fround(y), fround(x)));
export const sqrt = (value: number) => fround(Math.sqrt(fround(value)));
export const pow = (value: number, power: number) => fround(Math.pow(fround(value), fround(power)));
export const exp = (power: number) => fround(Math.exp(fround(power)));
export const log = (value: number) => fround(Math.log(fround(value)));
export const radians = (degrees: number) => degrees * DEG_TO_RAD;
export const degrees = (radians: number) => radians * RAD_TO_DEG;
export const sq = (value: number) => value * value;

// Java's float comparison: min(a, b, c) and min(list).
const all = (values: (number | ArrayLike<number>)[]) => (typeof values[0] === 'number' ? values : values[0]) as ArrayLike<number>;
export function min(...values: (number | ArrayLike<number>)[]): number {
  const list = all(values);
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (list[i] < best) best = list[i];
  return best;
}
export function max(...values: (number | ArrayLike<number>)[]): number {
  const list = all(values);
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (list[i] > best) best = list[i];
  return best;
}

export const constrain = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);
export const lerp = (from: number, to: number, part: number) => fround(fround(from) + fround(fround(to - from) * fround(part)));
export const norm = (value: number, from: number, to: number) => (value - from) / (to - from);
export const map = (value: number, from1: number, to1: number, from2: number, to2: number) =>
  fround(from2 + (to2 - from2) * ((value - from1) / (to1 - from1)));
export const mag = (x: number, y: number, z = 0) => fround(Math.sqrt(x * x + y * y + z * z));

export function dist(x1: number, y1: number, x2: number, y2: number): number;
export function dist(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): number;
export function dist(a: number, b: number, c: number, d: number, e?: number, f?: number): number {
  if (f === undefined) return fround(Math.sqrt((c - a) * (c - a) + (d - b) * (d - b)));
  return fround(Math.sqrt((d - a) * (d - a) + (e - b) * (e - b) + (f - c) * (f - c)));
}

// Java's (int) cast: towards zero, clamped to 32 bits, not-a-number is 0.
export function int(value: number | string | boolean): number {
  if (typeof value === 'number') {
    if (value >= 2147483647) return 2147483647;
    return value <= -2147483648 ? -2147483648 : value | 0;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  const read = parseInt(value, 10);
  return Number.isNaN(read) ? 0 : read;
}
export const float = (value: string | number) => (typeof value === 'number' ? value : parseFloat(value));

// Java's Math.round: halves go up, also for negative numbers.
export const round = (value: number) => Math.floor(value + 0.5);

export function str(value: unknown): string;
export function str(value: ArrayLike<number>): string[];
export function str(value: any): any {
  return typeof value === 'object' && value !== null && 'length' in value ? Array.from(value, String) : String(value);
}

// nf(7, 3) is "007"; nf(1.5, 2, 2) is "01.50"; nf(1.25, 0, 1) is "1.3".
const MOST_DIGITS = 3;
export function nf(value: number, left = 0, right?: number): string {
  if (right === undefined) {
    const digits = Number.isInteger(value) || left > 0 ? String(Math.trunc(Math.abs(value))) : String(Math.abs(value));
    return (value < 0 ? '-' : '') + digits.padStart(left, '0');
  }
  // Java rounds halves to the even digit here, on the 32-bit value.
  // `right` 0 means "as needed, at most three" to Processing.
  const text =
    right > 0 ? halfEven(Math.abs(Math.fround(value)), right) : halfEven(Math.abs(Math.fround(value)), MOST_DIGITS).replace(/\.?0+$/, '');
  const [whole, part] = text.split('.');
  const sign = value < 0 ? '-' : '';
  return sign + whole.padStart(left, '0') + (part ? '.' + part : '');
}
function halfEven(value: number, places: number): string {
  const scaled = value * 10 ** places;
  const down = Math.floor(scaled);
  const half = scaled - down === 0.5;
  if (!half) return value.toFixed(places);
  return ((down % 2 === 0 ? down : down + 1) / 10 ** places).toFixed(places);
}
export const nfp = (value: number, left: number, right?: number) => (value < 0 ? '' : '+') + nf(value, left, right);

export const join = (parts: ArrayLike<string | number>, between: string) => Array.from(parts as ArrayLike<string>).join(between);
export const split = (text: string, at: string) => text.split(at);
export const splitTokens = (text: string, at = ' \t\n\r\f') => {
  const parts: string[] = [];
  let part = '';
  for (const letter of text) {
    if (!at.includes(letter)) part += letter;
    else if (part) (parts.push(part), (part = ''));
  }
  if (part) parts.push(part);
  return parts;
};
export const trim = (text: string) => text.trim();
export function sort<T extends string[] | Float32Array | Int32Array>(list: T): T {
  return list.slice().sort() as T;
}
export const println = (...parts: unknown[]) => console.debug(...parts);

export const year = () => new Date().getFullYear();
export const month = () => new Date().getMonth() + 1;
export const day = () => new Date().getDate();
export const hour = () => new Date().getHours();
export const minute = () => new Date().getMinutes();
export const second = () => new Date().getSeconds();
