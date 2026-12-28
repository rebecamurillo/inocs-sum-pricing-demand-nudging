import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE } from '../support/play-fixtures';

// S-5's stops and the end of the day (story p3-4) on the committed sample bundle. The day reaches
// each stop by Playwright's clock, installed before the page loads and moved frame by frame,
// never by waiting in real time (p3-3 AC11). Every expected time, price and count is read from
// the bundle's files: the stops' times from the manifest, the menu from pairs.json, the end of
// the day from days.json summed over the visitor's `totals.steps_present`.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

/** A decision set whose day carries travellers on the traveller stop's pair (BR-7). */
const CARRIED = { d1: '0', d2: '0', d3: 'no', d4: '1' };
/** A second decision set with a carried trip at another price: the meaningful choice. */
const OTHER = { d1: '0p5', d2: '0', d3: 'yes', d4: '3' };
const P1 = 30;

const FRAME_MS = 1000;
const MS_PER_60_MINUTES = 3000;

interface Figure {
  readonly value: number | null;
}
type Decisions = Readonly<Record<string, string>>;
interface Stop {
  readonly kind: 'traveller' | 'quiet' | 'evening';
  readonly time: string;
  readonly pair?: { readonly origin_hub: string; readonly destination_hub: string };
  readonly inputs: Readonly<Record<string, Readonly<Record<string, Figure>>>>;
  readonly stations?: Readonly<Record<string, readonly { readonly id: string }[]>>;
}
interface Manifest {
  readonly steps: readonly string[];
  readonly step_minutes: number;
  readonly flat_price_chf: Figure;
  readonly stops: readonly Stop[];
  readonly city: { readonly parking_fee_chf: Readonly<Record<string, Figure>> };
  readonly board: {
    readonly cells: readonly { readonly day_id: string; readonly options: Decisions }[];
  };
}
interface DayStep {
  readonly time: string;
  readonly demand_level: number;
  readonly travellers: Readonly<Record<'pt_bike' | 'pt_only' | 'car', Figure>>;
  readonly till_chf: Figure;
  readonly stations_empty_end: Figure;
  readonly stations_full_end: Figure;
}
interface Day {
  readonly flat_day_id: string | null;
  readonly steps: readonly (DayStep | null)[];
  readonly totals: {
    readonly riders_of_100: Figure;
    readonly steps_present: readonly string[];
    readonly net_change_vs_flat: Readonly<Record<'pt_bike' | 'pt_only' | 'car', Figure>>;
  };
}
interface Option {
  readonly minutes: Figure;
  readonly cost_chf: Figure;
}
interface Offer {
  readonly arc_id: string;
  readonly trip_key: string;
  readonly status: string;
  readonly best_other: 'pt_only' | 'car' | null;
  readonly bike_price_chf: Figure;
  readonly minutes: Figure;
  readonly minutes_saved_vs_best_other: Figure;
  readonly tipping_price_chf: Figure;
  readonly legs: readonly { readonly mode: string }[];
}
interface Pairs {
  readonly traveller: {
    readonly steps: Readonly<
      Record<string, { readonly car: Option[]; readonly pt_only: Option[] }>
    >;
    readonly days: Readonly<
      Record<
        string,
        Readonly<
          Record<
            string,
            {
              readonly offers: readonly Offer[];
              readonly split: readonly { readonly mode: string; readonly travellers: Figure }[];
            }
          >
        >
      >
    >;
  };
}

async function file<T>(request: APIRequestContext, name: string): Promise<T> {
  const response = await request.get(`/play/${SAMPLE_BUNDLE}/${name}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

/** The bundle's files the stops read, for one decision set. */
async function bundle(request: APIRequestContext, decisions: Decisions = CARRIED) {
  const manifest = await file<Manifest>(request, 'manifest.json');
  const days = await file<{ days: Readonly<Record<string, Day>> }>(request, 'days.json');
  const pairs = await file<Pairs>(request, 'pairs.json');
  const cell = manifest.board.cells.find(
    (item) =>
      Object.keys(item.options).length === Object.keys(decisions).length &&
      Object.entries(decisions).every(([id, option]) => item.options[id] === option),
  );
  if (cell === undefined) throw new Error('the sample board has no cell for the decisions');
  const yours = days.days[cell.day_id];
  const flatDayId = yours?.flat_day_id ?? '';
  const flat = days.days[flatDayId];
  if (yours === undefined || flat === undefined) throw new Error('the cell has no stored day');
  const stopOf = (kind: Stop['kind']) => {
    const found = manifest.stops.find((stop) => stop.kind === kind);
    if (found === undefined) throw new Error(`the manifest has no ${kind} stop`);
    return found;
  };
  return {
    manifest,
    pairs,
    dayId: cell.day_id,
    flatDayId,
    yours,
    flat,
    traveller: stopOf('traveller'),
    quiet: stopOf('quiet'),
    evening: stopOf('evening'),
  };
}
type Bundle = Awaited<ReturnType<typeof bundle>>;

/** `HH:MM` of a step time `HHMM`. */
function hhmm(time: string): string {
  return `${time.slice(0, 2)}:${time.slice(2)}`;
}

function endTime(manifest: Manifest): string {
  const first = manifest.steps[0] ?? '0000';
  const total =
    Number(first.slice(0, 2)) * 60 +
    Number(first.slice(2)) +
    manifest.steps.length * manifest.step_minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function chf(value: number, digits?: 0 | 2): string {
  const places = digits ?? (Number.isInteger(value) ? 0 : 2);
  const [whole = '', fraction] = value.toFixed(places).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `CHF ${fraction === undefined ? grouped : `${grouped}.${fraction}`}`;
}

function count(amount: number): string {
  return String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fastest(options: readonly Option[]): Option {
  const sorted = [...options].sort((a, b) => (a.minutes.value ?? 0) - (b.minutes.value ?? 0));
  const first = sorted[0];
  if (first === undefined) throw new Error('no option at the step');
  return first;
}

/** The carried offers of the visitor's day at the traveller stop, in stored order. */
function carried(data: Bundle): Offer[] {
  const offers = data.pairs.traveller.days[data.dayId]?.[data.traveller.time]?.offers ?? [];
  return offers.filter((offer) => offer.status === 'carried');
}

const LEG: Readonly<Record<string, string>> = {
  BICYCLE: 'Bike',
  BUS: 'Bus',
  TRAM: 'Tram',
  RAIL: 'Train',
};

function tripName(offer: Offer): string {
  return offer.legs
    .map((leg) => LEG[leg.mode] ?? `${leg.mode.charAt(0)}${leg.mode.slice(1).toLowerCase()}`)
    .join(' → ');
}

/** The consequence sentence of a picked offer, every figure from the bundle (AC10). */
function consequenceText(data: Bundle, offer: Offer): string {
  const modes = data.pairs.traveller.steps[data.traveller.time];
  if (modes === undefined) throw new Error('no other options at the traveller stop');
  const pt = fastest(modes.pt_only);
  const car = fastest(modes.car);
  const q = offer.bike_price_chf.value ?? 0;
  const fare = pt.cost_chf.value ?? 0;
  const flat = data.manifest.flat_price_chf.value ?? 0;
  const fee = data.manifest.city.parking_fee_chf[data.dayId]?.value ?? 0;
  const carCost = Math.round(((car.cost_chf.value ?? 0) + fee) * 100) / 100;
  const diff = Math.round((q - flat) * 100) / 100;
  const word = diff < 0 ? 'less' : diff > 0 ? 'more' : 'same';
  const sign = diff < 0 ? '−' : diff > 0 ? '+' : '';
  return (
    `You pay ${chf(q + fare, 2)} in all (bike ${chf(q, 2)} + ticket ${chf(fare, 2)}; ` +
    `${sign}${chf(Math.abs(diff), 2)}, ${word}, against the flat price) and take ` +
    `${String(Math.round(offer.minutes.value ?? 0))} min. ` +
    `Public transport alone: ${chf(fare, 2)}, ${String(Math.round(pt.minutes.value ?? 0))} min. ` +
    `The car: ${chf(carCost, 2)}, ${String(Math.round(car.minutes.value ?? 0))} min.`
  );
}

function progress(decisions: Decisions): string {
  return JSON.stringify({ decisions, predictions: { p1: P1 }, pick0800: null, furthest: 3 });
}

async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

async function openS5(
  page: Page,
  decisions: Decisions = CARRIED,
  prefs?: { lang: 'en' | 'fr'; largeText: boolean },
): Promise<void> {
  await page.clock.install();
  await seed(page, {
    [PROGRESS_KEY]: progress(decisions),
    ...(prefs === undefined ? {} : { [PREFS_KEY]: JSON.stringify(prefs) }),
  });
  await page.goto('/#/play/3');
}

async function startDay(page: Page, name = '▶ Start the day'): Promise<void> {
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
}

async function play(page: Page, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= FRAME_MS) {
    await page.clock.fastForward(Math.min(FRAME_MS, left));
  }
}

function stopStart(data: Bundle, stop: Stop): number {
  return data.manifest.steps.indexOf(stop.time) * data.manifest.step_minutes;
}

/** Plays from `fromMinutes` until the stop opens: its panel shows and the day holds at it. */
async function playTo(page: Page, data: Bundle, stop: Stop, fromMinutes: number): Promise<Locator> {
  const minutes = stopStart(data, stop) - fromMinutes;
  await play(page, (minutes * MS_PER_60_MINUTES) / 60 + FRAME_MS);
  const panel = page.getByTestId('play-stop');
  await expect(panel).toHaveAttribute('data-kind', stop.kind);
  await expect(page.getByTestId('play-clock')).toHaveText(hhmm(stop.time));
  return panel;
}

async function pickFirst(page: Page, panel: Locator, take = 'Take this trip'): Promise<void> {
  await panel.getByTestId('play-menu-option').first().click();
  await panel.getByRole('button', { name: take }).click();
}

/** Waits until no stop of `kind` is open (the next stop at the same step may open at once). */
async function expectStopClosed(page: Page, kind: string): Promise<void> {
  const stop = page.getByTestId('play-stop');
  await expect
    .poll(async () => (await stop.count()) === 0 || (await stop.getAttribute('data-kind')) !== kind)
    .toBe(true);
}

async function continueDay(page: Page, panel: Locator, name = 'Continue the day ▶') {
  const kind = (await panel.getAttribute('data-kind')) ?? '';
  await panel.getByRole('button', { name }).click();
  await expectStopClosed(page, kind);
}

/** From the start of the day through the three stops, a trip taken at the traveller stop. */
async function throughStops(page: Page, data: Bundle): Promise<void> {
  const ordered = [data.traveller, data.quiet, data.evening].sort(
    (a, b) => stopStart(data, a) - stopStart(data, b),
  );
  let at = 0;
  for (const stop of ordered) {
    const panel = await playTo(page, data, stop, at);
    if (stop.kind === 'traveller' && carried(data).length > 0) await pickFirst(page, panel);
    await continueDay(page, panel);
    at = stopStart(data, stop);
  }
  const dayMinutes = data.manifest.steps.length * data.manifest.step_minutes;
  await play(page, ((dayMinutes - at) * MS_PER_60_MINUTES) / 60 + 2 * FRAME_MS);
  await expect(page.getByTestId('play-clock')).toHaveText(endTime(data.manifest));
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

test.describe('S-5 stops and the end of the day', () => {
  test('three stops', async ({ page, request }) => {
    const data = await bundle(request);
    await openS5(page);
    await startDay(page);
    const map = page.getByTestId('play-day-map');

    let at = 0;
    for (const stop of [data.traveller, data.quiet, data.evening]) {
      const panel = await playTo(page, data, stop, at);
      await expect(map).toHaveAttribute('data-stop', stop.kind);
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
      // The map is frozen: more frames move neither the clock nor a mark.
      const marks = await page
        .getByTestId('play-mark')
        .evaluateAll((items) => items.map((item) => item.getAttribute('transform')));
      await play(page, 2 * FRAME_MS);
      await expect(page.getByTestId('play-clock')).toHaveText(hhmm(stop.time));
      expect(
        await page
          .getByTestId('play-mark')
          .evaluateAll((items) => items.map((item) => item.getAttribute('transform'))),
      ).toEqual(marks);
      if (stop.pair !== undefined) {
        const { origin_hub: origin, destination_hub: destination } = stop.pair;
        await expect(page.getByTestId(`play-line-${origin}-${destination}`)).toHaveAttribute(
          'data-highlight',
          'true',
        );
        await expect(page.getByTestId(`play-hub-${origin}`)).toHaveAttribute(
          'data-highlight',
          'true',
        );
      }
      if (stop.kind === 'traveller') await pickFirst(page, panel);
      await continueDay(page, panel);
      await expect(map).toHaveAttribute('data-stop', '');
      at = stopStart(data, stop);
    }
    // Each stop opened once: all three are marked done on the timeline.
    const marks = page.getByTestId('play-stop-mark');
    await expect(marks).toHaveCount(data.manifest.stops.length);
    for (const mark of await marks.all()) await expect(mark).toHaveAttribute('data-done', 'true');
  });

  test('08:00 menu, pick and consequence', async ({ page, request }) => {
    const data = await bundle(request);
    const offers = carried(data);
    expect(offers.length).toBeGreaterThan(0);
    const flat = data.manifest.flat_price_chf.value ?? 0;
    await openS5(page);
    await startDay(page);
    const panel = await playTo(page, data, data.traveller, 0);
    const time = hhmm(data.traveller.time);

    await expect(panel).toContainText(`${time} · Stop: one traveller`);
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();
    const options = panel.getByTestId('play-menu-option');
    await expect(options).toHaveCount(offers.length);
    for (const [at, offer] of offers.entries()) {
      const option = options.nth(at);
      await expect(option).toHaveAttribute('data-trip-key', offer.trip_key);
      await expect(option).toContainText(tripName(offer));
      await expect(option).toContainText(chf(offer.bike_price_chf.value ?? 0, 2));
      await expect(option).toContainText(`flat: ${chf(flat)}`);
      await expect(option).toContainText("Pricing model's result");
      const tipping = offer.tipping_price_chf.value;
      if (tipping === null || tipping <= 0 || offer.best_other === null) {
        await expect(option).not.toContainText('this trip still beats');
      } else {
        await expect(option).toContainText(`Up to ${chf(tipping, 2)} this trip still beats`);
      }
    }
    const take = panel.getByRole('button', { name: 'Take this trip' });
    await expect(take).toHaveAttribute('aria-disabled', 'true');
    await expect(panel.getByText('Pick a trip first')).toBeVisible();

    const offer = offers[0];
    if (offer === undefined) throw new Error('no carried offer');
    await pickFirst(page, panel);
    const stored = await page.evaluate((key) => localStorage.getItem(key), PROGRESS_KEY);
    expect(JSON.parse(stored ?? 'null')).toMatchObject({ pick0800: offer.trip_key });
    await expect(panel.getByTestId('play-consequence')).toContainText(consequenceText(data, offer));
    const split = data.pairs.traveller.days[data.dayId]?.[data.traveller.time]?.split ?? [];
    const travellers = split.reduce((total, item) => total + (item.travellers.value ?? 0), 0);
    await expect(panel).toContainText(
      `Your one trip is not in the simulation; the ${count(travellers)} simulated travellers of this pair are.`,
    );
    // R-1: the flat day's offer of the same trip carried nobody, so the flat-loss variant.
    const flatOffer = data.pairs.traveller.days[data.flatDayId]?.[data.traveller.time]?.offers.find(
      (item) => item.trip_key === offer.trip_key,
    );
    const r1 = panel.getByTestId('play-r1');
    if (flatOffer?.status === 'offered_nobody') {
      await expect(r1).toContainText(`At a flat ${chf(flat)} this traveller takes`);
      // Second pass (play-qa G3): "and won the trip" stood beside travellers who mostly took
      // another way; the sentence now counts those of the pair who took a bike trip.
      const bikers = split
        .filter((item) => item.mode === 'pt_bike')
        .reduce((total, item) => total + (item.travellers.value ?? 0), 0);
      await expect(r1).toContainText(
        `The model priced it at ${chf(offer.bike_price_chf.value ?? 0, 2)}: ${count(bikers)} of the ${count(travellers)} simulated travellers of this pair took a bike trip at ${hhmm(data.traveller.time)}.`,
      );
      await expect(r1).not.toContainText('won the trip');
    } else if (Math.round(offer.minutes_saved_vs_best_other.value ?? 0) > 0) {
      await expect(r1).toContainText('This trip saves its traveller');
    } else {
      // Fix list item 6: a trip that saves no whole minute states its price, not "0 minutes".
      await expect(r1).toContainText('priced');
    }
    await expect(panel).not.toContainText(/saves? (its traveller |lui fait gagner )?0 minutes/);
    const inputs = data.traveller.inputs[data.dayId] ?? {};
    // Second pass: one price is said as one price (it read "run from CHF 0.60 to CHF 0.60").
    const lowest = chf(inputs.bike_price_min_chf?.value ?? 0, 2);
    const highest = chf(inputs.bike_price_max_chf?.value ?? 0, 2);
    await expect(r1).toContainText(
      lowest === highest
        ? `At this hour every bike price offered is ${lowest}.`
        : `At this hour the bike prices offered run from ${lowest} to ${highest}.`,
    );
    // D-2: the same trip at another step where it is offered; departures are not moved.
    const other = data.manifest.steps.find(
      (step) =>
        step !== data.traveller.time &&
        (data.pairs.traveller.days[data.dayId]?.[step]?.offers ?? []).some(
          (item) => item.trip_key === offer.trip_key && item.status !== 'not_offered',
        ),
    );
    if (other !== undefined) {
      const price = data.pairs.traveller.days[data.dayId]?.[other]?.offers.find(
        (item) => item.trip_key === offer.trip_key,
      )?.bike_price_chf.value;
      await expect(panel).toContainText(`${hhmm(other)} ${chf(price ?? 0, 2)}`);
    }
    await expect(
      panel.getByText("The model prices each step's trips; it does not move departures."),
    ).toBeVisible();
    // The picked trip is drawn from geometry.json at `{stop time}/{arc_id}`.
    await expect(page.getByTestId('play-picked-trip')).toHaveCount(1);
    await page.getByRole('button', { name: 'Your ticket ▾' }).click();
    await expect(page.getByTestId('ticket')).toContainText(
      `Pick at ${time} ${tripName(offer)} · ${chf(offer.bike_price_chf.value ?? 0, 2)}, in all`,
    );
    await expect(panel.getByRole('button', { name: 'Continue the day ▶' })).toBeVisible();
  });

  // Fix list item 6 (GAME-DESIGN § 2 M-3): the tram and the car can be taken, so the traveller
  // may decline the bike. Every figure is read from pairs.json and the manifest.
  test('08:00: the traveller declines the bike for the car', async ({ page, request }) => {
    const data = await bundle(request);
    const modes = data.pairs.traveller.steps[data.traveller.time];
    if (modes === undefined) throw new Error('no other options at the traveller stop');
    const car = fastest(modes.car);
    const fee = data.manifest.city.parking_fee_chf[data.dayId]?.value ?? 0;
    const carCost = Math.round(((car.cost_chf.value ?? 0) + fee) * 100) / 100;
    await openS5(page);
    await startDay(page);
    const panel = await playTo(page, data, data.traveller, 0);

    const others = panel.getByTestId('play-menu-other');
    await expect(others).toHaveCount(2);
    expect(await others.evaluateAll((items) => items.map((item) => item.dataset.mode))).toEqual([
      'pt_only',
      'car',
    ]);
    await expect(others.nth(0)).toBeEnabled();
    await expect(others.nth(1)).toBeEnabled();
    await others.nth(1).click();
    await expect(others.nth(1)).toHaveAttribute('aria-checked', 'true');
    await panel.getByRole('button', { name: 'Take the car' }).click();

    const stored = await page.evaluate((key) => localStorage.getItem(key), PROGRESS_KEY);
    expect(JSON.parse(stored ?? 'null')).toMatchObject({ pick0800: 'mode:car' });
    const consequence = panel.getByTestId('play-consequence');
    await expect(consequence).toHaveAttribute('data-declined', 'car');
    await expect(consequence).toContainText(
      `You take the car: ${chf(carCost, 2)}, ${String(Math.round(car.minutes.value ?? 0))} min.`,
    );
    for (const offer of carried(data)) {
      await expect(consequence).toContainText(`The bike trip you left, ${tripName(offer)}:`);
    }
    const split = data.pairs.traveller.days[data.dayId]?.[data.traveller.time]?.split ?? [];
    const travellers = split.reduce((total, item) => total + (item.travellers.value ?? 0), 0);
    await expect(panel.getByTestId('play-r1')).toContainText(
      `Of the ${count(travellers)} simulated travellers of this pair at ${hhmm(data.traveller.time)},`,
    );
    await page.getByRole('button', { name: 'Your ticket ▾' }).click();
    await expect(page.getByTestId('ticket')).toContainText(
      `Pick at ${hhmm(data.traveller.time)} the car, no bike`,
    );
    await expect(panel.getByRole('button', { name: 'Continue the day ▶' })).toBeVisible();
  });

  test('quiet and evening stops', async ({ page, request }) => {
    const data = await bundle(request);
    const offer = carried(data)[0];
    if (offer === undefined) throw new Error('no carried offer');
    await openS5(page);
    await startDay(page);
    const traveller = await playTo(page, data, data.traveller, 0);
    await pickFirst(page, traveller);
    await continueDay(page, traveller);

    const quiet = await playTo(page, data, data.quiet, stopStart(data, data.traveller));
    const demand = (time: string) =>
      data.yours.steps[data.manifest.steps.indexOf(time)]?.demand_level ?? null;
    await expect(quiet).toContainText(
      `Demand ${String(demand(data.quiet.time))} % of the usual, against ${String(demand(data.traveller.time))} % at ${hhmm(data.traveller.time)}.`,
    );
    const atQuiet = data.pairs.traveller.days[data.dayId]?.[data.quiet.time]?.offers.find(
      (item) => item.trip_key === offer.trip_key && item.status === 'carried',
    );
    const r3 = quiet.getByTestId('play-r3');
    const k = data.quiet.inputs[data.dayId]?.stations_short_at_traveller?.value ?? null;
    if (atQuiet === undefined) {
      await expect(r3).toContainText(
        `At ${hhmm(data.traveller.time)} ${String(k)} stations ran short.`,
      );
    } else if (atQuiet.bike_price_chf.value === offer.bike_price_chf.value) {
      await expect(r3).toContainText(
        `this trip costs ${chf(offer.bike_price_chf.value ?? 0, 2)}, as at ${hhmm(data.traveller.time)}.`,
      );
      await expect(r3).toContainText(
        'What the trip saves did not change, so neither did its price.',
      );
    } else {
      await expect(r3).toContainText(
        `This trip costs ${chf(atQuiet.bike_price_chf.value ?? 0, 2)} now`,
      );
    }
    await expect(page.getByTestId('play-day-map')).toHaveAttribute('data-stop', 'quiet');
    await continueDay(page, quiet);

    const evening = await playTo(page, data, data.evening, stopStart(data, data.quiet));
    await expect(evening).toContainText('Stop: the evening');
    const k1 = data.evening.inputs[data.dayId]?.stations_short_start?.value ?? null;
    const k0 = data.evening.inputs[data.flatDayId]?.stations_short_start?.value ?? null;
    await expect(evening.getByTestId('play-r4')).toContainText(
      `By ${hhmm(data.evening.time)} the stations hold what the day left: ${String(k1)} started this step short of bikes (${String(k0)} on the flat day).`,
    );
    const ringed = data.evening.stations?.[data.dayId] ?? [];
    await expect(evening).toContainText(
      `The ${String(ringed.length)} stations are ringed on the map.`,
    );
    for (const station of ringed) {
      await expect(page.getByTestId(`play-station-${station.id}`)).toHaveAttribute(
        'data-ringed',
        'true',
      );
    }
    const ringedOnMap = await page
      .getByTestId(/^play-station-/)
      .evaluateAll((items) => items.filter((item) => item.dataset.ringed === 'true').length);
    expect(ringedOnMap).toBe(ringed.length);
  });

  test('end of day', async ({ page, request }) => {
    const data = await bundle(request);
    await openS5(page);
    await startDay(page);
    await throughStops(page, data);

    const end = page.getByTestId('play-end-of-day');
    await expect(end).toContainText(`${endTime(data.manifest)} · End of the day`);
    const a = data.yours.totals.riders_of_100.value ?? 0;
    const b = data.flat.totals.riders_of_100.value ?? 0;
    const f = chf(data.manifest.flat_price_chf.value ?? 0);
    await expect(end).toContainText(
      `Of 100 travellers today, ${count(a)} rode a bike with public transport (${count(b)} at ${f}).`,
    );
    // Where the new riders came from, by the stored signs of the net change.
    const net = data.yours.totals.net_change_vs_flat;
    const ptBike = Math.round(net.pt_bike.value ?? 0);
    if (ptBike > 0) {
      await expect(end).toContainText(`Of the ${count(ptBike)} new riders`);
      const ptOnly = Math.round(net.pt_only.value ?? 0);
      if (ptOnly < 0)
        await expect(end).toContainText(`${count(-ptOnly)} left public transport alone`);
    } else if (ptBike === 0) {
      await expect(end).toContainText(`Your decisions brought as many riders as at ${f} today.`);
    } else {
      // Fix list item 4: fewer riders is said as fewer (it read "did not bring more riders").
      await expect(end).toContainText(`Your decisions brought fewer riders than at ${f} today.`);
    }
    // The till equals the counters: the steps summed over the visitor's steps_present.
    const present = new Set(data.yours.totals.steps_present);
    const till = (day: Day) =>
      day.steps.reduce(
        (total, step) =>
          step !== null && present.has(step.time) ? total + (step.till_chf.value ?? 0) : total,
        0,
      );
    await expect(end).toContainText(
      `The operator made ${chf(Math.round(till(data.yours)), 0)} (${chf(Math.round(till(data.flat)), 0)} at ${f}).`,
    );
    await expect(page.getByTestId('play-counter-till')).toHaveText(
      chf(Math.round(till(data.yours)), 0),
    );
    const range = (day: Day) => {
      const values = day.steps.flatMap((step) =>
        step?.stations_empty_end.value == null || step.stations_full_end.value === null
          ? []
          : [step.stations_empty_end.value + step.stations_full_end.value],
      );
      return { lo: Math.min(...values), hi: Math.max(...values) };
    };
    const yours = range(data.yours);
    const flatRange = range(data.flat);
    await expect(end).toContainText(
      `Stations empty or full stayed between ${String(yours.lo)} and ${String(yours.hi)} all day (${String(flatRange.lo)} to ${String(flatRange.hi)} at ${f}).`,
    );
    await expect(end).toContainText("Play's own result, not in the report");
    // Fix list item 3: P-1 is said more, the same or fewer than the day's result, and close only
    // within 5 of 100 (it was "close" whenever no further from the day than from the flat day).
    const distance = Math.abs(P1 - Math.round(a));
    const near = distance <= 5 ? ' That is close: within 5 of 100.' : '';
    const tone =
      distance === 0
        ? 'Your answer is the same as the result.'
        : `Your answer is ${String(distance)} ${P1 > a ? 'more' : 'fewer'} than the result.${near}`;
    const answer = end.getByTestId('play-p1-answer');
    await expect(answer).toContainText(
      `You said ${String(P1)}. Over the day the simulation gives ${count(a)} with your decisions and ${count(b)} at the flat price. ${tone}`,
    );
    if (distance > 5) await expect(answer).not.toContainText(/close/i);
    // Fix list item 4: T-S5 follows the stored result, more, the same or fewer, with the till
    // (it read "On some days a per-trip price changes little." for the same and for fewer).
    const take = end.getByTestId('play-take-s5');
    const sign = Math.sign(Math.round(a - b));
    await expect(take).toHaveAttribute(
      'data-riders',
      sign > 0 ? 'more' : sign < 0 ? 'fewer' : 'same',
    );
    await expect(take).toContainText(
      sign > 0
        ? `Priced trip by trip, more travellers take bike + public transport than at a flat ${f}.`
        : sign < 0
          ? `Priced trip by trip, fewer travellers take bike + public transport than at a flat ${f} today: ${count(a)} of 100 against ${count(b)}.`
          : // Second pass: an equal count of 100 is said as a count of 100 ("as many travellers"
            // stood beside counters that differed by a few travellers).
            `Priced trip by trip, ${count(a)} of 100 travellers take bike + public transport today, the same count of 100 as at a flat ${f}.`,
    );
    // The travellers behind the counts of 100 are stated, equal to the counters beside them.
    const riders = (day: Day) =>
      day.steps.reduce(
        (total, step) =>
          step !== null && present.has(step.time)
            ? total + (step.travellers.pt_bike.value ?? 0)
            : total,
        0,
      );
    await expect(end).toContainText(`In travellers: ${count(riders(data.yours))} of `);
    await expect(end).toContainText(`, against ${count(riders(data.flat))} at ${f}.`);
    const yoursTill = Math.round(till(data.yours));
    const flatTill = Math.round(till(data.flat));
    await expect(take).toContainText(
      yoursTill > flatTill
        ? `The operator's till ends higher: ${chf(yoursTill, 0)} against ${chf(flatTill, 0)}.`
        : yoursTill < flatTill
          ? `The operator's till ends lower: ${chf(yoursTill, 0)} against ${chf(flatTill, 0)}.`
          : `The operator's till ends the same: ${chf(yoursTill, 0)}.`,
    );
    await expect(end).toContainText('PhD committee report, August 2025, p. 22-23');
    await expect(end.getByRole('link', { name: 'Compare →' })).toHaveAttribute('href', '#/play/4');
    await expect(page.getByTestId('play-now')).toHaveCount(0);
    await page.getByRole('button', { name: 'Your ticket ▾' }).click();
    await expect(page.getByTestId('ticket')).toContainText(
      `P-1 ${String(P1)} (today: ${count(b)}) · simulation ${count(a)}; flat ${count(b)}`,
    );
  });
});

/** The p3-4 checks at the traveller stop (UX-SPEC § S-5 stops and end of day). */
async function checks(
  page: Page,
  request: APIRequestContext,
  viewport: { width: number; height: number },
) {
  const data = await bundle(request);
  await page.setViewportSize(viewport);
  await openS5(page);
  await startDay(page);
  const panel = await playTo(page, data, data.traveller, 0);

  // Five-second test: the stop's heading and its menu are on screen as it opens.
  const heading = panel.getByRole('heading', { level: 2 });
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  await expect(panel.getByTestId('play-menu-option').first()).toBeInViewport();

  // Keyboard alone: Tab to the menu, Space picks, Tab to Take this trip, Enter takes it.
  await page.keyboard.press('Tab');
  await expect(panel.getByTestId('play-menu-option').first()).toBeFocused();
  await page.keyboard.press('Space');
  await expect(panel.getByTestId('play-menu-option').first()).toHaveAttribute(
    'aria-checked',
    'true',
  );
  const take = panel.getByRole('button', { name: 'Take this trip' });
  for (
    let presses = 0;
    presses < 10 && !(await take.evaluate((b) => b === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(take).toBeFocused();
  await page.keyboard.press('Enter');
  const consequence = panel.getByTestId('play-consequence');
  await expect(consequence).toBeVisible();
  const first = await consequence.textContent();

  if (viewport.width < 980) {
    // Below 980 px the stop is a bottom sheet over the map.
    const box = await panel.boundingBox();
    if (box === null) throw new Error('the stop is not drawn');
    expect(Math.round(box.y + box.height)).toBe(viewport.height);
  } else {
    await expectNoPageScroll(page);
  }
  const cont = panel.getByRole('button', { name: 'Continue the day ▶' });
  await cont.focus();
  await page.keyboard.press('Enter');
  await expectStopClosed(page, 'traveller');
  return { data, first };
}

/** The meaningful choice: another decision set's day gives another consequence. */
async function otherConsequence(page: Page, request: APIRequestContext): Promise<string | null> {
  const data = await bundle(request, OTHER);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.close();
  const next = await page.context().newPage();
  await openS5(next, OTHER);
  await startDay(next);
  const panel = await playTo(next, data, data.traveller, 0);
  await pickFirst(next, panel);
  return panel.getByTestId('play-consequence').textContent();
}

test.describe('S-5 stops checks', () => {
  test('p3-4 checks · 1440 px', async ({ page, request }) => {
    const { first } = await checks(page, request, AT_1440);
    // Aa at 20 px in 1440 × 900: the root is 20 px and the page does not scroll.
    await page.getByRole('button', { name: 'Aa' }).click();
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');
    await expectNoPageScroll(page);
    expect(await otherConsequence(page, request)).not.toBe(first);
  });

  test('p3-4 checks · 1024 px', async ({ page, request }) => {
    const { first } = await checks(page, request, AT_1024);
    expect(await otherConsequence(page, request)).not.toBe(first);
  });

  test('p3-4 checks · 390 px', async ({ page, request }) => {
    const { first } = await checks(page, request, AT_390);
    expect(await otherConsequence(page, request)).not.toBe(first);
  });

  test('p3-4 checks · reduced motion', async ({ page, request }) => {
    const data = await bundle(request);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(AT_1440);
    await openS5(page);
    await startDay(page);
    // Under reduced motion → steps onto the stop and opens it, with no moving mark.
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    for (let at = 0; at < data.manifest.steps.indexOf(data.traveller.time); at += 1) {
      await page.keyboard.press('ArrowRight');
    }
    const panel = page.getByTestId('play-stop');
    await expect(panel).toHaveAttribute('data-kind', 'traveller');
    await expect(page.getByTestId('play-clock')).toHaveText(hhmm(data.traveller.time));
    await expect(page.getByTestId('play-mark')).toHaveCount(0);
    await pickFirst(page, panel);
    await expect(panel.getByTestId('play-consequence')).toBeVisible();
    // → is inert while the stop is open.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('play-clock')).toHaveText(hhmm(data.traveller.time));
  });

  test('p3-4 checks · French', async ({ page, request }) => {
    const data = await bundle(request);
    await openS5(page, CARRIED, { lang: 'fr', largeText: false });
    await startDay(page, '▶ Lancer la journée');
    const panel = await playTo(page, data, data.traveller, 0);
    const time = hhmm(data.traveller.time);

    await expect(panel).toContainText(`${time} · Arrêt : un voyageur`);
    await expect(panel.getByText('Quel trajet prenez-vous ?')).toBeVisible();
    await expect(panel.getByText("Choisissez d'abord un trajet")).toBeVisible();
    await pickFirst(page, panel, 'Prendre ce trajet');
    await expect(panel.getByTestId('play-consequence')).toContainText('Vous payez');
    await expect(
      panel.getByText(
        // Second pass (French pairs): a step of the day is a "pas", not an "étape".
        'Le modèle tarife les trajets de chaque pas ; il ne déplace pas les départs.',
      ),
    ).toBeVisible();
    await continueDay(page, panel, 'Continuer la journée ▶');
    const quiet = await playTo(page, data, data.quiet, stopStart(data, data.traveller));
    await expect(quiet).toContainText('Arrêt : une heure creuse');
  });
});
