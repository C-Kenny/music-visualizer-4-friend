// Blender to Processing. Each line is a triangle. Each corner has
// position XYZ (up is -Y), RGB and a motion weight from root to tip.
// Keep one template in memory. Instances join the existing reef batches.
class ReefSpecimen {
  float[][] faces;
  boolean plume;
  ReefSpecimen(String filename, boolean anemone) {
    plume = anemone;
    String[] lines = loadStrings("reef/" + filename);
    if (lines == null || lines.length == 0) return;
    float[][] parsed = new float[lines.length][];
    for (int i=0; i<lines.length; i++) {
      String[] tokens = splitTokens(lines[i]);
      if (tokens.length != 21) return;
      parsed[i] = parseFloat(tokens);
      for (int k=0; k<21; k++) {
        float v=parsed[i][k];
        int column=k%7;
        if (!Float.isFinite(v) || (column<3 ? abs(v)>2 : v<0 || v>(column==6 ? 1 : 255))) return;
      }
    }
    faces = parsed;
    println("[ReefSpecimen] "+filename+" "+faces.length+" triangles");
  }

  void place(MeshBuilder batch, float x, float y, float z, float size, float seed) {
    float cs=cos(seed), sn=sin(seed);
    float scaleFactor=size*(plume ? .94 : .58);
    for (float[] face : faces) {
      for (int j=0;j<21;j+=7) {
        float dx=cs*face[j]-sn*face[j+2], dy=face[j+1], dz=sn*face[j]+cs*face[j+2];
        float w=face[j+6];
        // Coincident corners use identical normals to avoid tearing on a beat.
        float ny=plume ? min(0,dy+.52) : dy+.48;
        int shade=0xFF000000 | (round(face[j+3])<<16) | (round(face[j+4])<<8) | round(face[j+5]);
        MeshVertex v=new MeshVertex(x+dx*scaleFactor,y+dy*scaleFactor,z+dz*scaleFactor,dx,ny,dz,shade);
        if (plume) v.moves(.42*w,seed+dy*2.4+dx*4+dz*3,scaleFactor,.065*w*size);
        else v.moves(0,0,0,.105*w*size);
        batch.put(v);
      }
    }
  }
}
