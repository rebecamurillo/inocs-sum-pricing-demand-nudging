import { describe, expect, it } from 'vitest';
import type {
  Day,
  DayComputeCell,
  DayComputeRow,
  DayComputeTime,
  DayFigures,
  DayNumber,
  DayOption,
  DaySlot,
  DaySlotState,
  DaySlotSummary,
  OptionalNumber,
} from './day';
import {
  COMPUTE_GROUPS,
  COMPUTE_HEADERS,
  COMPUTE_TIME_TITLE,
  DAY_AGAINST_FLAT_TITLE,
  DAY_MODAL_TITLE,
  DAY_NOTE,
  DAY_VIEW_TITLE,
  NOT_COMPUTED_YET,
  RELIABILITY_HEADING,
  SLOT_BY_SLOT_HEADERS,
  STATIONS_CAPTION,
  STATIONS_FLAT_TEXT,
  STATIONS_TITLE,
  WHAT_IS_PRICED,
  computeCellText,
  computeNote,
  computeRows,
  computeTotalLine,
  computeTotalsRow,
  dayAgainstFlatHeaders,
  dayAgainstFlatRows,
  dayAgainstFlatSource,
  dayBreadcrumb,
  linkedBreadcrumb,
  resultBreadcrumb,
  dayFlatBarText,
  dayModeCounts,
  dayModalSource,
  dayModelBarText,
  dayScope,
  dayTiles,
  dayTitle,
  hubPairSlotLink,
  insightSecondLine,
  insightSentence,
  legsInWords,
  openSlotAction,
  reliabilityHeaders,
  reliabilityRows,
  signedChange,
  slotBySlotRows,
  stationsColumns,
  stationsModelText,
  stationsTableHeaders,
  stationsTableRows,
} from './day-view-text';
import { pricingBreadcrumb } from './pricing-goals-text';

/** The words and figures § S-3 "Never on this screen" forbids (PRD § 4.3 F, AC-10), lower case. */
const NEVER_ON_THIS_SCREEN = [
  'peak',
  'rush hour',
  'demand curve',
  'per km',
  'objective',
  'time limit',
  'carried over',
  'weekday',
] as const;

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

  it('splits the day and result crumbs around the version name, which links to its pricing goals and run', () => {
    const join = (parts: { before: string; name: string; after: string }) =>
      `${parts.before}${parts.name}${parts.after}`;
    const day = linkedBreadcrumb('Geneva 3 km', 1, 'Day, incentive', 'day');
    expect(day.name).toBe('Day, incentive');
    expect(join(day)).toBe(dayBreadcrumb('Geneva 3 km', 1, 'Day, incentive'));
    expect(join(linkedBreadcrumb('Geneva 3 km', 1, 'Version D', 'result'))).toBe(
      resultBreadcrumb('Geneva 3 km', 1, 'Version D'),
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
  });
});

// ---- story h3-4: level 2, the compute time, the Advanced view, the action ----------------------------

const cell = (state: DayComputeCell['state'], seconds = 0): DayComputeCell => ({ state, seconds });

function computeRow(
  slot: string,
  cells: Pick<DayComputeRow, 'routes' | 'travellersAndBikes' | 'pricingModel' | 'simulation'>,
): DayComputeRow {
  const instanceBuilding = cells.routes.seconds + cells.travellersAndBikes.seconds;
  return {
    slot,
    runId: `run-${slot}`,
    ...cells,
    instanceBuilding,
    total: instanceBuilding + cells.pricingModel.seconds + cells.simulation.seconds,
  };
}

const COMPUTE: DayComputeTime = {
  rows: [
    computeRow('0600', {
      routes: cell('done', 3060),
      travellersAndBikes: cell('done', 61),
      pricingModel: cell('done', 780),
      simulation: cell('done', 20),
    }),
    computeRow('0700', {
      routes: cell('reused'),
      travellersAndBikes: cell('reused'),
      pricingModel: cell('done', 960),
      simulation: cell('done', 20),
    }),
    computeRow('0900', {
      routes: cell('failed', 2460),
      travellersAndBikes: cell('none'),
      pricingModel: cell('none'),
      simulation: cell('none'),
    }),
    computeRow('0900', {
      routes: cell('failed', 0),
      travellersAndBikes: cell('none'),
      pricingModel: cell('none'),
      simulation: cell('none'),
    }),
  ],
  totals: {
    runs: 4,
    routes: 5520,
    travellersAndBikes: 61,
    instanceBuilding: 5581,
    pricingModel: 1740,
    simulation: 40,
    total: 7361,
  },
  instanceBuild: { finishedOn: '2025-03-11', seconds: 432 },
};

describe('the compute time of every run', () => {
  it('reads a done cell as its time, a kept one "reused", a failed one its spent time and "failed", a step not run "—"', () => {
    expect(computeCellText(cell('done', 780))).toBe('13 min 0 s');
    expect(computeCellText(cell('reused'))).toBe('reused');
    expect(computeCellText(cell('failed', 2460))).toBe('41 min 0 s · failed');
    expect(computeCellText(cell('none'))).toBe('—');
  });

  it('reads a failed step never started as "0 s" and "failed"', () => {
    expect(computeCellText(cell('failed', 0))).toBe('0 s · failed');
  });

  it('writes the title, the total line, the grouped columns and one row per (slot, run), a slot run twice on two rows', () => {
    expect(COMPUTE_TIME_TITLE).toBe('Compute time, every run');
    expect(computeTotalLine(COMPUTE.totals.total)).toBe('total: 2 h 02 min');
    expect(COMPUTE_GROUPS).toEqual([
      { label: '', span: 1 },
      { label: 'Instance building', span: 3 },
      { label: 'Model run', span: 2 },
      { label: '', span: 1 },
    ]);
    expect(COMPUTE_HEADERS).toEqual([
      'Slot',
      'Routes (trip planner)',
      'Travellers and bikes',
      'Instance building',
      'Pricing model',
      'Simulation',
      'Total',
    ]);
    expect(computeRows(COMPUTE)).toEqual([
      ['06:00', '51 min 0 s', '1 min 1 s', '52 min 1 s', '13 min 0 s', '20 s', '1 h 05 min'],
      ['07:00', 'reused', 'reused', 'reused', '16 min 0 s', '20 s', '16 min 20 s'],
      ['09:00', '41 min 0 s · failed', '—', '41 min 0 s', '—', '—', '41 min 0 s'],
      ['09:00', '0 s · failed', '—', '0 s', '—', '—', '0 s'],
    ]);
  });

  it('closes with "Total, {n} runs", a failed attempt counted in every sum', () => {
    expect(computeTotalsRow(COMPUTE.totals)).toEqual([
      'Total, 4 runs',
      '1 h 32 min',
      '1 min 1 s',
      '1 h 33 min',
      '29 min 0 s',
      '40 s',
      '2 h 02 min',
    ]);
  });

  it('writes the note with the instance build, and without its date and time when there is none', () => {
    expect(computeNote(COMPUTE.instanceBuild)).toBe(
      'One run per time slot. Instance building (routes, travellers, bikes for the slot) and the model run are shown apart; a step whose result came from an earlier run reads "reused" in place of its time. The city instance itself (stops, stations, hubs) was built once on Tue 11 Mar 2025 in 7 min 12 s and is shared by every version: not counted here.',
    );
    expect(computeNote(null)).toBe(
      'One run per time slot. Instance building (routes, travellers, bikes for the slot) and the model run are shown apart; a step whose result came from an earlier run reads "reused" in place of its time. The city instance itself (stops, stations, hubs) was built once and is shared by every version: not counted here.',
    );
  });
});

const travellers = (ptBike: number, ptOnly: number, car: number) => ({
  pt_bike: num(ptBike, 'travellers'),
  pt_only: num(ptOnly, 'travellers'),
  car: num(car, 'travellers'),
});

const LEVEL2_DAY = withFigures(SAMPLE_DAY, {
  modalSplitModel: { carShare: num(0.375, 'share'), travellers: travellers(1800, 4450, 3750) },
  modalSplitFlat: { carShare: num(0.41, 'share'), travellers: travellers(1500, 4400, 4100) },
  ridership: {
    model: num(96400, 'travellers'),
    flat: num(88100, 'travellers'),
    change: num(8300, 'travellers'),
  },
  meanPricePaid: {
    model: num(1.02, 'chf_per_bike_leg'),
    flat: num(1, 'chf_per_bike_leg'),
    change: num(0.02, 'chf_per_bike_leg'),
  },
});

describe('level 2: the day against the flat price', () => {
  it('names the modal split over the day, its two bars, its source and the travellers per mode over the day', () => {
    expect(DAY_MODAL_TITLE).toBe('Modal split over the day');
    expect(dayFlatBarText(1)).toBe('With a flat price 1.00 CHF');
    expect(dayModelBarText('C')).toBe("With Version C's prices");
    expect(dayModalSource(12)).toBe(
      'placeholder choice rule · computed by the demonstrator from 12 independent runs',
    );
    const figures = LEVEL2_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    expect(dayModeCounts(figures.modalSplitModel)).toEqual({
      car: 3750,
      ptOnly: 4450,
      ptBike: 1800,
    });
    expect(dayModeCounts(figures.modalSplitFlat)).toEqual({
      car: 4100,
      ptOnly: 4400,
      ptBike: 1500,
    });
    expect(dayModeCounts({ carShare: num(0.4, 'share') })).toBeNull();
  });

  it('reads profit, ridership and mean bike price paid with the model, the flat and the change with its sign', () => {
    expect(DAY_AGAINST_FLAT_TITLE).toBe('The day against the flat price');
    expect(dayAgainstFlatHeaders('C', 1)).toEqual([
      '',
      "With Version C's prices",
      'With the flat price 1.00',
      'Change',
    ]);
    expect(dayAgainstFlatRows(LEVEL2_DAY)).toEqual([
      {
        label: 'Profit',
        model: '41 820 CHF',
        flat: '38 950 CHF',
        change: { text: '+2 870', ink: 'favour' },
      },
      {
        label: 'Ridership',
        model: '96 400',
        flat: '88 100',
        change: { text: '+8 300', ink: 'favour' },
      },
      {
        label: 'Mean bike price paid',
        model: '1.02 CHF',
        flat: '1.00 CHF',
        change: { text: '+0.02', ink: 'ink' },
      },
    ]);
    expect(dayAgainstFlatSource(12)).toBe('computed by the demonstrator from 12 independent runs');
  });

  it('prints a change that is zero as printed without a sign, and a negative change with the minus sign', () => {
    const figures = LEVEL2_DAY.dayFigures;
    if (figures?.ridership === undefined) throw new Error('no figures');
    const day = withFigures(LEVEL2_DAY, {
      profit: { ...figures.profit, change: { ...figures.profit.change, value: -0.3 } },
      ridership: { ...figures.ridership, change: { ...figures.ridership.change, value: -120 } },
    });
    const [profit, ridership] = dayAgainstFlatRows(day);
    expect(profit?.change).toEqual({ text: '0', ink: 'ink' });
    expect(ridership?.change).toEqual({ text: '−120', ink: 'ink' });
  });

  it('reads "—" for a figure the answer leaves out and "not computed yet" with no summarised slot', () => {
    const figures = LEVEL2_DAY.dayFigures;
    if (figures === null) throw new Error('no figures');
    const [, ridership] = dayAgainstFlatRows({
      ...LEVEL2_DAY,
      dayFigures: { ...figures, ridership: undefined },
    });
    expect(ridership).toEqual({ label: 'Ridership', model: '—', flat: '—', change: null });
    const none = dayAgainstFlatRows(sampleDayNotComputed());
    expect(none.map((row) => [row.model, row.flat])).toEqual([
      ['not computed yet', 'not computed yet'],
      ['not computed yet', 'not computed yet'],
      ['not computed yet', 'not computed yet'],
    ]);
  });
});

const withNumbers = (
  day: Day,
  numbersAt: (slot: string) => Readonly<Record<string, number | null>>,
  solver: (slot: string) => string | undefined = () => 'OPTIMAL',
): Day => ({
  ...day,
  slots: day.slots.map((item): DaySlot => {
    if (item.summary === null) return item;
    const extra = Object.fromEntries(
      Object.entries(numbersAt(item.slot)).map(([name, value]) => [name, opt(value, 'n')]),
    );
    const solverStatusName = solver(item.slot);
    return {
      ...item,
      summary: {
        ...item.summary,
        numbers: { ...item.summary.numbers, ...extra },
        ...(solverStatusName === undefined ? {} : { solverStatusName }),
      },
    };
  }),
});

const STATION_NUMBERS = (slot: string) => ({
  model_prices_stations_empty: slot === '0700' ? 12 : 9,
  model_prices_stations_full: 5,
  flat_stations_empty: 1200,
  flat_stations_full: 7,
});

describe('level 2: stations empty or full, per slot', () => {
  it('pairs the stations of each slot, never adds them over the day, and leaves a slot not priced a gap', () => {
    expect(STATIONS_TITLE).toBe('Stations empty or full, per slot');
    expect(STATIONS_CAPTION).toBe('Never added up over the day: each slot is simulated alone.');
    expect(stationsModelText('C')).toBe("with Version C's prices");
    expect(STATIONS_FLAT_TEXT).toBe('with the flat price');
    const day = withNumbers(SAMPLE_DAY, STATION_NUMBERS);
    const columns = stationsColumns(day);
    expect(columns).toHaveLength(13);
    expect(columns[0]).toEqual({
      slot: '0600',
      time: '06:00',
      gapLabel: null,
      model: 14,
      flat: 1207,
    });
    expect(columns[1]?.model).toBe(17);
    expect(columns[3]).toEqual({
      slot: '0900',
      time: '09:00',
      gapLabel: 'not priced',
      model: null,
      flat: null,
    });
    expect(stationsTableHeaders('C')).toEqual([
      'Slot',
      "with Version C's prices",
      'with the flat price',
    ]);
    const rows = stationsTableRows(day);
    expect(rows[0]).toEqual(['06:00', '14', '1 207']);
    expect(rows[3]).toEqual(['09:00', 'not priced', '']);
    expect(rows).toHaveLength(13);
  });

  it('reads "—" for a slot whose stations are not in its summary', () => {
    const rows = stationsTableRows(SAMPLE_DAY);
    expect(rows[0]).toEqual(['06:00', '—', '—']);
  });
});

describe('the Advanced view: the slot-by-slot table', () => {
  const day = withNumbers(SAMPLE_DAY, (slot) => ({
    ...STATION_NUMBERS(slot),
    bike_price_min: 0.6,
    bike_price_max: 2,
  }));
  const figures = day.dayFigures;
  if (figures === null) throw new Error('no figures');
  const withChanges = withFigures(day, {
    slots: [
      { slot: '0600', carShareChange: opt(-3.14, 'points') },
      { slot: '0700', carShareChange: opt(0.02, 'points') },
      { slot: '1800', carShareChange: opt(1.25, 'points') },
    ],
  });

  it('heads its columns and reads each slot, the last slot "· departures at {time} only"', () => {
    expect(SLOT_BY_SLOT_HEADERS).toEqual([
      'Slot',
      'Demand',
      'Mean bike price',
      'Lowest – highest',
      'Car share change',
      'Empty or full · flat',
    ]);
    const rows = slotBySlotRows(withChanges);
    expect(rows).toHaveLength(13);
    expect(rows[0]).toEqual(['06:00', '100%', '0.88', '0.60 – 2.00', '−3.1 pts', '14 · 1 207']);
    expect(rows[1]?.[4]).toBe('0.0 pts');
    expect(rows[4]?.[4]).toBe('—');
    expect(rows[12]).toEqual([
      '18:00 · departures at 18:00 only',
      '100%',
      '0.86',
      '0.60 – 2.00',
      '+1.3 pts',
      '14 · 1 207',
    ]);
  });

  it('reads "not priced" in the figure cells of a slot not priced, and "not computed yet" in a slot without a summary', () => {
    const rows = slotBySlotRows(withChanges);
    expect(rows[3]).toEqual([
      '09:00',
      '100%',
      'not priced',
      'not priced',
      'not priced',
      'not priced',
    ]);
    const notComputed = slotBySlotRows(sampleDayNotComputed());
    expect(notComputed[0]).toEqual([
      '06:00',
      '100%',
      'not computed yet',
      'not computed yet',
      'not computed yet',
      'not computed yet',
    ]);
  });

  it('shows no last-slot text for a migrated version', () => {
    const rows = slotBySlotRows(sampleOnePeriodDay());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.[0]).toBe('08:30');
  });
});

describe('the Advanced view: the reliability table', () => {
  const RELIABILITY = (slot: string) => ({
    failed_trip_planner_queries: slot === '0700' ? 2 : 0,
    gap_pct: slot === '0700' ? 0.84 : 0,
    rides_under_cost_share: 0.312,
    model_prices_displaced: 1240,
    model_prices_unserved: 0,
    hub_pairs_with_bike_option: slot === '1000' ? null : 1731,
  });
  const day = withNumbers(SAMPLE_DAY, RELIABILITY, (slot) =>
    slot === '0700' ? 'TIME_LIMIT' : slot === '0800' ? undefined : 'OPTIMAL',
  );

  it('has one column per slot and the five rows, the solver status in plain words', () => {
    expect(RELIABILITY_HEADING).toBe('Reliability');
    expect(reliabilityHeaders(day)).toEqual([
      'Reliability',
      '06:00',
      '07:00',
      '08:00',
      '09:00',
      '10:00',
      '11:00',
      '12:00',
      '13:00',
      '14:00',
      '15:00',
      '16:00',
      '17:00',
      '18:00',
    ]);
    const rows = reliabilityRows(day);
    expect(rows.map((row) => row[0])).toEqual([
      'Failed trip-planner queries',
      'Solver status · gap',
      'Rides priced under cost',
      'Displaced · unserved travellers',
      'Hub pairs with a bike option',
    ]);
    expect(rows.map((row) => row.slice(1, 3))).toEqual([
      ['0', '2'],
      ['optimal · 0.0 %', 'stopped with a solution · 0.8 %'],
      ['31.2 %', '31.2 %'],
      ['1 240 · 0', '1 240 · 0'],
      ['1 731', '1 731'],
    ]);
  });

  it('reads "—" for a slot not priced, a status the answer leaves out and a null value', () => {
    const rows = reliabilityRows(day);
    expect(rows.map((row) => row[4])).toEqual(['—', '—', '—', '—', '—']);
    expect(rows[1]?.[3]).toBe('— · 0.0 %');
    expect(rows[4]?.[5]).toBe('—');
  });
});

describe('the link to the hub pair × slot table and the action', () => {
  it('counts the hub pairs and the slots, "—" while the count is unknown', () => {
    expect(hubPairSlotLink(1806, 13)).toBe(
      'Mean bike price per hub pair and slot (1 806 hub pairs × 13 slots) →',
    );
    expect(hubPairSlotLink(null, 13)).toBe(
      'Mean bike price per hub pair and slot (— hub pairs × 13 slots) →',
    );
  });

  it('opens the selected slot', () => {
    expect(openSlotAction('0800')).toBe('Open 08:00 · results per time slot');
  });
});

describe('never on this screen, story h3-4', () => {
  it('names none of the forbidden words in level 2, the compute time or the Advanced view', () => {
    const day = withNumbers(LEVEL2_DAY, STATION_NUMBERS, (slot) =>
      slot === '0700' ? 'TIME_LIMIT' : 'OPTIMAL',
    );
    const texts = [
      DAY_MODAL_TITLE,
      dayModalSource(12),
      DAY_AGAINST_FLAT_TITLE,
      ...dayAgainstFlatHeaders('C', 1),
      ...dayAgainstFlatRows(day).flatMap((row) => [row.label, row.model, row.flat]),
      STATIONS_TITLE,
      STATIONS_CAPTION,
      COMPUTE_TIME_TITLE,
      ...COMPUTE_HEADERS,
      computeNote(COMPUTE.instanceBuild),
      ...SLOT_BY_SLOT_HEADERS,
      ...slotBySlotRows(day).flat(),
      ...reliabilityRows(day).flat(),
      hubPairSlotLink(1806, 13),
      openSlotAction('0800'),
    ].join(' \n ');
    for (const word of NEVER_ON_THIS_SCREEN) {
      expect(texts.toLowerCase()).not.toContain(word);
    }
  });
});
