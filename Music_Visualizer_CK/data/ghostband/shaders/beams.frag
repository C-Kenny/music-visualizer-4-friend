#ifdef GL_ES
precision mediump float;
#endif
#define PROCESSING_LIGHT_SHADER
uniform float haze;
varying vec3 vColour;
varying float vAlong;
varying vec3 vNormal;
varying vec3 vView;

void main() {
  // Brightest through the middle of the cone, soft at its edges, fading down.
  float through = abs(dot(normalize(vNormal), normalize(-vView)));
  float softness = through * through;
  float fade = (1.0 - vAlong * 0.7) * smoothstep(0.0, 0.08, vAlong);
  gl_FragColor = vec4(vColour * softness * fade * (0.25 + 0.75 * haze), 1.0);
}
