// reef_world_frag.glsl - lights and textures every pixel of the 3D reef.
//
// reef_world_vert.glsl places each corner; this runs once per pixel, so the
// light and the surface patterns are worked out at full detail instead of
// being smeared between triangle corners (which made everything look like
// flat, cartoon plastic).
//
// WHAT EACH PIXEL GETS
//   Surface pattern (faded out with distance, where it would only flicker):
//     kelp and plants  long streaks along the blade, darker blotches, and a
//                      darker root where little light reaches
//     rock, sponge...  a mottled, grainy surface
//     fish body        overlapping scales, a lateral line, and a rainbow sheen
//                      at glancing angles (like real fish skin)
//     fish fins        thin rays fanning out from the root
//   Light:
//     sky and ground   up-facing surfaces get the bright water above,
//                      down-facing ones the dim seabed below
//     sun              soft ("wrapped") so the shadow side is not pitch black
//     shine            a white glint where the surface mirrors the sun
//     shine-through    sunlight glowing through thin blades and fins from behind
//     caustics         the dancing net of focused sunlight, on up-facing surfaces
//   Then it fades into the water colour by the fog amount from the vertex shader.

#ifdef GL_ES
precision highp float;
#endif

varying vec4  vertColor;
varying vec3  vWorld;
varying vec3  vNormal;
varying vec3  vLocal;
varying vec3  vWater;
varying float vFog;
varying float vRoot;
varying float vPlant;

uniform vec3  u_cameraWorld;
uniform vec3  u_sun;              // unit direction toward the sun (y is down, so up is negative)
uniform vec3  u_waterTop;
uniform float u_lightScale;       // drop build-up dims it, the drop brightens it
uniform float u_ambient;
uniform float u_diffuse;
uniform float u_glint;
uniform float u_glintSharpness;
uniform float u_mode;             // 0 = world meshes, 1 = a fish
uniform float u_fishSize;
uniform float u_time;
uniform float u_beat;
uniform float u_caustics;         // 0 = off, 1 = normal

// ---- tuning --------------------------------------------------------------------
const float SUNLIGHT_FALLOFF = 1.2;
const float WORLD_HEIGHT = 1000.0;
const float SUN_WRAP = 0.3;                 // how far sunlight creeps round onto the shadow side
const float SKY_AMBIENT = 1.15;             // ambient on a face pointing straight up
const float GROUND_AMBIENT = 0.45;          // ambient on a face pointing straight down
const float WATER_TINT_ON_AMBIENT = 0.35;   // ambient light takes on the water's colour this much
const vec3  SUN_COLOUR = vec3(1.08, 1.02, 0.88);

const float PLANT_STREAK_ACROSS = 0.09;     // streak frequency across a blade (per world unit)
const float PLANT_STREAK_ALONG = 0.007;     // ...and along it (low: long streaks)
const float PLANT_BLOTCH_SCALE = 0.035;
const float PLANT_PATTERN = 0.38;           // how strong streaks and blotches are
const float ROOT_DARK = 0.55;               // a plant's base is this much darker
const float ROOT_SHARE = 0.35;              // ...fading out over this share of its height
const float SHINE_THROUGH = 0.65;           // sunlight glowing through thin blades from behind
const vec3  SHINE_THROUGH_TINT = vec3(1.25, 1.1, 0.55);   // light through kelp turns golden

const float ROCK_MOTTLE_SCALE = 0.045;
const float ROCK_GRAIN_SCALE = 0.45;
const float ROCK_MOTTLE = 0.42;
const float ROCK_GRAIN = 0.16;

const float SCALE_ROWS = 26.0;              // scales along one body length
const float SCALE_EDGE_DARK = 0.22;
const float SCALE_EDGE_WIDTH = 0.14;
const float LATERAL_LINE_HEIGHT = -0.015;   // just above the middle of the side (y is down)
const float LATERAL_LINE_WIDTH = 0.006;
const float LATERAL_LINE_DARK = 0.25;
const float SHEEN = 0.35;                   // rainbow sheen at glancing angles
const float SHEEN_SHARPNESS = 2.5;
const float FIN_RAYS = 55.0;                // rays round a fin's root (radians to stripes)
const float FIN_RAY_DARK = 0.22;
const float FIN_SHINE_THROUGH = 0.5;

const float CAUSTIC_SIZE = 230.0;           // world units one caustic cell spans
const float CAUSTIC_SPEED = 0.55;
const float CAUSTIC_LINE_WIDTH = 0.16;
const float CAUSTIC_STRENGTH = 0.55;
const float CAUSTIC_BEAT_BOOST = 0.6;

const float DETAIL_FADE_FOG = 0.55;         // surface patterns are gone at this much fog

const float PART_FIN = 0.5;                 // fish part codes from the vertex shader (0 body, 1 fin, 2 eye)
const float PART_EYE = 1.5;

// ---- noise ---------------------------------------------------------------------
float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

// Smooth random hills, 0..1, one hill roughly every unit.
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i),                   hash3(i + vec3(1, 0, 0)), f.x),
                 mix(hash3(i + vec3(0, 1, 0)),   hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)),   hash3(i + vec3(1, 0, 1)), f.x),
                 mix(hash3(i + vec3(0, 1, 1)),   hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// Two layers of hills: big shapes plus finer wrinkles.
float layered(vec3 x) { return 0.65 * noise3(x) + 0.35 * noise3(x * 2.7 + 11.0); }

// ---- caustics (same net as reef_post.glsl, laid on the world from above) ---------
vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float cellBorders(vec2 p, float t) {
  vec2 cell = floor(p), inside = fract(p);
  float nearest = 8.0, secondNearest = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 neighbour = vec2(float(i), float(j));
      vec2 seed = hash2(cell + neighbour);
      vec2 point = neighbour + 0.5 + 0.45 * sin(t + 6.2831 * seed);
      float d = length(point - inside);
      if (d < nearest) { secondNearest = nearest; nearest = d; }
      else if (d < secondNearest) { secondNearest = d; }
    }
  }
  float line = 1.0 - smoothstep(0.0, CAUSTIC_LINE_WIDTH, secondNearest - nearest);
  return line * line;
}

void main() {
  vec3 base = vertColor.rgb;
  vec3 toCamera = normalize(u_cameraWorld - vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, toCamera) < 0.0) n = -n;          // thin things: light the side we see
  float detail = 1.0 - clamp(vFog / DETAIL_FADE_FOG, 0.0, 1.0);
  float sunlight = clamp(exp(-SUNLIGHT_FALLOFF * vWorld.y / WORLD_HEIGHT) * u_lightScale, 0.0, 1.0);
  bool fish = u_mode > 0.5;
  bool fin = fish && vRoot > PART_FIN && vRoot < PART_EYE;
  bool eye = fish && vRoot > PART_EYE;
  bool plant = !fish && vPlant > 0.5;
  bool thin = plant || fin;

  // ---- surface pattern ----
  vec3 extra = vec3(0.0);                      // light added on top (sheen)
  if (plant) {
    float streaks = noise3(vec3(vWorld.x * PLANT_STREAK_ACROSS, vWorld.y * PLANT_STREAK_ALONG, vWorld.z * PLANT_STREAK_ACROSS));
    float blotches = layered(vWorld * PLANT_BLOTCH_SCALE);
    float pattern = 0.55 * streaks + 0.45 * blotches;
    base *= 1.0 + detail * PLANT_PATTERN * (pattern - 0.5) * 2.0;
    base *= 1.0 - ROOT_DARK * (1.0 - smoothstep(0.0, ROOT_SHARE, vRoot));
  } else if (!fish) {
    float mottle = layered(vWorld * ROCK_MOTTLE_SCALE);
    float grain = noise3(vWorld * ROCK_GRAIN_SCALE);
    base *= 1.0 + detail * (ROCK_MOTTLE * (mottle - 0.5) * 2.0 + ROCK_GRAIN * (grain - 0.5) * 2.0);
  } else if (fin) {
    vec3 q = vLocal / u_fishSize;
    float rays = sin(atan(q.y, abs(q.x) + 0.05) * FIN_RAYS);
    base *= 1.0 - detail * FIN_RAY_DARK * smoothstep(0.3, 1.0, rays);
  } else if (!eye) {
    vec3 q = vLocal / u_fishSize;                 // x: -0.5 nose .. 0.5 tail, y down, z out of the side
    // Overlapping scales: a diamond lattice, each scale darker at its back edge.
    float a = fract((q.x + q.y) * SCALE_ROWS), b = fract((q.x - q.y) * SCALE_ROWS);
    float edge = min(min(a, 1.0 - a), min(b, 1.0 - b));
    float scales = 1.0 - SCALE_EDGE_DARK * (1.0 - smoothstep(0.0, SCALE_EDGE_WIDTH, edge)) - 0.08 * (a + b - 1.0);
    float offsetY = (q.y - LATERAL_LINE_HEIGHT) / LATERAL_LINE_WIDTH;
    float line = exp(-offsetY * offsetY);
    base *= mix(1.0, scales * (1.0 - LATERAL_LINE_DARK * line), detail);
    // Rainbow sheen at glancing angles: the hue shifts along the body.
    float glancing = pow(1.0 - max(dot(n, toCamera), 0.0), SHEEN_SHARPNESS);
    vec3 rainbow = 0.5 + 0.5 * cos(6.2831 * (glancing + q.x * 1.5 + vec3(0.0, 0.33, 0.67)));
    extra += rainbow * glancing * SHEEN * sunlight * detail;
  }

  // ---- light ----
  float upFacing = 0.5 - 0.5 * n.y;              // 1 facing straight up (y is down)
  vec3 ambientColour = mix(vec3(1.0), clamp(u_waterTop * 2.2, 0.0, 1.3), WATER_TINT_ON_AMBIENT);
  vec3 ambient = u_ambient * mix(GROUND_AMBIENT, SKY_AMBIENT, upFacing) * ambientColour;
  float facingSun = dot(n, u_sun);
  float sun = max(0.0, (facingSun + SUN_WRAP) / (1.0 + SUN_WRAP));
  vec3 lit = base * (ambient + u_diffuse * sunlight * sun * SUN_COLOUR);

  if (thin) {
    // The sun is on the far side of this blade or fin: it glows through.
    float behind = max(0.0, -facingSun);
    float strength = plant ? SHINE_THROUGH : FIN_SHINE_THROUGH;
    lit += base * SHINE_THROUGH_TINT * behind * sunlight * strength;
  }

  vec3 halfway = normalize(u_sun + toCamera);
  float glint = u_glint * sunlight * pow(max(0.0, dot(n, halfway)), u_glintSharpness);
  lit = min(lit + extra, vec3(1.0));
  lit += (1.0 - lit) * glint;

  if (u_mode > 1.5 && !eye) {
    float foil = dot(n, toCamera);
    float sweep = sin(8.0*foil + 4.0*vLocal.x/u_fishSize + u_time*2.2);
    vec3 enamel = mix(vec3(.40,.015,.58), vec3(1.0,.035,.45), .5+.5*sweep);
    lit = mix(lit, enamel*(.56+.44*sun), .72);
    lit += vec3(.32,.53,.61) * pow(max(0.0, sweep), 18.0);
  }

  if (u_caustics > 0.0 && !eye) {
    // Trace back to the surface along the sun direction so a moving
    // ribbon of light wraps from a fish's back onto its flank.
    vec2 pool = (vWorld.xz - vWorld.y * u_sun.xz / min(u_sun.y, -0.1)) / CAUSTIC_SIZE;
    float tide = u_time * CAUSTIC_SPEED;
    pool += 0.18 * sin(pool.yx * 2.7 + vec2(tide, -0.7 * tide));
    pool += 0.055 * cos(pool.yx * 6.3 - tide);
    float net = cellBorders(pool, tide);
    float strength = u_caustics * CAUSTIC_STRENGTH * max(0.0, facingSun) * sunlight * detail * (1.0 + CAUSTIC_BEAT_BOOST * u_beat);
    lit += SUN_COLOUR * net * strength * (0.3 + 0.7 * dot(base, vec3(0.299, 0.587, 0.114)));
  }

  gl_FragColor = vec4(mix(lit, vWater, vFog), vertColor.a);
}
