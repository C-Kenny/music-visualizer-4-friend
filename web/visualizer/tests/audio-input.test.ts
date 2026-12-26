// AudioInput against a fake Web Audio graph and a generated tone. No song
// files, no browser permissions: this checks the songs/demo feeds into Audio
// and AudioAnalyser, including tempo lock at a phone sample rate.
import assert from 'node:assert/strict';
import { afterAll, test } from 'vitest';
import { app } from '../src/core/app';
import { AudioAnalyser } from '../src/core/audio-analyser';
import { Config } from '../src/core/config';
import { Controller } from '../src/core/controller';
import { DropPredictor } from '../src/core/drop-predictor';
import { frameClock } from '../src/core/frame-clock';
import { ParamAutoPilot } from '../src/core/param-auto-pilot';
import { SpatialAudio } from '../src/core/spatial-audio';
import { TempoLock } from '../src/core/tempo-lock';
import { AudioInput } from '../src/browser/audio-input';
import { drumLoop } from './signals';

const PHONE_RATE = 48000;
const BLOCK = 1024;
let sound: Float32Array<ArrayBufferLike> = new Float32Array(0);

class FakeNode {
  gain = { value: 1 };
  channelCount = 2;
  channelCountMode = 'max';
  channelInterpretation = 'speakers';
  connect<T>(next: T): T {
    return next;
  }
  disconnect(): void {}
  addEventListener(): void {}
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  getFloatTimeDomainData(target: Float32Array): void {
    const end = Math.round(FakeContext.current.currentTime * PHONE_RATE);
    for (let i = 0; i < target.length; i++) target[i] = sound[end - target.length + i] ?? 0;
  }
}

class FakeContext {
  static current: FakeContext;
  sampleRate = PHONE_RATE;
  currentTime = 0;
  destination = new FakeNode();
  outputLatency = 0;
  baseLatency = 0;
  constructor() {
    FakeContext.current = this;
  }
  createGain(): GainNode {
    return new FakeNode() as unknown as GainNode;
  }
  createChannelSplitter(): ChannelSplitterNode {
    return new FakeNode() as unknown as ChannelSplitterNode;
  }
  createAnalyser(): AnalyserNode {
    return new FakeAnalyser() as unknown as AnalyserNode;
  }
  createMediaElementSource(): MediaElementAudioSourceNode {
    return new FakeNode() as unknown as MediaElementAudioSourceNode;
  }
  createMediaStreamSource(): MediaStreamAudioSourceNode {
    return new FakeNode() as unknown as MediaStreamAudioSourceNode;
  }
  resume(): Promise<void> {
    return Promise.resolve();
  }
}

class FakeAudioElement {
  static last: FakeAudioElement | null = null;
  src = '';
  preload = '';
  currentTime = 0;
  duration = 10;
  paused = true;
  private readonly listeners = new Map<string, (() => void)[]>();
  constructor() {
    FakeAudioElement.last = this;
  }
  addEventListener(type: string, handler: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
  }
  private emit(type: string): void {
    for (const handler of this.listeners.get(type) ?? []) handler();
  }
  play(): Promise<void> {
    this.paused = false;
    this.emit('play');
    this.emit('playing');
    return Promise.resolve();
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.emit('pause');
  }
}

class FakeTrack {
  private readonly listeners = new Map<string, (() => void)[]>();
  stopped = false;
  addEventListener(type: string, handler: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
  }
  emit(type: string): void {
    for (const handler of this.listeners.get(type) ?? []) handler();
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeMediaStream {
  constructor(private readonly tracks: FakeTrack[] = [new FakeTrack()]) {}
  getTracks(): FakeTrack[] {
    return this.tracks;
  }
  getAudioTracks(): FakeTrack[] {
    return this.tracks;
  }
}

const globals = globalThis as any;
const saved = {
  AudioContext: globals.AudioContext,
  Audio: globals.Audio,
  MediaStream: globals.MediaStream,
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  createObjectURL: URL.createObjectURL,
  revokeObjectURL: URL.revokeObjectURL,
};
globals.AudioContext = FakeContext;
globals.Audio = FakeAudioElement;
globals.MediaStream = FakeMediaStream;
const testNavigator: {
  userAgent: string;
  mediaSession?: unknown;
  mediaDevices: { getUserMedia: () => Promise<FakeMediaStream>; getDisplayMedia: () => Promise<FakeMediaStream> };
} = {
  userAgent: 'test-browser',
  mediaSession: undefined,
  mediaDevices: {
    getUserMedia: async () => new FakeMediaStream(),
    getDisplayMedia: async () => new FakeMediaStream(),
  },
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: testNavigator });
URL.createObjectURL = () => 'blob:generated-tone';
URL.revokeObjectURL = () => {};

afterAll(() => {
  globals.AudioContext = saved.AudioContext;
  globals.Audio = saved.Audio;
  globals.MediaStream = saved.MediaStream;
  if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
  URL.createObjectURL = saved.createObjectURL;
  URL.revokeObjectURL = saved.revokeObjectURL;
});

function setUp(): AudioInput {
  app.config = new Config();
  app.analyzer = new AudioAnalyser();
  app.spatial = new SpatialAudio();
  app.controller = new Controller();
  app.tempoLock = new TempoLock();
  app.dropPredictor = new DropPredictor();
  app.paramAutoPilot = new ParamAutoPilot();
  app.paramAutoPilot.enabled = false;
  app.config.logicalFrameCount = 0;
  frameClock.fixedFps = 60;
  frameClock.pretendDraws = 0;
  frameClock.pretendTicksRun = 0;
  frameClock.lastTickSeen = -1;
  frameClock.sceneShown = -1;
  return new AudioInput();
}

function tick(appInput: AudioInput, tickNumber: number): void {
  app.config.logicalFrameCount = tickNumber;
  appInput.tick(tickNumber / 60);
  app.audio.forward();
  app.audio.detectBeat();
  app.analyzer.update(app.audio);
}

test('silent demo drives the analysis without any Web Audio context', { timeout: 60_000 }, () => {
  const input = setUp();
  input.useDemo('demo');
  assert.equal(input.mode, 'demo');
  assert.equal(input.playing, true);
  assert.equal(app.config.SONG_NAME, 'Silent demo');
  let beats = 0;
  for (let tickNumber = 1; tickNumber <= 60 * 12; tickNumber++) {
    tick(input, tickNumber);
    if (tickNumber > 60 * 6 && app.analyzer.isBeat) beats++;
  }
  assert.ok(app.analyzer.master > 0, 'idle pulse has level');
  assert.ok(app.analyzer.bass > 0, 'idle pulse has bass');
  assert.ok(app.analyzer.bpm > 110 && app.analyzer.bpm < 130, `idle pulse tempo ${app.analyzer.bpm}`);
  assert.ok(beats >= 8, `${beats} beats in six seconds`);
});

test('songs cut phone-rate blocks and lock tempo from a generated tone', { timeout: 60_000 }, async () => {
  sound = drumLoop(PHONE_RATE, [{ seconds: 12, bpm: 126 }]);
  const input = setUp();
  await input.useSongs([{ name: 'generated-tone.wav' } as unknown as File]);
  assert.equal(input.mode, 'songs');
  assert.equal(input.songName, 'generated-tone');
  assert.equal(app.config.SONG_NAME, 'generated-tone');
  assert.equal(app.audio.player?.length(), 10000);
  assert.equal(app.audio.player?.isPlaying(), true);
  const context = FakeContext.current;
  let beats = 0;
  for (let tickNumber = 1; tickNumber <= 60 * 10; tickNumber++) {
    context.currentTime = tickNumber / 60;
    tick(input, tickNumber);
    if (tickNumber > 60 * 5 && app.analyzer.isBeat) beats++;
  }
  assert.ok(app.audio.player != null);
  FakeAudioElement.last!.currentTime = 1.5;
  assert.equal(app.audio.player!.position(), 1500);
  assert.ok(Math.abs(app.analyzer.bpm - 126) < 2, `tempo ${app.analyzer.bpm}`);
  assert.ok(beats >= 8, `${beats} beats in five seconds`);
  assert.ok(app.analyzer.master > 0, 'song has level');
  input.setVolume(0.5);
  assert.equal(input.volume, 0.5);
  input.pause();
  assert.equal(FakeAudioElement.last!.paused, true);
  input.togglePlaying();
  assert.equal(FakeAudioElement.last!.paused, false);
});

test('microphone and shared tab streams drive live analysis and end cleanly', { timeout: 60_000 }, async () => {
  sound = drumLoop(PHONE_RATE, [{ seconds: 10, bpm: 120 }]);
  const input = setUp();
  const liveStreams: FakeMediaStream[] = [];
  testNavigator.mediaDevices.getUserMedia = async () => {
    const stream = new FakeMediaStream();
    liveStreams.push(stream);
    return stream;
  };
  testNavigator.mediaDevices.getDisplayMedia = async () => {
    const stream = new FakeMediaStream();
    liveStreams.push(stream);
    return stream;
  };
  await input.useMicrophone();
  assert.equal(input.mode, 'microphone');
  assert.equal(input.live, true);
  assert.equal(app.audio.isDeviceInput(), true);
  const context = FakeContext.current;
  for (let tickNumber = 1; tickNumber <= 60 * 3; tickNumber++) {
    context.currentTime = tickNumber / 60;
    tick(input, tickNumber);
  }
  assert.ok(app.analyzer.master > 0, 'microphone stream has level');
  assert.ok(app.audio.deviceInputGain > 1, 'live input gain adjusts');
  liveStreams[0].getAudioTracks()[0].emit('ended');
  assert.equal(input.mode, 'none');
  assert.equal(liveStreams[0].getTracks()[0].stopped, true);

  await input.useTab();
  assert.equal(input.mode, 'tab');
  assert.equal(input.live, true);
  const tabContext = FakeContext.current;
  for (let tickNumber = 1; tickNumber <= 60 * 2; tickNumber++) {
    tabContext.currentTime = tickNumber / 60;
    tick(input, tickNumber);
  }
  assert.ok(app.analyzer.master > 0, 'shared tab stream has level');
  assert.ok(input.playing);
  liveStreams[1].getAudioTracks()[0].emit('ended');
  assert.equal(input.mode, 'none');
  assert.equal(liveStreams[1].getTracks()[0].stopped, true);
});
