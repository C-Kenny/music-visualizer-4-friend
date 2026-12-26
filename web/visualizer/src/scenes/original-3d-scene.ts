import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { animationFrames, beatOnce, ease, millis, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { sceneBuffers } from '../core/scene-buffer-pool';
import {
  ADD,
  BLEND,
  CORNER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  EXCLUSION,
  HSB,
  LEFT,
  P3D,
  PGraphics,
  PI,
  RGB,
  ROUND,
  SUBTRACT,
  TOP,
  TRIANGLES,
  TWO_PI,
  abs,
  constrain,
  cos,
  int,
  lerp,
  max,
  min,
  nf,
  radians,
  sin,
} from '../processing/index';

/**
 * Original3DScene (scene 40)
 *
 * The original mandala scene rebuilt with real 3D geometry:
 *   - Flat quad diamonds → 3D double-pyramids at 4 corners
 *   - Flat bezier fins   → 3D curved blades that sweep through Y+Z
 *   - Flat purple circle → Thick wireframe torus
 *   - Flat waveform line → 3D helix ribbon wrapping the composition
 *
 * Same colours, same audio reactivity, same controls - but truly 3D.
 */
export class Original3DScene extends IScene {
  buf!: PGraphics;

  // ── Camera ────────────────────────────────────────────────────────────────
  camAzim = 0.3;
  camElev = 0.35;
  camDist = 550;
  targetDist = 550;
  autoRotSpeed = 0.0025;

  // ── Scale ─────────────────────────────────────────────────────────────────
  S = 0;

  // ── Fins ──────────────────────────────────────────────────────────────────
  fins = 14;
  finYOffset = -90;
  targetFinYOffset = -90;
  finClockwise = false;
  rainbowFins = false;
  drawFins = true;

  // ── Diamonds ──────────────────────────────────────────────────────────────
  drawDiamonds = true;
  diamondDistCenter = 0;
  diamondGrowing = true;

  // ── toggles ───────────────────────────────────────────────────────────────
  drawWaveform = true;
  drawRing = true;
  bgEnabled = true;

  // ── Audio ─────────────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  beatFlash = 0;

  // ── Fin cycle ─────────────────────────────────────────────────────────────
  finRedness = 0;
  finRednessRising = true;
  canChangeFinDir = true;
  lastFinCheck = 0;

  // ── Blend ─────────────────────────────────────────────────────────────────
  blendIdx = 0;
  blendModes: Int32Array = Int32Array.of(BLEND, ADD, SUBTRACT, EXCLUSION);
  blendNames: string[] = ['BLEND', 'ADD', 'SUBTRACT', 'EXCLUSION'];
  changeBlendMode(): void {
    this.blendIdx = (this.blendIdx + 1) % this.blendModes.length;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  onEnter(): void {
    // Borrowed from the shared pool, not made per visit (see SceneBufferPool).
    this.buf = sceneBuffers.borrow(this, this.buf, app.sceneBuffer.width, app.sceneBuffer.height, P3D, 4);
    this.S = min(app.sceneBuffer.width, app.sceneBuffer.height) * 0.45;
    this.diamondDistCenter = this.S * 0.07;
  }
  onExit(): void {
    sceneBuffers.release(this.buf);
    this.buf = null;
  }

  // ── Controller ────────────────────────────────────────────────────────────

  applyController(c: Controller): void {
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    if (abs(ly) > 0.08) this.targetFinYOffset = constrain(this.targetFinYOffset + ly * 3, -200, 50);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) this.camAzim += rx * 0.03;
    if (abs(ry) > 0.08) this.camElev = constrain(this.camElev + ry * 0.025, -PI * 0.4, PI * 0.4);
    if (c.lt > 0.15) this.targetDist = constrain(this.targetDist - c.lt * 8, 250, 1100);
    if (c.rt > 0.15) this.targetDist = constrain(this.targetDist + c.rt * 8, 250, 1100);
    if (c.aJustPressed) this.rainbowFins = !this.rainbowFins;
    if (c.bJustPressed) this.changeBlendMode();
    if (c.xJustPressed) this.bgEnabled = !this.bgEnabled;
    if (c.yJustPressed) this.finClockwise = !this.finClockwise;
  }

  handleKey(k: string): void {
    switch (k) {
      case 'f':
        this.drawFins = !this.drawFins;
        break;
      case 'F':
        this.rainbowFins = !this.rainbowFins;
        break;
      case 'w':
      case 'W':
        this.drawWaveform = !this.drawWaveform;
        break;
      case 'x':
      case 'X':
        this.bgEnabled = !this.bgEnabled;
        break;
      case 'd':
      case 'D':
        this.drawDiamonds = !this.drawDiamonds;
        break;
      case 'r':
      case 'R':
        this.drawRing = !this.drawRing;
        break;
      case 'y':
      case 'Y':
        this.finClockwise = !this.finClockwise;
        break;
      case 'b':
      case 'B':
        this.changeBlendMode();
        break;
    }
  }

  // ── Main draw ─────────────────────────────────────────────────────────────

  // Moves by elapsed time, so it can draw on every screen refresh.
  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    this.buf = sceneBuffers.borrow(this, this.buf, pg.width, pg.height, P3D, 4);
    this.S = min(this.buf.width, this.buf.height) * 0.45;

    // Audio
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));
    if (beatOnce()) this.beatFlash = 1.0;
    this.beatFlash = lerp(this.beatFlash, 0, ease(0.08));

    this.camDist = lerp(this.camDist, this.targetDist, ease(0.06));
    this.finYOffset = lerp(this.finYOffset, this.targetFinYOffset, ease(0.06));
    this.camAzim += stepAt60(this.autoRotSpeed * (1.0 + this.sMid * 2.5));

    // Fin count animation
    if (this.finRednessRising) {
      this.finRedness += stepAt60(1);
      this.fins += stepAt60(0.02);
    } else {
      this.finRedness -= stepAt60(1);
      this.fins -= stepAt60(0.02);
    }
    if (this.finRedness >= 255) this.finRednessRising = false;
    else if (this.finRedness <= 0) this.finRednessRising = true;
    this.fins = constrain(this.fins, 6, 22);

    // Audio-reactive
    if (this.sBass > 0.9 && newTick() && app.random(1, 10) > 7) this.changeBlendMode(); // a roll per logic tick
    const maxDD = this.S * 0.3;
    const minDD = this.S * 0.1;
    if (this.diamondDistCenter >= maxDD) this.diamondGrowing = false;
    else if (this.diamondDistCenter <= minDD) this.diamondGrowing = true;
    if (this.sMid > 0.5) this.diamondDistCenter += stepAt60(this.diamondGrowing ? this.S * 0.008 : -this.S * 0.008);
    const ms = millis();
    if (ms > this.lastFinCheck + 10000) {
      this.canChangeFinDir = true;
      this.lastFinCheck = ms;
    }
    if (this.canChangeFinDir && this.sHigh > 0.3) {
      this.finClockwise = !this.finClockwise;
      this.canChangeFinDir = false;
    }

    // ── Render ───────────────────────────────────────────────────────────
    this.buf.beginDraw();
    if (this.bgEnabled) {
      this.buf.background(180, 180, 188);
    } else {
      this.buf.hint(DISABLE_DEPTH_TEST);
      this.buf.noStroke();
      this.buf.fill(10, 8, 18, 255 * ease(25 / 255.0)); // trail fade, same seconds at any fps
      this.buf.rectMode(CORNER);
      this.buf.rect(0, 0, this.buf.width, this.buf.height);
      this.buf.hint(ENABLE_DEPTH_TEST);
    }

    const eyeX = this.camDist * cos(this.camElev) * sin(this.camAzim);
    const eyeY = this.camDist * sin(this.camElev);
    const eyeZ = this.camDist * cos(this.camElev) * cos(this.camAzim);
    this.buf.camera(eyeX, eyeY, eyeZ, 0, 0, 0, 0, 1, 0);
    this.buf.perspective(PI / 3.0, this.buf.width / this.buf.height, 5, 5000);

    // Simple directional light for the filled shapes
    this.buf.lights();
    this.buf.directionalLight(220, 210, 200, -0.3, -0.6, -0.5);
    this.buf.ambientLight(80, 80, 90);

    this.buf.blendMode(this.blendModes[this.blendIdx]);

    if (this.drawDiamonds) this.draw3DDiamonds();
    if (this.drawFins) this.draw3DFins();
    if (this.drawRing) this.draw3DTorus();
    if (this.drawWaveform) this.draw3DWaveform();

    this.buf.noLights();
    this.buf.blendMode(BLEND);
    this.buf.endDraw();

    // Blit + HUD
    pg.beginDraw();
    pg.background(0);
    pg.blendMode(BLEND);
    pg.image(this.buf, 0, 0);
    const ts = app.uiScale();
    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.textFont(app.monoFont);
    pg.pushStyle();
    const hudLh = 11 * ts * 1.3;
    const hudMg = 6 * ts;
    pg.fill(0, 140);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 360 * ts, hudMg * 2 + hudLh * 2);
    pg.fill(255, 220, 120);
    pg.textSize(11 * ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Original 3D  (fins: ' + nf(this.fins, 1, 1) + '  blend: ' + this.blendNames[this.blendIdx] + ')', 12, 8 + hudMg);
    pg.fill(200, 200, 200);
    pg.text('w wave  x stacking  f fins  b blend  F rainbow  Y flip', 12, 8 + hudMg + hudLh);
    pg.popStyle();
    pg.endDraw();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 3D DIAMONDS - double-pyramid shapes at the original's 4 corner positions
  // ══════════════════════════════════════════════════════════════════════════

  draw3DDiamonds(): void {
    const pulse = 1.0 + this.sBass * 0.08 + this.beatFlash * 0.12;
    // Original places diamonds at 4 mirrored corners. In 3D we position
    // them at ±X, ±Y in the XZ plane (spread around the centre).
    const dist = (this.S * 0.55 + this.diamondDistCenter) * pulse;
    const sz = (this.S * 0.28 + this.sBass * 20 + this.beatFlash * 15) * pulse;
    const halfH = sz * 0.7; // half-height of the double pyramid

    const positions: Float32Array[] = [
      Float32Array.of(dist, 0, dist),
      Float32Array.of(-dist, 0, dist),
      Float32Array.of(-dist, 0, -dist),
      Float32Array.of(dist, 0, -dist),
    ];
    // front-right
    // front-left
    // back-left
    // back-right

    for (let d = 0; d < 4; d++) {
      const px = positions[d][0];
      const py = positions[d][1];
      const pz = positions[d][2];

      // Filled double-pyramid (like the original's solid red/orange quads)
      this.buf.fill(255, 76, 52, 210);
      this.buf.stroke(200, 50, 30);
      this.buf.strokeWeight(2.5);
      this.drawDoublePyramid(px, py, pz, sz, halfH);
    }
    this.buf.noFill();
  }

  // Double pyramid (octahedron-like but with a square cross-section)
  drawDoublePyramid(cx: number, cy: number, cz: number, w: number, h: number): void {
    const hw = w * 0.5;
    // 6 vertices: top apex, bottom apex, 4 equator corners
    // Top
    const tx = cx;
    const ty = cy - h;
    const tz = cz;
    // Bottom
    const bx = cx;
    const by = cy + h;
    const bz = cz;
    // Equator (rotated 45° to look like a diamond from the front)
    const e0x = cx + hw;
    const e0y = cy;
    const e0z = cz;
    const e1x = cx;
    const e1y = cy;
    const e1z = cz + hw;
    const e2x = cx - hw;
    const e2y = cy;
    const e2z = cz;
    const e3x = cx;
    const e3y = cy;
    const e3z = cz - hw;

    this.buf.beginShape(TRIANGLES);
    // Top 4 faces
    this.buf.vertex(tx, ty, tz);
    this.buf.vertex(e0x, e0y, e0z);
    this.buf.vertex(e1x, e1y, e1z);
    this.buf.vertex(tx, ty, tz);
    this.buf.vertex(e1x, e1y, e1z);
    this.buf.vertex(e2x, e2y, e2z);
    this.buf.vertex(tx, ty, tz);
    this.buf.vertex(e2x, e2y, e2z);
    this.buf.vertex(e3x, e3y, e3z);
    this.buf.vertex(tx, ty, tz);
    this.buf.vertex(e3x, e3y, e3z);
    this.buf.vertex(e0x, e0y, e0z);
    // Bottom 4 faces
    this.buf.vertex(bx, by, bz);
    this.buf.vertex(e1x, e1y, e1z);
    this.buf.vertex(e0x, e0y, e0z);
    this.buf.vertex(bx, by, bz);
    this.buf.vertex(e2x, e2y, e2z);
    this.buf.vertex(e1x, e1y, e1z);
    this.buf.vertex(bx, by, bz);
    this.buf.vertex(e3x, e3y, e3z);
    this.buf.vertex(e2x, e2y, e2z);
    this.buf.vertex(bx, by, bz);
    this.buf.vertex(e0x, e0y, e0z);
    this.buf.vertex(e3x, e3y, e3z);
    this.buf.endShape();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 3D FINS - bezier curves that sweep UP and OUT through Y and Z,
  // creating a flower/turbine shape with real depth
  // ══════════════════════════════════════════════════════════════════════════

  draw3DFins(): void {
    const finCount = max(4, int(this.fins));
    const spinAngle = animationFrames() * 0.008 * (this.finClockwise ? -1 : 1);
    const yOff = this.finYOffset;

    for (let i = 0; i < finCount; i++) {
      const t = i / finCount;
      let rotAmount = TWO_PI * t;
      if (this.finClockwise) rotAmount = -rotAmount;

      const noiseW = app.noise(i * 0.3, animationFrames() * 0.01);
      const angle = radians(animationFrames() + noiseW) / 2.0 + rotAmount;
      const ca = cos(angle);
      const sa = sin(angle);

      // Colour
      if (this.rainbowFins) {
        const hue = (t * 360 + animationFrames() * 0.4 + this.finRedness * 0.24) % 360;
        this.buf.colorMode(HSB, 360, 255, 255, 255);
        this.buf.stroke(hue, 220, 255);
        this.buf.fill(hue, 180, 220, 60);
        this.buf.colorMode(RGB, 255);
      } else {
        this.buf.stroke(10, 10, 12);
        this.buf.fill(60, 10, 50, 50);
      }
      this.buf.strokeWeight(4);

      // The original's bezier points, but we add Z variation:
      // Each fin curves upward (negative Y in 3D) and also tilts into Z,
      // so looking from the side shows a flower-like bowl shape.
      const xOff = -20;
      const finScale = 1.6;

      // Original bezier control points - we transform each (x,y) into 3D:
      //   X in 2D → radial outward (using ca/sa rotation)
      //   Y in 2D → becomes both Y and Z in 3D (fin curves up AND out in depth)
      //
      // Outer edge: P0(-36,-126) → P1(-36,-126) → P2(32,-118) → P3(68,-52)
      this.draw3DFinCurve(ca, sa, finScale, xOff, yOff, -36, -126, -36, -126, 32, -118, 68, -52);
      // Inner edge: P0(-36,-126) → P1(-36,-126) → P2(-10,-88) → P3(-22,-52)
      this.draw3DFinCurve(ca, sa, finScale, xOff, yOff, -36, -126, -36, -126, -10, -88, -22, -52);
      // Connecting curve: P0(-22,-52) → P1(-22,-52) → P2(20,-74) → P3(68,-52)
      this.draw3DFinCurve(ca, sa, finScale, xOff, yOff, -22, -52, -22, -52, 20, -74, 68, -52);
    }
    this.buf.noFill();
  }

  // Transform a 2D bezier curve into 3D: the original's Y axis maps to
  // both Y (vertical) and Z (depth), creating a bowl/turbine shape.
  draw3DFinCurve(
    ca: number,
    sa: number,
    scl: number,
    xOff: number,
    yOff: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
  ): void {
    const steps = 20;
    let prevRX = 0;
    let prevRY = 0;
    let prevRZ = 0;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const px = (u * u * u * (ax + xOff) + 3 * u * u * t * (bx + xOff) + 3 * u * t * t * (cx + xOff) + t * t * t * (dx + xOff)) * scl;
      const py = (u * u * u * (ay + yOff) + 3 * u * u * t * (by + yOff) + 3 * u * t * t * (cy + yOff) + t * t * t * (dy + yOff)) * scl;

      // Key 3D trick: the radial component (px) goes outward in the XZ plane,
      // the vertical component (py) maps partly to Y and partly to Z (depth).
      // This creates a flower that cups/bowls in 3D.
      const radial = px; // distance from centre
      const lift = py * 0.7; // vertical rise
      const depth = py * 0.5; // Z depth (creates the 3D curvature)

      const rx = radial * ca - depth * sa;
      const ry = lift;
      const rz = radial * sa + depth * ca;

      if (s > 0) this.buf.line(prevRX, prevRY, prevRZ, rx, ry, rz);
      prevRX = rx;
      prevRY = ry;
      prevRZ = rz;
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 3D TORUS - actual torus ring with tube cross-section (not a flat circle)
  // ══════════════════════════════════════════════════════════════════════════

  draw3DTorus(): void {
    const ringR = 100 * (1.0 + this.sBass * 0.1 + this.beatFlash * 0.12);
    const tubeR = 18 * (1.0 + this.sBass * 0.15);
    const ringSegs = 48;
    const tubeSegs = 12;

    this.buf.stroke(204, 39, 242);
    this.buf.strokeWeight(3);
    this.buf.noFill();

    // Longitudinal rings (go around the big circle)
    for (let j = 0; j < tubeSegs; j++) {
      const phi = (TWO_PI * j) / tubeSegs;
      const cp = cos(phi);
      const sp = sin(phi);
      let px = 0;
      let py = 0;
      let pz = 0;
      for (let i = 0; i <= ringSegs; i++) {
        const theta = (TWO_PI * i) / ringSegs;
        const ct = cos(theta);
        const st = sin(theta);
        const x = (ringR + tubeR * cp) * ct;
        const y = tubeR * sp;
        const z = (ringR + tubeR * cp) * st;
        if (i > 0) this.buf.line(px, py, pz, x, y, z);
        px = x;
        py = y;
        pz = z;
      }
    }

    // Meridional rings (go around the tube cross-section)
    this.buf.strokeWeight(2);
    this.buf.stroke(180, 30, 220);
    for (let i = 0; i < ringSegs; i += 3) {
      const theta = (TWO_PI * i) / ringSegs;
      const ct = cos(theta);
      const st = sin(theta);
      let px = 0;
      let py = 0;
      let pz = 0;
      for (let j = 0; j <= tubeSegs; j++) {
        const phi = (TWO_PI * j) / tubeSegs;
        const cp = cos(phi);
        const sp = sin(phi);
        const x = (ringR + tubeR * cp) * ct;
        const y = tubeR * sp;
        const z = (ringR + tubeR * cp) * st;
        if (j > 0) this.buf.line(px, py, pz, x, y, z);
        px = x;
        py = y;
        pz = z;
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 3D WAVEFORM - helix that spirals around the Y axis through the scene
  // ══════════════════════════════════════════════════════════════════════════

  draw3DWaveform(): void {
    const wBufSz = app.audio.bufferSize();
    const helixR = 140; // radius of helix
    const helixH = this.S * 0.8; // total height
    const step = max(1, int(wBufSz / 300));

    const r_line = (animationFrames() % 255) / 10.0;
    const g_line = max(0, (animationFrames() % 255) - 75);
    const b_line = animationFrames() % 255;

    this.buf.stroke(r_line, g_line, b_line);
    this.buf.strokeWeight(3.5);
    this.buf.strokeCap(ROUND);
    this.buf.noFill();

    let prevX = 0;

    let prevY = 0;

    let prevZ = 0;
    let first = true;

    for (let i = 0; i < wBufSz; i += step) {
      const t = i / wBufSz;
      const angle = t * TWO_PI * 3; // 3 full rotations
      const yPos = lerp(-helixH * 0.5, helixH * 0.5, t);

      // Audio amplitude modulates the helix radius
      const amp = app.audio.rightSample(i) * app.config.WAVE_MULTIPLIER * 0.5;
      const r = helixR + amp;

      const x = cos(angle) * r;
      const y = yPos;
      const z = sin(angle) * r;

      if (!first) this.buf.line(prevX, prevY, prevZ, x, y, z);
      prevX = x;
      prevY = y;
      prevZ = z;
      first = false;
    }
  }

  // ── Interface stubs ───────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== Original 3D ===',
      '// The mandala in true 3D',
      '// Diamonds → double pyramids',
      '// Fins sweep through Y and Z',
      '// Ring → torus   Waveform → helix',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↕', 'Fin Y offset'),
      new ControllerLayout('RStick', 'Orbit camera'),
      new ControllerLayout('A', 'Toggle rainbow fins'),
      new ControllerLayout('B', 'Cycle blend mode'),
      new ControllerLayout('X', 'Toggle stacking/trails'),
      new ControllerLayout('Y', 'Flip fin direction'),
      new ControllerLayout('LT', 'Zoom in'),
      new ControllerLayout('RT', 'Zoom out'),
    ];
  }
}
