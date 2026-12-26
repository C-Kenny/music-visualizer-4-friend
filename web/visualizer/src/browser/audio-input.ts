// Where the music comes from. Replaces Minim's player and line-in, the desktop
// song list and the media-key library with Web Audio, <audio> and Media Session.
//
//   songs       files picked on the device; never uploaded anywhere
//   microphone  whatever plays in the room
//   tab         another tab or the screen (desktop browsers only)
//   demo        the silent built-in test pulse
//   none        nothing chosen yet
//
// The analyser itself lives in core/audio.ts; this class only feeds it blocks.
import { app } from '../core/app';
import { Audio as CoreAudio, type SongPlayer } from '../core/audio';
import { BlockFeeder } from '../audio/block-feeder';
import { fillIdlePulse } from '../audio/idle-pulse';

const SONG_BLOCK_SAMPLES = 1024;
const LIVE_BLOCK_SAMPLES = 2048;
const DEMO_SAMPLE_RATE = 44100;
const LOUDEST_VOLUME = 2;
// Voice processing is built to remove music; all of it has to be off.
const RAW_SOUND: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export type AudioMode = 'none' | 'demo' | 'songs' | 'microphone' | 'tab';

interface SessionWithAudio extends Navigator {
  audioSession?: { type: string };
}

export class AudioInput extends EventTarget {
  mode: AudioMode = 'none';
  songs: File[] = [];
  songIndex = 0;
  volume = 1;
  unplayableInARow = 0;

  private context: AudioContext | null = null;
  private speakers: GainNode | null = null;
  private element: HTMLAudioElement | null = null;
  private elementNode: MediaElementAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private feeder: BlockFeeder | null = null;
  private audio: CoreAudio | null = null;
  private demoBlock: { left: Float32Array; right: Float32Array } | null = null;
  private lastDemoBlock: number | null = null;
  private songUrl: string | null = null;

  constructor() {
    super();
    this.useDemo('none');
  }

  get live(): boolean {
    return this.mode === 'microphone' || this.mode === 'tab';
  }
  get playing(): boolean {
    if (this.mode === 'songs') return this.element != null && !this.element.paused;
    return this.mode !== 'none';
  }
  get songName(): string {
    return this.songs[this.songIndex]?.name.replace(/\.[^.]+$/, '') ?? '';
  }
  /** Song playhead in seconds, or 0 without a song. */
  get position(): number {
    return this.mode === 'songs' && this.element != null ? this.element.currentTime : 0;
  }
  /** Song length in seconds, or 0 until metadata arrives. */
  get length(): number {
    return this.mode === 'songs' && this.element != null && Number.isFinite(this.element.duration) ? this.element.duration : 0;
  }

  static get canListen(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  }
  static get canShareTab(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia) &&
      !/Android|iPhone|iPad/.test(navigator.userAgent)
    );
  }

  changed(): void {
    if (app.config) {
      app.config.SONG_NAME =
        this.mode === 'songs'
          ? this.songName
          : this.mode === 'microphone'
            ? 'Microphone'
            : this.mode === 'tab'
              ? 'Shared tab'
              : this.mode === 'demo'
                ? 'Silent demo'
                : '';
      app.config.SONG_PLAYING = this.playing;
    }
    this.dispatchEvent(new Event('change'));
  }

  // Browsers only allow sound after a tap, so this must run inside button handlers.
  private openContext(): Promise<void> {
    if (!this.context) {
      this.context = new AudioContext();
      this.speakers = this.context.createGain();
      this.speakers.gain.value = this.volume;
      this.speakers.connect(this.context.destination);
      this.element = new Audio();
      this.element.preload = 'auto';
      this.elementNode = this.context.createMediaElementSource(this.element);
      this.elementNode.connect(this.speakers);
      this.element.addEventListener('ended', () => this.songEnded());
      this.element.addEventListener('error', () => this.songFailed());
      this.element.addEventListener('playing', () => {
        this.unplayableInARow = 0;
      });
      for (const event of ['play', 'pause', 'loadedmetadata']) this.element.addEventListener(event, () => this.changed());
      this.connectMediaKeys();
    }
    // iOS: "playback" keeps sound on with the ring switch set to silent.
    const session = (navigator as SessionWithAudio).audioSession;
    if (session) session.type = 'playback';
    return this.context.resume();
  }

  private stopCurrent(): void {
    this.feeder?.disconnect();
    this.feeder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.element?.pause();
  }

  private listenTo(node: AudioNode, blockSize: number, live: boolean): void {
    const context = this.context!;
    this.feeder = new BlockFeeder(context, node, blockSize);
    const player: SongPlayer | null = live ? null : this.songPlayer();
    this.audio = new CoreAudio({ sampleRate: context.sampleRate, blockSize, live, player });
    this.audio.volume = this.volume;
    app.audio = this.audio;
  }

  private songPlayer(): SongPlayer {
    return {
      position: () => (this.element != null ? this.element.currentTime * 1000 : 0),
      length: () => (this.element != null && Number.isFinite(this.element.duration) ? this.element.duration * 1000 : 0),
      isPlaying: () => this.element != null && !this.element.paused,
      sampleRate: () => this.context?.sampleRate ?? DEMO_SAMPLE_RATE,
      play: () => {
        void this.context?.resume();
        this.element?.play().catch(() => this.changed());
      },
      pause: () => this.element?.pause(),
    };
  }

  async useSongs(files: File[] | FileList): Promise<void> {
    const picked = Array.from(files);
    if (picked.length === 0) return;
    const ready = this.openContext();
    this.stopCurrent();
    this.songs = picked;
    this.songIndex = 0;
    this.mode = 'songs';
    this.unplayableInARow = 0;
    this.listenTo(this.elementNode!, SONG_BLOCK_SAMPLES, false);
    // Start before awaiting: iOS counts only the first moments after the tap.
    this.playSong(0);
    await ready;
  }

  async useMicrophone(): Promise<void> {
    const ready = this.openContext();
    const session = (navigator as SessionWithAudio).audioSession;
    if (session) session.type = 'play-and-record';
    const stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_SOUND });
    await ready;
    this.useStream(stream, 'microphone');
  }

  async useTab(): Promise<void> {
    const ready = this.openContext();
    // Browsers insist on a picture; its track is dropped at once.
    const constraints = { audio: { ...RAW_SOUND, suppressLocalAudioPlayback: false }, video: true } as DisplayMediaStreamOptions;
    const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
    await ready;
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('No sound was shared. Choose a tab and tick "Share tab audio".');
    }
    this.useStream(stream, 'tab');
  }

  private useStream(stream: MediaStream, mode: 'microphone' | 'tab'): void {
    this.stopCurrent();
    this.stream = stream;
    this.mode = mode;
    // Never connected to the speakers: that would howl.
    this.listenTo(this.context!.createMediaStreamSource(new MediaStream(stream.getAudioTracks())), LIVE_BLOCK_SAMPLES, true);
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.stream === stream) this.useDemo('none');
    });
    this.changed();
  }

  // mode 'none' keeps the same silent analyser ready, so scenes always have one.
  useDemo(mode: 'demo' | 'none' = 'demo'): void {
    this.stopCurrent();
    this.mode = mode;
    this.audio = new CoreAudio({ sampleRate: DEMO_SAMPLE_RATE, blockSize: SONG_BLOCK_SAMPLES, live: false });
    this.audio.volume = this.volume;
    app.audio = this.audio;
    this.demoBlock = { left: new Float32Array(SONG_BLOCK_SAMPLES), right: new Float32Array(SONG_BLOCK_SAMPLES) };
    this.lastDemoBlock = null;
    this.changed();
  }

  // Once per 60 Hz logic tick: gives the analyser the newest blocks.
  tick(nowSeconds: number): void {
    if (!this.audio) return;
    if (this.feeder) {
      // Live feeds have no playback latency to cancel; songs wait for output latency.
      const heardLater = this.live ? 0 : this.context?.outputLatency || this.context?.baseLatency || 0;
      const { blocks, skipped } = this.feeder.read(heardLater);
      this.audio.hear(blocks, skipped);
      return;
    }
    const blockSeconds = SONG_BLOCK_SAMPLES / DEMO_SAMPLE_RATE;
    const block = Math.floor(nowSeconds / blockSeconds);
    if (this.mode !== 'demo' || block === this.lastDemoBlock) {
      this.audio.hear([], null);
      return;
    }
    const skipped = Math.max(0, block - (this.lastDemoBlock ?? block) - 1);
    this.lastDemoBlock = block;
    fillIdlePulse(this.demoBlock!.left, DEMO_SAMPLE_RATE, block * blockSeconds);
    this.demoBlock!.right.set(this.demoBlock!.left);
    this.audio.hear([{ left: this.demoBlock!.left, right: this.demoBlock!.right }], skipped);
  }

  private playSong(index: number): void {
    if (this.songs.length === 0 || this.element == null) return;
    this.songIndex = (index + this.songs.length) % this.songs.length;
    if (this.songUrl) URL.revokeObjectURL(this.songUrl);
    this.songUrl = URL.createObjectURL(this.songs[this.songIndex]);
    this.element.src = this.songUrl;
    // A file the browser cannot decode also reports through the 'error' event.
    this.element.play().catch(() => this.changed());
    if (navigator.mediaSession) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: this.songName, artist: 'Music Visualizer CK' });
    }
    this.changed();
  }

  private songEnded(): void {
    if (this.songs.length === 1) this.playSong(0);
    else this.shuffle();
  }

  private songFailed(): void {
    if (this.mode !== 'songs') return;
    this.unplayableInARow++;
    const giveUp = this.unplayableInARow >= this.songs.length;
    const detail = `This browser cannot play "${this.songName}".${giveUp ? '' : ' Skipping it.'}`;
    this.dispatchEvent(new CustomEvent('problem', { detail }));
    if (!giveUp) {
      try {
        this.next();
      } catch {
        /* next failed too; the error event repeats */
      }
    }
  }

  play(): void {
    if (this.mode !== 'songs' || this.element == null) return;
    void this.context?.resume();
    this.element.play().catch(() => this.changed());
  }

  pause(): void {
    if (this.mode === 'songs') this.element?.pause();
  }

  togglePlaying(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  next(): void {
    if (this.mode === 'songs') this.playSong(this.songIndex + 1);
  }

  previous(): void {
    if (this.mode === 'songs') this.playSong(this.songIndex - 1);
  }

  shuffle(): void {
    if (this.mode !== 'songs') return;
    const others = this.songs.length - 1;
    this.playSong(this.songIndex + (others > 0 ? 1 + Math.floor(Math.random() * others) : 0));
  }

  seekTo(seconds: number): void {
    if (this.length > 0 && this.element != null) this.element.currentTime = Math.max(0, Math.min(this.length, seconds));
  }

  // A gain node, not element.volume: iPhones ignore element.volume. It sits
  // after the analysis tap, so the picture is the same at any volume.
  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(LOUDEST_VOLUME, volume));
    if (this.speakers) this.speakers.gain.value = this.volume;
    if (this.audio) this.audio.volume = this.volume;
    this.changed();
  }

  nudgeGain(factor: number): void {
    if (!this.live || !this.audio) return;
    this.audio.nudgeDeviceGain(factor);
    this.changed();
  }

  useAutomaticGain(): void {
    if (!this.live || !this.audio) return;
    this.audio.unlockDeviceGain();
    this.changed();
  }

  // Lock screen, headset buttons and Bluetooth remotes.
  private connectMediaKeys(): void {
    if (!navigator.mediaSession) return;
    const actions: Record<string, MediaSessionActionHandler> = {
      play: () => this.play(),
      pause: () => this.pause(),
      nexttrack: () => this.next(),
      previoustrack: () => this.previous(),
      seekto: ({ seekTime }) => {
        if (seekTime != null) this.seekTo(seekTime);
      },
    };
    for (const [action, handler] of Object.entries(actions)) {
      try {
        navigator.mediaSession.setActionHandler(action as MediaSessionAction, handler);
      } catch {
        /* this browser has no such key */
      }
    }
  }
}
