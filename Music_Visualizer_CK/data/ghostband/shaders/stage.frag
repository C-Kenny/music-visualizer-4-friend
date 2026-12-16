// Ghost Band stage surfaces: dark bodies, neon rims, glowing strips, haze.
#ifdef GL_ES
precision mediump float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform vec4 ring;      // kick ripple on the floor: centre x, centre z, radius, strength
uniform float haze;     // 0 clear .. 1 thick

varying vec3 vNormal;
varying vec3 vStageNormal;
varying vec3 vView;
varying vec3 vStage;
varying vec3 vColour;
varying vec3 vNeon;
varying float vGlow;
varying float vEmissive;
varying float vFloor;

const vec3 KEY_DIRECTION = vec3(-0.35, 0.85, -0.4);   // from above and behind the band
const vec3 KEY_COLOUR = vec3(0.55, 0.6, 0.8);
const vec3 FILL_DIRECTION = vec3(0.5, 0.25, 0.85);    // weak, from the audience
const vec3 FILL_COLOUR = vec3(0.12, 0.1, 0.16);
const vec3 HAZE_COLOUR = vec3(0.035, 0.03, 0.06);

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 stageNormal = normalize(vStageNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 toEye = normalize(-vView);
  float key = abs(dot(stageNormal, normalize(KEY_DIRECTION)));
  float fill = max(dot(stageNormal, normalize(FILL_DIRECTION)), 0.0);
  vec3 colour = vColour * (0.03 + KEY_COLOUR * key * 0.42 + FILL_COLOUR * fill);

  // Rim: surfaces seen edge-on catch the neon, stronger when the music hits.
  float edgeOn = 1.0 - abs(dot(n, toEye));
  float rim = edgeOn * edgeOn * edgeOn * edgeOn;
  colour += vNeon * rim * (0.25 + 1.6 * vGlow);
  colour += vNeon * vColour * vGlow * 0.35;           // the whole part warms up a little
  colour = mix(colour, vNeon * (0.8 + 1.5 * vGlow), vEmissive);

  if (vFloor > 0.5) {
    // Planks, a ripple from the kick drum, and a faint neon pool under the band.
    float plank = smoothstep(0.92, 1.0, fract(vStage.x * 3.0));
    colour *= 1.0 - 0.45 * plank;
    float fromKick = length(vStage.xz - ring.xy);
    float ripple = exp(-pow((fromKick - ring.z) * 5.0, 2.0)) * ring.w;
    colour += vNeon * ripple * 0.7;
    colour += vNeon * 0.05 * exp(-fromKick * 0.9);
  }

  // Haze: distance fog, plus a low layer that hugs the floor.
  float depth = -vView.z;
  float fog = 1.0 - exp(-depth * 0.05 * haze);
  float lowFog = exp(-max(vStage.y, 0.0) * 2.2) * haze * 0.18;
  colour = mix(colour, HAZE_COLOUR, clamp(fog, 0.0, 0.8));
  colour += vNeon * lowFog * 0.25;
  gl_FragColor = vec4(colour, 1.0);
}
