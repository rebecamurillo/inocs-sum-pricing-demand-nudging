import { describe, expect, it } from 'vitest';
import {
  DIFFERENCES_CAPTION,
  SOURCES_NOTICE_LABEL,
  sourcesNotice,
  changePoints,
  compareScopeLine,
  compareLegendAnchors,
  compareMeasureLabel,
  compareMeasureValue,
  differenceHeaders,
  differenceRow,
  differencesHeading,
  identicalInsightTitle,
  identicalResultSentence,
  flatColumnHeader,
  flatPill,
  insightTitle,
  olderRuleNotice,
  atSlot,
  compareAtLabel,
  compareNoSlotLine,
  dayLineCell,
  dayLinesCaption,
  dayLinesTable,
  differentDatesNote,
  everyText,
  flatLineLabel,
  noSlotSentence,
  notPricedSentence,
  pillLabel,
  tableGroups,
  versionHeader,
  versionRecord,
} from './comparison-text';
import {
  comparisonColumns,
  type Comparison,
  type DayLinePoint,
  type FlatReference,
  type HubDifference,
  type PairDifference,
} from './comparison';
import type { ResultNumber } from './pricing-result';

const sim = (value: number, unit = 'share'): ResultNumber => ({
  value,
  unit,
  source: 'simulation',
  group: 'headline',
});

type Figures = Record<string, [car: number, profit: number, stations: number]>;

/** A comparison of versions with these car shares, profits and stations empty or full. */
function comparisonOf(figures: Figures): Comparison {
  const letters = Object.keys(figures);
  const row = (key: string, at: 0 | 1 | 2, unit: string) => ({
    key,
    values: Object.fromEntries(letters.map((l) => [l, sim(figures[l]?.[at] ?? 0, unit)])),
    changes: {},
    flats: {},
    best: [],
  });
  return {
    instanceVersion: { id: 'geneva-3km.v1', name: 'Geneva 3 km v1' },
    slot: '0830',
    date: '2025-03-10',
    slotDefaulted: false,
    versions: [],
    flatReferences: [],
    identicalSolves: [],
    pairDifferences: { a: 'B', b: 'C', pairs: [] },
    hubDifferences: [],
    groups: [
      {
        name: 'simulated',
        rows: [
          row('share_car', 0, 'share'),
          row('profit', 1, 'chf'),
          row('stations_empty_or_full', 2, 'stations'),
        ],
      },
    ],
  };
}

describe('the insight title', () => {
  it('names a different winner for each goal, worded as simulated', () => {
    const title = insightTitle(
      comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8], C: [0.4, 120, 7] }),
    );
    expect(title).toBe(
      'At 08:30, in the simulation, Version B has the lowest car share; Version C has the highest profit and the fewest stations empty or full',
    );
  });

  it('joins the clauses of one version', () => {
    const title = insightTitle(comparisonOf({ A: [0.5, 100, 9], B: [0.3, 120, 7] }));
    expect(title).toBe(
      'At 08:30, in the simulation, Version B has the lowest car share, the highest profit and the fewest stations empty or full',
    );
  });

  it('names tied versions together', () => {
    const title = insightTitle(
      comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8], C: [0.3, 120, 8], D: [0.6, 80, 12] }),
    );
    expect(title).toBe(
      'At 08:30, in the simulation, Versions B and C have the lowest car share and the fewest stations empty or full; Version C has the highest profit',
    );
  });

  it('names three tied versions with a comma and "and"', () => {
    const title = insightTitle(
      comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8], C: [0.3, 90, 8], D: [0.3, 90, 8] }),
    );
    expect(title).toContain('Versions B, C and D have the lowest car share');
  });

  it('says the versions are level when nothing separates them', () => {
    expect(insightTitle(comparisonOf({ A: [0.5, 100, 9], B: [0.5, 100, 9] }))).toBe(
      'At 08:30, in the simulation, the versions are level on car share, profit and stations empty or full',
    );
  });
});

const reference = (id: string, over: Partial<FlatReference> = {}): FlatReference => ({
  id,
  letters: ['B'],
  flatPrice: 1,
  fare: 2,
  parkingFee: 2.8,
  costBike: 0.6,
  ruleCurrent: true,
  ruleVersion: 1,
  ...over,
});

describe('the flat-column headers', () => {
  it('reads the amount alone with one column', () => {
    const one = reference('a', { letters: ['A', 'B'] });
    expect(flatColumnHeader(one, [one])).toBe('Flat price 1.00 CHF');
    expect(flatPill(one)).toBe('Flat price 1.00 CHF · simulated · always shown');
  });

  it('adds the letters served when there are several columns', () => {
    const a = reference('a', { letters: ['B'] });
    const b = reference('b', { letters: ['D'], flatPrice: 1.5 });
    expect(flatColumnHeader(a, [a, b])).toBe('Flat price 1.00 CHF · for B');
    expect(flatColumnHeader(b, [a, b])).toBe('Flat price 1.50 CHF · for D');
  });

  it('names the fare, the parking fee and the cost of one ride when they differ', () => {
    const a = reference('a', { letters: ['A', 'B'] });
    const fare = reference('b', { letters: ['C'], fare: 2.5 });
    expect(flatColumnHeader(fare, [a, fare])).toBe('Flat price 1.00 CHF · fare 2.50 · for C');
    const parking = reference('c', { letters: ['C'], parkingFee: 3 });
    expect(flatColumnHeader(parking, [a, parking])).toBe(
      'Flat price 1.00 CHF · parking fee 3.00 · for C',
    );
    const cost = reference('d', { letters: ['B'], costBike: 0.9 });
    expect(flatColumnHeader(cost, [a, cost])).toBe(
      'Flat price 1.00 CHF · cost of one ride 0.90 · for B',
    );
    const all = reference('e', { letters: ['D'], fare: 2.5, parkingFee: 3, costBike: 0.9 });
    expect(flatColumnHeader(all, [a, all])).toBe(
      'Flat price 1.00 CHF · fare 2.50 · parking fee 3.00 · cost of one ride 0.90 · for D',
    );
  });
});

describe('the small wordings', () => {
  it('writes the pills, the notices and the changes as the spec words them', () => {
    expect(pillLabel('C', '2025-03-11', true)).toBe('✓ C · Tue 11 Mar 2025');
    expect(pillLabel('C', '2025-03-11', false)).toBe('C · Tue 11 Mar 2025');
    expect(versionHeader('C', '2025-03-11')).toBe('C · Tue 11 Mar');
    expect(versionRecord('C', 'Day, incentive')).toBe('Version C · Day, incentive');
    expect(sourcesNotice(['1a2b3c4d', '5e6f7081'])).toBe(
      "These versions were priced by different versions of the pricing model's sources (source hashes 1a2b3c4d and 5e6f7081): a difference can come from the model's code, not only from the goals. The hash covers the model's source files and the repository commit.",
    );
    expect(sourcesNotice(['a', 'b', 'c'])).toContain('(source hashes a, b and c)');
    expect(SOURCES_NOTICE_LABEL).toBe("Different versions of the pricing model's sources");
    expect(olderRuleNotice('B', 1)).toBe(
      'Version B was simulated with an older rule (v1): its simulated numbers are greyed. Simulate it again to compare like with like.',
    );
    expect(changePoints(1)).toBe('+1 pt');
    expect(changePoints(-3)).toBe('−3 pts');
    expect(changePoints(0)).toBe('±0 pts');
  });
});

describe('the table', () => {
  it('shows — in flat columns outside the simulated group and bolds the differing goal', () => {
    const base = comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8], C: [0.4, 120, 7] });
    const goal = (value: number): ResultNumber => ({
      value,
      unit: 'chf',
      source: 'input',
      group: 'headline',
    });
    const found: Comparison = {
      ...base,
      versions: ['A', 'B', 'C'].map((letter) => ({
        id: `geneva-3km.v1.${letter}`,
        letter,
        name: `Version ${letter}`,
        origin: 'day' as const,
        date: '2025-03-10',
        every: 60,
        slotPresent: true,
        slotState: 'priced' as const,
        levelPercent: 100,
        nearestSlots: { before: null, after: null },
        dayLine: [],
        goals: {},
        flatReference: 'f',
        packageCommit: null,
        packageFingerprint: '',
        simulations: [],
        solveKey: letter,
      })),
      flatReferences: [reference('f', { letters: ['A', 'B', 'C'] })],
      groups: [
        ...base.groups,
        {
          name: 'model',
          rows: [
            {
              key: 'ridership',
              values: { A: goal(1), B: goal(2), C: goal(3) },
              changes: {},
              flats: {},
              best: ['C'],
            },
          ],
        },
        {
          name: 'goals_that_differ',
          rows: [
            {
              key: 'cost_bike_chf',
              values: { A: goal(0.6), B: goal(0.6), C: goal(0.9) },
              changes: {},
              flats: {},
              best: [],
            },
          ],
        },
      ],
    };
    const columns = comparisonColumns(found);
    const groups = tableGroups(found, columns, false);
    expect(groups.map((group) => group.title)).toEqual([
      'Simulated travellers',
      "Pricing model's result",
      'Pricing goals that differ',
    ]);
    const model = groups[1]?.rows[0];
    expect(model?.cells.map((cell) => cell.text)).toEqual(['—', '1', '2', '3']);
    expect(model?.cells.map((cell) => cell.best)).toEqual([false, false, false, true]);
    const goals = groups[2]?.rows[0];
    expect(goals?.cells.map((cell) => [cell.text, cell.bold])).toEqual([
      ['—', false],
      ['0.60 CHF', false],
      ['0.60 CHF', false],
      ['0.90 CHF', true],
    ]);
    const car = groups[0]?.rows[0];
    expect(car?.cells.map((cell) => cell.text)).toEqual(['—', '50 %', '30 %', '40 %']);
  });

  it('names and formats the fare, the parking fee and the options shown as the goals form does', () => {
    const input = (value: number, unit: string): ResultNumber => ({
      value,
      unit,
      source: 'input',
      group: 'headline',
    });
    const goalRow = (key: string, a: number, b: number, unit: string) => ({
      key,
      values: { A: input(a, unit), B: input(b, unit) },
      changes: {},
      flats: {},
      best: [],
    });
    const found: Comparison = {
      ...comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8] }),
      versions: ['A', 'B'].map((letter) => ({
        id: `geneva-3km.v1.${letter}`,
        letter,
        name: `Version ${letter}`,
        origin: 'day' as const,
        date: '2025-03-10',
        every: 60,
        slotPresent: true,
        slotState: 'priced' as const,
        levelPercent: 100,
        nearestSlots: { before: null, after: null },
        dayLine: [],
        goals: {},
        flatReference: 'f',
        packageCommit: null,
        packageFingerprint: '',
        simulations: [],
        solveKey: letter,
      })),
      flatReferences: [reference('f', { letters: ['A', 'B'] })],
      groups: [
        {
          name: 'goals_that_differ',
          rows: [
            goalRow('pt_fare_chf', 2, 3.5, 'chf'),
            goalRow('car_parking_fee_chf', 2.8, 6, 'chf'),
            goalRow('max_displayed_options', 10, 5, 'none'),
          ],
        },
      ],
    };
    const [goals] = tableGroups(found, comparisonColumns(found), false);
    expect(
      goals?.rows.map((row) => [row.label, row.unit, ...row.cells.map((cell) => cell.text)]),
    ).toEqual([
      ['Public transport fare', 'CHF', '—', '2.00 CHF', '3.50 CHF'],
      ['Car parking fee', 'CHF', '—', '2.80 CHF', '6.00 CHF'],
      ['Bike options shown per hub pair', null, '—', '10', '5'],
    ]);
    expect(goals?.rows.map((row) => row.cells.map((cell) => cell.csv))).toEqual([
      ['—', '2.00', '3.50'],
      ['—', '2.80', '6.00'],
      ['—', '10', '5'],
    ]);
  });
});

describe('the solver rows', () => {
  it('names every status code as L-3 does, not only optimal, time limit and suboptimal', () => {
    const code = (value: number): ResultNumber => ({
      value,
      unit: 'status',
      source: 'model',
      group: 'advanced',
    });
    const found: Comparison = {
      ...comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8] }),
      versions: ['A', 'B'].map((letter) => ({
        id: `geneva-3km.v1.${letter}`,
        letter,
        name: `Version ${letter}`,
        origin: 'day' as const,
        date: '2025-03-10',
        every: 60,
        slotPresent: true,
        slotState: 'priced' as const,
        levelPercent: 100,
        nearestSlots: { before: null, after: null },
        dayLine: [],
        goals: {},
        flatReference: 'f',
        packageCommit: null,
        packageFingerprint: '',
        simulations: [],
        solveKey: letter,
      })),
      flatReferences: [reference('f', { letters: ['A', 'B'] })],
      groups: [
        {
          name: 'solver',
          rows: [
            {
              key: 'solver_status',
              values: { A: code(11), B: code(0) },
              changes: {},
              flats: {},
              best: [],
            },
          ],
        },
      ],
    };
    const groups = tableGroups(found, comparisonColumns(found), true);
    expect(groups[0]?.rows[0]?.cells.map((cell) => cell.text)).toEqual([
      '—',
      'interrupted',
      'unknown',
    ]);
  });
});

/** B and D: one solve, flat columns of 1.00 and 1.50; their car share against each flat column. */
function identicalOf(changes: { B: number; D: number }, groups: string[][]): Comparison {
  const base = comparisonOf({ A: [0.5, 100, 9], B: [0.3, 90, 8], D: [0.3, 90, 8] });
  const version = (letter: string, flatReference: string) => ({
    id: `geneva-3km.v1.${letter}`,
    letter,
    name: `Version ${letter}`,
    origin: 'day' as const,
    date: '2025-03-10',
    every: 60,
    slotPresent: true,
    slotState: 'priced' as const,
    levelPercent: 100,
    nearestSlots: { before: null, after: null },
    dayLine: [],
    goals: {},
    flatReference,
    packageCommit: null,
    packageFingerprint: 'fp',
    simulations: [],
    solveKey: 'same',
  });
  const [simulated] = base.groups;
  return {
    ...base,
    versions: [version('B', 'f1'), version('D', 'f2')],
    flatReferences: [
      { ...reference('f1', { letters: ['B'] }), flatPrice: 1 },
      { ...reference('f2', { letters: ['D'] }), flatPrice: 1.5 },
    ],
    pairDifferences: { a: 'B', b: 'D', pairs: [] },
    identicalSolves: groups,
    groups: [
      {
        name: 'simulated',
        rows: (simulated?.rows ?? []).map((row) =>
          row.key === 'share_car'
            ? {
                ...row,
                changes: { B: sim(changes.B, 'share_points'), D: sim(changes.D, 'share_points') },
              }
            : row,
        ),
      },
    ],
  };
}

describe('the insight title of versions with the same result', () => {
  it('says what the flat price moves', () => {
    const title = insightTitle(identicalOf({ B: -4, D: -6 }, [['B', 'D']]));
    expect(title).toBe(
      'At 08:30, versions B and D have the same prices; against a flat price of 1.50 instead of 1.00, their simulated car share is 6 pts lower instead of 4',
    );
  });

  it('says higher by the sign and names the earlier direction when it differs', () => {
    expect(identicalInsightTitle(identicalOf({ B: -4, D: 2 }, [['B', 'D']]), 'B', 'D')).toBe(
      'At 08:30, versions B and D have the same prices; against a flat price of 1.50 instead of 1.00, their simulated car share is 2 pts higher instead of 4 lower',
    );
    expect(identicalInsightTitle(identicalOf({ B: 3, D: 1 }, [['B', 'D']]), 'B', 'D')).toBe(
      'At 08:30, versions B and D have the same prices; against a flat price of 1.50 instead of 1.00, their simulated car share is 1 pt higher instead of 3',
    );
  });

  it('uses the first two letters of the first group when it does not hold both compared versions', () => {
    const found = identicalOf({ B: -4, D: -6 }, [['B', 'D']]);
    const title = insightTitle({ ...found, pairDifferences: { a: 'A', b: 'B', pairs: [] } });
    expect(title.startsWith('At 08:30, versions B and D have the same prices;')).toBe(true);
  });

  it('leaves the other title unchanged without a group', () => {
    expect(insightTitle(identicalOf({ B: -4, D: -6 }, []))).toMatch(
      /^At 08:30, in the simulation, /,
    );
  });
});

const money = (value: number): ResultNumber => ({
  value,
  unit: 'chf_per_bike_leg',
  source: 'derived',
  group: 'headline',
});
const pair = (over: Partial<PairDifference> = {}): PairDifference => ({
  originHub: 'H4',
  destinationHub: 'H9',
  meanPriceA: money(0.95),
  meanPriceB: money(1.1),
  priceDifference: money(0.15),
  travellersA: money(1234.4),
  travellersB: money(2100),
  travellersDifference: money(865.6),
  ...over,
});

describe('where prices differ', () => {
  it('words the heading, the caption and the sentence of an identical result', () => {
    expect(differencesHeading('B', 'C')).toBe(
      'Hub pairs where the mean bike price differs most: Version C \u2212 Version B',
    );
    expect(DIFFERENCES_CAPTION).toBe(
      "Mean price per bike ride on the pair, weighted by the model's bike rides: a difference mixes a change of price with a change of who rides. Computed from the model's flows.",
    );
    expect(identicalResultSentence('B', 'D')).toBe(
      'Versions B and D have the same pricing model result: no hub pair price differs.',
    );
    expect(differenceHeaders('B', 'C').priceB).toBe('Mean bike price in C (CHF per ride)');
  });

  it('reads a row with hub names, an arrow by the sign and grouped travellers', () => {
    const labels = new Map([['H4', 'H4 Plainpalais']]);
    expect(differenceRow(pair(), labels)).toEqual({
      key: 'H4>H9',
      fromTo: 'H4 Plainpalais → H9',
      priceA: '0.95',
      priceB: '1.10',
      difference: '▲ 0.15',
      travellers: '1 234 → 2 100',
    });
    expect(differenceRow(pair({ priceDifference: money(-0.2) }), labels).difference).toBe('▼ 0.20');
    expect(differenceRow(pair({ priceDifference: money(0) }), labels).difference).toBe('0.00');
  });

  it('labels the three measures with letters only', () => {
    expect(compareMeasureLabel('priceDifference', 'B', 'C')).toBe('Mean bike price: C \u2212 B');
    expect(compareMeasureLabel('priceBMinusFlat', 'B', 'C')).toBe(
      'Mean bike price: C \u2212 flat price',
    );
    expect(compareMeasureLabel('ridesStartingDifference', 'B', 'C')).toBe(
      'Bike rides starting: C \u2212 B',
    );
  });

  it('reads a hub value of a measure, null where the hub has none', () => {
    const hub: HubDifference = {
      hubId: 'H4',
      meanPriceA: null,
      meanPriceB: null,
      priceDifference: money(0.1),
      priceBMinusFlat: null,
      ridesStartingA: null,
      ridesStartingB: null,
      ridesStartingDifference: money(-12),
    };
    expect(compareMeasureValue(hub, 'priceDifference')).toBe(0.1);
    expect(compareMeasureValue(hub, 'priceBMinusFlat')).toBeNull();
    expect(compareMeasureValue(hub, 'ridesStartingDifference')).toBe(-12);
  });

  it('words the legend anchors with the unit of the measure', () => {
    expect(compareLegendAnchors('priceDifference', 0.4)).toEqual({
      lower: '\u22120.40 CHF per ride',
      none: '0 CHF per ride',
      higher: '+0.40 CHF per ride',
    });
    expect(compareLegendAnchors('ridesStartingDifference', 1234)).toEqual({
      lower: '\u22121 234 rides',
      none: '0 rides',
      higher: '+1 234 rides',
    });
    expect(compareLegendAnchors('priceBMinusFlat', 0).lower).toBe('\u22120.00 CHF per ride');
    expect(compareLegendAnchors('ridesStartingDifference', 0).higher).toBe('+0 rides');
  });
});

describe('the export fields of the table', () => {
  const versionOf = (letter: string) => ({
    id: `geneva-3km.v1.${letter}`,
    letter,
    name: `Version ${letter}`,
    origin: 'day' as const,
    date: '2025-03-10',
    every: 60,
    slotPresent: true,
    slotState: 'priced' as const,
    levelPercent: 100,
    nearestSlots: { before: null, after: null },
    dayLine: [],
    goals: {},
    flatReference: 'f',
    packageCommit: null,
    packageFingerprint: '',
    simulations: [],
    solveKey: letter,
  });
  const found: Comparison = {
    ...comparisonOf({ A: [0.5, 1234.4, 9], B: [0.3, -90, 8] }),
    versions: [versionOf('A'), versionOf('B')],
    flatReferences: [reference('f', { letters: ['A', 'B'] })],
  };

  it('writes plain figures, units apart and the source of each row', () => {
    const rows = tableGroups(found, comparisonColumns(found), false)[0]?.rows ?? [];
    const car = rows.find((row) => row.key === 'share_car');
    expect(car?.unit).toBe('%');
    expect(car?.source).toBe('simulation');
    expect(car?.cells.map((cell) => cell.csv)).toEqual(['—', '50', '30']);
    const profit = rows.find((row) => row.key === 'profit');
    expect(profit?.unit).toBe('CHF');
    expect(profit?.cells.map((cell) => cell.csv)).toEqual(['—', '1234', '-90']);
    const balance = rows.find((row) => row.key === 'stations_empty_or_full');
    expect(balance?.unit).toBe('stations');
    // The row names no clock time: the slot is the one the comparison shows.
    expect(balance?.label).toBe('Stations empty or full at the end of the slot');
  });

  it('writes the scope line with the instance version and the slot compared', () => {
    expect(compareScopeLine('Geneva 3 km v1', ['2025-03-10', '2025-03-10'], '0830')).toBe(
      'Geneva 3 km v1 · Mon 10 Mar 2025 · 08:30',
    );
  });

  it('leaves the date out of the scope line when the dates differ', () => {
    expect(compareScopeLine('Geneva 3 km v1', ['2025-03-11', '2025-03-15'], '0800')).toBe(
      'Geneva 3 km v1 · 08:00',
    );
  });

  it('keeps a dash as a dash and takes the group source of a row without numbers', () => {
    const empty: Comparison = {
      ...found,
      versions: [versionOf('A')],
      flatReferences: [reference('f', { letters: ['A'] })],
      groups: [
        {
          name: 'derived',
          rows: [{ key: 'profit', values: { A: null }, changes: {}, flats: {}, best: [] }],
        },
        {
          name: 'goals_that_differ',
          rows: [{ key: 'cost_bike_chf', values: { A: null }, changes: {}, flats: {}, best: [] }],
        },
      ],
    };
    const [derived, goals] = tableGroups(empty, comparisonColumns(empty), false);
    expect(derived?.rows[0]?.cells.map((cell) => cell.csv)).toEqual(['—', '—']);
    expect(derived?.rows[0]?.source).toBe('derived');
    expect(goals?.rows[0]?.source).toBe('input');
  });
});

const point = (
  slot: string,
  state: DayLinePoint['state'] = 'priced',
  mean: number | null = 1.2,
  isLast = false,
): DayLinePoint => ({
  slot,
  isLast,
  state,
  meanBikePrice:
    state === 'priced'
      ? { value: mean, unit: 'chf_per_bike_leg', source: 'derived', group: 'headline' }
      : null,
});

const hourly = ['0600', '0700', '0800', '0900', '1000'];

describe('S-5 at a slot', () => {
  it('starts every built title with the slot', () => {
    expect(atSlot('0800', 'In the simulation, Version C has the lowest car share')).toBe(
      'At 08:00, in the simulation, Version C has the lowest car share',
    );
  });

  it('notes versions on different dates, letters and dates in letter order', () => {
    expect(
      differentDatesNote([
        { letter: 'D', date: '2025-03-15' },
        { letter: 'C', date: '2025-03-11' },
      ]),
    ).toBe(
      'Versions C and D are on different dates: Tue 11 Mar 2025 and Sat 15 Mar 2025. The date changes only the timetable the trip options are queried on, not the demand.',
    );
    expect(
      differentDatesNote([
        { letter: 'A', date: '2025-03-11' },
        { letter: 'B', date: '2025-03-11' },
        { letter: 'C', date: '2025-03-15' },
      ]),
    ).toBe(
      'Versions A, B and C are on different dates: Tue 11 Mar 2025, Tue 11 Mar 2025 and Sat 15 Mar 2025. The date changes only the timetable the trip options are queried on, not the demand.',
    );
    expect(
      differentDatesNote([
        { letter: 'C', date: '2025-03-11' },
        { letter: 'D', date: '2025-03-11' },
      ]),
    ).toBeNull();
  });

  it('writes the minutes between two slots', () => {
    expect([15, 30, 60, 120].map(everyText)).toEqual(['15 min', '30 min', '1 h', '2 h']);
    expect(flatLineLabel(1)).toBe('flat price 1.00');
  });

  it('captions the day lines on clock time, a slot not priced named', () => {
    const caption = dayLinesCaption([
      {
        letter: 'D',
        date: '2025-03-15',
        origin: 'day',
        every: 30,
        dayLine: ['0700', '0730', '0800'].map((time) => point(time)),
      },
      {
        letter: 'C',
        date: '2025-03-11',
        origin: 'day',
        every: 60,
        dayLine: hourly.map((time) => point(time, time === '0900' ? 'not_priced' : 'priced')),
      },
    ]);
    expect(caption).toBe(
      'On clock time: C every 1 h from 06:00 to 10:00 (09:00 not priced), D every 30 min from 07:00 to 08:00. The green line is the slot compared below.',
    );
  });

  it('captions a migrated version as an earlier one-period result', () => {
    const caption = dayLinesCaption([
      {
        letter: 'A',
        date: '2025-03-10',
        origin: 'one_period',
        every: 60,
        dayLine: [point('0830')],
      },
      { letter: 'B', date: '2025-03-10', origin: 'day', every: 60, dayLine: [point('0830')] },
    ]);
    expect(caption).toBe(
      'On clock time: A · Earlier one-period result · Mon 10 Mar 2025, B every 1 h from 08:30 to 08:30. The green line is the slot compared below.',
    );
  });

  it('tables the day lines over the union of slot times', () => {
    const table = dayLinesTable([
      {
        letter: 'C',
        date: '2025-03-11',
        origin: 'day',
        every: 60,
        dayLine: [
          point('0700', 'priced', 1.234),
          point('0800', 'not_priced'),
          point('0900', 'not_summarised'),
        ],
      },
      {
        letter: 'D',
        date: '2025-03-15',
        origin: 'day',
        every: 30,
        dayLine: [point('0730', 'priced', null), point('0800', 'priced', 0.9)],
      },
    ]);
    expect(table.headers).toEqual(['Slot', 'C · Tue 11 Mar', 'D · Sat 15 Mar']);
    expect(table.rows).toEqual([
      ['07:00', '1.23', '—'],
      ['07:30', '—', '—'],
      ['08:00', 'not priced', '0.90'],
      ['09:00', 'not computed yet', '—'],
    ]);
    expect(dayLineCell(undefined)).toBe('—');
  });

  it('words a version without the slot with two, one or no nearest slots', () => {
    expect(noSlotSentence('0730', 'C', 60, { before: '0700', after: '0800' })).toBe(
      'No slot at 07:30 in Version C: it prices every 1 h. Its nearest slots are 07:00 and 08:00.',
    );
    expect(noSlotSentence('0530', 'C', 60, { before: null, after: '0600' })).toBe(
      'No slot at 05:30 in Version C: it prices every 1 h. Its nearest slot is 06:00.',
    );
    expect(noSlotSentence('1930', 'C', 60, { before: '1800', after: null })).toBe(
      'No slot at 19:30 in Version C: it prices every 1 h. Its nearest slot is 18:00.',
    );
    expect(notPricedSentence('0900', 'C')).toBe('09:00 is not priced in Version C.');
    expect(compareAtLabel('0700')).toBe('Compare at 07:00');
  });

  it('names the earliest priced slot when the link names none', () => {
    expect(compareNoSlotLine('0600')).toBe(
      'The link names no time slot: this is 06:00, the earliest priced slot of the versions compared. Choose another in the bar above.',
    );
  });
});
