// Starts everything and runs the frame loop: logic ticks at 60 Hz, then one
// picture per screen refresh, in the order of the desktop's drawFrame().
import { AudioInput } from './audio/audio-input.js';
import { FrameClock } from './core/frame-clock.js';
import { Gamepad } from './core/gamepad.js';
import { TouchSticks } from './core/touch-sticks.js';
import { Picture } from './render/picture.js';
import { OriginalScene } from './scenes/original-scene.js';
import { loadSettings } from './settings.js';
import { Interface } from './ui.js';
import { runStill } from './still.js';

const SHARPEST_SCREEN_RATIO = 2; // more pixels than this cost battery, not looks
// Edge of the square scene buffer. Drops a step while frames come too slowly.
const SCENE_SIDES = [1080, 900, 720, 540];
const SLOW_FRAME_SECONDS = 1 / 45;
const SLOW_SECONDS_BEFORE_STEP = 2;
const LONGEST_MEASURED_FRAME = 0.25; // a hidden tab is not a slow phone
const READOUT_SECONDS = 0.25;
const FADE_TO_BLACK_PER_TICK = 0.08;

const canvas = document.getElementById('picture');

function start() {
  const settings = loadSettings();
  const picture = new Picture(canvas);
  picture.flashGuard = settings.flashGuard;
  picture.calm = settings.calm;
  const scene = new OriginalScene();

  const still = new URLSearchParams(location.search);
  if (still.has('still')) {
    runStill(still, picture, scene);
    return;
  }

  const audio = new AudioInput();
  audio.setVolume(settings.volume);
  const clock = new FrameClock();
  const pad = new Gamepad();
  let sceneSide = 0; // index into SCENE_SIDES
  let blackout = false; // Esc: the desktop's emergency fade to black
  let brightness = 1;
  const ui = new Interface({ audio, scene, picture, settings, stop: () => { blackout = !blackout; } });
  const touch = new TouchSticks(canvas, () => ui.toggleChrome());

  const fit = () => {
    const ratio = Math.min(window.devicePixelRatio, SHARPEST_SCREEN_RATIO);
    const { clientWidth, clientHeight } = canvas;
    const shortEdge = Math.round(Math.min(clientWidth, clientHeight) * ratio);
    picture.resize(clientWidth, clientHeight, ratio, Math.max(1, Math.min(shortEdge, SCENE_SIDES[sceneSide])));
  };
  new ResizeObserver(fit).observe(canvas);
  fit();
  keepScreenOn(audio);

  let framesSinceReadout = 0;
  let readoutAt = 0;
  let previousSeconds = 0;
  let slowSeconds = 0;

  const frame = (milliseconds) => {
    requestAnimationFrame(frame);
    const now = milliseconds / 1000;
    const elapsed = now - previousSeconds;
    previousSeconds = now;

    for (let due = clock.beginFrame(now); due > 0; due--) {
      clock.ticks++;
      audio.tick(now);
      pad.read();
      if (pad.connected) {
        scene.applyGamepad(pad);
        if (pad.justReleased('start')) audio.play();
        if (pad.justReleased('back')) audio.pause();
      }
      if (!pad.connected || touch.left || touch.right) scene.applyTouch(touch);
      scene.tick(audio.analyser, clock.sceneSeconds);
      brightness += ((blackout ? 0 : 1) - brightness) * FADE_TO_BLACK_PER_TICK;
    }
    scene.songProgress = audio.length > 0 ? audio.position / audio.length : null;
    scene.draw(picture, audio.analyser, clock);
    picture.present(now);
    canvas.style.opacity = brightness > 0.995 ? '' : brightness;

    if (elapsed < LONGEST_MEASURED_FRAME) {
      slowSeconds = elapsed > SLOW_FRAME_SECONDS ? slowSeconds + elapsed : Math.max(0, slowSeconds - elapsed);
      if (slowSeconds > SLOW_SECONDS_BEFORE_STEP && sceneSide < SCENE_SIDES.length - 1) {
        slowSeconds = 0;
        sceneSide++;
        fit();
      }
    }
    framesSinceReadout++;
    if (now - readoutAt < READOUT_SECONDS) return;
    const framesPerSecond = framesSinceReadout / (now - readoutAt);
    framesSinceReadout = 0;
    readoutAt = now;
    ui.showPosition();
    ui.showReadout(readoutLines({ scene, audio, picture, framesPerSecond, blackout }));
    if (pad.connected) ui.refresh();
  };
  requestAnimationFrame(frame);
}

function readoutLines({ scene, audio, picture, framesPerSecond, blackout }) {
  const { analyser } = audio;
  const tempo = analyser.bpm > 0 ? `${analyser.bpm.toFixed(0)} bpm${analyser.tempoLocked ? '' : '?'}` : 'no beat yet';
  const guard = picture.lastHold > 0.02 ? `softening ${picture.lastHold.toFixed(2)}` : 'ok';
  return [
    `=== ${scene.title.toUpperCase()} ===`,
    `fins ${scene.fins.toFixed(1)}  blend ${scene.blendName}`,
    `bass ${analyser.bass.toFixed(2)}  mid ${analyser.mid.toFixed(2)}  high ${analyser.high.toFixed(2)}`,
    `${tempo}  ${framesPerSecond.toFixed(0)} fps  ${picture.side}px`,
    `flash guard ${picture.flashGuard ? guard : 'OFF'}${audio.live ? `  gain x${analyser.gain.toFixed(1)}` : ''}`,
    ...(blackout ? ['BLACKOUT - Esc to return'] : []),
  ];
}

// Phones dim and lock after half a minute without a touch.
function keepScreenOn(audio) {
  if (!navigator.wakeLock) return;
  let lock = null;
  const update = async () => {
    const wanted = audio.playing && document.visibilityState === 'visible';
    if (wanted && (!lock || lock.released)) lock = await navigator.wakeLock.request('screen').catch(() => null);
    else if (!wanted) lock?.release();
  };
  audio.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
}

try {
  start();
} catch (error) {
  // Mostly: no WebGL 2 on this device. Say so instead of showing a black page.
  const toast = document.getElementById('toast');
  toast.textContent = `The visualizer could not start: ${error.message}`;
  toast.hidden = false;
  throw error;
}
