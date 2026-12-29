import type {
  BundleData,
  PlayCore,
  PlayFileName,
  PlayIndex,
  PlayIndexEntry,
  PlayLazyFile,
} from '../../domain/play-bundle';
import { integratedFare } from '../../domain/play-menu';
import { PlayLoadFailed } from '../errors';
import type { PlayBundleSource } from '../ports/play-bundle-source';

/** The scenario whose bike + public transport trips pay the integrated fare. */
const INTEGRATED_SCENARIO = 2;

// One load per source and per bundle: the composition root builds one source per visit, so each
// scenario's core files are read once however often Play's screens ask (constraint 1).
const loaded = new WeakMap<PlayBundleSource, Map<string, Promise<PlayCore>>>();

// The cache key of the index default, which no bundle id can be (ids are folder names).
const DEFAULT = '';

function defaultEntry(index: PlayIndex): PlayIndexEntry {
  const indexEntry = index.bundles.find((bundle) => bundle.id === index.defaultId);
  if (indexEntry === undefined) {
    throw new PlayLoadFailed('index.json', `the default ${index.defaultId} is not listed`);
  }
  return indexEntry;
}

function listedEntry(index: PlayIndex, bundleId: string): PlayIndexEntry {
  const indexEntry = index.bundles.find((bundle) => bundle.id === bundleId);
  if (indexEntry === undefined) {
    throw new PlayLoadFailed('index.json', `the bundle ${bundleId} is not listed`);
  }
  return indexEntry;
}

async function loadCore(source: PlayBundleSource, bundleId: string | undefined): Promise<PlayCore> {
  const index = await source.loadIndex();
  const indexEntry = bundleId === undefined ? defaultEntry(index) : listedEntry(index, bundleId);
  const files = await source.loadCore(indexEntry.id);
  // Scenario 2 is "an integrated ticket": without its fare the bundle would be offered under
  // that name and priced at the plain fare, so it is refused (p5 retrospective B6, until the
  // owner decides otherwise).
  if (
    indexEntry.scenario === INTEGRATED_SCENARIO &&
    integratedFare(files.manifest.cityFigures) === null
  ) {
    throw new PlayLoadFailed(
      'manifest.json',
      `the scenario-2 bundle ${indexEntry.id} has no city.pt_fare_intermodal_chf`,
    );
  }
  return { indexEntry, bundles: index.bundles, ...files };
}

/**
 * A bundle's index entry and its four first-paint files: the index default without `bundleId`,
 * else that bundle of the index (the scenario switch). A failure is not kept, so that Try again
 * reads the files again; a success is.
 */
export function loadPlayBundle(source: PlayBundleSource, bundleId?: string): Promise<PlayCore> {
  const key = bundleId ?? DEFAULT;
  const cache = loaded.get(source) ?? new Map<string, Promise<PlayCore>>();
  loaded.set(source, cache);
  const known = cache.get(key);
  if (known !== undefined) return known;
  const load = loadCore(source, bundleId);
  cache.set(key, load);
  void load.then(
    (core) => {
      // The default read by its id later (the switch back) is the same load.
      if (!cache.has(core.indexEntry.id)) cache.set(core.indexEntry.id, load);
    },
    () => {
      cache.delete(key);
    },
  );
  return load;
}

/** A file a step reads after first paint. */
export function loadPlayFile(
  source: PlayBundleSource,
  bundleId: string,
  name: PlayFileName,
): Promise<PlayLazyFile> {
  return source.loadFile(bundleId, name);
}

/** Whether the default bundle holds sample or computed data, read from `index.json` only (Home). */
export async function defaultBundleData(source: PlayBundleSource): Promise<BundleData> {
  return defaultEntry(await source.loadIndex()).data;
}
