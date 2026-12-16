// reef_world_vert.glsl - places and animates the whole 3D reef on the graphics card.
//
// WHY THIS EXISTS
//   Each rock, kelp blade and fish is built ONCE (ReefMeshes.pde) and stored on
//   the graphics card. Every frame this program runs once per corner, on the
//   graphics card, all at once, and does the moving there. The CPU only sends
//   a few numbers. The lighting happens per pixel in reef_world_frag.glsl, so
//   surfaces get real texture (kelp streaks, fish scales, mottled rock) instead
//   of one flat colour per triangle.
//
// WHAT IT DOES TO EACH CORNER
//   1. Move it.
//      World meshes (u_mode 0): plants sway. Each corner carries 'motion':
//        x  how much it bends (0 at the root, growing toward the tip)
//        y  where it is in the travelling wave (its own timing)
//        z  how tall its plant is (sway is measured as a share of that; 0 = not a plant)
//        w  how far it pushes out on the beat (urchin spines, anemone tentacles)
//      Fish (u_mode 1): the swim wave bends the body sideways:
//        bend(u) = amplitude * u^2 * sin(waves * 2 pi u - phase)   (u: 0 nose .. 1 tail)
//      For fish, motion.x says which part this is: 0 body, 1 fin, 2 eye.
//
//      THE BEAT, PER THING. Each thing (one kelp, one anemone...) carries its own
//      'identity' number, and from it gets its own delay, lean direction,
//      strength and speed. Each recent beat gives it a smooth push that rises
//      and settles:   bump(t) = (t / rise) * e^(1 - t / rise)   (0 at t = 0, peak 1 at t = rise)
//      and the pushes of the last few beats add up, so nothing ever snaps and
//      no two plants move exactly together.
//   2. Hand the fragment shader where it is in the world, which way it faces,
//      and its own unmoved position (so patterns stick to it as it moves).
//   3. Work out the fog: fade into the water colour by distance:
//        fog = fogMax * (1 - e^(-(distance / fogDistance)^fogCurve))
//      A curve above 1 keeps nearby things clear and solid, and still loses
//      far things in the haze.

#define PROCESSING_LIGHT_SHADER

uniform mat4 transformMatrix;     // set by Processing: 3D position -> screen
uniform mat4 modelviewMatrix;     // set by Processing: 3D position -> camera space

attribute vec4 position;
attribute vec4 color;
attribute vec3 normal;
attribute vec4 motion;            // see above (all 0 for things that never move)
attribute float identity;         // 0..1, different for every thing on the reef

uniform mat4  u_viewToWorld;      // camera space -> world space (the camera's inverse)
uniform vec3  u_waterTop;
uniform vec3  u_waterBottom;
uniform float u_fogDistance;
uniform float u_fogMax;
uniform float u_fogCurve;

uniform float u_mode;             // 0 = world meshes, 1 = a fish
uniform float u_kelpPhase;        // the travelling wave's clock
uniform float u_sway;             // how far plants sway (share of their height)
uniform float u_beatAges[8];      // seconds since each of the last 8 beats (newest first; unused = long ago)
uniform float u_beatPush[8];      // how far each of those beats rocks the plants (share of height, + or -)
uniform float u_fishPhase;
uniform float u_fishAmplitude;
uniform float u_fishWaves;
uniform float u_fishSize;

varying vec4  vertColor;          // the surface's own colour, unlit
varying vec3  vWorld;             // where this point is in the world
varying vec3  vNormal;            // which way it faces, in the world
varying vec3  vLocal;             // its own position before moving (fish: along the body; world: same as vWorld)
varying vec3  vWater;             // the water colour it fades into
varying float vFog;               // how far it has faded into the water (0 clear .. fogMax)
varying float vRoot;              // plants: 0 at the root, 1 at the tip. fish: which part
varying float vPlant;             // 1 for swaying plants, 0 for everything else

const float TAU = 6.2831853;
const float WORLD_HEIGHT = 1000.0;
const vec3  FADE_PER_CHANNEL = vec3(0.55, 0.22, 0.12);
const float LEAN_CURVE = 1.15;      // the beat lean grows a little faster toward the tip than the wave
const int   BEATS_REMEMBERED = 8;
const float DELAY_MAX = 0.3;        // seconds: the latest a thing starts reacting to a beat
const float RISE_MIN = 0.25, RISE_SPREAD = 0.35;          // seconds from a beat's start to its strongest push
const float STRENGTH_MIN = 0.5, STRENGTH_SPREAD = 0.9;    // each thing's share of the push

// A steady random number 0..1 from this thing's identity ('salt' picks which one).
float trait(float salt) { return fract(sin(identity * salt + salt) * 43758.5453); }

float bump(float t, float rise) {
  if (t <= 0.0) return 0.0;
  float x = t / rise;
  return x * exp(1.0 - x);
}

void main() {
  vec4 p = position;
  vLocal = position.xyz;
  vec3 localNormal = normal;

  // 1. Move.
  if (u_mode < 0.5) {
    float bendWeight = motion.x, wave = motion.y, plantHeight = motion.z;
    float delay = DELAY_MAX * trait(12.9898);
    float rise = RISE_MIN + RISE_SPREAD * trait(78.233);
    float strength = STRENGTH_MIN + STRENGTH_SPREAD * trait(37.719);
    float direction = TAU * trait(91.37);
    float lean = 0.0, open = 0.0;
    for (int i = 0; i < BEATS_REMEMBERED; i++) {
      float push = bump(u_beatAges[i] - delay, rise);
      lean += u_beatPush[i] * push;
      open += push;
    }
    lean *= strength * pow(bendWeight, LEAN_CURVE);
    // A swell passes through neighbouring plants together. The existing
    // faster wave still gives each blade its own flutter.
    float surge = dot(p.xz, vec2(0.003, 0.0017)) - 0.68 * u_kelpPhase;
    p.xz += plantHeight * bendWeight * u_sway * vec2(0.52, 0.23) * sin(surge);
    p.x += plantHeight * (bendWeight * u_sway * sin(wave - u_kelpPhase) + lean * cos(direction));
    p.z += plantHeight * (bendWeight * u_sway * 0.5 * sin(wave * 1.3 - u_kelpPhase * 0.8) + lean * sin(direction));
    p.xyz += normal * motion.w * min(open, 1.0) * strength;
    vRoot = bendWeight;
    vPlant = plantHeight > 0.0 ? 1.0 : 0.0;
  } else {
    float u = p.x / u_fishSize + 0.5;
    float frequency = u_fishWaves * TAU;
    float phase = frequency * u - u_fishPhase;
    p.z += u_fishAmplitude * u * u * sin(phase);
    // Transform normals by the inverse transpose of the swim bend.
    // Reflections now travel along the flank with the tail stroke.
    float slope = u_fishAmplitude / u_fishSize *
                  (2.0 * u * sin(phase) + frequency * u * u * cos(phase));
    localNormal.x -= slope * normal.z;
    vRoot = motion.x;
    vPlant = 0.0;
  }

  // 2. Where this corner is in the world, and which way it faces.
  vec4 eye = modelviewMatrix * p;
  vWorld = (u_viewToWorld * eye).xyz;
  vNormal = mat3(u_viewToWorld) * (mat3(modelviewMatrix) * localNormal);
  if (u_mode < 0.5) vLocal = vWorld;

  // 3. Fog.
  float depth = clamp(vWorld.y / WORLD_HEIGHT, 0.0, 1.0);
  float blend = depth * depth * (3.0 - 2.0 * depth);
  vWater = mix(u_waterTop, u_waterBottom, blend) * exp(-FADE_PER_CHANNEL * depth);
  vFog = u_fogMax * (1.0 - exp(-pow(length(eye.xyz) / u_fogDistance, u_fogCurve)));

  vertColor = color;
  gl_Position = transformMatrix * p;
}
