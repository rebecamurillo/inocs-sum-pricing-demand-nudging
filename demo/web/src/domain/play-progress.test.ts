import { describe, expect, it } from 'vitest';
import type { Board } from './play-bundle';
import {
  DEFAULT_PREFS,
  EMPTY_PROGRESS,
  PREFS_KEY,
  parsePrefs,
  parseProgress,
  progressKey,
  reach,
  type PlayProgress,
} from './play-progress';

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
    { id: 'd3', labelKey: 'board.d3', options: [{ id: 'yes', value: 0.5 }] },
  ],
  cells: [],
};

const progress: PlayProgress = {
  decisions: { d1: '8', d3: 'yes' },
  predictions: { p1: 25, p2: 'd1' },
  pick0800: 'pt_bike',
  furthest: 3,
};

describe('the progress keys', () => {
  it('versions the progress by bundle and keeps the preferences apart', () => {
    expect(progressKey('sample-0aa26a806c3f')).toBe('play.v1.sample-0aa26a806c3f');
    expect(PREFS_KEY).toBe('play.v1.prefs');
  });
});

describe('parseProgress', () => {
  it('reads back what was stored', () => {
    expect(parseProgress(JSON.parse(JSON.stringify(progress)), board)).toEqual(progress);
  });

  it('reads the empty progress', () => {
    expect(parseProgress(EMPTY_PROGRESS, board)).toEqual(EMPTY_PROGRESS);
    expect(EMPTY_PROGRESS.furthest).toBe(0);
  });

  it.each([
    ['not an object', 'text'],
    ['null', null],
    ['an array', []],
    ['no decisions', { ...progress, decisions: undefined }],
    ['decisions as a list', { ...progress, decisions: ['8'] }],
    ['a decision value that is not text', { ...progress, decisions: { d1: 8 } }],
    ['predictions that are not an object', { ...progress, predictions: 3 }],
    ['a prediction that is neither number nor text', { ...progress, predictions: { p1: true } }],
    ['a prediction that is not a finite number', { ...progress, predictions: { p1: null } }],
    ['a pick that is a number', { ...progress, pick0800: 3 }],
    ['furthest below 0', { ...progress, furthest: -1 }],
    ['furthest above 5', { ...progress, furthest: 6 }],
    ['furthest not a whole number', { ...progress, furthest: 2.5 }],
    ['furthest as text', { ...progress, furthest: '3' }],
  ])('drops progress with %s', (_, stored) => {
    expect(parseProgress(stored, board)).toBeNull();
  });

  it('drops progress whose decision is not on the board', () => {
    expect(parseProgress({ ...progress, decisions: { d5: 'more' } }, board)).toBeNull();
  });

  it('drops progress whose option is not one of its decision', () => {
    expect(parseProgress({ ...progress, decisions: { d1: '0p5' } }, board)).toBeNull();
    expect(parseProgress({ ...progress, decisions: { d3: 'no' } }, board)).toBeNull();
  });

  it('does not read inherited keys as decisions', () => {
    expect(parseProgress({ ...progress, decisions: { constructor: '0' } }, board)).toBeNull();
  });
});

describe('parsePrefs', () => {
  it('reads the language and Aa', () => {
    expect(parsePrefs({ lang: 'fr', largeText: true })).toEqual({ lang: 'fr', largeText: true });
  });

  it('keeps the default for each value it cannot read', () => {
    expect(parsePrefs({ lang: 'de', largeText: 'yes' })).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('fr')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ largeText: true })).toEqual({ lang: 'en', largeText: true });
    expect(DEFAULT_PREFS).toEqual({ lang: 'en', largeText: false });
  });
});

describe('reach', () => {
  it('moves the furthest step forward, never back', () => {
    expect(reach(EMPTY_PROGRESS, 1).furthest).toBe(1);
    expect(reach(progress, 2)).toBe(progress);
    expect(reach(progress, 4)).toEqual({ ...progress, furthest: 4 });
  });

  it('keeps the furthest step within the five steps', () => {
    expect(reach(progress, 9).furthest).toBe(5);
  });
});
