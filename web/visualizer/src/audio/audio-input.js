// Where the music comes from. Replaces Minim's player and line-in, the desktop
// song list and the media-key library with Web Audio, <audio> and Media Session.
//
//   songs       files picked on the device; never uploaded anywhere
//   microphone  whatever plays in the room
//   tab         another tab or the screen (desktop browsers only)
//   demo        the silent built-in test pulse
import { Analyser } from './analyser.js';
import { BlockFeeder } from './block-feeder.js';
import { fillIdlePulse } from './idle-pulse.js';

const SONG_BLOCK_SAMPLES = 1024;
const LIVE_BLOCK_SAMPLES = 2048;
const DEMO_SAMPLE_RATE = 44100;
const LOUDEST_VOLUME = 2;
// Voice processing is built to remove music; all of it has to be off.
const RAW_SOUND = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export class AudioInput extends EventTarget {
  constructor() {
    super();
    this.mode = 'none';
    this.songs = [];
    this.songIndex = 0;
    this.volume = 1;
    this.unplayableInARow = 0;
    this.useDemo('none');
  }

  get live() { return this.mode === 'microphone' || this.mode === 'tab'; }
  get playing() { return this.mode === 'songs' ? !this.element.paused : this.mode !== 'none'; }
  get songName() { return this.songs[this.songIndex]?.name.replace(/\.[^.]+$/, '') ?? ''; }
  get position() { return this.mode === 'songs' ? this.element.currentTime : 0; }
  get length() { return this.mode === 'songs' && Number.isFinite(this.element.duration) ? this.element.duration : 0; }

  static get canListen() { return Boolean(navigator.mediaDevices?.getUserMedia); }
  static get canShareTab() { return Boolean(navigator.mediaDevices?.getDisplayMedia) && !/Android|iPhone|iPad/.test(navigator.userAgent); }

  changed() { this.dispatchEvent(new Event('change')); }

  // Browsers only allow sound after a tap, so this runs inside button handlers.
  openContext() {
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
      this.element.addEventListener('playing', () => { this.unplayableInARow = 0; });
      for (const event of ['play', 'pause', 'loadedmetadata']) this.element.addEventListener(event, () => this.changed());
      this.connectMediaKeys();
    }
    // iOS: "playback" keeps sound on with the ring switch set to silent.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    return this.context.resume();
  }

  stopCurrent() {
    this.feeder?.disconnect();
    this.feeder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.element?.pause();
  }

  listenTo(node, blockSize, live) {
    this.feeder = new BlockFeeder(this.context, node, blockSize);
    this.analyser = new Analyser({ sampleRate: this.context.sampleRate, blockSize, live });
  }

  async useSongs(files) {
    if (files.length === 0) return;
    const ready = this.openContext();
    this.stopCurrent();
    this.songs = [...files];
    this.mode = 'songs';
    this.unplayableInARow = 0;
    this.listenTo(this.elementNode, SONG_BLOCK_SAMPLES, false);
    // Start before awaiting: iOS counts only the first moments after the tap.
    this.playSong(0);
    await ready;
  }

  async useMicrophone() {
    const ready = this.openContext();
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    const stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_SOUND });
    await ready;
    this.useStream(stream, 'microphone');
  }

  async useTab() {
    const ready = this.openContext();
    // Browsers insist on a picture; its track is dropped at once.
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: { ...RAW_SOUND, suppressLocalAudioPlayback: false }, video: true });
    await ready;
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('No sound was shared. Choose a tab and tick "Share tab audio".');
    }
    this.useStream(stream, 'tab');
  }

  useStream(stream, mode) {
    this.stopCurrent();
    this.stream = stream;
    this.mode = mode;
    // Never connected to the speakers: that would howl.
    this.listenTo(this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())), LIVE_BLOCK_SAMPLES, true);
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (this.stream === stream) this.useDemo('none');
    });
    this.changed();
  }

  // mode 'none' keeps the same silent analyser ready, so scenes always have one.
  useDemo(mode = 'demo') {
    this.stopCurrent();
    this.mode = mode;
    this.analyser = new Analyser({ sampleRate: DEMO_SAMPLE_RATE, blockSize: SONG_BLOCK_SAMPLES, live: false });
    this.demoBlock = { left: new Float32Array(SONG_BLOCK_SAMPLES), right: new Float32Array(SONG_BLOCK_SAMPLES) };
    this.changed();
  }

  // Once per 60 Hz logic tick.
  tick(nowSeconds) {
    if (this.feeder) {
      const heardLater = this.live ? 0 : (this.context.outputLatency || this.context.baseLatency || 0);
      this.analyser.tick(this.feeder.read(heardLater), nowSeconds);
    } else {
      const blockSeconds = SONG_BLOCK_SAMPLES / DEMO_SAMPLE_RATE;
      const block = Math.floor(nowSeconds / blockSeconds);
      if (this.mode !== 'demo' || block === this.lastDemoBlock) {
        this.analyser.tick({ blocks: [] }, nowSeconds);
        return;
      }
      const skipped = Math.max(0, block - (this.lastDemoBlock ?? block) - 1);
      this.lastDemoBlock = block;
      fillIdlePulse(this.demoBlock.left, DEMO_SAMPLE_RATE, block * blockSeconds);
      this.demoBlock.right.set(this.demoBlock.left);
      this.analyser.tick({ blocks: [this.demoBlock], skipped }, nowSeconds);
    }
  }

  playSong(index) {
    this.songIndex = (index + this.songs.length) % this.songs.length;
    if (this.songUrl) URL.revokeObjectURL(this.songUrl);
    this.songUrl = URL.createObjectURL(this.songs[this.songIndex]);
    this.element.src = this.songUrl;
    // A file the browser cannot decode also reports through the 'error' event.
    this.element.play().catch(() => this.changed());
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: this.songName, artist: 'Music Visualizer CK' });
    this.changed();
  }

  songEnded() {
    if (this.songs.length === 1) this.playSong(0);
    else this.shuffle();
  }

  songFailed() {
    if (this.mode !== 'songs') return;
    this.unplayableInARow++;
    const giveUp = this.unplayableInARow >= this.songs.length;
    const detail = `This browser cannot play "${this.songName}".${giveUp ? '' : ' Skipping it.'}`;
    this.dispatchEvent(new CustomEvent('problem', { detail }));
    if (!giveUp) this.next();
  }

  play() {
    if (this.mode !== 'songs') return;
    this.context.resume();
    this.element.play().catch(() => this.changed());
  }

  pause() { if (this.mode === 'songs') this.element.pause(); }
  togglePlaying() { if (this.playing) this.pause(); else this.play(); }
  next() { if (this.mode === 'songs') this.playSong(this.songIndex + 1); }
  previous() { if (this.mode === 'songs') this.playSong(this.songIndex - 1); }

  shuffle() {
    if (this.mode !== 'songs') return;
    const others = this.songs.length - 1;
    this.playSong(this.songIndex + (others > 0 ? 1 + Math.floor(Math.random() * others) : 0));
  }

  seekTo(seconds) {
    if (this.length > 0) this.element.currentTime = Math.max(0, Math.min(this.length, seconds));
  }

  // A gain node, not element.volume: iPhones ignore element.volume. It sits
  // after the analysis tap, so the picture is the same at any volume.
  setVolume(volume) {
    this.volume = Math.max(0, Math.min(LOUDEST_VOLUME, volume));
    if (this.speakers) this.speakers.gain.value = this.volume;
    this.changed();
  }

  // Lock screen, headset buttons and Bluetooth remotes.
  connectMediaKeys() {
    if (!navigator.mediaSession) return;
    const actions = {
      play: () => this.play(),
      pause: () => this.pause(),
      nexttrack: () => this.next(),
      previoustrack: () => this.previous(),
      seekto: ({ seekTime }) => this.seekTo(seekTime),
    };
    for (const [action, handler] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* this browser has no such key */ }
    }
  }
}
