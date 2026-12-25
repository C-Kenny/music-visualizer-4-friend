// Replaces Game Control Plus / JInput with the browser's Gamepad API. Same
// fields and rules as Controller.pde: sticks -1..1 with a dead zone, buttons as
// held state, justPressed / justReleased true for exactly one logic tick.
// Hot-plugging, Xbox / PlayStation button names and calibration come free.
const DEAD_ZONE = 0.08;
const BUTTONS = {
  a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, back: 8, start: 9,
  leftStick: 10, rightStick: 11, dpadUp: 12, dpadDown: 13, dpadLeft: 14, dpadRight: 15,
};
const LEFT_TRIGGER = 6;

const outsideDeadZone = (value = 0) => (Math.abs(value) < DEAD_ZONE ? 0 : value);

export class Gamepad {
  constructor() {
    this.connected = false;
    this.held = {};
    this.previous = {};
    this.lx = this.ly = this.rx = this.ry = this.lt = 0;
  }

  read() {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = [...pads].find((candidate) => candidate?.connected && candidate.mapping === 'standard');
    this.connected = Boolean(pad);
    this.previous = this.held;
    this.held = {};
    if (!pad) return;
    [this.lx, this.ly, this.rx, this.ry] = [0, 1, 2, 3].map((axis) => outsideDeadZone(pad.axes[axis]));
    this.lt = pad.buttons[LEFT_TRIGGER]?.value ?? 0;
    for (const [name, index] of Object.entries(BUTTONS)) this.held[name] = pad.buttons[index]?.pressed ?? false;
  }

  justPressed(name) { return Boolean(this.held[name] && !this.previous[name]); }
  justReleased(name) { return Boolean(this.connected && !this.held[name] && this.previous[name]); }
}
