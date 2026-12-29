import { describe, expect, it, vi } from 'vitest';
import { PlayLoadFailed } from '../../application/errors';
import { HttpPlayBundleSource } from './http-play-bundle-source';

// The committed sample bundle, read through Vite as raw text (the lint gives tests no Node module).
const PLAY_PREFIX = '../../../public';
const committed = import.meta.glob<string>(
  '../../../public/play/**/{index,manifest,city,days,day-flat,day-d1-0_d2-0_d3-no_d4-1,who-pays,pairs,geometry}.json',
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);
const files = new Map(
  Object.entries(committed).map(([path, text]) => [path.slice(PLAY_PREFIX.length), text]),
);
const SAMPLE = 'sample-9266f0eb36a5';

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
      {
        id: SAMPLE,
        data: 'sample',
        exportedAt: '2026-12-28T22:07:55.035015+00:00',
        scenario: 1,
        pairsWith: null,
        boardHash: '219e3f241e3d',
      },
    ]);
  });

  it("maps the manifest's extra days, a day's mean bike price and its more_bikes (S-6)", async () => {
    const { source } = served();
    const { manifest, days } = await source.loadCore(SAMPLE);

    expect(manifest.extraDays).toEqual([
      { id: 'model-default', kind: 'model_default', labelKey: 'extra.model_default' },
      { id: 'city-parking-5', kind: 'city_card', labelKey: 'extra.city_parking_5' },
    ]);
    expect(days.days.flat?.totals.meanBikePriceChf).toEqual({
      value: 2,
      producer: 'simulation',
      rule: 'balanced-score v1',
    });
    expect(days.days['d1-0_d2-0_d3-no_d4-1']?.totals.meanBikePriceChf.value).toBe(0.6);
    expect(days.days.flat?.moreBikes).toBeNull();
  });

  it('maps a day with more_bikes', async () => {
    const daysText = files.get(`/play/${SAMPLE}/days.json`) ?? '';
    const parsed = JSON.parse(daysText) as { days: Record<string, Record<string, unknown>> };
    const cell = parsed.days['d1-0_d2-0_d3-no_d4-1'];
    if (cell === undefined) throw new Error('the sample has no such cell');
    const sim = (value: number) => ({ value, producer: 'demonstrator', rule: null });
    cell.more_bikes = { added: sim(56), not_fit: sim(3) };
    const { source } = served({
      [`/play/${SAMPLE}/days.json`]: new Response(JSON.stringify(parsed)),
    });
    const { days } = await source.loadCore(SAMPLE);

    expect(days.days['d1-0_d2-0_d3-no_d4-1']?.moreBikes).toEqual({
      added: sim(56),
      notFit: sim(3),
    });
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

  it("maps the manifest's city facts and stops, and a day's totals and step figures", async () => {
    const { source } = served();
    const { manifest, days } = await source.loadCore(SAMPLE);
    const lab = (value: number) => ({ value, producer: 'lab_input', rule: null });

    expect(manifest.cityFigures).toMatchObject({
      rideCost: lab(0.6),
      ptFare: lab(2),
      docks: lab(240),
      bikesAtStart: lab(112),
      hubCount: lab(6),
      stationCount: lab(12),
    });
    expect(manifest.cityFigures.parkingFee.flat).toEqual(lab(2.8));
    expect(manifest.stops.map((stop) => [stop.kind, stop.time])).toEqual([
      ['traveller', '0800'],
      ['quiet', '1100'],
      ['evening', '1700'],
    ]);
    expect(manifest.stops[0]?.pair).toEqual({
      originHub: 'H4',
      originName: 'Fake stop H4-3',
      destinationHub: 'H1',
      destinationName: 'Fake stop H1-3',
    });
    expect(manifest.stops[2]?.pair).toBeNull();
    const flat = days.days.flat;
    expect(flat?.totals.shareOf100.ptBike.value).toBe(31);
    expect(flat?.totals.shareOf100.ptOnly.value).toBe(69);
    expect(flat?.totals.shareOf100.car.value).toBe(0);
    expect(flat?.totals.ridersOf100.value).toBe(31);
    expect(flat?.totals.tillChf.value).toBe(4326);
    expect(flat?.totals.travellers.ptOnly.value).toBe(7020);
    expect(flat?.steps[2]).toMatchObject({
      time: '0800',
      demandLevel: 140,
      stationsEmptyStart: { value: 4 },
      stationsFullStart: { value: 5 },
      stationsEmptyEnd: { value: 5 },
      stationsFullEnd: { value: 5 },
    });
  });

  it("maps the manifest's integrated fare, null when the bundle has none (p5 B2)", async () => {
    const plain = await served().source.loadCore(SAMPLE);
    expect(plain.manifest.cityFigures.ptFareIntermodal).toBeNull();

    // The sample's manifest with an integrated fare, as a scenario-2 export writes it.
    const wire = JSON.parse(files.get(`/play/${SAMPLE}/manifest.json`) ?? '{}') as {
      city: Record<string, unknown>;
    };
    wire.city.pt_fare_intermodal_chf = { value: 1.5, producer: 'lab_input', rule: null };
    const { source } = served({
      [`/play/${SAMPLE}/manifest.json`]: new Response(JSON.stringify(wire)),
    });
    const { manifest } = await source.loadCore(SAMPLE);

    expect(manifest.cityFigures.ptFareIntermodal).toEqual({
      value: 1.5,
      producer: 'lab_input',
      rule: null,
    });
    expect(manifest.cityFigures.ptFare.value).toBe(2);
  });

  it("maps a city station's seeded stock, a days.json step's travellers and till, and the totals' steps_present", async () => {
    const { source } = served();
    const { city, days } = await source.loadCore(SAMPLE);
    const sim = (value: number) => ({ value, producer: 'simulation', rule: 'balanced-score v1' });

    expect(city.stations[0]).toMatchObject({
      id: 'bss_fake_H1_0',
      seededStock: { value: 0, producer: 'real_city', rule: null },
    });
    const day = days.days['d1-0_d2-0_d3-no_d4-1'];
    expect(day?.steps[0]).toMatchObject({
      time: '0600',
      travellers: { ptBike: sim(200), car: sim(0) },
      tillChf: sim(0),
    });
    expect(day?.steps[0]?.travellers.ptOnly.producer).toBe('simulation');
    expect(day?.totals.stepsPresent).toHaveLength(13);
    expect(day?.totals.stepsPresent[0]).toBe('0600');
    expect(day?.totals.netChangeVsFlat).toEqual({ ptBike: sim(38), ptOnly: sim(-38), car: sim(0) });
  });

  it("maps a day file's steps: time, stations and pairs with travellers and offers", async () => {
    const { source, requested } = served();
    const file = await source.loadFile(SAMPLE, 'day-d1-0_d2-0_d3-no_d4-1.json');
    if (!('day' in file)) throw new Error('the day file is not mapped');

    expect(requested).toEqual([`/play/${SAMPLE}/day-d1-0_d2-0_d3-no_d4-1.json`]);
    expect(file.name).toBe('day-d1-0_d2-0_d3-no_d4-1.json');
    expect(file.day.steps).toHaveLength(13);
    const first = file.day.steps[0];
    expect(first?.time).toBe('0600');
    expect(first?.stationsEnd.length).toBe(12);
    const pair = first?.pairs[0];
    expect(pair?.originHub).toBe('H1');
    expect(pair?.destinationHub).toBe('H2');
    expect(Object.keys(pair?.travellers ?? {}).sort()).toEqual(['car', 'ptBike', 'ptOnly']);
    const offer = pair?.offers[0];
    expect(offer?.arcId).toBe('1b');
    expect(offer?.status).toBe('carried');
    expect(offer?.bikePrice).toEqual({ value: 0.6, producer: 'model', rule: null });
    const { dayFlat } = await source.loadCore(SAMPLE);
    expect(dayFlat.steps[0]?.time).toBe('0600');
    expect(dayFlat.steps[0]?.pairs).toHaveLength(24);
  });

  it('keeps a null step of a day file and of days.json null', async () => {
    const text = files.get(`/play/${SAMPLE}/day-flat.json`) ?? '';
    const gapped = JSON.parse(text) as { steps: unknown[] };
    gapped.steps[1] = null;
    const daysText = files.get(`/play/${SAMPLE}/days.json`) ?? '';
    const days = JSON.parse(daysText) as { days: Record<string, { steps: unknown[] }> };
    const flat = days.days.flat;
    if (flat === undefined) throw new Error('the sample has no flat day');
    flat.steps[1] = null;
    const { source } = served({
      [`/play/${SAMPLE}/day-flat.json`]: new Response(JSON.stringify(gapped)),
      [`/play/${SAMPLE}/days.json`]: new Response(JSON.stringify(days)),
    });
    const core = await source.loadCore(SAMPLE);

    expect(core.dayFlat.steps[1]).toBeNull();
    expect(core.days.days.flat?.steps[1]).toBeNull();
    expect(core.dayFlat.steps[2]?.time).toBe('0800');
  });

  it('maps the worked example of pairs.json', async () => {
    const { source } = served();
    const file = await source.loadFile(SAMPLE, 'pairs.json');
    if (file.name !== 'pairs.json') throw new Error('pairs.json is not mapped');
    const example = file.pairs.workedExample;

    expect(example.originHub).toBe('H4');
    expect(example.destinationHub).toBe('H1');
    expect(example.steps['0800']?.car[0]).toEqual({
      arcId: 'car_14',
      minutes: { value: 4.614949596339574, producer: 'lab_input', rule: null },
      costChf: { value: 1.18952, producer: 'lab_input', rule: null },
    });
    expect(example.steps['0800']?.ptOnly[0]?.arcId).toBe('14p');
    expect(example.days.flat?.['0800']?.[0]).toEqual({
      arcId: '14b',
      tripKey: 'BICYCLE:H4>stop|BUS:stop>H1',
      status: 'offered_nobody',
      bestOther: 'car',
      bikePrice: { value: 2, producer: 'lab_input', rule: null },
      minutes: { value: 2.808333333333333, producer: 'lab_input', rule: null },
      minutesSaved: {
        value: 1.8066162630062412,
        producer: 'demonstrator',
        rule: 'minutes-saved v1',
      },
      tippingPrice: { value: 1.867203, producer: 'model', rule: 'tipping-price v1' },
    });
    expect(Object.keys(example.days)).toHaveLength(58);
  });

  it("maps the stops' inputs per day and the evening stop's stations", async () => {
    const { source } = served();
    const { manifest } = await source.loadCore(SAMPLE);
    const [traveller, quiet, evening] = manifest.stops;
    const sim = (value: number) => ({ value, producer: 'simulation', rule: 'balanced-score v1' });

    expect(traveller?.inputs['d1-0_d2-0_d3-no_d4-1']).toEqual({
      bikePriceMin: { value: 0.6, producer: 'model', rule: null },
      bikePriceMax: { value: 0.6, producer: 'model', rule: null },
    });
    expect(traveller?.inputs.flat?.bikePriceMin).toEqual({
      value: 2,
      producer: 'lab_input',
      rule: null,
    });
    expect(Object.keys(traveller?.inputs ?? {})).toHaveLength(58);
    expect(traveller?.stations).toEqual({});
    expect(quiet?.inputs.flat).toEqual({ stationsShortAtTraveller: sim(5) });
    expect(evening?.inputs.flat).toEqual({ stationsShortStart: sim(5) });
    expect(evening?.stations['model-default']).toHaveLength(9);
    expect(evening?.stations['model-default']?.[0]).toEqual({ id: 'bss_fake_H1_1', state: 'full' });
  });

  it("maps the traveller's block of pairs.json with the trips' legs and the split", async () => {
    const { source } = served();
    const file = await source.loadFile(SAMPLE, 'pairs.json');
    if (file.name !== 'pairs.json') throw new Error('pairs.json is not mapped');
    const block = file.pairs.traveller;
    const sim = (value: number) => ({ value, producer: 'simulation', rule: 'balanced-score v1' });

    expect(block.originHub).toBe('H4');
    expect(block.destinationHub).toBe('H1');
    expect(Object.keys(block.steps)).toHaveLength(13);
    expect(block.steps['0800']?.ptOnly[0]?.costChf.value).toBe(2);
    const offer = block.days['d1-0_d2-0_d3-no_d4-1']?.['0800']?.[0];
    expect(offer).toMatchObject({
      arcId: '14b',
      tripKey: 'BICYCLE:H4>stop|BUS:stop>H1',
      status: 'carried',
      bikePrice: { value: 0.6, producer: 'model', rule: null },
    });
    expect(offer?.legs).toEqual([
      { mode: 'BICYCLE', fromName: 'H4', toName: 'stop' },
      { mode: 'BUS', fromName: 'stop', toName: 'H1' },
    ]);
    expect(block.split['d1-0_d2-0_d3-no_d4-1']?.['0800']).toEqual([
      { arcId: '14b', mode: 'pt_bike', travellers: sim(16), travellersFlat: sim(0) },
      { arcId: '14p', mode: 'pt_only', travellers: sim(60), travellersFlat: sim(76) },
      { arcId: 'car_14', mode: 'car', travellers: sim(0), travellersFlat: sim(0) },
    ]);
  });

  it('maps the routes of geometry.json by their key', async () => {
    const { source, requested } = served();
    const file = await source.loadFile(SAMPLE, 'geometry.json');
    if (file.name !== 'geometry.json') throw new Error('geometry.json is not mapped');

    expect(requested).toEqual([`/play/${SAMPLE}/geometry.json`]);
    expect(Object.keys(file.geometry.routes)).toHaveLength(949);
    expect(file.geometry.routes['0800/1b']).toEqual({
      mode: 'pt_bike',
      polyline: [
        [46.20565, 6.1489],
        [46.20565, 6.1528],
      ],
    });
  });

  it('reads a lazy file and checks it against the schema', async () => {
    const { source, requested } = served();
    const file = await source.loadFile(SAMPLE, 'who-pays.json');

    expect(file.name).toBe('who-pays.json');
    expect(Object.keys(file).sort()).toEqual(['name', 'whoPays']);
    expect(requested).toEqual([`/play/${SAMPLE}/who-pays.json`]);
  });

  it("maps who-pays.json: a day's hubs with their figures, a flat day not separable (S-7)", async () => {
    const { source } = served();
    const file = await source.loadFile(SAMPLE, 'who-pays.json');
    if (file.name !== 'who-pays.json') throw new Error('who-pays.json is not mapped');
    const days = file.whoPays.days;

    expect(Object.keys(days)).toHaveLength(58);
    expect(days.flat).toEqual({ kind: 'not_separable' });
    expect(days['flat-city-parking-5']).toEqual({ kind: 'not_separable' });
    const day = days['d1-0_d2-0_d3-no_d4-1'];
    if (day?.kind !== 'hubs') throw new Error('the day has no hubs');
    expect(Object.keys(day.hubs)).toEqual(['H1', 'H2', 'H3', 'H4', 'H5']);
    expect(day.hubs.H1).toEqual({
      name: 'Fake stop H1-3',
      meanDiffVsFlatChf: { value: -1.4, producer: 'simulation', rule: 'balanced-score v1' },
      payMore: { value: 0, producer: 'simulation', rule: 'balanced-score v1' },
      payLess: { value: 565, producer: 'simulation', rule: 'balanced-score v1' },
    });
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
