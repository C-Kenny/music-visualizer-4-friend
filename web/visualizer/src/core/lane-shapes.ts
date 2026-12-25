import { app } from './app';
import { InstrumentLane } from './instrument-lanes';
import { CLOSE, HALF_PI, PGraphics, PI, TWO_PI, abs, cos, exp, floor, max, sin } from '../processing/index';

// LaneShapes - small versions of the visualizer's familiar shapes, one per
// instrument lane, for any scene to reuse.
//
//   kick    dot-mandala ring that swells, plus a shockwave ring on each hit
//   bass    rose curve (8 petals) that grows with the bass
//   vocals  Lissajous figure that opens up as the voice gets louder
//   snare   five-point star whose spikes shoot out on each hit
//   hats    ring of sparkle dots that twinkle with the hats
//
// Stateless: every shape is drawn only from the lane's .level (0..1) and
// .sinceHit (seconds), plus a steadily growing `seconds` for slow motion.
// Draws centred on (cx, cy), fitting in a square of side `size`.
export const SHAPE_SHOCKWAVE_SECONDS = 0.45;
export const SHAPE_SPIKE_DECAY_SECONDS = 0.12;
export const SHAPE_SPARKLE_DECAY_SECONDS = 0.08;
export const SHAPE_MANDALA_DOTS = 12;
export const SHAPE_SPARKLE_DOTS = 24;
export const SHAPE_CURVE_POINTS = 240;

export function drawLaneShape(pg: PGraphics, lane: InstrumentLane, cx: number, cy: number, size: number, c: number, seconds: number): void {
  if (lane === app.analyzer.kick) kickMandala(pg, lane, cx, cy, size, c, seconds);
  else if (lane === app.analyzer.bassLine) bassRose(pg, lane, cx, cy, size, c, seconds);
  else if (lane === app.analyzer.vocals) vocalLissajous(pg, lane, cx, cy, size, c, seconds);
  else if (lane === app.analyzer.snare) snareStar(pg, lane, cx, cy, size, c, seconds);
  else hatSparkles(pg, lane, cx, cy, size, c, seconds);
}

export function hitFreshness(lane: InstrumentLane, decaySeconds: number): number {
  return exp(-lane.sinceHit / decaySeconds);
}

export function kickMandala(pg: PGraphics, lane: InstrumentLane, cx: number, cy: number, size: number, c: number, seconds: number): void {
  const radius = size * 0.22 * (1 + 0.5 * lane.level);
  const dot = size * 0.035 * (1 + lane.level);
  pg.noStroke();
  pg.fill(c);
  for (let i = 0; i < SHAPE_MANDALA_DOTS; i++) {
    const angle = (TWO_PI * i) / SHAPE_MANDALA_DOTS + seconds * 0.2;
    pg.ellipse(cx + cos(angle) * radius, cy + sin(angle) * radius, dot, dot);
  }
  pg.fill(app.g.red(c), app.g.green(c), app.g.blue(c), 120 + 135 * lane.level);
  pg.ellipse(cx, cy, radius * 0.6, radius * 0.6);
  if (lane.sinceHit < SHAPE_SHOCKWAVE_SECONDS) {
    const progress = lane.sinceHit / SHAPE_SHOCKWAVE_SECONDS;
    const ring = radius * 2 + progress * size * 0.5;
    pg.noFill();
    pg.stroke(app.g.red(c), app.g.green(c), app.g.blue(c), 255 * (1 - progress));
    pg.strokeWeight(size * 0.012);
    pg.ellipse(cx, cy, ring, ring);
  }
}

export function bassRose(pg: PGraphics, lane: InstrumentLane, cx: number, cy: number, size: number, c: number, seconds: number): void {
  const PETAL_FACTOR = 4; // r = cos(4 angle): 8 petals
  const radius = size * 0.42 * (0.35 + 0.65 * lane.level);
  pg.noFill();
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.beginShape();
  for (let i = 0; i <= SHAPE_CURVE_POINTS; i++) {
    const angle = (TWO_PI * i) / SHAPE_CURVE_POINTS;
    const r = radius * cos(PETAL_FACTOR * angle);
    const turned = angle + seconds * 0.15;
    pg.vertex(cx + cos(turned) * r, cy + sin(turned) * r);
  }
  pg.endShape();
}

export function vocalLissajous(
  pg: PGraphics,
  lane: InstrumentLane,
  cx: number,
  cy: number,
  size: number,
  c: number,
  seconds: number,
): void {
  const X_WAVES = 3;
  const Y_WAVES = 2;
  const reach = size * 0.42 * (0.15 + 0.85 * lane.level);
  const drift = seconds * 0.6;
  pg.noFill();
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.beginShape();
  for (let i = 0; i <= SHAPE_CURVE_POINTS; i++) {
    const t = (TWO_PI * i) / SHAPE_CURVE_POINTS;
    pg.vertex(cx + reach * sin(X_WAVES * t + drift), cy + reach * sin(Y_WAVES * t));
  }
  pg.endShape();
}

export function snareStar(pg: PGraphics, lane: InstrumentLane, cx: number, cy: number, size: number, c: number, seconds: number): void {
  const POINTS = 5;
  const spike = hitFreshness(lane, SHAPE_SPIKE_DECAY_SECONDS);
  const inner = size * 0.12 * (1 + 0.3 * lane.level);
  const outer = inner + size * (0.08 + 0.3 * spike);
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.fill(app.g.red(c), app.g.green(c), app.g.blue(c), 60 + 160 * spike);
  pg.beginShape();
  for (let i = 0; i < POINTS * 2; i++) {
    const angle = (PI * i) / POINTS - HALF_PI + seconds * 0.1;
    const r = i % 2 === 0 ? outer : inner;
    pg.vertex(cx + cos(angle) * r, cy + sin(angle) * r);
  }
  pg.endShape(CLOSE);
}

export function hatSparkles(pg: PGraphics, lane: InstrumentLane, cx: number, cy: number, size: number, c: number, seconds: number): void {
  const flash = hitFreshness(lane, SHAPE_SPARKLE_DECAY_SECONDS);
  const twinkleStep = floor(seconds * 20); // a new twinkle pattern 20 times a second
  const radius = size * 0.38;
  pg.noStroke();
  for (let i = 0; i < SHAPE_SPARKLE_DOTS; i++) {
    const angle = (TWO_PI * i) / SHAPE_SPARKLE_DOTS;
    const ringRadius = radius * (0.55 + (0.45 * ((i * 7) % 5)) / 4.0);
    // A cheap repeatable "random" number per dot and step, 0..1.
    const chance = abs(sin(i * 12.9898 + twinkleStep * 78.233) * 43758.5453) % 1;
    const brightness = max(flash, chance < lane.level ? 1 : 0.12);
    const dot = size * 0.03 * (0.6 + brightness);
    pg.fill(app.g.red(c), app.g.green(c), app.g.blue(c), 255 * brightness);
    pg.ellipse(cx + cos(angle) * ringRadius, cy + sin(angle) * ringRadius, dot, dot);
  }
}
