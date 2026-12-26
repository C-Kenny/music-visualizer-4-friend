// The desktop's synthetic test signal (Audio.pde, fillIdlePulseAt): a soft kick
// at 120 BPM and three tones that swell at unrelated speeds. Used for the demo
// button and for every comparison with the desktop.
const BEAT_SECONDS = 0.5;
const KICK_HZ = 55;
const KICK_LEVEL = 0.6;
const KICK_DECAY_PER_SECOND = 9;
const TONE_LEVEL = 0.12;
const TONES = [
  { hz: 220, swellSeconds: 7 },
  { hz: 880, swellSeconds: 11 },
  { hz: 3520, swellSeconds: 5 },
];

export function fillIdlePulse(block: Float32Array, sampleRate: number, blockStartSeconds: number): void {
  for (let i = 0; i < block.length; i++) {
    const seconds = blockStartSeconds + i / sampleRate;
    const intoBeat = seconds % BEAT_SECONDS;
    let sample = KICK_LEVEL * Math.exp(-intoBeat * KICK_DECAY_PER_SECOND) * Math.sin(2 * Math.PI * KICK_HZ * intoBeat);
    for (const { hz, swellSeconds } of TONES) {
      const swell = 0.5 + 0.5 * Math.sin((2 * Math.PI * seconds) / swellSeconds);
      sample += TONE_LEVEL * swell * Math.sin(2 * Math.PI * hz * seconds);
    }
    block[i] = sample;
  }
}
