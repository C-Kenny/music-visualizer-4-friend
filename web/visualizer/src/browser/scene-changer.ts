// Changes scenes without ever drawing one that is not ready. Loading takes a
// moment (download, shaders, meshes), so the old scene keeps playing until the
// new one is complete, and when several are asked for quickly only the last wins.
interface Playable {
  onEnter(): void;
  onExit(): void;
}

export interface SceneChangerOptions<S extends Playable> {
  first: { id: number; scene: S };
  load: (id: number) => Promise<S>;
  /** Runs between the old scene's onExit and the new one's onEnter. */
  changed: (id: number, scene: S) => void;
  failed: (id: number, error: unknown) => void;
}

export class SceneChanger<S extends Playable> {
  /** The scene to draw: always loaded and entered. */
  scene: S;
  /** The scene on its way, or the current one. Steps count from here. */
  wantedId: number;
  private currentId: number;

  constructor(private readonly options: SceneChangerOptions<S>) {
    this.scene = options.first.scene;
    this.currentId = this.wantedId = options.first.id;
  }

  async change(id: number): Promise<void> {
    if (id < 0 || id === this.wantedId) return;
    this.wantedId = id;
    if (id === this.currentId) return; // back again before the other one loaded
    let next: S;
    try {
      next = await this.options.load(id);
    } catch (error) {
      if (this.wantedId === id) this.wantedId = this.currentId;
      this.options.failed(id, error);
      return;
    }
    if (this.wantedId !== id || this.currentId === id) return;
    this.scene.onExit();
    this.currentId = id;
    this.options.changed(id, next);
    next.onEnter();
    this.scene = next;
  }

  step(order: readonly number[], direction: number): Promise<void> {
    const at = order.indexOf(this.wantedId);
    return this.change(order[(at < 0 ? 0 : at + direction + order.length) % order.length]);
  }
}
