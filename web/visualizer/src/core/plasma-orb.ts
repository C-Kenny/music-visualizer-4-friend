import { app } from './app';
import { PGraphics, PShader, PShape, SPHERE, loadShader } from '../processing/index';

// Draw a rolling glass shell and refracted plasma core. Call with an
// unshaded P3D target and a fill colour for the ribbon and overall alpha.
export class PlasmaOrb {
  glass!: PShader;
  marble!: PShape;

  prepare(): void {
    if (this.glass != null) return;
    this.glass = loadShader('maze_prism.glsl', 'maze_prism.vert');
    this.marble = app.createShape(SPHERE, 35);
    this.marble.disableStyle();
  }

  drawOrb(pg: PGraphics, radius: number, phase: number, energy: number, charged: boolean): void {
    if (radius <= 0) return;
    this.prepare();
    this.glass.set('phase', phase);
    this.glass.set('energy', energy);
    this.glass.set('charge', charged ? 1.0 : 0.0);
    pg.pushMatrix();
    pg.scale(radius / 35);
    pg.shader(this.glass);
    pg.shape(this.marble);
    pg.resetShader();
    pg.popMatrix();
  }
}
