import { describe, expect, it, vi } from 'vitest';
import { PlayLoadFailed } from '../../application/errors';
import { HttpPlayBundleSource } from './http-play-bundle-source';

// The committed sample bundle, read through Vite as raw text (the lint gives tests no Node module).
const PLAY_PREFIX = '../../../public';
const committed = import.meta.glob<string>(
  '../../../public/play/**/{index,manifest,city,days,day-flat,who-pays}.json',
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);
const files = new Map(
  Object.entries(committed).map(([path, text]) => [path.slice(PLAY_PREFIX.length), text]),
);
const SAMPLE = 'sample-0aa26a806c3f';

function served(overrides: Record<string, Response | Error> = {}) {
  const requested: string[] = [];
  const fetchFake = vi.fn<typeof fetch>((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    const override = overrides[url];
    if (override instanceof Error) return Promise.reject(override);
    if (override !== undefined) return Promise.resolve(override);
    const text = files.get(url);
    return Promise.resolve(
      text === undefined ? new Response('not found', { status: 404 }) : new Response(text),
    );
  });
  return { source: new HttpPlayBundleSource(fetchFake), requested };
}

describe('HttpPlayBundleSource', () => {
  it('reads the index and maps it to the domain', async () => {
    const { source, requested } = served();
    const index = await source.loadIndex();

    expect(requested).toEqual(['/play/index.json']);
    expect(index.defaultId).toBe(SAMPLE);
    expect(index.bundles).toEqual([
      { id: SAMPLE, data: 'sample', exportedAt: '2026-12-28T05:21:56.843564+00:00' },
    ]);
  });

  it('reads the four core files in order and maps them to the domain', async () => {
    const { source, requested } = served();
    const core = await source.loadCore(SAMPLE);

    expect(requested).toEqual([
      `/play/${SAMPLE}/manifest.json`,
      `/play/${SAMPLE}/city.json`,
      `/play/${SAMPLE}/days.json`,
      `/play/${SAMPLE}/day-flat.json`,
    ]);
    expect(core.manifest.bundleId).toBe(SAMPLE);
    expect(core.manifest.data).toBe('sample');
    expect(core.manifest.stepMinutes).toBe(60);
    expect(core.manifest.steps).toHaveLength(13);
    expect(core.manifest.city).toEqual({
      cityName: 'Geneva',
      centreName: 'Fake stop H1-3',
      radiusKm: { value: 1, producer: 'lab_input', rule: null },
    });
    expect(core.manifest.board.decisions.map((decision) => decision.id)).toEqual([
      'd1',
      'd2',
      'd3',
      'd4',
    ]);
    expect(core.manifest.board.decisions[0]?.labelKey).toBe('board.d1');
    expect(core.manifest.board.cells[0]).toEqual({
      dayId: 'd1-0_d2-0_d3-no_d4-1',
      options: { d1: '0', d2: '0', d3: 'no', d4: '1' },
    });
    expect(core.manifest.flatPrice.value).toBe(2);
    expect(core.manifest.referenceDayId).toBe('model-default');
    expect(core.city.hubs).toHaveLength(6);
    expect(core.city.stations[0]?.capacity.producer).toBe('real_city');
    const flat = core.days.days.flat;
    expect(flat?.kind).toBe('flat');
    expect(flat?.steps[0]?.time).toBe('0600');
    expect(flat?.steps[0]?.ridersOf100.rule).toBe('balanced-score v1');
    expect(core.days.days['d1-0_d2-0_d3-no_d4-1']?.flatDayId).toBe('flat');
    expect(core.dayFlat.steps).toHaveLength(13);
    expect(core.dayFlat.steps[0]?.stationsEnd.length).toBeGreaterThan(0);
  });

  it('reads a lazy file and checks it against the schema', async () => {
    const { source, requested } = served();

    expect(await source.loadFile(SAMPLE, 'who-pays.json')).toEqual({ name: 'who-pays.json' });
    expect(requested).toEqual([`/play/${SAMPLE}/who-pays.json`]);
  });

  it('fails with the file on a document the schema refuses', async () => {
    const { source } = served({
      [`/play/${SAMPLE}/city.json`]: new Response(JSON.stringify({ hubs: 'none' })),
    });

    const failure = source.loadCore(SAMPLE);
    await expect(failure).rejects.toThrow(PlayLoadFailed);
    await expect(failure).rejects.toMatchObject({ file: 'city.json' });
  });

  it('fails with the file on a text that is not JSON', async () => {
    const { source } = served({ '/play/index.json': new Response('{not json') });

    await expect(source.loadIndex()).rejects.toMatchObject({ file: 'index.json' });
  });

  it('fails with the file on an HTTP error', async () => {
    const { source } = served({
      [`/play/${SAMPLE}/days.json`]: new Response('gone', { status: 404 }),
    });

    await expect(source.loadCore(SAMPLE)).rejects.toMatchObject({
      file: 'days.json',
      message: 'days.json: HTTP 404',
    });
  });

  it('fails with the file when the request is aborted', async () => {
    const { source } = served({
      [`/play/${SAMPLE}/pairs.json`]: new TypeError('Failed to fetch'),
    });

    const failure = source.loadFile(SAMPLE, 'pairs.json');
    await expect(failure).rejects.toThrow(PlayLoadFailed);
    await expect(failure).rejects.toMatchObject({ file: 'pairs.json' });
  });

  it('fails a day file the bundle does not hold', async () => {
    const { source } = served();

    await expect(source.loadFile(SAMPLE, 'day-none.json')).rejects.toMatchObject({
      file: 'day-none.json',
    });
  });
});
