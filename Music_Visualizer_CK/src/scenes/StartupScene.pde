// Startup screen: the emblem from the loading card, moving gently with the
// music, beside a short settings menu. Shown once at launch for new users;
// power users turn it off ("Show at launch: No", or STARTUP_SCREEN in the web
// flags) and go straight to the visuals. Never shown for a show.sh restart,
// a smoke or test run, dev mode or .devscene. MV_STARTUP_SCREEN=1 forces it
// on (to try it in dev), =0 forces it off.
// Not in rotation: LB/RB, the number keys and the auto switcher skip it.
class StartupScene implements IScene {
  final Emblem mark = new Emblem();
  final color BACKDROP = #636162;   // the loading card's grey, so one fades into the other
  final color TEXT = #DDDBDC;       // the emblem's light grey
  final color ACCENT = #9B3232;     // the emblem's red

  // Menu rows, top to bottom.
  static final int ROW_START = 0, ROW_MUSIC = 1, ROW_FIRST_SCENE = 2, ROW_SETTINGS = 3;
  final String[] ROW_NAMES = { "Start", "Music", "First scene", "Settings" };
  int row = ROW_START;

  // First scene choices: "Random", then the rotation in its usual order.
  static final int RANDOM_CHOICE = 0;
  IntList firstSceneChoices = new IntList();
  int firstSceneChoice = 1;   // the first scene of the rotation

  // Motion, all by elapsed time. Kept small: it is a menu, not a show.
  float seconds;
  float bass, mid, high;           // smoothed analyzer bands
  final float BAND_SMOOTHING = 6;  // per second
  final float ROTOR_TURNS_PER_SECOND = 0.03f;
  final float ROTOR_BEAT_NUDGE = 0.05f;   // extra radians on each beat, eased out
  float beatNudge;
  final float POINT_SWAY = 0.035f;        // radians the four points sway
  final float POINT_SWAY_SECONDS = 9;
  final float BASS_SPREAD = 2.4f;         // emblem units the points open on bass
  final int RING_DOTS = 96;
  float rowHighlight;                     // eased row position for the highlight bar

  // Row boxes as fractions of the picture, for the mouse.
  float[] rowTop = new float[ROW_NAMES.length], rowBottom = new float[ROW_NAMES.length];
  float menuBoxLeft, menuBoxRight;
  float valueSplit;   // clicks left of this (fraction of the width) step back

  boolean inRotation() { return false; }
  boolean rendersEveryFrame() { return true; }
  boolean claimsDpad() { return true; }
  // Arrows and Enter drive the menu (elsewhere they skip and set volume).
  // Tab, the number keys and ' (music source) stay global on purpose.
  boolean claimsKey(char k) {
    if (songBrowser.isOpen) return songBrowser.claimsKey(k);
    if (settingsPage.isOpen) return settingsPage.claimsKey(k);
    if (k == ENTER || k == RETURN || k == ' ') return true;
    return k == CODED && (keyCode == UP || keyCode == DOWN || keyCode == LEFT || keyCode == RIGHT);
  }

  void onEnter() {
    startWhenReady = false;
    seconds = 0;
    beatNudge = 0;
    row = ROW_START;
    rowHighlight = row;
    firstSceneChoices.clear();
    firstSceneChoices.append(-1);   // RANDOM_CHOICE
    if (sceneSwitcher != null) for (int id : sceneSwitcher.activeOrder) firstSceneChoices.append(id);
    firstSceneChoice = Math.min(1, firstSceneChoices.size() - 1);
    int saved = sceneIdFromKey(readStartupText(STARTUP_FIRST_SCENE_FILE));
    if (STARTUP_RANDOM_KEY.equals(readStartupText(STARTUP_FIRST_SCENE_FILE))) firstSceneChoice = RANDOM_CHOICE;
    else for (int i = 1; i < firstSceneChoices.size(); i++) if (firstSceneChoices.get(i) == saved) firstSceneChoice = i;
  }
  void onExit() { songBrowser.close(); settingsPage.close(); }

  void handleKey(char k) {
    noteStartupInput();
    if (songBrowser.isOpen) { songBrowser.handleKey(k); return; }
    if (settingsPage.isOpen) { settingsPage.handleKey(k); return; }
    if (k == CODED) {
      if (keyCode == UP)    moveRow(-1);
      if (keyCode == DOWN)  moveRow(1);
      if (keyCode == LEFT)  change(-1);
      if (keyCode == RIGHT) change(1);
      return;
    }
    // A mouse click also arrives here as a space (mousePressed forwards it):
    // ignore that one, handleMousePressed() decides what the click hit.
    if (k == ' ' && clickForwardedAsSpace) return;
    if (k == ENTER || k == RETURN || k == ' ') activate();
  }

  void applyController(Controller c) {
    menuStick.update(c);
    if (menuStick.moved || c.aButton || c.bButton || c.xButton || c.yButton || c.startButton || c.backButton
        || c.lbButton || c.rbButton || c.dpadUpHeld || c.dpadDownHeld || c.dpadLeftHeld || c.dpadRightHeld)
      noteStartupInput();
    if (songBrowser.isOpen) { songBrowser.applyController(c); return; }
    if (settingsPage.isOpen) { settingsPage.applyController(c); return; }
    if (menuUp(c))    moveRow(-1);
    if (menuDown(c))  moveRow(1);
    if (menuLeft(c))  change(-1);
    if (menuRight(c)) change(1);
    if (c.aJustPressed) activate();
    if (c.startJustPressed) start();
  }

  // Mouse: hovering a row selects it, a left click on a row uses it, a
  // right click or the left part of a setting steps back, the wheel steps
  // the setting under the mouse. Clicks off the menu do nothing.
  void handleMousePressed(int button, float x, float y) {
    noteStartupInput();
    if (songBrowser.isOpen) { songBrowser.handleMousePressed(button, x, y); return; }
    if (settingsPage.isOpen) { settingsPage.handleMousePressed(button, x, y); return; }
    int hit = rowAt(x, y);
    if (hit < 0) return;
    row = hit;
    boolean back = button == RIGHT || x / width < valueSplit;
    if (hit == ROW_FIRST_SCENE) change(back ? -1 : 1);
    else if (button == LEFT) activate();
  }

  void handleMouseWheel(int delta) {
    noteStartupInput();
    if (songBrowser.isOpen) { songBrowser.handleMouseWheel(delta); return; }
    if (settingsPage.isOpen) { settingsPage.handleMouseWheel(delta); return; }
    int hit = rowAt(mouseX, mouseY);
    if (hit < 0) return;
    row = hit;
    change(delta > 0 ? 1 : -1);
  }

  int rowAt(float x, float y) {
    float fx = x / width, fy = y / height;
    if (fx < menuBoxLeft || fx > menuBoxRight) return -1;
    for (int i = 0; i < ROW_NAMES.length; i++) if (fy >= rowTop[i] && fy <= rowBottom[i]) return i;
    return -1;
  }

  // Hover follows the mouse only when it moves, so a resting pointer never
  // fights the arrow keys or the D-pad.
  float lastMouseX = -1, lastMouseY = -1;
  void followHover() {
    if (mouseX == lastMouseX && mouseY == lastMouseY) return;
    lastMouseX = mouseX;
    lastMouseY = mouseY;
    int hit = rowAt(mouseX, mouseY);
    if (hit >= 0) row = hit;
  }

  void moveRow(int step) { row = Math.floorMod(row + step, ROW_NAMES.length); }

  void change(int step) {
    if (row == ROW_FIRST_SCENE && firstSceneChoices.size() > 0)
      firstSceneChoice = Math.floorMod(firstSceneChoice + step, firstSceneChoices.size());
  }

  void activate() {
    if (row == ROW_START) start();
    else if (row == ROW_MUSIC) songBrowser.show();
    else if (row == ROW_FIRST_SCENE) change(1);
    else if (row == ROW_SETTINGS) settingsPage.show();
  }



  // Start before the heavy scenes are ready: wait, then go by itself.
  boolean startWhenReady;

  void start() {
    if (!warmUpDone && !SMOKE_TEST_MODE) { startWhenReady = true; return; }
    startWhenReady = false;
    int target = chosenScene();
    writeStartupText(STARTUP_FIRST_SCENE_FILE,
      firstSceneChoice == RANDOM_CHOICE ? STARTUP_RANDOM_KEY : sceneKey(target));
    closeEveryPanel();
    println("[Startup] starting on " + sceneDisplayName(target));
    switchSceneDirect(target);   // crossfades out of this screen
  }

  // The show starts clean: no picker, list or help left open from the menu.
  void closeEveryPanel() {
    songBrowser.close();
    settingsPage.close();
    if (audioSwitcher != null) audioSwitcher.isOpen = false;
    if (sceneSwitcher != null) sceneSwitcher.isOpen = false;
    if (helpOverlay != null) helpOverlay.visible = false;
  }

  int chosenScene() {
    if (firstSceneChoices.size() < 2) return SCENE_ORIGINAL;
    if (firstSceneChoice != RANDOM_CHOICE) return firstSceneChoices.get(firstSceneChoice);
    return firstSceneChoices.get(1 + (int) random(firstSceneChoices.size() - 1));
  }

  String choiceLabel() {
    if (firstSceneChoices.size() < 2) return sceneDisplayName(SCENE_ORIGINAL);
    if (firstSceneChoice == RANDOM_CHOICE) return "Random";
    return sceneDisplayName(firstSceneChoices.get(firstSceneChoice));
  }

  String musicLabel() {
    // A shareable screenshot must never show a song name, even the bundled
    // silent song's: the startup menu is the one place drawSongNameOnScreen()
    // cannot cover (hudAllowed, SpeedTestMode.pde).
    if (!hudAllowed()) return "Hidden for screenshots";
    if (audio != null && audio.isDeviceInput()) return "Live: what this computer plays";
    String name = config.SONG_NAME;
    return name == null || name.isEmpty() ? "None yet: press Enter to choose" : name;
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  void drawScene(PGraphics pg) {
    if (mouseX != pmouseX || mouseY != pmouseY) noteStartupInput();
    float dt = frameClock.frameSeconds;
    seconds += dt;
    float follow = 1 - exp(-BAND_SMOOTHING * dt);
    bass = lerp(bass, constrain(analyzer.bass, 0, 1), follow);
    mid  = lerp(mid,  constrain(analyzer.mid,  0, 1), follow);
    high = lerp(high, constrain(analyzer.high, 0, 1), follow);
    if (beatOnce()) beatNudge += ROTOR_BEAT_NUDGE;
    float nudgeNow = beatNudge * (1 - exp(-3 * dt));
    beatNudge -= nudgeNow;
    rotorAngle += TWO_PI * ROTOR_TURNS_PER_SECOND * dt + nudgeNow;
    followHover();
    if (startWhenReady && warmUpDone) start();
    rowHighlight = lerp(rowHighlight, row, 1 - exp(-14 * dt));

    pg.pushStyle();
    pg.colorMode(RGB, 255);
    pg.background(BACKDROP);
    pg.blendMode(BLEND);

    boolean wide = pg.width > pg.height * 1.2f;
    float side = wide ? Math.min(pg.width * 0.5f, pg.height * 0.74f) : Math.min(pg.width * 0.7f, pg.height * 0.46f);
    float cx = wide ? pg.width * 0.33f : pg.width * 0.5f;
    float cy = wide ? pg.height * 0.5f : pg.height * 0.3f;
    drawRing(pg, cx, cy, side);
    mark.drawLayers(pg, cx, cy, side,
                    POINT_SWAY * sin(TWO_PI * seconds / POINT_SWAY_SECONDS),
                    rotorAngle, bass * BASS_SPREAD);
    updateTrail(pg, dt);
    drawTrail(pg);
    if (settingsPage.isOpen) {
      if (wide) settingsPage.draw(pg, pg.width * 0.58f, pg.height * 0.08f, pg.width * 0.95f, pg.height * 0.95f, TEXT, ACCENT);
      else      settingsPage.draw(pg, pg.width * 0.06f, pg.height * 0.5f, pg.width * 0.92f, pg.height * 0.97f, TEXT, ACCENT);
    }
    else if (songBrowser.isOpen) {
      if (wide) songBrowser.draw(pg, pg.width * 0.6f, pg.height * 0.2f, pg.width * 0.95f, TEXT, ACCENT);
      else      songBrowser.draw(pg, pg.width * 0.06f, pg.height * 0.52f, pg.width * 0.92f, TEXT, ACCENT);
    }
    else if (wide) drawMenu(pg, pg.width * 0.62f, pg.width * 0.95f, pg.height * 0.3f);
    else           drawMenu(pg, pg.width * 0.08f, pg.width * 0.92f, pg.height * 0.6f);
    pg.popStyle();
  }
  float rotorAngle;

  // ── Cursor trail ──────────────────────────────────────────────────────
  // Soft glowing dots behind the mouse, in a slowly drifting plasma colour
  // around the emblem's red. Only while the mouse moves; each dot fades out
  // in TRAIL_LIFE_SECONDS. Kept faint: a first impression, not an effect.
  final int TRAIL_POINTS = 90;
  final float TRAIL_LIFE_SECONDS = 0.7f;
  final float TRAIL_SPACING_SHARE = 0.006f;   // of the picture height between dots
  final float TRAIL_SIZE_SHARE = 0.016f;      // glow size, of the picture height
  final float TRAIL_GLOW_ALPHA = 12, TRAIL_CORE_ALPHA = 30;   // faint: noticed, not looked at
  final float PLASMA_DRIFT_PER_SECOND = 0.35f;
  float[] trailX = new float[TRAIL_POINTS], trailY = new float[TRAIL_POINTS];
  float[] trailAge = new float[TRAIL_POINTS], trailHue = new float[TRAIL_POINTS];
  int trailNext = 0;
  float trailLastX = -1, trailLastY = -1;
  boolean trailStarted = false;

  void updateTrail(PGraphics pg, float dt) {
    if (!trailStarted) {
      java.util.Arrays.fill(trailAge, TRAIL_LIFE_SECONDS);   // nothing alive yet
      trailStarted = true;
    }
    for (int i = 0; i < TRAIL_POINTS; i++) trailAge[i] += dt;
    // Mouse is in window pixels; the picture may differ in size.
    float mx = mouseX * pg.width / (float) width, my = mouseY * pg.height / (float) height;
    if (trailLastX < 0) { trailLastX = mx; trailLastY = my; return; }
    float spacing = Math.max(2, pg.height * TRAIL_SPACING_SHARE);
    float dx = mx - trailLastX, dy = my - trailLastY;
    float dist = (float) Math.sqrt(dx * dx + dy * dy);
    if (dist < spacing) return;
    // Fill the gap with evenly spaced dots, so a fast flick is still a line.
    int steps = Math.min(TRAIL_POINTS / 3, (int) (dist / spacing));
    for (int n = 1; n <= steps; n++) {
      float t = n / (float) steps;
      trailX[trailNext] = trailLastX + dx * t;
      trailY[trailNext] = trailLastY + dy * t;
      trailAge[trailNext] = (1 - t) * dt;   // older at the start of the gap
      trailHue[trailNext] = seconds * PLASMA_DRIFT_PER_SECOND + trailNext * 0.04f;
      trailNext = (trailNext + 1) % TRAIL_POINTS;
    }
    trailLastX = mx;
    trailLastY = my;
  }

  void drawTrail(PGraphics pg) {
    float glow = pg.height * TRAIL_SIZE_SHARE * (1 + 0.35f * bass);
    pg.pushStyle();
    pg.blendMode(ADD);
    pg.noStroke();
    for (int i = 0; i < TRAIL_POINTS; i++) {
      float life = 1 - trailAge[i] / TRAIL_LIFE_SECONDS;
      if (life <= 0) continue;
      float fade = life * life;
      // Plasma colour: three slow sine waves, kept warm (red, magenta, amber).
      float h = trailHue[i];
      float r = 150 + 70 * sin(h);
      float g = 40 + 40 * sin(h * 1.7f + 2.1f);
      float b = 70 + 60 * sin(h * 1.3f + 4.2f);
      float size = glow * (0.35f + 0.65f * life);
      pg.fill(r, g, b, TRAIL_GLOW_ALPHA * fade);
      pg.ellipse(trailX[i], trailY[i], size * 2.2f, size * 2.2f);
      pg.fill(r + 60, g + 60, b + 60, TRAIL_CORE_ALPHA * fade);
      pg.ellipse(trailX[i], trailY[i], size * 0.5f, size * 0.5f);
    }
    pg.blendMode(BLEND);
    pg.popStyle();
  }

  // A faint dotted ring that breathes with the mids and sparkles on the highs.
  void drawRing(PGraphics pg, float cx, float cy, float side) {
    float radius = side * (0.58f + 0.03f * mid);
    float dot = Math.max(2, side * 0.008f);
    pg.noStroke();
    for (int i = 0; i < RING_DOTS; i++) {
      float a = TWO_PI * i / RING_DOTS - rotorAngle * 0.5f;
      float shimmer = 0.5f + 0.5f * sin(seconds * 1.3f + i * 0.7f);
      pg.fill(red(TEXT), green(TEXT), blue(TEXT), 40 + 90 * high * shimmer);
      pg.ellipse(cx + radius * cos(a), cy + radius * sin(a), dot, dot);
    }
  }

  void drawMenu(PGraphics pg, float left, float right, float top) {
    float size = constrain(pg.height * 0.028f, 14, 40);
    float rowHeight = size * 2.4f;
    float menuWidth = right - left;

    pg.textAlign(LEFT, TOP);
    pg.fill(TEXT);
    pg.textFont(uiFont(Math.round(size * 1.7f)));
    pg.text("Music Visualizer", left, top - size * 4.2f);
    pg.fill(TEXT, 170);
    pg.textFont(uiFont(Math.round(size * 0.75f)));
    pg.text(fitText(pg, "Pick your music and first scene, then Start.", menuWidth), left, top - size * 1.7f);

    // Highlight bar, eased between rows.
    pg.noStroke();
    pg.fill(0, 0, 0, 60);
    pg.rect(left - size * 0.6f, top + rowHighlight * rowHeight - size * 0.45f, menuWidth + size * 1.2f, rowHeight - size * 0.3f, size * 0.3f);
    pg.fill(ACCENT);
    pg.rect(left - size * 0.6f, top + rowHighlight * rowHeight - size * 0.45f, size * 0.25f, rowHeight - size * 0.3f);

    String[] values = { "", musicLabel(), "<  " + choiceLabel() + "  >",
      appSettings.all.get("profile").labelFor(appSettings.get("profile")) + ", picture, safety and more" };
    for (int i = 0; i < ROW_NAMES.length; i++) {
      float y = top + i * rowHeight;
      rowTop[i] = (y - size * 0.45f) / pg.height;
      rowBottom[i] = (y + rowHeight - size * 0.75f) / pg.height;
      boolean here = i == row;
      pg.fill(TEXT, here ? 255 : 175);
      if (i == ROW_START) {
        pg.textFont(uiFont(Math.round(size * 1.15f)));
        pg.text(ROW_NAMES[i], left, y);
        continue;
      }
      pg.textFont(uiFont(Math.round(size * 0.7f)));
      pg.text(ROW_NAMES[i], left, y - size * 0.25f);
      pg.textFont(uiFont(Math.round(size)));
      pg.text(fitText(pg, values[i], menuWidth), left, y + size * 0.55f);
    }
    pg.textFont(uiFont(Math.round(size)));
    valueSplit = (left + pg.textWidth("<  " + choiceLabel() + "  >") / 2) / pg.width;
    menuBoxLeft = (left - size * 0.6f) / pg.width;
    menuBoxRight = (right + size * 0.6f) / pg.width;

    drawPreparing(pg, left, menuWidth, top + ROW_NAMES.length * rowHeight + size, size);
  }

  // "Preparing scenes 4 of 12" and a thin bar while heavy scenes warm up.
  void drawPreparing(PGraphics pg, float left, float menuWidth, float top, float size) {
    if (warmUpDone || warmUpTotal <= 0) return;
    String line = startWhenReady ? "Starting as soon as the scenes are ready..."
                                 : "Preparing scenes " + Math.min(warmUpCount + 1, warmUpTotal) + " of " + warmUpTotal;
    pg.fill(TEXT, 190);
    pg.textFont(uiFont(Math.round(size * 0.6f)));
    pg.text(fitText(pg, line, menuWidth), left, top);
    float barTop = top + size * 1.0f, barH = Math.max(2, size * 0.12f);
    pg.noStroke();
    pg.fill(0, 0, 0, 60);
    pg.rect(left, barTop, menuWidth, barH);
    pg.fill(TEXT, 200);
    pg.rect(left, barTop, menuWidth * warmUpCount / warmUpTotal, barH);
  }

  // Shorten with "..." so a long song name never runs off the screen.
  String fitText(PGraphics pg, String s, float maxWidth) {
    if (pg.textWidth(s) <= maxWidth) return s;
    String cut = s;
    while (cut.length() > 1 && pg.textWidth(cut + "...") > maxWidth) cut = cut.substring(0, cut.length() - 1);
    return cut + "...";
  }

  String[] getCodeLines() { return new String[] { "Startup screen", "Start with this screen: " + appSettings.get("startup_screen") }; }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] { new ControllerLayout("D-pad up/down", "Choose a row"),
                                    new ControllerLayout("D-pad left/right", "Change the setting"),
                                    new ControllerLayout("A", "Select"),
                                    new ControllerLayout("Start", "Start the show") };
  }
}

// ── Warming heavy scenes while the menu is up ─────────────────────────────
// The loading screen used to hold everything for a few seconds while heavy
// scenes prepared. With the startup screen up, they prepare here instead,
// while the user picks music. Work that needs no graphics card runs on a
// background thread (IScene.prepareOffThread). GPU work must stay on the draw
// thread and pauses the menu for up to a second on the heaviest scenes, so it
// waits until the user has left the controls alone for a moment; pressing
// Start finishes whatever is left at full speed.
final int STARTUP_FRAMES_BEFORE_WARMUP = 3;   // let the menu appear first
int startupFramesShown = 0;
int warmUpTotal = -1, warmUpCount = 0;
final int WARM_UP_AFTER_IDLE_MS = 1200;   // no key, mouse or pad for this long
int startupLastInputMs = 0;
volatile boolean offThreadPrepDone = false;
boolean offThreadPrepStarted = false;

void noteStartupInput() { startupLastInputMs = millis(); }

// Off-thread warm-up, every scene in turn, on one low-priority thread.
void startOffThreadPrep() {
  offThreadPrepStarted = true;
  try { makeBackgroundShapeOwner(); }   // 3D shapes get built on the thread below (BackgroundShapes.pde)
  catch (Throwable t) { println("[WARMUP] no background renderer, 3D shapes build on the draw thread: " + t); }
  Thread prep = new Thread(() -> {
    for (IScene sc : scenes) {
      if (sc == null || !sc.needsWarmUp()) continue;
      int t0 = millis();
      try { sc.prepareOffThread(); }
      catch (Throwable t) { println("[WARMUP] " + sc.getClass().getSimpleName() + " background part failed: " + t); }
      int took = millis() - t0;
      if (took > 5) println("[WARMUP] " + sc.getClass().getSimpleName() + " background part " + took + " ms");
    }
    offThreadPrepDone = true;
  }, "scene-prep");
  prep.setDaemon(true);
  prep.setPriority(Thread.MIN_PRIORITY);
  prep.start();
}

boolean startupWantsWarmUpNow() {
  IScene here = scenes[config.STATE];
  if (here instanceof StartupScene && ((StartupScene) here).startWhenReady) return true;   // Start pressed: hurry
  return millis() - startupLastInputMs >= WARM_UP_AFTER_IDLE_MS;
}

boolean warmUpBehindStartupScreen() {
  return config.STATE >= 0 && config.STATE < SCENE_COUNT && scenes[config.STATE] instanceof StartupScene;
}

void warmUpOneBehindStartupScreen() {
  if (warmUpTotal < 0) {
    warmUpTotal = 0;
    for (IScene sc : scenes) if (sc != null && sc.needsWarmUp()) warmUpTotal++;
    if (warmUpStarted < 0) warmUpStarted = millis();
  }
  if (startupFramesShown < STARTUP_FRAMES_BEFORE_WARMUP) { startupFramesShown++; return; }
  if (!offThreadPrepStarted) startOffThreadPrep();
  if (!offThreadPrepDone || !startupWantsWarmUpNow()) return;   // the menu stays smooth meanwhile
  if (frameWatchdog != null) frameWatchdog.loadingScreen = true;   // slow frames here are expected
  int next = findNextWarmUp();
  if (next >= 0) {
    warmUpScene(next);
    warmUpCount++;
  } else {
    warmUpDone = true;
    println("[WARMUP] done behind the startup screen in " + (millis() - warmUpStarted) + " ms");
  }
  if (frameWatchdog != null) {
    frameWatchdog.forgiveLoadingFrame(config.STATE);
    frameWatchdog.loadingScreen = !warmUpDone;
  }
}

// ── Launch decision (called from setup) ───────────────────────────────────
final String STARTUP_FIRST_SCENE_FILE = "startup_first_scene.txt";
final String STARTUP_RANDOM_KEY = "random";
boolean startupScreenPlanned = false;   // decided once, in setSongToVisualize()

// Whether this launch opens on the startup screen. featureflags.json is read
// here directly because the flag server loads its file later in setup().
boolean wantStartupScreen() {
  String forced = System.getenv("MV_STARTUP_SCREEN");
  if ("0".equals(forced)) return false;
  boolean forcedOn = "1".equals(forced);
  if (SMOKE_TEST_MODE || frameClock.isFixed()) return false;
  if (sessionState.resumeRequested()) return false;      // show.sh restart: straight back to the show
  if (!forcedOn && (isDevMode() || new java.io.File(sketchPath(".devscene")).exists())) return false;
  if (forcedOn) return true;
  try {
    java.io.File flags = new java.io.File(userDataPath("featureflags.json"));
    if (flags.isFile()) {
      JSONObject saved = loadJSONObject(flags.getAbsolutePath());
      if (saved.hasKey("STARTUP_SCREEN")) return saved.getBoolean("STARTUP_SCREEN");
    }
  } catch (Exception unreadable) { /* bad file: keep the default */ }
  return config.STARTUP_SCREEN;
}

// The scene setup() should open on: the startup screen when planned. A
// restart that would come back on the startup screen goes to the first scene.
int startupStartState(int state) {
  int startupId = -1;
  for (int id = 0; id < SCENE_COUNT; id++) if (scenes[id] instanceof StartupScene) startupId = id;
  if (startupId < 0) return state;
  if (startupScreenPlanned) return startupId;
  // Only a show.sh restore: .devscene and tests may open it on purpose.
  return sessionState.resumed && state == startupId ? SCENE_ORIGINAL : state;
}

String readStartupText(String name) {
  try {
    String[] lines = loadStrings(userDataPath(name));
    return lines != null && lines.length > 0 ? lines[0].trim() : "";
  } catch (Exception none) {
    return "";
  }
}

// A random song from the music library (every connected folder, any
// drive), so music plays behind the startup screen. False when there is
// none: the old dialog asks instead.
boolean pickRandomStartupSong() {
  if (config.songList.size() == 0) config.songList.addAll(musicLibrary.collectAll());
  musicLibrary.songCount = config.songList.size();
  if (config.songList.size() == 0) return false;
  config.currentSongIndex = (int) random(config.songList.size());
  config.SONG_TO_VISUALIZE = config.songList.get(config.currentSongIndex);
  config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
  config.STATE = SCENE_ORIGINAL;
  logToStdout("[Startup] random song behind the startup screen: " + config.SONG_TO_VISUALIZE);
  return true;
}

void writeStartupText(String name, String value) {
  try { saveStrings(userDataPath(name), new String[] { value }); }
  catch (Exception notSaved) { println("[Startup] " + name + " not saved: " + notSaved.getMessage()); }
}
