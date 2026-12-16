// Ghost Band backdrop: an empty dark hall with slow drifting haze.
// Two cheap noise layers per pixel, no raymarching.
#ifdef GL_ES
precision mediump float;
#endif
uniform vec2 resolution;
uniform vec4 look;            // time (s), haze 0..1, camera yaw, music level
uniform vec3 kitColour;
uniform vec3 speakerColour;

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  float time = look.x, haze = look.y, yaw = look.z, music = look.w;
  // Haze slides sideways as the camera turns, so it feels like a room.
  vec2 drift = vec2(uv.x * 2.6 - yaw * 0.8 + time * 0.015, uv.y * 1.4 - time * 0.006);
  float wisps = noise(drift * 2.0) * 0.65 + noise(drift * 4.3 + 7.1) * 0.35;
  vec3 colour = mix(vec3(0.006, 0.005, 0.012), vec3(0.03, 0.022, 0.05), smoothstep(0.0, 0.6, uv.y));
  colour *= 1.0 - 0.6 * smoothstep(0.55, 1.0, uv.y);
  vec3 tint = mix(kitColour, speakerColour, smoothstep(0.2, 0.9, uv.x));
  colour += tint * wisps * wisps * haze * (0.05 + 0.04 * music);
  // Vignette.
  vec2 fromCentre = uv - 0.5;
  colour *= 1.0 - 0.9 * dot(fromCentre, fromCentre);
  gl_FragColor = vec4(colour, 1.0);
}
