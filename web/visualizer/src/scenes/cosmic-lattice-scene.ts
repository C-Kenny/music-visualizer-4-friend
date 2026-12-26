import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, newTick, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import {
  ADD,
  BLEND,
  CLOSE,
  DISABLE_DEPTH_TEST,
  HSB,
  LEFT,
  PGraphics,
  PI,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  constrain,
  cos,
  dist,
  int,
  lerp,
  max,
  min,
  nf,
  sin,
  sqrt,
} from '../processing/index';

/**
 * CosmicLatticeScene (scene 39) - Alex Grey "Cosmic Lattice"
 *
 * Undulating pseudo-3D grid of friendly energy figures holding hands across
 * a luminous web. Beats fire a shockwave ring that punches nodes forward in
 * depth. A rotating mandala yantra glows behind the lattice. Figures carry a
 * vertical chakra column that pulses to the spectrum, and their pupils
 * collectively gaze toward the center - hive-mind effect.
 *
 * Visual layers:
 *   1. Rotating mandala backdrop (concentric yantra + glow core)
 *   2. Undulating 3D lattice nodes (fake-projected, rings ripple forward on beat)
 *   3. Hand-linked energy threads (arm-to-arm, traveling data packets + trail)
 *   4. Figures (round/star/flower buddy) with 7-dot chakra column, gazing eyes
 *
 * Audio:
 *   Bass - lattice breathing + mandala pulse + figure scale
 *   Mid - thread turbulence + packet speed
 *   High - orbital shimmer + chakra glow
 *   Beat - shockwave ring + node flash
 *
 * Controller:
 *   LStick ↕ - zoom
 *   LStick ↔ - horizontal drift
 *   RStick ↔ - hue shift
 *   RStick ↕ - thread turbulence
 *   LT / RT - lattice density
 *   LB / RB - figure style (round / star / flower)
 *   A - reset
 */
export class CosmicLatticeScene extends IScene {
  // ── Config ────────────────────────────────────────────────────────────────
  gridSpacing = 220;
  zoom = 1.55;
  targetZoom = 1.55;
  driftX = 0;
  targetDriftX = 0;
  hueBase = 210;
  targetHue = 210;
  figureStyle = 0;
  density = 1.0;
  targetDensity = 1.0;
  threadWarp = 1.0;
  targetThreadWarp = 1.0;
  readonly MIN_ZOOM = 0.95;
  readonly MAX_ZOOM = 3.2;
  readonly CENTER_FOCUS_RADIUS = 300;
  readonly FOCAL_LEN = 820; // fake-perspective focal length
  readonly Z_AMP = 140; // undulation depth
  readonly SHOCK_PUSH = 220; // how far beat shockwave pulls nodes toward camera

  // ── Animation ─────────────────────────────────────────────────────────────
  phase = 0;
  flowPhase = 0;
  orbitPhase = 0;
  mandalaPhase = 0;
  pulseWave = -999;
  pulseAlpha = 0;
  sBeatFlash = 0;

  // ── Audio ─────────────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // ── Chakra colors (7 centers, root→crown) ─────────────────────────────────
  chakraHues: Float32Array = Float32Array.of(0, 25, 55, 120, 200, 260, 300);

  onEnter(): void {}
  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    const ly = 1.0 - c.ly / app.height;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    this.targetZoom = lerp(this.MIN_ZOOM, this.MAX_ZOOM, ly);
    if (abs(lx) > 0.08) this.targetDriftX += lx * 3.0;

    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    if (abs(rx) > 0.08) this.targetHue = (this.targetHue + rx * 2.0 + 360) % 360;
    const ry = 1.0 - c.ry / app.height;
    this.targetThreadWarp = lerp(0.55, 2.3, ry);
    this.targetDensity = constrain(0.75 + c.rt * 0.9 - c.lt * 0.45, 0.65, 1.9);

    if (c.lbJustPressed) {
      this.figureStyle = (this.figureStyle - 1 + 3) % 3;
    }
    if (c.rbJustPressed) {
      this.figureStyle = (this.figureStyle + 1) % 3;
    }
    if (c.aJustPressed) {
      this.targetZoom = 1.55;
      this.targetDriftX = 0;
      this.targetHue = 210;
      this.targetDensity = 1.0;
      this.targetThreadWarp = 1.0;
      this.figureStyle = 0;
    }
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.figureStyle = (this.figureStyle - 1 + 3) % 3;
        break;
      case ']':
        this.figureStyle = (this.figureStyle + 1) % 3;
        break;
      case '-':
        this.targetDensity = max(0.65, this.targetDensity - 0.08);
        break;
      case '=':
        this.targetDensity = min(1.9, this.targetDensity + 0.08);
        break;
      case ',':
        this.targetThreadWarp = max(0.55, this.targetThreadWarp - 0.1);
        break;
      case '.':
        this.targetThreadWarp = min(2.3, this.targetThreadWarp + 0.1);
        break;
    } // screen position
  }
  // perspective scale (1.0 at z=0)
  // world position pre-projection
  // depth
  // beat shock flash (0..1)
  // radial fade (1 at center → 0 at edge)

  // Node records reused between layers and frames (each layer fills every
  // cell it reads before reading it); grows only when the window grows. Was
  // a new grid of new Nodes per layer, three layers every frame.
  nodeGrid: Node[][] = Array.from({ length: 0 }, () => new Array<Node>(0).fill(null));

  nodeGridAtLeast(rows: number, cols: number): Node[][] {
    const haveCols = this.nodeGrid.length > 0 ? this.nodeGrid[0].length : 0;
    if (this.nodeGrid.length >= rows && haveCols >= cols) return this.nodeGrid;
    const newRows = max(rows, this.nodeGrid.length);
    const newCols = max(cols, haveCols);
    this.nodeGrid = Array.from({ length: newRows }, () => new Array<Node>(newCols).fill(null));
    for (let row = 0; row < newRows; row++) for (let col = 0; col < newCols; col++) this.nodeGrid[row][col] = new Node();
    return this.nodeGrid;
  }

  drawScene(pg: PGraphics): void {
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));
    if (app.audio.beat.isOnset() && newTick()) {
      this.sBeat = 1.0;
      this.pulseWave = 0;
      this.pulseAlpha = 1.0;
      this.sBeatFlash = 1.0;
    }
    this.sBeat = lerp(this.sBeat, 0, ease(0.06));
    this.sBeatFlash = lerp(this.sBeatFlash, 0, ease(0.08));
    this.pulseWave += stepAt60(5.0 + this.sBass * 8.0);
    this.pulseAlpha = lerp(this.pulseAlpha, 0, ease(0.02));

    this.zoom = lerp(this.zoom, this.targetZoom, ease(0.04));
    this.driftX = lerp(this.driftX, this.targetDriftX, ease(0.03));
    this.hueBase = this.lerpAngle(this.hueBase, this.targetHue, ease(0.03));
    this.density = lerp(this.density, this.targetDensity, ease(0.07));
    this.threadWarp = lerp(this.threadWarp, this.targetThreadWarp, ease(0.08));

    this.phase += stepAt60(0.005 + this.sMid * 0.018 + this.sBass * 0.006);
    this.flowPhase += stepAt60(0.02 + this.sMid * 0.05);
    this.orbitPhase += stepAt60(0.004 + this.sHigh * 0.01);
    this.mandalaPhase += stepAt60(0.0018 + this.sBass * 0.006);

    const ts = app.uiScale();
    const gs = (this.gridSpacing * this.zoom) / this.density;

    pg.beginDraw();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.background(2, 2, 8);
    pg.colorMode(HSB, 360, 100, 100, 100);

    const centerX = pg.width * 0.5 + this.driftX;
    const centerY = pg.height * 0.5;

    // ── Pass 0: Mandala backdrop ────────────────────────────────────────
    this.drawMandalaBackdrop(pg, centerX, centerY, ts);

    // ── Pass 1a: far parallax lattice (background) ──────────────────────
    this.drawLatticeLayer(pg, centerX, centerY, gs * 1.7, this.driftX * 0.35, 0.32, 0.6, false, ts);

    // ── Pass 1b: main lattice with threads + figures ────────────────────
    this.drawLatticeLayer(pg, centerX, centerY, gs, this.driftX, 1.0, 1.0, true, ts);

    // ── Pass 1c: near parallax lattice (foreground) ─────────────────────
    this.drawLatticeLayer(pg, centerX, centerY, gs * 0.72, this.driftX * 1.55, 0.55, 1.35, false, ts);

    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── HUD ─────────────────────────────────────────────────────────────
    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);
    pg.textFont(app.monoFont);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 255, 255, 150);
    pg.textSize(16 * ts);
    pg.text('Cosmic Lattice', 18 * ts, 14 * ts);
    pg.fill(255, 255, 255, 70);
    pg.textSize(10 * ts);
    const styleName = this.figureStyle === 0 ? 'round buddy' : this.figureStyle === 1 ? 'star buddy' : 'flower buddy';
    pg.text('style: ' + styleName, 18 * ts, 36 * ts);
    pg.text('density: ' + nf(this.density, 1, 2) + '  warp: ' + nf(this.threadWarp, 1, 2), 18 * ts, 50 * ts);

    pg.textAlign(RIGHT, TOP);
    pg.fill(255, 255, 255, 60);
    pg.text('[ ] style   -/= density   ,/. warp', pg.width - 14 * ts, 14 * ts);

    pg.endDraw();
  }

  // ── Mandala backdrop ─────────────────────────────────────────────────────
  drawMandalaBackdrop(pg: PGraphics, centerX: number, centerY: number, ts: number): void {
    pg.blendMode(ADD);
    pg.noStroke();

    // Inner glow core
    const coreR = min(pg.width, pg.height) * (0.08 + this.sBass * 0.04);
    pg.fill((this.hueBase + 20) % 360, 40, 22 + this.sBass * 18, 20);
    pg.ellipse(centerX, centerY, coreR * 8, coreR * 6);
    pg.fill((this.hueBase + 70) % 360, 35, 30 + this.sHigh * 18, 12);
    pg.ellipse(centerX + cos(this.orbitPhase) * coreR * 0.8, centerY + sin(this.orbitPhase * 0.7) * coreR * 0.5, coreR * 3.2, coreR * 2.4);

    // Counter-rotating yantra rings
    pg.noFill();
    for (let ring = 0; ring < 4; ring++) {
      const petals = 6 + ring * 2;
      const rOuter = min(pg.width, pg.height) * (0.18 + ring * 0.11) * (1.0 + this.sBass * 0.06);
      const rInner = rOuter * 0.55;
      const rot = this.mandalaPhase * (ring % 2 === 0 ? 1 : -1) * (0.6 + ring * 0.15);
      const hue = (this.hueBase + ring * 35) % 360;
      const alpha = 8 + this.sHigh * 8 - ring * 1.2;
      pg.stroke(hue, 45, 55, alpha);
      pg.strokeWeight((0.6 + ring * 0.2) * ts);
      pg.beginShape();
      for (let i = 0; i <= petals * 2; i++) {
        const a = (TWO_PI * i) / (petals * 2) + rot;
        const r = i % 2 === 0 ? rOuter : rInner;
        pg.vertex(centerX + cos(a) * r, centerY + sin(a) * r);
      }
      pg.endShape(CLOSE);
    }

    // Radial spokes
    const spokes = 12;
    const spokeLen = min(pg.width, pg.height) * 0.45;
    pg.stroke((this.hueBase + 180) % 360, 25, 40, 6 + this.sHigh * 8);
    pg.strokeWeight(0.5 * ts);
    for (let i = 0; i < spokes; i++) {
      const a = (TWO_PI * i) / spokes + this.mandalaPhase * 0.3;
      pg.line(centerX, centerY, centerX + cos(a) * spokeLen, centerY + sin(a) * spokeLen);
    }

    pg.blendMode(BLEND);
  }

  // ── Project a (col,row) world point into a Node ───────────────────────────
  projectNode(
    n: Node,
    col: number,
    row: number,
    offX: number,
    offY: number,
    gs: number,
    breathe: number,
    centerX: number,
    centerY: number,
  ): Node {
    let wx = offX + col * gs + breathe * sin(this.phase + row * 0.5);
    let wy = offY + row * gs + breathe * cos(this.phase + col * 0.5);

    const orbitJitterX = cos(this.orbitPhase + row * 0.35 + col * 0.18) * gs * 0.03 * this.sHigh;
    const orbitJitterY = sin(this.orbitPhase * 1.2 + col * 0.28) * gs * 0.03 * this.sHigh;
    wx += orbitJitterX;
    wy += orbitJitterY;

    // Undulating depth wave
    let z = sin(this.phase * 1.6 + col * 0.42 + row * 0.31) * this.Z_AMP * (0.6 + this.sBass * 0.6);
    z += cos(this.phase * 1.1 - row * 0.27 + col * 0.16) * this.Z_AMP * 0.4;

    // Radial distance from center in world space (pre-projection)
    const dxC = wx - centerX;
    const dyC = wy - centerY;
    const distC = sqrt(dxC * dxC + dyC * dyC);
    const maxD = dist(0, 0, app.sceneBuffer.width * 0.5, app.sceneBuffer.height * 0.5) * 1.2;
    const falloff = 1.0 - constrain(distC / maxD, 0, 1);

    // Beat shockwave: ring at pulseWave radius pushes node toward camera
    let flash = 0;
    if (this.pulseAlpha > 0.01) {
      const pd = abs(distC - this.pulseWave);
      const band = gs * 0.6;
      if (pd < band) {
        const k = 1.0 - pd / band;
        z -= k * this.SHOCK_PUSH * this.pulseAlpha;
        flash = k * this.pulseAlpha;
      }
    }

    const scale = this.FOCAL_LEN / (this.FOCAL_LEN + z);
    const sx = centerX + dxC * scale;
    const sy = centerY + dyC * scale;

    n.sx = sx;
    n.sy = sy;
    n.scale = scale;
    n.wx = wx;
    n.wy = wy;
    n.z = z;
    n.flash = flash;
    n.falloff = falloff;
    return n;
  }

  // ── Lattice layer (threads + figures) ─────────────────────────────────────
  drawLatticeLayer(
    pg: PGraphics,
    centerX: number,
    centerY: number,
    gs: number,
    driftOffset: number,
    alphaScale: number,
    figureScale: number,
    emphasizeCenter: boolean,
    ts: number,
  ): void {
    const cols = int(pg.width / gs) + 4;
    const rows = int(pg.height / gs) + 4;
    const offX = centerX - int(cols / 2) * gs + driftOffset;
    const offY = centerY - int(rows / 2) * gs;
    const breathe = sin(this.phase * 2) * gs * (0.015 + this.sBass * 0.055);

    // Build projected nodes once per layer.
    const nodes = this.nodeGridAtLeast(rows, cols);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        this.projectNode(nodes[row][col], col, row, offX, offY, gs, breathe, centerX, centerY);
      }
    }

    // ── Pass A: Hand-linked threads ─────────────────────────────────────
    pg.blendMode(ADD);
    pg.noFill();
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const a = nodes[row][col];
        if (a.falloff < 0.05) continue;

        let tAlpha = (8 + this.sMid * 18) * a.falloff * alphaScale;
        if (emphasizeCenter) {
          const focus = 1.0 - constrain(dist(a.sx, a.sy, centerX, centerY) / this.CENTER_FOCUS_RADIUS, 0, 1);
          tAlpha *= 1.0 + focus * 0.8;
        }
        const tHue = this.ringHue(a, centerX, centerY, gs);
        pg.strokeWeight((0.5 + this.sMid * 0.8) * ts * alphaScale * ((a.scale + 1) * 0.5));

        // Right neighbour
        if (col + 1 < cols) {
          const b = nodes[row][col + 1];
          pg.stroke(tHue, 40 + this.sHigh * 20, 30 + this.sMid * 25, tAlpha);
          this.drawHandThread(pg, a, b, alphaScale, gs, figureScale);
        }
        // Down neighbour
        if (row + 1 < rows) {
          const b = nodes[row + 1][col];
          pg.stroke((tHue + 30) % 360, 40 + this.sHigh * 20, 30 + this.sMid * 25, tAlpha);
          this.drawHandThread(pg, a, b, alphaScale, gs, figureScale);
        }
      }
    }

    // ── Pass B: Figures ─────────────────────────────────────────────────
    pg.blendMode(BLEND);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const n = nodes[row][col];
        if (n.sx < -gs || n.sx > pg.width + gs || n.sy < -gs || n.sy > pg.height + gs) continue;
        if (n.falloff < 0.05) continue;

        const figH = gs * 0.55 * n.scale;
        let figAlpha = n.falloff * alphaScale;
        let focusBoost = 1.0;
        if (emphasizeCenter) {
          const focus = 1.0 - constrain(dist(n.sx, n.sy, centerX, centerY) / this.CENTER_FOCUS_RADIUS, 0, 1);
          focusBoost += focus * 0.9;
          figAlpha *= 1.0 + focus * 0.5;
        }

        const distWorld = dist(n.wx, n.wy, centerX, centerY);
        this.drawFigure(pg, n, figH * figureScale * focusBoost, figAlpha, distWorld, centerX, centerY, gs, ts);
      }
    }
  }

  // ── Ring-banded hue + depth fog ───────────────────────────────────────────
  ringHue(n: Node, centerX: number, centerY: number, gs: number): number {
    const distWorld = dist(n.wx, n.wy, centerX, centerY);
    const ringIdx = int(distWorld / gs);
    return (this.hueBase + ringIdx * 28 + this.flowPhase * 12) % 360;
  }

  // ── Thread endpoints offset toward each other (holding hands) ─────────────
  drawHandThread(pg: PGraphics, a: Node, b: Node, alphaScale: number, gs: number, figureScale: number): void {
    const dx = b.sx - a.sx;
    const dy = b.sy - a.sy;
    const len = sqrt(dx * dx + dy * dy);
    if (len < 1) return;

    // Pull endpoints in by body radius so threads start at arm tips, not figure center.
    const armA = gs * 0.22 * figureScale * a.scale;
    const armB = gs * 0.22 * figureScale * b.scale;
    const ux = dx / len;
    const uy = dy / len;
    const x1 = a.sx + ux * armA;
    const y1 = a.sy + uy * armA;
    const x2 = b.sx - ux * armB;
    const y2 = b.sy - uy * armB;

    const segLen = dist(x1, y1, x2, y2);
    if (segLen < 1) return;
    const nx = -(y2 - y1) / segLen;
    const ny = (x2 - x1) / segLen;

    const segs = 8;
    let prevX = x1;
    let prevY = y1;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      let mx = lerp(x1, x2, t);
      let my = lerp(y1, y2, t);
      const wave = sin(this.flowPhase * this.threadWarp + t * PI * 2 + segLen * 0.02) * segLen * 0.03 * this.threadWarp;
      mx += nx * wave;
      my += ny * wave;
      pg.line(prevX, prevY, mx, my);
      prevX = mx;
      prevY = my;
    }

    // Traveling packet + 2-ghost trail
    const baseT = (this.flowPhase * (0.16 + this.sMid * 0.08) + segLen * 0.002) % 1.0;
    for (let g = 0; g < 3; g++) {
      const pulseT = (baseT - g * 0.06 + 1.0) % 1.0;
      let px = lerp(x1, x2, pulseT);
      let py = lerp(y1, y2, pulseT);
      const swerve = sin(this.flowPhase * 2.2 * this.threadWarp + segLen * 0.02) * segLen * 0.02 * this.threadWarp;
      px += nx * swerve * (1 - g * 0.3);
      py += ny * swerve * (1 - g * 0.3);
      const gAlpha = (26 - g * 9) * alphaScale;
      const gSize = (6 + this.sMid * 7) * (1 - g * 0.25);
      pg.noStroke();
      pg.fill((this.hueBase + segLen * 0.08 + this.flowPhase * 18) % 360, 35 + this.sHigh * 20, 75 + this.sMid * 20, gAlpha);
      pg.ellipse(px, py, gSize, gSize);
    }
  }

  // ── Figure dispatch ───────────────────────────────────────────────────────
  drawFigure(
    pg: PGraphics,
    n: Node,
    h: number,
    alphaFrac: number,
    distWorld: number,
    centerX: number,
    centerY: number,
    gs: number,
    ts: number,
  ): void {
    const halfH = h * 0.5;
    const ringHue = this.ringHueFromDist(distWorld, gs);

    // Depth fog: far nodes tint toward base hue, dim brightness
    const fog = constrain((1.0 - n.falloff) * 0.8, 0, 0.7);
    const figHue = this.lerpAngle(ringHue, (this.hueBase + 200) % 360, fog);

    // Aura glow (audio + beat flash)
    pg.blendMode(ADD);
    pg.noStroke();
    const auraR = h * (0.48 + this.sBass * 0.22 + n.flash * 0.4);
    const aAlpha = (4 + this.sBass * 10 + this.sHigh * 6 + n.flash * 22) * alphaFrac;
    pg.fill(figHue, 35, 45 + n.flash * 40, aAlpha);
    pg.ellipse(n.sx, n.sy, auraR * 2, auraR * 1.3);

    pg.blendMode(BLEND);

    if (this.figureStyle === 0) {
      this.drawFigureOutline(pg, n, halfH, alphaFrac, figHue, centerX, centerY, ts);
    } else if (this.figureStyle === 1) {
      this.drawFigureNervous(pg, n, halfH, alphaFrac, figHue, centerX, centerY, distWorld, ts);
    } else {
      this.drawFigureChakra(pg, n, halfH, alphaFrac, figHue, centerX, centerY, distWorld, ts);
    }

    // Chakra column - skip for round buddy (too dominant on small body).
    // Star/flower buddies carry it as a subtle internal accent.
    if (this.figureStyle !== 0) {
      this.drawChakraColumn(pg, n, halfH, alphaFrac);
    }
  }

  ringHueFromDist(distWorld: number, gs: number): number {
    const ringIdx = int(distWorld / gs);
    return (this.hueBase + ringIdx * 28 + this.flowPhase * 12) % 360;
  }

  // ── Vertical 7-chakra column inside body ─────────────────────────────────
  drawChakraColumn(pg: PGraphics, n: Node, halfH: number, alphaFrac: number): void {
    pg.blendMode(ADD);
    pg.noStroke();
    const colTop = n.sy - halfH * 0.32;
    const colBottom = n.sy + halfH * 0.28;
    const binsPer = max(1, int(app.analyzer.spectrum.length / 7));
    for (let i = 0; i < 7; i++) {
      const t = i / 6.0;
      const cy = lerp(colBottom, colTop, t);
      let amp = 0.3;
      const b0 = i * binsPer;
      const b1 = min(app.analyzer.spectrum.length, b0 + binsPer);
      let sum = 0;
      let cnt = 0;
      for (let b = b0; b < b1; b++) {
        sum += app.analyzer.spectrum[b];
        cnt++;
      }
      if (cnt > 0) amp = sum / cnt;
      const r = halfH * (0.025 + amp * 0.04);
      const alpha = (10 + amp * 22 + n.flash * 18) * alphaFrac;
      pg.fill(this.chakraHues[i], 75, 95, alpha);
      pg.ellipse(n.sx, cy, r * 2, r * 2);
    }
    pg.blendMode(BLEND);
  }

  // ── Style 0: round buddy ─────────────────────────────────────────────────
  drawFigureOutline(
    pg: PGraphics,
    n: Node,
    halfH: number,
    alphaFrac: number,
    figHue: number,
    centerX: number,
    centerY: number,
    ts: number,
  ): void {
    const alpha = (55 + this.sHigh * 25) * alphaFrac;
    const cx = n.sx;
    const cy = n.sy;
    const bodyR = halfH * 0.35;
    const headR = halfH * 0.22;
    const headY = cy - halfH * 0.25;
    const bodyY = cy + halfH * 0.15;

    pg.stroke(figHue, 50, 75 + n.flash * 25, alpha);
    pg.strokeWeight((0.8 + this.sHigh * 0.4) * ts * n.scale);
    pg.noFill();
    pg.ellipse(cx, bodyY, bodyR * 2, bodyR * 1.8);
    pg.ellipse(cx, headY, headR * 2, headR * 2);

    // Arms (stubby, waving)
    const armAngle = sin(this.phase * 2 + dist(n.wx, n.wy, centerX, centerY) * 0.01) * 0.4;
    const armLen = halfH * 0.22;
    const laX = cx - bodyR * 0.85;
    const laY = bodyY - bodyR * 0.3;
    pg.line(laX, laY, laX - cos(armAngle) * armLen, laY - sin(armAngle + 0.8) * armLen);
    const raX = cx + bodyR * 0.85;
    const raY = bodyY - bodyR * 0.3;
    pg.line(raX, raY, raX + cos(-armAngle) * armLen, raY - sin(-armAngle + 0.8) * armLen);

    // Legs
    const legY = bodyY + bodyR * 0.7;
    const legW = halfH * 0.12;
    pg.line(cx - legW, legY, cx - legW, legY + halfH * 0.15);
    pg.line(cx + legW, legY, cx + legW, legY + halfH * 0.15);

    this.drawGazingFace(pg, cx, headY, headR, figHue, alpha, centerX, centerY, ts, n.scale);
  }

  // ── Style 1: star buddy ──────────────────────────────────────────────────
  drawFigureNervous(
    pg: PGraphics,
    n: Node,
    halfH: number,
    alphaFrac: number,
    figHue: number,
    centerX: number,
    centerY: number,
    distWorld: number,
    ts: number,
  ): void {
    const alpha = (45 + this.sHigh * 30) * alphaFrac;
    const cx = n.sx;
    const cy = n.sy;
    const starR = halfH * 0.4;
    const points = 5;
    const rot = this.phase + distWorld * 0.003;

    pg.stroke(figHue, 55, 70 + n.flash * 30, alpha);
    pg.strokeWeight((0.7 + this.sMid * 0.4) * ts * n.scale);
    pg.noFill();
    pg.beginShape();
    for (let i = 0; i <= points * 2; i++) {
      const angle = (TWO_PI * i) / (points * 2) + rot;
      const r = i % 2 === 0 ? starR : starR * 0.45;
      pg.vertex(cx + cos(angle) * r, cy + sin(angle) * r);
    }
    pg.endShape(CLOSE);

    this.drawGazingFace(pg, cx, cy, starR * 0.35, figHue, alpha, centerX, centerY, ts, n.scale);
  }

  // ── Style 2: flower buddy (spinning petals) ──────────────────────────────
  drawFigureChakra(
    pg: PGraphics,
    n: Node,
    halfH: number,
    alphaFrac: number,
    figHue: number,
    centerX: number,
    centerY: number,
    distWorld: number,
    ts: number,
  ): void {
    const cx = n.sx;
    const cy = n.sy;
    const petals = 6;
    const petalR = halfH * 0.3;
    const centerR = halfH * 0.22;
    const rot = this.phase * 1.1 + distWorld * 0.004 + this.sMid * 1.2;

    pg.blendMode(ADD);
    for (let i = 0; i < petals; i++) {
      const angle = (TWO_PI * i) / petals + rot;
      const px = cx + cos(angle) * petalR;
      const py = cy + sin(angle) * petalR;
      const pHue = (figHue + i * (360.0 / petals)) % 360;
      let intensity = 0.5;
      if (app.analyzer.spectrum != null && app.analyzer.spectrum.length > petals) {
        intensity = app.analyzer.spectrum[i * 6];
      }
      const pAlpha = (12 + intensity * 26 + this.sHigh * 10 + n.flash * 22) * alphaFrac;
      pg.noStroke();
      pg.fill(pHue, 65, 60 + intensity * 30, pAlpha);
      pg.ellipse(px, py, centerR * 1.4, centerR * 1.4);
    }

    pg.blendMode(BLEND);
    const alpha = (50 + this.sHigh * 25) * alphaFrac;
    pg.noStroke();
    pg.fill(figHue, 30, 18, alpha * 0.5);
    pg.ellipse(cx, cy, centerR * 2, centerR * 2);

    this.drawGazingFace(pg, cx, cy, centerR, figHue, alpha, centerX, centerY, ts, n.scale);
  }

  // ── Face with pupils tracking scene center ───────────────────────────────
  drawGazingFace(
    pg: PGraphics,
    cx: number,
    cy: number,
    r: number,
    figHue: number,
    alpha: number,
    centerX: number,
    centerY: number,
    ts: number,
    nodeScale: number,
  ): void {
    const eyeSpacing = r * 0.35;
    const eyeY = cy - r * 0.15;
    const eyeR = r * 0.18;

    // Direction from face to scene center (hive-mind gaze).
    const gdx = centerX - cx;
    const gdy = centerY - cy;
    const gLen = max(1, sqrt(gdx * gdx + gdy * gdy));
    const gx = gdx / gLen;
    const gy = gdy / gLen;
    const pupilShift = eyeR * 0.45;

    // Eye whites
    pg.noStroke();
    pg.fill(0, 0, 92, alpha * 0.8);
    pg.ellipse(cx - eyeSpacing, eyeY, eyeR * 2.2, eyeR * 2.2);
    pg.ellipse(cx + eyeSpacing, eyeY, eyeR * 2.2, eyeR * 2.2);

    // Pupils, shifted toward center
    pg.fill(0, 0, 5, alpha);
    pg.ellipse(cx - eyeSpacing + gx * pupilShift, eyeY + gy * pupilShift, eyeR * 1.2, eyeR * 1.2);
    pg.ellipse(cx + eyeSpacing + gx * pupilShift, eyeY + gy * pupilShift, eyeR * 1.2, eyeR * 1.2);

    // Smile
    pg.noFill();
    pg.stroke(figHue, 45, 70, alpha * 0.8);
    pg.strokeWeight(0.5 * ts * nodeScale);
    const smileW = r * 0.5;
    const smileY = cy + r * 0.2;
    pg.arc(cx, smileY, smileW, smileW * 0.6, 0.2, PI - 0.2);
  }

  // ── Angle lerp ────────────────────────────────────────────────────────────
  lerpAngle(a: number, b: number, t: number): number {
    const diff = ((b - a + 540) % 360) - 180;
    return (a + diff * t + 360) % 360;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Cosmic Lattice ===',
      '  (after Alex Grey)',
      '',
      'Undulating 3D grid of figures',
      'holding hands across a web.',
      '',
      'Three figure styles:',
      '  0: round buddy',
      '  1: star buddy',
      '  2: flower buddy',
      '',
      'Beats fire a shockwave ring',
      'that punches nodes forward.',
      'Pupils gaze to center.',
      'Chakra column pulses to',
      'the audio spectrum.',
      '',
      'Audio mapping:',
      '  Bass → lattice breathing',
      '  Mid  → thread turbulence',
      '  High → orbital shimmer',
      '  Beat → shockwave ring',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LB / RB', 'Figure style'),
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('LStick ↔', 'Drift'),
      new ControllerLayout('RStick ↔', 'Hue shift'),
      new ControllerLayout('RStick ↕', 'Thread turbulence'),
      new ControllerLayout('LT / RT', 'Lattice density'),
      new ControllerLayout('A', 'Reset'),
    ];
  }
}

export class Node {
  sx = 0;
  sy = 0;
  scale = 0;
  wx = 0;
  wy = 0;
  z = 0;
  flash = 0;
  falloff = 0;
}
