import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import {
  createPricingVersion,
  must,
  readDay,
  waitForRun,
  type PricingDay,
  type PricingRunAnswer,
} from '../support/pricing';

// The stock rule and the stock scale of a pricing version (story p1-3), on the stack: the fields
// through the API and the database, and a chained day run by the worker on the fake model. The
// Lab's screens do not show them; `play-data` sets them (story p1-5).
// Each scenario has its own distance, so no other scenario's run finds these routes computed.
const FIELDS_DISTANCE_M = 911;
const CHAINED_DISTANCE_M = 912;
const BROKEN_CHAIN_DISTANCE_M = 913;

/** Three slots, 08:00, 09:00 and 10:00, on a date the fake trip planner serves. */
const THREE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1000', every: 60 };

interface StockAnswer {
  id: string;
  status: string;
  stock_rule: string;
  stock_scale: number;
}

interface Problem {
  code: string;
}

const stockOf = async (request: APIRequestContext, id: string) => {
  const answer = await request.get(`/api/v1/pricing-versions/${id}`);
  expect(answer.status()).toBe(200);
  const version = (await answer.json()) as StockAnswer;
  return [version.stock_rule, version.stock_scale];
};

/** Creates a draft with this body and runs its day to the end; returns the version id and the run. */
async function runDay(
  request: APIRequestContext,
  instanceVersionId: string,
  body: Record<string, unknown>,
): Promise<{ id: string; run: PricingRunAnswer }> {
  const created = await request.post(
    `/api/v1/instance-versions/${instanceVersionId}/pricing-versions`,
    { data: { day: THREE_SLOT_DAY, ...body } },
  );
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const queued = await request.post(`/api/v1/pricing-versions/${id}/runs`);
  expect(queued.status()).toBe(202);
  const run = await waitForRun(request, ((await queued.json()) as { id: string }).id, 'succeeded');
  return { id, run };
}

/** A number of a slot's stored summary in `GET …/day`; null when the slot has no summary. */
const summaryNumber = (day: Awaited<ReturnType<typeof readDay>>, slot: string, name: string) => {
  const found = must(
    day.slots.find((item) => item.slot === slot),
    `the slot ${slot}`,
  );
  return found.summary === null ? null : (found.summary.numbers[name]?.value ?? null);
};

test.describe('Stock rule · API', () => {
  test('Stock rule · a version is seeded at scale 1 by default, takes both fields at creation and on a draft, copies them from based_on, refuses bad values with 422 and a sealed version with 409', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, FIELDS_DISTANCE_M);
    const list = `/api/v1/instance-versions/${version}/pricing-versions`;

    const plain = await createPricingVersion(request, version);
    expect(await stockOf(request, plain.id)).toEqual(['seeded', 1]);

    const chained = await createPricingVersion(request, version, {
      stock_rule: 'chained-stock',
      stock_scale: 1.5,
    });
    expect(await stockOf(request, chained.id)).toEqual(['chained-stock', 1.5]);

    // A copy without the fields takes those of based_on.
    const copy = await createPricingVersion(request, version, { based_on: chained.id });
    expect(await stockOf(request, copy.id)).toEqual(['chained-stock', 1.5]);

    // Out of bounds or unknown: 422 with the domain's code; nothing is created.
    const before = ((await (await request.get(list)).json()) as { items: unknown[] }).items.length;
    for (const [body, code] of [
      [{ stock_scale: 2.5 }, 'stock_scale_not_allowed'],
      [{ stock_scale: 0.5 }, 'stock_scale_not_allowed'],
      [{ stock_rule: 'banana' }, 'stock_rule_not_allowed'],
    ] as const) {
      const refused = await request.post(list, { data: body });
      expect(refused.status()).toBe(422);
      expect(((await refused.json()) as Problem).code).toBe(code);
    }
    const after = ((await (await request.get(list)).json()) as { items: unknown[] }).items.length;
    expect(after).toBe(before);

    // PATCH on a draft sets both; a refused PATCH stores nothing; another field leaves them.
    const patched = await request.patch(`/api/v1/pricing-versions/${plain.id}`, {
      data: { stock_rule: 'chained-stock', stock_scale: 2 },
    });
    expect(patched.status()).toBe(200);
    const refused = await request.patch(`/api/v1/pricing-versions/${plain.id}`, {
      data: { stock_scale: 2.5 },
    });
    expect(refused.status()).toBe(422);
    expect(((await refused.json()) as Problem).code).toBe('stock_scale_not_allowed');
    const other = await request.patch(`/api/v1/pricing-versions/${plain.id}`, {
      data: { pt_fare_chf: 3 },
    });
    expect(other.status()).toBe(200);
    expect(await stockOf(request, plain.id)).toEqual(['chained-stock', 2]);

    // A sealed version keeps its stock rule.
    const sealed = await runDay(request, version, { stock_rule: 'seeded' });
    const sealedPatch = await request.patch(`/api/v1/pricing-versions/${sealed.id}`, {
      data: { stock_rule: 'chained-stock' },
    });
    expect(sealedPatch.status()).toBe(409);
    expect(((await sealedPatch.json()) as Problem).code).toBe('version_sealed');
    expect(await stockOf(request, sealed.id)).toEqual(['seeded', 1]);
  });

  test('Stock rule · a chained day at scale 1.5 runs every slot to its summary; only its first slot states bikes added, and a seeded day adds none', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, CHAINED_DISTANCE_M);

    const seeded = await runDay(request, version, {});
    const chained = await runDay(request, version, {
      stock_rule: 'chained-stock',
      stock_scale: 1.5,
    });
    expect(chained.run.slots.map((slot) => [slot.slot, slot.state])).toEqual([
      ['0800', 'done'],
      ['0900', 'done'],
      ['1000', 'done'],
    ]);

    const seededDay = await readDay(request, seeded.id);
    const chainedDay = await readDay(request, chained.id);
    for (const day of [seededDay, chainedDay]) {
      expect(day.slots.map((slot) => [slot.slot, slot.state])).toEqual([
        ['0800', 'summarised'],
        ['0900', 'summarised'],
        ['1000', 'summarised'],
      ]);
    }
    for (const slot of ['0800', '0900', '1000']) {
      expect(summaryNumber(seededDay, slot, 'bikes_added')).toBe(0);
      expect(summaryNumber(seededDay, slot, 'bikes_not_fitted')).toBe(0);
    }
    // `more-bikes v1` scales the seeded draw of the first slot only; later slots start from the
    // bikes the previous slot left, so they have no bikes added to state (null, not 0).
    expect(summaryNumber(chainedDay, '0800', 'bikes_added')).toBeGreaterThan(0);
    expect(summaryNumber(chainedDay, '0900', 'bikes_added')).toBeNull();
    expect(summaryNumber(chainedDay, '1000', 'bikes_added')).toBeNull();
    for (const slot of ['0800', '0900', '1000']) {
      expect(summaryNumber(chainedDay, slot, 'stations_empty_start')).not.toBeNull();
      expect(summaryNumber(chainedDay, slot, 'stations_full_start')).not.toBeNull();
    }
  });

  test('Stock rule · when a slot of a chained day fails, the next slot fails previous_slot_missing and has no summary; a seeded day prices it', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, BROKEN_CHAIN_DISTANCE_M);
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });

    const chained = await runDay(request, version, { stock_rule: 'chained-stock' });
    const seeded = await runDay(request, version, { stock_rule: 'seeded' });
    await control.setPricingModel({});

    const failureOf = (run: PricingRunAnswer, slot: string) =>
      must(
        run.slots.find((item) => item.slot === slot),
        `the slot ${slot}`,
      );
    expect(failureOf(chained.run, '0800').state).toBe('done');
    expect(failureOf(chained.run, '0900').failure?.code).toBe('solver_no_solution');
    expect(failureOf(chained.run, '1000').state).toBe('failed');
    expect(failureOf(chained.run, '1000').failure?.code).toBe('previous_slot_missing');
    expect(failureOf(seeded.run, '0900').failure?.code).toBe('solver_no_solution');
    expect(failureOf(seeded.run, '1000').state).toBe('done');

    // A failed slot is absent from the day, never a zero (PI-5).
    const chainedDay = await readDay(request, chained.id);
    expect(chainedDay.slots.map((slot) => [slot.slot, slot.summary === null])).toEqual([
      ['0800', false],
      ['0900', true],
      ['1000', true],
    ]);
    // Only 08:00 has a summary, so the day figures count one run.
    expect(chainedDay.day_figures?.runs).toBe(1);
  });
});
