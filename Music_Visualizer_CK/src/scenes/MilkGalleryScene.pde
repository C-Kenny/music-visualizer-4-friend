// Each gallery entry has one fixed bundled file. User slots stay in Preset Lab.
// The native worker starts only on entry and shares the existing fault recovery.
abstract class MilkGalleryScene extends PresetLabScene {
  final int galleryId;
  MilkGalleryScene(int id) {
    galleryId = id;
    preset.alternate = id % 2 == 0;
    preset.blend = (id % 3) * 0.18f;
    knobs[0].deflt = 0.45f + id * 0.08f;
    knobs[1].deflt = (id * 0.37f) % 1f;
    knobs[2].deflt = 5 + id;
    knobs[3].deflt = (id - 5) * 0.38f;
    for (SceneParam knob : knobs) knob.reset();
  }

  boolean needsWarmUp() { return false; }
  java.nio.file.Path milkFolder() { return new File(dataPath("milkdrop")).toPath(); }
  int milkSearchCount() { return 1; }

  void onEnter() {
    stopMilk();
    milkFrame = null;
    travel = linePulse = 0;
    surfaceLab.restartClock();
    surfaceLab.smoothBass = surfaceLab.smoothMid = surfaceLab.smoothHigh = 0;
    milkSlot = galleryId;
    loadPlayback();
    if (!SMOKE_TEST_MODE && !frameClock.isFixed()) startMilk(0);
  }

  void onExit() {
    stopMilk();
    milkFrame = null;
  }

  boolean claimsKey(char k) { return k == 'B' || k == 'R'; }
  void handleKey(char k) {
    if (k == 'B' && pipe != null) {
      stopMilk();
      report("Shader preview");
    } else if (claimsKey(k)) {
      startMilk(0);
    }
  }

  String[] getCodeLines() {
    return new String[] { "MilkDrop " + galleryId + " | " + (showingMilk ? "Native" : "Shader preview"),
      "B toggle playback   R retry", status };
  }
}
