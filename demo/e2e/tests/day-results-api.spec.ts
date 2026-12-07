import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import type { TestControl } from '../support/test-control';
import {
  createPricingVersion,
  must,
  readDay,
  readHubPairSlotPrices,
  waitForRun,
  type DayAnswer,
  type DayComparisonAnswer,
  type DayNumberAnswer,
  type HubPairResultAnswer,
  type PricingDay,
  type PricingRunAnswer,
} from '../support/pricing';

// The day of a pricing version through the API (stories h3-1 and h3-2): `GET …/day` computes
// the day's figures from the summarised slots only, ride-weighted, with n the number of runs,
// and the compute time of every run; `GET …/hub-pair-slot-prices` gives every candidate hub
// pair at every slot. A failed slot is a gap, never a zero. Their own distances, so no other
// scenario's run finds these routes already computed.
const REFUSED_DISTANCE_M = 997;
const FIGURES_DISTANCE_M = 998;
const AGAIN_DISTANCE_M = 999;
const RUN_TIMEOUT_MS = 60_000;

/** Three slots, 08:00 to 10:00 every hour, on a date the fake trip planner serves. */
const THREE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1000', every: 60 };
const SLOTS = ['0800', '0900', '1000'];
const PRICED = ['0800', '1000'];

const problemOf = async (answer: Awaited<ReturnType<APIRequestContext['get']>>) => [
  answer.status(),
  ((await answer.json()) as { code: string }).code,
];

/** Queues the version's day run and returns the run's id. */
async function runDay(request: APIRequestContext, id: string): Promise<string> {
  const queued = await request.post(`/api/v1/pricing-versions/${id}/runs`);
  expect(queued.status()).toBe(202);
  return ((await queued.json()) as PricingRunAnswer).id;
}

/** A built instance with a version of 08:00 to 10:00 whose 09:00 slot failed at the pricing model. */
async function dayWithFailedNine(
  request: APIRequestContext,
  control: TestControl,
  distance: number,
): Promise<{ id: string; runId: string }> {
  const built = await buildFakeInstance(request, control, distance);
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
  });
  const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
  const runId = await runDay(request, version.id);
  await waitForRun(request, runId, 'succeeded');
  await control.setPricingModel({});
  return { id: version.id, runId };
}

/** Reads the day once every priced slot has its summary (the worker writes it after the run). */
async function summarisedDay(
  request: APIRequestContext,
  id: string,
  states: string[],
): Promise<DayAnswer> {
  let day: DayAnswer | undefined;
  await expect
    .poll(
      async () => {
        day = await readDay(request, id);
        return day.slots.map((slot) => slot.state);
      },
      { timeout: RUN_TIMEOUT_MS, message: 'every priced slot is summarised' },
    )
    .toEqual(states);
  return must(day, 'the day');
}

/** A slot summary's number. */
const numberOf = (day: DayAnswer, slot: string, name: string): number | null =>
  must(
    day.slots.find((item) => item.slot === slot),
    `slot ${slot}`,
  ).summary?.numbers[name]?.value ?? null;

/** The change of a comparison is the model's figure minus the flat one, over the same n. */
function expectComparison(comparison: DayComparisonAnswer, runs: number, label: string) {
  for (const item of [comparison.model, comparison.flat, comparison.change]) {
    expect(item.runs, label).toBe(runs);
  }
  const { model, flat, change } = comparison;
  if (model.value === null || flat.value === null) {
    expect(change.value, label).toBeNull();
  } else {
    expect(change.value, label).toBeCloseTo(model.value - flat.value, 6);
  }
}

test.describe('Day results · API', () => {
  test('Day results · an unknown version is 404 and a draft or a day run not started is 409 no_result, on the day and on the hub pair × slot prices', async ({
    request,
    control,
  }) => {
    for (const list of ['day', 'hub-pair-slot-prices']) {
      expect(
        await problemOf(await request.get(`/api/v1/pricing-versions/nowhere.v1.A/${list}`)),
        list,
      ).toEqual([404, 'pricing_version_not_found']);
    }

    const built = await buildFakeInstance(request, control, REFUSED_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    for (const list of ['day', 'hub-pair-slot-prices']) {
      expect(
        await problemOf(await request.get(`/api/v1/pricing-versions/${draft.id}/${list}`)),
        list,
      ).toEqual([409, 'no_result']);
    }

    // Once the day run has started, the day answers: the slots not yet run are not priced and
    // there are no day figures yet.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0800' });
    const runId = await runDay(request, draft.id);
    await expect
      .poll(async () => (await request.get(`/api/v1/pricing-versions/${draft.id}/day`)).status(), {
        timeout: RUN_TIMEOUT_MS,
        message: 'the day answers once its run has started',
      })
      .toBe(200);
    const started = await readDay(request, draft.id);
    expect(started.slots.map((slot) => slot.slot)).toEqual(SLOTS);
    expect(started.slots.every((slot) => slot.summary === null)).toBe(true);
    expect(started.day_figures).toBeNull();
    // A queued or running run adds no row to the compute time.
    expect(started.compute_time.rows).toEqual([]);
    expect(started.compute_time.totals.runs).toBe(0);

    await control.releaseRun(runId);
    await waitForRun(request, runId, 'succeeded');
  });

  test('Day results · the day figures come from the summarised slots only, ride-weighted over n runs; a failed slot is not priced, with its failure, and outside every figure', async ({
    request,
    control,
  }) => {
    const { id, runId } = await dayWithFailedNine(request, control, FIGURES_DISTANCE_M);
    const day = await summarisedDay(request, id, ['summarised', 'not_priced', 'summarised']);

    expect(day).toMatchObject({ pricing_version_id: id, origin: 'day', day: THREE_SLOT_DAY });
    expect(day.slots.map((slot) => [slot.slot, slot.is_last])).toEqual([
      ['0800', false],
      ['0900', false],
      ['1000', true],
    ]);
    const nine = must(day.slots[1], 'the 09:00 slot') as DayAnswer['slots'][number] & {
      failure: { step: string; code: string } | null;
    };
    expect(nine.summary).toBeNull();
    expect([nine.failure?.step, nine.failure?.code]).toEqual([
      'pricing_model',
      'solver_no_solution',
    ]);

    const figures = must(day.day_figures ?? undefined, 'the day figures');
    expect(figures.runs).toBe(2);
    expect(figures.slots.map((slot) => slot.slot)).toEqual(PRICED);
    // Each figure keeps its source: the mean is the demonstrator's, the extremes are the model's
    // prices, the car share change comes from the simulation.
    const numbers: [string, DayNumberAnswer, string][] = [
      ['mean_bike_price', figures.mean_bike_price, 'derived'],
      ['lowest', figures.lowest.price, 'model'],
      ['highest', figures.highest.price, 'model'],
      ['car_share_change', figures.car_share_change, 'simulation'],
    ];
    for (const [label, item, source] of numbers) {
      expect(item.runs, label).toBe(2);
      expect(item.source, label).toBe(source);
    }
    expect(figures.mean_bike_price.unit).toBe('chf_per_bike_leg');

    // The day's mean bike price: Σ rides × the slot's mean / Σ rides over the priced slots.
    let total = 0;
    let rides = 0;
    for (const slot of PRICED) {
      const count = numberOf(day, slot, 'bike_rides');
      const mean = numberOf(day, slot, 'mean_bike_price');
      if (count === null || mean === null || count <= 0) continue;
      total += count * mean;
      rides += count;
    }
    if (rides > 0) {
      expect(figures.mean_bike_price.value).toBeCloseTo(total / rides, 6);
    } else {
      expect(figures.mean_bike_price.value).toBeNull();
    }

    // The lowest and highest prices are at a priced slot and bound the mean.
    const { lowest, highest } = figures;
    if (lowest.price.value !== null && highest.price.value !== null) {
      expect(PRICED).toContain(lowest.slot);
      expect(PRICED).toContain(highest.slot);
      expect(lowest.price.value).toBeLessThanOrEqual(highest.price.value);
      expect(lowest.price.value).toBeGreaterThanOrEqual(day.lowest_price_allowed - 1e-9);
      expect(lowest.at_lowest_allowed).toBe(
        Math.abs(lowest.price.value - day.lowest_price_allowed) <= 1e-9,
      );
      const mean = figures.mean_bike_price.value;
      if (mean !== null) {
        expect(mean).toBeGreaterThanOrEqual(lowest.price.value - 1e-9);
        expect(mean).toBeLessThanOrEqual(highest.price.value + 1e-9);
      }
    }

    // The evaluation against the flat price: model − flat, over the same n.
    expectComparison(figures.profit, 2, 'profit');
    expectComparison(figures.ridership, 2, 'ridership');
    expectComparison(figures.mean_price_paid, 2, 'mean price paid');

    // The compute time: one row per slot of the day run, the failed slot with its spent time,
    // its simulation never run; the totals sum the rows.
    const compute = day.compute_time;
    expect(compute.rows.map((row) => [row.slot, row.run_id])).toEqual(
      SLOTS.map((slot) => [slot, runId]),
    );
    const failed = must(compute.rows[1], 'the 09:00 row');
    expect([failed.cells.pricing_model.state, failed.cells.traveller_simulation.state]).toEqual([
      'failed',
      'none',
    ]);
    for (const row of [compute.rows[0], compute.rows[2]]) {
      const cells = must(row, 'a priced row').cells;
      expect(
        [cells.routes, cells.travellers_and_bikes, cells.pricing_model, cells.traveller_simulation]
          .map((cell) => cell.state)
          .every((state) => state === 'done' || state === 'reused'),
      ).toBe(true);
    }
    for (const row of compute.rows) {
      const { cells } = row;
      expect(row.instance_building).toBeCloseTo(
        cells.routes.seconds + cells.travellers_and_bikes.seconds,
        6,
      );
      expect(row.total).toBeCloseTo(
        row.instance_building + cells.pricing_model.seconds + cells.traveller_simulation.seconds,
        6,
      );
    }
    expect(compute.totals.runs).toBe(3);
    expect(compute.totals.total).toBeCloseTo(
      compute.rows.reduce((sum, row) => sum + row.total, 0),
      6,
    );
    expect(compute.instance_build).toMatchObject({ seconds: expect.any(Number) });

    // Every candidate hub pair at every slot: the failed slot is "not priced", never a zero, and
    // a priced cell is the slot's mean bike price of the pair.
    const prices = await readHubPairSlotPrices(request, id);
    expect(prices.slots).toEqual(SLOTS);
    expect(prices.pairs.length).toBeGreaterThan(0);
    for (const pair of prices.pairs) {
      const label = `${pair.origin_hub.id}→${pair.destination_hub.id}`;
      expect(
        pair.cells.map((cell) => cell.slot),
        label,
      ).toEqual(SLOTS);
      expect(pair.cells[1], label).toEqual({
        slot: '0900',
        state: 'not_priced',
        mean_bike_price: null,
      });
      for (const cell of pair.cells) {
        if (cell.state !== 'priced') expect(cell.mean_bike_price, label).toBeNull();
      }
    }
    const eight = await request.get(`/api/v1/pricing-versions/${id}/hub-pair-results?period=0800`);
    expect(eight.status()).toBe(200);
    const atEight = new Map(
      ((await eight.json()) as { items: HubPairResultAnswer[] }).items.map((pair) => [
        `${pair.origin_hub}→${pair.destination_hub}`,
        pair.mean_bike_price?.value ?? null,
      ]),
    );
    let pricedCells = 0;
    for (const pair of prices.pairs) {
      const cell = must(pair.cells[0], 'the 08:00 cell');
      if (cell.state !== 'priced') continue;
      pricedCells += 1;
      const key = `${pair.origin_hub.id}→${pair.destination_hub.id}`;
      expect(atEight.has(key), key).toBe(true);
      const expected = atEight.get(key) ?? null;
      const value = cell.mean_bike_price?.value ?? null;
      if (expected === null) expect(value, key).toBeNull();
      else expect(value, key).toBeCloseTo(expected, 6);
    }
    expect(pricedCells).toBeGreaterThan(0);
  });

  test('Day results · a failed slot run again joins the day: the figures count n = 3 and the compute time adds the slot run, its kept routes reused', async ({
    request,
    control,
  }) => {
    const { id, runId } = await dayWithFailedNine(request, control, AGAIN_DISTANCE_M);
    await summarisedDay(request, id, ['summarised', 'not_priced', 'summarised']);

    // While the slot runs again, it reads `running_again` and the day keeps its two runs.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    const queued = await request.post(`/api/v1/pricing-versions/${id}/slots/0900/runs`);
    expect(queued.status()).toBe(202);
    const again = ((await queued.json()) as PricingRunAnswer).id;
    await expect
      .poll(async () => (await readDay(request, id)).slots[1]?.state, {
        timeout: RUN_TIMEOUT_MS,
        message: 'the 09:00 slot runs again',
      })
      .toBe('running_again');
    const running = await readDay(request, id);
    expect(running.day_figures?.runs).toBe(2);
    expect(running.compute_time.rows.map((row) => row.run_id)).toEqual([runId, runId, runId]);

    await control.releaseRun(again);
    await waitForRun(request, again, 'succeeded');
    const whole = await summarisedDay(request, id, ['summarised', 'summarised', 'summarised']);

    const figures = must(whole.day_figures ?? undefined, 'the day figures');
    expect(figures.runs).toBe(3);
    expect(figures.slots.map((slot) => slot.slot)).toEqual(SLOTS);
    expect(figures.mean_bike_price.runs).toBe(3);

    // 09:00 has two rows now: the failed attempt, then the slot run with its routes kept.
    const rows = whole.compute_time.rows.map((row) => [row.slot, row.run_id]);
    expect(rows).toEqual([
      ['0800', runId],
      ['0900', runId],
      ['0900', again],
      ['1000', runId],
    ]);
    const rerun = must(whole.compute_time.rows[2], 'the slot run');
    expect(rerun.cells.routes).toEqual({ state: 'reused', seconds: 0 });
    expect(rerun.cells.pricing_model.state).toBe('done');
    expect(whole.compute_time.totals.runs).toBe(4);

    const prices = await readHubPairSlotPrices(request, id);
    expect(prices.pairs.some((pair) => pair.cells[1]?.state === 'priced')).toBe(true);
    expect(prices.pairs.every((pair) => pair.cells[1]?.state !== 'not_priced')).toBe(true);
  });
});
