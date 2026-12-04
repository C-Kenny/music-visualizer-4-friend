/**
 * MathSprites - sea creatures drawn from equations, no image files.
 *
 * Every creature is a few formulas evaluated at many points and joined into
 * a shape. Because they are formulas, one function makes a whole family
 * (change a number and a snapper becomes a salmon) and animating is just
 * feeding a changing number into the formula.
 *
 * Each draw function works in a small local space around (0, 0) and is
 * placed with translate / rotate / scale by the caller. 'size' is roughly
 * the creature's length in pixels. 'phase' is a steadily growing number that
 * drives the motion (swim wave, jelly pulse, kelp sway).
 */

// Look of one kind of fish. Numbers are fractions of its length unless noted.
class FishLook {
  float bellyDepth = 0.30;     // how tall the body is
  float backBulge  = 0.55;     // 0 = tall back, 1 = tall belly (fraction of height above the middle line)
  float noseSharp  = 0.7;      // higher = pointier nose (shape exponent)
  float tailLength = 0.28;     // tail fin length
  float tailSpread = 0.30;     // tail fin half-height
  float swimWaves  = 1.2;      // how many S-bends run along the body
  float stripes    = 0;        // number of dark stripes (0 = none)
  float finHeight  = 0.55;     // back fin height as a fraction of body height (orca: tall)
  int   body, belly, fin;      // colours
  FishLook(float depth, float bulge, float nose, float tail, float spread, int body, int belly, int fin) {
    bellyDepth = depth; backBulge = bulge; noseSharp = nose; tailLength = tail; tailSpread = spread;
    this.body = body; this.belly = belly; this.fin = fin;
  }
}

class MathSprites {
  // How many points describe each curve. More is smoother but slower.
  final int BODY_POINTS = 22;
  final float STRIPE_HALF_WIDTH = 0.01;   // half the width of a fish stripe, as a share of its length
  final float STRIPE_ALPHA = 70;
  final float STRIPE_FIRST = 0.18, STRIPE_SPAN = 0.6;   // where along the body the stripes start and how far they spread
  final int SPIRAL_POINTS = 90;
  final int TENTACLE_POINTS = 10;
  final int STALK_POINTS = 16;

  // ---- fish --------------------------------------------------------------
  // The body is described by its height at each point along its length u
  // (0 = nose, 1 = tail root):
  //     height(u) = depth * sin(pi * u^noseSharpness)
  // sin makes it start and end at zero, the power slides the fat part toward
  // the tail so the nose is pointier. The swim wave bends the whole body:
  //     bend(u) = amplitude * u^2 * sin(waves * 2 pi u - phase)
  // u^2 keeps the head steady and lets the tail whip, like a real fish.
  void fish(PGraphics pg, FishLook look, float size, float phase, float effort) {
    float amplitude = size * (0.04 + 0.05 * effort);
    pg.pushStyle();
    pg.noStroke();

    // Tail fin: a fan hinged at the end of the body, flapping with the wave.
    float tailBend = bend(1.0, amplitude, look.swimWaves, phase);
    float flap = sin(phase - look.swimWaves * TWO_PI) * 0.5;
    pg.fill(look.fin);
    pg.beginShape();
    pg.vertex(size * 0.5, tailBend);
    pg.vertex(size * (0.5 + look.tailLength), tailBend + size * look.tailSpread * (1.0 + flap));
    pg.vertex(size * (0.5 + look.tailLength * 0.7), tailBend);
    pg.vertex(size * (0.5 + look.tailLength), tailBend - size * look.tailSpread * (1.0 - flap));
    pg.endShape(CLOSE);

    // Body: top edge from nose to tail, then bottom edge back.
    float topShare = 1.0 - look.backBulge;
    pg.fill(look.body);
    pg.beginShape();
    for (int i = 0; i <= BODY_POINTS; i++) {
      float u = i / float(BODY_POINTS);
      float h = size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * topShare * 2;
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) - h);
    }
    for (int i = BODY_POINTS; i >= 0; i--) {
      float u = i / float(BODY_POINTS);
      float h = size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * look.backBulge * 2;
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + h);
    }
    pg.endShape(CLOSE);

    // Lighter belly: the lower half again, squeezed, drawn over the body.
    pg.fill(look.belly);
    pg.beginShape();
    for (int i = 0; i <= BODY_POINTS; i++) {
      float u = i / float(BODY_POINTS);
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + size * look.bellyDepth * 0.15 * sin(PI * u));
    }
    for (int i = BODY_POINTS; i >= 0; i--) {
      float u = i / float(BODY_POINTS);
      float h = size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * look.backBulge * 2;
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + h * 0.95);
    }
    pg.endShape(CLOSE);

    // Back fin: a triangle on top, a third of the way along.
    float finU = 0.38;
    float finBase = bend(finU, amplitude, look.swimWaves, phase) - size * look.bellyDepth * sin(PI * pow(finU, look.noseSharp)) * topShare * 2;
    pg.fill(look.fin);
    pg.triangle(size * (finU - 0.5 - 0.12), finBase, size * (finU - 0.5 + 0.10), finBase, size * (finU - 0.5 + 0.14), finBase - size * look.bellyDepth * look.finHeight);

    // Stripes: darker bands across the body at even spacing. Drawn as thin
    // filled bars, not stroked lines: thick lines on a mirrored sprite can
    // smear across the screen in this renderer.
    if (look.stripes > 0) {
      float halfBar = max(0.5, size * STRIPE_HALF_WIDTH);
      pg.fill(0, STRIPE_ALPHA);
      for (int s = 1; s <= look.stripes; s++) {
        float u = STRIPE_FIRST + STRIPE_SPAN * s / (look.stripes + 1.0);
        float h = size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * 0.9;
        float x = size * (u - 0.5);
        float y = bend(u, amplitude, look.swimWaves, phase);
        pg.quad(x - halfBar, y - h * topShare, x + halfBar, y - h * topShare,
                x + halfBar, y + h * look.backBulge, x - halfBar, y + h * look.backBulge);
      }
    }

    // Eye: a white dot with a dark centre near the nose.
    float eyeY = bend(0.1, amplitude, look.swimWaves, phase) - size * look.bellyDepth * 0.15;
    pg.fill(255);
    pg.ellipse(size * (0.1 - 0.5), eyeY, size * 0.07, size * 0.07);
    pg.fill(10);
    pg.ellipse(size * (0.09 - 0.5), eyeY, size * 0.035, size * 0.035);
    pg.popStyle();
  }

  float bend(float u, float amplitude, float waves, float phase) {
    return amplitude * u * u * sin(waves * TWO_PI * u - phase);
  }

  // ---- shell: logarithmic spiral ------------------------------------------
  // The growth spiral of a nautilus or a paua shell:  r = a * e^(b * theta).
  // Every turn is the same shape, just bigger by the factor e^(2 pi b).
  // Here the tube between one turn and the next is filled, and chamber
  // walls are drawn as spokes. 'tightness' is b (0.18 is nautilus-like).
  void shell(PGraphics pg, float size, float tightness, int shellColour, int stripeColour, float turns) {
    float endAngle = TWO_PI * turns;
    float outerAtEnd = exp(tightness * endAngle);
    float scaleToSize = size * 0.5 / outerAtEnd;        // make the biggest radius fit 'size'
    float oneTurnSmaller = exp(-tightness * TWO_PI);    // how much smaller the next turn in is
    pg.pushStyle();
    pg.noStroke();
    pg.beginShape(QUAD_STRIP);
    for (int i = 0; i <= SPIRAL_POINTS; i++) {
      float angle = endAngle * i / SPIRAL_POINTS;
      float outer = scaleToSize * exp(tightness * angle);
      float inner = outer * oneTurnSmaller;
      float shade = i / float(SPIRAL_POINTS);
      pg.fill(lerpColor(stripeColour, shellColour, shade));
      pg.vertex(outer * cos(angle), outer * sin(angle));
      pg.vertex(inner * cos(angle), inner * sin(angle));
    }
    pg.endShape();
    // Chamber walls: one spoke every so often between the outer and inner edge.
    pg.noStroke();
    pg.fill(stripeColour, 140);
    int walls = int(turns * 9);
    float wallHalfWidth = max(0.8, size * 0.005);
    for (int w = 1; w < walls; w++) {
      float angle = endAngle * w / walls;
      float outer = scaleToSize * exp(tightness * angle);
      float inner = outer * oneTurnSmaller;
      float sideX = -sin(angle) * wallHalfWidth, sideY = cos(angle) * wallHalfWidth;
      pg.quad(outer * cos(angle) + sideX, outer * sin(angle) + sideY, outer * cos(angle) - sideX, outer * sin(angle) - sideY,
              inner * cos(angle) - sideX, inner * sin(angle) - sideY, inner * cos(angle) + sideX, inner * sin(angle) + sideY);
    }
    pg.popStyle();
  }

  // ---- jellyfish ---------------------------------------------------------------
  // The bell is the top half of an ellipse that squeezes and relaxes with a
  // sine (the pulse), and the tentacles are sine waves that lag behind it.
  // 'pulse' runs 0..1 per beat of the animation; pass beat energy to punch it.
  void jellyfish(PGraphics pg, float size, float phase, float squeeze, int bellColour, int glowColour, int tentacles) {
    float pulse = 0.5 + 0.5 * sin(phase);
    float width  = size * (0.5 - 0.10 * pulse - 0.05 * squeeze);
    float height = size * (0.34 + 0.08 * pulse);
    pg.pushStyle();
    // Soft glow: a few growing, fading copies behind the bell.
    pg.noStroke();
    for (int g = 3; g >= 1; g--) {
      pg.fill(glowColour, 28);
      pg.arc(0, 0, width * (1 + 0.25 * g) * 2, height * (1 + 0.25 * g) * 2, PI, TWO_PI);
    }
    pg.fill(bellColour);
    pg.arc(0, 0, width * 2, height * 2, PI, TWO_PI);
    // Tentacles hang from the rim; each is a downward sine wave with its own offset.
    // Drawn as thin filled ribbons (see ribbon) so thickness stays exact.
    pg.noStroke();
    pg.fill(glowColour, 170);
    float tentacleWidth = max(1.5, size * 0.016);
    for (int t = 0; t < tentacles; t++) {
      float across = map(t, 0, tentacles - 1, -0.9, 0.9);
      float[] xs = new float[TENTACLE_POINTS + 1];
      float[] ys = new float[TENTACLE_POINTS + 1];
      for (int i = 0; i <= TENTACLE_POINTS; i++) {
        float down = i / float(TENTACLE_POINTS);
        xs[i] = width * across + size * 0.05 * down * sin(down * 6.0 - phase * 1.3 + t);
        ys[i] = down * size * (0.55 + 0.1 * (1 - pulse));
      }
      ribbon(pg, xs, ys, tentacleWidth, tentacleWidth * 0.3);
    }
    pg.popStyle();
  }

  // ---- starfish: a rose curve --------------------------------------------------
  // Radius changes with angle:  r = R * (floor + (1 - floor) * |cos(arms * theta / 2)|^sharp)
  // cos repeats 'arms' times round the circle, so each repeat is an arm.
  // 'sharp' tightens each arm to a point.
  void starfish(PGraphics pg, float size, int arms, float spin, int bodyColour, int dotColour) {
    float floorRadius = 0.40;
    float sharpness = 2.5;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(bodyColour);
    pg.beginShape();
    for (int i = 0; i < SPIRAL_POINTS; i++) {
      float angle = TWO_PI * i / SPIRAL_POINTS;
      float r = 0.5 * size * (floorRadius + (1 - floorRadius) * pow(abs(cos(arms * (angle + spin) / 2)), sharpness));
      pg.vertex(r * cos(angle), r * sin(angle));
    }
    pg.endShape(CLOSE);
    // Dots along each arm: the bumps that make the texture.
    pg.fill(dotColour);
    for (int a = 0; a < arms; a++) {
      float angle = TWO_PI * a / arms - spin;
      for (int d = 1; d <= 4; d++) {
        float r = size * 0.09 * d;
        pg.ellipse(r * cos(angle), r * sin(angle), size * 0.035, size * 0.035);
      }
    }
    pg.popStyle();
  }

  // ---- kelp: a swaying stalk with leaf-shaped blades ---------------------------
  // The stalk leans by a sine whose phase depends on height, so a wave travels
  // up the plant. Higher parts sway more (the factor 'up'^1.3) because
  // the base is anchored. Blades grow alternately left and right, shorter
  // toward the top, and a small crown of blades sits on the tip.
  final int GIANT_KELP_BLADES = 9;
  final int KELP_CROWN_BLADES = 4;
  final float BLADE_WIDTH_FRACTION = 0.05;           // blade width as a share of plant height
  final float BLADE_LENGTH_LOW = 0.30, BLADE_LENGTH_SHRINK = 0.14;   // blade length: low on the plant, minus this at the top
  final float BLADE_RAISE_ANGLE = 0.8;               // how far above sideways a blade points (radians)
  final float BLADE_DRIFT = 0.25;                    // how far a blade swings in the current (radians)

  void kelp(PGraphics pg, float height, float phase, float sway, int stalkColour, int leafColour) {
    pg.pushStyle();
    pg.noStroke();
    pg.fill(stalkColour);
    float[] xs = new float[STALK_POINTS + 1];
    float[] ys = new float[STALK_POINTS + 1];
    for (int i = 0; i <= STALK_POINTS; i++) {
      float up = i / float(STALK_POINTS);
      xs[i] = kelpLean(up, height, phase, sway);
      ys[i] = -up * height;
    }
    ribbon(pg, xs, ys, max(3, height * 0.035), max(2, height * 0.015));

    float firstBladeHeight = 0.18, lastBladeHeight = 0.96;
    for (int b = 0; b < GIANT_KELP_BLADES; b++) {
      float up = lerp(firstBladeHeight, lastBladeHeight, b / float(GIANT_KELP_BLADES - 1));
      float side = (b % 2 == 0) ? 1 : -1;
      float angle = (side > 0) ? -BLADE_RAISE_ANGLE : PI + BLADE_RAISE_ANGLE;
      angle += BLADE_DRIFT * sin(phase * 1.2 + b);
      float length = height * (BLADE_LENGTH_LOW - BLADE_LENGTH_SHRINK * up);
      pg.fill(lerpColor(stalkColour, leafColour, 0.4 + 0.6 * up));
      blade(pg, kelpLean(up, height, phase, sway), -up * height, angle, length, height * BLADE_WIDTH_FRACTION, phase + b, 0.07);
    }
    // Crown: blades fanning up from the tip.
    float tipX = kelpLean(1.0, height, phase, sway);
    for (int c = 0; c < KELP_CROWN_BLADES; c++) {
      float fan = map(c, 0, KELP_CROWN_BLADES - 1, -0.7, 0.7);
      float angle = -HALF_PI + fan + BLADE_DRIFT * sin(phase * 1.1 + c * 2.0);
      pg.fill(lerpColor(stalkColour, leafColour, 0.9));
      blade(pg, tipX, -height, angle, height * 0.2, height * BLADE_WIDTH_FRACTION, phase + c * 1.7, 0.08);
    }
    pg.popStyle();
  }

  // ---- strap kelp: a clump of long wavy straps from one holdfast ------------------
  final int STRAP_COUNT = 6;
  void strapKelp(PGraphics pg, float height, float phase, float sway, int baseColour, int tipColour) {
    pg.pushStyle();
    pg.noStroke();
    for (int s = 0; s < STRAP_COUNT; s++) {
      float spread = (s - (STRAP_COUNT - 1) * 0.5) * 0.20;
      float angle = -HALF_PI + spread + sway * 0.8 * sin(phase * 0.8 + s * 1.3);
      float length = height * (0.75 + 0.05 * (s % 3));
      pg.fill(lerpColor(baseColour, tipColour, 0.2 + 0.15 * (s % 3)));
      blade(pg, spread * height * 0.15, 0, angle, length, height * 0.085, phase + s * 0.9, 0.16);
    }
    pg.popStyle();
  }

  // ---- one blade: a leaf-shaped ribbon along a curved, waving path ----------------
  // Width along the blade t (0 = base, 1 = tip):
  //     width(t) = maxWidth * sin(pi * t^0.65) * (1 + ruffle * sin(18 t + phase))
  // The sine makes it pointed at both ends and fat in the middle, the power
  // slides the fat part toward the tip, and the small fast sine ruffles the edge.
  // The path is a straight line plus a sideways sine that grows toward the tip.
  final int BLADE_POINTS = 10;
  final float BLADE_RUFFLE = 0.18;
  void blade(PGraphics pg, float x0, float y0, float angle, float length, float maxWidth, float phase, float waveAmount) {
    float normalX = -sin(angle), normalY = cos(angle);
    pg.beginShape(TRIANGLE_STRIP);
    for (int k = 0; k <= BLADE_POINTS; k++) {
      float t = k / float(BLADE_POINTS);
      float along = length * t;
      float wave = length * waveAmount * t * sin(t * 5.0 - phase * 1.4);
      float px = x0 + cos(angle) * along + normalX * wave;
      float py = y0 + sin(angle) * along + normalY * wave;
      float half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + BLADE_RUFFLE * sin(t * 18.0 + phase));
      pg.vertex(px - normalX * half, py - normalY * half);
      pg.vertex(px + normalX * half, py + normalY * half);
    }
    pg.endShape();
  }

  float kelpLean(float up, float height, float phase, float sway) {
    return sway * height * pow(up, 1.3) * sin(up * 3.0 - phase);
  }

  // ---- sea urchin: a ball with a ring of spines ------------------------------
  // Spine i points straight out at angle 2 pi i / n, with a length that
  // wobbles a little with the phase so the urchin looks alive.
  void urchin(PGraphics pg, float size, float phase, int bodyColour, int spineColour) {
    int spines = 26;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(spineColour);
    for (int i = 0; i < spines; i++) {
      float angle = TWO_PI * i / spines;
      float length = size * (0.5 + 0.12 * sin(i * 2.3 + phase * 0.5));
      float halfBase = size * 0.035;
      float sideX = -sin(angle) * halfBase, sideY = cos(angle) * halfBase;
      pg.triangle(size * 0.18 * cos(angle) + sideX, size * 0.18 * sin(angle) + sideY,
                  size * 0.18 * cos(angle) - sideX, size * 0.18 * sin(angle) - sideY,
                  length * cos(angle), length * sin(angle));
    }
    pg.fill(bodyColour);
    pg.ellipse(0, 0, size * 0.42, size * 0.42);
    pg.popStyle();
  }

  // ---- sea anemone: a stump with a crown of swaying tentacles ------------------
  // Each tentacle starts on the crown and leans by a sine of its own phase.
  void anemone(PGraphics pg, float size, float phase, int stumpColour, int tentacleColour, int tipColour) {
    int tentacles = 15;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(stumpColour);
    pg.quad(-size * 0.14, 0, size * 0.14, 0, size * 0.10, -size * 0.45, -size * 0.10, -size * 0.45);
    for (int t = 0; t < tentacles; t++) {
      float across = map(t, 0, tentacles - 1, -1, 1);
      float[] xs = new float[7];
      float[] ys = new float[7];
      for (int i = 0; i < xs.length; i++) {
        float up = i / float(xs.length - 1);
        xs[i] = size * 0.10 * across + size * (0.22 * across * up + 0.05 * up * sin(phase * 1.1 + t * 0.9 + up * 3.0));
        ys[i] = -size * 0.45 - up * size * (0.45 - 0.12 * abs(across));
      }
      pg.fill(tentacleColour);
      ribbon(pg, xs, ys, size * 0.045, size * 0.015);
      pg.fill(tipColour);
      pg.ellipse(xs[xs.length - 1], ys[ys.length - 1], size * 0.04, size * 0.04);
    }
    pg.popStyle();
  }

  // A thin filled strip following a path, wide at the start and narrow at the
  // end. Used instead of a thick stroked line, which this renderer can
  // draw as a solid wedge. Offsets are sideways, so paths should run roughly up or down.
  void ribbon(PGraphics pg, float[] xs, float[] ys, float startWidth, float endWidth) {
    pg.beginShape(TRIANGLE_STRIP);
    for (int i = 0; i < xs.length; i++) {
      float along = i / float(xs.length - 1);
      float half = 0.5 * lerp(startWidth, endWidth, along);
      pg.vertex(xs[i] - half, ys[i]);
      pg.vertex(xs[i] + half, ys[i]);
    }
    pg.endShape();
  }
}
