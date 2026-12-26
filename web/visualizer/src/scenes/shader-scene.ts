import { millis } from '../core/frame-clock';
import { app } from '../core/app';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { IScene } from '../core/i-scene';
import { ShaderConsole } from '../core/shader-console';
import { CENTER, CORNER, LEFT, PGraphics, TOP, abs, lerp, map, nf, split } from '../processing/index';

/**
 * ShaderScene - live GLSL playground.
 *
 * Edits to `live_shader.glsl` in the user data dir hot-reload on save (mtime
 * poll). Compile failures display a red banner with the GLSL error; the last
 * good shader keeps rendering so the screen never goes black mid-set.
 *
 * Seed: copied from bundled milkdrop_lesson.glsl on first run.
 *
 * Controls:
 *   Left stick  pan
 *   Right stick X  twist
 *   A  recenter
 *   Y  force reload (ignores mtime)
 */
export class ShaderScene extends IScene {
  console!: ShaderConsole;

  panX = 0.0;

  panY = 0.0;

  twist = 0.0;

  constructor() {
    super();
    this.console = new ShaderConsole('live_shader.glsl', 'milkdrop_lesson.glsl');
    this.console.forceReload();
  }

  applyController(c: Controller): void {
    const lx = map(c.lx, 0, app.width, -1, 1);
    const ly = map(c.ly, 0, app.height, -1, 1);
    const rx = map(c.rx, 0, app.width, -1, 1);
    if (abs(lx) > 0.1) this.panX -= lx * 0.02;
    if (abs(ly) > 0.1) this.panY += ly * 0.02;
    if (abs(rx) > 0.1) this.twist += rx * 0.05;
    if (c.aJustPressed) {
      this.panX = 0;
      this.panY = 0;
      this.twist = 0;
    }
    if (c.yJustPressed) this.console.forceReload();
  }

  drawScene(pg: PGraphics): void {
    pg.background(0);
    this.console.reloadIfChanged();

    const sh = this.console.activeShader();
    if (sh == null) {
      this.drawNoShader(pg);
      this.drawHud(pg, 0, 0, 0);
      return;
    }

    const bass = app.analyzer.bass;

    const mid = app.analyzer.mid;

    const high = app.analyzer.high;
    const d = 1;

    let ok = true;
    try {
      sh.set('u_resolution', pg.width * d, pg.height * d);
      sh.set('u_time', millis() / 1000.0);
      sh.set('audio_bass', bass);
      sh.set('audio_mid', mid);
      sh.set('audio_high', high);
      sh.set('controller_pan', this.panX, this.panY);
      sh.set('controller_twist', this.twist);
      pg.shader(sh);
      pg.noStroke();
      pg.fill(255);
      pg.rect(0, 0, pg.width, pg.height);
    } catch (t) {
      ok = false;
      this.console.markRuntimeError(t);
    } finally {
      pg.resetShader();
    }

    if (!ok) this.drawNoShader(pg);

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    this.drawHud(pg, bass, mid, high);
    this.drawErrorBanner(pg);
  }

  drawNoShader(pg: PGraphics): void {
    pg.fill(40, 0, 0);
    pg.noStroke();
    pg.rect(0, 0, pg.width, pg.height);
    pg.fill(255, 90, 90);
    pg.textAlign(CENTER, CENTER);
    pg.textSize(28 * app.uiScale());
    pg.text('shader compile failed - see banner', pg.width / 2.0, pg.height / 2.0);
  }

  drawErrorBanner(pg: PGraphics): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const scale = app.uiScale();
    const since = millis() - this.console.lastReloadMs;
    const justReloaded = this.console.reloadCount > 0 && since < 1500 && !this.console.hasError();

    // Top-right persistent status pill - always visible, never covered by song
    // name / ticker / setlist badge at bottom edge.
    pg.pushStyle();
    const ts = 14 * scale;
    pg.textSize(ts);
    const pillText = this.console.hasError() ? 'GLSL ERR  #' + this.console.reloadCount : 'GLSL OK  #' + this.console.reloadCount;
    const tw = pg.textWidth(pillText);
    const padX = 10 * scale;
    const padY = 6 * scale;
    const pillW = tw + padX * 2;
    const pillH = ts + padY * 2;
    const pillX = pg.width - pillW - 12 * scale;
    const pillY = 12 * scale;

    let bg: number;

    let border: number;

    let fg: number;
    if (this.console.hasError()) {
      bg = app.g.color(80, 0, 0, 230);
      border = app.g.color(255, 80, 80);
      fg = app.g.color(255, 220, 220);
    } else if (justReloaded) {
      const t = 1.0 - since / 1500.0;
      bg = app.g.color(0, lerp(60, 200, t), 0, 230);
      border = app.g.color(120, 255, 120);
      fg = app.g.color(255);
    } else {
      bg = app.g.color(0, 60, 0, 200);
      border = app.g.color(80, 200, 80, 180);
      fg = app.g.color(220, 255, 220);
    }
    pg.noStroke();
    pg.fill(bg);
    pg.rect(pillX, pillY, pillW, pillH, 6);
    pg.stroke(border);
    pg.strokeWeight(2);
    pg.noFill();
    pg.rect(pillX, pillY, pillW, pillH, 6);
    pg.noStroke();
    pg.fill(fg);
    pg.textAlign(LEFT, TOP);
    pg.text(pillText, pillX + padX, pillY + padY - 1);
    pg.popStyle();

    // Full error banner across the TOP - top edge is mostly clear (only scene
    // HUD top-left, which we offset around).
    if (!this.console.hasError()) return;

    pg.pushStyle();
    const msg = this.console.errorMessage();
    const lines = split(msg, '\n');
    const ets = 13 * scale;
    const lh = ets * 1.3;
    const h = lh * (lines.length + 1) + 16;
    const y = pillY + pillH + 8 * scale;
    pg.noStroke();
    pg.fill(80, 0, 0, 235);
    pg.rect(0, y, pg.width, h);
    pg.fill(255, 200, 200);
    pg.textAlign(LEFT, TOP);
    pg.textSize(ets);
    pg.text('GLSL ERROR - ' + this.console.filePath(), 12, y + 6);
    for (let i = 0; i < lines.length; i++) {
      pg.text(lines[i], 12, y + 6 + lh * (i + 1));
    }
    pg.popStyle();
  }

  getCodeLines(): string[] {
    return [
      '// LIVE SHADER CONSOLE',
      '// Edit: ' + (this.console != null ? this.console.filePath() : '(not initialized)'),
      '// Save → next frame recompiles. Fail → red banner, last-good keeps drawing.',
      '//',
      '// Uniforms available:',
      '//   uniform vec2  u_resolution;',
      '//   uniform float u_time;',
      '//   uniform float audio_bass, audio_mid, audio_high;',
      '//   uniform vec2  controller_pan;',
      '//   uniform float controller_twist;',
      '//',
      '// Y = force reload   A = recenter pan/twist',
    ];
  }

  drawHud(pg: PGraphics, low: number, mid: number, high: number): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    pg.pushStyle();
    const ts = 11 * app.uiScale();
    const lh = ts * 1.3;
    pg.fill(0, 125);
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.rect(8, 8, 420 * app.uiScale(), 8 + lh * 6);
    pg.fill(255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Scene: Live Shader Console', 12, 12);
    pg.text(
      'file: ' +
        (this.console != null ? this.console.userFileName : '?') +
        '  reloads: ' +
        (this.console != null ? this.console.reloadCount : 0),
      12,
      12 + lh,
    );
    pg.text('low / mid / high: ' + nf(low, 1, 2) + ' / ' + nf(mid, 1, 2) + ' / ' + nf(high, 1, 2), 12, 12 + lh * 2);
    pg.text('twist: ' + nf(this.twist, 1, 2) + '  pan: ' + nf(this.panX, 1, 2) + ' / ' + nf(this.panY, 1, 2), 12, 12 + lh * 3);
    pg.text('A center  Y force-reload  edit .glsl in any editor → autoreloads', 12, 12 + lh * 4);
    pg.text('` for code overlay', 12, 12 + lh * 5);
    pg.popStyle();
  }

  onEnter(): void {
    app.g.background(0);
  }
  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  handleKey(k: string): void {
    if (k === 'y' || k === 'Y') this.console.forceReload();
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
