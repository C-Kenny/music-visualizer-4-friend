import { app } from '../core/app';
import { ease, stepAt60 } from '../core/frame-clock';
import { IBackground } from '../core/i-background';
import { loadSkyboxByName } from '../core/procedural-skybox';
import { Skybox } from '../core/skybox';
import { BLEND, PGraphics, int, lerp, sin } from '../processing/index';

/**
 * SkyboxBackground - IBackground wrapping the Skybox cubemap renderer.
 * Slowly pans the camera around the skybox; bass nudges speed.
 * Requires sceneBuffer to be P3D (it is).
 */
export class SkyboxBackground extends IBackground {
  skybox!: Skybox;
  dirName!: string;
  displayName!: string;
  camRotY = 0;
  camRotX = 0.15; // gentle upward tilt
  loadAttempted = false;

  constructor(skyboxDirName: string) {
    super();
    this.skybox = new Skybox();
    this.dirName = skyboxDirName;
    this.displayName = skyboxDirName;
    // Lazy-load: don't call skybox.load() here - deferred to first drawBackground()
  }

  drawBackground(pg: PGraphics): void {
    // Load on first use so setup() doesn't block loading 150 PNGs at once.
    // One attempt only - a missing pack must not retry disk IO every frame.
    if (!this.skybox.loaded && !this.loadAttempted) {
      this.loadAttempted = true;
      loadSkyboxByName(this.skybox, this.dirName);
    }

    pg.background(0);
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));

    // Slow auto-pan; bass adds a subtle extra drift
    this.camRotY += stepAt60(0.0008 + app.analyzer.bass * 0.002);
    this.camRotX = lerp(this.camRotX, 0.15 + sin(this.camRotY * 0.4) * 0.08, ease(0.02));

    pg.rotateX(this.camRotX);
    pg.rotateY(this.camRotY);
    this.skybox.draw(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  label(): string {
    return this.displayName;
  }
}
