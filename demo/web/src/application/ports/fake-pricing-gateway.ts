import type {
  Comparison,
  ComparisonGroup,
  ComparisonRow,
  HubDifference,
  PairDifference,
  FlatReference,
} from '../../domain/comparison';
import {
  GOAL_NAMES,
  type GoalComparison,
  type GoalName,
  type HubPairResult,
  type HubResult,
  type OptionResult,
  type PackageMetric,
  type PricingResult,
  type ResultNumber,
  type StoredSimulation,
} from '../../domain/pricing-result';
import {
  PRICING_GOAL_NAMES,
  pricingVersionId,
  type PricingChanges,
  type PricingDay,
  type PricingGoalName,
  type PricingGoals,
  type PricingRule,
  type PricingSlot,
  type PricingVersion,
  type PricingVersionSlot,
  type PricingVersionSlots,
  type SlotTravellers,
} from '../../domain/pricing-version';
import {
  isPricedSlot,
  type Day,
  type DayComputeCell,
  type DayComputeRow,
  type DayComputeTime,
  type DayFigures,
  type DayInstanceBuild,
  type DayNumber,
  type DayOption,
  type DaySlot,
  type DaySlotState,
  type OptionalNumber,
} from '../../domain/day';
import type { HubPairSlotPrices } from '../../domain/hub-pair-slot-table';
import type { Showcase } from '../../domain/showcase';
import type { PricingGateway, PricingSlotRunQueued } from './pricing-gateway';

const headlineNumber = (
  value: number,
  unit: string,
  source: ResultNumber['source'],
): ResultNumber => ({
  value,
  unit,
  source,
  group: 'headline',
});

/** A showcase of the fakes' city: two hubs, one pair with bike rides, flat 4 points above. */
export const sampleShowcase: Showcase = {
  pricingVersionId: 'geneva-3km.v1.B',
  slot: '0830',
  date: '2025-03-10',
  instanceVersionId: 'geneva-3km.v1',
  instanceVersionName: 'Geneva 3 km v1',
  letter: 'B',
  markedAt: '2026-11-27T10:00:00Z',
  datasetId: 'geneva-1',
  city: 'Geneva',
  radiusKm: headlineNumber(3, 'km', 'input'),
  carShareFlat: headlineNumber(30, 'points', 'simulation'),
  carShareVersion: headlineNumber(26, 'points', 'simulation'),
  carShareDifference: headlineNumber(4, 'points', 'simulation'),
  flatPrice: headlineNumber(1, 'chf_per_ride', 'input'),
  rule: { id: 'balanced_score', version: 1, current: true },
  studyCircle: { centre: { lat: 46.2, lon: 6.14 }, radiusM: 3000 },
  hubs: [
    {
      id: 'H1',
      lat: 46.2,
      lon: 6.13,
      outline: [
        [6.129, 46.199],
        [6.131, 46.199],
        [6.131, 46.201],
        [6.129, 46.199],
      ],
    },
    { id: 'H2', lat: 46.21, lon: 6.15, outline: null },
  ],
  hubPairs: [
    {
      originHub: 'H1',
      destinationHub: 'H2',
      origin: { lat: 46.2, lon: 6.13 },
      destination: { lat: 46.21, lon: 6.15 },
      meanBikePrice: headlineNumber(0.75, 'chf_per_bike_leg', 'derived'),
      bikeRides: headlineNumber(8, 'bike_rides', 'derived'),
    },
    {
      originHub: 'H2',
      destinationHub: 'H1',
      origin: { lat: 46.21, lon: 6.15 },
      destination: { lat: 46.2, lon: 6.13 },
      meanBikePrice: headlineNumber(1.1, 'chf_per_bike_leg', 'derived'),
      bikeRides: headlineNumber(3, 'bike_rides', 'derived'),
    },
  ],
};

export const samplePricingGoals: PricingGoals = {
  cost_bike_chf: 0.6,
  lowest_price_chf: 0.6,
  ridership_weight: 8,
  station_balance_weight: 0.5,
  pt_fare_chf: 2,
  car_parking_fee_chf: 2.8,
  max_displayed_options: 10,
  flat_price_per_ride_chf: 1,
  pt_fare_intermodal_chf: null,
};

const AMOUNT_NAMES: Readonly<Record<string, string>> = {
  cost_bike_chf: 'Cost of one ride',
  lowest_price_chf: 'Lowest price of a ride',
  ridership_weight: 'Ridership weight',
  station_balance_weight: 'Station balance weight',
  pt_fare_chf: 'Public transport fare',
  car_parking_fee_chf: 'Car parking fee',
  flat_price_per_ride_chf: 'Flat price per ride',
};

/** The rules the API reports: every amount 0 or more, bike options shown at least 1. */
export function pricingRulesOf(goals: PricingGoals): PricingRule[] {
  const amounts = Object.entries(AMOUNT_NAMES).map(([field, name]) => {
    const value = goals[field as PricingGoalName];
    return {
      rule: `${field}_zero_or_more`,
      field,
      passed: value >= 0,
      message: `${name} must be 0 or more: now ${String(value)}`,
    };
  });
  const options = goals.max_displayed_options;
  const intermodal = goals.pt_fare_intermodal_chf ?? null;
  return [
    ...amounts,
    {
      rule: 'options_shown_at_least_1',
      field: 'max_displayed_options',
      passed: options >= 1,
      message: `Bike options shown per hub pair must be at least 1: now ${String(options)}`,
    },
    // Checked only when it is set, as the API does.
    ...(intermodal === null
      ? []
      : [
          {
            rule: 'pt_fare_intermodal_chf_zero_or_more',
            field: 'pt_fare_intermodal_chf',
            passed: intermodal >= 0,
            message: `Integrated bike + public transport fare must be 0 or more: now ${String(intermodal)}`,
          },
        ]),
  ];
}

/** The sample instance version's travellers at 100 %: its baseline, 10 to 70 per hub pair, 72 240 in all. */
export const SAMPLE_TRAVELLERS: SlotTravellers = { perPairLow: 10, perPairHigh: 70, total: 72240 };

const scaled = (value: number, level: number): number => Math.floor((value * level + 50) / 100);

/** The sample's travellers at a level, as the API computes them: rounded half up, at least 1 per hub pair. */
export function sampleSlotTravellers(level: number): SlotTravellers {
  return {
    perPairLow: Math.max(1, scaled(SAMPLE_TRAVELLERS.perPairLow, level)),
    perPairHigh: Math.max(1, scaled(SAMPLE_TRAVELLERS.perPairHigh, level)),
    total: SAMPLE_TRAVELLERS.total === null ? null : scaled(SAMPLE_TRAVELLERS.total, level),
  };
}

const minutesOf = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(2, 4));
const timeOf = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;

/**
 * The slots of a day as the API derives them: from `from` by `every` minutes up to the last time
 * not after `to` (one slot when `to` is not after `from`: the fake never refuses), each at
 * `levelAt(time)` with the sample's travellers at that level.
 */
export function sampleDaySlots(
  day: Pick<PricingDay, 'from' | 'to' | 'every'>,
  levelAt: (time: string) => number = () => 100,
): PricingSlot[] {
  const start = minutesOf(day.from);
  const end = Math.max(minutesOf(day.to), start);
  const times: string[] = [];
  for (let at = start; at <= end; at += day.every) times.push(timeOf(at));
  return times.map((slot, index) => {
    const level = levelAt(slot);
    return {
      slot,
      level,
      isLast: index === times.length - 1,
      travellers: sampleSlotTravellers(level),
    };
  });
}

/** A draft of the sample instance version, its goals the defaults (or `goals` on top of them). */
export function samplePricingDraft(
  overrides: Partial<Omit<PricingVersion, 'goals'>> & { goals?: Partial<PricingGoals> } = {},
): PricingVersion {
  const { goals: changed, ...rest } = overrides;
  const goals = { ...samplePricingGoals, ...changed };
  return {
    id: 'geneva-3km.v1.D',
    instanceVersionId: 'geneva-3km.v1',
    letter: 'D',
    name: 'Version D',
    status: 'draft',
    state: 'draft',
    basedOnId: null,
    runId: null,
    dayRunId: null,
    keptFrom: { id: 'geneva-3km.v1.C', letter: 'C' },
    goals,
    // A version priced as the one period: the traveller view offers it.
    day: { date: '2025-03-10', from: '0830', to: '0830', every: 60 },
    origin: 'one_period',
    slots: [{ slot: '0830', level: 100, isLast: true, travellers: SAMPLE_TRAVELLERS }],
    rules: pricingRulesOf(goals),
    lastDurationS: null,
    slotsEnded: null,
    slotsPriced: 0,
    slotsTotal: 1,
    ...rest,
  };
}

/** The sealed version with its result: what a finished run leaves. */
export function sampleSealedPricing(
  overrides: Partial<Omit<PricingVersion, 'goals'>> & { goals?: Partial<PricingGoals> } = {},
): PricingVersion {
  return samplePricingDraft({
    id: 'geneva-3km.v1.A',
    letter: 'A',
    name: 'Version A',
    status: 'sealed',
    state: 'result',
    keptFrom: null,
    slotsPriced: 1,
    ...overrides,
  });
}

/**
 * A sealed day version of three slots, 08:30 to 10:30, with its result. The API's `result` and
 * `result · {n} of {N}` both read `state: 'result'` in the web model.
 */
export function sampleDayPricing(
  overrides: Partial<Omit<PricingVersion, 'goals'>> & { goals?: Partial<PricingGoals> } = {},
): PricingVersion {
  const day = { date: '2025-03-10', from: '0830', to: '1030', every: 60 };
  const slots = sampleDaySlots(day);
  return sampleSealedPricing({
    day,
    origin: 'day',
    slots,
    slotsPriced: slots.length,
    slotsTotal: slots.length,
    ...overrides,
  });
}

/** The mean bike price the fake answers for a priced slot. */
export const SAMPLE_MEAN_BIKE_PRICE = {
  value: 1.2,
  unit: 'chf_per_bike_leg',
  source: 'derived',
} as const;

/**
 * The `GET …/slots` answer of a version: each slot done and priced with the sample mean bike
 * price once the version is a result, else waiting, with the changes given per `HHMM` on top.
 */
export function sampleVersionSlots(
  version: PricingVersion,
  changes: Readonly<Record<string, Partial<PricingVersionSlot>>> = {},
): PricingVersionSlots {
  const priced = version.state === 'result';
  return {
    state: version.state,
    queuePosition: null,
    slotsEnded: version.slotsEnded,
    slotsPriced: version.slotsPriced,
    slotsTotal: version.slotsTotal,
    slots: version.slots.map((item) => ({
      slot: item.slot,
      level: item.level,
      isLast: item.isLast,
      state: priced ? 'done' : 'waiting',
      priced,
      currentStep: null,
      runId: version.runId,
      failure: null,
      meanBikePrice: priced ? SAMPLE_MEAN_BIKE_PRICE : null,
      ...changes[item.slot],
    })),
  };
}

const n = (
  value: number,
  source: ResultNumber['source'],
  unit: string,
  group: ResultNumber['group'] = 'headline',
): ResultNumber => ({ value, unit, source, group });

const simulation = (value: number, unit: string) => n(value, 'simulation', unit);

function goal(unit: string, model: number | null, version: number, flat: number): GoalComparison {
  return {
    model: model === null ? null : n(model, 'model', unit),
    modelPrices: simulation(version, unit),
    flat: simulation(flat, unit),
    change: simulation(version - flat, unit),
  };
}

/** Every metric of the package's summary, in its order. */
export function samplePackageMetrics(): PackageMetric[] {
  const rows: readonly (readonly [string, number, string])[] = [
    ['Solution Time (s)', 6.77, 'seconds'],
    ['Obj Value', 142805.26, 'objective'],
    ['Gap (%)', 0, 'percent'],
    ['Approximated Profit', 19009.52, 'package_money'],
    ['Profit', 31772.66, 'package_money'],
    ['Revenue', 94631.28, 'package_money'],
    ['Relaxation Difference max', 0, 'chf'],
    ['Relaxation Difference min', -24.5953, 'chf'],
    ['z_max', 59.98, 'chf'],
    ['z_min', 0, 'chf'],
    ['p_max', 1.7351, 'chf_per_bike_leg'],
    ['p_min', 0.65, 'chf_per_bike_leg'],
    ['Number of OD Pairs', 20149, 'hub_pairs'],
    ['Total Demand', 802417, 'travellers'],
    ['Total Flow (Car)', 656697.55, 'travellers'],
    ['Total Flow (PT Only)', 127996.13, 'travellers'],
    ['Total Flow (Multimodal)', 17713.25, 'travellers'],
    ['Avg Bike Price (for all offered arcs)', 0.7574, 'chf_per_bike_leg'],
    ['Avg Bike Price (Multimodal, Flow ≥ 1)', 0.8314, 'chf_per_bike_leg'],
    ['Avg Number of Transfers (PT Only)', 4.4623, 'minutes'],
    ['Avg Number of Transfers (Multimodal)', 4.0242, 'minutes'],
    ['Total PT Only Arcs', 45297, 'options'],
    ['Used PT Only Arcs (Flow >= 1)', 3262, 'options'],
    ['Total Multimodal Arcs', 94968, 'options'],
    ['Used Multimodal Arcs (Flow >= 1)', 867, 'options'],
    ['PT Only Arcs Usage Ratio', 0.0233, 'ratio'],
    ['Multimodal Arcs Usage Ratio', 0.0062, 'ratio'],
  ];
  return rows.map(([name, value, unit]) => ({
    name,
    number: { value, unit, source: 'package_summary', group: 'advanced' },
  }));
}

/** A stored result in which the version's prices take fewer travellers to the car than the flat price. */
export function samplePricingResult(overrides: Partial<PricingResult> = {}): PricingResult {
  const empty: GoalComparison = { model: null, modelPrices: null, flat: null, change: null };
  const goals = Object.fromEntries(GOAL_NAMES.map((name) => [name, empty])) as Record<
    GoalName,
    GoalComparison
  >;
  Object.assign(goals, {
    profit: goal('chf', null, 4175.4, 3900.2),
    ridership: goal('travellers', 12281, 12000, 11000),
    stations_empty: goal('stations', null, 10, 12),
    stations_full: goal('stations', null, 12, 14),
    mean_bike_price: goal('chf_per_bike_leg', null, 0.945, 1),
  });
  const outcome = (
    car: number,
    ptOnly: number,
    ptBike: number,
    displaced: number,
    bikeRides: number,
    revenue: number,
    cost: number,
  ) => ({
    ruleId: 'balanced-score',
    ruleVersion: 1,
    ruleCurrent: true,
    ruleParameters: { price_weight: 0.5, time_weight: 0.5 },
    travellers: { car, ptOnly, ptBike },
    bikeRides: simulation(bikeRides, 'bike_rides'),
    revenue: simulation(revenue, 'chf'),
    cost: simulation(cost, 'chf'),
    displaced,
    unserved: 0,
    createdAt: '2026-11-10T09:00:00+00:00',
  });
  const advancedNumber = (value: number, unit: string, source: ResultNumber['source'] = 'model') =>
    n(value, source, unit, 'advanced');
  return {
    pricingVersionId: 'geneva-3km.v1.A',
    slot: '0830',
    date: '2025-03-10',
    slotDefaulted: false,
    slotNotPriced: null,
    simulations: {
      modelPrices: outcome(30000, 30000, 12240, 1240, 12000, 11544.4, 7369),
      flat: outcome(33000, 28000, 11240, 2115, 11000, 11269.2, 7369),
    },
    modelSplit: { car: 31000, ptOnly: 29000, ptBike: 12240 },
    goals,
    hubPairsWithRoutes: 1650,
    headline: {
      profit: n(4175, 'derived', 'chf'),
      revenue: n(11544, 'derived', 'chf'),
      cost: n(7369, 'derived', 'chf'),
      bike_price_min: n(0.4, 'model', 'chf_per_bike_leg'),
      bike_price_max: n(2.1, 'model', 'chf_per_bike_leg'),
      mean_bike_price: n(0.94, 'derived', 'chf_per_bike_leg'),
      rides_under_cost: n(4667, 'derived', 'bike_rides'),
      rides_under_cost_share: n(0.38, 'derived', 'share'),
      stations_empty_end: n(10, 'derived', 'stations'),
      stations_full_end: n(12, 'derived', 'stations'),
      stations_empty_start: n(3, 'input', 'stations'),
      stations_full_start: n(4, 'input', 'stations'),
    },
    advanced: {
      solverStatusName: 'OPTIMAL',
      numbers: {
        solver_status: advancedNumber(2, 'status'),
        objective_value: advancedNumber(23456.4, 'objective'),
        objective_term_ridership: advancedNumber(98248, 'objective', 'derived'),
        objective_term_revenue: advancedNumber(11544, 'chf', 'derived'),
        objective_term_cost: advancedNumber(7369, 'chf', 'derived'),
        objective_term_station_balance: advancedNumber(-120.4, 'objective', 'derived'),
        gap_pct: advancedNumber(0.5, 'percent'),
        solution_time_s: advancedNumber(12.34, 's'),
        solution_count: advancedNumber(3, 'solutions'),
        time_limit_reached: advancedNumber(0, 'flag'),
        package_avg_bike_price_multimodal: advancedNumber(0.94, 'chf', 'package_summary'),
        package_avg_bike_price_offered: advancedNumber(1.02, 'chf', 'package_summary'),
        parameter_cost_bike: advancedNumber(0.6, 'chf', 'input'),
        parameter_P_bar: advancedNumber(0.6, 'chf', 'input'),
        parameter_ridership_weight: advancedNumber(8, 'weight', 'input'),
        parameter_theta: advancedNumber(0.5, 'weight', 'input'),
        parameter_pt_price: advancedNumber(2, 'chf', 'input'),
        parameter_parking_fee: advancedNumber(2.8, 'chf', 'input'),
        parameter_max_displayed_alternatives: advancedNumber(10, 'options', 'input'),
      },
      packageMetrics: samplePackageMetrics(),
    },
    coefficients: {
      ASC_PT: advancedNumber(-0.756, 'coefficient', 'input'),
      ASC_CAR: advancedNumber(0, 'coefficient', 'input'),
      B_TIME: null,
    },
    provenance: {
      packageVersion: '0.4.2',
      packageCommit: '0123456789abcdef0123456789abcdef01234567',
      packageFingerprint: '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809',
      packageDirty: false,
      gurobiVersion: '12.0.1',
      licenceKind: 'full',
      demonstratorVersion: '0.1.0',
      timetableOperator: 'tpg',
      timetableValidFrom: '2024-12-15',
      timetableValidTo: '2025-12-13',
      routingDate: '2025-03-10',
      routingTime: '08:30:00',
      routingDateProvisional: true,
      bikeStationsSourceUrl: 'https://stables.donkey.bike/api/public/gbfs/2/donkey_ge/gbfs.json',
      bikeStationsFetchedAt: '2026-11-10T00:00:00+00:00',
      simulations: [
        {
          priceScheme: 'model_prices',
          ruleId: 'balanced-score',
          ruleVersion: 1,
          createdAt: '2026-11-10T09:00:00+00:00',
        },
        {
          priceScheme: 'flat',
          ruleId: 'balanced-score',
          ruleVersion: 1,
          createdAt: '2026-11-10T09:00:00+00:00',
        },
      ],
    },
    ...overrides,
  };
}

/** The stored simulations of the sample version: the current rule's pair, and with `earlier` an older pair. */
export function sampleStoredSimulations(earlier = false): StoredSimulation[] {
  const make = (
    priceScheme: StoredSimulation['priceScheme'],
    ruleVersion: number,
    ruleCurrent: boolean,
    parameters: Record<string, number>,
    createdAt: string,
  ): StoredSimulation => ({
    slot: '0830',
    priceScheme,
    ruleId: 'balanced-score',
    ruleVersion,
    ruleParameters: parameters,
    ruleCurrent,
    createdAt,
  });
  const current = { price_weight: 0.5, time_weight: 0.5 };
  return [
    ...(earlier
      ? [
          make(
            'model_prices',
            0,
            false,
            { price_weight: 1, time_weight: 0 },
            '2026-11-09T09:00:00+00:00',
          ),
          make('flat', 0, false, { price_weight: 1, time_weight: 0 }, '2026-11-09T09:00:00+00:00'),
        ]
      : []),
    make('model_prices', 1, true, current, '2026-11-10T09:00:00+00:00'),
    make('flat', 1, true, current, '2026-11-10T09:00:00+00:00'),
  ];
}

const leg = (
  mode: string,
  line: string | null,
  fromPlace: string | null,
  toPlace: string | null,
  durationS: number,
) => ({ mode, line, fromPlace, toPlace, durationS });

function sampleOption(
  arcId: string,
  price: number | null,
  riders: number | null,
  minutes: number,
  legs: OptionResult['legs'],
): OptionResult {
  return {
    arcId,
    mode: 'pt_bike',
    legs,
    duration: n(minutes * 60, 'trip_planner', 's', 'advanced'),
    bikeLegs: n(1, 'input', 'bike_legs', 'advanced'),
    bikePrice: price === null ? null : n(price, 'model', 'chf_per_bike_leg', 'advanced'),
    riders: riders === null ? null : n(riders, 'model', 'travellers', 'advanced'),
  };
}

const travellers = (car: number, ptOnly: number, ptBike: number) => ({ car, ptOnly, ptBike });

/** Three pairs, one of each row state: priced (three options), no bike rides, none offered. */
export function sampleHubPairResults(): HubPairResult[] {
  const price = (value: number) => n(value, 'derived', 'chf_per_bike_leg', 'advanced');
  return [
    {
      originHub: 'H4',
      destinationHub: 'H9',
      meanBikePrice: price(0.95),
      minBikePrice: n(0.6, 'model', 'chf_per_bike_leg', 'advanced'),
      maxBikePrice: n(1.4, 'model', 'chf_per_bike_leg', 'advanced'),
      travellers: travellers(310.4, 220, 41.6),
      options: [
        sampleOption('H4-H9-a', 1.4, 3.2, 14, [
          leg('FOOT', null, 'Start', 'Plainpalais', 60),
          leg('TRAM', '12', 'Plainpalais', 'Rive', 420),
          leg('BICYCLE', null, 'Rive', 'Eaux-Vives', 300),
        ]),
        sampleOption('H4-H9-b', 0.6, 30.8, 12, [
          leg('BUS', '1', 'Plainpalais', 'Cornavin', 300),
          leg('BICYCLE', null, 'Cornavin', 'Eaux-Vives', 400),
        ]),
        sampleOption('H4-H9-c', 0.9, 7.6, 16, [leg('BICYCLE', null, 'Plainpalais', 'Rive', 900)]),
      ],
    },
    {
      originHub: 'H9',
      destinationHub: 'H4',
      meanBikePrice: null,
      minBikePrice: n(0.7, 'model', 'chf_per_bike_leg', 'advanced'),
      maxBikePrice: n(1.2, 'model', 'chf_per_bike_leg', 'advanced'),
      travellers: travellers(120, 80, 0),
      options: [
        sampleOption('H9-H4-a', 0.7, 0, 15, [leg('TRAM', '12', 'Rive', 'Plainpalais', 500)]),
      ],
    },
    {
      originHub: 'H9',
      destinationHub: 'H12',
      meanBikePrice: null,
      minBikePrice: null,
      maxBikePrice: null,
      travellers: travellers(60, 40, 0),
      options: [sampleOption('H9-H12-a', null, null, 20, [])],
    },
  ];
}

export function sampleHubResults(): HubResult[] {
  const rides = (value: number) => n(value, 'derived', 'bike_rides', 'advanced');
  return [
    {
      hubId: 'H4',
      label: 'H4 Plainpalais',
      lat: 46.198,
      lon: 6.139,
      ridesStarting: rides(42),
      ridesEnding: rides(10),
      meanBikePrice: n(0.95, 'derived', 'chf_per_bike_leg', 'advanced'),
    },
    {
      hubId: 'H9',
      label: 'H9 Eaux-Vives',
      lat: 46.2,
      lon: 6.16,
      ridesStarting: rides(8),
      ridesEnding: rides(36),
      meanBikePrice: null,
    },
    {
      hubId: 'H12',
      label: 'H12 Cornavin',
      lat: 46.21,
      lon: 6.142,
      ridesStarting: rides(0),
      ridesEnding: rides(4),
      meanBikePrice: null,
    },
  ];
}

/** What a fake comparison varies per version id: the package commit and the rule of its simulations. */
export interface FakeComparisonDetails {
  /** The package commit of a version's solve; `aaaaaaa0000` for the others, null for none. */
  readonly commits?: Readonly<Record<string, string | null>>;
  /** The package fingerprint of a version's solve; `fingerprint` for the others. */
  readonly fingerprints?: Readonly<Record<string, string>>;
  /** Versions whose simulations used an older rule, with its version number. */
  readonly olderRule?: Readonly<Record<string, number>>;
  /** The hub pairs of the difference table, largest first; a few over the sample hubs by default. */
  readonly pairDifferences?: readonly PairDifference[];
  /** Letters of versions sharing one stored solve; none by default. */
  readonly identicalSolves?: readonly (readonly string[])[];
  /** The slots (`HHMM`) a version has but did not price, by version id; none by default. */
  readonly notPriced?: Readonly<Record<string, readonly string[]>>;
}

/** A hub pair's figures in the two compared versions: `a` at `priceA`, `b` at `priceB`. */
export function samplePairDifference(
  originHub: string,
  destinationHub: string,
  priceA: number,
  priceB: number,
  travellersA = 100,
  travellersB = 120,
): PairDifference {
  const money = (value: number) => n(value, 'derived', 'chf_per_bike_leg');
  const people = (value: number) => n(value, 'model', 'travellers');
  return {
    originHub,
    destinationHub,
    meanPriceA: money(priceA),
    meanPriceB: money(priceB),
    priceDifference: money(priceB - priceA),
    travellersA: people(travellersA),
    travellersB: people(travellersB),
    travellersDifference: people(travellersB - travellersA),
  };
}

const sim = (value: number, unit: string): ResultNumber => n(value, 'simulation', unit);

/**
 * A comparison of finished versions in the shape of the API's: the figures follow the letter
 * (A has the highest car share, each later letter 8 points less), flat columns are one per
 * (flat price, fare, parking fee, cost of one ride, rule), `best` is the lowest or highest per row.
 */
export function fakeComparison(
  versions: readonly PricingVersion[],
  details: FakeComparisonDetails = {},
  period: string | null = null,
): Comparison {
  const all = [...versions].sort((a, b) => a.letter.localeCompare(b.letter));
  const pricedTimes = (version: PricingVersion) =>
    version.slots
      .map((item) => item.slot)
      .filter((time) => !(details.notPriced?.[version.id] ?? []).includes(time))
      .sort();
  // The time asked, or the earliest priced slot of the versions: as the API answers it.
  const slot = period ?? all.flatMap(pricedTimes).sort().at(0) ?? '0830';
  const sorted = all.filter((version) => pricedTimes(version).includes(slot));
  const letters = sorted.map((version) => version.letter);
  const older = (version: PricingVersion) => details.olderRule?.[version.id];
  const referenceId = (version: PricingVersion) =>
    [
      version.goals.flat_price_per_ride_chf,
      version.goals.pt_fare_chf,
      version.goals.car_parking_fee_chf,
      version.goals.cost_bike_chf,
      older(version) ?? 'current',
    ].join('|');
  const referenceIds = [...new Set(sorted.map(referenceId))];
  const flatReferences: FlatReference[] = referenceIds.map((id) => {
    const served = sorted.filter((version) => referenceId(version) === id);
    const [first] = served as [PricingVersion, ...PricingVersion[]];
    return {
      id,
      letters: served.map((version) => version.letter),
      flatPrice: first.goals.flat_price_per_ride_chf,
      fare: first.goals.pt_fare_chf,
      parkingFee: first.goals.car_parking_fee_chf,
      costBike: first.goals.cost_bike_chf,
      ruleCurrent: older(first) === undefined,
      ruleVersion: older(first) ?? 2,
    };
  });
  const at = (letter: string) => letter.charCodeAt(0) - 'A'.charCodeAt(0);
  const best = (values: Record<string, number>, direction: 'lowest' | 'highest') => {
    const list = Object.values(values);
    const target = direction === 'lowest' ? Math.min(...list) : Math.max(...list);
    return list.every((value) => value === target)
      ? []
      : Object.keys(values).filter((letter) => values[letter] === target);
  };
  /** The simulated rows: the unit, the flat value, the value of a letter and which end is best. */
  const simulatedSpecs: readonly (readonly [
    string,
    string,
    number,
    (k: number) => number,
    'lowest' | 'highest' | null,
  ])[] = [
    ['share_car', 'share', 0.55, (k) => 0.5 - 0.08 * k, 'lowest'],
    ['share_pt_only', 'share', 0.3, () => 0.3, null],
    ['share_pt_bike', 'share', 0.15, (k) => 0.2 + 0.08 * k, null],
    ['ridership', 'travellers', 11000, (k) => 12000 + 500 * k, 'highest'],
    ['profit', 'chf', 3900, (k) => 4000 + (k % 2 === 0 ? 100 : 300) * (k + 1), 'highest'],
    ['mean_bike_price', 'chf_per_bike_leg', 1, (k) => 1 - 0.05 * k, null],
    ['stations_empty_or_full', 'stations', 26, (k) => 22 - 2 * k, 'lowest'],
    ['displaced', 'travellers', 45, (k) => 40 + k, null],
  ];
  const simulatedRows: ComparisonRow[] = simulatedSpecs.map(([key, unit, flat, own, direction]) => {
    const shares = unit === 'share';
    const values = Object.fromEntries(letters.map((letter) => [letter, own(at(letter))]));
    return {
      key,
      values: Object.fromEntries(
        Object.entries(values).map(([letter, value]) => [letter, sim(value, unit)]),
      ),
      changes: Object.fromEntries(
        Object.entries(values).map(([letter, value]) => [
          letter,
          sim((value - flat) * (shares ? 100 : 1), shares ? 'share_points' : unit),
        ]),
      ),
      flats: Object.fromEntries(referenceIds.map((id) => [id, sim(flat, unit)])),
      best: direction === null ? [] : best(values, direction),
    };
  });
  const model = (value: number, unit: string, group: ResultNumber['group'] = 'headline') =>
    n(value, 'model', unit, group);
  const modelRow = (key: string, make: (letter: string) => ResultNumber): ComparisonRow => {
    const values = Object.fromEntries(letters.map((letter) => [letter, make(letter)]));
    const numeric = Object.fromEntries(
      Object.entries(values).map(([letter, item]) => [letter, item.value]),
    );
    return {
      key,
      values,
      changes: {},
      flats: {},
      best: key === 'ridership' ? best(numeric, 'highest') : [],
    };
  };
  const goalNumber = (version: PricingVersion, name: PricingGoalName): ResultNumber =>
    n(version.goals[name], 'input', name.endsWith('_chf') ? 'chf' : 'none');
  const goalRows: ComparisonRow[] = (
    [
      'cost_bike_chf',
      'lowest_price_chf',
      'ridership_weight',
      'station_balance_weight',
      'pt_fare_chf',
      'car_parking_fee_chf',
      'max_displayed_options',
      'flat_price_per_ride_chf',
    ] as const
  )
    .filter((name) => new Set(sorted.map((version) => version.goals[name])).size > 1)
    .map((name) => ({
      key: name,
      values: Object.fromEntries(
        sorted.map((version) => [version.letter, goalNumber(version, name)]),
      ),
      changes: {},
      flats: {},
      best: [],
    }));
  const plain = modelRow;
  const groups: ComparisonGroup[] = [
    { name: 'simulated', rows: simulatedRows },
    {
      name: 'model',
      rows: [
        plain('share_car', (letter) => model(0.45 - 0.05 * at(letter), 'share')),
        plain('share_pt_only', () => model(0.3, 'share')),
        plain('share_pt_bike', (letter) => model(0.25 + 0.05 * at(letter), 'share')),
        plain('ridership', (letter) => model(12281 + 100 * at(letter), 'travellers')),
        plain('bike_price_min', () => model(0.6, 'chf_per_bike_leg')),
        plain('bike_price_max', (letter) => model(2.4 + 0.1 * at(letter), 'chf_per_bike_leg')),
      ],
    },
    {
      name: 'derived',
      rows: [
        plain('profit', (letter) => n(4175 + 10 * at(letter), 'derived', 'chf')),
        plain('revenue', () => n(9000, 'derived', 'chf')),
        plain('cost', () => n(4800, 'derived', 'chf')),
        plain('mean_bike_price', () => n(1.1, 'derived', 'chf_per_bike_leg')),
        plain('rides_under_cost', () => n(120, 'derived', 'bike_rides')),
        plain('stations_empty_or_full', (letter) => n(20 - at(letter), 'derived', 'stations')),
      ],
    },
    { name: 'goals_that_differ', rows: goalRows },
    {
      name: 'solver',
      rows: [
        plain('objective_value', () => model(5100, 'none', 'advanced')),
        plain('solution_time_s', () => model(12.34, 'seconds', 'advanced')),
        plain('gap_pct', () => model(0.5, 'percent', 'advanced')),
        plain('solver_status', () => model(2, 'none', 'advanced')),
        plain('hub_pairs_with_bike_option', () => model(60, 'hub_pairs', 'advanced')),
        plain('bike_options_offered', () => model(240, 'options', 'advanced')),
      ],
    },
  ];
  return {
    instanceVersion: { id: all[0]?.instanceVersionId ?? '', name: 'Geneva 3 km v1' },
    slot,
    date: all[0]?.day.date ?? null,
    slotDefaulted: period === null,
    versions: all.map((version) => {
      const present = version.slots.find((item) => item.slot === slot);
      const times = pricedTimes(version);
      const priced = times.includes(slot);
      const k = at(version.letter);
      return {
        id: version.id,
        letter: version.letter,
        name: version.name,
        origin: version.origin,
        date: version.day.date,
        every: version.day.every,
        goals: Object.fromEntries(
          PRICING_GOAL_NAMES.map((name) => [name, goalNumber(version, name)]),
        ),
        slotPresent: present !== undefined,
        slotState: present === undefined ? null : priced ? 'priced' : 'not_priced',
        levelPercent: present?.level ?? null,
        nearestSlots: {
          before: times.filter((time) => time < slot).at(-1) ?? null,
          after: times.find((time) => time > slot) ?? null,
        },
        dayLine: version.slots.map((item, index) => {
          const on = times.includes(item.slot);
          return {
            slot: item.slot,
            isLast: item.isLast,
            state: on ? ('priced' as const) : ('not_priced' as const),
            meanBikePrice: on
              ? optional(
                  Math.round(100 * (1.2 - 0.05 * k + 0.02 * (index % 3))) / 100,
                  'chf_per_bike_leg',
                )
              : null,
          };
        }),
        flatReference: priced ? referenceId(version) : null,
        packageCommit: !priced
          ? null
          : version.id in (details.commits ?? {})
            ? (details.commits?.[version.id] ?? null)
            : 'aaaaaaa0000',
        packageFingerprint: priced ? (details.fingerprints?.[version.id] ?? 'fingerprint') : null,
        simulations: priced
          ? (['model_prices', 'flat'] as const).map((priceScheme) => ({
              priceScheme,
              ruleCurrent: older(version) === undefined,
              ruleVersion: older(version) ?? 2,
            }))
          : [],
        solveKey: priced ? `solve-${version.letter}` : null,
      };
    }),
    flatReferences,
    groups,
    identicalSolves: details.identicalSolves ?? [],
    pairDifferences: {
      a: letters.length < 2 ? null : (letters.at(-2) ?? null),
      b: letters.length < 2 ? null : (letters.at(-1) ?? null),
      pairs:
        letters.length < 2
          ? []
          : (details.pairDifferences ?? [
              samplePairDifference('H4', 'H9', 0.95, 1.25, 1234, 2100),
              samplePairDifference('H9', 'H4', 1.1, 0.9),
              samplePairDifference('H4', 'H12', 1, 1),
            ]),
    },
    hubDifferences: (letters.length < 2 ? [] : sampleHubResults()).map((hub, at): HubDifference => {
      const price = (value: number) => n(value, 'derived', 'chf_per_bike_leg');
      const rides = (value: number) => n(value, 'derived', 'bike_rides');
      const priced = hub.meanBikePrice !== null;
      return {
        hubId: hub.hubId,
        meanPriceA: priced ? price(0.9) : null,
        meanPriceB: priced ? price(1.05) : null,
        priceDifference: priced ? price(0.15) : null,
        priceBMinusFlat: priced ? price(0.05) : null,
        ridesStartingA: rides(hub.ridesStarting.value),
        ridesStartingB: rides(hub.ridesStarting.value + 5 * (at - 1)),
        ridesStartingDifference: rides(5 * (at - 1)),
      };
    }),
  };
}

// ---- the day of Results for full day ---------------------------------------------------------

const optional = (
  value: number | null,
  unit: string,
  source: OptionalNumber['source'] = 'derived',
): OptionalNumber => ({ value, unit, source, group: 'headline' });

const dayNumber = (
  value: number | null,
  unit: string,
  runs: number,
  source: OptionalNumber['source'] = 'derived',
): DayNumber => ({ ...optional(value, unit, source), runs });

/** "Tram 12, then bike 2.4 km": the sample's highest-priced option, from hub H12 to hub H31. */
export function sampleDayOption(price: number, overrides: Partial<DayOption> = {}): DayOption {
  return {
    arcId: 'arc-H12-H31-1',
    originHub: 'H12',
    destinationHub: 'H31',
    originName: 'Cornavin',
    destinationName: 'Carouge',
    bikePrice: optional(price, 'chf_per_bike_leg', 'model'),
    legs: [
      { mode: 'WALK', line: null, distance: optional(120, 'm', 'trip_planner') },
      { mode: 'TRAM', line: '12', distance: optional(4400, 'm', 'trip_planner') },
      { mode: 'BICYCLE', line: null, distance: optional(2400, 'm', 'trip_planner') },
    ],
    bikeLegDistance: optional(2400, 'm', 'trip_planner'),
    tripDistance: optional(6800, 'm', 'trip_planner'),
    duration: optional(1440, 's', 'trip_planner'),
    bikeLegs: optional(1, 'bike_legs', 'trip_planner'),
    optionsAtPrice: optional(1, 'options'),
    ...overrides,
  };
}

/** The lowest-priced option of a sample slot: hub H4 to hub H9, bike 0.8 km. */
export function sampleLowOption(price: number): DayOption {
  return sampleDayOption(price, {
    arcId: 'arc-H4-H9-1',
    originHub: 'H4',
    destinationHub: 'H9',
    originName: 'Bel-Air',
    destinationName: 'Plainpalais',
    legs: [
      { mode: 'BUS', line: '3', distance: optional(2600, 'm', 'trip_planner') },
      { mode: 'BICYCLE', line: null, distance: optional(800, 'm', 'trip_planner') },
    ],
    bikeLegDistance: optional(800, 'm', 'trip_planner'),
    tripDistance: optional(3400, 'm', 'trip_planner'),
    duration: optional(900, 's', 'trip_planner'),
    optionsAtPrice: optional(160, 'options'),
  });
}

const MODE_KEYS = ['pt_bike', 'pt_only', 'car'] as const;

/**
 * A summarised slot's stored numbers: its mean, lowest and highest bike price, and its travellers
 * per mode out of 1 000 with the model's prices (car `carModel`) and with the flat price (`carFlat`).
 */
export function sampleSlotSummary(
  mean: number | null,
  low: number,
  high: number,
  carModel = 375,
  carFlat = 410,
): NonNullable<DaySlot['summary']> {
  const travellers = (car: number) => ({ pt_bike: 625 - car, pt_only: 375, car });
  const model = travellers(carModel);
  const flat = travellers(carFlat);
  const numbers: Record<string, OptionalNumber> = {
    mean_bike_price: optional(mean, 'chf_per_bike_leg'),
    bike_price_min: optional(mean === null ? null : low, 'chf_per_bike_leg', 'model'),
    bike_price_max: optional(mean === null ? null : high, 'chf_per_bike_leg', 'model'),
    mean_bike_leg_distance: optional(mean === null ? null : 1600, 'm', 'trip_planner'),
    mean_trip_distance: optional(mean === null ? null : 5300, 'm', 'trip_planner'),
    failed_trip_planner_queries: optional(0, 'queries', 'trip_planner'),
    gap_pct: optional(0.4, 'percent', 'model'),
    rides_under_cost_share: optional(mean === null ? null : 0.042, 'share'),
    hub_pairs_with_bike_option: optional(1690, 'hub_pairs', 'model'),
    model_prices_displaced: optional(12, 'travellers', 'simulation'),
    model_prices_unserved: optional(3, 'travellers', 'simulation'),
    model_prices_stations_empty: optional(2, 'stations', 'simulation'),
    model_prices_stations_full: optional(1, 'stations', 'simulation'),
    flat_stations_empty: optional(4, 'stations', 'simulation'),
    flat_stations_full: optional(3, 'stations', 'simulation'),
  };
  for (const mode of MODE_KEYS) {
    numbers[`model_prices_travellers_${mode}`] = optional(model[mode], 'travellers', 'simulation');
    numbers[`flat_travellers_${mode}`] = optional(flat[mode], 'travellers', 'simulation');
  }
  return {
    numbers,
    lowestOption: mean === null ? null : sampleLowOption(low),
    highestOption: mean === null ? null : sampleDayOption(high),
    solverStatusName: 'OPTIMAL',
  };
}

const modeTravellers = (ptBike: number, ptOnly: number, car: number, runs: number) => ({
  pt_bike: dayNumber(ptBike, 'travellers', runs, 'simulation'),
  pt_only: dayNumber(ptOnly, 'travellers', runs, 'simulation'),
  car: dayNumber(car, 'travellers', runs, 'simulation'),
});

const cell = (state: DayComputeCell['state'], seconds = 0): DayComputeCell => ({ state, seconds });

function computeRow(
  slot: string,
  runId: string,
  cells: Pick<DayComputeRow, 'routes' | 'travellersAndBikes' | 'pricingModel' | 'simulation'>,
): DayComputeRow {
  const instanceBuilding = cells.routes.seconds + cells.travellersAndBikes.seconds;
  return {
    slot,
    runId,
    ...cells,
    instanceBuilding,
    total: instanceBuilding + cells.pricingModel.seconds + cells.simulation.seconds,
  };
}

/** The sample instance build: 7 min 12 s, finished on 20 Nov 2026. */
export const SAMPLE_INSTANCE_BUILD: DayInstanceBuild = { finishedOn: '2026-11-20', seconds: 432 };

/**
 * The compute time of a sample day: one row per slot that is not `not_summarised`, the day run's;
 * a `not_priced` slot's pricing model `failed` after 7 s with no simulation; the second slot run
 * twice, its second run reusing its routes and its travellers and bikes.
 */
export function sampleComputeTime(
  slots: readonly Pick<DaySlot, 'slot' | 'state'>[],
  instanceBuild: DayInstanceBuild | null = SAMPLE_INSTANCE_BUILD,
  letter = 'C',
): DayComputeTime {
  const rows: DayComputeRow[] = [];
  slots.forEach((item, index) => {
    if (item.state === 'not_summarised') return;
    const failed = item.state === 'not_priced';
    rows.push(
      computeRow(item.slot, `run-day-${letter}`, {
        routes: cell('done', 41 + index),
        travellersAndBikes: cell('done', 6),
        pricingModel: failed ? cell('failed', 7) : cell('done', 18 + (index % 4)),
        simulation: failed ? cell('none') : cell('done', 4),
      }),
    );
    if (index === 1) {
      rows.push(
        computeRow(item.slot, `run-slot-${letter}-${item.slot}`, {
          routes: cell('reused'),
          travellersAndBikes: cell('reused'),
          pricingModel: cell('done', 19),
          simulation: cell('done', 4),
        }),
      );
    }
  });
  const sum = (pick: (row: DayComputeRow) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  return {
    rows,
    totals: {
      runs: rows.length,
      routes: sum((row) => row.routes.seconds),
      travellersAndBikes: sum((row) => row.travellersAndBikes.seconds),
      instanceBuilding: sum((row) => row.instanceBuilding),
      pricingModel: sum((row) => row.pricingModel.seconds),
      simulation: sum((row) => row.simulation.seconds),
      total: sum((row) => row.total),
    },
    instanceBuild,
  };
}

/** The sample day's figures over `runs` summarised slots, with the car-share change of each. */
export function sampleDayFigures(
  runs: number,
  slots: readonly DaySlot[],
  overrides: Partial<DayFigures> = {},
): DayFigures {
  const chf = (model: number, flat: number) => ({
    model: dayNumber(model, 'chf', runs, 'simulation'),
    flat: dayNumber(flat, 'chf', runs, 'simulation'),
    change: dayNumber(model - flat, 'chf', runs, 'simulation'),
  });
  const share = (scheme: string, item: DaySlot): number | null => {
    const numbers = item.summary?.numbers ?? {};
    const counts = MODE_KEYS.map((mode) => numbers[`${scheme}_travellers_${mode}`]?.value ?? 0);
    const total = counts.reduce((sum, count) => sum + count, 0);
    return total === 0 ? null : (numbers[`${scheme}_travellers_car`]?.value ?? 0) / total;
  };
  return {
    runs,
    ruleName: 'balanced-score v1',
    meanBikePrice: dayNumber(1.02, 'chf_per_bike_leg', runs),
    meanBikeLegDistance: dayNumber(1600, 'm', runs, 'trip_planner'),
    meanTripDistance: dayNumber(5300, 'm', runs, 'trip_planner'),
    lowest: {
      price: dayNumber(0.6, 'chf_per_bike_leg', runs, 'model'),
      slot: slots[0]?.slot ?? null,
      atLowestAllowed: true,
      option: sampleLowOption(0.6),
      floor: {
        options: dayNumber(2140, 'options', runs),
        bikeLegDistanceMin: dayNumber(400, 'm', runs, 'trip_planner'),
        bikeLegDistanceMax: dayNumber(1900, 'm', runs, 'trip_planner'),
        bikeLegDistanceMedian: dayNumber(800, 'm', runs, 'trip_planner'),
        tripDistanceMedian: dayNumber(3400, 'm', runs, 'trip_planner'),
      },
    },
    highest: {
      price: dayNumber(2.3, 'chf_per_bike_leg', runs, 'model'),
      slot: slots.find((item) => item.slot === '0800')?.slot ?? slots[0]?.slot ?? null,
      option: sampleDayOption(2.3),
      otherOptionsAtPrice: null,
    },
    carShareChange: dayNumber(-3.5, 'points', runs, 'simulation'),
    modalSplitModel: {
      carShare: dayNumber(0.375, 'share', runs, 'simulation'),
      travellers: modeTravellers(250 * runs, 375 * runs, 375 * runs, runs),
    },
    modalSplitFlat: {
      carShare: dayNumber(0.41, 'share', runs, 'simulation'),
      travellers: modeTravellers(215 * runs, 375 * runs, 410 * runs, runs),
    },
    profit: chf(41820, 38950),
    ridership: {
      model: dayNumber(3000 * runs, 'travellers', runs, 'simulation'),
      flat: dayNumber(2580 * runs, 'travellers', runs, 'simulation'),
      change: dayNumber(420 * runs, 'travellers', runs, 'simulation'),
    },
    meanPricePaid: {
      model: dayNumber(1.02, 'chf_per_bike_leg', runs, 'simulation'),
      flat: dayNumber(1, 'chf_per_bike_leg', runs, 'simulation'),
      change: dayNumber(0.02, 'chf_per_bike_leg', runs, 'simulation'),
    },
    slots: slots
      .filter((item) => item.state === 'summarised')
      .map((item) => {
        const model = share('model_prices', item);
        const flat = share('flat', item);
        return {
          slot: item.slot,
          carShareChange: optional(
            model === null || flat === null ? null : (model - flat) * 100,
            'points',
            'simulation',
          ),
        };
      }),
    ...overrides,
  };
}

/** The 09:00 slot the sample day failed. */
export const SAMPLE_SLOT_FAILURE = {
  step: 'pricing_model',
  code: 'solver_no_solution',
  reason: 'the pricing model found no solution',
  hubPairs: null,
} as const;

/** Every mean of the sample day by `HHMM`; 09:00 failed. */
const SAMPLE_MEANS: Readonly<Record<string, number>> = {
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

/** A day built from its grid: each slot in the state `stateAt` gives it, summarised slots with sample numbers. */
export function sampleDay(
  grid: Pick<PricingDay, 'from' | 'to' | 'every'> & { readonly date?: string },
  stateAt: (time: string) => DaySlotState = () => 'summarised',
  overrides: Partial<Day> = {},
): Day {
  const levelAt = (time: string) => (time >= '0700' && time <= '0900' ? 150 : 100);
  const slots: DaySlot[] = sampleDaySlots(grid, levelAt).map((item, index) => {
    const state = stateAt(item.slot);
    const mean = SAMPLE_MEANS[item.slot] ?? 1 + (index % 5) * 0.05;
    return {
      slot: item.slot,
      level: item.level,
      isLast: item.isLast,
      state,
      failure: state === 'not_priced' ? SAMPLE_SLOT_FAILURE : null,
      summary:
        state === 'summarised'
          ? sampleSlotSummary(mean, 0.6, mean + 0.9, 375 - (index % 3) * 10, 410)
          : null,
    };
  });
  const runs = slots.filter((item) => item.state === 'summarised').length;
  return {
    pricingVersionId: 'geneva-3km.v1.C',
    letter: 'C',
    name: 'Day, incentive',
    origin: 'day',
    day: { date: grid.date ?? '2025-03-11', from: grid.from, to: grid.to, every: grid.every },
    flatPrice: 1,
    lowestPriceAllowed: 0.6,
    slots,
    dayFigures: runs === 0 ? null : sampleDayFigures(runs, slots),
    computeTime: sampleComputeTime(slots),
    ...overrides,
  };
}

const THIRTEEN_SLOTS = { from: '0600', to: '1800', every: 60 } as const;

/** Version C's day: 13 slots, 06:00 to 18:00 every 1 h, 09:00 not priced (no solution). */
export const SAMPLE_DAY: Day = sampleDay(THIRTEEN_SLOTS, (time) =>
  time === '0900' ? 'not_priced' : 'summarised',
);

/** The sample day while its 09:00 runs again: queued (`waiting_again`) or running (`running_again`). */
export function sampleDayRunningAgain(state: 'waiting_again' | 'running_again'): Day {
  return sampleDay(THIRTEEN_SLOTS, (time) => (time === '0900' ? state : 'summarised'));
}

/** The sample day with no slot summarised (the simulation rule changed): no day figures. */
export function sampleDayNotComputed(): Day {
  return sampleDay(THIRTEEN_SLOTS, (time) => (time === '0900' ? 'not_priced' : 'not_summarised'));
}

/** A version priced as the one period before days, migrated to a one-slot day at 08:30. */
export function sampleOnePeriodDay(): Day {
  return sampleDay(
    { from: '0830', to: '0830', every: 60, date: '2025-03-10' },
    () => 'summarised',
    {
      pricingVersionId: 'geneva-3km.v1.A',
      letter: 'A',
      name: 'Version A',
      origin: 'one_period',
      computeTime: sampleComputeTime([{ slot: '0830', state: 'summarised' }], null, 'A'),
    },
  );
}

/** 25 slots, 06:00 to 18:00 every 30 min, every one summarised. */
export function sampleHalfHourDay(): Day {
  return sampleDay({ from: '0600', to: '1800', every: 30 });
}

/** The day `GET …/day` answers for a finished version: each of its slots summarised. */
export function sampleDayOf(version: PricingVersion): Day {
  const base = sampleDay({ ...version.day, date: version.day.date ?? '2025-03-10' });
  const slots = version.slots.map((item, index) => {
    const at = base.slots[index];
    return {
      slot: item.slot,
      level: item.level,
      isLast: item.isLast,
      state: 'summarised' as const,
      failure: null,
      summary: at?.summary ?? sampleSlotSummary(1.2, 0.6, 2.1),
    };
  });
  return {
    ...base,
    pricingVersionId: version.id,
    letter: version.letter,
    name: version.name,
    origin: version.origin,
    day: version.day,
    flatPrice: version.goals.flat_price_per_ride_chf,
    lowestPriceAllowed: version.goals.lowest_price_chf,
    slots,
    dayFigures: sampleDayFigures(slots.length, slots),
    computeTime: sampleComputeTime(slots, SAMPLE_INSTANCE_BUILD, version.letter),
  };
}

const SAMPLE_PAIRS = [
  { origin: { id: 'H4', name: 'Bel-Air' }, destination: { id: 'H9', name: 'Plainpalais' } },
  { origin: { id: 'H12', name: 'Cornavin' }, destination: { id: 'H31', name: 'Carouge' } },
  { origin: { id: 'H9', name: 'Plainpalais' }, destination: { id: 'H4', name: 'Bel-Air' } },
] as const;

/**
 * The hub pair × slot prices of a day: three pairs at every slot; a slot not priced reads
 * `not_priced` in every pair; the second pair has no bike option at the first slot.
 */
export function sampleHubPairSlotPrices(day: Pick<Day, 'slots'>): HubPairSlotPrices {
  return {
    slots: day.slots.map((item) => item.slot),
    pairs: SAMPLE_PAIRS.map((pair, at) => ({
      ...pair,
      cells: day.slots.map((item, index) => {
        if (!isPricedSlot(item)) {
          return { slot: item.slot, state: 'not_priced' as const, meanBikePrice: null };
        }
        if (at === 1 && index === 0) {
          return { slot: item.slot, state: 'no_bike_option' as const, meanBikePrice: null };
        }
        const mean = slotMeanOf(item) ?? 1;
        return {
          slot: item.slot,
          state: 'priced' as const,
          meanBikePrice: optional(
            Math.round((mean + (at - 1) * 0.1) * 100) / 100,
            'chf_per_bike_leg',
          ),
        };
      }),
    })),
  };
}

const slotMeanOf = (item: Pick<DaySlot, 'summary'>): number | null =>
  item.summary?.numbers.mean_bike_price?.value ?? null;

export interface FakePricing {
  readonly gateway: PricingGateway;
  /** The versions as stored, in creation order. */
  readonly versions: () => readonly PricingVersion[];
  /** The ids of the versions a simulation run was queued for, in order. */
  readonly simulated: () => readonly string[];
  /** The `setShowcase` calls, in order. */
  readonly showcaseSet: () => readonly { pricingVersionId: string; slot: string }[];
  /** Replaces the stored version with its id (what the API answers next), and its slots when given. */
  readonly put: (version: PricingVersion, slots?: PricingVersionSlots) => void;
  /** The slot runs queued, in order. */
  readonly slotRuns: () => readonly { readonly id: string; readonly slot: string }[];
  /** The ids of the versions whose slots not priced were queued in one run, in order. */
  readonly unpricedRuns: () => readonly string[];
  /** The ids `hubPairSlotPrices` was read for, in order. */
  readonly hubPairSlotPriceCalls: () => readonly string[];
  /** The slot each result, hub-pair results and hub results read asked for, in order. */
  readonly resultCalls: () => readonly {
    readonly kind: 'result' | 'hub-pairs' | 'hubs';
    readonly id: string;
    readonly period: string | null;
  }[];
}

/**
 * An in-memory gateway in the style of the API: letters run on, a patch keeps the values as sent and
 * reports the rules, a run seals the draft and queues `run-pricing-{letter}`.
 */
export function fakePricing(
  initial: readonly PricingVersion[] = [],
  results: Readonly<Record<string, PricingResult | null>> = {},
  details: {
    readonly hubPairs?: Readonly<Record<string, HubPairResult[] | null>>;
    readonly hubs?: Readonly<Record<string, HubResult[] | null>>;
    readonly simulations?: Readonly<Record<string, StoredSimulation[] | null>>;
    /** Versions whose deletion the API refuses, with the code it answers. */
    readonly removeRefusals?: Readonly<Record<string, 'run_active' | 'is_showcase'>>;
    /**
     * The refusal the API answers to every pricing run (409 `bike_feed_live`, `date_not_set`,
     * `rule_broken`, `run_active`, 503 `component_unavailable`); none: the fake's own rules.
     */
    readonly runRefusal?: { readonly code: string; readonly detail: string };
    /** The `GET …/day` answer per version id; by default `sampleDayOf` a finished version. */
    readonly days?: Readonly<Record<string, Day | null>>;
    /** The `GET …/hub-pair-slot-prices` answer per version id; by default `sampleHubPairSlotPrices` of its day. */
    readonly hubPairSlotPrices?: Readonly<Record<string, HubPairSlotPrices | null>>;
    /** The `GET …/slots` answer per version id; by default `sampleVersionSlots` of the version. */
    readonly slots?: Readonly<Record<string, PricingVersionSlots>>;
    /** The refusal the API answers to a slot run, by the slot's `HHMM`; none: it is queued. */
    readonly slotRunRefusals?: Readonly<
      Record<string, Omit<Extract<PricingSlotRunQueued, { kind: 'refused' }>, 'kind'> | undefined>
    >;
    /** The refusal the API answers to a run of the slots not priced; none: it is queued. */
    readonly unpricedRunRefusal?: Omit<Extract<PricingSlotRunQueued, { kind: 'refused' }>, 'kind'>;
    /** The reason the API gives for refusing every simulation run; none: they are queued. */
    readonly simulateRefusal?: string;
    /** What the fake comparison varies per version id. */
    readonly comparison?: FakeComparisonDetails;
    /** The home page's showcase: none (default), one, or a failure it rejects with. */
    readonly showcase?: Showcase | null | Error;
    /** `setShowcase` rejects, as when the API does not answer. */
    readonly setShowcaseFails?: boolean;
  } = {},
): FakePricing {
  let stored = [...initial];
  const simulated: string[] = [];
  const slotRuns: { id: string; slot: string }[] = [];
  const unpricedRuns: string[] = [];
  const givenSlots = new Map(Object.entries(details.slots ?? {}));
  const showcaseSet: { pricingVersionId: string; slot: string }[] = [];
  const hubPairSlotPriceCalls: string[] = [];
  const resultCalls: {
    kind: 'result' | 'hub-pairs' | 'hubs';
    id: string;
    period: string | null;
  }[] = [];
  let showcaseNow = details.showcase ?? null;
  const replace = (next: PricingVersion) => {
    stored = stored.map((version) => (version.id === next.id ? next : version));
    return next;
  };
  const gateway: PricingGateway = {
    list: (instanceVersionId) =>
      Promise.resolve(stored.filter((version) => version.instanceVersionId === instanceVersionId)),
    get: (id) => Promise.resolve(stored.find((version) => version.id === id) ?? null),
    getShowcase: () =>
      showcaseNow instanceof Error ? Promise.reject(showcaseNow) : Promise.resolve(showcaseNow),
    setShowcase: (pricingVersionId, slot) => {
      if (details.setShowcaseFails === true) {
        return Promise.reject(new Error("The demonstrator's API did not answer."));
      }
      showcaseSet.push({ pricingVersionId, slot });
      const found = stored.find((version) => version.id === pricingVersionId);
      showcaseNow = {
        ...sampleShowcase,
        pricingVersionId,
        slot,
        letter: found?.letter ?? pricingVersionId.slice(pricingVersionId.lastIndexOf('.') + 1),
      };
      return Promise.resolve();
    },
    result: (id, period = null) => {
      resultCalls.push({ kind: 'result', id, period });
      if (id in results) return Promise.resolve(results[id] ?? null);
      const found = stored.find((version) => version.id === id);
      return Promise.resolve(
        found?.state === 'result' ? samplePricingResult({ pricingVersionId: id }) : null,
      );
    },
    day: (id) => {
      if (details.days !== undefined && id in details.days) {
        return Promise.resolve(details.days[id] ?? null);
      }
      const found = stored.find((version) => version.id === id);
      return Promise.resolve(found?.state === 'result' ? sampleDayOf(found) : null);
    },
    hubPairSlotPrices: async (id) => {
      hubPairSlotPriceCalls.push(id);
      if (details.hubPairSlotPrices !== undefined && id in details.hubPairSlotPrices) {
        return details.hubPairSlotPrices[id] ?? null;
      }
      const day = await gateway.day(id);
      return day === null ? null : sampleHubPairSlotPrices(day);
    },
    hubPairResults: (id, period = null) => {
      resultCalls.push({ kind: 'hub-pairs', id, period });
      if (details.hubPairs !== undefined && id in details.hubPairs) {
        return Promise.resolve(details.hubPairs[id] ?? null);
      }
      const found = stored.find((version) => version.id === id);
      return Promise.resolve(found?.state === 'result' ? sampleHubPairResults() : null);
    },
    hubResults: (id, period = null) => {
      resultCalls.push({ kind: 'hubs', id, period });
      if (details.hubs !== undefined && id in details.hubs) {
        return Promise.resolve(details.hubs[id] ?? null);
      }
      const found = stored.find((version) => version.id === id);
      return Promise.resolve(found?.state === 'result' ? sampleHubResults() : null);
    },
    simulations: (id) => {
      if (details.simulations !== undefined && id in details.simulations) {
        return Promise.resolve(details.simulations[id] ?? null);
      }
      const found = stored.find((version) => version.id === id);
      return Promise.resolve(found?.state === 'result' ? sampleStoredSimulations() : null);
    },
    compare: (ids, period) => {
      const found = ids.map((id) => stored.find((version) => version.id === id));
      const missing = ids.filter((_, at) => found[at] === undefined);
      if (missing.length > 0) {
        return Promise.reject(new Error(`No pricing version ${missing.join(', ')}.`));
      }
      return Promise.resolve(
        fakeComparison(
          found.filter((version): version is PricingVersion => version !== undefined),
          details.comparison,
          period,
        ),
      );
    },
    create: (instanceVersionId, basedOn) => {
      const used = new Set(stored.map((version) => version.letter));
      let at = 0;
      while (used.has(String.fromCharCode('A'.charCodeAt(0) + at))) at += 1;
      const letter = String.fromCharCode('A'.charCodeAt(0) + at);
      const sealed = stored.filter((version) => version.status === 'sealed');
      const kept = sealed[sealed.length - 1];
      const source = basedOn === undefined ? undefined : stored.find((item) => item.id === basedOn);
      const created = samplePricingDraft({
        id: pricingVersionId(instanceVersionId, letter),
        instanceVersionId,
        letter,
        name: `Version ${letter}`,
        basedOnId: source?.id ?? null,
        keptFrom: kept === undefined ? null : { id: kept.id, letter: kept.letter },
        ...(source === undefined ? {} : { goals: source.goals }),
      });
      stored = [...stored, created];
      return Promise.resolve(created);
    },
    patch: (id, changes: PricingChanges) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.reject(new Error(`No pricing version ${id}.`));
      if (found.status === 'sealed') return Promise.reject(new Error('The version is saved.'));
      const goals: Record<string, number | null> = { ...found.goals };
      for (const name of PRICING_GOAL_NAMES) {
        const value = changes[name];
        if (value !== undefined) goals[name] = value;
      }
      if (changes.pt_fare_intermodal_chf !== undefined) {
        goals.pt_fare_intermodal_chf = changes.pt_fare_intermodal_chf;
      }
      // The day and the levels as the API stores them: a new grid keeps the level of each time
      // still on it; given levels are complete, a slot absent from them is at 100.
      const day = changes.day ?? found.day;
      const storedLevels = new Map(found.slots.map((item) => [item.slot, item.level]));
      const { levels } = changes;
      const slots =
        changes.day === undefined && levels === undefined
          ? found.slots
          : sampleDaySlots(day, (time) =>
              levels === undefined ? (storedLevels.get(time) ?? 100) : (levels[time] ?? 100),
            );
      const next = {
        ...found,
        name: changes.name?.trim() ?? found.name,
        goals: goals as unknown as PricingGoals,
        day,
        slots,
      };
      return Promise.resolve(replace({ ...next, rules: pricingRulesOf(next.goals) }));
    },
    discard: (id) => {
      stored = stored.filter((version) => version.id !== id);
      return Promise.resolve();
    },
    run: (id) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.reject(new Error(`No pricing version ${id}.`));
      if (details.runRefusal !== undefined) {
        return Promise.resolve({ kind: 'refused', ...details.runRefusal });
      }
      if (found.rules.some((rule) => !rule.passed)) {
        return Promise.resolve({
          kind: 'refused',
          code: 'rule_broken',
          detail: 'The draft breaks a rule.',
        });
      }
      if (found.day.date === null) {
        return Promise.resolve({
          kind: 'refused',
          code: 'date_not_set',
          detail: 'The day to price has no date.',
        });
      }
      const runId = `run-pricing-${found.letter}`;
      replace({ ...found, status: 'sealed', state: 'queued', runId, dayRunId: runId });
      return Promise.resolve({ kind: 'queued', runId });
    },
    slots: (id) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.resolve(null);
      return Promise.resolve(givenSlots.get(id) ?? sampleVersionSlots(found));
    },
    runSlot: (id, slot) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.reject(new Error(`No pricing version ${id}.`));
      const refusal = details.slotRunRefusals?.[slot];
      if (refusal !== undefined) return Promise.resolve({ kind: 'refused', ...refusal });
      slotRuns.push({ id, slot });
      const runId = `run-slot-${found.letter}-${slot}`;
      const before = givenSlots.get(id) ?? sampleVersionSlots(found);
      givenSlots.set(id, {
        ...before,
        slots: before.slots.map((item) =>
          item.slot === slot ? { ...item, state: 'waiting', runId, failure: null } : item,
        ),
      });
      // A slot run again never replaces the version's day run.
      replace({ ...found, runId, dayRunId: found.dayRunId ?? found.runId });
      return Promise.resolve({ kind: 'queued', runId });
    },
    runUnpricedSlots: (id) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.reject(new Error(`No pricing version ${id}.`));
      if (details.unpricedRunRefusal !== undefined) {
        return Promise.resolve({ kind: 'refused', ...details.unpricedRunRefusal });
      }
      unpricedRuns.push(id);
      const runId = `run-slots-${found.letter}`;
      const before = givenSlots.get(id) ?? sampleVersionSlots(found);
      givenSlots.set(id, {
        ...before,
        slots: before.slots.map((item) =>
          item.state === 'failed' || item.state === 'not_run'
            ? { ...item, state: 'waiting', runId, failure: null }
            : item,
        ),
      });
      // A run of the slots not priced never replaces the version's day run.
      replace({ ...found, runId, dayRunId: found.dayRunId ?? found.runId });
      return Promise.resolve({ kind: 'queued', runId });
    },
    simulate: (id) => {
      const found = stored.find((version) => version.id === id);
      if (found === undefined) return Promise.reject(new Error(`No pricing version ${id}.`));
      if (details.simulateRefusal !== undefined) {
        return Promise.resolve({ kind: 'refused', detail: details.simulateRefusal });
      }
      simulated.push(id);
      return Promise.resolve({ kind: 'queued', runId: `run-simulation-${found.letter}` });
    },
    remove: (id) => {
      const refusal = details.removeRefusals?.[id];
      if (refusal !== undefined) return Promise.resolve({ kind: refusal });
      stored = stored.filter((version) => version.id !== id);
      return Promise.resolve({ kind: 'deleted' });
    },
  };
  return {
    gateway,
    versions: () => stored,
    simulated: () => simulated,
    slotRuns: () => slotRuns,
    unpricedRuns: () => unpricedRuns,
    put: (version, slots) => {
      replace(version);
      if (slots !== undefined) givenSlots.set(version.id, slots);
    },
    showcaseSet: () => showcaseSet,
    resultCalls: () => resultCalls,
    hubPairSlotPriceCalls: () => hubPairSlotPriceCalls,
  };
}

/** The gateway with no pricing version at all. */
export function fakePricingGateway(initial: readonly PricingVersion[] = []): PricingGateway {
  return fakePricing(initial).gateway;
}
