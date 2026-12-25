import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { beatOnce, decay, ease, millis, stepAt60 } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { ADD, BLEND, HSB, PGraphics, PShader, RGB, abs, constrain, lerp, loadShader, map, max, nf } from '../processing/index';

// KaleidoscopeScene - Scene 24
//
// NEEDS FIXING (2026-12-19): hidden from LB/RB and number-key cycling until a
// later update fixes it (commented out of CURATED_SCENE_ORDER in
// Music_Visualizer_CK.pde). The user flagged it on the controller walk-through;
// what exactly is wrong is still to be written down. Still reachable via
// .devscene and the web picker for work on the fix.
//
// A GPU glass kaleidoscope.  A structured source buffer (concentric coloured
// rings + radial spokes + caustic highlights) is folded by kaleidoscope.glsl
// into N mirror-symmetric wedges.  The shader adds chromatic aberration,
// mirror-seam shadow, specular glint, thin-film iridescence, and vignette so
// the result looks like a real stained-glass kaleidoscope toy.
//
// Source layout (half-res for performance):
//   Rings - thick concentric arcs of shifting HSB colour (the glass panels)
//   Spokes - thin radial lines (the lead / solder dividers between panels)
//   Caustics - small bright soft blobs (focused light through glass)
//   Core - bass-driven central glow (the light source)
//   Trail - very slow fade for layered depth
//
// Audio:
//   Bass  → core glow radius + zoom pulse
//   Mid   → ring hue speed + fold rotation speed
//   High  → caustic brightness + chromatic aberration
//   Beat  → soft warm pulse (no strobe)
//
// Controller (R-stick deliberately left unbound - too easy to spoil the look):
//   L Stick X   → manual rotation
//   L Stick Y   → zoom
//   LT / RT     → slower / faster auto-rotation
//   A           → segments +2  (use to explore: 4 / 6 / 8 / 10 / 12 / 16 / 20)
//   B           → segments −2
//   Y           → cycle glass palette
//   X           → reset everything
//
// Keys:
//   a/A   → toggle auto-rotate
//   [/]   → segments −/+
//   -/=   → rotation speed −/+
//   c/C   → hue offset +30°
//   z/Z   → zoom out / in
//   f/F   → flip rotation direction
//   r/R   → reset all

export class KaleidoscopeScene extends IScene {
  // ── Tuneable parameters ────────────────────────────────────────────────────
  segments = 12;
  rotSpeed = 0.003;
  // zoom 0.65 ensures the shader's maximum sample radius (0.707 * zoom ≈ 0.46)
  // stays within the source content circle (maxR ≈ 0.48 of source height).
  zoom = 0.65;
  hueOffset = 0;
  trailAlpha = 10;
  autoRotate = true;
  flipDir = false;

  // ── Glass palettes ─────────────────────────────────────────────────────────
  readonly paletteNames: string[] = ['Cobalt', 'Amber', 'Viridian', 'Rose'];
  readonly paletteHues: Float32Array = Float32Array.of(210, 35, 155, 330);
  paletteIdx = 0;

  // ── Smoothed audio ─────────────────────────────────────────────────────────
  sBass = 0;
  sMid = 0;
  sHigh = 0;

  // ── Runtime state ──────────────────────────────────────────────────────────
  rotation = 0;
  manualRot = 0;
  beatFlash = 0;
  noiseTime = 0;
  lt = 0;
  rt = 0;

  // ── Shader ─────────────────────────────────────────────────────────────────
  kaleidoShader!: PShader;

  constructor() {
    super();
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  onEnter(): void {
    this.rotation = 0;
    this.manualRot = 0;
    this.zoom = 0.65;
    this.beatFlash = 0;
    if (this.kaleidoShader == null) this.kaleidoShader = loadShader('kaleidoscope_3d.glsl');
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  // ── Main render ─────────────────────────────────────────────────────────────

  drawScene(pg: PGraphics): void {
    if (this.kaleidoShader == null) this.kaleidoShader = loadShader('kaleidoscope_3d.glsl');

    this.sBass = lerp(this.sBass, app.analyzer.bass, ease(0.12));
    this.sMid = lerp(this.sMid, app.analyzer.mid, ease(0.1));
    this.sHigh = lerp(this.sHigh, app.analyzer.high, ease(0.16));

    if (beatOnce()) this.beatFlash = 0.35;
    this.beatFlash = max(0, this.beatFlash - stepAt60(0.016));

    const dir = this.flipDir ? -1 : 1;
    const spdMod = 1.0 + this.sMid * 0.5 + (this.rt - this.lt) * 1.2;
    if (this.autoRotate) this.rotation += stepAt60(dir * this.rotSpeed * spdMod);
    this.rotation += stepAt60(this.manualRot); // manualRot = stick spin per 60 fps frame
    this.manualRot *= decay(0.88);

    const liveZoom = this.zoom * (1.0 + this.sBass * 0.06);

    this.kaleidoShader.set('resolution', pg.width, pg.height);
    this.kaleidoShader.set('time', millis() / 1000.0);
    this.kaleidoShader.set('bass', this.sBass);
    this.kaleidoShader.set('mid', this.sMid);
    this.kaleidoShader.set('high', this.sHigh);
    this.kaleidoShader.set('segments', this.segments);
    this.kaleidoShader.set('rotation', this.rotation);
    this.kaleidoShader.set('zoom', liveZoom);

    pg.colorMode(HSB, 360, 255, 255);
    const pCol = pg.color((this.paletteHues[this.paletteIdx] + this.hueOffset) % 360, 200, 255);
    this.kaleidoShader.set('paletteCol', pg.red(pCol) / 255.0, pg.green(pCol) / 255.0, pg.blue(pCol) / 255.0);
    pg.colorMode(RGB, 255);

    pg.background(0);
    pg.shader(this.kaleidoShader);
    pg.noStroke();
    pg.fill(0);
    pg.rect(0, 0, pg.width, pg.height);
    pg.resetShader();

    // Subtle warm beat pulse - no strobe
    if (this.beatFlash > 0.02) {
      pg.blendMode(ADD);
      pg.noStroke();
      pg.fill(50, 25, 0, this.beatFlash * 16);
      pg.rect(0, 0, pg.width, pg.height);
      pg.blendMode(BLEND);
    }

    this.drawHUD(pg);
    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width * 0.5, pg.height - 8);
  }

  // ── HUD ─────────────────────────────────────────────────────────────────────

  drawHUD(pg: PGraphics): void {
    app.sceneHUD(pg, 'Kaleidoscope', [
      'Bass:' + nf(this.sBass, 1, 2) + '  Mid:' + nf(this.sMid, 1, 2) + '  High:' + nf(this.sHigh, 1, 2),
      'Segments:' + this.segments + '  Zoom:' + nf(this.zoom, 1, 2) + '  RotSpd:' + nf(this.rotSpeed, 1, 3),
      'Palette:' +
        this.paletteNames[this.paletteIdx] +
        '  Trail:' +
        nf(this.trailAlpha, 1, 0) +
        '  AutoRot:' +
        (this.autoRotate ? 'ON' : 'OFF') +
        '  Dir:' +
        (this.flipDir ? 'CCW' : 'CW'),
      'A segs+2  B segs-2  Y palette  X reset',
      'L-stick rotate/zoom  LT slow  RT fast',
      '[/] segs  -/= speed  z/Z zoom  c hue  f flip  a auto  r reset',
    ]);
  }

  // ── Controller ──────────────────────────────────────────────────────────────
  // R-stick intentionally unbound - it was too easy to accidentally change
  // segments/trail and make the scene look wrong.

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    if (abs(lx) > 0.12) this.manualRot += lx * 0.025;
    if (abs(ly) > 0.12) this.zoom = constrain(this.zoom - ly * 0.015, 0.3, 0.85);

    const z = c.triggerAxis;
    this.lt = max(0, -z);
    this.rt = max(0, z);

    if (c.aJustPressed) this.segments = constrain(this.segments + 2, 4, 24);
    if (c.bJustPressed) this.segments = constrain(this.segments - 2, 4, 24);
    if (c.yJustPressed) this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
    if (c.xJustPressed) {
      this.zoom = 0.65;
      this.manualRot = 0;
      this.rotSpeed = 0.003;
      this.segments = 12;
    }
  }

  // ── Keyboard ────────────────────────────────────────────────────────────────

  handleKey(k: string): void {
    if (k === 'a' || k === 'A') this.autoRotate = !this.autoRotate;
    else if (k === '[') this.segments = constrain(this.segments - 1, 4, 24);
    else if (k === ']') this.segments = constrain(this.segments + 1, 4, 24);
    else if (k === '-' || k === '_') this.rotSpeed -= 0.001;
    else if (k === '=' || k === '+') this.rotSpeed += 0.001;
    else if (k === 'c' || k === 'C') this.hueOffset = (this.hueOffset + 30) % 360;
    else if (k === 'z') this.zoom = constrain(this.zoom - 0.05, 0.3, 0.85);
    else if (k === 'Z') this.zoom = constrain(this.zoom + 0.05, 0.3, 0.85);
    else if (k === 'r' || k === 'R') {
      this.zoom = 0.65;
      this.manualRot = 0;
      this.rotSpeed = 0.003;
      this.segments = 12;
    } else if (k === 'f' || k === 'F') this.flipDir = !this.flipDir;
    else if (k === 'y' || k === 'Y') this.paletteIdx = (this.paletteIdx + 1) % this.paletteNames.length;
  }

  // ── Code overlay ────────────────────────────────────────────────────────────

  getCodeLines(): string[] {
    return [
      '=== 3D Raymarched Kaleidoscope ===',
      '// ' + this.segments + ' wedges  zoom:' + nf(this.zoom, 1, 2) + '  ' + this.paletteNames[this.paletteIdx],
      'Raymarching infinite KIFS fractal',
      'fold:  a = mod(a + w, 2w) - w; a = abs(a);',
      'fractal: q = abs(q) - offset; q *= rot(t);',
      'lighting: Lambertian + Fresnel rim light',
      'bass→fractal pulse  mid→speed  high→glow',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
