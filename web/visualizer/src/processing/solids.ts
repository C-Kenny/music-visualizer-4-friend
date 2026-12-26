// Ready-made outlines: rectangles, ellipses, boxes, balls.
import { POLYGON, QUADS, TRIANGLES, TRIANGLE_FAN, TWO_PI } from './constants';
import type { CornerStyle, Outline } from './geometry';

const CURVE_STEPS = 20;

export function addRect(
  into: Outline,
  style: CornerStyle,
  x: number,
  y: number,
  width: number,
  height: number,
  ...rounding: number[]
): void {
  const [topLeft, topRight = topLeft, bottomRight = topLeft, bottomLeft = topLeft] = rounding;
  const right = x + width,
    bottom = y + height;
  if (!topLeft && !topRight && !bottomRight && !bottomLeft) {
    into.begin(QUADS);
    into.add(x, y, 0, 0, 0, style);
    into.add(right, y, 0, 0, 0, style);
    into.add(right, bottom, 0, 0, 0, style);
    into.add(x, bottom, 0, 0, 0, style);
    return;
  }
  into.begin(POLYGON);
  const most = Math.min(width / 2, height / 2);
  const corner = (cornerX: number, cornerY: number, radius: number, fromX: number, fromY: number, toX: number, toY: number) => {
    const r = Math.min(radius, most);
    into.add(cornerX + fromX * r, cornerY + fromY * r, 0, 0, 0, style);
    if (r <= 0) return;
    for (let step = 1; step <= CURVE_STEPS; step++) {
      const t = step / CURVE_STEPS;
      into.add(cornerX + fromX * r * (1 - t) ** 2 + toX * r * t * t, cornerY + fromY * r * (1 - t) ** 2 + toY * r * t * t, 0, 0, 0, style);
    }
  };
  corner(right, y, topRight, -1, 0, 0, 1);
  corner(right, bottom, bottomRight, 0, -1, -1, 0);
  corner(x, bottom, bottomLeft, 1, 0, 0, -1);
  corner(x, y, topLeft, 0, 1, 1, 0);
}

export function addEllipse(into: Outline, style: CornerStyle, x: number, y: number, width: number, height: number, corners: number): void {
  into.begin(POLYGON);
  const radiusX = width / 2,
    radiusY = height / 2;
  for (let i = 0; i < corners; i++) {
    const angle = (i * TWO_PI) / corners;
    into.add(x + radiusX + Math.cos(angle) * radiusX, y + radiusY + Math.sin(angle) * radiusY, 0, 0, 0, style);
  }
}

// Fan around the middle; `lines` says which corners the outline runs through.
export function addPie(
  into: Outline,
  style: CornerStyle,
  x: number,
  y: number,
  width: number,
  height: number,
  start: number,
  stop: number,
  corners: number,
  fromMiddle: boolean,
): void {
  into.begin(TRIANGLE_FAN);
  const radiusX = width / 2,
    radiusY = height / 2;
  if (fromMiddle) into.add(x + radiusX, y + radiusY, 0, 0, 0, style);
  const steps = Math.max(1, Math.ceil((corners * (stop - start)) / TWO_PI));
  for (let i = 0; i <= steps; i++) {
    const angle = start + ((stop - start) * i) / steps;
    into.add(x + radiusX + Math.cos(angle) * radiusX, y + radiusY + Math.sin(angle) * radiusY, 0, 0, 0, style);
  }
}

// Each face: which way it looks, then its corners as [x, y, z, u, v].
const BOX_FACES: [normal: number[], corners: number[][]][] = [
  [
    [0, 0, -1],
    [
      [-1, -1, -1, 0, 0],
      [-1, 1, -1, 0, 1],
      [1, 1, -1, 1, 1],
      [1, -1, -1, 1, 0],
    ],
  ],
  [
    [0, 0, 1],
    [
      [-1, 1, 1, 1, 1],
      [-1, -1, 1, 1, 0],
      [1, -1, 1, 0, 0],
      [1, 1, 1, 0, 1],
    ],
  ],
  [
    [1, 0, 0],
    [
      [1, -1, -1, 0, 0],
      [1, 1, -1, 0, 1],
      [1, 1, 1, 1, 1],
      [1, -1, 1, 1, 0],
    ],
  ],
  [
    [-1, 0, 0],
    [
      [-1, 1, -1, 1, 1],
      [-1, -1, -1, 1, 0],
      [-1, -1, 1, 0, 0],
      [-1, 1, 1, 0, 1],
    ],
  ],
  [
    [0, -1, 0],
    [
      [1, -1, -1, 1, 1],
      [1, -1, 1, 1, 0],
      [-1, -1, 1, 0, 0],
      [-1, -1, -1, 0, 1],
    ],
  ],
  [
    [0, 1, 0],
    [
      [-1, 1, -1, 0, 0],
      [-1, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [1, 1, -1, 1, 0],
    ],
  ],
];
export function addBox(into: Outline, style: CornerStyle, width: number, height: number, depth: number): void {
  into.begin(QUADS);
  for (const [normal, corners] of BOX_FACES) {
    into.normal(normal[0], normal[1], normal[2]);
    for (const [x, y, z, u, v] of corners) into.add((x * width) / 2, (y * height) / 2, (z * depth) / 2, u, v, style);
  }
}

export function addSphere(into: Outline, style: CornerStyle, radius: number, around: number, down: number): void {
  into.begin(TRIANGLES);
  const { places, order } = ball(around, down);
  for (const corner of order) {
    const x = places[corner * 3],
      y = places[corner * 3 + 1],
      z = places[corner * 3 + 2];
    into.normal(x, y, z);
    into.add(x * radius, y * radius, z * radius, 0, 0, style);
  }
}
const balls = new Map<string, { places: Float32Array; order: Uint32Array }>();
function ball(around: number, down: number) {
  const key = `${around} ${down}`;
  let made = balls.get(key);
  if (made) return made;
  const places: number[] = [];
  for (let row = 0; row <= down; row++) {
    const tilt = (Math.PI * row) / down;
    for (let column = 0; column < around; column++) {
      const angle = (TWO_PI * column) / around;
      places.push(Math.cos(angle) * Math.sin(tilt), -Math.cos(tilt), Math.sin(angle) * Math.sin(tilt));
    }
  }
  const order: number[] = [];
  for (let row = 0; row < down; row++) {
    for (let column = 0; column < around; column++) {
      const a = row * around + column,
        b = row * around + ((column + 1) % around);
      if (row > 0) order.push(a, a + around, b);
      if (row < down - 1) order.push(b, a + around, b + around);
    }
  }
  made = { places: Float32Array.from(places), order: Uint32Array.from(order) };
  balls.set(key, made);
  return made;
}
