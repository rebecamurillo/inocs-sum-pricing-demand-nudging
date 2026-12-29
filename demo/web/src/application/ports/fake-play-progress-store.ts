import type { Board } from '../../domain/play-bundle';
import {
  DEFAULT_PREFS,
  EMPTY_PROGRESS,
  parseProgress,
  type PlayPrefs,
  type PlayProgress,
} from '../../domain/play-progress';
import type { PlayProgressStore } from './play-progress-store';

/** The in-memory store: what it holds is readable by the test through `progress` and `prefs`. */
export function fakePlayProgressStore(
  initial: { prefs?: PlayPrefs; progress?: Record<string, unknown> } = {},
) {
  const progress = new Map<string, unknown>(Object.entries(initial.progress ?? {}));
  const state = { prefs: initial.prefs ?? DEFAULT_PREFS };

  const store: PlayProgressStore = {
    loadPrefs: () => state.prefs,
    savePrefs: (prefs) => {
      state.prefs = prefs;
    },
    loadProgress: (bundleId: string, board: Board): PlayProgress => {
      if (!progress.has(bundleId)) return EMPTY_PROGRESS;
      const parsed = parseProgress(progress.get(bundleId), board);
      if (parsed === null) progress.delete(bundleId);
      return parsed ?? EMPTY_PROGRESS;
    },
    saveProgress: (bundleId, value) => {
      progress.set(bundleId, value);
    },
    clearProgress: (bundleId) => {
      progress.delete(bundleId);
    },
  };

  return { store, progress, prefs: () => state.prefs };
}
