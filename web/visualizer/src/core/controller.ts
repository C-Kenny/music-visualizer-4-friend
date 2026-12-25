// The gamepad as scenes read it: sticks in picture units, buttons as held /
// just pressed / just released. What drives it (a real gamepad, the on-screen
// sticks, a test) is set through `state`, once per logic tick.
import { app } from './app';
import { StickClicks } from './stick-clicks';

const DEAD_ZONE = 0.08;

export interface PadState {
  connected: boolean;
  /** -1 to 1. */
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  /** 0 to 1. */
  leftTrigger: number;
  rightTrigger: number;
  a: boolean;
  b: boolean;
  x: boolean;
  y: boolean;
  back: boolean;
  start: boolean;
  leftBumper: boolean;
  rightBumper: boolean;
  leftStick: boolean;
  rightStick: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}
export const IDLE_PAD: Readonly<PadState> = {
  connected: false,
  leftX: 0,
  leftY: 0,
  rightX: 0,
  rightY: 0,
  leftTrigger: 0,
  rightTrigger: 0,
  a: false,
  b: false,
  x: false,
  y: false,
  back: false,
  start: false,
  leftBumper: false,
  rightBumper: false,
  leftStick: false,
  rightStick: false,
  up: false,
  down: false,
  left: false,
  right: false,
};

export class Controller {
  lx = 0;
  ly = 0;
  rx = 0;
  ry = 0;
  lt = 0;
  rt = 0;

  /** Right trigger minus left, as pads report it that share one axis for both. */
  triggerAxis = 0;

  // Held now.
  aButton = false;
  bButton = false;
  xButton = false;
  yButton = false;
  backButton = false;
  startButton = false;
  lbButton = false;
  rbButton = false;
  dpadUpHeld = false;
  dpadDownHeld = false;
  dpadLeftHeld = false;
  dpadRightHeld = false;
  leftStickClickButton = false;
  rightStickClickButton = false;

  // True for one tick.
  aJustPressed = false;
  bJustPressed = false;
  xJustPressed = false;
  yJustPressed = false;
  backJustPressed = false;
  startJustPressed = false;
  lbJustPressed = false;
  rbJustPressed = false;
  leftStickClickJustPressed = false;
  rightStickClickJustPressed = false;
  dpadUpJustPressed = false;
  dpadDownJustPressed = false;
  dpadLeftJustPressed = false;
  dpadRightJustPressed = false;
  aJustReleased = false;
  bJustReleased = false;
  xJustReleased = false;
  yJustReleased = false;
  backJustReleased = false;
  startJustReleased = false;
  lbJustReleased = false;
  rbJustReleased = false;
  leftStickClickJustReleased = false;
  rightStickClickJustReleased = false;
  dpadUpJustReleased = false;
  dpadDownJustReleased = false;
  dpadLeftJustReleased = false;
  dpadRightJustReleased = false;

  // Set by a scene that used the button in a combination, so its own action is skipped on release.
  aWasChorded = false;
  bWasChorded = false;
  xWasChorded = false;
  yWasChorded = false;
  backWasChorded = false;
  startWasChorded = false;
  lbWasChorded = false;
  rbWasChorded = false;
  l3WasChorded = false;
  r3WasChorded = false;
  dUpWasChorded = false;
  dDownWasChorded = false;
  dLeftWasChorded = false;
  dRightWasChorded = false;

  readonly stickClicks = new StickClicks();
  private connected = false;

  constructor() {
    this.centreSticks();
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** True if all of them are held. */
  chord(...buttons: boolean[]): boolean {
    return buttons.length >= 2 && buttons.every(Boolean);
  }

  centreSticks(): void {
    this.lx = this.rx = app.width / 2;
    this.ly = this.ry = app.height / 2;
  }

  read(pad: PadState, nowMillis: number): void {
    this.connected = pad.connected;
    this.lx = onPicture(pad.leftX, app.width);
    this.ly = onPicture(pad.leftY, app.height);
    this.rx = onPicture(pad.rightX, app.width);
    this.ry = onPicture(pad.rightY, app.height);
    this.lt = pad.leftTrigger < DEAD_ZONE ? 0 : Math.min(1, pad.leftTrigger);
    this.rt = pad.rightTrigger < DEAD_ZONE ? 0 : Math.min(1, pad.rightTrigger);
    this.triggerAxis = this.rt - this.lt;
    const clicks = this.stickClicks.poll(pad.leftStick, pad.rightStick, nowMillis);
    this.button('aButton', 'aJustPressed', 'aJustReleased', 'aWasChorded', pad.a);
    this.button('bButton', 'bJustPressed', 'bJustReleased', 'bWasChorded', pad.b);
    this.button('xButton', 'xJustPressed', 'xJustReleased', 'xWasChorded', pad.x);
    this.button('yButton', 'yJustPressed', 'yJustReleased', 'yWasChorded', pad.y);
    this.button('backButton', 'backJustPressed', 'backJustReleased', 'backWasChorded', pad.back);
    this.button('startButton', 'startJustPressed', 'startJustReleased', 'startWasChorded', pad.start);
    this.button('lbButton', 'lbJustPressed', 'lbJustReleased', 'lbWasChorded', pad.leftBumper);
    this.button('rbButton', 'rbJustPressed', 'rbJustReleased', 'rbWasChorded', pad.rightBumper);
    this.button(
      'leftStickClickButton',
      'leftStickClickJustPressed',
      'leftStickClickJustReleased',
      'l3WasChorded',
      (clicks & StickClicks.LEFT) !== 0,
    );
    this.button(
      'rightStickClickButton',
      'rightStickClickJustPressed',
      'rightStickClickJustReleased',
      'r3WasChorded',
      (clicks & StickClicks.RIGHT) !== 0,
    );
    this.button('dpadUpHeld', 'dpadUpJustPressed', 'dpadUpJustReleased', 'dUpWasChorded', pad.up);
    this.button('dpadDownHeld', 'dpadDownJustPressed', 'dpadDownJustReleased', 'dDownWasChorded', pad.down);
    this.button('dpadLeftHeld', 'dpadLeftJustPressed', 'dpadLeftJustReleased', 'dLeftWasChorded', pad.left);
    this.button('dpadRightHeld', 'dpadRightJustPressed', 'dpadRightJustReleased', 'dRightWasChorded', pad.right);
  }

  private button(held: Flag, pressed: Flag, released: Flag, chorded: Flag, isDown: boolean): void {
    const wasDown = this[held];
    this[held] = isDown;
    this[pressed] = isDown && !wasDown;
    this[released] = !isDown && wasDown;
    if (this[pressed]) this[chorded] = false;
  }
}

/** The names of the controller's on/off values. */
type Flag = { [Name in keyof Controller]: Controller[Name] extends boolean ? Name : never }[keyof Controller];

const onPicture = (stick: number, size: number) => ((Math.abs(stick) < DEAD_ZONE ? 0 : stick) + 1) * (size / 2);
