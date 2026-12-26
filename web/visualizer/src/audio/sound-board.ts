// Sound that a scene makes itself (Instrument Lab, Scale Demo, Math Wave):
// recorded notes and a steady tone, mixed together and played by the browser.
import { AudioBuffer as Samples } from '../core/audio';

export type Tone = 'sine' | 'square' | 'triangle' | 'sawtooth';

/** One note that is ringing. */
export interface Voice {
  stop(): void;
}

const VOLUME_GLIDE_SECONDS = 0.02; // changing the volume at once would click
const NOTE_RELEASE_SECONDS = 0.01;

export class SoundBoard {
  /** The newest moment of the mix, before the listening volume. Fill it with `listen()`. */
  readonly mix: Samples;
  private readonly bus: GainNode;
  private readonly speaker: GainNode;
  private readonly ear: AnalyserNode;

  constructor(
    private readonly context: AudioContext,
    blockSize: number,
  ) {
    this.mix = new Samples(new Float32Array(blockSize));
    this.bus = context.createGain();
    this.speaker = context.createGain();
    this.ear = context.createAnalyser();
    this.ear.fftSize = blockSize;
    this.bus.connect(this.ear);
    this.bus.connect(this.speaker).connect(context.destination);
    void context.resume();
  }

  /** null where there is no sound output, for example in the tests. */
  static open(blockSize: number): SoundBoard | null {
    return typeof AudioContext === 'undefined' ? null : new SoundBoard(new AudioContext(), blockSize);
  }

  get sampleRate(): number {
    return this.context.sampleRate;
  }

  listen(): void {
    this.ear.getFloatTimeDomainData(this.mix.samples as Float32Array<ArrayBuffer>);
  }

  setVolume(volume: number): void {
    this.speaker.gain.setTargetAtTime(volume, this.context.currentTime, VOLUME_GLIDE_SECONDS);
  }

  /** `rate` 2 plays twice as fast, so one octave higher. */
  play(samples: Float32Array, sampleRate: number, rate = 1): Voice {
    const recording = this.context.createBuffer(1, samples.length, sampleRate);
    recording.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = this.context.createBufferSource();
    const level = this.context.createGain();
    source.buffer = recording;
    source.playbackRate.value = rate;
    source.connect(level).connect(this.bus);
    source.start();
    return {
      stop: () => {
        level.gain.setTargetAtTime(0, this.context.currentTime, NOTE_RELEASE_SECONDS / 3);
        source.stop(this.context.currentTime + NOTE_RELEASE_SECONDS);
      },
    };
  }

  /** A tone that sounds until the board is closed. */
  tone(shape: Tone, frequency: number, loudness: number): { shape: Tone; frequency: number; loudness: number } {
    const oscillator = this.context.createOscillator();
    const level = this.context.createGain();
    const now = () => this.context.currentTime;
    oscillator.type = shape;
    oscillator.frequency.value = frequency;
    level.gain.value = loudness;
    oscillator.connect(level).connect(this.bus);
    oscillator.start();
    return {
      set shape(value: Tone) {
        oscillator.type = value;
      },
      set frequency(value: number) {
        oscillator.frequency.setTargetAtTime(value, now(), VOLUME_GLIDE_SECONDS);
      },
      set loudness(value: number) {
        level.gain.setTargetAtTime(value, now(), VOLUME_GLIDE_SECONDS);
      },
    };
  }

  close(): void {
    void this.context.close();
  }
}
