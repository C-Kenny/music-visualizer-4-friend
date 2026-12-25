// Everything around the picture: start screen, player, controls, keyboard.
import { AudioInput } from './audio/audio-input.js';
import { BACKGROUNDS } from './scenes/original-scene.js';
import { SKETCH_STYLES } from './render/sketch-lines.js';
import { saveSettings } from './settings.js';

const PLAY_ICON = 'M7 4v16l13-8z';
const PAUSE_ICON = 'M6 4h4v16H6zM14 4h4v16h-4z';
const TOAST_MILLISECONDS = 4000;
const SEEK_KEY_SECONDS = 10;
const VOLUME_KEY_STEP = 0.05;
const GAIN_KEY_FACTOR = 1.5;

const element = (id) => document.getElementById(id);
const asTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export class Interface {
  constructor({ audio, scene, picture, settings, stop }) {
    Object.assign(this, { audio, scene, picture, settings, stop });
    this.toggles = [];
    this.buildControls();
    this.connectStart();
    this.connectPlayer();
    document.addEventListener('keydown', (event) => this.key(event));
    audio.addEventListener('change', () => this.refresh());
    audio.addEventListener('problem', (event) => this.toast(event.detail));
    this.refresh();
  }

  toast(text) {
    element('toast').textContent = text;
    element('toast').hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { element('toast').hidden = true; }, TOAST_MILLISECONDS);
  }

  // ── Start screen ──────────────────────────────────────────────────────────
  connectStart() {
    const start = element('start');
    const attempt = async (begin) => {
      try {
        await begin();
        element('start-problem').hidden = true;
        start.close();
      } catch (error) {
        const refused = error.name === 'NotAllowedError';
        element('start-problem').textContent = refused ? 'Permission was not given. Allow it in the browser settings, or choose songs instead.' : error.message;
        element('start-problem').hidden = false;
      }
      this.refresh();
    };
    element('songs').addEventListener('change', ({ target }) => {
      const files = [...target.files];
      target.value = ''; // so the same songs can be picked again
      if (files.length > 0) attempt(() => this.audio.useSongs(files));
    });
    element('use-microphone').addEventListener('click', () => attempt(() => {
      // Browsers hide the microphone completely on plain http pages.
      if (!AudioInput.canListen) throw new Error('The microphone only works when this page is opened over https.');
      return this.audio.useMicrophone();
    }));
    element('use-tab').hidden = !AudioInput.canShareTab;
    element('use-tab').addEventListener('click', () => attempt(() => this.audio.useTab()));
    element('use-demo').addEventListener('click', () => attempt(() => this.audio.useDemo()));
    element('open-source').addEventListener('click', () => start.showModal());
    start.showModal();
  }

  // ── Player ────────────────────────────────────────────────────────────────
  connectPlayer() {
    const { audio } = this;
    element('play').addEventListener('click', () => audio.togglePlaying());
    element('previous').addEventListener('click', () => audio.previous());
    element('next').addEventListener('click', () => audio.next());
    const seek = element('seek');
    seek.addEventListener('input', () => { this.seeking = true; });
    seek.addEventListener('change', () => {
      this.seeking = false;
      audio.seekTo(Number(seek.value) * audio.length);
    });
  }

  // Called a few times a second; the position moves without events.
  showPosition() {
    const { audio } = this;
    if (audio.length > 0 && !this.seeking) element('seek').value = audio.position / audio.length;
    element('time-now').textContent = asTime(audio.position);
    element('time-total').textContent = asTime(audio.length);
  }

  showReadout(lines) {
    element('readout-text').textContent = this.settings.readout ? lines.join('\n') : '';
  }

  toggleChrome() {
    if (!element('controls').hidden) this.showControls(false);
    else document.body.classList.toggle('bare');
  }

  // ── Controls ──────────────────────────────────────────────────────────────
  showControls(open) {
    element('controls').hidden = !open;
    element('open-controls').setAttribute('aria-expanded', String(open));
  }

  buildControls() {
    const { scene, settings, picture } = this;
    const { options } = scene;
    element('open-controls').addEventListener('click', () => this.showControls(element('controls').hidden));
    element('close-controls').addEventListener('click', () => this.showControls(false));

    for (const name of BACKGROUNDS) {
      this.addToggle('backgrounds', () => name[0].toUpperCase() + name.slice(1), () => options.background === name, () => { options.background = name; });
    }
    const option = (label, name) => this.addToggle('picture-toggles', () => label, () => options[name], () => { options[name] = !options[name]; });
    option('Fins', 'fins');
    option('Rainbow fins', 'rainbowFins');
    option('Filled fins', 'handDrawn');
    option('Fins grow', 'animated');
    this.addToggle('picture-toggles', () => 'Turn fins around', null, () => scene.flipFins());
    option('Waveform', 'waveform');
    option('Diamonds', 'diamonds');
    option('Inner diamonds', 'innerDiamonds');
    option('Trails', 'trails');
    option('Sketch lines', 'sketchLines');
    this.addToggle('picture-toggles', () => `Pen: ${SKETCH_STYLES[options.sketchStyle].name}`, null, () => scene.nextSketchStyle());
    this.addToggle('picture-toggles', () => `Blend: ${scene.blendName === 'BLEND' ? 'normal' : scene.blendName.toLowerCase()}`, null, () => scene.nextBlendMode());
    option('Blend changes on drops', 'blendOnDrops');
    this.addToggle('picture-toggles', () => 'Readout', () => settings.readout, () => { settings.readout = !settings.readout; });

    this.addToggle('safety-toggles', () => 'Flash guard', () => settings.flashGuard, async () => {
      if (settings.flashGuard && !(await this.confirm('Turn the flash guard off?', 'It keeps flashing to three times a second or less. Without it, fast flashes can trigger seizures in people with photosensitive epilepsy.', 'Turn it off'))) return;
      settings.flashGuard = !settings.flashGuard;
      picture.setFlashGuard(settings.flashGuard);
    });
    this.addToggle('safety-toggles', () => 'Calm colours', () => settings.calm, () => {
      settings.calm = !settings.calm;
      picture.calm = settings.calm;
    });
    this.addToggle('safety-toggles', () => 'Epilepsy mode (intense)', () => options.epilepsyMode, async () => {
      if (!options.epilepsyMode && !(await this.confirm('Turn on epilepsy mode?', 'This is the intense look, not a safety setting: the sketch lines shake all the time. Do not use it around anyone with photosensitive epilepsy. The flash guard stays as it is.', 'Turn it on'))) return;
      options.epilepsyMode = !options.epilepsyMode;
    });
    if (document.fullscreenEnabled) {
      this.addToggle('safety-toggles', () => 'Full screen', () => Boolean(document.fullscreenElement), () => this.toggleFullScreen());
      document.addEventListener('fullscreenchange', () => this.refresh());
    }

    element('volume').value = settings.volume;
    element('volume').addEventListener('input', ({ target }) => this.setVolume(Number(target.value)));
  }

  // isOn null = a plain button without an on/off state.
  addToggle(parent, label, isOn, press) {
    const button = document.createElement('button');
    button.addEventListener('click', async () => {
      await press();
      saveSettings(this.settings);
      this.refresh();
    });
    element(parent).append(button);
    this.toggles.push({ button, label, isOn });
  }

  confirm(title, text, yes) {
    const dialog = element('confirm');
    element('confirm-title').textContent = title;
    element('confirm-text').textContent = text;
    element('confirm-yes').textContent = yes;
    return new Promise((resolve) => {
      let agreed = false;
      element('confirm-yes').onclick = () => { agreed = true; dialog.close(); };
      element('confirm-no').onclick = () => dialog.close();
      dialog.addEventListener('close', () => resolve(agreed), { once: true });
      dialog.showModal();
    });
  }

  setVolume(volume) {
    this.audio.setVolume(volume);
    this.settings.volume = this.audio.volume;
    saveSettings(this.settings);
  }

  toggleFullScreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    return document.documentElement.requestFullscreen?.().catch(() => {});
  }

  refresh() {
    const { audio } = this;
    for (const { button, label, isOn } of this.toggles) {
      button.textContent = label();
      if (isOn) button.setAttribute('aria-pressed', String(isOn()));
    }
    const sources = { none: 'No music yet', microphone: 'Listening to the room', tab: 'Listening to the shared tab', demo: 'Silent demo' };
    element('song').textContent = audio.mode === 'songs' ? audio.songName : sources[audio.mode];
    element('seek-row').hidden = audio.mode !== 'songs';
    element('transport').hidden = audio.mode !== 'songs';
    element('play').setAttribute('aria-label', audio.playing ? 'Pause' : 'Play');
    element('play-icon').setAttribute('d', audio.playing ? PAUSE_ICON : PLAY_ICON);
    element('volume').value = audio.volume;
    element('volume-value').textContent = `${Math.round(audio.volume * 100)}%`;
    this.showPosition();
  }

  // ── Keyboard: the desktop's keys for this scene ───────────────────────────
  key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    // Arrow keys and space belong to a focused slider or button.
    const inControl = event.target.closest?.('input, button');
    const { audio, scene } = this;
    const { options } = scene;
    const flip = (name) => () => { options[name] = !options[name]; };
    const exact = {
      d: () => scene.nudgeDiamonds(false),
      D: () => scene.nudgeDiamonds(true),
      f: flip('fins'),
      F: flip('rainbowFins'),
      h: () => scene.nextSketchStyle(),
      H: flip('handDrawn'),
      n: () => audio.next(),
      N: () => audio.shuffle(),
      p: () => scene.toggleBackground('plasma'),
      P: () => scene.toggleBackground('polar'),
    };
    const anyCase = {
      w: flip('waveform'),
      x: flip('trails'),
      z: flip('innerDiamonds'),
      y: () => scene.flipFins(),
      b: () => scene.nextBlendMode(),
      t: () => scene.toggleBackground('tunnel'),
      s: () => audio.togglePlaying(),
      o: () => element('start').showModal(),
      m: () => { this.settings.readout = !this.settings.readout; },
      '`': () => {
        element('code').textContent = scene.codeLines().join('\n');
        element('code').hidden = !element('code').hidden;
      },
      '+': () => audio.live && audio.analyser.nudgeGain(GAIN_KEY_FACTOR),
      '=': () => audio.live && audio.analyser.nudgeGain(GAIN_KEY_FACTOR),
      '-': () => audio.live && audio.analyser.nudgeGain(1 / GAIN_KEY_FACTOR),
      0: () => audio.live && audio.analyser.useAutomaticGain(),
      f11: () => this.toggleFullScreen(),
      escape: () => this.stop(),
    };
    const arrows = {
      ArrowLeft: () => audio.seekTo(audio.position - SEEK_KEY_SECONDS),
      ArrowRight: () => audio.seekTo(audio.position + SEEK_KEY_SECONDS),
      ArrowUp: () => this.setVolume(audio.volume + VOLUME_KEY_STEP),
      ArrowDown: () => this.setVolume(audio.volume - VOLUME_KEY_STEP),
    };
    const action = exact[event.key] ?? anyCase[event.key.toLowerCase()] ?? (inControl ? undefined : arrows[event.key]);
    if (!action) return;
    event.preventDefault();
    action();
    this.refresh();
  }
}
