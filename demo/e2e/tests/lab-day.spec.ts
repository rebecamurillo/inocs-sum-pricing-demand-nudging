import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import type { TestControl } from '../support/test-control';
import {
  createPricingVersion,
  must,
  readDay,
  seedOnePeriodVersion,
  waitForRun,
  type DayAnswer,
  type PricingDay,
  type PricingRunAnswer,
} from '../support/pricing';

// S-3 "Results for full day" (story h3-3): the headline, the price tiles against the flat
// price, the lead chart and the modal split per slot, read from `GET …/day`. Their own
// distances, so no other scenario's run finds these routes computed.
const TILES_DISTANCE_M = 990;
const CHARTS_DISTANCE_M = 991;
const RERUN_DISTANCE_M = 992;
const NEVER_DISTANCE_M = 993;

/** Three slots, 08:00 to 10:00 every hour, on a date the fake trip planner serves. */
const THREE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0800', to: '1000', every: 60 };
/** One slot at 09:00, the slot the other version's day fails or holds. */
const NINE_ONLY_DAY: PricingDay = { date: '2025-03-10', from: '0900', to: '0915', every: 60 };

const NOTE =
  'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.';

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const price = (value: number) => value.toFixed(2);

/** Queues the version's day run as it was created (with its day) and returns the run's id. */
async function runDay(request: APIRequestContext, id: string): Promise<string> {
  const queued = await request.post(`/api/v1/pricing-versions/${id}/runs`);
  expect(queued.status()).toBe(202);
  return ((await queued.json()) as PricingRunAnswer).id;
}

/** A built instance with Version A: 08:00 to 10:00, its 09:00 slot failed at the pricing model. */
async function dayWithFailedNine(
  request: APIRequestContext,
  control: TestControl,
  distance: number,
): Promise<{ instanceVersion: string; id: string; letter: string }> {
  const built = await buildFakeInstance(request, control, distance);
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
  });
  const version = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
  await waitForRun(request, await runDay(request, version.id), 'succeeded');
  await control.setPricingModel({});
  return { instanceVersion: built.version, ...version };
}

/** The lead chart's column of a slot, a button named "{time} · …". */
const leadColumn = (page: Page, time: string) =>
  page
    .getByRole('main')
    .getByRole('region', { name: 'Bike price per ride, slot by slot' })
    .getByRole('button', { name: new RegExp(`^${escaped(time)} · `) });

/** The modal split's pair of bars of a slot. */
const modalColumn = (page: Page, letter: string, time: string) =>
  page
    .getByRole('main')
    .getByRole('region', {
      name: `Modal split per slot, flat price and Version ${letter}'s prices`,
    })
    .getByRole('listitem')
    .filter({ hasText: time });

/** The slot's mean as the lead chart's mean row prints it. */
function slotMeanText(day: DayAnswer, slot: string): string {
  const found = must(
    day.slots.find((item) => item.slot === slot),
    `slot ${slot}`,
  );
  const mean = found.summary?.numbers.mean_bike_price?.value ?? null;
  return mean === null ? '—' : price(mean);
}

test.describe('S-3 · Results for full day', () => {
  test("S-3 · Results for full day leads with the day's price tiles against the flat price, each with its source; a failed slot is not priced", async ({
    page,
    request,
    control,
  }) => {
    const version = await dayWithFailedNine(request, control, TILES_DISTANCE_M);
    const day = await readDay(request, version.id);
    const figures = must(day.day_figures ?? undefined, 'the day figures');
    // 09:00 failed: it is not priced, and absent from every figure.
    expect(day.slots.map((item) => [item.slot, item.state])).toEqual([
      ['0800', 'summarised'],
      ['0900', 'not_priced'],
      ['1000', 'summarised'],
    ]);
    expect(figures.slots.map((item) => item.slot)).toEqual(['0800', '1000']);

    // The version row opens Results for full day; its child "Results for full day" is current.
    await page.goto(`/#/lab/${version.instanceVersion}`);
    await page.reload();
    const menu = page.getByRole('complementary', { name: 'Menu' });
    const main = page.getByRole('main');
    await menu
      .getByRole('button', { name: `Version ${version.letter} ✓ result · 2 of 3`, exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`#/lab/${escaped(version.instanceVersion)}/day/${version.letter}$`),
    );
    await expect(
      main.getByRole('heading', {
        name: `Results for full day · Version ${version.letter} · ${day.name}`,
      }),
    ).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Results for full day' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(
      menu.getByRole('button', {
        name: `Version ${version.letter} ✓ result · 2 of 3`,
        exact: true,
      }),
    ).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(/› Results for full day$/)).toBeVisible();

    // The head: scope, note box, insight sentence with its second line, what is priced.
    await expect(
      main.getByText(
        'Geneva 3 km v1 · Mon 10 Mar 2025 · 08:00 to 10:00, every 1 h · 2 of 3 slots priced · 09:00 not priced',
      ),
    ).toBeVisible();
    await expect(main.getByRole('note')).toHaveText(`ⓘ ${NOTE}`);
    await expect(
      main.getByText(
        new RegExp(
          `^Over this day, the model's mean bike price (per slot ranged from .+|was .+ CHF per ride at every slot), against a flat price of ${escaped(price(day.flat_price))}\\.$`,
        ),
      ),
    ).toBeVisible();
    await expect(
      main.getByText(
        `With the demand levels set for each slot. ${String(figures.runs)} independent runs; a slot's price holds until the next slot.`,
      ),
    ).toBeVisible();
    await expect(
      main.getByText(/^The bike price of a public transport \+ shared bike trip · the only trips/),
    ).toBeVisible();

    // The three price tiles against the flat price, each with its source line.
    const tile = (name: string) => main.getByRole('group', { name, exact: true });
    const mean = tile('Mean bike price over the day');
    const meanValue = figures.mean_bike_price.value;
    await expect(mean).toContainText(meanValue === null ? '—' : `${price(meanValue)} CHF per ride`);
    await expect(mean).toContainText(`flat price ${price(day.flat_price)}`);
    await expect(mean).toContainText(
      `Weighted by the model's bike rides · computed by the demonstrator from ${String(figures.mean_bike_price.runs)} independent runs · distances: trip planner`,
    );
    for (const [name, figure] of [
      ['Lowest price offered', figures.lowest.price.value],
      ['Highest price offered', figures.highest.price.value],
    ] as const) {
      await expect(tile(name)).toContainText(
        figure === null ? '—' : `${price(figure)} CHF per ride`,
      );
      await expect(tile(name)).toContainText("Pricing model's result · distances: trip planner");
    }
    // The two SIMULATION tiles, each with its source line.
    const carShare = tile('Car share over the day');
    await expect(carShare).toContainText('SIMULATION');
    await expect(carShare).toContainText(
      `placeholder choice rule · computed by the demonstrator from ${String(figures.car_share_change.runs)} independent runs`,
    );
    const profit = tile('Profit over the day');
    await expect(profit).toContainText('SIMULATION');
    await expect(profit).toContainText(
      `computed by the demonstrator from ${String(figures.profit.change.runs)} independent runs`,
    );

    // 09:00 is a gap "not priced" on both charts.
    await expect(leadColumn(page, '09:00')).toHaveAccessibleName(
      '09:00 · not priced · demand 100%',
    );
    await expect(leadColumn(page, '09:00')).toBeDisabled();
    await expect(modalColumn(page, version.letter, '09:00')).toContainText('not priced');
  });

  test("S-3 · the lead chart and the modal split per slot show a failed slot as a gap 'not priced', have their Table, and selecting a slot names it", async ({
    page,
    request,
    control,
  }) => {
    const version = await dayWithFailedNine(request, control, CHARTS_DISTANCE_M);
    const day = await readDay(request, version.id);
    const base = `#/lab/${escaped(version.instanceVersion)}/day/${version.letter}`;

    await page.goto(`/#/lab/${version.instanceVersion}/day/${version.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const lead = main.getByRole('region', { name: 'Bike price per ride, slot by slot' });
    const modal = main.getByRole('region', {
      name: `Modal split per slot, flat price and Version ${version.letter}'s prices`,
    });
    await expect(lead).toBeVisible();

    // The lead chart: its source, legend, the gap, the mean row, the last slot's "only" text.
    await expect(lead.getByText("computed from the model's flows")).toBeVisible();
    for (const legend of [
      "Mean, weighted by the model's bike rides",
      'Lowest to highest price offered',
      `Flat price ${price(day.flat_price)}`,
      'Not priced',
      'Demand level of the slot',
    ]) {
      await expect(lead.getByText(legend, { exact: true })).toBeVisible();
    }
    await expect(leadColumn(page, '09:00')).toHaveAccessibleName(
      '09:00 · not priced · demand 100%',
    );
    for (const [slot, time] of [
      ['0800', '08:00'],
      ['1000', '10:00'],
    ] as const) {
      await expect(leadColumn(page, time)).toHaveAccessibleName(
        `${time} · mean ${slotMeanText(day, slot)} · demand 100%`,
      );
    }
    await expect(lead.getByText('10:00 only', { exact: true })).toBeVisible();
    await expect(
      lead.getByText(
        'Each price holds from its slot to the next; the 10:00 slot covers departures at 10:00 only. Select a slot for its lowest and highest option; open it to see its results per time slot.',
      ),
    ).toBeVisible();

    // The modal split: SIMULATION, two bars per priced slot, the gap, the caption.
    await expect(modal.getByText('SIMULATION', { exact: true })).toBeVisible();
    await expect(modalColumn(page, version.letter, '09:00')).toContainText('not priced');
    await expect(modalColumn(page, version.letter, '09:00').getByRole('img')).toHaveCount(0);
    for (const time of ['08:00', '10:00']) {
      const bars = modalColumn(page, version.letter, time).getByRole('img');
      await expect(bars).toHaveCount(2);
      await expect(bars.first()).toHaveAccessibleName(
        new RegExp(`^${time} with the flat price ${escaped(price(day.flat_price))}: `),
      );
      await expect(bars.last()).toHaveAccessibleName(
        new RegExp(`^${time} with Version ${version.letter}'s prices: `),
      );
    }
    await expect(
      modal.getByText(
        `Under each slot: change in car share, Version ${version.letter}'s prices against the flat price, in points · placeholder choice rule · each slot simulated alone.`,
      ),
    ).toBeVisible();

    // Both charts have their Table; a not-priced row reads "not priced".
    await lead.getByRole('button', { name: 'Table' }).click();
    await expect(lead.getByRole('row')).toHaveCount(4);
    await expect(lead.getByRole('row').filter({ hasText: '09:00' })).toContainText('not priced');
    await lead.getByRole('button', { name: 'Table' }).click();
    await modal.getByRole('button', { name: 'Table' }).click();
    await expect(modal.getByRole('row')).toHaveCount(4);
    await expect(modal.getByRole('row').filter({ hasText: '09:00' })).toContainText('not priced');
    await modal.getByRole('button', { name: 'Table' }).click();

    // Selecting a slot names it in the slot detail line and writes it to the link in place.
    await expect(leadColumn(page, '08:00')).toHaveAttribute('aria-pressed', 'true');
    await expect(lead.getByText(/^08:00 · Mean /)).toBeVisible();
    await leadColumn(page, '10:00').click();
    await expect(page).toHaveURL(new RegExp(`${base}\\?period=1000$`));
    await expect(leadColumn(page, '10:00')).toHaveAttribute('aria-pressed', 'true');
    await expect(leadColumn(page, '08:00')).toHaveAttribute('aria-pressed', 'false');
    await expect(lead.getByText(/^10:00 · Mean /)).toBeVisible();
    await leadColumn(page, '08:00').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${base}\\?period=0800$`));
    await expect(lead.getByText(/^08:00 · Mean /)).toBeVisible();
    // A double-click opens the slot's results per time slot.
    await leadColumn(page, '10:00').dblclick();
    await expect(page).toHaveURL(
      new RegExp(
        `#/lab/${escaped(version.instanceVersion)}/result/${version.letter}\\?period=1000$`,
      ),
    );

    // A migrated one-slot version: no "only" last-slot text, neither whisker label nor caption clause.
    const migrated = await seedOnePeriodVersion(request, version.instanceVersion, 'Migrated');
    await page.goto(`/#/lab/${version.instanceVersion}/day/${migrated.letter}`);
    await page.reload();
    await expect(
      main.getByRole('heading', {
        name: `Results for full day · Version ${migrated.letter} · Migrated`,
      }),
    ).toBeVisible();
    await expect(
      main.getByText(
        'Geneva 3 km v1 · Mon 10 Mar 2025 · Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package',
      ),
    ).toBeVisible();
    await expect(
      lead.getByText(
        'Each price holds from its slot to the next. Select a slot for its lowest and highest option; open it to see its results per time slot.',
      ),
    ).toBeVisible();
    await expect(main.getByText(/\d{2}:\d{2} only/)).toHaveCount(0);
  });

  test("S-3 · a slot running again reads '● running again' in its gap, and the day stays open", async ({
    page,
    request,
    control,
  }) => {
    const version = await dayWithFailedNine(request, control, RERUN_DISTANCE_M);
    // Another version's day, held at its 09:00 pricing model: the re-run queues behind it.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    const other = await createPricingVersion(request, version.instanceVersion, {
      day: NINE_ONLY_DAY,
    });
    const changed = await request.patch(`/api/v1/pricing-versions/${other.id}`, {
      data: { lowest_price_chf: 0.5 },
    });
    expect(changed.status()).toBe(200);
    const otherRun = await runDay(request, other.id);
    await waitForRun(request, otherRun, 'running');
    const rerun = await request.post(`/api/v1/pricing-versions/${version.id}/slots/0900/runs`);
    expect(rerun.status()).toBe(202);
    const rerunId = ((await rerun.json()) as PricingRunAnswer).id;

    const dayPath = `/#/lab/${version.instanceVersion}/day/${version.letter}`;
    await page.goto(dayPath);
    await page.reload();
    const main = page.getByRole('main');
    const heading = main.getByRole('heading', {
      name: new RegExp(`^Results for full day · Version ${version.letter} · `),
    });
    await expect(heading).toBeVisible();

    // Queued: "○ waiting" in its gap.
    await expect(leadColumn(page, '09:00')).toHaveAccessibleName(/^09:00 · ○ waiting · /);
    await expect(modalColumn(page, version.letter, '09:00')).toContainText('○ waiting');

    // Running: "● running again", and the day stays open.
    await control.releaseRun(otherRun);
    await expect(leadColumn(page, '09:00')).toHaveAccessibleName(/^09:00 · ● running again · /, {
      timeout: 30_000,
    });
    await expect(modalColumn(page, version.letter, '09:00')).toContainText('● running again');
    await expect(heading).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${escaped(dayPath.slice(1))}$`));

    // Released: 09:00 joins the figures on the next poll, and the view stays on the day.
    await control.releaseRun(rerunId);
    await waitForRun(request, rerunId, 'succeeded');
    await expect(
      main.getByText(
        'Geneva 3 km v1 · Mon 10 Mar 2025 · 08:00 to 10:00, every 1 h · 3 of 3 slots priced',
        { exact: true },
      ),
    ).toBeVisible({ timeout: 10_000 });
    const day = await readDay(request, version.id);
    expect(day.day_figures?.slots.map((item) => item.slot)).toEqual(['0800', '0900', '1000']);
    await expect(leadColumn(page, '09:00')).toHaveAccessibleName(
      `09:00 · mean ${slotMeanText(day, '0900')} · demand 100%`,
    );
    await expect(heading).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${escaped(dayPath.slice(1))}$`));
  });

  test('S-3 · Results for full day shows none of the words or figures it must never show', async ({
    page,
    request,
    control,
  }) => {
    const version = await dayWithFailedNine(request, control, NEVER_DISTANCE_M);
    await page.goto(`/#/lab/${version.instanceVersion}/day/${version.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: /^Results for full day · Version / }),
    ).toBeVisible();
    const advanced = page.getByRole('switch', { name: 'Advanced view' });

    /** The day view's whole text holds none of the words of § S-3 "Never on this screen". */
    const showsNone = async () => {
      await expect(main.getByRole('group', { name: 'Mean bike price over the day' })).toBeVisible();
      const text = ((await main.textContent()) ?? '').toLowerCase();
      for (const word of [
        'peak',
        'rush hour',
        'demand curve',
        'per km',
        '/km',
        'objective',
        'time limit',
        'carried over',
        'carry over',
        'weekday',
        'stations empty',
        'stations full',
        'average',
      ]) {
        expect(text, `the day view shows "${word}"`).not.toContain(word);
      }
    };

    await expect(advanced).toHaveAttribute('aria-checked', 'false');
    await showsNone();
    await advanced.click();
    await expect(advanced).toHaveAttribute('aria-checked', 'true');
    await showsNone();
  });
});
