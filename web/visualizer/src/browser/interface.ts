// Everything around the picture: start screen, player, controls, keyboard.
import { AudioInput } from './audio-input';
import { saveSettings, type Settings } from './settings';

const PLAY_ICON = 'M7 4v16l13-8z';
const PAUSE_ICON = 'M6 4h4v16H6zM14 4h4v16h-4z';
const TOAST_MILLISECONDS = 4000;
const VOLUME_KEY_STEP = 0.05;
const GAIN_KEY_FACTOR = 1.5;

const element = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const asTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface Toggle {
  button: HTMLButtonElement;
  label: () => string;
  isOn: (() => boolean) | null;
}

export interface InterfaceOptions {
  audio: AudioInput;
  settings: Settings;
  stop?: () => void;
  onFlashGuard?: (on: boolean) => void;
}

export class Interface {
  private readonly audio: AudioInput;
  private readonly settings: Settings;
  private readonly stop?: () => void;
  private readonly onFlashGuard?: (on: boolean) => void;
  private toggles: Toggle[] = [];
  private seeking = false;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({ audio, settings, stop, onFlashGuard }: InterfaceOptions) {
    this.audio = audio;
    this.settings = settings;
    this.stop = stop;
    this.onFlashGuard = onFlashGuard;
    this.buildControls();
    this.connectStart();
    this.connectPlayer();
    document.addEventListener('keydown', (event) => this.key(event));
    audio.addEventListener('change', () => this.refresh());
    audio.addEventListener('problem', (event) => this.toast((event as CustomEvent<string>).detail));
    this.refresh();
  }

  toast(text: string): void {
    const toast = element('toast');
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, TOAST_MILLISECONDS);
  }

  // ── Start screen ──────────────────────────────────────────────────────────
  openStart(): void {
    const start = element<HTMLDialogElement>('start');
    if (!start.open) start.showModal();
  }

  private connectStart(): void {
    const start = element<HTMLDialogElement>('start');
    const problem = element('start-problem');
    const attempt = async (begin: () => void | Promise<void>) => {
      try {
        await begin();
        problem.hidden = true;
        if (start.open) start.close();
      } catch (error) {
        const refused = (error as Error).name === 'NotAllowedError';
        problem.textContent = refused
          ? 'Permission was not given. Allow it in the browser settings, or choose songs instead.'
          : (error as Error).message;
        problem.hidden = false;
      }
      this.refresh();
    };
    const songs = element<HTMLInputElement>('songs');
    songs.addEventListener('change', () => {
      const files = [...(songs.files ?? [])];
      songs.value = ''; // so the same songs can be picked again
      if (files.length > 0) void attempt(() => this.audio.useSongs(files));
    });
    element('use-microphone').addEventListener('click', () =>
      void attempt(() => {
        // Browsers hide the microphone completely on plain http pages.
        if (!AudioInput.canListen) throw new Error('The microphone only works when this page is opened over https.');
        return this.audio.useMicrophone();
      }),
    );
    const useTab = element('use-tab');
    useTab.hidden = !AudioInput.canShareTab;
    useTab.addEventListener('click', () => void attempt(() => this.audio.useTab()));
    element('use-demo').addEventListener('click', () => void attempt(() => this.audio.useDemo('demo')));
    element('open-source').addEventListener('click', () => this.openStart());
  }

  // ── Player ────────────────────────────────────────────────────────────────
  private connectPlayer(): void {
    const { audio } = this;
    element('play').addEventListener('click', () => audio.togglePlaying());
    element('previous').addEventListener('click', () => audio.previous());
    element('next').addEventListener('click', () => audio.next());
    const seek = element<HTMLInputElement>('seek');
    seek.addEventListener('input', () => {
      this.seeking = true;
    });
    seek.addEventListener('change', () => {
      this.seeking = false;
      audio.seekTo(Number(seek.value) * audio.length);
    });
  }

  // Called a few times a second; the position moves without events.
  showPosition(): void {
    const { audio } = this;
    const seek = element<HTMLInputElement>('seek');
    if (audio.length > 0 && !this.seeking) seek.value = String(audio.position / audio.length);
    element('time-now').textContent = asTime(audio.position);
    element('time-total').textContent = asTime(audio.length);
  }

  showReadout(lines: string[]): void {
    element('readout-text').textContent = this.settings.readout ? lines.join('\n') : '';
  }

  toggleChrome(): void {
    if (!element('controls').hidden) this.showControls(false);
    else document.body.classList.toggle('bare');
  }

  // ── Controls ──────────────────────────────────────────────────────────────
  showControls(open: boolean): void {
    element('controls').hidden = !open;
    element('open-controls').setAttribute('aria-expanded', String(open));
  }

  private buildControls(): void {
    const { settings } = this;
    element('open-controls').addEventListener('click', () => this.showControls(element('controls').hidden === false));
    element('close-controls').addEventListener('click', () => this.showControls(false));

    this.addToggle(
      'safety-toggles',
      () => 'Flash guard',
      () => settings.flashGuard,
      async () => {
        if (
          settings.flashGuard &&
          !(await this.confirm(
            'Turn the flash guard off?',
            'It keeps flashing to three times a second or less. Without it, fast flashes can trigger seizures in people with photosensitive epilepsy.',
            'Turn it off',
          ))
        )
          return;
        settings.flashGuard = !settings.flashGuard;
        this.onFlashGuard?.(settings.flashGuard);
      },
    );
    this.addToggle(
      'safety-toggles',
      () => 'Readout',
      () => settings.readout,
      () => {
        settings.readout = !settings.readout;
      },
    );
    if (document.fullscreenEnabled) {
      this.addToggle(
        'safety-toggles',
        () => 'Full screen',
        () => Boolean(document.fullscreenElement),
        () => this.toggleFullScreen(),
      );
      document.addEventListener('fullscreenchange', () => this.refresh());
    }

    const volume = element<HTMLInputElement>('volume');
    volume.value = String(settings.volume);
    volume.addEventListener('input', () => this.setVolume(Number(volume.value)));
    this.refreshVolume();

    // The shared scene-option controls of the old proof of concept have no
    // counterpart in the ported scenes yet; hide their empty headings.
    for (const id of ['backgrounds', 'picture-toggles']) {
      const box = element(id);
      if (box.children.length > 0) continue;
      box.hidden = true;
      const heading = box.previousElementSibling;
      if (heading instanceof HTMLElement) heading.hidden = true;
    }
  }

  // isOn null = a plain button without an on/off state.
  private addToggle(parent: string, label: () => string, isOn: (() => boolean) | null, press: () => void | Promise<void>): void {
    const button = document.createElement('button');
    button.addEventListener('click', async () => {
      await press();
      saveSettings(this.settings);
      this.refresh();
    });
    element(parent).append(button);
    this.toggles.push({ button, label, isOn });
  }

  private confirm(title: string, text: string, yes: string): Promise<boolean> {
    const dialog = element<HTMLDialogElement>('confirm');
    element('confirm-title').textContent = title;
    element('confirm-text').textContent = text;
    element('confirm-yes').textContent = yes;
    return new Promise((resolve) => {
      let agreed = false;
      element('confirm-yes').onclick = () => {
        agreed = true;
        dialog.close();
      };
      element('confirm-no').onclick = () => dialog.close();
      dialog.addEventListener('close', () => resolve(agreed), { once: true });
      dialog.showModal();
    });
  }

  private setVolume(volume: number): void {
    this.audio.setVolume(volume);
    this.settings.volume = this.audio.volume;
    this.refreshVolume();
    saveSettings(this.settings);
  }

  private refreshVolume(): void {
    element<HTMLInputElement>('volume').value = String(this.audio.volume);
    element('volume-value').textContent = `${Math.round(this.audio.volume * 100)}%`;
  }

  private toggleFullScreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  refresh(): void {
    const { audio } = this;
    for (const { button, label, isOn } of this.toggles) {
      button.textContent = label();
      if (isOn) button.setAttribute('aria-pressed', String(isOn()));
    }
    const sources: Record<string, string> = {
      none: 'No music yet',
      microphone: 'Listening to the room',
      tab: 'Listening to the shared tab',
      demo: 'Silent demo',
    };
    element('song').textContent = audio.mode === 'songs' ? audio.songName : (sources[audio.mode] ?? '');
    element('seek-row').hidden = audio.mode !== 'songs';
    element('transport').hidden = audio.mode !== 'songs';
    element('play').setAttribute('aria-label', audio.playing ? 'Pause' : 'Play');
    element('play-icon').setAttribute('d', audio.playing ? PAUSE_ICON : PLAY_ICON);
    element<HTMLInputElement>('volume').value = String(audio.volume);
    element('volume-value').textContent = `${Math.round(audio.volume * 100)}%`;
    this.showPosition();
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────
  private key(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    // Arrow keys and space belong to a focused slider or button.
    const inControl = (event.target as Element | null)?.closest?.('input, button, textarea, select');
    const { audio, settings } = this;
    const exact: Record<string, () => void> = {
      N: () => audio.shuffle(),
      '+': () => audio.nudgeGain(GAIN_KEY_FACTOR),
      '=': () => audio.nudgeGain(GAIN_KEY_FACTOR),
      '-': () => audio.nudgeGain(1 / GAIN_KEY_FACTOR),
      '0': () => audio.useAutomaticGain(),
      F11: () => this.toggleFullScreen(),
      Escape: () => this.stop?.(),
    };
    const anyCase: Record<string, () => void> = {
      s: () => audio.togglePlaying(),
      n: () => audio.next(),
      o: () => this.openStart(),
      m: () => {
        settings.readout = !settings.readout;
        saveSettings(settings);
      },
    };
    // Up/Down change volume; Left/Right are the scene switcher in main.ts.
    const arrows: Record<string, () => void> = {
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
