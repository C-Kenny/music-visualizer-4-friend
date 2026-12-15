/**
 * DropChoreographer
 *
 * Consumes DropPredictor's pre-scanned drop timestamps and fires a global,
 * whole-screen flash the instant playback crosses each predicted major
 * drop - for EVERY scene, not just the couple that already read
 * DropPredictor's output directly (AutoSwitcher/AudioAnalyser/HourglassScene/
 * ParalyzedScene). DropPredictor stays focused on analysis only; this class
 * is a separate consumer, same separation of concerns those already follow.
 *
 * Toggle with 'z' - OFF by default. First cut was a plain white full-screen
 * flash; user found it too jarring on every scene. Kept the trigger/timing
 * machinery (it's sound - correctly resyncs on seeks, decays cleanly) but
 * disabled the effect pending a less blunt replacement (color-matched
 * flash, radial shockwave, PostFX burst, or a kinetic punch instead of a
 * luminance spike - see documentation/production_readiness_for_live_shows.md).
 *
 * Drawn into toDisplay by the caller BEFORE the window blit and
 * strobeSafety.maybeDampen() - see Music_Visualizer_CK.pde's draw() - so
 * whatever effect eventually replaces the flash gets the same luma-jump/
 * flash-rate safety cap every other bright moment in the app already gets.
 */
class DropChoreographer {
  boolean enabled = false;

  int    firedPointer   = 0;     // index into dropPredictor.majorDropTimes
  int    lastPositionMs = -1;
  String lastSongPath   = null;
  float  flashStrength  = 0;     // 0..1, decays each logic tick after a fire()
  // Scene colour for the current flash, sampled on its first drawn frame.
  // drawFlash() runs on every drawn frame (144 a second at 144 Hz); reading
  // the whole buffer back from the graphics card each time stalled the GPU
  // for the whole flash. One readback per drop is enough: the tint is meant
  // to match the scene as the drop lands.
  color  flashTint      = 0;
  boolean needsTint     = true;

  static final int   SEEK_BACK_TOLERANCE_MS = 500;   // small rewind = not a seek
  static final int   SEEK_FWD_JUMP_MS       = 1500;  // bigger than one frame's drift
  // update() runs once per 60 Hz logic tick (the tick loop in draw()), not
  // per drawn frame, so this is real time at any frame rate: 25 ticks, ~400 ms.
  static final float FLASH_DECAY_PER_TICK   = 0.04;

  void toggle() { enabled = !enabled; }

  // Called once per 60 Hz logic tick from draw(), fed audio.getPosition().
  void update(int positionMs) {
    if (flashStrength > 0) flashStrength = max(0, flashStrength - FLASH_DECAY_PER_TICK);
    if (!enabled || dropPredictor == null || !dropPredictor.isReady) {
      lastPositionMs = positionMs;
      return;
    }

    // New song scanned - reset tracking (songPath is reassigned wholesale by
    // DropPredictor.scan(), so a reference/equals mismatch means a new track).
    if (lastSongPath == null || !lastSongPath.equals(dropPredictor.songPath)) {
      lastSongPath   = dropPredictor.songPath;
      firedPointer   = 0;
      lastPositionMs = -1;
    }

    ArrayList<Float> majors = dropPredictor.majorDropTimes;

    boolean seeked = lastPositionMs >= 0 && (
      positionMs < lastPositionMs - SEEK_BACK_TOLERANCE_MS ||
      positionMs > lastPositionMs + SEEK_FWD_JUMP_MS
    );
    if (seeked) {
      // Resync instead of firing a backlog of queued flashes for everything
      // between the old and new position.
      firedPointer = 0;
      while (firedPointer < majors.size() && majors.get(firedPointer) <= positionMs) firedPointer++;
    }

    while (firedPointer < majors.size() && majors.get(firedPointer) <= positionMs) {
      fire();
      firedPointer++;
    }

    lastPositionMs = positionMs;
  }

  void fire() {
    flashStrength = 1.0;
    needsTint     = true;
  }

  static final int   COLOR_SAMPLE_STRIDE   = 8;    // subsample every Nth pixel when averaging scene color
  static final float FLASH_SATURATION_BOOST = 1.4; // punch up saturation so the tint reads as a pulse, not a wash
  static final float FLASH_BRIGHTNESS_MIN   = 200; // floor brightness so a dark scene's flash still pops

  // Composite the flash into pg (expects pg mid-beginDraw, or handles its
  // own begin/end - see call site). Tinted to the scene's own dominant hue
  // (sampled from pg itself, pre-flash) instead of a flat white - reads as
  // an intensity pulse of whatever's already on screen rather than a
  // jarring white-out. ADD blend so it still layers as a bright pulse.
  void drawFlash(PGraphics pg) {
    if (flashStrength <= 0.01) return;
    if (needsTint) { flashTint = sampleDominantColor(pg); needsTint = false; }
    color tint = flashTint;
    pg.blendMode(ADD);
    pg.noStroke();
    pg.fill(red(tint), green(tint), blue(tint), flashStrength * 160);
    pg.rect(0, 0, pg.width, pg.height);
    pg.blendMode(BLEND);
  }

  // Average the scene buffer's pixels (subsampled for speed) and push the
  // result to a punchy hue/brightness so the flash still reads as a hit
  // rather than disappearing into an already-saturated frame.
  color sampleDominantColor(PGraphics pg) {
    pg.loadPixels();
    long rSum = 0, gSum = 0, bSum = 0;
    int  count = 0;
    for (int i = 0; i < pg.pixels.length; i += COLOR_SAMPLE_STRIDE) {
      color c = pg.pixels[i];
      rSum += (c >> 16) & 0xFF;
      gSum += (c >> 8)  & 0xFF;
      bSum += c & 0xFF;
      count++;
    }
    if (count == 0) return color(255);

    colorMode(RGB, 255);
    color avg = color(rSum / count, gSum / count, bSum / count);
    colorMode(HSB, 360, 100, 100);
    float h = hue(avg), s = saturation(avg), b = brightness(avg);
    color punched = color(h, min(100, s * FLASH_SATURATION_BOOST), max(FLASH_BRIGHTNESS_MIN / 255.0 * 100, b));
    colorMode(RGB, 255);
    return punched;
  }
}
