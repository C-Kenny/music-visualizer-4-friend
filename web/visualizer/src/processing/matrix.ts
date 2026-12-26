// Processing's 3D matrix (row by row: m03, m13, m23 hold the shift) and vector.
export class PMatrix3D {
  m00 = 1;
  m01 = 0;
  m02 = 0;
  m03 = 0;
  m10 = 0;
  m11 = 1;
  m12 = 0;
  m13 = 0;
  m20 = 0;
  m21 = 0;
  m22 = 1;
  m23 = 0;
  m30 = 0;
  m31 = 0;
  m32 = 0;
  m33 = 1;

  constructor(from?: PMatrix3D | number, ...rest: number[]) {
    if (from instanceof PMatrix3D) this.set(from);
    else if (from !== undefined) this.set(from, ...rest);
  }

  reset(): void {
    this.set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  }
  set(
    from: PMatrix3D | number,
    m01 = 0,
    m02 = 0,
    m03 = 0,
    m10 = 0,
    m11 = 0,
    m12 = 0,
    m13 = 0,
    m20 = 0,
    m21 = 0,
    m22 = 0,
    m23 = 0,
    m30 = 0,
    m31 = 0,
    m32 = 0,
    m33 = 1,
  ): void {
    if (from instanceof PMatrix3D) {
      this.m00 = from.m00;
      this.m01 = from.m01;
      this.m02 = from.m02;
      this.m03 = from.m03;
      this.m10 = from.m10;
      this.m11 = from.m11;
      this.m12 = from.m12;
      this.m13 = from.m13;
      this.m20 = from.m20;
      this.m21 = from.m21;
      this.m22 = from.m22;
      this.m23 = from.m23;
      this.m30 = from.m30;
      this.m31 = from.m31;
      this.m32 = from.m32;
      this.m33 = from.m33;
      return;
    }
    this.m00 = from;
    this.m01 = m01;
    this.m02 = m02;
    this.m03 = m03;
    this.m10 = m10;
    this.m11 = m11;
    this.m12 = m12;
    this.m13 = m13;
    this.m20 = m20;
    this.m21 = m21;
    this.m22 = m22;
    this.m23 = m23;
    this.m30 = m30;
    this.m31 = m31;
    this.m32 = m32;
    this.m33 = m33;
  }
  get(): PMatrix3D {
    return new PMatrix3D(this);
  }

  // this = this x other: `other` happens first to a point.
  apply(o: PMatrix3D): void {
    const { m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23, m30, m31, m32, m33 } = this;
    this.m00 = m00 * o.m00 + m01 * o.m10 + m02 * o.m20 + m03 * o.m30;
    this.m01 = m00 * o.m01 + m01 * o.m11 + m02 * o.m21 + m03 * o.m31;
    this.m02 = m00 * o.m02 + m01 * o.m12 + m02 * o.m22 + m03 * o.m32;
    this.m03 = m00 * o.m03 + m01 * o.m13 + m02 * o.m23 + m03 * o.m33;
    this.m10 = m10 * o.m00 + m11 * o.m10 + m12 * o.m20 + m13 * o.m30;
    this.m11 = m10 * o.m01 + m11 * o.m11 + m12 * o.m21 + m13 * o.m31;
    this.m12 = m10 * o.m02 + m11 * o.m12 + m12 * o.m22 + m13 * o.m32;
    this.m13 = m10 * o.m03 + m11 * o.m13 + m12 * o.m23 + m13 * o.m33;
    this.m20 = m20 * o.m00 + m21 * o.m10 + m22 * o.m20 + m23 * o.m30;
    this.m21 = m20 * o.m01 + m21 * o.m11 + m22 * o.m21 + m23 * o.m31;
    this.m22 = m20 * o.m02 + m21 * o.m12 + m22 * o.m22 + m23 * o.m32;
    this.m23 = m20 * o.m03 + m21 * o.m13 + m22 * o.m23 + m23 * o.m33;
    this.m30 = m30 * o.m00 + m31 * o.m10 + m32 * o.m20 + m33 * o.m30;
    this.m31 = m30 * o.m01 + m31 * o.m11 + m32 * o.m21 + m33 * o.m31;
    this.m32 = m30 * o.m02 + m31 * o.m12 + m32 * o.m22 + m33 * o.m32;
    this.m33 = m30 * o.m03 + m31 * o.m13 + m32 * o.m23 + m33 * o.m33;
  }
  preApply(left: PMatrix3D): void {
    const product = left.get();
    product.apply(this);
    this.set(product);
  }

  translate(x: number, y: number, z = 0): void {
    this.m03 += x * this.m00 + y * this.m01 + z * this.m02;
    this.m13 += x * this.m10 + y * this.m11 + z * this.m12;
    this.m23 += x * this.m20 + y * this.m21 + z * this.m22;
    this.m33 += x * this.m30 + y * this.m31 + z * this.m32;
  }
  scale(x: number, y = x, z = x): void {
    this.m00 *= x;
    this.m01 *= y;
    this.m02 *= z;
    this.m10 *= x;
    this.m11 *= y;
    this.m12 *= z;
    this.m20 *= x;
    this.m21 *= y;
    this.m22 *= z;
    this.m30 *= x;
    this.m31 *= y;
    this.m32 *= z;
  }
  rotateX(angle: number): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    turn.set(1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1);
    this.apply(turn);
  }
  rotateY(angle: number): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    turn.set(c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1);
    this.apply(turn);
  }
  rotateZ(angle: number): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    turn.set(c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    this.apply(turn);
  }
  rotate(angle: number, x = 0, y = 0, z = 1): void {
    const length = Math.sqrt(x * x + y * y + z * z);
    if (length < 1e-4) return;
    x /= length;
    y /= length;
    z /= length;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;
    turn.set(
      t * x * x + c,
      t * x * y - s * z,
      t * x * z + s * y,
      0,
      t * x * y + s * z,
      t * y * y + c,
      t * y * z - s * x,
      0,
      t * x * z - s * y,
      t * y * z + s * x,
      t * z * z + c,
      0,
      0,
      0,
      0,
      1,
    );
    this.apply(turn);
  }
  shearX(angle: number): void {
    turn.set(1, Math.tan(angle), 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    this.apply(turn);
  }
  shearY(angle: number): void {
    turn.set(1, 0, 0, 0, Math.tan(angle), 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    this.apply(turn);
  }

  multX(x: number, y: number, z = 0, w = 1): number {
    return this.m00 * x + this.m01 * y + this.m02 * z + this.m03 * w;
  }
  multY(x: number, y: number, z = 0, w = 1): number {
    return this.m10 * x + this.m11 * y + this.m12 * z + this.m13 * w;
  }
  multZ(x: number, y: number, z = 0, w = 1): number {
    return this.m20 * x + this.m21 * y + this.m22 * z + this.m23 * w;
  }
  multW(x: number, y: number, z = 0, w = 1): number {
    return this.m30 * x + this.m31 * y + this.m32 * z + this.m33 * w;
  }
  mult(from: PVector, into: PVector = new PVector()): PVector {
    into.set(this.multX(from.x, from.y, from.z), this.multY(from.x, from.y, from.z), this.multZ(from.x, from.y, from.z));
    return into;
  }

  determinant(): number {
    const { m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23, m30, m31, m32, m33 } = this;
    return (
      (m00 * m11 - m01 * m10) * (m22 * m33 - m23 * m32) -
      (m00 * m12 - m02 * m10) * (m21 * m33 - m23 * m31) +
      (m00 * m13 - m03 * m10) * (m21 * m32 - m22 * m31) +
      (m01 * m12 - m02 * m11) * (m20 * m33 - m23 * m30) -
      (m01 * m13 - m03 * m11) * (m20 * m32 - m22 * m30) +
      (m02 * m13 - m03 * m12) * (m20 * m31 - m21 * m30)
    );
  }
  // False, and unchanged, when the matrix squashes space flat.
  invert(): boolean {
    const size = this.determinant();
    if (size === 0) return false;
    const { m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23, m30, m31, m32, m33 } = this;
    const a = m00 * m11 - m01 * m10,
      b = m00 * m12 - m02 * m10,
      c = m00 * m13 - m03 * m10;
    const d = m01 * m12 - m02 * m11,
      e = m01 * m13 - m03 * m11,
      f = m02 * m13 - m03 * m12;
    const g = m20 * m31 - m21 * m30,
      h = m20 * m32 - m22 * m30,
      i = m20 * m33 - m23 * m30;
    const j = m21 * m32 - m22 * m31,
      k = m21 * m33 - m23 * m31,
      l = m22 * m33 - m23 * m32;
    const by = 1 / size;
    this.set(
      (m11 * l - m12 * k + m13 * j) * by,
      (m02 * k - m01 * l - m03 * j) * by,
      (m31 * f - m32 * e + m33 * d) * by,
      (m22 * e - m21 * f - m23 * d) * by,
      (m12 * i - m10 * l - m13 * h) * by,
      (m00 * l - m02 * i + m03 * h) * by,
      (m32 * c - m30 * f - m33 * b) * by,
      (m20 * f - m22 * c + m23 * b) * by,
      (m10 * k - m11 * i + m13 * g) * by,
      (m01 * i - m00 * k - m03 * g) * by,
      (m30 * e - m31 * c + m33 * a) * by,
      (m21 * c - m20 * e - m23 * a) * by,
      (m11 * h - m10 * j - m12 * g) * by,
      (m00 * j - m01 * h + m02 * g) * by,
      (m31 * b - m30 * d - m32 * a) * by,
      (m20 * d - m21 * b + m22 * a) * by,
    );
    return true;
  }
  // How much lengths grow, as Processing judges it for stroke weights.
  lengthScale(): number {
    return Math.cbrt(Math.abs(this.determinant()));
  }

  // Column by column, as the graphics card wants it.
  toColumns(into = new Float32Array(16)): Float32Array {
    into[0] = this.m00;
    into[1] = this.m10;
    into[2] = this.m20;
    into[3] = this.m30;
    into[4] = this.m01;
    into[5] = this.m11;
    into[6] = this.m21;
    into[7] = this.m31;
    into[8] = this.m02;
    into[9] = this.m12;
    into[10] = this.m22;
    into[11] = this.m32;
    into[12] = this.m03;
    into[13] = this.m13;
    into[14] = this.m23;
    into[15] = this.m33;
    return into;
  }
}
const turn = new PMatrix3D();

export class PVector {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}

  static fromAngle(angle: number): PVector {
    return new PVector(Math.cos(angle), Math.sin(angle));
  }
  static add(a: PVector, b: PVector): PVector {
    return new PVector(a.x + b.x, a.y + b.y, a.z + b.z);
  }
  static sub(a: PVector, b: PVector): PVector {
    return new PVector(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  static mult(a: PVector, by: number): PVector {
    return new PVector(a.x * by, a.y * by, a.z * by);
  }
  static div(a: PVector, by: number): PVector {
    return new PVector(a.x / by, a.y / by, a.z / by);
  }
  static dist(a: PVector, b: PVector): number {
    return a.dist(b);
  }
  static dot(a: PVector, b: PVector): number {
    return a.dot(b);
  }
  static cross(a: PVector, b: PVector): PVector {
    return a.cross(b);
  }
  static lerp(a: PVector, b: PVector, part: number): PVector {
    return a.copy().lerp(b, part);
  }

  set(x: number | PVector, y = 0, z = 0): this {
    if (x instanceof PVector) return this.set(x.x, x.y, x.z);
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  copy(): PVector {
    return new PVector(this.x, this.y, this.z);
  }
  get(): PVector {
    return this.copy();
  }
  mag(): number {
    return Math.sqrt(this.magSq());
  }
  magSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  add(x: number | PVector, y = 0, z = 0): this {
    if (x instanceof PVector) return this.add(x.x, x.y, x.z);
    this.x += x;
    this.y += y;
    this.z += z;
    return this;
  }
  sub(x: number | PVector, y = 0, z = 0): this {
    if (x instanceof PVector) return this.sub(x.x, x.y, x.z);
    return this.add(-x, -y, -z);
  }
  mult(by: number): this {
    this.x *= by;
    this.y *= by;
    this.z *= by;
    return this;
  }
  div(by: number): this {
    this.x /= by;
    this.y /= by;
    this.z /= by;
    return this;
  }
  dist(to: PVector): number {
    return Math.sqrt((to.x - this.x) ** 2 + (to.y - this.y) ** 2 + (to.z - this.z) ** 2);
  }
  dot(x: PVector | number, y = 0, z = 0): number {
    return x instanceof PVector ? this.x * x.x + this.y * x.y + this.z * x.z : this.x * x + this.y * y + this.z * z;
  }
  cross(by: PVector): PVector {
    return new PVector(this.y * by.z - by.y * this.z, this.z * by.x - by.z * this.x, this.x * by.y - by.x * this.y);
  }
  normalize(): this {
    const length = this.mag();
    return length !== 0 && length !== 1 ? this.div(length) : this;
  }
  limit(longest: number): this {
    return this.magSq() > longest * longest ? this.normalize().mult(longest) : this;
  }
  setMag(length: number): this {
    return this.normalize().mult(length);
  }
  heading(): number {
    return Math.atan2(this.y, this.x);
  }
  rotate(angle: number): this {
    const { x, y } = this;
    this.x = x * Math.cos(angle) - y * Math.sin(angle);
    this.y = x * Math.sin(angle) + y * Math.cos(angle);
    return this;
  }
  lerp(to: PVector, part: number): this {
    this.x += (to.x - this.x) * part;
    this.y += (to.y - this.y) * part;
    this.z += (to.z - this.z) * part;
    return this;
  }
}
