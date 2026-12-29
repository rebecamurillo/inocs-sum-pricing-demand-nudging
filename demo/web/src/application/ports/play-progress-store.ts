import type { Board } from '../../domain/play-bundle';
import type { PlayPrefs, PlayProgress } from '../../domain/play-progress';

/**
 * Progress per bundle and the device's preferences (PA-10). A store that cannot write keeps the
 * values for the visit; progress it cannot read, or that `board` does not allow, is removed and
 * read as the empty progress.
 */
export interface PlayProgressStore {
  loadPrefs(): PlayPrefs;
  savePrefs(prefs: PlayPrefs): void;
  loadProgress(bundleId: string, board: Board): PlayProgress;
  saveProgress(bundleId: string, progress: PlayProgress): void;
  /** "Play again": the progress goes, the preferences stay. */
  clearProgress(bundleId: string): void;
}
