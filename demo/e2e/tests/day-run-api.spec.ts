import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import {
  ONE_SLOT_DAY,
  createPricingVersion,
  finishVersion,
  must,
  runPricingVersion,
  simulatePricingVersion,
  waitForRun,
  waitForSimulationRule,
  type PricingDay,
  type PricingRunAnswer,
} from '../support/pricing';

// The day run of a pricing version (story h2-1) through the API, on the stack: each slot runs
// its own routes, travellers and bikes, pricing model and simulation; a build runs area and hubs.
// Its own distances, so no other scenario's run finds these routes already computed.
const DAY_DISTANCE_M = 960;
const PACED_DISTANCE_M = 961;
// The distance of the L-1 scenario this one replaced (lab-instance.spec.ts), so no stored routes
// artefact is kept.
const FAILING_DISTANCE_M = 950;
const FAILED_SLOT_DISTANCE_M = 962;
const RERUN_SLOT_DISTANCE_M = 963;
const REFUSED_DISTANCE_M = 964;
const SIMULATED_DISTANCE_M = 966;
const RUN_TIMEOUT_MS = 60_000;

/** Three slots, 08:00, 09:00 and 10:00, on a date the fake trip planner serves. */
const THREE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1000', every: 60 };
const SLOT_STEPS = ['routes', 'travellers_and_bikes', 'pricing_model', 'traveller_simulation'];

interface VersionAnswer {
  counts: Record<string, { value: number }> | null;
  routes: unknown;
}

/** What `GET /runs/{id}` adds for a failed slot (story h2-3). */
interface SlotFailureAnswer {
  slot_counts: { done: number; failed: number; total: number } | null;
  steps: { step: string; slot: string | null; state: string; failure_code: string | null }[];
  slots: {
    slot: string;
    state: string;
    failure: { step: string; code: string; reason: string; hub_pairs: number | null } | null;
  }[];
}

/** `GET /pricing-versions/{id}/slots` (story h2-4). */
interface VersionSlotsAnswer {
  slots: {
    slot: string;
    state: string;
    priced: boolean;
    run_id: string | null;
    /** The priced slot's mean bike price at the current derivation version (story h2-6). */
    mean_bike_price: { value: number | null; unit: string; source: string } | null;
  }[];
  state: string;
  slots_priced: number;
  slots_total: number;
}

const slotsOf = async (request: APIRequestContext, id: string): Promise<VersionSlotsAnswer> =>
  (await (await request.get(`/api/v1/pricing-versions/${id}/slots`)).json()) as VersionSlotsAnswer;

const runOf = async (request: APIRequestContext, id: string): Promise<PricingRunAnswer> =>
  (await (await request.get(`/api/v1/runs/${id}`)).json()) as PricingRunAnswer;

test.describe('Day run · API', () => {
  test('Day run · a day of three slots queues four steps per slot and runs them slot by slot; a build runs area and hubs only', async ({
    request,
    control,
  }) => {
    // The build: area and hubs, no slot, no query sent to the trip planner.
    const built = await buildFakeInstance(request, control, DAY_DISTANCE_M);
    const build = await runOf(request, built.runId);
    expect(build.steps.map((step) => [step.step, step.state])).toEqual([
      ['area', 'done'],
      ['hubs', 'done'],
    ]);
    expect(build.scope).toBeNull();
    expect(build.slots).toEqual([]);
    const instance = (await (
      await request.get(`/api/v1/instance-versions/${built.version}`)
    ).json()) as VersionAnswer;
    expect(Object.keys(instance.counts ?? {}).sort()).toEqual(['bike_stations', 'hubs', 'stops']);
    expect(instance.routes).toBeNull();
    for (const list of ['route-pairs', 'hub-pairs']) {
      const answer = await request.get(`/api/v1/instance-versions/${built.version}/${list}`);
      expect(answer.status(), list).toBe(200);
      expect(await answer.json(), list).toEqual({ items: [] });
    }
    expect(await control.tripPlannerQueries()).toEqual([]);

    // The day run queues four steps per slot, in slot order, each with its slot.
    const first = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    // The second slot's pricing model is held, so the run is seen between two slots.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    const queued = await request.post(`/api/v1/pricing-versions/${first.id}/runs`);
    expect(queued.status()).toBe(202);
    const run = (await queued.json()) as PricingRunAnswer;
    expect(queued.headers().location).toBe(`/api/v1/runs/${run.id}`);
    expect(run).toMatchObject({ kind: 'pricing', scope: 'day', slot: null });
    const slots = ['0800', '0900', '1000'];
    const planned = slots.flatMap((slot) =>
      SLOT_STEPS.map((step) => [step, slot, `${first.id}.${slot}`]),
    );
    expect(run.steps.map((step) => [step.step, step.slot, step.period])).toEqual(planned);

    // Slot by slot: the first slot done, the second held at its pricing model, the third waiting.
    let held: PricingRunAnswer | undefined;
    await expect
      .poll(
        async () => {
          held = await runOf(request, run.id);
          return held.slots.map((slot) => [slot.slot, slot.state, slot.current_step]);
        },
        { timeout: RUN_TIMEOUT_MS, message: 'the second slot is held at its pricing model' },
      )
      .toEqual([
        ['0800', 'done', null],
        ['0900', 'running', 'pricing_model'],
        ['1000', 'waiting', null],
      ]);
    expect(
      must(held, 'the held run')
        .steps.filter((step) => step.slot === '1000')
        .map((step) => step.state),
    ).toEqual(['pending', 'pending', 'pending', 'pending']);
    await control.releaseRun(run.id);

    const done = await waitForRun(request, run.id, 'succeeded');
    expect(done.steps.map((step) => [step.step, step.slot, step.period])).toEqual(planned);
    expect(done.steps.every((step) => step.state === 'done')).toBe(true);
    expect(done.slots.map((slot) => [slot.slot, slot.state, slot.current_step])).toEqual([
      ['0800', 'done', null],
      ['0900', 'done', null],
      ['1000', 'done', null],
    ]);
    // A slot starts once the slot before it has ended.
    const ends = done.slots.map((slot) => Date.parse(slot.finished_at ?? ''));
    for (const [at, slot] of done.slots.slice(1).entries()) {
      expect(Date.parse(slot.started_at ?? ''), `${slot.slot} starts`).toBeGreaterThanOrEqual(
        ends[at] ?? Number.NaN,
      );
    }
    // A day of many slots has no one failure rate: each slot's is its routes step's count.
    expect(done.failure_pct).toBeNull();

    // One query per slot, at the slot's departure time on the day's date.
    const queries = slots.map((slot) => ({
      slot,
      date: '2025-03-10',
      time: `${slot.slice(0, 2)}:${slot.slice(2)}`,
      arrive_by: false,
    }));
    expect(await control.tripPlannerQueries()).toEqual(queries);

    // A second version on the same date and slots reuses each slot's routes: no query is sent.
    await control.setPricingModel({});
    const second = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    const again = await request.post(`/api/v1/pricing-versions/${second.id}/runs`);
    expect(again.status()).toBe(202);
    const reused = await waitForRun(
      request,
      ((await again.json()) as PricingRunAnswer).id,
      'succeeded',
    );
    expect(
      reused.steps.filter((step) => step.step === 'routes').map((step) => [step.slot, step.state]),
    ).toEqual([
      ['0800', 'kept'],
      ['0900', 'kept'],
      ['1000', 'kept'],
    ]);
    expect(await control.tripPlannerQueries()).toEqual(queries);
  });

  test("Day run · a slot's routes step reports hub pairs done out of the total while it runs", async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PACED_DISTANCE_M);
    await control.setPricingModel({ routes_pace_ms: 500 });
    const version = await createPricingVersion(request, built.version, { day: ONE_SLOT_DAY });
    const queued = await runPricingVersion(request, version.id);
    expect(queued.status()).toBe(202);
    const runId = ((await queued.json()) as PricingRunAnswer).id;

    // The running slot's routes step, as `GET /runs/{id}` answers it.
    const routes = async () => {
      const run = await runOf(request, runId);
      const step = run.steps.find((item) => item.step === 'routes');
      const slot = run.slots[0];
      return { step, slot };
    };
    let first = -1;
    await expect
      .poll(
        async () => {
          const { step, slot } = await routes();
          if (step?.state !== 'running' || step.progress === null) return null;
          first = step.progress.done;
          return [slot?.state, slot?.current_step, step.progress.total];
        },
        { timeout: RUN_TIMEOUT_MS, message: "the slot's routes step reports its progress" },
      )
      .toEqual(['running', 'routes', 24]);
    await expect
      .poll(async () => (await routes()).step?.progress?.done ?? -1, {
        timeout: 30_000,
        message: 'pairs done grow',
      })
      .toBeGreaterThan(first);
    expect((await routes()).step?.progress?.total).toBe(24);

    await waitForRun(request, runId, 'succeeded');
  });

  test("Day run · a slot's routes step records its route failures; the pairs without a public transport route are not priced", async ({
    request,
    control,
  }) => {
    // Both queries and both kinds, on pairs the fake city requests.
    await control.setPricingModel({
      route_failures: [
        {
          origin_hub: 'H1',
          destination_hub: 'H6',
          query: 'pt_bike',
          kind: 'technical',
          message: 'trip planner timeout',
        },
        {
          origin_hub: 'H2',
          destination_hub: 'H6',
          query: 'pt_bike',
          kind: 'no_route',
          message: 'no public transport route',
        },
        {
          origin_hub: 'H1',
          destination_hub: 'H2',
          query: 'car',
          kind: 'no_route',
          message: 'no car route',
        },
        {
          origin_hub: 'H6',
          destination_hub: 'H1',
          query: 'car',
          kind: 'technical',
          message: 'trip planner timeout',
        },
      ],
    });
    const built = await buildFakeInstance(request, control, FAILING_DISTANCE_M);
    const version = await finishVersion(request, built.version, 'Failures');
    const { run_id: runId } = (await (
      await request.get(`/api/v1/pricing-versions/${version.id}`)
    ).json()) as { run_id: string };
    const slot = ONE_SLOT_DAY.from;

    const answer = await request.get(`/api/v1/runs/${runId}/route-failures`);
    expect(answer.status()).toBe(200);
    const failures = (
      (await answer.json()) as {
        items: {
          origin_hub: string;
          destination_hub: string;
          query: string;
          kind: string;
          message: string;
          slot: string | null;
        }[];
      }
    ).items.map((item) => [
      `${item.origin_hub}→${item.destination_hub}`,
      item.query,
      item.kind,
      item.message,
      item.slot,
    ]);
    expect(failures).toEqual([
      ['H1→H2', 'car', 'no_route', 'no car route', slot],
      ['H1→H6', 'pt_bike', 'technical', 'trip planner timeout', slot],
      ['H2→H6', 'pt_bike', 'no_route', 'no public transport route', slot],
      ['H6→H1', 'car', 'technical', 'trip planner timeout', slot],
    ]);
    const run = await runOf(request, runId);
    expect(run.slots.map((item) => [item.slot, item.state])).toEqual([[slot, 'done']]);

    // No public transport route: not in the slot's hub pairs, not priced. A failed car query
    // leaves the pair priced, with no car option.
    const priced = await request.get(
      `/api/v1/pricing-versions/${version.id}/hub-pair-results?period=${slot}`,
    );
    expect(priced.status()).toBe(200);
    const pairs = new Set(
      (
        (await priced.json()) as { items: { origin_hub: string; destination_hub: string }[] }
      ).items.map((pair) => `${pair.origin_hub}→${pair.destination_hub}`),
    );
    expect(pairs.has('H1→H6')).toBe(false);
    expect(pairs.has('H2→H6')).toBe(false);
    expect(pairs.has('H1→H2')).toBe(true);
    expect(pairs.has('H6→H1')).toBe(true);
  });

  test('Day run · a failed slot is recorded with its code and the day goes on to a result with the other slots', async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, FAILED_SLOT_DISTANCE_M);
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    const queued = await request.post(`/api/v1/pricing-versions/${version.id}/runs`);
    expect(queued.status()).toBe(202);
    const runId = ((await queued.json()) as PricingRunAnswer).id;

    const done = await waitForRun(request, runId, 'succeeded');
    const answer = done as unknown as SlotFailureAnswer;

    expect(done.failure).toBeNull();
    expect(answer.slot_counts).toEqual({ done: 2, failed: 1, total: 3 });
    expect(answer.slots.map((slot) => [slot.slot, slot.state])).toEqual([
      ['0800', 'done'],
      ['0900', 'failed'],
      ['1000', 'done'],
    ]);
    const failure = must(answer.slots[1]?.failure ?? undefined, "the 09:00 slot's failure");
    expect([failure.step, failure.code, failure.hub_pairs]).toEqual([
      'pricing_model',
      'solver_no_solution',
      null,
    ]);
    expect(failure.reason).toContain('the solver found no solution');
    // The failed step keeps its own code; the slot's step after it never ran.
    expect(
      answer.steps
        .filter((step) => step.slot === '0900')
        .map((step) => [step.step, step.state, step.failure_code]),
    ).toEqual([
      ['routes', 'done', null],
      ['travellers_and_bikes', 'done', null],
      ['pricing_model', 'failed', 'solver_no_solution'],
      ['traveller_simulation', 'cancelled', null],
    ]);
    expect(answer.slots[0]?.failure).toBeNull();
  });

  test('Day run · a failed slot runs again alone; the version stays a result and becomes whole', async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, RERUN_SLOT_DISTANCE_M);
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    const queued = await request.post(`/api/v1/pricing-versions/${version.id}/runs`);
    expect(queued.status()).toBe(202);
    await waitForRun(request, ((await queued.json()) as PricingRunAnswer).id, 'succeeded');

    const failed = await slotsOf(request, version.id);
    expect(failed.slots.map((slot) => [slot.slot, slot.state, slot.priced])).toEqual([
      ['0800', 'done', true],
      ['0900', 'failed', false],
      ['1000', 'done', true],
    ]);
    expect([failed.state, failed.slots_priced, failed.slots_total]).toEqual(['result', 2, 3]);
    // A priced slot answers its mean bike price, derived from the model's flows; a failed one none.
    const prices = failed.slots.map((slot) => slot.mean_bike_price);
    expect(prices[1]).toBeNull();
    for (const price of [prices[0], prices[2]]) {
      expect(price).toMatchObject({ unit: 'chf_per_bike_leg', source: 'derived' });
      expect(typeof price?.value === 'number' || price?.value === null).toBe(true);
    }
    // The day's slots measured the duration of a slot on this instance.
    const instance = (await (
      await request.get(`/api/v1/instance-versions/${built.version}`)
    ).json()) as { last_slot_duration_s: number | null };
    expect(instance.last_slot_duration_s).toEqual(expect.any(Number));

    // The slot runs again alone, held at its pricing model so it is seen running.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    const rerun = await request.post(`/api/v1/pricing-versions/${version.id}/slots/0900/runs`);
    expect(rerun.status()).toBe(202);
    const rerunRun = (await rerun.json()) as PricingRunAnswer;
    expect(rerun.headers().location).toBe(`/api/v1/runs/${rerunRun.id}`);
    expect(rerunRun).toMatchObject({ kind: 'pricing', scope: 'slot', slot: '0900' });
    expect(rerunRun.steps.map((step) => [step.step, step.slot])).toEqual(
      SLOT_STEPS.map((step) => [step, '0900']),
    );
    await expect
      .poll(
        async () => {
          const answer = await slotsOf(request, version.id);
          return [
            answer.slots.map((slot) => [slot.slot, slot.state]),
            answer.state,
            answer.slots_priced,
            answer.slots_total,
          ];
        },
        { timeout: RUN_TIMEOUT_MS, message: 'the 09:00 slot runs again, the version a result' },
      )
      .toEqual([
        [
          ['0800', 'done'],
          ['0900', 'running'],
          ['1000', 'done'],
        ],
        'result',
        2,
        3,
      ]);
    await control.releaseRun(rerunRun.id);
    await waitForRun(request, rerunRun.id, 'succeeded');

    const whole = await slotsOf(request, version.id);
    expect(whole.slots.map((slot) => [slot.slot, slot.state, slot.priced])).toEqual([
      ['0800', 'done', true],
      ['0900', 'done', true],
      ['1000', 'done', true],
    ]);
    expect([whole.state, whole.slots_priced, whole.slots_total]).toEqual(['result', 3, 3]);
    expect(whole.slots[1]?.mean_bike_price).toMatchObject({
      unit: 'chf_per_bike_leg',
      source: 'derived',
    });
    const read = (await (await request.get(`/api/v1/pricing-versions/${version.id}`)).json()) as {
      state: string;
      slots_priced: number;
      slots_total: number;
    };
    expect([read.state, read.slots_priced, read.slots_total]).toEqual(['result', 3, 3]);

    // The day never runs again, and a priced slot does not either.
    const day = await request.post(`/api/v1/pricing-versions/${version.id}/runs`);
    expect([day.status(), ((await day.json()) as { code: string }).code]).toEqual([
      409,
      'already_run',
    ]);
    const priced = await request.post(`/api/v1/pricing-versions/${version.id}/slots/0900/runs`);
    expect([priced.status(), ((await priced.json()) as { code: string }).code]).toEqual([
      409,
      'slot_priced',
    ]);
  });

  test('Day run · the day and its slots are refused in order: an unknown version, a day with no date, a slot not on the day, no ended day run, a run already active', async ({
    request,
    control,
  }) => {
    const refusal = async (answer: Awaited<ReturnType<APIRequestContext['post']>>) => {
      const body = (await answer.json()) as { code: string; run_id?: string | null };
      return [answer.status(), body.code];
    };

    // An unknown version: the day and a slot are 404.
    expect(await refusal(await request.post('/api/v1/pricing-versions/nowhere.v1.A/runs'))).toEqual(
      [404, 'pricing_version_not_found'],
    );
    expect(
      await refusal(await request.post('/api/v1/pricing-versions/nowhere.v1.A/slots/0800/runs')),
    ).toEqual([404, 'pricing_version_not_found']);

    // A draft created without a day has the default day and no date: its run is refused and
    // nothing is queued.
    const built = await buildFakeInstance(request, control, REFUSED_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version);
    expect(await refusal(await request.post(`/api/v1/pricing-versions/${draft.id}/runs`))).toEqual([
      409,
      'date_not_set',
    ]);
    expect(await control.activeRunIds()).toEqual([]);

    // A time not on the day is 422 before anything else; a slot of a day never run is 409.
    const set = await request.patch(`/api/v1/pricing-versions/${draft.id}`, {
      data: { day: THREE_SLOT_DAY },
    });
    expect(set.status()).toBe(200);
    expect(
      await refusal(await request.post(`/api/v1/pricing-versions/${draft.id}/slots/1100/runs`)),
    ).toEqual([422, 'slot_unknown']);
    expect(
      await refusal(await request.post(`/api/v1/pricing-versions/${draft.id}/slots/0900/runs`)),
    ).toEqual([409, 'no_day_run']);

    // While the day runs: the day again is 409 run_active naming the run; a slot is 409
    // no_day_run, the day run not having ended.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0800' });
    const queued = await request.post(`/api/v1/pricing-versions/${draft.id}/runs`);
    expect(queued.status()).toBe(202);
    const run = (await queued.json()) as PricingRunAnswer;
    const again = await request.post(`/api/v1/pricing-versions/${draft.id}/runs`);
    const body = (await again.json()) as { code: string; run_id: string | null };
    expect([again.status(), body.code, body.run_id]).toEqual([409, 'run_active', run.id]);
    expect(
      await refusal(await request.post(`/api/v1/pricing-versions/${draft.id}/slots/0900/runs`)),
    ).toEqual([409, 'no_day_run']);
    expect(await control.activeRunIds()).toEqual([run.id]);

    await control.releaseRun(run.id);
    await waitForRun(request, run.id, 'succeeded');
  });

  test('Day run · simulating a day again under a new rule queues one simulation step per priced slot, never the failed one, and keeps the older simulations', async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, SIMULATED_DISTANCE_M);
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    const queued = await request.post(`/api/v1/pricing-versions/${version.id}/runs`);
    expect(queued.status()).toBe(202);
    await waitForRun(request, ((await queued.json()) as PricingRunAnswer).id, 'succeeded');
    await waitForSimulationRule(request, 1);

    const simulationsOf = async () =>
      (
        (await (
          await request.get(`/api/v1/pricing-versions/${version.id}/simulations`)
        ).json()) as {
          items: { slot: string; price_scheme: string; rule_version: number }[];
        }
      ).items
        .map((item) => [item.slot, item.price_scheme, item.rule_version])
        .sort();
    const v1 = [
      ['0800', 'flat', 1],
      ['0800', 'model_prices', 1],
      ['1000', 'flat', 1],
      ['1000', 'model_prices', 1],
    ];
    expect(await simulationsOf()).toEqual(v1);

    // Every priced slot is simulated under the current rule: nothing to simulate.
    const current = await simulatePricingVersion(request, version.id);
    expect([current.status(), ((await current.json()) as { code: string }).code]).toEqual([
      409,
      'simulation_current',
    ]);

    // A new rule: the priced slots, in slot order; the failed 09:00 is never a target.
    await control.setPricingModel({
      simulation_rule: { version: 2, price_weight: 0.6, time_weight: 0.4 },
    });
    await waitForSimulationRule(request, 2);
    const simulate = await simulatePricingVersion(request, version.id);
    expect(simulate.status()).toBe(202);
    const run = (await simulate.json()) as PricingRunAnswer;
    expect(simulate.headers().location).toBe(`/api/v1/runs/${run.id}`);
    expect(run).toMatchObject({ kind: 'simulation', scope: 'day' });
    expect(run.steps.map((step) => [step.step, step.slot])).toEqual([
      ['traveller_simulation', '0800'],
      ['traveller_simulation', '1000'],
    ]);
    await waitForRun(request, run.id, 'succeeded');

    // The new simulations sit beside the older ones; the version's slots are unchanged.
    expect(await simulationsOf()).toEqual(
      [
        ...v1,
        ['0800', 'flat', 2],
        ['0800', 'model_prices', 2],
        ['1000', 'flat', 2],
        ['1000', 'model_prices', 2],
      ].sort(),
    );
    const slots = await slotsOf(request, version.id);
    expect(slots.slots.map((slot) => [slot.slot, slot.state, slot.priced])).toEqual([
      ['0800', 'done', true],
      ['0900', 'failed', false],
      ['1000', 'done', true],
    ]);
    expect([slots.state, slots.slots_priced, slots.slots_total]).toEqual(['result', 2, 3]);

    const again = await simulatePricingVersion(request, version.id);
    expect([again.status(), ((await again.json()) as { code: string }).code]).toEqual([
      409,
      'simulation_current',
    ]);
  });
});
