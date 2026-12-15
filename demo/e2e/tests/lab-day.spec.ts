import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance, queueFakeInstance } from '../support/build';
import type { TestControl } from '../support/test-control';
import {
  createPricingVersion,
  must,
  readDay,
  readHubPairSlotPrices,
  seedOnePeriodVersion,
  waitForRun,
  type DayAnswer,
  type DayComparisonAnswer,
  type HubPairSlotCellAnswer,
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
// Story h3-4: level 2, the compute time, the Advanced view and the action.
const LEVEL2_DISTANCE_M = 994;
const ADVANCED_DISTANCE_M = 995;
// The route failures are set on this instance version alone: no other run keeps its routes.
const FAILURES_DISTANCE_M = 996;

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

/** A count or an amount as the Lab prints it: whole, grouped by thousands, "−" for a minus. */
function whole(value: number): string {
  const units = Math.round(value);
  const grouped = String(Math.abs(units)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return units < 0 ? `−${grouped}` : grouped;
}

/** A change with its sign, none for a change that is zero as printed. */
function signed(value: number, digits: number): string {
  const units = Math.round(Math.abs(value) * 10 ** digits) * Math.sign(value);
  if (units === 0) return (0).toFixed(digits);
  const text =
    digits === 0 ? whole(Math.abs(units)) : (Math.abs(units) / 10 ** digits).toFixed(digits);
  return `${units > 0 ? '+' : '−'}${text}`;
}

/** A row of "The day against the flat price": the model's, the flat and the change. */
function againstCells(
  comparison: DayComparisonAnswer,
  text: (value: number) => string,
  digits: number,
): string[] {
  const or = (value: number | null) => (value === null ? '—' : text(value));
  const change = comparison.change.value;
  return [
    or(comparison.model.value),
    or(comparison.flat.value),
    change === null ? '—' : signed(change, digits),
  ];
}

/** A cell of the hub pair × slot table as the panel prints it. */
function hubPairSlotCell(cell: HubPairSlotCellAnswer | undefined): string {
  if (cell === undefined) return '—';
  if (cell.state === 'not_priced') return 'not priced';
  if (cell.state === 'no_bike_option') return 'no bike option';
  const value = cell.mean_bike_price?.value ?? null;
  return value === null ? '—' : price(value);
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
      // Stations are shown per slot only, under this title: any other mention would be a day sum.
      const text = ((await main.textContent()) ?? '')
        .toLowerCase()
        .replaceAll('stations empty or full, per slot', '');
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
    // With the switch on: the slot-by-slot table, the reliability table and the open hub pair × slot table.
    await expect(main.getByRole('table', { name: 'Slot by slot' })).toBeVisible();
    await expect(main.getByRole('table', { name: 'Reliability' })).toBeVisible();
    const link = main.getByRole('button', {
      name: /^Mean bike price per hub pair and slot \(\d[\d ]* hub pairs × 3 slots\) →$/,
    });
    await link.click();
    await expect(
      main.getByRole('table', { name: 'Mean bike price per hub pair and slot' }),
    ).toBeVisible();
    await showsNone();
  });

  test("S-3 · level 2 compares the day with the flat price, shows stations per slot only, and the compute time of every run with 'reused' and 'failed'", async ({
    page,
    request,
    control,
  }) => {
    // Two versions of one instance on the same date: the second's routes are kept from the
    // first's runs, and its 09:00 fails at the pricing model.
    const built = await buildFakeInstance(request, control, LEVEL2_DISTANCE_M);
    const first = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    await waitForRun(request, await runDay(request, first.id), 'succeeded');
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const second = await createPricingVersion(request, built.version, { day: THREE_SLOT_DAY });
    const changed = await request.patch(`/api/v1/pricing-versions/${second.id}`, {
      data: { lowest_price_chf: 0.5 },
    });
    expect(changed.status()).toBe(200);
    await waitForRun(request, await runDay(request, second.id), 'succeeded');
    await control.setPricingModel({});

    const day = await readDay(request, second.id);
    const figures = must(day.day_figures ?? undefined, 'the day figures');
    const compute = day.compute_time;
    expect(compute.rows.some((row) => row.cells.routes.state === 'reused')).toBe(true);
    expect(compute.rows.some((row) => row.cells.pricing_model.state === 'failed')).toBe(true);

    await page.goto(`/#/lab/${built.version}/day/${second.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', {
        name: new RegExp(`^Results for full day · Version ${second.letter} · `),
      }),
    ).toBeVisible();

    // "Modal split over the day": two stacked bars on one scale, one legend, the source line.
    const split = main.getByRole('region', { name: 'Modal split over the day' });
    await expect(split.getByText('SIMULATION', { exact: true })).toBeVisible();
    await expect(split.getByRole('img')).toHaveCount(2);
    await expect(split.getByRole('img').first()).toHaveAccessibleName(
      new RegExp(`^With a flat price ${escaped(price(day.flat_price))} CHF: `),
    );
    await expect(split.getByRole('img').last()).toHaveAccessibleName(
      new RegExp(`^With Version ${second.letter}'s prices: `),
    );
    await expect(split.getByRole('list', { name: 'Modes' })).toContainText(
      'Public transport + shared bike',
    );
    await expect(
      split.getByText(
        `placeholder choice rule · computed by the demonstrator from ${String(figures.runs)} independent runs`,
      ),
    ).toBeVisible();

    // "The day against the flat price", side by side with it: the model, the flat, the change.
    const against = main.getByRole('region', { name: 'The day against the flat price' });
    await expect(against.getByText('SIMULATION', { exact: true })).toBeVisible();
    await expect(against.getByRole('columnheader')).toHaveText([
      `With Version ${second.letter}'s prices`,
      `With the flat price ${price(day.flat_price)}`,
      'Change',
    ]);
    for (const [label, cells] of [
      ['Profit', againstCells(figures.profit, (value) => `${whole(value)} CHF`, 0)],
      ['Ridership', againstCells(figures.ridership, whole, 0)],
      [
        'Mean bike price paid',
        againstCells(figures.mean_price_paid, (value) => `${price(value)} CHF`, 2),
      ],
    ] as const) {
      const row = against
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: label }) });
      await expect(row.getByRole('cell')).toHaveText(cells);
    }
    await expect(
      against.getByText(
        `computed by the demonstrator from ${String(figures.runs)} independent runs`,
      ),
    ).toBeVisible();
    const [splitBox, againstBox] = [await split.boundingBox(), await against.boundingBox()];
    expect(Math.round(splitBox?.y ?? -1)).toBe(Math.round(againstBox?.y ?? -2));

    // "Stations empty or full, per slot": paired bars per slot, 09:00 a gap, its Table, no day total.
    const stations = main.getByRole('region', { name: 'Stations empty or full, per slot' });
    await expect(stations.getByText('SIMULATION', { exact: true })).toBeVisible();
    await expect(
      stations.getByText('Never added up over the day: each slot is simulated alone.'),
    ).toBeVisible();
    const stationsOf = (slot: string, scheme: 'model_prices' | 'flat') => {
      const numbers = must(
        day.slots.find((item) => item.slot === slot)?.summary?.numbers,
        `the summary of ${slot}`,
      );
      const count = (name: string) => numbers[`${scheme}_${name}`]?.value ?? 0;
      return count('stations_empty') + count('stations_full');
    };
    for (const [slot, time] of [
      ['0800', '08:00'],
      ['1000', '10:00'],
    ] as const) {
      await expect(
        stations.getByRole('img', {
          name: `${time} with Version ${second.letter}'s prices: ${whole(stationsOf(slot, 'model_prices'))}`,
        }),
      ).toBeVisible();
      await expect(
        stations.getByRole('img', {
          name: `${time} with the flat price: ${whole(stationsOf(slot, 'flat'))}`,
        }),
      ).toBeVisible();
    }
    await expect(stations.getByRole('listitem').filter({ hasText: '09:00' })).toContainText(
      'not priced',
    );
    await stations.getByRole('button', { name: 'Table' }).click();
    await expect(stations.getByRole('row')).toHaveCount(4);
    await expect(stations.getByRole('row').filter({ hasText: '09:00' })).toContainText(
      'not priced',
    );
    await expect(stations.getByText(/total/i)).toHaveCount(0);

    // "Compute time, every run": one row per (slot, run), "reused" and "failed", the totals, the note.
    const computeTime = main.getByRole('region', { name: 'Compute time, every run' });
    await expect(computeTime.getByText(/^total: \d/)).toBeVisible();
    const rows = computeTime.getByRole('row');
    // Two header rows, one row per (slot, run), the totals.
    await expect(rows).toHaveCount(2 + compute.rows.length + 1);
    await expect(rows.nth(1)).toHaveText(
      'SlotRoutes (trip planner)Travellers and bikesInstance buildingPricing modelSimulationTotal',
    );
    await expect(rows.filter({ hasText: 'reused' }).first()).toBeVisible();
    await expect(rows.filter({ hasText: /^09:00.*failed/ }).first()).toBeVisible();
    await expect(rows.last()).toContainText(`Total, ${String(compute.totals.runs)} runs`);
    expect(compute.instance_build).not.toBeNull();
    await expect(
      computeTime.getByText(
        /^One run per time slot\. .* The city instance itself \(stops, stations, hubs\) was built once on \w{3} \d{1,2} \w{3} \d{4} in .+ and is shared by every version: not counted here\.$/,
      ),
    ).toBeVisible();
  });

  test('S-3 · the Advanced view adds the slot-by-slot table, the reliability table and the hub pair × slot table; the actions open the selected slot', async ({
    page,
    request,
    control,
  }) => {
    const version = await dayWithFailedNine(request, control, ADVANCED_DISTANCE_M);
    const prices = await readHubPairSlotPrices(request, version.id);
    const base = `/#/lab/${version.instanceVersion}/day/${version.letter}`;
    await page.goto(base);
    await page.reload();
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: /^Results for full day · Version / }),
    ).toBeVisible();
    const link = main.getByRole('button', { name: /^Mean bike price per hub pair and slot \(/ });
    const slotBySlot = main.getByRole('table', { name: 'Slot by slot' });
    const reliability = main.getByRole('table', { name: 'Reliability' });

    // With the switch off, none of the three shows.
    const advanced = page.getByRole('switch', { name: 'Advanced view' });
    await expect(advanced).toHaveAttribute('aria-checked', 'false');
    await expect(slotBySlot).toHaveCount(0);
    await expect(reliability).toHaveCount(0);
    await expect(link).toHaveCount(0);
    await advanced.click();

    // The slot-by-slot table: the last slot's text, 09:00 "not priced" in its figure cells.
    await expect(slotBySlot.getByRole('columnheader')).toHaveText([
      'Slot',
      'Demand',
      'Mean bike price',
      'Lowest – highest',
      'Car share change',
      'Empty or full · flat',
    ]);
    await expect(slotBySlot.getByRole('rowheader')).toHaveText([
      '08:00',
      '09:00',
      '10:00 · departures at 10:00 only',
    ]);
    await expect(slotBySlot.getByRole('row').nth(2).getByRole('cell')).toHaveText([
      '100%',
      'not priced',
      'not priced',
      'not priced',
      'not priced',
    ]);

    // The reliability table: one column per slot, its five rows, 09:00 "—".
    await expect(reliability.getByRole('columnheader')).toHaveText([
      'Reliability',
      '08:00',
      '09:00',
      '10:00',
    ]);
    await expect(reliability.getByRole('rowheader')).toHaveText([
      'Failed trip-planner queries',
      'Solver status · gap',
      'Rides priced under cost',
      'Displaced · unserved travellers',
      'Hub pairs with a bike option',
    ]);
    for (let at = 1; at <= 5; at += 1) {
      await expect(reliability.getByRole('row').nth(at).getByRole('cell').nth(1)).toHaveText('—');
    }
    await expect(reliability).not.toContainText('time limit');

    // The link names the hub pairs and the slots of `GET …/hub-pair-slot-prices`.
    await expect(link).toHaveText(
      `Mean bike price per hub pair and slot (${whole(prices.pairs.length)} hub pairs × 3 slots) →`,
    );
    await expect(link).toHaveAttribute('aria-expanded', 'false');
    await link.click();
    await expect(link).toHaveAttribute('aria-expanded', 'true');
    const panel = main.getByRole('table', { name: 'Mean bike price per hub pair and slot' });
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${escaped(base.slice(1))}$`));
    await expect(panel.getByRole('columnheader')).toHaveText([
      'Hub pair',
      '08:00',
      '09:00',
      '10:00',
    ]);
    await expect(panel.getByRole('row')).toHaveCount(1 + prices.pairs.length);
    const label = (pair: (typeof prices.pairs)[number]) =>
      `hub ${pair.origin_hub.id} ${pair.origin_hub.name} → hub ${pair.destination_hub.id} ${pair.destination_hub.name}`;
    for (const [at, pair] of prices.pairs.slice(0, 3).entries()) {
      await expect(
        panel
          .getByRole('row')
          .nth(at + 1)
          .getByRole('cell'),
      ).toHaveText([
        label(pair),
        ...prices.slots.map((slot) =>
          hubPairSlotCell(pair.cells.find((item) => item.slot === slot)),
        ),
      ]);
    }
    // Sortable by the row label and by a slot column.
    // By position: once sorted, a header's button also reads its arrow.
    const headers = panel.getByRole('columnheader');
    const header = (name: 'Hub pair' | '08:00') => headers.nth(name === 'Hub pair' ? 0 : 1);
    await header('Hub pair').getByRole('button').click();
    await expect(header('Hub pair')).toHaveAttribute('aria-sort', 'ascending');
    const labels = prices.pairs.map(label).sort((a, b) => a.localeCompare(b));
    await expect(panel.getByRole('row').nth(1).getByRole('cell').first()).toHaveText(
      must(labels[0], 'a label'),
    );
    await header('08:00').getByRole('button').click();
    await expect(header('08:00')).toHaveAttribute('aria-sort', 'ascending');
    const lowest = Math.min(
      ...prices.pairs.flatMap((pair) =>
        pair.cells
          .filter((item) => item.slot === '0800' && item.state === 'priced')
          .map((item) => item.mean_bike_price?.value ?? Infinity),
      ),
    );
    await expect(panel.getByRole('row').nth(1).getByRole('cell').nth(1)).toHaveText(price(lowest));
    // The link toggles the panel closed.
    await link.click();
    await expect(link).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveCount(0);

    // The card's actions: open the selected slot, Compare at it (its link is asserted in
    // compare-versions.spec.ts), the traveller view at it, and the version's pricing goals and
    // run (asserted in regressions/pricing-page-after-results.spec.ts).
    const openSlot = main.getByRole('button', { name: 'Open 08:00 · results per time slot' });
    await expect(openSlot).toBeVisible();
    const compareAction = main.getByRole('button', { name: 'Compare versions →' });
    await expect(compareAction).toBeVisible();
    expect(
      await openSlot.evaluate((button) =>
        Array.from(button.parentElement?.querySelectorAll('button') ?? []).map(
          (item) => item.textContent,
        ),
      ),
    ).toEqual([
      'Open 08:00 · results per time slot',
      'Compare versions →',
      'Open in the traveller view',
      'Pricing goals and run',
    ]);
    await main.getByRole('button', { name: 'Open in the traveller view' }).click();
    await expect(page).toHaveURL(
      new RegExp(
        `#/lab/traveller/${escaped(version.instanceVersion)}/${version.letter}\\?period=0800$`,
      ),
    );
    await expect(
      main
        .getByRole('list', { name: 'Leave at' })
        .getByRole('button', { name: /^08:00/, pressed: true }),
    ).toBeVisible();
    await page.goBack();
    await leadColumn(page, '10:00').click();
    await main.getByRole('button', { name: 'Open 10:00 · results per time slot' }).click();
    await expect(page).toHaveURL(
      new RegExp(
        `#/lab/${escaped(version.instanceVersion)}/result/${version.letter}\\?period=1000$`,
      ),
    );
    await expect(main.getByText('Results per time slot · pipeline step 6')).toBeVisible();
    await expect(
      main.getByRole('heading', {
        level: 2,
        name: `Results per time slot · Version ${version.letter} at 10:00`,
      }),
    ).toBeVisible();

    // A migrated version: its slot-by-slot row shows no "only" last-slot text.
    const migrated = await seedOnePeriodVersion(request, version.instanceVersion, 'Migrated');
    await page.goto(`/#/lab/${version.instanceVersion}/day/${migrated.letter}`);
    await page.reload();
    await expect(advanced).toHaveAttribute('aria-checked', 'true');
    await expect(slotBySlot.getByRole('rowheader')).toHaveText(['08:30']);
    await expect(main.getByText(/departures at .* only/)).toHaveCount(0);

    // Route failures of two pairs while 07:00's routes step runs: its "Failed trip-planner
    // queries" reads 2, 06:00's 0. Held once, released once.
    // Its own instance (a name of its own) and minimum trip distance: no routes kept from elsewhere.
    const failing = await queueFakeInstance(request, control, {
      name: 'Geneva route failures',
      minOdDistanceM: FAILURES_DISTANCE_M,
    });
    await waitForRun(request, failing.runId, 'succeeded');
    await control.setPricingModel({ hold_at: 'routes', hold_slot: '0700' });
    const twoSlots = await createPricingVersion(request, failing.version, {
      day: { date: '2025-03-10', from: '0600', to: '0700', every: 60 },
    });
    const runId = await runDay(request, twoSlots.id);
    await expect
      .poll(
        async () => {
          const run = (await (
            await request.get(`/api/v1/runs/${runId}`)
          ).json()) as PricingRunAnswer;
          const seven = run.slots.find((item) => item.slot === '0700');
          return [seven?.state, seven?.current_step];
        },
        { timeout: 30_000, message: "07:00's routes step is held" },
      )
      .toEqual(['running', 'routes']);
    await control.setPricingModel({
      hold_at: 'routes',
      hold_slot: '0700',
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
          kind: 'technical',
          message: 'trip planner timeout',
        },
      ],
    });
    await control.releaseRun(runId);
    await waitForRun(request, runId, 'succeeded');
    await control.setPricingModel({});
    await page.goto(`/#/lab/${failing.version}/day/${twoSlots.letter}`);
    await page.reload();
    await expect(advanced).toHaveAttribute('aria-checked', 'true');
    await expect(reliability.getByRole('columnheader')).toHaveText([
      'Reliability',
      '06:00',
      '07:00',
    ]);
    await expect(
      reliability
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: 'Failed trip-planner queries' }) })
        .getByRole('cell'),
    ).toHaveText(['0', '2']);
  });
});
