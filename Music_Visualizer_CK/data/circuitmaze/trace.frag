// Circuit Maze traces: glowing powered copper, travelling signal packets,
// amber switch contacts in a closed gate and bright solder pads at the nodes.
// Drawn with ADD blending on top of the board.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform sampler2D u_state; // r = open amount (0..1), g = power at node 1, b = power at node 2
uniform float u_stateSide;
uniform float u_flow, u_bass, u_mid, u_beat;

varying vec4 vUv;
varying vec4 vGate;

void main() {
  float id = floor(vGate.x + 0.5);
  float side = u_stateSide;
  vec2 stateUv = (vec2(mod(id, side), floor(id / side)) + 0.5) / side;
  vec3 state = texture2D(u_state, stateUv).rgb;

  float openVis = state.r;
  float along = vGate.z;
  float across = vUv.y;
  float a = abs(across);
  float centre = abs(along - 0.5);
  float gap = (1.0 - openVis) * 0.19;
  float inTrace = smoothstep(gap - 0.006, gap + 0.014, centre);

  // Keep the ribbon's glow inside its quad, then shape core and bloom.
  float edgeWindow = smoothstep(1.0, 0.68, a);
  float core = smoothstep(0.32, 0.15, a);
  float halo = exp(-a * a * 3.2) * edgeWindow;

  float energy = mix(state.g, state.b, along);
  float lit = smoothstep(0.05, 0.85, energy);
  float letter = vGate.y;
  float seed = vUv.z;
  float phase = vUv.x;

  // Continuous signal wave moving toward +x/+y, sped up by bass and beats.
  float scroll = phase * 0.42 - u_flow * 0.55;
  float head = pow(max(0.0, sin(6.2831853 * scroll)), 12.0);
  float tail = pow(max(0.0, sin(6.2831853 * (phase * 0.84 - u_flow * 1.15 + seed * 2.3))), 20.0);
  float flow = head + 0.55 * tail;
  float heat = 0.55 + 0.85 * u_beat + 0.45 * u_bass + 0.18 * seed;

  vec3 cyan = vec3(0.10, 0.78, 0.74);
  vec3 letterTint = vec3(0.32, 1.00, 0.92);
  vec3 hot = vec3(0.62, 1.00, 0.96);
  vec3 wire = mix(cyan, letterTint, letter);
  vec3 pulseCol = mix(hot, vec3(1.00, 0.86, 0.52), 0.35 * u_beat);

  vec3 col = vec3(0.0);
  // Etched, unpowered copper: barely there.
  col += vec3(0.012, 0.052, 0.060) * inTrace * (1.0 - lit * 0.82) * (core * 0.8 + halo * 0.25);
  // Powered trace body, breathing with the bass and mids.
  col += wire * lit * inTrace * (core * (0.36 + 0.34 * u_bass + 0.30 * u_mid) + halo * (0.09 + 0.12 * u_beat));
  // Signal packets racing along the powered wires.
  col += pulseCol * lit * inTrace * flow * heat * (core * 1.30 + halo * 0.42);
  // Bright solder pads at both ends of every gate.
  float padDist = length(vec2(min(along, 1.0 - along), across * 0.33));
  float pad = smoothstep(0.125, 0.035, padDist);
  col += mix(wire, hot, 0.55) * pad * energy * (0.50 + 0.85 * u_beat + 0.35 * u_bass);
  // Closed switch: two amber contacts either side of the gap.
  float closed = 1.0 - openVis;
  float contact = exp(-pow((centre - gap) / 0.022, 2.0)) * smoothstep(0.58, 0.20, a);
  col += vec3(1.00, 0.50, 0.14) * contact * closed * (0.30 + 0.55 * u_beat) * (0.45 + 0.55 * energy);
  // White click as the switch closes or opens.
  float flip = smoothstep(0.16, 0.0, abs(openVis - 0.5));
  col += vec3(1.00, 0.90, 0.66) * contact * flip * 1.1;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
