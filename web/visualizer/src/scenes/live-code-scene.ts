import { millis } from '../core/frame-clock';
import { app } from '../core/app';
import { CodeConsole } from '../core/code-console';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { IScene } from '../core/i-scene';
import { handleParamKey, routeParamsToSticks } from '../core/param-router';
import { SceneParam } from '../core/scene-param';
import { CORNER, LEFT, PGraphics, TOP, lerp, min, nf, split } from '../processing/index';

/**
 * LiveCodeScene - live Java playground (Janino-backed).
 *
 * Edits to `live_code.java` in the user data dir hot-reload on save. Compile
 * failures display a red banner with the error; the previous good snippet
 * keeps drawing so the screen never blacks out mid-set.
 *
 * Snippet contract:
 *   public class LiveCode {
 *     public void draw(PGraphics pg, float t, float bass, float mid, float high) { ... }
 *   }
 *
 * Controls:
 *   Y  force reload
 *   `  toggle code overlay
 *
 * The snippet contract is fixed (fixed signature = every existing snippet
 * keeps working), so the only knobs that make sense here are ones the
 * console applies BEFORE handing off to the snippet: how hard the audio
 * bands hit, and how fast its `t` clock runs. Both are exposed as normal
 * SceneParam knobs (controller/keyboard/web), so a performer can punch up
 * reactivity or slow/speed the animation without touching the code live.
 */
export class LiveCodeScene extends IScene {
  console!: CodeConsole;

  pBoost = new SceneParam('boost', 'Audio Boost', 0.3, 3.0, 1);
  pSpeed = new SceneParam('speed', 'Time Speed', 0.1, 3.0, 1);
  params: SceneParam[] = [this.pBoost, this.pSpeed];

  internalT = 0;
  lastMillis = -1;

  constructor() {
    super();
    this.console = new CodeConsole('live_code.js');
    this.console.forceReload();
  }

  applyController(c: Controller): void {
    routeParamsToSticks(c, this.params);
    if (c.yJustPressed) this.console.forceReload();
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  drawScene(pg: PGraphics): void {
    this.console.reloadIfChanged();

    const now = millis();
    if (this.lastMillis < 0) this.lastMillis = now;
    this.internalT += ((now - this.lastMillis) / 1000.0) * this.pSpeed.value;
    this.lastMillis = now;

    if (!this.console.hasInstance()) {
      pg.background(20, 0, 0);
      this.drawHud(pg, 0, 0, 0);
      this.drawErrorBanner(pg);
      return;
    }

    const bass = app.analyzer.bass * this.pBoost.value;

    const mid = app.analyzer.mid * this.pBoost.value;

    const high = app.analyzer.high * this.pBoost.value;

    let ok = true;
    try {
      this.console.invokeDraw(pg, this.internalT, bass, mid, high);
    } catch (th) {
      ok = false;
      this.console.markRuntimeError(th);
    }

    if (!ok) {
      pg.fill(40, 0, 0, 200);
      pg.noStroke();
      pg.rect(0, 0, pg.width, pg.height);
    }

    app.drawSongNameOnScreen(pg, app.config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    this.drawHud(pg, bass, mid, high);
    this.drawErrorBanner(pg);
  }

  drawErrorBanner(pg: PGraphics): void {
    if (!app.showsHud) return; // screenshots: scene picture only (hudAllowed, SpeedTestMode.pde)
    const scale = app.uiScale();
    const since = millis() - this.console.lastReloadMs;
    const justReloaded = this.console.reloadCount > 0 && since < 1500 && !this.console.hasError();

    pg.pushStyle();
    const ts = 14 * scale;
    pg.textSize(ts);
    const pillText = this.console.hasError()
      ? 'CODE ERR  #' + this.console.reloadCount
      : 'CODE OK  ' + this.console.className() + '  #' + this.console.reloadCount;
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
      const tt = 1.0 - since / 1500.0;
      bg = app.g.color(0, lerp(60, 200, tt), 0, 230);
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

    if (!this.console.hasError()) return;

    pg.pushStyle();
    const msg = this.console.errorMessage();
    const lines = split(msg, '\n');
    const maxLines = min(lines.length, 12);
    const ets = 13 * scale;
    const lh = ets * 1.3;
    const h = lh * (maxLines + 1) + 16;
    const y = pillY + pillH + 8 * scale;
    pg.noStroke();
    pg.fill(80, 0, 0, 235);
    pg.rect(0, y, pg.width, h);
    pg.fill(255, 200, 200);
    pg.textAlign(LEFT, TOP);
    pg.textSize(ets);
    pg.text('CODE ERROR - ' + this.console.filePath(), 12, y + 6);
    for (let i = 0; i < maxLines; i++) {
      pg.text(lines[i], 12, y + 6 + lh * (i + 1));
    }
    pg.popStyle();
  }

  getCodeLines(): string[] {
    return [
      '// LIVE CODE CONSOLE  (Janino · Java 11 syntax)',
      '// Edit: ' + (this.console != null ? this.console.filePath() : '?'),
      '// Save → next frame recompiles. Fail → red banner, last-good keeps drawing.',
      '//',
      '// Required:',
      '//   public class LiveCode {',
      '//     public void draw(PGraphics pg, float t, float bass, float mid, float high) { ... }',
      '//   }',
      '//',
      '// Watchdog stalls (>2s) blacklist the scene. Y = force reload.',
      '//',
      '// LStick: audio boost (↔) / time speed (↕) - applied before the snippet',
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
    pg.rect(8, 8, 480 * app.uiScale(), 8 + lh * 7);
    pg.fill(255);
    pg.textSize(ts);
    pg.textAlign(LEFT, TOP);
    pg.text('Scene: Live Code Console (Janino)', 12, 12);
    pg.text(
      'class: ' +
        (this.console != null ? this.console.className() : '?') +
        '  reloads: ' +
        (this.console != null ? this.console.reloadCount : 0),
      12,
      12 + lh,
    );
    pg.text('low / mid / high: ' + nf(low, 1, 2) + ' / ' + nf(mid, 1, 2) + ' / ' + nf(high, 1, 2), 12, 12 + lh * 2);
    pg.text('Y force-reload  edit .java in any editor → autoreloads', 12, 12 + lh * 3);
    pg.text('` for code overlay', 12, 12 + lh * 4);
    pg.text(
      'boost: ' + nf(this.pBoost.value, 1, 2) + '  speed: ' + nf(this.pSpeed.value, 1, 2) + '  (LStick, or < > - + on keyboard)',
      12,
      12 + lh * 5,
    );
    pg.popStyle();
  }

  onEnter(): void {
    app.g.background(0);
    this.lastMillis = -1;
  } // rebaseline so re-entry doesn't jump `t`
  onExit(): void {}

  handleKey(k: string): void {
    if (k === 'y' || k === 'Y') {
      this.console.forceReload();
      return;
    }
    handleParamKey(k);
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('LStick ↔', 'Audio boost (bass/mid/high before the snippet sees them)'),
      new ControllerLayout('LStick ↕', "Time speed (snippet's `t` clock)"),
      new ControllerLayout('Y', 'Force reload'),
    ];
  }
}
