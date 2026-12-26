// Circuit Board parts: every component on the board in one mesh. a_state says
// which entry of the state texture powers the part. Switch knobs (material 3)
// slide to the closed end with that power.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform mat3 normalMatrix;
uniform sampler2D u_state;
uniform float u_stateSide;
uniform float u_speaker;
attribute vec4 position;
attribute vec3 normal;
attribute vec4 a_look;
attribute vec2 a_state;
varying vec3 vNormal;
varying vec4 vLook;
varying vec3 vState;   // power, pulse, level; -1 power for unpowered parts

const float KNOB_TRAVEL = 1.25;
const float CONE_BOTTOM = 1.21, CONE_TRAVEL = 0.9;

void main() {
  vNormal = normalize(normalMatrix * normal);
  vLook = a_look;
  vec3 p = position.xyz;
  vState = vec3(-1.0, 0.0, 0.0);
  if (a_state.x > -0.5) {
    float id = floor(a_state.x + 0.5);
    vec2 uv = (vec2(mod(id, u_stateSide), floor(id / u_stateSide)) + 0.5) / u_stateSide;
    vState = texture2D(u_state, uv).rgb;
    if (a_look.w > 2.5) p.x += (vState.r * 2.0 - 1.0) * KNOB_TRAVEL;
    // The speaker's gold dome and cone are pushed out by the bass.
    if (abs(id - u_speaker) < 0.5 && p.z > CONE_BOTTOM && a_look.w > 1.5 && a_look.r > 0.8) {
      p.z += vState.b * CONE_TRAVEL;
    }
  }
  gl_Position = transformMatrix * vec4(p, 1.0);
}
