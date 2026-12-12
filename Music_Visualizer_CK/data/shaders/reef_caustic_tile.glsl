// reef_caustic_tile.glsl - one square of moving caustic light for the 3D seabed.
//
// Same idea as the caustics in reef_post.glsl (bright lines where two
// drifting points are equally near), but this picture TILES: its right edge
// matches its left and its top matches its bottom. The seabed repeats it
// over and over, so the light lines stay fixed to the ground as the camera
// moves, instead of being painted on the screen.
//
// How it tiles: the drifting points sit on a grid of CELLS x CELLS cells, and
// a cell past the edge borrows the point from the cell on the opposite edge
// (mod), so the pattern wraps round seamlessly.

#ifdef GL_ES
precision mediump float;
#endif

uniform vec2  u_resolution;
uniform float u_time;
uniform float u_beat;

const float CELLS_BIG = 5.0;
const float CELLS_SMALL = 9.0;
const float SPEED = 0.55;
const float LINE_WIDTH = 0.16;
const float BEAT_BOOST = 0.5;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

// 1 on a border between two cells, fading to 0 away from it. Wraps every 'cells'.
float cellBorders(vec2 p, float cells, float t) {
  vec2 cell = floor(p);
  vec2 inside = fract(p);
  float nearest = 8.0, secondNearest = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 neighbour = vec2(float(i), float(j));
      vec2 seed = hash2(mod(cell + neighbour, cells));
      vec2 point = neighbour + 0.5 + 0.45 * sin(t + 6.2831 * seed);
      float d = length(point - inside);
      if (d < nearest) { secondNearest = nearest; nearest = d; }
      else if (d < secondNearest) { secondNearest = d; }
    }
  }
  float line = 1.0 - smoothstep(0.0, LINE_WIDTH, secondNearest - nearest);
  return line * line;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;     // 0..1 across the tile
  float t = u_time;
  // A gentle wobble that also wraps (whole sine cycles across the tile).
  vec2 warp = 0.04 * vec2(sin(uv.y * 6.2831 * 2.0 + t * 0.6), cos(uv.x * 6.2831 * 2.0 - t * 0.5));
  float big   = cellBorders((uv + warp) * CELLS_BIG, CELLS_BIG, t * SPEED);
  float small = cellBorders((uv - warp) * CELLS_SMALL, CELLS_SMALL, t * SPEED * 1.3);
  float light = (0.6 * big + 0.3 * small + 1.2 * big * small) * (1.0 + BEAT_BOOST * u_beat);
  gl_FragColor = vec4(vec3(light), 1.0);
}
