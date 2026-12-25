import { SCENE_ORIGINAL } from './scene-ids';
import { getenv } from '../processing/java';

export class Config {
  // Verbose runtime logging (per-second SCENE/CONTROLLER/FPS heartbeat).
  // Set true via .devverbose file in sketch dir. Off by default - same info
  // is in the HUD and on /operator.
  VERBOSE_LOG = false;

  CIRCUIT_TEXT = 'CK';
  PULSE_VALUE = 0;
  HEART_PULSE = 0;
  HEART_COLS = 0;

  DASH_LINE_SPEED = 0;
  DASH_LINE_SPEED_LIMIT = 0;
  DASH_LINE_SPEED_INCREASING = false;

  HANDY_RENDERERS_COUNT = 0;

  MIN_HANDY_RENDERER_POSITION = 0;
  MAX_HANDY_RENDERER_POSITION = 0;
  CURRENT_HANDY_RENDERER_POSITION = 0;

  APPEAR_HAND_DRAWN = false;

  DRAW_DIAMONDS = false;
  DRAW_FINS = false;
  DRAW_WAVEFORM = false;
  // Keep the shared diagram unavailable until its layout and dismissal are fixed.
  // Separate from visibility so a saved setting cannot reactivate it.
  static readonly CONTROLLER_GUIDE_ENABLED = false;
  SHOW_CONTROLLER_GUIDE = false;

  FIN_REDNESS_ANGRY = false;
  ANIMATED = false;

  LAST_FIN_CHECK = 0;
  FINS = 0;
  FIN_REDNESS = 0;

  canChangeFinDirection = false;

  canChangePlasmaFlow = false;
  finRotationClockWise = false;

  BEZIER_Y_OFFSET = 0;
  MAX_BEZIER_Y_OFFSET = 0;
  MIN_BEZIER_Y_OFFSET = 0;

  WAVE_MULTIPLIER = 0;

  DRAW_TUNNEL = false;

  LAST_PLASMA_CHECK = 0;
  PLASMA_INCREMENTING = false;
  PLASMA_SIZE = 0;

  PLASMA_SEED = 0;

  DRAW_PLASMA = false;
  DRAW_POLAR_PLASMA = false;

  DIAMOND_DISTANCE_FROM_CENTER = 0;

  DIAMOND_CAN_CHANGE_CENTER_DISANCE = false;
  DIAMON_CAN_CHANGE_X_WIDTH = false;

  DIAMOND_WIDTH_OFFSET = 0;
  DIAMOND_HEIGHT_OFFSET = 0;

  DIAMOND_RIGHT_EDGE_X = 0;
  DIAMOND_LEFT_EDGE_X = 0;

  DIAMOND_RIGHT_EDGE_Y = 0;
  DIAMOND_LEFT_EDGE_Y = 0;

  MAX_DIAMOND_DISTANCE = 0;
  MIN_DIAMOND_DISTANCE = 0;

  INCREMENT_DIAMOND_DISTANCE = false;

  DRAW_INNER_DIAMONDS = false;

  CURRENT_BLEND_MODE_INDEX = 0;

  BACKGROUND_ENABLED = false;

  bandsPerOctave = 0;

  SONG_TO_VISUALIZE!: string;

  STATE = 0;

  GLOBAL_REDNESS = 0;

  EPILEPSY_MODE_ON = false;
  HEADACHE_FREE_MODE = false;

  SONG_PLAYING = false;
  SONG_NAME!: string;

  USING_CONTROLLER = false;

  // Audio input mode: "FILE" (default) or "DEVICE" (real-time capture)
  AUDIO_INPUT_MODE = 'FILE';
  SELECTED_AUDIO_DEVICE_INDEX = 0;
  // DEVICE mode: when the live input goes dead silent (pulled cable, muted
  // desk channel, capture device missing) feed scenes a gentle synthetic
  // pulse instead of letting them freeze flat. See Audio.forward().
  // Explicit show fallback only. Pausing a player should normally mean silence.
  IDLE_PULSE_ON_SIGNAL_LOSS = '1' === getenv('MV_IDLE_PULSE');

  LOGGING_ENABLED = false;

  RAINBOW_FINS = false;

  SCREEN_RECORDING = false;
  SHOW_CODE = false;
  SHOW_METADATA = false;
  // Startup screen (StartupScene.pde) at launch. Web flag; the screen's own
  // "Show at launch" row turns it off for power users.
  STARTUP_SCREEN = true;
  SHOW_VOLUME_HUD = false; // Toggle with 'V' key
  BLOOM_ENABLED = false;

  LOW_POWER_MODE = false;
  LOW_POWER_SCALE = 0;

  // Stage render cap: when window is taller than this, sceneBuffer renders at
  // this height (with aspect-matched width) and is upscaled to the window via
  // a single image() blit. Keeps every scene calibrated for 1080p baseline
  // while giving 4K stage projectors ~4x GPU headroom. Set to 0 to disable.
  STAGE_RENDER_CAP_HEIGHT = 0;

  songList!: string[];
  currentSongIndex = 0;

  TUNNEL_ZOOM_INCREMENT = 0;

  logicalFrameCount = 0;

  constructor() {
    this.PULSE_VALUE = 19.0;
    this.HEART_PULSE = 10.0;
    this.HEART_COLS = 9;

    this.DASH_LINE_SPEED = 0.5;
    this.DASH_LINE_SPEED_LIMIT = 69;
    this.DASH_LINE_SPEED_INCREASING = true;

    this.canChangePlasmaFlow = false;
    this.PLASMA_INCREMENTING = true;
    this.PLASMA_SIZE = 128;

    this.PLASMA_SEED = 0;

    this.DRAW_PLASMA = false;
    this.DRAW_POLAR_PLASMA = false;

    this.DRAW_TUNNEL = false;
    this.TUNNEL_ZOOM_INCREMENT = 400;

    this.MIN_HANDY_RENDERER_POSITION = 0;
    this.CURRENT_HANDY_RENDERER_POSITION = 0;

    this.APPEAR_HAND_DRAWN = true;

    this.DRAW_DIAMONDS = true;
    this.DRAW_FINS = true;
    this.DRAW_WAVEFORM = true;

    this.FIN_REDNESS_ANGRY = true;
    this.ANIMATED = true;

    this.FINS = 8.0;
    this.FIN_REDNESS = 1;

    this.canChangeFinDirection = true;
    this.finRotationClockWise = false;

    this.BEZIER_Y_OFFSET = -50;
    this.MAX_BEZIER_Y_OFFSET = 40;
    this.MIN_BEZIER_Y_OFFSET = -140;

    this.WAVE_MULTIPLIER = 50.0;

    this.DIAMOND_CAN_CHANGE_CENTER_DISANCE = true;
    this.DIAMON_CAN_CHANGE_X_WIDTH = true;

    this.DIAMOND_WIDTH_OFFSET = 0.0;
    this.DIAMOND_HEIGHT_OFFSET = 0.0;

    this.INCREMENT_DIAMOND_DISTANCE = true;

    this.DRAW_INNER_DIAMONDS = false;

    this.CURRENT_BLEND_MODE_INDEX = 0;

    this.BACKGROUND_ENABLED = true;

    this.bandsPerOctave = 4;

    this.SONG_TO_VISUALIZE = '';

    this.STATE = SCENE_ORIGINAL;

    this.GLOBAL_REDNESS = 0.0;

    this.EPILEPSY_MODE_ON = false;
    this.HEADACHE_FREE_MODE = false;

    this.SONG_PLAYING = false;
    this.SONG_NAME = '';

    this.USING_CONTROLLER = false;

    this.RAINBOW_FINS = false;

    this.SCREEN_RECORDING = false;
    this.SHOW_CODE = false;
    this.LOGGING_ENABLED = false;
    this.BLOOM_ENABLED = false;
    this.SHOW_METADATA = false;
    this.SHOW_VOLUME_HUD = false;

    this.LOW_POWER_MODE = false;
    this.LOW_POWER_SCALE = 2;

    // Default disabled: stretch-blit from a smaller sceneBuffer to the main
    // canvas produced asymmetric offsets on some drivers. Opt in with
    // --render-cap=1080 once we've root-caused the stretch path.
    this.STAGE_RENDER_CAP_HEIGHT = 0;

    this.logicalFrameCount = 0;

    this.songList = [];
    this.currentSongIndex = 0;
  }

  // Soothing-mode multiplier. 1.0 = full intensity, lower = calmer.
  // Use to scale flash alpha, strobe amplitude, particle counts, beat-driven jolts.
  calmFactor(): number {
    return this.HEADACHE_FREE_MODE ? 0.35 : 1.0;
  }
  calm(): boolean {
    return this.HEADACHE_FREE_MODE;
  }
}
