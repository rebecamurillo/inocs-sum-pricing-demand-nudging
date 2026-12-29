import type {
  DayPair,
  Figure,
  PairOffer,
  PairOfferRecord,
  PlayCityRecord,
  PlayDayCompareRecord,
  PlayDayFileRecord,
  PlayDays,
  PlayGeometry,
  PlayPairsRecord,
  PlayStepRecord,
  PlayFileName,
  PlayIndex,
  PlayLazyFile,
  PlayManifestRecord,
  PlayWhoPays,
} from '../../domain/play-bundle';
import { PlayLoadFailed } from '../errors';
import type { PlayBundleSource, PlayCoreFiles } from './play-bundle-source';

export const SAMPLE_BUNDLE_ID = 'sample-test';
/** The committed sample's `board_hash`, which the fake's index entry carries. */
export const SAMPLE_BOARD_HASH = '219e3f241e3d';

const simulated = (value: number): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});
const lab = (value: number): Figure => ({ value, producer: 'lab_input', rule: null });
const priced = (value: number): Figure => ({ value, producer: 'model', rule: null });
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

export const sampleManifest: PlayManifestRecord = {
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
    ptFareIntermodal: null,
    docks: lab(20),
    bikesAtStart: lab(12),
    hubCount: lab(2),
    stationCount: lab(2),
    parkingFee: { flat: lab(2.8), 'd1-8_d3-yes': lab(2.8), 'city-parking-5': lab(5) },
  },
  stops: [
    {
      kind: 'quiet',
      time: '0700',
      pair: PAIR,
      inputs: { 'd1-8_d3-yes': { stationsShortAtTraveller: simulated(3) } },
      stations: {},
    },
    {
      kind: 'traveller',
      time: '0800',
      pair: PAIR,
      inputs: {
        'd1-8_d3-yes': { bikePriceMin: priced(0.6), bikePriceMax: priced(1.2) },
        flat: { bikePriceMin: lab(2), bikePriceMax: lab(2) },
      },
      stations: {},
    },
    {
      kind: 'evening',
      time: '0800',
      pair: null,
      inputs: {
        'd1-8_d3-yes': { stationsShortStart: simulated(4) },
        flat: { stationsShortStart: simulated(6) },
      },
      stations: { 'd1-8_d3-yes': [{ id: 's-1', state: 'empty' }] },
    },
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
  extraDays: [
    { id: 'd1-8_d3-yes', kind: 'model_default', labelKey: 'extra.model_default' },
    { id: 'city-parking-5', kind: 'city_card', labelKey: 'extra.city_parking_5' },
  ],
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
  meanBikePrice = 2,
) {
  return {
    shareOf100: { ptBike: shares(ptBike), ptOnly: shares(ptOnly), car: shares(car) },
    ridersOf100: shares(ptBike),
    tillChf: simulated(till),
    travellers: modes([ptBike * 10, ptOnly * 10, car * 10]),
    stepsPresent,
    netChangeVsFlat: modes(net),
    meanBikePriceChf: simulated(meanBikePrice),
  };
}

// The flat day has no stored result at 07:00, so the cell day's totals read 06:00 and 08:00.
const flatDay: PlayDayCompareRecord = {
  kind: 'flat',
  flatDayId: null,
  moreBikes: null,
  totals: totals([18, 47, 35], 1850, ['0600', '0800'], [0, 0, 0]),
  steps: [
    step('0600', 18, 50, [0, 0], [18, 47, 35], 600),
    null,
    step('0800', 20, 140, [1, 1], [20, 45, 35], 700),
  ],
};

// The visitor's day of most tests; the board's other cells have no stored day but `d1-0_d3-no`
// (S-6's "Compare by" rows read a gap for them).
const cellDay8Yes: PlayDayCompareRecord = {
  kind: 'cell',
  flatDayId: 'flat',
  moreBikes: null,
  totals: totals([25, 45, 30], 1500, ['0600', '0800'], [17, -7, -10], 1.2),
  steps: [
    step('0600', 25, 50, [0, 0], [25, 45, 30], 500),
    step('0700', 27, 110, [0, 0], [27, 43, 30], 520),
    step('0800', 30, 140, [0, 0], [30, 40, 30], 480),
  ],
};

export const sampleDays: PlayDays<PlayDayCompareRecord> = {
  days: {
    flat: flatDay,
    'd1-8_d3-yes': cellDay8Yes,
    'd1-0_d3-no': {
      kind: 'cell',
      flatDayId: 'flat',
      moreBikes: null,
      totals: totals([21, 49, 30], 1700, ['0600', '0800'], [3, -2, -1], 1.5),
      steps: [
        step('0600', 21, 50, [1, 0], [21, 49, 30], 560),
        step('0700', 22, 110, [1, 1], [22, 48, 30], 570),
        step('0800', 22, 140, [2, 1], [22, 48, 30], 570),
      ],
    },
    // The city card's day: parking at CHF 5 on the reference setting.
    'city-parking-5': {
      kind: 'extra',
      flatDayId: 'flat',
      moreBikes: null,
      totals: totals([29, 45, 26], 1600, ['0600', '0800'], [21, -7, -14], 1.3),
      steps: [
        step('0600', 29, 50, [0, 1], [29, 45, 26], 520),
        step('0700', 30, 110, [0, 1], [30, 44, 26], 540),
        step('0800', 31, 140, [1, 1], [31, 43, 26], 540),
      ],
    },
  },
};

/** A board with D5 "more bikes" (a later version, F-165): each cell twice, `today` and `more`. */
export const sampleManifestWithD5: PlayManifestRecord = {
  ...sampleManifest,
  board: {
    decisions: [
      ...sampleManifest.board.decisions,
      {
        id: 'd5',
        labelKey: 'board.d5',
        options: [
          { id: 'today', value: 1 },
          { id: 'more', value: 1.5 },
        ],
      },
    ],
    cells: sampleManifest.board.cells.flatMap((cell) => [
      { dayId: cell.dayId, options: { ...cell.options, d5: 'today' } },
      { dayId: `${cell.dayId}_d5-more`, options: { ...cell.options, d5: 'more' } },
    ]),
  },
};

const demonstrated = (value: number): Figure => ({ value, producer: 'demonstrator', rule: null });

/** The days of the D5 board: the sample's, and the `more` day of the visitor's cell. */
export const sampleDaysWithD5: PlayDays<PlayDayCompareRecord> = {
  days: {
    ...sampleDays.days,
    'd1-8_d3-yes_d5-more': {
      ...cellDay8Yes,
      totals: totals([28, 44, 28], 1400, ['0600', '0800'], [20, -8, -12], 1.2),
      moreBikes: { added: demonstrated(6), notFit: demonstrated(1) },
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

const TRAVELLER_MODES = {
  car: [{ arcId: 'car_1', minutes: lab(24), costChf: lab(0.5) }],
  ptOnly: [
    { arcId: '2p', minutes: lab(30), costChf: lab(2.2) },
    { arcId: '1p', minutes: lab(26), costChf: lab(2) },
  ],
};

/** A trip of the traveller stop's pair, by its arc id. */
function trip(
  arcId: 'A' | 'B',
  status: PairOffer['status'],
  price: number,
  tipping: number | null,
): PairOfferRecord {
  const bikeFirst = arcId === 'A';
  return {
    arcId,
    tripKey: bikeFirst ? 'BICYCLE:H1>stop|TRAM:stop>H2' : 'TRAM:H1>stop|BICYCLE:stop>H2',
    status,
    bestOther: 'pt_only',
    bikePrice: status === 'offered_nobody' && price === 2 ? lab(2) : priced(price),
    minutes: lab(bikeFirst ? 15 : 19),
    minutesSaved: {
      value: bikeFirst ? 11 : 7,
      producer: 'demonstrator',
      rule: 'minutes-saved v1',
    },
    tippingPrice: { value: tipping, producer: 'model', rule: 'tipping-price v1' },
    legs: bikeFirst
      ? [
          { mode: 'BICYCLE', fromName: 'Cornavin', toName: 'stop' },
          { mode: 'TRAM', fromName: 'stop', toName: 'Plainpalais' },
        ]
      : [
          { mode: 'TRAM', fromName: 'Cornavin', toName: 'stop' },
          { mode: 'BICYCLE', fromName: 'stop', toName: 'Plainpalais' },
        ],
  };
}

export const samplePairs: PlayPairsRecord = {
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
  // The visitor's day `d1-8_d3-yes` has two carried trips at the traveller stop's 08:00; trip A
  // runs at 07:00 too, at the same price. The flat day carries nobody on trip A.
  traveller: {
    originHub: 'H1',
    destinationHub: 'H2',
    steps: { '0700': TRAVELLER_MODES, '0800': TRAVELLER_MODES },
    days: {
      'd1-8_d3-yes': {
        '0700': [trip('A', 'carried', 1.2, 1.25)],
        '0800': [
          trip('A', 'carried', 1.2, 1.25),
          trip('B', 'carried', 0.6, 0.65),
          { ...trip('B', 'not_offered', 0.4, null), arcId: 'C', tripKey: 'BICYCLE:H1>H2' },
        ],
      },
      flat: {
        '0700': [trip('A', 'offered_nobody', 2, 1.25)],
        '0800': [trip('A', 'offered_nobody', 2, 1.25)],
      },
    },
    split: {
      'd1-8_d3-yes': {
        '0800': [
          { arcId: 'A', mode: 'pt_bike', travellers: simulated(80), travellersFlat: simulated(0) },
          { arcId: 'B', mode: 'pt_bike', travellers: simulated(60), travellersFlat: simulated(0) },
          {
            arcId: '1p',
            mode: 'pt_only',
            travellers: simulated(200),
            travellersFlat: simulated(300),
          },
          {
            arcId: 'car_1',
            mode: 'car',
            travellers: simulated(100),
            travellersFlat: simulated(140),
          },
        ],
      },
    },
  },
};

export const sampleGeometry: PlayGeometry = {
  routes: {
    '0800/A': {
      mode: 'pt_bike',
      polyline: [
        [46.21, 6.142],
        [46.204, 6.1415],
        [46.198, 6.141],
      ],
    },
    '0800/B': {
      mode: 'pt_bike',
      polyline: [
        [46.21, 6.142],
        [46.198, 6.141],
      ],
    },
  },
};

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

const hubPays = (name: string, mean: number, more: number, less: number) => ({
  name,
  meanDiffVsFlatChf: simulated(mean),
  payMore: simulated(more),
  payLess: simulated(less),
});

/**
 * `who-pays.json`, mapped: on the visitor's day some pay more from Cornavin and everyone pays
 * less from Plainpalais; on `d1-0_d3-no` everyone pays more; the flat day is not separable and
 * the city card's day is missing (read as not separable).
 */
export const sampleWhoPays: PlayWhoPays = {
  days: {
    flat: { kind: 'not_separable' },
    'd1-8_d3-yes': {
      kind: 'hubs',
      hubs: {
        H1: hubPays('Cornavin', 0.25, 30, 20),
        H2: hubPays('Plainpalais', -0.6, 0, 40),
      },
    },
    'd1-0_d3-no': { kind: 'hubs', hubs: { H1: hubPays('Cornavin', 0.4, 12, 0) } },
  },
};

const LAZY_FILES: readonly PlayFileName[] = [
  'pairs.json',
  'geometry.json',
  'who-pays.json',
  'day-d1-0_d3-no.json',
  'day-d1-8_d3-yes.json',
];

const DAY_FILE = /^day-(.+)\.json$/;

function lazyFile(name: PlayFileName, whoPays: PlayWhoPays): PlayLazyFile {
  if (name === 'pairs.json') return { name, pairs: samplePairs };
  if (name === 'geometry.json') return { name, geometry: sampleGeometry };
  if (name === 'who-pays.json') return { name, whoPays };
  const day = sampleDayFiles[DAY_FILE.exec(name)?.[1] ?? ''] ?? { steps: [] };
  return { name, day };
}

const CORE_FILES = ['manifest.json', 'city.json', 'days.json', 'day-flat.json'] as const;

/**
 * An in-memory bundle: one default bundle with the sample files above. `fail(file)` makes that
 * file refuse to load until `release(file)`; `calls` lists every file asked for, in order.
 * `others` holds more bundles by id, each with its own manifest and the sample's other files
 * (a scenario-2 bundle paired with the sample).
 */
export function fakePlayBundleSource(
  index: PlayIndex = defaultIndex(),
  files: {
    readonly manifest?: PlayManifestRecord;
    readonly days?: PlayDays<PlayDayCompareRecord>;
    readonly whoPays?: PlayWhoPays;
    readonly others?: Readonly<Record<string, PlayManifestRecord>>;
  } = {},
) {
  const others = files.others ?? {};
  const held = (bundleId: string) =>
    bundleId === SAMPLE_BUNDLE_ID || Object.hasOwn(others, bundleId);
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
      if (!held(bundleId)) {
        return Promise.reject(new PlayLoadFailed('manifest.json', `no bundle ${bundleId}`));
      }
      const core: PlayCoreFiles = {
        manifest:
          bundleId === SAMPLE_BUNDLE_ID
            ? (files.manifest ?? sampleManifest)
            : (others[bundleId] ?? sampleManifest),
        city: sampleCity,
        days: files.days ?? sampleDays,
        dayFlat: sampleDayFlat,
      };
      return Promise.resolve(core);
    },
    loadFile: (bundleId, name) => {
      const refused = check(name);
      if (refused !== null) return refused;
      if (!held(bundleId) || !LAZY_FILES.includes(name)) {
        return Promise.reject(new PlayLoadFailed(name, 'not in the bundle'));
      }
      return Promise.resolve(lazyFile(name, files.whoPays ?? sampleWhoPays));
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
    bundles: [
      {
        id: SAMPLE_BUNDLE_ID,
        data: 'sample',
        exportedAt: '2026-12-28T05:21:56Z',
        scenario: 1,
        pairsWith: null,
        boardHash: SAMPLE_BOARD_HASH,
      },
    ],
    defaultId: SAMPLE_BUNDLE_ID,
  };
}
