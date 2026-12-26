import { IPostFX } from './i-post-fx';
import { CORNER, PGraphics, PShader, loadShader } from '../processing/index';

/**
 * BloomFX - Wraps the existing bloom.glsl as an IPostFX GLSL effect.
 *
 * Migrated from the hardcoded bloom pass in Music_Visualizer_CK.pde.
 * Behavior is identical; it just lives in the PostFX stack now.
 */
export class BloomFX extends IPostFX {
  shader!: PShader;
  enabled = false;

  constructor() {
    super();
    this.enabled = false;
    this.shader = loadShader('bloom.glsl');
  }

  label(): string {
    return 'Bloom';
  }
  isEnabled(): boolean {
    return this.enabled;
  }
  setEnabled(v: boolean): void {
    this.enabled = v;
  }
  isCPUEffect(): boolean {
    return false;
  }
  onUpdate(): void {} // bloom has no audio-reactive uniforms currently
  applyCPU(pg: PGraphics): void {}

  applyGLSL(src: PGraphics, dst: PGraphics): void {
    dst.beginDraw();
    dst.background(0);
    dst.shader(this.shader);
    dst.imageMode(CORNER);
    dst.image(src, 0, 0, dst.width, dst.height);
    dst.resetShader();
    dst.endDraw();
  }
}
