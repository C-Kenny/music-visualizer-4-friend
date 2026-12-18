/**
 * MilkFx - live controller effects over the MilkDrop picture (milk_fx.glsl).
 *
 * One shader pass over the finished frame, so it works with every preset on
 * either engine, and over the shader preview too. MilkDropScene owns one.
 *
 *   Left stick      spin (X) and zoom (Y); hold to keep turning/zooming,
 *                   the picture stays where you leave it
 *   Right stick     swirl (X) and fisheye bulge (Y); springs back on release
 *   LT              kaleidoscope: 2 to 12 mirrored slices by how far it is held
 *   RT              colours cycle round the colour wheel while held
 *   A               reset every effect
 *   kick drum       a small zoom punch (Punch knob)
 *   Keyboard: e steps through ready-made looks, E resets.
 *
 * The resting values are SceneParams, so the phone/web remote shows sliders
 * for them and the auto-pilot can drift them. The sticks and triggers play on
 * top: springy parts ease back to the knob value when released.
 */
class MilkFx {
  // Resting knob values (web sliders, keyboard looks, left stick moves them).
  SceneParam pZoom    = new SceneParam("fx_zoom",    "FX Zoom",           0.35f, 4.0f, 1.0f);
  SceneParam pSpin    = new SceneParam("fx_spin",    "FX Spin (turns/s)", -0.5f, 0.5f, 0.0f);
  SceneParam pSwirl   = new SceneParam("fx_swirl",   "FX Swirl",          -12,  12,  0.0f);
  SceneParam pMirror  = new SceneParam("fx_mirror",  "FX Mirror slices",   0,   12,  0.0f);
  SceneParam pHue     = new SceneParam("fx_hue",     "FX Colour cycle (turns/s)", -0.5f, 0.5f, 0.0f);
  SceneParam pPunch   = new SceneParam("fx_punch",   "FX Kick punch",      0,   0.3f, 0.06f);
  SceneParam[] params = { pZoom, pSpin, pSwirl, pMirror, pHue, pPunch };

  // How the sticks and triggers play.
  final float STICK_DEADZONE = 0.15f;
  final float SPIN_CHANGE_PER_SECOND = 0.35f;   // turns/s gained per second at full stick
  final float ZOOM_DOUBLINGS_PER_SECOND = 1.2f; // full stick doubles the zoom this often
  final float SWIRL_AT_FULL_STICK = 9;
  final float BULGE_AT_FULL_STICK = 2.5f;
  final float MAX_MIRROR_SLICES = 12;
  final float HUE_TURNS_PER_SECOND_AT_FULL_RT = 0.6f;
  final float SPRING_BACK = 0.12f;              // ease per 60 Hz frame back to rest
  final float PUNCH_FADE = 0.86f;               // per 60 Hz frame
  final float MAX_FRAME_SECONDS = 0.1f;

  PShader shader;
  float angle, hueTurns;       // added up over time (radians, turns)
  float swirlLive, bulgeLive, mirrorLive, punch;
  float spinStick, zoomStick, rtHeld;
  int look = 0;

  // Ready-made looks for the keyboard: zoom, spin, swirl, mirror, hue.
  final String[] LOOK_NAMES = { "off", "kaleidoscope", "spin tunnel", "whirlpool", "mirror bloom" };
  final float[][] LOOKS = {
    { 1.0f,  0.0f,  0,  0, 0.0f  },
    { 1.3f,  0.05f, 0,  6, 0.03f },
    { 1.8f,  0.12f, 3,  0, 0.0f  },
    { 1.1f, -0.04f, 8,  0, 0.08f },
    { 0.8f,  0.02f, 2,  4, -0.05f },
  };

  // The auto-pilot would wander these by 30% of their range after 30 s idle:
  // spin up to a turn every 3 s, kaleidoscopes appearing on their own. Only
  // a person plays them, until the user decides otherwise.
  MilkFx() {
    for (SceneParam p : params) p.drifts = false;
    // Testing: start on a look with MV_MILK_FX_LOOK=<n> (0 = off).
    String wanted = System.getenv("MV_MILK_FX_LOOK");
    if (wanted != null && wanted.trim().matches("[0-9]")) {
      int n = Integer.parseInt(wanted.trim()) % LOOKS.length;
      while (look != n) nextLook();
    }
  }

  SceneParam[] getParams() { return params; }

  void reset() {
    for (SceneParam p : params) p.reset();
    angle = hueTurns = swirlLive = bulgeLive = mirrorLive = punch = 0;
    look = 0;
  }

  void nextLook() {
    look = (look + 1) % LOOKS.length;
    float[] l = LOOKS[look];
    pZoom.set(l[0]); pSpin.set(l[1]); pSwirl.set(l[2]); pMirror.set(l[3]); pHue.set(l[4]);
  }

  String describe() {
    return "FX " + LOOK_NAMES[look] + "   LT mirror  RT colour  sticks spin/zoom/swirl  A reset  E looks";
  }

  float stick(float position, float size) {
    float v = (position - size * 0.5f) / (size * 0.5f);
    if (abs(v) < STICK_DEADZONE) return 0;
    return constrain((v - Math.signum(v) * STICK_DEADZONE) / (1 - STICK_DEADZONE), -1, 1);
  }

  void applyController(Controller c) {
    if (c.aJustPressed) reset();
    spinStick = stick(c.lx, width);
    zoomStick = -stick(c.ly, height);          // push up = zoom in
    float springT = ease(SPRING_BACK);
    swirlLive += (stick(c.rx, width) * SWIRL_AT_FULL_STICK - swirlLive) * springT;
    bulgeLive += (-stick(c.ry, height) * BULGE_AT_FULL_STICK - bulgeLive) * springT;
    float mirrorTarget = c.lt > STICK_DEADZONE ? 2 + c.lt * (MAX_MIRROR_SLICES - 2) : 0;
    mirrorLive += (mirrorTarget - mirrorLive) * ease(0.25f);
    rtHeld = c.rt > STICK_DEADZONE ? c.rt : 0;
  }

  // True when nothing would change the picture, so the pass can be skipped.
  boolean idle() {
    return abs(pZoom.value - 1) < 0.001f && abs(angle) < 1e-4 && pSpin.value == 0 && spinStick == 0
      && abs(pSwirl.value + swirlLive) < 0.01f && abs(bulgeLive) < 0.01f
      && Math.max(pMirror.value, mirrorLive) < 2 && pHue.value == 0 && rtHeld == 0
      && abs(hueTurns) < 1e-4 && punch < 0.001f && zoomStick == 0;
  }

  void apply(PGraphics pg) {
    float dt = Math.min(frameClock.frameSeconds, MAX_FRAME_SECONDS);
    // Held left stick keeps changing the resting values; they stay on release.
    if (spinStick != 0) pSpin.set(pSpin.value + spinStick * SPIN_CHANGE_PER_SECOND * dt);
    if (zoomStick != 0) pZoom.set(pZoom.value * (float) Math.pow(2, zoomStick * ZOOM_DOUBLINGS_PER_SECOND * dt));
    angle = (angle + pSpin.value * TWO_PI * dt) % TWO_PI;
    hueTurns = (hueTurns + (pHue.value + rtHeld * HUE_TURNS_PER_SECOND_AT_FULL_RT) * dt) % 1f;
    if (analyzer.kick.hit && newTick()) punch = Math.max(punch, pPunch.value);
    punch *= decay(PUNCH_FADE);
    if (idle()) return;

    if (shader == null) shader = loadShader("shaders/milk_fx.glsl");
    shader.set("u_aspect", pg.width / (float) pg.height);
    shader.set("u_zoom", pZoom.value * (1 + punch));
    shader.set("u_angle", angle);
    shader.set("u_swirl", pSwirl.value + swirlLive);
    shader.set("u_bulge", bulgeLive);
    shader.set("u_segments", Math.max(pMirror.value, mirrorLive));
    shader.set("u_hue", hueTurns);
    pg.filter(shader);
  }
}
