import { app } from './app';
import { IPostFX } from './i-post-fx';
import { CORNER, PGraphics, PShader, loadShader } from '../processing/index';

/**
 * VignetteFX - Cinematic dark-edge vignette.
 *
 * Uses fx_vignette.glsl. Near-zero GPU cost.
 * Bass slightly pulses the vignette radius inward on drops.
 */
export class VignetteFX extends IPostFX {
  shader!: PShader;
  enabled = false;
  intensity = 0.8;

  constructor() {
    super();
    this.enabled = false;
    this.shader = loadShader('fx_vignette.glsl');
  }

  label(): string {
    return 'Vignette';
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
  applyCPU(pg: PGraphics): void {}

  onUpdate(): void {
    this.shader.set('u_intensity', this.intensity);
    this.shader.set('u_bass', app.analyzer.bass);
  }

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
