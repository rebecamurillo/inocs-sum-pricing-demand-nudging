import { describe, expect, it } from 'vitest';
import type { ByMode, Figure, PlayStepFigures } from './play-bundle';
import {
  barScale,
  highestStep,
  rangeOf,
  sharedTop,
  stackedSegments,
  stationSeries,
} from './play-charts';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});

function step(time: string, empty: number | null, full: number | null): PlayStepFigures {
  return {
    time,
    ridersOf100: sim(20),
    demandLevel: 100,
    stationsEmptyStart: sim(0),
    stationsFullStart: sim(0),
    stationsEmptyEnd: sim(empty),
    stationsFullEnd: sim(full),
  };
}

const STEPS = ['0600', '0700', '0800', '0900'];

describe('stationSeries', () => {
  it('stations never summed: one value per step, that step’s empty + full, no running sum', () => {
    const day = {
      steps: [step('0600', 2, 1), step('0700', 1, 1), step('0800', 4, 3), step('0900', 0, 1)],
    };
    const series = stationSeries(day, STEPS);

    expect(series).toEqual([3, 2, 7, 1]);
    expect(series).toHaveLength(STEPS.length);
    // A running sum would be 3, 5, 12, 13: no element after the first is one.
    const running = series.reduce<number[]>(
      (sums, value, at) => [...sums, (sums[at - 1] ?? 0) + (value ?? 0)],
      [],
    );
    expect(series.slice(1)).not.toEqual(running.slice(1));
    // The written "most" is a step's own value.
    const most = highestStep(series, STEPS);
    expect(most).toEqual({ value: 7, time: '0800' });
    expect(series).toContain(most?.value);
  });

  it('keeps a missing step and a step with a null count as gaps, never 0', () => {
    const day = { steps: [step('0600', 2, 1), null, step('0800', null, 3), step('0900', 1, 1)] };

    expect(stationSeries(day, STEPS)).toEqual([3, null, null, 2]);
  });

  it('reads a day shorter than the manifest as gaps at the end', () => {
    expect(stationSeries({ steps: [step('0600', 1, 0)] }, STEPS)).toEqual([1, null, null, null]);
  });
});

describe('sharedTop, highestStep and rangeOf', () => {
  it('give one scale over every row: the highest step value of all', () => {
    expect(sharedTop([[3, 2, null], [9, 1, 4], []])).toBe(9);
    expect(sharedTop([[null], []])).toBeNull();
  });

  it('name the first step on ties, and none for a series of gaps', () => {
    expect(highestStep([5, 7, 7, 2], STEPS)).toEqual({ value: 7, time: '0700' });
    expect(highestStep([null, null, null, null], STEPS)).toBeNull();
  });

  it('give the lowest and highest step value, gaps left out', () => {
    expect(rangeOf([4, null, 2, 9])).toEqual({ lo: 2, hi: 9 });
    expect(rangeOf([null])).toBeNull();
  });
});

describe('stackedSegments', () => {
  const share = (ptBike: number | null, ptOnly: number | null, car: number | null): ByMode => ({
    ptBike: sim(ptBike),
    ptOnly: sim(ptOnly),
    car: sim(car),
  });

  it('stacks bike + PT, PT alone and car from 0, in that order', () => {
    expect(stackedSegments(share(31, 60, 9))).toEqual([
      { mode: 'ptBike', value: 31, start: 0 },
      { mode: 'ptOnly', value: 60, start: 31 },
      { mode: 'car', value: 9, start: 91 },
    ]);
  });

  it('keeps a segment of 0 with no width', () => {
    const segments = stackedSegments(share(31, 69, 0));
    expect(segments?.[2]).toEqual({ mode: 'car', value: 0, start: 100 });
  });

  it('draws no bar when a share is not stored', () => {
    expect(stackedSegments(share(31, null, 0))).toBeNull();
  });
});

describe('barScale', () => {
  it('starts every bar from zero', () => {
    const scale = barScale([2, 1.5, null, 0.6]);

    expect(scale.lo).toBe(0);
    expect(scale.hi).toBe(2);
    expect(scale.at(0)).toBe(0);
    expect(scale.at(2)).toBe(1);
    expect(scale.at(1)).toBe(0.5);
  });

  it('draws a negative value left of zero on the same scale', () => {
    const scale = barScale([300, -100]);

    expect(scale.lo).toBe(-100);
    expect(scale.hi).toBe(300);
    expect(scale.at(0)).toBe(0.25);
    expect(scale.at(-100)).toBe(0);
    expect(scale.at(300)).toBe(1);
  });

  it('gives a flat scale when no value is stored or all are 0', () => {
    expect(barScale([null]).at(0)).toBe(0);
    expect(barScale([0, 0]).at(0)).toBe(0);
  });
});
