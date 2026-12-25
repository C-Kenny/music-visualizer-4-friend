import { app } from './app';
import {
  CLOSE,
  HALF_PI,
  PGraphics,
  PI,
  QUAD_STRIP,
  TRIANGLE_STRIP,
  TWO_PI,
  abs,
  constrain,
  cos,
  exp,
  floor,
  int,
  lerp,
  map,
  max,
  min,
  pow,
  sin,
  sineHash,
  sqrt,
} from '../processing/index';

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
export class FishLook {
  bellyDepth = 0.3; // how tall the body is
  backBulge = 0.55; // 0 = tall back, 1 = tall belly (fraction of height above the middle line)
  noseSharp = 0.7; // higher = pointier nose (shape exponent)
  tailLength = 0.28; // tail fin length
  tailSpread = 0.3; // tail fin half-height
  swimWaves = 1.2; // how many S-bends run along the body
  stripes = 0; // number of dark stripes (0 = none)
  finHeight = 0.55; // back fin height as a fraction of body height (orca: tall)
  bodyWidth = 0.45; // 3D only: how wide the body is, as a share of its height (fish are flat-sided)
  body = 0; // colours
  belly = 0;
  fin = 0;
  constructor(depth: number, bulge: number, nose: number, tail: number, spread: number, body: number, belly: number, fin: number) {
    this.bellyDepth = depth;
    this.backBulge = bulge;
    this.noseSharp = nose;
    this.tailLength = tail;
    this.tailSpread = spread;
    this.body = body;
    this.belly = belly;
    this.fin = fin;
  }
}

export class MathSprites {
  // How many points describe each curve. More is smoother but slower.
  readonly BODY_POINTS = 22;
  readonly STRIPE_HALF_WIDTH = 0.01; // half the width of a fish stripe, as a share of its length
  readonly STRIPE_ALPHA = 70;
  readonly STRIPE_FIRST = 0.18; // where along the body the stripes start and how far they spread
  readonly STRIPE_SPAN = 0.6;
  readonly SPIRAL_POINTS = 90;
  readonly TENTACLE_POINTS = 10;
  readonly STALK_POINTS = 16;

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
  lit = false;
  lowDetail = false; // far away: fewer parts, flat colour (much cheaper)

  // Music, set by the scene each frame (all optional, 0 = still).
  beat = 0; // 1 on a beat, fading to 0: urchins bristle, anemones open
  kelpLeanAmount = 0; // the beat-to-beat rocking of kelp and fans, as a share of their height (+ or -)
  bladeFlutter = 1; // how much kelp blades flap (highs raise it)
  lightAmount = 1.0; // 0..1 sunlight reaching this creature
  fogColour = 0xff000000 | 0;
  fogAmount = 0; // 0 = clear, 1 = lost in the water colour

  readonly AMBIENT = 0.5;

  readonly DIFFUSE = 0.8;

  readonly GLINT = 0.55;

  readonly GLINT_SHARPNESS = 22;
  // The sun: above, slightly to the left, and a little toward the viewer.
  readonly SUN_X = -0.3;
  readonly SUN_Y = -0.78;
  readonly SUN_Z = 0.55;
  // Halfway between the sun direction and the viewer (0, 0, 1); the glint peaks
  // where a surface faces this way.
  readonly GLINT_LENGTH = sqrt(this.SUN_X * this.SUN_X + this.SUN_Y * this.SUN_Y + (this.SUN_Z + 1.0) * (this.SUN_Z + 1.0));
  readonly GLINT_X = this.SUN_X / this.GLINT_LENGTH;
  readonly GLINT_Y = this.SUN_Y / this.GLINT_LENGTH;
  readonly GLINT_Z = (this.SUN_Z + 1.0) / this.GLINT_LENGTH;

  sunlightOn(nx: number, ny: number, nz: number): number {
    return this.AMBIENT + this.DIFFUSE * this.lightAmount * max(0, nx * this.SUN_X + ny * this.SUN_Y + nz * this.SUN_Z);
  }
  glintOn(nx: number, ny: number, nz: number): number {
    return this.GLINT * this.lightAmount * pow(max(0, nx * this.GLINT_X + ny * this.GLINT_Y + nz * this.GLINT_Z), this.GLINT_SHARPNESS);
  }

  // A colour made brighter or darker, then a glint of white, then the fog.
  shade(colour: number, brightness: number, glint: number): number {
    const a = (colour >>> 24) & 0xff;
    let r = min(255, ((colour >> 16) & 0xff) * brightness);
    let g = min(255, ((colour >> 8) & 0xff) * brightness);
    let b = min(255, (colour & 0xff) * brightness);
    r += (255 - r) * glint;
    g += (255 - g) * glint;
    b += (255 - b) * glint;
    const out = (a << 24) | (int(r) << 16) | (int(g) << 8) | int(b);
    return this.fogAmount > 0 ? app.g.lerpColor(out, this.fogColour, this.fogAmount) : out;
  }
  // A colour faded toward the water by the current fog, nothing else.
  fogged(colour: number): number {
    if (this.fogAmount <= 0) return colour;
    const a = (colour & 0xff000000) | 0;
    return a | (app.g.lerpColor(colour | 0xff000000 | 0, this.fogColour, this.fogAmount) & 0x00ffffff);
  }

  // Shade for a surface facing the viewer at an angle (used for fins and flat parts).
  shadeFlat(colour: number, facingUp: number): number {
    if (!this.lit) return colour;
    return this.shade(colour, this.sunlightOn(0, -facingUp, sqrt(max(0, 1 - facingUp * facingUp))), 0);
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
  readonly BODY_ROWS = 6; // bands from back to belly when lit
  readonly COUNTERSHADE_FROM = 0.05; // where the dark back turns into the pale belly (v)
  readonly COUNTERSHADE_TO = 0.6;
  readonly TAIL_ROOT_U = 0.84; // the tail grows out of the body this far along
  readonly TAIL_ROOT_THICKNESS = 0.8; // share of the body's height the tail root covers
  readonly TAIL_NOTCH = 0.6; // how deep the fork in the tail is (share of tail length)
  readonly BACK_FIN_START = 0.26; // where the back fin sits along the body
  readonly BACK_FIN_END = 0.54;
  readonly BACK_FIN_TIP = 0.82; // where its tip leans, as a share from start to end
  readonly FIN_ROOT_SINK = 0.35; // fin roots sit this share of the body height inside the body
  readonly BACK_FIN_BASE_POINTS = 6;
  readonly SIDE_FIN_U = 0.3; // the little fin behind the gill
  readonly SIDE_FIN_LENGTH = 0.13;
  readonly SIDE_FIN_WIDTH = 0.045;
  readonly SIDE_FIN_ANGLE = 0.55; // radians back-and-down, and how far it flaps
  readonly SIDE_FIN_FLAP = 0.3;
  readonly SIDE_FIN_ALPHA = 190;

  fishTop(look: FishLook, size: number, u: number): number {
    return size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * (1.0 - look.backBulge) * 2;
  }
  fishBottom(look: FishLook, size: number, u: number): number {
    return size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * look.backBulge * 2;
  }

  fish(pg: PGraphics, look: FishLook, size: number, phase: number, effort: number): void {
    const amplitude = size * (0.04 + 0.05 * effort);
    pg.pushStyle();
    pg.noStroke();

    this.fishTail(pg, look, size, phase, amplitude);
    this.fishBackFin(pg, look, size, phase, amplitude);
    if (this.lit) this.fishBodyLit(pg, look, size, phase, amplitude);
    else this.fishBodyFlat(pg, look, size, phase, amplitude);

    // Stripes: darker bands across the body at even spacing. Drawn as thin
    // filled bars, not stroked lines: thick lines on a mirrored sprite can
    // smear across the screen in this renderer.
    const topShare = 1.0 - look.backBulge;
    if (look.stripes > 0) {
      const halfBar = max(0.5, size * this.STRIPE_HALF_WIDTH);
      pg.fill(0, this.STRIPE_ALPHA);
      for (let s = 1; s <= look.stripes; s++) {
        const u = this.STRIPE_FIRST + (this.STRIPE_SPAN * s) / (look.stripes + 1.0);
        const h = size * look.bellyDepth * sin(PI * pow(u, look.noseSharp)) * 0.9;
        const x = size * (u - 0.5);
        const y = this.bend(u, amplitude, look.swimWaves, phase);
        pg.quad(
          x - halfBar,
          y - h * topShare,
          x + halfBar,
          y - h * topShare,
          x + halfBar,
          y + h * look.backBulge,
          x - halfBar,
          y + h * look.backBulge,
        );
      }
    }

    this.fishSideFin(pg, look, size, phase, amplitude);

    // Eye: a white dot with a dark centre near the nose, and a glint when lit.
    const eyeY = this.bend(0.1, amplitude, look.swimWaves, phase) - size * look.bellyDepth * 0.15;
    const eyeX = size * (0.1 - 0.5);
    pg.fill(this.shadeFlat(0xffffffff | 0, 0.3));
    pg.ellipse(eyeX, eyeY, size * 0.07, size * 0.07);
    pg.fill(10);
    pg.ellipse(eyeX - size * 0.01, eyeY, size * 0.035, size * 0.035);
    if (this.lit) {
      pg.fill(255, 255, 255, 220 * this.lightAmount);
      pg.ellipse(eyeX - size * 0.018, eyeY - size * 0.012, size * 0.014, size * 0.014);
    }
    pg.popStyle();
  }

  // Tail fin: a forked fan. Its root starts inside the body, as tall as the
  // body is there, so it is always joined on.
  fishTail(pg: PGraphics, look: FishLook, size: number, phase: number, amplitude: number): void {
    const rootX = size * (this.TAIL_ROOT_U - 0.5);
    const rootY = this.bend(this.TAIL_ROOT_U, amplitude, look.swimWaves, phase);
    const rootUp = this.fishTop(look, size, this.TAIL_ROOT_U) * this.TAIL_ROOT_THICKNESS;
    const rootDown = this.fishBottom(look, size, this.TAIL_ROOT_U) * this.TAIL_ROOT_THICKNESS;
    const tailBend = this.bend(1.0, amplitude, look.swimWaves, phase);
    const flap = sin(phase - look.swimWaves * TWO_PI) * 0.5;
    const tipX = size * (0.5 + look.tailLength);
    const spread = size * look.tailSpread;
    const rootColour = this.shadeFlat(look.fin, 0.0);
    const tipColour = this.shadeFlat(look.fin, 0.4);
    pg.beginShape();
    pg.fill(rootColour);
    pg.vertex(rootX, rootY - rootUp);
    pg.fill(tipColour);
    pg.vertex(tipX, tailBend - spread * (1.0 - flap));
    pg.fill(rootColour);
    pg.vertex(size * (0.5 + look.tailLength * this.TAIL_NOTCH), tailBend);
    pg.fill(tipColour);
    pg.vertex(tipX, tailBend + spread * (1.0 + flap));
    pg.fill(rootColour);
    pg.vertex(rootX, rootY + rootDown);
    pg.endShape(CLOSE);
  }

  // Back fin: its base follows the curve of the back (sunk a little inside),
  // its leading edge bows out and its trailing edge curves in.
  fishBackFin(pg: PGraphics, look: FishLook, size: number, phase: number, amplitude: number): void {
    const tipU = lerp(this.BACK_FIN_START, this.BACK_FIN_END, this.BACK_FIN_TIP);
    const tipX = size * (tipU - 0.5);
    const tipY =
      this.bend(tipU, amplitude, look.swimWaves, phase) - this.fishTop(look, size, tipU) - size * look.bellyDepth * look.finHeight;
    const baseX: Float32Array = new Float32Array(this.BACK_FIN_BASE_POINTS);
    const baseY: Float32Array = new Float32Array(this.BACK_FIN_BASE_POINTS);
    for (let i = 0; i < this.BACK_FIN_BASE_POINTS; i++) {
      const u = lerp(this.BACK_FIN_START, this.BACK_FIN_END, i / (this.BACK_FIN_BASE_POINTS - 1));
      baseX[i] = size * (u - 0.5);
      baseY[i] = this.bend(u, amplitude, look.swimWaves, phase) - this.fishTop(look, size, u) * (1.0 - this.FIN_ROOT_SINK);
    }
    const last = this.BACK_FIN_BASE_POINTS - 1;
    const baseColour = this.shadeFlat(look.fin, 0.2);
    const tipColour = this.shadeFlat(look.fin, 0.9);
    pg.beginShape();
    pg.fill(baseColour);
    for (let i = 0; i <= last; i++) pg.vertex(baseX[i], baseY[i]);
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
  fishSideFin(pg: PGraphics, look: FishLook, size: number, phase: number, amplitude: number): void {
    const rootX = size * (this.SIDE_FIN_U - 0.5);
    const rootY = this.bend(this.SIDE_FIN_U, amplitude, look.swimWaves, phase) + this.fishBottom(look, size, this.SIDE_FIN_U) * 0.15;
    const angle = this.SIDE_FIN_ANGLE + this.SIDE_FIN_FLAP * sin(phase * 2.0);
    const dirX = cos(angle); // pointing back (+x) and down (+y)
    const dirY = sin(angle);
    const sideX = -dirY;
    const sideY = dirX;
    const length = size * this.SIDE_FIN_LENGTH;
    const width = size * this.SIDE_FIN_WIDTH;
    const c = this.shadeFlat(look.fin, 0.5);
    pg.fill((c & 0x00ffffff) | (int(this.SIDE_FIN_ALPHA) << 24));
    pg.beginShape();
    pg.vertex(rootX, rootY);
    pg.vertex(rootX + dirX * length * 0.5 + sideX * width, rootY + dirY * length * 0.5 + sideY * width);
    pg.vertex(rootX + dirX * length, rootY + dirY * length);
    pg.vertex(rootX + dirX * length * 0.5 - sideX * width * 0.4, rootY + dirY * length * 0.5 - sideY * width * 0.4);
    pg.endShape(CLOSE);
  }

  // Flat look: one body colour, a paler belly laid over it.
  fishBodyFlat(pg: PGraphics, look: FishLook, size: number, phase: number, amplitude: number): void {
    pg.fill(look.body);
    pg.beginShape();
    for (let i = 0; i <= this.BODY_POINTS; i++) {
      const u = i / this.BODY_POINTS;
      pg.vertex(size * (u - 0.5), this.bend(u, amplitude, look.swimWaves, phase) - this.fishTop(look, size, u));
    }
    for (let i = this.BODY_POINTS; i >= 0; i--) {
      const u = i / this.BODY_POINTS;
      pg.vertex(size * (u - 0.5), this.bend(u, amplitude, look.swimWaves, phase) + this.fishBottom(look, size, u));
    }
    pg.endShape(CLOSE);

    pg.fill(look.belly);
    pg.beginShape();
    for (let i = 0; i <= this.BODY_POINTS; i++) {
      const u = i / this.BODY_POINTS;
      pg.vertex(size * (u - 0.5), this.bend(u, amplitude, look.swimWaves, phase) + size * look.bellyDepth * 0.15 * sin(PI * u));
    }
    for (let i = this.BODY_POINTS; i >= 0; i--) {
      const u = i / this.BODY_POINTS;
      pg.vertex(size * (u - 0.5), this.bend(u, amplitude, look.swimWaves, phase) + this.fishBottom(look, size, u) * 0.95);
    }
    pg.endShape(CLOSE);
  }

  // Lit look: the body in bands from back to belly, each point coloured by
  // how it faces the sun. Dark back fading to a pale belly (countershading,
  // the real colouring of most fish), bright on top, a glint along the upper flank.
  fishBodyLit(pg: PGraphics, look: FishLook, size: number, phase: number, amplitude: number): void {
    const rowColour: Int32Array = new Int32Array(this.BODY_ROWS + 1);
    for (let r = 0; r <= this.BODY_ROWS; r++) {
      const v = -1.0 + (2.0 * r) / this.BODY_ROWS;
      const facingUs = sqrt(max(0, 1.0 - v * v));
      let countershade = constrain((v - this.COUNTERSHADE_FROM) / (this.COUNTERSHADE_TO - this.COUNTERSHADE_FROM), 0, 1);
      countershade = countershade * countershade * (3 - 2 * countershade);
      const base = app.g.lerpColor(look.body, look.belly, countershade);
      rowColour[r] = this.shade(base, this.sunlightOn(0, v, facingUs), this.glintOn(0, v, facingUs));
    }
    for (let r = 0; r < this.BODY_ROWS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let i = 0; i <= this.BODY_POINTS; i++) {
        const u = i / this.BODY_POINTS;
        const x = size * (u - 0.5);
        const centre = this.bend(u, amplitude, look.swimWaves, phase);
        const up = this.fishTop(look, size, u);
        const down = this.fishBottom(look, size, u);
        for (let k = 0; k <= 1; k++) {
          const v = -1.0 + (2.0 * (r + k)) / this.BODY_ROWS;
          pg.fill(rowColour[r + k]);
          pg.vertex(x, centre + (v < 0 ? v * up : v * down));
        }
      }
      pg.endShape();
    }
  }

  bend(u: number, amplitude: number, waves: number, phase: number): number {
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
  readonly RING_POINTS = 12; // corners round each cross-section
  // The sun in 3D world space (y is down, so "up" is negative y).
  readonly SUN3_X = -0.33;
  readonly SUN3_Y = -0.88;
  readonly SUN3_Z = 0.34;
  readonly STRIPE_DARKEN_3D = 0.35;
  readonly STRIPE_SPREAD_3D = 0.03;
  readonly FIN_TWO_SIDED_LIGHT = 0.8; // fins are thin: lit from whichever side faces the sun
  viewX = 0; // unit direction from the creature to the camera
  viewY = 0;
  viewZ = 1;

  // Turn a direction by the fish's pitch (about z) then its heading (about y).
  // Same order as the rotateY(yaw) then rotateZ(pitch) applied before drawing.
  turned: Float32Array = new Float32Array(3);
  cosRoll = 1; // the fish's roll (set by fish3D)
  sinRoll = 0;
  turn(x: number, y: number, z: number, cosYaw: number, sinYaw: number, cosPitch: number, sinPitch: number): void {
    // Roll first (about the body's length), then pitch, then heading.
    const ry = y * this.cosRoll - z * this.sinRoll;
    const rz = y * this.sinRoll + z * this.cosRoll;
    y = ry;
    z = rz;
    const px = x * cosPitch - y * sinPitch;
    const py = x * sinPitch + y * cosPitch;
    this.turned[0] = px * cosYaw + z * sinYaw;
    this.turned[1] = py;
    this.turned[2] = -px * sinYaw + z * cosYaw;
  }

  sunlight3(nx: number, ny: number, nz: number): number {
    return this.AMBIENT + this.DIFFUSE * this.lightAmount * max(0, nx * this.SUN3_X + ny * this.SUN3_Y + nz * this.SUN3_Z);
  }
  glint3(nx: number, ny: number, nz: number): number {
    const hx = this.SUN3_X + this.viewX;
    const hy = this.SUN3_Y + this.viewY;
    const hz = this.SUN3_Z + this.viewZ;
    const len = sqrt(hx * hx + hy * hy + hz * hz) + 0.0001;
    return this.GLINT * this.lightAmount * pow(max(0, (nx * hx + ny * hy + nz * hz) / len), this.GLINT_SHARPNESS);
  }
  // A thin flat part (fin) whose face points along local z.
  shadeFin3(colour: number, cosYaw: number, sinYaw: number, cosPitch: number, sinPitch: number): number {
    this.turn(0, 0, 1, cosYaw, sinYaw, cosPitch, sinPitch);
    const facing = abs(this.turned[0] * this.SUN3_X + this.turned[1] * this.SUN3_Y + this.turned[2] * this.SUN3_Z);
    return this.shade(colour, this.AMBIENT + this.DIFFUSE * this.lightAmount * this.FIN_TWO_SIDED_LIGHT * facing, 0);
  }

  // roll: tipping over sideways (radians). Schooling fish flash their silver sides this way.
  fish3D(pg: PGraphics, look: FishLook, size: number, phase: number, effort: number, yaw: number, pitch: number, roll: number = 0): void {
    const amplitude = size * (0.04 + 0.05 * effort);
    const cosYaw = cos(yaw);
    const sinYaw = sin(yaw);
    const cosPitch = cos(pitch);
    const sinPitch = sin(pitch);
    this.cosRoll = cos(roll);
    this.sinRoll = sin(roll);
    pg.pushMatrix();
    pg.pushStyle();
    pg.noStroke();
    pg.rotateY(yaw);
    pg.rotateZ(pitch);
    pg.rotateX(roll);

    // Body: strips between neighbouring cross-sections.
    const prevY: Float32Array = new Float32Array(this.RING_POINTS + 1);
    const prevZ: Float32Array = new Float32Array(this.RING_POINTS + 1);
    const prevColour: Int32Array = new Int32Array(this.RING_POINTS + 1);
    const ringY: Float32Array = new Float32Array(this.RING_POINTS + 1);
    const ringZ: Float32Array = new Float32Array(this.RING_POINTS + 1);
    const ringColour: Int32Array = new Int32Array(this.RING_POINTS + 1);
    let prevX = 0;
    const step = 1.0 / this.BODY_POINTS;
    for (let i = 0; i <= this.BODY_POINTS; i++) {
      const u = i * step;
      const x = size * (u - 0.5);
      const sideways = this.bend(u, amplitude, look.swimWaves, phase);
      const up = this.fishTop(look, size, u);
      const down = this.fishBottom(look, size, u);
      const halfWidth = (up + down) * 0.5 * look.bodyWidth;
      // How fast the body thickens here: tilts the normals toward the nose or tail.
      const uAhead = min(1, u + step);
      const uBehind = max(0, u - step);
      const thickAhead = this.fishTop(look, size, uAhead) + this.fishBottom(look, size, uAhead);
      const thickBehind = this.fishTop(look, size, uBehind) + this.fishBottom(look, size, uBehind);
      const slope = (0.5 * (thickAhead - thickBehind)) / (size * (uAhead - uBehind) + 0.0001);
      let stripeDark = 0;
      for (let s = 1; s <= look.stripes; s++) {
        const stripeU = this.STRIPE_FIRST + (this.STRIPE_SPAN * s) / (look.stripes + 1.0);
        const d = (u - stripeU) / this.STRIPE_SPREAD_3D;
        stripeDark = max(stripeDark, exp(-d * d));
      }
      for (let k = 0; k <= this.RING_POINTS; k++) {
        const a = (TWO_PI * k) / this.RING_POINTS;
        const v = sin(a); // v: -1 top, +1 belly
        const across = cos(a);
        const radiusY = v < 0 ? up : down;
        ringY[k] = v * radiusY;
        ringZ[k] = sideways + across * halfWidth;
        const nx = -slope;
        const ny = v / max(radiusY, 0.5);
        const nz = across / max(halfWidth, 0.5);
        const len = sqrt(nx * nx + ny * ny + nz * nz) + 0.0001;
        this.turn(nx / len, ny / len, nz / len, cosYaw, sinYaw, cosPitch, sinPitch);
        let countershade = constrain((v - this.COUNTERSHADE_FROM) / (this.COUNTERSHADE_TO - this.COUNTERSHADE_FROM), 0, 1);
        countershade = countershade * countershade * (3 - 2 * countershade);
        const brightness = this.sunlight3(this.turned[0], this.turned[1], this.turned[2]) * (1.0 - this.STRIPE_DARKEN_3D * stripeDark);
        ringColour[k] = this.shade(
          app.g.lerpColor(look.body, look.belly, countershade),
          brightness,
          this.glint3(this.turned[0], this.turned[1], this.turned[2]),
        );
      }
      if (i > 0) {
        pg.beginShape(TRIANGLE_STRIP);
        for (let k = 0; k <= this.RING_POINTS; k++) {
          pg.fill(prevColour[k]);
          pg.vertex(prevX, prevY[k], prevZ[k]);
          pg.fill(ringColour[k]);
          pg.vertex(x, ringY[k], ringZ[k]);
        }
        pg.endShape();
      }
      prevX = x;
      for (let k = 0; k <= this.RING_POINTS; k++) {
        prevY[k] = ringY[k];
        prevZ[k] = ringZ[k];
        prevColour[k] = ringColour[k];
      }
    }

    const finColour = this.shadeFin3(look.fin, cosYaw, sinYaw, cosPitch, sinPitch);

    // Tail fin: upright, rooted inside the body.
    const rootX = size * (this.TAIL_ROOT_U - 0.5);
    const rootZ = this.bend(this.TAIL_ROOT_U, amplitude, look.swimWaves, phase);
    const rootUp = this.fishTop(look, size, this.TAIL_ROOT_U) * this.TAIL_ROOT_THICKNESS;
    const rootDown = this.fishBottom(look, size, this.TAIL_ROOT_U) * this.TAIL_ROOT_THICKNESS;
    const tailZ = this.bend(1.0, amplitude, look.swimWaves, phase) * 1.6;
    const flap = sin(phase - look.swimWaves * TWO_PI) * 0.5;
    const tipX = size * (0.5 + look.tailLength);
    const spread = size * look.tailSpread;
    pg.fill(finColour);
    pg.beginShape();
    pg.vertex(rootX, -rootUp, rootZ);
    pg.vertex(tipX, -spread * (1.0 - 0.3 * flap), tailZ);
    pg.vertex(size * (0.5 + look.tailLength * this.TAIL_NOTCH), 0, tailZ * 0.8);
    pg.vertex(tipX, spread * (1.0 + 0.3 * flap), tailZ);
    pg.vertex(rootX, rootDown, rootZ);
    pg.endShape(CLOSE);

    // Back fin: base along the top of the back, sunk inside.
    const tipU = lerp(this.BACK_FIN_START, this.BACK_FIN_END, this.BACK_FIN_TIP);
    const finTipX = size * (tipU - 0.5);
    const finTipY = -this.fishTop(look, size, tipU) - size * look.bellyDepth * look.finHeight;
    const finTipZ = this.bend(tipU, amplitude, look.swimWaves, phase);
    pg.beginShape();
    let firstX = 0;
    let firstY = 0;
    let lastX = 0;
    let lastY = 0;
    for (let i = 0; i < this.BACK_FIN_BASE_POINTS; i++) {
      const u = lerp(this.BACK_FIN_START, this.BACK_FIN_END, i / (this.BACK_FIN_BASE_POINTS - 1));
      const bx = size * (u - 0.5);
      const by = -this.fishTop(look, size, u) * (1.0 - this.FIN_ROOT_SINK);
      if (i === 0) {
        firstX = bx;
        firstY = by;
      }
      lastX = bx;
      lastY = by;
      pg.vertex(bx, by, this.bend(u, amplitude, look.swimWaves, phase));
    }
    pg.vertex(lerp(lastX, finTipX, 0.5) - size * 0.02, lerp(lastY, finTipY, 0.5), finTipZ);
    pg.vertex(finTipX, finTipY, finTipZ);
    pg.vertex(lerp(firstX, finTipX, 0.55) - size * 0.03, lerp(firstY, finTipY, 0.55), finTipZ);
    pg.endShape(CLOSE);

    // Side fins: one each side, sweeping back, down and out, flapping.
    const sideU = this.SIDE_FIN_U;
    const sideX = size * (sideU - 0.5);
    const sideY = this.fishBottom(look, size, sideU) * 0.15;
    const sideZ = this.bend(sideU, amplitude, look.swimWaves, phase);
    const sideHalfWidth = (this.fishTop(look, size, sideU) + this.fishBottom(look, size, sideU)) * 0.5 * look.bodyWidth;
    const length = size * this.SIDE_FIN_LENGTH;
    const width = size * this.SIDE_FIN_WIDTH;
    const finSpread = 0.5 + 0.3 * sin(phase * 2.0);
    pg.fill((finColour & 0x00ffffff) | (int(this.SIDE_FIN_ALPHA) << 24));
    for (let side = -1; side <= 1; side += 2) {
      const baseZ = sideZ + side * sideHalfWidth * 0.8;
      pg.beginShape();
      pg.vertex(sideX, sideY, baseZ);
      pg.vertex(sideX + length * 0.5, sideY + width, baseZ + side * length * finSpread * 0.5);
      pg.vertex(sideX + length, sideY + length * 0.3, baseZ + side * length * finSpread);
      pg.vertex(sideX + length * 0.6, sideY - width * 0.4, baseZ + side * length * finSpread * 0.6);
      pg.endShape(CLOSE);
    }

    // Eyes: a disc on each side, with a dark pupil just outside it.
    const eyeU = 0.1;
    const eyeX = size * (eyeU - 0.5);
    const eyeY = -size * look.bellyDepth * 0.15;
    const eyeZ = this.bend(eyeU, amplitude, look.swimWaves, phase);
    const eyeHalfWidth = (this.fishTop(look, size, eyeU) + this.fishBottom(look, size, eyeU)) * 0.5 * look.bodyWidth;
    for (let side = -1; side <= 1; side += 2) {
      const z = eyeZ + side * (eyeHalfWidth + size * 0.004);
      pg.fill(this.shade(0xffffffff | 0, this.sunlight3(0, 0, 1), 0));
      pg.beginShape();
      for (let k = 0; k < 10; k++) {
        const a = (TWO_PI * k) / 10;
        pg.vertex(eyeX + size * 0.035 * cos(a), eyeY + size * 0.035 * sin(a), z);
      }
      pg.endShape(CLOSE);
      pg.fill(this.fogged(0xff0a0a0a | 0));
      pg.beginShape();
      for (let k = 0; k < 8; k++) {
        const a = (TWO_PI * k) / 8;
        pg.vertex(eyeX - size * 0.008 + size * 0.018 * cos(a), eyeY + size * 0.018 * sin(a), z + side * size * 0.003);
      }
      pg.endShape(CLOSE);
    }

    pg.popStyle();
    pg.popMatrix();
    this.cosRoll = 1;
    this.sinRoll = 0;
  }

  // A boulder: a squashed ball whose radius is bumped by a few sines, so each
  // one is lumpy in its own way. Shaded with the 3D sun. Base sits on y = 0.
  readonly BOULDER_RINGS = 7;
  readonly BOULDER_SEGMENTS = 12;
  boulder(pg: PGraphics, size: number, seed: number, colour: number): void {
    pg.pushStyle();
    pg.noStroke();
    const rings = this.lowDetail ? 3 : this.BOULDER_RINGS;
    const segments = this.lowDetail ? 7 : this.BOULDER_SEGMENTS;
    for (let r = 0; r < rings; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let s = 0; s <= segments; s++) {
        for (let k = 0; k <= 1; k++) {
          const lat = (HALF_PI * (r + k)) / rings; // 0 = around the base, pi/2 = top
          const lon = (TWO_PI * s) / segments;
          const bump = 1.0 + 0.18 * sin(lon * 3 + seed) * cos(lat * 2) + 0.1 * sin(lon * 5 + seed * 2.3);
          const nx = cos(lat) * cos(lon);
          const ny = -sin(lat);
          const nz = cos(lat) * sin(lon);
          pg.fill(this.shade(colour, this.sunlight3(nx, ny, nz), 0));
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
  readonly JELLY_RINGS = 7;
  readonly JELLY_SEGMENTS = 18;
  readonly JELLY_TENTACLE_POINTS = 12;
  readonly JELLY_EDGE_ALPHA = 200;
  readonly JELLY_FACE_ALPHA = 45;
  jellyfish3D(
    pg: PGraphics,
    size: number,
    phase: number,
    squeeze: number,
    bellColour: number,
    glowColour: number,
    tentacles: number,
  ): void {
    const pulse = 0.5 + 0.5 * sin(phase);
    const radius = size * (0.5 - 0.1 * pulse - 0.05 * squeeze);
    const bellHeight = size * (0.34 + 0.08 * pulse);
    pg.pushStyle();
    pg.noStroke();
    const bell = this.fogged(bellColour);
    const glow = this.fogged(glowColour);
    this.jellyDome(pg, radius, bellHeight, bell, 1.0);
    this.jellyDome(pg, radius * 0.5, bellHeight * 0.55, glow, 0.8); // the glowing middle

    // Tentacles from the rim.
    pg.noFill();
    pg.strokeWeight(max(1.2, size * 0.012));
    for (let t = 0; t < tentacles; t++) {
      const around = (TWO_PI * t) / tentacles;
      const cx = cos(around);
      const cz = sin(around);
      const length = size * (0.7 + 0.15 * sin(t * 2.3)) * (1.0 + 0.1 * (1 - pulse));
      pg.beginShape();
      for (let i = 0; i <= this.JELLY_TENTACLE_POINTS; i++) {
        const down = i / this.JELLY_TENTACLE_POINTS;
        const wave = size * 0.07 * down * sin(down * 6.0 - phase * 1.3 + t);
        const inward = 1.0 - 0.25 * down; // tentacles drift in under the bell
        pg.stroke((glow >> 16) & 0xff, (glow >> 8) & 0xff, glow & 0xff, 170 * (1.0 - 0.6 * down));
        pg.vertex(cx * radius * inward - cz * wave, down * length, cz * radius * inward + cx * wave);
      }
      pg.endShape();
    }
    // Oral arms: thicker, shorter, curlier, from the middle.
    pg.strokeWeight(max(2.0, size * 0.03));
    for (let a = 0; a < 4; a++) {
      const around = HALF_PI * a + 0.4;
      pg.beginShape();
      for (let i = 0; i <= this.JELLY_TENTACLE_POINTS; i++) {
        const down = i / this.JELLY_TENTACLE_POINTS;
        const curl = size * 0.06 * sin(down * 9.0 - phase * 1.6 + a);
        pg.stroke((bell >> 16) & 0xff, (bell >> 8) & 0xff, bell & 0xff, 150 * (1.0 - 0.5 * down));
        pg.vertex(cos(around) * (size * 0.05 + curl), down * size * 0.5, sin(around) * (size * 0.05 + curl));
      }
      pg.endShape();
    }
    pg.popStyle();
  }

  jellyDome(pg: PGraphics, radius: number, height: number, colour: number, opacity: number): void {
    const red = (colour >> 16) & 0xff;
    const green = (colour >> 8) & 0xff;
    const blue = colour & 0xff;
    for (let r = 0; r < this.JELLY_RINGS; r++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let s = 0; s <= this.JELLY_SEGMENTS; s++) {
        for (let k = 0; k <= 1; k++) {
          const down = (r + k) / this.JELLY_RINGS; // 0 = top, 1 = rim
          const around = (TWO_PI * s) / this.JELLY_SEGMENTS;
          const ringRadius = radius * sin(down * HALF_PI) * (1.0 + 0.08 * down * down);
          const x = cos(around) * ringRadius;
          const z = sin(around) * ringRadius;
          const y = -height * cos(down * HALF_PI);
          // Surface direction, from the dome's slope.
          const nx = (cos(around) * cos(down * HALF_PI)) / max(radius, 1);
          const ny = -sin(down * HALF_PI) / max(height, 1);
          const nz = (sin(around) * cos(down * HALF_PI)) / max(radius, 1);
          const len = sqrt(nx * nx + ny * ny + nz * nz) + 0.0001;
          const facing = abs((nx * this.viewX + ny * this.viewY + nz * this.viewZ) / len);
          const alpha = (this.JELLY_FACE_ALPHA + this.JELLY_EDGE_ALPHA * (1.0 - facing)) * opacity;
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
  readonly FAN_LEVELS = 6;
  seaFan(pg: PGraphics, size: number, seed: number, phase: number, colour: number): void {
    pg.pushStyle();
    pg.noStroke();
    pg.fill(this.lit ? this.shade(colour, this.sunlightOn(0, 0, 1), 0) : colour);
    this.fanBranch(pg, 0, 0, -HALF_PI, size * 0.34, size * 0.045, this.FAN_LEVELS, seed, phase);
    pg.popStyle();
  }

  fanBranch(
    pg: PGraphics,
    x: number,
    y: number,
    angle: number,
    length: number,
    width: number,
    level: number,
    seed: number,
    phase: number,
  ): void {
    angle += 0.04 * sin(phase * 0.8 + level + seed); // the whole fan sways a little
    angle += this.kelpLeanAmount * 0.12; // and rocks with the beat (adds up toward the tips)
    const endX = x + cos(angle) * length;
    const endY = y + sin(angle) * length;
    const sideX = -sin(angle) * width * 0.5;
    const sideY = cos(angle) * width * 0.5;
    pg.quad(x + sideX, y + sideY, x - sideX, y - sideY, endX - sideX * 0.7, endY - sideY * 0.7, endX + sideX * 0.7, endY + sideY * 0.7);
    if (level <= 1) return;
    const spreadLeft = 0.3 + 0.3 * this.fanHash(seed + level * 3.1 + x * 0.01);
    const spreadRight = 0.3 + 0.3 * this.fanHash(seed + level * 7.7 + y * 0.01);
    this.fanBranch(pg, endX, endY, angle - spreadLeft, length * 0.74, width * 0.68, level - 1, seed + 1.3, phase);
    this.fanBranch(pg, endX, endY, angle + spreadRight, length * 0.74, width * 0.68, level - 1, seed + 2.9, phase);
  }

  fanHash(n: number): number {
    return sineHash(n);
  }

  // ---- tube sponges ---------------------------------------------------------------
  // A clump of upright tubes. Each tube is a cylinder lit with the 3D sun,
  // with a dark opening on top. Base on y = 0.
  readonly SPONGE_SEGMENTS = 10;
  tubeSponge(pg: PGraphics, size: number, seed: number, colour: number): void {
    pg.pushStyle();
    pg.noStroke();
    const tubes = 3 + int(this.fanHash(seed) * 3);
    for (let t = 0; t < tubes; t++) {
      const ox = size * 0.35 * (this.fanHash(seed + t * 1.7) - 0.5);
      const oz = size * 0.35 * (this.fanHash(seed + t * 2.3) - 0.5);
      const tall = size * (0.5 + 0.5 * this.fanHash(seed + t * 3.1));
      const r = size * (0.08 + 0.05 * this.fanHash(seed + t * 4.7));
      pg.beginShape(TRIANGLE_STRIP);
      for (let s = 0; s <= this.SPONGE_SEGMENTS; s++) {
        const a = (TWO_PI * s) / this.SPONGE_SEGMENTS;
        const nx = cos(a);
        const nz = sin(a);
        pg.fill(this.shade(colour, this.sunlight3(nx, 0, nz) * 0.85, 0));
        pg.vertex(ox + nx * r, 0, oz + nz * r);
        pg.fill(this.shade(colour, this.sunlight3(nx, -0.3, nz), 0));
        pg.vertex(ox + nx * r * 1.15, -tall, oz + nz * r * 1.15);
      }
      pg.endShape();
      pg.fill(this.fogged(0xff140c08 | 0));
      pg.beginShape();
      for (let s = 0; s < this.SPONGE_SEGMENTS; s++) {
        const a = (TWO_PI * s) / this.SPONGE_SEGMENTS;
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
  shell(pg: PGraphics, size: number, tightness: number, shellColour: number, stripeColour: number, turns: number): void {
    const endAngle = TWO_PI * turns;
    const outerAtEnd = exp(tightness * endAngle);
    const scaleToSize = (size * 0.5) / outerAtEnd; // make the biggest radius fit 'size'
    const oneTurnSmaller = exp(-tightness * TWO_PI); // how much smaller the next turn in is
    pg.pushStyle();
    pg.noStroke();
    pg.beginShape(QUAD_STRIP);
    for (let i = 0; i <= this.SPIRAL_POINTS; i++) {
      const angle = (endAngle * i) / this.SPIRAL_POINTS;
      const outer = scaleToSize * exp(tightness * angle);
      const inner = outer * oneTurnSmaller;
      const shade = i / this.SPIRAL_POINTS;
      pg.fill(this.fogged(app.g.lerpColor(stripeColour, shellColour, shade)));
      pg.vertex(outer * cos(angle), outer * sin(angle));
      pg.vertex(inner * cos(angle), inner * sin(angle));
    }
    pg.endShape();
    // Chamber walls: one spoke every so often between the outer and inner edge.
    pg.noStroke();
    pg.fill(this.fogged(stripeColour), 140);
    const walls = this.lowDetail ? 0 : int(turns * 9);
    const wallHalfWidth = max(0.8, size * 0.005);
    for (let w = 1; w < walls; w++) {
      const angle = (endAngle * w) / walls;
      const outer = scaleToSize * exp(tightness * angle);
      const inner = outer * oneTurnSmaller;
      const sideX = -sin(angle) * wallHalfWidth;
      const sideY = cos(angle) * wallHalfWidth;
      pg.quad(
        outer * cos(angle) + sideX,
        outer * sin(angle) + sideY,
        outer * cos(angle) - sideX,
        outer * sin(angle) - sideY,
        inner * cos(angle) - sideX,
        inner * sin(angle) - sideY,
        inner * cos(angle) + sideX,
        inner * sin(angle) + sideY,
      );
    }
    pg.popStyle();
  }

  // ---- jellyfish ---------------------------------------------------------------
  // The bell is the top half of an ellipse that squeezes and relaxes with a
  // sine (the pulse), and the tentacles are sine waves that lag behind it.
  // 'pulse' runs 0..1 per beat of the animation; pass beat energy to punch it.
  jellyfish(pg: PGraphics, size: number, phase: number, squeeze: number, bellColour: number, glowColour: number, tentacles: number): void {
    const pulse = 0.5 + 0.5 * sin(phase);
    const width = size * (0.5 - 0.1 * pulse - 0.05 * squeeze);
    const height = size * (0.34 + 0.08 * pulse);
    pg.pushStyle();
    // Soft glow: a few growing, fading copies behind the bell.
    pg.noStroke();
    for (let g = 3; g >= 1; g--) {
      pg.fill(this.fogged(glowColour), 28);
      pg.arc(0, 0, width * (1 + 0.25 * g) * 2, height * (1 + 0.25 * g) * 2, PI, TWO_PI);
    }
    pg.fill(this.fogged(bellColour));
    pg.arc(0, 0, width * 2, height * 2, PI, TWO_PI);
    // Tentacles hang from the rim; each is a downward sine wave with its own offset.
    // Drawn as thin filled ribbons (see ribbon) so thickness stays exact.
    pg.noStroke();
    pg.fill(this.fogged(glowColour), 170);
    const tentacleWidth = max(1.5, size * 0.016);
    for (let t = 0; t < tentacles; t++) {
      const across = map(t, 0, tentacles - 1, -0.9, 0.9);
      const xs: Float32Array = new Float32Array(this.TENTACLE_POINTS + 1);
      const ys: Float32Array = new Float32Array(this.TENTACLE_POINTS + 1);
      for (let i = 0; i <= this.TENTACLE_POINTS; i++) {
        const down = i / this.TENTACLE_POINTS;
        xs[i] = width * across + size * 0.05 * down * sin(down * 6.0 - phase * 1.3 + t);
        ys[i] = down * size * (0.55 + 0.1 * (1 - pulse));
      }
      this.ribbon(pg, xs, ys, tentacleWidth, tentacleWidth * 0.3);
    }
    pg.popStyle();
  }

  // ---- starfish: a rose curve --------------------------------------------------
  // Radius changes with angle:  r = R * (floor + (1 - floor) * |cos(arms * theta / 2)|^sharp)
  // cos repeats 'arms' times round the circle, so each repeat is an arm.
  // 'sharp' tightens each arm to a point.
  starfish(pg: PGraphics, size: number, arms: number, spin: number, bodyColour: number, dotColour: number): void {
    const floorRadius = 0.4;
    const sharpness = 2.5;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(this.fogged(bodyColour));
    pg.beginShape();
    for (let i = 0; i < this.SPIRAL_POINTS; i++) {
      const angle = (TWO_PI * i) / this.SPIRAL_POINTS;
      const r = 0.5 * size * (floorRadius + (1 - floorRadius) * pow(abs(cos((arms * (angle + spin)) / 2)), sharpness));
      pg.vertex(r * cos(angle), r * sin(angle));
    }
    pg.endShape(CLOSE);
    // Dots along each arm: the bumps that make the texture.
    pg.fill(this.fogged(dotColour));
    for (let a = 0; a < (this.lowDetail ? 0 : arms); a++) {
      const angle = (TWO_PI * a) / arms - spin;
      for (let d = 1; d <= 4; d++) {
        const r = size * 0.09 * d;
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
  readonly GIANT_KELP_BLADES = 9;
  readonly KELP_CROWN_BLADES = 4;
  readonly BLADE_WIDTH_FRACTION = 0.05; // blade width as a share of plant height
  readonly BLADE_LENGTH_LOW = 0.3; // blade length: low on the plant, minus this at the top
  readonly BLADE_LENGTH_SHRINK = 0.14;
  readonly BLADE_RAISE_ANGLE = 0.8; // how far above sideways a blade points (radians)
  readonly BLADE_DRIFT = 0.25; // how far a blade swings in the current (radians)

  kelp(pg: PGraphics, height: number, phase: number, sway: number, stalkColour: number, leafColour: number): void {
    pg.pushStyle();
    pg.noStroke();
    const xs: Float32Array = new Float32Array(this.STALK_POINTS + 1);
    const ys: Float32Array = new Float32Array(this.STALK_POINTS + 1);
    for (let i = 0; i <= this.STALK_POINTS; i++) {
      const up = i / this.STALK_POINTS;
      xs[i] = this.kelpLean(up, height, phase, sway);
      ys[i] = -up * height;
    }
    if (this.lit && !this.lowDetail) this.litStalk(pg, xs, ys, max(3, height * 0.035), max(2, height * 0.015), stalkColour);
    else {
      pg.fill(this.lit ? this.shade(stalkColour, this.sunlightOn(0, 0, 1), 0) : stalkColour);
      this.ribbon(pg, xs, ys, max(3, height * 0.035), max(2, height * 0.015));
    }

    const firstBladeHeight = 0.18;

    const lastBladeHeight = 0.96;
    const bladeStep = this.lowDetail ? 2 : 1;
    for (let b = 0; b < this.GIANT_KELP_BLADES; b += bladeStep) {
      const up = lerp(firstBladeHeight, lastBladeHeight, b / (this.GIANT_KELP_BLADES - 1));
      const side = b % 2 === 0 ? 1 : -1;
      let angle = side > 0 ? -this.BLADE_RAISE_ANGLE : PI + this.BLADE_RAISE_ANGLE;
      angle += this.BLADE_DRIFT * this.bladeFlutter * sin(phase * 1.2 + b);
      const length = height * (this.BLADE_LENGTH_LOW - this.BLADE_LENGTH_SHRINK * up);
      this.blade(
        pg,
        this.kelpLean(up, height, phase, sway),
        -up * height,
        angle,
        length,
        height * this.BLADE_WIDTH_FRACTION,
        phase + b,
        0.07,
        app.g.lerpColor(stalkColour, leafColour, 0.4 + 0.6 * up),
        up,
      );
    }
    // Crown: blades fanning up from the tip.
    const tipX = this.kelpLean(1.0, height, phase, sway);
    for (let c = 0; c < (this.lowDetail ? 0 : this.KELP_CROWN_BLADES); c++) {
      const fan = map(c, 0, this.KELP_CROWN_BLADES - 1, -0.7, 0.7);
      const angle = -HALF_PI + fan + this.BLADE_DRIFT * sin(phase * 1.1 + c * 2.0);
      this.blade(
        pg,
        tipX,
        -height,
        angle,
        height * 0.2,
        height * this.BLADE_WIDTH_FRACTION,
        phase + c * 1.7,
        0.08,
        app.g.lerpColor(stalkColour, leafColour, 0.9),
        1.0,
      );
    }
    pg.popStyle();
  }

  // ---- strap kelp: a clump of long wavy straps from one holdfast ------------------
  readonly STRAP_COUNT = 6;
  strapKelp(pg: PGraphics, height: number, phase: number, sway: number, baseColour: number, tipColour: number): void {
    pg.pushStyle();
    pg.noStroke();
    for (let s = 0; s < this.STRAP_COUNT; s++) {
      const spread = (s - (this.STRAP_COUNT - 1) * 0.5) * 0.2;
      const angle = -HALF_PI + spread + sway * 0.8 * sin(phase * 0.8 + s * 1.3) + this.kelpLeanAmount * 0.8;
      const length = height * (0.75 + 0.05 * (s % 3));
      this.blade(
        pg,
        spread * height * 0.15,
        0,
        angle,
        length,
        height * 0.085,
        phase + s * 0.9,
        0.16,
        app.g.lerpColor(baseColour, tipColour, 0.2 + 0.15 * (s % 3)),
        0.5,
      );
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
  readonly BLADE_POINTS = 10;
  readonly BLADE_RUFFLE = 0.18;
  readonly BLADE_CURL = 0.65; // how far each half tilts (0 = flat sheet)
  readonly BLADE_DEEP_SHADE = 0.7; // brightness at the seabed, rising to 1 at the top
  blade(
    pg: PGraphics,
    x0: number,
    y0: number,
    angle: number,
    length: number,
    maxWidth: number,
    phase: number,
    waveAmount: number,
    colour: number,
    heightUp: number,
  ): void {
    const normalX = -sin(angle);
    const normalY = cos(angle);
    if (this.lit && !this.lowDetail) {
      this.litBlade(pg, x0, y0, angle, length, maxWidth, phase, waveAmount, colour, heightUp);
      return;
    }
    pg.fill(this.lit ? this.shade(colour, lerp(this.BLADE_DEEP_SHADE, 1.0, heightUp) * this.sunlightOn(0, 0, 1), 0) : colour);
    pg.beginShape(TRIANGLE_STRIP);
    for (let k = 0; k <= this.BLADE_POINTS; k++) {
      const t = k / this.BLADE_POINTS;
      const along = length * t;
      const wave = length * waveAmount * t * sin(t * 5.0 - phase * 1.4);
      const px = x0 + cos(angle) * along + normalX * wave;
      const py = y0 + sin(angle) * along + normalY * wave;
      const half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + this.BLADE_RUFFLE * sin(t * 18.0 + phase));
      pg.vertex(px - normalX * half, py - normalY * half);
      pg.vertex(px + normalX * half, py + normalY * half);
    }
    pg.endShape();
  }

  litBlade(
    pg: PGraphics,
    x0: number,
    y0: number,
    angle: number,
    length: number,
    maxWidth: number,
    phase: number,
    waveAmount: number,
    colour: number,
    heightUp: number,
  ): void {
    const normalX = -sin(angle);
    const normalY = cos(angle);
    const edgeA: Float32Array = new Float32Array(2 * (this.BLADE_POINTS + 1));
    const edgeB: Float32Array = new Float32Array(2 * (this.BLADE_POINTS + 1));
    const mid: Float32Array = new Float32Array(2 * (this.BLADE_POINTS + 1));
    const colourA: Int32Array = new Int32Array(this.BLADE_POINTS + 1);
    const colourB: Int32Array = new Int32Array(this.BLADE_POINTS + 1);
    const colourMid: Int32Array = new Int32Array(this.BLADE_POINTS + 1);
    for (let k = 0; k <= this.BLADE_POINTS; k++) {
      const t = k / this.BLADE_POINTS;
      const along = length * t;
      const wave = length * waveAmount * t * sin(t * 5.0 - phase * 1.4);
      const px = x0 + cos(angle) * along + normalX * wave;
      const py = y0 + sin(angle) * along + normalY * wave;
      const half = 0.5 * maxWidth * sin(PI * pow(t, 0.65)) * (1.0 + this.BLADE_RUFFLE * sin(t * 18.0 + phase));
      edgeA[2 * k] = px - normalX * half;
      edgeA[2 * k + 1] = py - normalY * half;
      edgeB[2 * k] = px + normalX * half;
      edgeB[2 * k + 1] = py + normalY * half;
      mid[2 * k] = px;
      mid[2 * k + 1] = py;
      const curl = this.BLADE_CURL * (0.6 + 0.4 * sin(t * 7.0 - phase * 1.4));
      const facingUs = sqrt(max(0, 1.0 - curl * curl));
      const depthShade = lerp(this.BLADE_DEEP_SHADE, 1.0, heightUp);
      colourA[k] = this.shade(colour, depthShade * this.sunlightOn(-normalX * curl, -normalY * curl, facingUs), 0);
      colourB[k] = this.shade(colour, depthShade * this.sunlightOn(normalX * curl, normalY * curl, facingUs), 0);
      colourMid[k] = this.shade(colour, depthShade * this.sunlightOn(0, 0, 1), this.glintOn(0, 0, 1) * 0.4);
    }
    for (let half = 0; half < 2; half++) {
      const edge = half === 0 ? edgeA : edgeB;
      const edgeColour = half === 0 ? colourA : colourB;
      pg.beginShape(TRIANGLE_STRIP);
      for (let k = 0; k <= this.BLADE_POINTS; k++) {
        pg.fill(edgeColour[k]);
        pg.vertex(edge[2 * k], edge[2 * k + 1]);
        pg.fill(colourMid[k]);
        pg.vertex(mid[2 * k], mid[2 * k + 1]);
      }
      pg.endShape();
    }
  }

  // A kelp stalk shaded like a round rope: lit on the sun's side, dark on the
  // other, brighter toward the top.
  readonly STALK_ACROSS = 4; // bands across the stalk
  litStalk(pg: PGraphics, xs: Float32Array, ys: Float32Array, startWidth: number, endWidth: number, colour: number): void {
    for (let band = 0; band < this.STALK_ACROSS; band++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let i = 0; i < xs.length; i++) {
        const along = i / (xs.length - 1);
        const half = 0.5 * lerp(startWidth, endWidth, along);
        const depthShade = lerp(this.BLADE_DEEP_SHADE, 1.0, along);
        for (let k = 0; k <= 1; k++) {
          const across = -1.0 + (2.0 * (band + k)) / this.STALK_ACROSS; // -1 left edge .. 1 right edge
          const facingUs = sqrt(max(0, 1.0 - across * across));
          pg.fill(this.shade(colour, depthShade * this.sunlightOn(across, 0, facingUs), this.glintOn(across, 0, facingUs) * 0.5));
          pg.vertex(xs[i] + across * half, ys[i]);
        }
      }
      pg.endShape();
    }
  }

  kelpLean(up: number, height: number, phase: number, sway: number): number {
    // The travelling wave, plus the whole plant leaning with the beat
    // (more at the top, like a tree in the wind).
    return sway * height * pow(up, 1.3) * sin(up * 3.0 - phase) + this.kelpLeanAmount * height * pow(up, 1.5);
  }

  // ---- sea urchin: a ball with a ring of spines ------------------------------
  // Spine i points straight out at angle 2 pi i / n, with a length that
  // wobbles a little with the phase so the urchin looks alive.
  urchin(pg: PGraphics, size: number, phase: number, bodyColour: number, spineColour: number): void {
    const spines = 26;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(this.fogged(spineColour));
    for (let i = 0; i < spines; i += this.lowDetail ? 2 : 1) {
      const angle = (TWO_PI * i) / spines;
      const length = size * (0.5 + 0.12 * sin(i * 2.3 + phase * 0.5) + 0.15 * this.beat); // spines bristle on the beat
      const halfBase = size * 0.035;
      const sideX = -sin(angle) * halfBase;
      const sideY = cos(angle) * halfBase;
      pg.triangle(
        size * 0.18 * cos(angle) + sideX,
        size * 0.18 * sin(angle) + sideY,
        size * 0.18 * cos(angle) - sideX,
        size * 0.18 * sin(angle) - sideY,
        length * cos(angle),
        length * sin(angle),
      );
    }
    pg.fill(this.shadeFlat(bodyColour, 0.0));
    pg.ellipse(0, 0, size * 0.42, size * 0.42);
    if (this.lit && !this.lowDetail) {
      // A ball lit from above-left: a lighter patch toward the sun and a small glint.
      pg.fill(this.shade(bodyColour, this.sunlightOn(this.SUN_X, this.SUN_Y, this.SUN_Z), 0));
      pg.ellipse(-size * 0.05, -size * 0.06, size * 0.26, size * 0.24);
      pg.fill(255, 255, 255, 150 * this.lightAmount);
      pg.ellipse(-size * 0.07, -size * 0.09, size * 0.06, size * 0.05);
    }
    pg.popStyle();
  }

  // ---- sea anemone: a stump with a crown of swaying tentacles ------------------
  // Each tentacle starts on the crown and leans by a sine of its own phase.
  anemone(pg: PGraphics, size: number, phase: number, stumpColour: number, tentacleColour: number, tipColour: number): void {
    const tentacles = 15;
    pg.pushStyle();
    pg.noStroke();
    pg.fill(this.fogged(stumpColour));
    pg.quad(-size * 0.14, 0, size * 0.14, 0, size * 0.1, -size * 0.45, -size * 0.1, -size * 0.45);
    for (let t = 0; t < tentacles; t += this.lowDetail ? 2 : 1) {
      const across = map(t, 0, tentacles - 1, -1, 1);
      const xs: Float32Array = new Float32Array(7);
      const ys: Float32Array = new Float32Array(7);
      for (let i = 0; i < xs.length; i++) {
        const up = i / (xs.length - 1);
        xs[i] =
          size * 0.1 * across + size * (0.22 * across * up * (1.0 + 0.6 * this.beat) + 0.05 * up * sin(phase * 1.1 + t * 0.9 + up * 3.0)); // opens on the beat
        ys[i] = -size * 0.45 - up * size * (0.45 - 0.12 * abs(across));
      }
      pg.fill(this.fogged(tentacleColour));
      this.ribbon(pg, xs, ys, size * 0.045, size * 0.015);
      if (this.lowDetail) continue;
      pg.fill(this.fogged(tipColour));
      pg.ellipse(xs[xs.length - 1], ys[ys.length - 1], size * 0.04, size * 0.04);
    }
    pg.popStyle();
  }

  // A thin filled strip following a path, wide at the start and narrow at the
  // end. Used instead of a thick stroked line, which this renderer can
  // draw as a solid wedge. Offsets are sideways, so paths should run roughly up or down.
  ribbon(pg: PGraphics, xs: Float32Array, ys: Float32Array, startWidth: number, endWidth: number): void {
    pg.beginShape(TRIANGLE_STRIP);
    for (let i = 0; i < xs.length; i++) {
      const along = i / (xs.length - 1);
      const half = 0.5 * lerp(startWidth, endWidth, along);
      pg.vertex(xs[i] - half, ys[i]);
      pg.vertex(xs[i] + half, ys[i]);
    }
    pg.endShape();
  }
}
