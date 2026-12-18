// Upload a MilkDrop helper frame (raw bottom-up BGRA bytes) into image's
// texture on pg, with no per-pixel work in Java. Kept apart from the scenes
// so the headless scene tests can swap in a stub without OpenGL.
final int GL_BGRA_FORMAT = 0x80E1;  // desktop GL; PGL has no constant for it

void uploadBgraTexture(PGraphics pg, PImage image, java.nio.ByteBuffer bgra, int w, int h) {
  processing.opengl.Texture texture = ((processing.opengl.PGraphicsOpenGL)pg).getTexture(image);
  if (texture == null) return;
  // Processing flips bottom-up rows while drawing, as it does for video.
  texture.invertedY(true);
  PGL pgl = pg.beginPGL();
  pgl.bindTexture(texture.glTarget, texture.glName);
  pgl.pixelStorei(PGL.UNPACK_ALIGNMENT, 4);
  pgl.texSubImage2D(texture.glTarget, 0, 0, 0, w, h, GL_BGRA_FORMAT, PGL.UNSIGNED_BYTE, bgra);
  // Smaller-than-source draws sample the mipmaps, which would still be
  // black: Processing only rebuilds them on its own updatePixels path.
  if (texture.usingMipmaps()) pgl.generateMipmap(texture.glTarget);
  pgl.bindTexture(texture.glTarget, 0);
  pg.endPGL();
}
