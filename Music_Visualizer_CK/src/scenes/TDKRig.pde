// TDKRig - the mesh loader for the They Dont Know party diorama.
//
// Blender exports Y-up triangles with baked light in their vertex colours
// (v x y z r g b). Processing's loadShape() drops those colours, so this
// reads the OBJ text itself, once in warmUp(), and stores the colours and
// normals in a PShape. Nothing is parsed or allocated during the show.
//
// Files marked "local" in theydontknow.json are relative to a pivot (a
// figure's feet or an arm's shoulder); the scene places them with matrix
// transforms. Files in world coordinates are merged into one static PShape
// to keep draw calls low.
//
// The "party" attribute tells the shader what a vertex is: 0 = solid surface,
// 1 = something that glows by itself (bulbs, speaker LEDs), 2 = floor,
// 4 = disco ball. Its second number is a per-part seed for the sparkle.

class TDKMeshBuilder {
  final FloatList positions = new FloatList();
  final FloatList normals = new FloatList();
  final FloatList colours = new FloatList();
  final FloatList party = new FloatList();

  int kind;
  float seed;

  void use(int kind, float seed) { this.kind = kind; this.seed = seed; }

  int vertexCount() { return positions.size() / 3; }

  void corner(float x, float y, float z, float nx, float ny, float nz,
              float red, float green, float blue) {
    positions.append(x); positions.append(y); positions.append(z);
    normals.append(nx); normals.append(ny); normals.append(nz);
    colours.append(red); colours.append(green); colours.append(blue);
    party.append(kind); party.append(seed);
  }

  // Only used when a file has no vn lines; the OBJ generator always writes one
  // normal per vertex, so this is a safety net rather than the normal path.
  void triangle(float ax, float ay, float az, float bx, float by, float bz,
                float cx, float cy, float cz, float red, float green, float blue) {
    float ux = bx - ax, uy = by - ay, uz = bz - az;
    float vx = cx - ax, vy = cy - ay, vz = cz - az;
    float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    float length = max(1e-9, sqrt(nx * nx + ny * ny + nz * nz));
    nx /= length; ny /= length; nz /= length;
    corner(ax, ay, az, nx, ny, nz, red, green, blue);
    corner(bx, by, bz, nx, ny, nz, red, green, blue);
    corner(cx, cy, cz, nx, ny, nz, red, green, blue);
  }

  PShape build(PGraphics pg) {
    PShape mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    int count = vertexCount();
    for (int i = 0; i < count; i++) {
      int three = i * 3, two = i * 2;
      mesh.fill(colours.get(three) * 255, colours.get(three + 1) * 255, colours.get(three + 2) * 255);
      mesh.normal(normals.get(three), normals.get(three + 1), normals.get(three + 2));
      mesh.attrib("party", party.get(two), party.get(two + 1));
      mesh.vertex(positions.get(three), positions.get(three + 1), positions.get(three + 2));
    }
    mesh.endShape();
    return mesh;
  }

  // Append one Blender OBJ. Returns false when the file is missing, so a
  // partial asset drop cannot crash the sketch on startup.
  boolean appendObj(String path) {
    String[] rows = createInput(path) == null ? null : loadStrings(path);
    if (rows == null) return false;
    FloatList points = new FloatList(), pointColours = new FloatList(), pointNormals = new FloatList();
    for (String row : rows) {
      if (row.startsWith("v ")) {
        String[] f = splitTokens(row);
        points.append(float(f[1])); points.append(float(f[2])); points.append(float(f[3]));
        boolean coloured = f.length >= 7;
        pointColours.append(coloured ? float(f[4]) : .5);
        pointColours.append(coloured ? float(f[5]) : .5);
        pointColours.append(coloured ? float(f[6]) : .5);
      } else if (row.startsWith("vn ")) {
        String[] f = splitTokens(row);
        pointNormals.append(float(f[1])); pointNormals.append(float(f[2])); pointNormals.append(float(f[3]));
      } else if (row.startsWith("f ")) {
        String[] f = splitTokens(row);
        int corners = f.length - 1;
        int[] vertexIndex = new int[corners], normalIndex = new int[corners];
        for (int i = 0; i < corners; i++) {
          String[] parts = split(f[i + 1], '/');
          vertexIndex[i] = objIndex(parts[0], points.size() / 3);
          normalIndex[i] = parts.length >= 3 && parts[2].length() > 0
            ? objIndex(parts[2], pointNormals.size() / 3) : -1;
        }
        // Fan triangulation; the generator writes triangles only.
        for (int i = 1; i + 1 < corners; i++) {
          int[] tri = { 0, i, i + 1 };
          boolean smooth = normalIndex[0] >= 0 && normalIndex[i] >= 0 && normalIndex[i + 1] >= 0;
          if (!smooth) {
            int a = vertexIndex[0] * 3, b = vertexIndex[i] * 3, c = vertexIndex[i + 1] * 3;
            triangle(points.get(a), points.get(a + 1), points.get(a + 2),
                     points.get(b), points.get(b + 1), points.get(b + 2),
                     points.get(c), points.get(c + 1), points.get(c + 2),
                     pointColours.get(a), pointColours.get(a + 1), pointColours.get(a + 2));
            continue;
          }
          for (int k : tri) {
            int v = vertexIndex[k] * 3, n = normalIndex[k] * 3;
            corner(points.get(v), points.get(v + 1), points.get(v + 2),
                   pointNormals.get(n), pointNormals.get(n + 1), pointNormals.get(n + 2),
                   pointColours.get(v), pointColours.get(v + 1), pointColours.get(v + 2));
          }
        }
      }
    }
    return true;
  }

  // OBJ counts from 1; negative numbers count back from the latest entry.
  int objIndex(String field, int countSoFar) {
    int number = int(field);
    return number < 0 ? countSoFar + number : number - 1;
  }
}

// One figure from the manifest: position on the floor (x, z), facing, size and
// its own place in the dance so the crowd never moves in lockstep.
class TDKFigure {
  String variant;
  float x, z, yaw, scale, phase;

  TDKFigure(String variant, float x, float z, float yaw, float scale, float phase) {
    this.variant = variant;
    this.x = x; this.z = z; this.yaw = yaw; this.scale = scale; this.phase = phase;
  }
}
