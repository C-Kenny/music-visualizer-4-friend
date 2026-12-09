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

uniform mat4  u_viewToWorld;      // camera space -> world space (the camera's inverse)
uniform vec3  u_waterTop;
uniform vec3  u_waterBottom;
uniform float u_fogDistance;
uniform float u_fogMax;
uniform float u_fogCurve;

uniform float u_mode;             // 0 = world meshes, 1 = a fish
uniform float u_kelpPhase;        // the travelling wave's clock
uniform float u_sway;             // how far plants sway (share of their height)
uniform float u_kelpLean;         // the beat-to-beat rocking (share of height, + or -)
uniform float u_beat;             // 1 on a beat, fading to 0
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

void main() {
  vec4 p = position;
  vLocal = position.xyz;

  // 1. Move.
  if (u_mode < 0.5) {
    float bendWeight = motion.x, wave = motion.y, plantHeight = motion.z;
    p.x += plantHeight * (bendWeight * u_sway * sin(wave - u_kelpPhase) + u_kelpLean * pow(bendWeight, LEAN_CURVE));
    p.z += plantHeight * bendWeight * u_sway * 0.5 * sin(wave * 1.3 - u_kelpPhase * 0.8);
    p.xyz += normal * motion.w * u_beat;
    vRoot = bendWeight;
    vPlant = plantHeight > 0.0 ? 1.0 : 0.0;
  } else {
    float u = p.x / u_fishSize + 0.5;
    p.z += u_fishAmplitude * u * u * sin(u_fishWaves * TAU * u - u_fishPhase);
    vRoot = motion.x;
    vPlant = 0.0;
  }

  // 2. Where this corner is in the world, and which way it faces.
  vec4 eye = modelviewMatrix * p;
  vWorld = (u_viewToWorld * eye).xyz;
  vNormal = mat3(u_viewToWorld) * (mat3(modelviewMatrix) * normal);
  if (u_mode < 0.5) vLocal = vWorld;

  // 3. Fog.
  float depth = clamp(vWorld.y / WORLD_HEIGHT, 0.0, 1.0);
  float blend = depth * depth * (3.0 - 2.0 * depth);
  vWater = mix(u_waterTop, u_waterBottom, blend) * exp(-FADE_PER_CHANNEL * depth);
  vFog = u_fogMax * (1.0 - exp(-pow(length(eye.xyz) / u_fogDistance, u_fogCurve)));

  vertColor = color;
  gl_Position = transformMatrix * p;
}
