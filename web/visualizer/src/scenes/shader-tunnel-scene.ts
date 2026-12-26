import { Controller } from '../core/controller';
import { ControllerLayout } from '../core/controller-layout';
import { frameClock } from '../core/frame-clock';
import { IScene } from '../core/i-scene';
import { SceneParam } from '../core/scene-param';
import { ShaderCanvas } from '../core/shader-canvas';
import { PGraphics, PShader, int, loadShader, min, round } from '../processing/index';

/**
 * ShaderTunnelScene - neon tunnel drawn entirely by data/shaders/tunnel.glsl.
 *
 * This is the template for fast shader scenes. The scene itself only does what
 * a shader cannot:
 *   - load the shader file
 *   - add up how far we have travelled (speed changes with the music, and a
 *     shader has no memory between frames)
 *   - declare the live knobs (the phone Tweaks tab and controller drive them)
 * ShaderCanvas does the rest: audio inputs, drawing at a smaller size when the
 * laptop is struggling, and stretching the result up to the screen.
 *
 * To make another shader scene: copy this file, change the shader name, the
 * knobs, and the lines marked "per scene".
 */
export class ShaderTunnelScene extends IScene {
  shader!: PShader;
  canvas = new ShaderCanvas();

  // How fast we fly. Bass adds a push on top of this.
  readonly BASE_SPEED = 0.35;
  readonly BASS_SPEED_BOOST = 0.9;
  // Longest single step of time we add up, so a hitch cannot teleport us.
  readonly MAX_FRAME_SECONDS = 0.1;

  travel = 0;

  pSpeed = new SceneParam('speed', 'Flight Speed', 0.2, 3.0, 1.0);
  pTwist = new SceneParam('twist', 'Spiral Twist', -3.0, 3.0, 1.0);
  pSpokes = new SceneParam('spokes', 'Spokes', 3.0, 24.0, 12.0);
  pWall = new SceneParam('wall', 'Wall: Grid / Braid / Scales', 0, 2, 0);
  params: SceneParam[] = [this.pSpeed, this.pTwist, this.pSpokes, this.pWall];
  // Only the knobs the shader itself reads. Flight speed is used here in Java.
  shaderParams: SceneParam[] = [this.pTwist, this.pSpokes, this.pWall];

  onEnter(): void {
    if (this.shader == null) this.shader = loadShader('shaders/tunnel.glsl'); // once: a reload per visit leaks a GL program
    this.canvas.restartClock();
  }

  onExit(): void {}

  rendersEveryFrame(): boolean {
    return true;
  }

  drawScene(pg: PGraphics): void {
    if (this.shader == null) this.onEnter();

    // FrameClock measures the frame in nanoseconds: whole milliseconds
    // would flip between 6 and 7 at 144 fps and make the flight stutter.
    const frameSeconds = min(frameClock.frameSeconds, this.MAX_FRAME_SECONDS);

    // Fly faster on loud bass. canvas.smoothBass is already eased, so this
    // speeds up and slows down smoothly instead of twitching.
    this.travel += frameSeconds * this.pSpeed.value * (this.BASE_SPEED + this.BASS_SPEED_BOOST * this.canvas.smoothBass);
    this.shader.set('u_travel', this.travel); // per scene

    pg.background(0);
    this.canvas.draw(pg, this.shader, this.shaderParams);
  }

  getParams(): SceneParam[] {
    return this.params;
  }

  applyController(c: Controller): void {} // knobs are driven through getParams()
  handleKey(k: string): void {
    if (k === 'c' || k === 'C') this.pWall.value = (round(this.pWall.value) + 1) % 3;
  }

  getCodeLines(): string[] {
    return [
      '=== Shader Tunnel ===  C: cycle wall',
      '// one pass per pixel, drawn at ' + int(this.canvas.currentScale() * 100) + '% size',
      'depth  = 1.0 / (radius + 0.05);',
      'rings  = stripe(depth * 0.35 + travel, width);',
      'spokes = stripe(angle / TAU * n + depth * twist, 0.05);',
      'bass: thicker rings + flies faster   mid: colour',
      'data/shaders/tunnel.glsl - read the comments',
    ];
  }

  getControllerLayout(): ControllerLayout[] {
    return [];
  }
}
