// Remembers a few choices on this device. Epilepsy mode is left out on purpose:
// every visit starts with it off.
export interface Settings {
  flashGuard: boolean;
  calm: boolean;
  volume: number;
  readout: boolean;
}

const STORAGE_KEY = 'music-visualizer-settings';
const DEFAULTS: Settings = { flashGuard: true, calm: false, volume: 1, readout: true };

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS }; // private browsing or damaged data
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage blocked: keep going */
  }
}
