import java.util.HashSet;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.Queue;

enum MazeState { STATIONARY, MOVING, TURNING, JUMPING, FALLING }

// Collect the prism on the upper face, then reach the gold exit.
class MazePuzzleScene implements IScene {

  // ── Level Logic ──────────────────────────────────────────────────────────
  HashSet<String> blocks;
  HashSet<String> spikes;
  ArrayList<int[]> goals;  // ordered list of [x,y,z] goal-floor positions
  final float BLOCK_SIZE = 100;

  int   currentLevel       = 0;
  final int LEVEL_COUNT    = 3;
  boolean levelComplete    = false;
  int levelCompleteTimer   = 0;
  final int LEVEL_COMPLETE_FRAMES = 120;  // 2 s at 60 fps before loading next level

  // Per-level start position (set by setupLevel)
  PVector startPos;
  PVector startForward;

  // ── State ───────────────────────────────────────────────────────────────
  MazeState state = MazeState.STATIONARY;
  PVector pos;           // Current discrete grid position (center of tile)
  PVector up;            // Current gravity UP
  PVector forward;       // Current forward heading

  PVector animStartPos, animEndPos;
  PVector animStartFwd, animEndFwd;
  float animTimer = 1.0;

  float ballRoll = 0;
  float rollDistance = 0;
  int keyRoll, stickRoll;
  PVector smoothPos = new PVector();
  float smoothRoll;
  float ballSpin = 0;

  // Audio physics
  float jumpY = 0;
  float jumpVel = 0;
  final float GRAVITY_CONST = 0.015;

  // Movement constants
  final int MOVE_FORWARD = 1;
  final int MOVE_BACKWARD = -1;
  final int TURN_RIGHT = 1;
  final int TURN_LEFT = -1;
  final float ANALOG_MOVE_THRESHOLD = 0.6;
  final float ANALOG_FORWARD_JUMP_THRESHOLD = 0.35;
  final float ANALOG_CAMERA_THRESHOLD = 0.2;
  final float MOVE_ANIMATION_SPEED = 1.0 / 13;
  final float JUMP_ANIMATION_SPEED = 0.04;
  final float JUMP_HEIGHT = 0.5;
  final float ANIMATION_COMPLETE_FRACTION = 1.0;
  final float PULSE_LERP_SPEED = 0.2;
  final float PULSE_INTENSITY = 50;
  final int AMBIENT_HUE = 150;
  final int AMBIENT_SAT = 30;
  final int AMBIENT_BRIGHT_BASE = 165;
  final int AMBIENT_BRIGHT_PULSE = 50;
  final int DIR_LIGHT_R = 0;
  final int DIR_LIGHT_G = 0;
  final int DIR_LIGHT_B = 155;
  final float DIR_LIGHT_X = 1;
  final float DIR_LIGHT_Y = -1;
  final float DIR_LIGHT_Z = -1;
  final float DELTA_TIME = 0.016;
  final float BALL_SPIN_SCALE = 0.1;
  final float FALL_RESET_Y = -20;
  final float TRANSITION_SPEED = 0.08;
  final float CAMERA_SNAP_LERP = 0.1;
  final float CAMERA_ROTATION_SPEED = 0.05;
  final float CAMERA_PITCH_SPEED = 0.04;
  final float CAMERA_PITCH_MIN = 0.1;
  final float CAMERA_PITCH_MAX = 1.4;
  final float CAM_FOV = PI/3.0;
  final float CAM_NEAR_CLIP = 10;
  final float CAM_FAR_CLIP = 10000;
  final float BALL_RADIUS = 35;
  final String[] skies = {"auto_nebula", "auto_horizon", "auto_stars"};
  final int[][] prisms = {{-2,0,1}, {0,0,4}, {4,0,4}};
  final int[][] shields = {{2,0,1}, {0,0,-3}, {-2,0,4}};
  Skybox sky = new Skybox();
  PShader glass;
  PShape marble;
  boolean unlocked, protectedBall, shieldTaken;
  float burst;
  final float AUTO_THINK_DOT_PERIOD = 15;
  final int AUTO_THINK_DOT_COUNT = 4;
  final float AUTO_THINK_MIN_WIDTH = 100;
  final float AUTO_THINK_PADDING = 18;
  
  final float AUTO_THINK_HEIGHT = 20;
  final float AUTO_THINK_CORNER_RADIUS = 10;

  // ── Camera ─────────────────────────────────────────────────────────────
  float camAngle = 0;
  float camPitch = 0.4;
  float camDist = 550;
  float targetCamAngle = 0;
  float targetCamPitch = 0.4;
  int camIdleFrames = 0;
  final int SNAP_BACK_DELAY = 60;

  PVector oldUp, targetUp;
  PVector oldForward, targetForward;
  float transitionFrac = 1.0;

  float pulse = 0;
  float u_time = 0;

  boolean autoMode = false;
  float autoThinkTimer = 0;
  final float AUTO_THINK_FRAMES = 45; // legacy; unused with beat-lock
  final float AUTO_BEAT_MOVE_DELAY = 12; // frames between beat-triggered moves
  final float AUTO_NO_BEAT_FALLBACK = 240; // 4 s without beat → step anyway
  int autoBeatCooldown = 0;
  boolean stickTurnLatched = false;
  boolean stickMoveLatched = false;

  InputChord chord = new InputChord(3);  // ~50ms window @60fps

  int idleFrames = 0;
  final int IDLE_AUTO_FRAMES = 360;        // 6 s at 60 fps -> auto-enable
  final int IDLE_COUNTDOWN_FRAMES = 300;   // last 5 s show countdown HUD
  final float IDLE_RESET_STICK = 0.45;     // higher than camera-look threshold to ignore stick drift

  MazePuzzleScene() {
    blocks = new HashSet<String>();
    spikes = new HashSet<String>();
    goals  = new ArrayList<int[]>();
    chord.register("moveFwd", "jumpUp", "jumpFwd");
    setupLevel(0);
    resetPlayer();
  }

  // ── Level definitions ─────────────────────────────────────────────────

  void setupLevel(int level) {
    blocks.clear(); spikes.clear(); goals.clear();
    currentLevel = level;
    unlocked = protectedBall = shieldTaken = false;
    burst = 0;
    switch (level) {
      case 0: setupLevel0(); break;
      case 1: setupLevel1(); break;
      case 2: setupLevel2(); break;
    }
  }

  // Level 1 - Tutorial: open platform, one ramp, one bridge, one spike.
  // Navigate north to the goal.
  void setupLevel0() {
    for (int x = -2; x <= 2; x++) for (int z = -2; z <= 2; z++) addBlock(x, 0, z);
    addBlock(0, 0, 4); addBlock(0, 0, 5);
    addBlock(3, 0, 0); addBlock(3, 1, 0); addBlock(3, 2, 0);
    spikes.add("3,3,0");   // spike at top of east ramp (player position)
    addBlock(-4, 0, 0); addBlock(-5, 0, 0);
    blocks.remove("0,0,0"); // hole in platform
    addGoal(0, 0, 5);       // goal at north bridge end
    startPos     = new PVector(0, 1, -2);
    startForward = new PVector(0, 0, 1);
  }

  // Level 2 - The L-Track: single-tile path forming an L-shape.
  // Dodge 3 spikes, turn right at the junction, reach the end.
  void setupLevel1() {
    for (int z = -4; z <= 4; z++) addBlock(0, 0, z);   // vertical leg
    for (int x = 1; x <= 6; x++) addBlock(x, 0, 4);    // horizontal leg
    spikes.add("0,1,-2");   // south stretch
    spikes.add("0,1,2");    // north stretch before turn
    spikes.add("4,1,4");    // east arm
    addGoal(6, 0, 4);
    startPos     = new PVector(0, 1, -4);
    startForward = new PVector(0, 0, 1);
  }

  // Level 3 - The Ring: outer square ring with a center cross.
  // Gaps in the ring require jumping. Center cross is spiked - use the ring.
  void setupLevel2() {
    // Outer ring
    for (int x = -4; x <= 4; x++) { addBlock(x, 0, 4); addBlock(x, 0, -4); }
    for (int z = -3; z <= 3; z++) { addBlock(-4, 0, z); addBlock(4, 0, z); }
    // Gaps in ring sides - must be jumped
    blocks.remove("0,0,4");   // top gap
    blocks.remove("0,0,-4");  // bottom gap
    blocks.remove("-4,0,0");  // left gap
    blocks.remove("4,0,0");   // right gap
    // Inner cross
    for (int x = -2; x <= 2; x++) addBlock(x, 0, 0);
    for (int z = -2; z <= 2; z++) addBlock(0, 0, z);
    // Spike the entire inner cross - player must stay on outer ring
    for (int x = -2; x <= 2; x++) spikes.add(x + ",1,0");
    for (int z = -1; z <= 1; z++) spikes.add("0,1," + z);
    // Additional ring spikes for challenge
    spikes.add("-4,1,2");
    spikes.add("4,1,-2");
    spikes.add("2,1,4");
    spikes.add("-2,1,-4");
    // Goal at bottom-right corner (opposite start)
    addGoal(4, 0, -4);
    startPos     = new PVector(-4, 1, 4);
    startForward = new PVector(1, 0, 0);   // face east along top ring
  }

  void addBlock(int x, int y, int z) { blocks.add(x + "," + y + "," + z); }
  boolean hasBlock(int x, int y, int z) { return blocks.contains(x + "," + y + "," + z); }
  boolean hasSpike(int x, int y, int z) { return spikes.contains(x + "," + y + "," + z); }

  void addGoal(int x, int y, int z)        { goals.add(new int[]{x, y, z}); }
  boolean hasGoalAt(int x, int y, int z)   {
    for (int[] g : goals) if (g[0] == x && g[1] == y && g[2] == z) return true;
    return false;
  }

  void resetPlayer() {
    pos     = startPos.copy();
    up      = new PVector(0, 1, 0);
    forward = startForward.copy();
    animStartPos = pos.copy(); animEndPos = pos.copy();
    animStartFwd = forward.copy(); animEndFwd = forward.copy();
    oldUp = up.copy(); targetUp = up.copy();
    oldForward = forward.copy(); targetForward = forward.copy();
    state = MazeState.STATIONARY;
    animTimer = 1.0; transitionFrac = 1.0;
    jumpY = 0; jumpVel = 0; ballRoll = 0; ballSpin = 0;
    camAngle = 0; camPitch = 0.4; targetCamAngle = 0; targetCamPitch = 0.4;
    camIdleFrames = 0;
    autoThinkTimer = 0;
    autoBeatCooldown = 0;
    stickTurnLatched = false;
    stickMoveLatched = false;
    keyRoll = stickRoll = 0;
    smoothPos.set(pos);
    smoothRoll = 0;
    chord.clear();
    idleFrames = 0;
    autoPath.clear(); autoPathIdx = 0;
    autoVisited.clear(); autoWaypoints = 0;
  }

  void onEnter() {
    if (glass == null) {
      glass = loadShader("maze_prism.glsl", "maze_prism.vert");
      marble = createShape(SPHERE, BALL_RADIUS);
      marble.disableStyle();
    }
    setupLevel(0);
    levelComplete = false;
    levelCompleteTimer = 0;
    autoMode = false;
    resetPlayer();
  }
  void onExit()  { }

  void drawScene(PGraphics pg) {
    pg.beginDraw();
    pg.background(0);

    pg.colorMode(HSB, 360, 255, 255);

    updateLogic();
    // Filter translation and spin together. The collision grid stays exact.
    float follow = ease(0.34);
    smoothPos.lerp(state == MazeState.FALLING ? pos : PVector.lerp(animStartPos, animEndPos, animTimer), follow);
    smoothRoll = lerp(smoothRoll, ballRoll, follow);
    setupCamera(pg);
    pg.colorMode(RGB, 255);
    loadSkyboxByName(sky, skies[currentLevel]);
    pg.pushMatrix();
    // The board uses +Y up, while the shared sky uses -Y up.
    pg.rotateX(PI);
    sky.draw(pg);
    pg.popMatrix();
    pg.noLights();
    drawPlanet(pg);
    pg.noLights();
    pg.colorMode(HSB, 360, 255, 255);

    pg.ambientLight(AMBIENT_HUE, AMBIENT_SAT, AMBIENT_BRIGHT_BASE + pulse * AMBIENT_BRIGHT_PULSE);
    pg.directionalLight(DIR_LIGHT_R, DIR_LIGHT_G, DIR_LIGHT_B, DIR_LIGHT_X, DIR_LIGHT_Y, DIR_LIGHT_Z);
    // isBeat stays true for one whole logic tick, so easing toward it over
    // every frame of that tick adds up to the same rise as one 60 fps frame.
    pulse = lerp(pulse, analyzer.isBeat ? 1.0 : 0.0, ease(PULSE_LERP_SPEED));  // fps-ok: eased by time, so total rise over the tick equals one 60 fps frame

    for (String key : blocks) {
      String[] p = key.split(",");
      drawBlock(pg, int(p[0]), int(p[1]), int(p[2]), false);
    }
    for (String key : spikes) {
      String[] p = key.split(",");
      drawBlock(pg, int(p[0]), int(p[1]), int(p[2]), true);
    }
    for (int[] g : goals) drawGoalBlock(pg, g[0], g[1], g[2]);
    pg.noLights();
    if (!unlocked) drawRelic(pg, prisms[currentLevel], false);
    if (!shieldTaken) drawRelic(pg, shields[currentLevel], true);
    drawBall(pg);

    // ── 2D overlay ──────────────────────────────────────────────────────
    pg.hint(PConstants.DISABLE_DEPTH_TEST);
    pg.camera();
    pg.perspective();
    pg.colorMode(RGB, 255);

    // Level indicator (top-left)
    float ts = uiScale();
    pg.textFont(monoFont);
    pg.textSize(11 * ts);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 215, 80, 200);
    pg.text("Level " + (currentLevel + 1) + " / " + LEVEL_COUNT,
            12 * ts, 12 * ts);
    pg.textSize(10 * ts);
    pg.fill(autoMode ? color(100, 255, 150) : color(255, 200, 80));
    pg.text(autoMode ? "AUTO MODE" : "PLAYER MODE",
            12 * ts, 30 * ts);

    pg.textAlign(RIGHT, TOP);
    pg.noStroke();
    pg.fill(6, 10, 32, 195);
    pg.rect(pg.width-212*ts, 8*ts, 204*ts, 48*ts, 8*ts);
    pg.fill(255, 224, 126);
    pg.text(unlocked ? "EXIT OPEN" : "FIND THE PRISM", pg.width-18*ts, 15*ts);
    pg.fill(119, 245, 255);
    pg.text(protectedBall ? "SHIELD  /  1 HIT" : shieldTaken ? "SHIELD USED" : "CYAN RINGS  /  SHIELD",
            pg.width-18*ts, 33*ts);
    pg.textAlign(LEFT, TOP);

    // Idle countdown: top-center banner + progress bar.
    int framesToAuto = IDLE_AUTO_FRAMES - idleFrames;
    if (!autoMode && framesToAuto > 0 && framesToAuto <= IDLE_COUNTDOWN_FRAMES) {
      int secs = (framesToAuto + 59) / 60;
      pg.fill(160, 255, 215);
      pg.text("Auto in " + secs + "s", 12*ts, 48*ts);
    }

    if (autoMode && state == MazeState.STATIONARY && !levelComplete && autoThinkTimer > 0) {
      String dots = "";
      int dotCount = ((int)animationFrames() / (int)AUTO_THINK_DOT_PERIOD) % AUTO_THINK_DOT_COUNT;
      for (int i = 0; i < dotCount; i++) dots += ".";
      String thinking = "Thinking" + dots;
      float bx = 12 * ts;
      float by = 48 * ts;
      float bw = max(pg.textWidth(thinking) + AUTO_THINK_PADDING * ts, AUTO_THINK_MIN_WIDTH * ts);
      float bh = AUTO_THINK_HEIGHT * ts;
      pg.noStroke();
      pg.fill(0, 0, 0, 170);
      pg.rect(bx, by, bw, bh, AUTO_THINK_CORNER_RADIUS * ts);
      pg.stroke(255, 255, 255, 200);
      pg.strokeWeight(1);
      pg.noFill();
      pg.rect(bx, by, bw, bh, AUTO_THINK_CORNER_RADIUS * ts);
      pg.noStroke();
      pg.fill(255);
      pg.textAlign(LEFT, CENTER);
      pg.textSize(9 * ts);
      pg.text(thinking, bx + 9 * ts, by + bh * 0.52);
    }

    // Level complete flash
    if (levelComplete) {
      float alpha = map(levelCompleteTimer, LEVEL_COMPLETE_FRAMES, 0, 220, 0);
      pg.noStroke();
      pg.fill(255, 215, 0, (int)(alpha * 0.4));
      pg.rect(0, 0, pg.width, pg.height);
      pg.fill(255, 255, 255, (int)alpha);
      pg.textSize(32 * ts);
      pg.textAlign(CENTER, CENTER);
      pg.text("LEVEL COMPLETE!", pg.width / 2, pg.height / 2);
      if (currentLevel + 1 < LEVEL_COUNT) {
        pg.textSize(14 * ts);
        pg.fill(255, 215, 80, (int)(alpha * 0.8));
        pg.text("Loading level " + (currentLevel + 2) + "...",
                pg.width / 2, pg.height / 2 + 40 * ts);
      } else {
        pg.textSize(14 * ts);
        pg.fill(255, 215, 80, (int)(alpha * 0.8));
        pg.text("All levels complete! Restarting...",
                pg.width / 2, pg.height / 2 + 40 * ts);
      }
    }

    pg.hint(PConstants.ENABLE_DEPTH_TEST);
    pg.endDraw();
  }

  // Runs every drawn frame. Motion (rolling, jumping, falling, camera) moves
  // by elapsed time; the frame counters (level-complete wait, idle and auto
  // timers) count 60 Hz logic ticks, as applyController() resets them there.
  void updateLogic() {
    burst = max(0, burst-stepAt60(0.025));
    u_time += stepAt60(DELTA_TIME);
    ballSpin += stepAt60(analyzer.mid * BALL_SPIN_SCALE);

    // Level complete countdown
    if (levelComplete) {
      if (newTick()) levelCompleteTimer--;
      if (levelCompleteTimer <= 0) {
        int next = (currentLevel + 1) % LEVEL_COUNT;
        setupLevel(next);
        resetPlayer();
        levelComplete = false;
      }
      return;  // freeze movement during transition
    }

    boolean rolling = state == MazeState.MOVING;
    float remainder = 0;
    if (state != MazeState.STATIONARY && state != MazeState.FALLING) {
      float speed = (state == MazeState.JUMPING) ? JUMP_ANIMATION_SPEED : MOVE_ANIMATION_SPEED;
      float step = stepAt60(speed);
      float progress = min(1-animTimer, step);
      remainder = step-progress;
      animTimer += progress;
      if (state == MazeState.MOVING || state == MazeState.JUMPING)
        ballRoll += progress*rollDistance/BALL_RADIUS;
      if (state == MazeState.JUMPING) jumpY = sin(animTimer * PI) * JUMP_HEIGHT;
      if (animTimer >= ANIMATION_COMPLETE_FRACTION) completeAction();
    }

    if (transitionFrac < 1.0) {
      transitionFrac += stepAt60(TRANSITION_SPEED);
      if (transitionFrac > 1.0) transitionFrac = 1.0;
    }

    if (state == MazeState.STATIONARY) {
      // Death check
      String cell = round(pos.x)+","+round(pos.y)+","+round(pos.z);
      if (spikes.contains(cell)) {
        if (!protectedBall) { resetPlayer(); return; }
        spikes.remove(cell);
        protectedBall = false;
        burst = 1;
      }
      if (!unlocked && onRelic(prisms[currentLevel])) {
        unlocked = true;
        burst = 1;
        autoPath.clear();
      }
      if (!shieldTaken && onRelic(shields[currentLevel])) {
        protectedBall = shieldTaken = true;
        burst = 1;
      }
      if (unlocked && onExit(round(pos.x),round(pos.y),round(pos.z),round(up.y))) {
        levelComplete = true;
        levelCompleteTimer = LEVEL_COMPLETE_FRAMES;
      } else if (rolling && !autoMode && transitionFrac >= 1) {
        // Carry fractional frame time across flat joins. A fresh press is
        // required to commit to a gravity change or an unsafe landing.
        int dir = keyRoll != 0 ? keyRoll : stickRoll;
        PVector next = PVector.add(pos,PVector.mult(forward,dir));
        if (dir != 0 && hasSupportBelow(next) && !isSolidCell(next)
            && (protectedBall || !hasSpikeAtPosition(next))) {
          tryMove(dir);
          animTimer = min(1,remainder);
          ballRoll += animTimer*rollDistance/BALL_RADIUS;
          idleFrames = 0;
        }
      }
    }

    if (state == MazeState.FALLING) {
      pos.add(PVector.mult(up, stepAt60(jumpVel)));
      jumpVel -= stepAt60(GRAVITY_CONST);
      // Reset when ball has fallen far along its current up-axis (works for any gravity direction).
      if (PVector.dot(pos, up) < FALL_RESET_Y) resetPlayer();
    }

    if (newTick()) updateTickCounters();

    // Camera snapback
    if (camIdleFrames > SNAP_BACK_DELAY) {
      camAngle = lerp(camAngle, targetCamAngle, ease(CAMERA_SNAP_LERP));
      camPitch = lerp(camPitch, targetCamPitch, ease(CAMERA_SNAP_LERP));
    }
  }

  // Once per 60 Hz logic tick: idle countdown, auto-play timing, camera idle.
  void updateTickCounters() {
    idleFrames++;
    if (!autoMode && idleFrames > IDLE_AUTO_FRAMES) {
      autoMode = true;
      autoThinkTimer = 0;
    }

    if (autoMode && state == MazeState.STATIONARY && !levelComplete) {
      autoThinkTimer += 1;
      if (autoBeatCooldown > 0) autoBeatCooldown--;
      if (analyzer.isBeat && autoBeatCooldown == 0) {
        attemptAutoMove();
        autoBeatCooldown = (int)AUTO_BEAT_MOVE_DELAY;
      } else if (autoThinkTimer >= AUTO_NO_BEAT_FALLBACK) {
        // safety net: if no beats detected for a long stretch, step anyway
        attemptAutoMove();
      }
    }

    camIdleFrames++;
  }

  void completeAction() {
    pos = new PVector(round(animEndPos.x), round(animEndPos.y), round(animEndPos.z));
    forward = animEndFwd.copy();
    animTimer = 1.0; jumpY = 0;
    state = MazeState.STATIONARY;
    autoThinkTimer = 0;
    autoVisited.add(round(pos.x)+","+round(pos.y)+","+round(pos.z));
    if (!hasBlock(round(pos.x - up.x), round(pos.y - up.y), round(pos.z - up.z))) {
      state = MazeState.FALLING; jumpVel = 0;
    }
  }

  void setupCamera(PGraphics pg) {
    PVector curUp = PVector.lerp(oldUp, targetUp, transitionFrac).normalize();
    PVector curFwd = getCameraForward(curUp);
    PVector vPos = smoothPos;

    PVector right = curUp.cross(curFwd).normalize();
    PVector rotFwd = PVector.add(PVector.mult(curFwd, cos(camAngle)), PVector.mult(right, sin(camAngle)));

    PVector worldBall = PVector.mult(vPos, BLOCK_SIZE).add(PVector.mult(curUp, jumpY * BLOCK_SIZE));
    PVector camOff = PVector.add(PVector.mult(rotFwd, -camDist * cos(camPitch)), PVector.mult(curUp, camDist * sin(camPitch)));

    pg.camera(worldBall.x + camOff.x, worldBall.y + camOff.y, worldBall.z + camOff.z,
              worldBall.x, worldBall.y, worldBall.z,
              -curUp.x, -curUp.y, -curUp.z);
    pg.perspective(CAM_FOV, (float)pg.width/pg.height, CAM_NEAR_CLIP, CAM_FAR_CLIP);
  }

  PVector getCameraForward(PVector curUp) {
    if (state == MazeState.TURNING) {
      PVector turningForward = PVector.lerp(animStartFwd, animEndFwd, animTimer);
      if (turningForward.magSq() > 0) return turningForward.normalize();
    }

    if (transitionFrac < 1.0) {
      PVector shiftingForward = PVector.lerp(oldForward, targetForward, transitionFrac);
      if (shiftingForward.magSq() > 0) return shiftingForward.normalize();
    }

    PVector stableForward = forward.copy();
    if (abs(stableForward.dot(curUp)) > 0.99) stableForward = targetForward.copy();
    if (stableForward.magSq() == 0) stableForward = new PVector(0, 0, 1);
    return stableForward.normalize();
  }

  void drawBlock(PGraphics pg, int x, int y, int z, boolean isSpike) {
    pg.pushMatrix();
    pg.translate(x * BLOCK_SIZE, y * BLOCK_SIZE, z * BLOCK_SIZE);
    pg.noStroke();
    float h = 195 + currentLevel*33 + 12*sin(x+z+u_time);
    if (isSpike) {
      pg.translate(0,-49,0);
      pg.fill(355,245,255);
      pg.box(84,4,84);
      for (int i=-1; i<=1; i++) for (int j=-1; j<=1; j++) {
        pg.beginShape(TRIANGLE_FAN);
        pg.fill(30,70,255);
        pg.vertex(i*26,42+pulse*7,j*26);
        pg.fill(350,255,235);
        for (int k=0; k<=4; k++)
          pg.vertex(i*26+13*cos(k*HALF_PI),2,j*26+13*sin(k*HALF_PI));
        pg.endShape();
      }
    } else {
      pg.fill(h,155,72);
      pg.box(99);
      pg.fill(h,195,195+60*pulse);
      pg.box(100,6,100);
      pg.translate(0,46,0);
      pg.fill(h,130,240);
      pg.box(98,8,98);
      pg.fill(h,135,125+20*((x+z)&1));
      pg.box(92,9,92);
    }
    pg.popMatrix();
  }

  boolean onRelic(int[] tile) {
    return up.y == 1 && pos.x == tile[0] && pos.y == tile[1]+1 && pos.z == tile[2];
  }

  void halo(PGraphics pg, float radius, float thickness) {
    pg.beginShape(QUAD_STRIP);
    for (int i=0; i<=48; i++) {
      float a = TWO_PI*i/48;
      pg.vertex(radius*cos(a),radius*sin(a),0);
      pg.vertex((radius+thickness)*cos(a),(radius+thickness)*sin(a),0);
    }
    pg.endShape();
  }

  // Distant, banded gas giant with rings passing behind the limb.
  void drawPlanet(PGraphics pg) {
    pg.pushMatrix();
    pg.translate(-1350, 100, 2100);
    pg.rotateY(-0.48);
    pg.rotateZ(-0.32);
    pg.colorMode(HSB,360,255,255);
    pg.noStroke();
    float hue = 315 + currentLevel*49;
    for (int j=0; j<48; j++) {
      pg.beginShape(QUAD_STRIP);
      for (int k=0; k<=64; k++) {
        float lon = k*TWO_PI/64;
        for (int m=j; m<=j+1; m++) {
          float lat = m*PI/48-HALF_PI;
          float dx = cos(lat)*sin(lon), dy = sin(lat), dz = cos(lat)*cos(lon);
          float light = max(0,0.7*dx+0.6*dy-0.36*dz);
          float stripe = sin(38*dy+2*sin(5*dx)+u_time*0.2);
          pg.fill((hue+22*stripe)%360,160+40*stripe,38+light*(164+35*stripe));
          pg.vertex(430*dx,430*dy,430*dz);
        }
      }
      pg.endShape();
    }
    pg.rotateX(1.32);
    for (int i=0; i<7; i++) {
      pg.fill((hue+45+i*4)%360,110,145+12*i+35*pulse);
      halo(pg,535+i*34,i%3==0 ? 24 : 6);
    }
    pg.popMatrix();
  }

  void drawRelic(PGraphics pg, int[] tile, boolean shield) {
    pg.pushMatrix();
    pg.translate(tile[0]*BLOCK_SIZE, 108+8*sin(u_time*3), tile[2]*BLOCK_SIZE);
    pg.rotateY(u_time*1.6);
    pg.noStroke();
    if (shield) {
      pg.fill(182,185,255);
      for (int i=0; i<3; i++) {
        pg.rotateY(PI/3);
        halo(pg,26+pulse*5,4);
      }
    } else {
      for (int side=-1; side<=1; side+=2) {
        pg.beginShape(TRIANGLE_FAN);
        pg.fill(46,55,255);
        pg.vertex(0,side*39,0);
        for (int i=0; i<=6; i++) {
          pg.fill((i*60+u_time*95)%360,220,255);
          pg.vertex(26*cos(i*PI/3),0,26*sin(i*PI/3));
        }
        pg.endShape();
      }
      pg.rotateX(HALF_PI);
      pg.fill(45,190,255);
      halo(pg,34+pulse*6,3);
    }
    pg.popMatrix();
  }

  void drawGoalBlock(PGraphics pg, int x, int y, int z) {
    pg.noLights();
    pg.pushMatrix();
    pg.translate(x*BLOCK_SIZE,y*BLOCK_SIZE+105,z*BLOCK_SIZE);
    pg.fill(45,210,unlocked ? 255 : 145);
    pg.noStroke();
    pg.rotateY(u_time);
    for (int i=0; i<3; i++) {
      pg.rotateY(PI/3);
      halo(pg,49+pulse*5,4);
    }
    if (!unlocked) {
      pg.rotateZ(QUARTER_PI);
      pg.box(8,62,8);
      pg.box(62,8,8);
    }
    pg.popMatrix();
  }

  void drawBall(PGraphics pg) {
    PVector vPos = smoothPos;
    PVector vFwd = PVector.lerp(animStartFwd, animEndFwd, animTimer).normalize();
    pg.pushMatrix();
    pg.translate(vPos.x*BLOCK_SIZE,vPos.y*BLOCK_SIZE,vPos.z*BLOCK_SIZE);
    PVector xAxis = up.cross(vFwd).normalize();
    pg.applyMatrix(xAxis.x, up.x, vFwd.x, 0, xAxis.y, up.y, vFwd.y, 0, xAxis.z, up.z, vFwd.z, 0, 0, 0, 0, 1);
    pg.noStroke();
    pg.pushMatrix();
    pg.translate(0,-48,0);
    pg.rotateX(HALF_PI);
    pg.fill(225,200,15,145);
    if (state != MazeState.FALLING && state != MazeState.JUMPING) pg.ellipse(0,0,60,60);
    pg.popMatrix();
    pg.translate(0,jumpY*BLOCK_SIZE+BALL_RADIUS-BLOCK_SIZE/2,0);
    if (protectedBall || burst>0) {
      pg.pushMatrix();
      pg.rotateX(HALF_PI+0.35*sin(u_time*3));
      pg.fill(180,160,255);
      if (protectedBall) halo(pg,43,2);
      pg.fill((u_time*150)%360,170,255,255*burst);
      if (burst>0) halo(pg,45+100*(1-burst),5);
      pg.popMatrix();
    }
    pg.rotateX(smoothRoll);
    pg.rotateY(ballSpin);
    pg.fill(autoMode ? 130 : 185,165,255);
    glass.set("phase",u_time*0.7);
    glass.set("energy",pulse);
    glass.set("charge",protectedBall ? 1.0 : 0.0);
    pg.shader(glass);
    pg.shape(marble);
    pg.resetShader();
    pg.popMatrix();
  }

  void applyController(Controller c) {
    if (levelComplete) return;
    float lx = map(c.lx, 0, width, -1, 1);
    float ly = map(c.ly, 0, height, -1, 1);
    float rx = map(c.rx, 0, width, -1, 1);
    float ry = map(c.ry, 0, height, -1, 1);
    boolean anyInput = c.aJustPressed || c.bJustPressed || c.xJustPressed || c.yJustPressed
        || c.lbJustPressed || c.rbJustPressed || c.startJustPressed || c.backJustPressed
        || abs(lx) > IDLE_RESET_STICK || abs(ly) > IDLE_RESET_STICK
        || abs(rx) > IDLE_RESET_STICK || abs(ry) > IDLE_RESET_STICK;
    stickRoll = abs(ly) > ANALOG_MOVE_THRESHOLD ? (ly < 0 ? 1 : -1) : 0;
    if (stickRoll == 0) stickMoveLatched = false;
    if (anyInput) idleFrames = 0;
    if (autoMode) {
      if (anyInput) { autoMode = false; autoPath.clear(); }
      return;
    }
    if ((state != MazeState.STATIONARY && state != MazeState.TURNING) || transitionFrac < 1.0) return;

    float dy = -map(c.ly, 0, height, -1, 1);
    float dx = map(c.lx, 0, width, -1, 1);

    if (state == MazeState.TURNING) {
      if (c.aJustPressed) {
        completeAction();
        tryJump(isForwardJumpHeld(dy));
      }
      return;
    }

    if (abs(dx) < ANALOG_MOVE_THRESHOLD * 0.5) stickTurnLatched = false;
    if (abs(dy) < ANALOG_MOVE_THRESHOLD * 0.5) stickMoveLatched = false;

    // Push edge events into chord buffer.
    if (c.aJustPressed) chord.press("jumpUp");
    if (dy > ANALOG_MOVE_THRESHOLD && !stickMoveLatched) {
      chord.press("moveFwd"); stickMoveLatched = true;
    } else if (dy < -ANALOG_MOVE_THRESHOLD && !stickMoveLatched) {
      chord.press("moveBack"); stickMoveLatched = true;
    }

    // Turns fire immediate (no chord pairings).
    if (dx > ANALOG_MOVE_THRESHOLD && !stickTurnLatched) {
      tryTurn(TURN_RIGHT); stickTurnLatched = true;
    } else if (dx < -ANALOG_MOVE_THRESHOLD && !stickTurnLatched) {
      tryTurn(TURN_LEFT); stickTurnLatched = true;
    }

    // Resolve buffered intents (chord matches + expired singles).
    for (String intent : chord.resolve()) {
      if (intent.equals("jumpFwd"))      tryJump(true);
      else if (intent.equals("jumpUp"))  tryJump(dy > ANALOG_FORWARD_JUMP_THRESHOLD);
      else if (intent.equals("moveFwd"))  tryMove(MOVE_FORWARD);
      else if (intent.equals("moveBack")) tryMove(MOVE_BACKWARD);
      if (state != MazeState.STATIONARY) break;
    }

    // A higher orbit looks down at the player. Stick up lowers the orbit.
    if (abs(rx) > ANALOG_CAMERA_THRESHOLD || abs(ry) > ANALOG_CAMERA_THRESHOLD) {
      camAngle += rx * CAMERA_ROTATION_SPEED;
      camPitch = constrain(camPitch + ry * CAMERA_PITCH_SPEED, CAMERA_PITCH_MIN, CAMERA_PITCH_MAX);
      camIdleFrames = 0;
    }
  }

  // Keep W, S and N from also switching scenes or controlling playback.
  boolean claimsKey(char k) {
    return "wasdWASD uUnNrR".indexOf(k) >= 0;
  }

  void handleKeyReleased(char k) {
    k = Character.toLowerCase(k);
    if ((k == 'w' && keyRoll == 1) || (k == 's' && keyRoll == -1)) keyRoll = 0;
  }

  void handleKey(char k) {
    k = Character.toLowerCase(k);
    if (k == 'w' || k == 's') {
      int dir = k == 'w' ? 1 : -1;
      if (keyRoll == dir) return;
      keyRoll = dir;
    }
    if ("wasd ".indexOf(k) >= 0) {
      autoMode = false;
      autoPath.clear();
    }
    if (levelComplete) return;
    idleFrames = 0;
    if ((state != MazeState.STATIONARY && state != MazeState.TURNING) || transitionFrac < 1.0) return;

    if (state == MazeState.TURNING) {
      if (k == ' ' || k == 'x' || k == 'X') {
        completeAction();
        tryJump(k == ' ');
      }
      return;
    }

    if (k == 'u' || k == 'U') {
      autoPath.clear();
      autoMode = !autoMode;
      autoThinkTimer = 0;
      return;
    }
    if (autoMode && k != 'r' && k != 'R' && k != 'n' && k != 'N') return;
    if (k == 'w') tryMove(MOVE_FORWARD); if (k == 's') tryMove(MOVE_BACKWARD);
    if (k == 'a') tryTurn(TURN_LEFT); if (k == 'd') tryTurn(TURN_RIGHT);
    if (k == ' ') tryJump(true);
    if (k == 'n' || k == 'N') {
      // Debug: skip to next level
      int next = (currentLevel + 1) % LEVEL_COUNT;
      setupLevel(next); resetPlayer();
    }
    if (k == 'r' || k == 'R') { setupLevel(currentLevel); resetPlayer(); }
  }

  void tryMove(int moveDir) {
    rollDistance = moveDir*BLOCK_SIZE;
    PVector fwd = PVector.mult(forward, moveDir);
    PVector target = PVector.add(pos, fwd);

    int floorX = round(target.x - up.x);
    int floorY = round(target.y - up.y);
    int floorZ = round(target.z - up.z);
    if (hasBlock(floorX, floorY, floorZ)) {
      animStartPos = pos.copy();
      animEndPos = target.copy();
      animTimer = 0;
      state = MazeState.MOVING;
      return;
    }

    int wallX = round(target.x);
    int wallY = round(target.y);
    int wallZ = round(target.z);
    if (hasBlock(wallX, wallY, wallZ)) {
      animStartPos = pos.copy();
      animEndPos = PVector.add(target, fwd);
      animTimer = 0;
      state = MazeState.MOVING;
      startGravityShift(fwd, PVector.mult(up.copy(), moveDir));
      return;
    }

    PVector curFloor = PVector.sub(pos, up);
    animStartPos = pos.copy();
    PVector rollDirVec = PVector.mult(forward, moveDir);
    animEndPos = PVector.add(curFloor, rollDirVec);
    animTimer = 0;
    state = MazeState.MOVING;
    PVector newUp = rollDirVec.copy();
    PVector newFwd = PVector.mult(up, -moveDir);
    startGravityShift(newUp, newFwd);
    return;
  }

  void tryTurn(int dir) {
    animStartFwd = forward.copy();
    animEndFwd = findTurnDirection(dir);
    animTimer = 0; state = MazeState.TURNING;
  }

  PVector findTurnDirection(int dir) {
    PVector candidate = forward.copy();
    for (int i = 0; i < 4; i++) {
      candidate = up.cross(candidate).mult(dir).normalize();
      if (isPlayableFacing(candidate)) return candidate;
    }
    return up.cross(forward).mult(dir).normalize();
  }

  // ── Auto-AI: BFS pathfinder ─────────────────────────────────────────────
  ArrayList<Integer> autoPath = new ArrayList<Integer>();
  int autoPathIdx = 0;
  HashSet<String> autoVisited = new HashSet<String>();
  int autoWaypoints = 0;
  final int AUTO_MAX_WAYPOINTS = 5;  // wander this many tiles before heading to goal

  void attemptAutoMove() {
    if (autoPathIdx >= autoPath.size()) planAutoPath();
    int move;
    if (autoPathIdx < autoPath.size()) {
      move = autoPath.get(autoPathIdx++);
    } else {
      // BFS failed - fall back to greedy
      ArrayList<Integer> choices = getValidAutoMoves();
      if (choices.size() == 0) return;
      move = choices.get(chooseAutoMove(choices));
    }
    if (move == 0) tryMove(MOVE_FORWARD);
    else if (move == 1) tryMove(MOVE_BACKWARD);
    else if (move == 2) tryTurn(TURN_RIGHT);
    else if (move == 3) tryTurn(TURN_LEFT);
    else if (move == 4) tryJump(true);
    autoThinkTimer = 0;
  }

  void planAutoPath() {
    autoPath.clear(); autoPathIdx = 0;
    // Track current cell as visited so explorer aims elsewhere
    autoVisited.add(round(pos.x)+","+round(pos.y)+","+round(pos.z));

    if (!unlocked) {
      bfsPathTo(prisms[currentLevel]);
      return;
    }
    if (autoWaypoints < AUTO_MAX_WAYPOINTS) {
      int[] target = pickExplorationTarget();
      if (target != null) {
        bfsPathTo(target);
        if (!autoPath.isEmpty()) { autoWaypoints++; return; }
      }
    }
    // Fall through: head to goal
    bfsPathTo(null);  // null target = use goal test
  }

  // BFS from current state. If targetCell != null, goal is "standing on that cell".
  // If null, goal is "standing on a goal block".
  void bfsPathTo(int[] targetCell) {
    int[] start = new int[]{
      round(pos.x), round(pos.y), round(pos.z),
      round(up.x),  round(up.y),  round(up.z),
      round(forward.x), round(forward.y), round(forward.z)
    };
    String startKey = stateKey(start);
    Queue<int[]> q = new LinkedList<int[]>();
    HashMap<String, String> parentKey = new HashMap<String, String>();
    HashMap<String, Integer> parentAct = new HashMap<String, Integer>();
    q.add(start); parentKey.put(startKey, null);
    String found = null;
    int explored = 0;
    while (!q.isEmpty() && explored < 6000) {
      int[] s = q.poll(); explored++;
      String k = stateKey(s);
      if (isGoalState(s, targetCell)) { found = k; break; }
      for (int a = 0; a < 5; a++) {
        int[] ns = simulateAction(s, a);
        if (ns == null) continue;
        String nk = stateKey(ns);
        if (parentKey.containsKey(nk)) continue;
        parentKey.put(nk, k); parentAct.put(nk, a);
        q.add(ns);
      }
    }
    if (found == null) return;
    ArrayList<Integer> rev = new ArrayList<Integer>();
    String cur = found;
    while (parentKey.get(cur) != null) {
      rev.add(parentAct.get(cur));
      cur = parentKey.get(cur);
    }
    for (int i = rev.size() - 1; i >= 0; i--) autoPath.add(rev.get(i));
  }

  boolean onExit(int x, int y, int z, int upY) {
    return upY == 1 && hasGoalAt(x,y-1,z);
  }

  boolean isGoalState(int[] s, int[] targetCell) {
    if (targetCell == prisms[currentLevel] && s[4] != 1) return false;
    if (targetCell == null) return onExit(s[0],s[1],s[2],s[4]);
    // standing on targetCell means pos == targetCell + up (i.e. floor below = targetCell)
    return s[0]-s[3] == targetCell[0] && s[1]-s[4] == targetCell[1] && s[2]-s[5] == targetCell[2];
  }

  // Flood-fill via BFS to find every block reachable as a "stand-on floor".
  // Returns one randomly chosen floor cell that hasn't been visited yet, or null.
  int[] pickExplorationTarget() {
    int[] start = new int[]{
      round(pos.x), round(pos.y), round(pos.z),
      round(up.x),  round(up.y),  round(up.z),
      round(forward.x), round(forward.y), round(forward.z)
    };
    Queue<int[]> q = new LinkedList<int[]>();
    HashSet<String> seen = new HashSet<String>();
    ArrayList<int[]> floorCells = new ArrayList<int[]>();
    q.add(start); seen.add(stateKey(start));
    int explored = 0;
    while (!q.isEmpty() && explored < 4000) {
      int[] s = q.poll(); explored++;
      int fx = s[0]-s[3], fy = s[1]-s[4], fz = s[2]-s[5];
      String floorKey = fx+","+fy+","+fz;
      if (!autoVisited.contains(floorKey)) {
        // dedupe floor cells across multiple state entries
        boolean dup = false;
        for (int[] c : floorCells) if (c[0]==fx && c[1]==fy && c[2]==fz) { dup = true; break; }
        if (!dup) floorCells.add(new int[]{fx, fy, fz});
      }
      for (int a = 0; a < 5; a++) {
        int[] ns = simulateAction(s, a);
        if (ns == null) continue;
        String nk = stateKey(ns);
        if (seen.contains(nk)) continue;
        seen.add(nk); q.add(ns);
      }
    }
    if (floorCells.isEmpty()) return null;
    return floorCells.get((int)random(floorCells.size()));
  }

  String stateKey(int[] s) {
    return s[0]+","+s[1]+","+s[2]+"|"+s[3]+","+s[4]+","+s[5]+"|"+s[6]+","+s[7]+","+s[8];
  }

  int[] simulateAction(int[] s, int a) {
    int px=s[0],py=s[1],pz=s[2], ux=s[3],uy=s[4],uz=s[5], fx=s[6],fy=s[7],fz=s[8];
    if (a == 0 || a == 1) {
      int md = (a == 0) ? 1 : -1;
      int dx = fx*md, dy = fy*md, dz = fz*md;
      int tx = px+dx, ty = py+dy, tz = pz+dz;
      int npx, npy, npz, nux, nuy, nuz, nfx, nfy, nfz;
      if (hasBlock(tx-ux, ty-uy, tz-uz)) {
        npx=tx; npy=ty; npz=tz;
        nux=ux; nuy=uy; nuz=uz;
        nfx=fx; nfy=fy; nfz=fz;
      } else if (hasBlock(tx, ty, tz)) {
        // wall: climb
        npx=tx+dx; npy=ty+dy; npz=tz+dz;
        nux=dx; nuy=dy; nuz=dz;
        nfx=ux*md; nfy=uy*md; nfz=uz*md;
      } else {
        // edge roll
        npx=px-ux+dx; npy=py-uy+dy; npz=pz-uz+dz;
        nux=dx; nuy=dy; nuz=dz;
        nfx=-ux*md; nfy=-uy*md; nfz=-uz*md;
      }
      if (hasSpike(npx,npy,npz)) return null;
      if (!hasBlock(npx-nux, npy-nuy, npz-nuz)) return null;
      return new int[]{npx,npy,npz, nux,nuy,nuz, nfx,nfy,nfz};
    } else if (a == 2 || a == 3) {
      int dir = (a == 2) ? 1 : -1;
      int cfx=fx, cfy=fy, cfz=fz;
      for (int i = 0; i < 4; i++) {
        int rx = (uy*cfz - uz*cfy) * dir;
        int ry = (uz*cfx - ux*cfz) * dir;
        int rz = (ux*cfy - uy*cfx) * dir;
        cfx=rx; cfy=ry; cfz=rz;
        int[] cand = new int[]{px,py,pz, ux,uy,uz, cfx,cfy,cfz};
        if (simulateAction(cand, 0) != null
            || simulateAction(cand, 1) != null
            || simulateAction(cand, 4) != null) {
          return cand;
        }
      }
      return null;
    } else if (a == 4) {
      int tx = px + fx*2, ty = py + fy*2, tz = pz + fz*2;
      if (!hasBlock(tx-ux, ty-uy, tz-uz)) return null;
      if (hasBlock(tx, ty, tz)) return null;
      if (hasSpike(tx, ty, tz)) return null;
      return new int[]{tx,ty,tz, ux,uy,uz, fx,fy,fz};
    }
    return null;
  }

  ArrayList<Integer> getValidAutoMoves() {
    ArrayList<Integer> valid = new ArrayList<Integer>();
    if (canMove(1)) valid.add(0);
    if (canMove(-1)) valid.add(1);
    if (canJump()) valid.add(4);
    if (true) {
      valid.add(2); // allow turns always as part of consideration
      valid.add(3);
    }
    return valid;
  }

  boolean canMove(int dir) {
    PVector fwd = PVector.mult(forward, dir);
    return canMoveInDirection(fwd);
  }

  boolean canMoveInDirection(PVector dir) {
    PVector fwd = dir.copy().normalize();
    PVector target = PVector.add(pos, fwd);
    int floorX = round(target.x - up.x);
    int floorY = round(target.y - up.y);
    int floorZ = round(target.z - up.z);
    if (hasBlock(floorX, floorY, floorZ)) return isSafeAutoLanding(target);
    int wallX = round(target.x);
    int wallY = round(target.y);
    int wallZ = round(target.z);
    if (hasBlock(wallX, wallY, wallZ)) return isSafeAutoLanding(PVector.add(target, fwd));
    return isSafeAutoLanding(PVector.add(PVector.sub(pos, up), fwd));
  }

  boolean canJump() {
    return canJumpInDirection(forward);
  }

  boolean canJumpInDirection(PVector dir) {
    PVector target = PVector.add(pos, PVector.mult(dir.copy().normalize(), 2));
    return hasSupportBelow(target) && !isSolidCell(target) && !hasSpikeAtPosition(target);
  }

  boolean isPlayableFacing(PVector dir) {
    return canMoveInDirection(dir) || canMoveInDirection(PVector.mult(dir, -1)) || canJumpInDirection(dir);
  }

  boolean isForwardJumpHeld(float dy) {
    return dy > ANALOG_FORWARD_JUMP_THRESHOLD;
  }

  int chooseAutoMove(ArrayList<Integer> moves) {
    PVector goal = getGoalPosition();
    if (goal == null) return (int)random(moves.size());
    float bestScore = -1;
    int bestIndex = 0;
    for (int i = 0; i < moves.size(); i++) {
      int m = moves.get(i);
      PVector candidatePos = pos.copy();
      PVector candidateFwd = forward.copy();
      if (m == 0) candidatePos.add(PVector.mult(candidateFwd, 1));
      else if (m == 1) candidatePos.add(PVector.mult(candidateFwd, -1));
      else if (m == 2) candidateFwd = candidateFwd.cross(up).normalize();
      else if (m == 3) candidateFwd = PVector.mult(candidateFwd.cross(up), -1).normalize();
      else if (m == 4) candidatePos.add(PVector.mult(candidateFwd, 2));
      float dist = abs(candidatePos.x - goal.x) + abs(candidatePos.y - goal.y) + abs(candidatePos.z - goal.z);
      float score = 1.0f / (dist + 1.0f);
      if (m == 4) score *= 1.2f;
      score *= 0.6 + random(0, 0.8);
      if (score > bestScore) { bestScore = score; bestIndex = i; }
    }
    return bestIndex;
  }

  PVector getGoalPosition() {
    if (goals.isEmpty()) return null;
    int[] g = goals.get(0);
    return new PVector(g[0], g[1], g[2]);
  }

  void tryJump(boolean jumpForward) {
    PVector target = pos.copy();
    if (jumpForward) {
      target = PVector.add(pos, PVector.mult(forward, 2));
      if (!hasSupportBelow(target) || isSolidCell(target)) return;
    }
    state = MazeState.JUMPING;
    animStartPos = pos.copy();
    animEndPos = target.copy();
    animTimer = 0; rollDistance = jumpForward ? 2*BLOCK_SIZE : 0;
  }

  boolean hasSupportBelow(PVector target) {
    int floorX = round(target.x - up.x);
    int floorY = round(target.y - up.y);
    int floorZ = round(target.z - up.z);
    return hasBlock(floorX, floorY, floorZ);
  }

  boolean isSolidCell(PVector target) {
    return hasBlock(round(target.x), round(target.y), round(target.z));
  }

  boolean hasSpikeAtPosition(PVector target) {
    return hasSpike(round(target.x), round(target.y), round(target.z));
  }

  boolean isSafeAutoLanding(PVector target) {
    return !isSolidCell(target) && !hasSpikeAtPosition(target);
  }

  void startGravityShift(PVector nUp, PVector nFwd) {
    oldUp = up.copy(); targetUp = nUp.copy();
    oldForward = forward.copy(); targetForward = nFwd.copy();
    up = targetUp; forward = targetForward;
    animStartFwd = forward.copy(); animEndFwd = forward.copy();
    transitionFrac = 0.0; camIdleFrames = SNAP_BACK_DELAY + 1;
  }

  String[] getCodeLines() {
    return new String[]{
      "// Maze: Prism Orbit",
      "Level " + (currentLevel + 1) + " of " + LEVEL_COUNT,
      "",
      "Prism opens the gold gate",
      "",
      "WASD: Move / Turn",
      "L-Stick Up: Roll forward",
      "L-Stick Left/Right: Turn",
      "A: Jump up",
      "Hold forward + A: Jump forward",
      "Space: Leap two tiles",
      "U: Toggle Auto / Manual",
      "Auto can jump gaps on beat",
      "R-Stick: Look / Auto-Snap",
      "N: Skip level  R: Restart",
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[]{
      new ControllerLayout("L-Stick", "Up rolls, left/right turns"),
      new ControllerLayout("A",       "Jump up / hold forward to leap"),
      new ControllerLayout("R-Stick", "Look / Auto-Snap"),
      new ControllerLayout("U",       "Toggle Auto / Manual"),
    };
  }

  // Motion by elapsed time, counters on logic ticks (see updateLogic).
  boolean rendersEveryFrame() { return true; }
}
