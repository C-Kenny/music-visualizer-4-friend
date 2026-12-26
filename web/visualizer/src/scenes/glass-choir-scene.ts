import { SceneParam } from '../core/scene-param';
import { exp, lerp } from '../processing/index';
import { PerformanceShaderScene } from './performance-shader-scene';

export class GlassChoirScene extends PerformanceShaderScene {
  constructor() {
    super(
      'glass_choir',
      'Bass opens the braid, beats flex the glass, highs catch the edges.',
      [
        new SceneParam('twist', 'Twist', -2, 2, 0.6),
        new SceneParam('size', 'Scale', 0.55, 1.45, 1.0),
        new SceneParam('fold', 'Fold', 0.1, 1.5, 0.85),
        new SceneParam('speed', 'Speed', 0, 2.5, 1),
        new SceneParam('lens', 'Ribbon width', 0.35, 2.4, 1),
      ],
      'Resonate',
      'Six petals',
      'Prism echoes',
    );
  }

  bassFlow = 0;

  midFlow = 0;

  highFlow = 0;

  beatFlow = 0;

  onEnter(): void {
    super.onEnter();
    this.bassFlow = this.midFlow = this.highFlow = this.beatFlow = 0;
  }

  // A second low pass rounds the attack, including the canvas beat impulse.
  setSceneInputs(dt: number): void {
    const follow = 1 - exp(-6 * dt);
    this.bassFlow = lerp(this.bassFlow, this.canvas.smoothBass, follow);
    this.midFlow = lerp(this.midFlow, this.canvas.smoothMid, follow);
    this.highFlow = lerp(this.highFlow, this.canvas.smoothHigh, 1 - exp(-10 * dt));
    this.beatFlow = lerp(this.beatFlow, this.canvas.beatPulse, 1 - exp(-12 * dt));
    this.program.set('flow', this.bassFlow, this.midFlow, this.highFlow, this.beatFlow);
  }
}
