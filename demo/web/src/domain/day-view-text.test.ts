import { describe, expect, it } from 'vitest';
import type {
  Day,
  DayFigures,
  DayNumber,
  DayOption,
  DaySlot,
  DaySlotState,
  DaySlotSummary,
  OptionalNumber,
} from './day';
import {
  DAY_NOTE,
  DAY_VIEW_TITLE,
  NEVER_ON_THIS_SCREEN,
  NOT_COMPUTED_YET,
  WHAT_IS_PRICED,
  dayBreadcrumb,
  dayScope,
  dayTiles,
  dayTitle,
  insightSecondLine,
  insightSentence,
  legsInWords,
  signedChange,
} from './day-view-text';
import { pricingBreadcrumb } from './pricing-goals-text';

// ---- a day as `GET …/day` answers it (the domain's tests build their own; the fakes live in application) ----

const opt = (value: number | null, unit: string): OptionalNumber => ({
  value,
  unit,
  source: 'derived',
  group: 'headline',
});
const num = (value: number | null, unit: string, runs = 12): DayNumber => ({
  ...opt(value, unit),
  runs,
});

function sampleDayOption(price: number, overrides: Partial<DayOption> = {}): DayOption {
  return {
    arcId: 'arc-1',
    originHub: 'H12',
    destinationHub: 'H31',
    originName: 'Cornavin',
    destinationName: 'Carouge',
    bikePrice: opt(price, 'chf_per_bike_leg'),
    legs: [
      { mode: 'WALK', line: null, distance: opt(120, 'm') },
      { mode: 'TRAM', line: '12', distance: opt(4400, 'm') },
      { mode: 'BICYCLE', line: null, distance: opt(2400, 'm') },
    ],
    bikeLegDistance: opt(2400, 'm'),
    tripDistance: opt(6800, 'm'),
    duration: opt(1440, 's'),
    bikeLegs: opt(1, 'bike_legs'),
    optionsAtPrice: opt(1, 'options'),
    ...overrides,
  };
}

const lowOption = (price: number) =>
  sampleDayOption(price, {
    originHub: 'H4',
    destinationHub: 'H9',
    originName: 'Bel-Air',
    destinationName: 'Plainpalais',
    legs: [
      { mode: 'BUS', line: '3', distance: opt(2600, 'm') },
      { mode: 'BICYCLE', line: null, distance: opt(800, 'm') },
    ],
    bikeLegDistance: opt(800, 'm'),
    tripDistance: opt(3400, 'm'),
    optionsAtPrice: opt(160, 'options'),
  });

function sampleSlotSummary(mean: number | null, low = 0.6, high = 2): DaySlotSummary {
  return {
    numbers: {
      mean_bike_price: opt(mean, 'chf_per_bike_leg'),
      mean_bike_leg_distance: opt(mean === null ? null : 1600, 'm'),
      mean_trip_distance: opt(mean === null ? null : 5300, 'm'),
    },
    lowestOption: mean === null ? null : lowOption(low),
    highestOption: mean === null ? null : sampleDayOption(high),
  };
}

const MEANS: Readonly<Record<string, number>> = {
  '0600': 0.88,
  '0700': 1.12,
  '0800': 1.21,
  '1000': 0.97,
  '1100': 0.92,
  '1200': 0.95,
  '1300': 0.99,
  '1400': 0.94,
  '1500': 0.9,
  '1600': 1.03,
  '1700': 1.16,
  '1800': 0.86,
};

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;

function sampleDay(
  grid: { from: string; to: string; every: number; date?: string },
  stateAt: (time: string) => DaySlotState = () => 'summarised',
  overrides: Partial<Day> = {},
): Day {
  const start = Number(grid.from.slice(0, 2)) * 60 + Number(grid.from.slice(2));
  const end = Number(grid.to.slice(0, 2)) * 60 + Number(grid.to.slice(2));
  const times: string[] = [];
  for (let at = start; at <= end; at += grid.every) times.push(hhmm(at));
  const slots = times.map((slot, index): DaySlot => {
    const state = stateAt(slot);
    return {
      slot,
      level: 100,
      isLast: index === times.length - 1,
      state,
      failure: null,
      summary: state === 'summarised' ? sampleSlotSummary(MEANS[slot] ?? 1) : null,
    };
  });
  const runs = slots.filter((item) => item.state === 'summarised').length;
  const figures: DayFigures = {
    runs,
    ruleName: 'balanced-score v1',
    meanBikePrice: num(1.02, 'chf_per_bike_leg', runs),
    meanBikeLegDistance: num(1600, 'm', runs),
    meanTripDistance: num(5300, 'm', runs),
    lowest: {
      price: num(0.6, 'chf_per_bike_leg', runs),
      slot: '0600',
      atLowestAllowed: true,
      option: lowOption(0.6),
      floor: {
        options: num(2140, 'options', runs),
        bikeLegDistanceMin: num(400, 'm', runs),
        bikeLegDistanceMax: num(1900, 'm', runs),
        bikeLegDistanceMedian: num(800, 'm', runs),
        tripDistanceMedian: num(3400, 'm', runs),
      },
    },
    highest: {
      price: num(2.3, 'chf_per_bike_leg', runs),
      slot: '0800',
      option: sampleDayOption(2.3),
      otherOptionsAtPrice: null,
    },
    carShareChange: num(-3.5, 'points', runs),
    modalSplitModel: { carShare: num(0.375, 'share', runs) },
    modalSplitFlat: { carShare: num(0.41, 'share', runs) },
    profit: {
      model: num(41820, 'chf', runs),
      flat: num(38950, 'chf', runs),
      change: num(2870, 'chf', runs),
    },
    slots: [],
  };
  return {
    pricingVersionId: 'geneva-3km.v1.C',
    letter: 'C',
    name: 'Day, incentive',
    origin: 'day',
    day: { date: grid.date ?? '2025-03-11', from: grid.from, to: grid.to, every: grid.every },
    flatPrice: 1,
    lowestPriceAllowed: 0.6,
    slots,
    dayFigures: runs === 0 ? null : figures,
    computeTime: null,
    ...overrides,
  };
}

const THIRTEEN = { from: '0600', to: '1800', every: 60 };
const SAMPLE_DAY = sampleDay(THIRTEEN, (time) => (time === '0900' ? 'not_priced' : 'summarised'));
const sampleDayNotComputed = () =>
  sampleDay(THIRTEEN, (time) => (time === '0900' ? 'not_priced' : 'not_summarised'));
const sampleOnePeriodDay = () =>
  sampleDay({ from: '0830', to: '0830', every: 60, date: '2025-03-10' }, () => 'summarised', {
    origin: 'one_period',
  });

const withFigures = (day: Day, changes: Partial<DayFigures>): Day => ({
  ...day,
  dayFigures: day.dayFigures === null ? null : { ...day.dayFigures, ...changes },
});

const tile = (day: Day, key: string) => {
  const { prices, simulation } = dayTiles(day);
  const found = [...prices, ...simulation].find((item) => item.key === key);
  if (found === undefined) throw new Error(`no tile ${key}`);
  return found;
};

const lineTexts = (day: Day, key: string) => tile(day, key).lines.map((line) => line.text);

describe('the head of Results for full day', () => {
  it('names the view, the version and the crumb after the built pricing crumb', () => {
    expect(DAY_VIEW_TITLE).toBe('Results for full day');
    expect(dayTitle('C', 'Day, incentive')).toBe(
      'Results for full day · Version C · Day, incentive',
    );
    expect(dayBreadcrumb('Geneva 3 km', 1, 'Day, incentive')).toBe(
      `${pricingBreadcrumb('Geneva 3 km', 1, 'Day, incentive')} › Results for full day`,
    );
  });

  it('writes the scope with the slots not priced, without them when every slot is priced, and for a migrated version', () => {
    expect(dayScope('Geneva 3 km v1', SAMPLE_DAY)).toBe(
      'Geneva 3 km v1 · Tue 11 Mar 2025 · 06:00 to 18:00, every 1 h · 12 of 13 slots priced · 09:00 not priced',
    );
    const all = sampleDay({ from: '0700', to: '1200', every: 30 });
    expect(dayScope('Geneva 3 km v1', all)).toBe(
      'Geneva 3 km v1 · Tue 11 Mar 2025 · 07:00 to 12:00, every 30 min · 11 of 11 slots priced',
    );
    const two = sampleDay({ from: '0600', to: '1000', every: 120 }, (time) =>
      time === '0600' ? 'summarised' : 'not_priced',
    );
    expect(dayScope('Geneva 3 km v1', two)).toBe(
      'Geneva 3 km v1 · Tue 11 Mar 2025 · 06:00 to 10:00, every 2 h · 1 of 3 slots priced · 08:00, 10:00 not priced',
    );
    expect(dayScope('Geneva 3 km v1', sampleOnePeriodDay())).toBe(
      'Geneva 3 km v1 · Mon 10 Mar 2025 · Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package',
    );
  });

  it('reuses the note box of S-2 and words what is priced', () => {
    expect(DAY_NOTE).toBe(
      'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.',
    );
    expect(WHAT_IS_PRICED).toBe(
      'The bike price of a public transport + shared bike trip · the only trips the pricing model prices: a shared-bike trip with no public transport is not among its options, and public transport alone pays the fare. One price per bike ride, whatever its length.',
    );
  });
});

describe('the insight sentence', () => {
  it('names the least and the greatest slot mean with their slots, against the flat price', () => {
    expect(insightSentence(SAMPLE_DAY)).toBe(
      "Over this day, the model's mean bike price per slot ranged from 0.86 (18:00) to 1.21 (08:00) CHF per ride, against a flat price of 1.00.",
    );
    expect(insightSecondLine(12)).toBe(
      "With the demand levels set for each slot. 12 independent runs; a slot's price holds until the next slot.",
    );
  });

  it('takes the earliest slot on a tie and reads one price when every mean is equal as printed', () => {
    const means: Readonly<Record<string, number | null>> = {
      '0600': 1.2,
      '0700': 0.9,
      '0800': 0.9,
      '0900': null,
      '1000': 1.2,
    };
    const day = sampleDay({ from: '0600', to: '1000', every: 60 });
    const tied: Day = {
      ...day,
      slots: day.slots.map((item): DaySlot => ({
        ...item,
        summary: sampleSlotSummary(means[item.slot] ?? null, 0.6, 2),
      })),
    };
    expect(insightSentence(tied)).toBe(
      "Over this day, the model's mean bike price per slot ranged from 0.90 (07:00) to 1.20 (06:00) CHF per ride, against a flat price of 1.00.",
    );
    const flat: Day = {
      ...day,
      slots: day.slots.map((item, at): DaySlot => ({
        ...item,
        summary: sampleSlotSummary(at % 2 === 0 ? 1.001 : 0.999, 0.6, 2),
      })),
    };
    expect(insightSentence(flat)).toBe(
      "Over this day, the model's mean bike price was 1.00 CHF per ride at every slot, against a flat price of 1.00.",
    );
  });

  it('is left out when no slot has a mean: none summarised, or none with a bike ride', () => {
    expect(insightSentence(sampleDayNotComputed())).toBeNull();
    const day = sampleDay({ from: '0600', to: '0800', every: 60 });
    const noRide: Day = {
      ...day,
      slots: day.slots.map((item) => ({ ...item, summary: sampleSlotSummary(null, 0.6, 2) })),
    };
    expect(insightSentence(noRide)).toBeNull();
  });
});

describe('signs and inks', () => {
  it('prints the sign always, except on a change that is zero as printed, and inks a change in the operator favour', () => {
    expect(signedChange(-3.5, 1, 'down')).toEqual({ text: '−3.5', ink: 'favour' });
    expect(signedChange(2.04, 1, 'down')).toEqual({ text: '+2.0', ink: 'ink' });
    expect(signedChange(2870, 0, 'up')).toEqual({ text: '+2 870', ink: 'favour' });
    expect(signedChange(-120.4, 0, 'up')).toEqual({ text: '−120', ink: 'ink' });
    expect(signedChange(0.04, 1, 'down')).toEqual({ text: '0.0', ink: 'ink' });
    expect(signedChange(-0.4, 0, 'up')).toEqual({ text: '0', ink: 'ink' });
  });
});

describe('the legs in words', () => {
  it('writes each public transport leg as its kind and line and each bike leg with its distance', () => {
    expect(legsInWords(sampleDayOption(2.3).legs)).toBe('Tram 12, then bike 2.4 km');
    expect(
      legsInWords([
        {
          mode: 'BUS',
          line: null,
          distance: { value: 1000, unit: 'm', source: 'trip_planner', group: 'headline' },
        },
        {
          mode: 'BICYCLE',
          line: null,
          distance: { value: 1250, unit: 'm', source: 'trip_planner', group: 'headline' },
        },
        {
          mode: 'RAIL',
          line: 'L1',
          distance: { value: 9000, unit: 'm', source: 'trip_planner', group: 'headline' },
        },
        {
          mode: 'FERRY',
          line: 'M3',
          distance: { value: 900, unit: 'm', source: 'trip_planner', group: 'headline' },
        },
      ]),
    ).toBe('Bus, then bike 1.3 km, then Train L1, then Ferry M3');
  });
});

describe('the price tiles', () => {
  it('reads the mean over the day against the flat price, with its distances and its source', () => {
    const mean = tile(SAMPLE_DAY, 'mean');
    expect(mean.title).toBe('Mean bike price over the day');
    expect([mean.figure, mean.unit]).toEqual(['1.02', 'CHF per ride']);
    expect(lineTexts(SAMPLE_DAY, 'mean')).toEqual([
      'flat price 1.00',
      'Mean bike leg 1.6 km · mean trip 5.3 km (public transport + bike)',
    ]);
    expect(mean.source).toBe(
      "Weighted by the model's bike rides · computed by the demonstrator from 12 independent runs · distances: trip planner",
    );
    expect(mean.simulation).toBe(false);
  });

  it('reads the lowest price in its two forms, with the group of options at it', () => {
    expect(tile(SAMPLE_DAY, 'lowest').figure).toBe('0.60');
    expect(lineTexts(SAMPLE_DAY, 'lowest')).toEqual([
      'the lowest price allowed (Pricing goals, step 2)',
      '2 140 options at this price over the day · their bike leg 0.4 to 1.9 km, median 0.8 km · trip median 3.4 km',
    ]);
    expect(tile(SAMPLE_DAY, 'lowest').source).toBe(
      "Pricing model's result · distances: trip planner",
    );
    const figures = SAMPLE_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    const above = withFigures(SAMPLE_DAY, {
      lowest: { ...figures.lowest, atLowestAllowed: false, slot: '0700' },
    });
    expect(lineTexts(above, 'lowest')[0]).toBe('at 07:00 · hub H4 → hub H9');
  });

  it('reads the highest price with its hubs, its legs in words, its rides and its tie line', () => {
    expect(tile(SAMPLE_DAY, 'highest').figure).toBe('2.30');
    expect(lineTexts(SAMPLE_DAY, 'highest')).toEqual([
      'at 08:00 · hub H12 Cornavin → hub H31 Carouge',
      'Tram 12, then bike 2.4 km · trip 6.8 km · 1 bike ride · 24 min',
    ]);
    const figures = SAMPLE_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    const two = withFigures(SAMPLE_DAY, {
      highest: {
        ...figures.highest,
        option: sampleDayOption(2.3, {
          bikeLegs: { value: 2, unit: 'bike_legs', source: 'trip_planner', group: 'headline' },
        }),
        otherOptionsAtPrice: { ...figures.highest.price, value: 3, unit: 'options' },
      },
    });
    expect(lineTexts(two, 'highest')).toEqual([
      'at 08:00 · hub H12 Cornavin → hub H31 Carouge',
      'Tram 12, then bike 2.4 km · trip 6.8 km · 2 bike rides · 24 min',
      'and 3 other options at this price',
    ]);
  });

  it('reads the car share and the profit under SIMULATION, inked by the operator favour', () => {
    const car = tile(SAMPLE_DAY, 'car_share');
    expect([car.title, car.figure, car.unit, car.figureInk]).toEqual([
      'Car share over the day',
      '−3.5',
      'pts',
      'favour',
    ]);
    expect(car.lines).toEqual([
      { text: "37.5 % with Version C's prices · 41.0 % with the flat price", ink: null },
    ]);
    expect(car.source).toBe(
      'placeholder choice rule · computed by the demonstrator from 12 independent runs',
    );
    expect(car.simulation).toBe(true);
    const profit = tile(SAMPLE_DAY, 'profit');
    expect([profit.title, profit.figure, profit.unit, profit.figureInk]).toEqual([
      'Profit over the day',
      '41 820',
      'CHF',
      null,
    ]);
    expect(profit.lines).toEqual([
      { text: '+2 870 against the flat price (38 950)', ink: 'favour' },
    ]);
    expect(profit.source).toBe('computed by the demonstrator from 12 independent runs');
  });

  it('reads a car share that rose in the ink colour and a zero change without a sign', () => {
    const figures = SAMPLE_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    const up = withFigures(SAMPLE_DAY, {
      carShareChange: { ...figures.carShareChange, value: 1.24 },
    });
    expect([tile(up, 'car_share').figure, tile(up, 'car_share').figureInk]).toEqual([
      '+1.2',
      'ink',
    ]);
    const zero = withFigures(SAMPLE_DAY, {
      carShareChange: { ...figures.carShareChange, value: -0.02 },
      profit: { ...figures.profit, change: { ...figures.profit.change, value: 0.3 } },
    });
    expect([tile(zero, 'car_share').figure, tile(zero, 'car_share').figureInk]).toEqual([
      '0.0',
      'ink',
    ]);
    expect(lineTexts(zero, 'profit')).toEqual(['0 against the flat price (38 950)']);
  });

  it('reads "—" for a null day figure and keeps its source line', () => {
    const figures = SAMPLE_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    const none = withFigures(SAMPLE_DAY, {
      meanBikePrice: { ...figures.meanBikePrice, value: null },
      lowest: { ...figures.lowest, price: { ...figures.lowest.price, value: null } },
      carShareChange: { ...figures.carShareChange, value: null },
    });
    expect(tile(none, 'mean').figure).toBe('—');
    expect(tile(none, 'mean').unit).toBeNull();
    expect(tile(none, 'mean').source).toMatch(/^Weighted by the model's bike rides/);
    expect(tile(none, 'lowest').figure).toBe('—');
    expect(tile(none, 'lowest').source).toBe("Pricing model's result · distances: trip planner");
    expect(tile(none, 'car_share').figure).toBe('—');
    expect(tile(none, 'car_share').figureInk).toBeNull();
  });

  it('reads "not computed yet" on every tile when no slot is summarised, each with its source line', () => {
    const day = sampleDayNotComputed();
    const { prices, simulation } = dayTiles(day);
    expect(NOT_COMPUTED_YET).toBe('not computed yet');
    for (const item of [...prices, ...simulation]) {
      expect(item.figure).toBe('not computed yet');
      expect(item.unit).toBeNull();
      expect(item.source).not.toBe('');
    }
    expect(prices.map((item) => item.title)).toEqual([
      'Mean bike price over the day',
      'Lowest price offered',
      'Highest price offered',
    ]);
    expect(simulation.map((item) => item.title)).toEqual([
      'Car share over the day',
      'Profit over the day',
    ]);
  });
});

describe('never on this screen', () => {
  it('names none of the words of § S-3 "Never on this screen" in any text of the view', () => {
    const texts = [
      dayScope('Geneva 3 km v1', SAMPLE_DAY),
      DAY_NOTE,
      WHAT_IS_PRICED,
      insightSentence(SAMPLE_DAY) ?? '',
      insightSecondLine(12),
      ...[...dayTiles(SAMPLE_DAY).prices, ...dayTiles(SAMPLE_DAY).simulation].flatMap((item) => [
        item.title,
        item.source,
        ...item.lines.map((line) => line.text),
      ]),
    ].join(' \n ');
    for (const word of NEVER_ON_THIS_SCREEN) {
      expect(texts.toLowerCase()).not.toContain(word);
    }
    expect(NEVER_ON_THIS_SCREEN).toEqual([
      'peak',
      'rush hour',
      'demand curve',
      'per km',
      'objective',
      'time limit',
      'carried over',
      'weekday',
    ]);
  });
});
