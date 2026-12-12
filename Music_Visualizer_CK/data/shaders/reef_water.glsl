// reef_water.glsl - the open water behind the reef (UnderwaterReefScene).
//
// Drawn first, behind everything. Three ideas stacked up:
//
//   1. LIGHT FADES WITH DEPTH. Water swallows light as it goes down, and it
//      swallows red first, then green, so deep water turns blue-black. Each
//      colour channel fades at its own rate: brightness = exp(-rate * depth).
//
//   2. THE SURFACE FROM BELOW. Look up from under the sea and the top of the
//      water is a bright, rippling sheet. Here: a wavy line near the top of the
//      screen, with a shimmering pattern above it that is squashed flat, because
//      we see the surface almost edge-on.
//
//   3. GOD RAYS. Sunlight through moving waves makes long beams that fan out
//      from a point above the screen. Each pixel asks "which direction am I
//      from the sun?" and looks up how bright that direction is in some slowly
//      moving noise. Beams fade the deeper they reach.
//
// Position convention: uv (0,0) is the bottom-left corner, (1,1) the top-right.

#ifdef GL_ES
precision mediump float;
#endif

// ---- inputs, set by ShaderCanvas.pde every frame -----------------------------
uniform vec2  u_resolution;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_beat;

// ---- inputs, set by UnderwaterReefScene.pde ----------------------------------
uniform vec3  u_waterTop;      // colour just under the surface
uniform vec3  u_waterBottom;   // colour at the bottom of the screen
uniform vec3  u_lightColour;   // sunlight colour (rays and surface)
uniform float u_rayStrength;   // 1 = normal, 0 = no rays, more on a drop
uniform float u_cameraShift;   // the camera's sideways drift, in screen heights

// ---- tuning --------------------------------------------------------------------
const vec3  FADE_RATE_PER_CHANNEL = vec3(0.55, 0.22, 0.12); // red dies first
const float NEAR_SURFACE_GLOW = 0.16;       // extra brightness just under the surface
const float NEAR_SURFACE_GLOW_DEPTH = 5.0;  // how quickly that glow fades downward

const float SURFACE_LINE_DEPTH = 0.035;     // where the bright sheet ends (share of height)
const float SURFACE_LINE_WAVE = 0.012;      // how much that line ripples
const float SURFACE_BRIGHTNESS = 0.55;
const float SURFACE_SOFTNESS = 0.05;        // fade from the sheet into the water

const vec2  SUN_POSITION = vec2(0.38, 1.45); // above the top of the screen
const float RAY_COUNT_COARSE = 9.0;         // broad beams
const float RAY_COUNT_FINE = 23.0;          // thin streaks inside them
const float RAY_DRIFT_SPEED = 0.06;
const float RAY_BRIGHTNESS = 0.34;
const float RAY_REACH = 2.1;                // bigger = rays die out sooner
const float RAY_HIGH_BOOST = 0.8;           // highs brighten the rays
const float RAY_BEAT_BOOST = 0.35;          // and each beat flashes them a little
const float WAVE_MID_BOOST = 0.8;           // mids make the surface ripple faster
const float MURK_BASS_BOOST = 0.6;          // bass stirs the cloudy patches

const float MURK_AMOUNT = 0.10;             // slow, cloudy patches in the water
const float MURK_SCALE = 2.2;
const float MURK_SPEED = 0.025;

// Small random-looking numbers from a position. Same input, same output.
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Smooth noise: random values on a grid, blended smoothly in between.
float noise(vec2 p) {
  vec2 cell = floor(p);
  vec2 inside = fract(p);
  vec2 blend = inside * inside * (3.0 - 2.0 * inside);
  float a = hash(cell);
  float b = hash(cell + vec2(1.0, 0.0));
  float c = hash(cell + vec2(0.0, 1.0));
  float d = hash(cell + vec2(1.0, 1.0));
  return mix(mix(a, b, blend.x), mix(c, d, blend.x), blend.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float aspect = u_resolution.x / u_resolution.y;
  float depth = 1.0 - uv.y;                 // 0 at the top, 1 at the bottom
  float t = u_time;

  // 1. Base water colour, then each channel fading at its own rate.
  vec3 colour = mix(u_waterTop, u_waterBottom, smoothstep(0.0, 1.0, depth));
  colour *= exp(-FADE_RATE_PER_CHANNEL * depth);
  colour += u_lightColour * NEAR_SURFACE_GLOW * exp(-depth * NEAR_SURFACE_GLOW_DEPTH);

  // A little sideways parallax so the water moves with the camera.
  float x = uv.x * aspect + u_cameraShift * 0.25;

  // 2. The underside of the surface.
  float waveTime = t * (1.0 + WAVE_MID_BOOST * u_mid);
  float waves = noise(vec2(x * 5.0 + waveTime * 0.35, waveTime * 0.20))
              + 0.5 * noise(vec2(x * 13.0 - waveTime * 0.55, waveTime * 0.30 + 4.0));
  float surfaceLine = SURFACE_LINE_DEPTH + SURFACE_LINE_WAVE * waves;
  float aboveLine = 1.0 - smoothstep(surfaceLine, surfaceLine + SURFACE_SOFTNESS, depth);
  // Shimmer: noise stretched wide and squashed flat, sharpened into bright cells.
  float shimmer = noise(vec2(x * 9.0 + t * 0.4, depth * 90.0 - t * 1.2));
  shimmer = smoothstep(0.45, 0.95, shimmer);
  colour = mix(colour, u_lightColour, aboveLine * SURFACE_BRIGHTNESS * (0.45 + 0.55 * shimmer));

  // 3. God rays fanning out from the sun above the screen.
  vec2 sun = vec2(SUN_POSITION.x * aspect + u_cameraShift * 0.1, SUN_POSITION.y);
  vec2 fromSun = vec2(x, uv.y) - sun;
  float direction = atan(fromSun.x, -fromSun.y);   // 0 = straight down
  float coarse = noise(vec2(direction * RAY_COUNT_COARSE, t * RAY_DRIFT_SPEED));
  float fine   = noise(vec2(direction * RAY_COUNT_FINE + 7.0, t * RAY_DRIFT_SPEED * 2.3));
  float rays = smoothstep(0.35, 0.95, coarse) * (0.55 + 0.45 * fine);
  float rayFade = exp(-depth * RAY_REACH);
  float rayPower = RAY_BRIGHTNESS * u_rayStrength * (1.0 + RAY_HIGH_BOOST * u_high + RAY_BEAT_BOOST * u_beat);
  colour += u_lightColour * rays * rayFade * rayPower;

  // Slow cloudy patches, so the water is never a perfectly clean gradient.
  float murk = noise(vec2(x, uv.y) * MURK_SCALE + vec2(t * MURK_SPEED, -t * MURK_SPEED * 0.6));
  float murkAmount = MURK_AMOUNT * (1.0 + MURK_BASS_BOOST * u_bass);
  colour *= 1.0 - murkAmount + murkAmount * 2.0 * murk;

  // Tiny noise breaks up colour banding in the smooth gradient.
  colour += (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0;

  gl_FragColor = vec4(colour, 1.0);
}
