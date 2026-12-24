// They Dont Know party diorama: surfaces.
// The baked vertex colour is the lighting; this adds a neon rim, self-lit
// bulbs and LEDs, sparkle on the disco ball, and a little distance haze.
#ifdef GL_ES
precision mediump float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform float uTime;       // seconds since the scene started
uniform float uPulse;      // beat flash, 0..1, fades by elapsed time
uniform float uWarmth;     // music level, 0..1
uniform float uGlow;       // user knob: how much neon
uniform float uHaze;       // user knob: how much haze
uniform vec3 uNeon;        // neon colour driven by the music

varying vec3 vNormal;
varying vec3 vView;
varying vec3 vPosition;
varying vec3 vColour;
varying vec2 vParty;

const vec3 HAZE_COLOUR = vec3(0.025, 0.018, 0.055);

void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 toEye = normalize(-vView);
  float edgeOn = 1.0 - abs(dot(n, toEye));
  float rim = edgeOn * edgeOn * edgeOn * edgeOn;
  float kind = vParty.x;
  float seed = vParty.y;

  // Baked light already shapes the surfaces; a warm fill keeps the room alive
  // even where the bake is dark, without paying for real-time lights.
  vec3 colour = vColour * (0.92 + 0.16 * uWarmth);
  colour += uNeon * rim * (0.20 + 1.3 * uGlow + 0.55 * uPulse);
  colour += uNeon * vColour * (0.10 + 0.25 * uPulse) * uGlow;

  if (kind > 0.5 && kind < 1.5) {
    // String bulbs and speaker LEDs: bright on their own, breathing with the beat.
    float twinkle = 0.82 + 0.18 * sin(uTime * 2.1 + seed * 17.0);
    colour = mix(colour, vColour * (1.1 * twinkle + 0.7 * uPulse) + uNeon * 0.35 * uGlow, 0.9);
  } else if (kind > 1.5 && kind < 2.5) {
    // Floor: faint planks and a pool of neon under the dancers.
    float plank = smoothstep(0.94, 1.0, fract(vPosition.x * 1.6));
    colour *= 1.0 - 0.25 * plank;
    float fromCentre = length(vPosition.xz - vec2(1.2, -1.7));
    colour += uNeon * 0.07 * exp(-fromCentre * 0.6) * (0.5 + uPulse);
  } else if (kind > 3.5) {
    // Faceted mirror ball: each tile catches the light at a different angle.
    float glint = pow(max(0.0, dot(n, normalize(vec3(0.4, 0.8, 0.6)))), 8.0);
    float sweep = 0.5 + 0.5 * sin(uTime * 1.7 + seed * 9.0 + rim * 6.0);
    colour = mix(colour, vec3(0.82, 0.88, 1.0), 0.45) + uNeon * (glint * 0.8 + sweep * 0.2) * (0.4 + uGlow);
  }

  float depth = -vView.z;
  float fog = 1.0 - exp(-depth * 0.035 * uHaze);
  colour = mix(colour, HAZE_COLOUR, clamp(fog, 0.0, 0.75));
  gl_FragColor = vec4(colour, 1.0);
}
