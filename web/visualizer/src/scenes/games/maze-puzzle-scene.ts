import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { animationFrames, decay, ease, frameClock, newTick, sceneSeconds, stepAt60 } from '../../core/frame-clock';
import { IScene } from '../../core/i-scene';
import { InputChord } from '../../core/input-chord';
import { PlasmaOrb } from '../../core/plasma-orb';
import {
  CENTER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HALF_PI,
  HSB,
  LEFT,
  PGraphics,
  PI,
  PVector,
  QUADS,
  QUAD_STRIP,
  QUARTER_PI,
  RGB,
  RIGHT,
  TOP,
  TRIANGLE_FAN,
  TWO_PI,
  abs,
  constrain,
  cos,
  dist,
  exp,
  int,
  lerp,
  map,
  max,
  min,
  round,
  sin,
} from '../../processing/index';
import { addNew, splitText } from '../../processing/java';
import { MazeBackdrop } from './maze-backdrop';

export enum MazeState {
  STATIONARY = 'STATIONARY',
  MOVING = 'MOVING',
  TURNING = 'TURNING',
  JUMPING = 'JUMPING',
  FALLING = 'FALLING',
}

// Collect the prism on the upper face, then reach the gold exit.
export class MazePuzzleScene extends IScene {
  // ── Level Logic ──────────────────────────────────────────────────────────
  blocks!: Set<string>;
  spikes!: Set<string>;
  goals!: Int32Array[]; // ordered list of [x,y,z] goal-floor positions
  readonly BLOCK_SIZE = 100;

  currentLevel = 0;
  readonly LEVEL_COUNT = 3;
  levelComplete = false;
  levelCompleteTimer = 0;
  readonly LEVEL_COMPLETE_FRAMES = 120; // 2 s at 60 fps before loading next level

  // Per-level start position (set by setupLevel)
  startPos!: PVector;
  startForward!: PVector;

  // ── State ───────────────────────────────────────────────────────────────
  state: MazeState = MazeState.STATIONARY;
  pos!: PVector; // Current discrete grid position (center of tile)
  up!: PVector; // Current gravity UP
  forward!: PVector; // Current forward heading

  animStartPos!: PVector;

  animEndPos!: PVector;
  animStartFwd!: PVector;
  animEndFwd!: PVector;
  animTimer = 1.0;

  ballRoll = 0;
  rollDistance = 0;
  keyRoll = 0;
  stickRoll = 0;
  smoothPos = new PVector();
  smoothRoll = 0;
  sideRoll = 0;
  smoothSide = 0;
  sideDistance = 0;
  pendingStep = 0;
  pendingLeap = 0;
  latchedStick = 0;
  ballSpin = 0;

  // Audio physics
  jumpY = 0;
  jumpVel = 0;
  readonly GRAVITY_CONST = 0.015;

  // Movement constants
  readonly MOVE_FORWARD = 1;
  readonly MOVE_BACKWARD = -1;
  readonly TURN_RIGHT = 1;
  readonly TURN_LEFT = -1;
  readonly ANALOG_MOVE_THRESHOLD = 0.6;
  readonly ANALOG_CAMERA_THRESHOLD = 0.2;
  readonly MOVE_ANIMATION_SPEED = 1.0 / 13;
  readonly JUMP_ANIMATION_SPEED = 0.04;
  readonly JUMP_HEIGHT = 0.5;
  readonly ANIMATION_COMPLETE_FRACTION = 1.0;
  readonly PULSE_LERP_SPEED = 0.2;
  readonly PULSE_INTENSITY = 50;
  readonly AMBIENT_HUE = 150;
  readonly AMBIENT_SAT = 30;
  readonly AMBIENT_BRIGHT_BASE = 165;
  readonly AMBIENT_BRIGHT_PULSE = 50;
  readonly DIR_LIGHT_R = 0;
  readonly DIR_LIGHT_G = 0;
  readonly DIR_LIGHT_B = 155;
  readonly DIR_LIGHT_X = 1;
  readonly DIR_LIGHT_Y = -1;
  readonly DIR_LIGHT_Z = -1;
  readonly DELTA_TIME = 0.016;
  readonly BALL_SPIN_SCALE = 0.1;
  readonly FALL_RESET_Y = -20;
  readonly TRANSITION_SPEED = 0.08;
  readonly CAMERA_SNAP_LERP = 0.1;
  readonly CAMERA_ROTATION_SPEED = 0.05;
  readonly CAMERA_PITCH_SPEED = 0.04;
  readonly CAMERA_PITCH_MIN = 0.1;
  readonly CAMERA_PITCH_MAX = 1.4;
  readonly CAM_FOV = PI / 3.0;
  readonly CAM_NEAR_CLIP = 10;
  readonly CAM_FAR_CLIP = 10000;
  readonly BALL_RADIUS = 35;
  readonly prisms: Int32Array[] = [Int32Array.of(-2, 0, 1), Int32Array.of(0, 0, 4), Int32Array.of(4, 0, 4)];
  readonly shields: Int32Array[] = [Int32Array.of(2, 0, 1), Int32Array.of(0, 0, -3), Int32Array.of(-2, 0, 4)];
  backdrop = new MazeBackdrop();
  orb = new PlasmaOrb();
  unlocked = false;
  protectedBall = false;
  shieldTaken = false;
  burst = 0;
  readonly AUTO_THINK_DOT_PERIOD = 15;
  readonly AUTO_THINK_DOT_COUNT = 4;
  readonly AUTO_THINK_MIN_WIDTH = 100;
  readonly AUTO_THINK_PADDING = 18;

  readonly AUTO_THINK_HEIGHT = 20;
  readonly AUTO_THINK_CORNER_RADIUS = 10;

  // ── Music reaction ─────────────────────────────────────────────────────
  // The board is a spectrum: each tile glows with one band, low notes on one
  // diagonal corner rising to highs on the other. Kicks send a ring of light
  // out from the ball across the tiles; the beat flashes every tile's rim.
  readonly SPECTRUM_BANDS_USED = 36; // the top bands of analyzer.spectrum stay near zero
  readonly SPECTRUM_RISE = 0.35; // fast attack so hits land on time
  readonly SPECTRUM_FALL = 0.1; // slower release so tiles glow, not flicker
  smoothSpectrum: Float32Array = new Float32Array(this.SPECTRUM_BANDS_USED);
  readonly RIPPLE_SLOTS = 4;
  readonly RIPPLE_TILES_PER_SECOND = 9;
  readonly RIPPLE_LIFE_SECONDS = 1.1;
  readonly RIPPLE_WIDTH_TILES = 0.9;
  rippleX: Float32Array = new Float32Array(this.RIPPLE_SLOTS);
  rippleZ: Float32Array = new Float32Array(this.RIPPLE_SLOTS);
  rippleAge: Float32Array = Float32Array.of(99, 99, 99, 99); // seconds; past RIPPLE_LIFE_SECONDS means unused
  nextRipple = 0;
  kickGlow = 0; // 1 on a kick, fades out
  readonly KICK_FADE = 0.86;
  snareLift = 0; // spikes stab upward on the snare
  readonly SNARE_FADE = 0.84;
  readonly CAMERA_KICK_ZOOM = 0.03; // share of the field of view lost on a kick
  readonly AUTO_CAMERA_SWAY = 0.32; // radians either side while the AI plays
  readonly AUTO_CAMERA_SWAY_SPEED = 0.11;

  // ── Board geometry ─────────────────────────────────────────────────────
  // Each cell: x, y, z, then a bit mask of faces with no neighbouring block.
  boardCells: Int32Array[] = [];
  readonly OPEN_POS_X = 1;
  readonly OPEN_NEG_X = 2;
  readonly OPEN_POS_Z = 4;
  readonly OPEN_NEG_Z = 8;
  readonly OPEN_TOP = 16;
  readonly OPEN_BOTTOM = 32;
  diagonalMin = 0; // range of x - z over the board, for the spectrum
  diagonalMax = 0;
  readonly TILE_HUE_SPREAD = 70; // hue change from the low corner to the high corner
  readonly TILE_RIM_WIDTH = 6;
  readonly TILE_CORE_HALF = 15; // the bright square at each tile's centre
  readonly GLOW_LIFT = 0.6; // glow drawn just above surfaces, clear of z-fighting
  readonly STRIPE_HALF_HEIGHT = 3.5;

  // ── Camera ─────────────────────────────────────────────────────────────
  camAngle = 0;
  camPitch = 0.4;
  camDist = 550;
  targetCamAngle = 0;
  targetCamPitch = 0.4;

  oldUp!: PVector;

  targetUp!: PVector;
  oldForward!: PVector;
  targetForward!: PVector;
  transitionFrac = 1.0;

  pulse = 0;
  u_time = 0;

  autoMode = false;
  autoThinkTimer = 0;
  readonly AUTO_THINK_FRAMES = 45; // legacy; unused with beat-lock
  readonly AUTO_BEAT_MOVE_DELAY = 12; // frames between beat-triggered moves
  readonly AUTO_NO_BEAT_FALLBACK = 240; // 4 s without beat → step anyway
  autoBeatCooldown = 0;
  stickIntent = 0;

  chord = new InputChord(3); // ~50ms window @60fps

  idleFrames = 0;
  readonly IDLE_AUTO_FRAMES = 360; // 6 s at 60 fps -> auto-enable
  readonly IDLE_COUNTDOWN_FRAMES = 300; // last 5 s show countdown HUD
  readonly IDLE_RESET_STICK = 0.45; // higher than camera-look threshold to ignore stick drift

  constructor() {
    super();
    this.blocks = new Set();
    this.spikes = new Set();
    this.goals = [];
    this.chord.register('moveFwd', 'jumpUp', 'jumpFwd');
    this.setupLevel(0);
    this.resetPlayer();
  }

  // ── Level definitions ─────────────────────────────────────────────────

  setupLevel(level: number): void {
    this.blocks.clear();
    this.spikes.clear();
    this.goals.length = 0;
    this.currentLevel = level;
    this.unlocked = this.protectedBall = this.shieldTaken = false;
    this.burst = 0;
    switch (level) {
      case 0:
        this.setupLevel0();
        break;
      case 1:
        this.setupLevel1();
        break;
      case 2:
        this.setupLevel2();
        break;
    }
    this.rebuildBoardCells();
  }

  // Parse the block keys once per level and note which faces are exposed,
  // so drawing needs no string work and skips faces hidden by neighbours.
  rebuildBoardCells(): void {
    this.boardCells.length = 0;
    this.diagonalMin = 1e9;
    this.diagonalMax = -1e9;
    for (const key of this.blocks) {
      const p = splitText(key, ',');
      const x = int(p[0]);
      const y = int(p[1]);
      const z = int(p[2]);
      let exposed = 0;
      if (!this.hasBlock(x + 1, y, z)) exposed |= this.OPEN_POS_X;
      if (!this.hasBlock(x - 1, y, z)) exposed |= this.OPEN_NEG_X;
      if (!this.hasBlock(x, y, z + 1)) exposed |= this.OPEN_POS_Z;
      if (!this.hasBlock(x, y, z - 1)) exposed |= this.OPEN_NEG_Z;
      if (!this.hasBlock(x, y + 1, z)) exposed |= this.OPEN_TOP;
      if (!this.hasBlock(x, y - 1, z)) exposed |= this.OPEN_BOTTOM;
      this.boardCells.push(Int32Array.of(x, y, z, exposed));
      this.diagonalMin = min(this.diagonalMin, x - z);
      this.diagonalMax = max(this.diagonalMax, x - z);
    }
  }

  // Level 1 - Tutorial: open platform, one ramp, one bridge, one spike.
  // Navigate north to the goal.
  setupLevel0(): void {
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) this.addBlock(x, 0, z);
    this.addBlock(0, 0, 4);
    this.addBlock(0, 0, 5);
    this.addBlock(3, 0, 0);
    this.addBlock(3, 1, 0);
    this.addBlock(3, 2, 0);
    addNew(this.spikes, '3,3,0'); // spike at top of east ramp (player position)
    this.addBlock(-4, 0, 0);
    this.addBlock(-5, 0, 0);
    this.blocks.delete('0,0,0'); // hole in platform
    this.addGoal(0, 0, 5); // goal at north bridge end
    this.startPos = new PVector(0, 1, -2);
    this.startForward = new PVector(0, 0, 1);
  }

  // Level 2 - The L-Track: single-tile path forming an L-shape.
  // Dodge 3 spikes, turn right at the junction, reach the end.
  setupLevel1(): void {
    for (let z = -4; z <= 4; z++) this.addBlock(0, 0, z); // vertical leg
    for (let x = 1; x <= 6; x++) this.addBlock(x, 0, 4); // horizontal leg
    addNew(this.spikes, '0,1,-2'); // south stretch
    addNew(this.spikes, '0,1,2'); // north stretch before turn
    addNew(this.spikes, '4,1,4'); // east arm
    this.addGoal(6, 0, 4);
    this.startPos = new PVector(0, 1, -4);
    this.startForward = new PVector(0, 0, 1);
  }

  // Level 3 - The Ring: outer square ring with a center cross.
  // Gaps in the ring require jumping. Center cross is spiked - use the ring.
  setupLevel2(): void {
    // Outer ring
    for (let x = -4; x <= 4; x++) {
      this.addBlock(x, 0, 4);
      this.addBlock(x, 0, -4);
    }
    for (let z = -3; z <= 3; z++) {
      this.addBlock(-4, 0, z);
      this.addBlock(4, 0, z);
    }
    // Gaps in ring sides - must be jumped
    this.blocks.delete('0,0,4'); // top gap
    this.blocks.delete('0,0,-4'); // bottom gap
    this.blocks.delete('-4,0,0'); // left gap
    this.blocks.delete('4,0,0'); // right gap
    // Inner cross
    for (let x = -2; x <= 2; x++) this.addBlock(x, 0, 0);
    for (let z = -2; z <= 2; z++) this.addBlock(0, 0, z);
    // Spike the entire inner cross - player must stay on outer ring
    for (let x = -2; x <= 2; x++) addNew(this.spikes, x + ',1,0');
    for (let z = -1; z <= 1; z++) addNew(this.spikes, '0,1,' + z);
    // Additional ring spikes for challenge
    addNew(this.spikes, '-4,1,2');
    addNew(this.spikes, '4,1,-2');
    addNew(this.spikes, '2,1,4');
    addNew(this.spikes, '-2,1,-4');
    // Goal at bottom-right corner (opposite start)
    this.addGoal(4, 0, -4);
    this.startPos = new PVector(-4, 1, 4);
    this.startForward = new PVector(1, 0, 0); // face east along top ring
  }

  addBlock(x: number, y: number, z: number): void {
    addNew(this.blocks, x + ',' + y + ',' + z);
  }
  hasBlock(x: number, y: number, z: number): boolean {
    return this.blocks.has(x + ',' + y + ',' + z);
  }
  hasSpike(x: number, y: number, z: number): boolean {
    return this.spikes.has(x + ',' + y + ',' + z);
  }

  addGoal(x: number, y: number, z: number): void {
    this.goals.push(Int32Array.of(x, y, z));
  }
  hasGoalAt(x: number, y: number, z: number): boolean {
    for (const g of this.goals) if (g[0] === x && g[1] === y && g[2] === z) return true;
    return false;
  }

  resetPlayer(): void {
    this.pos = this.startPos.copy();
    this.up = new PVector(0, 1, 0);
    this.forward = this.startForward.copy();
    this.animStartPos = this.pos.copy();
    this.animEndPos = this.pos.copy();
    this.animStartFwd = this.forward.copy();
    this.animEndFwd = this.forward.copy();
    this.oldUp = this.up.copy();
    this.targetUp = this.up.copy();
    this.oldForward = this.forward.copy();
    this.targetForward = this.forward.copy();
    this.state = MazeState.STATIONARY;
    this.animTimer = 1.0;
    this.transitionFrac = 1.0;
    this.jumpY = 0;
    this.jumpVel = 0;
    this.ballRoll = 0;
    this.ballSpin = 0;
    this.camAngle = 0;
    this.camPitch = 0.4;
    this.targetCamAngle = 0;
    this.targetCamPitch = 0.4;
    this.autoThinkTimer = 0;
    this.autoBeatCooldown = 0;
    this.keyRoll = this.stickRoll = 0;
    this.smoothPos.set(this.pos);
    this.smoothRoll = this.sideRoll = this.smoothSide = 0;
    this.pendingStep = this.pendingLeap = this.latchedStick = 0;
    this.chord.clear();
    this.idleFrames = 0;
    this.autoPath.length = 0;
    this.autoPathIdx = 0;
    this.autoVisited.clear();
    this.autoWaypoints = 0;
  }

  onEnter(): void {
    this.orb.prepare();
    this.setupLevel(0);
    this.levelComplete = false;
    this.levelCompleteTimer = 0;
    this.autoMode = false;
    this.resetPlayer();
  }
  onExit(): void {}

  // The three nebula skies take about a second to paint: do it behind the
  // loading screen, not on the first live switch to this scene.
  needsWarmUp(): boolean {
    return true;
  }
  prepareOffThread(): void {
    this.backdrop.prepareAll();
  } // the sky is pixel maths in Java
  warmUp(pg: PGraphics): void {
    this.backdrop.prepareAll();
  } // instant once prepared

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.background(0);

    pg.colorMode(HSB, 360, 255, 255);

    this.updateLogic();
    // Filter translation and spin together. The collision grid stays exact.
    const follow = ease(0.34);
    this.smoothPos.lerp(
      this.state === MazeState.FALLING ? this.pos : PVector.lerp(this.animStartPos, this.animEndPos, this.animTimer),
      follow,
    );
    this.smoothSide = lerp(this.smoothSide, this.sideRoll, follow);
    this.smoothRoll = lerp(this.smoothRoll, this.ballRoll, follow);
    this.setupCamera(pg);
    pg.colorMode(RGB, 255);
    this.backdrop.drawSky(pg, this.currentLevel);
    pg.noLights();
    this.backdrop.drawStars(pg, sceneSeconds(), app.analyzer.hats.level);
    this.backdrop.drawPlanet(pg, this.currentLevel, this.u_time, app.analyzer.bass, this.beatFlash());
    pg.noLights();
    pg.colorMode(HSB, 360, 255, 255);

    pg.ambientLight(this.AMBIENT_HUE, this.AMBIENT_SAT, this.AMBIENT_BRIGHT_BASE + this.pulse * this.AMBIENT_BRIGHT_PULSE);
    pg.directionalLight(this.DIR_LIGHT_R, this.DIR_LIGHT_G, this.DIR_LIGHT_B, this.DIR_LIGHT_X, this.DIR_LIGHT_Y, this.DIR_LIGHT_Z);
    // isBeat stays true for one whole logic tick, so easing toward it over
    // every frame of that tick adds up to the same rise as one 60 fps frame.
    this.pulse = lerp(this.pulse, app.analyzer.isBeat ? 1.0 : 0.0, ease(this.PULSE_LERP_SPEED)); // fps-ok: eased by time, so total rise over the tick equals one 60 fps frame

    this.drawBoardBodies(pg);
    for (const key of this.spikes) {
      const p = splitText(key, ',');
      this.drawSpike(pg, int(p[0]), int(p[1]), int(p[2]));
    }
    pg.noLights();
    this.drawBoardGlow(pg);
    for (const g of this.goals) this.drawGoalBlock(pg, g[0], g[1], g[2]);
    pg.noLights();
    if (!this.unlocked) this.drawRelic(pg, this.prisms[this.currentLevel], false);
    if (!this.shieldTaken) this.drawRelic(pg, this.shields[this.currentLevel], true);
    this.drawBall(pg);

    // ── 2D overlay ──────────────────────────────────────────────────────
    pg.hint(DISABLE_DEPTH_TEST);
    pg.camera();
    pg.perspective();
    pg.colorMode(RGB, 255);

    // Level indicator (top-left)
    const ts = app.uiScale();
    pg.textFont(app.monoFont);
    pg.textSize(11 * ts);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 215, 80, 200);
    pg.text('Level ' + (this.currentLevel + 1) + ' / ' + this.LEVEL_COUNT, 12 * ts, 12 * ts);
    pg.textSize(10 * ts);
    pg.fill(this.autoMode ? app.g.color(100, 255, 150) : app.g.color(255, 200, 80));
    pg.text(this.autoMode ? 'AUTO MODE' : 'PLAYER MODE', 12 * ts, 30 * ts);

    // The objective panel is for a player. While the AI plays, the scene is
    // a show, so the game prompts stay out of the picture.
    if (!this.autoMode) {
      pg.textAlign(RIGHT, TOP);
      pg.noStroke();
      pg.fill(6, 10, 32, 195);
      pg.rect(pg.width - 212 * ts, 8 * ts, 204 * ts, 48 * ts, 8 * ts);
      pg.fill(255, 224, 126);
      pg.text(this.unlocked ? 'EXIT OPEN' : 'FIND THE PRISM', pg.width - 18 * ts, 15 * ts);
      pg.fill(119, 245, 255);
      pg.text(
        this.protectedBall ? 'SHIELD  /  1 HIT' : this.shieldTaken ? 'SHIELD USED' : 'CYAN RINGS  /  SHIELD',
        pg.width - 18 * ts,
        33 * ts,
      );
      pg.textAlign(LEFT, TOP);
    }

    // Idle countdown: top-center banner + progress bar.
    const framesToAuto = this.IDLE_AUTO_FRAMES - this.idleFrames;
    if (!this.autoMode && framesToAuto > 0 && framesToAuto <= this.IDLE_COUNTDOWN_FRAMES) {
      const secs = int((framesToAuto + 59) / 60);
      pg.fill(160, 255, 215);
      pg.text('Auto in ' + secs + 's', 12 * ts, 48 * ts);
    }

    if (this.autoMode && this.state === MazeState.STATIONARY && !this.levelComplete && this.autoThinkTimer > 0) {
      let dots = '';
      const dotCount = int(int(animationFrames()) / int(this.AUTO_THINK_DOT_PERIOD)) % this.AUTO_THINK_DOT_COUNT;
      for (let i = 0; i < dotCount; i++) dots += '.';
      const thinking = 'Thinking' + dots;
      const bx = 12 * ts;
      const by = 48 * ts;
      const bw = max(pg.textWidth(thinking) + this.AUTO_THINK_PADDING * ts, this.AUTO_THINK_MIN_WIDTH * ts);
      const bh = this.AUTO_THINK_HEIGHT * ts;
      pg.noStroke();
      pg.fill(0, 0, 0, 170);
      pg.rect(bx, by, bw, bh, this.AUTO_THINK_CORNER_RADIUS * ts);
      pg.stroke(255, 255, 255, 200);
      pg.strokeWeight(1);
      pg.noFill();
      pg.rect(bx, by, bw, bh, this.AUTO_THINK_CORNER_RADIUS * ts);
      pg.noStroke();
      pg.fill(255);
      pg.textAlign(LEFT, CENTER);
      pg.textSize(9 * ts);
      pg.text(thinking, bx + 9 * ts, by + bh * 0.52);
    }

    // Level complete flash
    if (this.levelComplete) {
      const alpha = map(this.levelCompleteTimer, this.LEVEL_COMPLETE_FRAMES, 0, 220, 0);
      pg.noStroke();
      pg.fill(255, 215, 0, int(alpha * 0.4));
      pg.rect(0, 0, pg.width, pg.height);
      pg.fill(255, 255, 255, int(alpha));
      pg.textSize(32 * ts);
      pg.textAlign(CENTER, CENTER);
      pg.text('LEVEL COMPLETE!', int(pg.width / 2), int(pg.height / 2));
      if (this.currentLevel + 1 < this.LEVEL_COUNT) {
        pg.textSize(14 * ts);
        pg.fill(255, 215, 80, int(alpha * 0.8));
        pg.text('Loading level ' + (this.currentLevel + 2) + '...', int(pg.width / 2), int(pg.height / 2) + 40 * ts);
      } else {
        pg.textSize(14 * ts);
        pg.fill(255, 215, 80, int(alpha * 0.8));
        pg.text('All levels complete! Restarting...', int(pg.width / 2), int(pg.height / 2) + 40 * ts);
      }
    }

    pg.hint(ENABLE_DEPTH_TEST);
    pg.endDraw();
  }

  // Runs every drawn frame. Motion (rolling, jumping, falling, camera) moves
  // by elapsed time; the frame counters (level-complete wait, idle and auto
  // timers) count 60 Hz logic ticks, as applyController() resets them there.
  updateLogic(): void {
    this.burst = max(0, this.burst - stepAt60(0.025));
    this.updateMusicReaction();
    this.u_time += stepAt60(this.DELTA_TIME);
    this.ballSpin += stepAt60(app.analyzer.mid * this.BALL_SPIN_SCALE);

    // Level complete countdown
    if (this.levelComplete) {
      if (newTick()) this.levelCompleteTimer--;
      if (this.levelCompleteTimer <= 0) {
        const next = (this.currentLevel + 1) % this.LEVEL_COUNT;
        this.setupLevel(next);
        this.resetPlayer();
        this.levelComplete = false;
      }
      return; // freeze movement during transition
    }

    const rolling = this.state === MazeState.MOVING;
    let remainder = 0;
    if (this.state !== MazeState.STATIONARY && this.state !== MazeState.FALLING) {
      const speed = this.state === MazeState.JUMPING ? this.JUMP_ANIMATION_SPEED : this.MOVE_ANIMATION_SPEED;
      const step = stepAt60(speed);
      const progress = min(1 - this.animTimer, step);
      remainder = step - progress;
      this.animTimer += progress;
      if (this.state === MazeState.MOVING || this.state === MazeState.JUMPING) {
        this.ballRoll += (progress * this.rollDistance) / this.BALL_RADIUS;
        this.sideRoll += (progress * this.sideDistance) / this.BALL_RADIUS;
      }
      if (this.state === MazeState.JUMPING) this.jumpY = sin(this.animTimer * PI) * this.JUMP_HEIGHT;
      if (this.animTimer >= this.ANIMATION_COMPLETE_FRACTION) this.completeAction();
    }

    if (this.transitionFrac < 1.0) {
      this.transitionFrac += stepAt60(this.TRANSITION_SPEED);
      if (this.transitionFrac > 1.0) this.transitionFrac = 1.0;
    }

    if (this.state === MazeState.STATIONARY) {
      // Death check
      const cell = round(this.pos.x) + ',' + round(this.pos.y) + ',' + round(this.pos.z);
      if (this.spikes.has(cell)) {
        if (!this.protectedBall) {
          this.resetPlayer();
          return;
        }
        this.spikes.delete(cell);
        this.protectedBall = false;
        this.burst = 1;
      }
      if (!this.unlocked && this.onRelic(this.prisms[this.currentLevel])) {
        this.unlocked = true;
        this.burst = 1;
        this.autoPath.length = 0;
      }
      if (!this.shieldTaken && this.onRelic(this.shields[this.currentLevel])) {
        this.protectedBall = this.shieldTaken = true;
        this.burst = 1;
      }
      if (this.unlocked && this.isOnExit(round(this.pos.x), round(this.pos.y), round(this.pos.z), round(this.up.y))) {
        this.levelComplete = true;
        this.levelCompleteTimer = this.LEVEL_COMPLETE_FRAMES;
      } else if (!this.autoMode && this.transitionFrac >= 1 && this.pendingLeap !== 0) {
        this.tryJump(this.pendingLeap === 3 ? new PVector() : this.viewStep(this.pendingLeap));
        this.pendingLeap = this.pendingStep = 0;
      } else if (!this.autoMode && this.transitionFrac >= 1 && this.pendingStep !== 0) {
        this.rollAlong(this.viewStep(this.pendingStep));
        this.pendingStep = 0;
      } else if (rolling && !this.autoMode && this.transitionFrac >= 1) {
        // Carry fractional frame time across flat joins. A fresh press is
        // required to commit to a gravity change or an unsafe landing.
        const dir = this.keyRoll !== 0 ? this.keyRoll : this.stickRoll;
        const next = PVector.add(this.pos, this.viewStep(dir));
        if (dir !== 0 && this.hasSupportBelow(next) && !this.isSolidCell(next) && (this.protectedBall || !this.hasSpikeAtPosition(next))) {
          this.rollAlong(this.viewStep(dir));
          this.animTimer = min(1, remainder);
          this.sideRoll += (this.animTimer * this.sideDistance) / this.BALL_RADIUS;
          this.ballRoll += (this.animTimer * this.rollDistance) / this.BALL_RADIUS;
          this.idleFrames = 0;
        }
      }
    }

    if (this.state === MazeState.FALLING) {
      this.pos.add(PVector.mult(this.up, stepAt60(this.jumpVel)));
      this.jumpVel -= stepAt60(this.GRAVITY_CONST);
      // Reset when ball has fallen far along its current up-axis (works for any gravity direction).
      if (PVector.dot(this.pos, this.up) < this.FALL_RESET_Y) this.resetPlayer();
    }

    if (newTick()) this.updateTickCounters();

    // Preserve manual framing until autoplay resumes.
    if (this.autoMode) {
      // A slow sway keeps the view drifting like a camera operator would.
      const sway = this.AUTO_CAMERA_SWAY * sin(sceneSeconds() * this.AUTO_CAMERA_SWAY_SPEED);
      this.camAngle = lerp(this.camAngle, this.targetCamAngle + sway, ease(this.CAMERA_SNAP_LERP));
      this.camPitch = lerp(this.camPitch, this.targetCamPitch, ease(this.CAMERA_SNAP_LERP));
    }
  }

  // Once per 60 Hz logic tick: idle countdown, auto-play timing, camera idle.
  updateTickCounters(): void {
    this.idleFrames++;
    if (!this.autoMode && this.idleFrames > this.IDLE_AUTO_FRAMES) {
      this.autoMode = true;
      this.autoThinkTimer = 0;
    }

    if (this.autoMode && this.state === MazeState.STATIONARY && !this.levelComplete) {
      this.autoThinkTimer += 1;
      if (this.autoBeatCooldown > 0) this.autoBeatCooldown--;
      if (app.analyzer.isBeat && this.autoBeatCooldown === 0) {
        this.attemptAutoMove();
        this.autoBeatCooldown = int(this.AUTO_BEAT_MOVE_DELAY);
      } else if (this.autoThinkTimer >= this.AUTO_NO_BEAT_FALLBACK) {
        // safety net: if no beats detected for a long stretch, step anyway
        this.attemptAutoMove();
      }
    }
  }

  completeAction(): void {
    this.pos = new PVector(round(this.animEndPos.x), round(this.animEndPos.y), round(this.animEndPos.z));
    this.forward = this.animEndFwd.copy();
    this.animTimer = 1.0;
    this.jumpY = 0;
    this.state = MazeState.STATIONARY;
    this.autoThinkTimer = 0;
    addNew(this.autoVisited, round(this.pos.x) + ',' + round(this.pos.y) + ',' + round(this.pos.z));
    if (!this.hasBlock(round(this.pos.x - this.up.x), round(this.pos.y - this.up.y), round(this.pos.z - this.up.z))) {
      this.state = MazeState.FALLING;
      this.jumpVel = 0;
    }
  }

  setupCamera(pg: PGraphics): void {
    const curUp = PVector.lerp(this.oldUp, this.targetUp, this.transitionFrac).normalize();
    const curFwd = this.getCameraForward(curUp);
    const vPos = this.smoothPos;

    const right = curUp.cross(curFwd).normalize();
    const rotFwd = PVector.add(PVector.mult(curFwd, cos(this.camAngle)), PVector.mult(right, sin(this.camAngle)));

    const worldBall = PVector.mult(vPos, this.BLOCK_SIZE).add(PVector.mult(curUp, this.jumpY * this.BLOCK_SIZE));
    const camOff = PVector.add(
      PVector.mult(rotFwd, -this.camDist * cos(this.camPitch)),
      PVector.mult(curUp, this.camDist * sin(this.camPitch)),
    );

    pg.camera(
      worldBall.x + camOff.x,
      worldBall.y + camOff.y,
      worldBall.z + camOff.z,
      worldBall.x,
      worldBall.y,
      worldBall.z,
      -curUp.x,
      -curUp.y,
      -curUp.z,
    );
    // Kicks punch the view in slightly.
    pg.perspective(this.CAM_FOV * (1 - this.CAMERA_KICK_ZOOM * this.kickGlow), pg.width / pg.height, this.CAM_NEAR_CLIP, this.CAM_FAR_CLIP);
  }

  getCameraForward(curUp: PVector): PVector {
    if (this.state === MazeState.TURNING) {
      const turningForward = PVector.lerp(this.animStartFwd, this.animEndFwd, this.animTimer);
      if (turningForward.magSq() > 0) return turningForward.normalize();
    }

    if (this.transitionFrac < 1.0) {
      const shiftingForward = PVector.lerp(this.oldForward, this.targetForward, this.transitionFrac);
      if (shiftingForward.magSq() > 0) return shiftingForward.normalize();
    }

    let stableForward = this.forward.copy();
    if (abs(stableForward.dot(curUp)) > 0.99) stableForward = this.targetForward.copy();
    if (stableForward.magSq() === 0) stableForward = new PVector(0, 0, 1);
    return stableForward.normalize();
  }

  // ── Music reaction ─────────────────────────────────────────────────────

  updateMusicReaction(): void {
    for (let i = 0; i < this.SPECTRUM_BANDS_USED; i++) {
      const target = app.analyzer.spectrum[i];
      const speed = target > this.smoothSpectrum[i] ? this.SPECTRUM_RISE : this.SPECTRUM_FALL;
      this.smoothSpectrum[i] = lerp(this.smoothSpectrum[i], target, ease(speed));
    }
    for (let i = 0; i < this.RIPPLE_SLOTS; i++) this.rippleAge[i] += frameClock.frameSeconds;
    this.kickGlow *= decay(this.KICK_FADE);
    this.snareLift *= decay(this.SNARE_FADE);
    if (newTick() && app.analyzer.kick.hit) {
      this.kickGlow = 1;
      this.rippleX[this.nextRipple] = this.smoothPos.x;
      this.rippleZ[this.nextRipple] = this.smoothPos.z;
      this.rippleAge[this.nextRipple] = 0;
      this.nextRipple = (this.nextRipple + 1) % this.RIPPLE_SLOTS;
    }
    if (newTick() && app.analyzer.snare.hit) this.snareLift = 1;
  }

  // 1 on the beat, falling to 0 before the next. Without a tempo lock, the
  // eased beat pulse stands in.
  beatFlash(): number {
    if (!app.analyzer.hasTempo) return this.pulse;
    const left = 1 - app.analyzer.beatPhase;
    return left * left * left;
  }

  // Light from every kick ring passing over the tile at (x, z), in tiles.
  rippleGlow(x: number, z: number): number {
    let glow = 0;
    for (let i = 0; i < this.RIPPLE_SLOTS; i++) {
      const age = this.rippleAge[i];
      if (age >= this.RIPPLE_LIFE_SECONDS) continue;
      const front = age * this.RIPPLE_TILES_PER_SECOND;
      const offFront = (dist(x, z, this.rippleX[i], this.rippleZ[i]) - front) / this.RIPPLE_WIDTH_TILES;
      glow += exp(-offFront * offFront) * (1 - age / this.RIPPLE_LIFE_SECONDS);
    }
    return glow;
  }

  // 0 at the board's low-note corner, 1 at its high-note corner.
  tileSpectrumShare(cell: Int32Array): number {
    return Math.fround((cell[0] - cell[2] - this.diagonalMin) / max(1, this.diagonalMax - this.diagonalMin));
  }

  tileHue(share: number): number {
    const levelHue = 195 + this.currentLevel * 33;
    return (levelHue + this.TILE_HUE_SPREAD * share + 20 * sin(this.u_time * 0.3 + share * 3)) % 360;
  }

  // ── Board drawing ──────────────────────────────────────────────────────
  // Two batched shapes for the whole board instead of four box() calls per
  // tile: the lit, dark block bodies, then the unlit neon on top of them.

  drawBoardBodies(pg: PGraphics): void {
    const half = this.BLOCK_SIZE / 2;
    pg.noStroke();
    pg.beginShape(QUADS);
    for (const c of this.boardCells) {
      const hue = this.tileHue(this.tileSpectrumShare(c));
      // Sides fade from a deep tint at the top to near-black underneath.
      const high = pg.color(hue, 175, 80);
      const low = pg.color((hue + 20) % 360, 215, 20);
      const x = c[0] * this.BLOCK_SIZE;
      const y = c[1] * this.BLOCK_SIZE;
      const z = c[2] * this.BLOCK_SIZE;
      if ((c[3] & this.OPEN_POS_X) !== 0) this.sideQuad(pg, x, z, 1, 0, y - half, y + half, half, 0, low, high);
      if ((c[3] & this.OPEN_NEG_X) !== 0) this.sideQuad(pg, x, z, -1, 0, y - half, y + half, half, 0, low, high);
      if ((c[3] & this.OPEN_POS_Z) !== 0) this.sideQuad(pg, x, z, 0, 1, y - half, y + half, half, 0, low, high);
      if ((c[3] & this.OPEN_NEG_Z) !== 0) this.sideQuad(pg, x, z, 0, -1, y - half, y + half, half, 0, low, high);
      if ((c[3] & this.OPEN_BOTTOM) !== 0) this.flatSquare(pg, x, y - half, z, half, low, -1);
      // Dark glass under the glowing pad, so the light reads as coming from inside.
      if ((c[3] & this.OPEN_TOP) !== 0) this.flatSquare(pg, x, y + half, z, half, pg.color(hue, 200, 30), 1);
    }
    pg.endShape();
  }

  drawBoardGlow(pg: PGraphics): void {
    const half = this.BLOCK_SIZE / 2;
    const flash = this.beatFlash();
    const bassLine = app.analyzer.bassLine.level;
    pg.noStroke();
    pg.beginShape(QUADS);
    for (const c of this.boardCells) {
      const share = this.tileSpectrumShare(c);
      const hue = this.tileHue(share);
      const band = this.smoothSpectrum[min(this.SPECTRUM_BANDS_USED - 1, int(Math.fround(share * (this.SPECTRUM_BANDS_USED - 1))))];
      const glow = constrain(band + this.rippleGlow(c[0], c[2]), 0, 1);
      const x = c[0] * this.BLOCK_SIZE;
      const y = c[1] * this.BLOCK_SIZE;
      const z = c[2] * this.BLOCK_SIZE;

      // Around exposed sides: a stripe breathing with the bass line, and a
      // lip along the top edge that flashes on the beat.
      const stripe = pg.color(hue, 200, 100 + 155 * max(bassLine, glow * 0.6));
      const lip = pg.color(hue, 150, 130 + 125 * flash);
      const lipLow = y + half - this.STRIPE_HALF_HEIGHT;
      const sides: Int32Array[] = [
        Int32Array.of(1, 0, this.OPEN_POS_X),
        Int32Array.of(-1, 0, this.OPEN_NEG_X),
        Int32Array.of(0, 1, this.OPEN_POS_Z),
        Int32Array.of(0, -1, this.OPEN_NEG_Z),
      ];
      for (const side of sides) {
        if ((c[3] & side[2]) === 0) continue;
        this.sideQuad(
          pg,
          x,
          z,
          side[0],
          side[1],
          y - this.STRIPE_HALF_HEIGHT,
          y + this.STRIPE_HALF_HEIGHT,
          half,
          this.GLOW_LIFT,
          stripe,
          stripe,
        );
        this.sideQuad(pg, x, z, side[0], side[1], lipLow, y + half, half, this.GLOW_LIFT, lip, lip);
      }

      if ((c[3] & this.OPEN_TOP) === 0) continue;
      const topY = y + half + this.GLOW_LIFT;
      const padHalf = half - this.TILE_RIM_WIDTH;
      // Rim: the grid lines between tiles, flashing on the beat.
      const rim = pg.color(hue, 140, min(255, 115 + 140 * max(flash * 0.85, glow * 0.6)));
      this.squareRing(pg, x, topY, z, half, padHalf, rim, rim);
      // Pad: dim at the edge, a hot core whose brightness is this tile's band.
      const checker = 10 * ((c[0] + c[2]) & 1);
      const edge = pg.color(hue, 220, 16 + checker + 70 * glow);
      const core = pg.color((hue + 40 * glow) % 360, 210 - 100 * glow, 35 + checker + 190 * glow);
      this.squareRing(pg, x, topY, z, padHalf, this.TILE_CORE_HALF, edge, core);
      this.flatSquare(pg, x, topY, z, this.TILE_CORE_HALF, core, 1);
    }
    pg.endShape();
  }

  // One upright face whose outward direction is (outX, outZ), pushed out by
  // push so glow sits just in front of the body face.
  sideQuad(
    pg: PGraphics,
    x: number,
    z: number,
    outX: number,
    outZ: number,
    lowY: number,
    highY: number,
    half: number,
    push: number,
    lowColor: number,
    highColor: number,
  ): void {
    const faceX = x + outX * (half + push);
    const faceZ = z + outZ * (half + push);
    const acrossX = -outZ * half;
    const acrossZ = outX * half;
    pg.normal(outX, 0, outZ);
    pg.fill(highColor);
    pg.vertex(faceX + acrossX, highY, faceZ + acrossZ);
    pg.fill(highColor);
    pg.vertex(faceX - acrossX, highY, faceZ - acrossZ);
    pg.fill(lowColor);
    pg.vertex(faceX - acrossX, lowY, faceZ - acrossZ);
    pg.fill(lowColor);
    pg.vertex(faceX + acrossX, lowY, faceZ + acrossZ);
  }

  // A flat square facing up (facing 1) or down (facing -1).
  flatSquare(pg: PGraphics, x: number, y: number, z: number, half: number, colour: number, facing: number): void {
    pg.normal(0, facing, 0);
    pg.fill(colour);
    pg.vertex(x - half, y, z - half);
    pg.vertex(x + half, y, z - half);
    pg.vertex(x + half, y, z + half);
    pg.vertex(x - half, y, z + half);
  }

  // A flat square frame between two half-widths, coloured outer to inner.
  squareRing(pg: PGraphics, x: number, y: number, z: number, outer: number, inner: number, outerColor: number, innerColor: number): void {
    const cornerX: Float32Array = Float32Array.of(-1, 1, 1, -1);
    const cornerZ: Float32Array = Float32Array.of(-1, -1, 1, 1);
    pg.normal(0, 1, 0);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      pg.fill(outerColor);
      pg.vertex(x + cornerX[i] * outer, y, z + cornerZ[i] * outer);
      pg.fill(outerColor);
      pg.vertex(x + cornerX[j] * outer, y, z + cornerZ[j] * outer);
      pg.fill(innerColor);
      pg.vertex(x + cornerX[j] * inner, y, z + cornerZ[j] * inner);
      pg.fill(innerColor);
      pg.vertex(x + cornerX[i] * inner, y, z + cornerZ[i] * inner);
    }
  }

  drawSpike(pg: PGraphics, x: number, y: number, z: number): void {
    pg.pushMatrix();
    pg.translate(x * this.BLOCK_SIZE, y * this.BLOCK_SIZE, z * this.BLOCK_SIZE);
    pg.noStroke();
    pg.translate(0, -49, 0);
    pg.fill(355, 245, 255);
    pg.box(84, 4, 84);
    // Spikes stab upward on the snare.
    const tipHeight = 42 + this.pulse * 7 + this.snareLift * 18;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        pg.beginShape(TRIANGLE_FAN);
        pg.fill(30, 70, 255);
        pg.vertex(i * 26, tipHeight, j * 26);
        pg.fill(350, 255, 235);
        for (let k = 0; k <= 4; k++) pg.vertex(i * 26 + 13 * cos(k * HALF_PI), 2, j * 26 + 13 * sin(k * HALF_PI));
        pg.endShape();
      }
    pg.popMatrix();
  }

  onRelic(tile: Int32Array): boolean {
    return this.up.y === 1 && this.pos.x === tile[0] && this.pos.y === tile[1] + 1 && this.pos.z === tile[2];
  }

  halo(pg: PGraphics, radius: number, thickness: number): void {
    pg.beginShape(QUAD_STRIP);
    for (let i = 0; i <= 48; i++) {
      const a = (TWO_PI * i) / 48;
      pg.vertex(radius * cos(a), radius * sin(a), 0);
      pg.vertex((radius + thickness) * cos(a), (radius + thickness) * sin(a), 0);
    }
    pg.endShape();
  }

  drawRelic(pg: PGraphics, tile: Int32Array, shield: boolean): void {
    pg.pushMatrix();
    pg.translate(tile[0] * this.BLOCK_SIZE, 108 + 8 * sin(this.u_time * 3), tile[2] * this.BLOCK_SIZE);
    pg.rotateY(this.u_time * 1.6);
    pg.noStroke();
    if (shield) {
      pg.fill(182, 185, 255);
      for (let i = 0; i < 3; i++) {
        pg.rotateY(PI / 3);
        this.halo(pg, 26 + this.pulse * 5, 4);
      }
    } else {
      for (let side = -1; side <= 1; side += 2) {
        pg.beginShape(TRIANGLE_FAN);
        pg.fill(46, 55, 255);
        pg.vertex(0, side * 39, 0);
        for (let i = 0; i <= 6; i++) {
          pg.fill((i * 60 + this.u_time * 95) % 360, 220, 255);
          pg.vertex(26 * cos((i * PI) / 3), 0, 26 * sin((i * PI) / 3));
        }
        pg.endShape();
      }
      pg.rotateX(HALF_PI);
      pg.fill(45, 190, 255);
      this.halo(pg, 34 + this.pulse * 6, 3);
    }
    pg.popMatrix();
  }

  drawGoalBlock(pg: PGraphics, x: number, y: number, z: number): void {
    pg.noLights();
    pg.pushMatrix();
    pg.translate(x * this.BLOCK_SIZE, y * this.BLOCK_SIZE + 105, z * this.BLOCK_SIZE);
    pg.fill(45, 210, this.unlocked ? 255 : 145);
    pg.noStroke();
    pg.rotateY(this.u_time);
    for (let i = 0; i < 3; i++) {
      pg.rotateY(PI / 3);
      this.halo(pg, 49 + this.pulse * 5, 4);
    }
    if (!this.unlocked) {
      pg.rotateZ(QUARTER_PI);
      pg.box(8, 62, 8);
      pg.box(62, 8, 8);
    }
    pg.popMatrix();
  }

  drawBall(pg: PGraphics): void {
    const vPos = this.smoothPos;
    const vFwd = PVector.lerp(this.animStartFwd, this.animEndFwd, this.animTimer).normalize();
    pg.pushMatrix();
    pg.translate(vPos.x * this.BLOCK_SIZE, vPos.y * this.BLOCK_SIZE, vPos.z * this.BLOCK_SIZE);
    const xAxis = this.up.cross(vFwd).normalize();
    pg.applyMatrix(xAxis.x, this.up.x, vFwd.x, 0, xAxis.y, this.up.y, vFwd.y, 0, xAxis.z, this.up.z, vFwd.z, 0, 0, 0, 0, 1);
    pg.noStroke();
    pg.pushMatrix();
    pg.translate(0, -48, 0);
    pg.rotateX(HALF_PI);
    pg.fill(225, 200, 15, 145);
    if (this.state !== MazeState.FALLING && this.state !== MazeState.JUMPING) pg.ellipse(0, 0, 60, 60);
    pg.popMatrix();
    pg.translate(0, this.jumpY * this.BLOCK_SIZE + this.BALL_RADIUS - this.BLOCK_SIZE / 2, 0);
    if (this.protectedBall || this.burst > 0) {
      pg.pushMatrix();
      pg.rotateX(HALF_PI + 0.35 * sin(this.u_time * 3));
      pg.fill(180, 160, 255);
      if (this.protectedBall) this.halo(pg, 43, 2);
      pg.fill((this.u_time * 150) % 360, 170, 255, 255 * this.burst);
      if (this.burst > 0) this.halo(pg, 45 + 100 * (1 - this.burst), 5);
      pg.popMatrix();
    }
    pg.rotateZ(-this.smoothSide);
    pg.rotateX(this.smoothRoll);
    pg.rotateY(this.ballSpin);
    pg.fill(this.autoMode ? 130 : 185, 165, 255);
    this.orb.drawOrb(pg, this.BALL_RADIUS, this.u_time * 0.7, this.pulse, this.protectedBall);
    pg.popMatrix();
  }

  applyController(c: Controller): void {
    if (this.levelComplete) return;
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    const ry = map(c.ry, 0, app.height, -1, 1);
    const anyInput =
      c.aJustPressed ||
      c.bJustPressed ||
      c.xJustPressed ||
      c.yJustPressed ||
      c.lbJustPressed ||
      c.rbJustPressed ||
      c.startJustPressed ||
      c.backJustPressed ||
      abs(lx) > this.IDLE_RESET_STICK ||
      abs(ly) > this.IDLE_RESET_STICK ||
      abs(rx) > this.IDLE_RESET_STICK ||
      abs(ry) > this.IDLE_RESET_STICK;
    if (anyInput) {
      this.idleFrames = 0;
      if (this.autoMode) {
        this.autoMode = false;
        this.autoPath.length = 0;
      }
    }
    if (this.autoMode) return;
    if (abs(rx) > this.ANALOG_CAMERA_THRESHOLD) this.camAngle += rx * this.CAMERA_ROTATION_SPEED;
    if (abs(ry) > this.ANALOG_CAMERA_THRESHOLD)
      this.camPitch = constrain(this.camPitch + ry * this.CAMERA_PITCH_SPEED, this.CAMERA_PITCH_MIN, this.CAMERA_PITCH_MAX);

    this.stickRoll = 0;
    if (max(abs(lx), abs(ly)) > this.ANALOG_MOVE_THRESHOLD) this.stickRoll = abs(lx) > abs(ly) ? (lx > 0 ? 2 : -2) : ly < 0 ? 1 : -1;
    if (this.stickRoll !== this.latchedStick && this.stickRoll !== 0) {
      this.chord.press('moveFwd');
      this.stickIntent = this.stickRoll;
    }
    this.latchedStick = this.stickRoll;
    if (c.aJustPressed) this.chord.press('jumpUp');
    for (const intent of this.chord.resolve()) {
      if (intent === 'jumpFwd') this.pendingLeap = this.stickIntent;
      else if (intent === 'jumpUp') this.pendingLeap = this.stickRoll === 0 ? 3 : this.stickRoll;
      else if (this.state !== MazeState.MOVING) this.pendingStep = this.stickIntent;
    }
  }

  // Signed 1 is forward/back, signed 2 is right/left in the view plane.
  viewStep(dir: number): PVector {
    if (dir === 0) return new PVector();
    const quarter = (round(this.camAngle / HALF_PI) + (abs(dir) === 2 ? 1 : 0)) & 3;
    const axis = (quarter & 1) === 0 ? this.forward.copy() : this.up.cross(this.forward);
    return axis.mult((dir < 0 ? -1 : 1) * (quarter >= 2 ? -1 : 1));
  }

  keyDirection(k: string): number {
    return k === 'w' ? 1 : k === 's' ? -1 : k === 'd' ? 2 : k === 'a' ? -2 : 0;
  }

  claimsKey(k: string): boolean {
    return 'wasdjl unr'.indexOf(k.toLowerCase()) >= 0;
  }

  handleKeyReleased(k: string): void {
    if (this.keyDirection(k.toLowerCase()) === this.keyRoll) this.keyRoll = 0;
  }

  handleKey(k: string): void {
    if (this.levelComplete || !this.claimsKey(k)) return;
    k = k.toLowerCase();
    this.idleFrames = 0;
    if ('wasdjl '.indexOf(k) >= 0) {
      this.autoMode = false;
      this.autoPath.length = 0;
      const dir = this.keyDirection(k);
      if (dir !== 0 && this.keyRoll !== dir) {
        this.keyRoll = dir;
        this.pendingStep = dir;
      }
      if (k === ' ') this.pendingLeap = this.keyRoll === 0 ? 1 : this.keyRoll;
      if (k === 'j' || k === 'l') this.camAngle += k === 'j' ? -HALF_PI : HALF_PI;
      return;
    }
    if (k === 'u' || k === 'U') {
      this.autoPath.length = 0;
      this.autoMode = !this.autoMode;
      this.autoThinkTimer = 0;
      return;
    }
    if (this.autoMode && k !== 'r' && k !== 'R' && k !== 'n' && k !== 'N') return;
    if (k === 'n' || k === 'N') {
      // Debug: skip to next level
      const next = (this.currentLevel + 1) % this.LEVEL_COUNT;
      this.setupLevel(next);
      this.resetPlayer();
    }
    if (k === 'r' || k === 'R') {
      this.setupLevel(this.currentLevel);
      this.resetPlayer();
    }
  }

  tryMove(moveDir: number): void {
    this.rollAlong(PVector.mult(this.forward, moveDir));
  }

  rollAlong(fwd: PVector): void {
    const moveDir = this.forward.dot(fwd);
    this.rollDistance = moveDir * this.BLOCK_SIZE;
    this.sideDistance = this.up.cross(this.forward).dot(fwd) * this.BLOCK_SIZE;
    const target = PVector.add(this.pos, fwd);

    const floorX = round(target.x - this.up.x);
    const floorY = round(target.y - this.up.y);
    const floorZ = round(target.z - this.up.z);
    if (this.hasBlock(floorX, floorY, floorZ)) {
      this.animStartPos = this.pos.copy();
      this.animEndPos = target.copy();
      this.animTimer = 0;
      this.state = MazeState.MOVING;
      return;
    }

    const wallX = round(target.x);
    const wallY = round(target.y);
    const wallZ = round(target.z);
    if (this.hasBlock(wallX, wallY, wallZ)) {
      this.animStartPos = this.pos.copy();
      this.animEndPos = PVector.add(target, fwd);
      this.animTimer = 0;
      this.state = MazeState.MOVING;
      this.startGravityShift(fwd, moveDir === 0 ? this.forward.copy() : PVector.mult(this.up, moveDir));
      return;
    }

    const curFloor = PVector.sub(this.pos, this.up);
    this.animStartPos = this.pos.copy();
    const rollDirVec = fwd;
    this.animEndPos = PVector.add(curFloor, rollDirVec);
    this.animTimer = 0;
    this.state = MazeState.MOVING;
    const newUp = rollDirVec.copy();
    const newFwd = moveDir === 0 ? this.forward.copy() : PVector.mult(this.up, -moveDir);
    this.startGravityShift(newUp, newFwd);
    return;
  }

  tryTurn(dir: number): void {
    this.animStartFwd = this.forward.copy();
    this.animEndFwd = this.findTurnDirection(dir);
    this.animTimer = 0;
    this.state = MazeState.TURNING;
  }

  findTurnDirection(dir: number): PVector {
    let candidate = this.forward.copy();
    for (let i = 0; i < 4; i++) {
      candidate = this.up.cross(candidate).mult(dir).normalize();
      if (this.isPlayableFacing(candidate)) return candidate;
    }
    return this.up.cross(this.forward).mult(dir).normalize();
  }

  // ── Auto-AI: BFS pathfinder ─────────────────────────────────────────────
  autoPath: number[] = [];
  autoPathIdx = 0;
  autoVisited: Set<string> = new Set();
  autoWaypoints = 0;
  readonly AUTO_MAX_WAYPOINTS = 5; // wander this many tiles before heading to goal

  attemptAutoMove(): void {
    if (this.autoPathIdx >= this.autoPath.length) this.planAutoPath();
    let move: number;
    if (this.autoPathIdx < this.autoPath.length) {
      move = this.autoPath[this.autoPathIdx++];
    } else {
      // BFS failed - fall back to greedy
      const choices = this.getValidAutoMoves();
      if (choices.length === 0) return;
      move = choices[this.chooseAutoMove(choices)];
    }
    if (move === 0) this.tryMove(this.MOVE_FORWARD);
    else if (move === 1) this.tryMove(this.MOVE_BACKWARD);
    else if (move === 2) this.tryTurn(this.TURN_RIGHT);
    else if (move === 3) this.tryTurn(this.TURN_LEFT);
    else if (move === 4) this.tryJumpWithJumpForward(true);
    this.autoThinkTimer = 0;
  }

  planAutoPath(): void {
    this.autoPath.length = 0;
    this.autoPathIdx = 0;
    // Track current cell as visited so explorer aims elsewhere
    addNew(this.autoVisited, round(this.pos.x) + ',' + round(this.pos.y) + ',' + round(this.pos.z));

    if (!this.unlocked) {
      this.bfsPathTo(this.prisms[this.currentLevel]);
      return;
    }
    if (this.autoWaypoints < this.AUTO_MAX_WAYPOINTS) {
      const target = this.pickExplorationTarget();
      if (target != null) {
        this.bfsPathTo(target);
        if (this.autoPath.length !== 0) {
          this.autoWaypoints++;
          return;
        }
      }
    }
    // Fall through: head to goal
    this.bfsPathTo(null); // null target = use goal test
  }

  // BFS from current state. If targetCell != null, goal is "standing on that cell".
  // If null, goal is "standing on a goal block".
  bfsPathTo(targetCell: Int32Array): void {
    const start: Int32Array = Int32Array.of(
      round(this.pos.x),
      round(this.pos.y),
      round(this.pos.z),
      round(this.up.x),
      round(this.up.y),
      round(this.up.z),
      round(this.forward.x),
      round(this.forward.y),
      round(this.forward.z),
    );
    const startKey = this.stateKey(start);
    const q: Int32Array[] = [];
    const parentKey: Map<string, string> = new Map();
    const parentAct: Map<string, number> = new Map();
    q.push(start);
    parentKey.set(startKey, null);
    let found: string = null;
    let explored = 0;
    while (q.length !== 0 && explored < 6000) {
      const s = q.shift();
      explored++;
      const k = this.stateKey(s);
      if (this.isGoalState(s, targetCell)) {
        found = k;
        break;
      }
      for (let a = 0; a < 5; a++) {
        const ns = this.simulateAction(s, a);
        if (ns == null) continue;
        const nk = this.stateKey(ns);
        if (parentKey.has(nk)) continue;
        parentKey.set(nk, k);
        parentAct.set(nk, a);
        q.push(ns);
      }
    }
    if (found == null) return;
    const rev: number[] = [];
    let cur = found;
    while ((parentKey.get(cur) ?? null) != null) {
      rev.push(parentAct.get(cur) ?? null);
      cur = parentKey.get(cur) ?? null;
    }
    for (let i = rev.length - 1; i >= 0; i--) this.autoPath.push(rev[i]);
  }

  isOnExit(x: number, y: number, z: number, upY: number): boolean {
    return upY === 1 && this.hasGoalAt(x, y - 1, z);
  }

  isGoalState(s: Int32Array, targetCell: Int32Array): boolean {
    if (targetCell === this.prisms[this.currentLevel] && s[4] !== 1) return false;
    if (targetCell == null) return this.isOnExit(s[0], s[1], s[2], s[4]);
    // standing on targetCell means pos == targetCell + up (i.e. floor below = targetCell)
    return s[0] - s[3] === targetCell[0] && s[1] - s[4] === targetCell[1] && s[2] - s[5] === targetCell[2];
  }

  // Flood-fill via BFS to find every block reachable as a "stand-on floor".
  // Returns one randomly chosen floor cell that hasn't been visited yet, or null.
  pickExplorationTarget(): Int32Array {
    const start: Int32Array = Int32Array.of(
      round(this.pos.x),
      round(this.pos.y),
      round(this.pos.z),
      round(this.up.x),
      round(this.up.y),
      round(this.up.z),
      round(this.forward.x),
      round(this.forward.y),
      round(this.forward.z),
    );
    const q: Int32Array[] = [];
    const seen: Set<string> = new Set();
    const floorCells: Int32Array[] = [];
    q.push(start);
    addNew(seen, this.stateKey(start));
    let explored = 0;
    while (q.length !== 0 && explored < 4000) {
      const s = q.shift();
      explored++;
      const fx = s[0] - s[3];
      const fy = s[1] - s[4];
      const fz = s[2] - s[5];
      const floorKey = fx + ',' + fy + ',' + fz;
      if (!this.autoVisited.has(floorKey)) {
        // dedupe floor cells across multiple state entries
        let dup = false;
        for (const c of floorCells)
          if (c[0] === fx && c[1] === fy && c[2] === fz) {
            dup = true;
            break;
          }
        if (!dup) floorCells.push(Int32Array.of(fx, fy, fz));
      }
      for (let a = 0; a < 5; a++) {
        const ns = this.simulateAction(s, a);
        if (ns == null) continue;
        const nk = this.stateKey(ns);
        if (seen.has(nk)) continue;
        addNew(seen, nk);
        q.push(ns);
      }
    }
    if (floorCells.length === 0) return null;
    return floorCells[int(app.random(floorCells.length))];
  }

  stateKey(s: Int32Array): string {
    return s[0] + ',' + s[1] + ',' + s[2] + '|' + s[3] + ',' + s[4] + ',' + s[5] + '|' + s[6] + ',' + s[7] + ',' + s[8];
  }

  simulateAction(s: Int32Array, a: number): Int32Array {
    const px = s[0];
    const py = s[1];
    const pz = s[2];
    const ux = s[3];
    const uy = s[4];
    const uz = s[5];
    const fx = s[6];
    const fy = s[7];
    const fz = s[8];
    if (a === 0 || a === 1) {
      const md = a === 0 ? 1 : -1;
      const dx = fx * md;
      const dy = fy * md;
      const dz = fz * md;
      const tx = px + dx;
      const ty = py + dy;
      const tz = pz + dz;
      let npx: number;
      let npy: number;
      let npz: number;
      let nux: number;
      let nuy: number;
      let nuz: number;
      let nfx: number;
      let nfy: number;
      let nfz: number;
      if (this.hasBlock(tx - ux, ty - uy, tz - uz)) {
        npx = tx;
        npy = ty;
        npz = tz;
        nux = ux;
        nuy = uy;
        nuz = uz;
        nfx = fx;
        nfy = fy;
        nfz = fz;
      } else if (this.hasBlock(tx, ty, tz)) {
        // wall: climb
        npx = tx + dx;
        npy = ty + dy;
        npz = tz + dz;
        nux = dx;
        nuy = dy;
        nuz = dz;
        nfx = ux * md;
        nfy = uy * md;
        nfz = uz * md;
      } else {
        // edge roll
        npx = px - ux + dx;
        npy = py - uy + dy;
        npz = pz - uz + dz;
        nux = dx;
        nuy = dy;
        nuz = dz;
        nfx = -ux * md;
        nfy = -uy * md;
        nfz = -uz * md;
      }
      if (this.hasSpike(npx, npy, npz)) return null;
      if (!this.hasBlock(npx - nux, npy - nuy, npz - nuz)) return null;
      return Int32Array.of(npx, npy, npz, nux, nuy, nuz, nfx, nfy, nfz);
    } else if (a === 2 || a === 3) {
      const dir = a === 2 ? 1 : -1;
      let cfx = fx;
      let cfy = fy;
      let cfz = fz;
      for (let i = 0; i < 4; i++) {
        const rx = (uy * cfz - uz * cfy) * dir;
        const ry = (uz * cfx - ux * cfz) * dir;
        const rz = (ux * cfy - uy * cfx) * dir;
        cfx = rx;
        cfy = ry;
        cfz = rz;
        const cand: Int32Array = Int32Array.of(px, py, pz, ux, uy, uz, cfx, cfy, cfz);
        if (this.simulateAction(cand, 0) != null || this.simulateAction(cand, 1) != null || this.simulateAction(cand, 4) != null) {
          return cand;
        }
      }
      return null;
    } else if (a === 4) {
      const tx = px + fx * 2;
      const ty = py + fy * 2;
      const tz = pz + fz * 2;
      if (!this.hasBlock(tx - ux, ty - uy, tz - uz)) return null;
      if (this.hasBlock(tx, ty, tz)) return null;
      if (this.hasSpike(tx, ty, tz)) return null;
      return Int32Array.of(tx, ty, tz, ux, uy, uz, fx, fy, fz);
    }
    return null;
  }

  getValidAutoMoves(): number[] {
    const valid: number[] = [];
    if (this.canMove(1)) valid.push(0);
    if (this.canMove(-1)) valid.push(1);
    if (this.canJump()) valid.push(4);
    if (true) {
      valid.push(2); // allow turns always as part of consideration
      valid.push(3);
    }
    return valid;
  }

  canMove(dir: number): boolean {
    const fwd = PVector.mult(this.forward, dir);
    return this.canMoveInDirection(fwd);
  }

  canMoveInDirection(dir: PVector): boolean {
    const fwd = dir.copy().normalize();
    const target = PVector.add(this.pos, fwd);
    const floorX = round(target.x - this.up.x);
    const floorY = round(target.y - this.up.y);
    const floorZ = round(target.z - this.up.z);
    if (this.hasBlock(floorX, floorY, floorZ)) return this.isSafeAutoLanding(target);
    const wallX = round(target.x);
    const wallY = round(target.y);
    const wallZ = round(target.z);
    if (this.hasBlock(wallX, wallY, wallZ)) return this.isSafeAutoLanding(PVector.add(target, fwd));
    return this.isSafeAutoLanding(PVector.add(PVector.sub(this.pos, this.up), fwd));
  }

  canJump(): boolean {
    return this.canJumpInDirection(this.forward);
  }

  canJumpInDirection(dir: PVector): boolean {
    const target = PVector.add(this.pos, PVector.mult(dir.copy().normalize(), 2));
    return this.hasSupportBelow(target) && !this.isSolidCell(target) && !this.hasSpikeAtPosition(target);
  }

  isPlayableFacing(dir: PVector): boolean {
    return this.canMoveInDirection(dir) || this.canMoveInDirection(PVector.mult(dir, -1)) || this.canJumpInDirection(dir);
  }

  chooseAutoMove(moves: number[]): number {
    const goal = this.getGoalPosition();
    if (goal == null) return int(app.random(moves.length));
    let bestScore = -1;
    let bestIndex = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const candidatePos = this.pos.copy();
      let candidateFwd = this.forward.copy();
      if (m === 0) candidatePos.add(PVector.mult(candidateFwd, 1));
      else if (m === 1) candidatePos.add(PVector.mult(candidateFwd, -1));
      else if (m === 2) candidateFwd = candidateFwd.cross(this.up).normalize();
      else if (m === 3) candidateFwd = PVector.mult(candidateFwd.cross(this.up), -1).normalize();
      else if (m === 4) candidatePos.add(PVector.mult(candidateFwd, 2));
      const distValue = abs(candidatePos.x - goal.x) + abs(candidatePos.y - goal.y) + abs(candidatePos.z - goal.z);
      let score = 1.0 / (distValue + 1.0);
      if (m === 4) score *= 1.2;
      score *= 0.6 + app.random(0, 0.8);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  getGoalPosition(): PVector {
    if (this.goals.length === 0) return null;
    const g = this.goals[0];
    return new PVector(g[0], g[1], g[2]);
  }

  tryJumpWithJumpForward(jumpForward: boolean): void {
    this.tryJump(jumpForward ? this.forward : new PVector());
  }

  tryJump(dir: PVector): void {
    const target = PVector.add(this.pos, PVector.mult(dir, 2));
    if (!this.hasSupportBelow(target) || this.isSolidCell(target)) return;
    this.state = MazeState.JUMPING;
    this.animStartPos = this.pos.copy();
    this.animEndPos = target;
    this.animTimer = 0;
    this.rollDistance = 2 * this.BLOCK_SIZE * this.forward.dot(dir);
    this.sideDistance = 2 * this.BLOCK_SIZE * this.up.cross(this.forward).dot(dir);
  }

  hasSupportBelow(target: PVector): boolean {
    const floorX = round(target.x - this.up.x);
    const floorY = round(target.y - this.up.y);
    const floorZ = round(target.z - this.up.z);
    return this.hasBlock(floorX, floorY, floorZ);
  }

  isSolidCell(target: PVector): boolean {
    return this.hasBlock(round(target.x), round(target.y), round(target.z));
  }

  hasSpikeAtPosition(target: PVector): boolean {
    return this.hasSpike(round(target.x), round(target.y), round(target.z));
  }

  isSafeAutoLanding(target: PVector): boolean {
    return !this.isSolidCell(target) && !this.hasSpikeAtPosition(target);
  }

  startGravityShift(nUp: PVector, nFwd: PVector): void {
    this.oldUp = this.up.copy();
    this.targetUp = nUp.copy();
    this.oldForward = this.forward.copy();
    this.targetForward = nFwd.copy();
    this.up = this.targetUp;
    this.forward = this.targetForward;
    this.animStartFwd = this.forward.copy();
    this.animEndFwd = this.forward.copy();
    this.transitionFrac = 0.0;
  }

  getCodeLines(): string[] {
    return [
      '// Maze: Prism Orbit',
      'Level ' + (this.currentLevel + 1) + ' of ' + this.LEVEL_COUNT,
      '',
      'Prism opens the gold gate',
      '',
      'WASD: Roll relative to view',
      'J / L: Rotate view',
      'L-Stick: Roll in view',
      'A: Jump up',
      'Direction + A: Leap',
      'Space: Leap two tiles',
      'U: Toggle Auto / Manual',
      'Auto can jump gaps on beat',
      'R-Stick: Orbit camera',
      'N: Skip level  R: Restart',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('L-Stick', 'Roll relative to view'),
      new ControllerLayout('A', 'Jump / direction to leap'),
      new ControllerLayout('R-Stick', 'Orbit camera'),
      new ControllerLayout('U', 'Toggle Auto / Manual'),
    ];
  }

  // Motion by elapsed time, counters on logic ticks (see updateLogic).
  rendersEveryFrame(): boolean {
    return true;
  }
}
