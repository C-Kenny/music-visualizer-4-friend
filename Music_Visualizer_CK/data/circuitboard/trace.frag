// Circuit Board copper, drawn twice: u_glow 0 paints the board surface
// (copper under solder mask, bare pads, lettering, shadows), u_glow 1 adds
// the light of powered copper. Signals travel away from the source because
// every piece knows its distance along the wire.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform sampler2D u_state;   // r power, g pulse position in cells / 255, b level
uniform float u_stateSide, u_flow, u_beat, u_glow;

varying vec4 vSeg;
varying vec4 vInfo;
varying vec3 vTint;

const float PULSE_TAIL = 14.0;      // cells, as in CircuitBoard.pde
const float PACKET_SPACING = 9.0;   // cells between the small moving signals

void main() {
  float across = vSeg.x, along = vSeg.y, len = vSeg.z, halfWidth = vSeg.w;
  float kind = floor(vInfo.z + 0.5);

  if (kind > 4.5) {                 // contact shadow: a soft box
    vec2 outside = abs(vec2(along, across)) - vec2(halfWidth, len) + 0.6;
    float away = length(max(outside, 0.0));
    gl_FragColor = vec4(0.0, 0.0, 0.0, 0.62 * smoothstep(1.9, 0.0, away));
    return;
  }

  // Distance to the rounded outline of the piece, negative inside.
  float edge = length(vec2(across, along - clamp(along, 0.0, len))) - halfWidth;
  float soft = max(fwidth(edge), 1e-4);
  float inside = smoothstep(soft, -soft, edge);

  vec3 state = vec3(0.0);
  if (vInfo.x > -0.5) {
    float id = floor(vInfo.x + 0.5);
    state = texture2D(u_state, (vec2(mod(id, u_stateSide), floor(id / u_stateSide)) + 0.5) / u_stateSide).rgb;
  }
  float power = state.r;
  float distanceRun = vInfo.y + clamp(along, 0.0, len);
  float behind = state.g * 255.0 - distanceRun;
  float pulse = behind > 0.0 && state.g < 0.998 ? smoothstep(0.0, 0.8, behind) * exp(-behind * 4.0 / PULSE_TAIL) : 0.0;
  float packet = pow(0.5 + 0.5 * cos(6.2831853 * (distanceRun - u_flow) / PACKET_SPACING), 14.0);
  float back = kind > 3.5 ? 0.4 : 1.0;   // copper on the back shines through dimly

  if (u_glow > 0.5) {
    float spread = exp(-max(edge, 0.0) * 3.4) * smoothstep(1.3, 0.5, edge);
    float light = 0.10 + 0.22 * packet + 0.75 * pulse;
    gl_FragColor = vec4(vTint * spread * light * power * back, 1.0);
    return;
  }

  vec3 col;
  float alpha = inside;
  if (kind < 0.5) {
    // Copper under solder mask: a lighter green ridge, lit along one side.
    float ridge = smoothstep(-halfWidth, halfWidth, -across) * 0.35 + 0.75;
    col = vec3(.050, .205, .150) * ridge;
    vec3 hot = mix(vTint, vec3(1.0), 0.45 * packet + 0.55 * pulse);
    col = mix(col, hot * (0.50 + 0.30 * packet + 0.35 * pulse), power * 0.92);
  } else if (kind < 1.5) {
    col = vec3(.62, .60, .55);                                   // tinned pad
  } else if (kind < 2.5) {
    float hole = smoothstep(-soft, soft, edge + halfWidth * 0.55);
    col = mix(vec3(.01, .015, .015), vec3(.70, .52, .22), hole); // plated via
  } else if (kind < 3.5) {
    col = vec3(.74, .78, .74);                                   // white lettering
    alpha *= 0.8;
  } else {
    col = mix(vec3(.020, .095, .072), vTint * 0.35, power * 0.7);
    alpha *= 0.8;
  }
  gl_FragColor = vec4(col, alpha);
}
