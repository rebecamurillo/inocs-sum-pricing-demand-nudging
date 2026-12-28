import type {
  Figure,
  PairOffer,
  PlayCity,
  PlayDayFigures,
  PlayDayFile,
  PlayDays,
  PlayPairs,
  PlayStepFigures,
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

export const sampleCity: PlayCity = {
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
    },
    {
      id: 's-2',
      lat: 46.198,
      lon: 6.141,
      capacity: { value: 10, producer: 'real_city', rule: null },
    },
  ],
  lines: [{ originHub: 'H1', destinationHub: 'H2' }],
};

function step(
  time: string,
  riders: number,
  demand: number,
  [emptyEnd, fullEnd]: readonly [number, number],
): PlayStepFigures {
  return {
    time,
    ridersOf100: simulated(riders),
    demandLevel: demand,
    stationsEmptyStart: simulated(0),
    stationsFullStart: simulated(0),
    stationsEmptyEnd: simulated(emptyEnd),
    stationsFullEnd: simulated(fullEnd),
  };
}

function totals(ptBike: number, ptOnly: number, car: number, till: number) {
  return {
    shareOf100: { ptBike: shares(ptBike), ptOnly: shares(ptOnly), car: shares(car) },
    ridersOf100: shares(ptBike),
    tillChf: simulated(till),
    travellers: {
      ptBike: simulated(ptBike * 10),
      ptOnly: simulated(ptOnly * 10),
      car: simulated(car * 10),
    },
  };
}

const flatDay: PlayDayFigures = {
  kind: 'flat',
  flatDayId: null,
  totals: totals(18, 47, 35, 1850),
  steps: [step('0600', 18, 50, [0, 0]), null, step('0800', 20, 140, [1, 1])],
};

export const sampleDays: PlayDays<PlayDayFigures> = {
  days: {
    flat: flatDay,
    'd1-8_d3-yes': {
      kind: 'cell',
      flatDayId: 'flat',
      totals: totals(25, 45, 30, 1500),
      steps: [
        step('0600', 25, 50, [0, 0]),
        step('0700', 27, 110, [0, 0]),
        step('0800', 30, 140, [0, 0]),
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

export const sampleDayFlat: PlayDayFile = {
  steps: [
    { stationsEnd: [{ id: 's-1', bikes: simulated(4) }] },
    null,
    {
      stationsEnd: [
        { id: 's-1', bikes: simulated(0) },
        { id: 's-2', bikes: simulated(10) },
      ],
    },
  ],
};

const LAZY_FILES: readonly PlayFileName[] = [
  'pairs.json',
  'geometry.json',
  'who-pays.json',
  'day-d1-0_d3-no.json',
  'day-d1-8_d3-yes.json',
];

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
      const file: PlayLazyFile = name === 'pairs.json' ? { name, pairs: samplePairs } : { name };
      return Promise.resolve(file);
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
