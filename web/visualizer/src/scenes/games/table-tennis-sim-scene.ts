import { userFiles } from '../../core/user-files';
import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { TUNED_AT_FPS, ease, newTick, sceneSeconds } from '../../core/frame-clock';
import { IScene } from '../../core/i-scene';
import { LEFT, PGraphics, RGB, TOP, abs, constrain, int, lerp, max, min, nf, println, round, sqrt } from '../../processing/index';
import { floatText, format } from '../../processing/java';
import { BallSpin } from './ball-spin';

/**
 * TableTennisSimScene (scene 53) - "Sim Lab"
 *
 * 32 headless table-tennis matches play in parallel in a 4×8 grid, each driven
 * by the SAME physics as TableTennis3DScene (ported into TTSimGame, no PGraphics
 * / audio coupling) but with a DIFFERENT parameter vector (a "genome"). A small
 * genetic algorithm watches how each genome plays and breeds the good ones:
 *
 *   - Each generation, every game's play is scored by a fitness function that
 *     combines STABILITY (no "to the moon" shots, legal serves) with REALISM
 *     (balanced server/receiver wins, human-length rallies).
 *   - On each beat (or a timeout) the worst genomes are culled and replaced with
 *     mutated copies of the best - you watch the population converge live.
 *
 * The grid cells are tinted by fitness (red = unstable/blows up, green = clean),
 * and a bottom panel shows the generation, the all-time best genome, and the
 * aggregate "training data" (moon %, avg rally, server-win %). This is a live,
 * visual view of the same sweep that tools/tt_sim/TTSim.java does headless.
 *
 * Audio:
 *   Bass → sim speed (more physics sub-steps per frame = faster fast-forward)
 *   Beat → advance a learning generation (cull + breed)
 *
 * Controller / keys:
 *   A - force a generation now      X - reseed the whole population
 *   B - toggle detail panel         LStick/RStick - unused
 */
export class TableTennisSimScene extends IScene {
  // ── Virtual court (matches the real scene's 1920×1080 buffer layout so the
  //    physics constants are identical and the lab genuinely tunes the game). ──
  static readonly VW = 1920;
  static readonly VH = 1080;
  static readonly NETX = TableTennisSimScene.VW / 2.0; // 960
  static readonly TABLEY = TableTennisSimScene.VH * 0.68; // 734.4
  static readonly TW = TableTennisSimScene.VW * 0.88; // 1689.6
  static readonly NET_H = TableTennisSimScene.TW * (0.1525 / 2.74); // 94.0
  static readonly TABLE_DEPTH = TableTennisSimScene.TW * (1.525 / 2.74); // 940.6 - Z extent (for the 3D cube)
  static readonly PADDLE_Z = 130;
  static readonly BALL_R = 16;
  static readonly PADDLE_H = 110;
  static readonly PADDLE_W = 16;
  static readonly LHOMEX = TableTennisSimScene.NETX - TableTennisSimScene.TW / 2.0; // 115.2
  static readonly RHOMEX = TableTennisSimScene.NETX + TableTennisSimScene.TW / 2.0; // 1804.8
  static readonly GRAVITY = 0.28;
  static readonly DRAG = 0.999;
  static readonly SPEEDMULT = 1.3;

  static readonly COLS = 8; // 32 games

  static readonly ROWS = 4;

  static readonly POP = TableTennisSimScene.COLS * TableTennisSimScene.ROWS;
  static readonly ELITES = 8; // survivors per gen
  static readonly MIN_GEN_STEPS = 240; // gather at least this many steps/gen
  static readonly MAX_GEN_STEPS = 1400; // force a generation if no beat lands

  games: TTSimGame[] = new Array<TTSimGame>(TableTennisSimScene.POP).fill(null);
  bestEver!: TTGenome; // all-time best genome
  bestEverFitness = -1;
  generation = 0;
  stepsThisGen = 0;
  showPanel = true;
  beatFlash = 0;
  // Brief grid pulse after a generation: 8 frames at 60 fps.
  readonly EVOLVE_PULSE_SECONDS = 8 / TUNED_AT_FPS;
  lastEvolveSeconds = -this.EVOLVE_PULSE_SECONDS; // sceneSeconds() of the last generation

  // aggregate stats for the panel (recomputed each evolve)
  aggMoon = 0;
  aggRally = 0;
  aggServerWin = 0;
  aggFitness = 0;

  onEnter(): void {
    this.reseed();
    this.lastEvolveSeconds = -this.EVOLVE_PULSE_SECONDS;
  }
  onExit(): void {}

  reseed(): void {
    for (let i = 0; i < TableTennisSimScene.POP; i++) {
      let g: TTGenome;
      if (i === 0) g = this.genomeTuned();
      else if (i === 1) g = this.genomeMoony();
      else g = this.genomeRandom();
      // our shipped "good" values
      // the old runaway baseline (contrast)
      this.games[i] = new TTSimGame(g, i * 7919 + 13);
    }
    this.generation = 0;
    this.stepsThisGen = 0;
    this.bestEver = null;
    this.bestEverFitness = -1;
  }

  // ── genome factories (here, not on TTGenome - inner classes can't be static) ─
  genomeMake(a: number, b: number, c: number, d: number, e: number, f: number): TTGenome {
    const g = new TTGenome();
    g.magnusStrength = a;
    g.magnusTermMax = b;
    g.spinFlightDecay = c;
    g.brushCoeff = d;
    g.launchVyMax = e;
    g.aiSpeed = f;
    return g;
  }
  genomeTuned(): TTGenome {
    return this.genomeMake(0.045, 0.1, 0.98, 0.015, 12, 0.34);
  }
  genomeMoony(): TTGenome {
    return this.genomeMake(0.045, 9.99, 1.0, 0.03, 16, 0.34);
  } // old runaway
  genomeRandom(): TTGenome {
    return this.genomeMake(
      app.random(0.02, 0.07),
      app.random(0.04, 0.3),
      app.random(0.95, 1.0),
      app.random(0.005, 0.05),
      app.random(10, 22),
      app.random(0.2, 0.45),
    );
  }

  drawScene(pg: PGraphics): void {
    pg.colorMode(RGB, 255);

    // The sims and the genetic tuner step on 60 Hz logic ticks only, so the
    // matches, their fitness and the generation timing stay exactly as tuned.
    // ── Sim speed from bass: 1..8 physics steps per tick ─────────────────────
    if (newTick()) {
      const subSteps = 1 + round(constrain(app.analyzer.bass, 0, 1) * 7);
      for (let s = 0; s < subSteps; s++) {
        for (let i = 0; i < TableTennisSimScene.POP; i++) this.games[i].step();
        this.stepsThisGen += 1;
      }
    }

    // ── Generation advance: on beat (after min data) or timeout ─────────────
    const beat = app.audio.beat.isOnset() && newTick();
    if (beat) this.beatFlash = 1.0;
    this.beatFlash = lerp(this.beatFlash, 0, ease(0.08));
    if (
      newTick() &&
      ((beat && this.stepsThisGen >= TableTennisSimScene.MIN_GEN_STEPS) || this.stepsThisGen >= TableTennisSimScene.MAX_GEN_STEPS)
    ) {
      this.evolve();
    }

    // ── Layout: grid on top, stats panel at the bottom ──────────────────────
    const panelH = this.showPanel ? pg.height * 0.2 : pg.height * 0.05;
    const gridH = pg.height - panelH;
    const cellW = pg.width / TableTennisSimScene.COLS;
    const cellH = gridH / TableTennisSimScene.ROWS;

    pg.background(8, 10, 14);
    pg.noStroke();

    for (let i = 0; i < TableTennisSimScene.POP; i++) {
      const cx = i % TableTennisSimScene.COLS;
      const cy = int(i / TableTennisSimScene.COLS);
      const ox = cx * cellW;
      const oy = cy * cellH;
      this.drawCell(pg, this.games[i], ox, oy, cellW, cellH);
    }
    this.drawPanel(pg, 0, gridH, pg.width, panelH);
  }

  // ── one game in its cell ──────────────────────────────────────────────────
  drawCell(pg: PGraphics, g: TTSimGame, ox: number, oy: number, w: number, h: number): void {
    const pad = 3;
    ox += pad;
    oy += pad;
    w -= pad * 2;
    h -= pad * 2;
    const sx = w / TableTennisSimScene.VW;
    const sy = h / TableTennisSimScene.VH;

    // background
    pg.noStroke();
    pg.fill(16, 18, 24);
    pg.rect(ox, oy, w, h);

    // fitness-tinted border (red = unstable, green = clean). Use live running
    // fitness so cells react before the generation flips.
    const f = constrain(g.liveFitness(), 0, 1);
    const sinceEvolve = sceneSeconds() - this.lastEvolveSeconds;
    const pulse = sinceEvolve >= 0 && sinceEvolve < this.EVOLVE_PULSE_SECONDS ? 60 : 0;
    pg.noFill();
    pg.strokeWeight(g.genome === this.bestEver ? 3 : 1.5);
    pg.stroke(255 * (1 - f), 200 * f + 30 + pulse, 60 * f + pulse * 0.5, g.genome === this.bestEver ? 255 : 170);
    pg.rect(ox, oy, w, h);

    // table surface + net
    pg.stroke(70, 80, 95);
    pg.strokeWeight(1.2);
    pg.line(ox, oy + TableTennisSimScene.TABLEY * sy, ox + w, oy + TableTennisSimScene.TABLEY * sy);
    pg.stroke(120, 130, 150);
    pg.line(
      ox + TableTennisSimScene.NETX * sx,
      oy + (TableTennisSimScene.TABLEY - TableTennisSimScene.NET_H) * sy,
      ox + TableTennisSimScene.NETX * sx,
      oy + TableTennisSimScene.TABLEY * sy,
    );

    // paddles
    pg.noStroke();
    pg.fill(90, 170, 255);
    pg.rect(
      ox + g.leftPaddleX * sx - 2,
      oy + g.leftPaddleY * sy - (TableTennisSimScene.PADDLE_H * sy) / 2,
      max(2, TableTennisSimScene.PADDLE_W * sx),
      TableTennisSimScene.PADDLE_H * sy,
    );
    pg.fill(255, 130, 90);
    pg.rect(
      ox + g.rightPaddleX * sx - 2,
      oy + g.rightPaddleY * sy - (TableTennisSimScene.PADDLE_H * sy) / 2,
      max(2, TableTennisSimScene.PADDLE_W * sx),
      TableTennisSimScene.PADDLE_H * sy,
    );

    // ball (clamp y into the cell so a moon shot shows as a ball pinned to the
    // top edge rather than vanishing - visually flags the runaway)
    const by = constrain(g.ballY, -TableTennisSimScene.BALL_R, TableTennisSimScene.VH);
    const mooning = g.ballY < -TableTennisSimScene.BALL_R;
    pg.fill(mooning ? app.g.color(255, 60, 60) : app.g.color(255, 250, 200));
    pg.ellipse(
      ox + g.ballX * sx,
      oy + by * sy,
      max(3, TableTennisSimScene.BALL_R * sx * 1.6),
      max(3, TableTennisSimScene.BALL_R * sy * 1.6),
    );

    // mini score
    pg.fill(180, 190, 200);
    pg.textAlign(LEFT, TOP);
    pg.textSize(max(8, h * 0.1));
    pg.text(g.leftPoints + ':' + g.rightPoints, ox + 4, oy + 3);
  }

  // ── stats / training-data panel ─────────────────────────────────────────────
  drawPanel(pg: PGraphics, x: number, y: number, w: number, h: number): void {
    pg.noStroke();
    pg.fill(6, 8, 11);
    pg.rect(x, y, w, h);
    pg.stroke(40, 200, 90, 120);
    pg.strokeWeight(1);
    pg.line(x, y, x + w, y);

    pg.textAlign(LEFT, TOP);
    const ts = constrain(h * 0.22, 11, 22);
    pg.textSize(ts);
    pg.fill(60, 230, 120);
    pg.text(
      'SIM LAB - genetic tuner   gen ' +
        this.generation +
        '   pop ' +
        TableTennisSimScene.POP +
        '   speed x' +
        (1 + round(constrain(app.analyzer.bass, 0, 1) * 7)),
      x + 16,
      y + 8,
    );

    if (!this.showPanel) return;

    pg.textSize(constrain(h * 0.16, 9, 16));
    let ly = y + 8 + ts + 6;
    pg.fill(190, 200, 210);
    pg.text(
      format(
        'aggregate:  moon %4.1f%%   avgRally %4.1f   serverWin %4.1f%%   meanFitness %.2f',
        this.aggMoon * 100,
        this.aggRally,
        this.aggServerWin * 100,
        this.aggFitness,
      ),
      x + 16,
      ly,
    );

    if (this.bestEver != null) {
      ly += constrain(h * 0.16, 9, 16) + 4;
      pg.fill(120, 240, 160);
      pg.text(
        format(
          'best (fit %.3f):  magnus %.3f  cap %.3f  spinDecay %.3f  brush %.3f  launch %.1f  ai %.2f',
          this.bestEverFitness,
          this.bestEver.magnusStrength,
          this.bestEver.magnusTermMax,
          this.bestEver.spinFlightDecay,
          this.bestEver.brushCoeff,
          this.bestEver.launchVyMax,
          this.bestEver.aiSpeed,
        ),
        x + 16,
        ly,
      );
      // gravity reference so the cap<gravity insight is visible
      ly += constrain(h * 0.16, 9, 16) + 2;
      pg.fill(150, 150, 160);
      pg.text(
        '(gravity = ' + nf(TableTennisSimScene.GRAVITY, 1, 2) + '  → Magnus cap must stay below it or the ball runs away upward)',
        x + 16,
        ly,
      );
    }
  }

  // ── genetic step: score, cull, breed ────────────────────────────────────────
  evolve(): void {
    // fitness for everyone
    const fit: Float32Array = new Float32Array(TableTennisSimScene.POP);
    let sumMoon = 0;
    let sumRally = 0;
    let sumSrv = 0;
    let sumFit = 0;
    let counted = 0;
    for (let i = 0; i < TableTennisSimScene.POP; i++) {
      fit[i] = this.games[i].fitness();
      this.games[i].genome.fitness = fit[i];
      if (this.games[i].pointsPlayed > 0) {
        sumMoon += this.games[i].moonPoints / this.games[i].pointsPlayed;
        sumRally += this.games[i].rallyLenSum / this.games[i].pointsPlayed;
        sumSrv += this.games[i].serverWins / this.games[i].pointsPlayed;
        sumFit += fit[i];
        counted++;
      }
    }
    if (counted > 0) {
      this.aggMoon = sumMoon / counted;
      this.aggRally = sumRally / counted;
      this.aggServerWin = sumSrv / counted;
      this.aggFitness = sumFit / counted;
    }

    // rank indices by fitness (desc), simple selection sort over 32 - trivial
    const order: number[] = new Array<number>(TableTennisSimScene.POP).fill(null);
    for (let i = 0; i < TableTennisSimScene.POP; i++) order[i] = i;
    for (let a = 0; a < TableTennisSimScene.POP; a++)
      for (let b = a + 1; b < TableTennisSimScene.POP; b++)
        if (fit[order[b]] > fit[order[a]]) {
          const t = order[a];
          order[a] = order[b];
          order[b] = t;
        }

    // track all-time best
    const top = order[0];
    if (fit[top] > this.bestEverFitness) {
      this.bestEverFitness = fit[top];
      this.bestEver = this.games[top].genome.copy();
    }

    // auto-export: best ball-physics + top-N styles → tt_genome.cfg (the real
    // TableTennis3D scene loads this on entry). Written every generation.
    this.writeGenomeFile(order);

    // breed: keep elites (just reset their accumulators); replace the rest with
    // mutated children of random elites.
    const elites: TTGenome[] = new Array<TTGenome>(TableTennisSimScene.ELITES).fill(null);
    for (let e = 0; e < TableTennisSimScene.ELITES; e++) elites[e] = this.games[order[e]].genome.copy();

    for (let rank = 0; rank < TableTennisSimScene.POP; rank++) {
      const gi = order[rank];
      if (rank < TableTennisSimScene.ELITES) {
        this.games[gi].resetStats(); // elite survives unchanged
      } else {
        const parent = elites[int(app.random(TableTennisSimScene.ELITES))];
        this.games[gi] = new TTSimGame(parent.mutate(), (((Math.imul(gi, 104729) + this.generation * 31) | 0) + 5) | 0);
      }
    }
    this.generation++;
    this.stepsThisGen = 0;
    this.lastEvolveSeconds = sceneSeconds();
  }

  // Export the current best genome to tt_genome.cfg. `order` is the fitness-
  // ranked index list from evolve(). Physics block = single best; style roster
  // = the top-N genomes' per-paddle genes. The real TableTennis3D scene reads
  // this on onEnter() and falls back to its shipped defaults if it's absent.
  writeGenomeFile(order: number[]): void {
    if (this.bestEver == null) return;
    const n = min(8, TableTennisSimScene.POP);
    const lines: string[] = [];
    lines.push('# Sim Lab evolved genome - gen ' + this.generation + '  bestFit ' + nf(this.bestEverFitness, 1, 3));
    lines.push('# physics <magnusStrength> <magnusTermMax> <spinFlightDecay>');
    lines.push(
      'physics ' +
        floatText(this.bestEver.magnusStrength) +
        ' ' +
        floatText(this.bestEver.magnusTermMax) +
        ' ' +
        floatText(this.bestEver.spinFlightDecay),
    );
    lines.push('# style <launchVyMax> <brushCoeff> <aiSpeed>');
    for (let r = 0; r < n; r++) {
      const g = this.games[order[r]].genome;
      lines.push('style ' + floatText(g.launchVyMax) + ' ' + floatText(g.brushCoeff) + ' ' + floatText(g.aiSpeed));
    }
    userFiles.write('tt_genome.cfg', lines.join('\n'));
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.evolve();
    if (c.xJustPressed) this.reseed();
    if (c.bJustPressed) this.showPanel = !this.showPanel;
  }

  handleKey(k: string): void {
    if (k === 'a' || k === 'A') this.evolve();
    else if (k === 'x' || k === 'X') this.reseed();
    else if (k === 'b' || k === 'B') this.showPanel = !this.showPanel;
  }

  getCodeLines(): string[] {
    return [
      'SIM LAB - live genetic tuner',
      '',
      '32 parallel matches, one genome each:',
      '  magnusStrength, magnusTermMax (cap),',
      '  spinFlightDecay, brushCoeff,',
      '  launchVyMax, aiSpeed',
      '',
      'per-frame ball physics:',
      '  vy += clamp(spin*|vx|*magnus, ±cap)',
      '  spin *= spinDecay   // bleed in flight',
      '  vy += gravity (' + nf(TableTennisSimScene.GRAVITY, 1, 2) + ')',
      '',
      'fitness = 0.40*stability + 0.20*serveOK',
      '        + 0.20*winBalance + 0.20*rally',
      '',
      'beat → cull worst, breed best',
      'bass → sim speed (x1..x8)',
      'A force gen   X reseed   B panel',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A', 'Force a generation'),
      new ControllerLayout('X', 'Reseed population'),
      new ControllerLayout('B', 'Toggle data panel'),
    ];
  }

  // Sims and evolution step on logic ticks, the pulse and flash by time.
  rendersEveryFrame(): boolean {
    return true;
  }
}

// ════════════════════════════════════════════════════════════════════════════
// TTGenome - the per-game parameter vector the GA evolves. Plain inner class
// (NOT static) so its methods can call Processing's random()/constrain(). The
// factory methods live on TableTennisSimScene (inner classes can't be static).
// ════════════════════════════════════════════════════════════════════════════
export class TTGenome {
  magnusStrength = 0; // [0.02 .. 0.07]   real = 0.045
  magnusTermMax = 0; // [0.04 .. 0.30]   real = 0.10  (must stay < gravity 0.28)
  spinFlightDecay = 0; // [0.95 .. 1.00]   real = 0.98  (1.0 = no decay = runaway)
  brushCoeff = 0; // [0.005 .. 0.05]  real = 0.015
  launchVyMax = 0; // [10 .. 22]       real = 12
  aiSpeed = 0; // [0.20 .. 0.45]   paddle tracking lerp
  fitness = 0;

  copy(): TTGenome {
    const g = new TTGenome();
    g.magnusStrength = this.magnusStrength;
    g.magnusTermMax = this.magnusTermMax;
    g.spinFlightDecay = this.spinFlightDecay;
    g.brushCoeff = this.brushCoeff;
    g.launchVyMax = this.launchVyMax;
    g.aiSpeed = this.aiSpeed;
    g.fitness = this.fitness;
    return g;
  }
  mutate(): TTGenome {
    const g = this.copy();
    g.fitness = 0;
    if (app.random(1) < 0.6) g.magnusStrength = constrain(g.magnusStrength + app.randomGaussian() * 0.008, 0.02, 0.07);
    if (app.random(1) < 0.6) g.magnusTermMax = constrain(g.magnusTermMax + app.randomGaussian() * 0.04, 0.04, 0.3);
    if (app.random(1) < 0.6) g.spinFlightDecay = constrain(g.spinFlightDecay + app.randomGaussian() * 0.01, 0.95, 1.0);
    if (app.random(1) < 0.6) g.brushCoeff = constrain(g.brushCoeff + app.randomGaussian() * 0.006, 0.005, 0.05);
    if (app.random(1) < 0.6) g.launchVyMax = constrain(g.launchVyMax + app.randomGaussian() * 1.5, 10, 22);
    if (app.random(1) < 0.4) g.aiSpeed = constrain(g.aiSpeed + app.randomGaussian() * 0.03, 0.2, 0.45);
    return g;
  }
}

// ════════════════════════════════════════════════════════════════════════════
// TTSimGame - headless port of the TableTennis3D physics (X/Y only). One ball,
// two simple-AI paddles, full serve/rally/scoring, plus stat accumulators the
// GA reads. Self-contained: no PGraphics, no audio.
// ════════════════════════════════════════════════════════════════════════════
export class TTSimGame {
  genome!: TTGenome;

  ballX = 0;

  ballY = 0;

  ballVX = 0;

  ballVY = 0;

  spin = 0;
  readonly ballSpin = new BallSpin();
  // Depth (Z) - purely cosmetic for the 3D Sim Cube (scene 54). Independent of
  // the X/Y physics, so the 2D lab's behaviour and fitness are unaffected.
  ballZ = 0;
  ballVZ = 0;
  leftPaddleZ = 0;
  rightPaddleZ = 0;
  inServeDrop = false;
  serveBounced = false;
  rallyStarted = false;
  leftServes = false;
  lastBounceSide = 0;
  lastHitSide = 0;
  consecutiveBounces = 0;
  rallyCount = 0;
  leftPaddleY = 0;
  rightPaddleY = 0;
  leftPaddleX = 0;
  rightPaddleX = 0;
  prevLeftPaddleY = 0; // for paddle-brush spin
  prevRightPaddleY = 0;
  leftMiss = 0; // AI miss offsets
  rightMiss = 0;
  lastDirSign = 0;
  leftPoints = 0;
  rightPoints = 0;
  pointPauseFrames = 0;
  pointFrames = 0; // watchdog against stuck rallies

  // per-point flags / per-generation accumulators
  moonThisPoint = false;
  faultThisPoint = false;
  pointsPlayed = 0;
  moonPoints = 0;
  faults = 0;
  serverWins = 0;
  receiverWins = 0;
  rallyLenSum = 0;

  constructor(g: TTGenome, seed: number) {
    this.genome = g;
    // alternate which side opens, derived from the seed. (No randomSeed() here -
    // it would reset Processing's GLOBAL RNG and starve every other game/scene.)
    this.leftServes = (seed & 1) === 0;
    this.leftPaddleX = TableTennisSimScene.LHOMEX;
    this.rightPaddleX = TableTennisSimScene.RHOMEX;
    this.leftPaddleY = this.rightPaddleY = TableTennisSimScene.TABLEY - 120;
    this.resetStats();
    this.serve();
  }

  resetStats(): void {
    this.pointsPlayed = this.moonPoints = this.faults = this.serverWins = this.receiverWins = this.rallyLenSum = 0;
  }

  // shorthands
  G(): number {
    return TableTennisSimScene.GRAVITY;
  }
  netX(): number {
    return TableTennisSimScene.NETX;
  }
  tableY(): number {
    return TableTennisSimScene.TABLEY;
  }
  ballR(): number {
    return TableTennisSimScene.BALL_R;
  }
  netH(): number {
    return TableTennisSimScene.NET_H;
  }
  ph(): number {
    return TableTennisSimScene.PADDLE_H;
  }
  pw(): number {
    return TableTennisSimScene.PADDLE_W;
  }

  serve(): void {
    const lhome = TableTennisSimScene.LHOMEX;
    const rhome = TableTennisSimScene.RHOMEX;
    this.leftPaddleX = lhome;
    this.rightPaddleX = rhome;
    const backOffset = app.random(40, 220);
    const paddleX = this.leftServes ? lhome - backOffset : rhome + backOffset;
    this.ballX = paddleX;
    if (this.leftServes) this.leftPaddleX = paddleX;
    else this.rightPaddleX = paddleX;
    this.ballY = this.tableY() - 60 + app.random(-6, 6);
    this.ballVY = app.random(-9, -7);
    const toNetSign = this.netX() > paddleX ? 1 : -1;
    this.ballVX = toNetSign * app.random(0.2, 0.5);
    this.ballZ = app.random(-1, 1) * (TableTennisSimScene.TABLE_DEPTH / 2 - this.ballR() * 2);
    this.ballVZ = 0;
    this.leftPaddleZ = this.rightPaddleZ = 0;
    this.spin = app.random(-0.12, 0.12);
    this.inServeDrop = true;
    this.serveBounced = false;
    this.rallyStarted = false;
    this.lastBounceSide = 0;
    this.lastHitSide = 0;
    this.consecutiveBounces = 0;
    this.rallyCount = 0;
    this.lastDirSign = this.leftServes ? -1 : 1;
    this.moonThisPoint = false;
    this.faultThisPoint = false;
    this.pointFrames = 0;
  }

  reshapeServeLaunch(): void {
    const dir = this.netX() > this.ballX ? 1 : -1;
    this.ballVX = dir * 10.0;
    this.ballVY = 2.0;
  }

  step(): void {
    // ── post-point pause: coast, then serve ─────────────────────────────────
    if (this.pointPauseFrames > 0) {
      this.pointPauseFrames--;
      this.ballVY += this.G();
      this.ballVX *= TableTennisSimScene.DRAG;
      this.ballX += this.ballVX;
      this.ballY += this.ballVY;
      // The table stays solid while the ball coasts: without this a ball that
      // ended the point over the table fell straight through it. Past the
      // table's ends it may still drop to the floor. The point is already
      // scored, so this does not change any fitness numbers.
      const overTable = abs(this.ballX - this.netX()) < TableTennisSimScene.TW / 2;
      if (overTable && this.ballY + this.ballR() > this.tableY() && this.ballVY > 0) {
        this.ballY = this.tableY() - this.ballR();
        this.ballVY *= -0.65;
        this.ballVX *= 0.96;
      }
      if (this.pointPauseFrames === 0) this.serve();
      return;
    }
    this.pointFrames++;
    if (this.pointFrames > 2000) {
      this.awardPoint(app.random(1) < 0.5);
      return;
    } // stuck → break

    // ── serve toss → auto-hit ───────────────────────────────────────────────
    if (this.inServeDrop) {
      this.ballVY += this.G();
      this.ballY += this.ballVY;
      const serveHitY = this.leftServes ? this.leftPaddleY : this.rightPaddleY;
      if (this.ballY >= serveHitY && this.ballVY > 0) {
        const speed = (9 + this.rallyCount * 0.1) * TableTennisSimScene.SPEEDMULT;
        this.ballVX = this.leftServes ? speed : -speed;
        this.ballVY = 8;
        this.inServeDrop = false;
        this.reshapeServeLaunch();
      }
      return;
    }

    this.moveAI();

    // ── normal flight (with the Magnus runaway guard) ───────────────────────
    const magnusTerm = constrain(
      this.spin * abs(this.ballVX) * this.genome.magnusStrength,
      -this.genome.magnusTermMax,
      this.genome.magnusTermMax,
    );
    this.ballVY += magnusTerm;
    this.ballVY += this.G(); // gravity, as in TableTennisScene; the port had left it out
    this.spin *= this.genome.spinFlightDecay;
    this.ballVX *= TableTennisSimScene.DRAG;
    const prevX = this.ballX;
    this.ballX += this.ballVX;
    this.ballY += this.ballVY;
    if (this.ballY < -this.ballR()) this.moonThisPoint = true; // arced above the court top

    // depth (cosmetic; X/Y physics above are untouched so fitness is unchanged)
    this.ballZ += this.ballVZ;
    const halfD = TableTennisSimScene.TABLE_DEPTH / 2 - this.ballR();
    if (this.ballZ > halfD) {
      this.ballZ = halfD;
      this.ballVZ *= -0.65;
    }
    if (this.ballZ < -halfD) {
      this.ballZ = -halfD;
      this.ballVZ *= -0.65;
    }
    this.ballVZ *= 0.994;

    // net collision
    const netTop = this.tableY() - this.netH();
    if (this.ballY + this.ballR() > netTop && this.ballY - this.ballR() < this.tableY()) {
      const crossed = prevX < this.netX() !== this.ballX < this.netX();
      if (crossed) {
        this.ballX = prevX < this.netX() ? this.netX() - this.ballR() - 1 : this.netX() + this.ballR() + 1;
        this.ballVX *= -0.4;
        this.ballVY *= 0.3;
      }
    }

    // table bounce
    if (this.ballY + this.ballR() > this.tableY() && this.ballVY > 0) {
      this.ballY = this.tableY() - this.ballR();
      this.ballVY *= -0.65;
      this.ballVX *= 0.96;
      // Same spin kick as the real game (BallSpin), so the lab tunes what is
      // actually played. Depth is cosmetic here, so no sidespin.
      this.ballSpin.kickOnBounce(this.ballVX, this.ballVY, 0, this.spin, 0);
      this.ballVX = this.ballSpin.kickedForward;
      this.ballVY = this.ballSpin.kickedUp;
      this.spin *= 0.76;
      if (this.onTableBounce()) return; // returns true if a point was awarded
    }
    // ceiling
    if (this.ballY - this.ballR() < 0 && this.ballVY < 0) {
      this.ballY = this.ballR();
      this.ballVY *= -0.75;
    }

    // paddle returns
    if (this.checkPaddle(true, this.leftPaddleX, this.leftPaddleY)) return;
    if (this.checkPaddle(false, this.rightPaddleX, this.rightPaddleY)) return;

    // escaped past a paddle → out
    // Only past the end it is flying toward: a server standing well behind
    // the table is already beyond the line, and used to lose every serve.
    if (this.ballX < TableTennisSimScene.LHOMEX - 80 && this.ballVX < 0) {
      this.awardPoint(this.escapeWinnerLeft(-1));
      return;
    } else if (this.ballX > TableTennisSimScene.RHOMEX + 80 && this.ballVX > 0) {
      this.awardPoint(this.escapeWinnerLeft(1));
      return;
    }
  }

  escapeWinnerLeft(escapedSide: number): boolean {
    const landedOnEscapeSide = this.lastBounceSide === escapedSide;
    if (landedOnEscapeSide) return escapedSide === 1;
    return escapedSide === -1;
  }

  // returns true if a point was awarded (caller bails)
  onTableBounce(): boolean {
    const side = this.ballX < this.netX() ? -1 : 1;
    if (!this.serveBounced) {
      const serverSide = this.leftServes ? -1 : 1;
      if (side !== serverSide) {
        this.faultThisPoint = true;
        this.awardPoint(!this.leftServes);
        return true;
      }
      const vy = -sqrt(2 * this.G() * (this.netH() + 70));
      const tApex = -vy / this.G();
      const distToNet = abs(this.netX() - this.ballX);
      const vx = constrain(distToNet / tApex, 6, 18);
      const dir = this.netX() > this.ballX ? 1 : -1;
      this.ballVY = vy;
      this.ballVX = dir * vx;
      this.serveBounced = true;
      return false;
    }
    if (!this.rallyStarted) {
      const opp = this.leftServes ? 1 : -1;
      if (side === opp) {
        this.rallyStarted = true;
        this.lastBounceSide = side;
        this.consecutiveBounces = 1;
      } else {
        this.faultThisPoint = true;
        this.awardPoint(!this.leftServes);
        return true;
      }
      return false;
    }
    if (this.lastBounceSide === 0) {
      if (side === this.lastHitSide) {
        this.awardPoint(this.lastHitSide > 0);
        return true;
      }
      this.lastBounceSide = side;
      this.consecutiveBounces = 1;
    } else if (side === this.lastBounceSide) {
      this.consecutiveBounces++;
      if (this.consecutiveBounces >= 2) {
        this.awardPoint(side > 0);
        return true;
      }
    } else {
      this.lastBounceSide = side;
      this.consecutiveBounces = 1;
    }
    return false;
  }

  checkPaddle(isLeft: boolean, px: number, py: number): boolean {
    if (isLeft && this.ballVX >= 0) return false;
    if (!isLeft && this.ballVX <= 0) return false;
    if (abs(this.ballX - px) > this.pw() / 2 + this.ballR() + 6) return false;
    if (abs(this.ballY - py) > this.ph() / 2 + this.ballR() + 4) return false;

    // Table tennis, not volleyball: the ball must bounce once on your own side
    // before you may hit it (the serve included). Until then the paddle lets it
    // go by; a ball that flies past the table unbounced is out, which the
    // escape check below scores against whoever hit it.
    if (!this.mayHit(isLeft)) return false;
    const hitPos = constrain((this.ballY - py) / (this.ph() / 2), -1, 1);
    const power = app.random(6, 13);
    const speedMod = app.random(0.88, 1.14);
    const cap = 22 * TableTennisSimScene.SPEEDMULT;
    const newSpeed = constrain(
      (abs(this.ballVX) * speedMod + power * 0.3) * TableTennisSimScene.SPEEDMULT,
      6 * TableTennisSimScene.SPEEDMULT,
      cap,
    );
    this.ballVX = isLeft ? newSpeed : -newSpeed;
    this.ballVY = this.aimedLaunchVY(isLeft, newSpeed, hitPos);
    const paddleVY = isLeft ? this.leftPaddleY - this.prevLeftPaddleY : this.rightPaddleY - this.prevRightPaddleY;
    this.spin = constrain(hitPos * 0.1 - paddleVY * this.genome.brushCoeff + app.random(-0.04, 0.04), -0.4, 0.4);
    this.ballVZ += (this.ballZ - (isLeft ? this.leftPaddleZ : this.rightPaddleZ)) * 0.05 + app.random(-1.5, 1.5); // depth spread
    this.rallyCount++;
    this.lastHitSide = isLeft ? -1 : 1;
    this.lastBounceSide = 0;
    this.consecutiveBounces = 0;
    return false;
  }

  // Players aim: pick a spot in the far half and the up-speed whose arc lands
  // there, then slow the shot until that arc clears the net. Random up-speeds
  // sent most shots flat into the net. Spin, drag and the paddle-face (hitPos)
  // still scatter it, and launchVyMax still caps it, so shots can still miss.
  readonly AIM_NEAREST = 0.25; // of the far half, from the net
  readonly AIM_FARTHEST = 0.92;
  readonly NET_CLEARANCE = 18; // px above the tape the arc aims for
  readonly SLOWEST_AIMED_SHOT = 5;
  aimedLaunchVY(isLeft: boolean, speed: number, hitPos: number): number {
    const direction = isLeft ? 1 : -1;
    const halfTable = TableTennisSimScene.TW / 2;
    const targetX = this.netX() + direction * halfTable * app.random(this.AIM_NEAREST, this.AIM_FARTHEST);
    const surface = this.tableY() - this.ballR();
    const clearHeight = this.tableY() - this.netH() - this.ballR() - this.NET_CLEARANCE;
    let launchVY = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      const flightTicks = abs(targetX - this.ballX) / speed;
      // y(t) = ballY + vy t + G t^2 / 2 reaches the table surface at flightTicks
      launchVY = (surface - this.ballY - 0.5 * this.G() * flightTicks * flightTicks) / flightTicks;
      const netTicks = abs(this.netX() - this.ballX) / speed;
      const heightAtNet = this.ballY + launchVY * netTicks + 0.5 * this.G() * netTicks * netTicks;
      if (heightAtNet < clearHeight || speed <= this.SLOWEST_AIMED_SHOT) break;
      speed = max(this.SLOWEST_AIMED_SHOT, speed * 0.8);
      this.ballVX = direction * speed;
    }
    return constrain(launchVY + hitPos * 1.5, -this.genome.launchVyMax, 2);
  }

  // True once the ball has bounced on this player's side since the other hit it.
  mayHit(isLeft: boolean): boolean {
    return this.rallyStarted && this.lastBounceSide === (isLeft ? -1 : 1);
  }

  moveAI(): void {
    this.prevLeftPaddleY = this.leftPaddleY;
    this.prevRightPaddleY = this.rightPaddleY;
    this.leftPaddleZ += (this.ballZ - this.leftPaddleZ) * 0.12; // paddles track the ball in depth
    this.rightPaddleZ += (this.ballZ - this.rightPaddleZ) * 0.12;
    const restY = this.tableY() - 120;
    const yMin = this.ph() / 2;
    const yMax = this.tableY() - this.ph() / 2 - 4;

    // refresh miss offsets when the ball reverses direction
    const dir = this.ballVX < 0 ? -1 : 1;
    if (dir !== this.lastDirSign) {
      const MISS = 0.1; // 10% of approaches get a big miss → keeps points ending
      this.leftMiss = app.random(1) < MISS ? app.random(-1, 1) * this.ph() * 1.4 : app.random(-this.ph() * 0.12, this.ph() * 0.12);
      this.rightMiss = app.random(1) < MISS ? app.random(-1, 1) * this.ph() * 1.4 : app.random(-this.ph() * 0.12, this.ph() * 0.12);
      this.lastDirSign = dir;
    }
    // Wait at the ready height until the ball has bounced on your side, then
    // go for it: chasing it through the air is what made them volley.
    const lt = this.ballVX < 0 && this.mayHit(true) ? this.ballY + this.leftMiss : restY;
    const rt = this.ballVX > 0 && this.mayHit(false) ? this.ballY + this.rightMiss : restY;
    this.leftPaddleY += (constrain(lt, yMin, yMax) - this.leftPaddleY) * this.genome.aiSpeed;
    this.rightPaddleY += (constrain(rt, yMin, yMax) - this.rightPaddleY) * this.genome.aiSpeed;
    // step paddles toward home X (servers stand back; otherwise rest at home)
    this.leftPaddleX += (TableTennisSimScene.LHOMEX - this.leftPaddleX) * 0.15;
    this.rightPaddleX += (TableTennisSimScene.RHOMEX - this.rightPaddleX) * 0.15;
  }

  awardPoint(leftScored: boolean): void {
    if (leftScored) this.leftPoints++;
    else this.rightPoints++;
    const serverScored = this.leftServes === leftScored;
    this.pointsPlayed++;
    if (serverScored) this.serverWins++;
    else this.receiverWins++;
    if (this.moonThisPoint) this.moonPoints++;
    if (this.faultThisPoint) this.faults++;
    this.rallyLenSum += this.rallyCount;
    if (this.leftPoints >= 11 || this.rightPoints >= 11) {
      this.leftPoints = this.rightPoints = 0;
    } // new game
    this.leftServes = !this.leftServes; // alternate serve
    this.pointPauseFrames = 40; // brief coast before next serve
  }

  // ── fitness (stability + realism), 0..1 ─────────────────────────────────────
  fitness(): number {
    if (this.pointsPlayed === 0) return 0;
    const moonRate = this.moonPoints / this.pointsPlayed; // want 0
    const faultRate = this.faults / this.pointsPlayed; // want low
    const avgRally = this.rallyLenSum / this.pointsPlayed;
    const balance = abs(this.serverWins - this.receiverWins) / this.pointsPlayed; // 0 = even
    const stability = 1 - moonRate;
    const serveOK = 1 - constrain(faultRate, 0, 1);
    const balanceS = 1 - balance;
    const rallyS = constrain(avgRally / 6.0, 0, 1); // ~6 hits = human-ish
    return 0.4 * stability + 0.2 * serveOK + 0.2 * balanceS + 0.2 * rallyS;
  }

  // running fitness for the live cell tint (cheap proxy before a full gen)
  liveFitness(): number {
    return this.pointsPlayed === 0 ? 0.5 : this.fitness();
  }
}
