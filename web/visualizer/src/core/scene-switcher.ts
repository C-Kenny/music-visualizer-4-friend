// Which scene comes next and when. A switch waits for the next beat, so scenes
// change with the music, but never longer than a second.
const LONGEST_WAIT_TICKS = 60;
const NOTHING = -1;

export class SceneSwitcher {
  /** What the bumpers step through. */
  activeOrder: number[] = [];
  favourites = new Set<number>();
  private waitingFor = NOTHING;
  private ticksWaited = 0;

  get isWaiting(): boolean {
    return this.waitingFor !== NOTHING;
  }

  goOnBeat(id: number): void {
    this.waitingFor = id;
    this.ticksWaited = 0;
  }
  goNow(id: number): void {
    this.waitingFor = id;
    this.ticksWaited = LONGEST_WAIT_TICKS;
  }

  /** Once per logic tick: the scene to show now, or null to stay. */
  tick(isBeat: boolean): number | null {
    if (!this.isWaiting || (!isBeat && this.ticksWaited++ < LONGEST_WAIT_TICKS)) return null;
    const id = this.waitingFor;
    this.waitingFor = NOTHING;
    return id;
  }

  /** `step` 1 is the next scene in the order, -1 the one before. */
  neighbour(id: number, step: number): number {
    const at = this.activeOrder.indexOf(id);
    const count = this.activeOrder.length;
    if (at < 0) return this.activeOrder[step > 0 ? 0 : count - 1] ?? id;
    return this.activeOrder[(at + step + count) % count];
  }
  nextScene(id: number): number {
    return this.neighbour(id, 1);
  }
}
