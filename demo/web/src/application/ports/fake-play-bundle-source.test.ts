import { describe, expect, it } from 'vitest';
import { PlayLoadFailed } from '../errors';
import {
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
  sampleDayFiles,
  sampleDays,
  sampleGeometry,
  sampleDaysWithD5,
  sampleManifest,
  sampleManifestWithD5,
  samplePairs,
  sampleWhoPays,
} from './fake-play-bundle-source';

describe('fakePlayBundleSource', () => {
  it('serves the index, the core files and the lazy files, and records the calls', async () => {
    const { source, calls } = fakePlayBundleSource();

    expect((await source.loadIndex()).defaultId).toBe(SAMPLE_BUNDLE_ID);
    expect((await source.loadCore(SAMPLE_BUNDLE_ID)).manifest).toBe(sampleManifest);
    expect(await source.loadFile(SAMPLE_BUNDLE_ID, 'geometry.json')).toEqual({
      name: 'geometry.json',
      geometry: sampleGeometry,
    });
    expect(await source.loadFile(SAMPLE_BUNDLE_ID, 'pairs.json')).toEqual({
      name: 'pairs.json',
      pairs: samplePairs,
    });
    expect(calls).toContain('index.json');
    expect(calls).toContain('days.json');
    expect(calls.at(-1)).toBe('pairs.json');
  });

  it('serves its day files mapped, with per-pair travellers and offers', async () => {
    const { source } = fakePlayBundleSource();
    const file = await source.loadFile(SAMPLE_BUNDLE_ID, 'day-d1-8_d3-yes.json');

    expect(file).toEqual({ name: 'day-d1-8_d3-yes.json', day: sampleDayFiles['d1-8_d3-yes'] });
    if (!('day' in file)) throw new Error('the day file is not mapped');
    expect(file.day.steps).toHaveLength(sampleManifest.steps.length);
    const pair = file.day.steps[0]?.pairs[0];
    expect(pair?.travellers.ptBike.value).toBeGreaterThan(0);
    expect(pair?.offers.length).toBeGreaterThan(0);
    // The flat day of the cell day is the core's day-flat.json.
    expect(sampleDays.days['d1-8_d3-yes']?.flatDayId).toBe('flat');
    expect(sampleDays.days['d1-8_d3-yes']?.totals.stepsPresent).toEqual(['0600', '0800']);
  });

  it("serves the stops' inputs, the traveller's pair and the geometry S-5 reads", () => {
    const [quiet, traveller, evening] = sampleManifest.stops;
    expect(quiet?.inputs['d1-8_d3-yes']?.stationsShortAtTraveller?.value).toBe(3);
    expect(traveller?.inputs['d1-8_d3-yes']?.bikePriceMax?.value).toBe(1.2);
    expect(evening?.inputs.flat?.stationsShortStart?.value).toBe(6);
    expect(evening?.stations['d1-8_d3-yes']).toEqual([{ id: 's-1', state: 'empty' }]);
    const offers = samplePairs.traveller.days['d1-8_d3-yes']?.['0800'] ?? [];
    expect(offers.filter((item) => item.status === 'carried')).toHaveLength(2);
    expect(offers[0]?.legs.map((leg) => leg.mode)).toEqual(['BICYCLE', 'TRAM']);
    expect(samplePairs.traveller.split['d1-8_d3-yes']?.['0800']).toHaveLength(4);
    expect(sampleGeometry.routes['0800/A']?.polyline.length).toBeGreaterThan(1);
  });

  it('serves the fields S-6 reads: extra days, the mean bike price, more_bikes, the index scenario', async () => {
    const { source } = fakePlayBundleSource();
    const core = await source.loadCore(SAMPLE_BUNDLE_ID);

    expect(core.manifest.extraDays.map((extra) => extra.kind)).toEqual([
      'model_default',
      'city_card',
    ]);
    expect(core.days.days.flat?.totals.meanBikePriceChf.value).toBe(2);
    expect(core.days.days['d1-8_d3-yes']?.moreBikes).toBeNull();
    const index = await source.loadIndex();
    expect(index.bundles[0]?.scenario).toBe(1);
    expect(index.bundles[0]?.pairsWith).toBeNull();
  });

  it('serves another manifest and other days when given, for a board with D5', async () => {
    const { source } = fakePlayBundleSource(undefined, {
      manifest: sampleManifestWithD5,
      days: sampleDaysWithD5,
    });
    const core = await source.loadCore(SAMPLE_BUNDLE_ID);

    expect(core.manifest.board.decisions.map((decision) => decision.id)).toContain('d5');
    const more = core.manifest.board.cells.filter((cell) => cell.options.d5 === 'more');
    expect(more).toHaveLength(core.manifest.board.cells.length / 2);
    const stored = more.find((cell) => Object.hasOwn(core.days.days, cell.dayId));
    expect(core.days.days[stored?.dayId ?? '']?.moreBikes?.added.value).toBe(6);
  });

  it('serves who-pays.json: hubs for the cell days, the flat day not separable (S-7)', async () => {
    const { source } = fakePlayBundleSource();
    const file = await source.loadFile(SAMPLE_BUNDLE_ID, 'who-pays.json');

    expect(file).toEqual({ name: 'who-pays.json', whoPays: sampleWhoPays });
    expect(sampleWhoPays.days.flat).toEqual({ kind: 'not_separable' });
    for (const cell of sampleManifest.board.cells) {
      if (!Object.hasOwn(sampleDays.days, cell.dayId)) continue;
      expect(sampleWhoPays.days[cell.dayId]?.kind).toBe('hubs');
    }
  });

  it('serves another who-pays.json when given', async () => {
    const whoPays = { days: { 'd1-8_d3-yes': { kind: 'not_separable' as const } } };
    const { source } = fakePlayBundleSource(undefined, { whoPays });

    expect(await source.loadFile(SAMPLE_BUNDLE_ID, 'who-pays.json')).toEqual({
      name: 'who-pays.json',
      whoPays,
    });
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
