// The browser port against the desktop's real code: Minim's FFT, BeatClock.pde
// and the FlashLimiter in StrobeSafety.pde, on the same input. Needs a JDK (17+)
// and unzip; skipped with a message when there is none.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll as after, beforeAll as before, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { BeatClock } from '../src/core/beat-clock';
import { FFT } from '../src/audio/fft';
import { FlashLimiter } from '../src/core/flash-limiter';
import { drumLoop, flashingFrames } from './signals';

const SKETCH = fileURLToPath(new URL('../../../Music_Visualizer_CK/', import.meta.url));
const CORE = join(SKETCH, 'src/core');
const SAMPLE_RATE = 44100;
const BLOCK_SAMPLES = 1024;
const WIDTH = 64;
const HEIGHT = 36;
const FFT_COLUMNS_FROM = 5;

const skip = spawnSync('javac', ['-version']).status === 0 ? false : 'no JDK here';
const withJdk = skip ? test.skip : test;
const sound = drumLoop(SAMPLE_RATE, [
  { seconds: 14, bpm: 128 },
  { seconds: 2, bpm: 0 },
  { seconds: 14, bpm: 92 },
  { seconds: 12, bpm: 174 },
]);
const frames = flashingFrames(WIDTH, HEIGHT, 750);
let folder: string;

before(() => {
  if (skip) return;
  folder = mkdtempSync(join(tmpdir(), 'visualizer-parity-'));
  writeFileSync(join(folder, 'sound.f32'), Buffer.from(sound.buffer));
  writeFileSync(join(folder, 'frames.rgba'), Buffer.concat(frames.map(({ pixels }) => pixels)));
  writeFileSync(join(folder, 'times.i64'), Buffer.from(BigInt64Array.from(frames, ({ nanos }) => BigInt(nanos)).buffer));
  const strobe = readFileSync(join(CORE, 'StrobeSafety.pde'), 'utf8');
  const limiter = strobe.slice(strobe.indexOf('FlashLimiter: BEGIN'), strobe.indexOf('// ---- FlashLimiter: END'));
  const source =
    readFileSync(new URL('./Parity.java', import.meta.url), 'utf8') +
    readFileSync(join(CORE, 'BeatClock.pde'), 'utf8') +
    limiter.slice(limiter.indexOf('/**'));
  writeFileSync(join(folder, 'Parity.java'), source);
  execFileSync('unzip', ['-qo', join(SKETCH, 'libraries/minim.zip'), '-d', join(folder, 'library')]);
  const jar = join(folder, 'library/minim/library/minim.jar');
  execFileSync('java', ['-cp', jar, join(folder, 'Parity.java'), folder, SAMPLE_RATE, BLOCK_SAMPLES, WIDTH, HEIGHT].map(String), {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
});
after(() => folder && rmSync(folder, { recursive: true }));

withJdk('beats, tempo, lock and FFT averages match the desktop', () => {
  const clock = new BeatClock(SAMPLE_RATE);
  const fft = new FFT(BLOCK_SAMPLES, SAMPLE_RATE);
  fft.logAverages(22, 4);
  let beats = 0;
  let lockedTicks = 0;
  for (const line of readFileSync(join(folder, 'beats.csv'), 'utf8').trim().split('\n')) {
    const desktop = line.split(',').map(Number);
    const [tick, isBeat, period, confidence, locked] = desktop;
    const now = tick / 60;
    const end = Math.floor((now * SAMPLE_RATE) / BLOCK_SAMPLES) * BLOCK_SAMPLES;
    const block = sound.slice(end - BLOCK_SAMPLES, end);
    clock.update(block, now);
    fft.forward(block);
    assert.equal(Number(clock.isBeat()), isBeat, `beat at tick ${tick}`);
    assert.equal(Number(clock.isLocked()), locked, `lock at tick ${tick}`);
    assert.ok(Math.abs(clock.beatPeriodSeconds - period) < 1e-4, `period at tick ${tick}: ${clock.beatPeriodSeconds} / ${period}`);
    assert.ok(Math.abs(clock.confidence - confidence) < 1e-3, `confidence at tick ${tick}`);
    const averages = desktop.slice(FFT_COLUMNS_FROM);
    assert.equal(fft.avgSize(), averages.length);
    averages.forEach((value, band) =>
      assert.ok(Math.abs(fft.getAvg(band) - value) < 1e-3 + value * 1e-3, `band ${band} at tick ${tick}: ${fft.getAvg(band)} / ${value}`),
    );
    beats += isBeat;
    lockedTicks += locked;
  }
  assert.ok(beats > 50 && lockedTicks > 600, `the test sound must exercise the clock (${beats} beats, ${lockedTicks} locked ticks)`);
});

withJdk('the flash guard makes the same decision on every frame', () => {
  const limiter = new FlashLimiter(WIDTH, HEIGHT);
  const desktop = readFileSync(join(folder, 'holds.csv'), 'utf8').trim().split('\n').map(Number);
  assert.equal(desktop.length, frames.length);
  frames.forEach(({ pixels, nanos }, i) => assert.equal(limiter.decide(pixels, nanos / 1e9), desktop[i], `frame ${i}`));
  assert.ok(desktop.filter((hold) => hold > 0).length > 100, 'the test frames must make the guard work');
});
