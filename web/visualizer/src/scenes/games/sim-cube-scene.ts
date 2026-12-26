import { app } from '../../core/app';
import { Controller } from '../../core/controller';
import { ControllerLayout } from '../../core/controller-layout';
import { TUNED_AT_FPS, ease, newTick, sceneSeconds, stepAt60 } from '../../core/frame-clock';
import { IScene } from '../../core/i-scene';
import { handleParamKey } from '../../core/param-router';
import { SceneParam } from '../../core/scene-param';
import {
  CLOSE,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  LEFT,
  PGraphics,
  PI,
  QUAD,
  RGB,
  TOP,
  abs,
  constrain,
  cos,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  round,
  sin,
} from '../../processing/index';
import { TTGenome, TTSimGame, TableTennisSimScene } from './table-tennis-sim-scene';

/**
 * SimCubeScene (scene 54) - "Sim Cube"
 *
 * The Sim Lab (scene 53) laid out in 3D: many headless table-tennis matches
 * (TTSimGame), one at each cell of a cube-shaped lattice, floating as little
 * mini-court cards. Same genetic tuner as the 2D lab - each card is tinted by
 * fitness (red = unstable/moon, green = clean) and the population evolves on
 * each beat.
 *
 * Purely a visual sibling of scene 53 - it does NOT write tt_genome.cfg (the 2D
 * lab stays the canonical trainer so the two can't fight over the file).
 *
 * Two views (B / 'v' to toggle):
 *   CUBE - the lattice of mini-courts in a rotating cube
 *   LADDER - king-of-the-hill: genomes sorted by fitness, fittest on top,
 *            gliding to new slots each generation so you watch selection happen
 *
 * Audio:   bass → sim speed (x1..x8)   beat → advance a generation
 * Control: RStick / mouse-drag → orbit   LStick Y → zoom   Y → toggle auto-spin
 *          A force gen   X reseed   B switch view   RT/LT grow/shrink lattice
 *
 * Lattice size is live: the "Lattice / side" knob (triggers, keyboard +/-, or
 * the web slider) sets the cells-per-side, so the population scales from 1 sim
 * (side 1) up to 512 (side 8). Push a fast machine high; tame an old laptop low.
 */
export class SimCubeScene extends IScene {
  // ── Population & evolution ────────────────────────────────────────────────
  static readonly MAX_LATTICE_SIDE = 8; // 8×8×8 = 512 sims (the ceiling)
  static readonly DEFAULT_LATTICE_SIDE = 3; // sane default: 27 sims
  static readonly ELITE_COUNT = 7; // top genomes that survive a generation
  static readonly MIN_STEPS_PER_GEN = 240; // don't evolve before this many sim steps
  static readonly MAX_STEPS_PER_GEN = 1400; // force a generation after this many
  static readonly MAX_SPEED_MULTIPLIER = 8; // loudest bass runs the sims this much faster

  // ── Camera ────────────────────────────────────────────────────────────────
  static readonly CAMERA_DISTANCE_FACTOR = 1.25; // × screen height × zoom
  static readonly FIELD_OF_VIEW = PI / 3.0;
  static readonly NEAR_CLIP = 10;
  static readonly FAR_CLIP = 30000;
  static readonly MIN_ZOOM = 0.4; // closest dolly-in
  static readonly MAX_ZOOM = 3.0; // farthest dolly-out
  static readonly ZOOM_SPEED = 0.03;
  static readonly ORBIT_TURN_SPEED = 0.05; // left/right look
  static readonly ORBIT_TILT_SPEED = 0.04; // up/down look
  static readonly MAX_TILT = 1.4; // radians, up or down
  static readonly AUTO_SPIN_SPEED = 0.004; // idle turntable speed
  static readonly AUTO_SPIN_BEAT_KICK = 0.01; // extra spin on a beat
  static readonly STICK_DEADZONE = 0.15; // ignore tiny stick wobble
  static readonly TRIGGER_PRESS_LEVEL = 0.5; // counts as a trigger "click"
  static readonly SPHERE_SMOOTHNESS = 8; // sphereDetail for the balls

  // ── Cube view layout (fractions of screen height) ─────────────────────────
  static readonly CUBE_SPREAD = 0.68; // far corner-to-corner spread
  static readonly CARD_TO_CELL_RATIO = 0.647; // court width vs cell spacing
  static readonly LONE_CARD_WIDTH = 0.22; // court width when there's a single sim
  static readonly LONE_CELL_PITCH = 0.34; // cell pitch when there's a single sim

  // ── Ladder view layout ────────────────────────────────────────────────────
  static readonly LADDER_WIDTH = 1.7; // horizontal spread (× height)
  static readonly LADDER_HEIGHT = 1.3; // vertical fitness axis (× height)
  static readonly LADDER_CARD_MAX_WIDTH = 0.16; // cap a card's width (× height)
  static readonly LADDER_CARD_TO_COLUMN = 0.85; // card width vs column spacing
  static readonly CARD_GLIDE_SPEED = 0.12; // how fast cards slide to new slots

  // Camera starting pose for each view.
  static readonly CUBE_START_TURN = 0.6;
  static readonly CUBE_START_TILT = 0.45;
  static readonly LADDER_START_TURN = 0.0;
  static readonly LADDER_START_TILT = 0.22;

  // ── Legal-play box proportions (fractions of the cell pitch) ──────────────
  // Real table tennis: the table is only ~76 cm tall but the ceiling is 4–5 m,
  // so the table sits LOW in the play volume - far more head-room than
  // floor-room (about 4.5 to 1). The table is drawn at the box's local y=0, and
  // up is the −y direction, so the ceiling reaches much further than the floor.
  static readonly BOX_HALF_WIDTH = 0.45; // half the box width on X and Z
  static readonly CEILING_HEIGHT = 0.45; // table → ceiling (up)
  static readonly FLOOR_DEPTH = 0.1; // table → floor  (down), ~1/4.5 of ceiling

  // The play boxes are just a faint hint, not the focus. Their line opacity
  // fades as the lattice fills up, so a packed cube doesn't become a wall of
  // wireframe. (Opacity is 0..255; lower = more see-through.)
  static readonly BOX_LINE_WEIGHT = 1.0;
  static readonly BOX_OPACITY_FEW = 70; // opacity for a small population
  static readonly BOX_OPACITY_PACKED = 16; // opacity once the cube is packed
  static readonly BOX_FADE_START_SIMS = 27; // at/under this many sims: boldest
  static readonly BOX_FADE_END_SIMS = 343; // at/over this many sims: faintest

  // ── Visual effect tuning ──────────────────────────────────────────────────
  static readonly BEAT_FLASH_FADE = 0.08; // how fast the beat flash decays
  readonly EVOLVE_PULSE_SECONDS = 8 / TUNED_AT_FPS; // green pulse length after a generation (8 frames at 60 fps)
  static readonly EVOLVE_PULSE_GLOW = 60; // extra brightness during that pulse
  static readonly BALL_SIZE_BOOST = 1.4; // draw balls a bit bigger so they read
  static readonly MIN_DRAWN_SIZE = 2; // never draw a shape smaller than this

  // ── HUD ───────────────────────────────────────────────────────────────────
  static readonly HUD_TEXT_FACTOR = 0.022; // text height vs screen height
  static readonly HUD_TEXT_MIN = 12;
  static readonly HUD_TEXT_MAX = 26;
  static readonly HUD_MARGIN_X = 18;
  static readonly HUD_MARGIN_Y = 14;

  // ── State ─────────────────────────────────────────────────────────────────
  latticeSizeKnob = new SceneParam('grid', 'Lattice / side', 1, SimCubeScene.MAX_LATTICE_SIDE, SimCubeScene.DEFAULT_LATTICE_SIDE);
  params: SceneParam[] = [this.latticeSizeKnob];
  latticeSide = SimCubeScene.DEFAULT_LATTICE_SIDE; // cells along one edge of the cube
  populationSize = this.latticeSide * this.latticeSide * this.latticeSide;

  games: TTSimGame[] = new Array<TTSimGame>(this.populationSize).fill(null);
  bestGenome!: TTGenome;
  bestFitness = -1;
  generation = 0;
  stepsThisGen = 0;

  orbitTurn = SimCubeScene.CUBE_START_TURN; // left/right camera angle
  orbitTilt = SimCubeScene.CUBE_START_TILT; // up/down camera angle
  zoom = 1.0; // 1 = default camera distance
  autoSpin = true;
  beatFlash = 0;
  lastEvolveSeconds = -this.EVOLVE_PULSE_SECONDS; // sceneSeconds() of the last generation

  // view mode
  static readonly VIEW_CUBE = 0;
  static readonly VIEW_LADDER = 1;
  view = SimCubeScene.VIEW_CUBE;
  ladderX!: Float32Array; // smoothed ladder slot per game index
  ladderY!: Float32Array;
  ladderSnapped = false; // snap cards on first ladder frame, glide after
  leftTriggerWasDown = false;
  rightTriggerWasDown = false;

  onEnter(): void {
    this.reseed();
    this.lastEvolveSeconds = -this.EVOLVE_PULSE_SECONDS;
  }
  onExit(): void {}

  // Resize the lattice to the given cells-per-side (allocates the game array and
  // ladder buffers); does not seed the population.
  resizeLattice(cellsPerSide: number): void {
    this.latticeSide = constrain(cellsPerSide, 1, SimCubeScene.MAX_LATTICE_SIDE);
    this.populationSize = this.latticeSide * this.latticeSide * this.latticeSide;
    if (this.games == null || this.games.length !== this.populationSize) {
      this.games = new Array<TTSimGame>(this.populationSize).fill(null);
      this.ladderX = new Float32Array(this.populationSize);
      this.ladderY = new Float32Array(this.populationSize);
      this.ladderSnapped = false;
    }
  }

  // Build a genome from its six tuning numbers. (The 2D lab owns its own copy of
  // this; inner classes can't share static helpers, so this tiny duplicate keeps
  // the scene self-contained.)
  makeGenome(
    magnusStrength: number,
    magnusTermMax: number,
    spinFlightDecay: number,
    brushCoeff: number,
    launchVyMax: number,
    aiSpeed: number,
  ): TTGenome {
    const genome = new TTGenome();
    genome.magnusStrength = magnusStrength;
    genome.magnusTermMax = magnusTermMax;
    genome.spinFlightDecay = spinFlightDecay;
    genome.brushCoeff = brushCoeff;
    genome.launchVyMax = launchVyMax;
    genome.aiSpeed = aiSpeed;
    return genome;
  }

  randomGenome(): TTGenome {
    return this.makeGenome(
      app.random(0.02, 0.07),
      app.random(0.04, 0.3),
      app.random(0.95, 1.0),
      app.random(0.005, 0.05),
      app.random(10, 22),
      app.random(0.2, 0.45),
    );
  }

  // Arbitrary-but-fixed seeds so each match starts with deterministic variety.
  startingSeed(index: number): number {
    return index * 6151 + 17;
  }
  childSeed(index: number): number {
    return (((Math.imul(index, 99991) + this.generation * 13) | 0) + 3) | 0;
  }

  // Fill the population with a fresh set of genomes. The first two slots are the
  // canonical tuned / "always moons" pair when the lattice is big enough.
  seedPopulation(): void {
    for (let i = 0; i < this.populationSize; i++) {
      let genome: TTGenome;
      if (i === 0) genome = this.makeGenome(0.045, 0.1, 0.98, 0.015, 12, 0.34);
      else if (i === 1 && this.populationSize > 1) genome = this.makeGenome(0.045, 9.99, 1.0, 0.03, 16, 0.34);
      else genome = this.randomGenome();
      // tuned
      // moony
      this.games[i] = new TTSimGame(genome, this.startingSeed(i));
    }
  }

  reseed(): void {
    this.resizeLattice(round(this.latticeSizeKnob.value));
    this.seedPopulation();
    this.generation = 0;
    this.stepsThisGen = 0;
    this.bestGenome = null;
    this.bestFitness = -1;
  }

  drawScene(pg: PGraphics): void {
    pg.colorMode(RGB, 255);

    // ── live lattice resize (knob / triggers / web slider) ──────────────────
    const requestedSide = round(this.latticeSizeKnob.value);
    if (requestedSide !== this.latticeSide) {
      this.resizeLattice(requestedSide);
      this.seedPopulation();
      this.generation = 0;
      this.stepsThisGen = 0; // bestGenome persists across a resize
    }

    // ── advance the sims (louder bass = faster) ─────────────────────────────
    // Sims and the genetic tuner step on 60 Hz logic ticks only, so matches,
    // fitness and generation timing stay exactly as tuned at any frame rate.
    const simStepsThisFrame = 1 + round(constrain(app.analyzer.bass, 0, 1) * (SimCubeScene.MAX_SPEED_MULTIPLIER - 1));
    if (newTick()) {
      for (let step = 0; step < simStepsThisFrame; step++) {
        for (let i = 0; i < this.populationSize; i++) this.games[i].step();
        this.stepsThisGen++;
      }
    }

    const onBeat = app.audio.beat.isOnset() && newTick();
    if (onBeat) this.beatFlash = 1.0;
    this.beatFlash = lerp(this.beatFlash, 0, ease(SimCubeScene.BEAT_FLASH_FADE));
    if (
      newTick() &&
      ((onBeat && this.stepsThisGen >= SimCubeScene.MIN_STEPS_PER_GEN) || this.stepsThisGen >= SimCubeScene.MAX_STEPS_PER_GEN)
    )
      this.evolve();

    if (this.autoSpin && this.view === SimCubeScene.VIEW_CUBE)
      this.orbitTurn += stepAt60(SimCubeScene.AUTO_SPIN_SPEED + this.beatFlash * SimCubeScene.AUTO_SPIN_BEAT_KICK);

    // ── 3D camera orbiting the centre (shared by both views) ────────────────
    pg.background(6, 8, 12);
    const centerX = pg.width / 2.0;
    const centerY = pg.height / 2.0;
    const centerZ = 0;
    const cameraDistance = pg.height * SimCubeScene.CAMERA_DISTANCE_FACTOR * this.zoom;
    const cameraX = centerX + cameraDistance * cos(this.orbitTilt) * sin(this.orbitTurn);
    const cameraY = centerY - cameraDistance * sin(this.orbitTilt);
    const cameraZ = centerZ + cameraDistance * cos(this.orbitTilt) * cos(this.orbitTurn);
    pg.camera(cameraX, cameraY, cameraZ, centerX, centerY, centerZ, 0, 1, 0);
    pg.perspective(SimCubeScene.FIELD_OF_VIEW, pg.width / pg.height, SimCubeScene.NEAR_CLIP, SimCubeScene.FAR_CLIP);
    pg.hint(ENABLE_DEPTH_TEST);
    pg.lights();
    pg.sphereDetail(SimCubeScene.SPHERE_SMOOTHNESS);

    if (this.view === SimCubeScene.VIEW_CUBE) this.drawCubeView(pg, centerX, centerY, centerZ);
    else this.drawLadderView(pg, centerX, centerY, centerZ);

    this.drawHud(pg, simStepsThisFrame);
  }

  // ── CUBE view: the lattice of mini-courts ──────────────────────────────────
  drawCubeView(pg: PGraphics, centerX: number, centerY: number, centerZ: number): void {
    // The lattice keeps the same screen footprint at any size: `spread` is the
    // far corner-to-corner distance and the cards shrink to fit between cells.
    const spread = pg.height * SimCubeScene.CUBE_SPREAD;
    const cellSpacing = this.latticeSide > 1 ? spread / (this.latticeSide - 1) : 0;
    const cardWidth = this.latticeSide > 1 ? cellSpacing * SimCubeScene.CARD_TO_CELL_RATIO : pg.height * SimCubeScene.LONE_CARD_WIDTH;
    const worldScale = cardWidth / TableTennisSimScene.VW; // virtual court units → world
    const centerCell = (this.latticeSide - 1) / 2.0; // index of the middle cell

    // Legal-play box, bounded by the cell spacing so it never bleeds into a
    // neighbour. With a single sim there's no spacing, so fall back to a size
    // relative to the court.
    const cellPitch = this.latticeSide > 1 ? cellSpacing : pg.height * SimCubeScene.LONE_CELL_PITCH;
    const boxWidth = cellPitch * SimCubeScene.BOX_HALF_WIDTH * 2;
    const boxHeight = cellPitch * (SimCubeScene.CEILING_HEIGHT + SimCubeScene.FLOOR_DEPTH);
    const boxCenterY = (cellPitch * (SimCubeScene.FLOOR_DEPTH - SimCubeScene.CEILING_HEIGHT)) / 2; // negative = shifted up

    pg.pushMatrix();
    pg.translate(centerX, centerY, centerZ);

    // Faint outer hull - built from the SAME box geometry as the cells, so a
    // green box can never poke outside it: the spread across cells plus one box
    // on each face, sharing the box's upward offset.
    pg.noFill();
    pg.stroke(40, 60, 80, 90);
    pg.strokeWeight(1);
    pg.pushMatrix();
    pg.translate(0, boxCenterY, 0);
    pg.box(spread + boxWidth, spread + boxHeight, spread + boxWidth);
    pg.popMatrix();

    for (let i = 0; i < this.populationSize; i++) {
      const column = i % this.latticeSide; // x
      const row = int(i / this.latticeSide) % this.latticeSide; // y
      const layer = int(i / (this.latticeSide * this.latticeSide)); // z
      pg.pushMatrix();
      pg.translate((column - centerCell) * cellSpacing, (row - centerCell) * cellSpacing, (layer - centerCell) * cellSpacing);
      this.drawMiniCourt(pg, this.games[i], worldScale, boxWidth, boxHeight, boxCenterY);
      pg.popMatrix();
    }
    pg.popMatrix();
  }

  // ── LADDER view: king-of-the-hill. Sort by fitness, put each genome on a
  // vertical axis (fittest at top), spread along the bottom by rank. Each frame
  // the cards glide toward their new slot, so when evolve() reshuffles the
  // ranking you SEE winners climb and losers sink + dissolve into children. ──
  drawLadderView(pg: PGraphics, centerX: number, centerY: number, centerZ: number): void {
    const ranking = this.indexesSortedByFitness();
    const ladderWidth = pg.height * SimCubeScene.LADDER_WIDTH;
    const ladderHeight = pg.height * SimCubeScene.LADDER_HEIGHT;
    const columnSpacing = ladderWidth / max(1, this.populationSize);
    const cardWidth = min(pg.height * SimCubeScene.LADDER_CARD_MAX_WIDTH, columnSpacing * SimCubeScene.LADDER_CARD_TO_COLUMN);
    const worldScale = cardWidth / TableTennisSimScene.VW;

    const cellPitch = columnSpacing; // box bounded by its column
    const boxWidth = cellPitch * SimCubeScene.BOX_HALF_WIDTH * 2;
    const boxHeight = cellPitch * (SimCubeScene.CEILING_HEIGHT + SimCubeScene.FLOOR_DEPTH);
    const boxCenterY = (cellPitch * (SimCubeScene.FLOOR_DEPTH - SimCubeScene.CEILING_HEIGHT)) / 2;

    const halfWidth = ladderWidth / 2;
    const halfHeight = ladderHeight / 2;

    pg.pushMatrix();
    pg.translate(centerX, centerY, centerZ);

    // Faint rails marking the best (top) and worst (bottom) fitness levels.
    pg.stroke(40, 70, 90, 110);
    pg.strokeWeight(1);
    pg.line(-halfWidth, -halfHeight, 0, halfWidth, -halfHeight, 0); // fitness 1 (top)
    pg.line(-halfWidth, halfHeight, 0, halfWidth, halfHeight, 0); // fitness 0 (bottom)

    for (let rank = 0; rank < this.populationSize; rank++) {
      const gameIndex = ranking[rank];
      const fitness = constrain(this.games[gameIndex].liveFitness(), 0, 1);
      const rankFraction = this.populationSize > 1 ? rank / (this.populationSize - 1) : 0;
      const targetX = lerp(-halfWidth, halfWidth, rankFraction);
      const targetY = lerp(halfHeight, -halfHeight, fitness); // higher fitness = higher up

      if (!this.ladderSnapped) {
        this.ladderX[gameIndex] = targetX;
        this.ladderY[gameIndex] = targetY;
      } else {
        this.ladderX[gameIndex] = lerp(this.ladderX[gameIndex], targetX, ease(SimCubeScene.CARD_GLIDE_SPEED));
        this.ladderY[gameIndex] = lerp(this.ladderY[gameIndex], targetY, ease(SimCubeScene.CARD_GLIDE_SPEED));
      }
      pg.pushMatrix();
      pg.translate(this.ladderX[gameIndex], this.ladderY[gameIndex], 0);
      this.drawMiniCourt(pg, this.games[gameIndex], worldScale, boxWidth, boxHeight, boxCenterY);
      pg.popMatrix();
    }
    this.ladderSnapped = true;
    pg.popMatrix();
  }

  // Game indexes sorted best fitness first (selection sort - population ≤ 512).
  indexesSortedByFitness(): number[] {
    const ranking: number[] = new Array<number>(this.populationSize).fill(null);
    const fitness: Float32Array = new Float32Array(this.populationSize);
    for (let i = 0; i < this.populationSize; i++) {
      ranking[i] = i;
      fitness[i] = this.games[i].liveFitness();
    }
    for (let i = 0; i < this.populationSize; i++)
      for (let j = i + 1; j < this.populationSize; j++)
        if (fitness[ranking[j]] > fitness[ranking[i]]) {
          const swap = ranking[i];
          ranking[i] = ranking[j];
          ranking[j] = swap;
        }
    return ranking;
  }

  // Net look, in virtual court units (the court is 1920 wide).
  static readonly NET_THICKNESS = 6;
  static readonly NET_TAPE_HEIGHT = 12;
  static readonly NET_OVERHANG = 30;
  static readonly NET_MESH_GREY = 150;
  static readonly NET_MESH_OPACITY = 200;

  // One mini 3D court in the current local frame. Layout: the table surface sits
  // at local y=0, the net at local x=0, and the table's depth runs along z. All
  // sizes are baked in with `worldScale` (we never call pg.scale(), which would
  // balloon the stroke weight in P3D). boxWidth/boxHeight are the full size of
  // the legal-play box and boxCenterY shifts it up so the table sits low in it.
  drawMiniCourt(pg: PGraphics, game: TTSimGame, worldScale: number, boxWidth: number, boxHeight: number, boxCenterY: number): void {
    const fitness = constrain(game.liveFitness(), 0, 1);
    const sinceEvolve = sceneSeconds() - this.lastEvolveSeconds;
    const pulse = sinceEvolve >= 0 && sinceEvolve < this.EVOLVE_PULSE_SECONDS ? SimCubeScene.EVOLVE_PULSE_GLOW : 0;

    const netX = TableTennisSimScene.NETX;
    const tableY = TableTennisSimScene.TABLEY;
    const halfDepth = TableTennisSimScene.TABLE_DEPTH / 2;
    const leftHomeX = TableTennisSimScene.LHOMEX;
    const rightHomeX = TableTennisSimScene.RHOMEX;
    const netHeight = TableTennisSimScene.NET_H;
    const ballRadius = TableTennisSimScene.BALL_R;
    const paddleHeight = TableTennisSimScene.PADDLE_H;
    const paddleWidth = TableTennisSimScene.PADDLE_W;
    const paddleDepth = TableTennisSimScene.PADDLE_Z;

    // Fitness-tinted legal-play box (red = unstable/moon, green = clean). The
    // table (y=0) sits low in it - short floor gap, tall head-room. Kept mostly
    // see-through (and fainter the more cells there are) so it doesn't distract.
    const boxOpacity = constrain(
      map(
        this.populationSize,
        SimCubeScene.BOX_FADE_START_SIMS,
        SimCubeScene.BOX_FADE_END_SIMS,
        SimCubeScene.BOX_OPACITY_FEW,
        SimCubeScene.BOX_OPACITY_PACKED,
      ),
      SimCubeScene.BOX_OPACITY_PACKED,
      SimCubeScene.BOX_OPACITY_FEW,
    );
    pg.noFill();
    pg.strokeWeight(SimCubeScene.BOX_LINE_WEIGHT);
    pg.stroke(255 * (1 - fitness), 200 * fitness + 40 + pulse, 60 * fitness + pulse * 0.5, boxOpacity);
    pg.pushMatrix();
    pg.translate(0, boxCenterY, 0);
    pg.box(boxWidth, boxHeight, boxWidth);
    pg.popMatrix();

    // Table surface (a flat quad at local y=0).
    pg.fill(18, 70, 36);
    pg.stroke(120, 200, 140, 120);
    pg.strokeWeight(1);
    pg.beginShape(QUAD);
    pg.vertex((leftHomeX - netX) * worldScale, 0, -halfDepth * worldScale);
    pg.vertex((rightHomeX - netX) * worldScale, 0, -halfDepth * worldScale);
    pg.vertex((rightHomeX - netX) * worldScale, 0, halfDepth * worldScale);
    pg.vertex((leftHomeX - netX) * worldScale, 0, halfDepth * worldScale);
    pg.endShape(CLOSE);

    // Net across the depth at x=0. A flat sheet vanished whenever the orbit
    // looked along it (many cards at once), so it has thickness, a solid mesh
    // and a white top tape like a real net: visible from every angle.
    const netThickness = SimCubeScene.NET_THICKNESS * worldScale;
    const tapeHeight = SimCubeScene.NET_TAPE_HEIGHT * worldScale;
    const netDepth = (halfDepth + SimCubeScene.NET_OVERHANG) * 2 * worldScale;
    pg.noStroke();
    pg.fill(SimCubeScene.NET_MESH_GREY, SimCubeScene.NET_MESH_GREY, SimCubeScene.NET_MESH_GREY + 20, SimCubeScene.NET_MESH_OPACITY);
    this.drawBoxAt(pg, 0, -(netHeight * worldScale - tapeHeight) / 2, 0, netThickness, netHeight * worldScale - tapeHeight, netDepth);
    pg.fill(245, 248, 255);
    this.drawBoxAt(pg, 0, -netHeight * worldScale + tapeHeight / 2, 0, netThickness * 1.6, tapeHeight, netDepth);

    // Paddles.
    pg.noStroke();
    pg.fill(90, 170, 255);
    this.drawBoxAt(
      pg,
      (game.leftPaddleX - netX) * worldScale,
      (game.leftPaddleY - tableY) * worldScale,
      game.leftPaddleZ * worldScale,
      paddleWidth * worldScale,
      paddleHeight * worldScale,
      paddleDepth * worldScale,
    );
    pg.fill(255, 130, 90);
    this.drawBoxAt(
      pg,
      (game.rightPaddleX - netX) * worldScale,
      (game.rightPaddleY - tableY) * worldScale,
      game.rightPaddleZ * worldScale,
      paddleWidth * worldScale,
      paddleHeight * worldScale,
      paddleDepth * worldScale,
    );

    // Ball - turns red and pins to the table top when it "moons" (flies off).
    const drawnBallY = constrain(game.ballY, -ballRadius, TableTennisSimScene.VH);
    const mooned = game.ballY < -ballRadius;
    pg.fill(mooned ? app.g.color(255, 60, 60) : app.g.color(255, 250, 200));
    this.drawSphereAt(
      pg,
      (game.ballX - netX) * worldScale,
      (drawnBallY - tableY) * worldScale,
      game.ballZ * worldScale,
      ballRadius * worldScale * SimCubeScene.BALL_SIZE_BOOST,
    );
  }

  drawBoxAt(pg: PGraphics, x: number, y: number, z: number, w: number, h: number, d: number): void {
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.box(max(SimCubeScene.MIN_DRAWN_SIZE, w), max(SimCubeScene.MIN_DRAWN_SIZE, h), max(SimCubeScene.MIN_DRAWN_SIZE, d));
    pg.popMatrix();
  }
  drawSphereAt(pg: PGraphics, x: number, y: number, z: number, radius: number): void {
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.sphere(max(SimCubeScene.MIN_DRAWN_SIZE, radius));
    pg.popMatrix();
  }

  drawHud(pg: PGraphics, simStepsThisFrame: number): void {
    pg.hint(DISABLE_DEPTH_TEST);
    pg.camera();
    pg.perspective();
    pg.noLights();
    pg.textAlign(LEFT, TOP);
    pg.fill(60, 230, 120);
    pg.textSize(constrain(pg.height * SimCubeScene.HUD_TEXT_FACTOR, SimCubeScene.HUD_TEXT_MIN, SimCubeScene.HUD_TEXT_MAX));
    const heading =
      this.view === SimCubeScene.VIEW_CUBE
        ? 'SIM CUBE - ' + this.latticeSide + '×' + this.latticeSide + '×' + this.latticeSide + ' = ' + this.populationSize + ' sims'
        : 'SIM LADDER - ' + this.populationSize + ' genomes, fittest on top';
    pg.text(
      heading +
        '   gen ' +
        this.generation +
        '   best ' +
        nf(this.bestFitness < 0 ? 0 : this.bestFitness, 1, 3) +
        '   speed x' +
        simStepsThisFrame,
      SimCubeScene.HUD_MARGIN_X,
      SimCubeScene.HUD_MARGIN_Y,
    );
    pg.hint(ENABLE_DEPTH_TEST);
  }

  evolve(): void {
    const ranking = this.indexesSortedByFitness();
    for (let i = 0; i < this.populationSize; i++) this.games[i].genome.fitness = this.games[i].fitness();

    const bestIndex = ranking[0];
    const topFitness = this.games[bestIndex].fitness();
    if (topFitness > this.bestFitness) {
      this.bestFitness = topFitness;
      this.bestGenome = this.games[bestIndex].genome.copy();
    }

    // Small lattices (a single sim) keep everyone; otherwise the top genomes
    // survive untouched and the rest become mutated children of a random elite.
    const survivingElites = min(SimCubeScene.ELITE_COUNT, this.populationSize);
    const elites: TTGenome[] = new Array<TTGenome>(survivingElites).fill(null);
    for (let i = 0; i < survivingElites; i++) elites[i] = this.games[ranking[i]].genome.copy();

    for (let rank = 0; rank < this.populationSize; rank++) {
      const gameIndex = ranking[rank];
      if (rank < survivingElites) {
        this.games[gameIndex].resetStats();
      } else {
        const parent = elites[int(app.random(survivingElites))];
        this.games[gameIndex] = new TTSimGame(parent.mutate(), this.childSeed(gameIndex));
      }
    }
    this.generation++;
    this.stepsThisGen = 0;
    this.lastEvolveSeconds = sceneSeconds();
  }

  // Switch view, giving each a sensible default camera (the ladder reads best
  // front-on and slightly tilted; the cube wants the 3/4 turntable view).
  switchToView(newView: number): void {
    this.view = newView;
    this.autoSpin = newView === SimCubeScene.VIEW_CUBE;
    this.orbitTurn = newView === SimCubeScene.VIEW_CUBE ? SimCubeScene.CUBE_START_TURN : SimCubeScene.LADDER_START_TURN;
    this.orbitTilt = newView === SimCubeScene.VIEW_CUBE ? SimCubeScene.CUBE_START_TILT : SimCubeScene.LADDER_START_TILT;
    this.zoom = 1.0;
    this.ladderSnapped = false; // snap cards to their slots on entry, then glide
  }

  toggleView(): void {
    this.switchToView(this.view === SimCubeScene.VIEW_CUBE ? SimCubeScene.VIEW_LADDER : SimCubeScene.VIEW_CUBE);
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.evolve();
    if (c.xJustPressed) this.reseed();
    if (c.yJustPressed) this.autoSpin = !this.autoSpin;
    if (c.bJustPressed) this.toggleView();

    // Triggers grow / shrink the lattice one shell at a time, only on the press
    // (a held trigger shouldn't keep rebuilding). The D-pad is off-limits here -
    // it toggles backgrounds globally. drawScene() applies the resize.
    const leftTriggerDown = c.lt > SimCubeScene.TRIGGER_PRESS_LEVEL;
    const rightTriggerDown = c.rt > SimCubeScene.TRIGGER_PRESS_LEVEL;
    if (rightTriggerDown && !this.rightTriggerWasDown) this.latticeSizeKnob.set(round(this.latticeSizeKnob.value) + 1);
    if (leftTriggerDown && !this.leftTriggerWasDown) this.latticeSizeKnob.set(round(this.latticeSizeKnob.value) - 1);
    this.leftTriggerWasDown = leftTriggerDown;
    this.rightTriggerWasDown = rightTriggerDown;

    // Right stick orbits the camera.
    const rightStickX = map(c.rx, 0, app.width, -1, 1);
    const rightStickY = map(c.ry, 0, app.height, -1, 1);
    if (abs(rightStickX) > SimCubeScene.STICK_DEADZONE || abs(rightStickY) > SimCubeScene.STICK_DEADZONE) {
      this.autoSpin = false;
      this.orbitTurn += rightStickX * SimCubeScene.ORBIT_TURN_SPEED;
      this.orbitTilt = constrain(
        this.orbitTilt + rightStickY * SimCubeScene.ORBIT_TILT_SPEED,
        -SimCubeScene.MAX_TILT,
        SimCubeScene.MAX_TILT,
      );
    }

    // Left stick (up/down) dollies the camera: push up = zoom in, pull down = out.
    const leftStickY = map(c.ly, 0, app.height, -1, 1);
    if (abs(leftStickY) > SimCubeScene.STICK_DEADZONE)
      this.zoom = constrain(this.zoom + leftStickY * SimCubeScene.ZOOM_SPEED, SimCubeScene.MIN_ZOOM, SimCubeScene.MAX_ZOOM);
  }

  handleKey(k: string): void {
    if (k === 'a' || k === 'A') this.evolve();
    else if (k === 'x' || k === 'X') this.reseed();
    else if (k === 'y' || k === 'Y') this.autoSpin = !this.autoSpin;
    else if (k === 'v' || k === 'V') this.toggleView();
    else handleParamKey(k); // - / + nudge the lattice-size knob (drawScene applies)
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      'SIM CUBE - ' +
        this.populationSize +
        ' matches in a ' +
        this.latticeSide +
        '×' +
        this.latticeSide +
        '×' +
        this.latticeSide +
        ' lattice',
      '',
      'same headless physics + genetic tuner',
      'as the 2D Sim Lab (scene 53):',
      '  vy += clamp(spin*|vx|*magnus, ±cap)',
      '  spin *= spinDecay  (bleed in flight)',
      '',
      'cards tinted by fitness (red→green)',
      'beat → evolve   bass → speed x1..x8',
      'B: CUBE ⇄ LADDER (watch them climb)',
      'lattice 1..8/side → 1..512 sims (live)',
      'RStick orbit  LStick zoom  Y spin  A gen',
      'X reseed   RT/LT lattice size',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('RStick', 'Orbit / look'),
      new ControllerLayout('LStick', 'Zoom in / out'),
      new ControllerLayout('B', 'Cube / Ladder view'),
      new ControllerLayout('Y', 'Auto-spin on/off'),
      new ControllerLayout('A', 'Force a generation'),
      new ControllerLayout('X', 'Reseed population'),
      new ControllerLayout('RT / LT', 'Grow / shrink lattice'),
    ];
  }

  // Sims and evolution step on logic ticks; spin, glide and pulse by time.
  rendersEveryFrame(): boolean {
    return true;
  }
}
