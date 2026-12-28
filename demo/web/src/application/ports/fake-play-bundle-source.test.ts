import { describe, expect, it } from 'vitest';
import { PlayLoadFailed } from '../errors';
import {
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
  sampleManifest,
  samplePairs,
} from './fake-play-bundle-source';

describe('fakePlayBundleSource', () => {
  it('serves the index, the core files and the lazy files, and records the calls', async () => {
    const { source, calls } = fakePlayBundleSource();

    expect((await source.loadIndex()).defaultId).toBe(SAMPLE_BUNDLE_ID);
    expect((await source.loadCore(SAMPLE_BUNDLE_ID)).manifest).toBe(sampleManifest);
    expect(await source.loadFile(SAMPLE_BUNDLE_ID, 'geometry.json')).toEqual({
      name: 'geometry.json',
    });
    expect(await source.loadFile(SAMPLE_BUNDLE_ID, 'pairs.json')).toEqual({
      name: 'pairs.json',
      pairs: samplePairs,
    });
    expect(calls).toContain('index.json');
    expect(calls).toContain('days.json');
    expect(calls.at(-1)).toBe('pairs.json');
  });

  it('fails a named file until it is released', async () => {
    const fake = fakePlayBundleSource();
    fake.fail('city.json');
    fake.fail('day-d1-0_d3-no.json');

    await expect(fake.source.loadCore(SAMPLE_BUNDLE_ID)).rejects.toMatchObject({
      file: 'city.json',
    });
    await expect(fake.source.loadFile(SAMPLE_BUNDLE_ID, 'day-d1-0_d3-no.json')).rejects.toThrow(
      PlayLoadFailed,
    );
    fake.release('city.json');
    await expect(fake.source.loadCore(SAMPLE_BUNDLE_ID)).resolves.toBeDefined();
  });

  it('fails the index, a bundle it does not hold and a file not in the bundle', async () => {
    const fake = fakePlayBundleSource();
    fake.fail('index.json');

    await expect(fake.source.loadIndex()).rejects.toMatchObject({ file: 'index.json' });
    await expect(fake.source.loadCore('other')).rejects.toMatchObject({ file: 'manifest.json' });
    await expect(fake.source.loadFile(SAMPLE_BUNDLE_ID, 'day-x.json')).rejects.toMatchObject({
      file: 'day-x.json',
    });
  });
});
