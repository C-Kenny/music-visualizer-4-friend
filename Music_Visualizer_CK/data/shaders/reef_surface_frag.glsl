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
//   Crossing swells bend the edge of the sky and break up its reflection.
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
uniform float u_fogCurve;
uniform float u_fogShare;      // the surface stays visible further than the reef: only this much of the fog

const float WINDOW_EDGE = 0.66;          // cos(48.6 degrees)
const float WINDOW_SOFTNESS = 0.08;
const float SKY_BRIGHTNESS = 0.9;
const float MIRROR_BRIGHTNESS = 1.25;    // the mirrored water, lighter than the water itself
const float MIRROR_SILVER = 0.35;        // and mixed this much toward the sunlight: a silvery sheet
const float OPACITY = 0.9;

void main() {
  vec3 ray = vWorld - u_cameraWorld;
  float distance = max(length(ray), 0.001);
  vec2 p = vWorld.xz / 95.0;
  float t = u_time;
  // Long swells travel obliquely. Short wind ripples bend round their crests.
  float a = dot(p, vec2(1.17, .46)) - .87*t;
  float b = dot(p, vec2(-.65, 1.94)) + 1.22*t;
  float c = 4.8*p.y + 1.6*sin(a) + .85*sin(b) - 1.7*t;
  float d = 9.3*p.y - 3.1*p.x + 1.5*sin(c) + 2.1*t;
  float detail = 1.0 - smoothstep(.45, 2.2, fwidth(d));
  vec2 slope = vec2(.095,.042)*cos(a) + vec2(-.056,.137)*cos(b)
             + vec2(.028,.085)*cos(c) + vec2(-.021,.049)*cos(d)*detail;
  vec3 normal = normalize(vec3(slope.x, -1.0, slope.y));
  float up = dot(ray / distance, normal);
  float window = smoothstep(WINDOW_EDGE - WINDOW_SOFTNESS, WINDOW_EDGE + WINDOW_SOFTNESS, up);
  float sheen = .5 + .5*sin(c + .75*sin(b) + .44*sin(d)*detail);
  vec3 sky = mix(u_lightColour, vec3(1.0), .25) * SKY_BRIGHTNESS * (.83 + .18*sheen + slope.y*.58);
  vec3 mirror = mix(u_waterTop*MIRROR_BRIGHTNESS, u_lightColour, MIRROR_SILVER + .17*sin(a) + slope.y);
  vec3 colour = mix(mirror, sky, window);
  colour += u_lightColour * (.13*pow(sheen, 6.0)*detail + .11*exp(-32.0*abs(up-WINDOW_EDGE)));

  float fog = (1.0 - exp(-pow(distance / u_fogDistance, u_fogCurve))) * u_fogShare;
  gl_FragColor = vec4(colour, OPACITY * (1.0 - fog));
}
