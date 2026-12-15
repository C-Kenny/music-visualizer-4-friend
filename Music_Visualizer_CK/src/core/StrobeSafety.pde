/**
 * StrobeSafety - photosensitive-seizure protection filter.
 *
 * Target (WCAG 2.3.1 "three flashes", Ofcom/Harding style): no more than 3
 * general flashes and no more than 3 red flashes in any one second, counted
 * on what actually reaches the screen, in real seconds, at any frame rate.
 * A flash is a pair of opposing brightness changes of at least 10% of full
 * relative luminance (red: a change of 20 in WCAG's saturated-red measure).
 *
 * How it works, once per displayed frame (draw() calls it after the window
 * blit, on every display refresh, whether or not the scene redrew):
 *   1. The final composite (toDisplay, drop flash included) is shrunk to a
 *      64x36 probe and read back.
 *   2. FlashLimiter (below, plain Java so it can be tested off-screen) splits
 *      the probe into a 4x3 grid of tiles and tracks each tile's relative
 *      luminance and red measure. Each tile counts its own transitions over
 *      the last second.
 *   3. It picks how much of the previously SHOWN picture to mix back in
 *      ("hold", 0..1):
 *      - soft: a big jump against the picture shown 1/60 s ago is eased in
 *        (same strength per second at 60 or 144 fps);
 *      - hard: if a tile already had 6 transitions (3 flashes) in the last
 *        second, the hold is raised until that tile cannot make another one.
 *        Hold 1 shows the previous picture again, which never adds a
 *        transition, so a safe hold always exists.
 *   4. The mixed picture is drawn over the window and kept as the next
 *      frame's "previously shown" picture. Mixing with what was shown (not
 *      with the raw previous scene frame) is what makes the limit hold: the
 *      old filter mixed in the undamped previous frame, which only blurred
 *      the first frame of each flash and let any strobe through.
 *
 * Limits (be honest about them): the probe samples the frame at 64x36 points,
 * so flashes in small or thin shapes between sample points are not seen;
 * a tile is 1/12 of the screen, so a flash must change a tile's average by
 * 10% to count (a fully white flash covering a quarter of one tile, about 2%
 * of the screen, is the smallest it catches); HUD panels, the text overlay and
 * the scene crossfade are drawn after this filter and are not limited.
 *
 * Off by default for private/home use. Auto-enables on fullscreen toggle -
 * if you're plugged into a venue projector, the cap should be on.
 *
 * Wired into the main draw() loop:
 *   1. After postFX.process() and the main blit.
 *   2. maybeDampen() measures toDisplay and may draw the held picture over
 *      the window.
 *   3. snapshot() keeps toDisplay as the shown picture when nothing was held.
 */
class StrobeSafety {
  static final int ANALYZE_W = 64;   // probe size: cheap readback, 16x12 pixels per tile
  static final int ANALYZE_H = 36;
  static final float HOLD_SHOWN_ON_HUD = 0.02; // HUD says "dampening" above this hold

  boolean enabled = false;

  // Downscaled probe - avoids full-resolution loadPixels readback.
  PGraphics analyzeBuf;
  // What the window showed last frame (toDisplay space), and a spare buffer
  // the held picture is mixed into; the two swap after each held frame.
  PGraphics shownBuf;
  PGraphics spareBuf;
  boolean   heldThisFrame = false;

  FlashLimiter limiter = new FlashLimiter(ANALYZE_W, ANALYZE_H);

  // Diagnostic - last hold (0..1) mixed in. The HUD reads this.
  float lastDampAlpha = 0;

  static final String PREFS_FILE = ".strobe";

  void toggle() { enabled = !enabled; limiter.reset(); savePref(); }
  void setEnabled(boolean on) { if (enabled != on) { enabled = on; limiter.reset(); savePref(); } }

  void loadPref() {
    try {
      String[] lines = loadStrings(userDataPath(PREFS_FILE));
      if (lines == null) return;
      for (String raw : lines) {
        String line = raw.trim();
        if (line.startsWith("enabled=")) enabled = line.substring(8).trim().equals("1");
      }
    } catch (Exception ignored) {}
  }

  void savePref() {
    try {
      saveStrings(userDataPath(PREFS_FILE), new String[]{
        "enabled=" + (enabled ? "1" : "0")
      });
    } catch (Exception ignored) {}
  }

  // The picture the audience saw this frame: the held mix if one was drawn,
  // else src. For the crossfade's starting picture.
  PGraphics shownPicture(PGraphics src) {
    return (enabled && heldThisFrame && shownBuf != null) ? shownBuf : src;
  }

  // Measure this frame and, if it would flash too often, draw the held mix
  // over what the caller just blitted. Coordinates are window dimensions.
  void maybeDampen(PGraphics src, int winW, int winH) {
    lastDampAlpha = 0;
    heldThisFrame = false;
    if (!enabled || src == null) return;

    if (shownBuf == null || shownBuf.width != src.width || shownBuf.height != src.height) {
      shownBuf = makeCopyBuffer(src.width, src.height);
      spareBuf = makeCopyBuffer(src.width, src.height);
      limiter.reset();   // nothing known about the new size's shown picture yet
    }

    probe(src);
    int holdLevel = limiter.decide(analyzeBuf.pixels, frameNanos());   // pretend time in test mode
    if (holdLevel <= 0) return;

    // spare = src with the previously shown picture mixed over it, exactly
    // as FlashLimiter modelled it (8-bit alpha holdLevel / 255).
    spareBuf.beginDraw();
    spareBuf.blendMode(REPLACE);
    spareBuf.imageMode(CORNER);
    spareBuf.image(src, 0, 0);
    spareBuf.blendMode(BLEND);
    // +0.5: Processing truncates alpha to whole steps, keep the exact level.
    spareBuf.tint(255, holdLevel + 0.5);
    spareBuf.image(shownBuf, 0, 0);
    spareBuf.noTint();
    spareBuf.endDraw();

    blendMode(REPLACE);   // replace the caller's blit, like the blit itself
    image(spareBuf, 0, 0, winW, winH);
    blendMode(BLEND);

    PGraphics swap = shownBuf;
    shownBuf = spareBuf;
    spareBuf = swap;
    heldThisFrame = true;
    lastDampAlpha = holdLevel / (float) FlashLimiter.ALPHA_LEVELS;
  }

  // Keep src as the shown picture for next frame's hold, unless this frame
  // was held (then shownBuf already is the picture on screen). Skipped when
  // disabled - the full-frame copy was ~3% CPU on profile sampling.
  void snapshot(PGraphics src) {
    if (!enabled || src == null || shownBuf == null || heldThisFrame) return;
    shownBuf.beginDraw();
    shownBuf.blendMode(REPLACE);
    shownBuf.imageMode(CORNER);
    shownBuf.image(src, 0, 0);
    shownBuf.endDraw();
  }

  PGraphics makeCopyBuffer(int w, int h) {
    PGraphics pg = createGraphics(w, h, P2D);
    pg.noSmooth();   // plain copies: multisampling would only cost memory
    return pg;
  }

  void probe(PGraphics src) {
    if (analyzeBuf == null) {
      analyzeBuf = createGraphics(ANALYZE_W, ANALYZE_H, P2D);
      analyzeBuf.noSmooth();
    }
    analyzeBuf.beginDraw();
    analyzeBuf.background(0);
    analyzeBuf.imageMode(CORNER);
    analyzeBuf.image(src, 0, 0, ANALYZE_W, ANALYZE_H);
    analyzeBuf.endDraw();
    analyzeBuf.loadPixels();
  }
}

// ---- FlashLimiter: BEGIN (plain Java, no Processing calls; scripts can
// copy this class out and test it off-screen) ----
/**
 * Decides, per displayed frame, how much of the previously shown picture to
 * mix over the new one so no screen tile flashes more than 3 times in any
 * second. Works on a small probe (ARGB pixels) and real time in nanoseconds,
 * so frame rate does not matter: 60, 144 or a stuttering 37 fps all count
 * the same flashes per second.
 */
class FlashLimiter {
  // WCAG 2.3.1 general flash: opposing changes of 10% of full relative luminance.
  static final float FLASH_LUMINANCE_SWING = 0.10f;
  // WCAG red flash: R/(R+G+B) at least 0.8, measure (R-G-B)*320, changes of 20.
  static final float SATURATED_RED_SHARE   = 0.8f;
  static final float RED_MEASURE_SCALE     = 320f;
  static final float RED_FLASH_SWING       = 20f;
  static final int   MAX_FLASHES_PER_SECOND = 3;
  static final int   TRANSITIONS_PER_FLASH  = 2;   // a flash is a pair of opposing changes
  static final int   MAX_TRANSITIONS = MAX_FLASHES_PER_SECOND * TRANSITIONS_PER_FLASH;
  static final long  FLASH_WINDOW_NANOS = 1000000000L;   // "any one second"
  // Once a tile's budget is spent, keep its changes under this share of a
  // full swing: margin for the probe model's rounding and sampling.
  static final float SPENT_SWING_SHARE = 0.8f;

  static final int TILE_COLUMNS = 4;
  static final int TILE_ROWS    = 3;

  // Soft easing of big jumps, tuned at 60 fps: a jump bigger than this per
  // 1/60 s gets part of the previous picture mixed back in.
  static final float MAX_LUMA_JUMP_PER_TICK = 0.22f;
  static final float JUMP_EASING_GAIN       = 2.5f;
  static final float MAX_SOFT_HOLD_PER_TICK = 0.75f;
  static final float SOFT_HOLD_FLOOR        = 0.02f;  // weaker holds are not worth a mix
  static final float TICK_SECONDS           = 1f / 60f;
  static final float LONGEST_STEP_SECONDS   = 1f / 15f;  // a hitch eases at most this much
  static final double NANOS_PER_SECOND_D    = 1e9;

  static final int ALPHA_LEVELS = 255;        // the GPU mixes in 8-bit steps
  static final int HISTORY_FRAMES = 64;       // shown-luma history, > 1/60 s even at 1000 fps
  static final float GAMMA_KNEE = 0.04045f;   // sRGB to linear light (IEC 61966-2-1)
  static final float GAMMA_LINEAR_SLOPE = 12.92f;
  static final float GAMMA_OFFSET = 0.055f;
  static final float GAMMA_EXPONENT = 2.4f;
  static final float RED_WEIGHT = 0.2126f, GREEN_WEIGHT = 0.7152f, BLUE_WEIGHT = 0.0722f; // relative luminance
  static final float LUMA_RED = 0.299f, LUMA_GREEN = 0.587f, LUMA_BLUE = 0.114f;          // Rec. 601, for the soft easing
  static final int CHANNEL_MAX = 255;
  static final long NEVER = Long.MIN_VALUE;

  final int width, height, pixelCount, tileCount;
  final int[] tileOfPixel;
  final int[] pixelsInTile;
  final float[] linearOf = new float[CHANNEL_MAX + 1];

  // Incoming probe, and the model of the probe of what is on screen.
  final int[] inRed, inGreen, inBlue;
  final int[] shownRed, shownGreen, shownBlue;

  // Tile measures for one candidate hold.
  final float[] tileLuminance, tileRedness;

  // Transition trackers: index tile for luminance, tileCount + tile for red.
  final int trackerCount;
  final float[] lowest, highest;      // range since the last transition
  final int[] direction;              // +1 last change was up, -1 down, 0 none yet
  final long[] transitionTimes;       // MAX_TRANSITIONS per tracker, ring
  final int[] nextSlot;

  final long[] historyNanos = new long[HISTORY_FRAMES];
  final float[] historyLuma = new float[HISTORY_FRAMES];
  int historyNewest = -1, historyCount = 0;

  boolean started = false;
  long lastNanos = 0;
  int lastHoldLevel = 0;
  boolean lastWasForced = false;      // diagnostic: the hard limit picked the hold

  FlashLimiter(int width, int height) {
    this.width = width;
    this.height = height;
    pixelCount = width * height;
    tileCount = TILE_COLUMNS * TILE_ROWS;
    tileOfPixel = new int[pixelCount];
    pixelsInTile = new int[tileCount];
    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++) {
        int tile = (y * TILE_ROWS / height) * TILE_COLUMNS + (x * TILE_COLUMNS / width);
        tileOfPixel[y * width + x] = tile;
        pixelsInTile[tile]++;
      }
    }
    for (int v = 0; v <= CHANNEL_MAX; v++) {
      double c = v / (double) CHANNEL_MAX;
      linearOf[v] = (float) (c <= GAMMA_KNEE ? c / GAMMA_LINEAR_SLOPE
                                             : Math.pow((c + GAMMA_OFFSET) / (1 + GAMMA_OFFSET), GAMMA_EXPONENT));
    }
    inRed = new int[pixelCount]; inGreen = new int[pixelCount]; inBlue = new int[pixelCount];
    shownRed = new int[pixelCount]; shownGreen = new int[pixelCount]; shownBlue = new int[pixelCount];
    tileLuminance = new float[tileCount];
    tileRedness = new float[tileCount];
    trackerCount = tileCount * 2;
    lowest = new float[trackerCount];
    highest = new float[trackerCount];
    direction = new int[trackerCount];
    transitionTimes = new long[trackerCount * MAX_TRANSITIONS];
    nextSlot = new int[trackerCount];
  }

  void reset() { started = false; }

  // Returns the hold as an 8-bit alpha level (0 = show the new frame as is,
  // 255 = show the previous picture again).
  int decide(int[] probePixels, long nowNanos) {
    if (probePixels == null || probePixels.length < pixelCount) return 0;
    for (int i = 0; i < pixelCount; i++) {
      int c = probePixels[i];
      inRed[i] = (c >> 16) & 0xff;
      inGreen[i] = (c >> 8) & 0xff;
      inBlue[i] = c & 0xff;
    }
    if (!started) {
      start(nowNanos);
      return 0;
    }

    float stepSeconds = (float) Math.min(Math.max((nowNanos - lastNanos) / NANOS_PER_SECOND_D, 0), LONGEST_STEP_SECONDS);
    lastNanos = nowNanos;

    // Soft: ease big jumps against what was shown 1/60 s ago. Checking
    // against a fixed time back (not the last frame) gives the same strength
    // per second at any frame rate.
    float jump = Math.abs(meanLuma(0) - shownLumaAgo(nowNanos, TICK_SECONDS));
    float over = Math.max(0, jump - MAX_LUMA_JUMP_PER_TICK);
    float holdPerTick = Math.min(1f, (float) Math.sqrt(over * JUMP_EASING_GAIN)) * MAX_SOFT_HOLD_PER_TICK;
    float softHold = holdPerTick <= 0 ? 0 : (float) Math.pow(holdPerTick, stepSeconds / TICK_SECONDS);
    if (softHold < SOFT_HOLD_FLOOR) softHold = 0;
    int level = Math.round(softHold * ALPHA_LEVELS);

    // Hard: no tile with a spent budget may change direction again.
    lastWasForced = false;
    if (!isSafe(level, nowNanos)) {
      lastWasForced = true;
      int unsafe = level, safe = ALPHA_LEVELS;   // full hold is always safe
      while (safe - unsafe > 1) {
        int mid = (safe + unsafe) / 2;
        if (isSafe(mid, nowNanos)) safe = mid; else unsafe = mid;
      }
      level = safe;
      // The search assumes safety grows with the hold; if this tile mix
      // breaks that, fall back to the always-safe full hold.
      if (!isSafe(level, nowNanos)) level = ALPHA_LEVELS;
    }

    commit(level, nowNanos);
    lastHoldLevel = level;
    return level;
  }

  void start(long nowNanos) {
    System.arraycopy(inRed, 0, shownRed, 0, pixelCount);
    System.arraycopy(inGreen, 0, shownGreen, 0, pixelCount);
    System.arraycopy(inBlue, 0, shownBlue, 0, pixelCount);
    measure(0);
    for (int k = 0; k < trackerCount; k++) {
      float v = trackerValue(k);
      lowest[k] = v; highest[k] = v; direction[k] = 0; nextSlot[k] = 0;
      for (int s = 0; s < MAX_TRANSITIONS; s++) transitionTimes[k * MAX_TRANSITIONS + s] = NEVER;
    }
    historyCount = 0; historyNewest = -1;
    pushHistory(nowNanos, meanLuma(0));
    lastNanos = nowNanos;
    lastHoldLevel = 0;
    started = true;
  }

  // Mixed channel value as the GPU writes it: 8-bit, rounded.
  int mix(int incoming, int shown, int level) {
    return (incoming * (ALPHA_LEVELS - level) + shown * level + ALPHA_LEVELS / 2) / ALPHA_LEVELS;
  }

  // Tile luminance and redness of the picture with this hold.
  void measure(int level) {
    for (int t = 0; t < tileCount; t++) { tileLuminance[t] = 0; tileRedness[t] = 0; }
    for (int i = 0; i < pixelCount; i++) {
      float r = linearOf[mix(inRed[i], shownRed[i], level)];
      float g = linearOf[mix(inGreen[i], shownGreen[i], level)];
      float b = linearOf[mix(inBlue[i], shownBlue[i], level)];
      int t = tileOfPixel[i];
      tileLuminance[t] += RED_WEIGHT * r + GREEN_WEIGHT * g + BLUE_WEIGHT * b;
      float sum = r + g + b;
      if (sum > 0 && r / sum >= SATURATED_RED_SHARE) tileRedness[t] += Math.max(0, (r - g - b) * RED_MEASURE_SCALE);
    }
    for (int t = 0; t < tileCount; t++) {
      tileLuminance[t] /= pixelsInTile[t];
      tileRedness[t] /= pixelsInTile[t];
    }
  }

  // Rec. 601 mean of the mixed picture, 0..1, for the soft easing.
  float meanLuma(int level) {
    double sum = 0;
    for (int i = 0; i < pixelCount; i++) {
      sum += LUMA_RED * mix(inRed[i], shownRed[i], level)
           + LUMA_GREEN * mix(inGreen[i], shownGreen[i], level)
           + LUMA_BLUE * mix(inBlue[i], shownBlue[i], level);
    }
    return (float) (sum / pixelCount / CHANNEL_MAX);
  }

  float trackerValue(int k) { return k < tileCount ? tileLuminance[k] : tileRedness[k - tileCount]; }
  float trackerSwing(int k) { return k < tileCount ? FLASH_LUMINANCE_SWING : RED_FLASH_SWING; }

  // +1 / -1 if value v makes a transition of at least swing, else 0.
  int transitionFor(int k, float v, float swing) {
    boolean up = v >= lowest[k] + swing, down = v <= highest[k] - swing;
    if (direction[k] > 0) return down ? -1 : 0;      // after a rise, only a fall counts
    if (direction[k] < 0) return up ? 1 : 0;         // after a fall, only a rise counts
    return up ? 1 : down ? -1 : 0;
  }

  int transitionsInWindow(int k, long nowNanos) {
    int count = 0;
    for (int s = 0; s < MAX_TRANSITIONS; s++) {
      long t = transitionTimes[k * MAX_TRANSITIONS + s];
      // <=: a transition exactly one second old still counts (closed window).
      if (t != NEVER && nowNanos - t <= FLASH_WINDOW_NANOS) count++;
    }
    return count;
  }

  boolean isSafe(int level, long nowNanos) {
    measure(level);
    for (int k = 0; k < trackerCount; k++) {
      if (transitionsInWindow(k, nowNanos) < MAX_TRANSITIONS) continue;   // budget left
      if (transitionFor(k, trackerValue(k), trackerSwing(k) * SPENT_SWING_SHARE) != 0) return false;
    }
    return true;
  }

  void commit(int level, long nowNanos) {
    measure(level);
    for (int k = 0; k < trackerCount; k++) {
      float v = trackerValue(k);
      int change = transitionFor(k, v, trackerSwing(k));
      if (change != 0) {
        transitionTimes[k * MAX_TRANSITIONS + nextSlot[k]] = nowNanos;
        nextSlot[k] = (nextSlot[k] + 1) % MAX_TRANSITIONS;
        direction[k] = change;
        lowest[k] = v; highest[k] = v;
      } else {
        lowest[k] = Math.min(lowest[k], v);
        highest[k] = Math.max(highest[k], v);
      }
    }
    for (int i = 0; i < pixelCount; i++) {
      shownRed[i] = mix(inRed[i], shownRed[i], level);
      shownGreen[i] = mix(inGreen[i], shownGreen[i], level);
      shownBlue[i] = mix(inBlue[i], shownBlue[i], level);
    }
    pushHistory(nowNanos, meanLuma(ALPHA_LEVELS));   // full hold = the shown picture just stored
  }

  void pushHistory(long nowNanos, float luma) {
    historyNewest = (historyNewest + 1) % HISTORY_FRAMES;
    historyNanos[historyNewest] = nowNanos;
    historyLuma[historyNewest] = luma;
    historyCount = Math.min(historyCount + 1, HISTORY_FRAMES);
  }

  // Shown luma at least secondsAgo old (the newest such), or the oldest kept.
  float shownLumaAgo(long nowNanos, float secondsAgo) {
    long limit = nowNanos - (long) (secondsAgo * NANOS_PER_SECOND_D);
    int idx = historyNewest;
    for (int n = 0; n < historyCount; n++) {
      if (historyNanos[idx] <= limit) return historyLuma[idx];
      if (n < historyCount - 1) idx = (idx - 1 + HISTORY_FRAMES) % HISTORY_FRAMES;
    }
    return historyLuma[idx];
  }
}
// ---- FlashLimiter: END ----
