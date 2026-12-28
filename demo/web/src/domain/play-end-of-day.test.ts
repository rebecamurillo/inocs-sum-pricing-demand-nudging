import { describe, expect, it } from 'vitest';
import type { ByMode, Figure, PlayDayRecord, PlayStepRecord } from './play-bundle';
import { endOfDay, p1AnswerTone, roundedSign, takeAway } from './play-end-of-day';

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
    expect(takeAway(15, 18)).toBe('not-more');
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
    expect(takeAway(31, 31)).toBe('not-more');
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

  it('gives the P-1 tone both ways, and none without an answer or a value', () => {
    expect(p1AnswerTone(25, 27, 18)).toBe('close');
    expect(p1AnswerTone(20, 27, 18)).toBe('else');
    expect(p1AnswerTone(undefined, 27, 18)).toBeNull();
    expect(p1AnswerTone('many', 27, 18)).toBeNull();
    expect(p1AnswerTone(25, null, 18)).toBeNull();
    expect(takeAway(null, 18)).toBeNull();
  });
});
