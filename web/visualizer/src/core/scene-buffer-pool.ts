import { app } from './app';
import { PGraphics } from '../processing/index';

// Shared off-screen buffers for scenes that draw into their own PGraphics.
//
// Why: a scene that does createGraphics() in onEnter() and dispose() in
// onExit() makes a fresh GPU buffer on every visit. dispose() frees the
// framebuffer and its textures, but Processing frees the rest of an
// off-screen renderer (vertex buffers, its GL context state) only when the
// Java object is garbage collected, and the heap is too quiet for that to
// happen often. Over a long show that is tens of MB per round of scenes.
//
// The pool keeps one buffer per (size, renderer, smoothing) and lends it out.
// Only one scene draws live at a time (the outgoing scene of a transition is
// a frozen snapshot), so a handful of buffers serves every scene, and the
// memory is the same as one scene holding its own buffer while on screen.
//
//   onEnter():  buf = sceneBuffers.borrow(this, buf, w, h, P3D, 4);
//   drawScene(): buf = sceneBuffers.borrow(this, buf, pg.width, pg.height, P3D, 4);
//   onExit():   sceneBuffers.release(buf); buf = null;
//
// borrow() is cheap when the scene already holds a matching buffer, so it can
// sit at the top of drawScene() to follow a window resize.

export const POOL_NO_SMOOTH = 0;

export class SceneBufferPool {
  // Free buffers, waiting for a scene to borrow them.
  idle: PGraphics[] = [];
  // Buffers a scene holds right now, with what they were made as.
  made = new Map<PGraphics, string>();
  lentTo = new Map<PGraphics, any>();

  keyOf(w: number, h: number, renderer: string, smoothLevel: number): string {
    return w + 'x' + h + ' ' + renderer + ' smooth' + smoothLevel;
  }

  // Returns a buffer of that shape for `owner`. Pass the buffer the scene
  // holds now (or null): kept when it already fits, swapped when not.
  borrow(owner: any, current: PGraphics, w: number, h: number, renderer: string, smoothLevel: number): PGraphics {
    const wanted = this.keyOf(w, h, renderer, smoothLevel);
    if (current != null) {
      if (wanted === (this.made.get(current) ?? null)) return current;
      this.release(current);
    }
    for (let i = 0; i < this.idle.length; i++) {
      const candidate = this.idle[i];
      if (wanted === (this.made.get(candidate) ?? null)) {
        this.idle.splice(i, 1)[0];
        this.lentTo.set(candidate, owner);
        return candidate;
      }
    }
    const fresh = app.createGraphics(w, h, renderer);
    if (smoothLevel > POOL_NO_SMOOTH) fresh.smooth(smoothLevel);
    else fresh.noSmooth();
    this.made.set(fresh, wanted);
    this.lentTo.set(fresh, owner);
    this.dropStaleSizes(w, h);
    return fresh;
  }

  // Gives the buffer back. Safe with null or a buffer the pool did not make.
  release(buffer: PGraphics): void {
    if (buffer == null || !this.lentTo.delete(buffer)) return;
    if (!this.idle.includes(buffer)) this.idle.push(buffer);
  }

  // After a window resize the old-size idle buffers are never wanted again.
  dropStaleSizes(w: number, h: number): void {
    const size = w + 'x' + h + ' ';
    for (let i = this.idle.length - 1; i >= 0; i--) {
      const old = this.idle[i];
      if (!(this.made.get(old) ?? null).startsWith(size)) {
        this.idle.splice(i, 1)[0];
        this.made.delete(old);
        old.dispose();
      }
    }
  }

  count(): number {
    return this.made.size;
  }
}

export const sceneBuffers = new SceneBufferPool();
