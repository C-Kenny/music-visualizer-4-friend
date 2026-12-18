// One frozen GPU snapshot and one live scene. Composite before safety,
// recording and overlays so the HUD stays legible throughout the switch.
class TransitionEngine {
  final String[] names = {"Fade", "Ripple", "Collapse", "Mirrors", "Colour", "Portal", "Shatter", "Cut"};
  int selected, active;
  int previous = -1;
  float duration;
  PGraphics outputBuffer;
  PShader effect;
  boolean failed;

  void cycle() {
    selected = (selected + 1) % names.length;
    println("[transition] " + names[selected] + " (Shift+F2 returns to previous scene)");
  }

  boolean gentle() {
    return config.HEADACHE_FREE_MODE || (strobeSafety != null && strobeSafety.enabled);
  }

  boolean start() {
    previous = config.STATE;
    active = gentle() ? 0 : selected;
    duration = CROSSFADE_SECONDS;
    if (active == 7) return false;
    if (active > 0 && analyzer != null && analyzer.hasTempo && analyzer.bpm > 0)
      duration = constrain(120.0 / analyzer.bpm, 0.45, 2.0);
    return true;
  }

  PGraphics compose(PGraphics incoming, boolean tick) {
    if (!crossfadeActive) return incoming;
    long now = frameNanos();
    if (crossfadeLastNanos >= 0)
      crossfadeSeconds += min((now - crossfadeLastNanos) / NANOS_PER_SECOND, LONGEST_FRAME_SECONDS);
    crossfadeLastNanos = now;
    float t = crossfadeSeconds / duration;
    if (t >= 1 || (active == 0 && tick && !gentle() && audio.beat.isOnset() && t > 0.5)) {
      crossfadeActive = false;
      return incoming;
    }
    if (gentle()) active = 0;
    if (outputBuffer == null || outputBuffer.width != width || outputBuffer.height != height) {
      outputBuffer = createGraphics(width, height, P2D);
      outputBuffer.noSmooth();
    }
    PGraphics pg = outputBuffer;
    pg.beginDraw();
    try {
      pg.blendMode(REPLACE);
      if (active > 0 && !failed) {
        try {
          if (effect == null) effect = loadShader("transition.glsl");
          effect.set("outgoing", crossfadeBuffer);
          effect.set("mode", active);
          effect.set("progress", t);
          effect.set("aspect", (float)width / height);
          pg.shader(effect);
          pg.image(incoming, 0, 0, width, height);
          pg.resetShader();
          return pg;
        } catch (RuntimeException err) {
          failed = true;
          pg.resetShader();
          logSubsystemCrash("transition", err);
        }
      }
      pg.image(incoming, 0, 0, width, height);
      pg.blendMode(BLEND);
      pg.tint(255, 255 * (1 - t));
      pg.image(crossfadeBuffer, 0, 0, width, height);
      pg.noTint();
      return pg;
    } finally {
      pg.endDraw();
    }
  }
}
