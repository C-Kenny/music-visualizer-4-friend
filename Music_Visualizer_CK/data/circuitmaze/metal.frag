// Circuit Maze hardware: dull copper and brass, warming to the colour of the
// current it carries.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

varying vec3 vNormal;
varying vec4 vLook;
varying vec3 vHeat;

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 L = normalize(vec3(-.42, -.50, .76));
  float key = max(dot(n, L), 0.0);
  float highlight = max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0);
  float metal = step(1.5, vLook.w);
  vec3 col = vLook.rgb * (0.07 + 0.24 * key + metal * 0.30 * pow(highlight, 10.0));
  col += vHeat * metal * (0.35 + 0.45 * key);
  gl_FragColor = vec4(col, 1.0);
}
