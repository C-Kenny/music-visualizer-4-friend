// Circuit Maze LEDs: glossy cyan domes with a hot centre, shimmering with
// the highs and flaring on every beat.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_time, u_flow, u_bass, u_high, u_beat;

varying vec3 vNormal;
varying vec4 vLed;

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  float facing = max(n.z, 0.0);
  float rim = pow(1.0 - facing, 2.4);
  float phase = vLed.x;
  float seed = vLed.y;
  float shimmer = 0.5 + 0.5 * sin(phase * 1.3 - u_flow * 4.0 + seed * 6.283 + u_time * 2.0);
  float glow = 0.52 + 0.26 * shimmer + 0.70 * u_beat + 0.42 * u_bass + 0.22 * u_high;

  vec3 body = mix(vec3(0.04, 0.50, 0.58), vec3(0.72, 1.0, 1.0), facing * facing);
  vec3 col = body * glow * (0.55 + 0.65 * facing);
  col += vec3(0.52, 1.0, 0.94) * rim * (0.34 + 0.50 * u_beat);
  col += vec3(1.0) * pow(facing, 12.0) * (0.32 + 0.55 * u_beat);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
