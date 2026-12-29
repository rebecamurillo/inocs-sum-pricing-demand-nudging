import { describe, expect, it } from 'vitest';
import type { Board } from './play-bundle';
import {
  DEFAULT_PREFS,
  EMPTY_PROGRESS,
  canSwitch,
  changeDecision,
  PREFS_KEY,
  parsePrefs,
  parseProgress,
  progressKey,
  reach,
  switchProgress,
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
    expect(progressKey('sample-9266f0eb36a5')).toBe('play.v1.sample-9266f0eb36a5');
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

describe('changeDecision (p3 retrospective F1)', () => {
  const played: PlayProgress = {
    decisions: { d1: '8', d2: '0p5', d3: 'yes' },
    predictions: { p1: 25, p2: 'd1', p3: 'some', poll: 8 },
    pick0800: 'BICYCLE:H1>stop|TRAM:stop>H2',
    furthest: 5,
  };

  it('change D2 after S-5: the pick and the answers after S-4 go, P-1 stays, back to S-5', () => {
    expect(changeDecision(played, 'd2', '1')).toEqual({
      decisions: { d1: '8', d2: '1', d3: 'yes' },
      predictions: { p1: 25 },
      pick0800: null,
      furthest: 3,
    });
    // The progress changed is not touched.
    expect(played.pick0800).toBe('BICYCLE:H1>stop|TRAM:stop>H2');
  });

  it('clears the pick of a day left half way, and keeps a furthest step below S-5', () => {
    const midDay = { ...played, predictions: { p1: 25 }, furthest: 3 };
    expect(changeDecision(midDay, 'd3', 'no')).toEqual({
      decisions: { d1: '8', d2: '0p5', d3: 'no' },
      predictions: { p1: 25 },
      pick0800: null,
      furthest: 3,
    });
    const onBoard: PlayProgress = { ...EMPTY_PROGRESS, decisions: { d2: '0' }, furthest: 2 };
    expect(changeDecision(onBoard, 'd3', 'yes')).toEqual({
      decisions: { d2: '0', d3: 'yes' },
      predictions: {},
      pick0800: null,
      furthest: 2,
    });
  });

  it('changes nothing when the option chosen is the one already chosen', () => {
    expect(changeDecision(played, 'd2', '0p5')).toBe(played);
  });
});

describe('scenario switch', () => {
  // A board whose cells are stored: the visitor's d1 8 · d3 yes is one of them.
  const stored: Board = {
    ...board,
    cells: [
      { dayId: 'd1-8_d3-yes', options: { d1: '8', d3: 'yes' } },
      { dayId: 'd1-0_d3-yes', options: { d1: '0', d3: 'yes' } },
    ],
  };

  it('scenario switch', () => {
    const current: PlayProgress = Object.freeze({ ...progress, furthest: 3 });
    const copy = JSON.parse(JSON.stringify(current)) as PlayProgress;

    // On S-6 (step 4) of bundle A: B gets A's decisions, predictions and pick, furthest 4.
    expect(switchProgress(current, 4)).toEqual({
      decisions: { d1: '8', d3: 'yes' },
      predictions: { p1: 25, p2: 'd1' },
      pick0800: 'pt_bike',
      furthest: 4,
    });
    // On S-5 (step 3) with A further ahead: the larger of the two is kept.
    expect(switchProgress({ ...current, furthest: 5 }, 3).furthest).toBe(5);
    expect(switchProgress(current, 9).furthest).toBe(5);
    // A's progress is not changed.
    expect(current).toEqual(copy);
  });

  it('scenario switch copies progress; missing cell hides switch', () => {
    expect(canSwitch(progress, stored, null)).toBe(true);
    // The target board has no cell for the visitor's decisions.
    expect(
      canSwitch(
        progress,
        { ...stored, cells: [stored.cells[1]].filter((c) => c !== undefined) },
        null,
      ),
    ).toBe(false);
    // A decision the target board does not offer.
    expect(canSwitch({ ...progress, decisions: { d1: '8', d3: 'no' } }, stored, null)).toBe(false);
    // Decisions not taken yet: no cell.
    expect(canSwitch(EMPTY_PROGRESS, stored, null)).toBe(false);
    // What the switch writes reads back on the target board, under the target's key.
    const written = switchProgress(progress, 4);
    expect(parseProgress(JSON.parse(JSON.stringify(written)), stored)).toEqual(written);
    expect(progressKey('sample-9266f0eb36a5-scenario-2')).toBe(
      'play.v1.sample-9266f0eb36a5-scenario-2',
    );
  });
});
