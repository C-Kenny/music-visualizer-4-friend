// Circuit Maze static parts: chips, capacitors, crystal, headers, screws and
// the small indicator LEDs along the top and bottom borders.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_time, u_flow, u_bass, u_beat;

varying vec3 vNormal;
varying vec3 vLocal;
varying vec4 vLook;

float hash11(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  float mat = vLook.w;
  vec3 base = vLook.rgb;

  vec3 L = normalize(vec3(-.36, -.52, .78));
  float key = max(dot(n, L), 0.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 34.0);
  float rim = pow(1.0 - max(n.z, 0.0), 3.0);

  vec3 col;
  if (mat > 1.5) {
    // Metal: pins, can, gold contacts, screw heads.
    col = base * (0.28 + 0.95 * key) + vec3(1.0, .90, .72) * spec * (0.65 + .35 * u_beat);
    col += vec3(.16, .30, .32) * rim * .5;
  } else if (mat > 0.5) {
    // Emissive indicator LED on the border strip.
    float id = hash11(vLocal.x * 53.0 + vLocal.y * 17.0);
    float shimmer = .5 + .5 * sin(u_flow * 3.0 + id * 31.7 + u_time * 1.3);
    float glow = .52 + .38 * shimmer + .55 * u_beat + .35 * u_bass;
    col = base * glow + vec3(1.0) * pow(max(n.z, 0.0), 8.0) * (.35 + .5 * u_beat);
  } else {
    // Matte: chip plastic, capacitor sleeve, resistor body.
    col = base * (0.26 + .82 * key);
    col += vec3(.10, .22, .24) * rim * .45;
    // Soft highlight strip on the top faces so dark parts still read.
    col += base * pow(max(n.z, 0.0), 2.0) * .22 * (.5 + u_bass);
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
