// Circuit Maze printed circuit board: emerald solder mask, fine copper
// pattern, grid guide lines with via dots, gold edge trim, warm lamp pool.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_time, u_flow, u_bass, u_beat, u_lamp;
uniform vec4 u_grid;  // grid columns-1, rows-1, side margins in cells
uniform vec2 u_goal;  // goal node in grid cell coordinates

varying vec3 vNormal;
varying vec3 vLocal;
varying vec4 vLook;

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec2 p = vLocal.xy;
  // Board extent: X in [-1, 1], Y in [-0.65, 0.65]; thickness below z = 0.
  float halfW = u_grid.x * 0.5 + u_grid.z;
  vec2 gc = p * halfW;                 // board coordinates in grid cells

  // Sides and bevels are plated metal; only the top face is solder mask.
  float topness = smoothstep(-0.010, -0.004, vLocal.z);

  // Distance inside the rounded rectangle boundary (0 at edge).
  vec2 q = abs(p) - vec2(1.0 - 0.09, 0.65 - 0.09);
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.09;
  float edgeIn = -sd;

  // --- solder mask ---------------------------------------------------------
  float mottle = 0.5 + 0.5 * sin(p.x * 9.1 + 1.3 * sin(p.y * 6.3)) * sin(p.y * 8.7 + 2.1);
  vec3 mask = mix(vec3(.010, .042, .036), vec3(.022, .090, .070), mottle * .6 + .15 * u_bass);
  // Fine copper pour: sparse static hatch under the mask.
  float hatch = smoothstep(.46, .5, abs(fract((p.x + p.y * .61) * 26.0) - .5));
  mask *= 1.0 - .07 * hatch;

  // --- maze grid guide lines and vias -------------------------------------
  vec2 gf = abs(fract(gc + 0.5) - 0.5);
  float inGrid = step(abs(gc.x), u_grid.x * 0.5 + 0.45) * step(abs(gc.y), u_grid.y * 0.5 + 0.45);
  float lineX = smoothstep(.045, .012, gf.x);
  float lineY = smoothstep(.045, .012, gf.y);
  float gridLine = max(lineX, lineY) * inGrid * topness;
  float via = smoothstep(.16, .05, length(gf)) * inGrid * topness;
  float viaHole = smoothstep(.075, .02, length(gf)) * inGrid * topness;
  mask = mix(mask, vec3(.030, .150, .128), gridLine * .55);
  mask = mix(mask, vec3(.10, .42, .38), via * (.35 + .25 * u_bass) - viaHole * .3);

  // --- thin wandering copper ridges between cells -------------------------
  float ridge = 0.0;
  vec2 rid = fract(gc * 0.5 + vec2(0.0, 0.5));
  float ridShape = exp(-pow((rid.x - .5) * 30.0, 2.0)) * step(.5, rid.y);
  ridge = ridShape * topness * .5 * inGrid;
  mask += vec3(.022, .060, .058) * ridge;

  // --- gold edge trim ------------------------------------------------------
  float trim = smoothstep(.052, .036, edgeIn);
  float goldBand = trim * topness;
  // Little etched ticks around the trim.
  float tick = smoothstep(.55, .9, abs(sin((p.x * 23.0 + p.y * 15.0))));
  vec3 gold = vec3(.80, .55, .18) * (0.65 + 0.35 * tick);

  // --- lighting ------------------------------------------------------------
  vec3 L = normalize(vec3(-.36, -.52, .78));      // view space key light
  float key = max(dot(n, L), 0.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 42.0);
  float rim = pow(1.0 - max(n.z, 0.0), 3.0);

  vec3 col = mask * (0.55 + 0.75 * key) + vec3(.10, .30, .28) * rim * (.25 + .3 * u_bass);

  // Gold trim and the side walls pick up the key light and speculars.
  gold *= 0.45 + 0.95 * key + 0.9 * spec;
  vec3 sideMetal = vec3(.24, .15, .06) * (0.55 + 0.9 * key) + vec3(.9, .68, .34) * spec;
  col = mix(sideMetal, col, topness);
  col = mix(col, gold, goldBand);

  // Slow light sweep across the board, driven by the flow clock and the bass.
  float sweep = pow(0.5 + 0.5 * sin((p.x * 1.1 - p.y * .7) * 2.4 - u_time * .55 + u_flow * .35), 8.0);
  col += vec3(.06, .16, .15) * sweep * (.25 + .55 * u_bass + .45 * u_beat) * topness;

  // Warm pool of light under the goal lamp, swelling when the path completes.
  vec2 toLamp = gc - u_goal;
  float lampDist2 = dot(toLamp, toLamp);
  float pool = exp(-lampDist2 * .085);
  col += vec3(1.0, .62, .22) * pool * u_lamp * (.32 + .22 * u_beat + .12 * u_bass);
  col += vec3(.25, .14, .05) * exp(-lampDist2 * .022) * u_lamp * .5 * topness;

  // A faint teal bounce from the live traces nearest the grid.
  col += vec3(.015, .075, .070) * (.35 + .65 * u_bass) * topness * exp(-dot(toLamp, toLamp) * .004);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
