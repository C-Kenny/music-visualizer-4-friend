import { app } from './app';
import { ADD, BLEND, HSB, PGraphics, RGB, int, max, min } from '../processing/index';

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
export class DropChoreographer {
  enabled = false;

  firedPointer = 0; // index into dropPredictor.majorDropTimes
  lastPositionMs = -1;
  lastSongNumber = -1;
  flashStrength = 0; // 0..1, decays each logic tick after a fire()
  // Scene colour for the current flash, sampled on its first drawn frame.
  // drawFlash() runs on every drawn frame (144 a second at 144 Hz); reading
  // the whole buffer back from the graphics card each time stalled the GPU
  // for the whole flash. One readback per drop is enough: the tint is meant
  // to match the scene as the drop lands.
  flashTint = 0;
  needsTint = true;

  static readonly SEEK_BACK_TOLERANCE_MS = 500; // small rewind = not a seek
  static readonly SEEK_FWD_JUMP_MS = 1500; // bigger than one frame's drift
  // update() runs once per 60 Hz logic tick (the tick loop in draw()), not
  // per drawn frame, so this is real time at any frame rate: 25 ticks, ~400 ms.
  static readonly FLASH_DECAY_PER_TICK = 0.04;

  toggle(): void {
    this.enabled = !this.enabled;
  }

  // Called once per 60 Hz logic tick from draw(), fed audio.getPosition().
  update(positionMs: number): void {
    if (this.flashStrength > 0) this.flashStrength = max(0, this.flashStrength - DropChoreographer.FLASH_DECAY_PER_TICK);
    if (!this.enabled || app.dropPredictor == null || !app.dropPredictor.isReady) {
      this.lastPositionMs = positionMs;
      return;
    }

    // New song scanned - reset tracking (every scan gets the next number).
    if (this.lastSongNumber !== app.dropPredictor.songNumber) {
      this.lastSongNumber = app.dropPredictor.songNumber;
      this.firedPointer = 0;
      this.lastPositionMs = -1;
    }

    const majors = app.dropPredictor.majorDropTimes;

    const seeked =
      this.lastPositionMs >= 0 &&
      (positionMs < this.lastPositionMs - DropChoreographer.SEEK_BACK_TOLERANCE_MS ||
        positionMs > this.lastPositionMs + DropChoreographer.SEEK_FWD_JUMP_MS);
    if (seeked) {
      // Resync instead of firing a backlog of queued flashes for everything
      // between the old and new position.
      this.firedPointer = 0;
      while (this.firedPointer < majors.length && majors[this.firedPointer] <= positionMs) this.firedPointer++;
    }

    while (this.firedPointer < majors.length && majors[this.firedPointer] <= positionMs) {
      this.fire();
      this.firedPointer++;
    }

    this.lastPositionMs = positionMs;
  }

  fire(): void {
    this.flashStrength = 1.0;
    this.needsTint = true;
  }

  static readonly COLOR_SAMPLE_STRIDE = 8; // subsample every Nth pixel when averaging scene color
  static readonly FLASH_SATURATION_BOOST = 1.4; // punch up saturation so the tint reads as a pulse, not a wash
  static readonly FLASH_BRIGHTNESS_MIN = 200; // floor brightness so a dark scene's flash still pops

  // Composite the flash into pg (expects pg mid-beginDraw, or handles its
  // own begin/end - see call site). Tinted to the scene's own dominant hue
  // (sampled from pg itself, pre-flash) instead of a flat white - reads as
  // an intensity pulse of whatever's already on screen rather than a
  // jarring white-out. ADD blend so it still layers as a bright pulse.
  drawFlash(pg: PGraphics): void {
    if (this.flashStrength <= 0.01) return;
    if (this.needsTint) {
      this.flashTint = this.sampleDominantColor(pg);
      this.needsTint = false;
    }
    const tint = this.flashTint;
    pg.blendMode(ADD);
    pg.noStroke();
    pg.fill(app.g.red(tint), app.g.green(tint), app.g.blue(tint), this.flashStrength * 160);
    pg.rect(0, 0, pg.width, pg.height);
    pg.blendMode(BLEND);
  }

  // Average the scene buffer's pixels (subsampled for speed) and push the
  // result to a punchy hue/brightness so the flash still reads as a hit
  // rather than disappearing into an already-saturated frame.
  sampleDominantColor(pg: PGraphics): number {
    pg.loadPixels();
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let i = 0; i < pg.pixels.length; i += DropChoreographer.COLOR_SAMPLE_STRIDE) {
      const c = pg.pixels[i];
      rSum += (c >> 16) & 0xff;
      gSum += (c >> 8) & 0xff;
      bSum += c & 0xff;
      count++;
    }
    if (count === 0) return app.g.color(255);

    app.g.colorMode(RGB, 255);
    const avg = app.g.color(int(rSum / count), int(gSum / count), int(bSum / count));
    app.g.colorMode(HSB, 360, 100, 100);
    const h = app.g.hue(avg);
    const s = app.g.saturation(avg);
    const b = app.g.brightness(avg);
    const punched = app.g.color(
      h,
      min(100, s * DropChoreographer.FLASH_SATURATION_BOOST),
      max((DropChoreographer.FLASH_BRIGHTNESS_MIN / 255.0) * 100, b),
    );
    app.g.colorMode(RGB, 255);
    return punched;
  }
}
