// Circuit Maze backdrop: deep soldering-bench dusk behind the board.
// Full-screen fragment shader; kept cheap for laptop graphics.
#ifdef GL_ES
precision highp float;
#endif
uniform vec2 u_res;
uniform float u_time, u_flow, u_bass, u_mid, u_high, u_beat, u_lamp;

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float r = length(p);
  float t = u_time;
  // Dusk gradient: blue-black centre, darker corners, a hint of teal at the bottom.
  vec3 col = mix(vec3(.012, .022, .040), vec3(.002, .004, .010), smoothstep(0., 1.05, r));
  col += vec3(.010, .035, .040) * smoothstep(-.15, .65, p.y) * (0.6 + 0.4 * u_bass);

  // Slow aurora ribbons breathing with the mids and highs.
  float wave = sin(p.x * 5.2 + p.y * 3.4 + t * .22) * 0.5 + 0.5;
  float wave2 = sin(p.x * 3.1 - p.y * 5.6 - t * .17 + 1.7) * 0.5 + 0.5;
  col += vec3(.02, .10, .12) * pow(wave, 3.0) * (.18 + .55 * u_mid);
  col += vec3(.10, .025, .10) * pow(wave2, 3.0) * (.10 + .45 * u_high);

  // Blueprint dot grid drifting very slowly.
  vec2 gp = (p + vec2(t * .004, -t * .003)) * 34.0;
  vec2 cell = floor(gp);
  vec2 off = fract(gp) - 0.5;
  float dotGlow = exp(-dot(off, off) * 58.0);
  float twinkle = .55 + .45 * sin(cell.x * 1.7 + cell.y * 2.3 + t * 1.1);
  col += vec3(.10, .30, .34) * dotGlow * twinkle * (.16 + .22 * u_bass);

  // Thin technical ring around the board, pulsing on the beat.
  float ring = exp(-pow((r - .56) * 46.0, 2.0)) + .6 * exp(-pow((r - .585) * 70.0, 2.0));
  col += vec3(.08, .42, .46) * ring * (.07 + .16 * u_beat);

  // Warm spill from the goal lamp when the circuit is complete.
  vec2 lampDir = normalize(vec2(.55, .48));
  float lampHalo = exp(-max(0.0, 1.25 - dot(normalize(p + vec2(1e-4)), lampDir)) * 3.0);
  col += vec3(.35, .22, .08) * lampHalo * u_lamp * (.35 + .25 * u_beat);

  // Vignette and a whisper of film grain so the dark fields do not band.
  col *= 1.0 - .45 * smoothstep(.45, 1.15, r);
  col += (hash2(gl_FragCoord.xy + fract(t) * 19.0) - 0.5) * .012;
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
