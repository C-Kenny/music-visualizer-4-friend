// Circuit Board display: a dot matrix of round LEDs. The circuit text burns
// bright; behind it the five instrument levels rise as dim bars, low sounds
// on the left.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform sampler2D u_text;    // one pixel per dot
uniform vec2 u_dots;
uniform vec3 u_low;          // kick, bass, snare
uniform vec2 u_top;          // vocals, hats
uniform float u_time, u_beat;

varying vec4 vLook;          // xy = position on the panel, 0..1

float laneAt(float x) {
  float p = x * 4.0;
  float a = mix(u_low.x, u_low.y, clamp(p, 0.0, 1.0));
  a = mix(a, u_low.z, clamp(p - 1.0, 0.0, 1.0));
  a = mix(a, u_top.x, clamp(p - 2.0, 0.0, 1.0));
  return mix(a, u_top.y, clamp(p - 3.0, 0.0, 1.0));
}

void main() {
  vec2 grid = vLook.xy * u_dots;
  vec2 dotId = floor(grid);
  vec2 centre = (dotId + 0.5) / u_dots;
  float r = length(fract(grid) - 0.5);
  float soft = max(fwidth(grid.x), 1e-3);
  float lens = smoothstep(0.40 + soft, 0.40 - soft, r);
  float halo = exp(-r * r * 9.0);

  float text = texture2D(u_text, centre).r;
  float wobble = 0.85 + 0.15 * sin(dotId.x * 0.9 + u_time * 2.3);
  float bar = step(1.0 - centre.y, laneAt(centre.x) * 0.92 * wobble);

  vec3 dark = vec3(.022, .030, .032);
  vec3 barCol = mix(vec3(.02, .30, .32), vec3(.45, .12, .30), 1.0 - centre.y) * 0.55;
  vec3 textCol = vec3(.62, 1.0, .92) * (0.80 + 0.35 * u_beat);
  vec3 lit = mix(barCol * bar, textCol, text);
  vec3 col = vec3(.006, .008, .010) + dark * lens + lit * (lens * 0.9 + halo * 0.35);
  gl_FragColor = vec4(col, 1.0);
}
