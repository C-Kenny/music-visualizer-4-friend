// reef_world_frag.glsl - paints the colour reef_world_vert.glsl worked out for
// each corner (the graphics card blends it smoothly across each triangle).

#ifdef GL_ES
precision mediump float;
#endif

varying vec4 vertColor;

void main() {
  gl_FragColor = vertColor;
}
