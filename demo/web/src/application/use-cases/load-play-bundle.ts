import type {
  BundleData,
  PlayCore,
  PlayFileName,
  PlayIndex,
  PlayIndexEntry,
  PlayLazyFile,
} from '../../domain/play-bundle';
import { PlayLoadFailed } from '../errors';
import type { PlayBundleSource } from '../ports/play-bundle-source';

// One load per source: the composition root builds one source per visit, so the core files are
// read once however often Play's screens ask (constraint 1).
const loaded = new WeakMap<PlayBundleSource, Promise<PlayCore>>();

function defaultEntry(index: PlayIndex): PlayIndexEntry {
  const indexEntry = index.bundles.find((bundle) => bundle.id === index.defaultId);
  if (indexEntry === undefined) {
    throw new PlayLoadFailed('index.json', `the default ${index.defaultId} is not listed`);
  }
  return indexEntry;
}

async function loadCore(source: PlayBundleSource): Promise<PlayCore> {
  const index = await source.loadIndex();
  const indexEntry = defaultEntry(index);
  const files = await source.loadCore(indexEntry.id);
  return { indexEntry, bundles: index.bundles, ...files };
}

/**
 * The default bundle's index entry and its four first-paint files. A failure is not kept, so
 * that Try again reads the files again; a success is.
 */
export function loadPlayBundle(source: PlayBundleSource): Promise<PlayCore> {
  const known = loaded.get(source);
  if (known !== undefined) return known;
  const load = loadCore(source);
  loaded.set(source, load);
  void load.catch(() => {
    loaded.delete(source);
  });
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
