// Port of FrameClock.pde and the fixed 60 Hz loop in drawFrame(): audio, input
// and threshold reactions run on logic ticks, motion runs on elapsed time, so a
// 60, 90 or 120 Hz phone shows the same movement.
export const TICKS_PER_SECOND = 60;
const TICK_SECONDS = 1 / TICKS_PER_SECOND;
const LONGEST_FRAME_SECONDS = 1 / 15;
const LONG_PAUSE_SECONDS = 0.1;
// Enough to keep up at 15 fps. The desktop stops at 2 because it would analyse
// the same sound again; here every sound block is counted exactly once.
const MOST_TICKS_PER_FRAME = 4;

export class FrameClock {
  constructor() {
    this.ticks = 0; // logicalFrameCount on the desktop
    this.frameSeconds = TICK_SECONDS;
    this.sceneSeconds = 0;
    this.unspentSeconds = 0;
    this.lastFrameSeconds = null;
  }

  // Returns how many logic ticks to run before drawing this frame.
  beginFrame(nowSeconds) {
    const elapsed = this.lastFrameSeconds === null ? TICK_SECONDS : nowSeconds - this.lastFrameSeconds;
    this.lastFrameSeconds = nowSeconds;
    this.frameSeconds = Math.max(0, Math.min(elapsed, LONGEST_FRAME_SECONDS));
    this.sceneSeconds += this.frameSeconds;
    // After a long pause (tab hidden, phone locked) continue, do not catch up.
    this.unspentSeconds += elapsed > LONG_PAUSE_SECONDS ? TICK_SECONDS : Math.min(elapsed, MOST_TICKS_PER_FRAME * TICK_SECONDS);
    const due = Math.floor(this.unspentSeconds / TICK_SECONDS + 1e-6);
    this.unspentSeconds = Math.max(0, this.unspentSeconds - due * TICK_SECONDS);
    return due;
  }

  // x += stepAt60(s) moves as far per second as x += s did per 60 fps frame.
  stepAt60(perFrameAt60) { return perFrameAt60 * this.frameSeconds * TICKS_PER_SECOND; }

  // Drop-in for frameCount in motion formulas.
  get animationFrames() { return this.sceneSeconds * TICKS_PER_SECOND; }
}
