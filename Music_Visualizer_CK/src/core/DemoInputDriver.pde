/**
 * DemoInputDriver - synthetic controller input for unattended demo capture.
 *
 * When enabled, overrides the live Controller fields each frame with a slow
 * Lissajous stick sweep plus beat-reactive button taps and direction snaps.
 * Lets capture.sh record per-scene preview videos that look "played" without
 * a human at the pad.
 *
 * Activation:
 *   MV_DEMO_MODE=1     env var
 *   .devdemo           file in sketch dir (gitignored)
 *
 * Scripted mode (README "what your input does" clips):
 *   MV_DEMO_SCRIPT="2:lup,4:lleft,6:a,8:x"
 *   Each entry is "<scene second>:<action>", held until the next entry. Times
 *   are the scene's own clock (frameClock.sceneSeconds), so headless captures
 *   line up exactly with an overlay drawn from the same script. Actions:
 *   idle, lup, ldown, lleft, lright, rup, rdown, rleft, rright, lt, rt, a, b, x, y.
 *   Sticks and triggers glide to full and stay there; a button is tapped once
 *   at the start of its entry. Setting MV_DEMO_SCRIPT turns the driver on.
 *
 * Suppressed inputs: LB/RB (scene cycle), Back/Start (song stop/start),
 * stick-clicks (auto-switcher) - capture must stay on the chosen scene.
 */
class DemoInputDriver {
  boolean enabled    = false;
  float   startMs    = 0;
  long    lastBeatMs = 0;
  int     beatCount  = 0;

  // Scripted mode: parallel arrays, sorted by start time as written.
  float[]  scriptStartSeconds = new float[0];
  String[] scriptActions      = new String[0];
  int      lastScriptEntry    = -1;
  float    stickSmoothX = 0, stickSmoothY = 0, triggerSmooth = 0;   // -1..1 / 0..1
  final float SCRIPT_GLIDE_PER_SECOND = 8;      // how fast sticks reach full tilt
  final float SCRIPT_BUTTON_HOLD_SECONDS = 0.25;
  float    buttonHeldUntil = -1;

  DemoInputDriver() {
    String env = System.getenv("MV_DEMO_MODE");
    boolean envOn  = env != null && (env.equals("1") || env.equalsIgnoreCase("true"));
    boolean fileOn = new java.io.File(sketchPath(".devdemo")).exists();
    parseScript(System.getenv("MV_DEMO_SCRIPT"));
    enabled = envOn || fileOn || scriptActions.length > 0;
    startMs = millis();
    if (enabled) println("[DEMO] DemoInputDriver active - synthetic controller input ON"
                         + (scriptActions.length > 0 ? " (script, " + scriptActions.length + " entries)" : ""));
  }

  void parseScript(String script) {
    if (script == null || script.trim().isEmpty()) return;
    String[] entries = splitTokens(script, ", ");
    for (String entry : entries) {
      String[] parts = split(entry, ':');
      if (parts.length != 2) { println("[DEMO] script entry ignored: " + entry); continue; }
      scriptStartSeconds = append(scriptStartSeconds, parseFloat(parts[0]));
      scriptActions      = append(scriptActions, parts[1].trim().toLowerCase());
    }
  }

  boolean isActive() { return enabled; }

  void applyTo(Controller c) {
    if (!enabled || c == null) return;
    if (scriptActions.length > 0) { applyScript(c); suppressNavigation(c); return; }

    float t = (millis() - startMs) / 1000.0;

    boolean beatNow = (audio != null && audio.beat != null && audio.beat.isOnset());
    if (beatNow) {
      lastBeatMs = millis();
      beatCount++;
    }
    float sinceBeat = (millis() - lastBeatMs) / 1000.0;

    // Stick targets: slow phase-shifted Lissajous, with cumulative beat offset
    // so direction nudges every onset.
    float phase = t + beatCount * 0.65;
    c.lx = width  * (0.5 + 0.42 * sin(phase * 0.31));
    c.ly = height * (0.5 + 0.42 * cos(phase * 0.43 + 1.2));
    c.rx = width  * (0.5 + 0.36 * sin(phase * 0.71 + 2.1));
    c.ry = height * (0.5 + 0.36 * cos(phase * 0.57 + 0.4));
    c.lt = 0.5 + 0.5 * sin(t * 1.1);
    c.rt = 0.5 + 0.5 * cos(t * 0.9);

    // Hold A briefly after each beat for continuous-modifier scenes.
    c.aButton = sinceBeat < 0.22;

    // Rotate face-button rising edges across A/B/X/Y on every beat - 
    // many scenes use these to cycle colour palette / blend mode.
    c.aJustPressed = false;
    c.bJustPressed = false;
    c.xJustPressed = false;
    c.yJustPressed = false;
    if (beatNow) {
      int slot = beatCount % 4;
      if      (slot == 0) c.aJustPressed = true;
      else if (slot == 1) c.bJustPressed = true;
      else if (slot == 2) c.xJustPressed = true;
      else                c.yJustPressed = true;
    }

    suppressNavigation(c);
  }

  // Scripted input: one action at a time, by scene time.
  void applyScript(Controller c) {
    float now = frameClock.sceneSeconds;
    int entry = -1;
    for (int i = 0; i < scriptStartSeconds.length; i++) if (now >= scriptStartSeconds[i]) entry = i;
    String action = entry >= 0 ? scriptActions[entry] : "idle";
    boolean entryJustStarted = entry != lastScriptEntry;
    lastScriptEntry = entry;

    float targetX = 0, targetY = 0, targetTrigger = 0;
    if (action.equals("lup")    || action.equals("rup"))    targetY = -1;
    if (action.equals("ldown")  || action.equals("rdown"))  targetY =  1;
    if (action.equals("lleft")  || action.equals("rleft"))  targetX = -1;
    if (action.equals("lright") || action.equals("rright")) targetX =  1;
    if (action.equals("lt") || action.equals("rt")) targetTrigger = 1;
    float glide = 1 - exp(-SCRIPT_GLIDE_PER_SECOND * frameClock.frameSeconds);
    stickSmoothX  += (targetX - stickSmoothX) * glide;
    stickSmoothY  += (targetY - stickSmoothY) * glide;
    triggerSmooth += (targetTrigger - triggerSmooth) * glide;

    boolean rightStick = action.startsWith("r") && !action.equals("rt");
    float tiltedX = width  * (0.5 + 0.5 * stickSmoothX);
    float tiltedY = height * (0.5 + 0.5 * stickSmoothY);
    c.lx = rightStick ? width / 2.0  : tiltedX;
    c.ly = rightStick ? height / 2.0 : tiltedY;
    c.rx = rightStick ? tiltedX : width / 2.0;
    c.ry = rightStick ? tiltedY : height / 2.0;
    c.lt = action.equals("lt") ? triggerSmooth : 0;
    c.rt = action.equals("rt") ? triggerSmooth : 0;

    boolean isButton = action.equals("a") || action.equals("b") || action.equals("x") || action.equals("y");
    if (entryJustStarted && isButton) buttonHeldUntil = now + SCRIPT_BUTTON_HOLD_SECONDS;
    boolean held = isButton && now < buttonHeldUntil;
    c.aButton = held && action.equals("a");
    c.bButton = held && action.equals("b");
    c.xButton = held && action.equals("x");
    c.yButton = held && action.equals("y");
    c.aJustPressed = entryJustStarted && action.equals("a");
    c.bJustPressed = entryJustStarted && action.equals("b");
    c.xJustPressed = entryJustStarted && action.equals("x");
    c.yJustPressed = entryJustStarted && action.equals("y");
  }

  // Suppress anything that would change scene / song / mode.
  void suppressNavigation(Controller c) {
    c.lbButton = false; c.rbButton = false;
    c.lbJustPressed = false; c.rbJustPressed = false;
    c.lbJustReleased = false; c.rbJustReleased = false;
    c.backJustReleased = false; c.startJustReleased = false;
    c.leftStickClickJustReleased  = false;
    c.rightStickClickJustReleased = false;
  }
}
