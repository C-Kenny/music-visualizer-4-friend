// Everything behind the Maze Puzzle board: a deep nebula sky, crisp point
// stars, a distant ringed planet and a ring of spectrum bars around the board.
//
// Why its own sky: the shared auto_* cubemaps are 384 px a face with stars
// baked in. At this scene's narrow view a face is magnified about ten times,
// so those stars turned into soft blobs that made the sky read as a wall a
// few metres away. Here the texture holds only soft nebula (blur suits it),
// and the stars are drawn as real points a few pixels wide, which keeps them
// sharp at any resolution and puts them at infinity.
class MazeBackdrop {

  // ── Sky texture ────────────────────────────────────────────────────────
  final int SKY_FACE_SIZE = 320;                 // nebula is soft, so small faces are enough
  final float[] LEVEL_SKY_HUES = {0.68, 0.46, 0.88};  // 0..1 hue wheel: violet, teal, crimson
  final float NEBULA_HUE_SPREAD = 0.2;           // how far the hue drifts from thin to dense gas
  final float NEBULA_PEAK_BRIGHTNESS = 135;      // densest gas, 0..255: stays well under the board
  final float NEBULA_THIN = 0.3, NEBULA_DENSE = 0.72;  // noise range mapped to empty..dense
  final int NEBULA_OCTAVES = 4;
  final float[] SKY_FLOOR_RGB = {3, 4, 11};      // empty space is not pure black
  PImage[][] levelFaces = new PImage[LEVEL_SKY_HUES.length][];
  Skybox sky = new Skybox();

  // ── Stars ──────────────────────────────────────────────────────────────
  final int STAR_COUNT = 1400;
  final float STAR_SHELL_RADIUS = 1500;          // drawn around the eye, so any radius inside the far clip
  final float[] STAR_PIXEL_SIZES = {1.4, 2.2, 3.2};  // at 1080 lines; three batches, one per size
  final float[] STAR_SIZE_SHARES = {0.78, 0.96};     // cumulative: 78 % small, 18 % medium, 4 % large
  final float STAR_DRIFT_PER_SECOND = 0.004;     // slow turn so the sky is never frozen
  final float STAR_TWINKLE_DEPTH = 0.35;
  final float SPARKLE_SHARE = 0.3;               // stars that flare with the hi-hats
  final float SPARKLE_GAIN = 0.9;
  final long STAR_SEED = 7331;                   // own Random: leaves the sketch's random() untouched
  float[] starX, starY, starZ, starBright, starTwinklePhase, starTwinkleSpeed;
  int[] starSizeClass;
  boolean[] starSparkles;

  // ── Planet ─────────────────────────────────────────────────────────────
  // Three times further out than before and a little smaller on screen: it
  // now sits behind everything as scenery instead of filling a corner.
  final float PLANET_X = -4050, PLANET_Y = 1200, PLANET_Z = 6300;
  final float PLANET_RADIUS = 430;
  final float PLANET_SCALE = 1.75;
  final int PLANET_ROWS = 40, PLANET_COLUMNS = 56;
  final float PLANET_STRIPE_FREQUENCY = 22;
  final int PLANET_RING_COUNT = 7;
  final float PLANET_RING_INNER = 535, PLANET_RING_STEP = 34;

  // ── Spectrum ring ──────────────────────────────────────────────────────
  final int RING_BARS = 72;
  final float RING_MARGIN = 900;                 // gap between the board's edge and the bars
  final float RING_BASE_Y = -170;                // just under the board's floor
  final float RING_BAR_WIDTH = 26;
  final float RING_MIN_HEIGHT = 18;
  final float RING_MAX_HEIGHT = 560;
  final float RING_REFLECTION = 0.45;            // the downward mirror bar, as a share of the upward one
  final float RING_SPIN_PER_SECOND = 0.03;
  final float RING_HUE_SPREAD = 120;

  MazeBackdrop() {
    java.util.Random rng = new java.util.Random(STAR_SEED);
    starX = new float[STAR_COUNT]; starY = new float[STAR_COUNT]; starZ = new float[STAR_COUNT];
    starBright = new float[STAR_COUNT];
    starTwinklePhase = new float[STAR_COUNT]; starTwinkleSpeed = new float[STAR_COUNT];
    starSizeClass = new int[STAR_COUNT];
    starSparkles = new boolean[STAR_COUNT];
    for (int i = 0; i < STAR_COUNT; i++) {
      // Even spread over the sphere: uniform height, uniform angle.
      float rise = rng.nextFloat()*2 - 1;
      float angle = rng.nextFloat()*TWO_PI;
      float across = sqrt(1 - rise*rise);
      starX[i] = across*cos(angle)*STAR_SHELL_RADIUS;
      starY[i] = rise*STAR_SHELL_RADIUS;
      starZ[i] = across*sin(angle)*STAR_SHELL_RADIUS;
      // Cubing a uniform number makes most stars faint and a few bright.
      float r = rng.nextFloat();
      starBright[i] = 0.25 + 0.75*r*r*r;
      starTwinklePhase[i] = rng.nextFloat()*TWO_PI;
      starTwinkleSpeed[i] = 0.6 + rng.nextFloat()*2.2;
      float sizeRoll = rng.nextFloat();
      starSizeClass[i] = sizeRoll < STAR_SIZE_SHARES[0] ? 0 : sizeRoll < STAR_SIZE_SHARES[1] ? 1 : 2;
      starSparkles[i] = rng.nextFloat() < SPARKLE_SHARE;
    }
  }

  // ── Sky ────────────────────────────────────────────────────────────────

  void prepare(int level) {
    if (levelFaces[level] != null) return;
    PImage[] faces = new PImage[6];
    for (int f = 0; f < 6; f++) faces[f] = renderFace(f, LEVEL_SKY_HUES[level]);
    levelFaces[level] = faces;
  }

  void prepareAll() {
    for (int level = 0; level < levelFaces.length; level++) prepare(level);
  }

  // Same direction-per-pixel mapping as ProceduralSkybox, so faces meet
  // without seams and line up with Skybox.draw()'s cube.
  PImage renderFace(int faceIndex, float hue) {
    int n = SKY_FACE_SIZE;
    PImage img = createImage(n, n, RGB);
    img.loadPixels();
    float[] tl = AUTO_FACE_CORNERS[faceIndex][0];
    float[] tr = AUTO_FACE_CORNERS[faceIndex][1];
    float[] br = AUTO_FACE_CORNERS[faceIndex][2];
    float[] bl = AUTO_FACE_CORNERS[faceIndex][3];
    for (int j = 0; j < n; j++) {
      float v = j/(float)(n - 1);
      for (int i = 0; i < n; i++) {
        float u = i/(float)(n - 1);
        float dx = lerp(lerp(tl[0], tr[0], u), lerp(bl[0], br[0], u), v);
        float dy = lerp(lerp(tl[1], tr[1], u), lerp(bl[1], br[1], u), v);
        float dz = lerp(lerp(tl[2], tr[2], u), lerp(bl[2], br[2], u), v);
        float len = sqrt(dx*dx + dy*dy + dz*dz);
        img.pixels[j*n + i] = nebulaPixel(dx/len, dy/len, dz/len, hue);
      }
    }
    img.updatePixels();
    return img;
  }

  int nebulaPixel(float dx, float dy, float dz, float hue) {
    float amp = 0.5, freq = 1.1, sum = 0;
    // The hue offsets the noise too, so each level gets differently shaped clouds.
    float offset = hue*40;
    for (int o = 0; o < NEBULA_OCTAVES; o++) {
      sum += noise(dx*freq + 17.3 + offset, dy*freq + 3.1, dz*freq + 71.9)*amp;
      freq *= 2.2;
      amp *= 0.5;
    }
    float density = constrain(map(sum, NEBULA_THIN, NEBULA_DENSE, 0, 1), 0, 1);
    // Cubed: thin gas fades out quickly, so most of the sky is deep and dark.
    float glow = density*density*density*NEBULA_PEAK_BRIGHTNESS;
    float h = (hue + NEBULA_HUE_SPREAD*density) % 1.0;
    float r = SKY_FLOOR_RGB[0] + glow*(0.55 + 0.45*cos(TWO_PI*h));
    float g = SKY_FLOOR_RGB[1] + glow*(0.40 + 0.40*cos(TWO_PI*(h + 0.33)));
    float b = SKY_FLOOR_RGB[2] + glow*(0.70 + 0.30*cos(TWO_PI*(h + 0.66)));
    return 0xff000000 | ((int)min(255, r) << 16) | ((int)min(255, g) << 8) | (int)min(255, b);
  }

  void drawSky(PGraphics pg, int level) {
    prepare(level);  // no-op after warmUp(); a safety net if warm-up was skipped
    sky.faces = levelFaces[level];
    sky.loaded = true;
    pg.pushMatrix();
    // The board uses +Y up, while the shared sky uses -Y up.
    pg.rotateX(PI);
    sky.draw(pg);
    pg.popMatrix();
  }

  // ── Stars ──────────────────────────────────────────────────────────────

  // Move the origin to the eye, like Skybox.draw(), so the stars never shift
  // as the camera follows the ball: that missing parallax is what reads as far.
  void moveToEye(PGraphics pg) {
    PMatrix eyeToHere = pg.getMatrix();
    if (eyeToHere instanceof PMatrix3D && ((PMatrix3D)eyeToHere).invert()) {
      float[] eye = ((PMatrix3D)eyeToHere).mult(new float[] {0, 0, 0}, null);
      pg.translate(eye[0], eye[1], eye[2]);
    }
  }

  void drawStars(PGraphics pg, float seconds, float hats) {
    pg.pushStyle();
    pg.pushMatrix();
    moveToEye(pg);
    pg.rotateY(seconds*STAR_DRIFT_PER_SECOND);
    pg.colorMode(RGB, 255);
    pg.hint(DISABLE_DEPTH_TEST);
    float pixelScale = pg.height/1080.0;
    for (int size = 0; size < STAR_PIXEL_SIZES.length; size++) {
      pg.strokeWeight(STAR_PIXEL_SIZES[size]*pixelScale);
      pg.beginShape(POINTS);
      for (int i = 0; i < STAR_COUNT; i++) {
        if (starSizeClass[i] != size) continue;
        float twinkle = 1 - STAR_TWINKLE_DEPTH*(0.5 + 0.5*sin(starTwinklePhase[i] + seconds*starTwinkleSpeed[i]));
        float b = starBright[i]*twinkle;
        if (starSparkles[i]) b += hats*SPARKLE_GAIN*starBright[i];
        b = min(1, b)*255;
        // Bright stars drift blue-white, faint ones warm, like real ones.
        pg.stroke(b*(0.85 + 0.15*starBright[i]), b*0.92, b);
        pg.vertex(starX[i], starY[i], starZ[i]);
      }
      pg.endShape();
    }
    pg.hint(ENABLE_DEPTH_TEST);
    pg.popMatrix();
    pg.popStyle();
  }

  // ── Planet ─────────────────────────────────────────────────────────────

  void drawPlanet(PGraphics pg, int level, float seconds, float bass, float beatGlow) {
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(PLANET_X, PLANET_Y, PLANET_Z);
    pg.rotateY(-0.48);
    pg.rotateZ(-0.32);
    pg.scale(PLANET_SCALE);
    pg.colorMode(HSB, 360, 255, 255);
    pg.noStroke();
    float hue = 315 + level*49;
    for (int j = 0; j < PLANET_ROWS; j++) {
      pg.beginShape(QUAD_STRIP);
      for (int k = 0; k <= PLANET_COLUMNS; k++) {
        float lon = k*TWO_PI/PLANET_COLUMNS;
        for (int m = j; m <= j + 1; m++) {
          float lat = m*PI/PLANET_ROWS - HALF_PI;
          float dx = cos(lat)*sin(lon), dy = sin(lat), dz = cos(lat)*cos(lon);
          float light = max(0, 0.7*dx + 0.6*dy - 0.36*dz);
          float stripe = sin(PLANET_STRIPE_FREQUENCY*dy + 2*sin(5*dx) + seconds*0.2);
          pg.fill((hue + 22*stripe) % 360, 160 + 40*stripe, 30 + light*(170 + 35*stripe));
          pg.vertex(PLANET_RADIUS*dx, PLANET_RADIUS*dy, PLANET_RADIUS*dz);
        }
      }
      pg.endShape();
    }
    // Rings brighten with the bass and flash on the beat.
    pg.rotateX(1.32);
    for (int i = 0; i < PLANET_RING_COUNT; i++) {
      pg.fill((hue + 45 + i*4) % 360, 110, min(255, 120 + 12*i + 70*bass + 40*beatGlow));
      ring(pg, PLANET_RING_INNER + i*PLANET_RING_STEP, i % 3 == 0 ? 24 : 6);
    }
    pg.popMatrix();
    pg.popStyle();
  }

  void ring(PGraphics pg, float radius, float thickness) {
    final int segments = 64;
    pg.beginShape(QUAD_STRIP);
    for (int i = 0; i <= segments; i++) {
      float a = TWO_PI*i/segments;
      pg.vertex(radius*cos(a), radius*sin(a), 0);
      pg.vertex((radius + thickness)*cos(a), (radius + thickness)*sin(a), 0);
    }
    pg.endShape();
  }

  // ── Spectrum ring ──────────────────────────────────────────────────────

  // A circle of glowing bars standing in the void around the board, one
  // spectrum band each, low notes on one side rising to highs opposite.
  // Drawn last with additive blending and no depth writes, so it glows
  // through itself without hiding anything drawn after it.
  void drawSpectrumRing(PGraphics pg, float centreX, float centreZ, float boardRadius,
                        float[] bands, int bandsUsed, float baseHue, float seconds, float beatGlow) {
    float radius = boardRadius + RING_MARGIN;
    float spin = seconds*RING_SPIN_PER_SECOND;
    float halfWidth = RING_BAR_WIDTH/2;
    pg.pushStyle();
    pg.colorMode(HSB, 360, 255, 255);
    pg.noLights();
    pg.noStroke();
    pg.blendMode(ADD);
    pg.hint(DISABLE_DEPTH_MASK);
    pg.beginShape(QUADS);
    for (int i = 0; i < RING_BARS; i++) {
      // 0 at one side of the circle, 1 opposite, back to 0: a mirrored spectrum.
      float aroundCircle = i/(float)RING_BARS;
      float bandShare = 1 - abs(aroundCircle*2 - 1);
      float level = bands[min(bandsUsed - 1, (int)(bandShare*(bandsUsed - 1)))];
      float barHeight = RING_MIN_HEIGHT + level*RING_MAX_HEIGHT;
      float angle = spin + aroundCircle*TWO_PI;
      float x = centreX + radius*cos(angle), z = centreZ + radius*sin(angle);
      // Face the bar toward the board's centre: its width runs along the circle.
      float sideX = -sin(angle)*halfWidth, sideZ = cos(angle)*halfWidth;
      float hue = (baseHue + RING_HUE_SPREAD*bandShare) % 360;
      float tip = min(255, 90 + 165*level + 60*beatGlow);
      int footColor = pg.color(hue, 220, 30);
      int tipColor = pg.color((hue + 30) % 360, 150, tip);
      int mirrorColor = pg.color(hue, 230, tip*RING_REFLECTION);
      // Upward bar.
      pg.fill(footColor); pg.vertex(x - sideX, RING_BASE_Y, z - sideZ);
      pg.fill(footColor); pg.vertex(x + sideX, RING_BASE_Y, z + sideZ);
      pg.fill(tipColor);  pg.vertex(x + sideX, RING_BASE_Y + barHeight, z + sideZ);
      pg.fill(tipColor);  pg.vertex(x - sideX, RING_BASE_Y + barHeight, z - sideZ);
      // Mirror bar hanging below, like a reflection on still water.
      float mirrorDepth = barHeight*RING_REFLECTION;
      pg.fill(footColor);   pg.vertex(x - sideX, RING_BASE_Y, z - sideZ);
      pg.fill(footColor);   pg.vertex(x + sideX, RING_BASE_Y, z + sideZ);
      pg.fill(mirrorColor); pg.vertex(x + sideX, RING_BASE_Y - mirrorDepth, z + sideZ);
      pg.fill(mirrorColor); pg.vertex(x - sideX, RING_BASE_Y - mirrorDepth, z - sideZ);
    }
    pg.endShape();
    pg.hint(ENABLE_DEPTH_MASK);
    pg.blendMode(BLEND);
    pg.popStyle();
  }
}
