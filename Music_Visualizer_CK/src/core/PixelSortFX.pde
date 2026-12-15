/**
 * PixelSortFX - CPU-side pixel sort / glitch effect.
 *
 * On beats, a number of random pixel columns in sceneBuffer are sorted by
 * brightness (descending), creating vertical streaks that look like digital
 * corruption. The number of sorted columns decays back toward zero between beats
 * to give a "heal" effect.
 *
 * Performance: capped at MAX_COLS columns per frame.
 * Each column sort is O(height log height) - fast at sceneBuffer scale.
 */
class PixelSortFX implements IPostFX {
  private boolean enabled;
  private float   numCols      = 0;  // current number of columns to sort (float for smooth lerp)
  private float   targetCols   = 0;
  private int     MAX_COLS     = 60;
  private int     HEAL_RATE    = 3;  // columns healed per logic tick (onUpdate runs at 60 Hz)

  // Which columns get sorted, picked once per logic tick in onUpdate() and
  // reused by every drawn frame of that tick: picking them per drawn frame
  // made the streaks jump 144 times a second at 144 fps instead of 60.
  private float[] sortedColumnShare = new float[MAX_COLS]; // 0..1 across the width
  private int     columnsThisTick   = 0;
  // Reused brightness scratch row (was a new float[height] per column per frame).
  private float[] brightness = new float[0];

  PixelSortFX() {
    enabled = false;
  }

  String  label()               { return "Glitch"; }
  boolean isEnabled()           { return enabled; }
  void    setEnabled(boolean v) { enabled = v; if (!v) { numCols = 0; targetCols = 0; columnsThisTick = 0; } }
  boolean isCPUEffect()         { return true; }
  void    applyGLSL(PGraphics src, PGraphics dst) {}

  void onUpdate() {
    // Spike on beat drop; scale with bass energy
    if (analyzer.isBeat) {
      float spike = MAX_COLS * (0.4 + analyzer.bass * 0.7);
      targetCols = min(MAX_COLS, max(targetCols, spike));
    }
    // Heal: target decays each frame; actual follows via lerp
    targetCols = max(0, targetCols - HEAL_RATE);
    numCols    = lerp(numCols, targetCols, 0.25);

    columnsThisTick = constrain(round(numCols), 0, MAX_COLS);
    for (int i = 0; i < columnsThisTick; i++) sortedColumnShare[i] = random(1);
  }

  void applyCPU(PGraphics pg) {
    int cols = columnsThisTick;
    if (cols <= 0) return;

    pg.loadPixels();
    int w = pg.width;
    int h = pg.height;
    if (brightness.length < h) brightness = new float[h];   // only on a resize

    for (int i = 0; i < cols; i++) {
      int col = min(w - 1, (int) (sortedColumnShare[i] * w));
      sortColumn(pg.pixels, col, w, h);
    }

    pg.updatePixels();
  }

  // Sort a single pixel column by brightness descending.
  private void sortColumn(int[] pixels, int col, int w, int h) {
    // Extract column brightnesses alongside original indices
    for (int row = 0; row < h; row++) {
      int c = pixels[row * w + col];
      float r = red(c)   / 255.0;
      float g = green(c) / 255.0;
      float b = blue(c)  / 255.0;
      brightness[row] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    // Insertion sort (fast for nearly-sorted columns, correct for all)
    // Only sort the brighter half so dark rows stay anchored - better glitch look
    int splitRow = h / 2;
    for (int j = 1; j < splitRow; j++) {
      float keyB = brightness[j];
      int   pixJ = pixels[j * w + col];
      int k = j - 1;
      while (k >= 0 && brightness[k] < keyB) {
        brightness[k + 1]           = brightness[k];
        pixels[(k + 1) * w + col]   = pixels[k * w + col];
        k--;
      }
      brightness[k + 1]         = keyB;
      pixels[(k + 1) * w + col] = pixJ;
    }
  }
}
