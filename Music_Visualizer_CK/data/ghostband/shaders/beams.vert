// Ghost Band light beams: soft cones, added on top of the picture.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform mat4 modelviewMatrix;
uniform mat3 normalMatrix;
uniform vec4 beamColour[3];   // rgb, w = brightness

attribute vec4 position;
attribute vec3 normal;
attribute vec2 beam;          // which beam, 0 at the lamp .. 1 on the floor

varying vec3 vColour;
varying float vAlong;
varying vec3 vNormal;
varying vec3 vView;

void main() {
  vec4 colour = beamColour[int(beam.x + 0.5)];
  vColour = colour.rgb * colour.w;
  vAlong = beam.y;
  vNormal = normalize(normalMatrix * normal);
  vView = (modelviewMatrix * position).xyz;
  gl_Position = transformMatrix * position;
}
