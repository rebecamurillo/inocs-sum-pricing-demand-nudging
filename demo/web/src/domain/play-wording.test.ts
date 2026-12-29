import { describe, expect, it } from 'vitest';
import type { Board, Figure, PlayCity, PlayDayRecord } from './play-bundle';
import { dayPeriod } from './play-clock';
import { daysWithBoth, nobodyDrives, type CompareDay, type Extremes } from './play-compare';
import { dayCounters, playedIndices } from './play-counters';
import { POLL_CHF, pollChoices } from './play-debrief';
import { endOfDay } from './play-end-of-day';
import { stationPlace } from './play-marks';
import { pricesFollowSavings } from './play-menu';
import { countForm, pillLabel, type PillText } from './play-text';

// The second pass on Play's wording (fix list items 13, 15, 16 and the first pass's leftovers):
// every helper that chooses a sentence from stored values.

const figure = (value: number | null, rule: string | null = null): Figure => ({
  value,
  producer: 'simulation',
  rule,
});

const PILL: PillText = {
  model: "Pricing model's result",
  simulation: 'SIMULATION · rule {rule}, provisional',
  simulationRounded: 'SIMULATION · shares rounded to add up to 100',
  simulationNoRule: 'SIMULATION',
  demonstrator: 'Computed by the demonstrator',
  flatPrice: 'Flat price set in the Lab: CHF {f} per ride',
  labInput: 'Set in the Lab',
  realCity: 'Real cities · source: {source}, read {date}',
  realCityNoSource: 'Real cities',
  sample: 'Sample data · {label}',
  decimal: '.',
};

describe('countForm', () => {
  const forms = { one: '{k} bike trip', other: '{k} bike trips' };

  it('takes the singular for one, the plural otherwise', () => {
    expect(countForm(1, forms)).toBe('{k} bike trip');
    expect(countForm(2, forms)).toBe('{k} bike trips');
    expect(countForm(0, forms)).toBe('{k} bike trips');
    expect(countForm(null, forms)).toBe('{k} bike trips');
  });

  it('takes the singular for zero too in a language that counts it so (French)', () => {
    expect(countForm(0, forms, true)).toBe('{k} bike trip');
    expect(countForm(1, forms, true)).toBe('{k} bike trip');
    expect(countForm(2, forms, true)).toBe('{k} bike trips');
  });
});

describe('pillLabel, the rounding rule', () => {
  it('says the rounding in plain words, never the rule id', () => {
    const label = pillLabel(figure(31, 'largest-remainder'), 'computed', PILL);
    expect(label).toBe('SIMULATION · shares rounded to add up to 100');
    expect(label).not.toContain('largest-remainder');
  });

  it('keeps the simulation rule of every other figure', () => {
    expect(pillLabel(figure(3128, 'balanced-score v1'), 'computed', PILL)).toBe(
      'SIMULATION · rule balanced-score, provisional',
    );
  });
});

describe('dayPeriod', () => {
  it('runs from the first step to the end of the last one, as the clock of S-5 does', () => {
    expect(dayPeriod({ steps: ['0600', '0700', '0800'], stepMinutes: 60 })).toEqual({
      first: '06:00',
      last: '09:00',
    });
    expect(dayPeriod({ steps: ['0600', '0630'], stepMinutes: 30 })).toEqual({
      first: '06:00',
      last: '07:00',
    });
  });
});

describe('stationPlace', () => {
  const city: PlayCity = {
    hubs: [
      { id: 'H1', name: 'Cornavin', lat: 46.21, lon: 6.142 },
      { id: 'H2', name: 'Plainpalais', lat: 46.198, lon: 6.14 },
    ],
    stations: [
      { id: 'bss_1', lat: 46.2101, lon: 6.1421, capacity: figure(20) },
      { id: 'bss_2', lat: 46.2099, lon: 6.1418, capacity: figure(20) },
      { id: 'bss_3', lat: 46.1981, lon: 6.1402, capacity: figure(20) },
    ],
    lines: [],
  };

  it('names a station by the hub nearest to it, numbered among that hub`s stations', () => {
    expect(stationPlace(city, 'bss_1')).toEqual({ hub: 'Cornavin', n: 1, of: 2 });
    expect(stationPlace(city, 'bss_2')).toEqual({ hub: 'Cornavin', n: 2, of: 2 });
    expect(stationPlace(city, 'bss_3')).toEqual({ hub: 'Plainpalais', n: 1, of: 1 });
  });

  it('has no place for an unknown station or a city without hubs', () => {
    expect(stationPlace(city, 'nope')).toBeNull();
    expect(stationPlace({ ...city, hubs: [] }, 'bss_1')).toBeNull();
  });
});

function compareDay(riders: number, till: number, car = 0): CompareDay {
  return {
    flatDayId: null,
    moreBikes: null,
    totals: {
      ridersOf100: figure(riders),
      shareOf100: { ptBike: figure(riders), ptOnly: figure(100 - riders - car), car: figure(car) },
      tillChf: figure(till),
      meanBikePriceChf: figure(1),
    },
  } as unknown as CompareDay;
}

function ends(
  ridersTied: readonly [string, CompareDay][],
  profitTied: readonly [string, CompareDay][],
): Extremes {
  const dot = ([dayId, day]: readonly [string, CompareDay]) => ({
    kind: 'option' as const,
    decisionId: 'd1',
    optionId: dayId,
    dayId,
    day,
  });
  const riders = ridersTied.map(dot);
  const profit = profitTied.map(dot);
  const first = riders[0];
  const best = profit[0];
  if (first === undefined || best === undefined) throw new Error('no day');
  return { riders: first, profit: best, ridersTied: riders, profitTied: profit };
}

describe('daysWithBoth', () => {
  const a = compareDay(31, 4326);
  const b = compareDay(31, 174);
  const c = compareDay(27, 2156);

  it('is empty when the most riders and the most profit are on different days', () => {
    expect(daysWithBoth(ends([['b', b]], [['c', c]]))).toEqual([]);
    expect(daysWithBoth(null)).toEqual([]);
  });

  it('names each day that has both, ties included', () => {
    const found = daysWithBoth(
      ends(
        [
          ['a', a],
          ['b', b],
        ],
        [['a', a]],
      ),
    );
    expect(found.map((day) => day.dayId)).toEqual(['a']);
  });
});

describe('nobodyDrives', () => {
  it('is true only when both days are stored and neither has a traveller of 100 in a car', () => {
    expect(nobodyDrives(compareDay(15, 100), compareDay(31, 100))).toBe(true);
    expect(nobodyDrives(compareDay(15, 100, 4), compareDay(31, 100))).toBe(false);
    expect(nobodyDrives(null, compareDay(31, 100))).toBe(false);
  });
});

describe('pollChoices', () => {
  const board = (values: readonly number[]): Board => ({
    decisions: [
      {
        id: 'd1',
        labelKey: 'board.d1',
        options: values.map((value) => ({ id: String(value), value })),
      },
    ],
    cells: [],
  });

  it("offers the board's own worths of a rider", () => {
    expect(pollChoices(board([0, 0.5, 8]))).toEqual([0, 0.5, 8]);
  });

  it('falls back on its fixed choices on a board without that decision', () => {
    expect(pollChoices({ decisions: [], cells: [] })).toEqual(POLL_CHF);
  });
});

describe('pricesFollowSavings', () => {
  const offer = (price: number | null, tipping: number | null) => ({
    bikePrice: figure(price),
    tippingPrice: figure(tipping),
  });

  it('holds when a trip worth more to its traveller is priced higher', () => {
    expect(pricesFollowSavings([offer(0.6, 0.7), offer(1.2, 1.4)])).toBe(true);
  });

  it('does not hold on equal prices, on a reversed order, or without two reckoned trips', () => {
    expect(pricesFollowSavings([offer(0.65, 0.7), offer(0.65, 1.4)])).toBe(false);
    expect(pricesFollowSavings([offer(1.2, 0.7), offer(0.6, 1.4)])).toBe(false);
    expect(pricesFollowSavings([offer(0.65, -0.55)])).toBe(false);
    expect(pricesFollowSavings([offer(0.65, null), offer(0.75, null)])).toBe(false);
  });
});

describe('endOfDay, the travellers behind the riders of 100', () => {
  const step = (time: string, ptBike: number, ptOnly: number, car: number) => ({
    time,
    demandLevel: 100,
    travellers: { ptBike: figure(ptBike), ptOnly: figure(ptOnly), car: figure(car) },
    tillChf: figure(10),
    ridersOf100: figure(30),
    stationsEmptyEnd: figure(1),
    stationsFullEnd: figure(0),
  });
  const day = (steps: ReturnType<typeof step>[], of100: number, net: number): PlayDayRecord =>
    ({
      flatDayId: 'flat',
      steps,
      totals: {
        ridersOf100: figure(of100, 'largest-remainder'),
        stepsPresent: steps.map((item) => item.time),
        netChangeVsFlat: { ptBike: figure(net), ptOnly: figure(-net), car: figure(0) },
      },
    }) as unknown as PlayDayRecord;

  it('states the headcounts the counters end on, the visitor`s day beside the flat day', () => {
    const yours = day([step('0600', 1500, 3500, 0), step('0700', 1628, 3482, 0)], 31, 38);
    const flat = day([step('0600', 1490, 3510, 0), step('0700', 1600, 3510, 0)], 31, 0);
    const counters = dayCounters(yours, flat, yours.totals.stepsPresent, playedIndices(1));
    const end = endOfDay(yours, flat, counters);
    expect(end.riders).toEqual({ yours: 31, flat: 31 });
    expect(end.headcount).toEqual({ yours: 3128, flat: 3090, total: 10110 });
  });
});
