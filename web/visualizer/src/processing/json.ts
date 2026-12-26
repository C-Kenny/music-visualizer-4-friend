// Processing's JSON objects, as thin wrappers around the browser's own.
type Plain = Record<string, any>;

export class JSONObject {
  constructor(readonly data: Plain = {}) {}
  static parse(text: string): JSONObject {
    return new JSONObject(JSON.parse(text));
  }
  hasKey(key: string): boolean {
    return key in this.data;
  }
  isNull(key: string): boolean {
    return this.data[key] == null;
  }
  keys(): string[] {
    return Object.keys(this.data);
  }
  getInt(key: string, otherwise = 0): number {
    return Math.trunc(this.data[key] ?? otherwise);
  }
  getFloat(key: string, otherwise = NaN): number {
    return Number(this.data[key] ?? otherwise);
  }
  getBoolean(key: string, otherwise = false): boolean {
    return Boolean(this.data[key] ?? otherwise);
  }
  getString(key: string, otherwise: string | null = null): string {
    return key in this.data ? String(this.data[key]) : otherwise!;
  }
  getJSONObject(key: string): JSONObject {
    return key in this.data ? new JSONObject(this.data[key]) : null!;
  }
  getJSONArray(key: string): JSONArray {
    return key in this.data ? new JSONArray(this.data[key]) : null!;
  }
  setInt(key: string, value: number): this {
    return this.put(key, value);
  }
  setFloat(key: string, value: number): this {
    return this.put(key, value);
  }
  setBoolean(key: string, value: boolean): this {
    return this.put(key, value);
  }
  setString(key: string, value: string): this {
    return this.put(key, value);
  }
  setJSONObject(key: string, value: JSONObject): this {
    return this.put(key, value.data);
  }
  setJSONArray(key: string, value: JSONArray): this {
    return this.put(key, value.data);
  }
  private put(key: string, value: unknown): this {
    this.data[key] = value;
    return this;
  }
  toString(): string {
    return JSON.stringify(this.data, null, 2);
  }
}

export class JSONArray {
  constructor(readonly data: any[] = []) {}
  static parse(text: string): JSONArray {
    return new JSONArray(JSON.parse(text));
  }
  size(): number {
    return this.data.length;
  }
  getInt(at: number): number {
    return Math.trunc(this.data[at]);
  }
  getFloat(at: number): number {
    return Number(this.data[at]);
  }
  getBoolean(at: number): boolean {
    return Boolean(this.data[at]);
  }
  getString(at: number): string {
    return String(this.data[at]);
  }
  getJSONObject(at: number): JSONObject {
    return new JSONObject(this.data[at]);
  }
  getJSONArray(at: number): JSONArray {
    return new JSONArray(this.data[at]);
  }
  getFloatArray(): Float32Array {
    return Float32Array.from(this.data, Number);
  }
  getStringArray(): string[] {
    return this.data.map(String);
  }
  get(at: number): unknown {
    const value = this.data[at];
    return Array.isArray(value) ? new JSONArray(value) : value !== null && typeof value === 'object' ? new JSONObject(value) : value;
  }
  append(value: any): this {
    this.data.push(value instanceof JSONObject || value instanceof JSONArray ? value.data : value);
    return this;
  }
  setJSONObject(at: number, value: JSONObject): this {
    this.data[at] = value.data;
    return this;
  }
  toString(): string {
    return JSON.stringify(this.data, null, 2);
  }
}
