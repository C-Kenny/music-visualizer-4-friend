// Circuit Maze light: flat quads around every wire, swinging with the blades.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform sampler2D u_state;
uniform sampler2D u_run;     // r, g = cells of wire from the battery at each end, b letter
uniform sampler2D u_tint;
uniform float u_side;
attribute vec4 position;
attribute vec4 a_link;       // link id, fraction along, cells across, link length
attribute vec4 a_hinge;      // hinge x, y, swing direction, 1 = plain wire
varying vec4 vLink;
varying vec3 vState;
varying vec3 vRun;
varying vec3 vTint;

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
  vec2 uv = texel(floor(a_link.x + 0.5));
  vLink = vec4(a_link.yzw, a_hinge.w);
  vState = texture2D(u_state, uv).rgb;
  if (max(vState.g, vState.b) < 0.004) {   // dark link: nothing to draw
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vRun = vTint = vec3(0.0);
    return;
  }
  vRun = texture2D(u_run, uv).rgb * vec3(255.0, 255.0, 1.0);
  vTint = texture2D(u_tint, uv).rgb;
  gl_Position = transformMatrix * vec4(swingBlade(position.xyz, a_hinge, vState.r), 1.0);
}
