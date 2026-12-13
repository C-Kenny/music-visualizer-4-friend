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
final float SHAPE_SHOCKWAVE_SECONDS = 0.45;
final float SHAPE_SPIKE_DECAY_SECONDS = 0.12;
final float SHAPE_SPARKLE_DECAY_SECONDS = 0.08;
final int SHAPE_MANDALA_DOTS = 12;
final int SHAPE_SPARKLE_DOTS = 24;
final int SHAPE_CURVE_POINTS = 240;

void drawLaneShape(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  if (lane == analyzer.kick) kickMandala(pg, lane, cx, cy, size, c, seconds);
  else if (lane == analyzer.bassLine) bassRose(pg, lane, cx, cy, size, c, seconds);
  else if (lane == analyzer.vocals) vocalLissajous(pg, lane, cx, cy, size, c, seconds);
  else if (lane == analyzer.snare) snareStar(pg, lane, cx, cy, size, c, seconds);
  else hatSparkles(pg, lane, cx, cy, size, c, seconds);
}

float hitFreshness(InstrumentLane lane, float decaySeconds) {
  return exp(-lane.sinceHit / decaySeconds);
}

void kickMandala(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  float radius = size * 0.22 * (1 + 0.5 * lane.level);
  float dot = size * 0.035 * (1 + lane.level);
  pg.noStroke();
  pg.fill(c);
  for (int i = 0; i < SHAPE_MANDALA_DOTS; i++) {
    float angle = TWO_PI * i / SHAPE_MANDALA_DOTS + seconds * 0.2;
    pg.ellipse(cx + cos(angle) * radius, cy + sin(angle) * radius, dot, dot);
  }
  pg.fill(red(c), green(c), blue(c), 120 + 135 * lane.level);
  pg.ellipse(cx, cy, radius * 0.6, radius * 0.6);
  if (lane.sinceHit < SHAPE_SHOCKWAVE_SECONDS) {
    float progress = lane.sinceHit / SHAPE_SHOCKWAVE_SECONDS;
    float ring = radius * 2 + progress * size * 0.5;
    pg.noFill();
    pg.stroke(red(c), green(c), blue(c), 255 * (1 - progress));
    pg.strokeWeight(size * 0.012);
    pg.ellipse(cx, cy, ring, ring);
  }
}

void bassRose(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  final int PETAL_FACTOR = 4;   // r = cos(4 angle): 8 petals
  float radius = size * 0.42 * (0.35 + 0.65 * lane.level);
  pg.noFill();
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.beginShape();
  for (int i = 0; i <= SHAPE_CURVE_POINTS; i++) {
    float angle = TWO_PI * i / SHAPE_CURVE_POINTS;
    float r = radius * cos(PETAL_FACTOR * angle);
    float turned = angle + seconds * 0.15;
    pg.vertex(cx + cos(turned) * r, cy + sin(turned) * r);
  }
  pg.endShape();
}

void vocalLissajous(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  final int X_WAVES = 3, Y_WAVES = 2;
  float reach = size * 0.42 * (0.15 + 0.85 * lane.level);
  float drift = seconds * 0.6;
  pg.noFill();
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.beginShape();
  for (int i = 0; i <= SHAPE_CURVE_POINTS; i++) {
    float t = TWO_PI * i / SHAPE_CURVE_POINTS;
    pg.vertex(cx + reach * sin(X_WAVES * t + drift), cy + reach * sin(Y_WAVES * t));
  }
  pg.endShape();
}

void snareStar(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  final int POINTS = 5;
  float spike = hitFreshness(lane, SHAPE_SPIKE_DECAY_SECONDS);
  float inner = size * 0.12 * (1 + 0.3 * lane.level);
  float outer = inner + size * (0.08 + 0.3 * spike);
  pg.stroke(c);
  pg.strokeWeight(size * 0.01);
  pg.fill(red(c), green(c), blue(c), 60 + 160 * spike);
  pg.beginShape();
  for (int i = 0; i < POINTS * 2; i++) {
    float angle = PI * i / POINTS - HALF_PI + seconds * 0.1;
    float r = (i % 2 == 0) ? outer : inner;
    pg.vertex(cx + cos(angle) * r, cy + sin(angle) * r);
  }
  pg.endShape(CLOSE);
}

void hatSparkles(PGraphics pg, InstrumentLane lane, float cx, float cy, float size, color c, float seconds) {
  float flash = hitFreshness(lane, SHAPE_SPARKLE_DECAY_SECONDS);
  int twinkleStep = floor(seconds * 20);   // a new twinkle pattern 20 times a second
  float radius = size * 0.38;
  pg.noStroke();
  for (int i = 0; i < SHAPE_SPARKLE_DOTS; i++) {
    float angle = TWO_PI * i / SHAPE_SPARKLE_DOTS;
    float ringRadius = radius * (0.55 + 0.45 * ((i * 7) % 5) / 4.0);
    // A cheap repeatable "random" number per dot and step, 0..1.
    float chance = abs(sin(i * 12.9898 + twinkleStep * 78.233) * 43758.5453) % 1;
    float brightness = max(flash, chance < lane.level ? 1 : 0.12);
    float dot = size * 0.03 * (0.6 + brightness);
    pg.fill(red(c), green(c), blue(c), 255 * brightness);
    pg.ellipse(cx + cos(angle) * ringRadius, cy + sin(angle) * ringRadius, dot, dot);
  }
}
