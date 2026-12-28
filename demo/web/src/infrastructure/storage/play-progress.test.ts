import { describe, expect, it } from 'vitest';
import type { Board } from '../../domain/play-bundle';
import { EMPTY_PROGRESS, PREFS_KEY, type PlayProgress } from '../../domain/play-progress';
import { LocalStoragePlayProgress } from './play-progress';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear: () => {
      data.clear();
    },
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
  return { storage, data };
}

/** A storage that reads but refuses every write, as a full or blocked one does. */
function refusingStorage(initial: Record<string, string> = {}) {
  const { storage, data } = memoryStorage(initial);
  storage.setItem = () => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  };
  return { storage, data };
}

const board: Board = {
  decisions: [
    {
      id: 'd1',
      labelKey: 'board.d1',
      options: [
        { id: '0', value: 0 },
        { id: '8', value: 8 },
      ],
    },
  ],
  cells: [],
};

const BUNDLE = 'sample-9266f0eb36a5';
const KEY = `play.v1.${BUNDLE}`;
const progress: PlayProgress = {
  decisions: { d1: '8' },
  predictions: { p1: 25 },
  pick0800: null,
  furthest: 3,
};

describe('LocalStoragePlayProgress', () => {
  it('keeps progress under play.v1.{bundle_id} and the preferences under play.v1.prefs', () => {
    const { storage, data } = memoryStorage();
    const adapter = new LocalStoragePlayProgress(storage);
    adapter.saveProgress(BUNDLE, progress);
    adapter.savePrefs({ lang: 'fr', largeText: true });

    expect(JSON.parse(data.get(KEY) ?? 'null')).toEqual(progress);
    expect(JSON.parse(data.get(PREFS_KEY) ?? 'null')).toEqual({ lang: 'fr', largeText: true });
    const again = new LocalStoragePlayProgress(storage);
    expect(again.loadProgress(BUNDLE, board)).toEqual(progress);
    expect(again.loadPrefs()).toEqual({ lang: 'fr', largeText: true });
  });

  it('reads the empty progress and the default preferences when nothing is stored', () => {
    const adapter = new LocalStoragePlayProgress(memoryStorage().storage);
    expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
    expect(adapter.loadPrefs()).toEqual({ lang: 'en', largeText: false });
  });

  it('Play again clears progress only: the language and Aa stay', () => {
    const { storage, data } = memoryStorage();
    const adapter = new LocalStoragePlayProgress(storage);
    adapter.saveProgress(BUNDLE, progress);
    adapter.savePrefs({ lang: 'fr', largeText: true });
    adapter.clearProgress(BUNDLE);

    expect(data.has(KEY)).toBe(false);
    expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
    expect(adapter.loadPrefs()).toEqual({ lang: 'fr', largeText: true });
  });

  describe('corrupt and unavailable storage', () => {
    it.each([
      ['text that is not JSON', '{not json'],
      ['JSON that is not the progress shape', JSON.stringify({ step: 3 })],
      ['a decision not on the board', JSON.stringify({ ...progress, decisions: { d9: '8' } })],
      ['an option not of its decision', JSON.stringify({ ...progress, decisions: { d1: '3' } })],
    ])('removes %s and starts with the empty progress', (_, stored) => {
      const { storage, data } = memoryStorage({ [KEY]: stored, [PREFS_KEY]: '{"lang":"fr"}' });
      const adapter = new LocalStoragePlayProgress(storage);

      expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
      expect(data.has(KEY)).toBe(false);
      expect(data.get(PREFS_KEY)).toBe('{"lang":"fr"}');
    });

    it('reads unreadable preferences as the defaults', () => {
      const { storage } = memoryStorage({ [PREFS_KEY]: '{not json' });
      expect(new LocalStoragePlayProgress(storage).loadPrefs()).toEqual({
        lang: 'en',
        largeText: false,
      });
    });

    it('keeps progress and preferences in memory for the visit without storage', () => {
      const adapter = new LocalStoragePlayProgress(null);
      expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
      adapter.saveProgress(BUNDLE, progress);
      adapter.savePrefs({ lang: 'fr', largeText: false });

      expect(adapter.loadProgress(BUNDLE, board)).toEqual(progress);
      expect(adapter.loadPrefs()).toEqual({ lang: 'fr', largeText: false });
      adapter.clearProgress(BUNDLE);
      expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
    });

    it('keeps progress in memory for the visit when setItem throws', () => {
      const { storage, data } = refusingStorage();
      const adapter = new LocalStoragePlayProgress(storage);
      adapter.saveProgress(BUNDLE, progress);
      adapter.savePrefs({ lang: 'fr', largeText: true });

      expect(data.size).toBe(0);
      expect(adapter.loadProgress(BUNDLE, board)).toEqual(progress);
      expect(adapter.loadPrefs()).toEqual({ lang: 'fr', largeText: true });
    });

    it('works when every call of the storage throws', () => {
      const throwing = () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      };
      const { storage } = memoryStorage();
      storage.getItem = throwing;
      storage.setItem = throwing;
      storage.removeItem = throwing;
      const adapter = new LocalStoragePlayProgress(storage);

      expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
      expect(adapter.loadPrefs()).toEqual({ lang: 'en', largeText: false });
      adapter.saveProgress(BUNDLE, progress);
      expect(adapter.loadProgress(BUNDLE, board)).toEqual(progress);
      adapter.clearProgress(BUNDLE);
      expect(adapter.loadProgress(BUNDLE, board)).toEqual(EMPTY_PROGRESS);
    });
  });
});
