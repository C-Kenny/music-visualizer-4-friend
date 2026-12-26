// Circuit Board parts: matte plastic, plated metal, LED lenses and switch knobs.
#ifdef GL_ES
precision highp float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float u_beat;

varying vec3 vNormal;
varying vec4 vLook;
varying vec3 vState;

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 L = normalize(vec3(-.42, -.50, .76));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float key = max(dot(n, L), 0.0);
  float highlight = max(dot(n, H), 0.0);
  float sky = 0.5 - 0.5 * n.y;               // cool light from the top of the screen
  float mat = vLook.w;
  vec3 col;
  if (mat > 2.5) {
    col = vLook.rgb * (0.25 + 0.75 * key);
  } else if (mat > 1.5) {
    // Plated metal: a broad and a tight highlight over a dark base.
    float broad = pow(highlight, 8.0), tight = pow(highlight, 60.0);
    col = vLook.rgb * (0.16 + 0.42 * key + 0.10 * sky + 0.45 * broad) + vec3(1.0, .96, .88) * tight * .35;
  } else if (mat > 0.5) {
    // LED lens: tinted plastic when dark, burning towards white when driven.
    // A switch's LED (power = closed) follows the level: closed and live.
    float drive = max(vState.r, 0.0);
    vec3 off = vLook.rgb * (0.10 + 0.16 * key) + vec3(.5) * pow(highlight, 40.0) * .4;
    vec3 lit = mix(vLook.rgb, vec3(1.0), 0.45 * pow(max(n.z, 0.0), 3.0)) * (1.05 + 0.25 * u_beat);
    col = mix(off, lit, smoothstep(0.05, 0.9, drive));
  } else {
    col = vLook.rgb * (0.30 + 0.85 * key + 0.15 * sky) + vec3(.10, .11, .12) * pow(highlight, 14.0) * .6;
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
