import { app } from './app';
import { Controller } from './controller';
import { frameClock } from './frame-clock';

// The left stick as a D-pad for menus (startup screen, music menu, settings,
// the song window). A push past half way is one press; held up or down it
// repeats, like holding an arrow key. Read once per frame, however many menus
// ask. Only with a real pad connected: with none, the stick reads full left.
export class MenuStick {
  readonly PRESS_SHARE = 0.5; // how far to push for a press
  readonly RELEASE_SHARE = 0.3; // back under this counts as let go
  readonly REPEAT_DELAY_SECONDS = 0.4;
  readonly REPEAT_EVERY_SECONDS = 0.08;
  up = false; // pressed this frame
  down = false;
  left = false;
  right = false;
  moved = false; // pushed at all this frame (for idle checks)
  direction = 0; // 0 centre, 1 up, 2 down, 3 left, 4 right
  repeatIn = 0;
  frameRead = -1;

  update(c: Controller): void {
    if (this.frameRead === app.config.logicalFrameCount) return;
    this.frameRead = app.config.logicalFrameCount;
    this.up = this.down = this.left = this.right = this.moved = false;
    if (c == null || !c.isConnected()) {
      this.direction = 0;
      return;
    }
    const x = (c.lx / Math.max(1, app.width)) * 2 - 1;
    const y = (c.ly / Math.max(1, app.height)) * 2 - 1;
    const pushed = Math.max(Math.abs(x), Math.abs(y));
    this.moved = pushed > this.RELEASE_SHARE;
    let now = 0;
    if (pushed >= (this.direction === 0 ? this.PRESS_SHARE : this.RELEASE_SHARE))
      now = Math.abs(y) >= Math.abs(x) ? (y < 0 ? 1 : 2) : x < 0 ? 3 : 4;
    if (now !== this.direction) {
      this.direction = now;
      this.repeatIn = this.REPEAT_DELAY_SECONDS;
      this.press(now);
      return;
    }
    if (this.direction === 1 || this.direction === 2) {
      this.repeatIn -= frameClock.frameSeconds;
      if (this.repeatIn <= 0) {
        this.repeatIn = this.REPEAT_EVERY_SECONDS;
        this.press(this.direction);
      }
    }
  }

  press(d: number): void {
    this.up = d === 1;
    this.down = d === 2;
    this.left = d === 3;
    this.right = d === 4;
  }
}

export const menuStick = new MenuStick();

// D-pad or left stick, for menus.
export function menuUp(c: Controller): boolean {
  menuStick.update(c);
  return c.dpadUpJustPressed || menuStick.up;
}
export function menuDown(c: Controller): boolean {
  menuStick.update(c);
  return c.dpadDownJustPressed || menuStick.down;
}
export function menuLeft(c: Controller): boolean {
  menuStick.update(c);
  return c.dpadLeftJustPressed || menuStick.left;
}
export function menuRight(c: Controller): boolean {
  menuStick.update(c);
  return c.dpadRightJustPressed || menuStick.right;
}
