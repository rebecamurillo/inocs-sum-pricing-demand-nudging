import type {
  Figure,
  PlayCity,
  PlayDayFile,
  PlayDays,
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
        id: 'd3',
        labelKey: 'board.d3',
        options: [
          { id: 'no', value: 0 },
          { id: 'yes', value: 0.5 },
        ],
      },
    ],
    cells: [
      { dayId: 'd1-0_d3-no', options: { d1: '0', d3: 'no' } },
      { dayId: 'd1-8_d3-yes', options: { d1: '8', d3: 'yes' } },
    ],
  },
  flatPrice: { value: 2, producer: 'lab_input', rule: null },
  referenceDayId: 'd1-8_d3-yes',
};

export const sampleCity: PlayCity = {
  hubs: [{ id: 'H1', name: 'Cornavin', lat: 46.21, lon: 6.142 }],
  stations: [
    {
      id: 's-1',
      lat: 46.21,
      lon: 6.142,
      capacity: { value: 20, producer: 'real_city', rule: null },
    },
  ],
};

export const sampleDays: PlayDays = {
  days: {
    flat: {
      kind: 'flat',
      flatDayId: null,
      steps: [
        { time: '0600', ridersOf100: simulated(18) },
        null,
        { time: '0800', ridersOf100: simulated(20) },
      ],
    },
    'd1-8_d3-yes': {
      kind: 'cell',
      flatDayId: 'flat',
      steps: [
        { time: '0600', ridersOf100: simulated(25) },
        { time: '0700', ridersOf100: simulated(27) },
        { time: '0800', ridersOf100: simulated(30) },
      ],
    },
  },
};

export const sampleDayFlat: PlayDayFile = {
  steps: [{ stationsEnd: [{ id: 's-1', bikes: simulated(4) }] }, null, { stationsEnd: [] }],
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
      const file: PlayLazyFile = { name };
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
