// GhostBandCharacter - characters made of bones, drawn with skinning on the GPU.
//
// A character is a mesh plus a skeleton. Every vertex follows at most two
// bones (with two weights that add up to 1). Per frame the CPU only works out
// where each bone is (a few dozen numbers) and sends them as uniforms; the
// vertex shader (data/ghostband/shaders/ghost.vert) moves every vertex. All
// characters share ONE mesh and ONE draw call.
//
// Format (agreed with ghost-hands-blender, 2026-12-16):
//   <name>.json   { format: "ghostband-character", version: 1, units: "m",
//                   bones:   [{ name, parent (index or -1), head: [x,y,z], ... }]   parents first
//                   sockets: { <name>: { bone, position: [x,y,z], contact_radius } }
//                   limbs:   [{ name, bones: [root, joint, riders...], tip_socket,
//                               targets: [part names, preferred first], home, bend: [x,y,z],
//                               root_travel }]
//                   meshes:  [{ file, blend: "translucent" | "emissive" }]
//                   offset:  [x,y,z] optional, moves the whole character on the stage }
//   <mesh>.obj    v x y z r g b / vn nx ny nz / vb b0 b1 w0 w1 / va opacity / f a//a b//b c//c
// All positions are the rest pose in stage coordinates (metres, +Y up, audience +Z).
// Bones at rest are NOT rotated (their axes are the stage axes), so a bone's
// pose is a turn about its head plus where its head is now.
//
// A limb is a two-bone chain the scene aims with IK: bones[0] is the root
// (an elbow: ghosts have no upper arm, so it floats), bones[1] the joint (a
// wrist), the tip socket the end (a stick tip). Any other bone rides rigidly
// on its parent. Nothing here knows about hands or drums: a different
// character is a different file.

final int GHOST_MOST_BONES = 24;            // must match MOST_BONES in ghost.vert
final int GHOST_ROWS_PER_BONE = 12;         // a 3x4 matrix: three rows of (turn, move)
final float GHOST_DEFAULT_CONTACT_RADIUS = .01;
final float GHOST_DEFAULT_ROOT_TRAVEL = .25;

class GhostBone {
  String name;
  int parent = -1;                  // index in the cast, -1 = none
  float headX, headY, headZ;        // rest pose, stage metres
  int limb = -1;                    // the limb this bone belongs to (for its glow), -1 = none
  float glowShare = 0;              // how much of the limb's hit glow it shows
  boolean posedByLimb;              // limb roots and joints are aimed; the rest ride on their parent
}

// A two-bone chain: root -> joint -> tip. Solved analytically: with two bone
// lengths and a target there is exactly one bend in a chosen plane.
class GhostLimb {
  String name;
  int root, joint;                  // bone indices in the cast
  float restRootX, restRootY, restRootZ, restJointX, restJointY, restJointZ, restTipX, restTipY, restTipZ;
  float upperLength, lowerLength;
  float bendX = 0, bendY = 1, bendZ = 0;   // which way the joint bulges (a wrist rides above the line)
  float contactRadius = GHOST_DEFAULT_CONTACT_RADIUS;
  float rootTravel = GHOST_DEFAULT_ROOT_TRAVEL;
  String[] targets = new String[0]; // parts it can play, preferred first
  String home = "";
  final float[] restUpperFrame = new float[9], restLowerFrame = new float[9];

  // Aimed every frame by the performer (stage metres).
  float rootX, rootY, rootZ, tipX, tipY, tipZ;
  // Solved: where the joint ended up.
  float jointX, jointY, jointZ;
  float glow;                       // 0..1 hit flash, shown on the bones that ride on the joint
  float lastPoleX = 0, lastPoleY = 1, lastPoleZ = 0;

  // Called once the rest positions are known.
  void prepare() {
    upperLength = dist(restRootX, restRootY, restRootZ, restJointX, restJointY, restJointZ);
    lowerLength = dist(restJointX, restJointY, restJointZ, restTipX, restTipY, restTipZ);
    float ux = restJointX - restRootX, uy = restJointY - restRootY, uz = restJointZ - restRootZ;
    float lx = restTipX - restJointX, ly = restTipY - restJointY, lz = restTipZ - restJointZ;
    // The plane the rest pose bends in. Straight rest pose: use the bend direction instead.
    float nx = uy * lz - uz * ly, ny = uz * lx - ux * lz, nz = ux * ly - uy * lx;
    if (sqrt(nx * nx + ny * ny + nz * nz) < 1e-6) {
      nx = bendY * uz - bendZ * uy; ny = bendZ * ux - bendX * uz; nz = bendX * uy - bendY * ux;
    }
    frame(restUpperFrame, ux, uy, uz, nx, ny, nz);
    frame(restLowerFrame, lx, ly, lz, nx, ny, nz);
    rootX = restRootX; rootY = restRootY; rootZ = restRootZ;
    tipX = restTipX; tipY = restTipY; tipZ = restTipZ;
    lastPoleX = bendX; lastPoleY = bendY; lastPoleZ = bendZ;
  }

  // The bend direction the rest pose itself shows (when the file gives none):
  // from the root-to-tip line toward the joint.
  void bendFromRest() {
    float dx = restTipX - restRootX, dy = restTipY - restRootY, dz = restTipZ - restRootZ;
    float length = max(1e-6, sqrt(dx * dx + dy * dy + dz * dz));
    dx /= length; dy /= length; dz /= length;
    float jx = restJointX - restRootX, jy = restJointY - restRootY, jz = restJointZ - restRootZ;
    float along = jx * dx + jy * dy + jz * dz;
    float px = jx - along * dx, py = jy - along * dy, pz = jz - along * dz;
    float side = sqrt(px * px + py * py + pz * pz);
    if (side > 1e-4) { bendX = px / side; bendY = py / side; bendZ = pz / side; }
  }

  float reach() { return upperLength + lowerLength; }

  // Two-bone IK. Law of cosines: the triangle root-joint-tip has sides
  // upper, lower and the root-to-tip distance, so the angle at the root is known.
  // The joint goes to the "bend" side of the root-to-tip line.
  void solve(float[] rows) {
    float dx = tipX - rootX, dy = tipY - rootY, dz = tipZ - rootZ;
    float distance = sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < 1e-5) { dx = restTipX - restRootX; dy = restTipY - restRootY; dz = restTipZ - restRootZ; distance = max(1e-5, sqrt(dx * dx + dy * dy + dz * dz)); }
    dx /= distance; dy /= distance; dz /= distance;
    final float NEARLY = .999;
    float shortest = abs(upperLength - lowerLength) + 1e-4;
    float reachable = constrain(distance, shortest, reach() * NEARLY);
    // The bend direction, minus its part along the reach line.
    float along = bendX * dx + bendY * dy + bendZ * dz;
    float px = bendX - along * dx, py = bendY - along * dy, pz = bendZ - along * dz;
    float side = sqrt(px * px + py * py + pz * pz);
    if (side < 1e-4) { px = lastPoleX; py = lastPoleY; pz = lastPoleZ; }   // pointing straight along the bend: keep the last plane
    else { px /= side; py /= side; pz /= side; lastPoleX = px; lastPoleY = py; lastPoleZ = pz; }
    float cosRoot = constrain((upperLength * upperLength + reachable * reachable - lowerLength * lowerLength) / (2 * upperLength * reachable), -1, 1);
    float sinRoot = sqrt(1 - cosRoot * cosRoot);
    jointX = rootX + (dx * cosRoot + px * sinRoot) * upperLength;
    jointY = rootY + (dy * cosRoot + py * sinRoot) * upperLength;
    jointZ = rootZ + (dz * cosRoot + pz * sinRoot) * upperLength;
    float endX = rootX + dx * reachable, endY = rootY + dy * reachable, endZ = rootZ + dz * reachable;
    // Plane normal of the posed chain (same sense as the rest frame's upper x lower).
    float nx = py * dz - pz * dy, ny = pz * dx - px * dz, nz = px * dy - py * dx;
    writeTurn(rows, root, restUpperFrame, jointX - rootX, jointY - rootY, jointZ - rootZ, nx, ny, nz, restRootX, restRootY, restRootZ, rootX, rootY, rootZ);
    writeTurn(rows, joint, restLowerFrame, endX - jointX, endY - jointY, endZ - jointZ, nx, ny, nz, restJointX, restJointY, restJointZ, jointX, jointY, jointZ);
  }

  // An orthonormal frame (three columns): the bone direction, the bend-plane normal, and their cross product.
  void frame(float[] into, float ux, float uy, float uz, float nx, float ny, float nz) {
    float ul = max(1e-9, sqrt(ux * ux + uy * uy + uz * uz));
    ux /= ul; uy /= ul; uz /= ul;
    float along = nx * ux + ny * uy + nz * uz;   // make the normal exactly square to the bone
    nx -= along * ux; ny -= along * uy; nz -= along * uz;
    float nl = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz));
    nx /= nl; ny /= nl; nz /= nl;
    into[0] = ux; into[1] = uy; into[2] = uz;
    into[3] = nx; into[4] = ny; into[5] = nz;
    into[6] = uy * nz - uz * ny; into[7] = uz * nx - ux * nz; into[8] = ux * ny - uy * nx;
  }

  final float[] posedFrame = new float[9];
  // Bone matrix = the turn that carries the rest frame onto the posed frame
  // (posed * rest transposed), about the rest head, then moved to the head now.
  void writeTurn(float[] rows, int bone, float[] restFrame, float ux, float uy, float uz, float nx, float ny, float nz,
                 float restX, float restY, float restZ, float nowX, float nowY, float nowZ) {
    frame(posedFrame, ux, uy, uz, nx, ny, nz);
    int at = bone * GHOST_ROWS_PER_BONE;
    for (int i = 0; i < 3; i++) {
      float r0 = 0, r1 = 0, r2 = 0;
      for (int column = 0; column < 3; column++) {
        float posed = posedFrame[column * 3 + i];
        r0 += posed * restFrame[column * 3];
        r1 += posed * restFrame[column * 3 + 1];
        r2 += posed * restFrame[column * 3 + 2];
      }
      float now = i == 0 ? nowX : i == 1 ? nowY : nowZ;
      rows[at + i * 4] = r0; rows[at + i * 4 + 1] = r1; rows[at + i * 4 + 2] = r2;
      rows[at + i * 4 + 3] = now - (r0 * restX + r1 * restY + r2 * restZ);
    }
  }

  boolean plays(String part) {
    if (targets.length == 0) return true;
    for (String target : targets) if (target.equals(part)) return true;
    return false;
  }
  // 0 for the first (preferred) target, 1 for the next, ...
  int preferenceOf(String part) {
    for (int i = 0; i < targets.length; i++) if (targets[i].equals(part)) return i;
    return targets.length;
  }
}

// Collects skinned triangles, then turns them into one PShape.
class GhostSkinMeshBuilder {
  final FloatList positions = new FloatList(), normals = new FloatList(), colours = new FloatList();
  final FloatList skins = new FloatList();   // bone 0, bone 1, weight 0, weight 1
  final FloatList ghosts = new FloatList();  // opacity, self-lit
  // Paint state for the placeholder solids.
  int boneA, boneB;
  float weightB = 0, opacity = 1, selfLit = 0;
  float red = .6, green = .7, blue = .8;
  // Tube style: along the tube (t = 0..1) weight moves to boneB from blendFrom, opacity rises over fadeLength.
  float blendFrom = 2, blendMost = 0, fadeLength = 0;

  int vertexCount() { return positions.size() / 3; }

  void corner(float x, float y, float z, float nx, float ny, float nz, int b0, int b1, float w1, float alpha) {
    positions.append(x); positions.append(y); positions.append(z);
    normals.append(nx); normals.append(ny); normals.append(nz);
    colours.append(red); colours.append(green); colours.append(blue);
    skins.append(b0); skins.append(b1); skins.append(1 - w1); skins.append(w1);
    ghosts.append(alpha); ghosts.append(selfLit);
  }
  void corner(float x, float y, float z, float nx, float ny, float nz) { corner(x, y, z, nx, ny, nz, boneA, boneB, weightB, opacity); }

  PShape build(PGraphics pg) {
    PShape mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    int count = vertexCount();
    for (int i = 0; i < count; i++) {
      int three = i * 3, four = i * 4, two = i * 2;
      mesh.fill(colours.get(three) * 255, colours.get(three + 1) * 255, colours.get(three + 2) * 255);
      mesh.attrib("skin", skins.get(four), skins.get(four + 1), skins.get(four + 2), skins.get(four + 3));
      mesh.attrib("ghost", ghosts.get(two), ghosts.get(two + 1));
      mesh.normal(normals.get(three), normals.get(three + 1), normals.get(three + 2));
      mesh.vertex(positions.get(three), positions.get(three + 1), positions.get(three + 2));
    }
    mesh.endShape();
    return mesh;
  }

  // A tube from a to b (radius changing along it), split into rings so it can bend.
  void tube(float ax, float ay, float az, float bx, float by, float bz, float radiusA, float radiusB, int sides, int segments) {
    float dx = bx - ax, dy = by - ay, dz = bz - az;
    float length = max(1e-6, sqrt(dx * dx + dy * dy + dz * dz));
    dx /= length; dy /= length; dz /= length;
    float[] b = new GhostMeshBuilder().basis(dx, dy, dz);
    for (int segment = 0; segment < segments; segment++) {
      float t0 = (float) segment / segments, t1 = (float) (segment + 1) / segments;
      for (int i = 0; i < sides; i++) {
        float a0 = TWO_PI * i / sides, a1 = TWO_PI * (i + 1) / sides;
        ring(ax, ay, az, dx, dy, dz, length, b, t0, a0, radiusA, radiusB);
        ring(ax, ay, az, dx, dy, dz, length, b, t1, a0, radiusA, radiusB);
        ring(ax, ay, az, dx, dy, dz, length, b, t1, a1, radiusA, radiusB);
        ring(ax, ay, az, dx, dy, dz, length, b, t0, a0, radiusA, radiusB);
        ring(ax, ay, az, dx, dy, dz, length, b, t1, a1, radiusA, radiusB);
        ring(ax, ay, az, dx, dy, dz, length, b, t0, a1, radiusA, radiusB);
      }
    }
  }
  void ring(float ax, float ay, float az, float dx, float dy, float dz, float length, float[] b, float t, float angle, float radiusA, float radiusB) {
    float c = cos(angle), s = sin(angle);
    float nx = b[0] * c + b[3] * s, ny = b[1] * c + b[4] * s, nz = b[2] * c + b[5] * s;
    float radius = lerp(radiusA, radiusB, t);
    float w1 = blendMost * constrain((t - blendFrom) / max(1e-6, 1 - blendFrom), 0, 1);
    float alpha = fadeLength > 0 ? opacity * constrain(t / fadeLength, 0, 1) : opacity;
    corner(ax + dx * length * t + nx * radius, ay + dy * length * t + ny * radius, az + dz * length * t + nz * radius, nx, ny, nz, boneA, boneB, w1, alpha);
  }

  // A ball stretched along one axis (a fist around the stick, a bead).
  void ball(float cx, float cy, float cz, float radius, float stretch, float ax, float ay, float az, int bands, int sides) {
    float[] b = new GhostMeshBuilder().basis(ax, ay, az);
    for (int band = 0; band < bands; band++) {
      float t0 = PI * band / bands, t1 = PI * (band + 1) / bands;
      for (int i = 0; i < sides; i++) {
        float a0 = TWO_PI * i / sides, a1 = TWO_PI * (i + 1) / sides;
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a0);
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a0);
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a1);
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a0);
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t1, a1);
        ballCorner(cx, cy, cz, radius, stretch, ax, ay, az, b, t0, a1);
      }
    }
  }
  void ballCorner(float cx, float cy, float cz, float radius, float stretch, float ax, float ay, float az, float[] b, float polar, float around) {
    float along = cos(polar), out = sin(polar), c = cos(around), s = sin(around);
    float nx = ax * along + (b[0] * c + b[3] * s) * out;
    float ny = ay * along + (b[1] * c + b[4] * s) * out;
    float nz = az * along + (b[2] * c + b[5] * s) * out;
    float x = cx + ax * along * radius * stretch + (b[0] * c + b[3] * s) * out * radius;
    float y = cy + ay * along * radius * stretch + (b[1] * c + b[4] * s) * out * radius;
    float z = cz + az * along * radius * stretch + (b[2] * c + b[5] * s) * out * radius;
    corner(x, y, z, nx, ny, nz);
  }

  // Skinned OBJ: v (with colour), vn, vb, va, f. Bone numbers are shifted by firstBone
  // (the character's place in the cast). Returns false if the file is missing or broken.
  boolean appendObj(String path, int firstBone, int boneCount, float selfLitValue, float offsetX, float offsetY, float offsetZ) {
    String[] rows = createInput(path) == null ? null : loadStrings(path);
    if (rows == null) { println("[GhostBand] character mesh missing: " + path); return false; }
    FloatList points = new FloatList(), pointColours = new FloatList(), pointNormals = new FloatList();
    FloatList pointSkins = new FloatList(), pointOpacity = new FloatList();
    int before = vertexCount();
    selfLit = selfLitValue;
    for (String row : rows) {
      String[] f = splitTokens(row);
      if (f.length == 0) continue;
      if (f[0].equals("v") && f.length >= 4) {
        points.append(float(f[1]) + offsetX); points.append(float(f[2]) + offsetY); points.append(float(f[3]) + offsetZ);
        boolean coloured = f.length >= 7;
        pointColours.append(coloured ? float(f[4]) : .6); pointColours.append(coloured ? float(f[5]) : .7); pointColours.append(coloured ? float(f[6]) : .8);
      } else if (f[0].equals("vn") && f.length >= 4) {
        pointNormals.append(float(f[1])); pointNormals.append(float(f[2])); pointNormals.append(float(f[3]));
      } else if (f[0].equals("vb") && f.length >= 5) {
        int b0 = int(f[1]), b1 = int(f[2]);
        float w0 = float(f[3]), w1 = float(f[4]);
        if (b0 < 0 || b1 < 0 || b0 >= boneCount || b1 >= boneCount || Float.isNaN(w0) || Float.isNaN(w1)) {
          println("[GhostBand] bad bone line in " + path + ": " + row);
          return rollBack(before);
        }
        float total = w0 + w1;
        if (total <= 0) { w0 = 1; w1 = 0; total = 1; }
        pointSkins.append(b0 + firstBone); pointSkins.append(b1 + firstBone); pointSkins.append(w0 / total); pointSkins.append(w1 / total);
      } else if (f[0].equals("va") && f.length >= 2) {
        pointOpacity.append(constrain(float(f[1]), 0, 1));
      } else if (f[0].equals("f")) {
        int corners = f.length - 1;
        if (corners < 3) continue;
        int pointCount = points.size() / 3;
        int first = objCorner(f[1], pointCount), previous = objCorner(f[2], pointCount);
        for (int i = 3; i <= corners; i++) {   // fan: triangles and convex polygons
          int next = objCorner(f[i], pointCount);
          if (first < 0 || previous < 0 || next < 0) { println("[GhostBand] bad face in " + path); return rollBack(before); }
          if (!skinnedCorner(first, points, pointColours, pointNormals, pointSkins, pointOpacity)
            || !skinnedCorner(previous, points, pointColours, pointNormals, pointSkins, pointOpacity)
            || !skinnedCorner(next, points, pointColours, pointNormals, pointSkins, pointOpacity)) {
            println("[GhostBand] " + path + " needs one vn and one vb per v");
            return rollBack(before);
          }
          previous = next;
        }
      }
    }
    selfLit = 0;
    return vertexCount() > before;
  }

  boolean skinnedCorner(int v, FloatList points, FloatList pointColours, FloatList pointNormals, FloatList pointSkins, FloatList pointOpacity) {
    if (v * 3 + 2 >= pointNormals.size() || v * 4 + 3 >= pointSkins.size()) return false;
    red = pointColours.get(v * 3); green = pointColours.get(v * 3 + 1); blue = pointColours.get(v * 3 + 2);
    float alpha = v < pointOpacity.size() ? pointOpacity.get(v) : 1;
    corner(points.get(v * 3), points.get(v * 3 + 1), points.get(v * 3 + 2),
           pointNormals.get(v * 3), pointNormals.get(v * 3 + 1), pointNormals.get(v * 3 + 2),
           (int) pointSkins.get(v * 4), (int) pointSkins.get(v * 4 + 1), pointSkins.get(v * 4 + 3), alpha);
    return true;
  }

  // "12//12" or "12/5/12" or "12": the point number (OBJ counts from 1, negative = from the end).
  int objCorner(String field, int countSoFar) {
    int number = int(split(field, '/')[0]);
    int index = number < 0 ? countSoFar + number : number - 1;
    return index >= 0 && index < countSoFar ? index : -1;
  }

  // Drops what a broken file added, so a half-read character never shows.
  boolean rollBack(int vertices) {
    selfLit = 0;
    while (vertexCount() > vertices) {
      positions.remove(positions.size() - 1); positions.remove(positions.size() - 1); positions.remove(positions.size() - 1);
      normals.remove(normals.size() - 1); normals.remove(normals.size() - 1); normals.remove(normals.size() - 1);
      colours.remove(colours.size() - 1); colours.remove(colours.size() - 1); colours.remove(colours.size() - 1);
      for (int i = 0; i < 4; i++) skins.remove(skins.size() - 1);
      ghosts.remove(ghosts.size() - 1); ghosts.remove(ghosts.size() - 1);
    }
    return false;
  }
}

// Every character on the stage: one skeleton list, one mesh, one draw call.
class GhostCast {
  final ArrayList<GhostBone> boneList = new ArrayList<GhostBone>();
  final ArrayList<GhostLimb> limbList = new ArrayList<GhostLimb>();
  GhostBone[] bones = new GhostBone[0];
  GhostLimb[] limbs = new GhostLimb[0];
  final float[] boneRows = new float[GHOST_MOST_BONES * GHOST_ROWS_PER_BONE];
  final float[] boneGlow = new float[GHOST_MOST_BONES];
  final GhostSkinMeshBuilder mesh = new GhostSkinMeshBuilder();
  PShape shape;
  int triangles;
  String source = "none";
  final String[] laneParts = GHOST_LANE_DEFAULT_PARTS.clone();   // lane -> part, a character file may override
  float driftX, driftY, driftZ;   // the whole cast floats a little (bones that no limb aims)

  boolean isEmpty() { return limbs.length == 0 || shape == null; }

  // Loads one character file. On any problem nothing of it is kept.
  boolean load(String jsonPath) {
    if (createInput(jsonPath) == null) return false;
    JSONObject rig;
    try { rig = loadJSONObject(jsonPath); }
    catch (RuntimeException broken) { println("[GhostBand] character unreadable: " + jsonPath + " " + broken.getMessage()); return false; }
    String folder = jsonPath.substring(0, jsonPath.lastIndexOf('/') + 1);
    int firstBone = boneList.size(), firstLimb = limbList.size(), firstVertex = mesh.vertexCount();
    try {
      float[] offset = triple(rig, "offset");
      float ox = offset != null ? offset[0] : 0, oy = offset != null ? offset[1] : 0, oz = offset != null ? offset[2] : 0;
      JSONArray boneArray = rig.getJSONArray("bones");
      if (boneArray == null || firstBone + boneArray.size() > GHOST_MOST_BONES) throw new RuntimeException("no bones, or more than " + GHOST_MOST_BONES + " in the cast");
      for (int i = 0; i < boneArray.size(); i++) {
        JSONObject entry = boneArray.getJSONObject(i);
        GhostBone bone = new GhostBone();
        bone.name = entry.getString("name", "bone" + i);
        int parent = entry.getInt("parent", -1);
        if (parent >= i) throw new RuntimeException("bone " + bone.name + " listed before its parent");
        bone.parent = parent < 0 ? -1 : parent + firstBone;
        float[] head = triple(entry, "head");
        if (head == null) throw new RuntimeException("bone " + bone.name + " has no head");
        bone.headX = head[0] + ox; bone.headY = head[1] + oy; bone.headZ = head[2] + oz;
        boneList.add(bone);
      }
      JSONObject sockets = rig.getJSONObject("sockets");
      JSONArray limbArray = rig.getJSONArray("limbs");
      if (sockets == null || limbArray == null) throw new RuntimeException("no sockets or limbs");
      for (int i = 0; i < limbArray.size(); i++) {
        JSONObject entry = limbArray.getJSONObject(i);
        JSONArray chain = entry.getJSONArray("bones");
        JSONObject tip = sockets.getJSONObject(entry.getString("tip_socket", ""));
        if (chain == null || chain.size() < 2 || tip == null) throw new RuntimeException("limb " + i + " needs two bones and a tip socket");
        GhostLimb limb = new GhostLimb();
        limb.name = entry.getString("name", "limb" + i);
        limb.root = boneIndex(chain.getInt(0), firstBone);
        limb.joint = boneIndex(chain.getInt(1), firstBone);
        float[] tipAt = triple(tip, "position");
        if (tipAt == null) throw new RuntimeException("tip socket of " + limb.name + " has no position");
        limb.contactRadius = tip.getFloat("contact_radius", GHOST_DEFAULT_CONTACT_RADIUS);
        GhostBone root = boneList.get(limb.root), joint = boneList.get(limb.joint);
        limb.restRootX = root.headX; limb.restRootY = root.headY; limb.restRootZ = root.headZ;
        limb.restJointX = joint.headX; limb.restJointY = joint.headY; limb.restJointZ = joint.headZ;
        limb.restTipX = tipAt[0] + ox; limb.restTipY = tipAt[1] + oy; limb.restTipZ = tipAt[2] + oz;
        float[] bend = triple(entry, "bend");
        if (bend != null) setBend(limb, bend[0], bend[1], bend[2]);
        else limb.bendFromRest();
        limb.rootTravel = entry.getFloat("root_travel", GHOST_DEFAULT_ROOT_TRAVEL);
        JSONArray targets = entry.getJSONArray("targets");
        limb.targets = targets != null ? targets.getStringArray() : new String[0];
        limb.home = entry.getString("home", limb.targets.length > 0 ? limb.targets[0] : "");
        limbList.add(limb);
      }
      JSONObject performer = rig.hasKey("performer") ? rig.getJSONObject("performer") : null;
      JSONObject lanes = performer != null && performer.hasKey("lanes") ? performer.getJSONObject("lanes") : null;
      for (int lane = 0; lanes != null && lane < GHOST_LANE_COUNT; lane++)
        if (lanes.hasKey(GHOST_LANE_NAMES[lane])) laneParts[lane] = lanes.getString(GHOST_LANE_NAMES[lane]);
      JSONArray meshes = rig.getJSONArray("meshes");
      if (meshes == null || meshes.size() == 0) throw new RuntimeException("no meshes");
      for (int i = 0; i < meshes.size(); i++) {
        JSONObject entry = meshes.getJSONObject(i);
        float selfLit = entry.getString("blend", "translucent").equals("emissive") ? 1 : 0;
        if (!mesh.appendObj(folder + entry.getString("file", ""), firstBone, boneArray.size(), selfLit, ox, oy, oz))
          throw new RuntimeException("mesh " + entry.getString("file", "?") + " missing or broken");
      }
    } catch (RuntimeException broken) {
      println("[GhostBand] character skipped (" + jsonPath + "): " + broken.getMessage());
      while (boneList.size() > firstBone) boneList.remove(boneList.size() - 1);
      while (limbList.size() > firstLimb) limbList.remove(limbList.size() - 1);
      mesh.rollBack(firstVertex);
      return false;
    }
    source = "Blender characters";
    return true;
  }

  int boneIndex(int local, int firstBone) {
    int index = local + firstBone;
    if (local < 0 || index >= boneList.size()) throw new RuntimeException("bone " + local + " does not exist");
    return index;
  }
  float[] triple(JSONObject entry, String key) {
    JSONArray values = entry != null && entry.hasKey(key) && !entry.isNull(key) ? entry.getJSONArray(key) : null;
    return values != null && values.size() == 3 ? values.getFloatArray() : null;
  }
  void setBend(GhostLimb limb, float x, float y, float z) {
    float length = max(1e-6, sqrt(x * x + y * y + z * z));
    limb.bendX = x / length; limb.bendY = y / length; limb.bendZ = z / length;
  }

  // Turns the lists into arrays, works out which bones show which limb's glow,
  // and uploads the mesh. Call once after loading (or building placeholders).
  void finish(PGraphics pg) {
    bones = boneList.toArray(new GhostBone[0]);
    limbs = limbList.toArray(new GhostLimb[0]);
    final float FOREARM_GLOW_SHARE = .35;
    for (int i = 0; i < limbs.length; i++) {
      limbs[i].prepare();
      bones[limbs[i].root].limb = i; bones[limbs[i].root].glowShare = FOREARM_GLOW_SHARE; bones[limbs[i].root].posedByLimb = true;
      bones[limbs[i].joint].limb = i; bones[limbs[i].joint].glowShare = 1; bones[limbs[i].joint].posedByLimb = true;
    }
    for (GhostBone bone : bones) {   // riders (stick, fingers) glow with the bone they ride on
      if (bone.limb < 0 && bone.parent >= 0 && bones[bone.parent].limb >= 0) { bone.limb = bones[bone.parent].limb; bone.glowShare = bones[bone.parent].glowShare; }
    }
    for (int i = 0; i < GHOST_MOST_BONES; i++) setIdentity(i);
    triangles = mesh.vertexCount() / 3;
    shape = limbs.length > 0 && triangles > 0 ? mesh.build(pg) : null;
    println("[GhostBand] cast: " + limbs.length + " limbs, " + bones.length + " bones, " + triangles + " triangles (" + source + ")");
  }

  void setIdentity(int bone) {
    int at = bone * GHOST_ROWS_PER_BONE;
    for (int i = 0; i < GHOST_ROWS_PER_BONE; i++) boneRows[at + i] = 0;
    boneRows[at] = 1; boneRows[at + 5] = 1; boneRows[at + 10] = 1;
  }

  // After the performer aimed every limb: solve them, then let every other bone ride on its parent.
  void pose() {
    for (GhostLimb limb : limbs) limb.solve(boneRows);
    for (int i = 0; i < bones.length; i++) {
      GhostBone bone = bones[i];
      int at = i * GHOST_ROWS_PER_BONE;
      if (!bone.posedByLimb) {
        if (bone.parent >= 0) System.arraycopy(boneRows, bone.parent * GHOST_ROWS_PER_BONE, boneRows, at, GHOST_ROWS_PER_BONE);
        else { setIdentity(i); boneRows[at + 3] = driftX; boneRows[at + 7] = driftY; boneRows[at + 11] = driftZ; }
      }
      boneGlow[i] = bone.limb >= 0 ? limbs[bone.limb].glow * bone.glowShare : 0;
    }
  }

  // ── Placeholder: two ghost forearms with glowing sticks, built in code ──
  // Same bones, sockets and limbs as the Blender file, so the performer code
  // cannot tell the difference. homes: per hand the strike point it rests over.
  void buildPlaceholderHands(String[] names, float[][] homes, String[][] targets) {
    final float FOREARM = .27, WRIST_TO_TIP = .38, GRIP = .07, STICK_BEHIND_GRIP = .09;
    final float HOVER = .12, ELBOW_BACK = .42, ELBOW_UP = .22, ELBOW_OUT = .12;
    final int SIDES = 10, SEGMENTS = 8;
    for (int hand = 0; hand < names.length; hand++) {
      float[] home = homes[hand];
      float outward = hand == 0 ? 1 : -1;   // drummer's left is the audience's right (+X)
      float tipX = home[0], tipY = home[1] + HOVER, tipZ = home[2];
      float elbowX = home[0] + outward * ELBOW_OUT, elbowY = home[1] + ELBOW_UP, elbowZ = home[2] - ELBOW_BACK;
      GhostLimb limb = new GhostLimb();
      limb.name = names[hand];
      limb.targets = targets[hand];
      limb.home = targets[hand][0];
      limb.restRootX = elbowX; limb.restRootY = elbowY; limb.restRootZ = elbowZ;
      limb.restTipX = tipX; limb.restTipY = tipY; limb.restTipZ = tipZ;
      limb.upperLength = FOREARM; limb.lowerLength = WRIST_TO_TIP;
      limb.rootX = elbowX; limb.rootY = elbowY; limb.rootZ = elbowZ;
      limb.tipX = tipX; limb.tipY = tipY; limb.tipZ = tipZ;
      // Where the wrist sits at rest: solve the IK once on a scratch matrix.
      limb.root = 0; limb.joint = 1;
      limb.solve(new float[2 * GHOST_ROWS_PER_BONE]);
      float wristX = limb.jointX, wristY = limb.jointY, wristZ = limb.jointZ;
      float sx = tipX - wristX, sy = tipY - wristY, sz = tipZ - wristZ;
      float sl = sqrt(sx * sx + sy * sy + sz * sz);
      sx /= sl; sy /= sl; sz /= sl;
      float gripX = wristX + sx * GRIP, gripY = wristY + sy * GRIP, gripZ = wristZ + sz * GRIP;
      int forearm = addBone(names[hand] + "_forearm", -1, elbowX, elbowY, elbowZ);
      int palm = addBone(names[hand] + "_hand", forearm, wristX, wristY, wristZ);
      int stick = addBone(names[hand] + "_stick", palm, gripX, gripY, gripZ);
      limb.root = forearm; limb.joint = palm;
      limb.restJointX = wristX; limb.restJointY = wristY; limb.restJointZ = wristZ;
      limb.bendFromRest();
      limbList.add(limb);

      // Forearm: misty at the elbow, solid at the wrist, bends half with the hand at the wrist.
      mesh.red = .55; mesh.green = .7; mesh.blue = .85;
      mesh.boneA = forearm; mesh.boneB = palm; mesh.opacity = .9; mesh.selfLit = 0;
      mesh.blendFrom = .65; mesh.blendMost = .5; mesh.fadeLength = .6;
      mesh.tube(elbowX, elbowY, elbowZ, wristX, wristY, wristZ, .05, .033, SIDES, SEGMENTS);
      mesh.blendFrom = 2; mesh.blendMost = 0; mesh.fadeLength = 0;
      // A fist around the stick.
      mesh.boneA = palm; mesh.boneB = palm; mesh.weightB = 0; mesh.opacity = .95;
      mesh.ball(wristX + sx * GRIP * .6, wristY + sy * GRIP * .6, wristZ + sz * GRIP * .6, .04, 1.4, sx, sy, sz, 6, 10);
      // The glowing stick and its bead.
      mesh.boneA = stick; mesh.boneB = stick; mesh.opacity = 1; mesh.selfLit = 1;
      mesh.red = 1; mesh.green = 1; mesh.blue = 1;
      mesh.tube(gripX - sx * STICK_BEHIND_GRIP, gripY - sy * STICK_BEHIND_GRIP, gripZ - sz * STICK_BEHIND_GRIP, tipX, tipY, tipZ, .008, .0055, 8, 3);
      mesh.ball(tipX, tipY, tipZ, limb.contactRadius, 1.3, sx, sy, sz, 4, 8);
      mesh.selfLit = 0;
    }
    source = "placeholder hands";
  }

  int addBone(String name, int parent, float x, float y, float z) {
    GhostBone bone = new GhostBone();
    bone.name = name; bone.parent = parent;
    bone.headX = x; bone.headY = y; bone.headZ = z;
    boneList.add(bone);
    return boneList.size() - 1;
  }

  void draw(PGraphics pg, PShader shader) {
    if (isEmpty()) return;
    shader.set("boneRows", boneRows, 4);
    shader.set("boneGlow", boneGlow, 1);
    pg.shader(shader);
    pg.shape(shape);
    pg.resetShader();
  }
}
