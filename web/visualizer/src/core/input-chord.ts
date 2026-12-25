import { app } from './app';

/**
 * InputChord - generic chord/buffer helper for scene input.
 *
 * Buffers named input intents for a short window so near-simultaneous presses
 * can resolve as a chord (e.g. "moveFwd" + "jumpUp" → "jumpFwd"). Decouples
 * input edge detection from action firing.
 *
 * Usage:
 *   InputChord chord = new InputChord(3);
 *   chord.register("moveFwd", "jumpUp", "jumpFwd");
 *   ...
 *   if (stickFwdEdge)  chord.press("moveFwd");
 *   if (aJustPressed)  chord.press("jumpUp");
 *   for (String intent : chord.resolve()) {
 *     switch (intent) {
 *       case "moveFwd": tryMove(FWD); break;
 *       case "jumpUp":  tryJump(false); break;
 *       case "jumpFwd": tryJump(true); break;
 *     }
 *   }
 *
 * Notes:
 *  - Chord rules are checked before expiry, so a chord fires the moment both
 *    halves are present (no waiting for window to elapse).
 *  - Lone intents flush only after `windowFrames` frames, giving the partner
 *    time to arrive.
 *  - Re-pressing same intent within window just refreshes its timestamp.
 */
export class InputChord {
  window = 0;
  pending: Map<string, number> = new Map();
  rules: ChordRule[] = [];

  constructor(windowFrames: number) {
    this.window = windowFrames;
  }

  register(a: string, b: string, result: string): void {
    this.rules.push(new ChordRule(a, b, result));
  }

  press(intent: string): void {
    this.pending.set(intent, app.config.logicalFrameCount); // ticks: the window is the same length at any frame rate
  }

  has(intent: string): boolean {
    return this.pending.has(intent);
  }

  clear(): void {
    this.pending.clear();
  }

  /** Call once per frame after pressing. Returns intents ready to execute. */
  resolve(): string[] {
    const out: string[] = [];
    // Chord matches: fire as soon as both halves present.
    for (const r of this.rules) {
      if (this.pending.has(r.a) && this.pending.has(r.b)) {
        out.push(r.result);
        this.pending.delete(r.a);
        this.pending.delete(r.b);
      }
    }
    // Expired singles flush as standalone.
    for (const [button, pressedAt] of this.pending) {
      if (app.config.logicalFrameCount - pressedAt < this.window) continue;
      out.push(button);
      this.pending.delete(button);
    }
    return out;
  }
}

export class ChordRule {
  a!: string;
  b!: string;
  result!: string;
  constructor(a: string, b: string, r: string) {
    this.a = a;
    this.b = b;
    this.result = r;
  }
}
