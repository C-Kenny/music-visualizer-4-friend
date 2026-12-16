// Ghost Band stage: one mesh, every part moved here on the GPU.
// Each vertex knows its part (rig.x), the part's pivot, and how much it
// bulges (rig.y, 1 at a skin's centre, 0 at its rim). Per part the CPU sends
// a swing (axis + angle) and a push (direction + distance).
#define PROCESSING_LIGHT_SHADER
#define PARTS 10
#define GROUPS 4
#define FLOOR_PART 8

uniform mat4 transformMatrix;
uniform mat4 modelviewMatrix;
uniform mat3 normalMatrix;
uniform vec4 swing[PARTS];        // xyz = axis, w = angle in radians
uniform vec4 push[PARTS];         // xyz = direction, w = metres at the centre of a skin
uniform float partGlow[PARTS];    // extra glow from the music
uniform vec4 groupColour[GROUPS]; // rgb = neon colour, w = resting glow

attribute vec4 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec3 pivot;
attribute vec4 rig;               // part, bulge weight, bulge steepness, unused
attribute vec2 look;              // colour group, glows by itself

varying vec3 vNormal;             // view space, for the rim light
varying vec3 vStageNormal;        // stage space, for the key light
varying vec3 vView;
varying vec3 vStage;
varying vec3 vColour;
varying vec3 vNeon;
varying float vGlow;
varying float vEmissive;
varying float vFloor;

// Rotate v about the unit axis k by angle a (Rodrigues' formula).
vec3 turn(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

void main() {
  int part = int(rig.x + 0.5);
  int group = int(look.x + 0.5);
  vec3 local = position.xyz - pivot;
  vec3 n = normal;

  // Skins and cones: a dome-shaped push, normals tilted to match the dome.
  vec4 pushNow = push[part];
  vec3 along = pushNow.xyz * dot(local, pushNow.xyz);
  vec3 across = local - along;
  local += pushNow.xyz * pushNow.w * rig.y;
  float facing = dot(n, pushNow.xyz);
  n = normalize(n + across * rig.z * pushNow.w * sign(facing) * step(0.5, abs(facing)));

  // Beater, hi-hat, cymbal: swing about the pivot.
  vec4 swingNow = swing[part];
  local = turn(local, swingNow.xyz, swingNow.w);
  n = turn(n, swingNow.xyz, swingNow.w);

  vec3 p = pivot + local;
  vec4 eye = modelviewMatrix * vec4(p, 1.0);
  vStage = p;
  vView = eye.xyz;
  vNormal = normalize(normalMatrix * n);
  vStageNormal = n;
  vColour = color.rgb;
  vNeon = groupColour[group].rgb;
  vGlow = groupColour[group].w + partGlow[part];
  vEmissive = look.y;
  vFloor = part == FLOOR_PART ? 1.0 : 0.0;
  gl_Position = transformMatrix * vec4(p, 1.0);
}
