import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import { buildFakeInstance } from '../../support/build';
import { createPricingVersion, waitForRun, type PricingRunAnswer } from '../../support/pricing';

// Once a version had a result, nothing on screen led back to its pricing page (its L-2): its
// failed slots could not be run again, nor its slots' states or its parameters read.
const DISTANCE_M = 978;
const NAME = 'Morning peak';

interface VersionAnswer {
  state: string;
  run_id: string;
  slots_priced: number;
}

async function readVersion(request: APIRequestContext, id: string): Promise<VersionAnswer> {
  return (await (await request.get(`/api/v1/pricing-versions/${id}`)).json()) as VersionAnswer;
}

async function waitForPriced(request: APIRequestContext, id: string, priced: number) {
  await expect
    .poll(async () => (await readVersion(request, id)).slots_priced, {
      timeout: 60_000,
      message: `${String(priced)} slots priced`,
    })
    .toBe(priced);
  const { run_id } = await readVersion(request, id);
  await waitForRun(request, run_id, 'succeeded');
}

const cell = (main: Locator, time: string) =>
  main
    .getByRole('list', { name: 'Time slots of the day' })
    .getByRole('listitem')
    .filter({ hasText: time });

async function expectParametersReadOnly(page: Page) {
  const parameters = page.getByRole('main').getByRole('group', { name: 'Run parameters' });
  await expect(parameters).toBeVisible();
  await expect(
    parameters.getByText('This version was run. Its goals cannot change.'),
  ).toBeVisible();
  await expect(parameters.getByText('Mon 10 Mar 2025')).toBeVisible();
  await expect(parameters.getByText('Cost of one ride for the operator')).toBeVisible();
  await expect(
    parameters.getByRole('list', { name: /^Demand level of each slot/ }).getByRole('listitem'),
  ).toHaveText(['06:00 · 100%', '07:00 · 150%', '08:00 · 100%', '09:00 · 100%']);
  await expect(parameters.getByRole('textbox')).toHaveCount(0);
  await expect(parameters.getByRole('combobox')).toHaveCount(0);
  await expect(parameters.getByRole('button')).toHaveCount(0);
}

test('S-2 · a version with a result reaches its pricing page again from the results for full day: parameters read only, slot states, one slot and then every failed slot run again', async ({
  page,
  request,
  control,
}) => {
  const built = await buildFakeInstance(request, control, DISTANCE_M);
  // Every slot fails at the pricing model: the version is failed.
  await control.setPricingModel({ fail_at: { step: 'pricing_model', code: 'solver_no_solution' } });
  const version = await createPricingVersion(request, built.version, {
    name: NAME,
    day: { date: '2025-03-10', from: '0600', to: '0900', every: 60 },
  });
  const levels = await request.patch(`/api/v1/pricing-versions/${version.id}`, {
    data: { levels: { '0600': 100, '0700': 150, '0800': 100, '0900': 100 } },
  });
  expect(levels.status()).toBe(200);
  const queued = await request.post(`/api/v1/pricing-versions/${version.id}/runs`);
  expect(queued.status()).toBe(202);
  await waitForRun(request, ((await queued.json()) as PricingRunAnswer).id, 'failed');
  // The cause is fixed.
  await control.setPricingModel({});

  const pricingHash = `#/lab/${built.version}/pricing/${version.letter}`;
  await page.goto(`/${pricingHash}`);
  const main = page.getByRole('main');
  await expect(main.getByText('06:00 failed: the pricing model found no solution.')).toBeVisible({
    timeout: 30_000,
  });
  await expectParametersReadOnly(page);

  // 06:00 runs again alone: the version is a result with 3 slots not priced.
  await cell(main, '06:00').getByRole('button', { name: 'Run this slot again' }).click();
  await waitForPriced(request, version.id, 1);
  await expect(
    main.getByRole('heading', { name: 'The day has ended · 1 of 4 slots priced' }),
  ).toBeVisible();

  // To the results for full day, and back by the crumb.
  await main.getByRole('button', { name: 'Open the results for full day' }).click();
  await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/day/${version.letter}$`));
  await expect(
    main.getByText(/1 of 4 slots priced · 07:00, 08:00, 09:00 not priced/),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: NAME })
    .click();
  await expect(page).toHaveURL(new RegExp(`${pricingHash}$`));
  await expectParametersReadOnly(page);
  await expect(cell(main, '06:00')).toContainText('✓ done');
  for (const time of ['07:00', '08:00', '09:00']) {
    await expect(cell(main, time)).toContainText('✕ failed');
  }

  // Once more to the results for full day, and back by its own button.
  await main.getByRole('button', { name: 'Open the results for full day' }).click();
  await main.getByRole('button', { name: 'Pricing goals and run' }).click();
  await expect(page).toHaveURL(new RegExp(`${pricingHash}$`));

  // One failed slot runs again from its cell.
  await cell(main, '07:00').getByRole('button', { name: 'Run this slot again' }).click();
  await waitForPriced(request, version.id, 2);
  await expect(
    main.getByRole('heading', { name: 'The day has ended · 2 of 4 slots priced' }),
  ).toBeVisible();

  // The two other failed slots in one run: one worker prices them one after the other, so
  // while 08:00 is held at its pricing model, 09:00 waits.
  await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0800' });
  await main.getByRole('button', { name: 'Run the 2 failed slots again' }).click();
  await expect(
    main.getByRole('heading', { name: /^Running 08:00 and 09:00 again · now 08:00/ }),
  ).toBeVisible();
  await expect(cell(main, '08:00')).toContainText('● running');
  await expect(cell(main, '09:00')).toContainText('○ waiting');
  const run = (await readVersion(request, version.id)).run_id;
  await control.releaseRun(run);
  await waitForPriced(request, version.id, 4);
  await expect(
    main.getByRole('heading', { name: 'The day has ended · 4 of 4 slots priced' }),
  ).toBeVisible();
  await expect(main.getByRole('button', { name: /^Run the \d+ / })).toHaveCount(0);
});
