import { millis } from './frame-clock';
import { app } from './app';
import { IPostFX } from './i-post-fx';
import { CORNER, PGraphics, PShader, loadShader } from '../processing/index';

/**
 * ScanlinesFX - CRT scanlines + film grain post-FX.
 *
 * Uses fx_scanlines.glsl. Very cheap (single texture sample + math per pixel).
 * Intensity is mostly static; bass slightly thickens the scanlines on drops.
 */
export class ScanlinesFX extends IPostFX {
  shader!: PShader;
  enabled = false;
  intensity = 0.7; // fixed strength - visible but not distracting

  constructor() {
    super();
    this.enabled = false;
    this.shader = loadShader('fx_scanlines.glsl');
  }

  label(): string {
    return 'VHS';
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
    this.shader.set('u_time', millis() / 1000.0);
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
