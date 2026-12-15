/**
 * SkyboxPicker - lightweight skybox-cycling helper for individual scenes.
 *
 * Holds one active Skybox at a time (loaded on cycle).
 * Index 0 = none.  Indices 1..N = discovered cubemap directories.
 *
 * Discovery: scans media/skyboxes/ at construction time and includes any
 * subdirectory that contains px.png (all 6 faces assumed present).
 *
 * Pattern A (3D buf with camera): call draw3D(buf) after buf.camera+perspective, before geometry.
 * Pattern B (2D/direct pg):       call drawBg2D(pg) to replace pg.background().
 *
 * Key binding convention: s = next sky, S = prev sky
 * Controller: dpad right = next, dpad left = prev
 */

// ── Top-level helper - list every available cubemap ─────────────────────────
// Sources, in order:
//   1. generated auto_* skyboxes (always present - pure code, no assets)
//   2. user/venue packs in <userDataDir>/skyboxes/  (the licensing-safe path)
//   3. bundled media/skyboxes/ (dev machines only - gitignored, never shipped)
// User packs shadow bundled ones with the same name.
String[] discoverSkyboxNames() {
  java.util.TreeSet<String> onDisk = new java.util.TreeSet<String>();
  String[] roots = { userSkyboxRoot(), resourcePath("media/skyboxes/") };
  for (String root : roots) {
    java.io.File[] entries = new java.io.File(root).listFiles();
    if (entries == null) continue;
    for (java.io.File f : entries) {
      if (f.isDirectory() && new java.io.File(f, "px.png").exists()) {
        onDisk.add(f.getName());
      }
    }
  }
  java.util.ArrayList<String> names = new java.util.ArrayList<String>();
  for (String auto : AUTO_SKYBOX_NAMES) names.add(auto);
  names.addAll(onDisk);
  println("discoverSkyboxNames: " + AUTO_SKYBOX_NAMES.length + " generated + "
          + onDisk.size() + " on disk (user dir: " + userSkyboxRoot() + ")");
  return names.toArray(new String[0]);
}

// ─────────────────────────────────────────────────────────────────────────────

class SkyboxPicker {
  final String[] NAMES;

  Skybox box = null;
  int    idx = 0;    // 0 = none
  float  rotX = 0.15, rotY = 0;  // animated drift for 2D mode

  SkyboxPicker() {
    String[] dirs = discoverSkyboxNames();
    NAMES = new String[dirs.length + 1];
    NAMES[0] = "none";
    for (int i = 0; i < dirs.length; i++) NAMES[i + 1] = dirs[i];
  }

  void next() { _setIdx(idx + 1); }
  void prev() { _setIdx(idx - 1); }
  boolean active() { return idx > 0; }
  String  label()  { return NAMES[idx]; }

  // Pattern A: draw directly into 3D buf. Call after camera+perspective, before geometry.
  // Skybox.draw uses DISABLE_DEPTH_TEST so it is always rendered behind everything.
  void draw3D(PGraphics buf) {
    if (box == null || !box.loaded) return;
    box.draw(buf);
  }

  // Pattern B: draw as animated 2D-style background onto pg.
  // Replaces pg.background(). Returns true if drawn (caller skips own bg call).
  boolean drawBg2D(PGraphics pg) {
    if (box == null || !box.loaded) return false;
    rotY += stepAt60(0.0008 + analyzer.bass * 0.002);
    rotX  = lerp(rotX, 0.15 + sin(rotY * 0.4) * 0.08, ease(0.02));
    pg.background(0);
    pg.pushMatrix();
    pg.translate(pg.width / 2, pg.height / 2);
    pg.rotateX(rotX);
    pg.rotateY(rotY);
    box.draw(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
    return true;
  }

  private void _setIdx(int newIdx) {
    int total = NAMES.length;
    newIdx = ((newIdx % total) + total) % total;
    if (newIdx == idx) return;
    idx = newIdx;
    if (idx == 0) { box = null; return; }
    box = new Skybox();
    loadSkyboxByName(box, NAMES[idx]);
  }
}
