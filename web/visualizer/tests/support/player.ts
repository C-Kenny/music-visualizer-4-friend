// A made-up player: sticks, buttons and keys over time.
// The same formulas are in parity/TraceRun.java.
import type { Controller } from '../../src/core/controller';
import type { IScene } from '../../src/core/i-scene';

const KEYS = 'rabxyhjkvcnm<>-+12345[] ';
const TICKS_PER_STEP = 12;
const HELD_TICKS = 3;
const KEY_TICK = 6;
const BUTTONS = ['a', 'b', 'x', 'y', 'dpadUp', 'dpadRight', 'dpadDown', 'dpadLeft', 'leftStickClick', 'rightStickClick'] as const;

export function play(c: Controller, scene: IScene, tick: number, width: number, height: number): void {
  c.lx = width * (0.5 + 0.4 * Math.sin(tick / 40));
  c.ly = height * (0.5 + 0.4 * Math.sin(tick / 55 + 1));
  c.rx = width * (0.5 + 0.4 * Math.sin(tick / 33 + 2));
  c.ry = height * (0.5 + 0.4 * Math.sin(tick / 47 + 3));
  c.lt = Math.max(0, Math.sin(tick / 60));
  c.rt = Math.max(0, Math.sin(tick / 45 + 1));
  const step = Math.floor(tick / TICKS_PER_STEP);
  const inStep = tick % TICKS_PER_STEP;
  BUTTONS.forEach((button, i) => {
    const isOn = i === step % BUTTONS.length;
    const held = button.startsWith('dpad') ? `${button}Held` : `${button}Button`;
    Object.assign(c, {
      [held]: isOn && inStep < HELD_TICKS,
      [`${button}JustPressed`]: isOn && inStep === 0,
      [`${button}JustReleased`]: isOn && inStep === HELD_TICKS,
    });
  });
  scene.applyController(c);
  if (inStep === KEY_TICK) scene.handleKey(KEYS[step % KEYS.length]);
}
