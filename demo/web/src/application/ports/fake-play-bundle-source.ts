import type {
  DayPair,
  Figure,
  PairOffer,
  PlayCityRecord,
  PlayDayFileRecord,
  PlayDayRecord,
  PlayDays,
  PlayPairs,
  PlayStepRecord,
  PlayFileName,
  PlayIndex,
  PlayLazyFile,
  PlayManifest,
} from '../../domain/play-bundle';
import { PlayLoadFailed } from '../errors';
import type { PlayBundleSource, PlayCoreFiles } from './play-bundle-source';

export const SAMPLE_BUNDLE_ID = 'sample-test';

const simulated = (value: number): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});
const lab = (value: number): Figure => ({ value, producer: 'lab_input', rule: null });
const shares = (value: number): Figure => ({
  value,
  producer: 'simulation',
  rule: 'largest-remainder',
});

const PAIR = {
  originHub: 'H1',
  originName: 'Cornavin',
  destinationHub: 'H2',
  destinationName: 'Plainpalais',
};

export const sampleManifest: PlayManifest = {
  bundleId: SAMPLE_BUNDLE_ID,
  data: 'sample',
  steps: ['0600', '0700', '0800'],
  stepMinutes: 60,
  city: {
    cityName: 'Geneva',
    centreName: 'Cornavin',
    radiusKm: { value: 1, producer: 'lab_input', rule: null },
  },
  cityFigures: {
    rideCost: lab(0.6),
    ptFare: lab(2),
    docks: lab(20),
    bikesAtStart: lab(12),
    hubCount: lab(2),
    stationCount: lab(2),
    parkingFee: { flat: lab(2.8) },
  },
  stops: [
    { kind: 'quiet', time: '0700', pair: PAIR },
    { kind: 'traveller', time: '0800', pair: PAIR },
    { kind: 'evening', time: '0800', pair: null },
  ],
  board: {
    decisions: [
      {
        id: 'd1',
        labelKey: 'board.d1',
        options: [
          { id: '0', value: 0 },
          { id: '8', value: 8 },
        ],
      },
      {
        id: 'd2',
        labelKey: 'board.d2',
        options: [
          { id: '0p5', value: 0.5 },
          { id: '1', value: 1 },
        ],
      },
      {
        id: 'd3',
        labelKey: 'board.d3',
        options: [
          { id: 'no', value: 0 },
          { id: 'yes', value: 0.5 },
        ],
      },
    ],
    // Day ids are opaque: they need not follow the options.
    cells: [
      { dayId: 'd1-0_d3-no', options: { d1: '0', d2: '0p5', d3: 'no' } },
      { dayId: 'd1-8_d3-yes', options: { d1: '8', d2: '0p5', d3: 'yes' } },
      { dayId: 'd1-0_d3-yes', options: { d1: '0', d2: '1', d3: 'yes' } },
    ],
  },
  flatPrice: { value: 2, producer: 'lab_input', rule: null },
  referenceDayId: 'd1-8_d3-yes',
};

export const sampleCity: PlayCityRecord = {
  hubs: [
    { id: 'H1', name: 'Cornavin', lat: 46.21, lon: 6.142 },
    { id: 'H2', name: 'Plainpalais', lat: 46.198, lon: 6.141 },
  ],
  stations: [
    {
      id: 's-1',
      lat: 46.21,
      lon: 6.142,
      capacity: { value: 20, producer: 'real_city', rule: null },
      seededStock: { value: 8, producer: 'real_city', rule: null },
    },
    {
      id: 's-2',
      lat: 46.198,
      lon: 6.141,
      capacity: { value: 10, producer: 'real_city', rule: null },
      seededStock: { value: 4, producer: 'real_city', rule: null },
    },
  ],
  lines: [{ originHub: 'H1', destinationHub: 'H2' }],
};

const modes = ([ptBike, ptOnly, car]: readonly [number, number, number]) => ({
  ptBike: simulated(ptBike),
  ptOnly: simulated(ptOnly),
  car: simulated(car),
});

function step(
  time: string,
  riders: number,
  demand: number,
  [emptyEnd, fullEnd]: readonly [number, number],
  travellers: readonly [number, number, number],
  till: number,
): PlayStepRecord {
  return {
    time,
    ridersOf100: simulated(riders),
    demandLevel: demand,
    stationsEmptyStart: simulated(0),
    stationsFullStart: simulated(0),
    stationsEmptyEnd: simulated(emptyEnd),
    stationsFullEnd: simulated(fullEnd),
    travellers: modes(travellers),
    tillChf: simulated(till),
  };
}

function totals(
  [ptBike, ptOnly, car]: readonly [number, number, number],
  till: number,
  stepsPresent: readonly string[],
  net: readonly [number, number, number],
) {
  return {
    shareOf100: { ptBike: shares(ptBike), ptOnly: shares(ptOnly), car: shares(car) },
    ridersOf100: shares(ptBike),
    tillChf: simulated(till),
    travellers: modes([ptBike * 10, ptOnly * 10, car * 10]),
    stepsPresent,
    netChangeVsFlat: modes(net),
  };
}

// The flat day has no stored result at 07:00, so the cell day's totals read 06:00 and 08:00.
const flatDay: PlayDayRecord = {
  kind: 'flat',
  flatDayId: null,
  totals: totals([18, 47, 35], 1850, ['0600', '0800'], [0, 0, 0]),
  steps: [
    step('0600', 18, 50, [0, 0], [18, 47, 35], 600),
    null,
    step('0800', 20, 140, [1, 1], [20, 45, 35], 700),
  ],
};

export const sampleDays: PlayDays<PlayDayRecord> = {
  days: {
    flat: flatDay,
    'd1-8_d3-yes': {
      kind: 'cell',
      flatDayId: 'flat',
      totals: totals([25, 45, 30], 1500, ['0600', '0800'], [17, -7, -10]),
      steps: [
        step('0600', 25, 50, [0, 0], [25, 45, 30], 500),
        step('0700', 27, 110, [0, 0], [27, 43, 30], 520),
        step('0800', 30, 140, [0, 0], [30, 40, 30], 480),
      ],
    },
  },
};

const offer = (status: PairOffer['status'], tipping: number): PairOffer => ({
  arcId: `${status}-1`,
  tripKey: `BICYCLE:H1>stop|TRAM:stop>H2 ${status}`,
  status,
  bestOther: 'pt_only',
  bikePrice: lab(2),
  minutes: lab(15),
  minutesSaved: { value: 11, producer: 'demonstrator', rule: 'minutes-saved v1' },
  tippingPrice: { value: tipping, producer: 'model', rule: 'tipping-price v1' },
});

export const samplePairs: PlayPairs = {
  workedExample: {
    originHub: 'H1',
    destinationHub: 'H2',
    steps: {
      '0800': {
        car: [{ arcId: 'car_1', minutes: lab(24), costChf: lab(0.5) }],
        ptOnly: [{ arcId: '1p', minutes: lab(26), costChf: lab(2) }],
      },
    },
    days: {
      flat: {
        '0800': [offer('offered_nobody', 1.25), offer('carried', 1.1), offer('not_offered', 0.9)],
      },
    },
  },
};

const priced = (value: number): Figure => ({ value, producer: 'model', rule: null });

function dayPair(
  origin: string,
  destination: string,
  travellers: readonly [number, number, number],
  price: number,
): DayPair {
  return {
    originHub: origin,
    destinationHub: destination,
    travellers: modes(travellers),
    offers: [
      { arcId: `${origin}-${destination}-1`, status: 'carried', bikePrice: priced(price) },
      { arcId: `${origin}-${destination}-2`, status: 'offered_nobody', bikePrice: priced(2) },
    ],
  };
}

function dayStep(time: string, [s1, s2]: readonly [number, number], pairs: DayPair[]) {
  return {
    time,
    stationsEnd: [
      { id: 's-1', bikes: simulated(s1) },
      { id: 's-2', bikes: simulated(s2) },
    ],
    pairs,
  };
}

export const sampleDayFlat: PlayDayFileRecord = {
  steps: [
    {
      time: '0600',
      stationsEnd: [{ id: 's-1', bikes: simulated(4) }],
      pairs: [dayPair('H1', 'H2', [120, 300, 200], 2), dayPair('H2', 'H1', [60, 170, 150], 2)],
    },
    null,
    dayStep('0800', [0, 10], [dayPair('H1', 'H2', [130, 280, 210], 2)]),
  ],
};

const cellDay: PlayDayFileRecord = {
  steps: [
    dayStep('0600', [6, 6], [dayPair('H1', 'H2', [150, 280, 190], 1.2)]),
    dayStep('0700', [3, 9], [dayPair('H1', 'H2', [160, 270, 180], 1.1)]),
    dayStep('0800', [0, 10], [dayPair('H1', 'H2', [170, 260, 170], 0.9)]),
  ],
};

/** The bundle's `day-{id}.json` by day id, mapped. */
export const sampleDayFiles: Readonly<Record<string, PlayDayFileRecord>> = {
  'd1-0_d3-no': cellDay,
  'd1-8_d3-yes': cellDay,
};

const LAZY_FILES: readonly PlayFileName[] = [
  'pairs.json',
  'geometry.json',
  'who-pays.json',
  'day-d1-0_d3-no.json',
  'day-d1-8_d3-yes.json',
];

const DAY_FILE = /^day-(.+)\.json$/;

function lazyFile(name: PlayFileName): PlayLazyFile {
  if (name === 'pairs.json') return { name, pairs: samplePairs };
  if (name === 'geometry.json' || name === 'who-pays.json') return { name };
  const day = sampleDayFiles[DAY_FILE.exec(name)?.[1] ?? ''] ?? { steps: [] };
  return { name, day };
}

const CORE_FILES = ['manifest.json', 'city.json', 'days.json', 'day-flat.json'] as const;

/**
 * An in-memory bundle: one default bundle with the sample files above. `fail(file)` makes that
 * file refuse to load until `release(file)`; `calls` lists every file asked for, in order.
 */
export function fakePlayBundleSource(index: PlayIndex = defaultIndex()) {
  const failing = new Set<string>();
  const calls: string[] = [];

  const check = (file: string) => {
    calls.push(file);
    if (failing.has(file)) return Promise.reject(new PlayLoadFailed(file, 'refused by the fake'));
    return null;
  };

  const source: PlayBundleSource = {
    loadIndex: () => check('index.json') ?? Promise.resolve(index),
    loadCore: (bundleId) => {
      for (const file of CORE_FILES) {
        const refused = check(file);
        if (refused !== null) return refused;
      }
      if (bundleId !== SAMPLE_BUNDLE_ID) {
        return Promise.reject(new PlayLoadFailed('manifest.json', `no bundle ${bundleId}`));
      }
      const core: PlayCoreFiles = {
        manifest: sampleManifest,
        city: sampleCity,
        days: sampleDays,
        dayFlat: sampleDayFlat,
      };
      return Promise.resolve(core);
    },
    loadFile: (bundleId, name) => {
      const refused = check(name);
      if (refused !== null) return refused;
      if (bundleId !== SAMPLE_BUNDLE_ID || !LAZY_FILES.includes(name)) {
        return Promise.reject(new PlayLoadFailed(name, 'not in the bundle'));
      }
      return Promise.resolve(lazyFile(name));
    },
  };

  return {
    source,
    calls,
    fail: (file: string) => {
      failing.add(file);
    },
    release: (file: string) => {
      failing.delete(file);
    },
  };
}

function defaultIndex(): PlayIndex {
  return {
    bundles: [{ id: SAMPLE_BUNDLE_ID, data: 'sample', exportedAt: '2026-12-28T05:21:56Z' }],
    defaultId: SAMPLE_BUNDLE_ID,
  };
}
