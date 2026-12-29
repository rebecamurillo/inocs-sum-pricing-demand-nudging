import { describe, expect, it } from 'vitest';
import { EMPTY_PROGRESS } from '../../domain/play-progress';
import { sampleManifest } from './fake-play-bundle-source';
import { fakePlayProgressStore } from './fake-play-progress-store';

const board = sampleManifest.board;
const progress = { decisions: { d1: '8' }, predictions: {}, pick0800: null, furthest: 2 };

describe('fakePlayProgressStore', () => {
  it('keeps progress per bundle and the preferences', () => {
    const { store, prefs } = fakePlayProgressStore();
    store.saveProgress('b1', progress);
    store.savePrefs({ lang: 'fr', largeText: true });

    expect(store.loadProgress('b1', board)).toEqual(progress);
    expect(store.loadProgress('b2', board)).toEqual(EMPTY_PROGRESS);
    expect(store.loadPrefs()).toEqual({ lang: 'fr', largeText: true });
    expect(prefs()).toEqual({ lang: 'fr', largeText: true });
  });

  it('removes progress the board does not allow, and clears progress only', () => {
    const fake = fakePlayProgressStore({
      prefs: { lang: 'fr', largeText: false },
      progress: { b1: { ...progress, decisions: { d9: 'x' } }, b2: progress },
    });

    expect(fake.store.loadProgress('b1', board)).toEqual(EMPTY_PROGRESS);
    expect(fake.progress.has('b1')).toBe(false);
    fake.store.clearProgress('b2');
    expect(fake.progress.has('b2')).toBe(false);
    expect(fake.store.loadPrefs()).toEqual({ lang: 'fr', largeText: false });
  });
});
