import { EnergyBeatDetect } from '../audio/energy-beat-detect';
import { app } from '../core/app';
import { BeatClockDetect } from '../core/beat-clock-detect';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, millis, newTick } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { drawShortcutStrip } from '../core/shortcut-strip';
import { BLEND, CENTER, LEFT, PGraphics, TOP, int, lerp, nf } from '../processing/index';

// BeatDebugScene - what the beat detection hears, one lane per instrument.
//
// Time scrolls right to left, "now" at the right edge, like a DAW.
//   BEAT lane  white bars = beat clock beats, grey = Minim's old detector
//              (fed the same audio, for comparison). Faint beat lines run
//              down through every lane.
//   Instrument lanes  exactly what scenes read from analyzer.kick, .bassLine,
//              .vocals, .snare, .hats (InstrumentLanes.pde): line = .level,
//              dot = .hit. Bottom bar: analyzer.beatPhase.
// Reading it: kick dots sitting on the beat lines = the beat is right.
//
// Not in the show rotation: press / (or .devscene = BeatDebug).
export class BeatDebugScene extends IScene {
  readonly TIMELINE_SECONDS = 4;
  readonly TICKS_PER_SECOND = 60; // history gets one slot per 60 Hz logic tick (newTick())
  readonly HISTORY = int(this.TIMELINE_SECONDS * this.TICKS_PER_SECOND);

  readonly LAMP_FADE = 0.15;

  readonly BACKGROUND = app.g.color(0);
  readonly TEXT = app.g.color(225);
  readonly DIM = app.g.color(110);
  readonly BEAT_LINE = app.g.color(255, 40);
  readonly LANE_EDGE = app.g.color(35);

  laneColours: Int32Array = Int32Array.of(
    app.g.color(255, 90, 90),
    app.g.color(255, 170, 60),
    app.g.color(120, 220, 120),
    app.g.color(90, 190, 255),
    app.g.color(200, 140, 255),
  );
  readonly LANES = 5; // analyzer.instruments.length

  // History rings, one slot per tick; index `head` is the newest.
  loudness: Float32Array[] = Array.from({ length: this.LANES }, () => new Float32Array(this.HISTORY));
  hits: boolean[][] = Array.from({ length: this.LANES }, () => new Array<boolean>(this.HISTORY).fill(false));
  clockBeats: boolean[] = new Array<boolean>(this.HISTORY).fill(false);
  classicBeats: boolean[] = new Array<boolean>(this.HISTORY).fill(false);
  head = 0;

  lamp: Float32Array = new Float32Array(this.LANES);
  beatLamp = 0;

  classicDetector = new EnergyBeatDetect(millis);

  onEnter(): void {
    this.classicDetector = new EnergyBeatDetect(millis);
    for (let lane = 0; lane < this.LANES; lane++) {
      this.loudness[lane].fill(0);
      this.hits[lane].fill(false);
    }
    this.clockBeats.fill(false);
    this.classicBeats.fill(false);
  }
  onExit(): void {}
  rendersEveryFrame(): boolean {
    return true;
  }
  applyController(c: Controller): void {}
  handleKey(k: string): void {}

  activeClock(): BeatClockDetect {
    return app.audio != null && app.audio.beat instanceof BeatClockDetect ? (app.audio.beat as BeatClockDetect) : null;
  }

  drawScene(pg: PGraphics): void {
    // Analysis and history follow the 60 Hz logic tick, so the timeline
    // still covers TIMELINE_SECONDS and each hit lands in exactly one slot.
    if (newTick()) this.analyse();
    this.fadeLamps();
    const ts = app.uiScale();
    const W = pg.width;
    const H = pg.height;
    const pad = 24 * ts;
    const labelWidth = 220 * ts;
    const headerHeight = 100 * ts;
    const graphLeft = pad + labelWidth;
    const graphRight = W - pad;
    const lanesTop = pad + headerHeight;
    const lanesBottom = H - pad;
    const laneHeight = (lanesBottom - lanesTop) / (this.LANES + 1);

    pg.background(this.BACKGROUND);
    pg.blendMode(BLEND);
    this.drawHeader(pg, pad, ts);
    this.drawBeatLines(pg, graphLeft, graphRight, lanesTop, lanesBottom, ts);
    this.drawBeatLane(pg, pad, graphLeft, graphRight, lanesTop, laneHeight, ts);
    for (let lane = 0; lane < this.LANES; lane++) {
      this.drawLane(pg, lane, pad, graphLeft, graphRight, lanesTop + (lane + 1) * laneHeight, laneHeight, ts);
    }
    pg.stroke(this.TEXT);
    pg.strokeWeight(1.5 * ts);
    pg.line(graphRight, lanesTop, graphRight, lanesBottom);
    if (app.audio.idlePulseActive) this.drawIdlePulseBanner(pg, W, H, ts);
  }

  // With no music the visualizer feeds itself a steady fake beat (the idle
  // pulse) so the visuals keep moving. Say so plainly, or the lanes look like
  // a perfect drummer is playing.
  drawIdlePulseBanner(pg: PGraphics, W: number, H: number, ts: number): void {
    const bannerWidth = 760 * ts;
    const bannerHeight = 96 * ts;
    const x = (W - bannerWidth) / 2;
    const y = (H - bannerHeight) / 2;
    pg.noStroke();
    pg.fill(0, 220);
    pg.rect(x, y, bannerWidth, bannerHeight, 10 * ts);
    pg.stroke(255, 200, 60);
    pg.strokeWeight(2 * ts);
    pg.noFill();
    pg.rect(x, y, bannerWidth, bannerHeight, 10 * ts);
    pg.noStroke();
    pg.textAlign(CENTER, CENTER);
    pg.fill(255, 200, 60);
    pg.textSize(24 * ts);
    pg.text('NO MUSIC - showing the idle pulse', W / 2, y + bannerHeight * 0.33);
    pg.fill(this.TEXT);
    pg.textSize(14 * ts);
    pg.text('The live input is silent. These beats are a steady fake pulse that keeps the visuals moving.', W / 2, y + bannerHeight * 0.7);
  }

  // ── Analysis (one step per logic tick) ──

  analyse(): void {
    this.head = (this.head + 1) % this.HISTORY;
    const clockDetect = this.activeClock();
    this.classicDetector.detect(app.audio.mix().toArray(), app.audio.sampleRate());
    this.clockBeats[this.head] = clockDetect != null ? clockDetect.isOnset() : app.audio.beat.isOnset();
    this.classicBeats[this.head] = this.classicDetector.isOnset();
    if (this.clockBeats[this.head]) this.beatLamp = 1;

    for (let lane = 0; lane < this.LANES; lane++) {
      const instrument = app.analyzer.instruments[lane];
      this.loudness[lane][this.head] = instrument.level;
      this.hits[lane][this.head] = instrument.hit;
      if (instrument.hit) this.lamp[lane] = 1;
    }
  }

  // Lamps dim every drawn frame, at the same speed per second at any frame rate.
  fadeLamps(): void {
    this.beatLamp = lerp(this.beatLamp, 0, ease(this.LAMP_FADE));
    for (let lane = 0; lane < this.LANES; lane++) this.lamp[lane] = lerp(this.lamp[lane], 0, ease(this.LAMP_FADE));
  }

  // ── Drawing ──

  tickX(age: number, graphLeft: number, graphRight: number): number {
    return graphRight - ((graphRight - graphLeft) * age) / (this.HISTORY - 1);
  }

  drawHeader(pg: PGraphics, pad: number, ts: number): void {
    const clockDetect = this.activeClock();
    let tempo: string;
    if (clockDetect == null) tempo = 'beat clock off (MV_BEAT=classic)';
    else if (clockDetect.hasTempo()) tempo = nf(clockDetect.beatsPerMinute(), 0, 1) + ' BPM';
    else tempo = 'finding the tempo...';
    pg.noStroke();
    pg.fill(this.TEXT);
    pg.textAlign(LEFT, TOP);
    pg.textSize(22 * ts);
    pg.text('Beat debug   ' + tempo, pad, pad);
    pg.fill(this.DIM);
    pg.textSize(13 * ts);
    pg.text(
      'last ' +
        int(this.TIMELINE_SECONDS) +
        ' s, now at the right.  Line = loudness, dot = hit.  Faint lines = beats.  Kick dots on the beat lines = beat is right.',
      pad,
      pad + 32 * ts,
    );
    drawShortcutStrip(pg, 'KEYS', this.SHORTCUTS, pad, pad + 56 * ts, pg.width * 0.75 - pad, ts);
  }

  drawBeatLines(pg: PGraphics, graphLeft: number, graphRight: number, top: number, bottom: number, ts: number): void {
    pg.stroke(this.BEAT_LINE);
    pg.strokeWeight(1 * ts);
    for (let age = 0; age < this.HISTORY; age++) {
      if (!this.clockBeats[(this.head - age + this.HISTORY) % this.HISTORY]) continue;
      const x = this.tickX(age, graphLeft, graphRight);
      pg.line(x, top, x, bottom);
    }
  }

  drawLaneFrame(
    pg: PGraphics,
    pad: number,
    graphRight: number,
    top: number,
    h: number,
    name: string,
    detail: string,
    c: number,
    glow: number,
    ts: number,
  ): void {
    pg.stroke(this.LANE_EDGE);
    pg.strokeWeight(1 * ts);
    pg.line(pad, top + h, graphRight, top + h);
    const lampSize = 16 * ts;
    pg.noStroke();
    pg.fill(app.g.red(c) * 0.25, app.g.green(c) * 0.25, app.g.blue(c) * 0.25);
    pg.ellipse(pad + lampSize * 0.5, top + h * 0.5, lampSize, lampSize);
    pg.fill(app.g.red(c), app.g.green(c), app.g.blue(c), 255 * glow);
    pg.ellipse(pad + lampSize * 0.5, top + h * 0.5, lampSize, lampSize);
    pg.fill(c);
    pg.textAlign(LEFT, CENTER);
    pg.textSize(17 * ts);
    pg.text(name, pad + lampSize + 10 * ts, top + h * 0.5 - 9 * ts);
    pg.fill(this.DIM);
    pg.textSize(12 * ts);
    pg.text(detail, pad + lampSize + 10 * ts, top + h * 0.5 + 11 * ts);
  }

  drawBeatLane(pg: PGraphics, pad: number, graphLeft: number, graphRight: number, top: number, h: number, ts: number): void {
    this.drawLaneFrame(pg, pad, graphRight, top, h, 'BEAT', 'white = beat clock, grey = old', app.g.color(255), this.beatLamp, ts);
    pg.strokeWeight(3 * ts);
    for (let age = 0; age < this.HISTORY; age++) {
      const slot = (this.head - age + this.HISTORY) % this.HISTORY;
      const x = this.tickX(age, graphLeft, graphRight);
      if (this.clockBeats[slot]) {
        pg.stroke(255);
        pg.line(x, top + h * 0.12, x, top + h * 0.6);
      }
      if (this.classicBeats[slot]) {
        pg.stroke(this.DIM);
        pg.line(x, top + h * 0.66, x, top + h * 0.88);
      }
    }
    // analyzer.beatPhase: fills toward the next beat, empties on it.
    const barWidth = 120 * ts;
    const barHeight = 6 * ts;
    const barX = pad;
    const barY = top + h * 0.82;
    pg.noStroke();
    pg.fill(this.LANE_EDGE);
    pg.rect(barX, barY, barWidth, barHeight);
    pg.fill(255);
    pg.rect(barX, barY, barWidth * app.analyzer.beatPhase, barHeight);
  }

  drawLane(pg: PGraphics, lane: number, pad: number, graphLeft: number, graphRight: number, top: number, h: number, ts: number): void {
    const c = this.laneColours[lane];
    const instrument = app.analyzer.instruments[lane];
    this.drawLaneFrame(pg, pad, graphRight, top, h, instrument.name, instrument.rangeLabel(), c, this.lamp[lane], ts);

    const base = top + h * 0.9;

    const tallest = h * 0.75;
    pg.noFill();
    pg.stroke(app.g.red(c), app.g.green(c), app.g.blue(c), 170);
    pg.strokeWeight(1.5 * ts);
    pg.beginShape();
    for (let age = 0; age < this.HISTORY; age++) {
      const slot = (this.head - age + this.HISTORY) % this.HISTORY;
      pg.vertex(this.tickX(age, graphLeft, graphRight), base - this.loudness[lane][slot] * tallest);
    }
    pg.endShape();

    pg.noStroke();
    pg.fill(c);
    const dot = 9 * ts;
    for (let age = 0; age < this.HISTORY; age++) {
      const slot = (this.head - age + this.HISTORY) % this.HISTORY;
      if (!this.hits[lane][slot]) continue;
      pg.ellipse(this.tickX(age, graphLeft, graphRight), base - this.loudness[lane][slot] * tallest, dot, dot);
    }
  }

  getCodeLines(): string[] {
    return [
      '=== BEAT DEBUG ===',
      '',
      'Lanes = analyzer.kick / .bassLine /',
      '  .vocals / .snare / .hats',
      '  .level 0..1, .hit, .sinceHit',
      '  (frequency ranges, InstrumentLanes.pde)',
      'Bar under BEAT = analyzer.beatPhase',
      'BEAT lane: BeatClock (white) vs',
      '  Minim BeatDetect (grey)',
      'MV_BEAT=classic = old detector everywhere',
    ];
  }

  readonly SHORTCUTS: string[][] = [
    ['~', 'instrument lab (test sounds)'],
    ["'", 'audio source'],
    ['\\', 'tap tempo'],
    ['|', 'clear tap'],
    ['< >', 'other scenes'],
    ['LB RB', 'other scenes (pad)'],
    ['`', 'how it works'],
    ['?', 'all keys'],
  ];

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
