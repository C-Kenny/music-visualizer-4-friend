// GhostBandRig - the geometry and motion helpers behind GhostBandScene.
//
// Everything on the stage becomes ONE PShape, built once at warm-up. Each
// vertex carries a few extra numbers (which part it belongs to, the part's
// pivot, how much a drum skin bulges there), so the vertex shader can swing,
// tilt and push the moving parts from a handful of uniforms. The CPU never
// touches a vertex after warm-up: per frame it only sends ~40 numbers.
//
// Meshes come from Blender (data/ghostband/meshes/ghostband.json, see
// documentation in GhostBandScene.pde). Any part whose file is missing is
// drawn as a simple placeholder with the same pivot, so the scene works
// before, during and after the Blender work.

// Part numbers. They index the uniform arrays in data/ghostband/shaders/stage.vert.
final int GHOST_PART_STATIC      = 0;
final int GHOST_PART_KICK_SKIN   = 1;
final int GHOST_PART_BEATER      = 2;
final int GHOST_PART_SNARE_SKIN  = 3;
final int GHOST_PART_HIHAT       = 4;
final int GHOST_PART_CYMBAL      = 5;
final int GHOST_PART_CONE        = 6;
final int GHOST_PART_MIC_HEAD    = 7;
final int GHOST_PART_FLOOR       = 8;
final int GHOST_PART_NEON        = 9;
final int GHOST_PART_COUNT       = 10;   // must match PARTS in stage.vert

// Neon colour groups: which instrument's colour a vertex's rim light takes.
final int GHOST_GROUP_KIT      = 0;
final int GHOST_GROUP_SPEAKERS = 1;
final int GHOST_GROUP_MIC      = 2;
final int GHOST_GROUP_STAGE    = 3;
final int GHOST_GROUP_COUNT    = 4;      // must match GROUPS in stage.vert

// One moving (or still) part of the band: where it turns and which way it is pushed.
class GhostPart {
  final int index;
  final String manifestName;
  float pivotX, pivotY, pivotZ;
  float axisX = 0, axisY = 1, axisZ = 0;     // swing axis (unit length)
  float pushX = 0, pushY = 0, pushZ = 0;     // direction a skin or cone moves (unit length)
  float bulgeRadius = 0;                     // 0 = moves rigidly, no bulge
  float restAngle = 0;                       // swing angle when nothing plays (placeholder beater leans back)
  float strikeSign = 1;                      // which way a hit swings it
  float mostPush = -1, mostSwing = -1;       // limits from the manifest (metres, radians); -1 = the scene's own
  float turnX = 0, turnY = 1, turnZ = 0, turnRadians = 0;   // manifest rest_rotation, baked into the vertices
  int group;

  GhostPart(int index, String manifestName, int group) {
    this.index = index;
    this.manifestName = manifestName;
    this.group = group;
  }
  GhostPart pivot(float x, float y, float z) { pivotX = x; pivotY = y; pivotZ = z; return this; }
  GhostPart axis(float x, float y, float z) {
    float length = max(1e-6, sqrt(x * x + y * y + z * z));
    axisX = x / length; axisY = y / length; axisZ = z / length;
    return this;
  }
  GhostPart push(float x, float y, float z, float radius) {
    float length = max(1e-6, sqrt(x * x + y * y + z * z));
    pushX = x / length; pushY = y / length; pushZ = z / length;
    bulgeRadius = radius;
    return this;
  }
}

// Collects triangles with their rig data, then turns them into one PShape.
class GhostMeshBuilder {
  final FloatList positions = new FloatList();
  final FloatList normals = new FloatList();
  final FloatList colours = new FloatList();
  final FloatList pivots = new FloatList();
  final FloatList rigs = new FloatList();      // part, bulge weight, bulge slope, unused
  final FloatList looks = new FloatList();     // colour group, glows by itself (0/1)

  GhostPart part;
  float partPivotX, partPivotY, partPivotZ;    // the pivot of THIS copy (speaker cones repeat)
  int group;
  boolean emissive;
  float red = .5, green = .5, blue = .5;

  void use(GhostPart part, float pivotX, float pivotY, float pivotZ) {
    this.part = part;
    partPivotX = pivotX; partPivotY = pivotY; partPivotZ = pivotZ;
    group = part.group;
    emissive = false;
  }
  void use(GhostPart part) { use(part, part.pivotX, part.pivotY, part.pivotZ); }
  void colour(int rgb) {
    red = ((rgb >> 16) & 255) / 255.0;
    green = ((rgb >> 8) & 255) / 255.0;
    blue = (rgb & 255) / 255.0;
  }

  int vertexCount() { return positions.size() / 3; }

  // A corner of a triangle, in stage coordinates (metres, Y up).
  void corner(float x, float y, float z, float nx, float ny, float nz) {
    positions.append(x); positions.append(y); positions.append(z);
    normals.append(nx); normals.append(ny); normals.append(nz);
    colours.append(red); colours.append(green); colours.append(blue);
    pivots.append(partPivotX); pivots.append(partPivotY); pivots.append(partPivotZ);
    // How far a skin bulges here: 1 at the centre, 0 at the rim (a dome).
    float weight = 0, slope = 0;
    if (part.bulgeRadius > 0) {
      float localX = x - partPivotX, localY = y - partPivotY, localZ = z - partPivotZ;
      float along = localX * part.pushX + localY * part.pushY + localZ * part.pushZ;
      float acrossX = localX - along * part.pushX, acrossY = localY - along * part.pushY, acrossZ = localZ - along * part.pushZ;
      float fromCentre = sqrt(acrossX * acrossX + acrossY * acrossY + acrossZ * acrossZ) / part.bulgeRadius;
      weight = max(0, 1 - fromCentre * fromCentre);
      slope = 2 / (part.bulgeRadius * part.bulgeRadius);   // steepness of the dome, tilts the normals
    }
    rigs.append(part.index); rigs.append(weight); rigs.append(slope); rigs.append(0);
    looks.append(group); looks.append(emissive ? 1 : 0);
  }

  void triangle(float ax, float ay, float az, float bx, float by, float bz, float cx, float cy, float cz) {
    float ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    float length = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz));
    nx /= length; ny /= length; nz /= length;
    corner(ax, ay, az, nx, ny, nz); corner(bx, by, bz, nx, ny, nz); corner(cx, cy, cz, nx, ny, nz);
  }

  PShape build(PGraphics pg) {
    PShape mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    int count = vertexCount();
    for (int i = 0; i < count; i++) {
      int three = i * 3, four = i * 4, two = i * 2;
      mesh.fill(colours.get(three) * 255, colours.get(three + 1) * 255, colours.get(three + 2) * 255);
      mesh.attrib("pivot", pivots.get(three), pivots.get(three + 1), pivots.get(three + 2));
      mesh.attrib("rig", rigs.get(four), rigs.get(four + 1), rigs.get(four + 2), rigs.get(four + 3));
      mesh.attrib("look", looks.get(two), looks.get(two + 1));
      mesh.normal(normals.get(three), normals.get(three + 1), normals.get(three + 2));
      mesh.vertex(positions.get(three), positions.get(three + 1), positions.get(three + 2));
    }
    mesh.endShape();
    return mesh;
  }

  // ── Simple solids for placeholders (smooth normals where it matters) ──────

  // Two unit vectors at right angles to axis, so circles can be drawn around it.
  float[] basis(float ax, float ay, float az) {
    float upX = 0, upY = 1, upZ = 0;
    if (abs(ay) > .9) { upX = 1; upY = 0; }
    float ux = ay * upZ - az * upY, uy = az * upX - ax * upZ, uz = ax * upY - ay * upX;
    float ul = sqrt(ux * ux + uy * uy + uz * uz);
    ux /= ul; uy /= ul; uz /= ul;
    float vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
    return new float[] { ux, uy, uz, vx, vy, vz };
  }

  // A tube from point a to point b (drum shells, stands, mic handle).
  void tube(float ax, float ay, float az, float bx, float by, float bz, float radius, int sides, boolean capped) {
    float dx = bx - ax, dy = by - ay, dz = bz - az;
    float length = sqrt(dx * dx + dy * dy + dz * dz);
    dx /= length; dy /= length; dz /= length;
    float[] b = basis(dx, dy, dz);
    for (int i = 0; i < sides; i++) {
      float a0 = TWO_PI * i / sides, a1 = TWO_PI * (i + 1) / sides;
      float c0 = cos(a0), s0 = sin(a0), c1 = cos(a1), s1 = sin(a1);
      float n0x = b[0] * c0 + b[3] * s0, n0y = b[1] * c0 + b[4] * s0, n0z = b[2] * c0 + b[5] * s0;
      float n1x = b[0] * c1 + b[3] * s1, n1y = b[1] * c1 + b[4] * s1, n1z = b[2] * c1 + b[5] * s1;
      corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, n0x, n0y, n0z);
      corner(bx + n0x * radius, by + n0y * radius, bz + n0z * radius, n0x, n0y, n0z);
      corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, n1x, n1y, n1z);
      corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, n0x, n0y, n0z);
      corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, n1x, n1y, n1z);
      corner(ax + n1x * radius, ay + n1y * radius, az + n1z * radius, n1x, n1y, n1z);
      if (capped) {
        corner(bx, by, bz, dx, dy, dz);
        corner(bx + n0x * radius, by + n0y * radius, bz + n0z * radius, dx, dy, dz);
        corner(bx + n1x * radius, by + n1y * radius, bz + n1z * radius, dx, dy, dz);
        corner(ax, ay, az, -dx, -dy, -dz);
        corner(ax + n1x * radius, ay + n1y * radius, az + n1z * radius, -dx, -dy, -dz);
        corner(ax + n0x * radius, ay + n0y * radius, az + n0z * radius, -dx, -dy, -dz);
      }
    }
  }

  // A flat disc split into rings, so the vertex shader has points to bulge.
  // depth > 0 makes a dish whose centre sits that far behind the rim (speaker cone).
  void disc(float cx, float cy, float cz, float nx, float ny, float nz, float radius, float depth, int rings, int sides) {
    float[] b = basis(nx, ny, nz);
    for (int ring = 0; ring < rings; ring++) {
      float inner = (float) ring / rings, outer = (float) (ring + 1) / rings;
      float innerBack = depth * (1 - inner), outerBack = depth * (1 - outer);
      for (int i = 0; i < sides; i++) {
        float a0 = TWO_PI * i / sides, a1 = TWO_PI * (i + 1) / sides;
        float c0 = cos(a0), s0 = sin(a0), c1 = cos(a1), s1 = sin(a1);
        float r0 = inner * radius, r1 = outer * radius;
        float p0x = cx + (b[0] * c0 + b[3] * s0) * r0 - nx * innerBack, p0y = cy + (b[1] * c0 + b[4] * s0) * r0 - ny * innerBack, p0z = cz + (b[2] * c0 + b[5] * s0) * r0 - nz * innerBack;
        float p1x = cx + (b[0] * c1 + b[3] * s1) * r0 - nx * innerBack, p1y = cy + (b[1] * c1 + b[4] * s1) * r0 - ny * innerBack, p1z = cz + (b[2] * c1 + b[5] * s1) * r0 - nz * innerBack;
        float p2x = cx + (b[0] * c0 + b[3] * s0) * r1 - nx * outerBack, p2y = cy + (b[1] * c0 + b[4] * s0) * r1 - ny * outerBack, p2z = cz + (b[2] * c0 + b[5] * s0) * r1 - nz * outerBack;
        float p3x = cx + (b[0] * c1 + b[3] * s1) * r1 - nx * outerBack, p3y = cy + (b[1] * c1 + b[4] * s1) * r1 - ny * outerBack, p3z = cz + (b[2] * c1 + b[5] * s1) * r1 - nz * outerBack;
        if (ring > 0) {
          corner(p0x, p0y, p0z, nx, ny, nz); corner(p2x, p2y, p2z, nx, ny, nz); corner(p3x, p3y, p3z, nx, ny, nz);
        }
        corner(p0x, p0y, p0z, nx, ny, nz); corner(p3x, p3y, p3z, nx, ny, nz); corner(p1x, p1y, p1z, nx, ny, nz);
      }
    }
  }

  // An axis-aligned box from its centre and full sizes.
  void box(float cx, float cy, float cz, float width, float height, float depth) {
    float x0 = cx - width / 2, x1 = cx + width / 2, y0 = cy - height / 2, y1 = cy + height / 2, z0 = cz - depth / 2, z1 = cz + depth / 2;
    quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);   // front
    quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0);   // back
    quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0);   // top
    quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1);   // bottom
    quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1);   // right
    quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0);   // left
  }
  void quad(float ax, float ay, float az, float bx, float by, float bz, float cx, float cy, float cz, float dx, float dy, float dz) {
    triangle(ax, ay, az, bx, by, bz, cx, cy, cz);
    triangle(ax, ay, az, cx, cy, cz, dx, dy, dz);
  }

  // A low-poly ball with smooth normals (mic head).
  void ball(float cx, float cy, float cz, float radius, int bands, int sides) {
    for (int band = 0; band < bands; band++) {
      float t0 = PI * band / bands, t1 = PI * (band + 1) / bands;
      for (int i = 0; i < sides; i++) {
        float a0 = TWO_PI * i / sides, a1 = TWO_PI * (i + 1) / sides;
        float[] p = {
          sin(t0) * cos(a0), cos(t0), sin(t0) * sin(a0),
          sin(t1) * cos(a0), cos(t1), sin(t1) * sin(a0),
          sin(t1) * cos(a1), cos(t1), sin(t1) * sin(a1),
          sin(t0) * cos(a1), cos(t0), sin(t0) * sin(a1) };
        int[] order = { 0, 1, 2, 0, 2, 3 };
        for (int k : order) corner(cx + p[k * 3] * radius, cy + p[k * 3 + 1] * radius, cz + p[k * 3 + 2] * radius, p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
      }
    }
  }

  // ── Blender OBJ (triangles; optional "v x y z r g b" vertex colours) ─────
  // Vertices in the file are relative to the part's pivot, so the same file
  // can be placed several times (speaker cones). Returns false if missing.
  boolean appendObj(String path, float offsetX, float offsetY, float offsetZ) {
    return appendObj(path, offsetX, offsetY, offsetZ, 0, 1, 0, 0);
  }
  // Same, first turning the file's vertices about the pivot (the part's
  // rest_rotation from the manifest), so the shader only adds the motion.
  boolean appendObj(String path, float offsetX, float offsetY, float offsetZ, float axisX, float axisY, float axisZ, float radians) {
    String[] rows = createInput(path) == null ? null : loadStrings(path);
    if (rows == null) return false;
    FloatList points = new FloatList(), pointColours = new FloatList(), pointNormals = new FloatList();
    for (String row : rows) {
      if (row.startsWith("v ")) {
        String[] f = splitTokens(row);
        float[] p = turned(float(f[1]), float(f[2]), float(f[3]), axisX, axisY, axisZ, radians);
        points.append(p[0]); points.append(p[1]); points.append(p[2]);
        boolean coloured = f.length >= 7;
        pointColours.append(coloured ? float(f[4]) : .5);
        pointColours.append(coloured ? float(f[5]) : .5);
        pointColours.append(coloured ? float(f[6]) : .5);
      } else if (row.startsWith("vn ")) {
        String[] f = splitTokens(row);
        float[] n = turned(float(f[1]), float(f[2]), float(f[3]), axisX, axisY, axisZ, radians);
        pointNormals.append(n[0]); pointNormals.append(n[1]); pointNormals.append(n[2]);
      } else if (row.startsWith("f ")) {
        String[] f = splitTokens(row);
        int corners = f.length - 1;
        int[] vertexIndex = new int[corners], normalIndex = new int[corners];
        for (int i = 0; i < corners; i++) {
          String[] parts = split(f[i + 1], '/');
          vertexIndex[i] = objIndex(parts[0], points.size() / 3);
          normalIndex[i] = parts.length >= 3 && parts[2].length() > 0 ? objIndex(parts[2], pointNormals.size() / 3) : -1;
        }
        for (int i = 1; i + 1 < corners; i++) {   // fan: works for triangles and convex polygons
          int[] tri = { 0, i, i + 1 };
          boolean smooth = normalIndex[0] >= 0 && normalIndex[i] >= 0 && normalIndex[i + 1] >= 0;
          if (!smooth) {
            int a = vertexIndex[0] * 3, b = vertexIndex[i] * 3, c = vertexIndex[i + 1] * 3;
            red = pointColours.get(a); green = pointColours.get(a + 1); blue = pointColours.get(a + 2);
            triangle(points.get(a) + offsetX, points.get(a + 1) + offsetY, points.get(a + 2) + offsetZ,
                     points.get(b) + offsetX, points.get(b + 1) + offsetY, points.get(b + 2) + offsetZ,
                     points.get(c) + offsetX, points.get(c + 1) + offsetY, points.get(c + 2) + offsetZ);
            continue;
          }
          for (int k : tri) {
            int v = vertexIndex[k] * 3, n = normalIndex[k] * 3;
            red = pointColours.get(v); green = pointColours.get(v + 1); blue = pointColours.get(v + 2);
            corner(points.get(v) + offsetX, points.get(v + 1) + offsetY, points.get(v + 2) + offsetZ,
                   pointNormals.get(n), pointNormals.get(n + 1), pointNormals.get(n + 2));
          }
        }
      }
    }
    return true;
  }
  // Turn (x, y, z) about a unit axis by an angle (Rodrigues' formula, as in stage.vert).
  float[] turned(float x, float y, float z, float ax, float ay, float az, float radians) {
    if (radians == 0) return new float[] { x, y, z };
    float c = cos(radians), s = sin(radians), along = (ax * x + ay * y + az * z) * (1 - c);
    return new float[] {
      x * c + (ay * z - az * y) * s + ax * along,
      y * c + (az * x - ax * z) * s + ay * along,
      z * c + (ax * y - ay * x) * s + az * along };
  }
  // OBJ counts from 1; negative numbers count back from the latest entry.
  int objIndex(String field, int countSoFar) {
    int number = int(field);
    return number < 0 ? countSoFar + number : number - 1;
  }
}

// A drum skin, beater or cymbal on a spring: kicked by hits, settles by itself.
// Advanced with the exact formula for a damped spring, so any frame length
// (60, 144, 240 Hz) lands on the same curve. No per-frame "* 0.9" here.
class GhostSpring {
  final float hertz, damping;   // wobbles per second; 0 = rings forever, 1 = no overshoot
  float offset = 0, speed = 0;

  GhostSpring(float hertz, float damping) {
    this.hertz = hertz;
    this.damping = constrain(damping, .01, .95);
  }
  void strike(float addedSpeed) { speed += addedSpeed; }

  void advance(float seconds) {
    if (seconds <= 0) return;
    float natural = TWO_PI * hertz;
    float fade = damping * natural;
    float wobble = natural * sqrt(1 - damping * damping);
    float shrink = exp(-fade * seconds), c = cos(wobble * seconds), s = sin(wobble * seconds);
    float sineShare = (speed + fade * offset) / wobble;
    float nextOffset = shrink * (offset * c + sineShare * s);
    float nextSpeed = shrink * (speed * c - (fade * sineShare + wobble * offset) * s);
    offset = nextOffset;
    speed = nextSpeed;
  }
  void reset() { offset = speed = 0; }
}

// How much to believe one instrument lane right now. A lane that fires hits
// at a sensible pace and whose level moves smoothly earns trust; a lane that
// never fires, fires constantly, or jitters every tick is "unsure", and its
// instrument then only glows softly from a slow average (an honest ghost glow
// instead of a flicker).
final float GHOST_HIT_RATE_WINDOW_SECONDS = 2.5;
final float GHOST_TOO_FEW_HITS_PER_SECOND = .25, GHOST_ENOUGH_HITS_PER_SECOND = .9;
final float GHOST_BUSY_HITS_PER_SECOND = 5.5, GHOST_NOISE_HITS_PER_SECOND = 9;
final float GHOST_CALM_CHANGE_PER_TICK = .05, GHOST_JITTERY_CHANGE_PER_TICK = .18;
final float GHOST_JITTER_AVERAGING_PER_TICK = .08;
final float GHOST_TRUST_SETTLE_PER_SECOND = .8;
final float GHOST_STEADY_FOLLOW_PER_SECOND = 12, GHOST_UNSURE_FOLLOW_PER_SECOND = 1.8;
// Lane levels sit near full whenever anything plays (lane bench, 2026-12-16),
// so parts react to the level rising ABOVE its own recent average instead.
final float GHOST_BASELINE_FOLLOW_PER_SECOND = .5;
final float GHOST_SMALLEST_HEADROOM = .15;
// The lane's own confidence (InstrumentLanes, ~0 when its instrument seems absent)
// scales trust down to this floor, so a missing instrument does not get strokes.
final float GHOST_LANE_CONFIDENCE_FLOOR = .4;

class GhostLaneTrust {
  float hitRate = 0;        // hits per second, averaged over a few seconds
  float jitter = 0;         // average tick-to-tick change of the level
  float previousLevel = 0;
  float trust = 0;          // 0 unsure .. 1 confident
  float softLevel = 0;      // level, smoothed more when the lane is jittery
  float baseline = 0;       // the level's average over the last couple of seconds
  boolean hitNow = false;   // a hit on this drawn frame (once per hit)
  float confidence = 0;     // the lane's own "my instrument plays" 0..1, already smoothed

  void update(InstrumentLane lane, float seconds) {
    hitNow = lane.hit && newTick();
    confidence = constrain(lane.confidence, 0, 1);
    hitRate *= exp(-seconds / GHOST_HIT_RATE_WINDOW_SECONDS);
    if (hitNow) hitRate += 1 / GHOST_HIT_RATE_WINDOW_SECONDS;   // fps-ok: hitNow is once per hit (newTick)
    if (newTick()) {   // the level only changes on 60 Hz ticks, so measure jitter per tick
      float change = abs(lane.level - previousLevel);
      previousLevel = lane.level;
      jitter += (change - jitter) * GHOST_JITTER_AVERAGING_PER_TICK;   // fps-ok: once per 60 Hz tick
    }
    float pace = smoothStep(GHOST_TOO_FEW_HITS_PER_SECOND, GHOST_ENOUGH_HITS_PER_SECOND, hitRate)
               * (1 - smoothStep(GHOST_BUSY_HITS_PER_SECOND, GHOST_NOISE_HITS_PER_SECOND, hitRate));
    float calm = 1 - smoothStep(GHOST_CALM_CHANGE_PER_TICK, GHOST_JITTERY_CHANGE_PER_TICK, jitter);
    float target = pace * (.5 + .5 * calm) * presence();
    trust += (target - trust) * (1 - exp(-seconds * GHOST_TRUST_SETTLE_PER_SECOND));
    float follow = lerp(GHOST_UNSURE_FOLLOW_PER_SECOND, GHOST_STEADY_FOLLOW_PER_SECOND, calm);
    softLevel += (constrain(lane.level, 0, 1) - softLevel) * (1 - exp(-seconds * follow));
    baseline += (softLevel - baseline) * (1 - exp(-seconds * GHOST_BASELINE_FOLLOW_PER_SECOND));
  }
  // 0..1: how far the level stands above its recent average, scaled by the room left above it.
  float lift() { return constrain((softLevel - baseline) / max(GHOST_SMALLEST_HEADROOM, 1 - baseline), 0, 1); }
  // For level-driven parts (speaker cones, mic): smooth level matters, not hits.
  float calmness() { return 1 - smoothStep(GHOST_CALM_CHANGE_PER_TICK, GHOST_JITTERY_CHANGE_PER_TICK, jitter); }

  float smoothStep(float edge0, float edge1, float x) {
    float t = constrain((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }
  // FLOOR..1 from the lane's confidence: fades a level-driven part when its instrument seems absent.
  float presence() { return GHOST_LANE_CONFIDENCE_FLOOR + (1 - GHOST_LANE_CONFIDENCE_FLOOR) * confidence; }
  void reset() { hitRate = jitter = previousLevel = trust = softLevel = baseline = confidence = 0; hitNow = false; }
}
