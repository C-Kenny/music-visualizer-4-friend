/**
 * CoastGlobeScene - a slowly spinning planet that has only two coasts.
 *
 * Each coast is a data file in data/coasts/ (outline, colours, kelp and
 * jellyfish amounts, biology notes). CoastAtlas turns those files into a
 * distance-to-shore picture and data/shaders/globe_coasts.glsl draws the
 * planet from it. To add or change a coast, edit its JSON file; no code.
 *
 * What the music does:
 *   bass     the rings of swell leaving the shore, the caustic glow, the
 *            atmosphere haze, and a little extra spin
 *   mid      how fast the swell rings travel
 *   high     the sparkle of the plankton and the glint on the water
 *   beat     jellyfish bells swell, the surf line brightens
 *
 * Controls:
 *   A / f    turn to face the next coast and stay there
 *   B / r    go back to spinning
 *   Y / u    dive off the facing coast into its reef
 *   knobs    spin speed, tilt, camera distance, plankton and jellyfish
 *
 * The scene drives the camera approach and adds up the spin angle
 * (a shader has no memory between frames).
 */
class CoastGlobeScene implements IScene {
  PShader shader;
  ShaderCanvas canvas = new ShaderCanvas();
  CoastAtlas atlas = new CoastAtlas();
  boolean atlasReady = false;

  // Spin speed in radians per second at the speed knob's default: one turn in
  // about 40 seconds. Bass adds a gentle push on top.
  final float BASE_SPIN_PER_SECOND = 0.16;
  final float BASS_SPIN_BOOST      = 0.12;
  // How quickly the globe turns to face a coast when focusing (0..1 per 60 fps frame).
  final float FOCUS_EASE_PER_FRAME = 0.04;
  // Longest slice of time we add up, so a hiccup cannot spin the globe wildly.
  final float MAX_FRAME_SECONDS    = 0.1;
  float spin = 0;                 // how far the globe has turned, in radians
  int   focusedCoast = -1;        // -1 = free spinning, otherwise a coast number
  int diveTarget = -1;
  float diveTime, startSpin, turnToWater, waterTilt;
  final float DIVE_SECONDS = 3.6;

  SceneParam pSpin  = new SceneParam("spin",     "Spin Speed",             0.0, 3.0, 1.0);
  SceneParam pTilt  = new SceneParam("tilt",     "Tilt (degrees)",       -30.0, 60.0, 0.0);
  SceneParam pDist  = new SceneParam("distance", "Camera Distance",        2.0, 6.0, 3.2);
  SceneParam pLife  = new SceneParam("life",     "Jellyfish and Plankton", 0.0, 2.0, 1.0);
  SceneParam[] params = { pSpin, pTilt, pDist, pLife };
  // Only the knobs the shader itself reads.
  SceneParam[] shaderParams = { pLife };

  void onEnter() {
    if (shader == null) shader = loadShader("shaders/globe_coasts.glsl");   // once, not per visit
    if (!atlasReady) {
      // Built once. Takes a fraction of a second, so it happens on first entry
      // and not on every scene change.
      atlas.loadFolder(dataPath("coasts"));
      atlas.buildAtlas();
      atlasReady = true;
      if (!atlas.coasts.isEmpty()) spin = -radians(atlas.coasts.get(0).globeLon);
    }
    canvas.pinnedStep = 0;  // Preserve island detail at display resolution.
    canvas.restartClock();
  }

  void onExit() { diveTarget = -1; }

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    if (shader == null) onEnter();
    if (frameClock.isFixed()) waitForCoastMapsInTestMode();

    // FrameClock measures the frame in nanoseconds: whole milliseconds
    // would flip between 6 and 7 at 144 fps and make the spin stutter.
    float frameSeconds = min(frameClock.frameSeconds, MAX_FRAME_SECONDS);
    float tilt = radians(pTilt.value);
    float distance = pDist.value;
    float dive = 0;
    if (diveTarget < 0) {
      advanceSpin(frameSeconds);
    } else {
      diveTime += frameSeconds;
      dive = min(1, diveTime / DIVE_SECONDS);
      // Turn while still in orbit, then close the remaining altitude exponentially.
      float align = smoothRamp(min(1, dive / .76));
      spin = startSpin + turnToWater * align;
      tilt = lerp(tilt, waterTilt, align);
      float approach = smoothRamp(max(0, (dive - .22) / .78));
      distance = 1 + exp(lerp(log(distance - 1), log(.012), approach));
    }
    shader.set("u_dive", dive);
    shader.set("u_spin", cos(spin), sin(spin));
    shader.set("u_tilt", cos(tilt), sin(tilt));
    shader.set("u_camDist", distance);
    atlas.applyTo(shader);

    pg.background(0);
    canvas.draw(pg, shader, shaderParams);

    if (dive >= 1 && pendingScene < 0) {
      switchScene(diveTarget);
      // The descent already set the timing. Let the post-draw queue take
      // its usual snapshot this frame, even on a silent input.
      if (pendingScene == diveTarget) pendingFrameCount = MAX_BEAT_WAIT;
      diveTarget = -1;
    }
  }

  // Speed test only (MV_FIXED_FPS): the coast maps are built on a background
  // thread by the wall clock, so without this the 60 fps run (fewer draws,
  // less real time) shows plain ocean at 2 s while the 144 fps run already
  // shows the coasts. Pretend time stands still while we wait, so both runs
  // start with finished maps. Real runs never wait (see CoastAtlas.buildAtlas).
  final int TEST_MODE_MAP_WAIT_LIMIT_MS = 60000;
  final int TEST_MODE_MAP_POLL_MS = 50;
  boolean coastMapsWaitedFor = false;

  void waitForCoastMapsInTestMode() {
    if (coastMapsWaitedFor || !atlasReady) return;
    coastMapsWaitedFor = true;
    long gaveUpAt = System.currentTimeMillis() + TEST_MODE_MAP_WAIT_LIMIT_MS;
    while (atlas.finishedPixels == null && System.currentTimeMillis() < gaveUpAt) {
      try { Thread.sleep(TEST_MODE_MAP_POLL_MS); } catch (InterruptedException stopped) { return; }
    }
  }

  // Turn the globe: either ease toward a chosen coast, or spin freely.
  void advanceSpin(float frameSeconds) {
    boolean haveFocus = focusedCoast >= 0 && focusedCoast < atlas.coasts.size();
    if (haveFocus) {
      // A coast faces the camera when spin = -its longitude. Take the short way round.
      float target = -radians(atlas.coasts.get(focusedCoast).globeLon);
      float shortestWay = atan2(sin(target - spin), cos(target - spin));
      spin += shortestWay * ease(FOCUS_EASE_PER_FRAME);
    } else {
      float dwell = .34 + 1.7 * sq(sin(spin));
      spin += dwell * frameSeconds * pSpin.value * (BASE_SPIN_PER_SECOND + BASS_SPIN_BOOST * canvas.smoothBass);
    }
  }

  float smoothRamp(float t) { return t*t*(3-2*t); }

  void startDive() {
    if (diveTarget >= 0 || pendingScene >= 0 || SMOKE_TEST_MODE) return;
    int index = focusedCoast >= 0 ? focusedCoast : atlas.facingCoast(spin);
    if (index < 0) return;
    Coast coast = atlas.coasts.get(index);
    int target = sceneIdFromKey(coast.reefScene);
    if (target < 0 || !(scenes[target] instanceof UnderwaterReefScene)
        || (sceneGuard != null && sceneGuard.isBlacklisted(target))) return;
    if (config.HEADACHE_FREE_MODE || (strobeSafety != null && strobeSafety.enabled)) {
      switchScene(target);
      return;
    }
    float x = coast.diveX * sin(coast.patchRadians);
    float y = coast.diveY * sin(coast.patchRadians);
    float z = sqrt(max(0, 1-x*x-y*y));
    float lat = radians(coast.globeLat);
    waterTilt = asin(constrain(y*cos(lat)+z*sin(lat), -1, 1));
    float goal = -radians(coast.globeLon) - atan2(x, z*cos(lat)-y*sin(lat));
    startSpin = spin;
    turnToWater = atan2(sin(goal-spin), cos(goal-spin));
    diveTime = 0;
    diveTarget = target;
  }

  void focusNextCoast() {
    if (atlas.coasts.isEmpty()) return;
    // From free spin, focus the coast already facing us; otherwise step on.
    focusedCoast = (focusedCoast < 0) ? atlas.facingCoast(spin) : (focusedCoast + 1) % atlas.coasts.size();
  }

  SceneParam[] getParams() { return params; }

  void applyController(Controller c) {
    if (diveTarget >= 0) return;
    if (c.aJustPressed) focusNextCoast();
    if (c.bJustPressed) focusedCoast = -1;
    if (c.yJustPressed) startDive();
  }

  void handleKey(char k) {
    if (diveTarget >= 0) return;
    if (k == 'f' || k == 'F') focusNextCoast();
    else if (k == 'r' || k == 'R') focusedCoast = -1;
    else if (k == 'u' || k == 'U') startDive();
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Coast Globe ===",
      "// drawn at " + int(canvas.currentScale() * 100) + "% size, one pass per pixel",
      "hit   = ray-sphere: t = -b - sqrt(b*b - c)",
      "map   = (g.east, g.north) / sin(patchRadius)",
      "sdf   = distance to shore: sea +, land -, shore 0",
      "swell = sin(38 sdf - time)   kelp = band(sdf)",
      "bass: swell, haze   mid: swell speed   high: sparkle",
      "data/coasts/*.json - edit a coast, no code"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("A Button", "Face the next coast"),
      new ControllerLayout("B Button", "Spin freely again"),
      new ControllerLayout("Y Button", "Dive into reef")
    };
  }
}
