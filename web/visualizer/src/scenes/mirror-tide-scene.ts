import { SceneParam } from '../core/scene-param';
import { exp, lerp } from '../processing/index';
import { PerformanceShaderScene } from './performance-shader-scene';

export class MirrorTideScene extends PerformanceShaderScene {
  constructor() {
    super(
      'mirror_tide',
      'Bass lifts the swell, beats ripple across the water, highs light the foam.',
      [
        new SceneParam('pan', 'Sun X', -0.52, 0.52, 0.12),
        new SceneParam('lift', 'Sun height', 0.04, 0.35, 0.19),
        new SceneParam('swell', 'Swell', 0.15, 2.0, 0.85),
        new SceneParam('speed', 'Speed', 0, 2.5, 1),
        new SceneParam('lens', 'Zoom', 0.7, 2.2, 1),
      ],
      'Lure ripple',
      'Eclipse',
      'Aurora',
    );
  }

  // Remember the boat position at emission as a phase, so a speeding or
  // reversing boat cannot drag an expanding ring along with it.
  lureAge = 0;
  bowAge = 0;
  lurePhase = 0;
  bowPhase = 0;
  castPhase = 0;

  // Crew and fishing run forward even when drift is stopped or reversed.
  dance = 0;
  accent = 0;
  fishing = 0;
  releasePhase = 0;

  onEnter(): void {
    super.onEnter();
    this.dance = this.accent = 0;
    this.fishing = 0;
    this.lurePhase = this.bowPhase = this.releasePhase = this.phase;
    this.lureAge = 0;
    this.bowAge = 0.84;
  }

  setSceneInputs(dt: number): void {
    // Ease the beat envelope instead of snapping the joints on each onset.
    this.accent = lerp(this.accent, this.canvas.beatPulse, 1 - exp(-8 * dt));
    this.dance += dt * (2.55 + 1.4 * this.accent + 0.65 * this.canvas.smoothMid);
    const before = this.fishing;
    this.fishing = (this.fishing + dt) % 12;
    if (before < 7 && this.fishing >= 7) this.releasePhase = this.phase;
    this.program.set('u_crew', this.dance, this.accent, this.fishing, this.releasePhase);
    this.lureAge += dt;
    this.bowAge += dt;
    if (this.lureAge >= 3) {
      this.lureAge -= 3;
      this.lurePhase = this.phase;
    }
    if (this.bowAge >= 3) {
      this.bowAge -= 3;
      this.bowPhase = this.phase;
    }
    if (this.pulseAge <= dt) this.castPhase = this.phase;
    this.program.set('u_emission', this.lurePhase, this.bowPhase, this.castPhase);
    this.program.set('u_age', this.lureAge, this.bowAge);
  }
}
