// Remembers a few choices on this device. Epilepsy mode is left out on purpose:
// every visit starts with it off.
const STORAGE_KEY = 'music-visualizer-settings';
const DEFAULTS = { flashGuard: true, calm: false, volume: 1, readout: true };

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY)) };
  } catch {
    return { ...DEFAULTS }; // private browsing or damaged data
  }
}

export function saveSettings(settings) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* storage blocked: keep going */ }
}
