// Plays the seconds the Java recorder played, with the ported scene, and
// returns what it drew. Mirrors startScene() and oneFrame() in TraceRun.java.
import './test-mode'; // must stay first
const { app } = await import('../../src/core/app');
const { Audio } = await import('../../src/core/audio');
const { AudioAnalyser } = await import('../../src/core/audio-analyser');
const { Config } = await import('../../src/core/config');
const { Controller } = await import('../../src/core/controller');
const { DropPredictor } = await import('../../src/core/drop-predictor');
const { frameClock } = await import('../../src/core/frame-clock');
const { ParamAutoPilot } = await import('../../src/core/param-auto-pilot');
const { SpatialAudio } = await import('../../src/core/spatial-audio');
const { TempoLock } = await import('../../src/core/tempo-lock');
const { fillIdlePulse } = await import('../../src/audio/idle-pulse');
const { SCENES, SHOW_ORDER } = await import('../../src/scenes/index');
import * as P from '../../src/processing/index';
import { installRecorder, isTraced, listen, note, recording } from './trace';
import { play } from './player';
import { installQuietSoundBoard, installRecordedLetters, JavaHashSet } from './stand-ins';

const WIDTH = 640,
  HEIGHT = 360;
const FRAMES = 256;
const WRITTEN = new Set([1, 2, 61, 256]);
const SAMPLE_RATE = 44100,
  BLOCK = 1024;
const SMOOTHING = 2;
const SEED = 1;
const HATS_NOISE = 0.55382454;
// The recording had a three-second test file playing in real time underneath.
// These are the milliseconds it had reached at each written frame.
const SONG_LENGTH = 3000;
const SONG_POSITIONS = {
  idle: new Map([
    [1, 23],
    [2, 185],
    [61, 882],
    [256, 3000],
  ]),
  played: new Map([
    [1, 23],
    [2, 185],
    [61, 952],
    [256, 3000],
  ]),
};
const READS_ITS_LETTERS = new Set(['CircuitMaze', 'ClaudeLoom']);
let frameNow = 0;

installRecorder();
installQuietSoundBoard();
const makeCanvas = app.createGraphics.bind(app);
app.createGraphics = (width, height, kind) => {
  if (isTraced(kind)) return listen(makeCanvas(width, height, kind));
  if (kind) note(`createGraphics ${kind}`);
  return makeCanvas(width, height, kind);
};

export async function replay(name: string, isPlayed: boolean): Promise<string[]> {
  const entry = SCENES.find((each) => each.name === name);
  const Scene = await entry.load();
  recording.on = false;
  recording.lines = [];
  if (READS_ITS_LETTERS.has(name)) installRecordedLetters(name);
  app.resize(WIDTH, HEIGHT);
  app.config = new Config();
  app.config.SONG_NAME = 'test pulse';
  app.config.STATE = entry.id;
  app.analyzer = new AudioAnalyser();
  app.spatial = new SpatialAudio();
  app.controller = new Controller();
  app.controller.lx = app.controller.rx = WIDTH / 2;
  app.controller.ly = app.controller.ry = HEIGHT / 2;
  app.tempoLock = new TempoLock();
  app.dropPredictor = new DropPredictor();
  app.paramAutoPilot = new ParamAutoPilot();
  app.paramAutoPilot.enabled = false;
  app.sceneSwitcher.activeOrder = [...SHOW_ORDER];
  app.flashGuardOn = false; // as in the recording
  app.scenes = [];
  const quiet = {
    position: () => SONG_POSITIONS[isPlayed ? 'played' : 'idle'].get(frameNow) ?? 0,
    length: () => SONG_LENGTH,
    isPlaying: () => false,
    sampleRate: () => SAMPLE_RATE,
    play() {},
    pause() {},
  };
  app.audio = new Audio({ sampleRate: SAMPLE_RATE, blockSize: BLOCK, live: false, player: quiet });
  app.sceneBuffer = app.createGraphics(WIDTH, HEIGHT, P.P3D);
  app.sceneBuffer.smooth(SMOOTHING);

  const seed = () => frameClock.seedRandomness();
  seed();
  Object.assign(frameClock, { pretendDraws: 0, pretendTicksRun: 0, lastTickSeen: -1, sceneShown: -1 });
  const scene = new Scene();
  app.scenes[entry.id] = scene;
  for (const other of scene.embeddedScenes()) app.scenes[other] = new (await SCENES.find((each) => each.id === other).load())();
  if ('blocks' in scene) Object.assign(scene, { blocks: new JavaHashSet(), spikes: new JavaHashSet() }); // the maze: same boxes, same order
  if (scene.needsWarmUp()) {
    scene.prepareOffThread();
    scene.warmUp(app.sceneBuffer);
  }
  seed();
  scene.onEnter();
  // As in makeRepeatable() of the Java recorder.
  if (name === 'TableTennis3D') (Object(scene).gameDice.setSeed(SEED), Object(scene).serve());
  if (name === 'BeatDebug') Object(scene).classicDetector.shortestGapMillis = 0;
  for (let frame = 1; frame <= FRAMES; frame++) {
    frameNow = frame;
    recording.on = WRITTEN.has(frame);
    recording.callsThisFrame = 0;
    note(`frame ${frame}`);
    oneFrame(scene, frame, isPlayed);
  }
  recording.on = false;
  scene.onExit();
  return recording.lines;
}

function oneFrame(scene: InstanceType<Awaited<ReturnType<(typeof SCENES)[number]['load']>>>, frame: number, isPlayed: boolean): void {
  frameClock.fixedModeMillisThisDraw();
  app.config.logicalFrameCount++;
  const block = new Float32Array(BLOCK);
  fillIdlePulse(block, SAMPLE_RATE, frameClock.pretendTickSeconds());
  app.audio.hear([{ left: block, right: block }]);
  app.audio.forward();
  app.audio.detectBeat();
  app.analyzer.update(app.audio);
  // On the second block every lane reports its first jump in loudness. The test
  // sound has no hats, so theirs is a jump from nothing to rounding noise.
  if (frame === 2 && app.analyzer.hats.level > 0) app.analyzer.hats.level = HATS_NOISE;
  app.spatial.update(app.audio);
  scene.onAudioTick();
  if (isPlayed) play(app.controller, scene, frame, WIDTH, HEIGHT);
  const { bass, mid, high, master, beatPhase, kick, vocals, hats, isBeat } = app.analyzer;
  note(['sound', bass, mid, high, master, beatPhase, kick.level, vocals.level, hats.level, isBeat].join(' '));

  const pg = app.sceneBuffer;
  pg.beginDraw();
  pg.colorMode(P.RGB, 255);
  pg.rectMode(P.CORNER);
  pg.ellipseMode(P.CENTER);
  pg.imageMode(P.CORNER);
  pg.hint(P.ENABLE_DEPTH_TEST);
  pg.textFont(app.monoFont);
  pg.pushStyle();
  pg.pushMatrix();
  frameClock.beginSceneFrame(app.config.STATE);
  scene.drawScene(pg);
  pg.popMatrix();
  pg.popStyle();
  pg.endDraw();
}
