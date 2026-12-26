import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { TUNED_AT_FPS, beatOnce, decay, ease, frameClock, newTick, sceneSeconds, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { loadSkyboxByName } from '../core/procedural-skybox';
import { Skybox } from '../core/skybox';
import {
  BLEND,
  CLOSE,
  HSB,
  PGraphics,
  PI,
  RGB,
  TWO_PI,
  abs,
  ceil,
  constrain,
  cos,
  floor,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  round,
  sin,
  sqrt,
} from '../processing/index';
import { discoverSkyboxNames } from './skybox-picker';

// Gravity Strings - anchor strings sag under simulated gravity.
// Extended: sacred-geometry attractors, multi-body wells, cradle presets,
// skybox, gravity ripples, magnetic dipole mode, tethered solids.

export class GravityStringsScene extends IScene {
  numAnchors = 8;
  subdivisions = 32;
  phase = 0;
  pulse = 0;
  rotation = 0;
  rotationSpeed = 0.002;
  gravity = 1.0;

  // Per-skip sag physics
  static readonly MAX_SKIP = 10;
  sag: Float32Array = new Float32Array(GravityStringsScene.MAX_SKIP);
  sagVel: Float32Array = new Float32Array(GravityStringsScene.MAX_SKIP);
  static readonly SPRING_K = 0.03;
  static readonly DAMPING = 0.93;
  static readonly SAG_SCALE = 0.14;
  static readonly STEP_ROUNDING_SLACK = 0.001; // float sums of 1/144 s land a hair under whole steps
  static readonly MAX_SAG_CATCH_UP_TICKS = 4; // after a long hitch, do not replay more than this
  fixedStepsDone = 0; // 60 Hz sag physics steps run since the scene started

  // Feature toggles
  shapeIdx = 0; // 0=ring,1=tetra,2=cube,3=octa,4=dodeca,5=icosa
  shapeNames: string[] = ['Ring', 'Tetra', 'Cube', 'Octa', 'Dodeca', 'Icosa', 'Hexagram', 'JacobsLadder'];
  presetIdx = 0; // connection topology (overrides skip pattern)
  presetNames: string[] = ['AllSkips', 'Adjacent', 'Star', 'Hexagram', 'JacobsLadder', 'AllPairs'];
  wellCount = 0; // 0..4 orbiting gravity wells
  magneticMode = false; // sag → curl around midpoint
  tetheredSolids = false; // small platonic at midpoints
  skyboxOn = false;
  skyboxIdx = 0;
  // Whatever is installed (generated auto_* always present; user/venue packs
  // and dev-machine bundled packs discovered at construction).
  SKYBOXES: string[] = discoverSkyboxNames();
  skybox!: Skybox;
  camRotY = 0;
  camRotX = 0.1;

  // ── Hands-off show (asked 2026-12-19: fun with the controller, stale when
  // only watched). Three things take over while nobody moves the sticks:
  //  - Phrase director: every 4 beats one change of the kind the controller
  //    makes (spread between the anchors, anchor count, shape, string pattern,
  //    wells, magnetic); every 8 beats two at once.
  //  - Gravity follows loudness: quiet parts float, loud parts sag.
  //  - Instruments pluck their own strings: kick the long ones, snare the
  //    middle ones, hats shimmer the short ones (instead of one identical
  //    pluck of every string on every beat).
  // Moving a stick hands control back for HANDS_OFF_SECONDS.
  static readonly BEATS_PER_PHRASE = 4;
  static readonly PHRASES_PER_SECTION = 2; // every 8 beats: a bigger change
  static readonly STICK_DEADZONE = 0.08; // match Controller.read, including web input
  static readonly HANDS_OFF_SECONDS = 4;
  static readonly SPREAD_NARROWEST = 0.62; // anchor ring radius x
  static readonly SPREAD_WIDEST = 1.22;
  static readonly SPREAD_GLIDE = 0.025; // ease() rate toward a new spread
  static readonly QUIET_GRAVITY = 0.35;
  static readonly LOUD_GRAVITY = 2.6;
  static readonly LOUDNESS_FOLLOW = 0.03; // ease() rate: follows sections, not single hits
  static readonly LOUDNESS_FULL = 0.55; // master level that counts as fully loud
  static readonly KICK_PLUCK = 2.4;
  static readonly SNARE_PLUCK = 1.6;
  static readonly HATS_PLUCK = 0.7;
  static readonly BEAT_PLUCK_HANDS_OFF = 0.9; // the beat still nudges every string a little
  beatsThisPhrase = 0;
  phrasesDone = 0;
  secondsSinceStick = GravityStringsScene.HANDS_OFF_SECONDS; // start hands-off
  steeringAnchors = false;
  anchorSpread = 1;
  anchorSpreadTarget = 1;
  loudness = 0;
  lastChange = '';

  // Wells
  wellPhase = 0;
  wellSpin = 0.012;
  wellPolarity = 1.0; // flips on beat for snap reformation

  // Ripples
  static readonly MAX_RIPPLES = 8;
  rippleR: Float32Array = new Float32Array(GravityStringsScene.MAX_RIPPLES);
  rippleAge: Float32Array = new Float32Array(GravityStringsScene.MAX_RIPPLES);
  rippleHead = 0;

  // Cached (i,j) pair list - pairsForPreset() only rebuilds when the topology
  // preset or anchor count actually changes, instead of every frame.
  pairsCachePreset = -1;
  pairsCacheAnchors = -1;
  pairsCache!: Int32Array[];

  // sin(t*PI*h) depends only on subdivision index s and harmonic h, both
  // fixed per-scene (subdivisions never changes, harmonics capped at
  // MAX_SKIP) - precompute once instead of recomputing every subdivision of
  // every string every frame. sinTPi[s] = sin(t*PI), the h-independent term
  // used for the sag envelope.
  sinTPi!: Float32Array;
  sinTPiH!: Float32Array[];

  constructor() {
    super();
    this.sinTPi = new Float32Array(this.subdivisions + 1);
    this.sinTPiH = Array.from({ length: this.subdivisions + 1 }, () => new Float32Array(GravityStringsScene.MAX_SKIP + 1));
    for (let s = 0; s <= this.subdivisions; s++) {
      const t = s / this.subdivisions;
      this.sinTPi[s] = sin(t * PI);
      for (let h = 1; h <= GravityStringsScene.MAX_SKIP; h++) {
        this.sinTPiH[s][h] = sin(t * PI * h);
      }
    }
  }
  // interleaved x,y, (subdivisions+1) vertices
  // One path, refilled for each pair: a pair's path is drawn before the next
  // pair is built, so nothing needs its own copy (was 20 KB of garbage a frame).
  reusedPath = new StringPath();
  anchorX: Float32Array = new Float32Array(0);
  anchorY: Float32Array = new Float32Array(0);
  wellX: Float32Array = new Float32Array(0);
  wellY: Float32Array = new Float32Array(0);

  applyController(c: Controller): void {
    const ly = constrain(map(c.ly, 0, app.height, -1, 1), -1, 1);
    const rx = constrain(map(c.rx, 0, app.width, -1, 1), -1, 1);
    const movingRight = abs(rx) >= GravityStringsScene.STICK_DEADZONE;
    const touched =
      abs(ly) >= GravityStringsScene.STICK_DEADZONE ||
      movingRight ||
      c.aJustPressed ||
      c.bJustPressed ||
      c.xJustPressed ||
      c.yJustPressed ||
      c.leftStickClickJustPressed ||
      c.rightStickClickJustPressed;
    if (touched) this.secondsSinceStick = 0;
    if (this.handsOn()) {
      this.gravity = map(ly, -1, 1, 3.0, 0.1);
      // All layouts use numAnchors. Only a right-stick gesture should
      // override a shape's native count. Apply centre once on release.
      if (movingRight || this.steeringAnchors) this.numAnchors = round(map(movingRight ? rx : 0, -1, 1, 4, 14));
    }
    this.steeringAnchors = movingRight;

    // LT/RT: well count + spin
    if (c.rt > 0.5) this.wellSpin = lerp(this.wellSpin, 0.04, 0.05);
    else this.wellSpin = lerp(this.wellSpin, 0.012, 0.05);

    if (c.aJustPressed) this.pluck(2.5);
    if (c.bJustPressed) this.wellCount = (this.wellCount + 1) % 5;
    if (c.yJustPressed) this.magneticMode = !this.magneticMode;
    if (c.xJustPressed) this.tetheredSolids = !this.tetheredSolids;
    if (c.leftStickClickJustPressed) this.cycleShape(-1);
    if (c.rightStickClickJustPressed) this.cycleShape(1);
    // Project convention: dpad left/right cycles background/skybox
    if (c.dpadRightJustPressed) {
      this.skyboxIdx = (this.skyboxIdx + 1) % this.SKYBOXES.length;
      this.skybox = null;
      this.skyboxOn = true;
    }
    if (c.dpadLeftJustPressed) {
      this.skyboxIdx = (this.skyboxIdx - 1 + this.SKYBOXES.length) % this.SKYBOXES.length;
      this.skybox = null;
      this.skyboxOn = true;
    }
  }

  cycleShape(d: number): void {
    this.shapeIdx = (this.shapeIdx + d + this.shapeNames.length) % this.shapeNames.length;
    this.presetIdx = this.shapeIdx === 0 ? this.presetIdx : 0;
    this.numAnchors = this.anchorCountForShape(this.shapeIdx, this.numAnchors);
  }

  anchorCountForShape(idx: number, fallback: number): number {
    switch (idx) {
      case 1:
        return 4; // tetra
      case 2:
        return 8; // cube vertices
      case 3:
        return 6; // octa
      case 4:
        return 12; // dodeca-ish (subset)
      case 5:
        return 12; // icosa
      case 6:
        return 6; // hexagram
      case 7:
        return 8; // ladder
      default:
        return constrain(fallback, 4, 14);
    }
  }

  pluck(strength: number): void {
    for (let i = 0; i < GravityStringsScene.MAX_SKIP; i++) this.sagVel[i] -= strength + i * 0.2;
  }

  handsOn(): boolean {
    return this.secondsSinceStick < GravityStringsScene.HANDS_OFF_SECONDS;
  }

  // Pluck only strings whose skip (how many anchors they span) lies in
  // [fromShare, toShare] of the longest: 0 = shortest, 1 = longest.
  pluckRange(strength: number, fromShare: number, toShare: number): void {
    const longest = max(1, int(this.numAnchors / 2));
    const first = constrain(round(fromShare * (longest - 1)), 0, GravityStringsScene.MAX_SKIP - 1);
    const last = constrain(round(toShare * (longest - 1)), first, GravityStringsScene.MAX_SKIP - 1);
    for (let i = first; i <= last; i++) this.sagVel[i] -= strength;
  }

  // Called on each beat while hands-off: counts beats into phrases and makes
  // one change per phrase, two at the start of an 8-beat section.
  directPhrase(): void {
    if (++this.beatsThisPhrase < GravityStringsScene.BEATS_PER_PHRASE) return;
    this.beatsThisPhrase = 0;
    this.phrasesDone++;
    const section = this.phrasesDone % GravityStringsScene.PHRASES_PER_SECTION === 0;
    this.lastChange = this.makeChange(-1);
    if (section) this.lastChange += ' + ' + this.makeChange(this.lastChangeKind);
  }

  lastChangeKind = -1;
  static readonly CHANGE_KINDS = 6;
  // One random change, not the same kind as `avoid`; returns a HUD label.
  makeChange(avoid: number): string {
    let kind: number;
    do kind = int(app.random(GravityStringsScene.CHANGE_KINDS));
    while (kind === avoid || (kind === this.lastChangeKind && app.random(1) < 0.7));
    this.lastChangeKind = kind;
    switch (kind) {
      case 0:
        this.anchorSpreadTarget = app.random(GravityStringsScene.SPREAD_NARROWEST, GravityStringsScene.SPREAD_WIDEST);
        return 'spread ' + nf(this.anchorSpreadTarget, 1, 2);
      case 1:
        if (this.shapeIdx === 0) {
          this.numAnchors = constrain(this.numAnchors + (app.random(1) < 0.5 ? -2 : 2), 4, 14);
          return 'anchors ' + this.numAnchors;
        }
        this.cycleShape(1);
        return 'shape ' + this.shapeNames[this.shapeIdx];
      case 2:
        this.cycleShape(app.random(1) < 0.5 ? -1 : 1);
        return 'shape ' + this.shapeNames[this.shapeIdx];
      case 3:
        this.presetIdx = (this.presetIdx + 1 + int(app.random(this.presetNames.length - 1))) % this.presetNames.length;
        return 'strings ' + this.presetNames[this.presetIdx];
      case 4:
        this.wellCount = (this.wellCount + 1 + int(app.random(3))) % 5;
        return 'wells ' + this.wellCount;
      default:
        this.magneticMode = !this.magneticMode;
        return 'magnetic ' + (this.magneticMode ? 'on' : 'off');
    }
  }

  getCodeLines(): string[] {
    return [
      '=== Gravity Strings (extended) ===',
      '',
      'shape: ' + this.shapeNames[this.shapeIdx] + '   wells: ' + this.wellCount,
      'magnetic: ' + this.magneticMode + '   tethered: ' + this.tetheredSolids,
      'skybox: ' + (this.skyboxOn ? this.SKYBOXES[this.skyboxIdx] : 'off'),
      '',
      'sag_vel += gravity*0.02 - sag*0.03;  sag_vel *= 0.93',
      'ripple boosts sag where midpoint distance ≈ ripple radius',
      'wells: orbit center; their net pull warps sag direction',
    ];
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // Skybox first (P3D buffer expected)
    if (this.skyboxOn) this.drawSkyboxBg(pg);
    else pg.background(0);

    // Audio + beat
    this.secondsSinceStick += frameClock.frameSeconds;
    const handsOff = !this.handsOn();
    if (beatOnce()) {
      this.pulse = 1.0;
      this.rotation += 0.08;
      // Hands-off the instruments below do most of the plucking.
      this.pluck(handsOff ? GravityStringsScene.BEAT_PLUCK_HANDS_OFF : 2.2);
      this.spawnRipple(min(pg.width, pg.height) * 0.05);
      this.wellPolarity = -this.wellPolarity;
      if (handsOff) this.directPhrase();
    }
    if (handsOff) {
      if (newTick()) {
        if (app.analyzer.kick.hit) this.pluckRange(GravityStringsScene.KICK_PLUCK, 0.6, 1.0); // long strings
        if (app.analyzer.snare.hit) this.pluckRange(GravityStringsScene.SNARE_PLUCK, 0.3, 0.7); // middle
        if (app.analyzer.hats.hit) this.pluckRange(GravityStringsScene.HATS_PLUCK, 0.0, 0.3); // short
      }
      this.loudness = lerp(
        this.loudness,
        constrain(app.analyzer.master / GravityStringsScene.LOUDNESS_FULL, 0, 1),
        ease(GravityStringsScene.LOUDNESS_FOLLOW),
      );
      this.gravity = lerp(GravityStringsScene.QUIET_GRAVITY, GravityStringsScene.LOUD_GRAVITY, this.loudness);
    }
    this.anchorSpread = lerp(this.anchorSpread, handsOff ? this.anchorSpreadTarget : 1, ease(GravityStringsScene.SPREAD_GLIDE));

    // Sag physics: one fixed 60 Hz step per 1/60 s of scene time, not scaled steps per
    // drawn frame. The spring is stiff and clamped, so scaled small steps
    // settle somewhere else than the tuned 60 fps steps did (strings looked
    // flat at 144 fps). Steps missed during a slow frame are caught up.
    const maxSkip = int(this.numAnchors / 2);
    const stepsDue = this.fixedStepsDue();
    for (let step = 0; step < stepsDue; step++) this.stepSagPhysics(maxSkip);

    this.pulse *= decay(0.88);
    this.phase += stepAt60(0.04);
    this.rotation += stepAt60(this.rotationSpeed);
    this.wellPhase += stepAt60(this.wellSpin);

    // Update ripples
    for (let i = 0; i < GravityStringsScene.MAX_RIPPLES; i++) {
      if (this.rippleAge[i] > 0) {
        this.rippleR[i] += stepAt60(8.0 + app.analyzer.bass * 4.0);
        this.rippleAge[i] -= stepAt60(1.0);
      }
    }

    // Anchor positions
    const baseRadius = min(pg.width, pg.height) * 0.38;
    const r = baseRadius * this.anchorSpread * (1.0 + this.pulse * 0.08);
    // Exact-size buffers kept between frames (code below reads .length), new
    // only when the anchor or well count changes: no garbage per frame.
    if (this.anchorX.length !== this.numAnchors) {
      this.anchorX = new Float32Array(this.numAnchors);
      this.anchorY = new Float32Array(this.numAnchors);
    }
    if (this.wellX.length !== this.wellCount) {
      this.wellX = new Float32Array(this.wellCount);
      this.wellY = new Float32Array(this.wellCount);
    }
    const ax = this.anchorX;
    const ay = this.anchorY;
    this.layoutAnchors(pg, ax, ay, r);

    // Wells
    const wx = this.wellX;
    const wy = this.wellY;
    for (let w = 0; w < this.wellCount; w++) {
      const a = this.wellPhase + (TWO_PI * w) / max(1, this.wellCount);
      const wr = baseRadius * 0.45;
      wx[w] = pg.width / 2.0 + cos(a) * wr;
      wy[w] = pg.height / 2.0 + sin(a) * wr;
    }

    // Strings - preset selects which (i,j) pairs. Cached: only rebuild when
    // the topology preset or anchor count changes, not every frame.
    if (this.presetIdx !== this.pairsCachePreset || this.numAnchors !== this.pairsCacheAnchors) {
      this.pairsCache = this.pairsForPreset(this.presetIdx, this.numAnchors);
      this.pairsCachePreset = this.presetIdx;
      this.pairsCacheAnchors = this.numAnchors;
    }
    const pairs = this.pairsCache;

    // HSB colorMode set once for the whole loop - color() below returns a
    // fully-resolved packed color regardless of ambient mode, so stroke()
    // doesn't need colorMode toggled back and forth per pair.
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    for (let p = 0; p < pairs.length; p++) {
      const i = pairs[p][0];
      const j = pairs[p][1];
      let skip = (j - i + this.numAnchors) % this.numAnchors;
      if (skip > maxSkip) skip = maxSkip;
      skip = max(1, skip);
      const band = (p * 7) % app.analyzer.spectrum.length;
      const bandAmp = app.analyzer.spectrum[band] * 3.0;

      const hue = map(skip, 1, maxSkip, 270, 180);
      const alpha = map(skip, 1, maxSkip, 240, 160);
      const weight = map(skip, 1, maxSkip, 4.0, 1.8);
      const strokeColor = pg.color(int(hue), 210, 255, int(alpha));

      const path = this.buildStringPath(
        pg,
        ax[i],
        ay[i],
        ax[j],
        ay[j],
        bandAmp,
        skip,
        i,
        this.sag[max(0, min(GravityStringsScene.MAX_SKIP - 1, skip - 1))],
        wx,
        wy,
      );
      if (path == null) continue;

      // Dark halo pass for skybox contrast
      pg.stroke(0, 0, 0, 180);
      pg.strokeWeight(weight + 2.5);
      this.drawPath(pg, path.pts);

      // Colored stroke on top
      pg.stroke(strokeColor);
      pg.strokeWeight(weight);
      this.drawPath(pg, path.pts);

      if (this.tetheredSolids) {
        this.drawTetheredSolid(pg, path.tetherX, path.tetherY, 8 + skip * 2, skip);
      }
    }
    pg.colorMode(RGB, 255);

    // Anchors
    pg.noStroke();
    for (let i = 0; i < this.numAnchors; i++) {
      const glow = 6 + this.pulse * 22;
      pg.fill(255, 220, 80, 70);
      pg.ellipse(ax[i], ay[i], glow * 2, glow * 2);
      pg.fill(255, 240, 160);
      pg.ellipse(ax[i], ay[i], glow * 0.4, glow * 0.4);
    }

    // Wells visual
    pg.noStroke();
    for (let w = 0; w < this.wellCount; w++) {
      const pol = w % 2 === 0 ? this.wellPolarity : -this.wellPolarity;
      if (pol > 0) pg.fill(120, 180, 255, 180);
      else pg.fill(255, 110, 140, 180);
      pg.ellipse(wx[w], wy[w], 14, 14);
      pg.noFill();
      // Ring stroke tracks the same polarity color used above - no need to
      // read the pixel back off the GPU buffer (pg.get() every well every
      // frame is a slow readback); red channel of that fill is 120 or 255.
      pg.stroke(pol > 0 ? 120 : 255, 200);
      pg.strokeWeight(1.0);
      pg.ellipse(wx[w], wy[w], 26 + this.pulse * 12, 26 + this.pulse * 12);
    }

    // Ripples still move the strings without drawing a pulse over them.
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    app.sceneHUD(pg, 'Gravity Strings', [
      this.shapeNames[this.shapeIdx] +
        ' | wells ' +
        this.wellCount +
        ' | mag ' +
        (this.magneticMode ? 'on' : 'off') +
        ' | tether ' +
        (this.tetheredSolids ? 'on' : 'off'),
      'g ' + nf(this.gravity, 1, 2) + ' | anchors ' + this.numAnchors + ' | sky ' + (this.skyboxOn ? this.SKYBOXES[this.skyboxIdx] : 'off'),
      this.handsOn()
        ? 'controller: auto show resumes ' +
          ceil(GravityStringsScene.HANDS_OFF_SECONDS - this.secondsSinceStick) +
          ' s after the sticks rest'
        : 'auto show: beat ' +
          (this.beatsThisPhrase + 1) +
          '/' +
          GravityStringsScene.BEATS_PER_PHRASE +
          (this.lastChange.length === 0 ? '' : ' | last: ' + this.lastChange),
    ]);
  }

  // How many fixed 60 Hz steps are due this frame: one per 1/60 s of scene
  // time, counted from the scene start, so runs at any frame rate step at the
  // same moments. A restarted scene clock starts the count again.
  fixedStepsDue(): number {
    const stepsByNow = floor(sceneSeconds() * TUNED_AT_FPS + GravityStringsScene.STEP_ROUNDING_SLACK);
    if (stepsByNow < this.fixedStepsDone) this.fixedStepsDone = 0;
    const due = min(stepsByNow - this.fixedStepsDone, GravityStringsScene.MAX_SAG_CATCH_UP_TICKS);
    this.fixedStepsDone = stepsByNow;
    return due;
  }

  // One 60 Hz tick of the sag spring, with the numbers it was tuned at.
  stepSagPhysics(maxSkip: number): void {
    for (let si = 0; si < maxSkip; si++) {
      this.sagVel[si] += this.gravity * 0.02;
      this.sagVel[si] -= this.sag[si] * GravityStringsScene.SPRING_K;
      this.sagVel[si] *= GravityStringsScene.DAMPING; // fps-ok: fixed 60 Hz tick step
      this.sag[si] += this.sagVel[si];
      this.sag[si] = constrain(this.sag[si], -4.0, 4.0);
    }
  }

  layoutAnchors(pg: PGraphics, ax: Float32Array, ay: Float32Array, r: number): void {
    const cx = pg.width / 2.0;
    const cy = pg.height / 2.0;
    if (this.shapeIdx === 6) {
      // hexagram = two interlocking triangles, 6 anchors
      for (let i = 0; i < this.numAnchors; i++) {
        const a = (TWO_PI * i) / this.numAnchors + this.rotation + ((i % 2) * PI) / this.numAnchors;
        ax[i] = cx + cos(a) * r;
        ay[i] = cy + sin(a) * r;
      }
    } else if (this.shapeIdx === 7) {
      // jacobs ladder: zigzag along vertical axis
      for (let i = 0; i < this.numAnchors; i++) {
        const t = i / max(1, this.numAnchors - 1);
        ax[i] = cx + (i % 2 === 0 ? -r * 0.6 : r * 0.6);
        ay[i] = cy - r + t * r * 2;
      }
    } else {
      // Default ring layout for shape 0..5 (platonic projections approximated as tilted rings)
      const tilt = this.shapeIdx * 0.18;
      for (let i = 0; i < this.numAnchors; i++) {
        const a = (TWO_PI * i) / this.numAnchors + this.rotation;
        const bx = cos(a) * r;
        const by = sin(a) * r * cos(tilt);
        ax[i] = cx + bx;
        ay[i] = cy + by + sin(a) * sin(tilt) * r * 0.3;
      }
    }
  }

  pairsForPreset(idx: number, n: number): Int32Array[] {
    const out: Int32Array[] = [];
    const maxSkip = int(n / 2);
    switch (idx) {
      case 1:
        // adjacent only
        for (let i = 0; i < n; i++) out.push(Int32Array.of(i, (i + 1) % n));
        break;
      case 2:
        // star - every-other
        for (let i = 0; i < n; i++) out.push(Int32Array.of(i, (i + 2) % n));
        break;
      case 3:
        // hexagram-ish - skip n/3
        for (let i = 0; i < n; i++) out.push(Int32Array.of(i, (i + max(1, int(n / 3))) % n));
        break;
      case 4:
        // jacobs ladder - adjacent + cross rungs
        for (let i = 0; i < n - 1; i++) out.push(Int32Array.of(i, i + 1));
        for (let i = 0; i < n - 2; i += 2) out.push(Int32Array.of(i, i + 2));
        break;
      case 5:
        // all pairs
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push(Int32Array.of(i, j));
        break;
      default:
        // all skip levels (original behaviour)
        for (let skip = 1; skip <= maxSkip; skip++) for (let i = 0; i < n; i++) out.push(Int32Array.of(i, (i + skip) % n));
    }
    const arr: Int32Array[] = new Array<Int32Array>(out.length).fill(null);
    for (let i = 0; i < arr.length; i++) arr[i] = out[i];
    return arr;
  }

  spawnRipple(startR: number): void {
    this.rippleR[this.rippleHead] = startR;
    this.rippleAge[this.rippleHead] = 60;
    this.rippleHead = (this.rippleHead + 1) % GravityStringsScene.MAX_RIPPLES;
  }

  drawSkyboxBg(pg: PGraphics): void {
    if (this.skybox == null) {
      this.skybox = new Skybox();
      loadSkyboxByName(this.skybox, this.SKYBOXES[this.skyboxIdx]);
    }
    pg.background(0);
    this.camRotY += stepAt60(0.0008 + app.analyzer.bass * 0.002);
    pg.pushMatrix();
    pg.translate(int(pg.width / 2), int(pg.height / 2));
    pg.rotateX(this.camRotX);
    pg.rotateY(this.camRotY);
    this.skybox.draw(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  // Compute one string's sagged/vibrating point path once (sag, ripple
  // boost, well-warped sag direction, optional magnetic curl). Shared by
  // the halo and color draw passes so the subdivision loop runs once per
  // pair per frame instead of twice.
  buildStringPath(
    pg: PGraphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    amplitude: number,
    skip: number,
    index: number,
    sagOffset: number,
    wx: Float32Array,
    wy: Float32Array,
  ): StringPath {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = sqrt(dx * dx + dy * dy);
    if (len < 0.001) return null;

    const nx = -dy / len; // perpendicular unit

    const ny = dx / len;
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5;

    // Well influence: net pull direction at midpoint
    let pullX = 0; // default = down
    let pullY = 1;
    if (wx.length > 0) {
      let sxw = 0;
      let syw = 0;
      for (let w = 0; w < wx.length; w++) {
        const pol = w % 2 === 0 ? this.wellPolarity : -this.wellPolarity;
        const vx = wx[w] - mx;
        const vy = wy[w] - my;
        const d = max(20, sqrt(vx * vx + vy * vy));
        sxw += (pol * vx) / d;
        syw += (pol * vy) / d;
      }
      const pl = max(0.001, sqrt(sxw * sxw + syw * syw));
      pullX = sxw / pl;
      pullY = syw / pl;
    }

    // Ripple boost: amplifies sag if midpoint near ripple radius
    let rippleBoost = 0;
    const cx = pg.width / 2.0;
    const cy = pg.height / 2.0;
    const distFromCenter = sqrt((mx - cx) * (mx - cx) + (my - cy) * (my - cy));
    for (let i = 0; i < GravityStringsScene.MAX_RIPPLES; i++) {
      if (this.rippleAge[i] > 0) {
        const d = abs(distFromCenter - this.rippleR[i]);
        if (d < 80) rippleBoost += (1.0 - d / 80.0) * (this.rippleAge[i] / 60.0) * 1.5;
      }
    }

    const phaseOff = this.phase * (1 + skip * 0.3) + index * 0.5;

    const path = this.reusedPath;
    const coordinateCount = (this.subdivisions + 1) * 2;
    if (path.pts == null || path.pts.length !== coordinateCount) path.pts = new Float32Array(coordinateCount);
    for (let s = 0; s <= this.subdivisions; s++) {
      const t = s / this.subdivisions;
      const bx = lerp(x1, x2, t);
      const by = lerp(y1, y2, t);

      // Lateral standing-wave vibration. sin(t*PI*h) is precomputed
      // (sinTPiH) - only sin(phaseOff*h) is genuinely frame-dependent.
      let vib = 0;
      for (let h = 1; h <= skip; h++) {
        vib += (this.sinTPiH[s][h] * sin(phaseOff * h) * amplitude) / h;
      }

      // Sag envelope (max at midpoint), boosted by ripples
      const env = this.sinTPi[s];
      const sagMag = env * sagOffset * len * GravityStringsScene.SAG_SCALE * (1.0 + rippleBoost);

      let ox: number;

      let oy: number;
      if (this.magneticMode) {
        // Curl: sag rotates around midpoint as standing wave
        const curl = sin(t * TWO_PI + this.phase * 2.0) * sagOffset * len * GravityStringsScene.SAG_SCALE * 0.6;
        ox = nx * (vib + curl);
        oy = ny * (vib + curl);
      } else {
        ox = nx * vib + pullX * sagMag;
        oy = ny * vib + pullY * sagMag;
      }
      path.pts[s * 2] = bx + ox;
      path.pts[s * 2 + 1] = by + oy;
    }

    const sagMid = sagOffset * len * GravityStringsScene.SAG_SCALE * (1.0 + rippleBoost);
    path.tetherX = mx + pullX * sagMid;
    path.tetherY = my + pullY * sagMid;
    return path;
  }

  drawPath(pg: PGraphics, pts: Float32Array): void {
    pg.beginShape();
    for (let s = 0; s < pts.length; s += 2) pg.vertex(pts[s], pts[s + 1]);
    pg.endShape();
  }

  drawTetheredSolid(pg: PGraphics, x: number, y: number, r: number, sides: number): void {
    pg.noFill();
    pg.stroke(255, 255, 255, 160);
    pg.strokeWeight(1.0);
    pg.beginShape();
    const n = constrain(sides + 2, 3, 8);
    for (let i = 0; i < n; i++) {
      const a = (TWO_PI * i) / n + this.phase * 0.5;
      pg.vertex(x + cos(a) * r, y + sin(a) * r);
    }
    pg.endShape(CLOSE);
  }

  onEnter(): void {
    app.g.background(0);
    // Open on a different solid and let the director respond on beat two.
    this.cycleShape(1 + int(app.random(this.shapeNames.length - 1)));
    this.beatsThisPhrase = GravityStringsScene.BEATS_PER_PHRASE - 2;
    this.phrasesDone = 0;
    this.lastChange = '';
    this.steeringAnchors = false;
    this.secondsSinceStick = GravityStringsScene.HANDS_OFF_SECONDS;
  }
  onExit(): void {}

  handleKey(k: string): void {
    if ('[]mMoOtTwW'.indexOf(k) >= 0) this.secondsSinceStick = 0; // a manual change: the auto show waits
    if (k === '[') this.cycleShape(-1);
    else if (k === ']') this.cycleShape(1);
    else if (k === 'm' || k === 'M') this.magneticMode = !this.magneticMode;
    else if (k === 't' || k === 'T') this.tetheredSolids = !this.tetheredSolids;
    else if (k === 'w' || k === 'W') this.wellCount = (this.wellCount + 1) % 5;
    else if (k === 'k' || k === 'K') {
      this.skyboxOn = !this.skyboxOn;
    } else if (k === 'n' || k === 'N') {
      this.skyboxIdx = (this.skyboxIdx + 1) % this.SKYBOXES.length;
      this.skybox = null;
    } else if (k === 'o' || k === 'O') this.presetIdx = (this.presetIdx + 1) % this.presetNames.length;
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Gravity strength'),
      new ControllerLayout('RStick ↔', 'Anchor count (4-14)'),
      new ControllerLayout('A', 'Pluck'),
      new ControllerLayout('B', 'Cycle gravity wells (0-4)'),
      new ControllerLayout('Y', 'Toggle magnetic mode'),
      new ControllerLayout('X', 'Toggle tethered solids'),
      new ControllerLayout('L3/R3', 'Cycle anchor shape'),
      new ControllerLayout('D-pad ←→', 'Cycle skybox'),
    ];
  }
}

export class StringPath {
  pts!: Float32Array;
  tetherX = 0;
  tetherY = 0;
}
