// Starts the browser visualizer: loads the sketch's data files, opens the
// graphics card through the three.js renderer, fills in the shared app object
// and runs the scene's frames the way the desktop sketch does.
//
//   ?scene=Name          which scene to show (default Original)
//   ?still=4.25          draw that moment of the synthetic test pulse and stop
//                        (also ?w=1280&h=720 and ?hud=1 to show the readout)
//
// Without ?still the page runs the live app: silent demo, songs, microphone
// or shared tab, with the start dialog and player controls.
import * as THREE from 'three';
import { app } from './core/app';
import { Audio } from './core/audio';
import { AudioAnalyser } from './core/audio-analyser';
import { Config } from './core/config';
import { Controller } from './core/controller';
import { DropPredictor } from './core/drop-predictor';
import { frameClock, LOGIC_TICK_MS, TUNED_AT_FPS } from './core/frame-clock';
import type { IScene } from './core/i-scene';
import { ParamAutoPilot } from './core/param-auto-pilot';
import { SCENES, SHOW_ORDER, sceneIdFromKey, sceneNamed, sceneWithId } from './scenes/index';
import { SpatialAudio } from './core/spatial-audio';
import { TempoLock } from './core/tempo-lock';
import { fillIdlePulse } from './audio/idle-pulse';
import { loadBrowserAssets } from './browser/data-files';
import { AudioInput } from './browser/audio-input';
import { Interface } from './browser/interface';
import { SceneChanger } from './browser/scene-changer';
import { loadSettings } from './browser/settings';
import { PGraphics, P3D, ENABLE_DEPTH_TEST, CENTER, CORNER, RGB } from './processing/index';
import { ThreeRenderer } from './processing/renderer';

const SAMPLE_RATE = 44100;
const BLOCK_SAMPLES = 1024;
const SMOOTHING = 2;
const SHARPEST_SCREEN_RATIO = 2;

const canvas = document.getElementById('picture') as HTMLCanvasElement;

await loadBrowserAssets();

THREE.ColorManagement.enabled = false;
const three = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
three.outputColorSpace = THREE.LinearSRGBColorSpace;
const renderer = new ThreeRenderer(three);
PGraphics.renderer = renderer;

app.config = new Config();
app.analyzer = new AudioAnalyser();
app.spatial = new SpatialAudio();
app.controller = new Controller();
app.tempoLock = new TempoLock();
app.dropPredictor = new DropPredictor();
app.paramAutoPilot = new ParamAutoPilot();
app.paramAutoPilot.enabled = false;
app.sceneSwitcher.activeOrder = [...SHOW_ORDER];

const query = new URLSearchParams(location.search);
const requested = sceneIdFromKey(query.get('scene'));
const entry = requested >= 0 ? sceneWithId(requested) : sceneNamed('Original');

function sceneBuffer(width: number, height: number): PGraphics {
  const buffer = app.createGraphics(width, height, P3D);
  buffer.smooth(SMOOTHING);
  buffer.beginDraw();
  buffer.background(0);
  buffer.endDraw();
  return buffer;
}

// Not put in app.scenes here: Table Tennis may be drawing the scene that has
// this number inside itself, and must not be handed one that never started.
async function loadScene(id: number): Promise<IScene> {
  const wanted = sceneWithId(id);
  const Scene = await wanted.load();
  const scene = new Scene();
  for (const embedded of scene.embeddedScenes()) {
    const other = SCENES.find((each) => each.id === embedded);
    if (other && app.scenes[embedded] == null) app.scenes[embedded] = new (await other.load())();
  }
  if (scene.needsWarmUp()) {
    scene.prepareOffThread();
    scene.warmUp(app.sceneBuffer);
  }
  return scene;
}

function drawScene(scene: { drawScene(pg: PGraphics): void }, pg: PGraphics): void {
  pg.beginDraw();
  pg.colorMode(RGB, 255);
  pg.rectMode(CORNER);
  pg.ellipseMode(CENTER);
  pg.imageMode(CORNER);
  pg.hint(ENABLE_DEPTH_TEST);
  pg.textFont(app.monoFont);
  pg.pushStyle();
  pg.pushMatrix();
  frameClock.beginSceneFrame(app.config.STATE);
  scene.drawScene(pg);
  pg.popMatrix();
  pg.popStyle();
  pg.endDraw();
}

function hearTestPulse(tickSeconds: number): void {
  const block = new Float32Array(BLOCK_SAMPLES);
  fillIdlePulse(block, SAMPLE_RATE, tickSeconds);
  app.audio.hear([{ left: block, right: block }]);
  app.audio.forward();
  app.audio.detectBeat();
  app.analyzer.update(app.audio);
  app.spatial.update(app.audio);
}

async function runStill(seconds: number): Promise<void> {
  const width = Math.max(1, Number(query.get('w') ?? 1280));
  const height = Math.max(1, Number(query.get('h') ?? 720));
  app.config.SONG_NAME = 'test pulse';
  app.flashGuardOn = false;
  app.showsHud = query.get('hud') === '1';
  app.resize(width, height);
  app.sceneBuffer = sceneBuffer(width, height);
  // The desktop capture played its silent 3 s test file underneath the pulse;
  // scenes only read its length and playhead for the progress line.
  const songLength = 3000;
  const quietPlayer = {
    position: () => Math.min((frameClock.pretendDraws / frameClock.fixedFps) * 1000, songLength),
    length: () => songLength,
    isPlaying: () => false,
    sampleRate: () => SAMPLE_RATE,
    play() {},
    pause() {},
  };
  app.audio = new Audio({ sampleRate: SAMPLE_RATE, blockSize: BLOCK_SAMPLES, live: false, player: quietPlayer });
  three.setPixelRatio(1);
  three.setSize(width, height, false);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.style.inset = 'auto';
  canvas.style.left = '0';
  canvas.style.top = '0';

  frameClock.fixedFps = TUNED_AT_FPS;
  frameClock.pretendDraws = 0;
  frameClock.pretendTicksRun = 0;
  frameClock.lastTickSeen = -1;
  frameClock.sceneShown = -1;
  frameClock.seedRandomness();
  app.config.STATE = entry.id;
  const scene = await loadScene(entry.id);
  app.scenes[entry.id] = scene;
  frameClock.seedRandomness();
  scene.onEnter();

  const frames = Math.max(1, Math.round(seconds * TUNED_AT_FPS));
  for (let frame = 1; frame <= frames; frame++) {
    frameClock.fixedModeMillisThisDraw();
    app.config.logicalFrameCount = frame;
    hearTestPulse(frameClock.pretendTickSeconds());
    scene.onAudioTick();
    drawScene(scene, app.sceneBuffer);
  }
  renderer.show(app.sceneBuffer, { enabled: false, seconds: frames / TUNED_AT_FPS });
  scene.onExit();
  document.body.classList.add('bare');
  document.title = 'still ready';
  document.documentElement.dataset.still = 'ready';
}

async function runLive(): Promise<void> {
  const settings = loadSettings();
  app.flashGuardOn = settings.flashGuard;
  // The HTML readout replaces the in-picture desktop HUD on the web page.
  app.showsHud = false;
  const audioInput = new AudioInput();
  audioInput.setVolume(settings.volume);
  let blackout = false;
  const ui = new Interface({
    audio: audioInput,
    settings,
    stop: () => {
      blackout = !blackout;
    },
    onFlashGuard: (on) => {
      app.flashGuardOn = on;
    },
    stepScene: (direction) => stepScene(direction),
  });

  const fit = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, SHARPEST_SCREEN_RATIO);
    const width = Math.max(1, Math.round(window.innerWidth * ratio));
    const height = Math.max(1, Math.round(window.innerHeight * ratio));
    three.setPixelRatio(1);
    three.setSize(width, height, false);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    app.resize(width, height);
    app.sceneBuffer = sceneBuffer(width, height);
  };

  frameClock.seedRandomness();
  app.config.STATE = entry.id;
  fit();
  const first = await loadScene(entry.id);
  app.scenes[entry.id] = first;
  first.onEnter();
  ui.showSceneName(entry.title);
  window.addEventListener('resize', fit);

  const show = (nowSeconds: number) => {
    drawScene(changer.scene, app.sceneBuffer);
    renderer.show(app.sceneBuffer, { enabled: app.flashGuardOn, seconds: nowSeconds });
  };

  const changer = new SceneChanger<IScene>({
    first: { id: entry.id, scene: first },
    load: loadScene,
    changed: (id, scene) => {
      app.scenes[id] = scene;
      app.config.STATE = id;
      frameClock.sceneShown = -1;
      ui.showSceneName(sceneWithId(id).title);
    },
    failed: (id, error) => {
      console.error(error);
      ui.toast(`${sceneWithId(id).title} could not be loaded. Check the connection and try again.`);
    },
  });
  const stepScene = (direction: number): void => void changer.step(app.sceneSwitcher.activeOrder, direction);
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    if ((event.target as Element | null)?.closest?.('input, button, textarea, select')) return;
    if (event.key === ']' || event.key === 'ArrowRight') stepScene(1);
    else if (event.key === '[' || event.key === 'ArrowLeft') stepScene(-1);
  });

  const startDemo = query.has('demo') || query.get('audio') === 'demo' || query.get('autostart') === 'demo';
  if (startDemo) {
    audioInput.useDemo('demo');
    ui.refresh();
  } else {
    ui.openStart();
  }

  show(performance.now() / 1000);
  let last = performance.now();
  let brightness = 1;
  let framesSinceReadout = 0;
  let readoutAt = last;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const elapsed = frameClock.liveStepMillis(now - last);
    last = now;
    app.accumulator += elapsed;
    let ticked = false;
    while (app.accumulator >= LOGIC_TICK_MS) {
      app.accumulator -= LOGIC_TICK_MS;
      app.config.logicalFrameCount++;
      audioInput.tick(now / 1000);
      app.audio.forward();
      app.audio.detectBeat();
      app.analyzer.update(app.audio);
      app.spatial.update(app.audio);
      changer.scene.onAudioTick();
      brightness += ((blackout ? 0 : 1) - brightness) * 0.08;
      ticked = true;
    }
    if (ticked || changer.scene.rendersEveryFrame()) show(now / 1000);
    canvas.style.opacity = brightness > 0.995 ? '' : String(brightness);
    framesSinceReadout++;
    if (now - readoutAt < 250) return;
    const fps = (framesSinceReadout * 1000) / (now - readoutAt);
    framesSinceReadout = 0;
    readoutAt = now;
    ui.showPosition();
    ui.showReadout(readoutLines(audioInput, fps, blackout));
  };
  requestAnimationFrame(frame);
}

function readoutLines(audioInput: AudioInput, fps: number, blackout: boolean): string[] {
  const { analyzer, audio } = app;
  const current = SCENES.find((each) => each.id === app.config.STATE);
  const tempo = analyzer.bpm > 0 ? `${analyzer.bpm.toFixed(0)} bpm${analyzer.tempoLocked ? '' : '?'}` : 'no beat yet';
  const guard = renderer.lastHold > 0.02 ? `softening ${renderer.lastHold.toFixed(2)}` : 'ok';
  const source = audioInput.mode === 'songs' ? `song ${audioInput.position.toFixed(1)}s` : audioInput.mode;
  return [
    `=== ${(current?.title ?? 'SCENE').toUpperCase()} ===`,
    `bass ${analyzer.bass.toFixed(2)}  mid ${analyzer.mid.toFixed(2)}  high ${analyzer.high.toFixed(2)}  master ${analyzer.master.toFixed(2)}`,
    `${tempo}  ${fps.toFixed(0)} fps  ${source}`,
    `flash guard ${app.flashGuardOn ? guard : 'OFF'}${audio != null && audio.isDeviceInput() ? `  gain x${audio.deviceInputGain.toFixed(1)}` : ''}`,
    ...(blackout ? ['BLACKOUT - Esc to return'] : []),
  ];
}

try {
  if (query.has('still')) await runStill(Math.max(0, Number(query.get('still')) || 0));
  else await runLive();
} catch (error) {
  const toast = document.getElementById('toast');
  if (toast) {
    toast.textContent = `The visualizer could not start: ${(error as Error).message}`;
    toast.hidden = false;
  }
  console.error(error);
  throw error;
}
