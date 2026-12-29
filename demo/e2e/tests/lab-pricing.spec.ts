import type { Locator, Page, Response } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance, queueFakeInstance } from '../support/build';
import {
  ONE_SLOT_DAY,
  type PricingDay,
  createPricingVersion,
  runPricingVersion,
  simulatePricingVersion,
  waitForRun,
  waitForSimulationRule,
} from '../support/pricing';

// Running a pricing version through the API (the screens that start it are stories 3.7 and 3.8).
const SOLVER_REASON = 'Size-limited Gurobi licence: a model of 2001 variables is refused.';
// Its own distance, so no other scenario's build finds this one's routes already computed.
const PRICING_DISTANCE_M = 940;
const KEPT_REASON = 'kept: these goals were already solved on this instance';
/** Two slots, 08:30 and 09:30, on a date the fake trip planner serves. */
const TWO_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0830', to: '0930', every: 60 };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Problem {
  code: string;
  reasons?: { component: string; reason: string }[];
}

test.describe('Pricing · run', () => {
  test('L-2 · with a size-limited licence, Run is disabled with its reason; builds still start', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PRICING_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version);

    await control.makeLimited('solver', SOLVER_REASON);

    const refused = await runPricingVersion(request, draft.id);
    expect(refused.status()).toBe(503);
    const problem = (await refused.json()) as Problem;
    expect(problem.code).toBe('component_unavailable');
    expect(problem.reasons).toEqual([{ component: 'solver', reason: SOLVER_REASON }]);
    // Nothing was sealed or queued by the refusal.
    const stillDraft = (await (
      await request.get(`/api/v1/pricing-versions/${draft.id}`)
    ).json()) as { status: string };
    expect(stillDraft.status).toBe('draft');

    // A build needs no solver: another instance starts and builds with the licence limited.
    const second = await queueFakeInstance(request, control, {
      name: 'Geneva second',
      minOdDistanceM: PRICING_DISTANCE_M,
    });
    await waitForRun(request, second.runId, 'succeeded');

    // The screen: L-1 of the built instance starts a draft, and L-2 says why it cannot run.
    await page.goto(`/#/lab/${built.version}`);
    await page.reload();
    await page.getByRole('main').getByRole('button', { name: '+ New pricing version' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/[A-Z]+$`));
    await expect(page.getByRole('heading', { name: 'Pricing goals' })).toBeVisible();
    const sentence =
      "Pricing runs are off: this machine has Gurobi's size-limited licence, which cannot solve a city instance.";
    await expect(page.getByText(`${sentence} Stored results stay available.`)).toBeVisible();
    // The same reason is the note of the disabled primary.
    await expect(page.getByText(sentence, { exact: true })).toBeVisible();
    // A new draft prices the default day, 06:00 to 18:00 every hour.
    await expect(
      page.getByRole('button', { name: 'Run the pricing model · 13 slots' }),
    ).toBeDisabled();

    // A build needs no solver: an edit of the built instance still starts its build.
    await page.goto(`/#/lab/${built.version}`);
    await page.getByRole('main').getByRole('button', { name: 'Edit as a new version' }).click();
    await expect(
      page.getByRole('heading', { name: 'Geneva 3 km · new version (draft)' }),
    ).toBeVisible();
    await page.getByRole('textbox', { name: 'Travellers per hub pair, highest' }).fill('75');
    await expect(page.getByRole('button', { name: 'Save and build' })).toBeEnabled();
    await page.getByRole('button', { name: 'Save and build' }).click();
    await expect(page).toHaveURL(/#\/lab\/geneva-3km\.v2$/);
    await expect(page.getByRole('list', { name: 'Build steps' })).toBeVisible({ timeout: 30_000 });
  });

  test('L-2 · the goals explain themselves, autosave and run', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, 945);
    await page.goto(`/#/lab/${built.version}`);
    await page.reload();
    const menu = page.getByRole('complementary', { name: 'Menu' });
    await menu.getByRole('button', { name: '+ New pricing version' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/A$`));
    // A run needs a date, which a new draft has not; the screen's autosave sends the goals only.
    const dayed = await request.patch(`/api/v1/pricing-versions/${built.version}.A`, {
      data: { day: ONE_SLOT_DAY },
    });
    expect(dayed.status()).toBe(200);

    // The defaults say what each goal means: break-even, and the order the model favours.
    await expect(page.getByText('Pricing version · pipeline step 5')).toBeVisible();
    await expect(page.getByText(/^Break-even at the lowest price\./)).toBeVisible();
    await expect(
      page.getByText(
        'The model favours, in this order: 1 Ridership · 2 Profit · 3 Station balance',
      ),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Default values' })).toBeVisible();
    // No screen names a solver time limit.
    expect(await page.content()).not.toMatch(/time limit/i);
    await expect(menu.getByRole('button', { name: 'New version draft' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Typing shows the change at once and is saved 500 ms after the last change.
    const lowest = page.getByRole('textbox', { name: 'Lowest price of a ride' });
    await lowest.fill('0.40');
    await expect(
      page.getByText(/On a ride sold at CHF 0\.40 the operator loses CHF 0\.20\./),
    ).toBeVisible();
    await expect(page.getByText(/^Draft saved · \d{2}:\d{2}$/)).toBeVisible();
    await page.reload();
    await expect(lowest).toHaveValue('0.40');

    // "ⓘ Explain" opens the details panel on that step's tab.
    await page.getByRole('button', { name: 'ⓘ Explain step 3' }).click();
    const panel = page.getByRole('complementary', { name: 'How the model reads these values' });
    await expect(panel.getByRole('tab', { name: '3 Weights' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(panel.getByText('What one bike ride is worth to the model')).toBeVisible();
    await panel.getByRole('button', { name: 'Close the details' }).click();
    await expect(panel).toHaveCount(0);

    // A broken rule names its value and disables the primary; restoring the value removes the
    // rule's red line and enables the primary again (the draft's date is served).
    const options = page.getByRole('textbox', { name: 'Bike options shown per hub pair' });
    const run = page.getByRole('button', { name: 'Run the pricing model · 1 slot' });
    await options.fill('0');
    await expect(
      page.getByText('Bike options shown per hub pair must be at least 1: now 0'),
    ).toBeVisible();
    await expect(run).toBeDisabled();
    await expect(page.getByText('One rule is not met.')).toBeVisible();
    await options.fill('10');
    await expect(page.getByText('Bike options shown per hub pair: at least 1')).toBeVisible();
    await expect(page.getByText('One rule is not met.')).toHaveCount(0);
    await expect(run).toBeEnabled();

    // Run seals the version and queues the run.
    expect((await clickRun(page, run)).status()).toBe(202);
    await page.reload();
    await expect(
      menu.getByRole('button', { name: /^Version A (◷ queued|● running|✓ result)/ }),
    ).toBeVisible();
    await expect(menu.getByRole('button', { name: 'New version draft' })).toHaveCount(0);
    // The L-2 route turns into the run's card and stays on it when the fake run has finished
    // (no run end navigates): the goals form is gone either way.
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/A$`));
    await expect(lowest).toHaveCount(0);

    // "Discard draft" on another draft asks, deletes it and opens L-1.
    await menu.getByRole('button', { name: '+ New pricing version' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/B$`));
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await expect(
      page.getByText('Discard this draft? Its values are removed; Version A stays as it is.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}$`));
    await expect(menu.getByRole('button', { name: 'New version draft' })).toHaveCount(0);
  });

  test('L-2 · integrated fare field', async ({ page, request, control }) => {
    const built = await buildFakeInstance(request, control);
    const draft = await createPricingVersion(request, built.version);
    const read = async () =>
      (
        (await (await request.get(`/api/v1/pricing-versions/${draft.id}`)).json()) as {
          goals: { pt_fare_intermodal_chf: number | null };
        }
      ).goals.pt_fare_intermodal_chf;
    expect(await read()).toBeNull();

    await page.goto(`/#/lab/${built.version}/pricing/${draft.letter}`);
    await expect(page.getByRole('heading', { name: 'Pricing goals' })).toBeVisible();
    // Empty, it says what applies instead.
    const fare = page.getByRole('textbox', {
      name: 'Integrated bike + public transport fare (CHF)',
    });
    await expect(fare).toHaveValue('');
    await expect(fare).toHaveAttribute('placeholder', 'the public transport fare applies');

    // A value is autosaved and read back.
    await fare.fill('3.40');
    await expect(page.getByText(/^Draft saved · \d{2}:\d{2}$/)).toBeVisible();
    await expect.poll(read).toBe(3.4);
    await page.reload();
    await expect(fare).toHaveValue('3.40');

    // Emptied, the PATCH sends null: the public transport fare applies again.
    const cleared = page.waitForRequest(
      (sent) =>
        sent.method() === 'PATCH' &&
        new URL(sent.url()).pathname === `/api/v1/pricing-versions/${draft.id}`,
    );
    await fare.fill('');
    expect((await cleared).postDataJSON()).toEqual({ pt_fare_intermodal_chf: null });
    await expect.poll(read).toBeNull();
    await page.reload();
    await expect(fare).toHaveValue('');
  });

  test('Pricing · a run seals the version, runs the pricing model then the traveller simulation; a version differing only in its flat price keeps the pricing model', async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PRICING_DISTANCE_M);
    const first = await createPricingVersion(request, built.version);

    const queued = await runPricingVersion(request, first.id);

    expect(queued.status()).toBe(202);
    const run = (await queued.json()) as { id: string; kind: string; state: string };
    expect(queued.headers().location).toBe(`/api/v1/runs/${run.id}`);
    expect(run).toMatchObject({ kind: 'pricing', state: 'queued' });
    const sealed = (await (await request.get(`/api/v1/pricing-versions/${first.id}`)).json()) as {
      status: string;
    };
    expect(sealed.status).toBe('sealed');

    const done = await waitForRun(request, run.id, 'succeeded');
    expect(done.subject).toEqual({ type: 'pricing_version', id: first.id });
    // A day run of one slot: the slot's routes, travellers and bikes, pricing model and simulation.
    expect(done.steps.map((step) => [step.step, step.state])).toEqual([
      ['routes', 'done'],
      ['travellers_and_bikes', 'done'],
      ['pricing_model', 'done'],
      ['traveller_simulation', 'done'],
    ]);
    const result = (await (await request.get(`/api/v1/pricing-versions/${first.id}`)).json()) as {
      state: string;
    };
    expect(result.state).toBe('result');
    expect((await runPricingVersion(request, first.id)).status()).toBe(409);

    // The same goals but the flat price: the solver's inputs are the same, so its result is kept.
    const second = await createPricingVersion(request, built.version, { based_on: first.id });
    const changed = await request.patch(`/api/v1/pricing-versions/${second.id}`, {
      data: { flat_price_per_ride_chf: 2.5 },
    });
    expect(changed.status()).toBe(200);
    const rerun = (await (await runPricingVersion(request, second.id)).json()) as { id: string };

    const kept = await waitForRun(request, rerun.id, 'succeeded');
    // The same date and slot: the slot's routes, travellers and bikes are kept too.
    expect(kept.steps[0]).toMatchObject({ step: 'routes', state: 'kept' });
    expect(kept.steps[1]).toMatchObject({ step: 'travellers_and_bikes', state: 'kept' });
    expect(kept.steps[2]).toMatchObject({
      step: 'pricing_model',
      state: 'kept',
      reason: KEPT_REASON,
    });
    expect(kept.steps[3]).toMatchObject({ step: 'traveller_simulation', state: 'done' });
  });

  test('Pricing · simulating a stored version again with a staged rule adds the new rule’s simulations without solving', async ({
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PRICING_DISTANCE_M);
    // A day of two slots: each priced slot is simulated again (story h2-5).
    const version = await createPricingVersion(request, built.version, { day: TWO_SLOT_DAY });
    // Run as created: `runPricingVersion` would give the draft the one-slot day first.
    const queued = (await (
      await request.post(`/api/v1/pricing-versions/${version.id}/runs`)
    ).json()) as { id: string };
    await waitForRun(request, queued.id, 'succeeded');
    await waitForSimulationRule(request, 1);

    // A new rule version, with the solver unavailable: a simulation reads the stored solve.
    await control.setPricingModel({
      simulation_rule: { version: 2, price_weight: 0.6, time_weight: 0.4 },
    });
    await control.makeUnavailable('solver', SOLVER_REASON);
    await waitForSimulationRule(request, 2);

    const simulate = await simulatePricingVersion(request, version.id);

    expect(simulate.status()).toBe(202);
    const run = (await simulate.json()) as { id: string; kind: string; state: string };
    expect(simulate.headers().location).toBe(`/api/v1/runs/${run.id}`);
    expect(run).toMatchObject({ kind: 'simulation', state: 'queued' });
    const done = await waitForRun(request, run.id, 'succeeded');
    expect(done.scope).toBe('day');
    // One step per slot, each with its slot, in slot order.
    expect(done.steps.map((step) => [step.step, step.slot, step.state])).toEqual([
      ['traveller_simulation', '0830', 'done'],
      ['traveller_simulation', '0930', 'done'],
    ]);

    const listed = (await (
      await request.get(`/api/v1/pricing-versions/${version.id}/simulations`)
    ).json()) as {
      items: { slot: string; price_scheme: string; rule_version: number; rule_current: boolean }[];
    };
    const ofSlot = (slot: string) =>
      listed.items
        .filter((item) => item.slot === slot)
        .map((item) => [item.price_scheme, item.rule_version, item.rule_current]);
    for (const slot of ['0830', '0930']) {
      expect(ofSlot(slot)).toEqual([
        ['flat', 1, false],
        ['flat', 2, true],
        ['model_prices', 1, false],
        ['model_prices', 2, true],
      ]);
    }
    expect(listed.items).toHaveLength(8);
    const stored = (await (await request.get(`/api/v1/pricing-versions/${version.id}`)).json()) as {
      state: string;
    };
    expect(stored.state).toBe('result');

    const again = await simulatePricingVersion(request, version.id);
    expect(again.status()).toBe(409);
    expect(((await again.json()) as Problem).code).toBe('simulation_current');
  });

  test('L-2 · running a version shows the pricing model and the traveller simulation with their elapsed time; a second version queues', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PRICING_DISTANCE_M);
    await control.setPricingModel({ hold_at: 'pricing_model' });
    const first = await createPricingVersion(request, built.version, { day: ONE_SLOT_DAY });
    const menu = page.getByRole('complementary', { name: 'Menu' });

    await page.goto(`/#/lab/${built.version}/pricing/${first.letter}`);
    await page.reload();
    // The draft's date is served and its rules pass: Run is enabled and starts the day run.
    const run = page.getByRole('button', { name: 'Run the pricing model · 1 slot' });
    await expect(run).toBeEnabled();
    expect((await clickRun(page, run)).status()).toBe(202);
    await page.reload();

    // S-2: the day's one slot runs its pricing model (held by the fake), with its clock; the
    // traveller simulation waits.
    await expect(page.getByText('Pricing version · running')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Slot 1 of 1 · 08:30' })).toBeVisible();
    const panel = page.getByRole('region', { name: '08:30 · in progress' });
    const model = panel.getByRole('listitem').filter({ hasText: 'Pricing model' });
    await expect(model).toHaveText(/^Pricing model (\d+ min )?\d+ s$/);
    const clock = async () => /(\d+) s$/.exec((await model.textContent()) ?? '')?.[1];
    const before = await clock();
    await expect.poll(clock, { message: 'the elapsed clock ticks' }).not.toBe(before);
    await expect(
      panel
        .getByRole('listitem')
        .filter({ hasText: 'Traveller simulation, with these prices and with the flat price' }),
    ).toHaveText(/^Traveller simulation, with these prices and with the flat price\s*$/);
    await expect(
      page.getByText('The results for full day open when the last slot has ended.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel the run…' })).toBeVisible();
    await expect(
      menu.getByRole('button', { name: /^Version A ● running · 0 of 1$/ }),
    ).toBeVisible();
    await expect(page.getByText(/^● Version A · slot 1 of 1 · 08:30 · /)).toBeVisible();
    expect(await page.content()).not.toMatch(/time limit/i);

    // A second version queued meanwhile.
    const second = await createPricingVersion(request, built.version);
    const queued = await runPricingVersion(request, second.id);
    expect(queued.status()).toBe(202);
    await expect(menu.getByRole('button', { name: /^Version B ◷ queued · 2nd$/ })).toBeVisible();
    await expect(
      page.getByText(/^● Version A · slot 1 of 1 · 08:30 · .* · 1 queued$/),
    ).toBeVisible();
    await menu.getByRole('button', { name: /^Version B/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/B$`));
    await expect(
      page.getByText(
        'Queued, 2nd in line: Version A is running. Runs go one at a time; this one starts when the run before it ends.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove from the queue' })).toBeVisible();

    // Version A's run is released: S-2 stays on its ended state, and "Open the results for full
    // day" opens Results for full day.
    await menu.getByRole('button', { name: /^Version A/ }).click();
    await expect(model).toBeVisible();
    const running = (await (await request.get(`/api/v1/pricing-versions/${first.id}`)).json()) as {
      run_id: string;
    };
    await control.releaseRun(running.run_id);
    await expect(
      page.getByRole('heading', { name: 'The day has ended · 1 of 1 slots priced' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/A$`));
    await page.getByRole('button', { name: 'Open the results for full day' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/day/A$`));
  });

  test('L-2 · cancelling a run and a failed step name what happened and keep the way on', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PRICING_DISTANCE_M);
    await control.setPricingModel({ hold_at: 'pricing_model' });
    const version = await createPricingVersion(request, built.version);
    expect((await runPricingVersion(request, version.id)).status()).toBe(202);

    await page.goto(`/#/lab/${built.version}/pricing/${version.letter}`);
    await page.reload();
    const panel = page.getByRole('region', { name: '08:30 · in progress' });
    await expect(panel.getByRole('listitem').filter({ hasText: 'Pricing model' })).toHaveText(
      /^Pricing model (\d+ min )?\d+ s$/,
      { timeout: 30_000 },
    );

    // The confirmation is in place; "Keep running" goes back, "Cancel the run" stops the run.
    await page.getByRole('button', { name: 'Cancel the run…' }).click();
    await expect(
      page.getByText(
        'Cancel this run? The running slot stops and is not stored; slots already ended are kept. Version A keeps them: you can run each slot not priced again, or duplicate it.',
      ),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Keep running' }).click();
    await expect(page.getByRole('button', { name: 'Cancel the run…' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel the run…' }).click();
    await page.getByRole('button', { name: 'Cancel the run' }).click();
    await expect(
      page.getByText(
        /^Run cancelled during Pricing model on \d{1,2} [A-Z][a-z]{2} \d{4}\. Steps before it are kept\.$/,
      ),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('08:30 failed: the run stopped.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run this slot again' })).toBeVisible();
    // The run had started: its day is completed slot by slot, never run again (story h2-4).
    await expect(page.getByRole('button', { name: 'Run again', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();

    // "Duplicate" starts a draft based on it and opens its L-2.
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${escaped(built.version)}/pricing/B$`));
    await expect(page.getByRole('heading', { name: 'Pricing goals' })).toBeVisible();

    // The draft runs; this time the pricing model fails.
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution' },
    });
    const draft = (await (
      await request.get(`/api/v1/pricing-versions/${built.version}.B`)
    ).json()) as { id: string };
    expect((await runPricingVersion(request, draft.id)).status()).toBe(202);
    // The page is already on Version B's L-2: it is read again with its run.
    await page.reload();
    await expect(page.getByText('08:30 failed: the pricing model found no solution.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: 'Run again from Pricing model' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(await page.content()).not.toMatch(/time limit/i);
  });
});

/** Clicks S-1's run button and returns the answer to the `POST …/runs` it sends. */
async function clickRun(page: Page, run: Locator): Promise<Response> {
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/api\/v1\/pricing-versions\/[^/]+\/runs$/.test(new URL(response.url()).pathname),
    ),
    run.click(),
  ]);
  return answer;
}

/** Reloads S-1 until `shown` is visible: the worker reports the trip planner every second. */
async function reloadUntilVisible(page: Page, shown: Locator): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(shown).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

test.describe('S-1 · Day to price', () => {
  test('S-1 · Day to price shows the slots, their demand and the cost of the day from the draft; shift-click sets a range; Run is disabled until a date is chosen, then enabled', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, 950);
    const draft = await createPricingVersion(request, built.version);
    const instance = (await (
      await request.get(`/api/v1/instance-versions/${built.version}`)
    ).json()) as { baseline: { lowest: number; highest: number } };
    const storedLevels = async () =>
      Object.fromEntries(
        (
          (await (await request.get(`/api/v1/pricing-versions/${draft.id}`)).json()) as {
            slots: { slot: string; level: number }[];
          }
        ).slots.map((item) => [item.slot, item.level]),
      );

    await page.goto(`/#/lab/${built.version}/pricing/${draft.letter}`);
    // The dates are offered once the worker has reported the trip planner's graph.
    await reloadUntilVisible(
      page,
      page.getByText('Dates with service: 15 Dec 2024 to 13 Dec 2025'),
    );
    const step = page.getByRole('region', { name: 'Day to price' });
    await expect(step).toBeVisible();
    await expect(page.getByRole('group', { name: 'Periods to price, Monday' })).toHaveCount(0);

    // The slot line, the baseline and the cost of the day, read from the draft's default day.
    await expect(
      step.getByText(
        '13 time slots · 06:00, 07:00 … 18:00 · each slot is a departure time; its prices hold until the next slot, and the 18:00 slot covers departures at 18:00 only.',
      ),
    ).toBeVisible();
    await expect(
      step.getByText(
        new RegExp(
          `^100% = the baseline of city instance Geneva 3 km v1: ${String(instance.baseline.lowest)} to ${String(instance.baseline.highest)} travellers per hub pair, drawn once for this city instance version`,
        ),
      ),
    ).toBeVisible();
    await expect(step.getByRole('link', { name: 'Edit the city instance →' })).toBeVisible();
    await expect(
      page.getByText('13 slots · first run on this instance: no duration measured yet'),
    ).toBeVisible();
    // A new draft has no date: Run is disabled and says why.
    await expect(
      page.getByRole('button', { name: 'Run the pricing model · 13 slots' }),
    ).toBeDisabled();
    await expect(page.getByText('Choose a date to run the day.', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before.',
      ),
    ).toBeVisible();

    // Shift-click selects a range; the stepper raises every slot of it and the API stores it.
    const cells = step.getByRole('group', { name: 'Time slots' });
    await expect(cells.getByRole('button')).toHaveCount(13);
    await cells.getByRole('button', { name: '07:00 · 100%' }).click();
    await cells.getByRole('button', { name: '09:00 · 100%' }).click({ modifiers: ['Shift'] });
    await expect(step.getByText('07:00 to 09:00', { exact: true })).toBeVisible();
    await step.getByRole('button', { name: 'Raise by 10%' }).click();
    for (const time of ['07:00', '08:00', '09:00']) {
      await expect(cells.getByRole('button', { name: `${time} · 110%` })).toBeVisible();
    }
    await expect(step.getByText(/^Results do not scale with the demand level\./)).toBeVisible();
    await expect(step.getByText(/^each hub pair's baseline × 1\.1: /)).toBeVisible();
    await expect
      .poll(storedLevels)
      .toMatchObject({ '0600': 100, '0700': 110, '0800': 110, '0900': 110, '1000': 100 });

    // A served date chosen: Run is enabled and the line goes.
    await page.getByRole('combobox', { name: /^Date/ }).selectOption('2025-03-10');
    await expect(
      page.getByRole('button', { name: 'Run the pricing model · 13 slots' }),
    ).toBeEnabled();
    await expect(page.getByText('Choose a date to run the day.', { exact: true })).toHaveCount(0);

    // A change of Every sends the day alone: the levels stay where their times do.
    await step
      .getByRole('group', { name: 'Every' })
      .getByRole('button', { name: '30 min' })
      .click();
    await expect(step.getByText(/^25 time slots · 06:00, 06:30 … 18:00 · /)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Run the pricing model · 25 slots' }),
    ).toBeEnabled();
    await expect.poll(storedLevels).toMatchObject({ '0700': 110, '0730': 100, '0900': 110 });
    // The range is held by its time span on the new grid.
    await expect(step.getByText('07:00 to 09:00', { exact: true })).toBeVisible();

    // The stored day opens again after a reload.
    await page.reload();
    await expect(cells.getByRole('button', { name: '08:00 · 110%' })).toBeVisible();
    await expect(cells.getByRole('button')).toHaveCount(25);
  });

  test('S-1 · the date list holds the dates with service; when they cannot be offered the date field is disabled with the trip planner’s reason', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, 955);
    const draft = await createPricingVersion(request, built.version);
    const date = page.getByRole('combobox', { name: /^Date/ });

    await page.goto(`/#/lab/${built.version}/pricing/${draft.letter}`);
    await reloadUntilVisible(
      page,
      page.getByText('Dates with service: 15 Dec 2024 to 13 Dec 2025'),
    );
    await expect(date).toBeEnabled();
    // The fake window's 364 dates, and the empty choice of a draft with no date yet.
    await expect(date.getByRole('option')).toHaveCount(365);
    await expect(date.getByRole('option', { name: 'Sun 15 Dec 2024' })).toHaveCount(1);
    await expect(date.getByRole('option', { name: 'Sat 13 Dec 2025' })).toHaveCount(1);
    await expect(date.getByRole('option', { name: 'Sun 1 Dec 2024' })).toHaveCount(0);

    // A date chosen is stored at once.
    await date.selectOption('2025-03-11');
    await expect
      .poll(
        async () =>
          (
            (await (await request.get(`/api/v1/pricing-versions/${draft.id}`)).json()) as {
              day: { date: string | null };
            }
          ).day.date,
      )
      .toBe('2025-03-11');

    await control.makeUnavailable('trip_planner', 'No answer from OpenTripPlanner.');
    await reloadUntilVisible(
      page,
      page.getByText(
        'The trip planner does not answer, or no worker reports it: dates cannot be offered.',
      ),
    );
    await expect(date).toBeDisabled();
    await control.setComponent('trip_planner', { state: 'available', reason: null });

    await control.setTripPlannerGraph({ bike_feed: 'live' });
    await reloadUntilVisible(
      page,
      page.getByText(
        "The trip planner's graph was built before the frozen bike feed and reads the live one: dates cannot be offered.",
      ),
    );
    await expect(date).toBeDisabled();

    await control.setTripPlannerGraph({ timetable: 'other' });
    await reloadUntilVisible(
      page,
      page.getByText(
        "The trip planner's graph was built from another timetable than this city data's: dates cannot be offered.",
      ),
    );
    await expect(date).toBeDisabled();
  });
});
