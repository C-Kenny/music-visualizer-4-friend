// Draw a rolling glass shell and refracted plasma core. Call with an
// unshaded P3D target and a fill colour for the ribbon and overall alpha.
class PlasmaOrb {
  PShader glass;
  PShape marble;

  void prepare() {
    if (glass != null) return;
    glass = loadShader("maze_prism.glsl", "maze_prism.vert");
    marble = createShape(SPHERE, 35);
    marble.disableStyle();
  }

  void drawOrb(PGraphics pg, float radius, float phase, float energy, boolean charged) {
    if (radius <= 0) return;
    prepare();
    glass.set("phase", phase);
    glass.set("energy", energy);
    glass.set("charge", charged ? 1.0 : 0.0);
    pg.pushMatrix();
    pg.scale(radius/35);
    pg.shader(glass);
    pg.shape(marble);
    pg.resetShader();
    pg.popMatrix();
  }
}
