// Ghost Band characters: see-through and added onto the picture (blendMode ADD),
// bright where seen edge-on (a ghostly rim), misty where the file fades them out.
#ifdef GL_ES
precision mediump float;
#endif
#define PROCESSING_LIGHT_SHADER

uniform vec3 tint;      // the ghost's neon colour
uniform vec4 look;      // time (s), presence 0..1, haze 0..1, brightness (the "Ghost brightness" param)

varying vec3 vNormal;
varying vec3 vView;
varying vec3 vStage;
varying vec3 vColour;
varying float vOpacity;
varying float vSelfLit;
varying float vHit;

void main() {
  float time = look.x, presence = look.y, haze = look.z, brightness = look.w;
  vec3 n = normalize(vNormal);
  vec3 toEye = normalize(-vView);
  float edgeOn = 1.0 - abs(dot(n, toEye));
  float rim = edgeOn * edgeOn;
  // Slow wisps drifting up through the body, so it never looks solid.
  float wisp = 0.75 + 0.25 * sin(vStage.y * 29.0 - time * 2.3 + vStage.x * 17.0 + vStage.z * 11.0);
  vec3 pale = mix(tint, vec3(0.85, 0.95, 1.0), 0.45);
  vec3 body = (pale * (0.18 + 1.1 * rim) * wisp + vColour * 0.2) * (1.0 + 1.2 * vHit);
  vec3 stick = mix(tint, vec3(1.0), 0.6) * (0.9 + 1.8 * vHit);
  vec3 colour = mix(body, stick, vSelfLit);
  float alpha = vOpacity * presence * mix(0.6, 1.0, vSelfLit);
  // The same haze the stage uses, so far hands sink into the room.
  float fog = 1.0 - exp(-(-vView.z) * 0.05 * haze);
  colour *= (1.0 - clamp(fog, 0.0, 0.8)) * brightness;
  gl_FragColor = vec4(colour, alpha);
}
