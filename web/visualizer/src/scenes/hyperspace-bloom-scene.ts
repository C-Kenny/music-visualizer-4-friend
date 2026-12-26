import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { PlasmaOrb } from '../core/plasma-orb';
import {
  ADD,
  BLEND,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HALF_PI,
  HSB,
  PGraphics,
  PI,
  POINTS,
  RGB,
  TRIANGLE_STRIP,
  abs,
  constrain,
  cos,
  int,
  lerp,
  map,
  max,
  min,
  nf,
  pow,
  sin,
  sqrt,
} from '../processing/index';

/**
 * HyperspaceBloomScene (scene 52) - Superformula Bloom
 *
 * A living 3D organic bloom generated entirely from Johan Gielis's
 * "superformula" - a single equation that describes an astonishing range of
 * natural forms (flowers, starfish, diatoms, crystals) as you sweep its
 * parameters:
 *
 *     r(θ) = ( |cos(m·θ/4) / a|^n2  +  |sin(m·θ/4) / b|^n3 ) ^ (-1/n1)
 *
 * The 3D surface is the spherical product of two superformulas - one sweeping
 * latitude, one sweeping longitude. We morph the parameters live with the
 * music so the shape continually "blooms":
 *
 *   Bass → n1   (lower n1 = spikier, more aggressive petals)
 *   Mid  → m    (rotational symmetry / petal count)
 *   High → n2/n3 (edge sharpness, surface filigree)
 *   Beat → radial bloom-pulse + pollen burst
 *
 * Rendered as an additive wireframe with glowing vertices, an inner core
 * light, and pollen motes that spray off the surface on each beat and drift
 * outward before fading. The camera orbits slowly; the right stick steers it.
 *
 * Controller:
 *   LStick ↕ - n1 spikiness
 *   LStick ↔ - m symmetry (petal count)
 *   RStick ↔↕ - orbit camera (disables auto-orbit)
 *   LB / RB - palette
 *   A - bloom burst (manual)
 *   B - toggle face fill / wireframe-only
 *   X - reset params + recentre camera
 *   Y - toggle auto-orbit
 */
export class HyperspaceBloomScene extends IScene {
  orb = new PlasmaOrb();

  // ── Mesh resolution ─────────────────────────────────────────────────────────
  // LAT bands × LON segments. 40×80 ≈ 3200 verts - cheap because the two
  // superformulas are evaluated only once per row/column (120 evals/frame),
  // then combined as a spherical product.
  static readonly LAT = 40;
  static readonly LON = 80;

  // Per-row / per-column superformula caches (recomputed each frame).
  r1: Float32Array = new Float32Array(HyperspaceBloomScene.LAT + 1);
  cosT: Float32Array = new Float32Array(HyperspaceBloomScene.LAT + 1);
  sinT: Float32Array = new Float32Array(HyperspaceBloomScene.LAT + 1);
  r2: Float32Array = new Float32Array(HyperspaceBloomScene.LON + 1);
  cosP: Float32Array = new Float32Array(HyperspaceBloomScene.LON + 1);
  sinP: Float32Array = new Float32Array(HyperspaceBloomScene.LON + 1);

  // Flattened vertex grid (built each frame from the caches above).
  vx: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));
  vy: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));
  vz: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));
  // Same grid pre-multiplied by the on-screen world radius. We emit THESE so the
  // matrix carries only translate+rotate - never scale(). In P3D a strokeWeight
  // > 1 is built as triangulated geometry in model space, so a matrix scale()
  // would balloon every stroke to hundreds of px (the white-out bug). Baking the
  // scale into the coordinates keeps strokeWeight in honest pixels.
  sx: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));
  sy: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));
  sz: Float32Array = new Float32Array((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1));

  // ── Superformula parameters (smoothed toward audio-driven targets) ──────────
  m1 = 6; // latitude symmetry
  tM1 = 6;
  n11 = 1; // latitude n1 (spikiness)
  tN11 = 1;
  n21 = 1;
  tN21 = 1;
  n31 = 1;
  tN31 = 1;
  m2 = 6; // longitude symmetry
  tM2 = 6;
  n12 = 1;
  tN12 = 1;
  n22 = 1;
  tN22 = 1;
  n32 = 1;
  tN32 = 1;

  // Manual user offsets folded into the targets.
  userM = 6; // base symmetry the user can nudge
  userSpike = 1.0; // base n1 the user can nudge (lower = spikier)

  // ── Animation / audio ───────────────────────────────────────────────────────
  phase = 0;
  bloom = 0; // radial bloom-pulse, spikes on beat
  beatFlash = 0;
  sBass = 0;
  sMid = 0;
  sHigh = 0;

  // ── Camera ──────────────────────────────────────────────────────────────────
  camAzim = 0.6;
  camPitch = -0.3;
  tAzim = 0.6;
  tPitch = -0.3;
  autoOrbit = true;
  orbit = 0;

  // Largest vertex radius in the current mesh - used to normalize on-screen
  // size so spiky/low-n1 params can't overflow the screen.
  meshMaxR = 1;

  // ── Render options ──────────────────────────────────────────────────────────
  faceFill = false; // wireframe-only by default; faces blow out to white in ADD
  palette = 0;
  // Each palette: {hueA, hueB, hueShiftSpeed}
  palettes: Float32Array[] = [
    Float32Array.of(190, 320, 18),
    Float32Array.of(35, 150, 12),
    Float32Array.of(275, 200, 22),
    Float32Array.of(350, 60, 16),
    Float32Array.of(120, 285, 20),
  ];
  // cyan → magenta
  // amber → green
  // violet → blue
  // crimson → gold
  // green → purple

  // ── Pollen particle pool ────────────────────────────────────────────────────
  static readonly POLLEN = 320;
  ppx: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  ppy: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  ppz: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  pvx: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  pvy: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  pvz: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  plife: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN); // 1 → 0
  phue: Float32Array = new Float32Array(HyperspaceBloomScene.POLLEN);
  pcursor = 0;

  rendersEveryFrame(): boolean {
    return true;
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────
  onEnter(): void {
    this.orb.prepare();
    this.phase = 0;
    this.bloom = 0;
    this.beatFlash = 0;
    this.tAzim = this.camAzim;
    this.tPitch = this.camPitch;
    this.orbit = 0;
    for (let i = 0; i < HyperspaceBloomScene.POLLEN; i++) this.plife[i] = 0;
  }
  onExit(): void {}

  applyController(c: Controller): void {
    // LStick ↕ → spikiness (n1). Up = spikier (lower n1).
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5); // -1..1
    if (abs(ly) > 0.08) this.userSpike = constrain(this.userSpike + ly * 0.04, 0.15, 3.0);
    // LStick ↔ → symmetry.
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    if (abs(lx) > 0.1) this.userM = constrain(this.userM + lx * 0.1, 2, 20);

    // RStick → orbit camera.
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) {
      this.tAzim += rx * 0.05;
      this.autoOrbit = false;
    }
    if (abs(ry) > 0.08) {
      this.tPitch = constrain(this.tPitch + ry * 0.04, -1.45, 1.45);
      this.autoOrbit = false;
    }

    if (c.lbJustPressed) this.palette = (this.palette - 1 + this.palettes.length) % this.palettes.length;
    if (c.rbJustPressed) this.palette = (this.palette + 1) % this.palettes.length;
    if (c.aJustPressed) this.triggerBloom(1.0);
    if (c.bJustPressed) this.faceFill = !this.faceFill;
    if (c.yJustPressed) this.autoOrbit = !this.autoOrbit;
    if (c.xJustPressed) {
      this.userM = 6;
      this.userSpike = 1.0;
      this.palette = 0;
      this.tAzim = 0.6;
      this.tPitch = -0.3;
      this.autoOrbit = true;
    }
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.palette = (this.palette - 1 + this.palettes.length) % this.palettes.length;
        break;
      case ']':
        this.palette = (this.palette + 1) % this.palettes.length;
        break;
      case 'm':
        this.userM = constrain(this.userM - 1, 2, 20);
        break;
      case 'M':
        this.userM = constrain(this.userM + 1, 2, 20);
        break;
      case ' ':
        this.triggerBloom(1.0);
        break;
      case 'f':
      case 'F':
        this.faceFill = !this.faceFill;
        break;
      case 'y':
      case 'Y':
        this.autoOrbit = !this.autoOrbit;
        break;
      case 'r':
      case 'R':
        this.userM = 6;
        this.userSpike = 1.0;
        this.palette = 0;
        this.tAzim = 0.6;
        this.tPitch = -0.3;
        this.autoOrbit = true;
        break;
    }
  }

  triggerBloom(strength: number): void {
    this.bloom = max(this.bloom, strength);
    this.spawnPollen(int(24 + 40 * strength));
  }

  // ── Draw ──────────────────────────────────────────────────────────────────
  drawScene(pg: PGraphics): void {
    // Audio (smoothed so the shape morphs rather than jitters).
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.12));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.12));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.12));
    if (app.audio.beat.isOnset() && newTick()) {
      this.beatFlash = app.config.calmFactor();
      this.triggerBloom(0.7 + 0.6 * this.sBass);
    }
    this.beatFlash = lerp(this.beatFlash, 0, ease(0.06));
    this.bloom = lerp(this.bloom, 0, ease(0.05));

    this.phase += stepAt60(0.004 + this.sMid * 0.012);
    if (this.autoOrbit) {
      this.orbit += stepAt60(0.0035 + this.sMid * 0.004);
      this.tAzim = this.orbit;
    }
    this.camAzim = lerp(this.camAzim, this.tAzim, ease(0.08));
    this.camPitch = lerp(this.camPitch, this.tPitch, ease(0.08));

    // ── Parameter targets from audio + user nudges ──────────────────────────
    // Latitude superformula: symmetry from mid + user, n1 from bass + spike.
    this.tM1 = this.userM + this.sMid * 6;
    this.tN11 = constrain(this.userSpike - this.sBass * 0.55, 0.12, 3.0);
    this.tN21 = 1.0 + this.sHigh * 2.4;
    this.tN31 = 1.0 + this.sHigh * 2.4;
    // Longitude superformula: a complementary symmetry so the bloom is layered.
    this.tM2 = this.userM * 0.5 + 3 + this.sMid * 4;
    this.tN12 = constrain(this.userSpike * 1.1 - this.sBass * 0.4, 0.15, 3.0);
    this.tN22 = 1.0 + this.sHigh * 1.8 + sin(this.phase * 1.3) * 0.4;
    this.tN32 = 1.0 + this.sHigh * 1.8;

    const s = ease(0.1);
    this.m1 = lerp(this.m1, this.tM1, s);
    this.n11 = lerp(this.n11, this.tN11, s);
    this.n21 = lerp(this.n21, this.tN21, s);
    this.n31 = lerp(this.n31, this.tN31, s);
    this.m2 = lerp(this.m2, this.tM2, s);
    this.n12 = lerp(this.n12, this.tN12, s);
    this.n22 = lerp(this.n22, this.tN22, s);
    this.n32 = lerp(this.n32, this.tN32, s);

    this.buildMesh();
    this.updatePollen();

    // ── Render ──────────────────────────────────────────────────────────────
    const ts = app.uiScale();
    // Normalize so the largest vertex maps to a fixed fraction of the screen.
    // Guarantees the bloom fits regardless of how spiky the params get.
    const worldR = (min(pg.width, pg.height) * (0.34 + this.bloom * 0.05)) / this.meshMaxR;
    const vcount = (HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1);
    for (let k = 0; k < vcount; k++) {
      this.sx[k] = this.vx[k] * worldR;
      this.sy[k] = this.vy[k] * worldR;
      this.sz[k] = this.vz[k] * worldR;
    }

    pg.beginDraw();
    // Additive glow reads best with depth test off - overlapping wireframe and
    // pollen sum into light instead of z-fighting. Re-enabled before endDraw.
    pg.hint(DISABLE_DEPTH_TEST);
    pg.background(2, 2, 7 + int(this.beatFlash * 6));
    pg.colorMode(HSB, 360, 100, 100, 100);

    pg.pushMatrix();
    pg.translate(pg.width * 0.5, pg.height * 0.5, 0);
    pg.rotateY(this.camAzim);
    pg.rotateX(this.camPitch);
    // NOTE: no scale() here - vertices are pre-scaled (sx/sy/sz) so strokeWeight
    // stays in pixels. See the sx[] field comment.

    const hueA = this.palettes[this.palette][0];
    const hueB = this.palettes[this.palette][1];
    const hueSpd = this.palettes[this.palette][2];
    const hueRot = this.phase * hueSpd;

    // Inner core glow - a soft additive sphere pulsing with bass. Low detail
    // + few layers keeps it cheap (sphere() at default detail is costly).
    pg.blendMode(ADD);
    pg.noStroke();
    pg.sphereDetail(12);
    // coreR in pixels: (frac)*meshMaxR*worldR; meshMaxR cancels worldR's divisor.
    const coreR = (0.18 + this.sBass * 0.12 + this.bloom * 0.1) * this.meshMaxR * worldR;
    for (let i = 3; i >= 1; i--) {
      const f = i / 3.0;
      pg.fill((hueA + hueRot) % 360, 60, 80, 8 * (1.0 - f) + this.beatFlash * 6);
      pg.sphere(coreR * (0.4 + f * 1.4));
    }

    // Depth is off in the wireframe pass. Draw only the near shell once.
    pg.hint(ENABLE_DEPTH_TEST);
    pg.fill((hueA + hueRot) % 360, 65, 100, 48);
    this.orb.drawOrb(pg, coreR * 0.85, this.phase * 2, this.beatFlash, false);
    pg.hint(DISABLE_DEPTH_TEST);

    // ── Optional translucent faces ──────────────────────────────────────────
    if (this.faceFill) {
      pg.blendMode(ADD);
      pg.noStroke();
      for (let la = 0; la < HyperspaceBloomScene.LAT; la++) {
        const fLat = la / HyperspaceBloomScene.LAT;
        const hue = (lerp(hueA, hueB, fLat) + hueRot) % 360;
        const alpha = 6 + this.sHigh * 10 + this.beatFlash * 6;
        pg.fill(hue, 70, 55 + this.sHigh * 25, alpha);
        pg.beginShape(TRIANGLE_STRIP);
        for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo++) {
          const a = this.idx(la, lo);
          const b = this.idx(la + 1, lo);
          pg.vertex(this.sx[a], this.sy[a], this.sz[a]);
          pg.vertex(this.sx[b], this.sy[b], this.sz[b]);
        }
        pg.endShape();
      }
    }

    // ── Wireframe (latitude rings) ────────────────────────────────────────────
    // BLEND, not ADD - additive lines pile up to solid white where rings
    // overlap. BLEND keeps each ring a crisp colored stroke over the dark bg.
    pg.blendMode(BLEND);
    pg.noFill();
    pg.strokeWeight((1.1 + this.sHigh * 0.8 + this.bloom * 0.8) * ts);
    for (let la = 0; la <= HyperspaceBloomScene.LAT; la++) {
      const fLat = la / HyperspaceBloomScene.LAT;
      const hue = (lerp(hueA, hueB, fLat) + hueRot) % 360;
      const bri = 70 + this.sHigh * 25 + this.beatFlash * 5;
      pg.stroke(hue, 85, bri, 78);
      pg.beginShape();
      for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo++) {
        const a = this.idx(la, lo);
        pg.vertex(this.sx[a], this.sy[a], this.sz[a]);
      }
      pg.endShape();
    }
    // Longitude ribs (sparser - every 4th column) for a woven look.
    pg.strokeWeight((0.9 + this.bloom * 0.6) * ts);
    for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo += 4) {
      const fLon = lo / HyperspaceBloomScene.LON;
      const hue = (lerp(hueB, hueA, fLon) + hueRot) % 360;
      pg.stroke(hue, 70, 60 + this.sMid * 20, 55);
      pg.beginShape();
      for (let la = 0; la <= HyperspaceBloomScene.LAT; la++) {
        const a = this.idx(la, lo);
        pg.vertex(this.sx[a], this.sy[a], this.sz[a]);
      }
      pg.endShape();
    }

    // ── Glowing vertices on the bloom edge ───────────────────────────────────
    // Batched into one beginShape(POINTS) per row - individual point() calls
    // are a separate GL draw each and were the main FPS sink. ADD here is fine:
    // sparse points, so they sparkle rather than fill.
    pg.blendMode(ADD);
    pg.strokeWeight((3.0 + this.sBass * 3.0) * ts);
    for (let la = 0; la <= HyperspaceBloomScene.LAT; la += 3) {
      const fLat = la / HyperspaceBloomScene.LAT;
      const hue = (lerp(hueA, hueB, fLat) + hueRot + 40) % 360;
      pg.stroke(hue, 50, 95, 35 + this.beatFlash * 40);
      pg.beginShape(POINTS);
      for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo += 5) {
        const a = this.idx(la, lo);
        pg.vertex(this.sx[a], this.sy[a], this.sz[a]);
      }
      pg.endShape();
    }

    // ── Pollen ───────────────────────────────────────────────────────────────
    // Bucketed by remaining life into 3 batched POINTS passes (instead of one
    // point() per mote) so the fade survives without hundreds of draw calls.
    pg.strokeWeight(2.5 * ts);
    const pHue = (this.palettes[this.palette][1] + hueRot + 20) % 360;
    const bandMin: Float32Array = Float32Array.of(0.66, 0.33, 0.0);
    const bandMax: Float32Array = Float32Array.of(1.01, 0.66, 0.33);
    const bandAlpha: Float32Array = Float32Array.of(75, 45, 20);
    for (let band = 0; band < 3; band++) {
      pg.stroke(pHue, 55, 100, bandAlpha[band]);
      pg.beginShape(POINTS);
      for (let i = 0; i < HyperspaceBloomScene.POLLEN; i++) {
        const l = this.plife[i];
        if (l > bandMin[band] && l <= bandMax[band]) pg.vertex(this.ppx[i] * worldR, this.ppy[i] * worldR, this.ppz[i] * worldR);
      }
      pg.endShape();
    }

    pg.popMatrix();

    // ── HUD (unified terminal style) ──────────────────────────────────────────
    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);
    const hud: string[] = [
      'm(sym): ' + nf(this.m1, 1, 1) + ' / ' + nf(this.m2, 1, 1) + '   n1: ' + nf(this.n11, 1, 2),
      'palette ' +
        (this.palette + 1) +
        '/' +
        this.palettes.length +
        '   faces:' +
        (this.faceFill ? 'on' : 'off') +
        '   orbit:' +
        (this.autoOrbit ? 'auto' : 'manual'),
      'bass ' + this.bar(this.sBass) + ' mid ' + this.bar(this.sMid) + ' high ' + this.bar(this.sHigh),
      'LStick spike/sym  RStick orbit  A burst  B faces  Y orbit  X reset',
    ];
    app.sceneHUD(pg, 'Hyperspace Bloom', hud);

    pg.hint(ENABLE_DEPTH_TEST);
    pg.endDraw();
  }

  // ── Mesh construction ───────────────────────────────────────────────────────
  buildMesh(): void {
    // Latitude θ ∈ [-π/2, π/2]; longitude φ ∈ [-π, π].
    for (let la = 0; la <= HyperspaceBloomScene.LAT; la++) {
      const t = map(la, 0, HyperspaceBloomScene.LAT, -HALF_PI, HALF_PI);
      this.r1[la] = this.superR(t, this.m1, this.n11, this.n21, this.n31);
      this.cosT[la] = cos(t);
      this.sinT[la] = sin(t);
    }
    for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo++) {
      const p = map(lo, 0, HyperspaceBloomScene.LON, -PI, PI);
      this.r2[lo] = this.superR(p, this.m2, this.n12, this.n22, this.n32);
      this.cosP[lo] = cos(p);
      this.sinP[lo] = sin(p);
    }
    // Spherical product of the two superformulas. Track the largest radius so
    // the whole bloom can be normalized to a fixed on-screen size - otherwise
    // a low-n1 (spiky) frame produces radii up to the clamp and overflows.
    let maxR2 = 1e-4;
    for (let la = 0; la <= HyperspaceBloomScene.LAT; la++) {
      const rl = this.r1[la];
      const ct = this.cosT[la];
      const st = this.sinT[la];
      for (let lo = 0; lo <= HyperspaceBloomScene.LON; lo++) {
        const k = this.idx(la, lo);
        const rL = this.r2[lo];
        const x = rl * ct * rL * this.cosP[lo];
        const y = rl * st; // pole-to-pole axis = Y
        const z = rl * ct * rL * this.sinP[lo];
        this.vx[k] = x;
        this.vy[k] = y;
        this.vz[k] = z;
        const r2v = x * x + y * y + z * z;
        if (r2v > maxR2) maxR2 = r2v;
      }
    }
    this.meshMaxR = sqrt(maxR2);
  }

  // Gielis superformula radius. Guards against div-by-zero / NaN blowups.
  superR(angle: number, m: number, n1: number, n2: number, n3: number): number {
    const t = (m * angle) / 4.0;
    const c = abs(cos(t));
    const s = abs(sin(t));
    // a = b = 1
    const p1 = pow(c, n2);
    const p2 = pow(s, n3);
    const sum = p1 + p2;
    if (sum < 1e-6) return 0;
    const r = pow(sum, -1.0 / max(n1, 0.05));
    if (Number.isNaN(r) || !Number.isFinite(r)) return 0;
    return constrain(r, 0, 4.0); // clamp spikes so a frame can't explode the mesh
  }

  idx(la: number, lo: number): number {
    return la * (HyperspaceBloomScene.LON + 1) + lo;
  }

  // ── Pollen ──────────────────────────────────────────────────────────────────
  spawnPollen(count: number): void {
    for (let n = 0; n < count; n++) {
      const i = this.pcursor;
      this.pcursor = (this.pcursor + 1) % HyperspaceBloomScene.POLLEN;
      // Spawn at a random surface vertex, fling outward along its radius.
      const k = int(app.random((HyperspaceBloomScene.LAT + 1) * (HyperspaceBloomScene.LON + 1)));
      const x = this.vx[k];
      const y = this.vy[k];
      const z = this.vz[k];
      const len = sqrt(x * x + y * y + z * z) + 1e-4;
      const spd = 0.006 + app.random(0.012);
      this.ppx[i] = x;
      this.ppy[i] = y;
      this.ppz[i] = z;
      this.pvx[i] = (x / len) * spd + app.random(-0.003, 0.003);
      this.pvy[i] = (y / len) * spd + app.random(-0.003, 0.003);
      this.pvz[i] = (z / len) * spd + app.random(-0.003, 0.003);
      this.plife[i] = 1.0;
      this.phue[i] = (this.palettes[this.palette][1] + app.random(-30, 30) + 360) % 360;
    }
  }

  updatePollen(): void {
    for (let i = 0; i < HyperspaceBloomScene.POLLEN; i++) {
      if (this.plife[i] <= 0) continue;
      this.ppx[i] += stepAt60(this.pvx[i]);
      this.ppy[i] += stepAt60(this.pvy[i]);
      this.ppz[i] += stepAt60(this.pvz[i]);
      this.pvy[i] += stepAt60(0.0002); // faint gravity so motes settle
      this.plife[i] -= stepAt60(0.012);
    }
  }

  // Tiny 4-cell text meter for the HUD.
  bar(v: number): string {
    const n = int(constrain(v * 4, 0, 4));
    const b: string[] = ['....', '|...', '||..', '|||.', '||||'];
    return b[n];
  }

  // ── IScene overlays ─────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Hyperspace Bloom ===',
      '  Gielis superformula (2003)',
      '',
      'r(θ) = ( |cos(mθ/4)/a|^n2',
      '       + |sin(mθ/4)/b|^n3 )^(-1/n1)',
      '',
      '3D surface = spherical product',
      'of two superformulas:',
      '  one sweeps latitude (θ),',
      '  one sweeps longitude (φ).',
      '',
      'Audio mapping:',
      '  Bass → n1  (spikiness)',
      '  Mid  → m   (petal symmetry)',
      '  High → n2/n3 (edge filigree)',
      '  Beat → bloom pulse + pollen',
      '',
      'One equation, endless flowers.',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Spikiness (n1)'),
      new ControllerLayout('LStick ↔', 'Symmetry (m)'),
      new ControllerLayout('RStick', 'Orbit camera'),
      new ControllerLayout('LB / RB', 'Palette'),
      new ControllerLayout('A', 'Bloom burst'),
      new ControllerLayout('B', 'Faces on/off'),
      new ControllerLayout('Y', 'Auto-orbit'),
      new ControllerLayout('X', 'Reset'),
    ];
  }
}
