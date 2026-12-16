// Ghost Band characters: skinning on the GPU.
// Every vertex follows two bones (skin.xy) with two weights (skin.zw). Per
// bone the CPU sends a 3x4 matrix as three rows (a turn about the bone's rest
// head, then a move to where the head is now). The rest pose itself is the
// vertex position, so an unposed bone (identity) leaves the mesh as modelled.
#define PROCESSING_LIGHT_SHADER
#define MOST_BONES 24

uniform mat4 transformMatrix;
uniform mat4 modelviewMatrix;
uniform mat3 normalMatrix;
uniform vec4 boneRows[MOST_BONES * 3];
uniform float boneGlow[MOST_BONES];   // hit flash per bone

attribute vec4 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec4 skin;                  // bone 0, bone 1, weight 0, weight 1
attribute vec2 ghost;                 // opacity (0 = mist), self-lit (1 = glowing stick)

varying vec3 vNormal;
varying vec3 vView;
varying vec3 vStage;
varying vec3 vColour;
varying float vOpacity;
varying float vSelfLit;
varying float vHit;

vec3 movePoint(int bone, vec4 p) {
  int row = bone * 3;
  return vec3(dot(boneRows[row], p), dot(boneRows[row + 1], p), dot(boneRows[row + 2], p));
}
vec3 turnDirection(int bone, vec3 v) {
  int row = bone * 3;
  return vec3(dot(boneRows[row].xyz, v), dot(boneRows[row + 1].xyz, v), dot(boneRows[row + 2].xyz, v));
}

void main() {
  int first = int(skin.x + 0.5);
  int second = int(skin.y + 0.5);
  vec4 rest = vec4(position.xyz, 1.0);
  vec3 p = movePoint(first, rest) * skin.z + movePoint(second, rest) * skin.w;
  vec3 n = turnDirection(first, normal) * skin.z + turnDirection(second, normal) * skin.w;
  vec4 eye = modelviewMatrix * vec4(p, 1.0);
  vStage = p;
  vView = eye.xyz;
  vNormal = normalize(normalMatrix * n);
  vColour = color.rgb;
  vOpacity = ghost.x;
  vSelfLit = ghost.y;
  vHit = boneGlow[first] * skin.z + boneGlow[second] * skin.w;
  gl_Position = transformMatrix * vec4(p, 1.0);
}
