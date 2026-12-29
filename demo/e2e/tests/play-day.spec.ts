import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { playFixtureFiles, SAMPLE_BUNDLE, usePlayFixture } from '../support/play-fixtures';

// S-5 "The day" (story p3-3) on the committed sample bundle the e2e stack serves under /play, and
// on the `flat-null-step` test bundle routed over it. Later moments of the day are reached with
// Playwright's clock, installed before the page loads and moved forward, never by waiting in
// real time (AC11). Every expected figure is read from the bundle's files, summed over the
// visitor's `totals.steps_present` (AC14), never from `totals.travellers` or `totals.till_chf`.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

/** The decisions of the seeded progress: an answered board with a stored cell, and P-1. */
const DECISIONS = { d2: '0p5', d1: '8', d3: 'yes', d4: '3' };
const P1 = 30;

/** Real milliseconds per frame the clock moves; a frame advances the day by at most 1 s. */
const FRAME_MS = 1000;
/** Real milliseconds per 60 minutes of day at 1× (UX-SPEC § S-5). */
const MS_PER_60_MINUTES = 3000;

const MODES = ['pt_bike', 'pt_only', 'car'] as const;
type Mode = (typeof MODES)[number];
const COUNTER_OF: Readonly<Record<Mode, string>> = {
  pt_bike: 'ptBike',
  pt_only: 'ptOnly',
  car: 'car',
};

interface Figure {
  readonly value: number | null;
}
type ByMode = Readonly<Record<Mode, Figure>>;
interface Manifest {
  readonly steps: readonly string[];
  readonly step_minutes: number;
  readonly flat_price_chf: Figure;
  readonly stops: readonly { readonly kind: string; readonly time: string }[];
  readonly board: {
    readonly cells: readonly {
      readonly day_id: string;
      readonly options: Readonly<Record<string, string>>;
    }[];
  };
}
interface DayStep {
  readonly time: string;
  readonly demand_level: number;
  readonly travellers: ByMode;
  readonly till_chf: Figure;
  readonly riders_of_100: Figure;
  readonly stations_empty_end: Figure;
  readonly stations_full_end: Figure;
}
interface Day {
  readonly flat_day_id: string | null;
  readonly steps: readonly (DayStep | null)[];
  readonly totals: {
    readonly steps_present: readonly string[];
    readonly net_change_vs_flat: ByMode;
  };
}
interface Days {
  readonly days: Readonly<Record<string, Day>>;
}
interface DayFile {
  readonly steps: readonly ({
    readonly time: string;
    readonly stations_end: readonly { readonly id: string; readonly bikes: Figure }[];
    readonly pairs: readonly {
      readonly origin_hub: string;
      readonly destination_hub: string;
      readonly travellers: ByMode;
      readonly offers: readonly { readonly status: string; readonly bike_price_chf: Figure }[];
    }[];
  } | null)[];
}
interface City {
  readonly hubs: readonly { readonly id: string; readonly name: string }[];
  readonly lines: readonly { readonly origin_hub: string; readonly destination_hub: string }[];
  readonly stations: readonly { readonly id: string; readonly capacity: Figure }[];
}

interface Bundle {
  readonly manifest: Manifest;
  readonly days: Days;
  readonly city: City;
  readonly dayId: string;
  readonly yours: Day;
  readonly flat: Day;
  readonly yoursFile: DayFile;
  readonly flatFile: DayFile;
}

async function file<T>(request: APIRequestContext, name: string): Promise<T> {
  const response = await request.get(`/play/${SAMPLE_BUNDLE}/${name}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

/** The sample bundle's files S-5 reads, with a fixture's files in place of the sample's. */
async function bundle(request: APIRequestContext, overrides = new Map<string, string>()) {
  const read = async <T>(name: string): Promise<T> => {
    const text = overrides.get(name);
    return text === undefined ? file<T>(request, name) : (JSON.parse(text) as T);
  };
  const manifest = await read<Manifest>('manifest.json');
  const days = await read<Days>('days.json');
  const city = await read<City>('city.json');
  const cell = manifest.board.cells.find(
    (item) =>
      Object.keys(item.options).length === Object.keys(DECISIONS).length &&
      Object.entries(DECISIONS).every(([id, option]) => item.options[id] === option),
  );
  if (cell === undefined) throw new Error('the sample board has no cell for the decisions');
  const yours = days.days[cell.day_id];
  const flatId = yours?.flat_day_id ?? '';
  const flat = days.days[flatId];
  if (yours === undefined || flat === undefined) throw new Error('the cell has no stored day');
  return {
    manifest,
    days,
    city,
    dayId: cell.day_id,
    yours,
    flat,
    yoursFile: await read<DayFile>(`day-${cell.day_id}.json`),
    flatFile: await read<DayFile>(`day-${flatId}.json`),
  } satisfies Bundle;
}

function value(figure: Figure | undefined): number {
  return figure?.value ?? 0;
}

/** `10,110` (EN) or `10 110` (FR), as Play writes a count. */
function count(amount: number, thousands = ','): string {
  return String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
}

function clock(manifest: Manifest, minutes: number): string {
  const first = manifest.steps[0] ?? '0000';
  const total = Number(first.slice(0, 2)) * 60 + Number(first.slice(2)) + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Each counter's end value: its day's steps[] summed over the visitor's steps_present. */
function expectedSums({ yours, flat }: Bundle) {
  const present = new Set(yours.totals.steps_present);
  const sum = (day: Day, read: (step: DayStep) => number) =>
    day.steps.reduce(
      (total, step) => (step !== null && present.has(step.time) ? total + read(step) : total),
      0,
    );
  const of = (day: Day) => ({
    ...Object.fromEntries(MODES.map((mode) => [mode, sum(day, (s) => value(s.travellers[mode]))])),
    till: sum(day, (s) => value(s.till_chf)),
  });
  return {
    yours: of(yours) as Record<Mode | 'till', number>,
    flat: of(flat) as Record<Mode | 'till', number>,
  };
}

function markCount(travellers: number | null): number {
  if (travellers === null || travellers <= 0) return 0;
  return Math.max(1, Math.floor(travellers / 10 + 0.5));
}

function progress(): string {
  return JSON.stringify({
    decisions: DECISIONS,
    predictions: { p1: P1 },
    pick0800: null,
    furthest: 3,
  });
}

/** Seeds the device's storage once, before the first page script runs (not on reloads). */
async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

/** S-5 with the progress seeded at step 3 and Playwright's clock installed before the load. */
async function openS5(page: Page, prefs?: { lang: 'en' | 'fr'; largeText: boolean }) {
  await page.clock.install();
  await seed(page, {
    [PROGRESS_KEY]: progress(),
    ...(prefs === undefined ? {} : { [PREFS_KEY]: JSON.stringify(prefs) }),
  });
  await page.goto('/#/play/3');
}

async function startDay(page: Page, name = '▶ Start the day', pause = 'Pause'): Promise<void> {
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('button', { name: pause, exact: true })).toBeEnabled();
}

/** Moves the clock frame by frame: each frame plays at most 1 s of real time. */
async function play(page: Page, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= FRAME_MS) {
    await page.clock.fastForward(Math.min(FRAME_MS, left));
  }
}

/** Waits until no stop of `kind` is open (the next stop at the same step may open at once). */
async function expectStopClosed(page: Page, kind: string): Promise<void> {
  const stop = page.getByTestId('play-stop');
  await expect
    .poll(async () => (await stop.count()) === 0 || (await stop.getAttribute('data-kind')) !== kind)
    .toBe(true);
}

/**
 * Closes the stop open now (story p3-4): a trip on the traveller's menu is taken first, then
 * "Continue the day ▶"; it returns once that stop's panel is gone.
 */
async function continuePast(page: Page): Promise<void> {
  const stop = page.getByTestId('play-stop');
  await expect(stop).toBeVisible();
  const kind = (await stop.getAttribute('data-kind')) ?? '';
  const take = stop.getByRole('button', { name: 'Take this trip' });
  if ((await take.count()) > 0) {
    await stop.getByTestId('play-menu-option').first().click();
    await take.click();
  }
  await stop.getByRole('button', { name: 'Continue the day ▶' }).click();
  await expectStopClosed(page, kind);
}

/** Plays the day to its end, continuing past each stop of `manifest.stops` as it opens. */
async function playToEnd(page: Page, manifest: Manifest): Promise<void> {
  const msPerMinute = MS_PER_60_MINUTES / 60;
  const dayMs = manifest.steps.length * manifest.step_minutes * msPerMinute;
  const starts = manifest.stops
    .map((stop) => manifest.steps.indexOf(stop.time))
    .filter((index) => index !== -1)
    .map((index) => index * manifest.step_minutes)
    .sort((a, b) => a - b);
  let played = 0;
  for (const start of starts) {
    // The day holds at the stop: the frames past it are not played.
    await play(page, (start - played) * msPerMinute + FRAME_MS);
    played = start;
    await continuePast(page);
  }
  await play(page, dayMs - played * msPerMinute + 2 * FRAME_MS);
  await expect(page.getByTestId('play-clock')).toHaveText(
    clock(manifest, manifest.steps.length * manifest.step_minutes),
  );
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

async function expectCounters(page: Page, sums: ReturnType<typeof expectedSums>): Promise<void> {
  for (const mode of MODES) {
    await expect(page.getByTestId(`play-counter-${COUNTER_OF[mode]}`)).toHaveText(
      count(sums.yours[mode]),
    );
    await expect(page.getByTestId(`play-counter-${COUNTER_OF[mode]}-flat`)).toHaveText(
      count(sums.flat[mode]),
    );
  }
  await expect(page.getByTestId('play-counter-till')).toHaveText(`CHF ${count(sums.yours.till)}`);
  await expect(page.getByTestId('play-counter-till-flat')).toHaveText(
    `CHF ${count(sums.flat.till)}`,
  );
}

async function gauges(page: Page, city: City): Promise<Record<string, string | null>> {
  const entries = await Promise.all(
    city.stations.map(
      async (station) =>
        [
          station.id,
          await page.getByTestId(`play-station-${station.id}`).getAttribute('data-bikes'),
        ] as const,
    ),
  );
  return Object.fromEntries(entries);
}

function stockOf(dayFile: DayFile, index: number): Record<string, string> {
  return Object.fromEntries(
    (dayFile.steps[index]?.stations_end ?? []).map((item) => [item.id, String(item.bikes.value)]),
  );
}

test.describe('S-5 The day', () => {
  test('S-5 · before the start', async ({ page, request }) => {
    const { manifest } = await bundle(request);
    await openS5(page);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The day');
    await expect(page.getByRole('heading', { name: 'What you will see' })).toBeVisible();
    await expect(
      page.getByText('Each station is a small gauge of bikes;', { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(/^The day stops at 08:00 \(one traveller\)/)).toBeVisible();
    await expect(page.getByRole('button', { name: '▶ Start the day' })).toBeVisible();
    await expect(page.getByTestId('play-stop-mark')).toHaveCount(manifest.stops.length);
    await expect(page.getByTestId('play-day-map')).toHaveAttribute('data-step', '');
    await expect(page.getByTestId('play-clock')).toHaveText(clock(manifest, 0));
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();

    // The ticket is one button that opens the strip (F-174).
    const button = page.getByRole('button', { name: 'Your ticket ▾' });
    const ticket = page.getByTestId('ticket');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(ticket).toBeHidden();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(ticket).toBeVisible();
    await expect(ticket).toContainText(`D2 CHF 0.50D1 CHF 8D3 YesD4 ThreeP-1 ${String(P1)}`);
    await expect(page.getByRole('button', { name: 'Charts through the day' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('S-5 · plays, pauses, steps', async ({ page, request }) => {
    const { manifest } = await bundle(request);
    const perFrame = (FRAME_MS / MS_PER_60_MINUTES) * 60;
    await openS5(page);
    await startDay(page);
    const shown = page.getByTestId('play-clock');
    await expect(
      page.getByText(
        "Each hour is priced on its own; the stations start each hour as the last one left them (demonstrator's simulation).",
      ),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const playButton = page.getByRole('button', { name: 'Play', exact: true });
    await expect(playButton).toBeVisible();

    // From here the page's time moves only by the frames below, so the minutes shown are exact
    // (a running clock adds the real time between two steps). With the page's time stopped,
    // keys drive the player: a click waits for an animation frame that never comes.
    await page.clock.pauseAt(Date.now() + FRAME_MS);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(shown).toHaveText(clock(manifest, 0));

    // Space plays and pauses; → and ← step; the timeline seeks no further than played.
    await page.keyboard.press('Space');
    await play(page, FRAME_MS);
    await expect(shown).toHaveText(clock(manifest, perFrame));
    await page.keyboard.press('Space');
    await expect(playButton).toBeVisible();
    await play(page, 3 * FRAME_MS);
    await expect(shown).toHaveText(clock(manifest, perFrame));
    await page.keyboard.press('Space');
    await play(page, FRAME_MS);
    await expect(shown).toHaveText(clock(manifest, 2 * perFrame));
    await page.keyboard.press('Space');
    await expect(playButton).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(shown).toHaveText(clock(manifest, manifest.step_minutes));
    await expect(page.getByTestId('play-day-map')).toHaveAttribute(
      'data-step',
      manifest.steps[1] ?? '',
    );
    await page.keyboard.press('ArrowLeft');
    await expect(shown).toHaveText(clock(manifest, 0));
    const timeline = page.getByRole('slider', { name: 'Time of day' });
    const box = await timeline.boundingBox();
    if (box === null) throw new Error('the timeline is not drawn');
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    await expect(timeline).toHaveAttribute(
      'aria-valuetext',
      clock(manifest, manifest.step_minutes),
    );

    // 2× plays twice as many minutes per frame.
    await page.getByRole('button', { name: '2×' }).press('Enter');
    await expect(page.getByRole('button', { name: '2×' })).toHaveAttribute('aria-pressed', 'true');
    await playButton.press('Enter');
    await play(page, FRAME_MS);
    await expect(shown).toHaveText(clock(manifest, manifest.step_minutes + 2 * perFrame));
  });

  test('S-5 · the city moves', async ({ page, request }) => {
    const data = await bundle(request);
    await openS5(page);
    await startDay(page);
    await expect(
      page.getByTestId('play-station-' + (data.city.stations[0]?.id ?? '')),
    ).toBeVisible();

    const first = data.yoursFile.steps[0];
    const expected = (first?.pairs ?? []).reduce(
      (total, pair) =>
        total + MODES.reduce((sum, mode) => sum + markCount(pair.travellers[mode].value), 0),
      0,
    );
    expect(expected).toBeGreaterThan(0);
    await play(page, FRAME_MS);
    await expect(page.getByTestId('play-mark')).toHaveCount(expected);
    expect(await gauges(page, data.city)).toEqual(stockOf(data.yoursFile, 0));

    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Next step' }).click();
    const second = await gauges(page, data.city);
    expect(second).toEqual(stockOf(data.yoursFile, 1));
    expect(second).not.toEqual(stockOf(data.yoursFile, 0));

    await expect(
      page.getByText(
        "Each mark is 10 travellers. Their movement inside a step is drawn from that step's totals, not tracked travellers or measured minutes.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Sample data · SIMULATION · demonstrator's simulation"),
    ).toBeVisible();
  });

  test("S-5 · counters equal the bundle's sums at the end", async ({ page, request }) => {
    const data = await bundle(request);
    await openS5(page);
    await startDay(page);
    await playToEnd(page, data.manifest);

    const sums = expectedSums(data);
    await expectCounters(page, sums);
    for (const mode of MODES) {
      expect(sums.yours[mode] - sums.flat[mode]).toBe(
        value(data.yours.totals.net_change_vs_flat[mode]),
      );
    }
  });

  test("S-5 · counters equal the bundle's sums at the end · a step null in the flat day only", async ({
    page,
    request,
  }) => {
    const files = playFixtureFiles('flat-null-step');
    const data = await bundle(request, files);
    const missing = data.flat.steps.findIndex((step) => step === null);
    expect(missing).toBeGreaterThan(-1);
    expect(data.yours.steps[missing]).not.toBeNull();
    expect(data.yours.totals.steps_present).not.toContain(data.manifest.steps[missing]);
    await usePlayFixture(page, 'flat-null-step');
    await openS5(page);
    await startDay(page);
    await playToEnd(page, data.manifest);

    const sums = expectedSums(data);
    await expectCounters(page, sums);
    for (const mode of MODES) {
      expect(sums.yours[mode] - sums.flat[mode]).toBe(
        value(data.yours.totals.net_change_vs_flat[mode]),
      );
    }
    // The flat day's missing step is a gap in its drawer line, never a 0.
    const flatRiders = await page
      .getByTestId('play-series-riders-flat')
      .getAttribute('data-values');
    expect(flatRiders?.split(',')[missing]).toBe('');
  });

  test('S-5 · drawer closed, opens at the end', async ({ page, request }) => {
    const { manifest, yours } = await bundle(request);
    await openS5(page);
    const drawer = page.getByRole('button', { name: 'Charts through the day' });
    await expect(drawer).toHaveAttribute('aria-expanded', 'false');
    await startDay(page);
    await playToEnd(page, manifest);

    await expect(drawer).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('img', { name: 'Stations empty or full at the end of each step' }),
    ).toBeVisible();
    const riders = await page.getByTestId('play-series-riders-yours').getAttribute('data-values');
    expect(riders?.split(',')).toEqual(
      yours.steps.map((step) => String(step?.riders_of_100.value ?? '')),
    );
    const stations = await page
      .getByTestId('play-series-stations-yours')
      .getAttribute('data-values');
    expect(stations?.split(',')).toEqual(
      yours.steps.map((step) =>
        step === null ? '' : String(value(step.stations_empty_end) + value(step.stations_full_end)),
      ),
    );
    // The end of the day opens step 4 (p3-4 ends the day in sentences).
    const stored = await page.evaluate((key) => localStorage.getItem(key), PROGRESS_KEY);
    expect(JSON.parse(stored ?? 'null')).toMatchObject({ furthest: 4 });
    // The drawer keeps its state: closed again, it stays closed.
    await drawer.click();
    await expect(drawer).toHaveAttribute('aria-expanded', 'false');
  });

  test('S-5 · station and line popovers; side by side at 1440', async ({ page, request }) => {
    const data = await bundle(request);
    await page.setViewportSize(AT_1440);
    await openS5(page);
    await startDay(page);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    const station = data.city.stations[0];
    const bikes = data.yoursFile.steps[0]?.stations_end.find((item) => item.id === station?.id);
    const gauge = page.getByTestId(`play-station-${station?.id ?? ''}`);
    await gauge.focus();
    await page.keyboard.press('Enter');
    const popover = page.getByTestId('play-popover');
    // Second pass (fix list item 15): the heading named the station by its bundle id
    // ("bss_fake_H1_0: …"); it now names it by the hub nearest to it, and never shows the id.
    await expect(popover.getByRole('heading')).toContainText(
      new RegExp(
        `^Station( \\d+)? near .+: ${String(bikes?.bikes.value)} bikes, ${String(station?.capacity.value)} docks`,
      ),
    );
    await expect(popover).not.toContainText(station?.id ?? 'no station');
    await expect(
      popover.getByText('Stock at the end of each step so far', { exact: false }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await expect(gauge).toBeFocused();

    const same = (a: { origin_hub: string; destination_hub: string }) => (b: typeof a) =>
      a.origin_hub === b.origin_hub && a.destination_hub === b.destination_hub;
    const pair = data.yoursFile.steps[0]?.pairs.find(
      (item) =>
        data.city.lines.some(same(item)) &&
        (data.flatFile.steps[0]?.pairs.some(same(item)) ?? false),
    );
    if (pair === undefined) throw new Error('no pair in both days at the first step');
    const flatPair = data.flatFile.steps[0]?.pairs.find(
      (other) =>
        other.origin_hub === pair.origin_hub && other.destination_hub === pair.destination_hub,
    );
    const line = page.getByTestId(`play-line-${pair.origin_hub}-${pair.destination_hub}`);
    await line.focus();
    await page.keyboard.press('Enter');
    const row = popover.getByRole('row', { name: /bike \+ PT/ });
    await expect(row).toContainText(count(value(pair.travellers.pt_bike)));
    await expect(row).toContainText(count(value(flatPair?.travellers.pt_bike)));
    const offered = pair.offers.filter((offer) => offer.status !== 'not_offered');
    await expect(popover.getByTestId('play-offer')).toHaveCount(offered.length);
    expect(offered.length).toBeGreaterThan(0);
    await expect(popover.getByText("Sample data · Pricing model's result").first()).toBeVisible();
    await popover.getByRole('button', { name: 'Close' }).click();

    // The switch shows the flat day; side by side shows both maps on one clock.
    await page.getByRole('button', { name: 'Flat CHF 2' }).click();
    await expect(page.getByTestId('play-day-map')).toHaveAttribute('data-view', 'flat');
    expect(await gauges(page, data.city)).toEqual(stockOf(data.flatFile, 0));
    await page.getByRole('button', { name: 'Side by side' }).click();
    const maps = page.getByTestId('play-day-map');
    await expect(maps).toHaveCount(2);
    await expect(maps.nth(0)).toHaveAttribute('data-view', 'yours');
    await expect(maps.nth(1)).toHaveAttribute('data-view', 'flat');
    await page.getByRole('button', { name: 'Next step' }).click();
    for (const at of [0, 1]) {
      await expect(maps.nth(at)).toHaveAttribute('data-step', data.manifest.steps[1] ?? '');
    }
  });

  test('S-5 · reduced motion', async ({ page, request }) => {
    const data = await bundle(request);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openS5(page);
    await startDay(page);

    await play(page, MS_PER_60_MINUTES);
    await expect(page.getByTestId('play-clock')).toHaveText(
      clock(data.manifest, data.manifest.step_minutes),
    );
    await expect(page.getByTestId('play-mark')).toHaveCount(0);
    const flows = page.getByTestId('play-flow');
    expect(await flows.count()).toBeGreaterThan(0);
    expect(Number(await flows.first().getAttribute('data-width'))).toBeGreaterThan(0);
    // The same counters: the two steps played.
    const two = data.yours.steps
      .slice(0, 2)
      .reduce(
        (total, step) =>
          step !== null && data.yours.totals.steps_present.includes(step.time)
            ? total + value(step.travellers.pt_bike)
            : total,
        0,
      );
    await expect(page.getByTestId('play-counter-ptBike')).toHaveText(count(two));
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('play-clock')).toHaveText(
      clock(data.manifest, 2 * data.manifest.step_minutes),
    );
  });

  test('S-5 · 390 px layout', async ({ page }) => {
    await page.setViewportSize(AT_390);
    await openS5(page);
    await startDay(page);

    const map = await page.getByTestId('play-day-map').boundingBox();
    const player = await page.getByTestId('play-player').boundingBox();
    const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
    if (map === null || player === null || heading === null) throw new Error('S-5 is not drawn');
    expect(map.y).toBeLessThan(player.y);
    expect(player.y).toBeLessThan(heading.y);
    expect(map.width).toBeGreaterThan(AT_390.width - 20);
    const tops = await Promise.all(
      ['ptBike', 'ptOnly', 'car', 'till'].map(
        async (id) => (await page.getByTestId(`play-counter-${id}`).boundingBox())?.y,
      ),
    );
    // One row: the four counters' figures start on the same line (to the pixel).
    const known = tops.map((y) => y ?? Number.NaN);
    expect(Math.max(...known) - Math.min(...known)).toBeLessThan(2);
    await expect(page.getByRole('button', { name: 'Charts through the day' })).toBeVisible();
  });
});

async function checks(
  page: Page,
  request: APIRequestContext,
  viewport: { width: number; height: number },
) {
  const data = await bundle(request);
  await page.setViewportSize(viewport);
  await openS5(page);
  // Five-second test: the heading and Start are in the first viewport.
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  if (viewport.width >= 980) {
    await expect(page.getByRole('button', { name: '▶ Start the day' })).toBeInViewport();
    await expectNoPageScroll(page);
  }

  // Keyboard alone: Tab reaches Start, Enter starts the day, Space pauses, → steps.
  const start = page.getByRole('button', { name: '▶ Start the day' });
  for (
    let presses = 0;
    presses < 60 && !(await start.evaluate((b) => b === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(start).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('play-clock')).toHaveText(
    clock(data.manifest, data.manifest.step_minutes),
  );

  // The meaningful choice: the visitor's day and the flat day differ on the map.
  await page.getByRole('button', { name: 'Flat CHF 2' }).click();
  await expect(page.getByTestId('play-day-map')).toHaveAttribute('data-view', 'flat');
  await page.getByRole('button', { name: 'Your decisions' }).click();
  await expect(page.getByTestId('play-day-map')).toHaveAttribute('data-view', 'yours');
  expect(stockOf(data.yoursFile, 1)).not.toEqual(stockOf(data.flatFile, 1));
  await expect(page.getByTestId('play-counter-ptBike')).toBeVisible();
  if (viewport.width >= 980) await expectNoPageScroll(page);
}

test.describe('S-5 checks', () => {
  test('p3-3 checks · 1440 px', async ({ page, request }) => {
    await checks(page, request, AT_1440);
    // Aa at 20 px in 1440 × 900: the root is 20 px and the page does not scroll.
    await page.getByRole('button', { name: 'Aa' }).click();
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');
    await expectNoPageScroll(page);
    await expect(page.getByTestId('play-counter-ptBike')).toBeInViewport();
  });

  test('p3-3 checks · 1024 px', async ({ page, request }) => {
    await checks(page, request, AT_1024);
    await expect(page.getByRole('button', { name: 'Side by side' })).toHaveCount(0);
  });

  test('p3-3 checks · 390 px', async ({ page, request }) => {
    await checks(page, request, AT_390);
    // The tracker reads "Step 3 of 5 · The day" below 980 px; the counters stay a strip.
    await expect(page.getByText('Step 3 of 5 · The day')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Charts through the day' })).toBeVisible();
  });

  test('p3-3 checks · reduced motion', async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await checks(page, request, AT_1440);
    await expect(page.getByTestId('play-mark')).toHaveCount(0);
  });

  test('p3-3 checks · French', async ({ page, request }) => {
    const { manifest } = await bundle(request);
    await openS5(page, { lang: 'fr', largeText: false });

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La journée');
    await expect(page.getByRole('heading', { name: 'Ce que vous allez voir' })).toBeVisible();
    await expect(page.getByText(/^La journée s'arrête à 08:00 \(un voyageur\)/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Votre billet ▾' })).toBeVisible();
    await startDay(page, '▶ Lancer la journée', 'Pause');
    await expect(
      page.getByText(
        'Chaque heure est tarifée seule ; les stations commencent chaque heure comme la précédente les a laissées (simulation du démonstrateur).',
      ),
    ).toBeVisible();
    await expect(page.getByText('Depuis le début de la journée')).toBeVisible();
    // Second pass (fix list item 15, French pairs): "transports publics" as on S-3, S-4 and
    // S-7, and a step of the day is a "pas", as the hour sentence says ("étape" is one of the
    // five steps of Play).
    await expect(page.getByText('voyageurs à vélo + transports publics')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Graphiques de la journée' })).toBeVisible();
    await expect(page.getByTestId('play-now')).toContainText(
      `Ce pas · ${clock(manifest, 0)}–${clock(manifest, manifest.step_minutes)}`,
    );
  });
});
