/*
 * kart_rush.glsl - speed post-process for KartRaceScene
 *
 * Radial "rush" blur that pulls the picture toward the vanishing point,
 * colour fringing at the screen edges, a warm flash on boost and a soft
 * vignette. Everything scales with u_boost so a calm race looks clean and
 * a drop looks like the karts just hit hyperspeed.
 *
 * Uniforms:
 *   u_boost     - 0..1, how hard the camera kart is boosting
 *   u_bass      - 0..1, bass energy (breathes the vignette)
 *   u_intensity - 0..2, operator knob for the whole effect
 *   u_time      - seconds
 */

#ifdef GL_ES
precision mediump float;
#endif

#define PROCESSING_TEXTURE_SHADER

uniform sampler2D texture;
uniform vec2      texOffset;

varying vec4 vertColor;
varying vec4 vertTexCoord;

uniform float u_boost;
uniform float u_bass;
uniform float u_intensity;
uniform float u_time;

const int   BLUR_TAPS       = 10;
const float MAX_BLUR_REACH  = 0.16;   // fraction of the way to the centre
const float MAX_FRINGE      = 0.012;
const vec2  VANISHING_POINT = vec2(0.5, 0.52);

void main() {
    vec2  uv        = vertTexCoord.st;
    vec2  toCentre  = VANISHING_POINT - uv;
    float edge      = length(toCentre) * 1.6;          // 0 centre, ~1 corners
    float rush      = clamp(u_boost * u_intensity, 0.0, 2.0);

    // Radial blur: stronger toward the edges, so the kart in the middle of
    // the frame stays sharp while the scenery streaks past.
    float reach = MAX_BLUR_REACH * rush * edge * edge;
    vec3  sum   = vec3(0.0);
    for (int tap = 0; tap < BLUR_TAPS; tap++) {
        float along = float(tap) / float(BLUR_TAPS - 1);
        sum += texture2D(texture, uv + toCentre * reach * along).rgb;
    }
    vec3 colour = sum / float(BLUR_TAPS);

    // Colour fringing at the edges.
    float fringe = MAX_FRINGE * edge * (0.25 + rush);
    colour.r = mix(colour.r, texture2D(texture, uv + toCentre * fringe).r, 0.6);
    colour.b = mix(colour.b, texture2D(texture, uv - toCentre * fringe).b, 0.6);

    // Streak lines racing outward during a boost.
    float angle   = atan(toCentre.y, toCentre.x);
    float streaks = pow(abs(sin(angle * 40.0 + u_time * 3.0)), 24.0);
    colour += vec3(0.9, 0.95, 1.0) * streaks * edge * edge * rush * 0.18;

    // Warm lift on boost, then vignette that breathes with the bass.
    colour *= 1.0 + rush * 0.18;
    colour += vec3(0.10, 0.04, 0.0) * rush * (1.0 - edge);
    float vignette = 1.0 - edge * edge * (0.55 - u_bass * 0.2);
    colour *= clamp(vignette, 0.0, 1.0);

    gl_FragColor = vec4(colour, 1.0) * vertColor;
}
