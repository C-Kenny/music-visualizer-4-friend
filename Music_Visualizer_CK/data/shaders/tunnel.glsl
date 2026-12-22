// tunnel.glsl - a neon tunnel you fly down. Cheap on purpose: no loops, no
// raymarching, a handful of maths operations per pixel.
//
// HOW A FRAGMENT SHADER WORKS (read this first)
//   The GPU runs main() once for every pixel on screen, all at the same time.
//   Each run answers one question: "what colour is THIS pixel?" It knows which
//   pixel it is (gl_FragCoord) and gets the same shared inputs as every other
//   pixel (the "uniform" lines below). It cannot see other pixels or remember
//   the previous frame. Everything you see comes from maths on position + time.
//
// THE TRICK HERE
//   Draw a tunnel by pretending each pixel looks down a pipe:
//     - how far a pixel is from screen centre tells you how deep into the
//       pipe it is (near the centre = far away)
//     - the angle around the centre tells you where on the pipe's wall it is
//   Then paint rings and spokes on the wall, and slide them toward you.
//
// Try editing numbers and saving: ShaderScene (the "Shader" scene) hot-reloads
// a copy of this kind of file live, so you can experiment without restarting.

#ifdef GL_ES
precision mediump float;
#endif

// ---- inputs, set by ShaderCanvas.pde every frame -----------------------------
uniform vec2  u_resolution;   // picture size in pixels
uniform float u_time;         // seconds since the scene started
uniform float u_bass;         // 0..1 low sounds
uniform float u_mid;          // 0..1 mid sounds
uniform float u_high;         // 0..1 high sounds
uniform float u_beat;         // 1 on a beat, fades to 0
uniform float u_travel;       // how far down the tunnel we have flown (see note)
// ---- live knobs (phone Tweaks tab / controller), "p_" + knob id --------------
uniform float p_wall;
uniform float p_twist;        // how much the spokes spiral
uniform float p_spokes;       // number of spokes around the wall

// NOTE on u_travel: movement that speeds up and slows down must be added up
// over time on the CPU (travel += speed * dt). If a shader did "time * speed"
// and speed changed, the picture would jump backwards or forwards. Anything
// that accumulates belongs in the scene's Java code, not here.

const float TAU = 6.2831853;   // one full turn, in radians

// A thin line that repeats every 1.0 along x. 'width' is the half-thickness.
// fract(x) is x with the whole part removed (it saw-tooths 0..1), so the
// distance from the middle of each tooth is abs(fract(x) - 0.5).
float stripe(float x, float width) {
  float distanceFromLine = abs(fract(x) - 0.5);
  return 1.0 - smoothstep(0.0, width, distanceFromLine);
}

// Rainbow colour from one number. Three cosines, shifted apart, give a smooth
// loop through red, green and blue. Change the three offsets for new palettes.
vec3 palette(float t) {
  return 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67)));
}

void main() {
  // 1. WHERE AM I? Turn the pixel position into a centred coordinate where
  //    (0,0) is the middle of the screen and height runs from -0.5 to 0.5.
  //    Dividing by the HEIGHT (not width) keeps circles round on any screen.
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;

  // 2. POLAR COORDINATES: distance from centre, and angle around it.
  float radius = length(uv);
  float angle  = atan(uv.y, uv.x);          // -PI .. PI

  // 3. DEPTH: 1/radius is huge near the centre and small at the edges. That is
  //    perspective: things get squashed together toward the vanishing point.
  float depth = 1.0 / (radius + 0.05);      // +0.05 stops a divide-by-zero

  // 4. PAINT THE WALL.
  //    Rings: lines that repeat along the depth, sliding as u_travel grows.
  //    Bass makes them thicker, so every kick drum fattens the rings.
  float ringWidth = 0.05 + 0.10 * u_bass;
  float rings = stripe(depth * 0.35 + u_travel, ringWidth);

  //    Spokes: lines that repeat around the angle. Adding "depth * twist" makes
  //    them spiral as they go deeper.
  float around = angle / TAU * floor(p_spokes + 0.5) + depth * p_twist * 0.05;
  float spokes = stripe(around, 0.05);

  float pattern = max(rings, spokes * 0.7);

  // Blend continuously between grid, braided helices and scalloped scales.
  float along = depth * 0.35 + u_travel;
  if (p_wall > 0.0) {
    float braid = max(stripe(around + along, ringWidth),
                      stripe(around - along, 0.08) * 0.75);
    pattern = mix(pattern, braid, min(p_wall, 1.0));
  }
  if (p_wall > 1.0) {
    float scales = stripe(along + 0.24 * cos(TAU * around), ringWidth);
    pattern = mix(pattern, scales + 0.25 * spokes, p_wall - 1.0);
  }

  // 5. COLOUR. The hue drifts with depth, travel and (very slowly) plain time,
  //    and mids push it around.
  vec3 colour = palette(depth * 0.05 + u_travel * 0.08 + u_mid * 0.25 + u_time * 0.02);
  colour *= pattern;

  // 6. A soft glow along the whole wall so the tunnel is not just thin lines.
  colour += palette(depth * 0.05 + 0.5) * 0.06 * (0.5 + u_high);

  // 7. FOG. Near the centre the lines get too small to draw cleanly (they
  //    shimmer), so fade to black toward the vanishing point. This also hides
  //    the roughness when the picture is drawn at a smaller size.
  colour *= smoothstep(0.02, 0.40, radius);

  // 8. BEAT. A gentle brightening, kept small on purpose: a hard flash on
  //    every beat is tiring to watch for a whole set.
  colour *= 1.0 + 0.20 * u_beat;

  gl_FragColor = vec4(colour, 1.0);
}
