// Runs the desktop's own scenes and writes down every drawing call they make.
//
// The sketch's test mode does the hard part: with MV_FIXED_FPS=60 time is pretend,
// random() is seeded and the sound is a made-up pulse, so a run is repeatable.
// web/visualizer/tests/scenes.test.ts replays the same seconds with the ported
// scene and compares call by call. Started by parity/record.sh, in Docker.
//
// Arguments: <output folder> <scene>,<scene>,...
import java.io.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.GZIPOutputStream;
import processing.core.*;
import processing.opengl.*;

public class TraceRun extends Music_Visualizer_CK {
  static final int WIDTH = 640, HEIGHT = 360;
  static final int FRAMES = 256;
  static final int SEED = 1;
  // Frames whose calls are written; all frames are drawn.
  static final Set<Integer> WRITTEN = Set.of(1, 2, 61, 256);
  static final Set<Integer> PICTURES = Set.of(61, 256);
  static final String KEYS = "rabxyhjkvcnm<>-+12345[] ";
  static final String[] PASSES = { "idle", "played" };

  // A frame can hold 100,000 calls. The first ones are all written, then one in
  // SPARSE_STEP: still enough to notice a difference anywhere.
  static final int WRITTEN_IN_FULL = Integer.getInteger("written.in.full", 1500), SPARSE_STEP = 37; // MV_TRACE_FULL=1000000 writes all

  static StringBuilder log = new StringBuilder();
  static int linesThisFrame = 0;
  static boolean writing = false;
  static Path outFolder;
  static String[] names;

  int sceneAt = 0, passAt = 0, frame = 0;
  IScene scene;

  static long pretendNanos() {
    return running == null || running.frameClock == null ? 0 : (long) (running.frameClock.pretendDraws * 1e9 / 60);
  }
  static TraceRun running;

  public static void main(String[] args) {
    outFolder = Path.of(args[0]);
    names = args[1].split(",");
    PApplet.main(new String[] { "--sketch-path=" + System.getProperty("user.dir"), "TraceRun" });
  }

  @Override public void settings() { size(WIDTH, HEIGHT, P3D); noSmooth(); }

  @Override public PGraphics createGraphics(int w, int h, String renderer) {
    if (!renderer.equals(P3D)) { note("createGraphics " + renderer); return createGraphics(w, h); }
    TraceGraphics made = new TraceGraphics();
    made.setParent(this);
    made.setPrimary(false);
    made.setSize(w, h);
    return made;
  }
  @Override public PShader loadShader(String fragment) { return TraceShader.like(this, super.loadShader(fragment)); }
  @Override public PShader loadShader(String fragment, String vertex) { return TraceShader.like(this, super.loadShader(fragment, vertex)); }
  @Override public PGraphics createGraphics(int w, int h) {
    LetterCanvas made = new LetterCanvas();
    made.setParent(this);
    made.setPrimary(false);
    made.setSize(w, h);
    return made;
  }
  // Plain canvases are only used to paint letters and read them back. Letters
  // look different on every computer, so the browser test gets these pictures.
  static class LetterCanvas extends processing.awt.PGraphicsJava2D {
    static int painted = 0;
    @Override public void loadPixels() {
      super.loadPixels();
      if (running.scene == null && !running.isStarting) return;
      String file = names[running.sceneAt] + "." + PASSES[running.passAt] + "." + painted++ + ".png";
      try { javax.imageio.ImageIO.write((java.awt.image.BufferedImage) image, "png", outFolder.resolve("letters-" + file).toFile()); }
      catch (IOException lost) { throw new java.io.UncheckedIOException(lost); }
    }
  }
  boolean isStarting = false;

  static boolean wanted() {
    if (!writing) return false;
    int line = linesThisFrame++;
    return line < WRITTEN_IN_FULL || line % SPARSE_STEP == 0;
  }
  static void note(String line) { if (writing) log.append(line).append('\n'); }

  @Override public void setup() {
    running = this;
    frameRate(10000);
    config = new Config();
    sceneBuffer = createGraphics(WIDTH, HEIGHT, P3D);
    applySceneSmoothing(sceneBuffer);
    sceneBuffer.beginDraw(); sceneBuffer.background(0); sceneBuffer.endDraw();
    initializeGlobals();
    controller = new Controller(this);
    monoFont = createFont("Monospaced", 15, true);
    postFX = new PostFXStack();
    registerScenes();
    sceneSwitcher = new SceneSwitcher(SCENE_ORDER);
    paramAutoPilot = new ParamAutoPilot();
    sceneGuard = new SceneGuard();
    nowPlaying = new NowPlaying();
    tempoLock = new TempoLock();
    h3_emblem = null;
    warmUpDone = true;
  }

  void startScene() throws Exception {
    isStarting = true;
    LetterCanvas.painted = 0;
    config = new Config();
    config.SONG_NAME = "test pulse";
    analyzer = new AudioAnalyser();
    spatial = new SpatialAudio();
    if (audio != null) audio.stop();
    audio = new Audio(this, sketchPath("data/smoke-test.wav"), config.bandsPerOctave);
    frameClock.seedRandomness();
    frameClock.pretendDraws = 0;
    frameClock.pretendTicksRun = 0;
    frameClock.lastTickSeen = -1;
    frameClock.sceneShown = -1;
    speedTest.testSignal = null;
    clearController();
    scene = null;
    for (int id = 0; id < scenes.length; id++) {
      if (scenes[id] == null || !scenes[id].getClass().getSimpleName().equals(names[sceneAt])) continue;
      Constructor<?> made = scenes[id].getClass().getDeclaredConstructors()[0];
      made.setAccessible(true);
      Object[] given = new Object[made.getParameterCount()];
      Arrays.fill(given, this);
      scenes[id] = (IScene) made.newInstance(given);
      config.STATE = previousState = id;
      scene = scenes[id];
    }
    if (scene == null) throw new IllegalStateException("no scene " + names[sceneAt]);
    if (scene.needsWarmUp()) { scene.prepareOffThread(); scene.warmUp(sceneBuffer); }
    frameClock.seedRandomness();
    scene.onEnter();
    makeRepeatable(scene);
    log.setLength(0);
    log.append("scene ").append(names[sceneAt]).append(' ').append(PASSES[passAt]).append('\n');
  }

  // Two scenes have something that differs from run to run even in test mode.
  static void makeRepeatable(IScene scene) {
    if (scene instanceof TableTennis3DScene game) { game.gameDice.setSeed(SEED); game.serve(); } // the first serve used unseeded dice
    if (scene instanceof BeatDebugScene debug) debug.classicDetector.setSensitivity(0);          // its pause between beats is on the real clock
  }

  @Override public void draw() {
    if (sceneAt >= names.length) { exit(); return; }
    try {
      if (frame == 0) startScene();
      frame++;
      writing = WRITTEN.contains(frame);
      linesThisFrame = 0;
      note("frame " + frame);
      oneFrame();
      writing = false;
      if (PICTURES.contains(frame) && passAt == 0) sceneBuffer.save(outFolder.resolve(names[sceneAt] + "-" + frame + ".png").toString());
      if (frame < FRAMES) return;
      save();
    } catch (Throwable problem) {
      writing = true;
      note("STOPPED " + problem);
      problem.printStackTrace();
      try { save(); } catch (IOException lost) { lost.printStackTrace(); }
    }
    writing = false;
    try { scene.onExit(); } catch (Throwable ignored) { }
    frame = 0;
    if (++passAt == PASSES.length) { passAt = 0; sceneAt++; }
  }

  void save() throws IOException {
    Path file = outFolder.resolve(names[sceneAt] + "." + PASSES[passAt] + ".txt.gz");
    try (Writer out = new OutputStreamWriter(new GZIPOutputStream(Files.newOutputStream(file)))) { out.append(log); }
    System.out.println("[trace] " + names[sceneAt] + " " + PASSES[passAt] + " " + log.length() / 1024 + " KB " + millisReal() / 1000 + " s");
  }
  static long millisReal() { return System.currentTimeMillis() - java.lang.management.ManagementFactory.getRuntimeMXBean().getStartTime(); }

  // The parts of drawFrame() a scene can notice, in its order.
  void oneFrame() {
    frameClock.fixedModeMillisThisDraw();
    config.logicalFrameCount++;
    speedTest.feedTestSignal(audio);
    audio.forward();
    audio.detectBeat();
    analyzer.update(audio);
    spatial.update(audio);
    scene.onAudioTick();
    if (passAt == 1) play(frame);
    if (WRITTEN.contains(frame)) {
      StringBuilder heard = new StringBuilder("sound");
      for (float value : new float[] { analyzer.bass, analyzer.mid, analyzer.high, analyzer.master, analyzer.beatPhase, analyzer.kick.level, analyzer.vocals.level, analyzer.hats.level }) heard.append(' ').append(value);
      note(heard.append(' ').append(analyzer.isBeat).toString());
    }
    PGraphics pg = sceneBuffer;
    pg.beginDraw();
    pg.colorMode(RGB, 255);
    pg.rectMode(CORNER);
    pg.ellipseMode(CENTER);
    pg.imageMode(CORNER);
    pg.hint(ENABLE_DEPTH_TEST);
    pg.textFont(monoFont);
    pg.pushStyle();
    pg.pushMatrix();
    frameClock.beginSceneFrame(config.STATE);
    scene.drawScene(pg);
    pg.popMatrix();
    pg.popStyle();
    pg.endDraw();
  }

  // ── A made-up player ── the same formulas are in tests/player.ts ──
  void play(int tick) {
    Controller c = controller;
    c.lx = WIDTH * (0.5f + 0.4f * (float) Math.sin(tick / 40.0));
    c.ly = HEIGHT * (0.5f + 0.4f * (float) Math.sin(tick / 55.0 + 1));
    c.rx = WIDTH * (0.5f + 0.4f * (float) Math.sin(tick / 33.0 + 2));
    c.ry = HEIGHT * (0.5f + 0.4f * (float) Math.sin(tick / 47.0 + 3));
    c.lt = Math.max(0, (float) Math.sin(tick / 60.0));
    c.rt = Math.max(0, (float) Math.sin(tick / 45.0 + 1));
    int step = tick / 12, inStep = tick % 12;
    boolean held = inStep < 3, pressed = inStep == 0, released = inStep == 3;
    clearButtons();
    switch (step % 10) {
      case 0: c.aButton = held; c.aJustPressed = pressed; c.aJustReleased = released; break;
      case 1: c.bButton = held; c.bJustPressed = pressed; c.bJustReleased = released; break;
      case 2: c.xButton = held; c.xJustPressed = pressed; c.xJustReleased = released; break;
      case 3: c.yButton = held; c.yJustPressed = pressed; c.yJustReleased = released; break;
      case 4: c.dpadUpHeld = held; c.dpadUpJustPressed = pressed; c.dpadUpJustReleased = released; break;
      case 5: c.dpadRightHeld = held; c.dpadRightJustPressed = pressed; c.dpadRightJustReleased = released; break;
      case 6: c.dpadDownHeld = held; c.dpadDownJustPressed = pressed; c.dpadDownJustReleased = released; break;
      case 7: c.dpadLeftHeld = held; c.dpadLeftJustPressed = pressed; c.dpadLeftJustReleased = released; break;
      case 8: c.leftStickClickButton = held; c.leftStickClickJustPressed = pressed; c.leftStickClickJustReleased = released; break;
      default: c.rightStickClickButton = held; c.rightStickClickJustPressed = pressed; c.rightStickClickJustReleased = released;
    }
    scene.applyController(c);
    if (inStep == 6) scene.handleKey(KEYS.charAt(step % KEYS.length()));
  }

  void clearButtons() {
    Controller c = controller;
    c.aButton = c.bButton = c.xButton = c.yButton = c.dpadUpHeld = c.dpadDownHeld = c.dpadLeftHeld = c.dpadRightHeld = c.leftStickClickButton = c.rightStickClickButton = false;
    c.aJustPressed = c.bJustPressed = c.xJustPressed = c.yJustPressed = c.dpadUpJustPressed = c.dpadDownJustPressed = c.dpadLeftJustPressed = c.dpadRightJustPressed = c.leftStickClickJustPressed = c.rightStickClickJustPressed = false;
    c.aJustReleased = c.bJustReleased = c.xJustReleased = c.yJustReleased = c.dpadUpJustReleased = c.dpadDownJustReleased = c.dpadLeftJustReleased = c.dpadRightJustReleased = c.leftStickClickJustReleased = c.rightStickClickJustReleased = false;
  }

  void clearController() {
    clearButtons();
    controller.lx = controller.rx = WIDTH / 2f;
    controller.ly = controller.ry = HEIGHT / 2f;
    controller.lt = controller.rt = 0;
  }
}

// Writes the outermost calls only: ellipse() is one line, not the vertices it makes.
abstract class Recording extends PGraphics3D {
  int depth = 0;

  void enter(String name, Object... given) {
    if (depth++ > 0 || !TraceRun.wanted()) return;
    StringBuilder line = TraceRun.log.append(name);
    for (Object value : given) line.append(' ').append(text(value));
    line.append('\n');
  }

  static String text(Object value) {
    if (value == null) return "null";
    if (value instanceof Float f) return f == Math.rint(f) && Math.abs(f) < 1e7 ? String.valueOf((long) (float) f) : String.valueOf(f);
    if (value instanceof Character c) return "'" + c + "'";
    if (value instanceof String s) return "'" + s.replace("\n", "\\n") + "'";
    if (value instanceof PGraphics g) return "G" + g.width + "x" + g.height;
    if (value instanceof PImage i) return "I" + i.width + "x" + i.height + average(i);
    if (value instanceof PShape s) return "S" + count(s);
    if (value instanceof TraceShader) return "shader";
    if (value instanceof PFont) return "font";
    if (value instanceof PMatrix3D m) return "[" + m.m00 + "," + m.m01 + "," + m.m02 + "," + m.m03 + "," + m.m10 + "," + m.m11 + "," + m.m12 + "," + m.m13 + "," + m.m20 + "," + m.m21 + "," + m.m22 + "," + m.m23 + "," + m.m30 + "," + m.m31 + "," + m.m32 + "," + m.m33 + "]";
    if (value instanceof float[] list) { StringBuilder all = new StringBuilder("["); for (float f : list) all.append(all.length() > 1 ? "," : "").append(text(f)); return all + "]"; }
    if (value instanceof boolean[] || value instanceof int[]) return "list";
    return value.toString();
  }

  static String average(PImage image) {
    if (image.pixels == null || image.pixels.length == 0) return "";
    double red = 0, green = 0, blue = 0;
    for (int c : image.pixels) { red += c >> 16 & 255; green += c >> 8 & 255; blue += c & 255; }
    int n = image.pixels.length;
    return String.format(Locale.ROOT, "(%.0f,%.0f,%.0f)", red / n, green / n, blue / n);
  }

  static int count(PShape shape) {
    int total = shape.getVertexCount();
    for (int i = 0; i < shape.getChildCount(); i++) total += count(shape.getChild(i));
    return total;
  }

  @Override public PShader loadShader(String fragment) { return TraceShader.like(parent, super.loadShader(fragment)); }
  @Override public PShader loadShader(String fragment, String vertex) { return TraceShader.like(parent, super.loadShader(fragment, vertex)); }
}

class TraceShader extends PShader {
  TraceShader(PApplet parent, String[] vertex, String[] fragment) { super(parent, vertex, fragment); }

  static PShader like(PApplet parent, PShader made) {
    if (made == null || made instanceof TraceShader) return made;
    try { return new TraceShader(parent, source(made, "vertexShaderSource"), source(made, "fragmentShaderSource")); }
    catch (ReflectiveOperationException e) { throw new IllegalStateException(e); }
  }
  static String[] source(PShader made, String field) throws ReflectiveOperationException {
    Field f = PShader.class.getDeclaredField(field);
    f.setAccessible(true);
    return (String[]) f.get(made);
  }

  void write(String name, Object... values) {
    if (!TraceRun.wanted()) return;
    StringBuilder line = TraceRun.log.append("uniform ").append(name);
    for (Object value : values) line.append(' ').append(Recording.text(value));
    line.append('\n');
  }
  @Override public void set(String n, int a) { write(n, a); super.set(n, a); }
  @Override public void set(String n, int a, int b) { write(n, a, b); super.set(n, a, b); }
  @Override public void set(String n, int a, int b, int c) { write(n, a, b, c); super.set(n, a, b, c); }
  @Override public void set(String n, int a, int b, int c, int d) { write(n, a, b, c, d); super.set(n, a, b, c, d); }
  @Override public void set(String n, float a) { write(n, a); super.set(n, a); }
  @Override public void set(String n, float a, float b) { write(n, a, b); super.set(n, a, b); }
  @Override public void set(String n, float a, float b, float c) { write(n, a, b, c); super.set(n, a, b, c); }
  @Override public void set(String n, float a, float b, float c, float d) { write(n, a, b, c, d); super.set(n, a, b, c, d); }
  @Override public void set(String n, PVector v) { write(n, v.x, v.y, v.z); super.set(n, v); }
  @Override public void set(String n, boolean a) { write(n, a); super.set(n, a); }
  @Override public void set(String n, float[] v) { write(n, v); super.set(n, v); }
  @Override public void set(String n, float[] v, int size) { write(n, v); super.set(n, v, size); }
  @Override public void set(String n, PImage t) { write(n, t instanceof PGraphics ? t : "image"); super.set(n, t); }
}
