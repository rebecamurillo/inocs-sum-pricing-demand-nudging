import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE, playFixtureFiles, usePlayFixture } from '../../support/play-fixtures';

// Regressions of the second pass on the built Play (fix list items 11 to 16 and what the first
// pass left, 2026-12-28), on the committed sample bundle. The day is moved with the → key on an
// installed clock, never by waiting; counts and names are read from the bundle's files.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

/** A decision set whose day carries travellers on the traveller stop's pair. */
const CARRIED = { d1: '0', d2: '0', d3: 'no', d4: '1' };
/** A board whose lowest price is at the cost of a ride or above: D1 is greyed. */
const GREYED = { d1: '8', d2: '1', d3: 'yes', d4: '3' };

interface Figure {
  readonly value: number | null;
}
interface Manifest {
  readonly steps: readonly string[];
  readonly step_minutes: number;
  readonly reference_day_id: string;
  readonly extra_days: readonly { readonly id: string; readonly kind: string }[];
  readonly board: {
    readonly decisions: readonly {
      readonly id: string;
      readonly options: readonly { readonly id: string; readonly value: number }[];
    }[];
    readonly cells: readonly {
      readonly day_id: string;
      readonly options: Readonly<Record<string, string>>;
    }[];
  };
}
interface Day {
  readonly flat_day_id: string | null;
  readonly totals: {
    readonly riders_of_100: Figure;
    readonly till_chf: Figure;
    readonly share_of_100: Readonly<Record<'pt_bike' | 'pt_only' | 'car', Figure>>;
  };
}
interface City {
  readonly hubs: readonly { readonly id: string; readonly name: string }[];
  readonly stations: readonly { readonly id: string }[];
}

async function file<T>(request: APIRequestContext, name: string): Promise<T> {
  const response = await request.get(`/play/${SAMPLE_BUNDLE}/${name}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

function clock(manifest: Manifest, minutes: number): string {
  const first = manifest.steps[0] ?? '0000';
  const total = Number(first.slice(0, 2)) * 60 + Number(first.slice(2)) + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function dayEnd(manifest: Manifest): string {
  return clock(manifest, manifest.steps.length * manifest.step_minutes);
}

interface Seed {
  readonly decisions: Readonly<Record<string, string>>;
  readonly predictions?: Readonly<Record<string, number | string>>;
  readonly pick0800?: string | null;
  readonly furthest: number;
  readonly lang?: 'en' | 'fr';
}

async function seed(page: Page, values: Seed): Promise<void> {
  const progress = {
    decisions: values.decisions,
    predictions: values.predictions ?? { p1: 30 },
    pick0800: values.pick0800 ?? null,
    furthest: values.furthest,
  };
  await page.addInitScript(
    ([key, value, prefsKey, prefs]) => {
      if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
      localStorage.setItem(key, value);
      localStorage.setItem(prefsKey, prefs);
      sessionStorage.setItem('play-e2e-seeded', '1');
    },
    [
      PROGRESS_KEY,
      JSON.stringify(progress),
      PREFS_KEY,
      JSON.stringify({ lang: values.lang ?? 'en', largeText: false }),
    ] as const,
  );
}

async function openStep(page: Page, step: number): Promise<void> {
  await page.goto(`/#/play/${String(step)}`);
  await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', String(step));
}

/** S-5 on a frozen clock, the day started: it stands at its first step until → moves it. */
async function startDay(page: Page, decisions = CARRIED, lang: 'en' | 'fr' = 'en'): Promise<void> {
  await page.clock.install();
  await seed(page, { decisions, furthest: 3, lang });
  await openStep(page, 3);
  await page.getByRole('button', { name: /▶/ }).click();
  await expect(page.getByTestId('play-clock')).toBeVisible();
  await expect(page.getByTestId('play-counter-ptBike')).toBeVisible();
}

/** Steps the day forward until the stop of `kind` opens; the stops before it are continued. */
async function toStop(page: Page, kind: string): Promise<Locator> {
  const panel = page.getByTestId('play-stop');
  for (let guard = 0; guard < 60; guard += 1) {
    if ((await panel.count()) > 0) {
      if ((await panel.getAttribute('data-kind')) === kind) return panel;
      await leaveStop(page);
    } else {
      await page.keyboard.press('ArrowRight');
    }
  }
  throw new Error(`the ${kind} stop did not open`);
}

/** Leaves the open stop: at the traveller stop a way to go is taken first. */
async function leaveStop(page: Page): Promise<void> {
  const panel = page.getByTestId('play-stop');
  const take = panel.getByTestId('play-take');
  if ((await take.count()) > 0) {
    await panel.getByRole('radio').first().click();
    await take.click();
  }
  await panel.getByRole('button', { name: /▶/ }).click();
  await expect(panel).toHaveCount(0);
}

async function toEnd(page: Page): Promise<Locator> {
  const end = page.getByTestId('play-end-of-day');
  for (let guard = 0; guard < 80 && (await end.count()) === 0; guard += 1) {
    if ((await page.getByTestId('play-stop').count()) > 0) await leaveStop(page);
    else await page.keyboard.press('ArrowRight');
  }
  await expect(end).toBeVisible();
  return end;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the element has no box');
  return box;
}

function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function bodyText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

test.describe('Play, second pass', () => {
  // Item 11 (design-qa D4).
  test('390 px: legend closed, map in view at the start, drawer off the end sentences', async ({
    page,
  }) => {
    await page.setViewportSize(AT_390);
    await page.clock.install();
    await seed(page, { decisions: CARRIED, furthest: 3 });
    await openStep(page, 3);
    await expect(page.getByTestId('play-legend')).toHaveJSProperty('open', false);

    const start = page.getByRole('button', { name: '▶ Start the day' });
    await start.scrollIntoViewIfNeeded();
    await start.click();
    await expect(page.getByTestId('play-counter-ptBike')).toBeVisible();
    await expect(page.getByTestId('play-day-map')).toBeInViewport({ ratio: 0.95 });

    const end = await toEnd(page);
    const sentences = end.getByTestId('play-end-sentences');
    await sentences.scrollIntoViewIfNeeded();
    await expect(sentences).toBeInViewport({ ratio: 1 });
    expect(overlap(await boxOf(sentences), await boxOf(page.getByTestId('play-drawer')))).toBe(
      false,
    );
    // No sideways scroll on the phone.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });

  // Item 12 (design-qa D5).
  for (const size of [AT_1440, AT_1024]) {
    test(`day map at ${String(size.width)} px: handles on hover or focus, hub names, legend over no hub`, async ({
      page,
      request,
    }) => {
      const city = await file<City>(request, 'city.json');
      await page.setViewportSize(size);
      await startDay(page);

      const names = page.getByTestId('play-hub-name');
      await expect(names).toHaveCount(city.hubs.length);
      for (const hub of city.hubs) {
        await expect(names.filter({ hasText: hub.name })).toBeVisible();
      }

      const handle = page.getByTestId(/^play-line-/).first();
      await expect(handle).toHaveCSS('opacity', '0');
      await handle.hover();
      await expect(handle).toHaveCSS('opacity', '1');
      await page.mouse.move(0, 0);
      await expect(handle).toHaveCSS('opacity', '0');
      await handle.focus();
      await expect(handle).toHaveCSS('opacity', '1');

      const legend = await boxOf(page.getByTestId('play-legend'));
      for (const mark of await page.getByTestId(/^play-(hub-name$|station-)/).all()) {
        expect(overlap(legend, await boxOf(mark))).toBe(false);
      }
    });
  }

  // Item 13 (design-qa D6): the counters add whole steps, so their label ends on a step's end.
  test('the counter label uses the end of the step counted', async ({ page, request }) => {
    const manifest = await file<Manifest>(request, 'manifest.json');
    await page.setViewportSize(AT_1440);
    await startDay(page);
    await page.clock.fastForward(900);
    const label = page.getByTestId('play-so-far-span');
    await expect(page.getByTestId('play-clock')).not.toHaveText(clock(manifest, 0));
    await expect(label).toHaveText(
      `${clock(manifest, 0)} → ${clock(manifest, manifest.step_minutes)}`,
    );
    await page.keyboard.press('ArrowRight');
    await expect(label).toHaveText(
      `${clock(manifest, 0)} → ${clock(manifest, 2 * manifest.step_minutes)}`,
    );
  });

  // Item 14 (design-qa D10).
  test('keyboard focus after Start the day, Take this trip and Continue the day', async ({
    page,
  }) => {
    await page.setViewportSize(AT_1440);
    await page.clock.install();
    await seed(page, { decisions: CARRIED, furthest: 3 });
    await openStep(page, 3);
    await page.getByRole('button', { name: '▶ Start the day' }).focus();
    await page.keyboard.press('Enter');
    // The day plays: the player's pause button has the focus, so Space or Enter pauses it.
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeFocused();

    const panel = await toStop(page, 'traveller');
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();
    await panel.getByTestId('play-menu-option').first().click();
    await panel.getByTestId('play-take').focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByTestId('play-consequence')).toBeFocused();

    await panel.getByRole('button', { name: 'Continue the day ▶' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeFocused();
  });

  test('keyboard focus after declining the bike at the traveller stop', async ({ page }) => {
    await page.setViewportSize(AT_1440);
    await startDay(page);
    const panel = await toStop(page, 'traveller');
    await panel.getByTestId('play-menu-other').filter({ hasText: 'The car' }).click();
    await panel.getByRole('button', { name: 'Take the car' }).focus();
    await page.keyboard.press('Enter');
    const consequence = panel.getByTestId('play-consequence');
    await expect(consequence).toHaveAttribute('data-declined', 'car');
    await expect(consequence).toBeFocused();
  });

  // Item 15 (design-qa D9, D-C, D-D, D-F; play-qa G10, G11).
  test('wording: no internal id, no raw station id, plain pills, one day period', async ({
    page,
    request,
  }) => {
    const manifest = await file<Manifest>(request, 'manifest.json');
    const city = await file<City>(request, 'city.json');
    const period = `${clock(manifest, 0)}–${dayEnd(manifest)}`;
    await page.setViewportSize(AT_1440);
    await seed(page, {
      decisions: CARRIED,
      predictions: { p1: 30, p2: 'd2', p3: 'nobody' },
      furthest: 5,
    });

    // S-2: each step's time is written with its unit.
    await page.goto('/#/play');
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', '0');
    const steps = page.getByRole('listitem').filter({ hasText: 'The city today' }).last();
    await expect(steps).toContainText('The city today · 1 min');
    expect(await bodyText(page)).not.toMatch(/\b\d:\d\d\b/);

    // S-3 and S-4: the rounding is said in plain words, the tag names no internal id, and one
    // trip is "1 bike trip".
    for (const step of [1, 2]) {
      await page.evaluate(
        (value) => {
          window.location.hash = value;
        },
        `#/play/${String(step)}`,
      );
      await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', String(step));
      await expect(page.getByTestId('play-map')).toBeVisible();
      const text = await bodyText(page);
      expect(text).not.toContain('largest-remainder');
      expect(text).not.toMatch(/\(A-\d+\)/);
      expect(text).not.toMatch(/\b1 bike trips\b/);
      expect(text).toContain('shares rounded to add up to 100');
    }

    // S-6 and S-7 name the day as S-5's clock runs it, to the end of its last step.
    for (const step of [4, 5]) {
      await page.evaluate(
        (value) => {
          window.location.hash = value;
        },
        `#/play/${String(step)}`,
      );
      await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', String(step));
      await expect(
        page.getByTestId(step === 4 ? 'play-p2-answer' : 'play-p3-answer'),
      ).toBeVisible();
      const text = await bodyText(page);
      expect(text).toContain(period);
      expect(text).not.toContain(
        `${clock(manifest, 0)}–${clock(manifest, (manifest.steps.length - 1) * manifest.step_minutes)}`,
      );
      expect(text).not.toContain('largest-remainder');
      expect(text).not.toMatch(/GAME-DESIGN|\(scenario 2\)/);
    }

    // S-7's poll offers the worths of a rider the board offered, and its sentence agrees with
    // "not the price of a trip that is won" above it (G10).
    const worth = manifest.board.decisions.find((decision) => decision.id === 'd1');
    const poll = page.getByTestId('play-poll');
    await expect(poll.getByRole('button')).toHaveCount(worth?.options.length ?? 0);
    await poll.getByRole('button').first().click();
    await expect(poll).toContainText('not the price of a trip that is won');
    await expect(poll).not.toContainText('the price of each trip follows from it');

    // S-5: a station is named by its hub, never by its id.
    await page.evaluate(() => {
      window.location.hash = '#/play/3';
    });
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', '3');
    await page.getByRole('button', { name: '▶ Start the day' }).click();
    const station = city.stations[0];
    if (station === undefined) throw new Error('the city has no station');
    const gauge = page.getByTestId(`play-station-${station.id}`);
    await expect(gauge).toHaveAccessibleName(/^Station( \d+)? near /);
    await gauge.click();
    const popover = page.getByTestId('play-popover');
    await expect(popover.getByRole('heading', { level: 3 })).toContainText(/^Station( \d+)? near /);
    await expect(popover).not.toContainText(station.id);
  });

  test('French: one word for one thing on S-2 to S-5', async ({ page }) => {
    await page.setViewportSize(AT_1440);
    await seed(page, { decisions: CARRIED, furthest: 3, lang: 'fr' });
    const mixed = /\bPlay\b|tarif unique|usager|\bbornes\b|quartiers|carburant|\bcourse\b/;
    for (const hash of ['#/play', '#/play/1', '#/play/2', '#/play/3']) {
      await page.goto(`/${hash}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (hash === '#/play/1' || hash === '#/play/2') {
        await expect(page.getByTestId('play-map')).toBeVisible();
      }
      expect(await bodyText(page)).not.toMatch(mixed);
    }
    // S-5 counts the day in "pas", as the hour sentence does; "étape" is one of the five steps.
    await expect(page.getByText(/en \d+ pas de \d+ minutes/)).toBeVisible();
  });

  // Item 16 (play-qa G12): the parking card's riders move while nobody drives.
  test('the parking card says nobody drives when neither day has a car', async ({
    page,
    request,
  }) => {
    const manifest = await file<Manifest>(request, 'manifest.json');
    const days = (await file<{ days: Readonly<Record<string, Day>> }>(request, 'days.json')).days;
    const card = manifest.extra_days.find((extra) => extra.kind === 'city_card');
    if (card === undefined) throw new Error('the sample has no city card');
    const cars = [days[manifest.reference_day_id], days[card.id]].map(
      (day) => day?.totals.share_of_100.car.value ?? null,
    );
    await page.setViewportSize(AT_1440);
    await seed(page, { decisions: CARRIED, predictions: { p1: 30, p2: 'd2' }, furthest: 4 });
    await openStep(page, 4);
    await page.getByTestId('play-city-card').getByRole('button').first().click();
    const charts = page.getByTestId('play-city-charts');
    await expect(charts).toBeVisible();
    if (cars.every((value) => value === 0)) {
      await expect(charts).toContainText('Nobody drives on either day');
      await expect(charts).not.toContainText('The car costs more, so more trips are worth taking');
    } else {
      await expect(charts).toContainText('The car costs more, so more trips are worth taking');
    }
  });

  // Left by the first pass: a greyed D1 is "no effect" in the held line too.
  test('S-6 on a greyed D1: the held line says no effect', async ({ page }) => {
    await page.setViewportSize(AT_1440);
    await seed(page, { decisions: GREYED, predictions: { p1: 30, p2: 'd2' }, furthest: 4 });
    await openStep(page, 4);
    const held = page.getByTestId('play-held');
    await expect(held).toContainText('worth of a rider: no effect');
    await expect(held).not.toContainText('worth of a rider CHF');
  });

  // Left by the first pass: T-S6 is chosen from the days on screen.
  test('S-6 take-away follows the stored days', async ({ page, request }) => {
    const manifest = await file<Manifest>(request, 'manifest.json');
    const days = (await file<{ days: Readonly<Record<string, Day>> }>(request, 'days.json')).days;
    const cellOf = (options: Readonly<Record<string, string>>) =>
      manifest.board.cells.find((cell) =>
        Object.entries(options).every(([id, option]) => cell.options[id] === option),
      )?.day_id;
    const yours = cellOf(CARRIED);
    if (yours === undefined) throw new Error('no cell for the decisions');
    const ids = new Set<string>([yours, days[yours]?.flat_day_id ?? 'flat']);
    for (const decision of manifest.board.decisions) {
      for (const option of decision.options) {
        const id = cellOf({ ...CARRIED, [decision.id]: option.id });
        if (id !== undefined) ids.add(id);
      }
    }
    const shown = [...ids].flatMap((id) => {
      const day = days[id];
      return day === undefined ? [] : [{ id, day }];
    });
    const mostRiders = Math.max(...shown.map((item) => item.day.totals.riders_of_100.value ?? 0));
    const mostProfit = Math.max(
      ...shown.map((item) => Math.round(item.day.totals.till_chf.value ?? 0)),
    );
    const both = shown.some(
      (item) =>
        item.day.totals.riders_of_100.value === mostRiders &&
        Math.round(item.day.totals.till_chf.value ?? 0) === mostProfit,
    );

    await page.setViewportSize(AT_1440);
    await seed(page, { decisions: CARRIED, predictions: { p1: 30, p2: 'd2' }, furthest: 4 });
    await openStep(page, 4);
    const take = page.getByTestId('play-take-s6-trade');
    await expect(take).toHaveAttribute('data-variant', both ? 'both' : 'against');
    if (both) {
      await expect(take).toContainText('the most riders and the most profit are on the same day');
      await expect(take).not.toContainText('No decision wins everything');
    } else {
      await expect(take).toContainText('No decision wins everything');
    }
  });

  // Left by the first pass: a scenario-2 partner the loader refuses is offered nowhere.
  test('a refused integrated-ticket bundle is not offered on S-6 or S-7', async ({ page }) => {
    const files = playFixtureFiles('scenario-2');
    const index = JSON.parse(files.get('index.json') ?? '{}') as { default: string };
    const partner = JSON.parse(files.get('manifest.json') ?? '{}') as {
      bundle_id: string;
      city: Record<string, unknown>;
    };
    const bare = { ...partner, city: { ...partner.city, pt_fare_intermodal_chf: null } };
    await usePlayFixture(page, 'scenario-2');
    await page.route('**/play/index.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ ...index, default: SAMPLE_BUNDLE }),
      }),
    );
    await page.route(`**/play/${partner.bundle_id}/manifest.json`, (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(bare) }),
    );
    await page.setViewportSize(AT_1440);
    await seed(page, {
      decisions: CARRIED,
      predictions: { p1: 30, p2: 'd2', p3: 'nobody' },
      furthest: 5,
    });
    await openStep(page, 4);
    await expect(page.getByTestId('play-p2-answer')).toBeVisible();
    await expect(page.getByTestId('play-city-card').first()).toBeVisible();
    await expect(
      page.getByTestId('play-city-card').filter({ hasText: 'An integrated ticket' }),
    ).toHaveCount(0);
    await page.evaluate(() => {
      window.location.hash = '#/play/5';
    });
    await expect(page.getByTestId('play-debrief-ticket')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play again', exact: true })).toBeVisible();
    await expect(page.getByTestId('play-debrief-integrated')).toHaveCount(0);
  });

  // Left by the first pass (play-qa G3) and the end-of-day line.
  test('the 08:00 reflection and the end of the day say what each figure counts', async ({
    page,
  }) => {
    await page.setViewportSize(AT_1440);
    await startDay(page);
    const panel = await toStop(page, 'traveller');
    await panel.getByTestId('play-menu-option').first().click();
    await panel.getByTestId('play-take').click();
    const r1 = panel.getByTestId('play-r1');
    await expect(r1).toBeVisible();
    await expect(r1).not.toContainText('won the trip');
    await expect(r1).not.toContainText('follows what its trip saves');
    await expect(r1).toContainText(
      /\d+ of the \d+ simulated travellers of this pair took a bike trip/,
    );

    const end = await toEnd(page);
    const yours = await page.getByTestId('play-counter-ptBike').innerText();
    const flat = await page.getByTestId('play-counter-ptBike-flat').innerText();
    const sentences = end.getByTestId('play-end-sentences');
    await expect(sentences).toContainText(/Of 100 travellers today, \d+ rode a bike/);
    await expect(sentences).toContainText(
      new RegExp(`In travellers: ${yours} of [\\d,]+, against ${flat} at CHF`),
    );
  });
});
