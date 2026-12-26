import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { Every, TUNED_AT_FPS, animationFrames, beatOnce, decay, ease, millis, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  BLEND,
  PGraphics,
  PI,
  TWO_PI,
  abs,
  atan2,
  constrain,
  cos,
  dist,
  exp,
  int,
  lerp,
  max,
  min,
  sin,
  sqrt,
} from '../processing/index';
import { JavaRandom } from '../processing/java';

/**
 * ParalyzedScene - inspired by NF's "Paralyzed" (severe depression, emotional
 * numbness, feeling frozen). No figure. The screen itself is a pane of glass
 * under pressure: hairline fractures spread from random points, live for a
 * while, and fade away as new ones take their place - a restless, healing-
 * never-quite-happening network rather than a frozen picture. A soft glow
 * sits behind the glass, out of reach, dimming as the pressure rises and
 * drifting on a slow arc across the sky (song position, or a ~90s loop for
 * device input) - the world keeps moving while nothing in here does.
 *
 * Hidden in the middle is a body-shaped no-go zone cracks simply won't grow
 * through - never drawn directly, but as the rest of the pane fills in it
 * reads like a chalk outline left behind by everything growing around it.
 *
 * No hard-coded timestamps: the arc rides a slow-following energy envelope
 * normalised against its own running min/max, so it adapts to whatever song
 * is loaded, not just this one.
 *
 *   pressure - 0..1, "the weight". Rises fast (spawns new fractures), holds
 *              once reached - a dip alone doesn't undo accumulated damage.
 *   collapse - detected as a real sustained fade after having been deep.
 *              Existing cracks stay; their light fades instead.
 *
 * Knobs (controller sticks / web sliders / autopilot):
 *   pressure - manual pull on the pressure envelope
 *   hue - cold (numb blue) .. warm (panic amber) bias on the crack glow
 *   glow - overall brightness
 *   grain - static/noise density (the "can't feel anything" texture)
 *   crack - beat-flash intensity on individual fractures
 *
 * Buttons: A resets knobs, X triggers a manual gasp (+ spark burst), Y forces
 * the collapse (drains the light early, for cueing the ending live), B wipes
 * the pane.
 *
 * Foreground: a single spark - the one piece of this scene you actually
 * pilot. Left stick flies it anywhere on the pane (inertial, drags to a
 * stop rather than snapping); right stick aims a Tesla-coil discharge out
 * from it when nothing's nearby to ground on. Fly close enough to an
 * existing crack and the discharge grabs it instead - grounding onto the
 * network, sending a glint down it, riding along as you move past. Hard
 * bass hits jolt the spark off course mid-flight, same restlessness as the
 * rest of the pane. L3 freezes it in place, R3 snaps it back to center
 * with a burst. 10s with no stick/button input and it flies itself -
 * Perlin-drift wander, aimed the way it's headed - same fade-out-on-touch
 * handover as ParamAutoPilot, but scene-local since the spark isn't a
 * SceneParam.
 */

// A body-shaped no-go zone, never drawn - cracks simply refuse to grow
// through it. As the rest of the pane fills in, the untouched silhouette
// reads like a chalk outline left behind by everything growing around it.
// Fallen pose: head + torso diagonal, both arms flung up past the head,
// legs splayed (one bent, one straight) - see documentation reference art.
export function silDistToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? constrain(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1) : 0;
  return dist(px, py, x1 + t * dx, y1 + t * dy);
}

// Closest point on segment (x1,y1)-(x2,y2) to (px,py), plus the distance -
// used by the foreground spark to find a nearby crack to ground onto.
// Written into `result` ({x, y, distance}) so the per-frame search over every
// crack segment makes no garbage.
export function closestPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  result: Float32Array,
): Float32Array {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? constrain(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1) : 0;
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  result[0] = cx;
  result[1] = cy;
  result[2] = dist(px, py, cx, cy);
  return result;
}

export function inCrimeSceneSilhouette(x: number, y: number, pgW: number, pgH: number): boolean {
  const cx = pgW * 0.5;
  const cy = pgH * 0.56;
  const s = min(pgW, pgH) * 0.62;
  if (dist(x, y, cx + 0.12 * s, cy - 0.4 * s) < 0.085 * s) return true; // head
  if (silDistToSeg(x, y, cx + 0.04 * s, cy - 0.3 * s, cx - 0.16 * s, cy + 0.16 * s) < 0.085 * s) return true; // torso
  if (silDistToSeg(x, y, cx + 0.08 * s, cy - 0.28 * s, cx + 0.34 * s, cy - 0.52 * s) < 0.05 * s) return true; // R upper arm
  if (silDistToSeg(x, y, cx + 0.34 * s, cy - 0.52 * s, cx + 0.28 * s, cy - 0.74 * s) < 0.045 * s) return true; // R forearm
  if (silDistToSeg(x, y, cx + 0.02 * s, cy - 0.3 * s, cx - 0.24 * s, cy - 0.54 * s) < 0.05 * s) return true; // L upper arm
  if (silDistToSeg(x, y, cx - 0.24 * s, cy - 0.54 * s, cx - 0.16 * s, cy - 0.76 * s) < 0.045 * s) return true; // L forearm
  if (silDistToSeg(x, y, cx - 0.16 * s, cy + 0.16 * s, cx - 0.36 * s, cy + 0.44 * s) < 0.06 * s) return true; // L thigh (bent)
  if (silDistToSeg(x, y, cx - 0.36 * s, cy + 0.44 * s, cx - 0.56 * s, cy + 0.54 * s) < 0.055 * s) return true; // L shin
  if (silDistToSeg(x, y, cx - 0.06 * s, cy + 0.18 * s, cx + 0.34 * s, cy + 0.6 * s) < 0.06 * s) return true; // R leg (straight)
  return false;
}

export class GlassCrack {
  segments: Float32Array[] = []; // x1,y1,x2,y2,depth
  ageFrames = 0; // how long this crack has been on screen, counted in 60 fps frames (stepAt60)
  lifeFrames = 0; // this crack fades out and is retired after this long
  flash = 0; // decaying per-crack beat highlight
  sparkPos = -1; // -1 = idle, else marches along segments[] as a traveling glint
  shimmerSeed = 0;
  liveThisFrame = false; // the foreground spark is currently grounded on this crack
  pgW = 0; // canvas size at birth, for silhouette avoidance
  pgH = 0;

  constructor(x: number, y: number, maxDepth: number, pgW: number, pgH: number) {
    this.lifeFrames = int(app.random(500, 1400)); // ~8-23s at 60fps - cracks come and go
    this.shimmerSeed = app.random(1000);
    this.pgW = pgW;
    this.pgH = pgH;
    this.grow(x, y, app.random(TWO_PI), app.random(70, 150) * app.uiScale(), 0, maxDepth);
  }

  grow(x: number, y: number, angle: number, len: number, depth: number, maxDepth: number): void {
    const nx = x + cos(angle) * len;
    const ny = y + sin(angle) * len;
    const mx = (x + nx) * 0.5;
    const my = (y + ny) * 0.5;
    // The silhouette is a wall cracks refuse to cross - they simply stop.
    if (inCrimeSceneSilhouette(nx, ny, this.pgW, this.pgH) || inCrimeSceneSilhouette(mx, my, this.pgW, this.pgH)) return;
    this.segments.push(Float32Array.of(x, y, nx, ny, depth));
    if (depth >= maxDepth) return;
    const subs = depth === 0 ? 2 : app.random(1) < 0.6 ? 1 : 2;
    for (let s = 0; s < subs; s++) {
      const newAngle = angle + app.random(-0.9, 0.9);
      const newLen = len * app.random(0.55, 0.75);
      if (newLen > 4 * app.uiScale()) this.grow(nx, ny, newAngle, newLen, depth + 1, maxDepth);
    }
  }
}

export class ParalyzedScene extends IScene {
  // ── Tuning ──────────────────────────────────────────────────────────────
  readonly ENERGY_FOLLOW = 0.003; // long-term energy smoothing (slow)
  readonly TREND_FOLLOW = 0.0006; // even slower - for real trend reversals
  readonly RANGE_ADAPT = 0.0006; // running min/max adaptation speed
  readonly PRESSURE_RISE = 0.02;
  readonly FADE_ONLY_ON_COLLAPSE = 0.006; // how fast light drains, collapse only
  readonly COLLAPSE_DROP = 0.16; // trend-vs-long gap needed to call it a real collapse
  readonly MAX_CRACKS = 22;
  readonly CRACK_DEPTH = 6;
  readonly GRAIN_COUNT = 260;

  // Live knobs
  pPressure = new SceneParam('pressure', 'Pressure Pull', -0.3, 0.3, 0);
  pHue = new SceneParam('hue', 'Color Tone', 0, 1, 0.5);
  pGlow = new SceneParam('glow', 'Glow', 0.3, 2.0, 1);
  pGrain = new SceneParam('grain', 'Static Grain', 0, 2, 1);
  pCrack = new SceneParam('crack', 'Crack Flash', 0, 2, 1);
  params: SceneParam[] = [this.pPressure, this.pHue, this.pGlow, this.pGrain, this.pCrack];

  // ── State ───────────────────────────────────────────────────────────────
  longEnergy = 0;
  trendEnergy = 0;
  runningMin = 1;
  runningMax = 0;
  rangeSeeded = false;

  pressure = 0; // the weight - mostly one-way
  everDeep = false;
  manualCollapse = false; // Y toggles a performer-forced collapse
  lightFade = 1; // 1 = full light, drains only on real collapse
  tension = 0; // vignette / anticipation

  cracks: GlassCrack[] = [];
  grainX!: Float32Array;
  grainY!: Float32Array;
  grainPhase!: Float32Array;
  breath = 0;
  beatPulse = 0; // fast-decaying whole-screen "heartbeat" hit
  smoothBass = 0;
  smoothMid = 0;
  smoothHigh = 0;

  // ── Foreground: the free-flying spark - the one thing you actually pilot ─
  readonly SPARK_TRAIL_LEN = 36;
  readonly BOLT_MAX_LEN_FRACTION = 0.26; // discharge reach as a fraction of min(w,h)
  readonly SNAP_RADIUS_FRACTION = 0.15; // how close to a crack before the spark grounds onto it
  readonly IDLE_SECONDS_BEFORE_AUTOFLIGHT = 10; // no controller input this long -> autopilot flies it
  lastAttachedCrack: GlassCrack = null; // edge-detect for the "just grounded" jolt
  lastSparkInputMillis = 0; // real-input timestamp; drives the 10s idle autopilot
  moveInputX = 0; // raw left-stick reading, set in applyController
  moveInputY = 0;
  aimAngle = 0; // right-stick direction/magnitude for the discharge
  aimMag = 0;
  sparkFrozen = false; // L3 - freeze movement in place
  recenterRequested = false; // R3 - consumed in drawScene (needs pg dims)
  sparkX = -1; // -1 = not yet placed; lazy-inits to screen center
  sparkY = -1;
  sparkVX = 0;
  sparkVY = 0;
  sparkBurst = 0; // decaying release/gasp flash
  sparkTrailX: Float32Array = new Float32Array(this.SPARK_TRAIL_LEN);
  sparkTrailY: Float32Array = new Float32Array(this.SPARK_TRAIL_LEN);
  sparkTrailIdx = 0;
  sparkTrailFilled = 0;
  teslaBolt: Float32Array[] = []; // rebuilt each frame: x1,y1,x2,y2
  // The bolt is rebuilt every frame from these preallocated pieces (one
  // segment and at most one branch per step), so rebuilding makes no garbage.
  // A branch has a fifth element: render() tells them apart by length.
  static readonly TESLA_BOLT_STEPS = 7;
  readonly boltSegmentPool: Float32Array[] = Array.from({ length: ParalyzedScene.TESLA_BOLT_STEPS }, () => new Float32Array(4));
  readonly boltBranchPool: Float32Array[] = Array.from({ length: ParalyzedScene.TESLA_BOLT_STEPS }, () => new Float32Array(5));
  readonly closestPointResult: Float32Array = new Float32Array(3);
  rechargeTimer = new Every(25 / TUNED_AT_FPS); // was every 25th frame at 60 fps
  // The bolt is rebuilt with fresh jitter on every drawn frame, so it draws
  // more random numbers per second at 144 fps than at 60. Its own generator
  // keeps that from shifting the shared random() sequence, which picks where
  // cracks appear and which way bass hits jolt the spark.
  readonly BOLT_RANDOM_SEED = 7;
  boltRandom = new JavaRandom(this.BOLT_RANDOM_SEED);
  boltRandomBetween(low: number, high: number): number {
    return low + this.boltRandom.nextFloat() * (high - low);
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    // ── Energy envelope ─────────────────────────────────────────────────
    this.longEnergy = lerp(this.longEnergy, app.analyzer.master, ease(this.ENERGY_FOLLOW));
    this.trendEnergy = lerp(this.trendEnergy, app.analyzer.master, ease(this.TREND_FOLLOW));

    if (!this.rangeSeeded && this.longEnergy > 0) {
      this.runningMin = this.runningMax = this.longEnergy;
      this.rangeSeeded = true;
    }
    if (this.longEnergy > this.runningMax) this.runningMax = this.longEnergy;
    else this.runningMax = lerp(this.runningMax, this.longEnergy, ease(this.RANGE_ADAPT));
    if (this.longEnergy < this.runningMin) this.runningMin = this.longEnergy;
    else this.runningMin = lerp(this.runningMin, this.longEnergy, ease(this.RANGE_ADAPT));

    const intensity =
      this.runningMax > this.runningMin ? constrain((this.longEnergy - this.runningMin) / (this.runningMax - this.runningMin), 0, 1) : 0;

    if (this.pressure > 0.55) this.everDeep = true;
    const collapsing =
      this.manualCollapse ||
      (this.everDeep && this.trendEnergy - this.longEnergy > this.COLLAPSE_DROP * (this.runningMax - this.runningMin));

    const target = constrain(intensity + this.pPressure.value, 0, 1);
    if (target > this.pressure) this.pressure = lerp(this.pressure, target, ease(this.PRESSURE_RISE));
    // else: holds - cracks don't un-happen just because it got quieter for a moment

    // Light only ever drains during a genuine collapse; otherwise it holds.
    if (collapsing) this.lightFade = lerp(this.lightFade, 0.15, ease(this.FADE_ONLY_ON_COLLAPSE));

    // Cracks live, fade, and retire - the network keeps moving instead of
    // freezing solid. Pressure sets how busy it stays, not a fixed picture.
    for (const c of this.cracks) c.ageFrames += stepAt60(1);
    for (let i = this.cracks.length - 1; i >= 0; i--) {
      if (this.cracks[i].ageFrames > this.cracks[i].lifeFrames) this.cracks.splice(i, 1)[0];
    }

    // Spawn new fractures as accumulated pressure demands more of them.
    // A small baseline exists from the start - the pane was never whole.
    const wantCracks = 3 + int(this.pressure * (this.MAX_CRACKS - 3));
    let spawnTries = 0;
    while (this.cracks.length < wantCracks && spawnTries < 40) {
      const x = app.random(pg.width);
      const y = app.random(pg.height);
      spawnTries++;
      if (inCrimeSceneSilhouette(x, y, pg.width, pg.height)) continue; // leave the outline untouched
      this.cracks.push(new GlassCrack(x, y, this.CRACK_DEPTH, pg.width, pg.height));
    }

    // Anticipation: tighten before a predicted major drop, never release on it.
    let anticipation = 0;
    if (app.dropPredictor != null && app.dropPredictor.isReady && app.audio.player != null) {
      anticipation = app.dropPredictor.majorImminentDropFactor(app.audio.player.position(), 4.0);
    }
    this.tension = lerp(this.tension, constrain(this.pressure * 0.7 + anticipation * 0.3, 0, 1), ease(0.05));

    this.smoothBass = lerp(this.smoothBass, app.analyzer.bass, ease(0.18));
    this.smoothMid = lerp(this.smoothMid, app.analyzer.mid, ease(0.18));
    this.smoothHigh = lerp(this.smoothHigh, app.analyzer.high, ease(0.22));

    // Beat = a gasp: a handful of existing fractures flicker bright and a
    // glint races along them - trapped energy hunting for a way out, still
    // contained by the pane. Harder hits wake more of the network at once.
    if (beatOnce() && this.cracks.length !== 0 && this.pressure > 0.08) {
      const flashes = 1 + int(constrain(this.smoothBass * 4, 0, this.cracks.length - 1));
      for (let f = 0; f < flashes; f++) {
        const gc = this.cracks[int(app.random(this.cracks.length))];
        gc.flash = 1;
        gc.sparkPos = 0;
      }
      this.beatPulse = 1;
    }
    this.beatPulse *= decay(0.88);
    for (const c of this.cracks) {
      c.flash *= decay(0.85);
      if (c.sparkPos >= 0) {
        c.sparkPos += stepAt60(1.6 + this.smoothBass * 1.5);
        if (c.sparkPos > c.segments.length) c.sparkPos = -1;
      }
    }

    this.breath += stepAt60(0.006);

    // ── Foreground spark: free-flying, inertial movement (left stick) ──────
    if (this.sparkX < 0) {
      this.sparkX = pg.width * 0.5;
      this.sparkY = pg.height * 0.5;
    } // lazy-init to center
    if (this.recenterRequested) {
      this.sparkX = pg.width * 0.5;
      this.sparkY = pg.height * 0.5;
      this.sparkVX = 0;
      this.sparkVY = 0;
      this.sparkBurst = 1;
      this.recenterRequested = false;
    }
    // No controller input for a while - the spark flies itself, wandering
    // the pane on slow Perlin drift instead of just sitting there.
    const autoFlight = millis() - this.lastSparkInputMillis > this.IDLE_SECONDS_BEFORE_AUTOFLIGHT * 1000;
    if (autoFlight && !this.sparkFrozen) {
      const t = millis() * 0.00035;
      this.moveInputX = (app.noise(t, 11.3) * 2 - 1) * 1.4;
      this.moveInputY = (app.noise(t, 47.9) * 2 - 1) * 1.4;
    }

    const moveAccel = min(pg.width, pg.height) * 0.0022;
    const moveMaxSpeed = min(pg.width, pg.height) * 0.016;
    const margin = min(pg.width, pg.height) * 0.04;
    if (!this.sparkFrozen) {
      this.sparkVX = constrain(this.sparkVX + stepAt60(this.moveInputX * moveAccel), -moveMaxSpeed, moveMaxSpeed);
      this.sparkVY = constrain(this.sparkVY + stepAt60(this.moveInputY * moveAccel), -moveMaxSpeed, moveMaxSpeed);
      this.sparkVX *= decay(0.92);
      this.sparkVY *= decay(0.92); // drag - release the stick and it glides to a stop
      this.sparkX += stepAt60(this.sparkVX);
      this.sparkY += stepAt60(this.sparkVY);
      if (this.sparkX < margin) {
        this.sparkX = margin;
        this.sparkVX = abs(this.sparkVX) * 0.3;
      }
      if (this.sparkX > pg.width - margin) {
        this.sparkX = pg.width - margin;
        this.sparkVX = -abs(this.sparkVX) * 0.3;
      }
      if (this.sparkY < margin) {
        this.sparkY = margin;
        this.sparkVY = abs(this.sparkVY) * 0.3;
      }
      if (this.sparkY > pg.height - margin) {
        this.sparkY = pg.height - margin;
        this.sparkVY = -abs(this.sparkVY) * 0.3;
      }
    }
    // A hard bass hit jolts the spark off course mid-flight - restless, same
    // as the rest of the pane never quite settling.
    if (beatOnce() && this.smoothBass > 0.32 && !this.sparkFrozen) {
      const joltA = app.random(TWO_PI);
      const joltMag = moveMaxSpeed * (0.6 + 0.8 * this.smoothBass);
      this.sparkVX += cos(joltA) * joltMag;
      this.sparkVY += sin(joltA) * joltMag;
      this.sparkBurst = max(this.sparkBurst, 0.7);
    }
    this.sparkBurst *= decay(0.88);

    // While flying itself, aim the discharge the way it's headed rather
    // than wherever the right stick was last left.
    if (autoFlight && abs(this.sparkVX) + abs(this.sparkVY) > 0.01) {
      this.aimAngle = atan2(this.sparkVY, this.sparkVX);
      this.aimMag = 0.55 + 0.25 * app.noise(millis() * 0.0006, 91.2);
    }

    // Trail history is pushed once per 60 Hz tick so it covers the same
    // stretch of time at any frame rate.
    if (newTick()) {
      this.sparkTrailX[this.sparkTrailIdx] = this.sparkX;
      this.sparkTrailY[this.sparkTrailIdx] = this.sparkY;
      this.sparkTrailIdx = (this.sparkTrailIdx + 1) % this.SPARK_TRAIL_LEN;
      this.sparkTrailFilled = min(this.sparkTrailFilled + 1, this.SPARK_TRAIL_LEN);
    }

    // Fly close enough to an existing crack and the discharge grounds onto
    // it instead of free-aiming - snapping to the network as you move.
    for (const cr of this.cracks) cr.liveThisFrame = false;
    let nearestCrack: GlassCrack = null;
    let nearestX = 0;
    let nearestY = 0;
    let nearestDist = Number.MAX_VALUE;
    for (const cr of this.cracks) {
      for (const seg of cr.segments) {
        const cp = closestPointOnSegment(this.sparkX, this.sparkY, seg[0], seg[1], seg[2], seg[3], this.closestPointResult);
        if (cp[2] < nearestDist) {
          nearestDist = cp[2];
          nearestX = cp[0];
          nearestY = cp[1];
          nearestCrack = cr;
        }
      }
    }
    const snapRadius = min(pg.width, pg.height) * this.SNAP_RADIUS_FRACTION;
    const attached = nearestCrack != null && nearestDist < snapRadius;

    let bx2: number;

    let by2: number;
    if (attached) {
      bx2 = nearestX;
      by2 = nearestY;
      nearestCrack.liveThisFrame = true;
      if (nearestCrack !== this.lastAttachedCrack) {
        // Just grounded on a new crack - a bright jolt down it.
        nearestCrack.flash = 1;
        nearestCrack.sparkPos = 0;
        this.sparkBurst = max(this.sparkBurst, 0.5);
      } else if (this.rechargeTimer.ready()) {
        // Stayed attached - keep recharging it rather than going dark.
        nearestCrack.flash = max(nearestCrack.flash, 0.6);
        if (nearestCrack.sparkPos < 0) nearestCrack.sparkPos = 0;
      }
    } else {
      // Nothing to ground on - free-aim discharge (right stick), bass swells its reach.
      const boltLen = min(pg.width, pg.height) * this.BOLT_MAX_LEN_FRACTION * this.aimMag * (0.65 + 0.35 * this.smoothBass);
      bx2 = this.sparkX + cos(this.aimAngle) * boltLen;
      by2 = this.sparkY + sin(this.aimAngle) * boltLen;
    }
    this.lastAttachedCrack = attached ? nearestCrack : null;

    // Tesla-coil discharge: a jittery, occasionally-branching arc instead of
    // a plain line - rebuilt fresh every frame so it crackles rather than sits.
    this.buildTeslaBolt(this.sparkX, this.sparkY, bx2, by2);

    this.render(pg, intensity, this.sparkX, this.sparkY, this.aimMag, attached);
  }

  // Jagged mid-point-displacement bolt from (x1,y1) to (x2,y2), with small
  // side-branches near the live end - a Tesla coil discharge, not a wire.
  buildTeslaBolt(x1: number, y1: number, x2: number, y2: number): void {
    this.teslaBolt.length = 0;
    const segs = ParalyzedScene.TESLA_BOLT_STEPS;
    const jitter = min(app.width, app.height) * 0.018 * (0.4 + this.tension);
    let px = x1;
    let py = y1;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      let bx = lerp(x1, x2, t) + this.boltRandomBetween(-jitter, jitter);
      let by = lerp(y1, y2, t) + this.boltRandomBetween(-jitter, jitter);
      if (i === segs) {
        bx = x2;
        by = y2;
      } // always land exactly on the spark
      const segment = this.boltSegmentPool[i - 1];
      segment[0] = px;
      segment[1] = py;
      segment[2] = bx;
      segment[3] = by;
      this.teslaBolt.push(segment);
      // occasional short branch fork, more likely near the live (spark) end
      if (i > 2 && this.boltRandomBetween(0, 1) < 0.16 + 0.25 * (i / segs)) {
        // fps-ok: bolt shape, rebuilt each frame, not a per-frame event
        const fa = this.boltRandomBetween(0, TWO_PI);
        const flen = jitter * this.boltRandomBetween(1.5, 3.5);
        const branch = this.boltBranchPool[i - 1];
        branch[0] = bx;
        branch[1] = by;
        branch[2] = bx + cos(fa) * flen;
        branch[3] = by + sin(fa) * flen;
        branch[4] = 1; // flagged as a branch via extra element
        this.teslaBolt.push(branch);
      }
      px = bx;
      py = by;
    }
  }

  render(pg: PGraphics, intensity: number, sparkX: number, sparkY: number, aimMag: number, attached: boolean): void {
    const hueT = constrain(this.pHue.value * 0.4 + this.pressure * 0.5, 0, 1);
    // cold numb blue-gray (low hueT) → warm panicked amber-gray (high hueT)
    const rC = lerp(20, 70, hueT);
    const gC = lerp(24, 40, hueT);
    const bC = lerp(32, 24, hueT);
    pg.background(rC * 0.3, gC * 0.3, bC * 0.35);
    pg.pushStyle();

    // ── Heartbeat wash - the whole pane answers a hit, then settles ─────
    pg.blendMode(ADD);
    pg.noStroke();
    if (this.beatPulse > 0.02) {
      pg.fill(lerp(60, 120, hueT), lerp(70, 60, hueT), lerp(100, 50, hueT), 26 * this.beatPulse * this.pGlow.value);
      pg.rect(0, 0, pg.width, pg.height);
    }

    // ── Something behind the glass - a soft glow, out of reach ──────────
    // Smooth continuous falloff (many thin steps, Gaussian-ish) instead of a
    // handful of big jumps - that's what reads as "rings" instead of a glow.
    // It also drifts on a slow arc like the sun crossing the sky - the world
    // keeps moving on the other side of the glass while nothing in here does.
    let arcT: number;
    const songLen = app.audio != null ? app.audio.getLength() : 0;
    if (songLen > 0) arcT = constrain(app.audio.getPosition() / songLen, 0, 1);
    else arcT = (animationFrames() % 5400) / 5400.0; // ~90s loop when length is unknown (device input)
    const glowX = lerp(pg.width * 0.1, pg.width * 0.9, arcT);
    const glowY = lerp(pg.height * 0.6, pg.height * 0.14, sin(arcT * PI));
    const glowPulse = 0.8 + 0.12 * sin(this.breath) + 0.25 * this.smoothBass + 0.3 * this.beatPulse;
    const glowDim = this.lightFade * (1 - this.pressure * 0.4);
    const maxR = min(pg.width, pg.height) * 0.34 * glowPulse;
    const peakAlpha = 30 * glowDim * this.pGlow.value;
    const glowSteps = 28;
    for (let i = glowSteps; i >= 1; i--) {
      const t = i / glowSteps;
      const rr = maxR * t;
      const a = peakAlpha * exp(-4.5 * t * t);
      pg.fill(lerp(110, 220, hueT), lerp(130, 160, hueT), lerp(190, 130, hueT), a);
      pg.ellipse(glowX, glowY, rr, rr);
    }
    pg.fill(255, 255, 250, 55 * glowDim * this.pGlow.value);
    pg.ellipse(glowX, glowY, maxR * 0.045, maxR * 0.045);
    pg.blendMode(BLEND);

    // ── Static grain - "can't feel anything" texture, alive not just noise ─
    if (this.grainX == null) {
      this.grainX = new Float32Array(this.GRAIN_COUNT);
      this.grainY = new Float32Array(this.GRAIN_COUNT);
      this.grainPhase = new Float32Array(this.GRAIN_COUNT);
      for (let i = 0; i < this.GRAIN_COUNT; i++) {
        this.grainX[i] = app.random(pg.width);
        this.grainY[i] = app.random(pg.height);
        this.grainPhase[i] = app.random(TWO_PI);
      }
    }
    pg.blendMode(ADD);
    const grainAlpha = (26 + 60 * this.smoothHigh + 30 * this.smoothMid) * this.pGrain.value;
    for (let i = 0; i < this.GRAIN_COUNT; i++) {
      const flick = 0.3 + 0.7 * app.noise(i * 0.7, animationFrames() * 0.025);
      pg.fill(190, 205, 220, grainAlpha * flick);
      const sz = max(1, (1.3 + this.beatPulse * 1.5) * app.uiScale());
      const speed = 0.4 + this.smoothMid * 1.6;
      pg.ellipse(this.grainX[i], this.grainY[i] - ((animationFrames() * speed + this.grainPhase[i] * 40) % pg.height), sz, sz);
    }
    pg.blendMode(BLEND);

    // ── The glass pane, under pressure - livelier: shimmer + traveling sparks
    const glowAmt = this.pGlow.value * this.lightFade;
    for (const c of this.cracks) {
      const fadeIn = constrain(c.ageFrames / 30.0, 0, 1); // grows in over 0.5s
      const remain = c.lifeFrames - c.ageFrames;
      const fadeOut = constrain(remain / 90.0, 0, 1); // fades out over ~1.5s before retiring
      const age = fadeIn * fadeOut;
      const shimmer = 0.82 + 0.18 * sin(animationFrames() * 0.04 + c.shimmerSeed);
      for (const seg of c.segments) {
        const depth = int(seg[4]);
        const depthFalloff = 1.0 / (1 + depth * 0.6);
        const liveBoost = c.liveThisFrame ? 1.6 : 1.0; // grounded spark makes this crack a live wire
        const baseAlpha = (55 + 150 * this.pressure) * depthFalloff * age * glowAmt * shimmer * liveBoost;
        const flashBoost = c.flash * 220 * depthFalloff;
        pg.stroke(
          lerp(190, 255, hueT),
          lerp(205, 210, hueT),
          lerp(255, 185, hueT),
          constrain(baseAlpha + flashBoost, 0, 255) * this.pCrack.value,
        );
        pg.strokeWeight(max(1, (2.4 - depth * 0.3 + this.beatPulse * 1.6 + c.flash * 1.2) * app.uiScale()));
        pg.line(seg[0], seg[1], seg[2], seg[3]);
      }
    }
    // Traveling glints - trapped energy racing along a fracture, contained.
    pg.blendMode(ADD);
    pg.noStroke();
    for (const c of this.cracks) {
      if (c.sparkPos < 0) continue;
      const idx = constrain(int(c.sparkPos), 0, c.segments.length - 1);
      const seg = c.segments[idx];
      const fade = 1 - c.sparkPos / max(1, c.segments.length);
      pg.fill(255, 250, 235, 230 * fade * this.pCrack.value);
      const sz = max(2, 5 * app.uiScale() * fade);
      pg.ellipse(seg[2], seg[3], sz, sz);
    }
    pg.blendMode(BLEND);

    // ── Vignette - tightens with tension, never fully releases ─────────
    pg.noStroke();
    const vigSteps = 5;
    for (let i = 0; i < vigSteps; i++) {
      const t = i / vigSteps;
      const a = (this.tension * 90 * (1 - t)) / this.pGlow.value;
      pg.fill(0, a);
      const inset = t * min(pg.width, pg.height) * 0.5;
      pg.rect(-inset * 0.2, -inset * 0.2, pg.width + inset * 0.4, pg.height + inset * 0.4);
    }

    // ── Foreground: the free-flying spark, ahead of the vignette, always readable
    pg.blendMode(ADD);
    pg.noStroke();
    // Idle (not aiming) still gets a faint residual crackle, not silence.
    // Grounded on a crack, the discharge runs at full charge regardless of aim.
    const chargeLevel = attached ? 1.0 : constrain(0.18 + 0.82 * aimMag, 0, 1);

    // Foreshortened windings expand around the discharge terminal.
    pg.noFill();
    for (let turn = 0; turn < 5; turn++) {
      const radius = app.uiScale() * (8 + turn * 3 + 4 * this.sparkBurst);
      const energy = 0.65 + 0.35 * sin(animationFrames() * 0.18 - turn);
      pg.stroke(120, 185, 255, 155 * chargeLevel * energy * this.pGlow.value);
      pg.strokeWeight(app.uiScale());
      pg.ellipse(sparkX, sparkY + turn * 4 * app.uiScale(), radius * 2, radius * 0.72);
    }

    // Tesla-coil arc - bright core + soft outer glow, flickering with tension.
    for (const b of this.teslaBolt) {
      const isBranch = b.length > 4;
      const flicker = 0.6 + 0.4 * app.noise(b[0] * 0.01, animationFrames() * 0.3);
      const boltAlpha = (isBranch ? 90 : 180) * chargeLevel * (0.5 + 0.5 * this.tension) * flicker * this.pCrack.value;
      pg.stroke(200, 220, 255, boltAlpha * 0.4);
      pg.strokeWeight(max(1, 4 * app.uiScale()));
      pg.line(b[0], b[1], b[2], b[3]);
      pg.stroke(255, 255, 250, boltAlpha);
      pg.strokeWeight(max(1, 1.4 * app.uiScale()));
      pg.line(b[0], b[1], b[2], b[3]);
    }

    // Fading trail behind the spark.
    pg.noFill();
    const trailSegs = this.sparkTrailFilled;
    if (trailSegs > 2) {
      pg.strokeWeight(max(1, 2 * app.uiScale()));
      for (let s = 1; s < trailSegs; s++) {
        const a = (this.sparkTrailIdx - s + this.SPARK_TRAIL_LEN * 2) % this.SPARK_TRAIL_LEN;
        const b = (this.sparkTrailIdx - s - 1 + this.SPARK_TRAIL_LEN * 2) % this.SPARK_TRAIL_LEN;
        const fade = 1.0 - s / trailSegs;
        pg.stroke(220, 230, 255, 140 * fade * fade * this.pCrack.value);
        pg.line(this.sparkTrailX[a], this.sparkTrailY[a], this.sparkTrailX[b], this.sparkTrailY[b]);
      }
    }

    // The spark itself - layered glow, brighter on release/gasp bursts.
    pg.noStroke();
    const sparkGlow = 1 + this.sparkBurst * 1.8;
    for (let layer = 4; layer >= 1; layer--) {
      const rr = (3 + layer * 3.5) * app.uiScale() * sparkGlow;
      pg.fill(220, 235, 255, (18 + 12 * this.sparkBurst) * this.pGlow.value);
      pg.ellipse(sparkX, sparkY, rr, rr);
    }
    pg.fill(255, 255, 255, 230);
    pg.ellipse(sparkX, sparkY, 4 * app.uiScale() * sparkGlow, 4 * app.uiScale() * sparkGlow);
    pg.blendMode(BLEND);

    pg.popStyle();
    pg.blendMode(BLEND); // never leak ADD into crossfade/HUD compositing
  }

  onEnter(): void {
    // Deliberately do not clear cracks/pressure history - carried damage
    // persists like the feeling does. Only reset the purely visual decay.
    this.lastSparkInputMillis = millis(); // fresh idle window on entry
  }

  onExit(): void {}

  applyController(c: Controller): void {
    // Both sticks are dedicated to the foreground spark - that's the one
    // thing in this scene you actually drive in real time. The ambient
    // knobs (pressure/hue/glow/grain/crack) stay reachable via keyboard
    // < > - + or the web UI, same as any SceneParam.
    const dz = 0.12;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    this.moveInputX = abs(lx) > dz ? lx : 0;
    this.moveInputY = abs(ly) > dz ? ly : 0;

    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    const rmag = constrain(sqrt(rx * rx + ry * ry), 0, 1);
    if (rmag > dz) {
      this.aimAngle = atan2(ry, rx);
      this.aimMag = rmag;
    } else this.aimMag = lerp(this.aimMag, 0, 0.08); // eases off rather than snapping

    const anyButton = c.aButton || c.bButton || c.xButton || c.yButton || c.leftStickClickButton || c.rightStickClickButton;
    if (abs(lx) > dz || abs(ly) > dz || rmag > dz || anyButton) this.lastSparkInputMillis = millis();

    if (c.aJustPressed) for (const q of this.params) q.reset();
    if (c.leftStickClickJustPressed) this.sparkFrozen = !this.sparkFrozen; // L3 - freeze in place
    if (c.rightStickClickJustPressed) this.recenterRequested = true; // R3 - snap back to center + burst
    if (c.xJustPressed) this.triggerGasp();
    if (c.yJustPressed) this.manualCollapse = !this.manualCollapse;
    if (c.bJustPressed) this.resetPane();
  }

  // A performer-triggered gasp - same shape as a beat hit, on demand, plus a
  // burst on the foreground spark.
  triggerGasp(): void {
    this.beatPulse = 1;
    this.sparkBurst = 1;
    const flashes = min(this.cracks.length, 5);
    for (let f = 0; f < flashes; f++) {
      const gc = this.cracks[int(app.random(this.cracks.length))];
      gc.flash = 1;
      gc.sparkPos = 0;
    }
  }

  // Wipe the pane clean and start the weight over from nothing.
  resetPane(): void {
    this.cracks.length = 0;
    this.pressure = 0;
    this.everDeep = false;
    this.manualCollapse = false;
    this.lightFade = 1;
    this.tension = 0;
    this.sparkX = -1;
    this.sparkY = -1;
    this.sparkVX = 0;
    this.sparkVY = 0;
    this.moveInputX = 0;
    this.moveInputY = 0;
    this.aimAngle = 0;
    this.aimMag = 0;
    this.sparkFrozen = false;
    this.recenterRequested = false;
    this.sparkTrailFilled = 0;
    this.sparkTrailIdx = 0;
    this.lastAttachedCrack = null;
  }

  handleKey(k: string): void {
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Paralyzed ===',
      '// the pane cracks under pressure, but never shatters',
      'intensity = normalize(longFollow(RMS), runningMin, runningMax)',
      'pressure  = rise fast toward intensity, holds - never un-cracks',
      'cracks    = live ~10-20s, fade, retire; pressure sets how many at once',
      'silhouette= body-shaped void, never drawn - cracks refuse to cross it',
      'collapse  = everDeep && (trend - long) > threshold * range',
      'lightFade = drains only on real collapse  // network stays, light leaves',
      'beat      = several cracks flicker + a glint races along  // a gasp',
      'spark     = LStick flies it, RStick aims a tesla-arc discharge',
      '          = hard bass hits jolt it off course mid-flight',
      'ground    = fly near a crack and the discharge snaps to it, sends a glint',
      'autopilot = 10s no input -> Perlin-drift flight, hands back the instant you touch a stick',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick', 'Fly the foreground spark anywhere on the pane'),
      new ControllerLayout('RStick', 'Aim the discharge (only when no crack is close enough to ground on)'),
      new ControllerLayout('L3', 'Freeze the spark in place'),
      new ControllerLayout('R3', 'Snap back to center + burst'),
      new ControllerLayout('A', 'Reset knobs to default'),
      new ControllerLayout('X', 'Trigger a gasp (crack flash + spark burst)'),
      new ControllerLayout('Y', 'Toggle forced collapse'),
      new ControllerLayout('B', 'Wipe the pane - reset pressure, cracks & spark'),
    ];
  }
}
