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
 *   Y / u    show or hide the caption
 *   knobs    spin speed, tilt, camera distance, plankton and jellyfish
 *
 * The scene only does what a shader cannot: it adds up the spin angle
 * (a shader has no memory between frames) and runs the caption.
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
  // The caption shows one biology note for this long before the next.
  final float CAPTION_NOTE_SECONDS = 9.0;
  final float CAPTION_FADE_SECONDS = 1.2;

  float spin = 0;                 // how far the globe has turned, in radians
  int   focusedCoast = -1;        // -1 = free spinning, otherwise a coast number
  boolean showCaption = true;

  SceneParam pSpin  = new SceneParam("spin",     "Spin Speed",             0.0, 3.0, 1.0);
  SceneParam pTilt  = new SceneParam("tilt",     "Tilt (degrees)",       -30.0, 60.0, 18.0);
  SceneParam pDist  = new SceneParam("distance", "Camera Distance",        2.0, 6.0, 3.2);
  SceneParam pLife  = new SceneParam("life",     "Jellyfish and Plankton", 0.0, 2.0, 1.0);
  SceneParam[] params = { pSpin, pTilt, pDist, pLife };
  // Only the knobs the shader itself reads.
  SceneParam[] shaderParams = { pLife };

  void onEnter() {
    shader = loadShader("shaders/globe_coasts.glsl");
    if (!atlasReady) {
      // Built once. Takes a fraction of a second, so it happens on first entry
      // and not on every scene change.
      atlas.loadFolder(dataPath("coasts"));
      atlas.buildAtlas();
      atlasReady = true;
      if (!atlas.coasts.isEmpty()) spin = -radians(atlas.coasts.get(0).globeLon);
    }
    canvas.restartClock();
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    if (shader == null) onEnter();
    if (frameClock.isFixed()) waitForCoastMapsInTestMode();

    // FrameClock measures the frame in nanoseconds: whole milliseconds
    // would flip between 6 and 7 at 144 fps and make the spin stutter.
    float frameSeconds = min(frameClock.frameSeconds, MAX_FRAME_SECONDS);
    advanceSpin(frameSeconds);

    float tilt = radians(pTilt.value);
    shader.set("u_spin", cos(spin), sin(spin));
    shader.set("u_tilt", cos(tilt), sin(tilt));
    shader.set("u_camDist", pDist.value);
    atlas.applyTo(shader);

    pg.background(0);
    canvas.draw(pg, shader, shaderParams);

    if (showCaption) drawCaption(pg);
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
      spin += frameSeconds * pSpin.value * (BASE_SPIN_PER_SECOND + BASS_SPIN_BOOST * canvas.smoothBass);
    }
  }

  // Name of the coast facing us, and one of its biology notes that fades
  // in and out. Notes advance with the clock, so the caption never needs
  // to remember anything between frames.
  void drawCaption(PGraphics pg) {
    int coastNumber = atlas.facingCoast(spin);
    if (coastNumber < 0) return;
    Coast coast = atlas.coasts.get(coastNumber);
    if (coast.notes.isEmpty()) return;

    float seconds = millis() / 1000.0;
    int noteNumber = int(seconds / CAPTION_NOTE_SECONDS) % coast.notes.size();
    float secondsIntoNote = seconds % CAPTION_NOTE_SECONDS;
    float fadeIn  = constrain(secondsIntoNote / CAPTION_FADE_SECONDS, 0, 1);
    float fadeOut = constrain((CAPTION_NOTE_SECONDS - secondsIntoNote) / CAPTION_FADE_SECONDS, 0, 1);
    float visible = min(fadeIn, fadeOut);

    float margin = pg.height * 0.04;
    float nameSize = pg.height * 0.032;
    float noteSize = pg.height * 0.022;
    pg.pushStyle();
    pg.textAlign(LEFT, TOP);
    pg.textSize(nameSize);
    pg.fill(0, 0, 0, 160);
    pg.text(coast.name, margin + 2, margin + 2);
    pg.fill(235, 245, 255, 230);
    pg.text(coast.name, margin, margin);
    pg.textSize(noteSize);
    float noteWidth = pg.width * 0.46;
    pg.fill(0, 0, 0, 140 * visible);
    pg.text(coast.notes.get(noteNumber), margin + 1, margin + nameSize * 1.3 + 1, noteWidth, noteSize * 3.2);
    pg.fill(220, 235, 250, 220 * visible);
    pg.text(coast.notes.get(noteNumber), margin, margin + nameSize * 1.3, noteWidth, noteSize * 3.2);
    pg.popStyle();
  }

  void focusNextCoast() {
    if (atlas.coasts.isEmpty()) return;
    // From free spin, focus the coast already facing us; otherwise step on.
    focusedCoast = (focusedCoast < 0) ? atlas.facingCoast(spin) : (focusedCoast + 1) % atlas.coasts.size();
  }

  SceneParam[] getParams() { return params; }

  void applyController(Controller c) {
    if (c.aJustPressed) focusNextCoast();
    if (c.bJustPressed) focusedCoast = -1;
    if (c.yJustPressed) showCaption = !showCaption;
  }

  void handleKey(char k) {
    if (k == 'f' || k == 'F') focusNextCoast();
    else if (k == 'r' || k == 'R') focusedCoast = -1;
    else if (k == 'u' || k == 'U') showCaption = !showCaption;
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
      new ControllerLayout("Y Button", "Show / hide caption")
    };
  }
}
