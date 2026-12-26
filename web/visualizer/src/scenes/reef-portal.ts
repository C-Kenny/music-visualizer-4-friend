import { HSBtoRGB } from '../processing/java';
import { app } from '../core/app';
import { ShaderCanvas } from '../core/shader-canvas';
import {
  ADD,
  BLEND,
  NORMAL,
  P2D,
  PGraphics,
  PI,
  PShader,
  TRIANGLE_FAN,
  TRIANGLE_STRIP,
  TWO_PI,
  atan2,
  constrain,
  cos,
  lerp,
  loadShader,
  min,
  pow,
  println,
  sin,
} from '../processing/index';
import { Reef3DView } from './reef-3d-view';
import { TunnelBackground } from './tunnel-background';
import { UnderwaterReefScene } from './underwater-reef-scene';

/**
 * ReefPortal - a glowing ring in the middle of the 3D reef with a tunnel
 * inside it, and the trip through it.
 *
 * Inside the ring you can see one of two earlier tunnels:
 *   neon      data/shaders/tunnel.glsl (Shader Tunnel scene): rainbow rings and spokes
 *   original  Tunnel.pde (the Original scene): the zooming, twisting XOR tunnel,
 *             tinted with a slowly cycling rainbow
 * They take turns: each trip uses the other one.
 *
 * THE TRIP (press t, or click the right stick; it also goes by itself as a
 * big drop builds up, about 20 s after the scene starts, and every minute or so):
 *   approach  the camera leaves its path and glides into the ring, along a
 *             curve (a cubic Bezier: start, two pull points, the ring). The
 *             ring always turns to face the camera, so the last stretch is
 *             straight in.
 *   inside    the tunnel fills the screen. Timed so a drop usually lands here,
 *             and it stays while the drop's afterglow lasts.
 *   exit      the reef comes back: the camera drifts out of the far side of
 *             the ring while the tunnel fades away over it.
 */
export class ReefPortal {
  reef!: UnderwaterReefScene;
  view!: Reef3DView;

  readonly PHASE_NONE = 0;

  readonly PHASE_APPROACH = 1;

  readonly PHASE_INSIDE = 2;

  readonly PHASE_EXIT = 3;

  // Where it is and how it looks.
  readonly PORTAL_Y = 430;
  readonly PORTAL_BOB = 25;
  readonly PORTAL_BOB_RATE = 0.3;
  readonly PORTAL_RADIUS = 170;
  readonly PORTAL_TUBE = 2.5;
  readonly RING_SATURATION = 0.45; // pale rainbow, not full colour
  readonly RING_BRIGHTNESS = 0.6;
  readonly RING_SEGMENTS = 64;
  readonly TUBE_SEGMENTS = 6;
  readonly DISC_SEGMENTS = 40;
  readonly TURN_TO_CAMERA_PER_SECOND = 0.6;
  readonly RING_SPIN_RATE = 0.25; // how fast the rainbow runs round the ring
  readonly RING_BEAT_FLASH = 0.5;
  readonly HALO_SIZE = 2.6; // glow around the ring reaches this many ring radii out
  readonly HALO_ALPHA = 38; // glow strength right at the ring (0..255)
  readonly HALO_FALLOFF = 2.2; // higher = the glow hugs the ring more tightly
  readonly HALO_STEPS = 10; // rings of corners from the ring out to the glow's edge
  readonly HALO_SEGMENTS = 48;
  readonly FOG_SHARE = 0.4; // the portal glows through the murk: only this much fog
  readonly PORTAL_TEXTURE_PIXELS = 512;

  // The trip.
  readonly APPROACH_SECONDS = 4.5;
  readonly APPROACH_LEAD = 450; // the camera lines up this far in front of the ring
  readonly APPROACH_STOP = 30; // and ends this close (the disc then fills the screen)
  readonly INSIDE_SECONDS = 10;
  readonly INSIDE_MAX_SECONDS = 20;
  readonly INSIDE_AFTERGLOW_HOLD = 0.25; // stay inside while the drop afterglow is above this
  readonly EXIT_SECONDS = 3.0;
  readonly EXIT_DRIFT = 700;
  readonly TRIP_COOLDOWN_SECONDS = 25;
  readonly TRIP_DROP_START = 0.5; // build-up level that sends the snorkeller in (about 4 s before the drop)
  readonly TRIP_DROP_REARM = 0.1;
  readonly TRIP_IDLE_SECONDS = 60; // with no drops, go anyway this often
  readonly FIRST_TRIP_SECONDS = 20; // the first trip comes this soon after the scene starts
  readonly SETTLE_SECONDS = 10; // no automatic trip this soon after the scene starts: show the reef first

  // The tunnels.
  readonly NEON_SPEED = 0.35;
  readonly NEON_BASS_BOOST = 0.9;
  readonly NEON_INSIDE_BOOST = 2.2;
  readonly NEON_TWIST = 1.5;
  readonly NEON_SPOKES = 12;
  readonly ORIGINAL_HUE_RATE = 0.03; // rainbow turns per second on the original tunnel

  phase = this.PHASE_NONE;
  phaseTime = 0;
  tripCount = 0;
  tripRequested = false;
  dropArmed = true;
  lastTripEnd = this.FIRST_TRIP_SECONDS - this.TRIP_IDLE_SECONDS; // as if the last trip ended long ago

  x = 0; // ring centre and which way it faces

  y = 0;

  z = 0;

  yaw = 0;
  normalX = 0; // fixed for the length of a trip
  normalZ = 1;
  startX = 0;
  startY = 0;
  startZ = 0;
  ringSpin = 0;
  neonTravel = 0;

  neonShader!: PShader;
  neonCanvas = new ShaderCanvas(); // full screen, adapts its size
  neonFixedCanvas = new ShaderCanvas(); // into our own pictures, always full size
  originalForPortal!: TunnelBackground;
  originalForScreen!: TunnelBackground;
  portalTexture!: PGraphics;
  screenTunnel!: PGraphics;
  tunnelsFailed = false;

  constructor(reef: UnderwaterReefScene, view: Reef3DView) {
    this.reef = reef;
    this.view = view;
    this.neonFixedCanvas.pinnedStep = 0;
  }

  useNeon(): boolean {
    return this.tripCount % 2 === 0;
  }
  busy(): boolean {
    return this.phase !== this.PHASE_NONE;
  }
  drivesCamera(): boolean {
    return this.phase === this.PHASE_APPROACH || this.phase === this.PHASE_EXIT;
  }

  requestTrip(): void {
    this.tripRequested = true;
  }
  cancel(): void {
    if (this.phase !== this.PHASE_NONE) this.endTrip();
  }

  // The scene has just come on screen: drop any trip in progress (for example one
  // a drop started during the startup warm-up) and start the trip timers afresh.
  enteredAt = 0;
  sceneEntered(): void {
    this.phase = this.PHASE_NONE;
    this.phaseTime = 0;
    this.tripRequested = false;
    this.enteredAt = this.reef.time;
    this.lastTripEnd = this.reef.time + this.FIRST_TRIP_SECONDS - this.TRIP_IDLE_SECONDS;
  }

  // Asked to leave early: glide out the normal way (the exit fade) from wherever the trip is.
  leaveEarly(): void {
    if (this.phase === this.PHASE_APPROACH || this.phase === this.PHASE_INSIDE) {
      this.phase = this.PHASE_EXIT;
      this.phaseTime = 0;
    }
  }

  update(dt: number, viewMode: number): void {
    this.x = this.reef.worldWidth * 0.5;
    this.z = this.reef.WORLD_DEPTH * 0.5;
    this.y = this.PORTAL_Y + this.PORTAL_BOB * sin(this.reef.time * this.PORTAL_BOB_RATE);
    this.ringSpin += dt * this.RING_SPIN_RATE;
    this.neonTravel +=
      dt *
      this.NEON_SPEED *
      (1.0 + this.NEON_BASS_BOOST * this.reef.smoothBass) *
      (this.phase === this.PHASE_INSIDE ? this.NEON_INSIDE_BOOST : 1.0);

    if (this.reef.dropBuild < this.TRIP_DROP_REARM) this.dropArmed = true;

    if (this.phase === this.PHASE_NONE) {
      // Turn slowly to face the camera, so whenever a trip starts the way in is open.
      const wanted = atan2(this.view.camX - this.x, this.view.camZ - this.z);
      let change = wanted - this.yaw;
      while (change > PI) change -= TWO_PI;
      while (change < -PI) change += TWO_PI;
      this.yaw += change * min(1, dt * this.TURN_TO_CAMERA_PER_SECOND);

      const rested = this.reef.time - this.lastTripEnd > this.TRIP_COOLDOWN_SECONDS;
      const dropComing = this.dropArmed && rested && this.reef.dropBuild > this.TRIP_DROP_START;
      const longQuiet = this.reef.time - this.lastTripEnd > this.TRIP_IDLE_SECONDS;
      const exploring = this.view.freeSwim; // someone is swimming around: only go when asked
      const settled = this.reef.time - this.enteredAt > this.SETTLE_SECONDS;
      if (this.tripRequested || (!exploring && settled && (dropComing || longQuiet))) this.startTrip();
      this.tripRequested = false;
      return;
    }

    this.phaseTime += dt;
    if (this.phase === this.PHASE_APPROACH && this.phaseTime >= this.APPROACH_SECONDS) {
      this.phase = this.PHASE_INSIDE;
      this.phaseTime = 0;
    } else if (this.phase === this.PHASE_INSIDE) {
      const afterglowHolds = this.reef.dropAfterglow > this.INSIDE_AFTERGLOW_HOLD && this.phaseTime < this.INSIDE_MAX_SECONDS;
      if (this.phaseTime >= this.INSIDE_SECONDS && !afterglowHolds) {
        this.phase = this.PHASE_EXIT;
        this.phaseTime = 0;
      }
    } else if (this.phase === this.PHASE_EXIT && this.phaseTime >= this.EXIT_SECONDS) {
      this.endTrip();
    }
  }

  startTrip(): void {
    this.phase = this.PHASE_APPROACH;
    this.phaseTime = 0;
    this.dropArmed = false;
    this.startX = this.view.camX;
    this.startY = this.view.camY;
    this.startZ = this.view.camZ;
    this.normalX = sin(this.yaw);
    this.normalZ = cos(this.yaw);
    println('[Reef] into the portal (' + (this.useNeon() ? 'neon' : 'original') + ' tunnel)');
  }

  endTrip(): void {
    this.phase = this.PHASE_NONE;
    this.phaseTime = 0;
    this.tripCount++;
    this.lastTripEnd = this.reef.time;
  }

  smooth(t: number): number {
    t = constrain(t, 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Sets view.cam* and view.look* while the trip is steering.
  steerCamera(): void {
    if (this.phase === this.PHASE_APPROACH) {
      const t = this.smooth(this.phaseTime / this.APPROACH_SECONDS);
      const leadX = this.x + this.normalX * this.APPROACH_LEAD;
      const leadZ = this.z + this.normalZ * this.APPROACH_LEAD;
      const endX = this.x + this.normalX * this.APPROACH_STOP;
      const endZ = this.z + this.normalZ * this.APPROACH_STOP;
      const pullX = lerp(this.startX, this.x, 0.35);
      const pullY = lerp(this.startY, this.y, 0.35) - 60;
      const pullZ = lerp(this.startZ, this.z, 0.35);
      this.view.camX = this.reef.bezierPoint(this.startX, pullX, leadX, endX, t);
      this.view.camY = this.reef.bezierPoint(this.startY, pullY, this.y, this.y, t);
      this.view.camZ = this.reef.bezierPoint(this.startZ, pullZ, leadZ, endZ, t);
      this.view.lookX = this.x - this.normalX * 300;
      this.view.lookY = this.y;
      this.view.lookZ = this.z - this.normalZ * 300;
    } else if (this.phase === this.PHASE_EXIT) {
      const out = this.APPROACH_STOP + this.EXIT_DRIFT * this.smooth(this.phaseTime / this.EXIT_SECONDS);
      this.view.camX = this.x - this.normalX * out;
      this.view.camY = this.y;
      this.view.camZ = this.z - this.normalZ * out;
      this.view.lookX = this.x - this.normalX * (out + 1000);
      this.view.lookY = this.y;
      this.view.lookZ = this.z - this.normalZ * (out + 1000);
    }
  }

  // ---- the tunnels -----------------------------------------------------------------------

  loadTunnels(): boolean {
    if (this.tunnelsFailed) return false;
    try {
      if (this.neonShader == null) {
        this.neonShader = loadShader('shaders/tunnel.glsl');
        this.originalForPortal = new TunnelBackground();
        this.originalForScreen = new TunnelBackground();
      }
      return true;
    } catch (e) {
      println('[ReefPortal] tunnel failed to load, no portal: ' + e.message);
      this.tunnelsFailed = true;
      return false;
    }
  }

  // Startup warm-up: draw both tunnels (neon and original) inside and in the exit
  // fade once, so their shaders and pictures exist before the first live trip
  // (otherwise the first trip of a show stalls for ~80 ms). Leaves no trip behind.
  warmUp(pg: PGraphics): void {
    if (!this.loadTunnels()) return;
    const tripsBefore = this.tripCount;
    for (let trip = 0; trip < 2; trip++) {
      this.tripCount = trip; // even = neon, odd = original (see useNeon)
      // The full-screen neon canvas changes its size step as frame times move;
      // draw once at every step so no step's picture is first made mid-trip.
      const pinnedBefore = this.neonCanvas.pinnedStep;
      for (let step = 0; step < this.neonCanvas.RESOLUTION_STEPS.length; step++) {
        this.neonCanvas.pinnedStep = step;
        pg.beginDraw();
        this.drawInside(pg);
        pg.endDraw();
      }
      this.neonCanvas.pinnedStep = pinnedBefore;
      this.phase = this.PHASE_EXIT;
      this.phaseTime = 0;
      pg.beginDraw();
      this.drawExitFade(pg);
      pg.endDraw();
    }
    this.tripCount = tripsBefore;
    this.phase = this.PHASE_NONE;
    this.phaseTime = 0;
  }

  paintNeon(target: PGraphics, canvas: ShaderCanvas): void {
    this.neonShader.set('u_travel', this.neonTravel);
    this.neonShader.set('p_twist', this.NEON_TWIST);
    this.neonShader.set('p_spokes', this.NEON_SPOKES);
    canvas.draw(target, this.neonShader, null);
  }

  paintOriginal(target: PGraphics, tunnel: TunnelBackground): void {
    const rainbow = HSBtoRGB((this.reef.time * this.ORIGINAL_HUE_RATE) % 1.0, 0.65, 1.0);
    target.tint(0xff000000 | 0 | rainbow);
    tunnel.drawBackground(target);
    target.noTint();
  }

  // The tunnel that the next trip goes into, as a square picture for the disc.
  refreshPortalTexture(): void {
    if (this.portalTexture == null) this.portalTexture = app.createGraphics(this.PORTAL_TEXTURE_PIXELS, this.PORTAL_TEXTURE_PIXELS, P2D);
    this.portalTexture.beginDraw();
    this.portalTexture.background(0);
    if (this.useNeon()) this.paintNeon(this.portalTexture, this.neonFixedCanvas);
    else this.paintOriginal(this.portalTexture, this.originalForPortal);
    this.portalTexture.endDraw();
  }

  // Inside: the tunnel fills the whole picture.
  drawInside(pg: PGraphics): void {
    if (!this.loadTunnels()) return;
    pg.background(0);
    if (this.useNeon()) {
      this.paintNeon(pg, this.neonCanvas);
    } else {
      this.paintOriginal(pg, this.originalForScreen);
    }
  }

  // Exit: the tunnel over the reef, fading out.
  drawExitFade(pg: PGraphics): void {
    if (!this.loadTunnels()) return;
    const fade = 1.0 - this.smooth(this.phaseTime / this.EXIT_SECONDS);
    if (fade <= 0.01) return;
    if (this.screenTunnel == null || this.screenTunnel.width !== pg.width || this.screenTunnel.height !== pg.height) {
      this.screenTunnel = app.createGraphics(pg.width, pg.height, P2D);
    }
    this.screenTunnel.beginDraw();
    this.screenTunnel.background(0);
    if (this.useNeon()) this.paintNeon(this.screenTunnel, this.neonFixedCanvas);
    else this.paintOriginal(this.screenTunnel, this.originalForScreen);
    this.screenTunnel.endDraw();
    pg.tint(255, 255 * fade);
    pg.image(this.screenTunnel, 0, 0, pg.width, pg.height);
    pg.noTint();
  }

  // ---- the ring in the reef ------------------------------------------------------------------

  // The solid parts (ring and the tunnel disc), in the 3D pass.
  drawRing(pg: PGraphics): void {
    if (!this.loadTunnels()) return;
    this.refreshPortalTexture();
    const fog = this.view.fogAt(this.view.distanceTo(this.x, this.y, this.z)) * this.FOG_SHARE;
    const fogColour = this.view.waterSeenAt(this.y);
    const flash = 1.0 + this.RING_BEAT_FLASH * this.reef.beatKick;

    pg.pushMatrix();
    pg.translate(this.x, this.y, this.z);
    pg.rotateY(this.yaw);
    pg.noStroke();

    // The disc: a circle cut out of the square tunnel picture.
    pg.textureMode(NORMAL);
    pg.beginShape(TRIANGLE_FAN);
    pg.texture(this.portalTexture);
    const veil = app.g.lerpColor(0xffffffff | 0, fogColour, fog);
    pg.tint(veil);
    pg.vertex(0, 0, 0, 0.5, 0.5);
    for (let k = 0; k <= this.DISC_SEGMENTS; k++) {
      const a = (TWO_PI * k) / this.DISC_SEGMENTS;
      pg.vertex(cos(a) * this.PORTAL_RADIUS, sin(a) * this.PORTAL_RADIUS, 0, 0.5 + 0.5 * cos(a), 0.5 + 0.5 * sin(a));
    }
    pg.endShape();
    pg.noTint();

    // The ring: a doughnut (torus). A point on it is a circle of radius
    // PORTAL_TUBE swept round a bigger circle of radius PORTAL_RADIUS.
    for (let i = 0; i < this.RING_SEGMENTS; i++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (let j = 0; j <= this.TUBE_SEGMENTS; j++) {
        for (let k = 0; k <= 1; k++) {
          const around = (TWO_PI * (i + k)) / this.RING_SEGMENTS;
          const tubeAngle = (TWO_PI * j) / this.TUBE_SEGMENTS;
          const reach = this.PORTAL_RADIUS + this.PORTAL_TUBE * cos(tubeAngle);
          const rainbow = HSBtoRGB(((i + k) / this.RING_SEGMENTS + this.ringSpin) % 1.0, this.RING_SATURATION, 1.0);
          const bright = (this.RING_BRIGHTNESS + 0.2 * cos(tubeAngle)) * flash;
          const c = this.reef.sprites.shade(0xff000000 | 0 | rainbow, bright, 0);
          pg.fill(app.g.lerpColor(c, fogColour, fog));
          pg.vertex(cos(around) * reach, sin(around) * reach, this.PORTAL_TUBE * sin(tubeAngle));
        }
      }
      pg.endShape();
    }
    pg.popMatrix();
  }

  // A soft glow around the ring, in the see-through pass (added light, no depth).
  // One smooth fade, not stacked discs (those showed as hard-edged bands):
  //     glow(r) = HALO_ALPHA * (1 - t)^HALO_FALLOFF,   t = 0 at the ring .. 1 at the glow's edge
  drawHalo(pg: PGraphics): void {
    if (this.tunnelsFailed) return;
    const fog = this.view.fogAt(this.view.distanceTo(this.x, this.y, this.z)) * this.FOG_SHARE;
    const rainbow = HSBtoRGB(this.ringSpin % 1.0, 0.5, 1.0);
    const red = (rainbow >> 16) & 0xff;
    const green = (rainbow >> 8) & 0xff;
    const blue = rainbow & 0xff;
    const strength = this.HALO_ALPHA * (1.0 - fog) * (1.0 + this.RING_BEAT_FLASH * this.reef.beatKick);
    const inner = this.PORTAL_RADIUS;
    const outer = this.PORTAL_RADIUS * this.HALO_SIZE;
    pg.pushMatrix();
    pg.translate(this.x, this.y, this.z);
    pg.rotateY(this.view.faceCamera(this.x, this.z));
    pg.blendMode(ADD);
    pg.noStroke();
    for (let step = 0; step < this.HALO_STEPS; step++) {
      const t0 = step / this.HALO_STEPS;
      const t1 = (step + 1) / this.HALO_STEPS;
      const r0 = lerp(inner, outer, t0);
      const r1 = lerp(inner, outer, t1);
      const a0 = strength * pow(1.0 - t0, this.HALO_FALLOFF);
      const a1 = strength * pow(1.0 - t1, this.HALO_FALLOFF);
      pg.beginShape(TRIANGLE_STRIP);
      for (let k = 0; k <= this.HALO_SEGMENTS; k++) {
        const a = (TWO_PI * k) / this.HALO_SEGMENTS;
        pg.fill(red, green, blue, a0);
        pg.vertex(cos(a) * r0, sin(a) * r0, 0);
        pg.fill(red, green, blue, a1);
        pg.vertex(cos(a) * r1, sin(a) * r1, 0);
      }
      pg.endShape();
    }
    pg.blendMode(BLEND);
    pg.popMatrix();
  }
}
