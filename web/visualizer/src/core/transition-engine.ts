import { app } from './app';
import { LONGEST_FRAME_SECONDS, NANOS_PER_SECOND, frameNanos } from './frame-clock';
import { BLEND, P2D, PGraphics, PShader, REPLACE, constrain, loadShader, min, println } from '../processing/index';

// One frozen GPU snapshot and one live scene. Composite before safety,
// recording and overlays so the HUD stays legible throughout the switch.
const CROSSFADE_SECONDS = 0.75;

export class TransitionEngine {
  /** The outgoing scene, frozen. */
  outgoing: PGraphics = null;
  isRunning = false;
  private seconds = 0;
  private lastNanos = -1;
  readonly names: string[] = ['Fade', 'Ripple', 'Collapse', 'Mirrors', 'Colour', 'Portal', 'Shatter', 'Cut'];
  selected = 0;
  active = 0;
  previous = -1;
  duration = 0;
  outputBuffer!: PGraphics;
  effect!: PShader;
  failed = false;

  cycle(): void {
    this.selected = (this.selected + 1) % this.names.length;
    println('[transition] ' + this.names[this.selected] + ' (Shift+F2 returns to previous scene)');
  }

  gentle(): boolean {
    return app.config.HEADACHE_FREE_MODE || app.flashGuardOn;
  }

  start(): boolean {
    this.previous = app.config.STATE;
    this.active = this.gentle() ? 0 : this.selected;
    this.duration = CROSSFADE_SECONDS;
    if (this.active === 7) return false;
    if (this.active > 0 && app.analyzer != null && app.analyzer.hasTempo && app.analyzer.bpm > 0)
      this.duration = constrain(120.0 / app.analyzer.bpm, 0.45, 2.0);
    return true;
  }

  compose(incoming: PGraphics, tick: boolean): PGraphics {
    if (!this.isRunning) return incoming;
    const now = frameNanos();
    if (this.lastNanos >= 0) this.seconds += min((now - this.lastNanos) / NANOS_PER_SECOND, LONGEST_FRAME_SECONDS);
    this.lastNanos = now;
    const t = this.seconds / this.duration;
    if (t >= 1 || (this.active === 0 && tick && !this.gentle() && app.audio.beat.isOnset() && t > 0.5)) {
      this.isRunning = false;
      return incoming;
    }
    if (this.gentle()) this.active = 0;
    if (this.outputBuffer == null || this.outputBuffer.width !== app.width || this.outputBuffer.height !== app.height) {
      this.outputBuffer = app.createGraphics(app.width, app.height, P2D);
      this.outputBuffer.noSmooth();
    }
    const pg = this.outputBuffer;
    pg.beginDraw();
    try {
      pg.blendMode(REPLACE);
      if (this.active > 0 && !this.failed) {
        try {
          if (this.effect == null) this.effect = loadShader('transition.glsl');
          this.effect.set('outgoing', this.outgoing);
          this.effect.set('mode', this.active);
          this.effect.set('progress', t);
          this.effect.set('aspect', app.width / app.height);
          pg.shader(this.effect);
          pg.image(incoming, 0, 0, app.width, app.height);
          pg.resetShader();
          return pg;
        } catch (err) {
          this.failed = true;
          pg.resetShader();
          console.error('Transition failed, fading instead:', err);
        }
      }
      pg.image(incoming, 0, 0, app.width, app.height);
      pg.blendMode(BLEND);
      pg.tint(255, 255 * (1 - t));
      pg.image(this.outgoing, 0, 0, app.width, app.height);
      pg.noTint();
      return pg;
    } finally {
      pg.endDraw();
    }
  }
}
