/**
 * SpeedTestMode - hooks for scripts/test/speed-test.sh. Everything here does
 * nothing unless MV_FIXED_FPS is set (see FrameClock.pde), so normal runs and
 * shows are unchanged.
 *
 * The speed test renders one scene twice, at a pretend 60 fps and a pretend
 * 144 fps, saves the scene picture at the same pretend moments and compares
 * them. A scene that moves by elapsed time looks the same in both; a scene
 * that still moves "per frame" runs 2.4 times further at 144 fps.
 *
 * For the two runs to be comparable everything a scene reads must follow
 * pretend time, not the wall clock:
 *   - audio: a synthetic test signal (the idle pulse) indexed by logic tick,
 *     fed to all analysis instead of the song (feedTestSignal)
 *   - millis(): pretend milliseconds (override at the bottom of this file)
 *   - the beat clock: pretend tick time (BeatClockDetect.secondsSinceStart)
 *   - random()/noise(): seeded when the scene starts (FrameClock)
 *   - logic ticks: counted from the draw number (FrameClock)
 *   - the idle param autopilot is off (it counts frames, and uses random())
 * System.nanoTime() cannot be faked: a scene timing itself with it moves by
 * real time, which in test mode is meaningless. frame-lint.py points those out.
 *
 * Environment (set by speed-test.sh):
 *   MV_SPEED_CAPTURE_DIR      folder for the captured PNGs; unset = no capture
 *   MV_SPEED_CAPTURE_SECONDS  pretend seconds to capture at, e.g. "2.25,4.25"
 *   MV_FORCE_EVERY_FRAME=1    draw the scene on every frame even if it has not
 *                             opted in (shows what an unconverted scene would do)
 *   MV_CAPTURE_HIDE_HUD=1     no scene HUD panel, scene readouts (hudAllowed())
 *                             or song name in the picture (set by capture-scene.sh
 *                             and screenshot.sh; see CaptureSong.pde)
 * After the last capture the sketch quits.
 */

final String SPEED_CAPTURE_DIR_ENV     = "MV_SPEED_CAPTURE_DIR";
final String SPEED_CAPTURE_SECONDS_ENV = "MV_SPEED_CAPTURE_SECONDS";
final String FORCE_EVERY_FRAME_ENV     = "MV_FORCE_EVERY_FRAME";
final String CAPTURE_HIDE_HUD_ENV      = "MV_CAPTURE_HIDE_HUD";
// Midway between beats of the 120 BPM test pulse (a beat every 0.5 s). A
// capture on a beat tick magnifies a harmless one-tick offset: the 60 fps run
// has already drawn 1/60 s past the beat, the 144 fps run only 1/144 s.
final String SPEED_DEFAULT_CAPTURE_SECONDS = "2.25,4.25,6.25,8.25";

// Field values are read from the environment only; whether test mode is on
// is asked of frameClock when used, so the order the two globals are created
// in does not matter.
class SpeedTestMode {
  final boolean forceEveryFrameWanted = "1".equals(System.getenv(FORCE_EVERY_FRAME_ENV));
  final boolean hideHudWanted = "1".equals(System.getenv(CAPTURE_HIDE_HUD_ENV));
  final String captureDir = System.getenv(SPEED_CAPTURE_DIR_ENV);
  float[] captureSeconds = new float[0];
  int nextCapture = 0;
  boolean preparedOnce = false;
  PretendTimeAudioBuffer testSignal;

  SpeedTestMode() {
    if (captureDir == null) return;
    String wanted = System.getenv(SPEED_CAPTURE_SECONDS_ENV);
    if (wanted == null || wanted.trim().isEmpty()) wanted = SPEED_DEFAULT_CAPTURE_SECONDS;
    captureSeconds = sort(parseFloat(splitTokens(wanted, ", ")));
    new java.io.File(captureDir).mkdirs();
    println("[SPEEDTEST] capturing at " + join(str(captureSeconds), ",") + " s into " + captureDir
            + (forceEveryFrameWanted ? " (every scene drawn every frame)" : ""));
  }

  boolean active() { return frameClock != null && frameClock.isFixed(); }

  boolean forcesEveryFrame() { return forceEveryFrameWanted && active(); }

  // sceneHUD() and drawSongNameOnScreen() skip drawing: a critic judging the
  // picture sees the scene, not its readout or the song's name.
  boolean hidesHud() { return hideHudWanted && active(); }

  // Once per logic tick, right before audio.forward(): all analysis listens to
  // the test signal at this tick's pretend time instead of the song.
  void feedTestSignal(Audio audio) {
    if (!active() || audio == null || audio.fft == null) return;
    if (!preparedOnce) {
      preparedOnce = true;
      if (paramAutoPilot != null) paramAutoPilot.enabled = false;
    }
    int sampleCount = audio.fft.timeSize();
    float sampleRate = audio.fft.getBandWidth() * sampleCount;  // FFT band width = rate / size
    if (testSignal == null || testSignal.samples.length != sampleCount) testSignal = new PretendTimeAudioBuffer(sampleCount);
    // capture-scene.sh can swap the pulse for a real song (CaptureSong.pde).
    if (captureSong.wanted()) {
      if (!captureSong.ensureLoaded(audio.minim)) return;
      captureSong.fillAt(testSignal.samples, sampleCount, sampleRate, frameClock.pretendTickSeconds());
    } else {
      audio.fillIdlePulseAt(testSignal.samples, sampleCount, sampleRate, frameClock.pretendTickSeconds());
    }
    // A scene that brings its own analysis audio (InstrumentLabScene) keeps it.
    if (audio.analysisOverride == null || audio.analysisOverride == testSignal) {
      audio.analysisOverride = testSignal;
      audio.analysisOverrideSampleRate = sampleRate;
    }
  }

  // Once per draw, after the scene has drawn: save the scene picture when a
  // capture moment is reached. Pretend time, so the save may take as long as
  // it likes.
  void afterDraw(PGraphics scenePicture) {
    if (!active() || captureDir == null || nextCapture >= captureSeconds.length) return;
    long captureAtDraw = Math.round((double) captureSeconds[nextCapture] * frameClock.fixedFps);
    if (frameClock.pretendDraws < captureAtDraw) return;
    String file = captureDir + "/" + nf(captureSeconds[nextCapture], 2, 2) + "s.png";
    scenePicture.save(file);
    println("[SPEEDTEST] captured " + file + " at draw " + frameClock.pretendDraws);
    nextCapture++;
    if (nextCapture >= captureSeconds.length) {
      println("[SPEEDTEST] done");
      exit();
    }
  }
}

SpeedTestMode speedTest = new SpeedTestMode();

// False while a capture wants the scene picture only (capture-scene.sh,
// scripts/docker.sh screenshot). Scenes that draw their own readout (title,
// key help, values) skip it when this is false, like sceneHUD() does, so a
// shared screenshot shows no text. Always true in normal runs and shows.
boolean hudAllowed() {
  return !speedTest.hidesHud();
}

// A plain sample buffer the analysis reads like a live input.
class PretendTimeAudioBuffer implements AudioBuffer {
  final float[] samples;
  PretendTimeAudioBuffer(int sampleCount) { samples = new float[sampleCount]; }
  int size() { return samples.length; }
  float get(int i) { return samples[i]; }
  float level() {
    float sumOfSquares = 0;
    for (float s : samples) sumOfSquares += s * s;
    return sqrt(sumOfSquares / samples.length);
  }
  float[] toArray() { return samples.clone(); }
}

// Test mode: scenes that time themselves with millis() get pretend time.
public int millis() {
  if (frameClock != null && frameClock.isFixed()) return frameClock.pretendMillis();
  return super.millis();
}
