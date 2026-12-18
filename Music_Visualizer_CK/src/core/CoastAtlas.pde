/**
 * CoastAtlas - stores shorelines as data and prepares them for the globe shader.
 *
 * A coast is one small JSON file in data/coasts/. It holds:
 *   - an outline: lists of [longitude, latitude] points, one list per piece of land
 *   - where the coast sits on the globe, and how large it is drawn
 *   - colours, how much kelp / jellyfish / plankton, and short biology notes
 *
 * The shader cannot read polygons, so each outline is turned into a picture
 * once, when the scene is first entered: for every pixel of a small square
 * map around the coast, how far is the nearest shoreline, and is this pixel
 * land or sea? That is a "signed distance" picture: positive in the sea,
 * negative on land, zero on the shoreline. Both coasts sit side by side in one
 * image (the "atlas"), so the shader needs just one texture.
 *
 * A broken or missing file is skipped with a log line. The show must never
 * stop because of a data file: with no valid coasts the globe is plain ocean.
 */

// Size of one coast's square map, in pixels.
final int COAST_MAP_PIXELS = 1024;
// The shader has slots for this many coasts (add more by extending the shader).
final int COAST_SLOTS = 2;
// Distances beyond this many map units are stored as "far from shore".
// A map spans -1 to 1, so 0.5 is a quarter of its width.
final float COAST_MAX_DISTANCE = 0.5;

class Coast {
  String id = "";
  int[] countryPixels;
  String reefScene;
  float diveX, diveY;  // offshore point in normalized country map coordinates
  String name = "";

  // Real-world centre of the outline, and half the width of the map in degrees.
  float centreLat = 0, centreLon = 0, halfExtentDegrees = 8;

  // Where the coast sits on the globe (degrees) and how big it is drawn
  // (angular radius in radians; 0.8 is about 46 degrees of arc).
  float globeLat = 0, globeLon = 0, patchRadians = 0.8;

  // Each piece of land is a list of {longitude, latitude} points.
  ArrayList<float[][]> land = new ArrayList<float[][]>();

  // Colours as {red, green, blue}, each 0 to 1.
  float[] shallow = { 0.2, 0.7, 0.7 }, mid = { 0.05, 0.4, 0.6 }, deep = { 0.01, 0.1, 0.25 };
  float[] landColour = { 0.2, 0.4, 0.2 }, peak = { 0.9, 0.9, 0.95 };
  float[] kelp = { 0.5, 0.4, 0.1 }, glow = { 0.5, 0.9, 1.0 };

  // How much of each kind of life, 0 (none) to about 1 (plenty).
  float kelpAmount = 0.6, jellyfishAmount = 0.4, planktonAmount = 0.5;

  ArrayList<String> notes = new ArrayList<String>();

  // Direction vectors on the globe, worked out from globeLat / globeLon:
  // the coast's centre, and the "east" and "north" directions at that spot.
  float[] centreDir = new float[3], eastDir = new float[3], northDir = new float[3];

  void computeDirections() {
    float lat = radians(globeLat), lon = radians(globeLon);
    centreDir = new float[] { cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon) };
    eastDir   = new float[] { cos(lon), 0, -sin(lon) };
    northDir  = new float[] { -sin(lat) * sin(lon), cos(lat), -sin(lat) * cos(lon) };
  }
}

class CoastAtlas {
  ArrayList<Coast> coasts = new ArrayList<Coast>();
  PImage atlas;
  boolean built = false;

  // Read every .json file in the folder. Returns how many coasts loaded.
  int loadFolder(String folderPath) {
    coasts.clear();
    java.io.File folder = new java.io.File(folderPath);
    java.io.File[] files = folder.listFiles();
    if (files == null) {
      println("[CoastAtlas] no coast folder at " + folderPath + " - globe will be plain ocean");
      return 0;
    }
    java.util.Arrays.sort(files);
    for (java.io.File file : files) {
      if (!file.getName().endsWith(".json")) continue;
      if (coasts.size() >= COAST_SLOTS) {
        println("[CoastAtlas] only " + COAST_SLOTS + " coast slots, skipping " + file.getName());
        continue;
      }
      try {
        coasts.add(readCoast(loadJSONObject(file.getAbsolutePath())));
        println("[CoastAtlas] loaded " + file.getName());
      } catch (Throwable problem) {
        println("[CoastAtlas] skipped " + file.getName() + ": " + problem);
      }
    }
    return coasts.size();
  }

  Coast readCoast(JSONObject json) {
    Coast c = new Coast();
    c.id   = json.getString("id", "coast");
    c.name = json.getString("name", c.id);

    JSONObject centre = json.getJSONObject("centre");
    c.centreLat = centre.getFloat("lat");
    c.centreLon = centre.getFloat("lon");
    c.halfExtentDegrees = json.getFloat("halfExtentDegrees", 8);

    JSONObject globe = json.getJSONObject("globe");
    // Optional country-scale map baked by scripts/bake_country_maps.py.
    // Decode on the sketch thread, never invoke Processing from the builder.
    if (globe.hasKey("countryMap")) {
      PImage country = loadImage("coasts/" + globe.getString("countryMap"));
      if (country != null && country.width == COAST_MAP_PIXELS && country.height == COAST_MAP_PIXELS) {
        country.loadPixels();
        c.countryPixels = country.pixels;
      }
    }
    c.reefScene = globe.getString("reef", "");
    c.diveX = globe.getFloat("diveX", 0);
    c.diveY = globe.getFloat("diveY", 0);
    c.globeLat = globe.getFloat("lat");
    c.globeLon = globe.getFloat("lon");
    c.patchRadians = globe.getFloat("patchRadians", 0.8);

    JSONArray pieces = json.getJSONArray("land");
    for (int i = 0; i < pieces.size(); i++) {
      JSONArray points = pieces.getJSONArray(i);
      if (points.size() < 3) continue;          // not a shape
      float[][] outline = new float[points.size()][2];
      for (int p = 0; p < points.size(); p++) {
        JSONArray pair = points.getJSONArray(p);
        outline[p][0] = pair.getFloat(0);
        outline[p][1] = pair.getFloat(1);
      }
      c.land.add(outline);
    }
    if (c.land.isEmpty()) throw new RuntimeException("no land outlines");

    JSONObject palette = json.getJSONObject("palette");
    c.shallow    = readColour(palette, "shallow", c.shallow);
    c.mid        = readColour(palette, "mid", c.mid);
    c.deep       = readColour(palette, "deep", c.deep);
    c.landColour = readColour(palette, "land", c.landColour);
    c.peak       = readColour(palette, "peak", c.peak);
    c.kelp       = readColour(palette, "kelp", c.kelp);
    c.glow       = readColour(palette, "glow", c.glow);

    JSONObject life = json.getJSONObject("life");
    if (life != null) {
      c.kelpAmount      = life.getFloat("kelp", c.kelpAmount);
      c.jellyfishAmount = life.getFloat("jellyfish", c.jellyfishAmount);
      c.planktonAmount  = life.getFloat("plankton", c.planktonAmount);
    }

    JSONArray notes = json.getJSONArray("notes");
    if (notes != null) for (int i = 0; i < notes.size(); i++) c.notes.add(notes.getString(i));

    c.computeDirections();
    return c;
  }

  float[] readColour(JSONObject palette, String key, float[] fallback) {
    JSONArray rgb = palette == null ? null : palette.getJSONArray(key);
    if (rgb == null || rgb.size() < 3) return fallback;
    return new float[] { rgb.getFloat(0), rgb.getFloat(1), rgb.getFloat(2) };
  }

  // Turn every outline into its distance-to-shore map, side by side.
  // This is a lot of arithmetic (every map pixel against every shoreline
  // segment), so it runs on its own thread. The scene shows plain ocean
  // until it finishes, then picks the result up in applyTo(). Never block
  // the drawing thread: the window system gives up if a frame takes seconds.
  volatile int[] finishedPixels = null;

  void buildAtlas() {
    atlas = createImage(COAST_MAP_PIXELS * COAST_SLOTS, COAST_MAP_PIXELS, ARGB);
    atlas.loadPixels();
    // Start as "far out at sea" everywhere (the value 1.0 means max distance).
    for (int i = 0; i < atlas.pixels.length; i++) atlas.pixels[i] = 0xFFFFFFFF;
    atlas.updatePixels();
    built = true;

    final int[] work = new int[atlas.pixels.length];
    java.util.Arrays.fill(work, 0xFFFFFFFF);
    final ArrayList<Coast> snapshot = new ArrayList<Coast>(coasts);
    Thread builder = new Thread(new Runnable() {
      public void run() {
        long startMs = System.currentTimeMillis();
        for (int slot = 0; slot < snapshot.size(); slot++) paintCoastMap(snapshot.get(slot), slot, work);
        finishedPixels = work;
        println("[CoastAtlas] distance maps built in " + (System.currentTimeMillis() - startMs) + " ms");
      }
    }, "CoastAtlasBuilder");
    builder.setDaemon(true);
    builder.start();
  }

  // Called each frame on the drawing thread: copy in the finished maps once.
  void collectFinishedMaps() {
    int[] done = finishedPixels;
    if (done == null) return;
    finishedPixels = null;
    atlas.loadPixels();
    System.arraycopy(done, 0, atlas.pixels, 0, done.length);
    atlas.updatePixels();
  }

  // Convert a coast's real longitude/latitude points into map units (-1 to 1),
  // flat-map style. Longitude degrees get narrower toward the poles, so they
  // are shrunk by the cosine of the centre latitude.
  float[][] toMapUnits(Coast c, float[][] outline) {
    float shrink = cos(radians(c.centreLat));
    float[][] mapped = new float[outline.length][2];
    for (int i = 0; i < outline.length; i++) {
      mapped[i][0] = (outline[i][0] - c.centreLon) * shrink / c.halfExtentDegrees;
      mapped[i][1] = (outline[i][1] - c.centreLat) / c.halfExtentDegrees;
    }
    return mapped;
  }

  void paintCoastMap(Coast c, int slot, int[] pixels) {
    if (c.countryPixels != null) {
      for (int y = 0; y < COAST_MAP_PIXELS; y++) {
        System.arraycopy(c.countryPixels, y * COAST_MAP_PIXELS, pixels,
                         (y * COAST_SLOTS + slot) * COAST_MAP_PIXELS, COAST_MAP_PIXELS);
      }
      return;
    }
    ArrayList<float[][]> outlines = new ArrayList<float[][]>();
    for (float[][] piece : c.land) outlines.add(toMapUnits(c, piece));

    for (int row = 0; row < COAST_MAP_PIXELS; row++) {
      // Row 0 is the top of the image, which is north (map y = +1).
      float mapY = 1.0 - 2.0 * (row + 0.5) / COAST_MAP_PIXELS;
      for (int col = 0; col < COAST_MAP_PIXELS; col++) {
        float mapX = -1.0 + 2.0 * (col + 0.5) / COAST_MAP_PIXELS;
        float signedDistance = signedDistanceToCoast(outlines, mapX, mapY);
        // Stored on a square-root scale: 8 bits cannot hold the whole range
        // finely, and the shoreline (distance near zero) is where the eye is
        // most picky, so it gets the finest steps. The shader squares it back.
        float closeness = sqrt(min(abs(signedDistance), COAST_MAX_DISTANCE) / COAST_MAX_DISTANCE);
        float stored = 0.5 + 0.5 * (signedDistance < 0 ? -closeness : closeness);
        int level = round(stored * 255);
        pixels[row * COAST_MAP_PIXELS * COAST_SLOTS + slot * COAST_MAP_PIXELS + col] =
          0xFF000000 | (level << 16) | (level << 8) | level;
      }
    }
  }

  // Distance from a point to the nearest shoreline: positive at sea, negative on land.
  float signedDistanceToCoast(ArrayList<float[][]> outlines, float x, float y) {
    float nearestSquared = 1e9;
    int crossings = 0;                       // odd number of crossings = inside land
    for (float[][] outline : outlines) {
      int n = outline.length;
      for (int i = 0; i < n; i++) {
        float ax = outline[i][0], ay = outline[i][1];
        float bx = outline[(i + 1) % n][0], by = outline[(i + 1) % n][1];
        float edgeX = bx - ax, edgeY = by - ay;

        // Closest point on this edge to (x, y).
        float along = ((x - ax) * edgeX + (y - ay) * edgeY) / (edgeX * edgeX + edgeY * edgeY + 1e-12);
        along = constrain(along, 0, 1);
        float dx = x - (ax + along * edgeX), dy = y - (ay + along * edgeY);
        nearestSquared = min(nearestSquared, dx * dx + dy * dy);

        // Does a ray going right from the point cross this edge?
        if ((ay > y) != (by > y)) {
          float crossX = ax + (y - ay) / (by - ay) * edgeX;
          if (x < crossX) crossings++;
        }
      }
    }
    float distance = sqrt(nearestSquared);
    return (crossings % 2 == 1) ? -distance : distance;
  }

  // Hand every coast's numbers to the shader (slot 0 and slot 1 names end in 0 / 1).
  void applyTo(PShader shader) {
    if (atlas != null) {
      collectFinishedMaps();
      shader.set("u_atlas", atlas);
    }
    for (int slot = 0; slot < COAST_SLOTS; slot++) {
      // With fewer coasts than slots, the spare slot gets a zero-size map so it never shows.
      Coast c = slot < coasts.size() ? coasts.get(slot) : null;
      Coast look = c != null ? c : (coasts.isEmpty() ? new Coast() : coasts.get(0));
      String s = str(slot);
      shader.set("u_centre" + s, look.centreDir[0], look.centreDir[1], look.centreDir[2]);
      shader.set("u_east"   + s, look.eastDir[0],   look.eastDir[1],   look.eastDir[2]);
      shader.set("u_north"  + s, look.northDir[0],  look.northDir[1],  look.northDir[2]);
      // Map units per unit of sideways distance on the globe: the map edge is
      // sin(patchRadians) away from the centre. Zero means "this slot is unused".
      shader.set("u_mapSize"  + s, c != null ? sin(look.patchRadians) : 0.0);
      setColour(shader, "u_cShallow" + s, look.shallow);
      setColour(shader, "u_cMid"     + s, look.mid);
      setColour(shader, "u_cDeep"    + s, look.deep);
      setColour(shader, "u_cLand"    + s, look.landColour);
      setColour(shader, "u_cPeak"    + s, look.peak);
      setColour(shader, "u_cKelp"    + s, look.kelp);
      setColour(shader, "u_cGlow"    + s, look.glow);
      shader.set("u_life" + s, look.kelpAmount, look.jellyfishAmount, look.planktonAmount);
    }
  }

  void setColour(PShader shader, String name, float[] rgb) {
    shader.set(name, rgb[0], rgb[1], rgb[2]);
  }

  // The coast whose centre faces the camera when the globe is turned by 'spin'
  // radians about its axis (ignoring tilt). Used for focus and diving.
  int facingCoast(float spin) {
    int best = -1;
    float bestFacing = -2;
    for (int i = 0; i < coasts.size(); i++) {
      float facing = cos(radians(coasts.get(i).globeLon) + spin);
      if (facing > bestFacing) { bestFacing = facing; best = i; }
    }
    return best;
  }
}
