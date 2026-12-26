// Circuit Maze light: a white-hot core, a coloured halo, signals running away
// from the battery and a spark while a live switch moves.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_flow, u_pulse, u_beat, u_bass;

varying vec4 vLink;    // fraction along, cells across, link length, plain wire
varying vec3 vState;   // closed, light at both ends
varying vec3 vRun;
varying vec3 vTint;

const float HINGE_AT = 0.26, CONTACT_AT = 0.74;
const float SIGNAL_SPACING = 7.0;    // cells

void main() {
  float u = vLink.x, cells = vLink.z;
  float closed = max(vState.r, vLink.w);
  float letter = vRun.z;

  // Joined, light crosses the link. Open, each side only shows its own end,
  // faintly: a live stub waiting for its switch.
  float joined = smoothstep(0.88, 1.0, closed);
  float across = mix(vState.g, vState.b, clamp(u, 0.0, 1.0));
  float ownEnd = u < CONTACT_AT ? vState.g : vState.b;
  float power = mix(ownEnd * 0.07, across * min(1.0, 3.0 * min(vState.g, vState.b) + 0.1), joined);

  float beyond = (u - clamp(u, 0.0, 1.0)) * cells;
  float away = length(vec2(beyond, vLink.y));
  float fade = smoothstep(0.62, 0.30, away);
  float core = smoothstep(0.075, 0.025, away);
  float halo = exp(-away * mix(9.0, 6.5, letter)) * fade;

  float run = mix(vRun.x, vRun.y, clamp(u, 0.0, 1.0));
  float signal = pow(0.5 + 0.5 * cos(6.2831853 * (run - u_flow) / SIGNAL_SPACING), 10.0);
  float behind = u_pulse - run;
  float pulse = behind > 0.0 ? exp(-behind * 0.28) : 0.0;

  float strength = mix(0.42, 1.0, letter) * (0.75 + 0.30 * u_bass + 0.25 * u_beat);
  vec3 col = vTint * halo * (0.75 + 0.5 * signal + 1.1 * pulse) * strength;
  col += mix(vTint, vec3(1.0), 0.55) * core * (0.55 + 0.35 * signal + 0.6 * pulse) * strength;
  col *= power;

  // Spark at the contact while the blade moves and either side is live.
  float moving = 4.0 * vState.r * (1.0 - vState.r) * (1.0 - vLink.w);
  float gap = length(vec2((u - CONTACT_AT) * cells, vLink.y));
  col += vec3(1.0, .85, .6) * moving * max(vState.g, vState.b) * exp(-gap * 14.0) * 1.6;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
