import { describe, expect, it } from 'vitest';
import type { Figure, PlayDayRecord, PlayStepRecord } from './play-bundle';
import { dayCounters, drawerSeries, nowLine, playedIndices } from './play-counters';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});

function step(
  time: string,
  [ptBike, ptOnly, car]: readonly [number, number, number],
  till: number,
  [empty, full]: readonly [number, number] = [0, 0],
  riders = 20,
): PlayStepRecord {
  return {
    time,
    ridersOf100: sim(riders),
    demandLevel: 100,
    stationsEmptyStart: sim(0),
    stationsFullStart: sim(0),
    stationsEmptyEnd: sim(empty),
    stationsFullEnd: sim(full),
    travellers: { ptBike: sim(ptBike), ptOnly: sim(ptOnly), car: sim(car) },
    tillChf: sim(till),
  };
}

const TIMES = ['0600', '0700', '0800', '0900'];

/** The export's sums over a day's `steps_present` (play_export.day_totals). */
function day(
  steps: readonly (PlayStepRecord | null)[],
  flat: readonly (PlayStepRecord | null)[] | null,
): PlayDayRecord {
  const present = steps
    .map((item, at) => (item !== null && (flat === null || flat[at] != null) ? item : null))
    .filter((item): item is PlayStepRecord => item !== null);
  const net = (mode: 'ptBike' | 'ptOnly' | 'car') =>
    flat === null
      ? 0
      : present.reduce((total, item) => {
          const other = flat[TIMES.indexOf(item.time)];
          return total + (item.travellers[mode].value ?? 0) - (other?.travellers[mode].value ?? 0);
        }, 0);
  return {
    kind: flat === null ? 'flat' : 'cell',
    flatDayId: flat === null ? null : 'flat',
    totals: {
      shareOf100: { ptBike: sim(1), ptOnly: sim(1), car: sim(1) },
      ridersOf100: sim(1),
      // Totals over the day's own present steps: never what the counters read.
      tillChf: sim(999_999),
      travellers: { ptBike: sim(999_999), ptOnly: sim(999_999), car: sim(999_999) },
      stepsPresent: present.map((item) => item.time),
      netChangeVsFlat: {
        ptBike: sim(net('ptBike')),
        ptOnly: sim(net('ptOnly')),
        car: sim(net('car')),
      },
    },
    steps,
  };
}

const flatSteps = [
  step('0600', [10, 50, 40], 100, [1, 0], 10),
  step('0700', [20, 40, 40], 150, [2, 1], 20),
  step('0800', [30, 40, 30], 200, [3, 2], 30),
  step('0900', [10, 60, 30], 50, [1, 1], 10),
];
const yoursSteps = [
  step('0600', [20, 45, 35], 120, [0, 0], 20),
  step('0700', [30, 40, 30], 110, [1, 0], 30),
  step('0800', [45, 35, 20], 90, [1, 1], 45),
  step('0900', [15, 55, 30], 60, [0, 1], 15),
];

describe('dayCounters', () => {
  const flat = day(flatSteps, null);
  const yours = day(yoursSteps, flatSteps);

  it('is 0 before any step is played', () => {
    expect(dayCounters(yours, flat, yours.totals.stepsPresent, [])).toEqual({
      yours: { ptBike: 0, ptOnly: 0, car: 0, till: 0 },
      flat: { ptBike: 0, ptOnly: 0, car: 0, till: 0 },
    });
  });

  it('adds each step played, yours and the flat day side by side (AC4)', () => {
    expect(dayCounters(yours, flat, yours.totals.stepsPresent, [0])).toEqual({
      yours: { ptBike: 20, ptOnly: 45, car: 35, till: 120 },
      flat: { ptBike: 10, ptOnly: 50, car: 40, till: 100 },
    });
    expect(dayCounters(yours, flat, yours.totals.stepsPresent, playedIndices(1))).toEqual({
      yours: { ptBike: 50, ptOnly: 85, car: 65, till: 230 },
      flat: { ptBike: 30, ptOnly: 90, car: 80, till: 250 },
    });
  });

  it('null step: a null step in the visitor’s day and one in the flat day are added by neither (AC9)', () => {
    const flatGapped = [flatSteps[0] ?? null, flatSteps[1] ?? null, null, flatSteps[3] ?? null];
    const yoursGapped = [yoursSteps[0] ?? null, null, yoursSteps[2] ?? null, yoursSteps[3] ?? null];
    const flatDay = day(flatGapped, null);
    const yoursDay = day(yoursGapped, flatGapped);
    expect(yoursDay.totals.stepsPresent).toEqual(['0600', '0900']);

    expect(dayCounters(yoursDay, flatDay, yoursDay.totals.stepsPresent, playedIndices(3))).toEqual({
      yours: { ptBike: 35, ptOnly: 100, car: 65, till: 180 },
      flat: { ptBike: 20, ptOnly: 110, car: 70, till: 150 },
    });
    expect(nowLine(yoursDay, flatDay, TIMES, 1)).toEqual({
      time: '0700',
      demandLevel: null,
      yours: null,
      flat: 3,
    });
    expect(nowLine(yoursDay, flatDay, TIMES, 2)).toEqual({
      time: '0800',
      demandLevel: 100,
      yours: 2,
      flat: null,
    });
    expect(drawerSeries(yoursDay, TIMES, 3)).toEqual({
      ridersOf100: [20, null, 45, 15],
      emptyOrFull: [0, null, 2, 1],
    });
    expect(drawerSeries(flatDay, TIMES, 3).emptyOrFull).toEqual([1, 3, null, 2]);
  });

  it('null step in one day only: each counter equals its day’s steps[] over steps_present (AC12)', () => {
    const flatGapped = [flatSteps[0] ?? null, null, flatSteps[2] ?? null, flatSteps[3] ?? null];
    const flatDay = day(flatGapped, null);
    const yoursDay = day(yoursSteps, flatGapped);
    const present = yoursDay.totals.stepsPresent;
    expect(present).toEqual(['0600', '0800', '0900']);

    const end = dayCounters(yoursDay, flatDay, present, playedIndices(3));
    const sumOver = (
      steps: readonly (PlayStepRecord | null)[],
      mode: 'ptBike' | 'ptOnly' | 'car',
    ) =>
      steps
        .filter((item) => item !== null && present.includes(item.time))
        .reduce((total, item) => total + (item?.travellers[mode].value ?? 0), 0);
    for (const mode of ['ptBike', 'ptOnly', 'car'] as const) {
      expect(end.yours[mode]).toBe(sumOver(yoursSteps, mode));
      expect(end.flat[mode]).toBe(sumOver(flatGapped, mode));
      expect(end.yours[mode] - end.flat[mode]).toBe(yoursDay.totals.netChangeVsFlat[mode].value);
    }
    // The step the flat day lacks is added by neither counter, though the visitor's day has it.
    expect(end.yours.ptBike).toBe(20 + 45 + 15);
  });

  it('keeps AC12 on a file whose steps_present names a step one day lacks', () => {
    const flatGapped = [flatSteps[0] ?? null, null, flatSteps[2] ?? null, flatSteps[3] ?? null];
    const counters = dayCounters(day(yoursSteps, flatGapped), day(flatGapped, null), TIMES, [0, 1]);
    expect(counters.yours.ptBike).toBe(20);
    expect(counters.flat.ptBike).toBe(10);
  });

  it('till counter over steps_present: the till adds the visitor’s steps[].till_chf (AC13)', () => {
    const flatGapped = [null, flatSteps[1] ?? null, flatSteps[2] ?? null, flatSteps[3] ?? null];
    const yoursDay = day(yoursSteps, flatGapped);
    const end = dayCounters(
      yoursDay,
      day(flatGapped, null),
      yoursDay.totals.stepsPresent,
      playedIndices(3),
    );
    expect(end.yours.till).toBe(110 + 90 + 60);
    expect(end.flat.till).toBe(150 + 200 + 50);
    expect(end.yours.till).not.toBe(yoursDay.totals.tillChf.value);
  });

  it('adds no gap of a figure inside a stored step', () => {
    const gappedFigure: PlayStepRecord = {
      ...step('0600', [5, 5, 5], 5),
      travellers: { ptBike: sim(null), ptOnly: sim(5), car: sim(5) },
      tillChf: sim(null),
    };
    const flatDay = day([step('0600', [1, 1, 1], 1)], null);
    const yoursDay = day([gappedFigure], [step('0600', [1, 1, 1], 1)]);
    expect(dayCounters(yoursDay, flatDay, ['0600'], [0]).yours).toEqual({
      ptBike: 0,
      ptOnly: 5,
      car: 5,
      till: 0,
    });
  });
});

describe('nowLine', () => {
  const flat = day(flatSteps, null);
  const yours = day(yoursSteps, flatSteps);

  it('states the step on screen’s end values, never summed (PI-4)', () => {
    expect(nowLine(yours, flat, TIMES, 2)).toEqual({
      time: '0800',
      demandLevel: 100,
      yours: 2,
      flat: 5,
    });
    // Stations are never summed: step 1 then step 2 is 2 then 5 on the flat day, not 3 then 8.
    expect(nowLine(yours, flat, TIMES, 1).flat).toBe(3);
  });

  it('is empty before the start and beyond the day', () => {
    expect(nowLine(yours, flat, TIMES, null)).toEqual({
      time: null,
      demandLevel: null,
      yours: null,
      flat: null,
    });
    expect(nowLine(yours, flat, TIMES, 9).time).toBeNull();
  });

  it('has no value for a step whose station counts have a gap', () => {
    const gapped: PlayStepRecord = { ...step('0600', [1, 1, 1], 1), stationsFullEnd: sim(null) };
    const one = day([gapped], [gapped]);
    expect(nowLine(one, one, ['0600'], 0).yours).toBeNull();
  });
});

describe('drawerSeries', () => {
  it('builds the two lines to the step played, a gap beyond it, never a 0 (PI-5)', () => {
    const yours = day(yoursSteps, flatSteps);
    expect(drawerSeries(yours, TIMES, 1)).toEqual({
      ridersOf100: [20, 30, null, null],
      emptyOrFull: [0, 1, null, null],
    });
    expect(drawerSeries(yours, TIMES, null)).toEqual({
      ridersOf100: [null, null, null, null],
      emptyOrFull: [null, null, null, null],
    });
  });

  it('lists the steps played up to an index', () => {
    expect(playedIndices(null)).toEqual([]);
    expect(playedIndices(2)).toEqual([0, 1, 2]);
  });
});
