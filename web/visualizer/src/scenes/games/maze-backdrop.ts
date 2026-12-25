import { app } from '../../core/app';
import { AUTO_FACE_CORNERS } from '../../core/procedural-skybox';
import { Skybox } from '../../core/skybox';
import {
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  HALF_PI,
  HSB,
  PGraphics,
  PI,
  PImage,
  PMatrix3D,
  POINTS,
  PVector,
  QUAD_STRIP,
  RGB,
  TWO_PI,
  constrain,
  cos,
  int,
  lerp,
  map,
  max,
  min,
  sin,
  sqrt,
} from '../../processing/index';
import { JavaRandom } from '../../processing/java';

// Everything behind the Maze Puzzle board: a deep nebula sky, crisp point
// stars and a distant ringed planet.
//
// Why its own sky: the shared auto_* cubemaps are 384 px a face with stars
// baked in. At this scene's narrow view a face is magnified about ten times,
// so those stars turned into soft blobs that made the sky read as a wall a
// few metres away. Here the texture holds only soft nebula (blur suits it),
// and the stars are drawn as real points a few pixels wide, which keeps them
// sharp at any resolution and puts them at infinity.
export class MazeBackdrop {
  // ── Sky texture ────────────────────────────────────────────────────────
  readonly SKY_FACE_SIZE = 320; // nebula is soft, so small faces are enough
  readonly LEVEL_SKY_HUES: Float32Array = Float32Array.of(0.68, 0.46, 0.88); // 0..1 hue wheel: violet, teal, crimson
  readonly NEBULA_HUE_SPREAD = 0.2; // how far the hue drifts from thin to dense gas
  readonly NEBULA_PEAK_BRIGHTNESS = 135; // densest gas, 0..255: stays well under the board
  readonly NEBULA_THIN = 0.3; // noise range mapped to empty..dense
  readonly NEBULA_DENSE = 0.72;
  readonly NEBULA_OCTAVES = 4;
  readonly SKY_FLOOR_RGB: Float32Array = Float32Array.of(3, 4, 11); // empty space is not pure black
  levelFaces: PImage[][] = new Array<PImage[]>(this.LEVEL_SKY_HUES.length).fill(null);
  sky = new Skybox();

  // ── Stars ──────────────────────────────────────────────────────────────
  readonly STAR_COUNT = 1400;
  readonly STAR_SHELL_RADIUS = 1500; // drawn around the eye, so any radius inside the far clip
  readonly STAR_PIXEL_SIZES: Float32Array = Float32Array.of(1.4, 2.2, 3.2); // at 1080 lines; three batches, one per size
  readonly STAR_SIZE_SHARES: Float32Array = Float32Array.of(0.78, 0.96); // cumulative: 78 % small, 18 % medium, 4 % large
  readonly STAR_DRIFT_PER_SECOND = 0.004; // slow turn so the sky is never frozen
  readonly STAR_TWINKLE_DEPTH = 0.35;
  readonly SPARKLE_SHARE = 0.3; // stars that flare with the hi-hats
  readonly SPARKLE_GAIN = 0.9;
  readonly STAR_SEED = 7331; // own Random: leaves the sketch's random() untouched
  starX!: Float32Array;
  starY!: Float32Array;
  starZ!: Float32Array;
  starBright!: Float32Array;
  starTwinklePhase!: Float32Array;
  starTwinkleSpeed!: Float32Array;
  starSizeClass!: Int32Array;
  starSparkles!: boolean[];

  // ── Planet ─────────────────────────────────────────────────────────────
  // Three times further out than before and a little smaller on screen: it
  // now sits behind everything as scenery instead of filling a corner.
  readonly PLANET_X = -4050;
  readonly PLANET_Y = 1200;
  readonly PLANET_Z = 6300;
  readonly PLANET_RADIUS = 430;
  readonly PLANET_SCALE = 1.75;
  readonly PLANET_ROWS = 40;
  readonly PLANET_COLUMNS = 56;
  readonly PLANET_STRIPE_FREQUENCY = 22;
  readonly PLANET_RING_COUNT = 7;
  readonly PLANET_RING_INNER = 535;
  readonly PLANET_RING_STEP = 34;

  constructor() {
    const rng = new JavaRandom(this.STAR_SEED);
    this.starX = new Float32Array(this.STAR_COUNT);
    this.starY = new Float32Array(this.STAR_COUNT);
    this.starZ = new Float32Array(this.STAR_COUNT);
    this.starBright = new Float32Array(this.STAR_COUNT);
    this.starTwinklePhase = new Float32Array(this.STAR_COUNT);
    this.starTwinkleSpeed = new Float32Array(this.STAR_COUNT);
    this.starSizeClass = new Int32Array(this.STAR_COUNT);
    this.starSparkles = new Array<boolean>(this.STAR_COUNT).fill(false);
    for (let i = 0; i < this.STAR_COUNT; i++) {
      // Even spread over the sphere: uniform height, uniform angle.
      const rise = rng.nextFloat() * 2 - 1;
      const angle = rng.nextFloat() * TWO_PI;
      const across = sqrt(1 - rise * rise);
      this.starX[i] = across * cos(angle) * this.STAR_SHELL_RADIUS;
      this.starY[i] = rise * this.STAR_SHELL_RADIUS;
      this.starZ[i] = across * sin(angle) * this.STAR_SHELL_RADIUS;
      // Cubing a uniform number makes most stars faint and a few bright.
      const r = rng.nextFloat();
      this.starBright[i] = 0.25 + 0.75 * r * r * r;
      this.starTwinklePhase[i] = rng.nextFloat() * TWO_PI;
      this.starTwinkleSpeed[i] = 0.6 + rng.nextFloat() * 2.2;
      const sizeRoll = rng.nextFloat();
      this.starSizeClass[i] = sizeRoll < this.STAR_SIZE_SHARES[0] ? 0 : sizeRoll < this.STAR_SIZE_SHARES[1] ? 1 : 2;
      this.starSparkles[i] = rng.nextFloat() < this.SPARKLE_SHARE;
    }
  }

  // ── Sky ────────────────────────────────────────────────────────────────

  prepare(level: number): void {
    if (this.levelFaces[level] != null) return;
    const faces: PImage[] = new Array<PImage>(6).fill(null);
    for (let f = 0; f < 6; f++) faces[f] = this.renderFace(f, this.LEVEL_SKY_HUES[level]);
    this.levelFaces[level] = faces;
  }

  prepareAll(): void {
    for (let level = 0; level < this.levelFaces.length; level++) this.prepare(level);
  }

  // Same direction-per-pixel mapping as ProceduralSkybox, so faces meet
  // without seams and line up with Skybox.draw()'s cube.
  renderFace(faceIndex: number, hue: number): PImage {
    const n = this.SKY_FACE_SIZE;
    const img = app.createImage(n, n, RGB);
    img.loadPixels();
    const tl = AUTO_FACE_CORNERS[faceIndex][0];
    const tr = AUTO_FACE_CORNERS[faceIndex][1];
    const br = AUTO_FACE_CORNERS[faceIndex][2];
    const bl = AUTO_FACE_CORNERS[faceIndex][3];
    for (let j = 0; j < n; j++) {
      const v = j / (n - 1);
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const dx = lerp(lerp(tl[0], tr[0], u), lerp(bl[0], br[0], u), v);
        const dy = lerp(lerp(tl[1], tr[1], u), lerp(bl[1], br[1], u), v);
        const dz = lerp(lerp(tl[2], tr[2], u), lerp(bl[2], br[2], u), v);
        const len = sqrt(dx * dx + dy * dy + dz * dz);
        img.pixels[j * n + i] = this.nebulaPixel(dx / len, dy / len, dz / len, hue);
      }
    }
    img.updatePixels();
    return img;
  }

  nebulaPixel(dx: number, dy: number, dz: number, hue: number): number {
    let amp = 0.5;
    let freq = 1.1;
    let sum = 0;
    // The hue offsets the noise too, so each level gets differently shaped clouds.
    const offset = hue * 40;
    for (let o = 0; o < this.NEBULA_OCTAVES; o++) {
      sum += app.noise(dx * freq + 17.3 + offset, dy * freq + 3.1, dz * freq + 71.9) * amp;
      freq *= 2.2;
      amp *= 0.5;
    }
    const density = constrain(map(sum, this.NEBULA_THIN, this.NEBULA_DENSE, 0, 1), 0, 1);
    // Cubed: thin gas fades out quickly, so most of the sky is deep and dark.
    const glow = density * density * density * this.NEBULA_PEAK_BRIGHTNESS;
    const h = (hue + this.NEBULA_HUE_SPREAD * density) % 1.0;
    const r = this.SKY_FLOOR_RGB[0] + glow * (0.55 + 0.45 * cos(TWO_PI * h));
    const g = this.SKY_FLOOR_RGB[1] + glow * (0.4 + 0.4 * cos(TWO_PI * (h + 0.33)));
    const b = this.SKY_FLOOR_RGB[2] + glow * (0.7 + 0.3 * cos(TWO_PI * (h + 0.66)));
    return 0xff000000 | 0 | (int(min(255, r)) << 16) | (int(min(255, g)) << 8) | int(min(255, b));
  }

  drawSky(pg: PGraphics, level: number): void {
    this.prepare(level); // no-op after warmUp(); a safety net if warm-up was skipped
    this.sky.faces = this.levelFaces[level];
    this.sky.loaded = true;
    pg.pushMatrix();
    // The board uses +Y up, while the shared sky uses -Y up.
    pg.rotateX(PI);
    this.sky.draw(pg);
    pg.popMatrix();
  }

  // ── Stars ──────────────────────────────────────────────────────────────

  // Move the origin to the eye, like Skybox.draw(), so the stars never shift
  // as the camera follows the ball: that missing parallax is what reads as far.
  moveToEye(pg: PGraphics): void {
    const eyeToHere = pg.getMatrix();
    if (eyeToHere instanceof PMatrix3D && (eyeToHere as PMatrix3D).invert()) {
      const eye = (eyeToHere as PMatrix3D).mult(new PVector());
      pg.translate(eye.x, eye.y, eye.z);
    }
  }

  drawStars(pg: PGraphics, seconds: number, hats: number): void {
    pg.pushStyle();
    pg.pushMatrix();
    this.moveToEye(pg);
    pg.rotateY(seconds * this.STAR_DRIFT_PER_SECOND);
    pg.colorMode(RGB, 255);
    pg.hint(DISABLE_DEPTH_TEST);
    const pixelScale = pg.height / 1080.0;
    for (let size = 0; size < this.STAR_PIXEL_SIZES.length; size++) {
      pg.strokeWeight(this.STAR_PIXEL_SIZES[size] * pixelScale);
      pg.beginShape(POINTS);
      for (let i = 0; i < this.STAR_COUNT; i++) {
        if (this.starSizeClass[i] !== size) continue;
        const twinkle = 1 - this.STAR_TWINKLE_DEPTH * (0.5 + 0.5 * sin(this.starTwinklePhase[i] + seconds * this.starTwinkleSpeed[i]));
        let b = this.starBright[i] * twinkle;
        if (this.starSparkles[i]) b += hats * this.SPARKLE_GAIN * this.starBright[i];
        b = min(1, b) * 255;
        // Bright stars drift blue-white, faint ones warm, like real ones.
        pg.stroke(b * (0.85 + 0.15 * this.starBright[i]), b * 0.92, b);
        pg.vertex(this.starX[i], this.starY[i], this.starZ[i]);
      }
      pg.endShape();
    }
    pg.hint(ENABLE_DEPTH_TEST);
    pg.popMatrix();
    pg.popStyle();
  }

  // ── Planet ─────────────────────────────────────────────────────────────

  drawPlanet(pg: PGraphics, level: number, seconds: number, bass: number, beatGlow: number): void {
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(this.PLANET_X, this.PLANET_Y, this.PLANET_Z);
    pg.rotateY(-0.48);
    pg.rotateZ(-0.32);
    pg.scale(this.PLANET_SCALE);
    pg.colorMode(HSB, 360, 255, 255);
    pg.noStroke();
    const hue = 315 + level * 49;
    for (let j = 0; j < this.PLANET_ROWS; j++) {
      pg.beginShape(QUAD_STRIP);
      for (let k = 0; k <= this.PLANET_COLUMNS; k++) {
        const lon = (k * TWO_PI) / this.PLANET_COLUMNS;
        for (let m = j; m <= j + 1; m++) {
          const lat = (m * PI) / this.PLANET_ROWS - HALF_PI;
          const dx = cos(lat) * sin(lon);
          const dy = sin(lat);
          const dz = cos(lat) * cos(lon);
          const light = max(0, 0.7 * dx + 0.6 * dy - 0.36 * dz);
          const stripe = sin(this.PLANET_STRIPE_FREQUENCY * dy + 2 * sin(5 * dx) + seconds * 0.2);
          pg.fill((hue + 22 * stripe) % 360, 160 + 40 * stripe, 30 + light * (170 + 35 * stripe));
          pg.vertex(this.PLANET_RADIUS * dx, this.PLANET_RADIUS * dy, this.PLANET_RADIUS * dz);
        }
      }
      pg.endShape();
    }
    // Rings brighten with the bass and flash on the beat.
    pg.rotateX(1.32);
    for (let i = 0; i < this.PLANET_RING_COUNT; i++) {
      pg.fill((hue + 45 + i * 4) % 360, 110, min(255, 120 + 12 * i + 70 * bass + 40 * beatGlow));
      this.ring(pg, this.PLANET_RING_INNER + i * this.PLANET_RING_STEP, i % 3 === 0 ? 24 : 6);
    }
    pg.popMatrix();
    pg.popStyle();
  }

  ring(pg: PGraphics, radius: number, thickness: number): void {
    const segments = 64;
    pg.beginShape(QUAD_STRIP);
    for (let i = 0; i <= segments; i++) {
      const a = (TWO_PI * i) / segments;
      pg.vertex(radius * cos(a), radius * sin(a), 0);
      pg.vertex((radius + thickness) * cos(a), (radius + thickness) * sin(a), 0);
    }
    pg.endShape();
  }
}
