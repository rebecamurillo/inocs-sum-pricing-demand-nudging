import type { PlayProgressStore } from '../../application/ports/play-progress-store';
import type { Board } from '../../domain/play-bundle';
import {
  EMPTY_PROGRESS,
  PREFS_KEY,
  parsePrefs,
  parseProgress,
  progressKey,
  type PlayPrefs,
  type PlayProgress,
} from '../../domain/play-progress';

/**
 * Play's progress and preferences in the browser's storage (PA-10). The composition root hands
 * it the Storage, or `null` when the browser refuses site storage. Whatever cannot be written is
 * kept in memory for the visit; progress that cannot be read, or that the board does not allow,
 * is removed (AC11).
 */
export class LocalStoragePlayProgress implements PlayProgressStore {
  private readonly storage: Storage | null;
  /** Values written this visit, so that a storage that refuses writes still keeps them. */
  private readonly memory = new Map<string, string | null>();

  constructor(storage: Storage | null) {
    this.storage = storage;
  }

  private read(key: string): string | null {
    if (this.memory.has(key)) return this.memory.get(key) ?? null;
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      // Storage denied: nothing stored is readable.
      return null;
    }
  }

  private write(key: string, value: string | null): void {
    this.memory.set(key, value);
    try {
      if (value === null) this.storage?.removeItem(key);
      else this.storage?.setItem(key, value);
    } catch {
      // A full or blocked storage must not break Play: the value lasts for the visit.
    }
  }

  private readJson(key: string): { readonly ok: boolean; readonly value: unknown } {
    const raw = this.read(key);
    if (raw === null) return { ok: true, value: undefined };
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false, value: undefined };
    }
  }

  loadPrefs(): PlayPrefs {
    return parsePrefs(this.readJson(PREFS_KEY).value);
  }

  savePrefs(prefs: PlayPrefs): void {
    this.write(PREFS_KEY, JSON.stringify(prefs));
  }

  loadProgress(bundleId: string, board: Board): PlayProgress {
    const key = progressKey(bundleId);
    const stored = this.readJson(key);
    if (stored.ok && stored.value === undefined) return EMPTY_PROGRESS;
    const progress = stored.ok ? parseProgress(stored.value, board) : null;
    if (progress === null) {
      this.write(key, null);
      return EMPTY_PROGRESS;
    }
    return progress;
  }

  saveProgress(bundleId: string, progress: PlayProgress): void {
    this.write(progressKey(bundleId), JSON.stringify(progress));
  }

  clearProgress(bundleId: string): void {
    this.write(progressKey(bundleId), null);
  }
}
