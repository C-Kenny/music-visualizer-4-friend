// CircuitMeshes - meshes from tools/circuit_assets.py, shared by Circuit Board
// and Circuit Maze. Processing's loadShape drops vertex colours, so this
// reads the files itself: `o name`, `v x y z r g b material`, `f a b c`.

// One object, in the board frame (X right, Y down the screen, Z towards the
// viewer).
class CircuitMesh {
  float[] pos;   // x, y, z per vertex
  float[] look;  // r, g, b, material per vertex
  int[] tris;
}

class CircuitMeshes {
  static final int MATERIAL_EMISSIVE = 1;
  HashMap<String, CircuitMesh> byName = new HashMap<String, CircuitMesh>();

  boolean isEmpty() { return byName.isEmpty(); }
  CircuitMesh get(String name) { return byName.get(name); }

  // The file is Y-up; the inverse turn puts it back in the board frame.
  void load(String path) {
    FloatList pos = new FloatList(), look = new FloatList();
    IntList tris = new IntList();
    String name = null;
    int count = 0, firstOfPart = 0;
    for (String row : loadStrings(path)) {
      String[] f = splitTokens(row);
      if (f.length == 0) continue;
      if (f[0].equals("o")) {
        store(name, pos, look, tris);
        name = f[1];
        firstOfPart = count;
        pos.clear();
        look.clear();
        tris.clear();
      } else if (f[0].equals("v")) {
        pos.append(float(f[1]));
        pos.append(-float(f[3]));
        pos.append(float(f[2]));
        for (int k = 4; k < 8; k++) look.append(float(f[k]));
        count++;
      } else if (f[0].equals("f")) {
        for (int k = 1; k < 4; k++) tris.append(int(f[k]) - 1 - firstOfPart);
      }
    }
    store(name, pos, look, tris);
  }

  void store(String name, FloatList pos, FloatList look, IntList tris) {
    if (name == null) return;
    CircuitMesh mesh = new CircuitMesh();
    mesh.pos = pos.array();
    mesh.look = look.array();
    mesh.tris = tris.array();
    byName.put(name, mesh);
  }

  void beginTriangles(PShape shape) {
    shape.beginShape(TRIANGLES);
    shape.noStroke();
  }

  // Appends one mesh, flat shaded. Placed parts also carry the state that
  // lights them; their emissive faces take the part's own colour.
  void add(PShape shape, CircuitMesh m, float x, float y, int stateId, int tint, boolean placed) {
    float[] l = m.look;
    float[] normal = new float[3];
    for (int i = 0; i + 2 < m.tris.length; i += 3) {
      if (!faceNormal(m, i, normal)) continue;
      for (int k = 0; k < 3; k++) {
        int v = m.tris[i + k];
        int material = round(l[v * 4 + 3]);
        if (placed && material == MATERIAL_EMISSIVE) {
          shape.attrib("a_look", red(tint) / 255f, green(tint) / 255f, blue(tint) / 255f, material);
        } else {
          shape.attrib("a_look", l[v * 4], l[v * 4 + 1], l[v * 4 + 2], material);
        }
        if (placed) shape.attrib("a_state", stateId, 0f);
        shape.normal(normal[0], normal[1], normal[2]);
        shape.vertex(x + m.pos[v * 3], y + m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
      }
    }
  }

  // False for a triangle with no area.
  boolean faceNormal(CircuitMesh m, int firstCorner, float[] out) {
    float[] p = m.pos;
    int a = m.tris[firstCorner] * 3, b = m.tris[firstCorner + 1] * 3, c = m.tris[firstCorner + 2] * 3;
    float ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    float vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    float len = sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-9f) return false;
    out[0] = nx / len;
    out[1] = ny / len;
    out[2] = nz / len;
    return true;
  }
}
