// Resolve the physical stick buttons before scenes see any press edges.
// A tap resolves on release. A held single resolves after the chord window.
export class StickClicks {
  static readonly LEFT = 1;
  static readonly RIGHT = 2;
  static readonly BOTH = StickClicks.LEFT | StickClicks.RIGHT;
  static readonly WINDOW_MS = 125;
  pending = 0;
  started = 0;
  held = 0;
  consumed = false;
  toggle = false;

  reset(): void {
    this.pending = this.held = 0;
    this.consumed = this.toggle = false;
  }

  poll(left: boolean, right: boolean, now: number): number {
    const down = (left ? StickClicks.LEFT : 0) | (right ? StickClicks.RIGHT : 0);
    this.toggle = false;
    if (this.consumed) {
      if (down === 0) this.consumed = false;
      return 0;
    }
    // Once a single was delivered, never reinterpret that hold as a chord.
    this.held &= down;
    if (this.held !== 0) return (this.held = down);
    let tap = 0;
    if (this.pending !== 0 && (this.pending & down) === 0) {
      tap = this.pending;
      this.pending = 0;
    }
    if (down === StickClicks.BOTH) {
      this.consumed = this.toggle = true;
      this.pending = 0;
    } else if (down !== 0) {
      if (this.pending === 0) {
        this.pending = down;
        this.started = now;
      } else if (now - this.started >= StickClicks.WINDOW_MS) {
        this.held = this.pending;
        this.pending = 0;
      }
    }
    return tap | this.held;
  }
}
