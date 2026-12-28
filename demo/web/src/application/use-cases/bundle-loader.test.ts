import { describe, expect, it } from 'vitest';
import { PlayLoadFailed } from '../errors';
import {
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
  sampleManifest,
  sampleWhoPays,
} from '../ports/fake-play-bundle-source';
import { defaultBundleData, loadPlayBundle, loadPlayFile } from './load-play-bundle';

describe('loadPlayBundle', () => {
  it('reads the index, then the default bundle’s manifest, city, days and flat day', async () => {
    const { source, calls } = fakePlayBundleSource();
    const core = await loadPlayBundle(source);

    expect(calls).toEqual([
      'index.json',
      'manifest.json',
      'city.json',
      'days.json',
      'day-flat.json',
    ]);
    expect(core.indexEntry.id).toBe(SAMPLE_BUNDLE_ID);
    expect(core.manifest).toBe(sampleManifest);
  });

  it("holds every bundle of the index, for S-6's integrated-ticket card", async () => {
    const other = {
      id: 'other-scenario-2',
      data: 'sample' as const,
      exportedAt: '2026-12-28T05:21:56Z',
      scenario: 2 as const,
      pairsWith: SAMPLE_BUNDLE_ID,
    };
    const { source } = fakePlayBundleSource({
      bundles: [
        { id: SAMPLE_BUNDLE_ID, data: 'sample', exportedAt: '2026-12-28T05:21:56Z' },
        other,
      ],
      defaultId: SAMPLE_BUNDLE_ID,
    });
    const core = await loadPlayBundle(source);

    expect(core.bundles.map((bundle) => bundle.id)).toEqual([SAMPLE_BUNDLE_ID, other.id]);
    expect(core.bundles[1]).toEqual(other);
  });

  it('loads the core once per source: a second read asks for nothing', async () => {
    const { source, calls } = fakePlayBundleSource();
    const first = await loadPlayBundle(source);
    const second = await loadPlayBundle(source);

    expect(second).toBe(first);
    expect(calls).toHaveLength(5);
    // Another source (another visit) loads again.
    const other = fakePlayBundleSource();
    await loadPlayBundle(other.source);
    expect(other.calls).toHaveLength(5);
  });

  it('fails with the index when its default names no listed bundle', async () => {
    const { source, calls } = fakePlayBundleSource({
      bundles: [{ id: SAMPLE_BUNDLE_ID, data: 'sample', exportedAt: '2026-12-28T05:21:56Z' }],
      defaultId: 'missing-folder',
    });

    const failure = loadPlayBundle(source);
    await expect(failure).rejects.toThrow(PlayLoadFailed);
    await expect(failure).rejects.toMatchObject({ file: 'index.json' });
    expect(calls).toEqual(['index.json']);
  });

  it('forgets a failure, so that Try again loads the files again', async () => {
    const fake = fakePlayBundleSource();
    fake.fail('days.json');

    await expect(loadPlayBundle(fake.source)).rejects.toMatchObject({ file: 'days.json' });
    fake.release('days.json');
    const core = await loadPlayBundle(fake.source);

    expect(core.manifest.bundleId).toBe(SAMPLE_BUNDLE_ID);
    expect(fake.calls.filter((file) => file === 'index.json')).toHaveLength(2);
    // Loaded now: kept.
    await loadPlayBundle(fake.source);
    expect(fake.calls.filter((file) => file === 'index.json')).toHaveLength(2);
  });
});

describe('loadPlayFile', () => {
  it('reads a lazy file of the bundle through the source', async () => {
    const { source, calls } = fakePlayBundleSource();

    expect(await loadPlayFile(source, SAMPLE_BUNDLE_ID, 'who-pays.json')).toEqual({
      name: 'who-pays.json',
      whoPays: sampleWhoPays,
    });
    expect(calls).toEqual(['who-pays.json']);
  });

  it('fails with the file it could not read', async () => {
    const fake = fakePlayBundleSource();
    fake.fail('day-d1-0_d3-no.json');

    await expect(
      loadPlayFile(fake.source, SAMPLE_BUNDLE_ID, 'day-d1-0_d3-no.json'),
    ).rejects.toMatchObject({ file: 'day-d1-0_d3-no.json' });
  });
});

describe('defaultBundleData', () => {
  it("reads the default bundle's data from the index only", async () => {
    const { source, calls } = fakePlayBundleSource();

    expect(await defaultBundleData(source)).toBe('sample');
    expect(calls).toEqual(['index.json']);
  });

  it('reads computed when the default entry says so', async () => {
    const { source } = fakePlayBundleSource({
      bundles: [
        { id: 'other', data: 'sample', exportedAt: '2026-12-28T05:21:56Z' },
        { id: SAMPLE_BUNDLE_ID, data: 'computed', exportedAt: '2026-12-28T05:21:56Z' },
      ],
      defaultId: SAMPLE_BUNDLE_ID,
    });

    expect(await defaultBundleData(source)).toBe('computed');
  });

  it('fails with the index when index.json cannot be read', async () => {
    const fake = fakePlayBundleSource();
    fake.fail('index.json');

    await expect(defaultBundleData(fake.source)).rejects.toMatchObject({ file: 'index.json' });
  });

  it('fails with the index when its default names no listed bundle', async () => {
    const { source, calls } = fakePlayBundleSource({
      bundles: [{ id: SAMPLE_BUNDLE_ID, data: 'sample', exportedAt: '2026-12-28T05:21:56Z' }],
      defaultId: 'missing-folder',
    });

    const failure = defaultBundleData(source);
    await expect(failure).rejects.toThrow(PlayLoadFailed);
    await expect(failure).rejects.toMatchObject({ file: 'index.json' });
    expect(calls).toEqual(['index.json']);
  });
});
