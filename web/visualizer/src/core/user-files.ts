// Small text files the user's own computer keeps between visits: score sheets,
// live-coded snippets, evolved settings. The browser stores them (localStorage);
// where it may not, they last until the page closes.
const PREFIX = 'music-visualizer/';
const memory = new Map<string, string>();
const edits = new Map<string, number>();

export const userFiles = {
  read(name: string): string | null {
    try {
      return localStorage.getItem(PREFIX + name) ?? memory.get(name) ?? null;
    } catch {
      return memory.get(name) ?? null;
    }
  },
  write(name: string, text: string): void {
    memory.set(name, text);
    edits.set(name, (edits.get(name) ?? 0) + 1);
    try {
      localStorage.setItem(PREFIX + name, text);
    } catch {
      // Private window or full storage: the copy in memory still works.
    }
  },
  append(name: string, text: string, longest = 100_000): void {
    this.write(name, ((this.read(name) ?? '') + text).slice(-longest));
  },
  /** Goes up with every write, so an editor's change is noticed. */
  version: (name: string) => edits.get(name) ?? 0,
};
