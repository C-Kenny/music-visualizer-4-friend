// Circuit Maze hardware: wires, knife switches and posts in one mesh. The
// link's state texture moves each blade and says how much current it carries.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform mat3 normalMatrix;
uniform sampler2D u_state;   // r closed, g light at the first end, b at the second
uniform sampler2D u_tint;
uniform float u_side;
attribute vec4 position;
attribute vec3 normal;
attribute vec4 a_look;
attribute vec4 a_link;       // link id (-1 = post), fraction along
attribute vec4 a_hinge;      // hinge x, y, swing direction
varying vec3 vNormal;
varying vec4 vLook;
varying vec3 vHeat;

// The blade swings about its hinge: open points away from the contact and
// lifts a little towards the viewer.
const float OPEN_ANGLE = 0.72;
const float OPEN_LIFT = 0.35;

vec3 swingBlade(vec3 p, vec4 hinge, float closed) {
  if (abs(hinge.z) < 0.5) return p;
  float open = 1.0 - smoothstep(0.0, 1.0, closed);
  float angle = OPEN_ANGLE * open * hinge.z;
  vec2 arm = p.xy - hinge.xy;
  p.xy = hinge.xy + vec2(cos(angle) * arm.x - sin(angle) * arm.y, sin(angle) * arm.x + cos(angle) * arm.y);
  p.z += length(arm) * OPEN_LIFT * open;
  return p;
}

vec2 texel(float id) {
  return (vec2(mod(id, u_side), floor(id / u_side)) + 0.5) / u_side;
}

void main() {
  vNormal = normalize(normalMatrix * normal);
  vLook = a_look;
  vHeat = vec3(0.0);
  vec3 p = position.xyz;
  if (a_link.x > -0.5) {
    vec2 uv = texel(floor(a_link.x + 0.5));
    vec3 state = texture2D(u_state, uv).rgb;
    p = swingBlade(p, a_hinge, state.r);
    float lit = min(state.g, state.b) * smoothstep(0.9, 1.0, state.r);
    vHeat = texture2D(u_tint, uv).rgb * lit;
  }
  gl_Position = transformMatrix * vec4(p, 1.0);
}
