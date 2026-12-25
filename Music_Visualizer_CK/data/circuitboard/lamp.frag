// Circuit Board goal lamp: a metal pedestal and collar carrying a glass bulb.
// The bulb is a dim teal ember while the path is broken and burns warm gold
// with a swirling filament when the flood fill reaches the goal node.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_time, u_flow, u_bass, u_beat, u_lamp;

varying vec3 vNormal;
varying vec3 vLocal;
varying vec4 vLook;

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 L = normalize(vec3(-.36, -.52, .78));
  float key = max(dot(n, L), 0.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 40.0);
  float rim = pow(1.0 - max(n.z, 0.0), 3.0);
  float mat = vLook.w;
  vec3 col;

  if (mat > 1.5) {
    // Pedestal, collar, hoop: painted metal plus gold with a beat glint.
    col = vLook.rgb * (0.22 + 1.05 * key);
    col += vec3(1.0, .88, .62) * spec * (0.7 + 0.8 * u_lamp + 0.4 * u_beat);
    col += vec3(.30, .42, .40) * rim * (0.35 + 0.35 * u_bass);
  } else if (mat > 0.5) {
    // Glass bulb.
    vec3 bulbOff = vec3(.020, .055, .068) + vec3(.10, .30, .32) * rim * (0.45 + 0.35 * u_bass);
    float core = exp(-2.4 * length(vLocal.xy));
    float angle = atan(vLocal.y, vLocal.x + 1e-5);
    float swirl = 0.5 + 0.5 * sin(vLocal.z * 17.0 + angle * 3.0 - u_time * 2.6 - u_flow * 3.0);
    float heat = clamp(u_lamp + 0.08 * swirl, 0.0, 1.0);
    vec3 warm = mix(vec3(1.0, .42, .10), vec3(1.0, .88, .55), clamp(core * .75 + swirl * .35, 0.0, 1.0));
    float fire = (0.55 + 1.05 * u_lamp + 0.55 * u_beat + 0.30 * u_bass)
               * (0.55 + 0.30 * swirl + 0.75 * core);
    vec3 lit = warm * fire;
    col = mix(bulbOff, lit, smoothstep(.05, .55, heat));
    col += vec3(1.0, .55, .20) * rim * u_lamp * (0.45 + 0.35 * u_beat);
  } else {
    col = vLook.rgb * (0.30 + 0.80 * key) + vec3(.2, .4, .4) * rim * .4;
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
