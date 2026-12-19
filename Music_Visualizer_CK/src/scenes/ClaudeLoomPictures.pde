// Pictures the Claude Loom can weave, read as punched cards.
//
// Built-in shapes are drawn in code, so they ship with nothing. Any PNG, JPG
// or GIF the user drops into <user data>/loom/ joins them: bring your own,
// like skyboxes. Logos and artwork belong to their owners, so those files
// are never shipped or committed.
//
// A picture becomes an ink grid: one 0..1 value per thread crossing, each
// the average of its block of the image (one sampled pixel per cell would
// shred thin strokes). Transparent images use their alpha as ink; opaque
// ones use the contrast against their corner colour, so a dark logo on white
// and a white logo on black both work.

class LoomPicture {
  String name;
  PImage image;
  float[][] inkCache;     // built on first use, for the grid size last asked
  int[][] colourCache;    // each cell's average inked colour
  int cachedColumns = -1;
  LoomPicture(String name, PImage image) { this.name = name; this.image = image; }
}

class LoomPictures {
  static final int   SHAPE_SIZE       = 256;   // built-in shapes are drawn this big
  static final int   FEWEST_ROWS      = 8;
  static final float INK_FROM_CONTRAST = 1.0 / 255;
  final String[] imageEndings = { ".png", ".jpg", ".jpeg", ".gif" };

  ArrayList<LoomPicture> all = new ArrayList<LoomPicture>();
  int builtInCount = 0;

  String folder() { return userDataDir() + java.io.File.separator + "loom"; }

  void load() {
    all.clear();
    addBuiltIns();
    builtInCount = all.size();
    addUserFiles();
    println("[LOOM] pictures: " + builtInCount + " built in, " + (all.size() - builtInCount)
      + " from " + folder());
  }

  int size() { return all.size(); }
  LoomPicture get(int i) { return all.get(Math.floorMod(i, all.size())); }

  void addUserFiles() {
    java.io.File dir = new java.io.File(folder());
    if (!dir.isDirectory() && !dir.mkdirs()) return;   // made once, so the user can find it
    java.io.File[] files = dir.listFiles();
    if (files == null) return;
    java.util.Arrays.sort(files);
    for (java.io.File f : files) {
      String lower = f.getName().toLowerCase(java.util.Locale.ROOT);
      boolean isImage = false;
      for (String ending : imageEndings) if (lower.endsWith(ending)) isImage = true;
      if (!isImage) continue;
      PImage img = loadImage(f.getAbsolutePath());
      if (img == null || img.width <= 0) { println("[LOOM] could not read " + f.getName()); continue; }
      String name = f.getName().replaceFirst("\\.[^.]+$", "").replace('_', ' ').replace('-', ' ');
      all.add(new LoomPicture(name, img));
    }
  }

  // ── Built-in shapes, white on transparent ─────────────────────────────────

  void addBuiltIns() {
    // First: the friend's Halo 3 character emblem, drawn from the vector
    // layers in Emblem.pde (crisper than media/h3_emblem.jpg's 70 px).
    all.add(new LoomPicture("emblem", drawEmblem()));
    all.add(new LoomPicture("heart", drawShape(0)));
    all.add(new LoomPicture("star", drawShape(1)));
    all.add(new LoomPicture("sunburst", drawShape(2)));
    all.add(new LoomPicture("crescent moon", drawShape(3)));
    all.add(new LoomPicture("diamond lattice", drawShape(4)));
  }

  PImage drawEmblem() {
    PGraphics g = createGraphics(SHAPE_SIZE, SHAPE_SIZE, JAVA2D);
    g.beginDraw();
    g.background(0, 0);
    new Emblem().drawLayers(g, SHAPE_SIZE / 2.0, SHAPE_SIZE / 2.0, SHAPE_SIZE, 0, 0, 0);
    g.endDraw();
    return g.get();
  }

  PImage drawShape(int which) {
    PGraphics g = createGraphics(SHAPE_SIZE, SHAPE_SIZE, JAVA2D);
    float c = SHAPE_SIZE / 2.0, s = SHAPE_SIZE;
    g.beginDraw();
    g.background(0, 0);
    g.noStroke();
    g.fill(255);
    switch (which) {
      case 0: {   // heart: two lobes and a point
        g.beginShape();
        g.vertex(c, s * 0.30);
        g.bezierVertex(c, s * 0.10, s * 0.05, s * 0.12, s * 0.08, s * 0.40);
        g.bezierVertex(s * 0.10, s * 0.60, c, s * 0.78, c, s * 0.92);
        g.bezierVertex(c, s * 0.78, s * 0.90, s * 0.60, s * 0.92, s * 0.40);
        g.bezierVertex(s * 0.95, s * 0.12, c, s * 0.10, c, s * 0.30);
        g.endShape(CLOSE);
        break;
      }
      case 1: {   // five-pointed star
        g.beginShape();
        for (int i = 0; i < 10; i++) {
          float r = (i % 2 == 0 ? 0.46 : 0.19) * s;
          float a = -HALF_PI + i * TWO_PI / 10;
          g.vertex(c + r * cos(a), c + r * sin(a));
        }
        g.endShape(CLOSE);
        break;
      }
      case 2: {   // sunburst: a disc with tapered rays
        g.ellipse(c, c, s * 0.34, s * 0.34);
        int rays = 12;
        for (int i = 0; i < rays; i++) {
          float a = i * TWO_PI / rays, w = 0.09;
          g.triangle(c + s * 0.2 * cos(a - w), c + s * 0.2 * sin(a - w),
                     c + s * 0.2 * cos(a + w), c + s * 0.2 * sin(a + w),
                     c + s * 0.48 * cos(a), c + s * 0.48 * sin(a));
        }
        break;
      }
      case 3: {   // crescent: a disc with a disc cut out of it
        g.ellipse(c, c, s * 0.84, s * 0.84);
        g.fill(0, 0);
        g.blendMode(REPLACE);
        g.ellipse(c + s * 0.2, c - s * 0.08, s * 0.70, s * 0.70);
        g.blendMode(BLEND);
        break;
      }
      default: {  // diamond lattice: rows of lozenges, a classic woven motif
        int across = 4;
        float cell = s / across;
        for (int y = 0; y < across; y++) {
          for (int x = 0; x < across; x++) {
            float cx = (x + 0.5) * cell, cy = (y + 0.5) * cell, r = cell * 0.42;
            g.quad(cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy);
          }
        }
      }
    }
    g.endDraw();
    return g.get();
  }

  // ── Picture to ink grid ───────────────────────────────────────────────────

  // columns wide; rows follow the image's shape, corrected for crossings
  // that are not square (cellWidthPerDepth = cell width / pick depth).
  float[][] inkGrid(LoomPicture pic, int columns, float cellWidthPerDepth, int mostRows) {
    if (pic.inkCache != null && pic.cachedColumns == columns) return pic.inkCache;
    PImage img = pic.image;
    img.loadPixels();
    int rows = constrain(round(columns * img.height / (float) img.width * cellWidthPerDepth), FEWEST_ROWS, mostRows);
    int corner = img.pixels[0];
    boolean transparentBackground = alpha(corner) < 128;
    float cornerLight = brightness(corner);

    float[][] ink = new float[rows][columns];
    int[][] colour = new int[rows][columns];
    float strongest = 1e-3;
    for (int r = 0; r < rows; r++) {
      int y0 = r * img.height / rows, y1 = max(y0 + 1, (r + 1) * img.height / rows);
      for (int col = 0; col < columns; col++) {
        int x0 = col * img.width / columns, x1 = max(x0 + 1, (col + 1) * img.width / columns);
        float sum = 0, red = 0, green = 0, blue = 0;
        for (int y = y0; y < y1; y++) {
          for (int x = x0; x < x1; x++) {
            int p = img.pixels[y * img.width + x];
            float a = alpha(p) / 255.0;
            float pixelInk = transparentBackground ? a : a * abs(brightness(p) - cornerLight) * INK_FROM_CONTRAST;
            sum += pixelInk;
            red += red(p) * pixelInk; green += green(p) * pixelInk; blue += blue(p) * pixelInk;
          }
        }
        ink[r][col] = sum / ((y1 - y0) * (x1 - x0));
        colour[r][col] = sum > 0 ? color(red / sum, green / sum, blue / sum) : color(0);
        strongest = max(strongest, ink[r][col]);
      }
    }
    // Faint artwork still weaves at full strength.
    for (int r = 0; r < rows; r++) for (int col = 0; col < columns; col++) ink[r][col] /= strongest;
    pic.inkCache = ink;
    pic.colourCache = colour;
    pic.cachedColumns = columns;
    return ink;
  }
}
