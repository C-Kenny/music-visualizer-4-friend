import { app } from '../core/app';
import { CoastAtlas } from '../core/coast-atlas';
import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { ease, frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import { sceneIdFromKey, sceneWithId } from './index';
import { ShaderCanvas } from '../core/shader-canvas';
import {
  PGraphics,
  PShader,
  asin,
  atan2,
  constrain,
  cos,
  exp,
  int,
  lerp,
  loadShader,
  log,
  max,
  min,
  radians,
  sin,
  sq,
  sqrt,
} from '../processing/index';
import { UnderwaterReefScene } from './underwater-reef-scene';

/**
 * CoastGlobeScene - a slowly spinning planet that has only two coasts.
 *
 * Each coast is a data file in data/coasts/ (outline, colours, kelp and
 * jellyfish amounts, biology notes). CoastAtlas turns those files into a
 * distance-to-shore picture and data/shaders/globe_coasts.glsl draws the
 * planet from it. To add or change a coast, edit its JSON file; no code.
 *
 * What the music does:
 *   bass     the rings of swell leaving the shore, the caustic glow, the
 *            atmosphere haze, and a little extra spin
 *   mid      how fast the swell rings travel
 *   high     the sparkle of the plankton and the glint on the water
 *   beat     jellyfish bells swell, the surf line brightens
 *
 * Controls:
 *   A / f    turn to face the next coast and stay there
 *   B / r    go back to spinning
 *   Y / u    dive off the facing coast into its reef
 *   knobs    spin speed, tilt, camera distance, plankton and jellyfish
 *
 * The scene drives the camera approach and adds up the spin angle
 * (a shader has no memory between frames).
 */
export class CoastGlobeScene extends IScene {
  shader!: PShader;
  canvas = new ShaderCanvas();
  atlas = new CoastAtlas();
  atlasReady = false;

  // Spin speed in radians per second at the speed knob's default: one turn in
  // about 40 seconds. Bass adds a gentle push on top.
  readonly BASE_SPIN_PER_SECOND = 0.16;
  readonly BASS_SPIN_BOOST = 0.12;
  // How quickly the globe turns to face a coast when focusing (0..1 per 60 fps frame).
  readonly FOCUS_EASE_PER_FRAME = 0.04;
  // Longest slice of time we add up, so a hiccup cannot spin the globe wildly.
  readonly MAX_FRAME_SECONDS = 0.1;
  spin = 0; // how far the globe has turned, in radians
  focusedCoast = -1; // -1 = free spinning, otherwise a coast number
  diveTarget = -1;
  diveTime = 0;
  startSpin = 0;
  turnToWater = 0;
  waterTilt = 0;
  readonly DIVE_SECONDS = 3.6;

  pSpin = new SceneParam('spin', 'Spin Speed', 0.0, 3.0, 1.0);
  pTilt = new SceneParam('tilt', 'Tilt (degrees)', -30.0, 60.0, 0.0);
  pDist = new SceneParam('distance', 'Camera Distance', 2.0, 6.0, 3.2);
  pLife = new SceneParam('life', 'Jellyfish and Plankton', 0.0, 2.0, 1.0);
  params: SceneParam[] = [this.pSpin, this.pTilt, this.pDist, this.pLife];
  // Only the knobs the shader itself reads.
  shaderParams: SceneParam[] = [this.pLife];

  onEnter(): void {
    if (this.shader == null) this.shader = loadShader('shaders/globe_coasts.glsl'); // once, not per visit
    if (!this.atlasReady) {
      // Built once. Takes a fraction of a second, so it happens on first entry
      // and not on every scene change.
      this.atlas.loadFolder('coasts');
      this.atlas.buildAtlas();
      this.atlasReady = true;
      if (this.atlas.coasts.length !== 0) this.spin = -radians(this.atlas.coasts[0].globeLon);
    }
    this.canvas.pinnedStep = 0; // Preserve island detail at display resolution.
    this.canvas.restartClock();
  }

  onExit(): void {
    this.diveTarget = -1;
  }

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    if (this.shader == null) this.onEnter();

    // FrameClock measures the frame in nanoseconds: whole milliseconds
    // would flip between 6 and 7 at 144 fps and make the spin stutter.
    const frameSeconds = min(frameClock.frameSeconds, this.MAX_FRAME_SECONDS);
    let tilt = radians(this.pTilt.value);
    let distance = this.pDist.value;
    let dive = 0;
    if (this.diveTarget < 0) {
      this.advanceSpin(frameSeconds);
    } else {
      this.diveTime += frameSeconds;
      dive = min(1, this.diveTime / this.DIVE_SECONDS);
      // Turn while still in orbit, then close the remaining altitude exponentially.
      const align = this.smoothRamp(min(1, dive / 0.76));
      this.spin = this.startSpin + this.turnToWater * align;
      tilt = lerp(tilt, this.waterTilt, align);
      const approach = this.smoothRamp(max(0, (dive - 0.22) / 0.78));
      distance = 1 + exp(lerp(log(distance - 1), log(0.012), approach));
    }
    this.shader.set('u_dive', dive);
    this.shader.set('u_spin', cos(this.spin), sin(this.spin));
    this.shader.set('u_tilt', cos(tilt), sin(tilt));
    this.shader.set('u_camDist', distance);
    this.atlas.applyTo(this.shader);

    pg.background(0);
    this.canvas.draw(pg, this.shader, this.shaderParams);

    if (dive >= 1 && !app.sceneSwitcher.isWaiting) {
      app.sceneSwitcher.goNow(this.diveTarget); // the descent already set the timing: no waiting for a beat
      this.diveTarget = -1;
    }
  }

  // Turn the globe: either ease toward a chosen coast, or spin freely.
  advanceSpin(frameSeconds: number): void {
    const haveFocus = this.focusedCoast >= 0 && this.focusedCoast < this.atlas.coasts.length;
    if (haveFocus) {
      // A coast faces the camera when spin = -its longitude. Take the short way round.
      const target = -radians(this.atlas.coasts[this.focusedCoast].globeLon);
      const shortestWay = atan2(sin(target - this.spin), cos(target - this.spin));
      this.spin += shortestWay * ease(this.FOCUS_EASE_PER_FRAME);
    } else {
      const dwell = 0.34 + 1.7 * sq(sin(this.spin));
      this.spin += dwell * frameSeconds * this.pSpin.value * (this.BASE_SPIN_PER_SECOND + this.BASS_SPIN_BOOST * this.canvas.smoothBass);
    }
  }

  smoothRamp(t: number): number {
    return t * t * (3 - 2 * t);
  }

  startDive(): void {
    if (this.diveTarget >= 0 || app.sceneSwitcher.isWaiting) return;
    const index = this.focusedCoast >= 0 ? this.focusedCoast : this.atlas.facingCoast(this.spin);
    if (index < 0) return;
    const coast = this.atlas.coasts[index];
    const target = sceneIdFromKey(coast.reefScene);
    if (target < 0 || !sceneWithId(target)?.name.endsWith('Reef')) return;
    if (app.config.HEADACHE_FREE_MODE || app.flashGuardOn) {
      app.switchScene(target);
      return;
    }
    const x = coast.diveX * sin(coast.patchRadians);
    const y = coast.diveY * sin(coast.patchRadians);
    const z = sqrt(max(0, 1 - x * x - y * y));
    const lat = radians(coast.globeLat);
    this.waterTilt = asin(constrain(y * cos(lat) + z * sin(lat), -1, 1));
    const goal = -radians(coast.globeLon) - atan2(x, z * cos(lat) - y * sin(lat));
    this.startSpin = this.spin;
    this.turnToWater = atan2(sin(goal - this.spin), cos(goal - this.spin));
    this.diveTime = 0;
    this.diveTarget = target;
  }

  focusNextCoast(): void {
    if (this.atlas.coasts.length === 0) return;
    // From free spin, focus the coast already facing us; otherwise step on.
    this.focusedCoast = this.focusedCoast < 0 ? this.atlas.facingCoast(this.spin) : (this.focusedCoast + 1) % this.atlas.coasts.length;
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  applyController(c: Controller): void {
    if (this.diveTarget >= 0) return;
    if (c.aJustPressed) this.focusNextCoast();
    if (c.bJustPressed) this.focusedCoast = -1;
    if (c.yJustPressed) this.startDive();
  }

  handleKey(k: string): void {
    if (this.diveTarget >= 0) return;
    if (k === 'f' || k === 'F') this.focusNextCoast();
    else if (k === 'r' || k === 'R') this.focusedCoast = -1;
    else if (k === 'u' || k === 'U') this.startDive();
  }

  getCodeLines(): string[] {
    return [
      '=== Coast Globe ===',
      '// drawn at ' + int(this.canvas.currentScale() * 100) + '% size, one pass per pixel',
      'hit   = ray-sphere: t = -b - sqrt(b*b - c)',
      'map   = (g.east, g.north) / sin(patchRadius)',
      'sdf   = distance to shore: sea +, land -, shore 0',
      'swell = sin(38 sdf - time)   kelp = band(sdf)',
      'bass: swell, haze   mid: swell speed   high: sparkle',
      'data/coasts/*.json - edit a coast, no code',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [
      new ControllerLayout('A Button', 'Face the next coast'),
      new ControllerLayout('B Button', 'Spin freely again'),
      new ControllerLayout('Y Button', 'Dive into reef'),
    ];
  }
}
