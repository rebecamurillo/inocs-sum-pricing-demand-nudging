import type { APIRequestContext, Locator } from '@playwright/test';
import { buildFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';
import {
  createPricingVersion,
  runDayWithFailedSlot,
  seedOnePeriodVersion,
  waitForRun,
  type CreatedPricingVersion,
  type PricingDay,
} from '../support/pricing';
import {
  dayRowOf,
  legLinesOf,
  noBikePair,
  pricedPair,
  quotedHubs,
  quoteOf,
  sameHubPair,
  type PlaceLine,
} from '../support/trips';

// Their own distances, so no other scenario's build finds these routes already computed.
const TRAVELLER_DISTANCE_M = 915;
const LEAVE_AT_DISTANCE_M = 916;
const NO_BIKE_DISTANCE_M = 917;

/** Three slots on Tue 11 Mar 2025, 06:00 to 08:00 every hour. */
const THREE_SLOTS: PricingDay = { date: '2025-03-11', from: '0600', to: '0800', every: 60 };

/** A day version of `THREE_SLOTS` with these goals, run to the end of its day run. */
async function finishDay(
  request: APIRequestContext,
  instanceVersion: string,
  name: string,
  goals: Record<string, number> = {},
): Promise<CreatedPricingVersion> {
  const created = await createPricingVersion(request, instanceVersion, { name, day: THREE_SLOTS });
  if (Object.keys(goals).length > 0) {
    const changed = await request.patch(`/api/v1/pricing-versions/${created.id}`, { data: goals });
    expect(changed.status()).toBe(200);
  }
  const queued = await request.post(`/api/v1/pricing-versions/${created.id}/runs`);
  expect(queued.status()).toBe(202);
  await waitForRun(request, ((await queued.json()) as { id: string }).id, 'succeeded');
  return created;
}

const escaped = (text: string) => text.replaceAll('.', '\\.');

/**
 * Waits until Point A shows the hub of the stop just chosen for it. The field is empty while
 * the trip's day quote of the new point is read, and that quote redraws both fields when it
 * arrives. A fill of Point B that starts before it is typed after the label the quote puts
 * back in Point B (`hub H4 · Fake stop H4-1Fake stop H1-2`), and no name matches that text.
 * Point A's hub label comes from the same answer: once it shows, Point B has its own.
 */
async function pointAShowsItsHub(fieldA: Locator, stop: PlaceLine): Promise<void> {
  await expect(fieldA).toHaveValue(new RegExp(`^hub ${stop.hub_id} · .+`));
}

test.describe('Traveller view', () => {
  test('L-5 · two points priced by version B at 07:00; switching to C changes the prices; points in one hub and outside the zone show their messages', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, TRAVELLER_DISTANCE_M);
    await finishDay(request, built.version, 'Baseline');
    await finishDay(request, built.version, 'Incentive', {
      pt_fare_chf: 3,
      car_parking_fee_chf: 4,
      lowest_price_chf: 0.8,
    });
    await finishDay(request, built.version, 'Steeper', {
      pt_fare_chf: 4,
      car_parking_fee_chf: 5,
      lowest_price_chf: 1.2,
      ridership_weight: 20,
    });

    const [stopA, stopB] = await pricedPair(request, built.version, `${built.version}.B`);
    const { prices: pricesB } = await quoteOf(request, `${built.version}.B`, stopA, stopB, '0700');
    const { prices: pricesC } = await quoteOf(request, `${built.version}.C`, stopA, stopB, '0700');

    // The menu item opens the first finished version: its link, the brief and the three rows.
    await page.goto('/#/lab');
    await page.reload();
    await page.getByRole('button', { name: 'Trip options and prices' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/traveller/${built.version}/A$`));
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveText(
      'Traveller view › Version A · Tue 11 Mar 2025',
    );
    const main = page.getByRole('main');
    await expect(main.getByText('Traveller view', { exact: true })).toBeVisible();
    await expect(main.getByRole('heading', { level: 2 })).toHaveText([
      'Pricing version',
      'Trip',
      'Leave at',
    ]);
    const versions = main.getByRole('combobox', { name: 'Pricing version' });
    await expect(versions.getByRole('option')).toHaveText([
      'Geneva 3 km v1 · Version A · Baseline · Tue 11 Mar 2025',
      'Geneva 3 km v1 · Version B · Incentive · Tue 11 Mar 2025',
      'Geneva 3 km v1 · Version C · Steeper · Tue 11 Mar 2025',
    ]);
    await expect(
      main.getByText(/^Gives the city instance \(its \d+ hubs and \d+ bike stations/),
    ).toBeVisible();
    await expect(main.getByRole('combobox', { name: 'Day' })).toHaveCount(0);
    await expect(main.getByText('NEXT VERSION')).toHaveCount(0);
    const rows = main.getByRole('list', { name: 'Leave at' }).getByRole('button');
    await expect(rows).toHaveText(['06:00', '07:00', '08:00departures at 08:00 only']);
    await expect(main.getByText('Choose a trip to see its price at each time.')).toBeVisible();

    // Version B, then two typed stop names of different hubs, then 07:00.
    await versions.selectOption(`${built.version}.B`);
    await expect(page).toHaveURL(new RegExp(`#/lab/traveller/${built.version}/B$`));
    const fieldA = main.getByRole('combobox', { name: 'Point A' });
    const fieldB = main.getByRole('combobox', { name: 'Point B' });
    await fieldA.fill(stopA.name);
    const listA = main.getByRole('listbox');
    await expect(listA.getByRole('option').first()).toHaveText(
      `${stopA.name} · stop · hub ${stopA.hub_id}`,
    );
    await listA.getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, stopA);
    await fieldB.fill(stopB.name);
    await expect(main.getByRole('listbox').getByRole('option').first()).toBeVisible();
    await fieldB.press('ArrowDown');
    await fieldB.press('Enter');
    await expect(fieldA).toHaveValue(new RegExp(`^hub ${stopA.hub_id} · .+`));
    await expect(fieldB).toHaveValue(new RegExp(`^hub ${stopB.hub_id} · .+`));
    await expect(rows.nth(1)).toContainText(pricesB.pt_bike ?? 'no price');
    await rows.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/traveller/${built.version}/B\\?period=0700$`));
    await expect(
      main.getByText('Tue 11 Mar 2025 · 07:00 · Version B · prices hold until 08:00'),
    ).toBeVisible();
    for (const [label, mode] of [
      ['Car', 'car'],
      ['Public transport + shared bike', 'pt_bike'],
      ['Public transport', 'pt_only'],
    ] as const) {
      const row = main.getByTestId(`card-${mode}`);
      await expect(row).toContainText(label);
      await expect(row).toContainText(pricesB[mode] ?? 'no price');
      await expect(row.getByRole('deletion')).toHaveCount(0);
    }

    // Version C at the same slot: new prices, the previous ones struck through, the route pushed.
    await versions.selectOption(`${built.version}.C`);
    await expect(page).toHaveURL(new RegExp(`#/lab/traveller/${built.version}/C\\?period=0700$`));
    await expect(
      main.getByText('Tue 11 Mar 2025 · 07:00 · Version C · prices hold until 08:00'),
    ).toBeVisible();
    for (const mode of ['car', 'pt_bike', 'pt_only']) {
      const row = main.getByTestId(`card-${mode}`);
      await expect(row.getByRole('deletion')).toHaveText(pricesB[mode] ?? 'no price');
      await expect(main.getByTestId(`price-${mode}`)).toContainText(pricesC[mode] ?? 'no price');
    }

    // Back restores B; a reload keeps the chosen version and slot.
    await page.goBack();
    await expect(versions).toHaveValue(`${built.version}.B`);
    await page.goForward();
    await page.reload();
    await expect(versions).toHaveValue(`${built.version}.C`);
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');

    // L-3's secondary action opens L-5 with that version, at the slot L-3 showed.
    await page.goto(`/#/lab/${built.version}/result/B`);
    await page.reload();
    await page.getByRole('button', { name: 'Open in the traveller view' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/traveller/${built.version}/B\\?period=0600$`));
    await expect(versions).toHaveValue(`${built.version}.B`);
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');

    // The messages part runs from stored data: the solver and the trip planner are unavailable.
    await control.makeUnavailable('solver', 'Solver unavailable for the scenario');
    await control.makeUnavailable('trip_planner', 'Trip planner unavailable for the scenario');
    await page.goto(`/#/lab/traveller/${built.version}/B?period=0700`);
    await page.reload();
    await fieldA.fill(stopA.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, stopA);
    await fieldB.fill(stopB.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    const { origin, destination } = await quotedHubs(request, `${built.version}.B`, stopA, stopB);
    await expect(
      main.getByRole('heading', {
        name: `Options for hub ${origin.hub_id} → hub ${destination.hub_id} · leaving at 07:00`,
      }),
    ).toBeVisible();
    await expect(main.getByText(/Priced between hub/)).toHaveCount(0);
    await expect(
      main.getByText('Tue 11 Mar 2025 · 07:00 · Version B · prices hold until 08:00'),
    ).toBeVisible();
    await expect(main.getByTestId(/^card-/)).toHaveCount(3);
    await expect(main.getByTestId('card-car')).toContainText('Car');
    await expect(main.getByTestId('card-pt_bike')).toContainText('Public transport + shared bike');
    await expect(main.getByTestId('card-pt_only')).toContainText('Public transport');
    await expect(main.getByTestId('card-pt_bike')).toContainText('SET BY THE PRICING MODEL');
    const notes = main.getByText(
      /^(The bike price is|The pricing model prices a shared bike|Durations and legs are those)/,
    );
    await expect(notes).toHaveText([
      "The bike price is the pricing model's price for this option, per bike ride, added to the public transport fare. Durations and legs: trip planner, between the two hubs, at 07:00.",
      'The pricing model prices a shared bike only together with a public transport trip: a trip by shared bike alone has no option here.',
      'Durations and legs are those of the hub pair: the walk from your point to the hub is not included.',
    ]);
    await expect(main.getByRole('alert')).toHaveCount(0);

    // Selecting the PT card lists its legs and draws its route; the legend is read as text.
    const ptCard = main.getByTestId('card-pt_only');
    await ptCard.getByRole('button', { pressed: false }).click();
    await expect(ptCard.getByRole('button', { pressed: true })).toBeVisible();
    await expect(ptCard.getByRole('list', { name: 'Legs' }).getByRole('listitem')).toHaveText(
      await legLinesOf(request, `${built.version}.B`, stopA, stopB, 'pt_only'),
    );
    await expect(page.getByRole('list', { name: 'Map legend' })).toContainText(
      'Tram and train legs: straight lines between stops.',
    );

    // Two typed stop names of one hub.
    const [sameA, sameB] = await sameHubPair(request, built.version);
    await fieldA.fill(sameA.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, sameA);
    await fieldB.fill(sameB.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await expect(main.getByRole('status')).toHaveText(
      `No model price for this trip: both points are in hub ${sameA.hub_id}. The model prices trips between hubs.`,
    );
    await expect(main.getByTestId('card-car')).toHaveCount(0);

    // A click near a corner of the map pane: outside the fitted study circle.
    const instance = (await (
      await request.get(`/api/v1/instance-versions/${built.version}`)
    ).json()) as { parameters: { radius_m: number } };
    const radiusKm = String(instance.parameters.radius_m / 1000);
    await fieldB.focus();
    await page.getByRole('region', { name: 'Map' }).click({ position: { x: 6, y: 6 } });
    await expect(main.getByRole('status')).toHaveText(
      `Point B is outside the ${radiusKm} km zone of Geneva 3 km v1.`,
    );
    await expect(main.getByRole('alert')).toHaveCount(0);
  });

  test("S-6 · Leave at lists the trip's price at every slot with the cheapest marked; choosing 07:00 after 06:00 strikes 06:00's prices; 09:00 cannot be chosen; ?period= selects the row", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, LEAVE_AT_DISTANCE_M);
    // Thirteen slots, 06:00 to 18:00 on Mon 10 Mar 2025, the 09:00 slot failed.
    const day = await runDayWithFailedSlot(request, control, built.version, { name: 'Day' });
    // A migrated version, priced as one period before days.
    const migrated = await seedOnePeriodVersion(request, built.version, 'Earlier');
    const [stopA, stopB] = await pricedPair(request, built.version, day.id);
    const row = await dayRowOf(request, day.id, stopA, stopB);
    const priceOf = (slot: string) => {
      const found = row.slots.find((item) => item.slot === slot)?.price?.value;
      if (found === undefined) throw new Error(`no price at ${slot}`);
      return found.toFixed(2);
    };
    const { prices: at0600 } = await quoteOf(request, day.id, stopA, stopB, '0600');
    const goals = (await (await request.get(`/api/v1/pricing-versions/${day.id}`)).json()) as {
      goals: { pt_fare_chf: number };
    };

    // The version list offers the day version and the migrated one, each with its date.
    await page.goto(`/#/lab/traveller/${built.version}/${day.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const versions = main.getByRole('combobox', { name: 'Pricing version' });
    await expect(versions.getByRole('option')).toHaveText([
      'Geneva 3 km v1 · Version A · Day · Mon 10 Mar 2025',
      'Geneva 3 km v1 · Version B · Earlier · Mon 10 Mar 2025',
    ]);
    await expect(
      main.getByText(
        'Monday 10 March 2025 · every 1 h from 06:00 to 18:00. Price of the trip by public transport + shared bike at each time:',
      ),
    ).toBeVisible();
    const rows = main.getByRole('list', { name: 'Leave at' }).getByRole('button');
    await expect(rows).toHaveCount(13);
    // No row is selected without ?period=, and no option shows.
    await expect(
      main.getByRole('list', { name: 'Leave at' }).getByRole('button', { pressed: true }),
    ).toHaveCount(0);

    const fieldA = main.getByRole('combobox', { name: 'Point A' });
    const fieldB = main.getByRole('combobox', { name: 'Point B' });
    await fieldA.fill(stopA.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, stopA);
    await fieldB.fill(stopB.name);
    await main.getByRole('listbox').getByRole('option').first().click();

    // Every priced slot with its price; the fake model prices each slot alike: all cheapest.
    await expect(rows.first()).toContainText(`${priceOf('0600')} CHF`);
    const nine = rows.nth(3);
    await expect(nine).toHaveText('09:00not priced in this version');
    await expect(nine).toBeDisabled();
    await expect(rows.last()).toHaveText(
      `18:00departures at 18:00 only${priceOf('1800')} CHFCheapest`,
    );
    await expect(main.getByText('Cheapest', { exact: true })).toHaveCount(12);
    await expect(
      main.getByText(
        `Trip price = public transport fare ${goals.goals.pt_fare_chf.toFixed(2)} + the pricing model's bike price for the cheapest public transport + bike option, computed by the demonstrator.`,
      ),
    ).toBeVisible();
    await expect(main.getByRole('region', { name: 'Options and prices' })).toHaveCount(0);

    // 06:00, then 07:00: the cards strike 06:00's prices through with its time.
    await rows.first().click();
    await expect(page).toHaveURL(/\?period=0600$/);
    await expect(
      main.getByText('Mon 10 Mar 2025 · 06:00 · Version A · prices hold until 07:00'),
    ).toBeVisible();
    await expect(main.getByRole('deletion')).toHaveCount(0);
    await rows.nth(1).click();
    await expect(page).toHaveURL(/\?period=0700$/);
    await expect(
      main.getByText('Mon 10 Mar 2025 · 07:00 · Version A · prices hold until 08:00'),
    ).toBeVisible();
    for (const mode of ['car', 'pt_bike', 'pt_only']) {
      await expect(main.getByTestId(`card-${mode}`).getByRole('deletion')).toHaveText(
        `06:00: ${(at0600[mode] ?? 'no price').replace(' CHF', '')}`,
      );
    }
    // 09:00 cannot be chosen.
    await expect(nine).toBeDisabled();
    await expect(page).toHaveURL(/\?period=0700$/);

    // A link with ?period= selects its row; a slot not priced selects none.
    await page.goto(`/#/lab/traveller/${built.version}/${day.letter}?period=1000`);
    await expect(rows.nth(4)).toHaveAttribute('aria-pressed', 'true');
    await page.goto(`/#/lab/traveller/${built.version}/${day.letter}?period=0900`);
    await expect(rows.first()).toBeEnabled();
    await expect(
      main.getByRole('list', { name: 'Leave at' }).getByRole('button', { pressed: true }),
    ).toHaveCount(0);

    // S-3's "Open in the traveller view" opens this row at the selected slot.
    await page.goto(`/#/lab/${built.version}/day/${day.letter}?period=1100`);
    await page.reload();
    await main.getByRole('button', { name: 'Open in the traveller view' }).click();
    await expect(page).toHaveURL(
      new RegExp(`#/lab/traveller/${escaped(built.version)}/${day.letter}\\?period=1100$`),
    );
    await expect(rows.nth(5)).toHaveAttribute('aria-pressed', 'true');

    // A migrated version: row 3 opens with the earlier one-period line; no "only" text in row 3
    // nor in the options' scope.
    await page.goto(`/#/lab/traveller/${built.version}/${migrated.letter}?period=0830`);
    await page.reload();
    await expect(
      main.getByText(
        'Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package. Price of the trip by public transport + shared bike at each time:',
      ),
    ).toBeVisible();
    await fieldA.fill(stopA.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, stopA);
    await fieldB.fill(stopB.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await expect(
      main.getByText('Mon 10 Mar 2025 · 08:30 · Version B', { exact: true }),
    ).toBeVisible();
    await expect(main.getByRole('heading', { name: /· arriving by 08:30$/ })).toBeVisible();
    await expect(main.getByText(/departures at .* only/)).toHaveCount(0);
  });

  test("S-6 · at a slot with no bike option the row reads 'no bike option at this time', is never cheapest, and the bike card says so", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, NO_BIKE_DISTANCE_M);
    const day = await finishDay(request, built.version, 'Day');
    const [stopA, stopB] = await noBikePair(request, built.version, day.id);

    await page.goto(`/#/lab/traveller/${built.version}/${day.letter}?period=0700`);
    await page.reload();
    const main = page.getByRole('main');
    const fieldA = main.getByRole('combobox', { name: 'Point A' });
    const fieldB = main.getByRole('combobox', { name: 'Point B' });
    await fieldA.fill(stopA.name);
    await main.getByRole('listbox').getByRole('option').first().click();
    await pointAShowsItsHub(fieldA, stopA);
    await fieldB.fill(stopB.name);
    await main.getByRole('listbox').getByRole('option').first().click();

    const rows = main.getByRole('list', { name: 'Leave at' }).getByRole('button');
    await expect(rows).toHaveText([
      '06:00no bike option at this time—',
      '07:00no bike option at this time—',
      '08:00departures at 08:00 onlyno bike option at this time—',
    ]);
    await expect(rows.nth(1)).toBeEnabled();
    await expect(main.getByText('Cheapest', { exact: true })).toHaveCount(0);
    await expect(
      main.getByText(
        `No bike option at this time: the pricing model offers none on this hub pair at 07:00 in Version ${day.letter}.`,
      ),
    ).toBeVisible();
    await expect(main.getByTestId('card-pt_only')).toContainText('Public transport');
    await expect(main.getByText(/No bike option offered/)).toHaveCount(0);
  });
});
