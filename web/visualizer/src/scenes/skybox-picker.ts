import { assets } from '../processing/assets';
import { app } from '../core/app';
import { ease, stepAt60 } from '../core/frame-clock';
import { AUTO_SKYBOX_NAMES, SKYBOX_FOLDER, loadSkyboxByName } from '../core/procedural-skybox';
import { Skybox } from '../core/skybox';
import { BLEND, PGraphics, int, lerp, println, sin } from '../processing/index';

/**
 * SkyboxPicker - lightweight skybox-cycling helper for individual scenes.
 *
 * Holds one active Skybox at a time (loaded on cycle).
 * Index 0 = none.  Indices 1..N = discovered cubemap directories.
 *
 * Discovery: scans media/skyboxes/ at construction time and includes any
 * subdirectory that contains px.png (all 6 faces assumed present).
 *
 * Pattern A (3D buf with camera): call draw3D(buf) after buf.camera+perspective, before geometry.
 * Pattern B (2D/direct pg):       call drawBg2D(pg) to replace pg.background().
 *
 * Key binding convention: s = next sky, S = prev sky
 * Controller: dpad right = next, dpad left = prev
 */

// ── Top-level helper - list every available cubemap ─────────────────────────
// The generated auto_* ones (pure code), then packs the venue put in skyboxes/.
// No pack ships with the app: their licences are unclear.
export function discoverSkyboxNames(): string[] {
  const packs = assets
    .list(SKYBOX_FOLDER)
    .filter((path) => path.endsWith('/px.png'))
    .map((path) => path.split('/').at(-2));
  return [...AUTO_SKYBOX_NAMES, ...packs];
}

// ─────────────────────────────────────────────────────────────────────────────

export class SkyboxPicker {
  NAMES!: string[];

  box: Skybox = null;
  idx = 0; // 0 = none
  rotX = 0.15; // animated drift for 2D mode
  rotY = 0;

  constructor() {
    const dirs = discoverSkyboxNames();
    this.NAMES = new Array<string>(dirs.length + 1).fill(null);
    this.NAMES[0] = 'none';
    for (let i = 0; i < dirs.length; i++) this.NAMES[i + 1] = dirs[i];
  }

  next(): void {
    this._setIdx(this.idx + 1);
  }
  prev(): void {
    this._setIdx(this.idx - 1);
  }
  active(): boolean {
    return this.idx > 0;
  }
  label(): string {
    return this.NAMES[this.idx];
  }

  // Pattern A: draw directly into 3D buf. Call after camera+perspective, before geometry.
  // Skybox.draw uses DISABLE_DEPTH_TEST so it is always rendered behind everything.
  draw3D(buf: PGraphics): void {
    if (this.box == null || !this.box.loaded) return;
    this.box.draw(buf);
  }

  // Pattern B: draw as animated 2D-style background onto pg.
  // Replaces pg.background(). Returns true if drawn (caller skips own bg call).
  drawBg2D(pg: PGraphics): boolean {
    if (this.box == null || !this.box.loaded) return false;
    this.rotY += stepAt60(0.0008 + app.analyzer.bass * 0.002);
    this.rotX = lerp(this.rotX, 0.15 + sin(this.rotY * 0.4) * 0.08, ease(0.02));
    pg.background(0);
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));
    pg.rotateX(this.rotX);
    pg.rotateY(this.rotY);
    this.box.draw(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
    return true;
  }

  _setIdx(newIdx: number): void {
    const total = this.NAMES.length;
    newIdx = ((newIdx % total) + total) % total;
    if (newIdx === this.idx) return;
    this.idx = newIdx;
    if (this.idx === 0) {
      this.box = null;
      return;
    }
    this.box = new Skybox();
    loadSkyboxByName(this.box, this.NAMES[this.idx]);
  }
}
