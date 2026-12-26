import { app } from '../core/app';
import { ease, newTick } from '../core/frame-clock';
import { IBackground } from '../core/i-background';
import { TriggerEngine } from '../core/trigger-engine';
import { PGraphics, int, lerp } from '../processing/index';
import { Tunnel } from './tunnel';

/**
 * TunnelBackground - IBackground wrapper around Tunnel.
 *
 * Audio reactivity:
 *   Sustained bass (above 0.55 for ~1s) → zoomSustain ramps up and accelerates
 *   tunnel zoom. Every beat onset fires a short twist spike. If a beat hits
 *   while sustain is already loaded, a larger "drop twist" fires - the tunnel
 *   wrings sharply, then eases back. This matches how live drops feel.
 *
 * Tunnel.pde renders at 1/3 resolution internally (RENDER_SCALE=3) and
 * upscales itself - no additional buffer needed here.
 */
export class TunnelBackground extends IBackground {
  tunnel!: Tunnel;
  zoomSustain = new TriggerEngine(0.55, 0.04, 0.025);
  twistValue = 0; // small per-beat twist spike (fast decay)
  dropTwist = 0; // large twist fired on beat-after-buildup (slow decay)
  zoomSpeed = 0; // per-beat zoom kick

  constructor() {
    super();
    this.tunnel = new Tunnel();
  }

  drawBackground(pg: PGraphics): void {
    // TriggerEngine eases per call at a 60 fps rate: feed it once per logic tick.
    if (newTick()) this.zoomSustain.update(app.analyzer.bass);
    const sustain = this.zoomSustain.getValue();

    if (app.audio.beat.isOnset() && newTick()) {
      this.zoomSpeed = 3;
      this.twistValue = 1.0;
      if (sustain > 0.5) this.dropTwist = 1.0; // drop: buildup + beat
    }
    this.zoomSpeed = lerp(this.zoomSpeed, 0, ease(0.06));
    this.twistValue = lerp(this.twistValue, 0, ease(0.1));
    this.dropTwist = lerp(this.dropTwist, 0, ease(0.035));

    const zoom = int(this.zoomSpeed + app.analyzer.bass * 0.15 + sustain * 10);
    const twist = int(this.twistValue * 18 + this.dropTwist * 60);

    this.tunnel.drawWithPgTunnelZoomIncrementTwistOffsetXOffsetSquareSize(pg, zoom, twist, 0, pg.width);
  }

  label(): string {
    return 'Tunnel';
  }
}
