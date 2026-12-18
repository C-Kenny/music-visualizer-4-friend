// milk_fx.glsl - live effects over the finished MilkDrop picture, played with
// the controller (MilkDropScene). Works on every preset, on any engine,
// because it only touches the picture the preset already drew.
//
// Each pixel asks "which spot of the original picture should I show?", then
// reads that spot. Bending that question gives every effect:
//
//   ZOOM     read closer to the centre, so the picture grows.
//   SPIN     turn the question around the centre.
//   SWIRL    turn it more the further from the centre (a whirlpool).
//   BULGE    push the question outward near the edges (a fisheye lens).
//   MIRROR   fold the angle into one slice and reuse it all the way round:
//            a kaleidoscope with u_segments slices.
//   HUE      rotate the colours around the colour wheel.
//
// Reads outside the picture are folded back in (mirror repeat), so zooming
// out or swirling never shows empty black edges.

#ifdef GL_ES
precision mediump float;
#endif

#define PROCESSING_TEXTURE_SHADER

uniform sampler2D texture;     // the picture so far (MilkDrop frame)
varying vec4 vertTexCoord;

uniform float u_aspect;        // width / height, so circles stay round
uniform float u_zoom;          // 1 = as drawn, 2 = twice as big
uniform float u_angle;         // spin, radians (added up over time in Java)
uniform float u_swirl;         // extra turn per unit of distance from centre
uniform float u_bulge;         // 0 = flat, + fisheye, - pinch
uniform float u_segments;      // kaleidoscope slices; below 2 = off
uniform float u_hue;           // 0..1 turn of the colour wheel

const float TAU = 6.2831853;

// Turn a colour around the grey axis by 'turns' of a full circle. Keeps the
// brightness; only the hue moves (Rodrigues rotation about (1,1,1)).
vec3 rotateHue(vec3 c, float turns) {
  float a = turns * TAU;
  vec3 k = vec3(0.57735);
  float cosA = cos(a);
  return c * cosA + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cosA);
}

void main() {
  // Centred position, height from -0.5 to 0.5, width scaled to match.
  vec2 p = vertTexCoord.st - 0.5;
  p.x *= u_aspect;

  p /= u_zoom;
  float radius = length(p);
  p *= 1.0 + u_bulge * radius * radius;           // fisheye: more at the edges
  radius = length(p);

  float angle = atan(p.y, p.x) + u_angle + u_swirl * radius;
  if (u_segments >= 2.0) {
    float slice = TAU / floor(u_segments);
    angle = mod(angle, slice);
    angle = abs(angle - slice * 0.5);              // mirror inside the slice
  }
  p = vec2(cos(angle), sin(angle)) * radius;

  p.x /= u_aspect;
  vec2 uv = p + 0.5;
  uv = 1.0 - abs(mod(uv, 2.0) - 1.0);              // mirror repeat: no edges

  vec3 colour = texture2D(texture, uv).rgb;
  if (u_hue != 0.0) colour = clamp(rotateHue(colour, u_hue), 0.0, 1.0);
  gl_FragColor = vec4(colour, 1.0);
}
