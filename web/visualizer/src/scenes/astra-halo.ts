import { AudioBuffer } from '../core/audio';
import { app } from '../core/app';
import { ease } from '../core/frame-clock';
import { ADD, BLEND, HSB, PGraphics, PI, QUADS, TWO_PI, constrain, int, lerp, max, sin } from '../processing/index';

// The stereo waveform remains at full resolution over the adaptive stage.
export class AstraHalo {
  readonly samples = 192;
  readonly trace: Float32Array[] = Array.from({ length: 2 }, () => new Float32Array(this.samples + 1));

  draw(pg: PGraphics, cx: number, cy: number, radius: number, phase: number, hue: number, wings: number): void {
    if (wings <= 0.001 || app.audio == null) return;
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(cx, cy);
    pg.colorMode(HSB, TWO_PI, 1, 1, 1);
    pg.noStroke();
    pg.blendMode(ADD);
    let warm = (hue + 0.39) % TWO_PI;
    if (warm < 0) warm += TWO_PI;
    const ice = (warm + 3.02) % TWO_PI;
    pg.beginShape(QUADS);
    this.wing(pg, 0, app.audio.left(), radius, max(1.8 * radius, cx), phase, ice, warm, wings);
    this.wing(pg, 1, app.audio.right(), radius, max(1.8 * radius, pg.width - cx), phase, ice, warm, wings);
    pg.endShape();
    pg.blendMode(BLEND);
    pg.popMatrix();
    pg.popStyle();
  }

  // One channel on each side. Sample once, draw a translucent tail and
  // hot core from the same trace so live buffer updates never split them.
  wing(
    pg: PGraphics,
    side: number,
    source: AudioBuffer,
    radius: number,
    reach: number,
    phase: number,
    ice: number,
    warm: number,
    opacity: number,
  ): void {
    if (source == null || source.size() === 0) return;
    const gain = app.audio.isDeviceInput() ? app.audio.deviceInputGain : 1;
    const dir = side === 0 ? -1 : 1;
    let prevX = 0;
    let prevY = 0;
    let prevAlpha = 0;
    const channel = this.trace[side];
    for (let i = 0; i <= this.samples; i++) {
      const u = i / this.samples;
      const raw = constrain(source.get(int(u * (source.size() - 1))) * gain, -1, 1);
      channel[i] = lerp(channel[i], raw, ease(0.39)); // .39 per 60 Hz frame, at any frame rate
      const x = dir * lerp(radius * 0.87, reach, u);
      const envelope = sin(PI * u);
      const alpha = envelope * opacity;
      const y = radius * envelope * (0.065 * sin(9 * u - 1.8 * phase) + 0.57 * channel[i]);
      if (i > 0) {
        for (let pass = 0; pass < 3; pass++) {
          const widthPx = max(0.7, radius * (pass === 0 ? 0.029 : pass === 1 ? 0.009 : 0.0025));
          const power = pass === 0 ? 0.08 : pass === 1 ? 0.31 : 0.87;
          const tint = pass === 0 ? warm : ice;
          pg.fill(tint, pass === 2 ? 0.15 : 0.77, 1, power * prevAlpha);
          pg.vertex(prevX, prevY - widthPx);
          pg.vertex(prevX, prevY + widthPx);
          pg.fill(tint, pass === 2 ? 0.15 : 0.77, 1, power * alpha);
          pg.vertex(x, y + widthPx);
          pg.vertex(x, y - widthPx);
        }
      }
      prevX = x;
      prevY = y;
      prevAlpha = alpha;
    }
  }
}
