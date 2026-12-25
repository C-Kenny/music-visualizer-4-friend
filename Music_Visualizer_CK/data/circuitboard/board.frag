// Circuit Board bare board: green solder mask over a faint ground pour, a
// plated edge, and light falling on it from the lamp and the display.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_half;     // cells from the centre to the side edge
uniform float u_lamp, u_beat;
uniform vec2 u_goal;      // lamp position in cells
uniform vec2 u_screen;    // display centre in cells

varying vec3 vNormal;
varying vec3 vLocal;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec2 p = vLocal.xy;
  vec2 cell = p * u_half;
  float top = smoothstep(-0.010, -0.004, vLocal.z);

  // Distance inside the rounded outline (0 at the edge).
  vec2 q = abs(p) - vec2(1.0 - 0.09, 0.65 - 0.09);
  float inset = -(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.09);

  // Solder mask over a hatched ground pour that stops short of the edge.
  vec3 mask = vec3(.014, .078, .056);
  vec2 hatch = abs(fract(vec2(cell.x + cell.y, cell.x - cell.y) * 0.5) - 0.5);
  float pour = smoothstep(.10, .03, min(hatch.x, hatch.y)) * smoothstep(.020, .026, inset);
  mask += vec3(.004, .016, .012) * pour;
  mask *= 0.97 + 0.06 * hash(floor(cell * 6.0));

  vec3 L = normalize(vec3(-.42, -.50, .76));
  float key = max(dot(n, L), 0.0);
  float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 24.0);

  vec3 col = mask * (0.45 + 0.95 * key) + vec3(.05, .07, .065) * spec * .5;
  // A broad soft window reflection keeps the large flat area from looking dead.
  col += vec3(.012, .026, .024) * exp(-pow((p.x * .8 + p.y + .25) * 2.2, 2.0));

  vec3 plating = vec3(.62, .44, .17) * (0.30 + 0.8 * key) + vec3(1.0, .85, .5) * spec * .4;
  float rim = smoothstep(.011, .008, inset);
  col = mix(plating * .7, mix(col, plating, rim), top);

  vec2 lampAway = cell - u_goal;
  float lampNear = dot(lampAway, lampAway);
  col += vec3(1.0, .62, .22) * u_lamp * (.30 + .15 * u_beat) * exp(-lampNear * .018) * top;
  vec2 screenAway = max(abs(cell - u_screen) - vec2(28.0, 11.0), 0.0);
  col += vec3(.05, .16, .15) * exp(-dot(screenAway, screenAway) * .06) * (.35 + .4 * u_beat) * top;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
