#define PROCESSING_COLOR_SHADER
uniform mat4 transform;
uniform mat4 modelview;
attribute vec4 position;
attribute vec4 color;
varying vec3 surface;
varying vec3 eye;
varying vec4 vertColor;
void main() {
  gl_Position = transform * position;
  surface = normalize(position.xyz);
  // Inverse uniformly scaled transform of the camera origin, in ball radii.
  eye = -modelview[3].xyz * mat3(modelview) / (length(position.xyz) * dot(modelview[0].xyz,modelview[0].xyz));
  vertColor = color;
}
