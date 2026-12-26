import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, millis, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  BLEND,
  CORNER,
  HSB,
  LEFT,
  LINES,
  PGraphics,
  PI,
  POINTS,
  TOP,
  TWO_PI,
  constrain,
  cos,
  exp,
  floor,
  int,
  lerp,
  max,
  min,
  round,
  sin,
  sqrt,
} from '../processing/index';

/**
 * FableMurmurationScene - Fable 5's signature scene.
 *
 * A murmuration of 2,400 points flying spring-flock physics between four
 * mathematical formations. Each particle owns a slot in every formation, so
 * the swarm never teleports - it FLIES from shape to shape, and the morph
 * knob can hold it mid-transformation indefinitely (half bloom, half galaxy).
 *
 *   0 BLOOM - phyllotaxis sphere: the golden angle spread onto a sphere,
 *               the same packing sunflowers use.
 *   1 GALAXY - three-arm logarithmic spiral disk with noise thickness.
 *   2 KNOT - a (3,2) torus knot threaded as a particle ribbon.
 *   3 SPECTRA - a live FFT ridge: ring position = frequency band, height =
 *               that band's energy right now. The music sculpts the shape.
 *
 * Audio wiring: bass tightens the formation spring, mids feed the orbital
 * swirl field, highs ignite white-hot sparkle on the fastest particles, and
 * every beat fires a radial shockwave through the whole flock.
 *
 * Built spine-native: all five knobs are SceneParams, so controller sticks,
 * keyboard, web sliders, AND the idle autopilot all drive it. Left alone,
 * the autopilot slowly drags the morph knob and the swarm keeps reforming
 * itself to the music - designed to be watched hands-off.
 *
 * Perf: positions batched into one beginShape(POINTS) + one (LINES) pass
 * (see reference: per-point point() calls are a P3D bottleneck). No PeasyCam,
 * no per-frame allocation.
 */
export class FableMurmurationScene extends IScene {
  // ── Flock ─────────────────────────────────────────────────────────────────
  readonly FLOCK_SIZE = 2400;
  readonly FORMATION_RADIUS = 330; // world units, before screen fit
  readonly DAMPING = 0.9; // velocity kept per frame
  readonly BASE_SPRING = 0.012; // pull toward formation slot at knob=1
  readonly SHOCK_KICK = 11.0; // beat shockwave velocity at full kick energy
  readonly SHOCK_DECAY = 0.86;
  readonly HUE_DRIFT_PER_SEC = 0.012; // palette slowly walks the color wheel

  // Drop burst - the "spread across the whole scene" moment. Fires when bass
  // spikes well above its own slow-moving average (a drop, not just a beat):
  // the formation spring lets go, the flock blows outward, then reforms.
  readonly BURST_TRIGGER_RATIO = 1.55; // bass vs slow average to call it a drop
  readonly BURST_MIN_BASS = 0.45; // and it must be genuinely loud
  readonly BURST_KICK = 26.0; // initial outward velocity
  readonly BURST_DECAY = 0.94; // slower than beat shock - it blooms
  readonly BURST_COOLDOWN_FRAMES = 240; // ≥4s apart so only real drops fire
  readonly BURST_HUE_JUMP = 0.09; // palette shifts on every drop

  // Breathing - the whole formation rides the track's loudness.
  readonly BREATHE_MIN = 0.74; // radius scale in silence
  readonly BREATHE_GAIN = 0.34; // + this much at full loudness

  px: Float32Array = new Float32Array(this.FLOCK_SIZE);

  py: Float32Array = new Float32Array(this.FLOCK_SIZE);

  pz: Float32Array = new Float32Array(this.FLOCK_SIZE);
  vx: Float32Array = new Float32Array(this.FLOCK_SIZE);
  vy: Float32Array = new Float32Array(this.FLOCK_SIZE);
  vz: Float32Array = new Float32Array(this.FLOCK_SIZE);

  // Formation slots, recomputed cheaply each frame (pure math, no allocation).
  readonly SHAPE_COUNT = 4;
  readonly SHAPE_NAMES: string[] = ['BLOOM', 'GALAXY', 'KNOT', 'SPECTRA'];

  beatShock = 0; // 1 on beat, decays - radial kick + flash
  burst = 0; // 1 on drop, decays slowly - full-scene scatter
  burstCooldown = 0; // in 60 fps frames, counted down by elapsed time
  orbitAngle = 0; // camera orbit
  hueBase = 0.62; // start in the blue-violet range
  smoothBass = 0;
  smoothMid = 0;
  smoothHigh = 0;
  smoothLoud = 0; // overall level, breathing input
  slowBass = 0.2; // very slow bass average - drop detection baseline
  smoothSpectrum: Float32Array = new Float32Array(48); // per-band lerp - raw FFT flickers

  // ── Live knobs (ParamRouter spine: sticks, keyboard, web, autopilot) ──────
  pMorph = new SceneParam('morph', 'Shape Morph', 0, this.SHAPE_COUNT - 1, 0);
  pSwirl = new SceneParam('swirl', 'Swirl Energy', 0, 2.5, 1);
  pPull = new SceneParam('pull', 'Formation Pull', 0.2, 3, 1);
  pGlow = new SceneParam('glow', 'Star Glow', 0.5, 3, 1.4);
  pTrail = new SceneParam('trail', 'Streak Length', 0, 2.5, 1);
  params: SceneParam[] = [this.pMorph, this.pSwirl, this.pPull, this.pGlow, this.pTrail];

  constructor() {
    super();
    this.scatterFlock();
  }

  // Start as a loose cloud so the first formation visibly assembles itself.
  scatterFlock(): void {
    for (let i = 0; i < this.FLOCK_SIZE; i++) {
      this.px[i] = app.random(-this.FORMATION_RADIUS, this.FORMATION_RADIUS) * 1.6;
      this.py[i] = app.random(-this.FORMATION_RADIUS, this.FORMATION_RADIUS) * 1.6;
      this.pz[i] = app.random(-this.FORMATION_RADIUS, this.FORMATION_RADIUS) * 1.6;
      this.vx[i] = this.vy[i] = this.vz[i] = 0;
    }
  }

  onEnter(): void {
    this.scatterFlock();
    this.beatShock = 0;
    this.burst = 0;
    this.burstCooldown = 120; // no instant drop-fire while the intro assembles
  }

  onExit(): void {}

  // ── Formation slot math ───────────────────────────────────────────────────
  // Slot i of shape s, written into slotOut[0..2]. Pure functions of (i, time,
  // live spectrum) - particles chase these, which is what makes morphs fly.
  slotOut: Float32Array = new Float32Array(3);

  // (if/else, not switch - the Processing preprocessor chokes on declarations
  // inside switch-case bodies; see smoke-test notes.)
  formationSlot(shape: number, i: number, t: number): void {
    const n = i / this.FLOCK_SIZE; // 0..1 along the flock
    const R = this.FORMATION_RADIUS;

    if (shape === 0) {
      // BLOOM - phyllotaxis sphere (golden angle 137.5°)
      const goldenAngle = PI * (3 - sqrt(5.0));
      const yLat = 1 - 2 * n; // -1..1 pole to pole
      const ringR = sqrt(max(0, 1 - yLat * yLat));
      const a = goldenAngle * i;
      this.slotOut[0] = cos(a) * ringR * R;
      this.slotOut[1] = yLat * R;
      this.slotOut[2] = sin(a) * ringR * R;
    } else if (shape === 1) {
      // GALAXY - three-arm logarithmic spiral disk
      const arm = i % 3;
      const along = n; // 0 core → 1 rim
      const spiralA = along * 4.2 + (arm * TWO_PI) / 3 + t * 0.05;
      const spiralR = R * 0.15 * exp(1.9 * along);
      const thick = (app.noise(i * 0.37, t * 0.2) - 0.5) * R * 0.22 * (1 - along * 0.6);
      this.slotOut[0] = cos(spiralA) * spiralR;
      this.slotOut[1] = thick;
      this.slotOut[2] = sin(spiralA) * spiralR;
    } else if (shape === 2) {
      // KNOT - (3,2) torus knot ribbon with tube width
      const a = n * TWO_PI;
      const tube = R * 0.1;
      const wob = i * 2.39996; // de-correlate tube offsets, golden-ish step
      const cx = R * 0.62 + R * 0.28 * cos(2 * a);
      this.slotOut[0] = cx * cos(3 * a) + tube * cos(wob);
      this.slotOut[1] = R * 0.28 * sin(2 * a) + tube * sin(wob);
      this.slotOut[2] = cx * sin(3 * a) + tube * cos(wob * 1.7);
    } else {
      // SPECTRA - ring of FFT bands, height = live band energy
      const bands = this.smoothSpectrum.length; // 48
      const band = int(n * bands) % bands;
      const a = n * TWO_PI;
      const energy = this.smoothSpectrum[band];
      const ringR = R * (0.75 + 0.1 * sin(a * 3 + t * 0.4));
      this.slotOut[0] = cos(a) * ringR;
      this.slotOut[1] = -energy * R * 0.9 + R * 0.25; // loud bands rise
      this.slotOut[2] = sin(a) * ringR;
    }
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    const t = millis() * 0.001;

    this.smoothBass = lerp(this.smoothBass, app.analyzer.bass, ease(0.15));
    this.smoothMid = lerp(this.smoothMid, app.analyzer.mid, ease(0.12));
    this.smoothHigh = lerp(this.smoothHigh, app.analyzer.high, ease(0.2));
    this.smoothLoud = lerp(this.smoothLoud, app.analyzer.master, ease(0.08));
    this.slowBass = lerp(this.slowBass, app.analyzer.bass, ease(0.01)); // ~2s memory
    const spectrumEase = ease(0.25);
    for (let b = 0; b < this.smoothSpectrum.length; b++) {
      this.smoothSpectrum[b] = lerp(this.smoothSpectrum[b], app.analyzer.spectrum[b], spectrumEase);
    }

    // Beat shock strength rides the actual kick energy - soft onsets nudge,
    // hard kicks slam. Stops dense tracks turning into constant mush.
    if (beatOnce()) this.beatShock = max(this.beatShock, 0.25 + this.smoothBass * 0.75);

    // Drop detection: bass far above its own recent average = the drop hit.
    if (this.burstCooldown > 0) this.burstCooldown = max(0, this.burstCooldown - stepAt60(1));
    const dropHit =
      this.smoothBass > this.slowBass * this.BURST_TRIGGER_RATIO && this.smoothBass > this.BURST_MIN_BASS && this.burstCooldown === 0;
    if (dropHit) {
      this.burst = 1;
      this.burstCooldown = this.BURST_COOLDOWN_FRAMES;
      this.hueBase = (this.hueBase + this.BURST_HUE_JUMP) % 1.0; // new color chapter per drop
    }

    this.hueBase = (this.hueBase + stepAt60(this.HUE_DRIFT_PER_SEC / 60.0)) % 1.0;

    // Morph endpoints: blend slot of floor(morph) with slot of ceil(morph).
    const shapeA = constrain(floor(this.pMorph.value), 0, this.SHAPE_COUNT - 1);
    const shapeB = constrain(shapeA + 1, 0, this.SHAPE_COUNT - 1);
    const shapeMix = this.pMorph.value - shapeA;

    // Quiet music = tight dim cloud, loud music = full bloom. During a drop
    // burst the spring nearly lets go, so the scatter fills the whole scene
    // before the formation pulls everyone home again.
    const breathe = this.BREATHE_MIN + this.BREATHE_GAIN * this.smoothLoud;
    const spring = this.BASE_SPRING * this.pPull.value * (1 + this.smoothBass * 1.6) * (1 - 0.85 * this.burst);
    const swirl = 0.05 * this.pSwirl.value * (0.2 + this.smoothMid * 2.2);
    const shockNow = this.beatShock * this.SHOCK_KICK;
    const burstNow = dropHit ? this.BURST_KICK : 0; // one-frame impulse, then free flight
    // Velocities are "per 60 fps frame"; forces and moves scale with this frame's length.
    const framesThisDraw = stepAt60(1);
    const damping = decay(this.DAMPING);

    // ── Physics ─────────────────────────────────────────────────────────────
    for (let i = 0; i < this.FLOCK_SIZE; i++) {
      this.formationSlot(shapeA, i, t);
      let tx = this.slotOut[0];
      let ty = this.slotOut[1];
      let tz = this.slotOut[2];
      if (shapeMix > 0.001) {
        this.formationSlot(shapeB, i, t);
        tx = lerp(tx, this.slotOut[0], shapeMix);
        ty = lerp(ty, this.slotOut[1], shapeMix);
        tz = lerp(tz, this.slotOut[2], shapeMix);
      }
      tx *= breathe;
      ty *= breathe;
      tz *= breathe;

      // Spring toward the slot + orbital swirl around Y + beat shockwave.
      this.vx[i] += (tx - this.px[i]) * spring * framesThisDraw;
      this.vy[i] += (ty - this.py[i]) * spring * framesThisDraw;
      this.vz[i] += (tz - this.pz[i]) * spring * framesThisDraw;

      this.vx[i] += -this.pz[i] * swirl * 0.02 * framesThisDraw; // tangential push = orbit, not noise:
      this.vz[i] += this.px[i] * swirl * 0.02 * framesThisDraw; // keeps the flock turning as one body

      if (shockNow > 0.01 || burstNow > 0) {
        const r = sqrt(this.px[i] * this.px[i] + this.py[i] * this.py[i] + this.pz[i] * this.pz[i]) + 1;
        // The shock pushes every frame while it fades (scaled by frame length);
        // the drop burst is a single impulse (not scaled).
        const kick = shockNow * framesThisDraw + burstNow * (0.7 + 0.6 * app.noise(i * 0.91)); // ragged edge
        this.vx[i] += (this.px[i] / r) * kick;
        this.vy[i] += (this.py[i] / r) * kick * 0.7;
        this.vz[i] += (this.pz[i] / r) * kick;
      }

      this.vx[i] *= damping;
      this.vy[i] *= damping;
      this.vz[i] *= damping;
      this.px[i] += this.vx[i] * framesThisDraw;
      this.py[i] += this.vy[i] * framesThisDraw;
      this.pz[i] += this.vz[i] * framesThisDraw;
    }
    this.beatShock *= decay(this.SHOCK_DECAY);
    this.burst *= decay(this.BURST_DECAY);

    // ── Render ──────────────────────────────────────────────────────────────
    pg.background(2, 2, 8);
    pg.pushMatrix();
    pg.pushStyle();

    // Slow orbit camera; bass leans the orbit speed, beat punches a tiny zoom.
    // When 8D panning is detected, the camera lets go of its own drift and
    // circles the flock at the same rate the sound laps the listener's head.
    const ownSpin = (0.0024 + this.smoothBass * 0.004) * app.analyzer.rotDir;
    this.orbitAngle += stepAt60(lerp(ownSpin, app.spatial.angularVelocity, app.spatial.orbitStrength));
    const fit = min(pg.width, pg.height) / 900.0; // world→screen fit, baked into verts
    pg.translate(pg.width * 0.5, pg.height * 0.5, (120 * this.beatShock + 200 * this.burst) * fit - 60); // dolly-in on hits
    pg.rotateY(this.orbitAngle);
    pg.rotateX(0.35 * sin(this.orbitAngle * 0.7) + 0.15);

    pg.colorMode(HSB, 1.0);
    pg.blendMode(ADD);

    // Pass 1 - velocity streaks: a line from just-behind to now. Reads as
    // motion blur and shows the flock's flow direction for free.
    const streak = this.pTrail.value * 2.2;
    if (streak > 0.05) {
      pg.strokeWeight(max(1, 1.2 * fit));
      pg.beginShape(LINES);
      for (let i = 0; i < this.FLOCK_SIZE; i++) {
        const hue = (this.hueBase + (i / this.FLOCK_SIZE) * 0.22) % 1.0;
        pg.stroke(hue, 0.85, 0.55, 0.35);
        pg.vertex(
          (this.px[i] - this.vx[i] * streak) * fit,
          (this.py[i] - this.vy[i] * streak) * fit,
          (this.pz[i] - this.vz[i] * streak) * fit,
        );
        pg.vertex(this.px[i] * fit, this.py[i] * fit, this.pz[i] * fit);
      }
      pg.endShape();
    }

    // Pass 2 - the stars themselves. Fast movers go white-hot when the highs
    // bite, and every star flares during a drop burst.
    pg.strokeWeight(max(1.5, (2.2 + this.smoothBass * 2.5) * this.pGlow.value * fit));
    pg.beginShape(POINTS);
    for (let i = 0; i < this.FLOCK_SIZE; i++) {
      const speed2 = this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i] + this.vz[i] * this.vz[i];
      const hue = (this.hueBase + (i / this.FLOCK_SIZE) * 0.22) % 1.0;
      const spark = i % 7 === 0 && speed2 > 2.5 && this.smoothHigh > 0.18;
      if (spark) pg.stroke(hue, 0.1, 1.0, 0.95);
      else pg.stroke(hue, 0.8 - 0.5 * this.burst, 0.85, 0.55 + 0.25 * this.smoothLoud + 0.3 * max(this.beatShock, this.burst));
      pg.vertex(this.px[i] * fit, this.py[i] * fit, this.pz[i] * fit);
    }
    pg.endShape();

    pg.blendMode(BLEND); // never leak ADD into crossfade/HUD compositing
    pg.popStyle();
    pg.popMatrix();

    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── top-left HUD ────────────────────────────────────────────────────────
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    const mg = 6 * app.uiScale();
    const form =
      shapeMix < 0.02
        ? this.SHAPE_NAMES[shapeA]
        : this.SHAPE_NAMES[shapeA] + '→' + this.SHAPE_NAMES[shapeB] + ' ' + round(shapeMix * 100) + '%';
    const show8d = app.spatial.orbitStrength > 0.05;
    pg.fill(0, 140);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 300 * app.uiScale(), mg * 2 + lh * (show8d ? 3 : 2));
    pg.fill(255, 220, 120);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Fable Murmuration  [' + form + ']', 12, 8 + mg);
    pg.fill(200, 200, 200);
    pg.text('2400 boids · spring flock · beat shockwave', 12, 8 + mg + lh);
    if (show8d) {
      pg.fill(140, 220, 255);
      pg.text(app.spatial.debugLine(), 12, 8 + mg + lh * 2);
    }
    pg.popStyle();
  }

  applyController(c: Controller): void {
    // Spine mapping: LX=morph, LY=swirl, RX=pull, RY=glow, LT/RT=streak, A=reset.
    routeParamsToSticks(c, this.params);
  }

  handleKey(k: string): void {
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Fable Murmuration ===',
      '// one flock, four formations - it flies between them',
      'slot[i] = lerp(shapeA(i), shapeB(i), morph)',
      'vel += (slot - pos) * spring(bass)',
      'vel += tangent(pos) * swirl(mid)      // orbit as one body',
      'on beat: vel += normalize(pos) * shock(kick energy)',
      'on drop: spring lets go -> full-scene scatter, reform',
      'radius breathes with loudness (quiet=tight, loud=bloom)',
      'BLOOM   = golden-angle sphere (sunflower packing)',
      'GALAXY  = r = 0.15R * e^(1.9n), 3 arms',
      'KNOT    = (3,2) torus knot ribbon',
      'SPECTRA = ring of 48 FFT bands, height = energy',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Shape morph'),
      new ControllerLayout('LStick ↕', 'Swirl energy'),
      new ControllerLayout('RStick ↔', 'Formation pull'),
      new ControllerLayout('RStick ↕', 'Star glow'),
      new ControllerLayout('LT / RT', 'Streak length'),
      new ControllerLayout('A Button', 'Reset knobs'),
    ];
  }
}
