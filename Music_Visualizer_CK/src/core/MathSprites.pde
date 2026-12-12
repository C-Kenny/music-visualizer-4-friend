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
  float bodyWidth  = 0.45;     // 3D only: how wide the body is, as a share of its height (fish are flat-sided)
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

  // ---- lighting (optional) ---------------------------------------------------
  // With lit = false every sprite is drawn in flat colours, as before. With
  // lit = true the round parts are shaded as if sunlight came from above:
  // each point gets a "normal" (the direction its surface faces) and is as
  // bright as that direction lines up with the light:
  //     brightness = ambient + diffuse * light * max(0, normal . sunDirection)
  // plus a small white glint where the surface mirrors the sun toward us.
  // A fish's body is treated as round in cross-section: a point a share v of
  // the way from its middle line to its edge (v = -1 top edge, +1 belly edge)
  // faces (0, v, sqrt(1 - v^2)): straight at us in the middle, up or down at the edges.
  // Callers set lightAmount (less sunlight deep down) and fog before drawing.
  boolean lit = false;
  boolean lowDetail = false;         // far away: fewer parts, flat colour (much cheaper)

  // Music, set by the scene each frame (all optional, 0 = still).
  float beat = 0;                    // 1 on a beat, fading to 0: urchins bristle, anemones open
  float kelpLeanAmount = 0;          // the beat-to-beat rocking of kelp and fans, as a share of their height (+ or -)
  float bladeFlutter = 1;            // how much kelp blades flap (highs raise it)
  float lightAmount = 1.0;           // 0..1 sunlight reaching this creature
  int   fogColour = 0xFF000000;
  float fogAmount = 0;               // 0 = clear, 1 = lost in the water colour

  final float AMBIENT = 0.50, DIFFUSE = 0.80, GLINT = 0.55, GLINT_SHARPNESS = 22;
  // The sun: above, slightly to the left, and a little toward the viewer.
  final float SUN_X = -0.30, SUN_Y = -0.78, SUN_Z = 0.55;
  // Halfway between the sun direction and the viewer (0, 0, 1); the glint peaks
  // where a surface faces this way.
  final float GLINT_LENGTH = sqrt(SUN_X * SUN_X + SUN_Y * SUN_Y + (SUN_Z + 1.0) * (SUN_Z + 1.0));
  final float GLINT_X = SUN_X / GLINT_LENGTH, GLINT_Y = SUN_Y / GLINT_LENGTH, GLINT_Z = (SUN_Z + 1.0) / GLINT_LENGTH;

  float sunlightOn(float nx, float ny, float nz) {
    return AMBIENT + DIFFUSE * lightAmount * max(0, nx * SUN_X + ny * SUN_Y + nz * SUN_Z);
  }
  float glintOn(float nx, float ny, float nz) {
    return GLINT * lightAmount * pow(max(0, nx * GLINT_X + ny * GLINT_Y + nz * GLINT_Z), GLINT_SHARPNESS);
  }

  // A colour made brighter or darker, then a glint of white, then the fog.
  int shade(int colour, float brightness, float glint) {
    int a = (colour >>> 24) & 0xFF;
    float r = min(255, ((colour >> 16) & 0xFF) * brightness);
    float g = min(255, ((colour >> 8) & 0xFF) * brightness);
    float b = min(255, (colour & 0xFF) * brightness);
    r += (255 - r) * glint; g += (255 - g) * glint; b += (255 - b) * glint;
    int out = (a << 24) | ((int) r << 16) | ((int) g << 8) | (int) b;
    return fogAmount > 0 ? lerpColor(out, fogColour, fogAmount) : out;
  }
  // A colour faded toward the water by the current fog, nothing else.
  int fogged(int colour) {
    if (fogAmount <= 0) return colour;
    int a = colour & 0xFF000000;
    return a | (lerpColor(colour | 0xFF000000, fogColour, fogAmount) & 0x00FFFFFF);
  }

  // Shade for a surface facing the viewer at an angle (used for fins and flat parts).
  int shadeFlat(int colour, float facingUp) {
    if (!lit) return colour;
    return shade(colour, sunlightOn(0, -facingUp, sqrt(max(0, 1 - facingUp * facingUp))), 0);
  }

  // ---- fish --------------------------------------------------------------
  // The body is described by its height at each point along its length u
  // (0 = nose, 1 = tail root):
  //     height(u) = depth * sin(pi * u^noseSharpness)
  // sin makes it start and end at zero, the power slides the fat part toward
  // the tail so the nose is pointier. The swim wave bends the whole body:
  //     bend(u) = amplitude * u^2 * sin(waves * 2 pi u - phase)
  // u^2 keeps the head steady and lets the tail whip, like a real fish.
  //
  // Fins are drawn BEFORE the body, with their roots pushed inside it, so the
  // body covers the join and they can never float free of it.
  final int BODY_ROWS = 6;                   // bands from back to belly when lit
  final float COUNTERSHADE_FROM = 0.05, COUNTERSHADE_TO = 0.6;   // where the dark back turns into the pale belly (v)
  final float TAIL_ROOT_U = 0.84;            // the tail grows out of the body this far along
  final float TAIL_ROOT_THICKNESS = 0.8;     // share of the body's height the tail root covers
  final float TAIL_NOTCH = 0.6;              // how deep the fork in the tail is (share of tail length)
  final float BACK_FIN_START = 0.26, BACK_FIN_END = 0.54;   // where the back fin sits along the body
  final float BACK_FIN_TIP = 0.82;           // where its tip leans, as a share from start to end
  final float FIN_ROOT_SINK = 0.35;          // fin roots sit this share of the body height inside the body
  final int   BACK_FIN_BASE_POINTS = 6;
  final float SIDE_FIN_U = 0.30;             // the little fin behind the gill
  final float SIDE_FIN_LENGTH = 0.13, SIDE_FIN_WIDTH = 0.045;
  final float SIDE_FIN_ANGLE = 0.55, SIDE_FIN_FLAP = 0.3;   // radians back-and-down, and how far it flaps
  final float SIDE_FIN_ALPHA = 190;

  float fishTop(FishLook look, float size, float u) {
    return size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * (1.0 - look.backBulge) * 2;
  }
  float fishBottom(FishLook look, float size, float u) {
    return size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * look.backBulge * 2;
  }

  void fish(PGraphics pg, FishLook look, float size, float phase, float effort) {
    float amplitude = size * (0.04 + 0.05 * effort);
    pg.pushStyle();
    pg.noStroke();

    fishTail(pg, look, size, phase, amplitude);
    fishBackFin(pg, look, size, phase, amplitude);
    if (lit) fishBodyLit(pg, look, size, phase, amplitude);
    else     fishBodyFlat(pg, look, size, phase, amplitude);

    // Stripes: darker bands across the body at even spacing. Drawn as thin
    // filled bars, not stroked lines: thick lines on a mirrored sprite can
    // smear across the screen in this renderer.
    float topShare = 1.0 - look.backBulge;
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

    fishSideFin(pg, look, size, phase, amplitude);

    // Eye: a white dot with a dark centre near the nose, and a glint when lit.
    float eyeY = bend(0.1, amplitude, look.swimWaves, phase) - size * look.bellyDepth * 0.15;
    float eyeX = size * (0.1 - 0.5);
    pg.fill(shadeFlat(0xFFFFFFFF, 0.3));
    pg.ellipse(eyeX, eyeY, size * 0.07, size * 0.07);
    pg.fill(10);
    pg.ellipse(eyeX - size * 0.01, eyeY, size * 0.035, size * 0.035);
    if (lit) {
      pg.fill(255, 255, 255, 220 * lightAmount);
      pg.ellipse(eyeX - size * 0.018, eyeY - size * 0.012, size * 0.014, size * 0.014);
    }
    pg.popStyle();
  }

  // Tail fin: a forked fan. Its root starts inside the body, as tall as the
  // body is there, so it is always joined on.
  void fishTail(PGraphics pg, FishLook look, float size, float phase, float amplitude) {
    float rootX = size * (TAIL_ROOT_U - 0.5);
    float rootY = bend(TAIL_ROOT_U, amplitude, look.swimWaves, phase);
    float rootUp = fishTop(look, size, TAIL_ROOT_U) * TAIL_ROOT_THICKNESS;
    float rootDown = fishBottom(look, size, TAIL_ROOT_U) * TAIL_ROOT_THICKNESS;
    float tailBend = bend(1.0, amplitude, look.swimWaves, phase);
    float flap = sin(phase - look.swimWaves * TWO_PI) * 0.5;
    float tipX = size * (0.5 + look.tailLength);
    float spread = size * look.tailSpread;
    int rootColour = shadeFlat(look.fin, 0.0);
    int tipColour = shadeFlat(look.fin, 0.4);
    pg.beginShape();
    pg.fill(rootColour); pg.vertex(rootX, rootY - rootUp);
    pg.fill(tipColour);  pg.vertex(tipX, tailBend - spread * (1.0 - flap));
    pg.fill(rootColour); pg.vertex(size * (0.5 + look.tailLength * TAIL_NOTCH), tailBend);
    pg.fill(tipColour);  pg.vertex(tipX, tailBend + spread * (1.0 + flap));
    pg.fill(rootColour); pg.vertex(rootX, rootY + rootDown);
    pg.endShape(CLOSE);
  }

  // Back fin: its base follows the curve of the back (sunk a little inside),
  // its leading edge bows out and its trailing edge curves in.
  void fishBackFin(PGraphics pg, FishLook look, float size, float phase, float amplitude) {
    float tipU = lerp(BACK_FIN_START, BACK_FIN_END, BACK_FIN_TIP);
    float tipX = size * (tipU - 0.5);
    float tipY = bend(tipU, amplitude, look.swimWaves, phase) - fishTop(look, size, tipU)
                 - size * look.bellyDepth * look.finHeight;
    float[] baseX = new float[BACK_FIN_BASE_POINTS], baseY = new float[BACK_FIN_BASE_POINTS];
    for (int i = 0; i < BACK_FIN_BASE_POINTS; i++) {
      float u = lerp(BACK_FIN_START, BACK_FIN_END, i / float(BACK_FIN_BASE_POINTS - 1));
      baseX[i] = size * (u - 0.5);
      baseY[i] = bend(u, amplitude, look.swimWaves, phase) - fishTop(look, size, u) * (1.0 - FIN_ROOT_SINK);
    }
    int last = BACK_FIN_BASE_POINTS - 1;
    int baseColour = shadeFlat(look.fin, 0.2);
    int tipColour = shadeFlat(look.fin, 0.9);
    pg.beginShape();
    pg.fill(baseColour);
    for (int i = 0; i <= last; i++) pg.vertex(baseX[i], baseY[i]);
    // Trailing edge: from the back of the base up to the tip, curving inward.
    pg.vertex(lerp(baseX[last], tipX, 0.5) - size * 0.02, lerp(baseY[last], tipY, 0.5));
    pg.fill(tipColour);
    pg.vertex(tipX, tipY);
    // Leading edge: from the tip back down to the front of the base, bowing outward.
    pg.fill(baseColour);
    pg.vertex(lerp(baseX[0], tipX, 0.55) - size * 0.03, lerp(baseY[0], tipY, 0.55));
    pg.endShape(CLOSE);
  }

  // The small fin behind the gill, sticking back and down, flapping gently.
  // Drawn over the body and see-through, so it reads as sitting on its side.
  void fishSideFin(PGraphics pg, FishLook look, float size, float phase, float amplitude) {
    float rootX = size * (SIDE_FIN_U - 0.5);
    float rootY = bend(SIDE_FIN_U, amplitude, look.swimWaves, phase) + fishBottom(look, size, SIDE_FIN_U) * 0.15;
    float angle = SIDE_FIN_ANGLE + SIDE_FIN_FLAP * sin(phase * 2.0);
    float dirX = cos(angle), dirY = sin(angle);      // pointing back (+x) and down (+y)
    float sideX = -dirY, sideY = dirX;
    float length = size * SIDE_FIN_LENGTH, width = size * SIDE_FIN_WIDTH;
    int c = shadeFlat(look.fin, 0.5);
    pg.fill((c & 0x00FFFFFF) | ((int) SIDE_FIN_ALPHA << 24));
    pg.beginShape();
    pg.vertex(rootX, rootY);
    pg.vertex(rootX + dirX * length * 0.5 + sideX * width, rootY + dirY * length * 0.5 + sideY * width);
    pg.vertex(rootX + dirX * length, rootY + dirY * length);
    pg.vertex(rootX + dirX * length * 0.5 - sideX * width * 0.4, rootY + dirY * length * 0.5 - sideY * width * 0.4);
    pg.endShape(CLOSE);
  }

  // Flat look: one body colour, a paler belly laid over it.
  void fishBodyFlat(PGraphics pg, FishLook look, float size, float phase, float amplitude) {
    pg.fill(look.body);
    pg.beginShape();
    for (int i = 0; i <= BODY_POINTS; i++) {
      float u = i / float(BODY_POINTS);
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) - fishTop(look, size, u));
    }
    for (int i = BODY_POINTS; i >= 0; i--) {
      float u = i / float(BODY_POINTS);
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + fishBottom(look, size, u));
    }
    pg.endShape(CLOSE);

    pg.fill(look.belly);
    pg.beginShape();
    for (int i = 0; i <= BODY_POINTS; i++) {
      float u = i / float(BODY_POINTS);
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + size * look.bellyDepth * 0.15 * sin(PI * u));
    }
    for (int i = BODY_POINTS; i >= 0; i--) {
      float u = i / float(BODY_POINTS);
      pg.vertex(size * (u - 0.5), bend(u, amplitude, look.swimWaves, phase) + fishBottom(look, size, u) * 0.95);
    }
    pg.endShape(CLOSE);
  }

  // Lit look: the body in bands from back to belly, each point coloured by
  // how it faces the sun. Dark back fading to a pale belly (countershading,
  // the real colouring of most fish), bright on top, a glint along the upper flank.
  void fishBodyLit(PGraphics pg, FishLook look, float size, float phase, float amplitude) {
    int[] rowColour = new int[BODY_ROWS + 1];
    for (int r = 0; r <= BODY_ROWS; r++) {
      float v = -1.0 + 2.0 * r / BODY_ROWS;
      float facingUs = sqrt(max(0, 1.0 - v * v));
      float countershade = constrain((v - COUNTERSHADE_FROM) / (COUNTERSHADE_TO - COUNTERSHADE_FROM), 0, 1);
      countershade = countershade * countershade * (3 - 2 * countershade);
      int base = lerpColor(look.body, look.belly, countershade);
      rowColour[r] = shade(base, sunlightOn(0, v, facingUs), glintOn(0, v, facingUs));
    }
    for (int r = 0; r < BODY_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int i = 0; i <= BODY_POINTS; i++) {
        float u = i / float(BODY_POINTS);
        float x = size * (u - 0.5);
        float centre = bend(u, amplitude, look.swimWaves, phase);
        float up = fishTop(look, size, u), down = fishBottom(look, size, u);
        for (int k = 0; k <= 1; k++) {
          float v = -1.0 + 2.0 * (r + k) / BODY_ROWS;
          pg.fill(rowColour[r + k]);
          pg.vertex(x, centre + (v < 0 ? v * up : v * down));
        }
      }
      pg.endShape();
    }
  }

  float bend(float u, float amplitude, float waves, float phase) {
    return amplitude * u * u * sin(waves * TWO_PI * u - phase);
  }

  // ---- 3D (used by the reef's orbit and snorkel views) -------------------------
  // In 3D the same body formula is swept round into a solid: at each point
  // along the length, the cross-section is an oval (taller than wide, like a
  // real fish). Its top half reaches fishTop, its bottom half fishBottom, its
  // sides bodyWidth of that. The swim wave now bends the body SIDEWAYS (z),
  // the way fish really swim.
  //
  // Lighting is done here per corner, in world space, so it stays right as the
  // camera moves: each corner's normal is turned by the fish's own heading,
  // then compared with the sun. The caller sets view direction (toward the
  // camera), lightAmount and fog first.
  //
  // Local axes: x along the body (nose at -x), y down, z out of the fish's side.
  final int RING_POINTS = 12;                 // corners round each cross-section
  // The sun in 3D world space (y is down, so "up" is negative y).
  final float SUN3_X = -0.33, SUN3_Y = -0.88, SUN3_Z = 0.34;
  final float STRIPE_DARKEN_3D = 0.35, STRIPE_SPREAD_3D = 0.03;
  final float FIN_TWO_SIDED_LIGHT = 0.8;      // fins are thin: lit from whichever side faces the sun
  float viewX = 0, viewY = 0, viewZ = 1;      // unit direction from the creature to the camera

  // Turn a direction by the fish's pitch (about z) then its heading (about y).
  // Same order as the rotateY(yaw) then rotateZ(pitch) applied before drawing.
  float[] turned = new float[3];
  float cosRoll = 1, sinRoll = 0;            // the fish's roll (set by fish3D)
  void turn(float x, float y, float z, float cosYaw, float sinYaw, float cosPitch, float sinPitch) {
    // Roll first (about the body's length), then pitch, then heading.
    float ry = y * cosRoll - z * sinRoll;
    float rz = y * sinRoll + z * cosRoll;
    y = ry; z = rz;
    float px = x * cosPitch - y * sinPitch;
    float py = x * sinPitch + y * cosPitch;
    turned[0] = px * cosYaw + z * sinYaw;
    turned[1] = py;
    turned[2] = -px * sinYaw + z * cosYaw;
  }

  float sunlight3(float nx, float ny, float nz) {
    return AMBIENT + DIFFUSE * lightAmount * max(0, nx * SUN3_X + ny * SUN3_Y + nz * SUN3_Z);
  }
  float glint3(float nx, float ny, float nz) {
    float hx = SUN3_X + viewX, hy = SUN3_Y + viewY, hz = SUN3_Z + viewZ;
    float len = sqrt(hx * hx + hy * hy + hz * hz) + 0.0001;
    return GLINT * lightAmount * pow(max(0, (nx * hx + ny * hy + nz * hz) / len), GLINT_SHARPNESS);
  }
  // A thin flat part (fin) whose face points along local z.
  int shadeFin3(int colour, float cosYaw, float sinYaw, float cosPitch, float sinPitch) {
    turn(0, 0, 1, cosYaw, sinYaw, cosPitch, sinPitch);
    float facing = abs(turned[0] * SUN3_X + turned[1] * SUN3_Y + turned[2] * SUN3_Z);
    return shade(colour, AMBIENT + DIFFUSE * lightAmount * FIN_TWO_SIDED_LIGHT * facing, 0);
  }

  void fish3D(PGraphics pg, FishLook look, float size, float phase, float effort, float yaw, float pitch) {
    fish3D(pg, look, size, phase, effort, yaw, pitch, 0);
  }

  // roll: tipping over sideways (radians). Schooling fish flash their silver sides this way.
  void fish3D(PGraphics pg, FishLook look, float size, float phase, float effort, float yaw, float pitch, float roll) {
    float amplitude = size * (0.04 + 0.05 * effort);
    float cosYaw = cos(yaw), sinYaw = sin(yaw), cosPitch = cos(pitch), sinPitch = sin(pitch);
    cosRoll = cos(roll); sinRoll = sin(roll);
    pg.pushMatrix();
    pg.pushStyle();
    pg.noStroke();
    pg.rotateY(yaw);
    pg.rotateZ(pitch);
    pg.rotateX(roll);

    // Body: strips between neighbouring cross-sections.
    float[] prevY = new float[RING_POINTS + 1], prevZ = new float[RING_POINTS + 1];
    int[] prevColour = new int[RING_POINTS + 1];
    float[] ringY = new float[RING_POINTS + 1], ringZ = new float[RING_POINTS + 1];
    int[] ringColour = new int[RING_POINTS + 1];
    float prevX = 0;
    float step = 1.0 / BODY_POINTS;
    for (int i = 0; i <= BODY_POINTS; i++) {
      float u = i * step;
      float x = size * (u - 0.5);
      float sideways = bend(u, amplitude, look.swimWaves, phase);
      float up = fishTop(look, size, u), down = fishBottom(look, size, u);
      float halfWidth = (up + down) * 0.5 * look.bodyWidth;
      // How fast the body thickens here: tilts the normals toward the nose or tail.
      float uAhead = min(1, u + step), uBehind = max(0, u - step);
      float thickAhead = fishTop(look, size, uAhead) + fishBottom(look, size, uAhead);
      float thickBehind = fishTop(look, size, uBehind) + fishBottom(look, size, uBehind);
      float slope = 0.5 * (thickAhead - thickBehind) / (size * (uAhead - uBehind) + 0.0001);
      float stripeDark = 0;
      for (int s = 1; s <= look.stripes; s++) {
        float stripeU = STRIPE_FIRST + STRIPE_SPAN * s / (look.stripes + 1.0);
        float d = (u - stripeU) / STRIPE_SPREAD_3D;
        stripeDark = max(stripeDark, exp(-d * d));
      }
      for (int k = 0; k <= RING_POINTS; k++) {
        float a = TWO_PI * k / RING_POINTS;
        float v = sin(a), across = cos(a);          // v: -1 top, +1 belly
        float radiusY = (v < 0) ? up : down;
        ringY[k] = v * radiusY;
        ringZ[k] = sideways + across * halfWidth;
        float nx = -slope, ny = v / max(radiusY, 0.5), nz = across / max(halfWidth, 0.5);
        float len = sqrt(nx * nx + ny * ny + nz * nz) + 0.0001;
        turn(nx / len, ny / len, nz / len, cosYaw, sinYaw, cosPitch, sinPitch);
        float countershade = constrain((v - COUNTERSHADE_FROM) / (COUNTERSHADE_TO - COUNTERSHADE_FROM), 0, 1);
        countershade = countershade * countershade * (3 - 2 * countershade);
        float brightness = sunlight3(turned[0], turned[1], turned[2]) * (1.0 - STRIPE_DARKEN_3D * stripeDark);
        ringColour[k] = shade(lerpColor(look.body, look.belly, countershade), brightness,
                              glint3(turned[0], turned[1], turned[2]));
      }
      if (i > 0) {
        pg.beginShape(TRIANGLE_STRIP);
        for (int k = 0; k <= RING_POINTS; k++) {
          pg.fill(prevColour[k]); pg.vertex(prevX, prevY[k], prevZ[k]);
          pg.fill(ringColour[k]); pg.vertex(x, ringY[k], ringZ[k]);
        }
        pg.endShape();
      }
      prevX = x;
      for (int k = 0; k <= RING_POINTS; k++) { prevY[k] = ringY[k]; prevZ[k] = ringZ[k]; prevColour[k] = ringColour[k]; }
    }

    int finColour = shadeFin3(look.fin, cosYaw, sinYaw, cosPitch, sinPitch);

    // Tail fin: upright, rooted inside the body.
    float rootX = size * (TAIL_ROOT_U - 0.5);
    float rootZ = bend(TAIL_ROOT_U, amplitude, look.swimWaves, phase);
    float rootUp = fishTop(look, size, TAIL_ROOT_U) * TAIL_ROOT_THICKNESS;
    float rootDown = fishBottom(look, size, TAIL_ROOT_U) * TAIL_ROOT_THICKNESS;
    float tailZ = bend(1.0, amplitude, look.swimWaves, phase) * 1.6;
    float flap = sin(phase - look.swimWaves * TWO_PI) * 0.5;
    float tipX = size * (0.5 + look.tailLength);
    float spread = size * look.tailSpread;
    pg.fill(finColour);
    pg.beginShape();
    pg.vertex(rootX, -rootUp, rootZ);
    pg.vertex(tipX, -spread * (1.0 - 0.3 * flap), tailZ);
    pg.vertex(size * (0.5 + look.tailLength * TAIL_NOTCH), 0, tailZ * 0.8);
    pg.vertex(tipX, spread * (1.0 + 0.3 * flap), tailZ);
    pg.vertex(rootX, rootDown, rootZ);
    pg.endShape(CLOSE);

    // Back fin: base along the top of the back, sunk inside.
    float tipU = lerp(BACK_FIN_START, BACK_FIN_END, BACK_FIN_TIP);
    float finTipX = size * (tipU - 0.5);
    float finTipY = -fishTop(look, size, tipU) - size * look.bellyDepth * look.finHeight;
    float finTipZ = bend(tipU, amplitude, look.swimWaves, phase);
    pg.beginShape();
    float firstX = 0, firstY = 0, lastX = 0, lastY = 0;
    for (int i = 0; i < BACK_FIN_BASE_POINTS; i++) {
      float u = lerp(BACK_FIN_START, BACK_FIN_END, i / float(BACK_FIN_BASE_POINTS - 1));
      float bx = size * (u - 0.5), by = -fishTop(look, size, u) * (1.0 - FIN_ROOT_SINK);
      if (i == 0) { firstX = bx; firstY = by; }
      lastX = bx; lastY = by;
      pg.vertex(bx, by, bend(u, amplitude, look.swimWaves, phase));
    }
    pg.vertex(lerp(lastX, finTipX, 0.5) - size * 0.02, lerp(lastY, finTipY, 0.5), finTipZ);
    pg.vertex(finTipX, finTipY, finTipZ);
    pg.vertex(lerp(firstX, finTipX, 0.55) - size * 0.03, lerp(firstY, finTipY, 0.55), finTipZ);
    pg.endShape(CLOSE);

    // Side fins: one each side, sweeping back, down and out, flapping.
    float sideU = SIDE_FIN_U;
    float sideX = size * (sideU - 0.5);
    float sideY = fishBottom(look, size, sideU) * 0.15;
    float sideZ = bend(sideU, amplitude, look.swimWaves, phase);
    float sideHalfWidth = (fishTop(look, size, sideU) + fishBottom(look, size, sideU)) * 0.5 * look.bodyWidth;
    float length = size * SIDE_FIN_LENGTH, width = size * SIDE_FIN_WIDTH;
    float finSpread = 0.5 + 0.3 * sin(phase * 2.0);
    pg.fill((finColour & 0x00FFFFFF) | ((int) SIDE_FIN_ALPHA << 24));
    for (int side = -1; side <= 1; side += 2) {
      float baseZ = sideZ + side * sideHalfWidth * 0.8;
      pg.beginShape();
      pg.vertex(sideX, sideY, baseZ);
      pg.vertex(sideX + length * 0.5, sideY + width, baseZ + side * length * finSpread * 0.5);
      pg.vertex(sideX + length, sideY + length * 0.3, baseZ + side * length * finSpread);
      pg.vertex(sideX + length * 0.6, sideY - width * 0.4, baseZ + side * length * finSpread * 0.6);
      pg.endShape(CLOSE);
    }

    // Eyes: a disc on each side, with a dark pupil just outside it.
    float eyeU = 0.1;
    float eyeX = size * (eyeU - 0.5);
    float eyeY = -size * look.bellyDepth * 0.15;
    float eyeZ = bend(eyeU, amplitude, look.swimWaves, phase);
    float eyeHalfWidth = (fishTop(look, size, eyeU) + fishBottom(look, size, eyeU)) * 0.5 * look.bodyWidth;
    for (int side = -1; side <= 1; side += 2) {
      float z = eyeZ + side * (eyeHalfWidth + size * 0.004);
      pg.fill(shade(0xFFFFFFFF, sunlight3(0, 0, 1), 0));
      pg.beginShape();
      for (int k = 0; k < 10; k++) {
        float a = TWO_PI * k / 10;
        pg.vertex(eyeX + size * 0.035 * cos(a), eyeY + size * 0.035 * sin(a), z);
      }
      pg.endShape(CLOSE);
      pg.fill(fogged(0xFF0A0A0A));
      pg.beginShape();
      for (int k = 0; k < 8; k++) {
        float a = TWO_PI * k / 8;
        pg.vertex(eyeX - size * 0.008 + size * 0.018 * cos(a), eyeY + size * 0.018 * sin(a), z + side * size * 0.003);
      }
      pg.endShape(CLOSE);
    }

    pg.popStyle();
    pg.popMatrix();
    cosRoll = 1; sinRoll = 0;
  }

  // A boulder: a squashed ball whose radius is bumped by a few sines, so each
  // one is lumpy in its own way. Shaded with the 3D sun. Base sits on y = 0.
  final int BOULDER_RINGS = 7, BOULDER_SEGMENTS = 12;
  void boulder(PGraphics pg, float size, float seed, int colour) {
    pg.pushStyle();
    pg.noStroke();
    int rings = lowDetail ? 3 : BOULDER_RINGS, segments = lowDetail ? 7 : BOULDER_SEGMENTS;
    for (int r = 0; r < rings; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int s = 0; s <= segments; s++) {
        for (int k = 0; k <= 1; k++) {
          float lat = HALF_PI * (r + k) / rings;     // 0 = around the base, pi/2 = top
          float lon = TWO_PI * s / segments;
          float bump = 1.0 + 0.18 * sin(lon * 3 + seed) * cos(lat * 2) + 0.10 * sin(lon * 5 + seed * 2.3);
          float nx = cos(lat) * cos(lon), ny = -sin(lat), nz = cos(lat) * sin(lon);
          pg.fill(shade(colour, sunlight3(nx, ny, nz), 0));
          pg.vertex(nx * size * bump, ny * size * 0.6 * bump, nz * size * 0.8 * bump);
        }
      }
      pg.endShape();
    }
    pg.popStyle();
  }

  // ---- 3D jellyfish ------------------------------------------------------------
  // The bell is a dome: rings of points from the top down to the rim. Its
  // radius at a height follows a quarter sine, so it is round on top and
  // flares at the rim, and the whole dome squeezes with the pulse.
  // Glassy look: real jelly is clear, so you see it most where you look
  // through it at a slant, at the edges. Each corner is more see-through the
  // more it faces you (a "fresnel" effect):  opacity = low + high * (1 - facing).
  // Tentacles are wavy lines hanging from the rim; the wave travels down them
  // a little behind the pulse. Four frilly oral arms hang from the middle.
  // Origin = the middle of the rim. Caller sets view direction and fog.
  final int JELLY_RINGS = 7, JELLY_SEGMENTS = 18, JELLY_TENTACLE_POINTS = 12;
  final float JELLY_EDGE_ALPHA = 200, JELLY_FACE_ALPHA = 45;
  void jellyfish3D(PGraphics pg, float size, float phase, float squeeze, int bellColour, int glowColour, int tentacles) {
    float pulse = 0.5 + 0.5 * sin(phase);
    float radius = size * (0.5 - 0.10 * pulse - 0.05 * squeeze);
    float bellHeight = size * (0.34 + 0.08 * pulse);
    pg.pushStyle();
    pg.noStroke();
    int bell = fogged(bellColour), glow = fogged(glowColour);
    jellyDome(pg, radius, bellHeight, bell, 1.0);
    jellyDome(pg, radius * 0.5, bellHeight * 0.55, glow, 0.8);   // the glowing middle

    // Tentacles from the rim.
    pg.noFill();
    pg.strokeWeight(max(1.2, size * 0.012));
    for (int t = 0; t < tentacles; t++) {
      float around = TWO_PI * t / tentacles;
      float cx = cos(around), cz = sin(around);
      float length = size * (0.7 + 0.15 * sin(t * 2.3)) * (1.0 + 0.1 * (1 - pulse));
      pg.beginShape();
      for (int i = 0; i <= JELLY_TENTACLE_POINTS; i++) {
        float down = i / float(JELLY_TENTACLE_POINTS);
        float wave = size * 0.07 * down * sin(down * 6.0 - phase * 1.3 + t);
        float inward = 1.0 - 0.25 * down;                         // tentacles drift in under the bell
        pg.stroke((glow >> 16) & 0xFF, (glow >> 8) & 0xFF, glow & 0xFF, 170 * (1.0 - 0.6 * down));
        pg.vertex(cx * radius * inward - cz * wave, down * length, cz * radius * inward + cx * wave);
      }
      pg.endShape();
    }
    // Oral arms: thicker, shorter, curlier, from the middle.
    pg.strokeWeight(max(2.0, size * 0.03));
    for (int a = 0; a < 4; a++) {
      float around = HALF_PI * a + 0.4;
      pg.beginShape();
      for (int i = 0; i <= JELLY_TENTACLE_POINTS; i++) {
        float down = i / float(JELLY_TENTACLE_POINTS);
        float curl = size * 0.06 * sin(down * 9.0 - phase * 1.6 + a);
        pg.stroke((bell >> 16) & 0xFF, (bell >> 8) & 0xFF, bell & 0xFF, 150 * (1.0 - 0.5 * down));
        pg.vertex(cos(around) * (size * 0.05 + curl), down * size * 0.5, sin(around) * (size * 0.05 + curl));
      }
      pg.endShape();
    }
    pg.popStyle();
  }

  void jellyDome(PGraphics pg, float radius, float height, int colour, float opacity) {
    float red = (colour >> 16) & 0xFF, green = (colour >> 8) & 0xFF, blue = colour & 0xFF;
    for (int r = 0; r < JELLY_RINGS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int s = 0; s <= JELLY_SEGMENTS; s++) {
        for (int k = 0; k <= 1; k++) {
          float down = (r + k) / float(JELLY_RINGS);                 // 0 = top, 1 = rim
          float around = TWO_PI * s / JELLY_SEGMENTS;
          float ringRadius = radius * sin(down * HALF_PI) * (1.0 + 0.08 * down * down);
          float x = cos(around) * ringRadius, z = sin(around) * ringRadius;
          float y = -height * cos(down * HALF_PI);
          // Surface direction, from the dome's slope.
          float nx = cos(around) * cos(down * HALF_PI) / max(radius, 1);
          float ny = -sin(down * HALF_PI) / max(height, 1);
          float nz = sin(around) * cos(down * HALF_PI) / max(radius, 1);
          float len = sqrt(nx * nx + ny * ny + nz * nz) + 0.0001;
          float facing = abs((nx * viewX + ny * viewY + nz * viewZ) / len);
          float alpha = (JELLY_FACE_ALPHA + JELLY_EDGE_ALPHA * (1.0 - facing)) * opacity;
          pg.fill(red, green, blue, alpha);
          pg.vertex(x, y, z);
        }
      }
      pg.endShape();
    }
  }

  // ---- sea fan (gorgonian) ------------------------------------------------------
  // A branching tree drawn by a function that calls itself: each branch draws
  // its own segment, then starts two smaller branches at its tip, turned left
  // and right. After a few levels the tips are tiny twigs. A seed picks the
  // turn angles, so every fan grows differently. The whole fan lies in one
  // flat sheet, as real sea fans do (they grow across the current).
  final int FAN_LEVELS = 6;
  void seaFan(PGraphics pg, float size, float seed, float phase, int colour) {
    pg.pushStyle();
    pg.noStroke();
    pg.fill(lit ? shade(colour, sunlightOn(0, 0, 1), 0) : colour);
    fanBranch(pg, 0, 0, -HALF_PI, size * 0.34, size * 0.045, FAN_LEVELS, seed, phase);
    pg.popStyle();
  }

  void fanBranch(PGraphics pg, float x, float y, float angle, float length, float width, int level, float seed, float phase) {
    angle += 0.04 * sin(phase * 0.8 + level + seed);            // the whole fan sways a little
    angle += kelpLeanAmount * 0.12;                              // and rocks with the beat (adds up toward the tips)
    float endX = x + cos(angle) * length, endY = y + sin(angle) * length;
    float sideX = -sin(angle) * width * 0.5, sideY = cos(angle) * width * 0.5;
    pg.quad(x + sideX, y + sideY, x - sideX, y - sideY,
            endX - sideX * 0.7, endY - sideY * 0.7, endX + sideX * 0.7, endY + sideY * 0.7);
    if (level <= 1) return;
    float spreadLeft  = 0.30 + 0.30 * fanHash(seed + level * 3.1 + x * 0.01);
    float spreadRight = 0.30 + 0.30 * fanHash(seed + level * 7.7 + y * 0.01);
    fanBranch(pg, endX, endY, angle - spreadLeft,  length * 0.74, width * 0.68, level - 1, seed + 1.3, phase);
    fanBranch(pg, endX, endY, angle + spreadRight, length * 0.74, width * 0.68, level - 1, seed + 2.9, phase);
  }

  float fanHash(float n) {
    float v = sin(n * 12.9898) * 43758.5453;
    return v - floor(v);
  }

  // ---- tube sponges ---------------------------------------------------------------
  // A clump of upright tubes. Each tube is a cylinder lit with the 3D sun,
  // with a dark opening on top. Base on y = 0.
  final int SPONGE_SEGMENTS = 10;
  void tubeSponge(PGraphics pg, float size, float seed, int colour) {
    pg.pushStyle();
    pg.noStroke();
    int tubes = 3 + (int) (fanHash(seed) * 3);
    for (int t = 0; t < tubes; t++) {
      float ox = size * 0.35 * (fanHash(seed + t * 1.7) - 0.5);
      float oz = size * 0.35 * (fanHash(seed + t * 2.3) - 0.5);
      float tall = size * (0.5 + 0.5 * fanHash(seed + t * 3.1));
      float r = size * (0.08 + 0.05 * fanHash(seed + t * 4.7));
      pg.beginShape(TRIANGLE_STRIP);
      for (int s = 0; s <= SPONGE_SEGMENTS; s++) {
        float a = TWO_PI * s / SPONGE_SEGMENTS;
        float nx = cos(a), nz = sin(a);
        pg.fill(shade(colour, sunlight3(nx, 0, nz) * 0.85, 0));
        pg.vertex(ox + nx * r, 0, oz + nz * r);
        pg.fill(shade(colour, sunlight3(nx, -0.3, nz), 0));
        pg.vertex(ox + nx * r * 1.15, -tall, oz + nz * r * 1.15);
      }
      pg.endShape();
      pg.fill(fogged(0xFF140C08));
      pg.beginShape();
      for (int s = 0; s < SPONGE_SEGMENTS; s++) {
        float a = TWO_PI * s / SPONGE_SEGMENTS;
        pg.vertex(ox + cos(a) * r, -tall - 0.5, oz + sin(a) * r);
      }
      pg.endShape(CLOSE);
    }
    pg.popStyle();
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
      pg.fill(fogged(lerpColor(stripeColour, shellColour, shade)));
      pg.vertex(outer * cos(angle), outer * sin(angle));
      pg.vertex(inner * cos(angle), inner * sin(angle));
    }
    pg.endShape();
    // Chamber walls: one spoke every so often between the outer and inner edge.
    pg.noStroke();
    pg.fill(fogged(stripeColour), 140);
    int walls = lowDetail ? 0 : int(turns * 9);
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
      pg.fill(fogged(glowColour), 28);
      pg.arc(0, 0, width * (1 + 0.25 * g) * 2, height * (1 + 0.25 * g) * 2, PI, TWO_PI);
    }
    pg.fill(fogged(bellColour));
    pg.arc(0, 0, width * 2, height * 2, PI, TWO_PI);
    // Tentacles hang from the rim; each is a downward sine wave with its own offset.
    // Drawn as thin filled ribbons (see ribbon) so thickness stays exact.
    pg.noStroke();
    pg.fill(fogged(glowColour), 170);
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
    pg.fill(fogged(bodyColour));
    pg.beginShape();
    for (int i = 0; i < SPIRAL_POINTS; i++) {
      float angle = TWO_PI * i / SPIRAL_POINTS;
      float r = 0.5 * size * (floorRadius + (1 - floorRadius) * pow(abs(cos(arms * (angle + spin) / 2)), sharpness));
      pg.vertex(r * cos(angle), r * sin(angle));
    }
    pg.endShape(CLOSE);
    // Dots along each arm: the bumps that make the texture.
    pg.fill(fogged(dotColour));
    for (int a = 0; a < (lowDetail ? 0 : arms); a++) {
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
    float[] xs = new float[STALK_POINTS + 1];
    float[] ys = new float[STALK_POINTS + 1];
    for (int i = 0; i <= STALK_POINTS; i++) {
      float up = i / float(STALK_POINTS);
      xs[i] = kelpLean(up, height, phase, sway);
      ys[i] = -up * height;
    }
    if (lit && !lowDetail) litStalk(pg, xs, ys, max(3, height * 0.035), max(2, height * 0.015), stalkColour);
    else { pg.fill(lit ? shade(stalkColour, sunlightOn(0, 0, 1), 0) : stalkColour); ribbon(pg, xs, ys, max(3, height * 0.035), max(2, height * 0.015)); }

    float firstBladeHeight = 0.18, lastBladeHeight = 0.96;
    int bladeStep = lowDetail ? 2 : 1;
    for (int b = 0; b < GIANT_KELP_BLADES; b += bladeStep) {
      float up = lerp(firstBladeHeight, lastBladeHeight, b / float(GIANT_KELP_BLADES - 1));
      float side = (b % 2 == 0) ? 1 : -1;
      float angle = (side > 0) ? -BLADE_RAISE_ANGLE : PI + BLADE_RAISE_ANGLE;
      angle += BLADE_DRIFT * bladeFlutter * sin(phase * 1.2 + b);
      float length = height * (BLADE_LENGTH_LOW - BLADE_LENGTH_SHRINK * up);
      blade(pg, kelpLean(up, height, phase, sway), -up * height, angle, length, height * BLADE_WIDTH_FRACTION, phase + b, 0.07,
            lerpColor(stalkColour, leafColour, 0.4 + 0.6 * up), up);
    }
    // Crown: blades fanning up from the tip.
    float tipX = kelpLean(1.0, height, phase, sway);
    for (int c = 0; c < (lowDetail ? 0 : KELP_CROWN_BLADES); c++) {
      float fan = map(c, 0, KELP_CROWN_BLADES - 1, -0.7, 0.7);
      float angle = -HALF_PI + fan + BLADE_DRIFT * sin(phase * 1.1 + c * 2.0);
      blade(pg, tipX, -height, angle, height * 0.2, height * BLADE_WIDTH_FRACTION, phase + c * 1.7, 0.08,
            lerpColor(stalkColour, leafColour, 0.9), 1.0);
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
      float angle = -HALF_PI + spread + sway * 0.8 * sin(phase * 0.8 + s * 1.3) + kelpLeanAmount * 0.8;
      float length = height * (0.75 + 0.05 * (s % 3));
      blade(pg, spread * height * 0.15, 0, angle, length, height * 0.085, phase + s * 0.9, 0.16,
            lerpColor(baseColour, tipColour, 0.2 + 0.15 * (s % 3)), 0.5);
    }
    pg.popStyle();
  }

  // ---- one blade: a leaf-shaped ribbon along a curved, waving path ----------------
  // Width along the blade t (0 = base, 1 = tip):
  //     width(t) = maxWidth * sin(pi * t^0.65) * (1 + ruffle * sin(18 t + phase))
  // The sine makes it pointed at both ends and fat in the middle, the power
  // slides the fat part toward the tip, and the small fast sine ruffles the edge.
  // The path is a straight line plus a sideways sine that grows toward the tip.
  //
  // Lit: a real blade is curled, so its two halves face different ways. One
  // edge is tilted toward the sun and one away, and the midrib between them
  // faces us. The ruffle wave rocks that tilt back and forth along the blade,
  // so light ripples over it. 'heightUp' (0 = seabed, 1 = top of the plant)
  // brightens blades nearer the surface, where there is more light.
  final int BLADE_POINTS = 10;
  final float BLADE_RUFFLE = 0.18;
  final float BLADE_CURL = 0.65;            // how far each half tilts (0 = flat sheet)
  final float BLADE_DEEP_SHADE = 0.70;      // brightness at the seabed, rising to 1 at the top
  void blade(PGraphics pg, float x0, float y0, float angle, float length, float maxWidth, float phase, float waveAmount,
             int colour, float heightUp) {
    float normalX = -sin(angle), normalY = cos(angle);
    if (lit && !lowDetail) {
      litBlade(pg, x0, y0, angle, length, maxWidth, phase, waveAmount, colour, heightUp);
      return;
    }
    pg.fill(lit ? shade(colour, lerp(BLADE_DEEP_SHADE, 1.0, heightUp) * sunlightOn(0, 0, 1), 0) : colour);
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

  void litBlade(PGraphics pg, float x0, float y0, float angle, float length, float maxWidth, float phase, float waveAmount,
                int colour, float heightUp) {
    float normalX = -sin(angle), normalY = cos(angle);
    float[] edgeA = new float[2 * (BLADE_POINTS + 1)], edgeB = new float[2 * (BLADE_POINTS + 1)], mid = new float[2 * (BLADE_POINTS + 1)];
    int[] colourA = new int[BLADE_POINTS + 1], colourB = new int[BLADE_POINTS + 1], colourMid = new int[BLADE_POINTS + 1];
    for (int k = 0; k <= BLADE_POINTS; k++) {
      float t = k / float(BLADE_POINTS);
      float along = length * t;
      float wave = length * waveAmount * t * sin(t * 5.0 - phase * 1.4);
      float px = x0 + cos(angle) * along + normalX * wave;
      float py = y0 + sin(angle) * along + normalY * wave;
      float half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + BLADE_RUFFLE * sin(t * 18.0 + phase));
      edgeA[2 * k] = px - normalX * half; edgeA[2 * k + 1] = py - normalY * half;
      edgeB[2 * k] = px + normalX * half; edgeB[2 * k + 1] = py + normalY * half;
      mid[2 * k] = px; mid[2 * k + 1] = py;
      float curl = BLADE_CURL * (0.6 + 0.4 * sin(t * 7.0 - phase * 1.4));
      float facingUs = sqrt(max(0, 1.0 - curl * curl));
      float depthShade = lerp(BLADE_DEEP_SHADE, 1.0, heightUp);
      colourA[k]   = shade(colour, depthShade * sunlightOn(-normalX * curl, -normalY * curl, facingUs), 0);
      colourB[k]   = shade(colour, depthShade * sunlightOn( normalX * curl,  normalY * curl, facingUs), 0);
      colourMid[k] = shade(colour, depthShade * sunlightOn(0, 0, 1), glintOn(0, 0, 1) * 0.4);
    }
    for (int half = 0; half < 2; half++) {
      float[] edge = (half == 0) ? edgeA : edgeB;
      int[] edgeColour = (half == 0) ? colourA : colourB;
      pg.beginShape(TRIANGLE_STRIP);
      for (int k = 0; k <= BLADE_POINTS; k++) {
        pg.fill(edgeColour[k]); pg.vertex(edge[2 * k], edge[2 * k + 1]);
        pg.fill(colourMid[k]);  pg.vertex(mid[2 * k], mid[2 * k + 1]);
      }
      pg.endShape();
    }
  }

  // A kelp stalk shaded like a round rope: lit on the sun's side, dark on the
  // other, brighter toward the top.
  final int STALK_ACROSS = 4;                // bands across the stalk
  void litStalk(PGraphics pg, float[] xs, float[] ys, float startWidth, float endWidth, int colour) {
    for (int band = 0; band < STALK_ACROSS; band++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int i = 0; i < xs.length; i++) {
        float along = i / float(xs.length - 1);
        float half = 0.5 * lerp(startWidth, endWidth, along);
        float depthShade = lerp(BLADE_DEEP_SHADE, 1.0, along);
        for (int k = 0; k <= 1; k++) {
          float across = -1.0 + 2.0 * (band + k) / STALK_ACROSS;    // -1 left edge .. 1 right edge
          float facingUs = sqrt(max(0, 1.0 - across * across));
          pg.fill(shade(colour, depthShade * sunlightOn(across, 0, facingUs), glintOn(across, 0, facingUs) * 0.5));
          pg.vertex(xs[i] + across * half, ys[i]);
        }
      }
      pg.endShape();
    }
  }

  float kelpLean(float up, float height, float phase, float sway) {
    // The travelling wave, plus the whole plant leaning with the beat
    // (more at the top, like a tree in the wind).
    return sway * height * pow(up, 1.3) * sin(up * 3.0 - phase) + kelpLeanAmount * height * pow(up, 1.5);
  }

  // ---- sea urchin: a ball with a ring of spines ------------------------------
  // Spine i points straight out at angle 2 pi i / n, with a length that
  // wobbles a little with the phase so the urchin looks alive.
  void urchin(PGraphics pg, float size, float phase, int bodyColour, int spineColour) {
    int spines = 26;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(fogged(spineColour));
    for (int i = 0; i < spines; i += (lowDetail ? 2 : 1)) {
      float angle = TWO_PI * i / spines;
      float length = size * (0.5 + 0.12 * sin(i * 2.3 + phase * 0.5) + 0.15 * beat);   // spines bristle on the beat
      float halfBase = size * 0.035;
      float sideX = -sin(angle) * halfBase, sideY = cos(angle) * halfBase;
      pg.triangle(size * 0.18 * cos(angle) + sideX, size * 0.18 * sin(angle) + sideY,
                  size * 0.18 * cos(angle) - sideX, size * 0.18 * sin(angle) - sideY,
                  length * cos(angle), length * sin(angle));
    }
    pg.fill(shadeFlat(bodyColour, 0.0));
    pg.ellipse(0, 0, size * 0.42, size * 0.42);
    if (lit && !lowDetail) {
      // A ball lit from above-left: a lighter patch toward the sun and a small glint.
      pg.fill(shade(bodyColour, sunlightOn(SUN_X, SUN_Y, SUN_Z), 0));
      pg.ellipse(-size * 0.05, -size * 0.06, size * 0.26, size * 0.24);
      pg.fill(255, 255, 255, 150 * lightAmount);
      pg.ellipse(-size * 0.07, -size * 0.09, size * 0.06, size * 0.05);
    }
    pg.popStyle();
  }

  // ---- sea anemone: a stump with a crown of swaying tentacles ------------------
  // Each tentacle starts on the crown and leans by a sine of its own phase.
  void anemone(PGraphics pg, float size, float phase, int stumpColour, int tentacleColour, int tipColour) {
    int tentacles = 15;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(fogged(stumpColour));
    pg.quad(-size * 0.14, 0, size * 0.14, 0, size * 0.10, -size * 0.45, -size * 0.10, -size * 0.45);
    for (int t = 0; t < tentacles; t += (lowDetail ? 2 : 1)) {
      float across = map(t, 0, tentacles - 1, -1, 1);
      float[] xs = new float[7];
      float[] ys = new float[7];
      for (int i = 0; i < xs.length; i++) {
        float up = i / float(xs.length - 1);
        xs[i] = size * 0.10 * across + size * (0.22 * across * up * (1.0 + 0.6 * beat) + 0.05 * up * sin(phase * 1.1 + t * 0.9 + up * 3.0));   // opens on the beat
        ys[i] = -size * 0.45 - up * size * (0.45 - 0.12 * abs(across));
      }
      pg.fill(fogged(tentacleColour));
      ribbon(pg, xs, ys, size * 0.045, size * 0.015);
      if (lowDetail) continue;
      pg.fill(fogged(tipColour));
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
