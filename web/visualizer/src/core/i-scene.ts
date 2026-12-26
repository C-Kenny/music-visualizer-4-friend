import { Controller } from './controller';
import { ControllerLayout } from './controller-layout';
import { SceneParam } from './scene-param';
import { PGraphics } from '../processing/index';

/**
 * IScene
 *
 * The standard interface for all visualizer scenes.
 * This allows the main sketch to manage scenes uniformly via a registry.
 */
export abstract class IScene {
  /**
   * Main render method called every frame when this scene is active.
   * Renders its visuals to the provided PGraphics buffer.
   */
  abstract drawScene(pg: PGraphics): void;

  // Called after each 60 Hz analysis update, including catch-up ticks on slow displays.
  onAudioTick(): void {}

  /**
   * Called once when the application switches TO this scene.
   * Use for resetting state or initializing transients.
   */
  abstract onEnter(): void;

  /**
   * Called once when the application switches AWAY from this scene.
   * Use for cleanup.
   */
  abstract onExit(): void;

  /**
   * Handles gamepad/controller input for the active scene.
   */
  abstract applyController(c: Controller): void;

  /**
   * Handles scene-specific keyboard input.
   */
  abstract handleKey(k: string): void;

  /**
   * Called when the mouse wheel is scrolled. delta is -1 (up/zoom-in) or +1 (down/zoom-out).
   * Default: no-op. Override in scenes that support scroll-zoom.
   */
  handleMouseWheel(delta: number): void {}

  /**
   * Key released, for scenes that act while a key is held (e.g. WASD movement).
   */
  handleKeyReleased(k: string): void {}

  /**
   * Mouse button pressed / dragged / released, in sketch pixels. button is LEFT, RIGHT or CENTER.
   */
  handleMousePressed(button: number, x: number, y: number): void {}
  handleMouseDragged(button: number, x: number, y: number): void {}
  handleMouseReleased(button: number): void {}

  /**
   * True if this scene uses key k itself, so the sketch's global single-key
   * shortcuts (song pause, hotkey scenes, backgrounds) skip it while the scene is on.
   */
  claimsKey(k: string): boolean {
    return false;
  }

  /** True if the scene uses the D-pad itself, so the global D-pad background toggles stay off while it is on. */
  claimsDpad(): boolean {
    return false;
  }

  /**
   * Called once while the app starts up. Scenes whose first frame is slow (building
   * big 3D shapes, compiling shaders) do that work here, drawing into pg, so that
   * switching to them later in a show doesn't freeze the picture. Default: nothing.
   */
  warmUp(pg: PGraphics): void {}

  /**
   * Warm-up work that needs no graphics card (painting images in Java, building
   * tables), run on a background thread before warmUp(), so the startup screen
   * keeps moving. Never draw or touch a PGraphics or PShape here. Default: nothing.
   */
  prepareOffThread(): void {}

  /**
   * True if this scene draws a new picture on every screen refresh (144 Hz on a
   * 144 Hz display) instead of only on the 60 Hz logic ticks. Only say yes if
   * every animation in drawScene() moves by elapsed time, not by a fixed amount
   * per call (lerp(x, y, 0.1) per frame runs 2.4x faster at 144 Hz), and beats
   * are acted on once per beat (see UnderwaterReefScene.beatThisTick()).
   */
  rendersEveryFrame(): boolean {
    return false;
  }

  /** True if warmUp() does real work, so startup shows a loading screen for it. */
  needsWarmUp(): boolean {
    return false;
  }

  /**
   * Optional: live-tweakable knobs this scene exposes (see SceneParam).
   * Returned objects are the source of truth - the scene reads param.value in
   * drawScene(). Controller, keyboard, and the web UI all drive these same
   * objects through ParamRouter, so declaring a knob here makes it reachable
   * from every input at once. Default: none.
   */
  getParams(): SceneParam[] {
    return null;
  }

  /**
   * Optional: lines for a small badge in the bottom-right HUD stack, drawn
   * just above the AUDIO badge and in its style, e.g. MilkDrop's preset name.
   * First line is the title row ("=== MILKDROP ==="). Called every frame, so
   * return cached strings. Default: none (no badge).
   */
  hudBadgeLines(): string[] {
    return null;
  }

  /**
   * Returns an array of strings to display in the code overlay.
   * Return an empty array if no overlay is needed.
   */
  abstract getCodeLines(): string[];

  /**
   * Returns an array of controller mappings describing this scene's controls.
   * Used to dynamically render a "Controller Guide" overlay.
   * Return an empty array or null if no guide is needed.
   *
   * Example:
   *   new ControllerLayout("LStick ↕", "Rotate faster"),
   *   new ControllerLayout("A Button", "Inject beat"),
   */
  abstract getControllerLayout(): ControllerLayout[];

  /** Numbers of the scenes this one shows inside itself, so they are ready before it starts. */
  embeddedScenes(): readonly number[] {
    return [];
  }
}
