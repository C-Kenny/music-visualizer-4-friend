// reef_surface_frag.glsl - what the sea surface looks like from underneath.
//
// SNELL'S WINDOW
//   Light bends as it crosses from air into water. Looking up from below, you
//   can only see out through a circle straight above you: anything steeper
//   than about 48.6 degrees from straight up. Inside that circle the surface
//   is bright (the sky). Outside it the surface acts like a mirror and shows
//   the darker water below ("total internal reflection").
//     up = how directly this pixel is above the camera (1 straight up, 0 level)
//     window edge: up = cos(48.6 degrees) = 0.66
//
// RIPPLES
//   The same moving cell-border net as the caustics, so the surface shimmers.
//
// FADE
//   Far away the surface fades a little into the haze, but less than the reef
//   does, so it still reads as a bright ceiling that the boat floats on.

#ifdef GL_ES
precision highp float;
#endif

varying vec3 vWorld;

uniform vec3  u_cameraWorld;
uniform vec3  u_waterTop;
uniform vec3  u_lightColour;
uniform float u_time;
uniform float u_fogDistance;
uniform float u_fogMax;
uniform float u_fogCurve;
uniform float u_fogShare;      // the surface stays visible further than the reef: only this much of the fog

const float WINDOW_EDGE = 0.66;          // cos(48.6 degrees)
const float WINDOW_SOFTNESS = 0.08;
const float SKY_BRIGHTNESS = 0.9;
const float MIRROR_BRIGHTNESS = 1.25;    // the mirrored water, lighter than the water itself
const float MIRROR_SILVER = 0.35;        // and mixed this much toward the sunlight: a silvery sheet
const float RIPPLE_SIZE = 240.0;         // world units one ripple cell spans
const float RIPPLE_SPEED = 0.5;
const float RIPPLE_LINE_WIDTH = 0.2;
const float RIPPLE_IN_WINDOW = 0.35;
const float RIPPLE_IN_MIRROR = 0.3;
const float OPACITY = 0.9;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float cellBorders(vec2 p, float t) {
  vec2 cell = floor(p), inside = fract(p);
  float nearest = 8.0, secondNearest = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 neighbour = vec2(float(i), float(j));
      vec2 seed = hash2(cell + neighbour);
      vec2 point = neighbour + 0.5 + 0.45 * sin(t + 6.2831 * seed);
      float d = length(point - inside);
      if (d < nearest) { secondNearest = nearest; nearest = d; }
      else if (d < secondNearest) { secondNearest = d; }
    }
  }
  float line = 1.0 - smoothstep(0.0, RIPPLE_LINE_WIDTH, secondNearest - nearest);
  return line * line;
}

void main() {
  vec3 toSurface = vWorld - u_cameraWorld;
  float distance = length(toSurface);
  float up = -toSurface.y / distance;            // y is down, so looking up is negative y
  float window = smoothstep(WINDOW_EDGE - WINDOW_SOFTNESS, WINDOW_EDGE + WINDOW_SOFTNESS, up);

  float ripple = cellBorders(vWorld.xz / RIPPLE_SIZE, u_time * RIPPLE_SPEED);
  vec3 sky = mix(u_lightColour, vec3(1.0), 0.3) * SKY_BRIGHTNESS * (1.0 + RIPPLE_IN_WINDOW * (ripple - 0.3));
  vec3 mirror = mix(u_waterTop * MIRROR_BRIGHTNESS, u_lightColour, MIRROR_SILVER) + u_lightColour * ripple * RIPPLE_IN_MIRROR;
  vec3 colour = mix(mirror, sky, window);

  float fog = (1.0 - exp(-pow(distance / u_fogDistance, u_fogCurve))) * u_fogShare;
  gl_FragColor = vec4(colour, OPACITY * (1.0 - fog));
}
