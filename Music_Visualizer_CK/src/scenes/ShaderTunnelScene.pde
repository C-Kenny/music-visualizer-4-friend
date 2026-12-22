/**
 * ShaderTunnelScene - neon tunnel drawn entirely by data/shaders/tunnel.glsl.
 *
 * This is the template for fast shader scenes. The scene itself only does what
 * a shader cannot:
 *   - load the shader file
 *   - add up how far we have travelled (speed changes with the music, and a
 *     shader has no memory between frames)
 *   - declare the live knobs (the phone Tweaks tab and controller drive them)
 * ShaderCanvas does the rest: audio inputs, drawing at a smaller size when the
 * laptop is struggling, and stretching the result up to the screen.
 *
 * To make another shader scene: copy this file, change the shader name, the
 * knobs, and the lines marked "per scene".
 */
class ShaderTunnelScene implements IScene {
  PShader shader;
  ShaderCanvas canvas = new ShaderCanvas();

  // How fast we fly. Bass adds a push on top of this.
  final float BASE_SPEED = 0.35;
  final float BASS_SPEED_BOOST = 0.9;
  // Longest single step of time we add up, so a hitch cannot teleport us.
  final float MAX_FRAME_SECONDS = 0.1;

  float travel = 0;

  SceneParam pSpeed  = new SceneParam("speed",  "Flight Speed",   0.2, 3.0, 1.0);
  SceneParam pTwist  = new SceneParam("twist",  "Spiral Twist",  -3.0, 3.0, 1.0);
  SceneParam pSpokes = new SceneParam("spokes", "Spokes",         3.0, 24.0, 12.0);
  SceneParam pWall = new SceneParam("wall", "Wall: Grid / Braid / Scales", 0, 2, 0);
  SceneParam[] params = { pSpeed, pTwist, pSpokes, pWall };
  // Only the knobs the shader itself reads. Flight speed is used here in Java.
  SceneParam[] shaderParams = { pTwist, pSpokes, pWall };

  void onEnter() {
    if (shader == null) shader = loadShader("shaders/tunnel.glsl");   // once: a reload per visit leaks a GL program
    canvas.restartClock();
  }

  void onExit() {}

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    if (shader == null) onEnter();

    // FrameClock measures the frame in nanoseconds: whole milliseconds
    // would flip between 6 and 7 at 144 fps and make the flight stutter.
    float frameSeconds = min(frameClock.frameSeconds, MAX_FRAME_SECONDS);

    // Fly faster on loud bass. canvas.smoothBass is already eased, so this
    // speeds up and slows down smoothly instead of twitching.
    travel += frameSeconds * pSpeed.value * (BASE_SPEED + BASS_SPEED_BOOST * canvas.smoothBass);
    shader.set("u_travel", travel);                // per scene

    pg.background(0);
    canvas.draw(pg, shader, shaderParams);
  }

  SceneParam[] getParams() { return params; }

  void applyController(Controller c) {}   // knobs are driven through getParams()
  void handleKey(char k) {
    if (k == 'c' || k == 'C') pWall.value = (round(pWall.value) + 1) % 3;
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Shader Tunnel ===  C: cycle wall",
      "// one pass per pixel, drawn at " + int(canvas.currentScale() * 100) + "% size",
      "depth  = 1.0 / (radius + 0.05);",
      "rings  = stripe(depth * 0.35 + travel, width);",
      "spokes = stripe(angle / TAU * n + depth * twist, 0.05);",
      "bass: thicker rings + flies faster   mid: colour",
      "data/shaders/tunnel.glsl - read the comments"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
