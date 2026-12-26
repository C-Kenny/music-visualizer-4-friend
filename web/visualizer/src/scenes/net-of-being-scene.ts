import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, ease, stepAt60 } from '../core/frame-clock';
import { IForeground } from '../core/i-foreground';
import { IScene } from '../core/i-scene';
import {
  BLEND,
  CENTER,
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HSB,
  LEFT,
  PGraphics,
  RGB,
  RIGHT,
  TOP,
  TWO_PI,
  abs,
  ceil,
  constrain,
  cos,
  lerp,
  max,
  min,
  sin,
  sqrt,
} from '../processing/index';

/**
 * Net of Being - a breathing lattice of blossoms on golden threads.
 * Bass sways the lattice, mids brighten the threads and highs light the
 * petals. Each beat lifts the whole net and opens the flowers.
 *
 * Controller:
 *   LStick ↕ - zoom
 *   RStick ↔ - hue shift
 *   RStick ↕ - grid density
 *   LB / RB - palette cycle
 *   A - reset
 */
export class NetOfBeingScene extends IScene implements IForeground {
  // ── Grid config ───────────────────────────────────────────────────────────
  cellSize = 260;
  targetCell = 260;
  zoom = 1.0;
  targetZoom = 1.0;
  hueBase = 18;
  targetHue = 18;
  paletteIdx = 0;

  // Palettes: [base hue, accent hue, thread hue]
  palettes: Float32Array[] = [
    Float32Array.of(18, 350, 42),
    Float32Array.of(42, 22, 54),
    Float32Array.of(345, 12, 35),
    Float32Array.of(28, 52, 16),
    Float32Array.of(326, 355, 32),
  ];
  // peach and rose
  // marigold
  // raspberry
  // citrus
  // pink sunset

  // ── Animation state ───────────────────────────────────────────────────────
  phase = 0;
  breathPhase = 0;
  lift = 0;

  // ── Audio smoothing ───────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;
  sBeat = 0;

  // ── IScene lifecycle ──────────────────────────────────────────────────────
  onEnter(): void {
    this.paletteIdx = 0;
    this.applyPalette();
  }
  onExit(): void {}

  applyPalette(): void {
    this.targetHue = this.palettes[this.paletteIdx][0];
  }

  // ── Controller ────────────────────────────────────────────────────────────
  applyController(c: Controller): void {
    const ly = 1.0 - c.ly / app.height;
    this.targetZoom = lerp(0.5, 2.0, ly);

    const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
    const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
    if (abs(rx) > 0.08) this.targetHue = (this.targetHue + rx * 2.0 + 360) % 360;
    if (abs(ry) > 0.08) this.targetCell = constrain(this.targetCell - ry * 4.0, 150, 400);

    if (c.lbJustPressed) {
      this.paletteIdx = (this.paletteIdx - 1 + this.palettes.length) % this.palettes.length;
      this.applyPalette();
    }
    if (c.rbJustPressed) {
      this.paletteIdx = (this.paletteIdx + 1) % this.palettes.length;
      this.applyPalette();
    }
    if (c.aJustPressed) {
      this.targetZoom = 1.0;
      this.targetCell = 260;
      this.paletteIdx = 0;
      this.applyPalette();
    }
  }

  handleKey(k: string): void {
    switch (k) {
      case '[':
        this.paletteIdx = (this.paletteIdx - 1 + this.palettes.length) % this.palettes.length;
        this.applyPalette();
        break;
      case ']':
        this.paletteIdx = (this.paletteIdx + 1) % this.palettes.length;
        this.applyPalette();
        break;
      case '+':
      case '=':
        this.targetCell = min(400, this.targetCell + 20);
        break;
      case '-':
        this.targetCell = max(150, this.targetCell - 20);
        break;
    }
  }

  // ── Draw ──────────────────────────────────────────────────────────────────
  fgLabel(): string {
    return 'Net of Being';
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    pg.beginDraw();
    pg.colorMode(RGB, 255);
    pg.background(91, 39, 69);
    this.drawForeground(pg);

    if (!app.showsHud) {
      pg.endDraw();
      return;
    } // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    // ── HUD ─────────────────────────────────────────────────────────────
    const ts = app.uiScale();
    pg.blendMode(BLEND);
    pg.colorMode(RGB, 255);
    pg.textFont(app.monoFont);
    pg.textAlign(LEFT, TOP);
    pg.fill(255, 255, 255, 150);
    pg.textSize(16 * ts);
    pg.text('Net of Being', 18 * ts, 14 * ts);
    pg.fill(255, 255, 255, 70);
    pg.textSize(10 * ts);
    pg.text('palette ' + (this.paletteIdx + 1) + '/' + this.palettes.length, 18 * ts, 36 * ts);
    pg.textAlign(RIGHT, TOP);
    pg.fill(255, 255, 255, 60);
    pg.text('[ ] palette   -/= density', pg.width - 14 * ts, 14 * ts);

    pg.endDraw();
  }

  drawForeground(pg: PGraphics): void {
    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.1));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.1));
    // A fast rise and slower release keep repeated beats continuous.
    if (beatOnce()) this.sBeat = 1;
    this.sBeat = lerp(this.sBeat, 0, ease(0.08));
    this.lift = lerp(this.lift, this.sBeat, ease(0.22));

    this.zoom = lerp(this.zoom, this.targetZoom, ease(0.04));
    this.cellSize = lerp(this.cellSize, this.targetCell, ease(0.04));
    this.hueBase = this.lerpAngle(this.hueBase, this.targetHue, ease(0.03));

    this.phase += stepAt60(0.008 + this.sMid * 0.02);
    this.breathPhase += stepAt60(0.015 + this.sBass * 0.03);

    pg.pushStyle();
    pg.hint(DISABLE_DEPTH_TEST);
    pg.colorMode(HSB, 360, 100, 100, 100);
    pg.blendMode(BLEND);
    pg.ellipseMode(CENTER);

    // Anchor the middle flower so zoom changes only add rows at the edges.
    const cs = this.cellSize * this.zoom;
    const dx = cs * 1.5;
    const dy = cs * sqrt(3) * 0.5;
    const cols = ceil(pg.width / (2 * dx)) + 1;
    const rows = ceil(pg.height / (2 * dy)) + 1;
    const ox = pg.width * 0.5;
    const oy = pg.height * 0.5 - cs * this.lift * 0.22;
    const sway = sin(this.breathPhase) * cs * (0.04 + 0.03 * this.sBass);

    pg.strokeWeight(app.uiScale() * (1.3 + this.sMid));
    pg.stroke(this.palettes[this.paletteIdx][2], 48, 100, 32 + 35 * this.sMid);
    for (let col = -cols; col <= cols; col++) {
      const x = ox + col * dx;
      const y = oy + (col & 1) * dy * 0.5 + sway * cos(this.phase + col * 0.6);
      const nextY = oy + ((col + 1) & 1) * dy * 0.5 + sway * cos(this.phase + (col + 1) * 0.6);
      const offset = (col & 1) === 0 ? -1 : 1;
      for (let row = -rows; row <= rows; row++) {
        const cx = x + sway * sin(this.phase + row * 0.5);
        const cy = y + row * dy;
        pg.line(cx, cy, x + sway * sin(this.phase + (row + 1) * 0.5), cy + dy);
        pg.line(cx, cy, cx + dx, nextY + row * dy);
        pg.line(cx, cy, x + dx + sway * sin(this.phase + (row + offset) * 0.5), nextY + (row + offset) * dy);
      }
    }

    pg.noStroke();
    for (let col = -cols; col <= cols; col++) {
      const x = ox + col * dx;
      const y = oy + (col & 1) * dy * 0.5 + sway * cos(this.phase + col * 0.6);
      for (let row = -rows; row <= rows; row++) {
        const cx = x + sway * sin(this.phase + row * 0.5);
        const cy = y + row * dy;
        const margin = cs * 0.45;
        if (cx < -margin || cx > pg.width + margin || cy < -margin || cy > pg.height + margin) continue;
        const wave = sin(this.phase + col * 1.3 + row * 0.8);
        const radius = cs * (0.23 + 0.025 * wave + 0.04 * this.lift);
        const petalHue = ((row + col) & 1) === 0 ? this.hueBase : this.palettes[this.paletteIdx][1];
        this.drawBlossom(pg, cx, cy, radius, petalHue, wave);
      }
    }
    pg.hint(ENABLE_DEPTH_TEST);
    pg.popStyle();
  }

  drawBlossom(pg: PGraphics, x: number, y: number, r: number, petalHue: number, wave: number): void {
    pg.fill(petalHue, 48, 100, 12 + 12 * this.lift);
    pg.ellipse(x, y, r * 2.8, r * 2.8);
    const spread = r * (0.56 + 0.14 * this.lift);
    for (let i = 0; i < 6; i++) {
      const a = (i * TWO_PI) / 6 + wave * 0.35;
      pg.fill(petalHue, 53 + (i % 2) * 9 - 18 * this.sHigh, 100);
      pg.ellipse(x + spread * cos(a), y + spread * sin(a), r * 0.88, r * 0.88);
    }
    pg.fill(46, 76, 100);
    pg.ellipse(x, y, r * 0.84, r * 0.84);
    pg.fill(50, 24, 100);
    pg.ellipse(x - r * 0.1, y - r * 0.12, r * 0.24, r * 0.24);
  }

  // ── Angle lerp ────────────────────────────────────────────────────────────
  lerpAngle(a: number, b: number, t: number): number {
    const diff = ((b - a + 540) % 360) - 180;
    return (a + diff * t + 360) % 360;
  }

  // ── IScene stubs ──────────────────────────────────────────────────────────
  getCodeLines(): string[] {
    return [
      '=== Net of Being ===',
      'A lattice of blossoms',
      'on golden threads.',
      '',
      'Bass sways the net.',
      'Mids brighten the threads.',
      'Highs lighten the petals.',
      'Beats lift and open blooms.',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LB / RB', 'Palette cycle'),
      new ControllerLayout('LStick ↕', 'Zoom'),
      new ControllerLayout('RStick ↔', 'Hue shift'),
      new ControllerLayout('RStick ↕', 'Grid density'),
      new ControllerLayout('A', 'Reset'),
    ];
  }
}
