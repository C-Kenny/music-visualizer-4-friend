import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { beatOnce, decay, ease, frameClock, newTick, stepAt60 } from '../../core/frame-clock';
import {
  SCENE_AURORA_RIBBONS,
  SCENE_CHLADNI_PLATE,
  SCENE_COSMIC_LATTICE,
  SCENE_CYBER_GRID,
  SCENE_DEEP_SPACE,
  SCENE_DOT_MANDALA,
  SCENE_FRACTAL,
  SCENE_GRAVITY_STRINGS,
  SCENE_HEART_GRID,
  SCENE_KALEIDOSCOPE,
  SCENE_MERKABA_STAR,
  SCENE_NET_OF_BEING,
  SCENE_NEURAL_WEAVE,
  SCENE_PENTAGONAL_VORTEX,
  SCENE_PRISM_CODEX,
  SCENE_PSYCHEDELIC_EYE,
  SCENE_RECURSIVE_MANDALA,
  SCENE_ROSE_CURVE,
  SCENE_SACRED_FRACTALS,
  SCENE_SACRED_GEOMETRY,
  SCENE_SHADER,
  SCENE_SHOAL_LUMINA,
  SCENE_SRI_YANTRA,
  SCENE_STRANGE_ATTRACTOR,
  SCENE_THEY_DONT_KNOW,
  SCENE_TORUS_KNOT,
  SCENE_VOID_BLOOM,
  SCENE_WORM,
} from '../../core/scene-ids';
import {
  ADD,
  BLEND,
  CENTER,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  HALF_PI,
  HSB,
  P3D,
  PGraphics,
  PI,
  PShader,
  PVector,
  QUADS,
  RGB,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  loadShader,
  map,
  max,
  nf,
  sin,
  sqrt,
} from '../../processing/index';
import { PADDLE_HEIGHT, TableTennisScene } from './table-tennis-scene';

// Table Tennis 3D Scene - state 25
//
// Extends TableTennisScene: inherits all physics, rules, AI, scoring,
// beat-glow, power shots, and bass breathing.
//
// Adds Z-axis shot variation: each paddle hit gives the ball a random
// lateral (Z) velocity. Ball bounces off the table's Z edges.
// Racket shapes: oval face (flattened sphere) + wooden handle.
//
// Psychedelic post-process styles (F / D-pad L/R to cycle):
//   0 = Normal  |  1 = Acid Warp  |  2 = Chromatic Glitch  |  3 = Neon Bloom
//
// Player control (V / B button to cycle):
//   0 = AI both  |  1 = human plays left (red)  |  2 = human plays right (blue)
//   Controller: left stick → paddle Y + Z   Keyboard: I/K = up/down, J/M = Z depth

// Not fields: serve() needs them, and the parent constructor calls serve()
// before the fields of this class have a value.
const PADDLE_D = 18;
const BAT_FACE_RAISE = PADDLE_HEIGHT * 0.08;
const TABLE_LENGTH_CM = 274;
const TOSS_MIN_CM = 16;
const TOSS_MAX_CM = 24;
const SERVE_BALL_GAP = 4; // px between the ball and the bat face at the start

export class TableTennis3DScene extends TableTennisScene {
  // ── orbit camera ──────────────────────────────────────────────────────────
  camAzim = 0.15;
  camElev = 0.42;
  camRadius = 1400;
  // Camera distance was calibrated for a ~1360-tall buffer. With the 1080p
  // stage render cap the world shrinks, so camRadius must scale with buffer
  // height to keep framing identical across resolutions.
  readonly CAM_RADIUS_BASELINE_H = 1360.0;
  shake = 0;

  // ── table dimensions ──────────────────────────────────────────────────────
  TABLE_DEPTH = 680;
  readonly PADDLE_Z = 130;

  // ── Z physics ─────────────────────────────────────────────────────────────
  ballZ = 0;
  ballVZ = 0;
  prevRallyCount = 0;

  // ── Side-spin (lateral curve through the Z axis) ──────────────────────────
  // A paddle that slices across the ball in Z imparts side-spin; Magnus then
  // curves the ball's depth-path mid-flight, like a hook/slice serve or return.
  spinZ = 0;
  magnusZ = 0.05;
  leftPaddleVZ = 0; // per-frame paddle Z velocity (for side-spin)
  rightPaddleVZ = 0;
  // ── Bat as a solid round face ─────────────────────────────────────────────
  // The face is a disc facing the net: BAT_FACE_RADIUS across, PADDLE_D thick.
  // Its centre sits a little above the paddle's Y (the handle hangs below).
  readonly BAT_FACE_RADIUS = this.PADDLE_Z * 0.46;
  readonly CONTACT_NONE = 0;
  readonly CONTACT_FACE = 1;
  readonly CONTACT_RIM = 2;
  // A ball pushed into the face without a stroke (a volley fault, the coast
  // after a point) bounces off dead: it keeps this much of its speed.
  readonly BAT_DEAD_BOUNCE = 0.35;
  // A ball glancing off the bat's rim keeps this much of its speed.
  readonly RIM_BOUNCE_KEPT = 0.6;
  tickStartBallX = 0; // ball X before this tick's move, to catch a fast ball passing through

  // ── Legal serve (ITTF 2.6) ────────────────────────────────────────────────
  // The ball rests in front of the bat's face, is tossed up at least 16 cm,
  // and is struck on the way down. The table is 274 cm long.
  readonly SERVE_BACKSWING = 46; // px the bat draws back during the toss
  readonly BACKSWING_EASE = 0.12; // per tick, toward the full backswing
  readonly SERVE_FOLLOW_THROUGH = 9; // px past the contact point (less than the ball's first step)

  // ── Bat tilt at contact (visual only) ─────────────────────────────────────
  // Closed face for topspin, open for backspin, turned for sidespin; then it
  // relaxes back to square. Capped so the tilted edge stays clear of the ball.
  readonly TILT_PER_SPIN = 1.1; // radians per unit of spin
  readonly MAX_BAT_TILT = 0.32; // about 18 degrees
  readonly SERVE_OPEN_TILT = 0.22; // open face while drawing back for a serve
  readonly TILT_RELAX_PER_TICK = 0.93;
  readonly TILT_FOLLOW = 0.25; // per frame at 60 fps, eased by elapsed time
  leftTiltTarget = 0; // set on ticks
  rightTiltTarget = 0;
  leftTurnTarget = 0;
  rightTurnTarget = 0;
  leftTiltShown = 0; // eased per frame
  rightTiltShown = 0;
  leftTurnShown = 0;
  rightTurnShown = 0;

  // The table's grip takes some sidespin off on each bounce.
  readonly SIDESPIN_KEPT_AFTER_BOUNCE = 0.7;
  // Score at the top of the screen: margin above the points, in UI units.
  readonly SCORE_TOP_MARGIN = 62;
  // Seam ring drawn just outside the ball so it isn't hidden by the sphere.
  readonly SEAM_RADIUS_SCALE = 1.04;
  readonly SEAM_POINTS = 24;

  // Sidespin kicks the ball across the table on the bounce, on top of the
  // parent's topspin/backspin kick.
  applySpinKick(): void {
    this.ballSpin.kickOnBounce(this.ballVX, this.ballVY, this.ballVZ, this.spin, this.spinZ);
    this.ballVX = this.ballSpin.kickedForward;
    this.ballVY = this.ballSpin.kickedUp;
    this.ballVZ = this.ballSpin.kickedSide;
    this.spinZ *= this.SIDESPIN_KEPT_AFTER_BOUNCE; // fps-ok: once per table bounce, on a logic tick
  }

  scoreY(pg: PGraphics): number {
    return this.SCORE_TOP_MARGIN * app.uiScale();
  }
  flashesNetOnPoint(): boolean {
    return false;
  } // the net is not at a fixed screen spot in 3D

  // ── Out-of-bounds 2-bounce rule ───────────────────────────────────────────
  // Ball can go past the paddle. Only scored when it bounces twice on the floor
  // or exits through the back wall of the enclosure (ENV_HW).
  outOfBounds = false; // ball has passed a paddle edge
  outLeftScored = false; // if true → left scored (ball went right); if false → right scored
  outBounceCount = 0; // floor bounces since ball passed paddle
  floorY = 0; // set on onEnter (tableY + ENV_BOT_OFFSET)

  // ── paddle Z positions ────────────────────────────────────────────────────
  leftPaddleZ = 0;
  rightPaddleZ = 0;

  // ── 3D trail ──────────────────────────────────────────────────────────────
  trail3D: PVector[] = [];

  // ── shader / post-process ─────────────────────────────────────────────────
  // 0=Normal  1=Acid Warp  2=Chromatic Glitch  3=Neon Bloom
  shaderStyle = 0;
  readonly STYLE_NAMES: string[] = ['Normal', 'Acid Warp', 'Chromatic Glitch', 'Neon Bloom'];
  acidShader!: PShader;
  chromaticShader!: PShader;
  neonShader!: PShader;
  innerBuf!: PGraphics; // 3D scene renders here; post-process blits to pg
  sceneTime = 0; // seconds, accumulated

  // ── projection ────────────────────────────────────────────────────────────
  tableTexture!: PGraphics;
  PROJECTABLE_SCENES: Int32Array = Int32Array.of(
    SCENE_KALEIDOSCOPE,
    SCENE_CYBER_GRID,
    SCENE_AURORA_RIBBONS,
    SCENE_FRACTAL,
    SCENE_VOID_BLOOM,
    SCENE_SACRED_GEOMETRY,
    SCENE_ROSE_CURVE,
    SCENE_SRI_YANTRA,
    SCENE_PSYCHEDELIC_EYE,
    SCENE_DOT_MANDALA,
    SCENE_CHLADNI_PLATE,
    SCENE_STRANGE_ATTRACTOR,
    SCENE_SACRED_FRACTALS,
    SCENE_PENTAGONAL_VORTEX,
    SCENE_MERKABA_STAR,
    SCENE_COSMIC_LATTICE,
    SCENE_NET_OF_BEING,
    SCENE_TORUS_KNOT,
    SCENE_RECURSIVE_MANDALA,
    SCENE_DEEP_SPACE,
    SCENE_WORM,
    SCENE_SHADER,
    SCENE_PRISM_CODEX,
    SCENE_HEART_GRID,
    SCENE_GRAVITY_STRINGS,
    SCENE_NEURAL_WEAVE,
    SCENE_SHOAL_LUMINA,
    SCENE_THEY_DONT_KNOW,
  );
  projectedSceneIdx = -1;

  // ── player control ────────────────────────────────────────────────────────
  // 0=AI both  1=human left (red)  2=human right (blue)
  playerSide = 0;
  playerTargetY = 0;
  playerTargetZ = 0;

  // ── environment (expanded skybox) ─────────────────────────────────────────
  // Generous space - table is ~1689 × 680 at 1920p, so 4× that gives breathing room
  readonly ENV_HW = 2800; // half-width  (X)  was 1400
  readonly ENV_HD = 1400; // half-depth  (Z)  was 600
  readonly ENV_TOP = -900; // ceiling Y        was -400
  ENV_BOT_OFFSET = 320; // floor offset below tableY

  constructor() {
    super();
  }

  relayoutForBuffer(w: number, h: number): void {
    super.relayoutForBuffer(w, h);
    const tw = w * 0.88;
    this.TABLE_DEPTH = tw * (1.525 / 2.74);
    this.NET_H = tw * (0.1525 / 2.74);
    this.ENV_BOT_OFFSET = tw * (0.76 / 2.74);

    // Update player home positions so they stand exactly at the table edges
    const cx = w / 2.0;
    this.leftHomeX = cx - tw / 2.0;
    this.rightHomeX = cx + tw / 2.0;

    this.floorY = this.tableY + this.ENV_BOT_OFFSET;
  }

  embeddedScenes(): readonly number[] {
    return Array.from(this.PROJECTABLE_SCENES);
  }

  onEnter(): void {
    super.onEnter();
    this.playerTargetY = this.tableY - 120;
    this.playerTargetZ = 0;
    this.floorY = this.tableY + this.ENV_BOT_OFFSET;
    if (this.projectedSceneIdx !== -1) {
      app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]].onEnter();
    }
  }

  onExit(): void {
    super.onExit();
    if (this.projectedSceneIdx !== -1) {
      app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]].onExit();
    }
  }

  // ── 2-bounce escape rule ──────────────────────────────────────────────────
  // Overrides the parent's instant-score so the ball can travel past the paddle
  // into the enclosure and only scores when it bounces twice on the floor or
  // exits through the back wall.
  checkEscape(): void {
    if (!this.outOfBounds) {
      let escapedSide = 0;
      if (this.ballX < this.leftHomeX - 80) escapedSide = -1;
      else if (this.ballX > this.rightHomeX + 80) escapedSide = 1;
      if (escapedSide !== 0) {
        this.outOfBounds = true;
        // Determine winner now (uses lastBounceSide before further bounces),
        // then defer the actual score until the 2-bounce / wall-exit trigger.
        this.outLeftScored = this.escapeWinnerLeft(escapedSide);
        this.outBounceCount = 0;
      }
      return;
    }

    const cx = app.sceneBuffer.width / 2.0;
    const backWallL = cx - this.ENV_HW; // X position of left enclosure wall
    const backWallR = cx + this.ENV_HW; // X position of right enclosure wall

    // Back wall exit → immediate point
    if (this.ballX < backWallL || this.ballX > backWallR) {
      this.outOfBounds = false;
      this.awardPoint(this.outLeftScored);
      return;
    }

    // Back wall deflection (bounce off wall instead of exiting)
    if (this.ballX <= backWallL + this.BALL_RADIUS && this.ballVX < 0) {
      this.ballX = backWallL + this.BALL_RADIUS;
      this.ballVX *= -0.55;
    } else if (this.ballX >= backWallR - this.BALL_RADIUS && this.ballVX > 0) {
      this.ballX = backWallR - this.BALL_RADIUS;
      this.ballVX *= -0.55;
    }

    // Floor bounce tracking (floor is below the table surface)
    if (this.ballY + this.BALL_RADIUS >= this.floorY && this.ballVY > 0) {
      this.ballY = this.floorY - this.BALL_RADIUS;
      this.ballVY *= -0.5;
      this.ballVX *= 0.8; // fps-ok: once per floor bounce
      this.outBounceCount++;
      if (this.outBounceCount >= 2) {
        this.outOfBounds = false;
        this.awardPoint(this.outLeftScored);
      }
    }
  }

  // ── lazy shader/buffer init ───────────────────────────────────────────────

  ensureResources(pg: PGraphics): void {
    if (this.innerBuf == null || this.innerBuf.width !== pg.width || this.innerBuf.height !== pg.height) {
      this.innerBuf = app.createGraphics(pg.width, pg.height, P3D);
      this.innerBuf.smooth(4); // MSAA - removes jagged edges on net, table, paddles
    }
    if (this.tableTexture == null) {
      this.tableTexture = app.createGraphics(1024, 1024, P3D);
      this.tableTexture.smooth(2);
    }
    if (this.acidShader == null) this.acidShader = loadShader('tt3d_acid.glsl');
    if (this.chromaticShader == null) this.chromaticShader = loadShader('tt3d_chromatic.glsl');
    if (this.neonShader == null) this.neonShader = loadShader('tt3d_neon.glsl');
  }

  activeShader(): PShader {
    if (this.shaderStyle === 1) return this.acidShader;
    if (this.shaderStyle === 2) return this.chromaticShader;
    if (this.shaderStyle === 3) return this.neonShader;
    return null;
  }

  updateShaderUniforms(sh: PShader, bass: number): void {
    sh.set('u_bass', constrain(bass * 2.5, 0, 1));
    sh.set('u_intensity', 1.0);
    if (this.shaderStyle === 1 || this.shaderStyle === 2) sh.set('u_time', this.sceneTime);
  }

  // ── main draw ─────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    this.ensureResources(pg);

    // A projected scene that still moves per frame only redraws on logic
    // ticks (it would run too fast at 144 fps); between ticks the table keeps
    // the last texture.
    const projected = this.projectedSceneIdx !== -1 ? app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]] : null;
    if (projected != null && (newTick() || projected.rendersEveryFrame())) {
      app.isProjecting = true;
      this.tableTexture.beginDraw();
      this.tableTexture.pushStyle();
      this.tableTexture.pushMatrix();
      this.tableTexture.background(0);
      projected.drawScene(this.tableTexture);
      this.tableTexture.popMatrix();
      this.tableTexture.popStyle();
      this.tableTexture.endDraw();
      app.isProjecting = false;
    }

    // Re-derive table layout from current buffer dims, same as the parent's
    // drawScene does. Without this, tableY is frozen to constructor-time dims
    // and the camera lookAt point drifts whenever the buffer is resized.
    this.relayoutForBuffer(pg.width, pg.height);
    this.sceneTime += stepAt60(1.0 / 60.0);

    let bass = 0;

    let mid = 0;
    for (let i = 0; i < 8; i++) bass += app.analyzer.spectrum[i];
    for (let i = 8; i < 24; i++) mid += app.analyzer.spectrum[i];
    bass /= 8.0;
    mid /= 16.0;

    // onBeat nudges spin and paddle lunges (gameplay), so once per beat.
    if (beatOnce()) this.onBeat(bass, mid);
    // Glows, flashes and camera shake fade by elapsed time.
    this.impactFlash *= decay(0.82);
    this.pointFlash *= decay(0.88);
    this.powerFlash *= decay(0.85);
    this.bassSmooth = lerp(this.bassSmooth, bass, ease(0.15));
    this.shake *= decay(0.8);
    if (this.powerFlash > 0.7) this.shake = this.powerFlash * 7;

    // Gameplay (player keys, AI, physics, collisions) on logic ticks only,
    // so it plays exactly as tuned at any frame rate.
    // The beat glow is the power-shot charge: game state, so it fades on the
    // tick with its tuned number. Fading it per frame let a shot be a power
    // shot at one frame rate and not the other.
    if (newTick()) {
      this.beatGlow *= this.BEAT_GLOW_FADE_PER_TICK;
      this.powerReady = this.beatGlow > this.POWER_READY_GLOW;
      this.stepGame();
    }

    // ── Render 3D scene to innerBuf ──────────────────────────────────────────
    this.render3D(pg, bass, mid);
  }

  stepGame(): void {
    this.applyPlayerKeyboard();
    this.updatePaddleTargets();
    this.movePaddles();
    this.updateZPhysics(); // Z first so paddle Z is fresh when collision fires
    const netSafetyPrevX = this.ballX; // capture before parent moves ballX
    this.tickStartBallX = this.ballX;
    if (this.inServeDrop) this.drawBackForServe();
    const wasServeDrop = this.inServeDrop;
    this.updatePhysics();

    // Serve just auto-hit this frame → reshape the launch. The parent's auto-hit
    // sends every serve at a fixed ~45° (ballVX≈±9, ballVY=8), which bounces
    // right by the bat and arcs steeply up. Reshape to a flatter, controlled
    // trajectory whose first bounce lands well inside the server's half toward
    // the net.
    if (wasServeDrop && !this.inServeDrop) {
      this.reshapeServeLaunch();
      this.strikeServe();
    }

    // ── Physical table-top collision (after parent physics) ─────────────────
    // PURE physical constraint - NO rally/escape/pause/serve state gates. The
    // ball simply cannot occupy the solid table volume while it is over the
    // table footprint (X and Z), full stop. This fixes the fall-through that
    // happened (a) when a netted ball passed the paddle while still over the
    // table (outOfBounds set, old guard skipped it) and (b) during the ~2s
    // post-point coast where the parent moves the ball with no collision at all.
    // The ball only drops below table level once it has cleared the table edge
    // (then checkEscape's floor logic takes over).
    {
      const netX = app.sceneBuffer.width / 2.0;
      if (this.ballOverTable() && this.ballY + this.BALL_RADIUS > this.tableY) {
        this.ballY = this.tableY - this.BALL_RADIUS;
        if (this.ballVY > 0) this.ballVY = -this.ballVY * 0.55; // reflect only if descending
      }
      // Net body: keep the ball out of the net volume on the side it approached.
      const netTop = this.tableY - this.NET_H;
      if (
        !this.inServeDrop &&
        this.ballY + this.BALL_RADIUS > netTop &&
        this.ballY - this.BALL_RADIUS < this.tableY &&
        abs(this.ballX - netX) < this.BALL_RADIUS + 1
      ) {
        const pushSign = netSafetyPrevX < netX ? -1 : 1;
        this.ballX = netX + pushSign * (this.BALL_RADIUS + 2);
        this.ballVX = pushSign * abs(this.ballVX) * 0.4;
        this.ballVY *= 0.3;
      }
    }

    // Bats are solid too, at all times (rally, serve, the coast after a point).
    this.keepBallOutOfBat(true);
    this.keepBallOutOfBat(false);
    this.relaxBatTilt();

    this.trail3D.push(new PVector(this.ballX, this.ballY, this.ballZ));
    if (this.trail3D.length > this.MAX_TRAIL) this.trail3D.splice(0, 1)[0];
  }

  render3D(pg: PGraphics, bass: number, mid: number): void {
    this.innerBuf.beginDraw();
    this.innerBuf.background(10, 28, 10);

    const scale = pg.height / this.CAM_RADIUS_BASELINE_H;
    const radius = (this.camRadius - this.powerFlash * 80) * scale;
    const cx = pg.width / 2.0;
    const cy = this.tableY - 60;
    const cz = 0;

    const shakeX = this.shake > 0.1 ? app.random(-this.shake, this.shake) : 0;
    const shakeY = this.shake > 0.1 ? app.random(-this.shake, this.shake) * 0.3 : 0;
    const eyeX = cx + radius * cos(this.camElev) * sin(this.camAzim) + shakeX;
    const eyeY = cy - radius * sin(this.camElev) + shakeY;
    const eyeZ = cz + radius * cos(this.camElev) * cos(this.camAzim);

    this.innerBuf.camera(eyeX, eyeY, eyeZ, cx, cy, cz, 0, 1, 0);
    this.innerBuf.perspective(PI / 3.0, this.innerBuf.width / this.innerBuf.height, 10, 12000);

    this.innerBuf.ambientLight(25, 55, 25);
    this.innerBuf.directionalLight(160, 200, 160, 0.2, 1.0, -0.4);
    const bl = 80 + this.beatGlow * 175;
    this.innerBuf.pointLight(int(bl * 0.85), int(bl), int(bl * 0.5), this.ballX, this.ballY, this.ballZ);
    if (this.powerFlash > 0.05) this.innerBuf.pointLight(255, 210, 60, this.ballX, this.ballY, this.ballZ);

    this.drawEnvironmentFloor(this.innerBuf);
    this.drawTable(this.innerBuf);
    this.drawTrail(this.innerBuf);
    this.drawPaddles(this.innerBuf);
    this.drawBall(this.innerBuf);
    this.drawEnvironmentWalls(this.innerBuf, bass, mid);

    this.innerBuf.endDraw();

    // ── Post-process blit to pg ───────────────────────────────────────────────
    pg.camera();
    pg.perspective();
    pg.noLights();
    pg.hint(DISABLE_DEPTH_TEST);

    const sh = this.activeShader();
    if (sh != null) {
      this.updateShaderUniforms(sh, bass);
      pg.shader(sh);
    }
    pg.image(this.innerBuf, 0, 0);
    if (sh != null) pg.resetShader();

    // ── HUD draws directly on pg (no post-process) ───────────────────────────
    this.drawScore(pg);
    this.drawHUD(pg);
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);

    pg.hint(ENABLE_DEPTH_TEST);
  }

  // ── Z physics ─────────────────────────────────────────────────────────────

  updateZPhysics(): void {
    if (this.inServeDrop) {
      // The toss goes straight up: the ball keeps its depth and the server's
      // bat stays lined up behind it. The receiver drifts to the middle.
      this.ballVZ = 0;
      if (this.leftServes) {
        this.leftPaddleZ = this.ballZ;
        this.rightPaddleZ = lerp(this.rightPaddleZ, 0, 0.08);
      } else {
        this.rightPaddleZ = this.ballZ;
        this.leftPaddleZ = lerp(this.leftPaddleZ, 0, 0.08);
      }
      this.prevRallyCount = 0;
      return;
    }

    if (this.rallyCount > this.prevRallyCount) {
      const maxZ = this.powerReady ? 7.0 : 4.5;
      this.ballVZ = this.gameRandomWithLowestHighest(-maxZ, maxZ);
    }
    if (this.rallyCount === 0 && this.prevRallyCount > 0) {
      this.ballZ = 0;
      this.ballVZ = 0;
      this.spinZ = 0;
      this.trail3D.length = 0;
    }
    this.prevRallyCount = this.rallyCount;

    // Side-spin Magnus: curve the depth-path mid-flight, then bleed the spin off.
    // Cap the per-frame term (same runaway guard as the Y-axis MAGNUS_TERM_MAX)
    // so a fast ball + max side-spin can't accelerate the ball off into depth.
    this.ballVZ += constrain(this.spinZ * abs(this.ballVX) * this.magnusZ, -this.MAGNUS_TERM_MAX, this.MAGNUS_TERM_MAX);
    this.spinZ *= 0.985;
    this.ballVZ *= 0.994;
    this.ballZ += this.ballVZ;

    const zEdge = this.TABLE_DEPTH / 2.0 - this.BALL_RADIUS * 2;
    if (this.ballZ > zEdge) {
      this.ballZ = zEdge;
      this.ballVZ *= -0.65;
    } else if (this.ballZ < -zEdge) {
      this.ballZ = -zEdge;
      this.ballVZ *= -0.65;
    }

    // Predict ball Z at intercept so AI doesn't chase current position but destination.
    const zEdgePred = this.TABLE_DEPTH / 2.0 - this.BALL_RADIUS * 2;
    const tLeft = abs(this.ballX - this.leftPaddleX) / max(abs(this.ballVX), 0.5);
    const tRight = abs(this.rightPaddleX - this.ballX) / max(abs(this.ballVX), 0.5);
    // Simple linear prediction with Z drag (0.994^t ≈ well-approximated as linear for typical t)
    const predZL = constrain(this.ballZ + this.ballVZ * tLeft, -zEdgePred, zEdgePred);
    const predZR = constrain(this.ballZ + this.ballVZ * tRight, -zEdgePred, zEdgePred);
    const zSpeed = 0.09; // faster tracking now that prediction is accurate

    const prevLZ = this.leftPaddleZ; // for paddle Z velocity

    const prevRZ = this.rightPaddleZ;
    if (this.playerSide === 1) {
      this.leftPaddleZ = lerp(this.leftPaddleZ, this.playerTargetZ, 0.18);
      this.rightPaddleZ = lerp(this.rightPaddleZ, this.ballVX > 0 ? predZR : 0, zSpeed);
    } else if (this.playerSide === 2) {
      this.rightPaddleZ = lerp(this.rightPaddleZ, this.playerTargetZ, 0.18);
      this.leftPaddleZ = lerp(this.leftPaddleZ, this.ballVX < 0 ? predZL : 0, zSpeed);
    } else {
      if (this.ballVX < 0) {
        this.leftPaddleZ = lerp(this.leftPaddleZ, predZL, zSpeed);
        this.rightPaddleZ = lerp(this.rightPaddleZ, 0, zSpeed * 0.5);
      } else {
        this.rightPaddleZ = lerp(this.rightPaddleZ, predZR, zSpeed);
        this.leftPaddleZ = lerp(this.leftPaddleZ, 0, zSpeed * 0.5);
      }
    }
    this.leftPaddleVZ = this.leftPaddleZ - prevLZ;
    this.rightPaddleVZ = this.rightPaddleZ - prevRZ;
  }

  // ── Solid bat ─────────────────────────────────────────────────────────────

  // A proper stroke needs the ball to meet the face itself. A ball at the rim
  // is not returned as a shot; keepBallOutOfBat glances it off the edge.
  paddleTouchesBall(isLeft: boolean, paddleX: number, paddleY: number): boolean {
    const pz = isLeft ? this.leftPaddleZ : this.rightPaddleZ;
    return this.batContact(paddleX, paddleY, pz) === this.CONTACT_FACE;
  }

  // Where the ball touches a bat whose face centre is above (batX, batY, batZ).
  // Face: the ball's centre is within the disc and the ball overlaps the
  // disc's thickness, or passed right through it this tick. Rim: the ball
  // overlaps the disc's round edge (a thin ring).
  batContact(batX: number, batY: number, batZ: number): number {
    const faceY = batY - BAT_FACE_RAISE;
    const reachX = PADDLE_D / 2 + this.BALL_RADIUS;
    const dx = this.ballX - batX;
    const startDx = this.tickStartBallX - batX;
    const dy = this.ballY - faceY;
    const dz = this.ballZ - batZ;
    const fromCentre = sqrt(dy * dy + dz * dz);
    if (fromCentre <= this.BAT_FACE_RADIUS) {
      const overlaps = abs(dx) <= reachX;
      const passedThru = (startDx > reachX && dx < -reachX) || (startDx < -reachX && dx > reachX);
      if (overlaps || passedThru) return this.CONTACT_FACE;
    }
    const beyondRim = fromCentre - this.BAT_FACE_RADIUS; // in the face's plane
    if (beyondRim > -this.BALL_RADIUS && sqrt(dx * dx + beyondRim * beyondRim) <= this.BALL_RADIUS) return this.CONTACT_RIM;
    return this.CONTACT_NONE;
  }

  // The ball can never be inside a bat. Face: put it back on the side it came
  // from, and bounce it off dead if it is still moving into the face. Rim:
  // push it out of the edge and reflect it off the edge's curve.
  keepBallOutOfBat(isLeft: boolean): void {
    const batX = isLeft ? this.leftPaddleX + this.leftLungeX : this.rightPaddleX - this.rightLungeX;
    const batY = isLeft ? this.leftPaddleY : this.rightPaddleY;
    const batZ = isLeft ? this.leftPaddleZ : this.rightPaddleZ;
    const contact = this.batContact(batX, batY, batZ);
    if (contact === this.CONTACT_NONE) return;

    if (contact === this.CONTACT_FACE) {
      const side = this.tickStartBallX >= batX ? 1 : -1;
      this.ballX = batX + side * (PADDLE_D / 2 + this.BALL_RADIUS);
      if (this.ballVX * side < 0) this.ballVX = -this.ballVX * this.BAT_DEAD_BOUNCE;
      return;
    }

    // Rim: the nearest point of the edge, then out along the line to the ball.
    const faceY = batY - BAT_FACE_RAISE;
    const dy = this.ballY - faceY;
    const dz = this.ballZ - batZ;
    const fromCentre = max(sqrt(dy * dy + dz * dz), 0.001);
    const rimY = faceY + (dy / fromCentre) * this.BAT_FACE_RADIUS;
    const rimZ = batZ + (dz / fromCentre) * this.BAT_FACE_RADIUS;
    let nx = this.ballX - batX;
    let ny = this.ballY - rimY;
    let nz = this.ballZ - rimZ;
    const gap = max(sqrt(nx * nx + ny * ny + nz * nz), 0.001);
    nx /= gap;
    ny /= gap;
    nz /= gap;
    this.ballX = batX + nx * this.BALL_RADIUS;
    this.ballY = rimY + ny * this.BALL_RADIUS;
    this.ballZ = rimZ + nz * this.BALL_RADIUS;
    const intoRim = this.ballVX * nx + this.ballVY * ny + this.ballVZ * nz;
    if (intoRim < 0) {
      this.ballVX = (this.ballVX - 2 * intoRim * nx) * this.RIM_BOUNCE_KEPT;
      this.ballVY = (this.ballVY - 2 * intoRim * ny) * this.RIM_BOUNCE_KEPT;
      this.ballVZ = (this.ballVZ - 2 * intoRim * nz) * this.RIM_BOUNCE_KEPT;
    }
  }

  // ── Bat tilt ──────────────────────────────────────────────────────────────

  // Face angle for the spin just put on the ball: topspin closes the face over
  // the ball, backspin opens it, sidespin turns it.
  setBatTiltFromSpin(isLeft: boolean): void {
    const tilt = constrain(this.spin * this.TILT_PER_SPIN, -this.MAX_BAT_TILT, this.MAX_BAT_TILT);
    const turn = constrain(this.spinZ * this.TILT_PER_SPIN, -this.MAX_BAT_TILT, this.MAX_BAT_TILT);
    if (isLeft) {
      this.leftTiltTarget = tilt;
      this.leftTurnTarget = turn;
    } else {
      this.rightTiltTarget = tilt;
      this.rightTurnTarget = turn;
    }
  }

  relaxBatTilt(): void {
    this.leftTiltTarget *= this.TILT_RELAX_PER_TICK;
    this.rightTiltTarget *= this.TILT_RELAX_PER_TICK;
    this.leftTurnTarget *= this.TILT_RELAX_PER_TICK;
    this.rightTurnTarget *= this.TILT_RELAX_PER_TICK;
  }

  // Ball above the table's footprint (X and Z), whatever its height.
  ballOverTable(): boolean {
    const halfW = app.sceneBuffer.width * 0.44; // table X half-extent (tw = w*0.88)
    const halfD = this.TABLE_DEPTH / 2.0; // table Z half-extent
    return abs(this.ballX - app.sceneBuffer.width / 2.0) < halfW && abs(this.ballZ) < halfD;
  }

  checkPaddleCollision(isLeft: boolean, paddleX: number, paddleY: number): void {
    const pz = isLeft ? this.leftPaddleZ : this.rightPaddleZ;
    if (abs(this.ballZ - pz) > this.PADDLE_Z / 2.0 + this.BALL_RADIUS) return;
    const prevRally = this.rallyCount;
    super.checkPaddleCollision(isLeft, paddleX, paddleY);
    // Only impart side-spin if the hit actually landed (rallyCount advanced).
    if (this.rallyCount > prevRally) {
      const paddleVZ = isLeft ? this.leftPaddleVZ : this.rightPaddleVZ;
      // Slicing across the ball in Z (paddle moving in Z) + where the ball met
      // the paddle in Z both contribute side-spin. Magnus then curves the path.
      const hitZ = constrain((this.ballZ - pz) / (this.PADDLE_Z / 2.0), -1, 1);
      this.spinZ = constrain(paddleVZ * 0.035 + hitZ * 0.06 + this.gameRandomWithLowestHighest(-0.02, 0.02), -0.4, 0.4);
      this.setBatTiltFromSpin(isLeft);
    }
  }

  // ── player control helpers ────────────────────────────────────────────────

  // Override AI target-setting so the human side uses playerTargetY instead.
  updatePaddleTargets(): void {
    super.updatePaddleTargets();
    if (this.playerSide === 0) return;
    const yMin = this.PADDLE_H / 2;
    const yMax = this.tableY - this.PADDLE_H / 2 - 4;
    this.playerTargetY = constrain(this.playerTargetY, yMin, yMax);
    // The human side must stay snappy - override any slow evolved aiSpeed style
    // (paddleSpeedL/R) with a responsive tracking lerp just for that paddle.
    const HUMAN_SPEED = 0.5;
    if (this.playerSide === 1) {
      this.leftTargetY = this.playerTargetY;
      this.leftTargetX = this.leftHomeX;
      this.paddleSpeedL = HUMAN_SPEED;
    } else {
      this.rightTargetY = this.playerTargetY;
      this.rightTargetX = this.rightHomeX;
      this.paddleSpeedR = HUMAN_SPEED;
    }
  }

  // Poll held keyboard keys each frame for smooth paddle movement.
  applyPlayerKeyboard(): void {
    if (this.playerSide === 0 || !app.keyPressed) return;
    const ySpeed = 6.0;
    const zSpeed = 5.0;
    if (app.key === 'i' || app.key === 'I') this.playerTargetY -= ySpeed;
    if (app.key === 'k' || app.key === 'K') this.playerTargetY += ySpeed;
    if (app.key === 'j' || app.key === 'J') this.playerTargetZ -= zSpeed;
    if (app.key === 'm' || app.key === 'M') this.playerTargetZ += zSpeed;
  }

  // Reset out-of-bounds state on each serve
  serve(): void {
    this.outOfBounds = false;
    this.outBounceCount = 0;
    super.serve();
    // Clear the 3D trail too (parent only clears the 2D `trail`). Without this,
    // the trail still holds the previous rally's coast positions and draws an
    // ugly streak from there to the new serve spot when the ball teleports.
    // Null-guard: the parent constructor calls serve() (virtual) before this
    // subclass's field initializers run, so trail3D can still be null here.
    if (this.trail3D != null) this.trail3D.length = 0;

    // ITTF: toss must originate behind the server's end line. Vary the
    // standing depth more aggressively so the server isn't always at the
    // same distance - combined with the style switch below this kills the
    // monotonous "vertical bounce every time" feel.
    const backOffset = this.gameRandomWithLowestHighest(40, 220);
    const paddleX = this.leftServes ? this.leftHomeX - backOffset : this.rightHomeX + backOffset;

    this.ballX = paddleX;
    if (this.leftServes) {
      this.leftPaddleX = paddleX;
      this.leftTargetX = paddleX;
    } else {
      this.rightPaddleX = paddleX;
      this.rightTargetX = paddleX;
    }

    // Spread the toss across the table's back edge in Z (server can stand
    // anywhere across their end line).
    const zMax = (this.TABLE_DEPTH ?? 0) / 2.0 - this.BALL_RADIUS * 2;
    this.ballZ = this.gameRandomWithLowestHighest(-zMax * 0.9, zMax * 0.9);
    this.ballVZ = 0;

    // ── Serve toss ───────────────────────────────────────────────────────
    // ITTF legal serve: the ball must be tossed clearly upward (≥16cm) before
    // being struck. Always give the toss a solid upward velocity so the rise is
    // unmistakable; the parent auto-hits when it falls back to paddle height,
    // and reshapeServeLaunch() then sets the actual (flat, controlled) launch.
    // ballVY ≈ -8 rises ~115px under g=0.28 - an obvious, legal toss every time.
    // The bat starts where the parent's AI holds it during the serve (rest
    // height), lined up with the ball's depth; the ball rests just in front of
    // the face, at face height, then is tossed up 16-24 cm.
    const netX = app.sceneBuffer.width / 2.0;
    const toNetSign = netX > paddleX ? 1 : -1;
    const restY = this.tableY - 120;
    if (this.leftServes) {
      this.leftPaddleY = restY;
      this.leftTargetY = restY;
      this.leftPaddleZ = this.ballZ;
      this.leftLungeX = 0;
    } else {
      this.rightPaddleY = restY;
      this.rightTargetY = restY;
      this.rightPaddleZ = this.ballZ;
      this.rightLungeX = 0;
    }
    this.ballX = paddleX + toNetSign * (PADDLE_D / 2 + this.BALL_RADIUS + SERVE_BALL_GAP);
    this.ballY = restY - BAT_FACE_RAISE;
    const pixelsPerCm = (app.sceneBuffer.width * 0.88) / TABLE_LENGTH_CM; // table drawn 0.88 of the width
    const tossPx = this.gameRandomWithLowestHighest(TOSS_MIN_CM, TOSS_MAX_CM) * pixelsPerCm;
    this.ballVY = -sqrt(2 * this.gravity * tossPx); // rises exactly tossPx
    this.ballVX = 0; // straight up; the strike sets the launch
  }

  // During the toss the server's bat draws back, face slightly open.
  drawBackForServe(): void {
    if (this.leftServes) {
      this.leftLungeX = lerp(this.leftLungeX, -this.SERVE_BACKSWING, this.BACKSWING_EASE);
      this.leftTiltTarget = -this.SERVE_OPEN_TILT;
    } else {
      this.rightLungeX = lerp(this.rightLungeX, -this.SERVE_BACKSWING, this.BACKSWING_EASE);
      this.rightTiltTarget = -this.SERVE_OPEN_TILT;
    }
  }

  // The serve is struck: the bat swings through the ball's spot, face set by
  // the serve's spin.
  strikeServe(): void {
    if (this.leftServes) this.leftLungeX = this.SERVE_FOLLOW_THROUGH;
    else this.rightLungeX = this.SERVE_FOLLOW_THROUGH;
    this.setBatTiltFromSpin(this.leftServes);
  }

  // Reshape the serve the moment the parent's auto-hit launches it.
  //
  // The serve's POST-bounce arc is set by the parent's onTableBounce(), which
  // pops ballVY upward (clamped -5..-22) to clear the net. The steepness of
  // that pop is atan(popVY / ballVX) - so a low horizontal speed makes the
  // serve shoot up vertically (the "too wild/vertical" complaint). The fix is a
  // brisk, FLAT horizontal drive: high ballVX + small downward ballVY. That
  // both (a) carries the first bounce well toward the net and (b) keeps the
  // post-bounce angle shallow, like a real ITTF drive serve.
  reshapeServeLaunch(): void {
    const netX = app.sceneBuffer.width / 2.0;
    const dir = netX > this.ballX ? 1 : -1; // toward the net
    // Moderate flat drive - just enough to land the first bounce around the
    // middle of the server's half (good distance-to-net headroom). The actual
    // net-clearing arc is computed in onTableBounce() below.
    this.ballVX = dir * 10.0;
    this.ballVY = 2.0;
    this.ballVZ = this.gameRandomWithLowestHighest(-0.5, 0.5); // faint lateral spread
  }

  // Override the serve's first-bounce handling so the serve RELIABLY clears the
  // net and lands on the receiver's half. The parent's version pops ballVY just
  // barely over the net (critVY-4), and that margin shrinks toward zero as the
  // bounce nears the net - so fast/flat serves clip the net and fault, which is
  // why the AI was losing so many serve points. Here we aim a proper arc: peak
  // exactly at the net, NET_H + margin above the table, landing mirrored onto
  // the receiver's side. Rally bounces (serveBounced==true) defer to the parent.
  onTableBounce(): void {
    if (!this.serveBounced) {
      const netX = app.sceneBuffer.width / 2.0;
      const side = this.ballX < netX ? -1 : 1;
      const serverSide = this.leftServes ? -1 : 1;
      if (side !== serverSide) {
        super.onTableBounce();
        return;
      } // wrong half = fault

      const dir = netX > this.ballX ? 1 : -1;
      const hApex = this.NET_H + 70; // clear the net by ~70px
      const vy = -sqrt(2 * this.gravity * hApex); // upward launch to reach apex
      const tApex = -vy / this.gravity; // frames to apex
      const distToNet = abs(netX - this.ballX);
      const vx = constrain(distToNet / max(tApex, 1), 6, 18);
      this.ballVY = vy;
      this.ballVX = dir * vx; // apex lands ~over the net
      this.serveBounced = true;
      return;
    }
    super.onTableBounce();
  }

  cyclePlayer(): void {
    this.playerSide = (this.playerSide + 1) % 3;
    // Snap player target to current AI paddle position so there's no jump
    if (this.playerSide === 1) {
      this.playerTargetY = this.leftPaddleY;
      this.playerTargetZ = this.leftPaddleZ;
    }
    if (this.playerSide === 2) {
      this.playerTargetY = this.rightPaddleY;
      this.playerTargetZ = this.rightPaddleZ;
    }
  }

  // ── environment floor ─────────────────────────────────────────────────────

  drawEnvironmentFloor(pg: PGraphics): void {
    const cx = pg.width / 2.0;
    const yBot = this.tableY + this.ENV_BOT_OFFSET;

    pg.pushStyle();
    pg.noStroke();

    pg.fill(12, 28, 12);
    pg.pushMatrix();
    pg.translate(cx, yBot + 3, 0);
    pg.box(this.ENV_HW * 2, 6, this.ENV_HD * 2);
    pg.popMatrix();

    pg.noLights();
    pg.stroke(0, 90, 0, 90);
    pg.strokeWeight(1);
    const step = 140;
    for (let gx = cx - this.ENV_HW; gx <= cx + this.ENV_HW + 1; gx += step) {
      pg.line(gx, yBot, -this.ENV_HD, gx, yBot, this.ENV_HD);
    }
    for (let gz = -this.ENV_HD; gz <= this.ENV_HD + 1; gz += step) {
      pg.line(cx - this.ENV_HW, yBot, gz, cx + this.ENV_HW, yBot, gz);
    }
    pg.noStroke();
    pg.lights();

    pg.popStyle();
  }

  // ── environment walls (expanded + animated) ───────────────────────────────

  drawEnvironmentWalls(pg: PGraphics, bass: number, mid: number): void {
    const cx = pg.width / 2.0;
    const yTop = this.ENV_TOP;
    const yBot = this.tableY + this.ENV_BOT_OFFSET;
    const roomH = yBot - yTop;
    const xL = cx - this.ENV_HW;
    const xR = cx + this.ENV_HW;
    const zN = this.ENV_HD;
    const zF = -this.ENV_HD;

    pg.pushStyle();
    pg.noStroke();
    pg.noLights();
    pg.hint(DISABLE_DEPTH_MASK);

    // ── Base semi-transparent walls ───────────────────────────────────────────
    pg.blendMode(ADD);
    pg.fill(30, 60, 100, 14);

    pg.beginShape(QUADS);
    pg.vertex(xL, yTop, zN);
    pg.vertex(xR, yTop, zN);
    pg.vertex(xR, yBot, zN);
    pg.vertex(xL, yBot, zN);
    pg.endShape();

    pg.beginShape(QUADS);
    pg.vertex(xL, yTop, zF);
    pg.vertex(xR, yTop, zF);
    pg.vertex(xR, yBot, zF);
    pg.vertex(xL, yBot, zF);
    pg.endShape();

    pg.beginShape(QUADS);
    pg.vertex(xL, yTop, zF);
    pg.vertex(xL, yTop, zN);
    pg.vertex(xL, yBot, zN);
    pg.vertex(xL, yBot, zF);
    pg.endShape();

    pg.beginShape(QUADS);
    pg.vertex(xR, yTop, zF);
    pg.vertex(xR, yTop, zN);
    pg.vertex(xR, yBot, zN);
    pg.vertex(xR, yBot, zF);
    pg.endShape();

    pg.fill(15, 35, 60, 9);
    pg.beginShape(QUADS);
    pg.vertex(xL, yTop, zF);
    pg.vertex(xR, yTop, zF);
    pg.vertex(xR, yTop, zN);
    pg.vertex(xL, yTop, zN);
    pg.endShape();

    // ── Animated scan ring (moves down the walls over time) ──────────────────
    // Position oscillates based on sceneTime
    const scanFrac = (this.sceneTime * 0.18) % 1.0;
    const scanY = yTop + roomH * scanFrac;
    const scanBand = 18 + this.bassSmooth * 45;
    const scanAlpha = 22 + this.bassSmooth * 60;

    pg.colorMode(HSB, 360, 255, 255, 255);
    // Slow hue drift - 8°/sec feels smooth without flickering
    const scanHue = (this.sceneTime * 8) % 360;
    pg.fill(int(scanHue), 200, 255, int(scanAlpha));

    // Near + far wall horizontal band
    pg.beginShape(QUADS);
    pg.vertex(xL, scanY - scanBand, zN);
    pg.vertex(xR, scanY - scanBand, zN);
    pg.vertex(xR, scanY + scanBand, zN);
    pg.vertex(xL, scanY + scanBand, zN);
    pg.endShape();
    pg.beginShape(QUADS);
    pg.vertex(xL, scanY - scanBand, zF);
    pg.vertex(xR, scanY - scanBand, zF);
    pg.vertex(xR, scanY + scanBand, zF);
    pg.vertex(xL, scanY + scanBand, zF);
    pg.endShape();
    // Side walls
    pg.beginShape(QUADS);
    pg.vertex(xL, scanY - scanBand, zF);
    pg.vertex(xL, scanY - scanBand, zN);
    pg.vertex(xL, scanY + scanBand, zN);
    pg.vertex(xL, scanY + scanBand, zF);
    pg.endShape();
    pg.beginShape(QUADS);
    pg.vertex(xR, scanY - scanBand, zF);
    pg.vertex(xR, scanY - scanBand, zN);
    pg.vertex(xR, scanY + scanBand, zN);
    pg.vertex(xR, scanY + scanBand, zF);
    pg.endShape();

    // ── Vertical neon bars on walls (pulse with bass) ──────────────────────
    // Evenly spaced bars on near/far walls; colour shifts with time
    const barStep = (this.ENV_HW * 2) / 7.0;
    for (let bi = 0; bi <= 7; bi++) {
      const bx = xL + bi * barStep;
      const bHue = (scanHue + bi * 50) % 360;
      const bAlpha = 22 + this.bassSmooth * 70;
      const bWidth = 4 + this.bassSmooth * 18;

      pg.fill(int(bHue), 220, 255, int(bAlpha));
      // Near wall bar
      pg.beginShape(QUADS);
      pg.vertex(bx - bWidth, yTop, zN);
      pg.vertex(bx + bWidth, yTop, zN);
      pg.vertex(bx + bWidth, yBot, zN);
      pg.vertex(bx - bWidth, yBot, zN);
      pg.endShape();
      // Far wall bar
      pg.beginShape(QUADS);
      pg.vertex(bx - bWidth, yTop, zF);
      pg.vertex(bx + bWidth, yTop, zF);
      pg.vertex(bx + bWidth, yBot, zF);
      pg.vertex(bx - bWidth, yBot, zF);
      pg.endShape();
    }

    // Horizontal bars on side walls
    const hBarStep = (this.ENV_HD * 2) / 5.0;
    for (let bi = 0; bi <= 5; bi++) {
      const bz = zF + bi * hBarStep;
      const bHue = (scanHue + bi * 65 + 120) % 360;
      const bAlpha = 18 + this.bassSmooth * 55;
      const bWidth = 4 + this.bassSmooth * 14;

      pg.fill(int(bHue), 210, 255, int(bAlpha));
      pg.beginShape(QUADS);
      pg.vertex(xL, yTop, bz - bWidth);
      pg.vertex(xL, yTop, bz + bWidth);
      pg.vertex(xL, yBot, bz + bWidth);
      pg.vertex(xL, yBot, bz - bWidth);
      pg.endShape();
      pg.beginShape(QUADS);
      pg.vertex(xR, yTop, bz - bWidth);
      pg.vertex(xR, yTop, bz + bWidth);
      pg.vertex(xR, yBot, bz + bWidth);
      pg.vertex(xR, yBot, bz - bWidth);
      pg.endShape();
    }

    pg.colorMode(RGB, 255);

    // ── Structural edge lines ─────────────────────────────────────────────────
    pg.stroke(60, 120, 200, 45);
    pg.strokeWeight(1.5);
    pg.line(xL, yTop, zN, xL, yBot, zN);
    pg.line(xR, yTop, zN, xR, yBot, zN);
    pg.line(xL, yTop, zF, xL, yBot, zF);
    pg.line(xR, yTop, zF, xR, yBot, zF);
    pg.line(xL, yTop, zN, xR, yTop, zN);
    pg.line(xL, yTop, zF, xR, yTop, zF);
    pg.line(xL, yTop, zF, xL, yTop, zN);
    pg.line(xR, yTop, zF, xR, yTop, zN);
    pg.line(xL, yBot, zN, xR, yBot, zN);
    pg.line(xL, yBot, zF, xR, yBot, zF);
    pg.line(xL, yBot, zF, xL, yBot, zN);
    pg.line(xR, yBot, zF, xR, yBot, zN);

    pg.hint(ENABLE_DEPTH_MASK);
    pg.noStroke();
    pg.blendMode(BLEND);
    pg.lights();
    pg.popStyle();
  }

  // ── 3D table ──────────────────────────────────────────────────────────────

  drawTable(pg: PGraphics): void {
    const th = 18;
    const halfD = this.TABLE_DEPTH / 2.0;
    const tw = pg.width * 0.88;
    const tx = pg.width / 2.0;

    pg.pushStyle();
    pg.noStroke();

    pg.fill(0, 110, 0);
    pg.pushMatrix();
    pg.translate(tx, this.tableY + th / 2.0, 0);
    pg.box(tw, th, this.TABLE_DEPTH);
    pg.popMatrix();

    pg.fill(0, 75, 0);
    pg.pushMatrix();
    pg.translate(tx - tw / 2.0, this.tableY + th / 2.0, 0);
    pg.box(12, th + 4, this.TABLE_DEPTH + 4);
    pg.popMatrix();
    pg.pushMatrix();
    pg.translate(tx + tw / 2.0, this.tableY + th / 2.0, 0);
    pg.box(12, th + 4, this.TABLE_DEPTH + 4);
    pg.popMatrix();

    pg.noLights();
    pg.fill(255, 255, 255, 220);
    pg.pushMatrix();
    pg.translate(tx - tw / 2.0, this.tableY - 1, 0);
    pg.box(3, 3, this.TABLE_DEPTH);
    pg.popMatrix();
    pg.pushMatrix();
    pg.translate(tx + tw / 2.0, this.tableY - 1, 0);
    pg.box(3, 3, this.TABLE_DEPTH);
    pg.popMatrix();
    pg.pushMatrix();
    pg.translate(tx, this.tableY - 1, -halfD);
    pg.box(tw, 3, 3);
    pg.popMatrix();
    pg.pushMatrix();
    pg.translate(tx, this.tableY - 1, halfD);
    pg.box(tw, 3, 3);
    pg.popMatrix();

    // Center line (divides the table lengthwise)
    pg.pushMatrix();
    pg.translate(tx, this.tableY - 1, 0);
    pg.box(tw, 3, 3);
    pg.popMatrix();

    if (this.projectedSceneIdx !== -1) {
      pg.pushStyle();
      pg.noStroke();
      pg.noLights();
      const yTop = this.tableY - 1.0; // Place it 1px ABOVE the table (Y grows downwards)
      pg.pushMatrix();
      pg.translate(tx, yTop, 0);
      pg.rotateX(HALF_PI); // Lay flat on the table
      pg.imageMode(CENTER);
      pg.noTint(); // Don't let previous fill colors tint the texture
      pg.image(this.tableTexture, 0, 0, tw, this.TABLE_DEPTH);
      pg.popMatrix();
      pg.popStyle();
      pg.lights();
    } else {
      pg.fill(255, 255, 255, 255);
      pg.pushMatrix();
      pg.translate(tx, this.tableY - 2, 0);
      pg.box(4, 4, this.TABLE_DEPTH);
      pg.popMatrix();
      pg.lights();
    }

    pg.fill(230, 230, 230, 220);
    pg.pushMatrix();
    pg.translate(tx, this.tableY - this.NET_H / 2.0, 0);
    pg.box(6, this.NET_H, this.TABLE_DEPTH + 16);
    pg.popMatrix();
    pg.fill(160, 160, 160);
    pg.pushMatrix();
    pg.translate(tx, this.tableY - this.NET_H / 2.0, -(halfD + 8));
    pg.box(14, this.NET_H + 8, 14);
    pg.popMatrix();
    pg.pushMatrix();
    pg.translate(tx, this.tableY - this.NET_H / 2.0, halfD + 8);
    pg.box(14, this.NET_H + 8, 14);
    pg.popMatrix();

    pg.popStyle();
  }

  // ── 3D paddles ────────────────────────────────────────────────────────────

  drawPaddles(pg: PGraphics): void {
    const lx = this.leftPaddleX + this.leftLungeX;
    const rx = this.rightPaddleX - this.rightLungeX;
    const breathe = this.bassSmooth * 18;
    const lh = this.PADDLE_H + breathe;
    const rh = this.PADDLE_H + breathe;
    const faceR = this.PADDLE_Z * 0.46 + breathe * 0.25;
    const lpz = this.leftPaddleZ;
    const rpz = this.rightPaddleZ;

    pg.pushStyle();
    pg.noStroke();

    if (this.beatGlow > 0.05) {
      const leftActive = this.ballVX < 0;
      const ax = leftActive ? lx : rx;
      const ay = leftActive ? this.leftPaddleY : this.rightPaddleY;
      const az = leftActive ? lpz : rpz;
      const ah = leftActive ? lh : rh;
      pg.colorMode(HSB, 360, 255, 255, 255);
      const hue = this.powerReady ? 45 : 200;
      pg.noLights();
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      for (let ring = 3; ring >= 1; ring--) {
        const sp = ring * 14 * this.beatGlow;
        pg.fill(int(hue), 220, 255, int((this.beatGlow * 55) / ring));
        pg.pushMatrix();
        pg.translate(ax, ay, az);
        pg.scale((PADDLE_D * 0.5) / faceR, 1.0, 1.0);
        pg.sphere(faceR + sp);
        pg.popMatrix();
      }
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);
      pg.colorMode(RGB, 255);
      pg.lights();
    }

    if (this.powerFlash > 0.05) {
      pg.noLights();
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.fill(255, 200, 50, int(this.powerFlash * 70));
      const burstR = this.powerFlash * 80;
      pg.pushMatrix();
      pg.translate(lx, this.leftPaddleY, lpz);
      pg.sphere(burstR);
      pg.popMatrix();
      pg.pushMatrix();
      pg.translate(rx, this.rightPaddleY, rpz);
      pg.sphere(burstR);
      pg.popMatrix();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);
      pg.lights();
    }

    if (this.impactFlash > 0.05) {
      pg.noLights();
      pg.hint(DISABLE_DEPTH_MASK);
      pg.fill(255, 255, 255, int(this.impactFlash * 90));
      pg.pushMatrix();
      pg.translate(lx, this.leftPaddleY, lpz);
      pg.scale((PADDLE_D * 0.5) / faceR, 1.0, 1.0);
      pg.sphere(faceR + 14);
      pg.popMatrix();
      pg.pushMatrix();
      pg.translate(rx, this.rightPaddleY, rpz);
      pg.scale((PADDLE_D * 0.5) / faceR, 1.0, 1.0);
      pg.sphere(faceR + 14);
      pg.popMatrix();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.lights();
    }

    const follow = ease(this.TILT_FOLLOW);
    this.leftTiltShown = lerp(this.leftTiltShown, this.leftTiltTarget, follow);
    this.rightTiltShown = lerp(this.rightTiltShown, this.rightTiltTarget, follow);
    this.leftTurnShown = lerp(this.leftTurnShown, this.leftTurnTarget, follow);
    this.rightTurnShown = lerp(this.rightTurnShown, this.rightTurnTarget, follow);

    // The left bat faces +X, the right bat -X, so the same "closed" tilt is a
    // rotation the other way round for the right bat.
    pg.fill(200, 35, 35);
    this.drawRacket(pg, lx, this.leftPaddleY, lpz, this.leftTiltShown, this.leftTurnShown);

    pg.fill(35, 35, 200);
    this.drawRacket(pg, rx, this.rightPaddleY, rpz, -this.rightTiltShown, -this.rightTurnShown);

    pg.popStyle();
  }

  // The bat turns about its face centre: tilt about Z (closes/opens the face),
  // turn about Y (sidespin). Drawn with the same fixed face radius the
  // collision uses, so the ball never looks like it enters the bat.
  drawRacket(pg: PGraphics, px: number, py: number, pz: number, tilt: number, turn: number): void {
    const faceR = this.BAT_FACE_RADIUS;
    const handleH = this.PADDLE_H * 0.5;
    const handleW = this.PADDLE_Z * 0.21;
    const handleDrop = faceR + handleH * 0.52 + 3; // handle centre below the face centre

    pg.pushMatrix();
    pg.translate(px, py - BAT_FACE_RAISE, pz);
    pg.rotateY(turn);
    pg.rotateZ(tilt);

    pg.pushMatrix();
    pg.scale((PADDLE_D * 0.5) / faceR, 1.0, 1.0);
    pg.sphere(faceR);
    pg.popMatrix();

    pg.fill(135, 78, 28);
    pg.translate(0, handleDrop, 0);
    pg.box(PADDLE_D, handleH, handleW);
    pg.popMatrix();
  }

  // ── 3D ball ───────────────────────────────────────────────────────────────

  drawBall(pg: PGraphics): void {
    pg.pushStyle();

    // ── Shadow on table surface - shows exact X/Z position ───────────────────
    // Scales down as ball rises; disappears above roughly 3× ball radius off table.
    const ballAbove = this.tableY - this.ballY; // >0 means ball is above table (Y goes down)
    if (ballAbove > 0 && ballAbove < 500) {
      const shadowFade = max(0, 1.0 - ballAbove / 400.0);
      const shadowR = this.BALL_RADIUS * (0.4 + shadowFade * 0.6);
      pg.noLights();
      pg.blendMode(BLEND);
      pg.noStroke();
      pg.hint(DISABLE_DEPTH_MASK);
      pg.fill(0, 0, 0, int(shadowFade * 110));
      pg.pushMatrix();
      pg.translate(this.ballX, this.tableY - 1, this.ballZ);
      pg.rotateX(HALF_PI);
      pg.ellipse(0, 0, shadowR * 2, shadowR * 2);
      pg.popMatrix();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.lights();
    }

    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noStroke();

    const gf = max(this.impactFlash, this.powerFlash);
    if (gf > 0.05) {
      pg.noLights();
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.fill(int(this.ballHue), 200, 255, int(gf * 75));
      pg.pushMatrix();
      pg.translate(this.ballX, this.ballY, this.ballZ);
      pg.sphere(this.BALL_RADIUS * 4.5 * gf);
      pg.popMatrix();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);
      pg.lights();
    }

    pg.fill(int(this.ballHue), 160, 255);
    pg.pushMatrix();
    pg.translate(this.ballX, this.ballY, this.ballZ);
    pg.sphere(this.BALL_RADIUS);
    this.drawSpinSeam(pg);
    pg.popMatrix();

    pg.colorMode(RGB, 255);
    pg.popStyle();
  }

  // ── 3D trail ──────────────────────────────────────────────────────────────

  // A seam ring around the ball that turns about the spin axis, so the spin
  // is visible: topspin/backspin turn it about the table's depth axis (Z),
  // sidespin about the vertical (Y). Called inside drawBall's translate.
  drawSpinSeam(pg: PGraphics): void {
    this.ballSpin.turnSeam(this.spin, this.spinZ, frameClock.frameSeconds);
    const travel = this.ballVX >= 0 ? 1 : -1;
    let axisY = this.spinZ;
    let axisZ = this.spin * travel;
    const axisLength = sqrt(axisY * axisY + axisZ * axisZ);
    if (axisLength < 0.02) return; // flat ball: no seam
    axisY /= axisLength;
    axisZ /= axisLength;
    // The ring passes through both ends of the axis, tilted about the axis by
    // the seam angle, so it visibly sweeps round. Two directions perpendicular
    // to the axis: X = (1,0,0) and axis x X = (0, axisZ, -axisY).
    const across = cos(this.ballSpin.seamAngle);
    const around = sin(this.ballSpin.seamAngle);
    const r = this.BALL_RADIUS * this.SEAM_RADIUS_SCALE;
    pg.noLights();
    pg.noFill();
    pg.stroke(int(this.ballHue), 255, 120);
    pg.strokeWeight(2);
    pg.beginShape();
    for (let i = 0; i <= this.SEAM_POINTS; i++) {
      const t = (TWO_PI * i) / this.SEAM_POINTS;
      const alongAxis = cos(t);
      const offAxis = sin(t);
      pg.vertex(
        r * offAxis * across,
        r * (alongAxis * axisY + offAxis * around * axisZ),
        r * (alongAxis * axisZ - offAxis * around * axisY),
      );
    }
    pg.endShape();
    pg.noStroke();
    pg.lights();
  }

  drawTrail(pg: PGraphics): void {
    if (this.trail3D.length < 2) return;
    pg.pushStyle();
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    pg.noLights();
    for (let i = 1; i < this.trail3D.length; i++) {
      const a = map(i, 0, this.trail3D.length, 0, 130);
      const w = map(i, 0, this.trail3D.length, 0.5, this.BALL_RADIUS * 0.65);
      pg.stroke(int(this.ballHue), 180, 255, int(a));
      pg.strokeWeight(w);
      const p = this.trail3D[i - 1];
      const c = this.trail3D[i];
      pg.line(p.x, p.y, p.z, c.x, c.y, c.z);
    }
    pg.lights();
    pg.colorMode(RGB, 255);
    pg.popStyle();
  }

  // ── camera control ────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const lxN = map(c.lx, 0, app.width, -1, 1);
    const lyN = map(c.ly, 0, app.height, -1, 1);

    if (this.playerSide > 0) {
      // Left stick → move player paddle
      const yMin = this.PADDLE_H / 2;
      const yMax = this.tableY - this.PADDLE_H / 2 - 4;
      const zLim = this.TABLE_DEPTH / 2.0 - this.PADDLE_Z / 2.0;
      if (abs(lyN) > 0.1) this.playerTargetY = constrain(this.playerTargetY + lyN * 8, yMin, yMax);
      if (abs(lxN) > 0.1) this.playerTargetZ = constrain(this.playerTargetZ + lxN * 7, -zLim, zLim);
    } else {
      // Left stick Y → camera zoom (only in AI mode)
      if (abs(lyN) > 0.15) this.camRadius = constrain(this.camRadius + lyN * 12, 350, 2200);
    }

    // Right stick → always orbits camera
    const rxN = map(c.rx, 0, app.width, -1, 1);
    const ryN = map(c.ry, 0, app.height, -1, 1);
    if (abs(rxN) > 0.15) this.camAzim += rxN * 0.03;
    if (abs(ryN) > 0.15) this.camElev = constrain(this.camElev + ryN * 0.02, 0.08, PI / 2 - 0.05);

    if (c.xJustPressed) this.adjustSpeed(-0.1);
    if (c.yJustPressed) this.adjustSpeed(0.1);
    if (c.bJustPressed) this.cyclePlayer();

    // D-pad L/R → cycle shader style
    if (c.dpadLeftJustPressed) this.cycleShader(-1);
    if (c.dpadRightJustPressed) this.cycleShader(1);
    if (c.dpadUpJustPressed) this.cycleProjectedScene();
    if (c.dpadDownJustPressed) this.disableProjectedScene();
  }

  cycleProjectedScene(): void {
    if (this.projectedSceneIdx !== -1) {
      app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]].onExit();
    }
    this.projectedSceneIdx++;
    if (this.projectedSceneIdx >= this.PROJECTABLE_SCENES.length) {
      this.projectedSceneIdx = -1;
    } else {
      app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]].onEnter();
    }
  }

  disableProjectedScene(): void {
    if (this.projectedSceneIdx !== -1) {
      app.scenes[this.PROJECTABLE_SCENES[this.projectedSceneIdx]].onExit();
      this.projectedSceneIdx = -1;
    }
  }

  // a/d → orbit  |  w/e → tilt  |  z/x → zoom
  // f → cycle FX shader  |  v → cycle player control
  // i/k → paddle up/down (player mode)  |  j/m → paddle Z depth (player mode)
  // u → cycle projected scene  |  o → disable projection
  handleKey(k: string): void {
    if (k === 'a' || k === 'A') this.camAzim -= 0.12;
    else if (k === 'd' || k === 'D') this.camAzim += 0.12;
    else if (k === 'w' || k === 'W') this.camElev = constrain(this.camElev + 0.1, 0.08, PI / 2 - 0.05);
    else if (k === 'e' || k === 'E') this.camElev = constrain(this.camElev - 0.1, 0.08, PI / 2 - 0.05);
    else if (k === 'z' || k === 'Z') this.camRadius = constrain(this.camRadius - 80, 350, 2200);
    else if (k === 'x' || k === 'X') this.camRadius = constrain(this.camRadius + 80, 350, 2200);
    else if (k === 'f' || k === 'F') this.cycleShader(1);
    else if (k === 'v' || k === 'V') this.cyclePlayer();
    else if (k === 'u' || k === 'U') this.cycleProjectedScene();
    else if (k === 'o' || k === 'O') this.disableProjectedScene();
    else super.handleKey(k);
  }

  resetMatchState(): void {
    super.resetMatchState();
    this.outOfBounds = false;
    this.outBounceCount = 0;
    this.ballZ = 0;
    this.ballVZ = 0;
    this.trail3D.length = 0;
  }

  cycleShader(dir: number): void {
    this.shaderStyle = (this.shaderStyle + dir + this.STYLE_NAMES.length) % this.STYLE_NAMES.length;
  }

  // ── HUD (override to add shader style line) ───────────────────────────────

  drawHUD(pg: PGraphics): void {
    const sp = this.ballSpin.describe(this.spin, this.spinZ);
    const playerLabels: string[] = ['AI vs AI', 'YOU (left/red)', 'YOU (right/blue)'];
    app.sceneHUD(pg, 'Table Tennis 3D', [
      'Spin: ' + sp + ' (' + nf(this.spin, 1, 2) + ')',
      'Gravity: ' + nf(this.gravity, 1, 2) + '  (+/-)   Magnus: ' + nf(this.magnusStrength, 1, 3) + '  ([/])',
      'Speed: ' + nf(this.speedMult, 1, 1) + 'x  (,/.)   Cam: WASD/EZ or R-stick',
      'FX: ' + this.STYLE_NAMES[this.shaderStyle] + '  (F / D-pad)',
      'Player: ' + playerLabels[this.playerSide] + '  (V / B btn)',
    ]);
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }

  // Gameplay steps on logic ticks (stepGame), visuals and camera shake by
  // elapsed time.
  rendersEveryFrame(): boolean {
    return true;
  }
}
