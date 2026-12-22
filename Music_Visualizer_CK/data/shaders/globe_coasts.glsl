// globe_coasts.glsl - a spinning planet that has only two coasts.
//
// Three ideas, each cheap:
//   1. SPHERE: for every pixel, find where a ray from the camera hits a ball
//      (one square root, no marching). That gives a point on the globe.
//   2. COAST MAP: turn that point into map coordinates around the nearest
//      coast and read "how far from shore, and land or sea?" from a texture
//      that CoastAtlas.pde built from the coast's JSON file.
//   3. LOOK: colour the point from that one number (distance from shore):
//      deep water, shelf, kelp, shoreline foam, land and mountains.
//
// Distance from shore is the whole trick. Sea is positive, land is negative,
// the shoreline is exactly zero. Everything else is shaping that number.

#ifdef GL_ES
precision highp float;
#endif

uniform vec2  u_resolution;
uniform float u_time;
uniform float u_dive;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_beat;

uniform vec2  u_spin;         // cos and sin of how far the globe has turned
uniform vec2  u_tilt;         // cos and sin of how far its north pole leans toward us
uniform float u_camDist;      // camera distance from the globe centre
uniform float p_life;         // 0..2 how much jellyfish and plankton

uniform sampler2D u_atlas;    // both coast maps side by side

// Coast 0 and coast 1. Each has a centre direction, "east" and "north"
// directions at that centre, a map size, seven colours and three life amounts.
uniform vec3 u_centre0, u_east0, u_north0; uniform float u_mapSize0;
uniform vec3 u_cShallow0, u_cMid0, u_cDeep0, u_cLand0, u_cPeak0, u_cKelp0, u_cGlow0, u_life0;
uniform vec3 u_centre1, u_east1, u_north1; uniform float u_mapSize1;
uniform vec3 u_cShallow1, u_cMid1, u_cDeep1, u_cLand1, u_cPeak1, u_cKelp1, u_cGlow1, u_life1;

const float PI  = 3.14159265;
const float MAP_SLOTS = 2.0;          // coasts in the atlas, side by side
const float MAX_DISTANCE = 0.5;       // must match COAST_MAX_DISTANCE in CoastAtlas.pde
const float MAP_EDGE_INSET = 0.004;   // keep samples off the seam between two maps

// ---- noise: pseudo-random numbers from a position ---------------------------
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// Smooth random hills: random values on a grid, blended between grid points.
float valueNoise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(cell),                 b = hash21(cell + vec2(1.0, 0.0));
  float c = hash21(cell + vec2(0.0, 1.0)), d = hash21(cell + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float hills(vec2 p) {                  // two layers of noise: big shapes plus detail
  return 0.65 * valueNoise(p) + 0.35 * valueNoise(p * 2.3 + 7.1);
}

// ---- one coast's look --------------------------------------------------------
// 'g' is a point on the globe, in the globe's own frame (not the screen's).
// Returns the colour before lighting, and (in 'seaAmount') how much of it is sea.
vec3 shadeCoast(vec3 g, vec3 centre, vec3 east, vec3 north, float mapSize, float slot,
                vec3 cShallow, vec3 cMid, vec3 cDeep, vec3 cLand, vec3 cPeak,
                vec3 cKelp, vec3 cGlow, vec3 life, out float seaAmount) {
  // Where is this point on the coast's flat map? Slide it onto the plane that
  // touches the globe at the coast's centre, then divide by the map size so the
  // map edges sit at -1 and +1.
  vec2 p = vec2(dot(g, east), dot(g, north)) / mapSize;

  // Read distance from shore. Outside the map we reuse the nearest edge value
  // (so a coastline running off the edge keeps going), and far outside it is
  // simply open ocean.
  vec2 mapPos = clamp(p, -1.0 + MAP_EDGE_INSET, 1.0 - MAP_EDGE_INSET);
  vec2 uv = vec2((slot + 0.5 + 0.5 * mapPos.x) / MAP_SLOTS, 0.5 - 0.5 * mapPos.y);
  float stored = texture2D(u_atlas, uv).r;
  float squareRooted = (stored - 0.5) * 2.0;                 // undo the square-root scale
  float sdf = sign(squareRooted) * squareRooted * squareRooted * MAX_DISTANCE;
  float reach = 1.0 - smoothstep(0.92, 1.12, max(abs(p.x), abs(p.y)));
  sdf = mix(MAX_DISTANCE, sdf, reach);
  if (dot(g, centre) < 0.0) sdf = MAX_DISTANCE;       // far side of the globe

  // ---- sea ----
  // Colour by depth: shallow shelf, then mid water, then the deep.
  vec3 sea = mix(cShallow, cMid, smoothstep(0.0, 0.18, sdf));
  sea = mix(sea, cDeep, smoothstep(0.12, 0.50, sdf));

  // Swell: rings of light that travel out from the shore. The ring phase is
  // the distance from shore minus time, so the rings move away from the coast.
  float ring = 0.5 + 0.5 * sin(sdf * 38.0 - u_time * (0.9 + 1.4 * u_mid));
  sea += cShallow * ring * (1.0 - smoothstep(0.0, 0.35, sdf)) * (0.05 + 0.10 * u_bass);

  // Caustics: the bright net of light on shallow sea floors, from two
  // sine waves crossing each other. Raised to a power so only the peaks show.
  vec2 cp = p * 18.0;
  float net = sin(cp.x + u_time * 0.7 + sin(cp.y * 1.3 + u_time * 0.5))
            * sin(cp.y * 1.1 - u_time * 0.6 + sin(cp.x * 1.7));
  float caustics = pow(0.5 + 0.5 * net, 4.0) * (1.0 - smoothstep(0.0, 0.20, sdf));
  sea += vec3(0.7, 0.95, 0.85) * 0.30 * caustics * (0.6 + 0.6 * u_bass);

  // Kelp: dark canopy patches hugging the coast, in a band of shallow water.
  // The noise slides sideways with a slow sine so the canopy sways.
  float band = smoothstep(0.015, 0.04, sdf) * (1.0 - smoothstep(0.09, 0.16, sdf));
  float sway = sin(u_time * 0.6 + p.y * 6.0) * 0.4;
  float canopy = valueNoise(p * 56.0 + vec2(sway, 0.0));
  float kelpMask = band * smoothstep(0.38, 0.82, canopy + 0.30 * (life.x - 0.5));
  sea = mix(sea, cKelp * (0.7 + 0.5 * canopy), kelpMask * 0.22);

  // Jellyfish: one possible jelly in each grid cell of open water, drifting
  // slowly and swelling on the beat. Because the shape is smaller than its
  // cell, each pixel only has to check its own cell.
  float openWater = smoothstep(0.18, 0.32, sdf);
  vec2 cellPos = p * 11.0;
  vec2 cell = floor(cellPos);
  float chance = hash21(cell);
  float present = step(chance, 0.45 * life.y * p_life);
  vec2 centreInCell = vec2(hash21(cell + 3.1), hash21(cell + 9.7)) * 0.5 + 0.25;
  centreInCell += 0.08 * vec2(sin(u_time * 0.4 + chance * 20.0), cos(u_time * 0.3 + chance * 13.0));
  float away = length(fract(cellPos) - centreInCell);
  float bell = 0.07 * (1.0 + 0.45 * u_beat + 0.2 * sin(u_time * 2.0 + chance * 30.0));
  float jelly = present * openWater * (smoothstep(bell, bell * 0.3, away)
                                       + 0.25 * smoothstep(bell * 3.5, 0.0, away));
  sea += cGlow * jelly * 0.9;

  // Plankton: tiny sparks that flicker on and off, brighter with the highs.
  vec2 sparkCell = floor(p * 90.0);
  float spark = step(0.99, hash21(sparkCell * 0.731 + floor(u_time * 3.0) * vec2(17.3, 5.9)))
              * smoothstep(0.4, 0.05, length(fract(p * 90.0) - 0.5));
  sea += cGlow * spark * life.z * p_life * (0.25 + 0.9 * u_high) * smoothstep(0.08, 0.35, sdf);

  // ---- land ----
  // Mountains rise the further you go inland. Noise adds ridges and valleys.
  float inland = max(-sdf, 0.0);
  float ridges = hills(p * 9.0);
  float height = clamp(inland * 1.6 + ridges * 0.6 - 0.25, 0.0, 1.0);
  vec3 ground = mix(cLand * (0.55 + 0.8 * ridges), cPeak, smoothstep(0.55, 0.85, height));

  // ---- join sea and land, with a bright line of surf on the shoreline ----
  // Tighten the land edge with the surf as the camera approaches.
  float shoreZoom = smoothstep(.38, .66, u_dive);
  float edge = mix(.0018, .00035, shoreZoom);
  float landAmount = 1.0 - smoothstep(-edge, edge, sdf);
  vec3 col = mix(sea, ground, landAmount);
  float surf = 1.0 - smoothstep(0.0, mix(.006, .0007, shoreZoom), abs(sdf));
  col = mix(col, vec3(0.92, 0.98, 1.0), surf * 0.64 * (0.7 + 0.3 * u_beat));

  seaAmount = 1.0 - landAmount;
  return col;
}

void main() {
  // Centred coordinate, height runs -0.5 to 0.5 (same as the tunnel shader).
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  // Camera on the +z axis looking at a unit ball at the origin.
  vec3 origin = vec3(0.0, 0.0, u_camDist);
  vec3 ray = normalize(vec3(uv, -1.1));

  // Where does the ray touch the ball? Solve |origin + t * ray|^2 = 1.
  float b = dot(origin, ray);
  float c = dot(origin, origin) - 1.0;
  float discriminant = b * b - c;

  // Distance of the ray from the globe's centre, used for the halo and stars.
  float missDistance = length(origin - b * ray);

  vec3 col;
  if (discriminant > 0.0) {
    float t = -b - sqrt(discriminant);
    vec3 n = origin + t * ray;                     // point on the ball, screen frame

    // Undo the tilt and spin to find the same point in the globe's own frame.
    vec3 g = vec3(n.x, n.y * u_tilt.x + n.z * u_tilt.y, -n.y * u_tilt.y + n.z * u_tilt.x);
    g = vec3(g.x * u_spin.x - g.z * u_spin.y, g.y, g.x * u_spin.y + g.z * u_spin.x);

    // Which coast is nearest? Blend the two across a soft band so there is no
    // visible seam where one coast's territory meets the other's. Away from
    // the band only one coast is shaded, which keeps the cost low.
    float lean = dot(g, u_centre0) - dot(g, u_centre1);
    float weightFirst = smoothstep(-0.25, 0.25, lean);
    float seaAmount = 1.0;
    float seaAmountB = 1.0;
    col = vec3(0.0);
    if (weightFirst > 0.001) {
      col += weightFirst * shadeCoast(g, u_centre0, u_east0, u_north0, u_mapSize0, 0.0, u_cShallow0, u_cMid0,
                   u_cDeep0, u_cLand0, u_cPeak0, u_cKelp0, u_cGlow0, u_life0, seaAmount);
    }
    if (weightFirst < 0.999) {
      col += (1.0 - weightFirst) * shadeCoast(g, u_centre1, u_east1, u_north1, u_mapSize1, 1.0, u_cShallow1, u_cMid1,
                   u_cDeep1, u_cLand1, u_cPeak1, u_cKelp1, u_cGlow1, u_life1, seaAmountB);
      seaAmount = mix(seaAmountB, seaAmount, weightFirst);
    }

    // Light from the upper left. Lit side bright, far side still faintly visible.
    vec3 toLight = normalize(vec3(-0.5, 0.6, 0.8));
    float lit = 0.30 + 0.80 * max(dot(n, toLight), 0.0);
    col *= lit;

    // A bright glint on the sea where it faces the light and the camera.
    vec3 halfway = normalize(toLight + vec3(0.0, 0.0, 1.0));
    float glint = pow(max(dot(n, halfway), 0.0), 60.0);
    col += vec3(1.0) * glint * seaAmount * (0.25 + 0.5 * u_high);

    // A thin blue haze at the edge of the ball: the atmosphere seen edge-on.
    float rim = pow(1.0 - clamp(dot(n, normalize(origin)), 0.0, 1.0), 3.0);
    col += vec3(0.25, 0.60, 1.0) * rim * (0.45 + 0.7 * u_bass);
  } else {
    // Space: a faint halo around the planet, and a sprinkle of twinkling stars.
    col = vec3(0.01, 0.015, 0.04);
    col += vec3(0.20, 0.50, 0.95) * 0.35 * exp(-(missDistance - 1.0) * 7.0) * (0.6 + 0.6 * u_bass);
    vec2 starCell = floor(gl_FragCoord.xy / 3.0);
    float star = step(0.9965, hash21(starCell));
    col += vec3(0.8, 0.9, 1.0) * star * (0.5 + 0.5 * sin(u_time * 2.0 + hash21(starCell + 5.0) * 40.0));
  }

  // Crossing the surface hides the last map texels beneath moving shafts.
  if (u_dive > 0.48) {
    // Resolve individual ripples as the distance map loses detail.
    vec2 q = uv * mix(17.0, 6.0, smoothstep(.48,.9,u_dive));
    float wave = sin(q.y*3.1 + sin(q.x*1.3 + u_time) + u_time*1.6);
    float crest = sin(q.y*6.0 - .85*q.x + wave*1.4 - u_time*1.9);
    float surface = smoothstep(.48,.73,u_dive);
    col = mix(col, vec3(.035,.42,.48) + vec3(.09,.18,.19)*wave, .68*surface);
    col += vec3(.36,.44,.45)*pow(.5+.5*crest, 6.0)*surface;
    float depth = smoothstep(0.61, 0.98, u_dive);
    float swell = sin(uv.x*13.0 + u_time*1.7 + sin(uv.y*9.0 - u_time));
    float horizon = smoothstep(-0.18, 0.18, depth*2.0 - 1.0 - uv.y + .045*swell);
    float shaft = sin((uv.x + .24*uv.y)*23.0 + swell*.75 + u_time);
    vec3 water = mix(vec3(.01,.10,.17), vec3(.06,.43,.46), smoothstep(-.55,.65,uv.y));
    water += vec3(.04,.12,.12) * pow(.5+.5*shaft, 3.0) * (.55+uv.y);
    col = mix(col, water, horizon);
  }
  gl_FragColor = vec4(col, 1.0);
}
