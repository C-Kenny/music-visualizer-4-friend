// A piece of code the performer edits while the show runs. A version that does
// not work leaves the last good one on screen and says what is wrong.
import { millis } from './frame-clock';
import { userFiles } from './user-files';

export abstract class LiveText<T> {
  protected lastGood: T | null = null;
  lastReloadMs = 0;
  reloadCount = 0;
  private lastError = '';
  private lastVersion = -1;

  constructor(readonly userFileName: string) {}

  /** What runs until the performer writes something. */
  protected abstract starter(): string | null;
  /** Throws with a readable message when the text does not work. */
  protected abstract compile(text: string): T;

  text(): string | null {
    return userFiles.read(this.userFileName) ?? this.starter();
  }
  save(text: string): void {
    userFiles.write(this.userFileName, text);
  }

  reloadIfChanged(): boolean {
    if (userFiles.version(this.userFileName) === this.lastVersion) return false;
    this.forceReload();
    return true;
  }
  forceReload(): void {
    this.lastVersion = userFiles.version(this.userFileName);
    try {
      const text = this.text();
      if (text === null) throw new Error(`missing: ${this.userFileName}`);
      this.lastGood = this.compile(text);
      this.lastError = '';
      this.reloadCount++;
      this.lastReloadMs = millis();
    } catch (problem) {
      this.lastError = messageOf(problem);
    }
  }

  markRuntimeError(problem: unknown): void {
    this.lastError = `runtime: ${messageOf(problem)}`;
  }
  hasError(): boolean {
    return this.lastError.length > 0;
  }
  errorMessage(): string {
    return this.lastError;
  }
  filePath(): string {
    return this.userFileName;
  }
}
const messageOf = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));
