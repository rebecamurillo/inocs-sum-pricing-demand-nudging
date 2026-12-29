import { describe, expect, it } from 'vitest';
import type { Board, PlayDays } from './play-bundle';
import {
  clockTime,
  failedFiles,
  flatDaySimulation,
  stepSeries,
  ticketDecisions,
  type PlayLoadState,
} from './play-states';

describe('clockTime', () => {
  it.each([
    ['0800', '08:00'],
    ['0630', '06:30'],
    ['1800', '18:00'],
  ])('writes %j as %j', (step, written) => {
    expect(clockTime(step)).toBe(written);
  });

  it('keeps a time that is not four digits as it is', () => {
    expect(clockTime('8h')).toBe('8h');
  });
});

describe('stepSeries', () => {
  it('reads one value per step of the manifest, in its order', () => {
    expect(stepSeries(['0600', '0700', '0800'], { '0800': 3, '0600': 1, '0700': 2 })).toEqual([
      1, 2, 3,
    ]);
  });

  it('keeps a gap (null) for a missing step, never 0', () => {
    const series = stepSeries(['0600', '0700', '0800'], { '0600': 1, '0800': 0 });
    expect(series).toEqual([1, null, 0]);
    expect(series[1]).not.toBe(0);
  });

  it('keeps a gap for a step whose value is stored as null', () => {
    expect(stepSeries(['0600'], { '0600': null })).toEqual([null]);
  });
});

describe('failedFiles', () => {
  it('names the files of a failed load and none otherwise', () => {
    const failed: PlayLoadState<number> = { kind: 'failed', files: ['city.json'] };
    const ready: PlayLoadState<number> = { kind: 'ready', value: 1 };
    const loading: PlayLoadState<number> = { kind: 'loading' };
    expect(failedFiles(failed)).toEqual(['city.json']);
    expect(failedFiles(ready)).toEqual([]);
    expect(failedFiles(loading)).toEqual([]);
  });
});

describe('ticketDecisions', () => {
  const board: Board = {
    decisions: [
      { id: 'd2', labelKey: 'board.d2', options: [{ id: '0p5', value: 0.5 }] },
      { id: 'd1', labelKey: 'board.d1', options: [{ id: '8', value: 8 }] },
    ],
    cells: [],
  };

  it('lists the decisions in board order with the option taken, or none', () => {
    expect(ticketDecisions(board, { d1: '8' })).toEqual([
      { id: 'd2', option: null },
      { id: 'd1', option: '8' },
    ]);
  });
});

describe('flatDaySimulation', () => {
  const figure = { value: 18, producer: 'simulation', rule: 'balanced-score v1' } as const;
  const days: PlayDays = {
    days: {
      ref: { kind: 'extra', flatDayId: 'flat', steps: [] },
      flat: { kind: 'flat', flatDayId: null, steps: [null, { time: '0700', ridersOf100: figure }] },
      lone: { kind: 'cell', flatDayId: 'gone', steps: [] },
    },
  };

  it("reads the first stored step of the reference day's flat day", () => {
    expect(flatDaySimulation(days, 'ref')).toEqual(figure);
  });

  it('is null when the reference day or its flat day is not stored', () => {
    expect(flatDaySimulation(days, 'nothing')).toBeNull();
    expect(flatDaySimulation(days, 'lone')).toBeNull();
    expect(flatDaySimulation(days, 'flat')).toBeNull();
  });
});
