// The parts the desktop has no counterpart for, or where a mistake would hurt.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app } from '../src/core/app';
import { Audio } from '../src/core/audio';
import { AudioAnalyser } from '../src/core/audio-analyser';
import { BlockFeeder } from '../src/audio/block-feeder';
import { Config } from '../src/core/config';
import { DropPredictor } from '../src/core/drop-predictor';
import { FlashLimiter } from '../src/core/flash-limiter';
import { FrameClock, frameClock, LOGIC_TICK_MS } from '../src/core/frame-clock';
import { ParamAutoPilot } from '../src/core/param-auto-pilot';
import { SpatialAudio } from '../src/core/spatial-audio';
import { TempoLock } from '../src/core/tempo-lock';
import { drumLoop, flashingFrames } from './signals';

const PHONE_RATE = 48000;
const BLOCK = 1024;

// A pretend Web Audio graph that plays `sound` and renders in lumps, like a phone.
function pretendContext(sound: Float32Array, lump: number) {
  const node = () => ({ connect: (next: unknown) => next, disconnect() {}, gain: {} });
  const context = {
    sampleRate: PHONE_RATE,
    seconds: 0,
    get currentTime() {
      return (Math.floor((this.seconds * PHONE_RATE) / lump) * lump) / PHONE_RATE;
    },
    createChannelSplitter: node,
    createGain: node,
    createAnalyser: () => ({
      getFloatTimeDomainData(target: Float32Array) {
        const end = Math.round(context.currentTime * PHONE_RATE);
        for (let i = 0; i < target.length; i++) target[i] = sound[end - target.length + i] ?? 0;
      },
    }),
  };
  return { context: context as unknown as BaseAudioContext, source: node() as unknown as AudioNode };
}

for (const [lump, framesPerSecond] of [[128, 60], [2048, 60], [128, 30], [512, 120]]) {
  test(`blocks are cut without gaps or overlaps (${lump} samples at a time, ${framesPerSecond} fps)`, () => {
    const sound = Float32Array.from({ length: PHONE_RATE * 4 }, (_, i) => i + 1);
    const { context, source } = pretendContext(sound, lump);
    const feeder = new BlockFeeder(context, source, BLOCK);
    let expected: number | null = null;
    let count = 0;
    for (let frame = 1; frame < framesPerSecond * 3; frame++) {
      (context as unknown as { seconds: number }).seconds = frame / framesPerSecond;
      for (const { left } of feeder.read().blocks) {
        if (left[0] === 0) continue; // before the sound began
        if (expected !== null) assert.equal(left[0], expected);
        expected = left[0] + BLOCK;
        count++;
      }
    }
    assert.ok(Math.abs(count - (3 * PHONE_RATE) / BLOCK) < 4, `${count} blocks`);
  });
}

function setUpAudio(live: boolean): { audio: Audio; analyzer: AudioAnalyser } {
  app.config = new Config();
  app.config.logicalFrameCount = 0;
  app.audio = new Audio({ sampleRate: PHONE_RATE, blockSize: BLOCK, live });
  app.analyzer = new AudioAnalyser();
  app.spatial = new SpatialAudio();
  app.tempoLock = new TempoLock();
  app.dropPredictor = new DropPredictor();
  app.paramAutoPilot = new ParamAutoPilot();
  app.paramAutoPilot.enabled = false;
  frameClock.fixedFps = 60;
  frameClock.pretendDraws = 0;
  frameClock.pretendTicksRun = 0;
  frameClock.lastTickSeen = -1;
  frameClock.sceneShown = -1;
  return { audio: app.audio, analyzer: app.analyzer };
}

function tickAudio(audio: Audio, analyzer: AudioAnalyser, blocks: { left: Float32Array; right: Float32Array }[], skipped: number): void {
  audio.hear(blocks, skipped);
  audio.forward();
  audio.detectBeat();
  analyzer.update(audio);
}

const SILENCE_BLOCK = { left: new Float32Array(BLOCK), right: new Float32Array(BLOCK) };

for (const bpm of [100, 126, 140])
  test(`a ${bpm} bpm loop reads ${bpm} bpm at a phone sample rate, with live gain riding`, { timeout: 30_000 }, () => {
    const sound = drumLoop(PHONE_RATE, [{ seconds: 16, bpm }]).map((sample) => sample * 0.05);
    const { context, source } = pretendContext(sound, 512);
    const feeder = new BlockFeeder(context, source, BLOCK);
    const { audio, analyzer } = setUpAudio(true);
    let beats = 0;
    for (let tick = 1; tick < 60 * 15; tick++) {
      (context as unknown as { seconds: number }).seconds = tick / 60;
      app.config.logicalFrameCount = tick;
      const { blocks, skipped } = feeder.read();
      tickAudio(audio, analyzer, blocks, skipped);
      if (tick > 60 * 5 && analyzer.isBeat) beats++;
    }
    assert.ok(Math.abs(analyzer.bpm - bpm) < 1.5, `${analyzer.bpm} bpm`);
    assert.ok(analyzer.tempoLocked);
    assert.ok(Math.abs(beats - bpm / 6) <= 1, `${beats} beats in 10 s`);
    assert.ok(audio.deviceInputGain > 10, 'quiet input is lifted');
  });

test('live silence gives no beats and no levels', () => {
  const { audio, analyzer } = setUpAudio(true);
  for (let tick = 0; tick < 300; tick++) {
    app.config.logicalFrameCount = tick;
    tickAudio(audio, analyzer, [SILENCE_BLOCK], 0);
    assert.ok(!analyzer.isBeat);
  }
  assert.deepEqual([analyzer.bass, analyzer.mid, analyzer.high, analyzer.master], [0, 0, 0, 0]);
});

// Counts flashes independently of the limiter's own bookkeeping.
test('no screen tile flashes more than three times in any second', { timeout: 30_000 }, () => {
  const [width, height, tileWidth, tileHeight] = [64, 36, 16, 12];
  const linear = (value: number) => (value <= 10.31475 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  const limiter = new FlashLimiter(width, height);
  const shown = new Float64Array(width * height * 3);
  const tiles = Array.from({ length: 12 }, () => ({ low: null as number | null, high: null as number | null, rising: 0, times: [] as number[] }));
  let worst = 0;
  for (const { pixels, nanos } of flashingFrames(width, height, 1500)) {
    const seconds = nanos / 1e9;
    const hold = limiter.decide(pixels, seconds) / 255;
    const sums = new Float64Array(12);
    for (let i = 0; i < width * height; i++) {
      const light = [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
        const at = i * 3 + channel;
        shown[at] = Math.round(pixels[i * 4 + channel] * (1 - hold) + shown[at] * hold);
        return sum + weight * linear(shown[at]);
      }, 0);
      sums[Math.floor(i / width / tileHeight) * 4 + Math.floor((i % width) / tileWidth)] += light;
    }
    tiles.forEach((tile, i) => {
      const light = sums[i] / (tileWidth * tileHeight);
      tile.low = Math.min(tile.low ?? light, light);
      tile.high = Math.max(tile.high ?? light, light);
      const change = light - tile.low >= 0.1 && tile.rising <= 0 ? 1 : tile.high - light >= 0.1 && tile.rising >= 0 ? -1 : 0;
      if (change === 0) return;
      Object.assign(tile, { rising: change, low: light, high: light });
      tile.times = [...tile.times.filter((time) => seconds - time <= 1), seconds];
      worst = Math.max(worst, tile.times.length);
    });
  }
  assert.ok(worst <= 6, `${worst} opposing changes in a second (6 = three flashes)`);
  assert.ok(worst >= 4, 'the frames must have tried to flash');
});

// Below 30 fps liveStepMillis caps catch-up at two ticks per draw on purpose
// (a hidden tab or stalled GPU must not replay the whole gap), so check the
// range the live loop is designed to keep at 60 Hz.
for (const framesPerSecond of [30, 60, 90, 120]) {
  test(`logic runs 60 times a second at ${framesPerSecond} fps`, () => {
    const clock = new FrameClock();
    app.accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < framesPerSecond * 10; frame++) {
      app.accumulator += clock.liveStepMillis(1000 / framesPerSecond);
      while (app.accumulator >= LOGIC_TICK_MS) {
        app.accumulator -= LOGIC_TICK_MS;
        ticks++;
      }
    }
    assert.ok(Math.abs(ticks - 600) <= 2, `${ticks} ticks`);
  });
}
