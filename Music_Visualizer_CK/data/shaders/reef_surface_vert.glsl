// reef_surface_vert.glsl - the underside of the sea surface in the 3D reef.
// One big flat square at y = 0 (the surface). This only works out where each
// corner is in the world; reef_surface_frag.glsl does the look, per pixel.

uniform mat4 transformMatrix;     // set by Processing: 3D position -> screen
uniform mat4 modelviewMatrix;     // set by Processing: 3D position -> camera space
uniform mat4 u_viewToWorld;       // camera space -> world space

attribute vec4 position;
attribute vec4 color;

varying vec3 vWorld;

void main() {
  vWorld = (u_viewToWorld * (modelviewMatrix * position)).xyz;
  gl_Position = transformMatrix * position;
}
