import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { Every, TUNED_AT_FPS, animationFrames, ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { PlasmaOrb } from '../core/plasma-orb';
import { sceneBuffers } from '../core/scene-buffer-pool';
import {
  ADD,
  BLEND,
  CENTER,
  CLOSE,
  HALF_PI,
  HSB,
  LEFT,
  P3D,
  PGraphics,
  PI,
  RGB,
  TOP,
  TRIANGLES,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  sin,
  sqrt,
} from '../processing/index';

/**
 * MerkabaStarScene (scene 42) - v2 (3D)
 *
 * The Merkaba (Stella Octangula) - two regular tetrahedra inscribed in the
 * same cube, forming a 3D Star of David / Star Tetrahedron.
 *
 * Geometry: two tetrahedra use the alternating corners of a cube with
 * side 2R/√3. Their intersection is a regular octahedron.
 *
 *   Cube vertices at (±1, ±1, ±1)
 *   Tet A: (1,1,1)  (1,-1,-1)  (-1,1,-1)  (-1,-1,1)
 *   Tet B: (-1,-1,-1)  (-1,1,1)  (1,-1,1)  (1,1,-1)
 *   Oct:   midpoints (±1,0,0)  (0,±1,0)  (0,0,±1)
 *
 * Render: glow pass (thick ADD) + core pass (thin), vertex sphere nodes,
 * optional semi-transparent faces and circumsphere great circles.
 *
 * Audio:
 *   Bass - circumradius pulse + vertex glow
 *   Mid - auto-rotation speed
 *   High - edge brightness + shimmer pass
 *   Beat - vertex expansion burst + white flash
 *
 * Controller:
 *   RStick ↔↕ - orbit camera
 *   LStick ↕ - zoom
 *   LT (hold) - slow rotation
 *   RT (hold) - fast rotation
 *   A - toggle semi-transparent faces
 *   B - cycle colour mode (blue/cyan → rainbow → gold)
 *   LB / RB - geometry mode (merkaba → +octahedron → +great circles)
 *   X - reset camera & speed
 *   Y - trigger manual beat
 */
export class MerkabaStarScene extends IScene {
  orb = new PlasmaOrb();

  // ── Off-screen 3D buffer ───────────────────────────────────────────────────
  buf!: PGraphics;

  // ── Audio ─────────────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;
  beatExpand = 0; // 0-1, decays after beat (drives vertex burst)

  // ── Camera ────────────────────────────────────────────────────────────────
  camAzim = 0.55;
  camElev = 0.3;
  camDist = 630;
  targetDist = 630;

  // ── Rotation ──────────────────────────────────────────────────────────────
  rotSpeed = 0.004;
  targetRotSpeed = 0.004;

  // Multi-axis rotation - 5 distinct paths.
  // Each row: [X-rate, Y-orbit-rate, Z-rate] as multiples of rotSpeed.
  // Y-orbit-rate drives camAzim (camera circles the star).
  // X and Z rotate the world geometry so you see different faces over time.
  // Setting Y-orbit-rate to 0 freezes the camera → pure geometric tumble.
  rotX = 0;
  rotZ = 0;
  rotPath = 0;
  readonly PATH_FRAMES_AT_60 = 500; // ~8 s on each rotation path
  nextPath = new Every(this.PATH_FRAMES_AT_60 / TUNED_AT_FPS);
  PATH_RATES: Float32Array[] = [
    Float32Array.of(0.0, 1.0, 0.0),
    Float32Array.of(0.6, 1.0, 0.0),
    Float32Array.of(0.0, 0.7, 0.6),
    Float32Array.of(1.0, 0.0, 0.0),
    Float32Array.of(0.4, 0.8, 0.5),
  ];
  // 0: classic orbit only
  // 1: orbit + strong forward tilt
  // 2: orbit + barrel roll
  // 3: pure X tumble - camera frozen
  // 4: all-axis compound tumble

  // ── Visual flags ──────────────────────────────────────────────────────────
  colorMode = 0; // 0=blue/cyan  1=rainbow  2=gold
  showFaces = false; // semi-transparent filled faces
  geoMode = 0; // 0=merkaba  1=+octahedron  2=+great circles

  // ── Stella Octangula vertices (unit cube corners, magnitude = √3) ──────────
  //    Scaled to circumradius R by multiplying by R / sqrt(3)
  tetA: Float32Array[] = [Float32Array.of(1, 1, 1), Float32Array.of(1, -1, -1), Float32Array.of(-1, 1, -1), Float32Array.of(-1, -1, 1)];
  tetB: Float32Array[] = [Float32Array.of(-1, -1, -1), Float32Array.of(-1, 1, 1), Float32Array.of(1, -1, 1), Float32Array.of(1, 1, -1)];

  // All 6 edges of a tetrahedron (by vertex index)
  tetEdges: Int32Array[] = [
    Int32Array.of(0, 1),
    Int32Array.of(0, 2),
    Int32Array.of(0, 3),
    Int32Array.of(1, 2),
    Int32Array.of(1, 3),
    Int32Array.of(2, 3),
  ];

  // 4 faces of a tetrahedron
  tetFaces: Int32Array[] = [Int32Array.of(0, 1, 2), Int32Array.of(0, 1, 3), Int32Array.of(0, 2, 3), Int32Array.of(1, 2, 3)];

  // Octahedron (intersection of A ∩ B) - circumradius 1 (scale by R/√3 too)
  oct: Float32Array[] = [
    Float32Array.of(1, 0, 0),
    Float32Array.of(-1, 0, 0),
    Float32Array.of(0, 1, 0),
    Float32Array.of(0, -1, 0),
    Float32Array.of(0, 0, 1),
    Float32Array.of(0, 0, -1),
  ];
  octEdges: Int32Array[] = [
    Int32Array.of(0, 2),
    Int32Array.of(0, 3),
    Int32Array.of(0, 4),
    Int32Array.of(0, 5),
    Int32Array.of(1, 2),
    Int32Array.of(1, 3),
    Int32Array.of(1, 4),
    Int32Array.of(1, 5),
    Int32Array.of(2, 4),
    Int32Array.of(2, 5),
    Int32Array.of(3, 4),
    Int32Array.of(3, 5),
  ];

  // ── IScene lifecycle ───────────────────────────────────────────────────────
  onEnter(): void {
    this.orb.prepare();
    // Borrowed from the shared pool, not made per visit (see SceneBufferPool).
    this.buf = sceneBuffers.borrow(this, this.buf, app.sceneBuffer.width, app.sceneBuffer.height, P3D, 4);
    this.camAzim = 0.55;
    this.camElev = 0.3;
    this.beatExpand = 0;
    this.rotX = 0;
    this.rotZ = 0;
    this.rotPath = 0;
    this.nextPath.waited = 0;
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  onExit(): void {
    sceneBuffers.release(this.buf);
    this.buf = null;
  }

  // ── Controller ────────────────────────────────────────────────────────────
  applyController(c: Controller): void {
    if (c.aJustPressed) this.showFaces = !this.showFaces;
    if (c.bJustPressed) this.colorMode = (this.colorMode + 1) % 3;
    if (c.lbJustPressed) this.geoMode = (this.geoMode - 1 + 3) % 3;
    if (c.rbJustPressed) this.geoMode = (this.geoMode + 1) % 3;
    if (c.xJustPressed) {
      this.camAzim = 0.55;
      this.camElev = 0.3;
      this.targetDist = 630;
      this.targetRotSpeed = 0.004;
      this.rotX = 0;
      this.rotZ = 0;
    }
    if (c.yJustPressed) this.sBeat = 1.0;

    // LStick ↕ = zoom
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    if (abs(ly) > 0.08) this.targetDist = constrain(this.targetDist + ly * 14, 180, 1500);

    // RStick = orbit
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) this.camAzim += rx * 0.032;
    if (abs(ry) > 0.08) this.camElev = constrain(this.camElev + ry * 0.026, -HALF_PI * 0.88, HALF_PI * 0.88);

    // LT/RT = rotation speed
    if (c.lt > 0.15) this.targetRotSpeed = lerp(this.targetRotSpeed, 0.0003, 0.08);
    if (c.rt > 0.15) this.targetRotSpeed = lerp(this.targetRotSpeed, 0.026, 0.08);
  }

  handleKey(k: string): void {
    switch (k) {
      case 'f':
      case 'F':
        this.showFaces = !this.showFaces;
        break;
      case 'c':
      case 'C':
        this.colorMode = (this.colorMode + 1) % 3;
        break;
      case 'r':
      case 'R':
        this.camAzim = 0.55;
        this.camElev = 0.3;
        this.targetDist = 630;
        this.targetRotSpeed = 0.004;
        this.rotX = 0;
        this.rotZ = 0;
        break;
      case '[':
        this.geoMode = (this.geoMode - 1 + 3) % 3;
        break;
      case ']':
        this.geoMode = (this.geoMode + 1) % 3;
        break;
    }
  }

  handleMouseWheel(delta: number): void {
    this.targetDist = constrain(this.targetDist + delta * 25, 180, 1500);
  }

  // ── Draw ──────────────────────────────────────────────────────────────────
  drawScene(pg: PGraphics): void {
    this.buf = sceneBuffers.borrow(this, this.buf, pg.width, pg.height, P3D, 4);

    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.07));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.07));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.07));
    if (app.audio.beat.isOnset() && newTick()) {
      this.sBeat = 1.0;
      this.beatExpand = app.config.calmFactor();
    }
    this.sBeat = lerp(this.sBeat, 0, ease(0.07));
    this.beatExpand = lerp(this.beatExpand, 0, ease(0.11));

    this.camDist = lerp(this.camDist, this.targetDist, ease(0.06));
    this.rotSpeed = lerp(this.rotSpeed, this.targetRotSpeed, ease(0.05));

    const spd = stepAt60(app.analyzer.rotDir * this.rotSpeed * (1.0 + this.sMid * 2.0));
    const pr = this.PATH_RATES[this.rotPath];

    // Y-orbit rate varies per path (0 = camera frozen → pure geometric tumble)
    this.camAzim += spd * pr[1];
    // World geometry tilt and roll - the visible "different direction" per path
    this.rotX += spd * pr[0];
    this.rotZ += spd * pr[2];

    // Advance path every ~8 s - distinct enough to notice
    if (this.nextPath.ready()) this.rotPath = (this.rotPath + 1) % 5;

    // Circumradius: bass pulse + beat expansion
    const R = 165.0 * (1.0 + this.sBass * 0.16 + this.sBeat * 0.24 + this.beatExpand * 0.1);
    const sr = R / sqrt(3.0); // per-vertex scale factor

    const glow = 0.5 + this.sBass * 0.55 + this.sBeat * 0.55 + this.sHigh * 0.35;
    const ts = app.uiScale();

    // ── 3D render to buf ──────────────────────────────────────────────────
    this.buf.beginDraw();
    this.buf.background(3, 5, 16);

    const eyeX = this.camDist * cos(this.camElev) * sin(this.camAzim);
    const eyeY = this.camDist * sin(this.camElev);
    const eyeZ = this.camDist * cos(this.camElev) * cos(this.camAzim);
    this.buf.camera(eyeX, eyeY, eyeZ, 0, 0, 0, 0, 1, 0);
    this.buf.perspective(PI / 3.5, this.buf.width / this.buf.height, 5, 5000);

    // Extra tilt/roll applied to geometry (camera orbit is handled via camAzim above)
    this.buf.rotateX(this.rotX);
    this.buf.rotateZ(this.rotZ);

    this.buf.blendMode(ADD);
    this.buf.noFill();

    // ── Glow pass (thick, semi-transparent) ───────────────────────────────
    this.drawTetEdges(this.buf, this.tetA, sr, glow, true, 10.0, 0.1);
    this.drawTetEdges(this.buf, this.tetB, sr, glow, false, 10.0, 0.1);

    // ── Core pass (thin, bright) ───────────────────────────────────────────
    const coreW = 1.6 + this.sHigh * 0.7;
    this.drawTetEdges(this.buf, this.tetA, sr, glow, true, coreW, 0.88);
    this.drawTetEdges(this.buf, this.tetB, sr, glow, false, coreW, 0.88);

    // ── High-energy shimmer - complementary hue, very thin ────────────────
    if (this.sHigh > 0.35) {
      this.drawTetEdges(this.buf, this.tetA, sr, this.sHigh, true, 0.6, this.sHigh * 0.28);
      this.drawTetEdges(this.buf, this.tetB, sr, this.sHigh, false, 0.6, this.sHigh * 0.28);
    }

    // ── Optional octahedron (inner structure) ─────────────────────────────
    if (this.geoMode >= 1) {
      this.buf.strokeWeight(ts * 0.65);
      for (const e of this.octEdges) {
        this.setEdgeColor(this.buf, true, e[0] + e[1] + 20, glow * 0.45, 0.4);
        this.buf.line(
          this.oct[e[0]][0] * sr,
          this.oct[e[0]][1] * sr,
          this.oct[e[0]][2] * sr,
          this.oct[e[1]][0] * sr,
          this.oct[e[1]][1] * sr,
          this.oct[e[1]][2] * sr,
        );
      }
    }

    // ── Circumsphere great circles - always visible, brighter in geoMode 2 ──
    {
      const gcScale = this.geoMode === 0 ? 0.35 : this.geoMode === 1 ? 0.62 : 1.0;
      this.drawGreatCircles(this.buf, R, glow, ts, gcScale);
    }

    // ── Vertex spheres (pulse on beat) ────────────────────────────────────
    const vr = (8.0 + this.sBeat * 14 + this.beatExpand * 10) * ts;
    this.drawVertexSpheres(this.buf, this.tetA, sr, glow, true, vr);
    this.drawVertexSpheres(this.buf, this.tetB, sr, glow, false, vr);

    // ── Semi-transparent faces ────────────────────────────────────────────
    if (this.showFaces) {
      this.drawTetFaces(this.buf, this.tetA, sr, glow, true);
      this.drawTetFaces(this.buf, this.tetB, sr, glow, false);
    }

    this.buf.blendMode(BLEND);
    this.buf.endDraw();

    // ── Blit to pg + 2D HUD ───────────────────────────────────────────────
    pg.beginDraw();
    pg.background(0);
    pg.blendMode(BLEND);
    pg.image(this.buf, 0, 0);

    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const modeNames: string[] = ['Blue/Cyan', 'Rainbow', 'Gold'];
    const geoNames: string[] = ['Merkaba', '+Octahedron', '+Circles'];
    pg.textFont(app.monoFont);
    pg.fill(255, 255, 255, 165 + int(this.sBeat * 90));
    pg.textSize(18 * ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Merkaba / Stella Octangula', 16 * ts, 12 * ts);

    pg.fill(255, 255, 255, 85);
    pg.textSize(9 * ts);
    pg.text(
      'Colour: ' + modeNames[this.colorMode] + '  |  Geo: ' + geoNames[this.geoMode] + (this.showFaces ? '  |  faces' : ''),
      16 * ts,
      36 * ts,
    );
    pg.text('A faces   B colour   [ ] geo   R reset   scroll zoom', 16 * ts, 48 * ts);

    this.drawAudioBar(pg, ts);
    pg.endDraw();
  }

  // ── 3D draw helpers ────────────────────────────────────────────────────────

  drawTetEdges(b: PGraphics, v: Float32Array[], sr: number, glow: number, isA: boolean, weight: number, alpha: number): void {
    b.strokeWeight(weight);
    b.noFill();
    for (const e of this.tetEdges) {
      this.setEdgeColor(b, isA, e[0] + e[1], glow, alpha);
      b.line(v[e[0]][0] * sr, v[e[0]][1] * sr, v[e[0]][2] * sr, v[e[1]][0] * sr, v[e[1]][1] * sr, v[e[1]][2] * sr);
    }
  }

  drawTetFaces(b: PGraphics, v: Float32Array[], sr: number, glow: number, isA: boolean): void {
    b.noStroke();
    for (let fi = 0; fi < this.tetFaces.length; fi++) {
      const f = this.tetFaces[fi];
      this.setFaceColor(b, isA, fi, glow * 0.5, 0.1 + this.sBeat * 0.07);
      b.beginShape(TRIANGLES);
      b.vertex(v[f[0]][0] * sr, v[f[0]][1] * sr, v[f[0]][2] * sr);
      b.vertex(v[f[1]][0] * sr, v[f[1]][1] * sr, v[f[1]][2] * sr);
      b.vertex(v[f[2]][0] * sr, v[f[2]][1] * sr, v[f[2]][2] * sr);
      b.endShape();
    }
  }

  drawVertexSpheres(b: PGraphics, v: Float32Array[], sr: number, glow: number, isA: boolean, vr: number): void {
    b.noStroke();
    for (const vtx of v) {
      this.setVertexColor(b, isA, glow, 0.85);
      b.pushMatrix();
      b.translate(vtx[0] * sr, vtx[1] * sr, vtx[2] * sr);
      if (this.colorMode === 1) this.orb.drawOrb(b, vr, this.rotX * 3, this.sBeat, false);
      else b.sphere(vr);
      b.popMatrix();
    }
  }

  drawGreatCircles(b: PGraphics, R: number, glow: number, ts: number, scale: number): void {
    b.noFill();
    const segs = 96;
    const baseA = constrain(0.35 + this.sMid * 0.3 + this.sBeat * 0.2, 0, 1) * scale;
    const weight = ts * (0.85 + this.sHigh * 0.55) * scale;

    // Glow pass (thicker, low alpha)
    b.strokeWeight(weight * 3.5);
    this.setEdgeColor(b, true, 10, glow * 0.55 * scale, baseA * 0.18);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(cos(ang) * R, sin(ang) * R, 0);
    }
    b.endShape(CLOSE);
    this.setEdgeColor(b, false, 11, glow * 0.55 * scale, baseA * 0.18);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(cos(ang) * R, 0, sin(ang) * R);
    }
    b.endShape(CLOSE);
    this.setEdgeColor(b, true, 12, glow * 0.55 * scale, baseA * 0.18);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(0, cos(ang) * R, sin(ang) * R);
    }
    b.endShape(CLOSE);

    // Core pass (thin, bright)
    b.strokeWeight(weight);
    this.setEdgeColor(b, true, 10, glow * 0.68 * scale, baseA);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(cos(ang) * R, sin(ang) * R, 0);
    }
    b.endShape(CLOSE);
    this.setEdgeColor(b, false, 11, glow * 0.68 * scale, baseA);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(cos(ang) * R, 0, sin(ang) * R);
    }
    b.endShape(CLOSE);
    this.setEdgeColor(b, true, 12, glow * 0.68 * scale, baseA);
    b.beginShape();
    for (let i = 0; i <= segs; i++) {
      const ang = (TWO_PI * i) / segs;
      b.vertex(0, cos(ang) * R, sin(ang) * R);
    }
    b.endShape(CLOSE);
  }

  // ── Colour helpers ─────────────────────────────────────────────────────────

  setEdgeColor(b: PGraphics, isA: boolean, idx: number, bright: number, alpha: number): void {
    bright = constrain(bright, 0, 1);
    alpha = constrain(alpha, 0, 1);
    switch (this.colorMode) {
      case 0:
        // blue/cyan
        if (isA) b.stroke(65, 185 + int(bright * 70), 255, int(alpha * 218));
        else b.stroke(90, 255, 230, int(alpha * 200));
        break;
      case 1: {
        // rainbow
        b.colorMode(HSB, 360, 100, 100, 255);
        const h = (idx * 52 + (isA ? 0 : 30) + animationFrames() * 0.35) % 360;
        b.stroke(h, 70, 52 + int(bright * 48), int(alpha * 215));
        b.colorMode(RGB, 255);
        break;
      }
      case 2: {
        // gold
        const g = 155 + int(bright * 100);
        if (isA) b.stroke(int(g), int(g * 0.84), int(g * 0.12), int(alpha * 215));
        else b.stroke(int(g * 0.88), int(g * 0.7), 12, int(alpha * 200));
        break;
      }
    }
  }

  setFaceColor(b: PGraphics, isA: boolean, idx: number, bright: number, alpha: number): void {
    bright = constrain(bright, 0, 1);
    alpha = constrain(alpha, 0, 1);
    switch (this.colorMode) {
      case 0:
        if (isA) b.fill(40, 100 + int(bright * 100), 200, int(alpha * 255));
        else b.fill(50, 170 + int(bright * 85), 170, int(alpha * 255));
        break;
      case 1: {
        b.colorMode(HSB, 360, 100, 100, 255);
        const h = (idx * 52 + (isA ? 0 : 30) + animationFrames() * 0.35) % 360;
        b.fill(h, 65, 40 + int(bright * 35), int(alpha * 255));
        b.colorMode(RGB, 255);
        break;
      }
      case 2: {
        const g = 100 + int(bright * 90);
        b.fill(int(g), int(g * 0.84), 12, int(alpha * 255));
        break;
      }
    }
  }

  setVertexColor(b: PGraphics, isA: boolean, bright: number, alpha: number): void {
    bright = constrain(bright, 0, 1);
    alpha = constrain(alpha, 0, 1);
    switch (this.colorMode) {
      case 0:
        if (isA) b.fill(110, 200 + int(bright * 55), 255, int(alpha * 255));
        else b.fill(130, 255, 240, int(alpha * 255));
        break;
      case 1: {
        b.colorMode(HSB, 360, 100, 100, 255);
        const h = (isA ? 210 : 130) + animationFrames() * 0.5;
        b.fill(h % 360, 60, 72 + int(bright * 28), int(alpha * 255));
        b.colorMode(RGB, 255);
        break;
      }
      case 2: {
        const g = 210 + int(bright * 45);
        b.fill(int(g), int(g * 0.85), 60, int(alpha * 255));
        break;
      }
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
  }

  // ── Audio bar (bottom-left) ────────────────────────────────────────────────
  drawAudioBar(pg: PGraphics, ts: number): void {
    if (!app.showsHud) return;
    const bx = 16 * ts;
    const by = pg.height - 30 * ts;
    const bw = 7 * ts;
    const bh = 22 * ts;
    const gap = 11 * ts;
    const lbl: string[] = ['B', 'M', 'H'];
    const lvl: Float32Array = Float32Array.of(this.sBass, this.sMid, this.sHigh);
    const col: Int32Array = Int32Array.of(app.g.color(0, 190, 255), app.g.color(0, 255, 130), app.g.color(255, 90, 255));
    pg.noStroke();
    for (let i = 0; i < 3; i++) {
      const fh = bh * lvl[i];
      pg.fill(35, 35, 35, 160);
      pg.rect(bx + i * gap, by, bw, bh, 2);
      pg.fill(col[i]);
      pg.rect(bx + i * gap, by + bh - fh, bw, fh, 2);
      pg.fill(255, 255, 255, 75);
      pg.textSize(7 * ts);
      pg.textAlign(CENTER, TOP);
      pg.text(lbl[i], bx + i * gap + bw * 0.5, by + bh + 2 * ts);
    }
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Merkaba / Stella Octangula ===',
      '',
      'Two tetrahedra in a common cube:',
      '  A: (1,1,1)(1,-1,-1)(-1,1,-1)(-1,-1,1)',
      '  B: (-1,-1,-1)(-1,1,1)(1,-1,1)(1,1,-1)',
      '  A∩B = regular octahedron',
      '',
      'Bass  → circumradius pulse',
      'Mid   → rotation speed',
      'High  → edge brightness',
      'Beat  → vertex expansion burst',
      '',
      'A faces  B colour  [ ] geo',
      'RStick orbit   LT/RT speed',
      'R reset   scroll zoom',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('RStick ↔↕', 'Orbit camera'),
      new ControllerLayout('LT / RT', 'Rotation speed'),
      new ControllerLayout('A', 'Toggle faces'),
      new ControllerLayout('B', 'Cycle colour mode'),
      new ControllerLayout('LB / RB', 'Geometry mode'),
      new ControllerLayout('X', 'Reset camera & speed'),
      new ControllerLayout('Y', 'Manual beat trigger'),
    ];
  }
}
