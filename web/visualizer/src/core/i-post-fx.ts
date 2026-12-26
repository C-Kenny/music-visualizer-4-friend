import { PGraphics } from '../processing/index';

/**
 * IPostFX - Interface for all post-processing effects in the PostFX stack.
 *
 * Two effect types:
 *   CPU effects  (isCPUEffect() == true):  call applyCPU(pg) - modifies pg pixels in-place.
 *   GLSL effects (isCPUEffect() == false): call applyGLSL(src, dst) - blits src → dst via shader.
 *
 * CPU effects run first (directly on sceneBuffer), then GLSL effects are
 * ping-ponged through temp buffers. The stack returns the final buffer to blit.
 *
 * All effects receive an onUpdate() call once per 60 Hz logic tick while
 * enabled so they can track audio-reactive state (e.g. beat counters, lerped
 * intensities) at the same speed at any frame rate. applyCPU()/applyGLSL()
 * run on every drawn frame: anything that should move smoothly at 144 fps
 * (a shader clock) belongs there.
 */
export abstract class IPostFX {
  /** Short display name shown in the HUD badge, e.g. "Bloom", "Glitch". */
  abstract label(): string;

  abstract isEnabled(): boolean;
  abstract setEnabled(v: boolean): void;

  /** Called every logical frame. Update audio-reactive uniforms / state here. */
  abstract onUpdate(): void;

  /**
   * true  → CPU effect: implement applyCPU(), stack ignores applyGLSL().
   * false → GLSL effect: implement applyGLSL(), stack ignores applyCPU().
   */
  abstract isCPUEffect(): boolean;

  /** CPU path: modify pg.pixels[] in-place. Must call pg.loadPixels() / pg.updatePixels(). */
  abstract applyCPU(pg: PGraphics): void;

  /**
   * GLSL path: blit src → dst using a shader.
   * Must call dst.beginDraw(), dst.endDraw(), and dst.resetShader() internally.
   */
  abstract applyGLSL(src: PGraphics, dst: PGraphics): void;
}
