// reef_post.glsl - the "you are underwater" pass over the finished reef picture.
//
// Runs after the whole reef is drawn (fish, kelp, seabed, everything), so it
// touches all of it at once. Two effects:
//
//   1. REFRACTION WOBBLE. Light bends as it passes through moving water, so
//      everything seems to sway very slightly. Each pixel reads its colour from
//      a spot a pixel or two away, chosen by a few slow sine waves.
//
//   2. CAUSTICS. The dancing net of light lines you see on a pool floor. Waves
//      act like moving lenses that focus sunlight into bright lines. A cheap
//      way to draw that net: scatter points over the screen, let them drift,
//      and light up the places that are almost equally far from the two
//      nearest points (the borders between their "cells"). Two such nets of
//      different sizes are laid over each other, and where their lines cross
//      the light is brightest.
//      Lit things (pale fish, sand) catch more of it than dark water.
//
// Position convention: (0,0) is the bottom-left corner of the picture.

#ifdef GL_ES
precision mediump float;
#endif

#define PROCESSING_TEXTURE_SHADER

uniform sampler2D texture;     // the reef picture so far
varying vec4 vertTexCoord;

uniform vec2  u_resolution;
uniform float u_time;
uniform float u_beat;          // 1 on a beat, fading to 0
uniform float u_bass;
uniform vec3  u_lightColour;
uniform float u_caustics;      // 0 = off, 1 = normal
uniform float u_wobble;        // refraction sway in pixels
uniform float u_cameraShift;   // the camera's sideways drift, in screen heights

// ---- tuning --------------------------------------------------------------------
const float CAUSTIC_SCALE_BIG = 4.5;     // cells across one screen height
const float CAUSTIC_SCALE_SMALL = 8.0;
const float CAUSTIC_SPEED = 0.55;        // how fast the cell points wander
const float CAUSTIC_LINE_WIDTH = 0.16;   // wider = softer, fatter lines
const float CAUSTIC_WARP = 0.35;         // bends the lines so they are not straight
const float CAUSTIC_ON_DARK = 0.10;      // light that lands on dark water
const float CAUSTIC_ON_BRIGHT = 0.45;    // extra light that lands on lit things
const float CAUSTIC_DEEP_SHARE = 0.35;   // how much is left at the bottom of the screen
const float CAUSTIC_BEAT_BOOST = 0.6;
const float WOBBLE_BASS_BOOST = 1.2;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

// How close this spot is to a cell border: 1 on the border, 0 far from it.
float cellBorders(vec2 p, float t) {
  vec2 cell = floor(p);
  vec2 inside = fract(p);
  float nearest = 8.0, secondNearest = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 neighbour = vec2(float(i), float(j));
      vec2 seed = hash2(cell + neighbour);
      vec2 point = neighbour + 0.5 + 0.45 * sin(t + 6.2831 * seed);   // each point drifts in its own loop
      float d = length(point - inside);
      if (d < nearest) { secondNearest = nearest; nearest = d; }
      else if (d < secondNearest) { secondNearest = d; }
    }
  }
  float gap = secondNearest - nearest;     // 0 exactly on a border
  float line = 1.0 - smoothstep(0.0, CAUSTIC_LINE_WIDTH, gap);
  return line * line;
}

float caustics(vec2 p, float t) {
  vec2 warp = CAUSTIC_WARP * vec2(sin(p.y * 1.7 + t * 0.6), cos(p.x * 1.3 - t * 0.5));
  float big   = cellBorders((p + warp) * CAUSTIC_SCALE_BIG, t * CAUSTIC_SPEED);
  float small = cellBorders((p - warp * 0.7) * CAUSTIC_SCALE_SMALL + 13.0, t * CAUSTIC_SPEED * 1.3);
  return 0.65 * big + 0.35 * small + 1.2 * big * small;
}

void main() {
  vec2 frag = gl_FragCoord.xy / u_resolution;
  float aspect = u_resolution.x / u_resolution.y;
  float depth = 1.0 - frag.y;
  float t = u_time;

  // 1. Refraction wobble: read from a slightly shifted spot.
  float swayX = sin(frag.y * 23.0 + t * 1.3) + 0.6 * sin(frag.y * 41.0 + frag.x * 9.0 - t * 0.9);
  float swayY = cos(frag.x * 17.0 + t * 1.1) + 0.6 * sin(frag.x * 29.0 + frag.y * 13.0 - t * 1.7);
  float wobblePixels = u_wobble * (1.0 + WOBBLE_BASS_BOOST * u_bass);
  vec2 lookup = vertTexCoord.st + vec2(swayX, swayY) * 0.5 * wobblePixels / u_resolution;
  vec3 colour = texture2D(texture, lookup).rgb;

  // 2. Caustic light, strongest near the surface and on lit things.
  vec2 p = vec2(frag.x * aspect + u_cameraShift, frag.y);
  float light = caustics(p, t);
  float brightness = dot(colour, vec3(0.299, 0.587, 0.114));
  float reach = mix(1.0, CAUSTIC_DEEP_SHARE, depth);
  float amount = u_caustics * reach * (CAUSTIC_ON_DARK + CAUSTIC_ON_BRIGHT * brightness)
               * (1.0 + CAUSTIC_BEAT_BOOST * u_beat);
  colour += u_lightColour * light * amount;

  gl_FragColor = vec4(colour, 1.0);
}
