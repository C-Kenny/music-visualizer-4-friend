import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { Every, beatOnce, decay, ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { handleParamKey } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import {
  ADD,
  BLEND,
  CENTER,
  CORNER,
  DISABLE_DEPTH_MASK,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_MASK,
  ENABLE_DEPTH_TEST,
  PFont,
  PGraphics,
  PImage,
  PShader,
  PShape,
  RGB,
  TRIANGLES,
  abs,
  constrain,
  cos,
  floor,
  int,
  lerp,
  loadShader,
  loadStrings,
  max,
  min,
  nf,
  round,
  sin,
  sineHash,
  splitTokens,
  sqrt,
} from '../processing/index';

// Circuit Maze (#84 remake): a glowing PCB where live traces, Blender-made
// components and a goal lamp react to the music.
//
// Kept from the original scene: the maze grid traced from CIRCUIT_TEXT, gates
// that open and close, a flood fill that decides which traces are powered,
// the beat toggling random gates and the lamp at the goal node lighting when
// a path reaches it.
//
// New look: the board is drawn in 3D from Blender meshes
// (data/circuitmaze/*.obj, built by tools/circuit_maze_assets.py) with
// custom shaders: an emerald solder-mask board with gold trim and grid
// guides, static chips/capacitors/LEDs on the border, small LED domes on
// every cell of the circuit text, a pedestal lamp at the goal node and
// glowing traces with signal packets racing along powered copper. A full
// screen backdrop shader paints the dark bench behind the board.
//
// Frame-rate independence: every animation is driven by frameClock.frameSeconds
// (ease/decay/Every/beatOnce), and the scene draws on every refresh.
export class CircuitGate {
  x1 = 0;
  y1 = 0;
  x2 = 0;
  y2 = 0;
  id = 0; // index in the gate state texture
  exists = false;
  isOpen = false;
  openVis = 0; // 0 closed .. 1 open, eased for the shader
  e1 = 0; // eased power at each endpoint (0 or 1)
  e2 = 0;

  constructor(x1: number, y1: number, x2: number, y2: number, exists: boolean, isOpen: boolean) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.exists = exists;
    this.isOpen = isOpen;
  }
}

// One Blender OBJ: positions and per-vertex colour/material in the board
// frame (X right, Y down the screen, Z out of the board), plus triangles.
export class CircuitMesh {
  pos!: Float32Array; // x, y, z per vertex
  look!: Float32Array; // r, g, b, material per vertex (variation done by the loaders)
  tris!: Int32Array; // triangle vertex indices
}

export class CircuitMazeScene extends IScene {
  cols = 24;
  rows = 14;

  rightGates!: CircuitGate[][];
  downGates!: CircuitGate[][];
  gatesList!: CircuitGate[];
  reachable!: boolean[][];
  letterMask!: boolean[][];
  // The text the mask was traced from: the mask is only redrawn when it
  // changes, not on every visit or regenerate (each trace made a buffer + font).
  letterMaskText: string = null;
  letterFont!: PFont;

  hasCompletePath = false;
  lampGlow = 0;
  beatFlash = 0;
  debugOverrideOpen = false;

  openBias = 0.72;
  oneSecond = new Every(1.0); // a random gate may flip once a second

  // A/X/Y already have jobs (regen/pulse/debug), so sticks map by hand in
  // applyController rather than via routeParamsToSticks' default A-reset.
  pPulseSpeed = new SceneParam('speed', 'Pulse Speed', 0.3, 3.0, 1);
  pChaos = new SceneParam('chaos', 'Beat Chaos', 0.3, 3.0, 1);
  pOpenBias = new SceneParam('open', 'Open Bias (next regen)', 0.3, 0.95, 0.72);
  params: SceneParam[] = [this.pPulseSpeed, this.pChaos, this.pOpenBias];

  // ── Board layout (cell units: one grid step) ────────────────────────────
  halfW = 12.8; // board half extents in cells
  halfH = 8.32;
  marginX = 1.3;
  marginY = 1.82;
  goalX = 11.5;
  goalY = 6.5;

  // ── Rendering state ─────────────────────────────────────────────────────
  boardMesh!: CircuitMesh;
  partsMesh!: CircuitMesh;
  lampMesh!: CircuitMesh;
  ledMesh!: CircuitMesh;
  boardShape!: PShape;
  partsShape!: PShape;
  lampShape!: PShape;
  ledShape!: PShape;
  traceShape!: PShape;
  shapeOwner!: PGraphics;
  gateState!: PImage;
  stateSide = 32;
  circuitDirty = true;

  backdropShader!: PShader;

  boardShader!: PShader;

  partsShader!: PShader;

  traceShader!: PShader;

  ledShader!: PShader;

  lampShader!: PShader;

  // ── Animation state (all advanced by elapsed time) ──────────────────────
  sceneTime = 0; // seconds since the scene started (shader time)
  flowClock = 0; // cycles of signal-flow travel along the traces
  bass = 0;
  mid = 0;
  high = 0;

  readonly LAMP_SCALE = 0.72;
  readonly LED_SCALE = 0.155;
  readonly TRACE_Z = 0.035;
  readonly TRACE_HALF_WIDTH = 0.33;
  readonly MIN_MARGIN_X = 0.9;
  readonly MIN_MARGIN_Y = 1.0;
  readonly BOARD_ASPECT_Y = 0.65;

  constructor() {
    super();
  }

  // ── Maze logic (kept from the original scene) ───────────────────────────

  updateLetterGrid(text: string): void {
    if (this.letterMask != null && text === this.letterMaskText) return;
    this.letterMaskText = text;
    this.cols = max(20, text.length * 12);
    this.rows = 14;
    this.letterMask = Array.from({ length: this.cols }, () => new Array<boolean>(this.rows).fill(false));

    const scale = 10;
    const pg = app.createGraphics(this.cols * scale, this.rows * scale);
    pg.beginDraw();
    pg.noSmooth();
    pg.background(0);
    pg.fill(255);
    pg.stroke(255);
    pg.strokeWeight(scale * 0.4);
    pg.textAlign(CENTER, CENTER);
    if (this.letterFont == null) this.letterFont = app.createFont('Arial Bold', 10);
    pg.textFont(this.letterFont);
    pg.textSize(this.rows * scale * 0.9);
    pg.text(text, pg.width * 0.5, pg.height * 0.5);
    pg.loadPixels();
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows; y++) {
        const sampleX = x * scale + int(scale / 2);
        const sampleY = y * scale + int(scale / 2);
        let count = 0;
        let checks = 0;
        for (let sx = max(0, sampleX - 2); sx < min(pg.width, sampleX + 3); sx++) {
          for (let sy = max(0, sampleY - 2); sy < min(pg.height, sampleY + 3); sy++) {
            checks++;
            if (app.g.brightness(pg.pixels[sy * pg.width + sx]) > 100) count++;
          }
        }
        this.letterMask[x][y] = count >= checks * 0.45;
      }
    }
    pg.endDraw();
    pg.dispose();
  }

  isLetterNode(x: number, y: number): boolean {
    if (x < 0 || x >= this.cols || y < 0 || y >= this.rows) return false;
    return this.letterMask[x][y];
  }

  isLetterGate(g: CircuitGate): boolean {
    return this.isLetterNode(g.x1, g.y1) && this.isLetterNode(g.x2, g.y2);
  }

  // Fit the board to the grid. The board mesh keeps its fixed 2 : 1.3 shape;
  // the margins absorb the difference so the border strips with the static
  // parts always stay outside the grid.
  layOutBoard(): void {
    const gridW = this.cols - 1;
    const gridH = this.rows - 1;
    const aspect = 1 / this.BOARD_ASPECT_Y;
    const byWidth = gridW * 0.5 + this.MIN_MARGIN_X;
    const byHeight = aspect * (gridH * 0.5 + this.MIN_MARGIN_Y);
    const byBorder = (gridH * 0.5 + 0.15) / 0.52; // border parts start at |y| = 0.55
    this.halfW = max(byWidth, max(byHeight, byBorder));
    this.halfH = this.halfW * this.BOARD_ASPECT_Y;
    this.marginX = this.halfW - gridW * 0.5;
    this.marginY = this.halfH - gridH * 0.5;
    this.goalX = gridW * 0.5;
    this.goalY = gridH * 0.5;
  }

  buildCircuit(): void {
    this.openBias = this.pOpenBias.value;
    this.updateLetterGrid(app.config.CIRCUIT_TEXT);
    this.layOutBoard();

    this.rightGates = Array.from({ length: this.cols - 1 }, () => new Array<CircuitGate>(this.rows).fill(null));
    this.downGates = Array.from({ length: this.cols }, () => new Array<CircuitGate>(this.rows - 1).fill(null));
    this.reachable = Array.from({ length: this.cols }, () => new Array<boolean>(this.rows).fill(false));
    const total = (this.cols - 1) * this.rows + this.cols * (this.rows - 1);
    this.gatesList = new Array<CircuitGate>(total).fill(null);
    let nextId = 0;

    for (let x = 0; x < this.cols - 1; x++) {
      for (let y = 0; y < this.rows; y++) {
        const letter = this.isLetterNode(x, y) && this.isLetterNode(x + 1, y);
        const exists = letter || app.random(1) < 0.18;
        const gateOpen = letter ? true : app.random(1) < this.openBias;
        const g = new CircuitGate(x, y, x + 1, y, exists, gateOpen);
        g.id = nextId;
        this.gatesList[nextId++] = g;
        this.rightGates[x][y] = g;
      }
    }
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows - 1; y++) {
        const letter = this.isLetterNode(x, y) && this.isLetterNode(x, y + 1);
        const exists = letter || app.random(1) < 0.12;
        const gateOpen = letter ? true : app.random(1) < this.openBias;
        const g = new CircuitGate(x, y, x, y + 1, exists, gateOpen);
        g.id = nextId;
        this.gatesList[nextId++] = g;
        this.downGates[x][y] = g;
      }
    }

    this.forceBackbonePath();
    this.createStateTexture(total);
    this.lampGlow = 0;
    this.beatFlash = 0;
    this.refreshFlowState();
    for (let i = 0; i < this.gatesList.length; i++) {
      const g = this.gatesList[i];
      g.openVis = g.isOpen ? 1 : 0;
      g.e1 = g.exists && this.reachable[g.x1][g.y1] ? 1 : 0;
      g.e2 = g.exists && this.reachable[g.x2][g.y2] ? 1 : 0;
    }
    this.circuitDirty = true;
  }

  forceBackbonePath(): void {
    let x = 0;
    let y = 0;
    while (x < this.cols - 1 || y < this.rows - 1) {
      if (x < this.cols - 1 && y < this.rows - 1) {
        if (app.random(1) < 0.5) {
          const g = this.rightGates[x][y];
          g.exists = true;
          g.isOpen = true;
          x++;
        } else {
          const g = this.downGates[x][y];
          g.exists = true;
          g.isOpen = true;
          y++;
        }
      } else if (x < this.cols - 1) {
        const g = this.rightGates[x][y];
        g.exists = true;
        g.isOpen = true;
        x++;
      } else {
        const g = this.downGates[x][y];
        g.exists = true;
        g.isOpen = true;
        y++;
      }
    }
  }

  triggerBeatPulse(bassLevel: number, highLevel: number): void {
    this.beatFlash = 1;
    const bassNorm = constrain(bassLevel, 0, 1);
    const toggles = round((3 + 7 * bassNorm) * this.pChaos.value);
    for (let i = 0; i < toggles; i++) this.toggleRandomGate();
    if (highLevel > 0.55) {
      this.toggleRandomGate();
      this.toggleRandomGate();
    }
  }

  toggleRandomGate(): void {
    if (app.random(1) < 0.5) {
      const x = int(app.random(this.cols - 1));
      const y = int(app.random(this.rows));
      const g = this.rightGates[x][y];
      if (g.exists && !this.isLetterGate(g)) g.isOpen = !g.isOpen;
    } else {
      const x = int(app.random(this.cols));
      const y = int(app.random(this.rows - 1));
      const g = this.downGates[x][y];
      if (g.exists && !this.isLetterGate(g)) g.isOpen = !g.isOpen;
    }
  }

  // Flood-fill queue kept between calls (it runs every frame); each cell is
  // queued at most once, so cols * rows always fits.
  reachQueueX: Int32Array = new Int32Array(0);
  reachQueueY: Int32Array = new Int32Array(0);

  markReachable(): void {
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows; y++) this.reachable[x][y] = false;
    }
    const capacity = this.cols * this.rows;
    if (this.reachQueueX.length < capacity) {
      this.reachQueueX = new Int32Array(capacity);
      this.reachQueueY = new Int32Array(capacity);
    }
    const qx = this.reachQueueX;
    const qy = this.reachQueueY;
    let head = 0;
    let tail = 0;

    // Batteries: every 8 columns, all rows act as power source.
    for (let x = 0; x < this.cols; x += 8) {
      for (let y = 0; y < this.rows; y++) {
        this.reachable[x][y] = true;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
      }
    }
    // Letters always lit: seed every letter node as source.
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows; y++) {
        if (this.isLetterNode(x, y) && !this.reachable[x][y]) {
          this.reachable[x][y] = true;
          qx[tail] = x;
          qy[tail] = y;
          tail++;
        }
      }
    }

    while (head < tail) {
      const cx = qx[head];
      const cy = qy[head];
      head++;
      if (cx > 0) {
        const g = this.rightGates[cx - 1][cy];
        if (g.exists && (g.isOpen || this.debugOverrideOpen) && !this.reachable[cx - 1][cy]) {
          this.reachable[cx - 1][cy] = true;
          qx[tail] = cx - 1;
          qy[tail] = cy;
          tail++;
        }
      }
      if (cx < this.cols - 1) {
        const g = this.rightGates[cx][cy];
        if (g.exists && (g.isOpen || this.debugOverrideOpen) && !this.reachable[cx + 1][cy]) {
          this.reachable[cx + 1][cy] = true;
          qx[tail] = cx + 1;
          qy[tail] = cy;
          tail++;
        }
      }
      if (cy > 0) {
        const g = this.downGates[cx][cy - 1];
        if (g.exists && (g.isOpen || this.debugOverrideOpen) && !this.reachable[cx][cy - 1]) {
          this.reachable[cx][cy - 1] = true;
          qx[tail] = cx;
          qy[tail] = cy - 1;
          tail++;
        }
      }
      if (cy < this.rows - 1) {
        const g = this.downGates[cx][cy];
        if (g.exists && (g.isOpen || this.debugOverrideOpen) && !this.reachable[cx][cy + 1]) {
          this.reachable[cx][cy + 1] = true;
          qx[tail] = cx;
          qy[tail] = cy + 1;
          tail++;
        }
      }
    }
  }

  refreshFlowState(): void {
    this.markReachable();
    this.hasCompletePath = this.reachable[this.cols - 1][this.rows - 1];
  }

  // ── Animation (elapsed-time driven) ─────────────────────────────────────

  updateVisualState(dt: number): void {
    const openRate = ease(0.2);
    const powerRate = ease(0.18);
    for (let i = 0; i < this.gatesList.length; i++) {
      const g = this.gatesList[i];
      g.openVis = lerp(g.openVis, g.isOpen ? 1 : 0, openRate);
      const t1 = g.exists && this.reachable[g.x1][g.y1] ? 1 : 0;
      const t2 = g.exists && this.reachable[g.x2][g.y2] ? 1 : 0;
      g.e1 = lerp(g.e1, t1, powerRate);
      g.e2 = lerp(g.e2, t2, powerRate);
    }
    this.hasCompletePath = this.reachable[this.cols - 1][this.rows - 1];
    this.lampGlow = lerp(this.lampGlow, this.hasCompletePath ? 1 : 0, ease(0.07));
    this.beatFlash *= decay(0.86);
    this.bass = lerp(this.bass, constrain(app.analyzer.bass, 0, 1), ease(0.3));
    this.mid = lerp(this.mid, constrain(app.analyzer.mid, 0, 1), ease(0.3));
    this.high = lerp(this.high, constrain(app.analyzer.high, 0, 1), ease(0.3));
    this.sceneTime += dt;
    this.flowClock += dt * (0.24 + 0.38 * this.bass + 0.85 * this.beatFlash) * this.pPulseSpeed.value;
  }

  // ── Mesh and shader loading ─────────────────────────────────────────────

  // Parse a circuitmaze OBJ: `v x y z r g b m` and `f a b c`. The file is
  // Y-up; the inverse turn puts it back in the board frame the meshes were
  // authored in (X right, Y down, Z out of the board).
  loadMesh(name: string): CircuitMesh {
    const rows = loadStrings('circuitmaze/' + name);
    const pos = [];
    const look = [];
    const tris = [];
    const indexMap: Int32Array = new Int32Array(rows.length + 1);
    let count = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.startsWith('v ')) {
        const f = splitTokens(row);
        const ox = parseFloat(f[1]);
        const oy = parseFloat(f[2]);
        const oz = parseFloat(f[3]);
        pos.push(ox);
        pos.push(-oz);
        pos.push(oy);
        look.push(parseFloat(f[4]));
        look.push(parseFloat(f[5]));
        look.push(parseFloat(f[6]));
        look.push(parseFloat(f[7]));
        count++;
        indexMap[count] = count - 1;
      } else if (row.startsWith('f ')) {
        const f = splitTokens(row);
        tris.push(indexMap[int(f[1])]);
        tris.push(indexMap[int(f[2])]);
        tris.push(indexMap[int(f[3])]);
      }
    }
    const mesh = new CircuitMesh();
    mesh.pos = Float32Array.from(pos);
    mesh.look = Float32Array.from(look);
    mesh.tris = Int32Array.from(tris);
    return mesh;
  }

  loadAssets(): void {
    if (this.boardMesh == null) {
      this.boardMesh = this.loadMesh('board.obj');
      this.partsMesh = this.loadMesh('parts.obj');
      this.lampMesh = this.loadMesh('lamp.obj');
      this.ledMesh = this.loadMesh('led.obj');
    }
    if (this.backdropShader == null) {
      this.backdropShader = loadShader('circuitmaze/backdrop.glsl');
      this.boardShader = loadShader('circuitmaze/board.frag', 'circuitmaze/mesh.vert');
      this.partsShader = loadShader('circuitmaze/parts.frag', 'circuitmaze/mesh.vert');
      this.traceShader = loadShader('circuitmaze/trace.frag', 'circuitmaze/trace.vert');
      this.ledShader = loadShader('circuitmaze/led.frag', 'circuitmaze/led.vert');
      this.lampShader = loadShader('circuitmaze/lamp.frag', 'circuitmaze/mesh.vert');
    }
  }

  buildMeshShape(pg: PGraphics, m: CircuitMesh): PShape {
    const shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    const p = m.pos;
    const l = m.look;
    const t = m.tris;
    for (let i = 0; i + 2 < t.length; i += 3) {
      const ia = t[i];
      const ib = t[i + 1];
      const ic = t[i + 2];
      const pa = ia * 3;
      const pb = ib * 3;
      const pc = ic * 3;
      const ux = p[pb] - p[pa];
      const uy = p[pb + 1] - p[pa + 1];
      const uz = p[pb + 2] - p[pa + 2];
      const vx = p[pc] - p[pa];
      const vy = p[pc + 1] - p[pa + 1];
      const vz = p[pc + 2] - p[pa + 2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = sqrt(nx * nx + ny * ny + nz * nz);
      if (len < 1e-9) continue;
      nx /= len;
      ny /= len;
      nz /= len;
      for (let k = 0; k < 3; k++) {
        const v = t[i + k];
        shape.attrib('a_look', l[v * 4], l[v * 4 + 1], l[v * 4 + 2], l[v * 4 + 3]);
        shape.normal(nx, ny, nz);
        shape.vertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
      }
    }
    shape.endShape();
    return shape;
  }

  createStateTexture(totalGates: number): void {
    let side = 8;
    while (side * side < totalGates) side *= 2;
    this.stateSide = side;
    this.gateState = app.createImage(this.stateSide, this.stateSide, RGB);
    this.gateState.loadPixels();
    for (let i = 0; i < this.gateState.pixels.length; i++) this.gateState.pixels[i] = 0xff000000 | 0;
    this.gateState.updatePixels();
    // The trace shader samples each gate at the exact centre of its texel,
    // so default linear texture filtering never mixes two gate states.
  }

  // Write the eased gate state (open amount, power at both ends) to the
  // texture the trace shader samples. 1 pixel per gate, so toggling gates
  // never rebuilds any geometry.
  writeGateState(): void {
    if (this.gateState == null) return;
    this.gateState.loadPixels();
    const px = this.gateState.pixels;
    for (let i = 0; i < this.gatesList.length; i++) {
      const g = this.gatesList[i];
      const r = int(constrain(g.openVis, 0, 1) * 255 + 0.5);
      const gg = int(constrain(g.e1, 0, 1) * 255 + 0.5);
      const b = int(constrain(g.e2, 0, 1) * 255 + 0.5);
      px[g.id] = 0xff000000 | 0 | (r << 16) | (gg << 8) | b;
    }
    this.gateState.updatePixels();
  }

  // Trace ribbons: one quad per existing gate, centred on the edge between
  // its two nodes, floating just above the board. Attributes carry a phase
  // that flows through adjacent gates (x + y + along) plus the gate id.
  buildTraceShape(pg: PGraphics): void {
    const shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();

    const hw = this.TRACE_HALF_WIDTH;
    const z = this.TRACE_Z;
    const gridOffX = (this.cols - 1) * 0.5;
    const gridOffY = (this.rows - 1) * 0.5;

    for (let x = 0; x < this.cols - 1; x++) {
      for (let y = 0; y < this.rows; y++) {
        const g = this.rightGates[x][y];
        if (!g.exists) continue;
        const ax = x - gridOffX;
        const ay = y - gridOffY;
        this.emitTraceQuad(shape, g, ax, ay, ax + 1, ay, hw, z, x + y, x + y + 1);
      }
    }
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows - 1; y++) {
        const g = this.downGates[x][y];
        if (!g.exists) continue;
        const ax = x - gridOffX;
        const ay = y - gridOffY;
        this.emitTraceQuad(shape, g, ax, ay, ax, ay + 1, hw, z, x + y, x + y + 1);
      }
    }
    shape.endShape();
    this.traceShape = shape;
  }

  emitTraceQuad(
    shape: PShape,
    g: CircuitGate,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    hw: number,
    z: number,
    phase0: number,
    phase1: number,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const perpX = -dy; // unit length: gates are one cell long
    const perpY = dx;
    const letter = this.isLetterGate(g) ? 1 : 0;
    const seed = this.gateSeed(g);
    // Corner order: A-, B-, B+, A- (tri 1), A-, B+, A+ (tri 2).
    const px: Float32Array = Float32Array.of(
      ax - perpX * hw,
      bx - perpX * hw,
      bx + perpX * hw,
      ax - perpX * hw,
      bx + perpX * hw,
      ax + perpX * hw,
    );
    const py: Float32Array = Float32Array.of(
      ay - perpY * hw,
      by - perpY * hw,
      by + perpY * hw,
      ay - perpY * hw,
      by + perpY * hw,
      ay + perpY * hw,
    );
    const across: Float32Array = Float32Array.of(-1, -1, 1, -1, 1, 1);
    const along: Float32Array = Float32Array.of(0, 1, 1, 0, 1, 0);
    const phase: Float32Array = Float32Array.of(phase0, phase1, phase1, phase0, phase1, phase0);
    for (let i = 0; i < 6; i++) {
      shape.attrib('a_uv', phase[i], across[i], seed, 0);
      shape.attrib('a_gate', g.id, letter, along[i], 0);
      shape.vertex(px[i], py[i], z);
    }
  }

  gateSeed(g: CircuitGate): number {
    return this.hash2(g.x1, g.y1, g.x2, g.y2);
  }

  nodeSeed(a: number, b: number, c: number, d: number): number {
    return this.hash2(a, b, c, d);
  }

  hash2(a: number, b: number, c: number, d: number): number {
    return sineHash(a, b, c, d);
  }

  // LED domes on every cell of the circuit text, merged into one mesh.
  // Rebuilt only when the maze layout changes (text width or rebuild).
  buildLedShape(pg: PGraphics): void {
    const shape = pg.createShape();
    shape.beginShape(TRIANGLES);
    shape.noStroke();
    const t = this.ledMesh;
    const scale = this.LED_SCALE;
    const gridOffX = (this.cols - 1) * 0.5;
    const gridOffY = (this.rows - 1) * 0.5;
    for (let x = 0; x < this.cols; x++) {
      for (let y = 0; y < this.rows; y++) {
        if (!this.isLetterNode(x, y)) continue;
        const ox = x - gridOffX;
        const oy = y - gridOffY;
        const phase = x * 0.37 + y * 0.23;
        const seed = this.nodeSeed(x, y, 0, 0);
        for (let i = 0; i + 2 < t.tris.length; i += 3) {
          const ia = t.tris[i];
          const ib = t.tris[i + 1];
          const ic = t.tris[i + 2];
          const pa = ia * 3;
          const pb = ib * 3;
          const pc = ic * 3;
          const ux = t.pos[pb] - t.pos[pa];
          const uy = t.pos[pb + 1] - t.pos[pa + 1];
          const uz = t.pos[pb + 2] - t.pos[pa + 2];
          const vx = t.pos[pc] - t.pos[pa];
          const vy = t.pos[pc + 1] - t.pos[pa + 1];
          const vz = t.pos[pc + 2] - t.pos[pa + 2];
          let nx = uy * vz - uz * vy;
          let ny = uz * vx - ux * vz;
          let nz = ux * vy - uy * vx;
          const len = sqrt(nx * nx + ny * ny + nz * nz);
          if (len < 1e-9) continue;
          nx /= len;
          ny /= len;
          nz /= len;
          for (let k = 0; k < 3; k++) {
            const v = t.tris[i + k] * 3;
            shape.attrib('a_led', phase, seed, 0, 0);
            shape.normal(nx, ny, nz);
            shape.vertex(ox + t.pos[v] * scale, oy + t.pos[v + 1] * scale, this.TRACE_Z + t.pos[v + 2] * scale);
          }
        }
      }
    }
    shape.endShape();
    this.ledShape = shape;
  }

  buildCircuitShapes(pg: PGraphics): void {
    this.buildLedShape(pg);
    this.buildTraceShape(pg);
    this.circuitDirty = false;
  }

  ensureAssets(pg: PGraphics): void {
    this.loadAssets();
    if (this.shapeOwner !== pg) {
      this.shapeOwner = pg;
      this.boardShape = this.buildMeshShape(pg, this.boardMesh);
      this.partsShape = this.buildMeshShape(pg, this.partsMesh);
      this.lampShape = this.buildMeshShape(pg, this.lampMesh);
      this.circuitDirty = true;
    }
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  fitScale(pg: PGraphics, tiltX: number): number {
    const projectedHalfH = this.halfH * cos(tiltX);
    const byWidth = (pg.width * 0.86) / (2 * this.halfW);
    const byHeight = (pg.height * 0.8) / (2 * max(0.1, projectedHalfH));
    return min(byWidth, byHeight);
  }

  // Set exactly the uniforms each shader declares, so no missing-uniform
  // warnings reach the console.
  setBackdropUniforms(): void {
    this.backdropShader.set('u_time', this.sceneTime);
    this.backdropShader.set('u_bass', this.bass);
    this.backdropShader.set('u_mid', this.mid);
    this.backdropShader.set('u_high', this.high);
    this.backdropShader.set('u_beat', this.beatFlash);
    this.backdropShader.set('u_lamp', this.lampGlow);
  }

  setBoardUniforms(): void {
    this.boardShader.set('u_time', this.sceneTime);
    this.boardShader.set('u_flow', this.flowClock);
    this.boardShader.set('u_bass', this.bass);
    this.boardShader.set('u_beat', this.beatFlash);
    this.boardShader.set('u_lamp', this.lampGlow);
    this.boardShader.set('u_grid', this.cols - 1, this.rows - 1, this.marginX, this.marginY);
    this.boardShader.set('u_goal', this.goalX, this.goalY);
  }

  setPartsUniforms(): void {
    this.partsShader.set('u_time', this.sceneTime);
    this.partsShader.set('u_flow', this.flowClock);
    this.partsShader.set('u_bass', this.bass);
    this.partsShader.set('u_beat', this.beatFlash);
  }

  setTraceUniforms(): void {
    this.traceShader.set('u_flow', this.flowClock);
    this.traceShader.set('u_bass', this.bass);
    this.traceShader.set('u_mid', this.mid);
    this.traceShader.set('u_beat', this.beatFlash);
    this.traceShader.set('u_state', this.gateState);
    this.traceShader.set('u_stateSide', this.stateSide);
  }

  setLedUniforms(): void {
    this.ledShader.set('u_time', this.sceneTime);
    this.ledShader.set('u_flow', this.flowClock);
    this.ledShader.set('u_bass', this.bass);
    this.ledShader.set('u_high', this.high);
    this.ledShader.set('u_beat', this.beatFlash);
  }

  setLampUniforms(): void {
    this.lampShader.set('u_time', this.sceneTime);
    this.lampShader.set('u_flow', this.flowClock);
    this.lampShader.set('u_bass', this.bass);
    this.lampShader.set('u_beat', this.beatFlash);
    this.lampShader.set('u_lamp', this.lampGlow);
  }

  drawScene(pg: PGraphics): void {
    this.ensureAssets(pg);
    if (this.rightGates == null) this.onEnter();
    if (this.circuitDirty || this.traceShape == null || this.ledShape == null) this.buildCircuitShapes(pg);

    const dt = frameClock.frameSeconds;
    if (beatOnce()) this.triggerBeatPulse(app.analyzer.bass, app.analyzer.high);
    // One-off choice on the once-a-second timer, not a per-frame probability.
    if (this.oneSecond.ready() && app.random(1) < 0.8) this.toggleRandomGate(); // fps-ok: one choice per second
    this.refreshFlowState();
    this.updateVisualState(dt);
    this.writeGateState();

    // background() is what clears the depth buffer. Without it the swaying
    // board is hidden behind its own depth from earlier frames, and more of
    // it disappears every second.
    pg.background(0);
    pg.pushStyle();
    pg.pushMatrix();
    try {
      // Backdrop behind the board. With the depth test off the rect would
      // still write to the depth buffer, clipping the tilted board behind
      // its plane; keep depth writes off for this pass too.
      pg.hint(DISABLE_DEPTH_TEST);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.noStroke();
      pg.fill(255);
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      pg.shapeMode(CORNER);
      this.backdropShader.set('u_res', pg.width, pg.height);
      this.setBackdropUniforms();
      pg.shader(this.backdropShader);
      pg.rect(0, 0, pg.width, pg.height);
      pg.resetShader();
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);

      // Board frame: X right, Y down, Z out of the board toward the viewer.
      const tiltX = 0.2 + 0.018 * sin(this.sceneTime * 0.33);
      const swayY = 0.05 * sin(this.sceneTime * 0.24);
      const unit = this.fitScale(pg, tiltX);
      pg.pushMatrix();
      pg.translate(pg.width * 0.5, pg.height * 0.53, 0);
      pg.rotateX(tiltX);
      pg.rotateY(swayY);
      pg.scale(unit);
      // Our shaders declare PROCESSING_LIGHT_SHADER, so Processing only
      // chooses them for the meshes while lights are on. noLights() makes it
      // fall back to the white default shader for every shape.
      pg.lights();

      // Board and static parts are authored in the normalised mesh frame
      // (X -1..1, Y -0.65..0.65, Z out); one uniform scale maps them to cells.
      pg.pushMatrix();
      pg.scale(this.halfW);
      pg.shader(this.boardShader);
      this.setBoardUniforms();
      pg.shape(this.boardShape);
      pg.shader(this.partsShader);
      this.setPartsUniforms();
      pg.shape(this.partsShape);
      pg.popMatrix();

      // Live traces on top of the board, additive so powered copper glows.
      pg.blendMode(ADD);
      pg.hint(DISABLE_DEPTH_MASK);
      pg.shader(this.traceShader);
      this.setTraceUniforms();
      pg.shape(this.traceShape);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.blendMode(BLEND);

      // LED domes on the circuit text.
      pg.shader(this.ledShader);
      this.setLedUniforms();
      pg.shape(this.ledShape);

      // Goal lamp, standing on the goal node.
      pg.pushMatrix();
      pg.translate(this.goalX, this.goalY, 0.03);
      pg.scale(this.LAMP_SCALE);
      pg.shader(this.lampShader);
      this.setLampUniforms();
      pg.shape(this.lampShape);
      pg.popMatrix();

      pg.resetShader();
      pg.popMatrix();
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.blendMode(BLEND);
      pg.hint(ENABLE_DEPTH_MASK);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.popMatrix();
      pg.popStyle();
    }

    app.sceneHUD(pg, 'Circuit Maze: "' + app.config.CIRCUIT_TEXT + '"', [
      'Beat toggles random gates   Grid: ' + this.cols + 'x' + this.rows,
      'Complete path: ' + (this.hasCompletePath ? 'YES - lamp lit' : 'NO'),
      this.debugOverrideOpen ? '[FORCE ON OVERRIDE ACTIVE]' : 'A rebuild  X pulse  Y force-open toggle',
      'speed ' +
        nf(this.pPulseSpeed.value, 1, 2) +
        '  chaos ' +
        nf(this.pChaos.value, 1, 2) +
        '  open-bias ' +
        nf(this.pOpenBias.value, 1, 2),
    ]);
  }

  // ── Lifecycle and input ─────────────────────────────────────────────────

  needsWarmUp(): boolean {
    return true;
  }

  warmUp(pg: PGraphics): void {
    this.ensureAssets(pg);
    this.onEnter();
    this.buildCircuitShapes(pg);
  }

  onEnter(): void {
    if (this.boardMesh == null) this.loadAssets();
    this.buildCircuit();
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  applyController(c: Controller): void {
    if (c.aJustPressed) this.buildCircuit();
    if (c.xJustPressed) this.triggerBeatPulse(app.analyzer.bass, app.analyzer.high);
    if (c.yJustPressed) this.debugOverrideOpen = !this.debugOverrideOpen;
    // A/X/Y are taken, so sticks are mapped by hand rather than via
    // routeParamsToSticks (which would bind A to a knob reset).
    const dz = 0.12;
    const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
    const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    if (abs(lx) > dz) this.pPulseSpeed.nudgeNorm(lx * 0.02);
    if (abs(ly) > dz) this.pChaos.nudgeNorm(-ly * 0.02);
    if (abs(rx) > dz) this.pOpenBias.nudgeNorm(rx * 0.02);
  }

  handleKey(k: string): void {
    if (k === 'r' || k === 'R') {
      this.buildCircuit();
      return;
    }
    if (k === 'f' || k === 'F') {
      this.debugOverrideOpen = !this.debugOverrideOpen;
      return;
    }
    if (k === ' ') {
      this.triggerBeatPulse(app.analyzer.bass, app.analyzer.high);
      return;
    }
    handleParamKey(k);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  getCodeLines(): string[] {
    return [
      '=== Circuit Maze ===',
      'Text: ' + app.config.CIRCUIT_TEXT,
      'R: Regenerate Maze',
      'F: Force ON (Debug)',
      'SPACE: Force Pulse',
      'LStick: pulse speed / beat chaos   RStick: open-bias (next regen)',
      'Powered traces carry signal pulses; the goal lamp burns when the path completes.',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A', 'Regenerate circuit'),
      new ControllerLayout('X', 'Manual pulse'),
      new ControllerLayout('Y', 'Toggle Force ON'),
      new ControllerLayout('LStick ↔', 'Pulse animation speed'),
      new ControllerLayout('LStick ↕', 'Beat chaos (gates toggled per beat)'),
      new ControllerLayout('RStick ↔', 'Open bias for the next regenerate (A)'),
    ];
  }
}
