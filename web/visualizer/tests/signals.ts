// Made-up test sound and pictures, the same on every run.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// Kick, off-beat hat and a bass note. sections: [{ seconds, bpm }], bpm 0 = silence.
export function drumLoop(sampleRate: number, sections: { seconds: number; bpm: number }[]): Float32Array {
  const random = seededRandom(7);
  const samples = new Float32Array(sections.reduce((sum, { seconds }) => sum + Math.round(seconds * sampleRate), 0));
  let at = 0;
  for (const { seconds, bpm } of sections) {
    const count = Math.round(seconds * sampleRate);
    for (let i = 0; bpm > 0 && i < count; i++) {
      const time = i / sampleRate;
      const beat = 60 / bpm;
      const sinceKick = time % beat;
      const sinceHat = (time + beat / 2) % beat;
      samples[at + i] =
        0.6 * Math.exp(-sinceKick * 12) * Math.sin(2 * Math.PI * 55 * sinceKick) +
        0.15 * Math.exp(-sinceHat * 60) * (random() * 2 - 1) +
        0.12 * Math.sin(2 * Math.PI * 82 * time);
    }
    at += count;
  }
  return samples;
}

// RGBA frames that flash in every way the guard has to catch, at uneven frame rates.
export function flashingFrames(width: number, height: number, count: number): { nanos: number; pixels: Uint8Array }[] {
  const random = seededRandom(3);
  const kinds = [
    (frame: number) => (frame % 2 ? [255, 255, 255] : [0, 0, 0]), // every frame
    (frame: number) => (Math.floor(frame / 4) % 2 ? [255, 0, 0] : [20, 0, 0]), // red
    (frame: number, x: number) => (Math.floor(frame / 3) % 2 === (x < width / 3 ? 0 : 1) ? [240, 240, 240] : [10, 10, 40]), // halves in turn
    (frame: number) => Array(3).fill(Math.round(127 + 127 * Math.sin(frame / 40))), // slow fade
    () => [random() * 255, random() * 255, random() * 255].map(Math.floor), // noise
  ];
  const frames: { nanos: number; pixels: Uint8Array }[] = [];
  let seconds = 0;
  for (let frame = 0; frame < count; frame++) {
    seconds += [1 / 60, 1 / 144, 1 / 37][Math.floor(frame / 50) % 3];
    const colourAt = kinds[Math.floor((frame / count) * kinds.length)];
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([...colourAt(frame, i % width), 255], i * 4);
    frames.push({ nanos: Math.round(seconds * 1e9), pixels });
  }
  return frames;
}
