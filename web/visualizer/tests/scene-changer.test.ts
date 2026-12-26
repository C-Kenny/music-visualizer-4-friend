import { describe, expect, it } from 'vitest';
import { SceneChanger } from '../src/browser/scene-changer';

class FakeScene {
  entered = 0;
  exited = 0;
  constructor(readonly id: number) {}
  onEnter(): void {
    this.entered++;
  }
  onExit(): void {
    this.exited++;
  }
}

function setUp() {
  const waiting = new Map<number, { finish: () => FakeScene; fail: () => void }>();
  const failures: number[] = [];
  const shown: number[] = [];
  const first = new FakeScene(1);
  const changer = new SceneChanger<FakeScene>({
    first: { id: 1, scene: first },
    load: (id) =>
      new Promise((resolve, reject) => {
        waiting.set(id, {
          finish: () => {
            const scene = new FakeScene(id);
            resolve(scene);
            return scene;
          },
          fail: () => reject(new Error('no network')),
        });
      }),
    changed: (id) => shown.push(id),
    failed: (id) => failures.push(id),
  });
  return { changer, waiting, failures, shown, first };
}

describe('SceneChanger', () => {
  it('keeps the old scene playing until the new one is entered', async () => {
    const { changer, waiting, first } = setUp();
    const change = changer.change(2);
    expect(changer.scene).toBe(first);
    expect(first.exited).toBe(0);
    const second = waiting.get(2)!.finish();
    await change;
    expect(changer.scene).toBe(second);
    expect([first.exited, second.entered]).toEqual([1, 1]);
  });

  it('shows only the last scene asked for, whatever order they load in', async () => {
    const { changer, waiting, shown, first } = setUp();
    const changes = [changer.step([1, 2, 3], 1), changer.step([1, 2, 3], 1)];
    const third = waiting.get(3)!.finish();
    const second = waiting.get(2)!.finish();
    await Promise.all(changes);
    expect(shown).toEqual([3]);
    expect(changer.scene).toBe(third);
    expect([first.exited, second.entered]).toEqual([1, 0]);
  });

  it('stays on the old scene when loading fails, and can try again', async () => {
    const { changer, waiting, failures, first } = setUp();
    const change = changer.change(2);
    waiting.get(2)!.fail();
    await change;
    expect(failures).toEqual([2]);
    expect(changer.scene).toBe(first);
    expect([first.exited, changer.wantedId]).toEqual([0, 1]);
    const again = changer.change(2);
    const second = waiting.get(2)!.finish();
    await again;
    expect(changer.scene).toBe(second);
  });

  it('cancels when asked to go back before the new scene is ready', async () => {
    const { changer, waiting, shown, first } = setUp();
    const change = changer.change(2);
    await changer.change(1);
    waiting.get(2)!.finish();
    await change;
    expect(shown).toEqual([]);
    expect(changer.scene).toBe(first);
  });
});
