import { describe, expect, it } from 'vitest';
import type { ByMode, Figure, PlayDayRecord, PlayStepRecord } from './play-bundle';
import {
  P1_CLOSE_POINTS,
  endOfDay,
  p1Feedback,
  roundedSign,
  takeAway,
  tillAgainstFlat,
} from './play-end-of-day';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});
const modes = (ptBike: number | null, ptOnly: number | null, car: number | null): ByMode => ({
  ptBike: sim(ptBike),
  ptOnly: sim(ptOnly),
  car: sim(car),
});

function step(time: string, empty: number | null, full: number | null): PlayStepRecord {
  return {
    time,
    ridersOf100: sim(20),
    demandLevel: 100,
    stationsEmptyStart: sim(0),
    stationsFullStart: sim(0),
    stationsEmptyEnd: sim(empty),
    stationsFullEnd: sim(full),
    travellers: modes(1, 1, 1),
    tillChf: sim(10),
  };
}

function day(
  riders: number | null,
  net: ByMode,
  steps: readonly (PlayStepRecord | null)[],
): PlayDayRecord {
  return {
    kind: 'cell',
    flatDayId: 'flat',
    totals: {
      shareOf100: modes(riders, null, null),
      ridersOf100: sim(riders),
      tillChf: sim(999),
      travellers: modes(0, 0, 0),
      stepsPresent: ['0600', '0700'],
      netChangeVsFlat: net,
    },
    steps,
  };
}

const counters = {
  yours: { ptBike: 0, ptOnly: 0, car: 0, till: 2150 },
  flat: { ptBike: 0, ptOnly: 0, car: 0, till: 1850 },
};

describe('play-end-of-day', () => {
  it('a positive difference: new riders, where they came from, the till and the stations', () => {
    const yours = day(27, modes(9, -5, -4), [step('0600', 1, 2), null, step('0800', 4, 6)]);
    const flat = day(18, modes(0, 0, 0), [step('0600', 2, 2), step('0700', 10, 11), null]);
    expect(endOfDay(yours, flat, counters)).toEqual({
      riders: { yours: 27, flat: 18 },
      // The travellers behind the riders of 100, as the counters given here end (all 0).
      headcount: { yours: 0, flat: 0, total: 0 },
      newRiders: {
        kind: 'more',
        n: 9,
        left: { car: 4, ptOnly: 5 },
        more: { car: null, ptOnly: null },
      },
      till: { yours: 2150, flat: 1850 },
      stations: { yours: { lo: 3, hi: 10 }, flat: { lo: 4, hi: 21 } },
    });
    expect(takeAway(27, 18)).toBe('more');
  });

  it('a negative difference: no more riders, and the second take-away', () => {
    const yours = day(15, modes(-3, 2, 1), [step('0600', 1, 1)]);
    const flat = day(18, modes(0, 0, 0), [step('0600', 1, 1)]);
    expect(endOfDay(yours, flat, counters).newRiders).toEqual({ kind: 'fewer' });
    // Fix list item 4: fewer riders is said as fewer, not as "not more".
    expect(takeAway(15, 18)).toBe('fewer');
  });

  it('a mode whose net change is positive took more travellers than at the flat price', () => {
    const yours = day(25, modes(6, -8, 2), [step('0600', 0, 0)]);
    const flat = day(18, modes(0, 0, 0), [step('0600', 0, 0)]);
    expect(endOfDay(yours, flat, counters).newRiders).toEqual({
      kind: 'more',
      n: 6,
      left: { car: null, ptOnly: 8 },
      more: { car: 2, ptOnly: null },
    });
  });

  it('zero difference', () => {
    expect(roundedSign(0.4, 0)).toBe(0);
    expect(roundedSign(-0.004, 2)).toBe(0);
    expect(roundedSign(0.006, 2)).toBe(1);
    expect(roundedSign(-0.6, 0)).toBe(-1);
    const yours = day(31, modes(0.4, -0.4, 0), [step('0600', 0, 0)]);
    const flat = day(31, modes(0, 0, 0), [step('0600', 0, 0)]);
    expect(endOfDay(yours, flat, counters).newRiders).toEqual({ kind: 'same' });
    // Fix list item 4: as many riders is said as the same.
    expect(takeAway(31, 31)).toBe('same');
    expect(takeAway(31.4, 31)).toBe('same');
  });

  it('ranges the stations over the stored steps only, and drops a day with none', () => {
    const yours = day(20, modes(1, -1, 0), [null, step('0700', null, 3), step('0800', 2, 2)]);
    const flat = day(18, modes(0, 0, 0), [null, null]);
    const result = endOfDay(yours, flat, counters);
    expect(result.stations).toEqual({ yours: { lo: 4, hi: 4 }, flat: null });
    // A gap in the net change gives no riders sentence.
    const gap = day(20, modes(null, 0, 0), []);
    expect(endOfDay(gap, flat, counters).newRiders).toBeNull();
  });

  // Fix list item 3 replaced the P-1 tone (close when no further from the day than from the flat
  // day) by the answer's direction against the day's result and a fixed distance for "close".
  it('says P-1 more, the same or fewer than the result, and none without an answer or a value', () => {
    expect(p1Feedback(25, 27)).toEqual({ direction: 'fewer', distance: 2, close: true });
    expect(p1Feedback(20, 27)).toEqual({ direction: 'fewer', distance: 7, close: false });
    expect(p1Feedback(27, 27)).toEqual({ direction: 'same', distance: 0, close: false });
    expect(p1Feedback(30, 27)).toEqual({ direction: 'more', distance: 3, close: true });
    expect(p1Feedback(undefined, 27)).toBeNull();
    expect(p1Feedback('many', 27)).toBeNull();
    expect(p1Feedback(25, null)).toBeNull();
    expect(takeAway(null, 18)).toBeNull();
  });

  it('calls P-1 close only within 5 of 100 of the result, however near the flat day is', () => {
    expect(P1_CLOSE_POINTS).toBe(5);
    // The review's case: 80 predicted, 31 found, the flat day at 31 too.
    expect(p1Feedback(80, 31)).toEqual({ direction: 'more', distance: 49, close: false });
    expect(p1Feedback(36, 31)?.close).toBe(true);
    expect(p1Feedback(37, 31)?.close).toBe(false);
    expect(p1Feedback(26, 31)?.close).toBe(true);
    expect(p1Feedback(25, 31)?.close).toBe(false);
  });

  it("compares the till with the flat day's in whole francs", () => {
    expect(tillAgainstFlat(1074, 4326)).toBe('fewer');
    expect(tillAgainstFlat(2150.4, 2150)).toBe('same');
    expect(tillAgainstFlat(2151, 2150)).toBe('more');
  });
});
