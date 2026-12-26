// Circuit Maze backdrop: a dark workshop panel, slightly lit from the top left.
#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_res;
uniform float u_time, u_bass, u_beat;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float r = length(p);
  vec3 col = mix(vec3(.026, .030, .046), vec3(.004, .005, .011), smoothstep(.1, 1.05, r));
  col += vec3(.016, .020, .034) * exp(-dot(p - vec2(-.6, .35), p - vec2(-.6, .35)) * 2.5);
  // Brushed grain, fixed to the panel, and fine noise against banding.
  col *= 0.96 + 0.08 * hash(vec2(floor(gl_FragCoord.y * 0.5), 3.0));
  col *= 1.0 + 0.10 * u_bass + 0.10 * u_beat;
  col += (hash(gl_FragCoord.xy + fract(u_time) * 19.0) - 0.5) * .008;
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
