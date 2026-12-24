// They Dont Know party diorama: vertex shader.
// Blender baked soft light into the vertex colours, so the CPU only sends a
// handful of look values and the fragment shader does the rest.
// A COLOR-type shader: the baked vertex colours are the lighting, and there
// are no Processing lights in the scene, so no LIGHT-type shader is needed.
#define PROCESSING_COLOR_SHADER

uniform mat4 transformMatrix;
uniform mat4 modelviewMatrix;
uniform mat3 normalMatrix;

attribute vec4 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec2 party;      // x = kind, y = per-part seed

varying vec3 vNormal;
varying vec3 vView;
varying vec3 vPosition;
varying vec3 vColour;
varying vec2 vParty;

void main() {
  vec4 eye = modelviewMatrix * vec4(position.xyz, 1.0);
  vView = eye.xyz;
  vNormal = normalize(normalMatrix * normal);
  vPosition = position.xyz;
  vColour = color.rgb;
  vParty = party;
  gl_Position = transformMatrix * vec4(position.xyz, 1.0);
}
