import { millis } from './frame-clock';
import { app } from './app';
import { IPostFX } from './i-post-fx';
import { CORNER, PGraphics, PShader, lerp, loadShader, max, min } from '../processing/index';

/**
 * ChromaticAberrationFX - RGB channel split + animated glitch band.
 *
 * Uses fx_chromatic.glsl. Intensity is audio-reactive:
 *   - Base split scales with bass energy
 *   - On beat, intensity spikes then decays
 */
export class ChromaticAberrationFX extends IPostFX {
  shader!: PShader;
  enabled = false;
  intensity = 0.0;
  targetIntensity = 0.5;

  constructor() {
    super();
    this.enabled = false;
    this.shader = loadShader('fx_chromatic.glsl');
  }

  label(): string {
    return 'ChromAb';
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
    // Spike on beat, decay otherwise
    if (app.analyzer.isBeat) {
      this.targetIntensity = min(1.0, 0.6 + app.analyzer.bass * 0.5);
    } else {
      this.targetIntensity = max(0.35, this.targetIntensity * 0.95);
    }
    this.intensity = lerp(this.intensity, this.targetIntensity, 0.15);

    this.shader.set('u_bass', app.analyzer.bass);
    this.shader.set('u_intensity', this.intensity);
  }

  applyGLSL(src: PGraphics, dst: PGraphics): void {
    // Clock per drawn frame (onUpdate runs per logic tick) so the glitch band
    // glides at 144 fps instead of stepping at 60.
    this.shader.set('u_time', millis() / 1000.0);
    dst.beginDraw();
    dst.background(0);
    dst.shader(this.shader);
    dst.imageMode(CORNER);
    dst.image(src, 0, 0, dst.width, dst.height);
    dst.resetShader();
    dst.endDraw();
  }
}
