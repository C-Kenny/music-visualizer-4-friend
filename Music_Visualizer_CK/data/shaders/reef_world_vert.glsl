// reef_world_vert.glsl - lights, fogs and animates the whole 3D reef on the graphics card.
//
// WHY THIS EXISTS
//   Before, the CPU rebuilt every rock, kelp blade and fish corner by corner
//   each frame, and worked out its lighting and fog in Java. Now each thing is
//   built ONCE (ReefMeshes.pde) and stored on the graphics card. Every frame
//   this program runs once per corner, on the graphics card, all at once, and
//   does the moving, lighting and fogging there. The CPU only sends a few numbers.
//
// WHAT IT DOES TO EACH CORNER
//   1. Move it.
//      World meshes (u_mode 0): plants sway. Each corner carries 'motion':
//        x  how much it bends (0 at the root, growing toward the tip)
//        y  where it is in the travelling wave (its own timing)
//        z  how tall its plant is (sway is measured as a share of that)
//        w  how far it pushes out on the beat (urchin spines, anemone tentacles)
//      Fish (u_mode 1): the swim wave bends the body sideways:
//        bend(u) = amplitude * u^2 * sin(waves * 2 pi u - phase)   (u: 0 nose .. 1 tail)
//   2. Light it: brightness = ambient + diffuse * sunlight * max(0, normal . sun),
//      plus a white glint where the surface mirrors the sun toward the camera.
//      Sunlight fades with depth: exp(-1.2 * y / 1000). Thin things (leaves,
//      fins) are lit from whichever side faces the camera.
//   3. Fog it: fade into the water colour by distance:
//      fog = fogMax * (1 - e^(-distance / fogDistance)).
//
// Same maths as MathSprites (sunlight3, shade) and Reef3DView (fogAt,
// waterSeenAt), so the shader-drawn reef matches the rest of the scene.

#define PROCESSING_LIGHT_SHADER

uniform mat4 transformMatrix;     // set by Processing: 3D position -> screen
uniform mat4 modelviewMatrix;     // set by Processing: 3D position -> camera space

attribute vec4 position;
attribute vec4 color;
attribute vec3 normal;
attribute vec4 motion;            // see above (all 0 for things that never move)

uniform mat4  u_viewToWorld;      // camera space -> world space (the camera's inverse)
uniform vec3  u_cameraWorld;
uniform vec3  u_sun;              // unit direction toward the sun (y is down, so up is negative)
uniform float u_lightScale;       // drop build-up dims it, the drop brightens it
uniform vec3  u_waterTop;
uniform vec3  u_waterBottom;
uniform float u_fogDistance;
uniform float u_fogMax;
uniform float u_ambient;
uniform float u_diffuse;
uniform float u_glint;
uniform float u_glintSharpness;

uniform float u_mode;             // 0 = world meshes, 1 = a fish
uniform float u_kelpPhase;        // the travelling wave's clock
uniform float u_sway;             // how far plants sway (share of their height)
uniform float u_kelpLean;         // the beat-to-beat rocking (share of height, + or -)
uniform float u_beat;             // 1 on a beat, fading to 0
uniform float u_fishPhase;
uniform float u_fishAmplitude;
uniform float u_fishWaves;
uniform float u_fishSize;

varying vec4 vertColor;

const float TAU = 6.2831853;
const float SUNLIGHT_FALLOFF = 1.2;
const float WORLD_HEIGHT = 1000.0;
const vec3  FADE_PER_CHANNEL = vec3(0.55, 0.22, 0.12);
const float LEAN_CURVE = 1.15;      // the beat lean grows a little faster toward the tip than the wave

void main() {
  vec4 p = position;

  // 1. Move.
  if (u_mode < 0.5) {
    float bendWeight = motion.x, wave = motion.y, plantHeight = motion.z;
    p.x += plantHeight * (bendWeight * u_sway * sin(wave - u_kelpPhase) + u_kelpLean * pow(bendWeight, LEAN_CURVE));
    p.z += plantHeight * bendWeight * u_sway * 0.5 * sin(wave * 1.3 - u_kelpPhase * 0.8);
    p.xyz += normal * motion.w * u_beat;
  } else {
    float u = p.x / u_fishSize + 0.5;
    p.z += u_fishAmplitude * u * u * sin(u_fishWaves * TAU * u - u_fishPhase);
  }

  // Where this corner is in the world, and which way it faces.
  vec4 eye = modelviewMatrix * p;
  vec3 world = (u_viewToWorld * eye).xyz;
  vec3 worldNormal = normalize(mat3(u_viewToWorld) * (mat3(modelviewMatrix) * normal));
  vec3 toCamera = normalize(u_cameraWorld - world);
  if (dot(worldNormal, toCamera) < 0.0) worldNormal = -worldNormal;   // light thin things from the side we see

  // 2. Light.
  float sunlight = clamp(exp(-SUNLIGHT_FALLOFF * world.y / WORLD_HEIGHT) * u_lightScale, 0.0, 1.0);
  float brightness = u_ambient + u_diffuse * sunlight * max(0.0, dot(worldNormal, u_sun));
  vec3 halfway = normalize(u_sun + toCamera);
  float glint = u_glint * sunlight * pow(max(0.0, dot(worldNormal, halfway)), u_glintSharpness);
  vec3 lit = min(color.rgb * brightness, vec3(1.0));
  lit += (1.0 - lit) * glint;

  // 3. Fog.
  float depth = clamp(world.y / WORLD_HEIGHT, 0.0, 1.0);
  float blend = depth * depth * (3.0 - 2.0 * depth);
  vec3 water = mix(u_waterTop, u_waterBottom, blend) * exp(-FADE_PER_CHANNEL * depth);
  float fog = u_fogMax * (1.0 - exp(-length(eye.xyz) / u_fogDistance));

  vertColor = vec4(mix(lit, water, fog), color.a);
  gl_Position = transformMatrix * p;
}
