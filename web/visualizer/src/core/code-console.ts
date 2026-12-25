import type { PGraphics } from '../processing/index';
import { LiveText } from './live-text';

interface LiveCode {
  draw(pg: PGraphics, t: number, bass: number, mid: number, high: number): void;
}

const CLASS_NAME = /class\s+([A-Za-z_]\w*)/;
const STARTER = `class LiveCode {
  phase = 0;

  draw(pg, t, bass, mid, high) {
    pg.background(0);
    const w = pg.width, h = pg.height;
    this.phase += 0.02 + bass * 0.2;
    pg.noStroke();
    const rings = 24;
    for (let i = 0; i < rings; i++) {
      const r = Math.min(w, h) * 0.45 * (i + 1) / rings;
      const a = this.phase + i * 0.3;
      const x = w * 0.5 + Math.cos(a) * r * mid;
      const y = h * 0.5 + Math.sin(a) * r * mid;
      const size = 8 + bass * 80 + high * 40;
      pg.fill(
        128 + 127 * Math.sin(a + bass * 4),
        128 + 127 * Math.sin(a * 1.3 + mid * 3),
        128 + 127 * Math.sin(a * 0.7 + high * 5),
        200);
      pg.ellipse(x, y, size, size);
    }
  }
}
`;

/** The live scene: a JavaScript class with a draw() method, typed in by the person at the keyboard. */
export class CodeConsole extends LiveText<LiveCode> {
  private name = '?';

  protected starter(): string {
    return STARTER;
  }
  protected compile(text: string): LiveCode {
    const name = CLASS_NAME.exec(text)?.[1];
    if (!name) throw new Error('no `class X` found');
    // The performer's own code from their own editor, the point of this scene.
    const code: LiveCode = new Function(`${text}\nreturn new ${name}();`)();
    if (typeof code.draw !== 'function') throw new Error(`class ${name} needs a method:\n  draw(pg, t, bass, mid, high)`);
    this.name = name;
    return code;
  }
  invokeDraw(pg: PGraphics, t: number, bass: number, mid: number, high: number): void {
    this.lastGood?.draw(pg, t, bass, mid, high);
  }
  hasInstance(): boolean {
    return this.lastGood !== null;
  }
  className(): string {
    return this.name;
  }
}
