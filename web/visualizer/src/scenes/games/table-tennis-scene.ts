import { userFiles } from '../../core/user-files';
import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { frameClock } from '../../core/frame-clock';
import { IScene } from '../../core/i-scene';
import {
  CENTER,
  HSB,
  PGraphics,
  PVector,
  RGB,
  abs,
  constrain,
  int,
  loadStrings,
  map,
  max,
  min,
  nf,
  println,
  splitTokens,
} from '../../processing/index';
import { JavaRandom } from '../../processing/java';
import { BallSpin } from './ball-spin';

// Shared game logic for Table Tennis 3D. The original 2D slot is retired.
//
// Two AI paddles rally. First to 11 wins (must lead by 2).
// Serve alternates every 2 points.
//
// Physics: gravity, Magnus (topspin/backspin), air drag.
// Prediction uses step simulation for accurate multi-bounce targeting.
//
// Controls: +/-  gravity    [/]  Magnus strength

export const PADDLE_HEIGHT = 110;
export abstract class TableTennisScene extends IScene {
  // ── ball ──────────────────────────────────────────────────────────────────
  ballX = 0;
  ballY = 0;
  ballVX = 0;
  ballVY = 0;
  spin = 0;
  readonly ballSpin = new BallSpin();
  readonly BEAT_SPIN_NUDGE = -0.028; // backspin added on each beat   // bounce kick + seam, shared by all table tennis games
  readonly BALL_RADIUS = 16;
  readonly MIN_SPEED_X = 6.0;

  // ── paddles ───────────────────────────────────────────────────────────────
  leftPaddleX = 0; // current X (can slide to reach short balls)
  rightPaddleX = 0;
  leftHomeX = 0; // default rest X positions
  rightHomeX = 0;
  leftPaddleY = 0;
  rightPaddleY = 0;
  leftTargetY = 0;
  rightTargetY = 0;
  leftTargetX = 0; // target X for horizontal movement
  rightTargetX = 0;
  leftLungeX = 0;
  rightLungeX = 0;
  leftPaddleVY = 0; // per-frame paddle vertical velocity (for spin)
  rightPaddleVY = 0;
  readonly PADDLE_W = 16;
  readonly PADDLE_H = PADDLE_HEIGHT;
  readonly PADDLE_SPEED = 0.38; // bumped up - paddle waits for bounce so needs faster catch-up
  readonly PADDLE_X_SPEED = 0.28;

  // ── AI miss system ────────────────────────────────────────────────────────
  readonly MISS_CHANCE = 0.07;
  leftMissOffset = 0;
  rightMissOffset = 0;
  lastDirSign = 0;

  // ── table ─────────────────────────────────────────────────────────────────
  tableY = 0;
  NET_H = 55;

  // ── scoring / game state ──────────────────────────────────────────────────
  leftPoints = 0; // points in current game
  rightPoints = 0;
  leftGames = 0; // games won overall
  rightGames = 0;
  totalPoints = 0; // total points played this game (drives serve rotation)
  rallyCount = 0; // hits in the current rally (ramps speed slightly)
  leftServes = true;

  // bounce-based point rule
  lastBounceSide = 0;
  consecutiveBounces = 0;
  lastHitSide = 0; // which side (-1/1) last struck the ball with a paddle
  rallyStarted = false; // true once the serve has landed on the opponent's side

  // serve state machine
  inServeDrop = true; // ball aloft before being struck (legal toss-up)
  serveBounced = false; // ball has completed its server-side bounce

  // Post-point pause - lets the viewer breathe before next serve.
  // Set by awardPoint(); when it hits 0, serve() runs.
  pointPauseFrames = 0;
  readonly POINT_PAUSE_FRAMES = 150; // ~2.5s at 60fps

  // visual flash on point scored
  pointFlash = 0;
  pointWinner = 0;

  // ── score log ─────────────────────────────────────────────────────────────
  readonly scoreLog = { println: (line: string) => userFiles.append('scores.txt', line + '\n') };
  // session-level stats
  statServerWins = 0;
  statReceiverWins = 0;
  statTotalRallies = 0;
  statLongRallies = 0; // rallies with 5+ hits
  statMaxRally = 0;

  // ── physics ───────────────────────────────────────────────────────────────
  gravity = 0.28;
  magnusStrength = 0.045;
  // Magnus runaway guard: the per-frame Magnus accel (spin·|vx|·strength) must
  // stay below gravity, else backspin + high ball speed creates net upward
  // acceleration that never reverses → ball "to the moon". Cap it well under
  // gravity (0.28) and bleed spin off mid-flight (previously spin only decayed
  // on a table bounce, so a long flight kept full spin the whole way up).
  // Tuned via tools/tt_sim: 0.10 cap + 0.98 decay → 0% moon over 200k trials.
  // NOT final - the Sim Lab (scene 53) evolves these and writes tt_genome.cfg;
  // loadGenomeFile() overrides them on onEnter. Defaults = shipped tuned values.
  MAGNUS_TERM_MAX = 0.1;
  SPIN_FLIGHT_DECAY = 0.98;

  // ── Evolved per-paddle "style" (return launch, spin brush, tracking speed) ──
  // Shared ball physics (above) come from the single best genome; these styles
  // are assigned per side from a roster each new game (random) so the two
  // players can have distinct personalities. Defaults match the hand-tuned game.
  paddleLaunchL = 12; // upward-launch cap on a return
  paddleLaunchR = 12;
  paddleBrushL = 0.015; // paddle-brush spin coefficient
  paddleBrushR = 0.015;
  paddleSpeedL = this.PADDLE_SPEED; // Y tracking lerp
  paddleSpeedR = this.PADDLE_SPEED;
  styleRoster: Float32Array[] = null; // each row = { launchVy, brush, aiSpeed }
  speedMult = 1.3; // global speed multiplier - adjustable in-game
  readonly DRAG = 0.999;

  // ── visuals ───────────────────────────────────────────────────────────────
  ballHue = 40;
  impactFlash = 0;
  beatGlow = 0; // 1.0 on beat, decays - drives paddle aura
  bassSmooth = 0; // smoothed bass level - drives paddle height breathing
  powerReady = false; // true while beatGlow is hot enough for a power shot
  readonly BEAT_GLOW_FADE_PER_TICK = 0.93; // charge left after each 60 Hz tick
  readonly POWER_READY_GLOW = 0.4; // charge needed for a power shot
  powerFlash = 0; // extra burst when power shot lands
  trail: PVector[] = [];
  readonly MAX_TRAIL = 45;

  // Game dice: every random choice the game rules make (serves, misses, shot
  // power, spin, player styles) comes from here, not from Processing's shared
  // gameRandom(). Visual effects such as camera shake draw random numbers every
  // frame, 2.4 times as many per second at 144 fps; sharing one source let
  // them change which rally the game played. Repeatable in the speed test.
  readonly TEST_MODE_GAME_SEED = 1234;
  gameDice = new JavaRandom();
  gameRandom(highest: number): number {
    return this.gameRandomWithLowestHighest(0, highest);
  }
  gameRandomWithLowestHighest(lowest: number, highest: number): number {
    return lowest + this.gameDice.nextFloat() * (highest - lowest);
  }

  // ── constructor ───────────────────────────────────────────────────────────

  constructor() {
    super();
    this.openScoreLog();
    this.relayoutForBuffer(app.sceneBuffer.width, app.sceneBuffer.height);
    this.leftPaddleX = this.leftHomeX;
    this.rightPaddleX = this.rightHomeX;
    this.leftTargetX = this.leftHomeX;
    this.rightTargetX = this.rightHomeX;
    const restY = this.tableY - 120;
    this.leftPaddleY = this.rightPaddleY = restY;
    this.leftTargetY = this.rightTargetY = restY;
    this.serve();
  }

  // Re-derive table layout from buffer dimensions. Called from ctor and from
  // drawScene() so resize / render-cap changes propagate. Skips the slide-on-
  // resize for game state - paddles can drift but rally physics stays valid.
  relayoutForBuffer(w: number, h: number): void {
    this.tableY = h * 0.68;
    this.leftHomeX = w * 0.2;
    this.rightHomeX = w * 0.8;
  }

  // ── serve ─────────────────────────────────────────────────────────────────

  serve(): void {
    // Reset paddles to home X before using their positions - they may have
    // retreated during the previous rally, which would place the serve ball
    // at the wrong X and trigger a spurious "ball escaped" point.
    this.leftPaddleX = this.leftHomeX;
    this.rightPaddleX = this.rightHomeX;
    this.leftTargetX = this.leftHomeX;
    this.rightTargetX = this.rightHomeX;

    // Legal serve: ball rests on server's open palm (just above paddle), then is
    // tossed straight up. Falls under gravity; when it descends back to paddle
    // height, the paddle auto-strikes. ITTF requires a visible vertical toss -
    // no drop-serving.
    // Dynamic serve: jitter the server's stance + toss so each rally opens
    // differently (different angle, height, and starting X within server's half).
    const netX = app.sceneBuffer.width / 2.0;
    const sideSign = this.leftServes ? -1 : 1; // -1 = server stands left of net
    // Stance can roam most of the server's half, but stays >=180px from the net
    // so the toss-and-bounce still lands on server's side even with the steepest
    // lean toward the net (ballVX up to ~1.2 over ~80 frames ≈ 100px of drift).
    const minX = sideSign < 0 ? this.leftHomeX - 60 : netX + 180;
    const maxX = sideSign < 0 ? netX - 180 : this.rightHomeX + 60;
    const paddleX = this.gameRandomWithLowestHighest(minX, maxX);
    if (this.leftServes) {
      this.leftPaddleX = paddleX;
      this.leftTargetX = paddleX;
    } else {
      this.rightPaddleX = paddleX;
      this.rightTargetX = paddleX;
    }
    this.ballX = paddleX;
    this.ballY = this.tableY - 140 + this.gameRandomWithLowestHighest(-15, 15); // toss starts a bit higher/lower
    // Toss leans slightly TOWARD the net so the bounce-then-arc actually reaches
    // the opponent's side. -sideSign points net-ward (left server → +X drift).
    this.ballVX = -sideSign * this.gameRandomWithLowestHighest(0.3, 1.2);
    this.ballVY = this.gameRandomWithLowestHighest(-14, -8); // toss height varies → apex 130..280px
    this.spin = this.gameRandomWithLowestHighest(-0.12, 0.12);
    this.trail.length = 0;
    this.impactFlash = 0;
    this.inServeDrop = true;
    this.serveBounced = false;

    this.leftMissOffset = 0;
    this.rightMissOffset = 0;
    this.lastDirSign = this.leftServes ? -1 : 1;
    this.lastBounceSide = 0;
    this.consecutiveBounces = 0;
    this.lastHitSide = 0;
    this.rallyStarted = false;
  }

  // ── game tick ─────────────────────────────────────────────────────────────

  // One step of the game: AI, paddles, ball, collisions, scoring. Runs on
  // the 60 Hz logic tick only, so the physics step and the collisions stay
  // exactly as tuned (a longer step could let the ball pass through a paddle).
  // The scene still draws every frame for smooth glows and flashes.
  stepGame(): void {
    this.updatePaddleTargets();
    this.movePaddles();
    this.updatePhysics();
  }

  // ── beat ──────────────────────────────────────────────────────────────────

  onBeat(bass: number, mid: number): void {
    const lunge = 14 + bass * 1.2;
    if (this.ballVX < 0) this.leftLungeX = lunge;
    else this.rightLungeX = lunge;
    // Each beat adds a touch of backspin. This used to be map(mid, 0, 15, ...),
    // written for the old raw FFT scale; mid is now 0..1, so it always came
    // out near -0.028 anyway. A fixed amount plays the same and, unlike the
    // spectrum, is identical at 60 and 144 Hz (the spectrum's peak tracker
    // updates per frame, so with the spin kick on the bounce the rallies
    // split apart between frame rates).
    this.spin += this.BEAT_SPIN_NUDGE;
    this.spin = constrain(this.spin, -0.25, 0.25);
    this.beatGlow = 1.0;
  }

  // ── paddle AI ─────────────────────────────────────────────────────────────

  updatePaddleTargets(): void {
    const yMin = this.PADDLE_H / 2;
    const yMax = this.tableY - this.PADDLE_H / 2 - 4; // keep paddle above table surface
    const restY = this.tableY - 120;

    // During serve drop, and while the ball is heading to the server's own side
    // for the mandatory first bounce, prediction is unreliable - the actual
    // serve bounce applies a critVY override that the step sim doesn't know about.
    // Both paddles stay at restY until serveBounced=true so the first real
    // prediction uses the corrected velocity.
    if (this.inServeDrop || !this.serveBounced) {
      this.leftTargetY = constrain(restY, yMin, yMax);
      this.rightTargetY = constrain(restY, yMin, yMax);
      return;
    }

    const dirSign = this.ballVX > 0 ? 1 : -1;

    // Make a fresh miss/hit decision whenever ball changes direction
    if (dirSign !== this.lastDirSign) {
      if (dirSign > 0) {
        // Ball heading toward right paddle
        this.rightMissOffset =
          this.gameRandom(1) < this.MISS_CHANCE
            ? this.gameRandomWithLowestHighest(-1, 1) * this.PADDLE_H * 1.5
            : this.gameRandomWithLowestHighest(-this.PADDLE_H * 0.15, this.PADDLE_H * 0.15);
      } else {
        // Ball heading toward left paddle
        this.leftMissOffset =
          this.gameRandom(1) < this.MISS_CHANCE
            ? this.gameRandomWithLowestHighest(-1, 1) * this.PADDLE_H * 1.5
            : this.gameRandomWithLowestHighest(-this.PADDLE_H * 0.15, this.PADDLE_H * 0.15);
      }
      this.lastDirSign = dirSign;
    }

    const netX = app.sceneBuffer.width / 2.0;
    const xMargin = this.PADDLE_W * 2;

    if (this.ballVX < 0) {
      // Ball heading left - right paddle rests
      this.rightTargetX = this.rightHomeX;
      this.rightTargetY = constrain(restY, yMin, yMax);
      // Left paddle only tracks AFTER ball has bounced on the left side.
      // lastBounceSide == -1 means it already landed there - legal to return.
      // If lastBounceSide is 0 or 1 the ball hasn't touched left's court yet - wait.
      if (this.lastBounceSide === -1) {
        // Step IN toward the ball to meet it instead of waiting at the baseline.
        // Track the ball's X up to a forward limit that stays on the left half
        // (short of the net).
        const fwdMax = this.leftHomeX + (netX - this.leftHomeX) * 0.5;
        this.leftTargetX = constrain(this.ballX - 6, this.leftHomeX - 20, fwdMax);
        const t = abs(this.ballX - this.leftPaddleX) / max(abs(this.ballVX), 0.5);
        this.leftTargetY = constrain(this.predictBallY(t) + this.leftMissOffset, yMin, yMax);
      } else {
        this.leftTargetX = this.leftHomeX - 20;
        this.leftTargetY = constrain(restY, yMin, yMax);
      }
    } else {
      // Ball heading right - left paddle rests
      this.leftTargetX = this.leftHomeX;
      this.leftTargetY = constrain(restY, yMin, yMax);
      // Right paddle only tracks AFTER ball has bounced on the right side.
      if (this.lastBounceSide === 1) {
        const fwdMin = this.rightHomeX - (this.rightHomeX - netX) * 0.5;
        this.rightTargetX = constrain(this.ballX + 6, fwdMin, this.rightHomeX + 20);
        const t = abs(this.rightPaddleX - this.ballX) / max(abs(this.ballVX), 0.5);
        this.rightTargetY = constrain(this.predictBallY(t) + this.rightMissOffset, yMin, yMax);
      } else {
        this.rightTargetX = this.rightHomeX + 20;
        this.rightTargetY = constrain(restY, yMin, yMax);
      }
    }
  }

  // Step simulation - correctly handles any number of table bounces, and
  // expects spin to change the bounce height the way applySpinKick() will.
  predictBallY(frames: number): number {
    let py = this.ballY;
    let vy = this.ballVY;
    let predictedSpin = this.spin;
    const steps = min(int(frames), 240);
    for (let step = 0; step < steps; step++) {
      vy += this.gravity;
      py += vy;
      predictedSpin *= this.SPIN_FLIGHT_DECAY;
      if (py + this.BALL_RADIUS > this.tableY && vy > 0) {
        py = this.tableY - this.BALL_RADIUS;
        vy *= -0.65 * this.ballSpin.bounceHeightFactor(predictedSpin);
        predictedSpin *= 0.76;
      }
      if (py - this.BALL_RADIUS < 0 && vy < 0) {
        py = this.BALL_RADIUS;
        vy *= -0.75;
      }
    }
    return constrain(py, this.BALL_RADIUS, this.tableY - this.BALL_RADIUS);
  }

  // ── paddle movement ───────────────────────────────────────────────────────

  movePaddles(): void {
    // Remember pre-move Y so the per-frame paddle vertical velocity can be read
    // by checkPaddleCollision - a paddle brushing up/down imparts top/backspin.
    const pLY = this.leftPaddleY;
    const pRY = this.rightPaddleY;
    this.leftPaddleY += (this.leftTargetY - this.leftPaddleY) * this.paddleSpeedL;
    this.rightPaddleY += (this.rightTargetY - this.rightPaddleY) * this.paddleSpeedR;
    this.leftPaddleX += (this.leftTargetX - this.leftPaddleX) * this.PADDLE_X_SPEED;
    this.rightPaddleX += (this.rightTargetX - this.rightPaddleX) * this.PADDLE_X_SPEED;
    this.leftPaddleVY = this.leftPaddleY - pLY;
    this.rightPaddleVY = this.rightPaddleY - pRY;
    this.leftLungeX *= 0.8;
    this.rightLungeX *= 0.8;
  }

  // ── physics ───────────────────────────────────────────────────────────────

  updatePhysics(): void {
    // ── Post-point pause ──────────────────────────────────────────────────────
    // Let the ball coast freely (gravity + drag) for a couple seconds after a
    // point is awarded, then call serve() to set up the next rally. No
    // collisions or scoring during the pause.
    if (this.pointPauseFrames > 0) {
      this.pointPauseFrames--;
      this.ballVY += this.gravity;
      this.ballVX *= this.DRAG;
      this.ballX += this.ballVX;
      this.ballY += this.ballVY;
      this.trail.push(new PVector(this.ballX, this.ballY));
      if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
      if (this.pointPauseFrames === 0) this.serve();
      return;
    }

    // ── Serve toss: ball tossed upward, auto-struck as it descends ────────────
    if (this.inServeDrop) {
      this.ballVY += this.gravity;
      this.ballY += this.ballVY;
      const serveHitY = this.leftServes ? this.leftPaddleY : this.rightPaddleY;
      if (this.ballY >= serveHitY && this.ballVY > 0) {
        // Auto-hit: launch the serve downward into server's table half
        const speed = (9 + this.rallyCount * 0.1) * this.speedMult;
        this.ballVX = this.leftServes ? speed : -speed;
        this.ballVY = 8; // hits down so ball bounces on server's half first
        this.inServeDrop = false;
      }
      this.trail.push(new PVector(this.ballX, this.ballY));
      if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
      return; // skip the rest until the ball is in play
    }

    // ── Normal physics ────────────────────────────────────────────────────────
    this.ballVY += constrain(this.spin * abs(this.ballVX) * this.magnusStrength, -this.MAGNUS_TERM_MAX, this.MAGNUS_TERM_MAX);
    this.spin *= this.SPIN_FLIGHT_DECAY; // bleed spin mid-flight - prevents Magnus runaway
    this.ballVY += this.gravity;
    this.ballVX *= this.DRAG;
    const prevBallX = this.ballX;
    this.ballX += this.ballVX;
    this.ballY += this.ballVY;

    // Net collision - block ball if it crosses the centre line below net height.
    // Skip during serve drop (ball is above the table, can't hit the net yet).
    // Ball body overlaps net if ball-bottom > netTop AND ball-top < tableY.
    // Previous code used ball-bottom for both checks, leaving a ~BALL_RADIUS gap
    // of low-altitude balls that passed through the mesh.
    if (!this.inServeDrop) {
      const netX = app.sceneBuffer.width / 2.0;
      const netTop = this.tableY - this.NET_H;
      if (this.ballY + this.BALL_RADIUS > netTop && this.ballY - this.BALL_RADIUS < this.tableY) {
        const crossedNet = prevBallX < netX !== this.ballX < netX;
        if (crossedNet) {
          this.ballX = prevBallX < netX ? netX - this.BALL_RADIUS - 1 : netX + this.BALL_RADIUS + 1;
          this.ballVX *= -0.4;
          this.ballVY *= 0.3;
        }
      }
    }

    // Table bounce
    if (this.ballY + this.BALL_RADIUS > this.tableY && this.ballVY > 0) {
      this.ballY = this.tableY - this.BALL_RADIUS;
      this.ballVY *= -0.65;
      this.ballVX *= 0.96;
      this.applySpinKick(); // before onTableBounce, so a serve's fixed bounce still wins
      this.spin *= 0.76;
      this.onTableBounce();
      // onTableBounce may have awarded a point - bail out so the escape/paddle
      // checks don't run on a ball whose rally just ended (prevents double-score).
      if (this.inServeDrop || this.pointPauseFrames > 0) {
        this.trail.push(new PVector(this.ballX, this.ballY));
        if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
        return;
      }
    }

    // Ceiling
    if (this.ballY - this.BALL_RADIUS < 0 && this.ballVY < 0) {
      this.ballY = this.BALL_RADIUS;
      this.ballVY *= -0.75;
    }

    // Speed floor - ball must keep moving after serve bounce
    const speedFloor = this.MIN_SPEED_X * this.speedMult;
    if (this.serveBounced && abs(this.ballVX) < speedFloor) {
      this.ballVX = (this.ballVX >= 0 ? 1 : -1) * speedFloor;
    }

    // Paddle collisions (receiver can't return during serve drop or serve bounce)
    if (!this.inServeDrop) {
      this.checkPaddleCollision(true, this.leftPaddleX + this.leftLungeX, this.leftPaddleY);
      if (this.inServeDrop || this.pointPauseFrames > 0) {
        this.trail.push(new PVector(this.ballX, this.ballY));
        if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
        return;
      }
      this.checkPaddleCollision(false, this.rightPaddleX - this.rightLungeX, this.rightPaddleY);
      if (this.inServeDrop || this.pointPauseFrames > 0) {
        this.trail.push(new PVector(this.ballX, this.ballY));
        if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
        return;
      }
    }

    // Ball escaped past a paddle - virtual so 3D subclass can override
    this.checkEscape();

    this.trail.push(new PVector(this.ballX, this.ballY));
    if (this.trail.length > this.MAX_TRAIL) this.trail.splice(0, 1)[0];
  }

  // Overridable escape check. Default: immediate point at paddle bounds.
  // Real ping-pong rule: ball must LAND on opponent's side. If it sails past
  // the paddle without bouncing on that side, the hitter loses the point.
  checkEscape(): void {
    let escapedSide = 0;
    if (this.ballX < this.leftHomeX - 80) escapedSide = -1;
    else if (this.ballX > this.rightHomeX + 80) escapedSide = 1;
    else return;
    this.awardPoint(this.escapeWinnerLeft(escapedSide));
  }

  // True if LEFT wins the point given the ball escaped off `escapedSide`
  // (-1 = past left paddle, +1 = past right paddle). If the ball had bounced
  // on the escape side since the last paddle hit, that side missed the return
  // → opposite side scores. If not, the hitter put it out → escape side scores.
  escapeWinnerLeft(escapedSide: number): boolean {
    const landedOnEscapeSide = this.lastBounceSide === escapedSide;
    if (landedOnEscapeSide) return escapedSide === 1; // receiver missed → opposite wins
    return escapedSide === -1; // hitter out → escape side wins
  }

  onTableBounce(): void {
    const side = this.ballX < app.sceneBuffer.width / 2.0 ? -1 : 1;

    // ── Serve bounce handling ─────────────────────────────────────────────────
    if (!this.serveBounced) {
      const serverSide = this.leftServes ? -1 : 1;
      if (side === serverSide) {
        // Correct: ball hit server's own half. Override VY so ball clears the net.
        const distToNet = abs(app.sceneBuffer.width / 2.0 - this.ballX);
        const tNet = distToNet / max(abs(this.ballVX), 0.5);
        const critVY = (this.tableY - this.BALL_RADIUS - this.ballY - 0.5 * this.gravity * tNet * tNet) / tNet;
        this.ballVY = constrain(critVY - 4, -22, -5);
        this.serveBounced = true;
      } else {
        // Wrong side - serve fault, server loses point
        this.awardPoint(!this.leftServes);
      }
      return;
    }

    // ── After serve bounce: first landing on opponent's side starts rally ─────
    if (!this.rallyStarted) {
      const opponentSide = this.leftServes ? 1 : -1;
      if (side === opponentSide) {
        // Good serve - receiver must now return it
        this.rallyStarted = true;
        this.lastBounceSide = side;
        this.consecutiveBounces = 1;
      } else {
        // Ball landed on server's side again - serve fault
        this.awardPoint(!this.leftServes);
      }
      return;
    }

    // ── Normal rally bounce counting ──────────────────────────────────────────
    if (this.lastBounceSide === 0) {
      // First bounce after a paddle hit - ball must land on the OPPONENT's side
      if (side === this.lastHitSide) {
        // Bounced back on the hitter's own side (didn't clear the net) - fault
        // lastHitSide > 0 means right hit and bounced right → left wins (true)
        // lastHitSide < 0 means left hit and bounced left  → right wins (false)
        this.awardPoint(this.lastHitSide > 0);
      } else {
        this.lastBounceSide = side;
        this.consecutiveBounces = 1;
      }
    } else if (side === this.lastBounceSide) {
      this.consecutiveBounces++;
      if (this.consecutiveBounces >= 2) {
        // Bounced twice on same side without being returned
        // side == -1 (left) → left failed → right wins
        // side ==  1 (right) → right failed → left wins
        this.awardPoint(side > 0);
      }
    } else {
      this.lastBounceSide = side;
      this.consecutiveBounces = 1;
    }
  }

  // Is the ball touching the paddle's hitting surface? The flat game's paddle
  // is a box with a little grace; TableTennis3DScene uses a round bat face.
  paddleTouchesBall(isLeft: boolean, paddleX: number, paddleY: number): boolean {
    const inX = abs(this.ballX - paddleX) <= this.PADDLE_W / 2 + this.BALL_RADIUS + 6;
    const inY = abs(this.ballY - paddleY) <= this.PADDLE_H / 2 + this.BALL_RADIUS + 4;
    return inX && inY;
  }

  // Is the ball above the table's footprint? The flat game's table fills the
  // whole width, so always; TableTennis3DScene has a real table edge.
  ballOverTable(): boolean {
    return true;
  }

  checkPaddleCollision(isLeft: boolean, paddleX: number, paddleY: number): void {
    if (isLeft && this.ballVX >= 0) return;
    if (!isLeft && this.ballVX <= 0) return;

    if (!this.paddleTouchesBall(isLeft, paddleX, paddleY)) return;

    // The receiver touched the serve before it landed on their side. Over the
    // table that is obstruction (server wins); past the table the serve was
    // long (receiver wins). Either way it is no stroke, so no return is played.
    if (this.serveBounced && !this.rallyStarted) {
      const isReceiver = isLeft !== this.leftServes;
      if (isReceiver) {
        this.awardPoint(this.ballOverTable() ? this.leftServes : isLeft);
        return;
      }
    }

    // No volleying during a rally - ball must bounce on this player's side first
    if (this.rallyStarted) {
      const playerSide = isLeft ? -1 : 1;
      if (this.lastBounceSide !== playerSide) {
        this.awardPoint(!isLeft);
        return;
      }
    }

    const hitPos = constrain((this.ballY - paddleY) / (this.PADDLE_H / 2), -1, 1);

    const isPowerShot = this.powerReady;
    const power = isPowerShot ? this.gameRandomWithLowestHighest(14, 20) : this.gameRandomWithLowestHighest(6, 13);
    const speedMod = isPowerShot ? this.gameRandomWithLowestHighest(1.1, 1.35) : this.gameRandomWithLowestHighest(0.88, 1.14);
    const cap = (isPowerShot ? 30 : 22) * this.speedMult;
    const newSpeed = constrain((abs(this.ballVX) * speedMod + power * 0.3) * this.speedMult, 6 * this.speedMult, cap);
    this.ballVX = isLeft ? newSpeed : -newSpeed;
    const styleLaunch = isLeft ? this.paddleLaunchL : this.paddleLaunchR; // per-paddle style
    const styleBrush = isLeft ? this.paddleBrushL : this.paddleBrushR;
    this.ballVY = constrain(hitPos * 2 + this.gameRandomWithLowestHighest(-14, -1), -styleLaunch, -2); // cap upward launch - keeps lobs on-screen
    // Spin physics: imparted by WHERE on the paddle the ball hits (hitPos) and
    // by the paddle's vertical brush at contact. Paddle moving UP (Y decreasing,
    // so paddleVY < 0) brushes topspin (positive spin → ball dips via Magnus);
    // moving down brushes backspin (ball floats). Power shots add extra bite.
    const paddleVY = isLeft ? this.leftPaddleVY : this.rightPaddleVY;
    const biteScale = isPowerShot ? 1.6 : 1.0;
    this.spin = constrain((hitPos * 0.1 - paddleVY * styleBrush) * biteScale + this.gameRandomWithLowestHighest(-0.04, 0.04), -0.4, 0.4); // per-paddle brush coeff (evolved); AI lunges no longer max out backspin

    this.rallyCount++;
    this.impactFlash = isPowerShot ? 1.5 : 1.0;
    this.powerFlash = isPowerShot ? 1.0 : 0;
    this.beatGlow = isPowerShot ? 0 : this.beatGlow; // consume the charge
    this.ballHue =
      (this.ballHue + (isPowerShot ? this.gameRandomWithLowestHighest(120, 180) : this.gameRandomWithLowestHighest(50, 100))) % 360;
    this.lastHitSide = isLeft ? -1 : 1;
    this.lastBounceSide = 0;
    this.consecutiveBounces = 0;
  }

  // ── scoring ───────────────────────────────────────────────────────────────

  awardPoint(leftScored: boolean): void {
    if (leftScored) this.leftPoints++;
    else this.rightPoints++;
    this.totalPoints++;
    this.pointWinner = leftScored ? -1 : 1;
    this.pointFlash = 1.0;

    // Server wins if scorer == current server
    const serverScored = this.leftServes === leftScored;
    this.logPoint(leftScored, serverScored, this.rallyCount);
    this.rallyCount = 0;

    // Swap server every 2 points; at deuce (10-10) swap every point
    const inDeuce = this.leftPoints >= 10 && this.rightPoints >= 10;
    if (inDeuce || this.totalPoints % 2 === 0) this.leftServes = !this.leftServes;

    // Game won: first to 11, must lead by 2
    const leftWins = this.leftPoints >= 11 && this.leftPoints - this.rightPoints >= 2;
    const rightWins = this.rightPoints >= 11 && this.rightPoints - this.leftPoints >= 2;
    if (leftWins) {
      this.leftGames++;
      this.logGame(true);
      this.resetGame();
      return;
    }
    if (rightWins) {
      this.rightGames++;
      this.logGame(false);
      this.resetGame();
      return;
    }

    this.pointPauseFrames = this.POINT_PAUSE_FRAMES;
  }

  resetGame(): void {
    this.leftPoints = 0;
    this.rightPoints = 0;
    this.totalPoints = 0;
    this.rallyCount = 0;
    this.leftServes = true;
    this.inServeDrop = true;
    this.serveBounced = false;
    this.pointPauseFrames = this.POINT_PAUSE_FRAMES;
    this.assignStyles(); // new game → reshuffle each side's evolved personality
  }

  // ── score logging ──────────────────────────────────────────────────────────

  openScoreLog(): void {
    this.scoreLog.println('=== session ' + new Date().toLocaleString() + ' ===');
  }

  logPoint(leftScored: boolean, serverScored: boolean, rally: number): void {
    // Update session stats
    if (serverScored) this.statServerWins++;
    else this.statReceiverWins++;
    this.statTotalRallies++;
    if (rally >= 5) this.statLongRallies++;
    if (rally > this.statMaxRally) this.statMaxRally = rally;

    const scorer = leftScored ? 'LEFT ' : 'RIGHT';
    const role = serverScored ? 'server  ' : 'receiver';
    const long5 = rally >= 5 ? ' ***' : '';
    this.scoreLog.println(
      '  point  ' + scorer + '  [' + role + ']  rally:' + rally + long5 + '  score ' + this.leftPoints + '-' + this.rightPoints,
    );
  }

  logGame(leftWon: boolean): void {
    const total = this.statServerWins + this.statReceiverWins;
    const serverPct = total > 0 ? (100.0 * this.statServerWins) / total : 0;
    const longPct = this.statTotalRallies > 0 ? (100.0 * this.statLongRallies) / this.statTotalRallies : 0;
    this.scoreLog.println(
      'game  ' +
        (leftWon ? 'LEFT ' : 'RIGHT') +
        ' wins  ' +
        (leftWon ? this.leftPoints : this.rightPoints) +
        '-' +
        (leftWon ? this.rightPoints : this.leftPoints) +
        '  (games L:' +
        this.leftGames +
        ' R:' +
        this.rightGames +
        ')',
    );
    this.scoreLog.println(
      '  server won ' +
        nf(serverPct, 1, 1) +
        '% of points  |  rallies 5+: ' +
        nf(longPct, 1, 1) +
        '%  |  longest: ' +
        this.statMaxRally +
        ' hits',
    );
    this.scoreLog.println('---');
    // Reset game-level counters so each game is reported independently
    this.statServerWins = 0;
    this.statReceiverWins = 0;
    this.statTotalRallies = 0;
    this.statLongRallies = 0;
    this.statMaxRally = 0;
  }

  closeScoreLog(): void {
    // Final session summary
    const total = this.statServerWins + this.statReceiverWins;
    if (total > 0) {
      const serverPct = (100.0 * this.statServerWins) / total;
      const longPct = (100.0 * this.statLongRallies) / max(this.statTotalRallies, 1);
      this.scoreLog.println('session summary:');
      this.scoreLog.println(
        '  server won ' +
          nf(serverPct, 1, 1) +
          '% of points  |  rallies 5+: ' +
          nf(longPct, 1, 1) +
          '%  |  longest rally: ' +
          this.statMaxRally +
          ' hits',
      );
      this.scoreLog.println('  games  L:' + this.leftGames + '  R:' + this.rightGames);
    }
    this.scoreLog.println('=== session end ===\n');
  }

  // ── drawing ───────────────────────────────────────────────────────────────

  // Spin kicks the ball as it leaves the table (see BallSpin). The flat game
  // has topspin/backspin only; TableTennis3DScene adds sidespin.
  applySpinKick(): void {
    this.ballSpin.kickOnBounce(this.ballVX, this.ballVY, 0, this.spin, 0);
    this.ballVX = this.ballSpin.kickedForward;
    this.ballVY = this.ballSpin.kickedUp;
  }

  // Where the score sits. In the flat game, just above the net; the 3D game
  // moves it to the top of the screen, because there the camera puts the
  // table where this screen position is.
  scoreY(pg: PGraphics): number {
    return this.tableY - this.NET_H - 60;
  }
  flashesNetOnPoint(): boolean {
    return true;
  }

  drawScore(pg: PGraphics): void {
    pg.pushStyle();
    const cx = pg.width / 2.0;
    const sy = this.scoreY(pg);
    const sc = app.uiScale();

    // Subtle point flash on net post
    if (this.pointFlash > 0.05 && this.flashesNetOnPoint()) {
      pg.noStroke();
      pg.colorMode(HSB, 360, 255, 255, 255);
      const hue = this.pointWinner < 0 ? 0 : 220;
      pg.fill(hue, 200, 255, this.pointFlash * 100);
      pg.rectMode(CENTER);
      pg.rect(cx, this.tableY - this.NET_H / 2, 14, this.NET_H);
      pg.colorMode(RGB, 255);
    }

    pg.textAlign(CENTER, CENTER);
    const sf = 44 * sc;

    // Points (large)
    pg.textSize(sf);
    pg.fill(255, 80, 80);
    pg.text(this.leftPoints, cx - 110 * sc, sy);
    pg.fill(200, 200, 200, 130);
    pg.textSize(sf * 0.6);
    pg.text('-', cx, sy);
    pg.fill(80, 80, 255);
    pg.textSize(sf);
    pg.text(this.rightPoints, cx + 110 * sc, sy);

    // Games (small, below points)
    const gy = sy + sf * 0.9;
    pg.textSize(15 * sc);
    pg.fill(255, 120, 120, 200);
    pg.text(this.leftGames, cx - 110 * sc, gy);
    pg.fill(160, 160, 160, 140);
    pg.text('games', cx, gy);
    pg.fill(120, 120, 255, 200);
    pg.text(this.rightGames, cx + 110 * sc, gy);
    pg.popStyle();
  }

  // ── keyboard tuning ───────────────────────────────────────────────────────

  adjustGravity(delta: number): void {
    this.gravity = constrain(this.gravity + delta, 0.05, 1.0);
  }

  adjustMagnus(delta: number): void {
    this.magnusStrength = constrain(this.magnusStrength + delta, 0.0, 0.15);
  }

  adjustSpeed(delta: number): void {
    this.speedMult = constrain(this.speedMult + delta, 0.5, 3.0);
  }

  applyController(c: Controller): void {
    // R Stick ↕ → gravity (incremental: push up = less, push down = more)
    const ry = map(c.ry, 0, app.height, -1, 1);
    if (abs(ry) > 0.2) this.adjustGravity(ry * 0.005);

    // L Stick ↕ → magnus strength (incremental: push up = more spin effect)
    const ly = map(c.ly, 0, app.height, -1, 1);
    if (abs(ly) > 0.2) this.adjustMagnus(-ly * 0.001);

    // A button → inject a serve-speed burst (ball speed floor up briefly)
    if (c.aJustPressed) this.spin = constrain(this.spin + this.gameRandomWithLowestHighest(-0.15, 0.15), -0.25, 0.25);

    // X / Y buttons → speed down / up
    if (c.xJustPressed) this.adjustSpeed(-0.1);
    if (c.yJustPressed) this.adjustSpeed(0.1);
  }

  // ── code overlay ──────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Table Tennis ===',
      '',
      '// First to 11, lead by 2',
      '// Serve: every 2 pts, every 1 at deuce',
      '// 2 bounces on one side = point',
      '',
      '// Step prediction (N bounces):',
      'for step in t: vy+=g; py+=vy',
      '  bounce if py>tableY',
      '',
      '// Miss offset reset each rally',
      '// 15% miss chance → ~6 hit rallies',
    ];
  }

  onEnter(): void {
    if (frameClock.isFixed()) this.gameDice.setSeed(this.TEST_MODE_GAME_SEED);
    app.g.background(15, 35, 15);
    this.loadGenomeFile(); // pick up the Sim Lab's latest evolved values, if any
    this.assignStyles();
  }

  onExit(): void {}

  // ── Evolved genome I/O - reads tt_genome.cfg written by the Sim Lab (53) ─────
  // Format (whitespace-separated, '#' comments):
  //   physics <magnusStrength> <magnusTermMax> <spinFlightDecay>
  //   style   <launchVy> <brush> <aiSpeed>     (one per roster entry)
  loadGenomeFile(): void {
    this.styleRoster = null;
    try {
      const lines = userFiles.read('tt_genome.cfg')?.split('\n');
      if (lines == null) return;
      const styles: Float32Array[] = [];
      for (let ln of lines) {
        if (ln == null) continue;
        ln = ln.trim();
        if (ln.length === 0 || ln.startsWith('#')) continue;
        const t = splitTokens(ln, ' \u0009');
        if (t[0] === 'physics' && t.length >= 4) {
          this.magnusStrength = parseFloat(t[1]);
          this.MAGNUS_TERM_MAX = parseFloat(t[2]);
          this.SPIN_FLIGHT_DECAY = parseFloat(t[3]);
        } else if (t[0] === 'style' && t.length >= 4) {
          styles.push(Float32Array.of(parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3])));
        }
      }
      if (styles.length > 0) this.styleRoster = styles.slice();
    } catch (e) {
      println('TableTennis: genome load failed - ' + e.message);
    }
  }

  // Assign a random roster style to each side (or shipped defaults if no roster).
  // Called each new game so the two players' personalities reshuffle.
  assignStyles(): void {
    if (this.styleRoster == null || this.styleRoster.length === 0) {
      this.paddleLaunchL = this.paddleLaunchR = 12;
      this.paddleBrushL = this.paddleBrushR = 0.015;
      this.paddleSpeedL = this.paddleSpeedR = this.PADDLE_SPEED;
      return;
    }
    const a = this.styleRoster[int(this.gameRandom(this.styleRoster.length))];
    const b = this.styleRoster[int(this.gameRandom(this.styleRoster.length))];
    this.paddleLaunchL = a[0];
    this.paddleBrushL = a[1];
    this.paddleSpeedL = a[2];
    this.paddleLaunchR = b[0];
    this.paddleBrushR = b[1];
    this.paddleSpeedR = b[2];
  }

  handleKey(k: string): void {
    if (k === '+' || k === '=') this.adjustGravity(0.02);
    else if (k === '-') this.adjustGravity(-0.02);
    else if (k === '[') this.adjustMagnus(-0.005);
    else if (k === ']') this.adjustMagnus(0.005);
    else if (k === ',') this.adjustSpeed(-0.1);
    else if (k === '.') this.adjustSpeed(0.1);
    else if (k === 'r' || k === 'R') this.resetMatchState();
  }

  // Operator hotkey: wipe scoreboard between sets without restarting the
  // sketch. Override in subclasses that hold extra match state (e.g.
  // TableTennis3D's out-of-bounds tracking).
  resetMatchState(): void {
    this.leftPoints = this.rightPoints = 0;
    this.leftGames = this.rightGames = 0;
    this.totalPoints = 0;
    this.rallyCount = 0;
    this.leftServes = true;
    this.inServeDrop = true;
    this.serveBounced = false;
    this.pointPauseFrames = this.POINT_PAUSE_FRAMES;
    println('[TENNIS] match reset');
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }

  // Gameplay steps on logic ticks (stepGame), visuals fade by elapsed time.
  rendersEveryFrame(): boolean {
    return true;
  }
}
