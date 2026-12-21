/**
 * ReefMeshes - builds the 3D reef's shapes ONCE, so the graphics card can
 * keep them and redraw them every frame without the CPU's help.
 *
 * Every shape is a long list of triangles. Each corner of each triangle
 * carries its colour (unlit: the shader lights it), the direction its surface
 * faces (its "normal", for lighting), and a 'motion' record telling the
 * shader how it may move (see data/shaders/reef_world_vert.glsl):
 *     bend    0 at a plant's root, growing toward the tip
 *     wave    its own timing in the travelling sway wave
 *     height  its plant's height (sway is a share of that)
 *     push    how far it pushes outward along its normal on each beat
 *
 * Three kinds of mesh:
 *   still   the seabed, boulders, sponges, shells, starfish, the bodies of
 *           urchins and anemones (nothing here moves, except starfish arms
 *           and urchin spines lifting on the beat)
 *   sway    every kelp, strap kelp, sea fan and anemone tentacle
 *   fish    one per species, built at rest; the shader adds the swim wave
 *
 * The shapes copy the look of the MathSprites drawings, but in real 3D: kelp
 * blades grow out around the stalk in every direction instead of facing the
 * camera, urchins are balls with spines all over, and so on.
 */

class MeshVertex {
  float x, y, z, nx, ny, nz;
  int colour;
  float bend, wave, height, push;

  MeshVertex(float x, float y, float z, float nx, float ny, float nz, int colour) {
    this.x = x; this.y = y; this.z = z;
    float len = sqrt(nx * nx + ny * ny + nz * nz) + 0.000001;
    this.nx = nx / len; this.ny = ny / len; this.nz = nz / len;
    this.colour = colour;
  }

  MeshVertex moves(float bend, float wave, float height, float push) {
    this.bend = bend; this.wave = wave; this.height = height; this.push = push;
    return this;
  }
}

class MeshBuilder {
  PShape shape;
  int corners = 0;
  // A number 0..1 unique to the thing being built (one kelp, one urchin...). Every corner
  // carries it, so the shader can give each thing its own beat timing, direction and strength.
  float identity = 0;

  MeshBuilder(PGraphics pg) {
    shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
  }

  void put(MeshVertex v) {
    shape.fill(v.colour);
    shape.normal(v.nx, v.ny, v.nz);
    shape.attrib("motion", v.bend, v.wave, v.height, v.push);
    shape.attrib("identity", identity);
    shape.vertex(v.x, v.y, v.z);
    corners++;
  }

  void triangle(MeshVertex a, MeshVertex b, MeshVertex c) { put(a); put(b); put(c); }
  void quad(MeshVertex a, MeshVertex b, MeshVertex c, MeshVertex d) { triangle(a, b, c); triangle(a, c, d); }

  // Join two rows of corners into a band of triangles.
  void band(MeshVertex[] a, MeshVertex[] b) {
    for (int i = 0; i < a.length - 1; i++) quad(a[i], a[i + 1], b[i + 1], b[i]);
  }

  // A flat-ish fan: every edge corner joined to one middle corner.
  void fan(MeshVertex middle, MeshVertex[] edge, boolean closed) {
    int n = edge.length;
    for (int i = 0; i < (closed ? n : n - 1); i++) triangle(middle, edge[i], edge[(i + 1) % n]);
  }

  PShape finish() {
    shape.endShape();
    return shape;
  }
}

class ReefMeshes {
  ReefSpecimen specimen;
  UnderwaterReefScene reef;
  Reef3DView view;
  MathSprites sp;

  PShape still, sway;
  java.util.HashMap<FishGroup, PShape> fishShapes = new java.util.HashMap<FishGroup, PShape>();
  PShape lureShape;

  // Shape detail (more = smoother, more triangles).
  final int STALK_SIDES = 5, STALK_SEGMENTS = 14;
  final int BLADE_SEGMENTS = 8;
  final int BOULDER_RINGS = 6, BOULDER_SEGMENTS = 11;
  final int URCHIN_SPINES = 34, URCHIN_RINGS = 5, URCHIN_SEGMENTS = 10;
  final int ANEMONE_TENTACLES = 16, TENTACLE_SEGMENTS = 5;
  final int STAR_POINTS = 60;
  final int SHELL_POINTS = 70;
  final int SPONGE_SIDES = 9;
  final int FAN_LEVELS = 6;
  final int FISH_RING = 12;
  // Fish corners tell the shader which part they belong to (in 'motion' bend; see reef_world_frag.glsl).
  final float FISH_PART_FIN = 1, FISH_PART_EYE = 2;

  // How things move on the beat (world units, as a share of their size).
  final float SPINE_BRISTLE = 0.14;
  final float TENTACLE_OPEN = 0.16;
  final float STAR_ARM_LIFT = 0.06;
  final float BLADE_TIP_EXTRA_BEND = 0.12;      // blade tips bend a little more than where they join the stalk
  final float BLADE_WAVE_ALONG = 1.2;           // blade tips flap a little out of step with their base
  final float CURL_LIFT = 0.25;                 // a blade's midrib sits this share of its half-width above its edges

  ReefMeshes(UnderwaterReefScene reef, Reef3DView view) {
    this.reef = reef;
    this.view = view;
    this.sp = reef.sprites;
    if (reef instanceof NZReefScene) specimen=new ReefSpecimen("kina.txt",false);
    if (reef instanceof CanadaReefScene) specimen=new ReefSpecimen("anemone.txt",true);
  }

  // Golden-ratio steps spread consecutive things evenly over 0..1, so neighbours differ.
  final float IDENTITY_STEP = 0.6180339;
  int thingsBuilt = 0;

  void nextThing(MeshBuilder a, MeshBuilder b) {
    thingsBuilt++;
    a.identity = b.identity = (thingsBuilt * IDENTITY_STEP) % 1.0;
  }

  void build(PGraphics pg) {
    int started = millis();
    MeshBuilder s = new MeshBuilder(pg);
    MeshBuilder w = new MeshBuilder(pg);
    thingsBuilt = 0;

    seabed(s);
    if (reef instanceof NZReefScene) volcanicArch(s);
    // The hand-placed cast in the fish's box.
    for (int i = 0; i < reef.rockFractions.length; i++) {
      float x = reef.rockFractions[i] * reef.worldWidth;
      float z = reef.hashFraction(i * 3.1 + 0.5) * reef.WORLD_DEPTH;
      float size = (70 + 50 * sin(i * 2.7 + 1)) * view.BOULDER_SCALE;
      nextThing(s, w);
      boulder(s, x, view.groundAt(x, z) + size * 0.15, z, size, i * 1.7, reef.rockColour, 0, 1);
    }
    for (ReefCritter r : reef.critters) {
      nextThing(s, w);
      critter(s, w, r.kind, r.xFraction * reef.worldWidth, r.zFraction * reef.WORLD_DEPTH, r.size, r.seed,
              r.colourA, r.colourB, r.colourC);
    }
    for (ReefPlant p : reef.plants) {
      float x = p.xFraction * reef.worldWidth, z = p.depth * reef.WORLD_DEPTH;
      float size = p.height * view.KELP_SCALE_3D;
      nextThing(s, w);
      if (p.isStrap) strapKelp(w, x, view.groundAt(x, z) + 6, z, size * reef.STRAP_KELP_HEIGHT_SHARE, p.phaseOffset, reef.kelpStalk, reef.kelpLeaf);
      else           kelp(w, x, view.groundAt(x, z) + 8, z, size, p.phaseOffset, reef.kelpStalk, reef.kelpLeaf);
    }
    // Everything ReefGenerator grew.
    for (ReefProp p : view.props) {
      float ground = view.groundAt(p.x, p.z);
      nextThing(s, w);
      switch (p.kind) {
        case PROP_KELP:    kelp(w, p.x, ground + 8, p.z, p.size, p.seed, p.colourA, p.colourB); break;
        case PROP_STRAP:   strapKelp(w, p.x, ground + 4, p.z, p.size, p.seed, p.colourA, p.colourB); break;
        case PROP_BOULDER: boulder(s, p.x, ground + p.size * 0.15, p.z, p.size, p.seed, p.colourA, p.yaw, p.stretch); break;
        case PROP_FAN:     seaFan(w, p.x, ground + 4, p.z, p.size, p.seed, p.yaw, p.colourA); break;
        case PROP_SPONGE:  sponge(s, p.x, ground + 4, p.z, p.size, p.seed, p.colourA); break;
        case PROP_CRITTER: critter(s, w, p.critterKind, p.x, p.z, p.size, p.seed, p.colourA, p.colourB, p.colourC); break;
      }
    }
    still = s.finish();
    sway = w.finish();

    for (FishGroup g : reef.groups) fishShapes.put(g, fish(pg, g.look, g.size));
    lureShape = fish(pg, reef.lureLook, reef.LURE_SIZE);
    println("[ReefMeshes] built " + s.corners + " still + " + w.corners + " swaying corners in " + (millis() - started) + " ms");
  }

  // ---- the seabed ------------------------------------------------------------------------

  void seabed(MeshBuilder b) {
    MeshVertex[] previous = null;
    for (int r = 0; r <= view.FLOOR_ROWS; r++) {
      MeshVertex[] row = new MeshVertex[view.FLOOR_COLUMNS + 1];
      for (int c = 0; c <= view.FLOOR_COLUMNS; c++) {
        float x = view.floorXAt(c), z = view.floorZAt(r);
        float sand = 0.5 + 0.5 * sin(x * view.SAND_PATCH_SCALE + 1.7) * sin(z * view.SAND_PATCH_SCALE * 1.3 + 0.4);
        row[c] = new MeshVertex(x, view.floorY[c][r], z, view.floorNX[c][r], view.floorNY[c][r], view.floorNZ[c][r],
                                lerpColor(reef.floorColour, reef.rockColour, sand));
      }
      if (previous != null) b.band(previous, row);
      previous = row;
    }
  }

  // ---- rocks and sponges -----------------------------------------------------------------

  // A continuous, eroded basalt span behind the open swimming lane.
  void volcanicArch(MeshBuilder b) {
    // Buttresses tie the opening into the surrounding reef.
    for (int side = -1; side <= 1; side += 2) {
      for (int k = 0; k < 7; k++) {
        float x = reef.worldWidth*0.5 + side*(940 + k*143);
        float z = -235 + 190*sin(k*2.1 + side);
        float size = 540 + 210*cos(1.6*k + side);
        boulder(b, x, view.groundAt(x,z)+85, z, size, k+side, reef.rockColour, k, 0.85);
      }
    }
    MeshVertex[] prev = null;
    for (int i = 0; i <= 48; i++) {
      float a = PI * i / 48;
      MeshVertex[] ring = new MeshVertex[25];
      for (int j = 0; j <= 24; j++) {
        float v = TWO_PI * j / 24;
        float crust = sin(17*a + 3*v) * cos(7*v - 9*a);
        float r = 175 + 165 * sq(cos(a)) + 32*sin(11*a + v) + 34*crust;
        float nx = cos(a)*cos(v), ny = -sin(a)*cos(v);
        float x = reef.worldWidth*0.5 + 685*cos(a) + nx*r;
        float y = 1100 - 940*sin(a) + ny*r;
        float z = -160 + 90*sin(4*a) + r*sin(v);
        int tintRock = lerpColor(0xFF201D32, 0xFF9E4452, constrain(crust + 0.25, 0, 1));
        ring[j] = new MeshVertex(x, y, z, nx, ny, sin(v), tintRock);
      }
      if (prev != null) b.band(prev, ring);
      prev = ring;
    }
  }

  // A squashed lumpy ball (same formula as MathSprites.boulder), turned by yaw and
  // stretched along its own length.
  void boulder(MeshBuilder b, float x, float y, float z, float size, float seed, int colour, float yaw, float stretch) {
    float cosYaw = cos(yaw), sinYaw = sin(yaw);
    MeshVertex[] previous = null;
    for (int r = 0; r <= BOULDER_RINGS; r++) {
      MeshVertex[] ring = new MeshVertex[BOULDER_SEGMENTS + 1];
      for (int s = 0; s <= BOULDER_SEGMENTS; s++) {
        float lat = HALF_PI * r / BOULDER_RINGS;
        float lon = TWO_PI * s / BOULDER_SEGMENTS;
        float bump = 1.0 + 0.18 * sin(lon * 3 + seed) * cos(lat * 2) + 0.10 * sin(lon * 5 + seed * 2.3);
        float nx = cos(lat) * cos(lon), ny = -sin(lat), nz = cos(lat) * sin(lon);
        float lx = nx * size * bump * stretch, ly = ny * size * 0.6 * bump, lz = nz * size * 0.8 * bump;
        float snx = nx / stretch;                      // stretching flattens the slope along x
        ring[s] = new MeshVertex(x + lx * cosYaw + lz * sinYaw, y + ly, z - lx * sinYaw + lz * cosYaw,
                                 snx * cosYaw + nz * sinYaw, ny, -snx * sinYaw + nz * cosYaw, colour);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
  }

  void sponge(MeshBuilder b, float x, float y, float z, float size, float seed, int colour) {
    int tubes = 3 + (int) (sp.fanHash(seed) * 3);
    for (int t = 0; t < tubes; t++) {
      float ox = x + size * 0.35 * (sp.fanHash(seed + t * 1.7) - 0.5);
      float oz = z + size * 0.35 * (sp.fanHash(seed + t * 2.3) - 0.5);
      float tall = size * (0.5 + 0.5 * sp.fanHash(seed + t * 3.1));
      float r = size * (0.08 + 0.05 * sp.fanHash(seed + t * 4.7));
      MeshVertex[] bottom = new MeshVertex[SPONGE_SIDES + 1], top = new MeshVertex[SPONGE_SIDES + 1];
      MeshVertex[] lid = new MeshVertex[SPONGE_SIDES];
      for (int s = 0; s <= SPONGE_SIDES; s++) {
        float a = TWO_PI * s / SPONGE_SIDES;
        float cx = cos(a), cz = sin(a);
        bottom[s] = new MeshVertex(ox + cx * r, y, oz + cz * r, cx, 0, cz, lerpColor(colour, 0xFF000000, 0.15));
        top[s] = new MeshVertex(ox + cx * r * 1.15, y - tall, oz + cz * r * 1.15, cx, -0.3, cz, colour);
        if (s < SPONGE_SIDES) lid[s] = new MeshVertex(ox + cx * r, y - tall - 0.5, oz + cz * r, 0, -1, 0, 0xFF140C08);
      }
      b.band(bottom, top);
      b.fan(new MeshVertex(ox, y - tall - 0.5, oz, 0, -1, 0, 0xFF140C08), lid, true);   // the dark opening
    }
  }

  // ---- seabed animals ----------------------------------------------------------------------

  void critter(MeshBuilder still, MeshBuilder sway, int kind, float x, float z, float size, float seed, int a, int b, int c) {
    float ground = view.groundAt(x, z);
    if (specimen!=null && specimen.faces!=null &&
        kind==(specimen.plume ? CRITTER_ANEMONE : CRITTER_URCHIN)) {
      // A patch of plumose anemones grows in the shelter of its neighbours.
      if (specimen.plume && size >= 90) {
        for (int n = 0; n < 2; n++) {
          float dx = x + size*0.48*cos(seed + n*2.5);
          float dz = z + size*0.48*sin(seed + n*2.5);
          specimen.place(sway, dx, view.groundAt(dx,dz)+2, dz, size*(0.52+0.18*n), seed+n+1);
        }
      }
      specimen.place(specimen.plume ? sway : still,x,ground+size*.035,z,size,seed);
      return;
    }
    if (kind == CRITTER_STAR)         starfish(still, x, ground - 2, z, size, seed, a, b);
    else if (kind == CRITTER_URCHIN)  urchin(still, x, ground - size * 0.12, z, size, seed, a, b);
    else if (kind == CRITTER_ANEMONE) anemone(still, sway, x, ground, z, size, seed, a, b, c);
    else                              shell(still, x, ground - 1.5, z, size, seed, a, b);
  }

  // The rose-curve star from MathSprites, lying flat with its middle raised.
  // On the beat its arm tips lift (push along their upward normals).
  void starfish(MeshBuilder b, float x, float y, float z, float size, float seed, int bodyColour, int tipColour) {
    float floorRadius = 0.40, sharpness = 2.5, arms = 5;
    MeshVertex[] edge = new MeshVertex[STAR_POINTS];
    for (int i = 0; i < STAR_POINTS; i++) {
      float angle = TWO_PI * i / STAR_POINTS;
      float armShare = pow(abs(cos(arms * (angle + seed) / 2)), sharpness);
      float r = 0.5 * size * (floorRadius + (1 - floorRadius) * armShare);
      float cx = cos(angle), cz = sin(angle);
      edge[i] = new MeshVertex(x + r * cx, y, z + r * cz, cx * 0.5, -1, cz * 0.5, lerpColor(bodyColour, tipColour, 0.35 * armShare))
                .moves(0, 0, 0, size * STAR_ARM_LIFT * armShare);
    }
    b.fan(new MeshVertex(x, y - size * 0.08, z, 0, -1, 0, bodyColour), edge, true);
  }

  // A ball with spines all over its top. Spine directions are spread evenly by
  // the "golden angle" (each one turned 137.5 degrees from the last), the same
  // trick sunflowers use to pack seeds. Spine tips push out on the beat (bristle).
  void urchin(MeshBuilder b, float x, float y, float z, float size, float seed, int bodyColour, int spineColour) {
    float bodyRadius = size * 0.21;
    float cy = y - bodyRadius * 0.6;
    MeshVertex[] previous = null;
    for (int r = 0; r <= URCHIN_RINGS; r++) {
      MeshVertex[] ring = new MeshVertex[URCHIN_SEGMENTS + 1];
      for (int s = 0; s <= URCHIN_SEGMENTS; s++) {
        float lat = -HALF_PI + PI * 0.75 * r / URCHIN_RINGS;     // from the top down past the middle
        float lon = TWO_PI * s / URCHIN_SEGMENTS;
        float nx = cos(lat) * cos(lon), ny = sin(lat), nz = cos(lat) * sin(lon);
        ring[s] = new MeshVertex(x + nx * bodyRadius, cy + ny * bodyRadius, z + nz * bodyRadius, nx, ny, nz, bodyColour);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
    float goldenAngle = PI * (3 - sqrt(5));
    for (int i = 0; i < URCHIN_SPINES; i++) {
      float upShare = 1.0 - 0.85 * i / (float) URCHIN_SPINES;      // 1 = straight up, toward 0.15 = nearly sideways
      float lat = asin(upShare), lon = i * goldenAngle + seed;
      float dx = cos(lat) * cos(lon), dy = -sin(lat), dz = cos(lat) * sin(lon);
      float length = size * (0.42 + 0.12 * sin(i * 2.3 + seed));
      spine(b, x + dx * bodyRadius, cy + dy * bodyRadius, z + dz * bodyRadius, dx, dy, dz, length, size * 0.028, spineColour,
            size * SPINE_BRISTLE);
    }
  }

  // A thin three-sided cone. Its normals point along the spine, so the beat
  // push makes the tip reach further out.
  void spine(MeshBuilder b, float x, float y, float z, float dx, float dy, float dz, float length, float baseRadius, int colour, float push) {
    // Two directions across the spine.
    float ax = -dz, ay = 0, az = dx;
    float alen = sqrt(ax * ax + az * az);
    if (alen < 0.01) { ax = 1; az = 0; alen = 1; }
    ax /= alen; az /= alen;
    float bx = dy * az - dz * ay, by = dz * ax - dx * az, bz = dx * ay - dy * ax;
    MeshVertex tip = new MeshVertex(x + dx * length, y + dy * length, z + dz * length, dx, dy, dz, colour).moves(0, 0, 0, push);
    MeshVertex[] base = new MeshVertex[3];
    for (int k = 0; k < 3; k++) {
      float a = TWO_PI * k / 3;
      float ox = (cos(a) * ax + sin(a) * bx) * baseRadius, oy = (cos(a) * ay + sin(a) * by) * baseRadius, oz = (cos(a) * az + sin(a) * bz) * baseRadius;
      base[k] = new MeshVertex(x + ox, y + oy, z + oz, dx, dy, dz, lerpColor(colour, 0xFF000000, 0.3));
    }
    for (int k = 0; k < 3; k++) b.triangle(base[k], base[(k + 1) % 3], tip);
  }

  // A stump with a crown of tentacles. The stump never moves (still mesh);
  // the tentacles sway gently and open outward on the beat (sway mesh).
  void anemone(MeshBuilder still, MeshBuilder sway, float x, float y, float z, float size, float seed, int stumpColour, int tentacleColour, int tipColour) {
    float stumpHeight = size * 0.45, stumpRadius = size * 0.12;
    MeshVertex[] bottom = new MeshVertex[SPONGE_SIDES + 1], top = new MeshVertex[SPONGE_SIDES + 1];
    for (int s = 0; s <= SPONGE_SIDES; s++) {
      float a = TWO_PI * s / SPONGE_SIDES;
      bottom[s] = new MeshVertex(x + cos(a) * stumpRadius * 1.2, y, z + sin(a) * stumpRadius * 1.2, cos(a), 0, sin(a), stumpColour);
      top[s] = new MeshVertex(x + cos(a) * stumpRadius, y - stumpHeight, z + sin(a) * stumpRadius, cos(a), -0.2, sin(a), stumpColour);
    }
    still.band(bottom, top);
    float crownY = y - stumpHeight;
    float tentacleLength = size * 0.42;
    for (int t = 0; t < ANEMONE_TENTACLES; t++) {
      float around = TWO_PI * t / ANEMONE_TENTACLES + seed;
      float outX = cos(around), outZ = sin(around);
      float lean = 0.5 + 0.3 * sin(t * 2.1 + seed);               // 0 = straight up, 1 = flat outward
      float dirX = outX * lean, dirY = -(1 - lean * 0.6), dirZ = outZ * lean;
      float dlen = sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ);
      dirX /= dlen; dirY /= dlen; dirZ /= dlen;
      float sx = x + outX * stumpRadius * 0.8, sz = z + outZ * stumpRadius * 0.8;
      // A thin strip facing sideways, each corner pushing outward on the beat.
      float sideX = -outZ, sideZ = outX;
      MeshVertex[] left = new MeshVertex[TENTACLE_SEGMENTS + 1], right = new MeshVertex[TENTACLE_SEGMENTS + 1];
      for (int i = 0; i <= TENTACLE_SEGMENTS; i++) {
        float along = i / (float) TENTACLE_SEGMENTS;
        float px = sx + dirX * tentacleLength * along, py = crownY + dirY * tentacleLength * along, pz = sz + dirZ * tentacleLength * along;
        float half = size * 0.022 * (1 - 0.7 * along);
        int c = along > 0.85 ? tipColour : tentacleColour;
        float bend = pow(along, 1.3) * 0.25, wave = seed + t * 0.9 + along * 3, push = size * TENTACLE_OPEN * along;
        left[i] = new MeshVertex(px - sideX * half, py, pz - sideZ * half, outX, -0.3, outZ, c).moves(bend, wave, size, push);
        right[i] = new MeshVertex(px + sideX * half, py, pz + sideZ * half, outX, -0.3, outZ, c).moves(bend, wave, size, push);
      }
      sway.band(left, right);
    }
  }

  // The log-spiral shell from MathSprites, lying flat on the sand.
  void shell(MeshBuilder b, float x, float y, float z, float size, float seed, int shellColour, int stripeColour) {
    float tightness = 0.18, turns = 2.4;
    float endAngle = TWO_PI * turns;
    float scaleToSize = size * 0.5 / exp(tightness * endAngle);
    float oneTurnSmaller = exp(-tightness * TWO_PI);
    MeshVertex[] outer = new MeshVertex[SHELL_POINTS + 1], inner = new MeshVertex[SHELL_POINTS + 1];
    for (int i = 0; i <= SHELL_POINTS; i++) {
      float angle = endAngle * i / SHELL_POINTS;
      float ro = scaleToSize * exp(tightness * angle), ri = ro * oneTurnSmaller;
      float turn = angle + seed;
      int c = lerpColor(stripeColour, shellColour, i / (float) SHELL_POINTS);
      float dome = size * 0.06 * i / SHELL_POINTS;
      outer[i] = new MeshVertex(x + ro * cos(turn), y - dome, z + ro * sin(turn), 0, -1, 0, c);
      inner[i] = new MeshVertex(x + ri * cos(turn), y - dome * 1.3, z + ri * sin(turn), 0, -1, 0, c);
    }
    b.band(outer, inner);
  }

  // ---- plants ---------------------------------------------------------------------------------

  // Giant kelp in real 3D: a round stalk with blades growing out all round it,
  // each turned 137.5 degrees from the last (the golden angle again), and a
  // crown of blades at the top.
  void kelp(MeshBuilder b, float x, float y, float z, float height, float seed, int stalkColour, int leafColour) {
    if (reef instanceof NZReefScene) {
      // Low, spreading kelp leaves the channel and arch open.
      strapKelp(b, x, y, z, height * 0.46, seed, stalkColour, leafColour);
      return;
    }
    // Leave a window through the canopy over the central channel.
    if (abs(x-reef.worldWidth*0.5) < 300 && z > reef.WORLD_DEPTH*0.35) {
      strapKelp(b, x, y, z, height*0.21, seed, stalkColour, leafColour);
      return;
    }
    height = min(y - 95 - 34*sin(seed), height * 1.46);
    float bottomRadius = max(3, height * 0.0175), topRadius = max(2, height * 0.0075);
    MeshVertex[] previous = null;
    for (int i = 0; i <= STALK_SEGMENTS; i++) {
      float up = i / (float) STALK_SEGMENTS;
      float cx = x + height * 0.03 * sin(up * 2 + seed), cy = y - up * height;
      float r = i == STALK_SEGMENTS ? height*0.019 : lerp(bottomRadius, topRadius, up)*0.72;
      MeshVertex[] ring = new MeshVertex[STALK_SIDES + 1];
      for (int s = 0; s <= STALK_SIDES; s++) {
        float a = TWO_PI * s / STALK_SIDES;
        ring[s] = new MeshVertex(cx + cos(a) * r, cy, z + sin(a) * r, cos(a), 0, sin(a),
                                 lerpColor(lerpColor(stalkColour, 0xFF000000, 0.3), stalkColour, up))
                  .moves(pow(up, 1.3), up * 3 + seed, height, 0);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }
    // Bull kelp carries its blades at the surface on a single long stipe.
    float crownX = x + height * 0.03 * sin(2 + seed);
    for (int k = 0; k < 12; k++) {
      float yaw = seed + k * 2.4;
      blade(b, crownX, y-height, z, yaw, -0.29 - 0.25*sin(k+seed), height*(0.32 + 0.09*cos(k)),
            height*0.065, seed+k, seed, lerpColor(stalkColour, leafColour, 0.58+0.31*sin(k)), 1, height);
    }
  }

  // One leaf-shaped blade, pointing out at 'yaw' around the stalk and 'raise'
  // above level. Width follows MathSprites.blade:
  //     width(t) = maxWidth * sin(pi * t^0.65) * (1 + ruffle * sin(18 t + seed))
  // Its middle (midrib) sits a little above its edges, so it is curled and
  // catches the light differently on each half.
  // 'seed' shapes this blade's ruffles; 'plantSeed' is its plant's sway timing, so the
  // blade's root moves in step with the stalk it grows from and never drifts off it.
  void blade(MeshBuilder b, float x0, float y0, float z0, float yaw, float raise, float length, float maxWidth,
             float seed, float plantSeed, int colour, float upOnPlant, float plantHeight) {
    float dirX = cos(yaw) * cos(raise), dirY = -sin(raise), dirZ = sin(yaw) * cos(raise);
    float sideX = -sin(yaw), sideZ = cos(yaw);                         // level, across the blade
    // The blade's face direction: across x along.
    float faceX = sideZ * dirY, faceY = sideX * dirZ - sideZ * dirX, faceZ = -sideX * dirY;
    MeshVertex[] edgeA = new MeshVertex[BLADE_SEGMENTS + 1], mid = new MeshVertex[BLADE_SEGMENTS + 1], edgeB = new MeshVertex[BLADE_SEGMENTS + 1];
    for (int k = 0; k <= BLADE_SEGMENTS; k++) {
      float t = k / (float) BLADE_SEGMENTS;
      float ruffle = length * 0.07 * t * sin(t * 5 + seed);
      float px = x0 + dirX * length * t + faceX * ruffle, py = y0 + dirY * length * t + faceY * ruffle, pz = z0 + dirZ * length * t + faceZ * ruffle;
      float half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + sp.BLADE_RUFFLE * sin(t * 18 + seed));
      float lift = half * CURL_LIFT;
      int c = lerpColor(colour, 0xFFFFFFFF, 0.08 * t);
      float bend = pow(upOnPlant, 1.3) + BLADE_TIP_EXTRA_BEND * t, wave = upOnPlant * 3 + plantSeed + BLADE_WAVE_ALONG * t;
      edgeA[k] = new MeshVertex(px - sideX * half, py, pz - sideZ * half, faceX - sideX * 0.6, faceY, faceZ - sideZ * 0.6, c).moves(bend, wave, plantHeight, 0);
      mid[k]   = new MeshVertex(px + faceX * lift, py + faceY * lift, pz + faceZ * lift, faceX, faceY, faceZ, c).moves(bend, wave, plantHeight, 0);
      edgeB[k] = new MeshVertex(px + sideX * half, py, pz + sideZ * half, faceX + sideX * 0.6, faceY, faceZ + sideZ * 0.6, c).moves(bend, wave, plantHeight, 0);
    }
    b.band(edgeA, mid);
    b.band(mid, edgeB);
  }

  // Low strap kelp: a clump of long wavy straps from one holdfast, fanning out.
  void strapKelp(MeshBuilder b, float x, float y, float z, float height, float seed, int baseColour, int tipColour) {
    int straps = sp.STRAP_COUNT;
    for (int s = 0; s < straps; s++) {
      float yaw = seed + TWO_PI * s / straps;
      float raise = HALF_PI - 0.25 - 0.2 * (s % 3);
      blade(b, x, y, z, yaw, raise, height * (0.75 + 0.05 * (s % 3)), height * 0.085, seed + s * 0.9, seed,
            lerpColor(baseColour, tipColour, 0.2 + 0.15 * (s % 3)), 0.0, height);
    }
  }

  // A sea fan: the branching tree from MathSprites.seaFan, built into one flat
  // sheet facing 'yaw'. Higher twigs sway more.
  void seaFan(MeshBuilder b, float x, float y, float z, float size, float seed, float yaw, int colour) {
    fanBranch(b, x, y, z, cos(yaw), sin(yaw), 0, 0, -HALF_PI, size * 0.34, size * 0.045, FAN_LEVELS, seed, seed, size, colour);
  }

  // 'seed' picks this twig's angles; 'fanSeed' is the whole fan's sway timing, shared by
  // every twig so each one moves with the branch it grows from and the joints stay joined.
  void fanBranch(MeshBuilder b, float x, float y, float z, float acrossX, float acrossZ, float px, float py, float angle,
                 float length, float width, int level, float seed, float fanSeed, float size, int colour) {
    float endX = px + cos(angle) * length, endY = py + sin(angle) * length;
    float sideX = -sin(angle) * width * 0.5, sideY = cos(angle) * width * 0.5;
    float faceX = -acrossZ, faceZ = acrossX;
    MeshVertex[] corners = new MeshVertex[4];
    float[][] flat = {
      { px + sideX, py + sideY }, { px - sideX, py - sideY },
      { endX - sideX * 0.7, endY - sideY * 0.7 }, { endX + sideX * 0.7, endY + sideY * 0.7 }
    };
    for (int i = 0; i < 4; i++) {
      float upShare = constrain(-flat[i][1] / size, 0, 1);
      corners[i] = new MeshVertex(x + acrossX * flat[i][0], y + flat[i][1], z + acrossZ * flat[i][0], faceX, 0, faceZ, colour)
                   .moves(pow(upShare, 1.3), fanSeed * 0.3 + upShare * 2, size, 0);
    }
    b.quad(corners[0], corners[1], corners[2], corners[3]);
    if (level <= 1) return;
    float spreadLeft  = 0.30 + 0.30 * sp.fanHash(seed + level * 3.1 + px * 0.01);
    float spreadRight = 0.30 + 0.30 * sp.fanHash(seed + level * 7.7 + py * 0.01);
    fanBranch(b, x, y, z, acrossX, acrossZ, endX, endY, angle - spreadLeft,  length * 0.74, width * 0.68, level - 1, seed + 1.3, fanSeed, size, colour);
    fanBranch(b, x, y, z, acrossX, acrossZ, endX, endY, angle + spreadRight, length * 0.74, width * 0.68, level - 1, seed + 2.9, fanSeed, size, colour);
  }

  // ---- fish -----------------------------------------------------------------------------------

  // The body, fins and eyes of MathSprites.fish3D, built still and straight.
  // Same local axes: x along the body (nose at -x), y down, z out of the side.
  PShape fish(PGraphics pg, FishLook look, float size) {
    MeshBuilder b = new MeshBuilder(pg);
    MeshVertex[] previous = null;
    boolean flukes = look == reef.orcaLook || look == reef.dolphinLook;
    float step = 1.0 / sp.BODY_POINTS;
    for (int i = 0; i <= sp.BODY_POINTS; i++) {
      float u = i * step;
      float x = size * (u - 0.5);
      float up = sp.fishTop(look, size, u), down = sp.fishBottom(look, size, u);
      float halfWidth = (up + down) * 0.5 * look.bodyWidth;
      float uAhead = min(1, u + step), uBehind = max(0, u - step);
      float thickAhead = sp.fishTop(look, size, uAhead) + sp.fishBottom(look, size, uAhead);
      float thickBehind = sp.fishTop(look, size, uBehind) + sp.fishBottom(look, size, uBehind);
      float slope = 0.5 * (thickAhead - thickBehind) / (size * (uAhead - uBehind) + 0.0001);
      float stripeDark = 0;
      for (int s = 1; s <= look.stripes; s++) {
        float stripeU = sp.STRIPE_FIRST + sp.STRIPE_SPAN * s / (look.stripes + 1.0);
        float d = (u - stripeU) / sp.STRIPE_SPREAD_3D;
        stripeDark = max(stripeDark, exp(-d * d));
      }
      MeshVertex[] ring = new MeshVertex[FISH_RING + 1];
      for (int k = 0; k <= FISH_RING; k++) {
        float a = TWO_PI * k / FISH_RING;
        float v = sin(a), across = cos(a);
        float radiusY = (v < 0) ? up : down;
        float countershade = constrain((v - sp.COUNTERSHADE_FROM) / (sp.COUNTERSHADE_TO - sp.COUNTERSHADE_FROM), 0, 1);
        countershade = countershade * countershade * (3 - 2 * countershade);
        int c = lerpColor(lerpColor(look.body, look.belly, countershade), 0xFF000000, sp.STRIPE_DARKEN_3D * stripeDark);
        // Markings run around both flanks, so they survive turns and rolls.
        if (look == reef.orcaLook) {
          if (sq((u-.24)/.096) + sq((v+.32)/.34) < 1) c = 0xFFF5FBFF;
          if (sq((u-.64)/.11) + sq((v+.82)/.29) < 1) c = 0xFF8794A1;
        } else if (look == reef.dolphinLook && (u < .14 || u > .82 || (u < .32 && abs(v) < .22))) {
          c = 0xFF182532;
        } else if (look == reef.copperLook && u > .33 && abs(v) < .10) {
          c = 0xFFFFE3A6;
        }
        ring[k] = new MeshVertex(x, v * radiusY, across * halfWidth, -slope, v / max(radiusY, 0.5), across / max(halfWidth, 0.5), c);
      }
      if (previous != null) b.band(previous, ring);
      previous = ring;
    }

    // Tail: upright, rooted inside the body.
    float rootX = size * (sp.TAIL_ROOT_U - 0.5);
    float rootUp = sp.fishTop(look, size, sp.TAIL_ROOT_U) * sp.TAIL_ROOT_THICKNESS;
    float rootDown = sp.fishBottom(look, size, sp.TAIL_ROOT_U) * sp.TAIL_ROOT_THICKNESS;
    float tipX = size * (0.5 + look.tailLength), spread = size * look.tailSpread;
    MeshVertex rootTop = new MeshVertex(rootX, -rootUp, 0, 0, 0, 1, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
    MeshVertex rootBottom = new MeshVertex(rootX, rootDown, 0, 0, 0, 1, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
    MeshVertex notch = new MeshVertex(size * (0.5 + look.tailLength * sp.TAIL_NOTCH), 0, 0, 0, 0, 1, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
    MeshVertex upperTip = new MeshVertex(tipX, -spread, 0, 0, 0, 1, lerpColor(look.fin, 0xFFFFFFFF, 0.1)).moves(FISH_PART_FIN, 0, 0, 0);
    MeshVertex lowerTip = new MeshVertex(tipX, spread, 0, 0, 0, 1, lerpColor(look.fin, 0xFFFFFFFF, 0.1)).moves(FISH_PART_FIN, 0, 0, 0);
    if (flukes) {
      // Cetaceans carry their flukes horizontally across the body.
      for (MeshVertex corner : new MeshVertex[] {rootTop, rootBottom, upperTip, lowerTip, notch}) {
        corner.z = corner.y;
        corner.y = 0;
        corner.ny = -1;
        corner.nz = 0;
      }
    }
    b.triangle(rootTop, upperTip, notch);
    b.triangle(rootTop, notch, rootBottom);
    b.triangle(rootBottom, notch, lowerTip);

    // Back fin: base along the back, sunk inside, swept tip.
    float tipU = lerp(sp.BACK_FIN_START, sp.BACK_FIN_END, sp.BACK_FIN_TIP);
    MeshVertex finTip = new MeshVertex(size * (tipU - 0.5), -sp.fishTop(look, size, tipU) - size * look.bellyDepth * look.finHeight, 0, 0, 0, 1,
                                       lerpColor(look.fin, 0xFFFFFFFF, 0.1)).moves(FISH_PART_FIN, 0, 0, 0);
    MeshVertex[] base = new MeshVertex[sp.BACK_FIN_BASE_POINTS];
    for (int i = 0; i < base.length; i++) {
      float u = lerp(sp.BACK_FIN_START, sp.BACK_FIN_END, i / (float) (base.length - 1));
      base[i] = new MeshVertex(size * (u - 0.5), -sp.fishTop(look, size, u) * (1.0 - sp.FIN_ROOT_SINK), 0, 0, 0, 1, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
    }
    b.fan(finTip, base, false);

    // Side fins, one each side, swept back and out.
    float sideX = size * (sp.SIDE_FIN_U - 0.5);
    float sideY = sp.fishBottom(look, size, sp.SIDE_FIN_U) * 0.15;
    float sideHalfWidth = (sp.fishTop(look, size, sp.SIDE_FIN_U) + sp.fishBottom(look, size, sp.SIDE_FIN_U)) * 0.5 * look.bodyWidth;
    float length = size * sp.SIDE_FIN_LENGTH, width = size * sp.SIDE_FIN_WIDTH;
    for (int side = -1; side <= 1; side += 2) {
      float baseZ = side * sideHalfWidth * 0.8;
      MeshVertex root = new MeshVertex(sideX, sideY, baseZ, 0, 1, 0, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
      MeshVertex m1 = new MeshVertex(sideX + length * 0.5, sideY + width, baseZ + side * length * 0.25, 0, 1, 0, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
      MeshVertex tip = new MeshVertex(sideX + length, sideY + length * 0.3, baseZ + side * length * 0.5, 0, 1, 0, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
      MeshVertex m2 = new MeshVertex(sideX + length * 0.6, sideY - width * 0.4, baseZ + side * length * 0.3, 0, 1, 0, look.fin).moves(FISH_PART_FIN, 0, 0, 0);
      b.quad(root, m1, tip, m2);
    }

    // Eyes: a white disc and a dark pupil on each side.
    float eyeU = 0.1;
    float eyeX = size * (eyeU - 0.5), eyeY = -size * look.bellyDepth * 0.15;
    float eyeHalfWidth = (sp.fishTop(look, size, eyeU) + sp.fishBottom(look, size, eyeU)) * 0.5 * look.bodyWidth;
    for (int side = -1; side <= 1; side += 2) {
      float z = side * (eyeHalfWidth + size * 0.004);
      eyeDisc(b, eyeX, eyeY, z, size * 0.035, side, 0xFFFFFFFF);
      eyeDisc(b, eyeX - size * 0.008, eyeY, z + side * size * 0.003, size * 0.018, side, 0xFF0A0A0A);
    }
    return b.finish();
  }

  void eyeDisc(MeshBuilder b, float x, float y, float z, float radius, int side, int colour) {
    final int points = 10;
    MeshVertex[] edge = new MeshVertex[points];
    for (int k = 0; k < points; k++) {
      float a = TWO_PI * k / points;
      edge[k] = new MeshVertex(x + radius * cos(a), y + radius * sin(a), z, 0, 0, side, colour).moves(FISH_PART_EYE, 0, 0, 0);
    }
    b.fan(new MeshVertex(x, y, z, 0, 0, side, colour).moves(FISH_PART_EYE, 0, 0, 0), edge, true);
  }
}
