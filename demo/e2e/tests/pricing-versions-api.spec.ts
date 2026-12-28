import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import {
  createPricingVersion,
  putShowcase,
  runPricingVersion,
  runToResult,
  setOnePeriodOrigin,
  simulatePricingVersion,
  waitForRun,
} from '../support/pricing';

// The answers of the pricing-version resources the L-2 and L-3 screens read and write, on the
// stack. The screens' own scenarios are lab-pricing.spec.ts and lab-result.spec.ts; these cover
// the problems a client can meet.
const problemType = 'application/problem+json';
// Its own distance, so no other scenario's build finds this one's routes already computed.
const API_DISTANCE_M = 975;
const FAILED_DAY_DISTANCE_M = 977;

interface Problem {
  code: string;
  run_id?: string | null;
  errors?: { field: string }[];
  pricing_failures?: { field: string; value: number; passed: boolean; message: string }[];
}

interface RuleResult {
  rule: string;
  passed: boolean;
  field: string;
  value: number;
  message: string;
}

interface PricingVersion {
  id: string;
  instance_version_id: string;
  letter: string;
  name: string;
  status: string;
  state: string;
  based_on_id: string | null;
  run_id: string | null;
  goals: Record<string, number | string>;
  day: { date: string | null; from: string; to: string; every: number };
  origin: string;
  slots: {
    slot: string;
    level: number;
    is_last: boolean;
    travellers: { per_pair_low: number; per_pair_high: number; total: number | null };
  }[];
  rules: RuleResult[];
}

/** `slot_travellers(baseline, level)`: the baseline scaled, rounded half up, at least 1. */
const slotTravellers = (baseline: number, level: number) =>
  Math.max(1, Math.floor((baseline * level + 50) / 100));

const versionOf = async (response: { json: () => Promise<unknown> }) =>
  (await response.json()) as PricingVersion;

test.describe('Pricing versions · API', () => {
  test('Pricing versions · a draft on a built version is A with the default day of 13 slots and every rule passing; an unbuilt version is 409 instance_not_built', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);

    const created = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: {},
    });
    expect(created.status()).toBe(201);
    const draft = await versionOf(created);
    expect(created.headers().location).toBe(`/api/v1/pricing-versions/${draft.id}`);
    expect(draft).toMatchObject({
      id: `${version}.A`,
      instance_version_id: version,
      letter: 'A',
      status: 'draft',
      state: 'draft',
      based_on_id: null,
      run_id: null,
    });
    // The default day: no date, 06:00 to 18:00 every hour, 13 slots at 100 %.
    expect(draft.day).toEqual({ date: null, from: '0600', to: '1800', every: 60 });
    expect(draft.origin).toBe('day');
    expect(draft.slots.map((item) => [item.slot, item.level, item.is_last])).toEqual(
      Array.from({ length: 13 }, (_, index) => {
        const time = `${String(6 + index).padStart(2, '0')}00`;
        return [time, 100, time === '1800'];
      }),
    );
    for (const item of draft.slots) {
      expect(item.travellers).toMatchObject({ per_pair_low: 10, per_pair_high: 70 });
    }
    expect(draft.rules.length).toBeGreaterThan(0);
    expect(draft.rules.every((rule) => rule.passed)).toBe(true);

    const listed = await request.get(`/api/v1/instance-versions/${version}/pricing-versions`);
    expect(listed.status()).toBe(200);
    const items = ((await listed.json()) as { items: PricingVersion[] }).items;
    expect(items.map((item) => item.id)).toEqual([draft.id]);

    // A new draft of the instance is not built yet: no pricing version starts on it.
    const instanceId = version.replace(/\.v1$/, '');
    const unbuilt = await request.post(`/api/v1/city-instances/${instanceId}/versions`, {
      data: { based_on_id: version },
    });
    expect(unbuilt.status()).toBe(201);
    const unbuiltId = ((await unbuilt.json()) as { id: string }).id;
    const refused = await request.post(`/api/v1/instance-versions/${unbuiltId}/pricing-versions`, {
      data: {},
    });
    expect(refused.status()).toBe(409);
    expect(refused.headers()['content-type']).toContain(problemType);
    expect(((await refused.json()) as Problem).code).toBe('instance_not_built');
  });

  test('Pricing versions · a day from 06:00 to 18:00 every 1 h has 13 slots and every 30 min 25; to 18:15 ends at 18:00; a time off the grid, a level outside the rules and a date not offered are 422', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const draft = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 },
    });
    const path = `/api/v1/pricing-versions/${draft.id}`;
    const patch = (data: object) => request.patch(path, { data });
    const day = (from: string, to: string, every: number) => ({
      day: { date: '2025-03-10', from, to, every },
    });

    const hourly = await versionOf(await request.get(path));
    expect(hourly.day).toEqual({ date: '2025-03-10', from: '0600', to: '1800', every: 60 });
    expect(hourly.slots).toHaveLength(13);

    const halfHourly = await patch(day('0600', '1800', 30));
    expect(halfHourly.status()).toBe(200);
    const thirty = await versionOf(halfHourly);
    expect(thirty.slots).toHaveLength(25);
    expect(thirty.slots.map((item) => item.slot).slice(0, 3)).toEqual(['0600', '0630', '0700']);

    const offGrid = await patch({ ...day('0600', '1815', 60), levels: { '0700': 150 } });
    expect(offGrid.status()).toBe(200);
    const ending = await versionOf(offGrid);
    expect(ending.slots).toHaveLength(13);
    expect(ending.slots.at(-1)).toMatchObject({ slot: '1800', is_last: true });
    expect(ending.slots.filter((item) => item.is_last)).toHaveLength(1);

    // At 150 %, each slot's travellers are `slot_travellers` of the instance version's baseline.
    const instance = (await (await request.get(`/api/v1/instance-versions/${version}`)).json()) as {
      baseline: { lowest: number; highest: number; total: number | null };
    };
    const raised = ending.slots.find((item) => item.slot === '0700');
    expect(raised?.level).toBe(150);
    expect(raised?.travellers).toMatchObject({
      per_pair_low: slotTravellers(instance.baseline.lowest, 150),
      per_pair_high: slotTravellers(instance.baseline.highest, 150),
    });
    expect([instance.baseline.lowest, instance.baseline.highest]).toEqual([10, 70]);
    expect([raised?.travellers.per_pair_low, raised?.travellers.per_pair_high]).toEqual([15, 105]);
    expect(raised?.travellers.total).toEqual(expect.any(Number));

    const refusals: [object, string, string][] = [
      [day('0600', '1810', 60), 'time_not_allowed', '1810'],
      [{ levels: { '0700': 155 } }, 'level_not_allowed', '155'],
      [{ levels: { '0615': 100 } }, 'slot_not_on_grid', '0615'],
      [
        { day: { date: '2024-12-01', from: '0600', to: '1800', every: 60 } },
        'date_not_offered',
        '2024-12-01',
      ],
    ];
    for (const [body, code, value] of refusals) {
      const refused = await patch(body);
      expect(refused.status()).toBe(422);
      expect(refused.headers()['content-type']).toContain(problemType);
      const problem = (await refused.json()) as Problem & { detail: string };
      expect(problem.code).toBe(code);
      expect(problem.detail).toContain(value);
    }
    // Nothing was stored by the refusals.
    expect(await versionOf(await request.get(path))).toMatchObject({
      day: ending.day,
      slots: ending.slots,
    });
  });

  test('Pricing versions · an unknown id answers a 404 problem with its code; an unknown based_on is 422 unknown_based_on', async ({
    request,
    control,
  }) => {
    const unknownPricing = [
      await request.get('/api/v1/pricing-versions/nowhere.v1.A'),
      await request.patch('/api/v1/pricing-versions/nowhere.v1.A', { data: { pt_fare_chf: 3 } }),
      await request.delete('/api/v1/pricing-versions/nowhere.v1.A'),
      await request.post('/api/v1/pricing-versions/nowhere.v1.A/runs'),
      await request.post('/api/v1/pricing-versions/nowhere.v1.A/simulations'),
      await request.get('/api/v1/pricing-versions/nowhere.v1.A/simulations'),
    ];
    for (const response of unknownPricing) {
      expect(response.status()).toBe(404);
      expect(response.headers()['content-type']).toContain(problemType);
      expect(((await response.json()) as Problem).code).toBe('pricing_version_not_found');
    }

    const unknownInstance = [
      await request.get('/api/v1/instance-versions/nowhere.v1/pricing-versions'),
      await request.post('/api/v1/instance-versions/nowhere.v1/pricing-versions', { data: {} }),
    ];
    for (const response of unknownInstance) {
      expect(response.status()).toBe(404);
      expect(((await response.json()) as Problem).code).toBe('instance_version_not_found');
    }

    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const copy = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: { based_on: `${version}.Z` },
    });
    expect(copy.status()).toBe(422);
    expect(copy.headers()['content-type']).toContain(problemType);
    expect(((await copy.json()) as Problem).code).toBe('unknown_based_on');
  });

  test('Pricing versions · a broken goal is saved and reported with its value; running the draft is 409 rule_broken; a non-number or a blank name is 422', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);

    const patched = await request.patch(`/api/v1/pricing-versions/${id}`, {
      data: { lowest_price_chf: -1, max_displayed_options: 0 },
    });
    expect(patched.status()).toBe(200);
    const draft = await versionOf(patched);
    expect(draft.goals).toMatchObject({ lowest_price_chf: -1, max_displayed_options: 0 });
    const failed = draft.rules.filter((rule) => !rule.passed);
    expect(failed).toEqual([
      expect.objectContaining({
        field: 'lowest_price_chf',
        value: -1,
        message: 'Lowest price of a ride must be 0 or more: now -1',
      }),
      expect.objectContaining({
        field: 'max_displayed_options',
        value: 0,
        message: 'Bike options shown per hub pair must be at least 1: now 0',
      }),
    ]);

    const run = await runPricingVersion(request, id);
    expect(run.status()).toBe(409);
    expect(run.headers()['content-type']).toContain(problemType);
    const problem = (await run.json()) as Problem;
    expect(problem.code).toBe('rule_broken');
    expect(problem.pricing_failures?.map((failure) => failure.field)).toEqual([
      'lowest_price_chf',
      'max_displayed_options',
    ]);
    expect((await versionOf(await request.get(`/api/v1/pricing-versions/${id}`))).status).toBe(
      'draft',
    );

    const invalid: Record<string, unknown>[] = [{ pt_fare_chf: 'three' }, { name: '   ' }];
    for (const data of invalid) {
      const response = await request.patch(`/api/v1/pricing-versions/${id}`, { data });
      expect(response.status()).toBe(422);
      expect(response.headers()['content-type']).toContain(problemType);
    }
  });

  test('Pricing versions · the integrated fare is set at creation and read back; a negative one is saved and reported, its run 409 rule_broken; null clears it; a non-number is 422', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);
    const plain = await versionOf(await request.get(`/api/v1/pricing-versions/${id}`));
    expect(plain.goals.pt_fare_intermodal_chf ?? null).toBeNull();

    const created = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: { pt_fare_intermodal_chf: 3.4 },
    });
    expect(created.status()).toBe(201);
    const draft = await versionOf(created);
    expect(draft.goals.pt_fare_intermodal_chf).toBe(3.4);
    expect(draft.rules.every((rule) => rule.passed)).toBe(true);
    const read = await versionOf(await request.get(`/api/v1/pricing-versions/${draft.id}`));
    expect(read.goals.pt_fare_intermodal_chf).toBe(3.4);

    const negative = await request.patch(`/api/v1/pricing-versions/${draft.id}`, {
      data: { pt_fare_intermodal_chf: -1 },
    });
    expect(negative.status()).toBe(200);
    const broken = await versionOf(negative);
    expect(broken.goals.pt_fare_intermodal_chf).toBe(-1);
    expect(broken.rules.filter((rule) => !rule.passed)).toEqual([
      expect.objectContaining({
        field: 'pt_fare_intermodal_chf',
        value: -1,
        message: 'Integrated bike + public transport fare must be 0 or more: now -1',
      }),
    ]);
    const run = await runPricingVersion(request, draft.id);
    expect(run.status()).toBe(409);
    expect(run.headers()['content-type']).toContain(problemType);
    const problem = (await run.json()) as Problem;
    expect(problem.code).toBe('rule_broken');
    expect(problem.pricing_failures?.map((failure) => failure.field)).toEqual([
      'pt_fare_intermodal_chf',
    ]);

    const cleared = await request.patch(`/api/v1/pricing-versions/${draft.id}`, {
      data: { pt_fare_intermodal_chf: null },
    });
    expect(cleared.status()).toBe(200);
    const back = await versionOf(cleared);
    expect(back.goals.pt_fare_intermodal_chf ?? null).toBeNull();
    expect(back.rules.every((rule) => rule.passed)).toBe(true);

    const invalid = await request.patch(`/api/v1/pricing-versions/${draft.id}`, {
      data: { pt_fare_intermodal_chf: 'three' },
    });
    expect(invalid.status()).toBe(422);
    expect(invalid.headers()['content-type']).toContain(problemType);
  });

  test('Pricing versions · a draft has no result: the result lists are 404 no_result, its simulations an empty list, simulating it 409 no_result', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);

    for (const path of ['result', 'hub-pair-results', 'hub-results']) {
      const response = await request.get(`/api/v1/pricing-versions/${id}/${path}`);
      expect(response.status()).toBe(404);
      expect(response.headers()['content-type']).toContain(problemType);
      expect(((await response.json()) as Problem).code).toBe('no_result');
    }

    const simulations = await request.get(`/api/v1/pricing-versions/${id}/simulations`);
    expect(simulations.status()).toBe(200);
    expect(await simulations.json()).toEqual({ items: [] });

    const simulate = await simulatePricingVersion(request, id);
    expect(simulate.status()).toBe(409);
    expect(((await simulate.json()) as Problem).code).toBe('no_result');
  });

  test('Pricing versions · while its run is running a version is 409 run_active to run or delete; once run it is sealed and already_run', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);
    await control.setPricingModel({ hold_at: 'pricing_model' });

    const queued = await runPricingVersion(request, id);
    expect(queued.status()).toBe(202);
    const runId = ((await queued.json()) as { id: string }).id;
    expect(queued.headers().location).toBe(`/api/v1/runs/${runId}`);
    await waitForRun(request, runId, 'running');

    for (const response of [
      await runPricingVersion(request, id),
      await request.delete(`/api/v1/pricing-versions/${id}`),
    ]) {
      expect(response.status()).toBe(409);
      const problem = (await response.json()) as Problem;
      expect(problem.code).toBe('run_active');
      expect(problem.run_id).toBe(runId);
    }
    const sealedPatch = await request.patch(`/api/v1/pricing-versions/${id}`, {
      data: { pt_fare_chf: 4 },
    });
    expect(sealedPatch.status()).toBe(409);
    expect(((await sealedPatch.json()) as Problem).code).toBe('version_sealed');

    await control.setPricingModel({});
    await control.releaseRun(runId);
    await waitForRun(request, runId, 'succeeded');

    const finished = await versionOf(await request.get(`/api/v1/pricing-versions/${id}`));
    expect(finished).toMatchObject({ status: 'sealed', state: 'result', run_id: runId });
    const again = await runPricingVersion(request, id);
    expect(again.status()).toBe(409);
    expect(((await again.json()) as Problem).code).toBe('already_run');
  });

  test('Pricing versions · a failed day is 409 already_run: the day does not run again, its slots do', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, FAILED_DAY_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);
    // Every slot fails at its pricing model: the day run fails.
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution' },
    });

    const queued = await runPricingVersion(request, id);
    expect(queued.status()).toBe(202);
    const runId = ((await queued.json()) as { id: string }).id;
    await waitForRun(request, runId, 'failed');
    await control.setPricingModel({});

    const failed = await versionOf(await request.get(`/api/v1/pricing-versions/${id}`));
    expect(failed).toMatchObject({ status: 'sealed', state: 'failed', run_id: runId });
    const again = await runPricingVersion(request, id);
    expect(again.status()).toBe(409);
    expect(again.headers()['content-type']).toContain(problemType);
    expect(((await again.json()) as Problem).code).toBe('already_run');
  });

  test('Pricing versions · a finished version is duplicated as a draft with its goals; the showcase is 409 is_showcase; a deleted letter is not given again', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const first = await createPricingVersion(request, version);
    const patched = await request.patch(`/api/v1/pricing-versions/${first.id}`, {
      data: { pt_fare_chf: 3.5 },
    });
    expect(patched.status()).toBe(200);
    const result = await runToResult(request, first.id);
    const source = await versionOf(await request.get(`/api/v1/pricing-versions/${first.id}`));

    const copy = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: { based_on: first.id },
    });
    expect(copy.status()).toBe(201);
    const duplicate = await versionOf(copy);
    expect(duplicate).toMatchObject({
      letter: 'B',
      status: 'draft',
      based_on_id: first.id,
      run_id: null,
      goals: source.goals,
    });

    await putShowcase(request, first.id, result.slot);
    const showcase = await request.delete(`/api/v1/pricing-versions/${first.id}`);
    expect(showcase.status()).toBe(409);
    expect(((await showcase.json()) as Problem).code).toBe('is_showcase');

    const discarded = await request.delete(`/api/v1/pricing-versions/${duplicate.id}`);
    expect(discarded.status()).toBe(204);
    expect((await request.get(`/api/v1/pricing-versions/${duplicate.id}`)).status()).toBe(404);

    const next = await createPricingVersion(request, version);
    expect(next.letter).toBe('C');
    const listed = (await (
      await request.get(`/api/v1/instance-versions/${version}/pricing-versions`)
    ).json()) as { items: PricingVersion[] };
    expect(listed.items.map((item) => item.letter)).toEqual(['A', 'C']);
  });

  test('Pricing versions · read routes take ?period=HHMM and answer the slot; an unknown slot is 422 slot_unknown', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const { id } = await createPricingVersion(request, version);
    await runToResult(request, id);
    const routes = ['result', 'hub-pair-results', 'hub-results'];
    const flags = (body: Record<string, unknown>) => [
      body.slot,
      body.date,
      body.slot_defaulted,
      body.slot_not_priced,
      body.slot_resolved_from_legacy,
    ];

    for (const route of routes) {
      const path = `/api/v1/pricing-versions/${id}/${route}`;
      // Absent: the first slot with a result, said to be defaulted.
      const absent = await request.get(path);
      expect(absent.status()).toBe(200);
      expect(flags((await absent.json()) as Record<string, unknown>)).toEqual([
        '0830',
        '2025-03-10',
        true,
        null,
        false,
      ]);
      // The slot named by its time.
      const named = await request.get(path, { params: { period: '0830' } });
      expect(flags((await named.json()) as Record<string, unknown>)).toEqual([
        '0830',
        '2025-03-10',
        false,
        null,
        false,
      ]);
      // A key that names no slot of the version.
      for (const key of ['0900', 'mon-08', 'tue-17']) {
        const unknown = await request.get(path, { params: { period: key } });
        expect(unknown.status()).toBe(422);
        expect(unknown.headers()['content-type']).toContain(problemType);
        expect(((await unknown.json()) as Problem).code).toBe('slot_unknown');
      }
    }

    // On a version priced as one period, its legacy period id and the key mon-08 name its slot.
    await setOnePeriodOrigin(request, id);
    for (const key of ['mon-08', `${version}.mon-08`]) {
      const legacy = await request.get(`/api/v1/pricing-versions/${id}/result`, {
        params: { period: key },
      });
      expect(legacy.status()).toBe(200);
      expect(flags((await legacy.json()) as Record<string, unknown>)).toEqual([
        '0830',
        '2025-03-10',
        false,
        null,
        true,
      ]);
    }
    const read = await versionOf(await request.get(`/api/v1/pricing-versions/${id}`));
    expect(read.origin).toBe('one_period');
  });
});
