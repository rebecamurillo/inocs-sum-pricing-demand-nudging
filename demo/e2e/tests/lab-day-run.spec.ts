import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import {
  createPricingVersion,
  waitForRun,
  type PricingDay,
  type PricingRunAnswer,
} from '../support/pricing';

// S-2 "Running a day" (story h2-6): a day run followed slot by slot on L-2, the menu's day rows
// and the run line. Their own distances, so no other scenario's run finds these routes computed.
const RUNNING_DISTANCE_M = 970;
const RERUN_DISTANCE_M = 971;

/** Four slots, 08:00 to 11:00 every hour, on a date the fake trip planner serves. */
const FOUR_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1100', every: 60 };
/** Three slots, 08:00 to 10:00 every hour. */
const THREE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1000', every: 60 };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Queues the version's day run as it was created (with its day) and returns the run's id. */
async function runDay(request: APIRequestContext, id: string): Promise<string> {
  const queued = await request.post(`/api/v1/pricing-versions/${id}/runs`);
  expect(queued.status()).toBe(202);
  return ((await queued.json()) as PricingRunAnswer).id;
}

test.describe('S-2 · Running a day', () => {
  test('S-2 · a running day shows its slots done, running, waiting and failed, the step in progress and the time left; the menu follows it', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, RUNNING_DISTANCE_M);
    // A first day on this instance: it measures the slot duration, and its routes are reused.
    const first = await createPricingVersion(request, built.version, { day: FOUR_SLOT_DAY });
    await waitForRun(request, await runDay(request, first.id), 'succeeded');

    // The second day: 09:00 fails at its pricing model, 10:00 is held at its pricing model.
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
      hold_at: 'pricing_model',
      hold_slot: '1000',
    });
    const second = await createPricingVersion(request, built.version, {
      day: FOUR_SLOT_DAY,
      based_on: first.id,
    });
    // Other goals: its pricing model runs (it is not kept from the first day).
    const changed = await request.patch(`/api/v1/pricing-versions/${second.id}`, {
      data: { lowest_price_chf: 0.5 },
    });
    expect(changed.status()).toBe(200);
    const runId = await runDay(request, second.id);

    await page.goto(`/#/lab/${built.version}/pricing/${second.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const menu = page.getByRole('complementary', { name: 'Menu' });

    await expect(
      main.getByRole('heading', { name: /^Slot 3 of 4 · 10:00 · about .+ left$/ }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(main.getByText('Pricing version · running')).toBeVisible();
    await expect(
      main.getByText(
        'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.',
      ),
    ).toBeVisible();
    await expect(
      main.getByText(
        /^1 done · 1 failed · 1 running · 1 waiting · running for .+ · last time on this instance: .+ per slot$/,
      ),
    ).toBeVisible();

    // The strip: 08:00 done, 09:00 failed, 10:00 running at its pricing model, 11:00 waiting.
    const strip = main.getByRole('list', { name: 'Time slots of the day' });
    const cell = (time: string) => strip.getByRole('listitem').filter({ hasText: time });
    await expect(cell('08:00')).toContainText('✓ done');
    await expect(cell('09:00')).toContainText('✕ failed');
    await expect(cell('10:00')).toContainText('● running');
    await expect(cell('10:00')).toContainText('pricing model');
    await expect(cell('11:00')).toContainText('○ waiting');
    await expect(
      main.getByText(
        "Under a done slot: its mean bike price, CHF per ride, computed from the model's flows",
      ),
    ).toBeVisible();

    // The panel of the running slot: § 10.1's travellers line, the reused routes, the model running.
    const panel = main.getByRole('region', { name: '10:00 · in progress' });
    await expect(
      panel.getByText(
        /^Travellers and bikes · demand 100% · \d+ to \d+ per hub pair · bikes: one random draw, the same at every slot$/,
      ),
    ).toBeVisible();
    await expect(
      panel
        .getByRole('listitem')
        .filter({ hasText: 'Routes at 10:00 on Mon 10 Mar 2025 (trip planner)' }),
    ).toContainText('reused');
    await expect(panel.getByRole('listitem').filter({ hasText: 'Pricing model' })).toContainText(
      /\d+ s$/,
    );
    await expect(
      main.getByText(
        '09:00 failed: the pricing model found no solution. The other slots go on; you can run 09:00 again alone when the day has ended.',
      ),
    ).toBeVisible();

    // The menu and the run line follow the day.
    await expect(
      menu.getByRole('button', { name: `Version ${second.letter} ● running · 2 of 4` }),
    ).toBeVisible();
    await expect(
      menu.getByRole('button', { name: `Version ${second.letter} ● running · 2 of 4` }),
    ).toHaveAccessibleDescription('Mon 10 Mar 2025 · 08:00–11:00 · every 1 h');
    await expect(
      page.getByText(new RegExp(`^● Version ${second.letter} · slot 3 of 4 · 10:00 · `)),
    ).toBeVisible();

    await control.releaseRun(runId);
    await waitForRun(request, runId, 'succeeded');
  });

  test('S-2 · a day ended with a failed slot runs that slot again alone and opens its results', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, RERUN_DISTANCE_M);
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    await waitForRun(request, await runDay(request, version.id), 'succeeded');

    await page.goto(`/#/lab/${built.version}/pricing/${version.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const menu = page.getByRole('complementary', { name: 'Menu' });
    const row = (state: string) =>
      menu.getByRole('button', { name: `Version ${version.letter} ${state}`, exact: true });

    // The ended day with its gap: the consequence of "Run 09:00 again" is shown before it is pressed.
    await expect(
      main.getByRole('heading', { name: 'The day has ended · 2 of 3 slots priced' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(main.getByText(/^2 done · 1 failed/)).toBeVisible();
    await expect(
      main.getByText(
        '09:00 failed: the pricing model found no solution. The day is a result without 09:00: it is a gap on the charts and cannot be chosen in the traveller view.',
      ),
    ).toBeVisible();
    await expect(main.getByText(/the other slots are kept\.$/)).toBeVisible();
    await expect(
      main.getByText('Same routes and travellers: the model may again find no solution.'),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Open the results for full day' })).toBeVisible();
    await expect(row('✓ result · 2 of 3')).toBeVisible();

    // 09:00 runs again alone, held at its pricing model so that it is seen running.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    await main.getByRole('button', { name: 'Run 09:00 again' }).click();
    await expect(main.getByRole('heading', { name: /^Running 09:00 again/ })).toBeVisible({
      timeout: 30_000,
    });
    const strip = main.getByRole('list', { name: 'Time slots of the day' });
    await expect(strip.getByRole('listitem').filter({ hasText: '09:00' })).toContainText(
      '● running',
    );
    await expect(
      main.getByText(
        'The results for full day stay open on the 2 priced slots; 09:00 joins it when this run ends.',
      ),
    ).toBeVisible();
    await expect(row('✓ result · 2 of 3')).toBeVisible();

    // The re-run ends while L-1 is open: the run line says the day is ready, "Open" opens it.
    const read = (await (await request.get(`/api/v1/pricing-versions/${version.id}`)).json()) as {
      run_id: string;
    };
    await menu.getByRole('button', { name: 'Instance set-up' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}$`));
    await control.releaseRun(read.run_id);
    await waitForRun(request, read.run_id, 'succeeded');
    await expect(
      page.getByText(`✓ Version ${version.letter}: day ready · 3 of 3 slots ·`),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`#/lab/${escaped(built.version)}/day/${version.letter}$`),
    );
    await expect(
      page.getByRole('heading', {
        name: new RegExp(`^Results for full day · Version ${version.letter} · `),
      }),
    ).toBeVisible();
    await expect(row('✓ result')).toBeVisible();
  });
});
