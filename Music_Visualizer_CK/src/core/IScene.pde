/**
 * IScene
 *
 * The standard interface for all visualizer scenes.
 * This allows the main sketch to manage scenes uniformly via a registry.
 */
interface IScene {
  /**
   * Main render method called every frame when this scene is active.
   * Renders its visuals to the provided PGraphics buffer.
   */
  void drawScene(PGraphics pg);

  // Called after each 60 Hz analysis update, including catch-up ticks on slow displays.
  default void onAudioTick() {}

  /**
   * Called once when the application switches TO this scene.
   * Use for resetting state or initializing transients.
   */
  void onEnter();

  /**
   * Called once when the application switches AWAY from this scene.
   * Use for cleanup.
   */
  void onExit();

  /**
   * Handles gamepad/controller input for the active scene.
   */
  void applyController(Controller c);

  /**
   * Handles scene-specific keyboard input.
   */
  void handleKey(char k);

  /**
   * Called when the mouse wheel is scrolled. delta is -1 (up/zoom-in) or +1 (down/zoom-out).
   * Default: no-op. Override in scenes that support scroll-zoom.
   */
  default void handleMouseWheel(int delta) {}

  /**
   * Key released, for scenes that act while a key is held (e.g. WASD movement).
   */
  default void handleKeyReleased(char k) {}

  /**
   * Mouse button pressed / dragged / released, in sketch pixels. button is LEFT, RIGHT or CENTER.
   */
  default void handleMousePressed(int button, float x, float y) {}
  default void handleMouseDragged(int button, float x, float y) {}
  default void handleMouseReleased(int button) {}

  /**
   * True if this scene uses key k itself, so the sketch's global single-key
   * shortcuts (song pause, hotkey scenes, backgrounds) skip it while the scene is on.
   */
  default boolean claimsKey(char k) { return false; }

  // ── Registry metadata (see SceneRegistry.pde) ──────────────────────────────
  // A scene describes itself here, in its own file, so adding one never
  // needs a special case in a shared file.

  /** In LB/RB and number-key cycling. Only read for scenes added in registerNewScenes(); the original scenes use CURATED_SCENE_ORDER. */
  default boolean inRotation() { return true; }

  /** Folder in the web scene picker. Only read for new scenes; the original scenes are placed in SceneGroups.pde. */
  default String sceneGroup() { return NEW_SCENES_GROUP; }

  /** True if the scene uses the D-pad itself, so the global D-pad background toggles stay off while it is on. */
  default boolean claimsDpad() { return false; }

  /**
   * Called once while the app starts up. Scenes whose first frame is slow (building
   * big 3D shapes, compiling shaders) do that work here, drawing into pg, so that
   * switching to them later in a show doesn't freeze the picture. Default: nothing.
   */
  default void warmUp(PGraphics pg) {}

  /**
   * Warm-up work that needs no graphics card (painting images in Java, building
   * tables), run on a background thread before warmUp(), so the startup screen
   * keeps moving. Never draw or touch a PGraphics or PShape here. Default: nothing.
   */
  default void prepareOffThread() {}

  /**
   * True if this scene draws a new picture on every screen refresh (144 Hz on a
   * 144 Hz display) instead of only on the 60 Hz logic ticks. Only say yes if
   * every animation in drawScene() moves by elapsed time, not by a fixed amount
   * per call (lerp(x, y, 0.1) per frame runs 2.4x faster at 144 Hz), and beats
   * are acted on once per beat (see UnderwaterReefScene.beatThisTick()).
   */
  default boolean rendersEveryFrame() { return false; }

  /** True if warmUp() does real work, so startup shows a loading screen for it. */
  default boolean needsWarmUp() { return false; }

  /**
   * Optional: live-tweakable knobs this scene exposes (see SceneParam).
   * Returned objects are the source of truth - the scene reads param.value in
   * drawScene(). Controller, keyboard, and the web UI all drive these same
   * objects through ParamRouter, so declaring a knob here makes it reachable
   * from every input at once. Default: none.
   */
  default SceneParam[] getParams() { return null; }

  /**
   * Optional: lines for a small badge in the bottom-right HUD stack, drawn
   * just above the AUDIO badge and in its style, e.g. MilkDrop's preset name.
   * First line is the title row ("=== MILKDROP ==="). Called every frame, so
   * return cached strings. Default: none (no badge).
   */
  default String[] hudBadgeLines() { return null; }

  /**
   * Returns an array of strings to display in the code overlay.
   * Return an empty array if no overlay is needed.
   */
  String[] getCodeLines();

  /**
   * Returns an array of controller mappings describing this scene's controls.
   * Used to dynamically render a "Controller Guide" overlay.
   * Return an empty array or null if no guide is needed.
   *
   * Example:
   *   new ControllerLayout("LStick ↕", "Rotate faster"),
   *   new ControllerLayout("A Button", "Inject beat"),
   */
  ControllerLayout[] getControllerLayout();
}
