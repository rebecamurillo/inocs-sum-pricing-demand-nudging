import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import { buildFakeInstance } from '../../support/build';
import {
  ONE_SLOT_DAY,
  createPricingVersion,
  waitForRun,
  type PricingDay,
  type PricingResultAnswer,
  type PricingRunAnswer,
} from '../../support/pricing';

// Retro of epic H2, findings F-1 and F-2: the version's latest pricing run decided its results
// and S-2's failed or cancelled card, so a slot run again hid both. Their own distances, so no
// other scenario's run finds these routes computed.
const RESULT_DISTANCE_M = 972;
const CARD_DISTANCE_M = 973;

/** Two slots, 08:00 and 09:00, on a date the fake trip planner serves. */
const TWO_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '0900', every: 60 };

async function queue(request: APIRequestContext, path: string): Promise<string> {
  const queued = await request.post(path);
  expect(queued.status()).toBe(202);
  return ((await queued.json()) as PricingRunAnswer).id;
}

async function cancel(request: APIRequestContext, runId: string): Promise<void> {
  const answer = await request.put(`/api/v1/runs/${runId}/cancellation`);
  expect(answer.ok()).toBe(true);
}

test('Day run · a priced slot keeps its result while a failed slot runs again and after that re-run is cancelled', async ({
  request,
  control,
}) => {
  const built = await buildFakeInstance(request, control, RESULT_DISTANCE_M);
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
  });
  const version = await createPricingVersion(request, built.version, { day: TWO_SLOT_DAY });
  await waitForRun(
    request,
    await queue(request, `/api/v1/pricing-versions/${version.id}/runs`),
    'succeeded',
  );
  const resultPath = `/api/v1/pricing-versions/${version.id}/result`;
  const before = await request.get(resultPath);
  expect(before.status()).toBe(200);
  expect(((await before.json()) as PricingResultAnswer).slot).toBe('0800');

  // 09:00 runs again alone, held at its pricing model: the latest run is that slot re-run.
  await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
  const rerun = await queue(request, `/api/v1/pricing-versions/${version.id}/slots/0900/runs`);
  await waitForRun(request, rerun, 'running');
  const during = await request.get(resultPath);
  expect(during.status()).toBe(200);
  expect(((await during.json()) as PricingResultAnswer).slot).toBe('0800');

  await cancel(request, rerun);
  await waitForRun(request, rerun, 'cancelled');
  const read = (await (await request.get(`/api/v1/pricing-versions/${version.id}`)).json()) as {
    state: string;
    run_id: string;
  };
  expect([read.state, read.run_id]).toEqual(['result', rerun]);
  const after = await request.get(resultPath);
  expect(after.status()).toBe(200);
  expect(((await after.json()) as PricingResultAnswer).slot).toBe('0800');
});

test('S-2 · a failed day keeps its strip and slot re-runs, and offers no "Run again", after a slot re-run was cancelled while queued', async ({
  page,
  request,
  control,
}) => {
  const built = await buildFakeInstance(request, control, CARD_DISTANCE_M);
  // Every slot of the day fails at its pricing model: the version is failed.
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution' },
  });
  const failed = await createPricingVersion(request, built.version, { day: TWO_SLOT_DAY });
  const dayRun = await queue(request, `/api/v1/pricing-versions/${failed.id}/runs`);
  await waitForRun(request, dayRun, 'failed');

  // Another version's run holds the worker, so 08:00's re-run stays queued and is cancelled
  // before any worker claims it.
  await control.setPricingModel({ hold_at: 'pricing_model' });
  const blocker = await createPricingVersion(request, built.version, { day: ONE_SLOT_DAY });
  const held = await queue(request, `/api/v1/pricing-versions/${blocker.id}/runs`);
  await waitForRun(request, held, 'running');
  const rerun = await queue(request, `/api/v1/pricing-versions/${failed.id}/slots/0800/runs`);
  await cancel(request, rerun);
  await waitForRun(request, rerun, 'cancelled');
  await control.releaseRun(held);
  await waitForRun(request, held, 'succeeded');
  const read = (await (await request.get(`/api/v1/pricing-versions/${failed.id}`)).json()) as {
    state: string;
    run_id: string;
    day_run_id: string;
  };
  expect([read.state, read.run_id, read.day_run_id]).toEqual(['failed', rerun, dayRun]);

  await page.goto(`/#/lab/${built.version}/pricing/${failed.letter}`);
  await page.reload();
  const main = page.getByRole('main');

  await expect(main.getByText('08:00 failed: the pricing model found no solution.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(main.getByText('09:00 failed: the pricing model found no solution.')).toBeVisible();
  await expect(main.getByRole('list', { name: 'Time slots of the day' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Run this slot again' })).toHaveCount(2);
  await expect(main.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Run again' })).toHaveCount(0);
});
