// ?still=4.25 draws the scene as it looks 4.25 s into the desktop's test pulse
// and stops, for comparing with `scripts/docker.sh screenshot OriginalScene`.
// Same pretend clock as MV_FIXED_FPS=60: one tick and one frame per 1/60 s.
// Any scene option can be set too: ?still=8&background=tunnel&innerDiamonds=true
import { Analyser } from './audio/analyser.js';
import { fillIdlePulse } from './audio/idle-pulse.js';
import { FrameClock, TICKS_PER_SECOND } from './core/frame-clock.js';

const SAMPLE_RATE = 44100;
const BLOCK_SAMPLES = 1024;

export function runStill(query, picture, scene) {
  const side = Number(query.get('side') ?? 1080);
  for (const [name, value] of query) {
    if (name in scene.options) scene.options[name] = value === 'true' ? true : value === 'false' ? false : value;
  }
  picture.flashGuard = query.get('flashGuard') === 'true';
  picture.resize(side, side, 1, side);
  const analyser = new Analyser({ sampleRate: SAMPLE_RATE, blockSize: BLOCK_SAMPLES, live: false });
  const block = new Float32Array(BLOCK_SAMPLES);
  const clock = new FrameClock();
  const frames = Math.round(Number(query.get('still')) * TICKS_PER_SECOND);
  for (let frame = 1; frame <= frames; frame++) {
    const now = frame / TICKS_PER_SECOND;
    clock.beginFrame(now);
    clock.ticks = frame;
    fillIdlePulse(block, SAMPLE_RATE, now);
    analyser.tick({ blocks: [{ left: block, right: block }] }, now);
    scene.tick(analyser, clock.sceneSeconds);
    scene.draw(picture, analyser, clock);
    picture.present(now);
  }
  document.body.classList.add('bare');
  document.title = 'still ready';
}
