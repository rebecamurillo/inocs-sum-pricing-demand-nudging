import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { playFixtureFiles, SAMPLE_BUNDLE, usePlayFixture } from '../support/play-fixtures';

// S-3 "The city today" and S-4 "Your decisions" (story p3-2) on the committed sample bundle the
// e2e stack serves under /play, and on the test bundles of e2e/fixtures/play/ routed over it.
// Every expected figure is read from the bundle's files, never written here.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

const S3_HEADING = 'Step 1 · The city today';
const S4_HEADING = 'Your decisions, as the operator';
const SIMULATION_PILL = 'Sample data · SIMULATION · rule balanced-score, provisional';
const DRAWN_ORDER = ['d2', 'd1', 'd3', 'd4', 'd5'];

interface Figure {
  readonly value: number | null;
}
interface Option {
  readonly id: string;
  readonly value: number;
}
interface Decision {
  readonly id: string;
  readonly options: readonly Option[];
}
interface Manifest {
  readonly flat_price_chf: Figure;
  readonly reference_day_id: string;
  readonly city: {
    readonly city_name: string;
    readonly centre_name: string;
    readonly radius_km: Figure;
    readonly ride_cost_chf: Figure;
    readonly pt_fare_chf: Figure;
    readonly hubs: Figure;
    readonly stations: Figure;
    readonly docks: Figure;
    readonly bikes_at_start: Figure;
    readonly parking_fee_chf: Readonly<Record<string, Figure>>;
  };
  readonly stops: readonly { readonly kind: string; readonly time: string }[];
  readonly board: { readonly decisions: readonly Decision[] };
}
interface DayStep {
  readonly time: string;
  readonly stations_empty_end: Figure;
  readonly stations_full_end: Figure;
}
interface Days {
  readonly days: Readonly<
    Record<
      string,
      {
        readonly kind: string;
        readonly flat_day_id: string | null;
        readonly steps: readonly (DayStep | null)[];
        readonly totals: {
          readonly share_of_100: Readonly<Record<'pt_bike' | 'pt_only' | 'car', Figure>>;
          readonly riders_of_100: Figure;
          readonly till_chf: Figure;
        };
      }
    >
  >;
}
interface City {
  readonly stations: readonly { readonly id: string; readonly capacity: Figure }[];
}
interface DayFile {
  readonly steps: readonly {
    readonly time: string;
    readonly stations_end: readonly { readonly id: string; readonly bikes: Figure }[];
  }[];
}
interface Arc {
  readonly cost_chf: Figure;
  readonly minutes: Figure;
}
interface Pairs {
  readonly worked_example: {
    readonly steps: Readonly<Record<string, { readonly car: readonly Arc[] }>>;
    readonly days: Readonly<
      Record<
        string,
        Readonly<
          Record<
            string,
            {
              readonly offers: readonly {
                readonly status: string;
                readonly best_other: 'pt_only' | 'car' | null;
                readonly tipping_price_chf: Figure;
                readonly minutes_saved_vs_best_other: Figure;
              }[];
            }
          >
        >
      >
    >;
  };
}

interface Sample {
  readonly manifest: Manifest;
  readonly days: Days;
  readonly city: City;
  readonly dayFlat: DayFile;
  readonly pairs: Pairs;
}

async function file<T>(request: APIRequestContext, name: string): Promise<T> {
  const response = await request.get(`/play/${SAMPLE_BUNDLE}/${name}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

async function sample(request: APIRequestContext): Promise<Sample> {
  return {
    manifest: await file<Manifest>(request, 'manifest.json'),
    days: await file<Days>(request, 'days.json'),
    city: await file<City>(request, 'city.json'),
    dayFlat: await file<DayFile>(request, 'day-flat.json'),
    pairs: await file<Pairs>(request, 'pairs.json'),
  };
}

function value(figure: Figure | undefined): number {
  const shown = figure?.value;
  if (shown === null || shown === undefined) throw new Error('the sample bundle has a gap here');
  return shown;
}

/** `CHF 2`, `CHF 0.60`, `CHF 4,326` (EN), as Play formats a price. */
function chf(amount: number, digits?: 0 | 2): string {
  const places = digits ?? (Number.isInteger(amount) ? 0 : 2);
  const [whole = '', fraction] = amount.toFixed(places).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `CHF ${fraction === undefined ? grouped : `${grouped}.${fraction}`}`;
}

function clock(time: string): string {
  return `${time.slice(0, 2)}:${time.slice(2)}`;
}

/** What S-3 and S-4 state of the flat day, read from the files as the spec says. */
function flatFacts({ manifest, days, pairs }: Sample) {
  const flatId =
    days.days[manifest.reference_day_id]?.flat_day_id ??
    Object.entries(days.days).find(([, day]) => day.kind === 'flat')?.[0] ??
    '';
  const flat = days.days[flatId];
  if (flat === undefined) throw new Error('the sample bundle has no flat day');
  const traveller = manifest.stops.find((stop) => stop.kind === 'traveller')?.time ?? '';
  const step = flat.steps.find((item) => item?.time === traveller) ?? null;
  const car = pairs.worked_example.steps[traveller]?.car[0];
  const parking = value(manifest.city.parking_fee_chf[flatId]);
  const offers = pairs.worked_example.days[flatId]?.[traveller]?.offers ?? [];
  const offer = offers.find((item) => item.status !== 'not_offered') ?? offers[0];
  return {
    flatId,
    f: chf(value(manifest.flat_price_chf)),
    flatPrice: value(manifest.flat_price_chf),
    time: clock(traveller),
    shares: {
      ptBike: value(flat.totals.share_of_100.pt_bike),
      ptOnly: value(flat.totals.share_of_100.pt_only),
      car: value(flat.totals.share_of_100.car),
    },
    riders: value(flat.totals.riders_of_100),
    till: chf(value(flat.totals.till_chf), 0),
    emptyOrFull: value(step?.stations_empty_end) + value(step?.stations_full_end),
    // The demonstrator's car cost of the trip: the model's car arc cost plus the day's parking.
    carCost: chf(Math.round((value(car?.cost_chf) + parking) * 100) / 100, 2),
    carMinutes: Math.round(value(car?.minutes)),
    offer,
  };
}

type Offer = ReturnType<typeof flatFacts>['offer'];

/** The answer S-3 draws once the slider moves: the reckoning (a tipping price above 0) and the
 * minutes sentence, by the sign of the whole minutes saved. */
function workedAnswerOf(offer: Offer): { reckoning: string | null; minutes: string } {
  const tipping = offer?.tipping_price_chf.value ?? null;
  const reckoning =
    tipping !== null && tipping > 0 && offer?.best_other != null
      ? `The model reckons this traveller takes tram + bike up to a bike price of ${chf(tipping, 2)}`
      : null;
  const saved = Math.round(value(offer?.minutes_saved_vs_best_other));
  const other = offer?.best_other === 'car' ? 'the car' : 'the tram alone';
  const sentence =
    saved > 0
      ? `tram + bike saves ${String(saved)} minutes against ${other}.`
      : saved < 0
        ? `tram + bike takes ${String(-saved)} minutes more than ${other}.`
        : `tram + bike takes about as long as ${other}.`;
  return { reckoning, minutes: `Minutes count like money: ${sentence}` };
}

function progressAt(furthest: number, decisions: Record<string, string> = {}): string {
  return JSON.stringify({ decisions, predictions: {}, pick0800: null, furthest });
}

/** Seeds the device's storage once, before the first page script runs (not on reloads). */
async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

async function storedProgress(page: Page): Promise<unknown> {
  const text = await page.evaluate((key) => localStorage.getItem(key), PROGRESS_KEY);
  return JSON.parse(text ?? 'null') as unknown;
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

async function openS3(page: Page): Promise<void> {
  await seed(page, { [PROGRESS_KEY]: progressAt(1) });
  await page.goto('/#/play/1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(S3_HEADING);
}

async function openS4(page: Page): Promise<void> {
  await seed(page, { [PROGRESS_KEY]: progressAt(2) });
  await page.goto('/#/play/2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(S4_HEADING);
}

function card(page: Page, id: string): Locator {
  return page.getByTestId(`decision-${id}`);
}

async function cardOrder(page: Page): Promise<string[]> {
  return page
    .getByTestId(/^decision-/)
    .evaluateAll((cards) =>
      cards.map((element) => (element.getAttribute('data-testid') ?? '').replace('decision-', '')),
    );
}

function drawn(decisions: readonly Decision[]): string[] {
  const ids = decisions.map((decision) => decision.id);
  return DRAWN_ORDER.filter((id) => ids.includes(id));
}

/** Chooses an option of a card by its visible label (the whole label: `CHF 0` is not `CHF 0.50`). */
async function choose(page: Page, id: string, label: string): Promise<void> {
  await card(page, id)
    .getByRole('radio', { name: new RegExp(`^${label.replaceAll('.', '\\.')} `) })
    .check();
}

/** Gives P-1 with the keyboard: focus the slider, one arrow press. */
async function predict(page: Page): Promise<void> {
  const slider = page.getByTestId('play-p1');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
}

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (
    let presses = 0;
    presses < 80 && !(await target.evaluate((element) => element === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

async function boardRenders(page: Page, manifest: Manifest): Promise<void> {
  const order = drawn(manifest.board.decisions);
  await expect(page.getByTestId(/^decision-/)).toHaveCount(order.length);
  expect(await cardOrder(page)).toEqual(order);
  for (const id of order) {
    const decision = manifest.board.decisions.find((item) => item.id === id);
    const shown = card(page, id);
    await expect(shown.getByText(/Asked by: /)).toBeVisible();
    await expect(shown.getByRole('heading', { level: 2 })).toBeVisible();
    await expect(shown.getByRole('radio')).toHaveCount(decision?.options.length ?? 0);
    await expect(shown.getByText('Intends:', { exact: true })).toHaveCount(
      decision?.options.length ?? 0,
    );
    await expect(shown.getByText('Risks:', { exact: true })).toHaveCount(
      decision?.options.length ?? 0,
    );
    // "Go deeper" is collapsed: the model input is hidden until it is opened.
    await expect(shown.getByText('Go deeper')).toBeVisible();
    await expect(shown.getByText('Model input:')).toBeHidden();
  }
  const plan = page.getByTestId('play-plan').getByRole('listitem');
  await expect(plan).toHaveText(order.map((id) => `${id.toUpperCase()}—`));
  await expect(page.getByTestId('ticket')).toHaveText(
    `Your ticket:${order.map((id) => `${id.toUpperCase()} —`).join('')}P-1 —Pick at 08:00 —P-2 —${SIMULATION_PILL}`,
  );
}

/** The five-second test on S-3 and S-4: each heading fully in the first viewport. */
async function fiveSeconds(page: Page): Promise<void> {
  await openS3(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  await expectNoPageScroll(page);
  await page.getByRole('link', { name: 'Skip to your decisions →' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(S4_HEADING);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  await expectNoPageScroll(page);
}

/** Two D2 options give two different tickets on the next screen (S-5's strip). */
async function meaningfulChoice(page: Page, viewport: { width: number; height: number }) {
  const tickets: string[] = [];
  for (const floor of ['CHF 0', 'CHF 0.50']) {
    await page.setViewportSize(viewport);
    await page.evaluate((key) => {
      localStorage.setItem(
        key,
        JSON.stringify({ decisions: {}, predictions: {}, pick0800: null, furthest: 2 }),
      );
    }, PROGRESS_KEY);
    await page.goto('/#/play/2');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S4_HEADING);
    await choose(page, 'd2', floor);
    await choose(page, 'd1', 'CHF 8');
    await choose(page, 'd3', 'Yes');
    await choose(page, 'd4', 'Three');
    await predict(page);
    await page.getByRole('button', { name: 'Start the day →' }).click();
    await expect(page).toHaveURL(/#\/play\/3$/);
    tickets.push((await page.getByTestId('ticket').textContent()) ?? '');
  }
  expect(tickets[0]).toContain('D2 CHF 0D1');
  expect(tickets[1]).toContain('D2 CHF 0.50D1');
  expect(tickets[0]).not.toBe(tickets[1]);
}

async function keyboardAndWidth(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await openS4(page);
  await expect(page.getByText('You do not set each price.', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start the day →' })).toBeDisabled();
  await expect(page.getByTestId('play-start-reason')).toHaveText(
    'Answer D1–D4 and the prediction first',
  );
  await expectNoPageScroll(page);

  // Tab into D2's group, Space selects, the arrows move and select.
  const d2 = card(page, 'd2').getByRole('radio');
  await tabTo(page, d2.first());
  await page.keyboard.press('Space');
  await expect(d2.first()).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(d2.nth(1)).toBeChecked();
  await expect(d2.nth(1)).toBeFocused();
  await expect(page.getByTestId('play-plan').getByRole('listitem').first()).toHaveText(
    'D2CHF 0.50',
  );
  // Tab leaves the group for D1's, whose first option Space selects.
  const d1 = card(page, 'd1').getByRole('radio');
  await tabTo(page, d1.first());
  await page.keyboard.press('ArrowRight');
  await expect(d1.nth(1)).toBeChecked();
  await tabTo(page, card(page, 'd3').getByRole('radio').first());
  await page.keyboard.press('Space');
  await tabTo(page, card(page, 'd4').getByRole('radio').first());
  await page.keyboard.press('Space');
  await expect(page.getByTestId('play-start-reason')).toHaveText(
    'Answer D1–D4 and the prediction first',
  );
  // The P-1 slider moves with the arrow keys.
  const slider = page.getByTestId('play-p1');
  await tabTo(page, slider);
  await page.keyboard.press('ArrowLeft');
  const start = page.getByRole('button', { name: 'Start the day →' });
  await expect(start).toBeEnabled();
  await tabTo(page, start);
  await expect(page.getByTestId('ticket')).toContainText('D2 CHF 0.50D1 CHF 0.50D3 NoD4 One');

  // The same screen in French.
  await page.getByRole('button', { name: 'FR' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    "Vos décisions, en tant qu'opérateur",
  );
  await expect(page.getByRole('button', { name: 'Lancer la journée →' })).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Votre plan' })).toBeVisible();
  await expect(card(page, 'd2').getByText(/Posée par : /)).toBeVisible();
  await page.getByRole('button', { name: 'EN' }).click();
}

test.describe('Play S-3 and S-4', () => {
  test('S-3 as drawn', async ({ page, request }) => {
    const bundle = await sample(request);
    const facts = flatFacts(bundle);
    const { city } = bundle.manifest;
    await openS3(page);

    // Zone 1: the city's facts, each with its source line.
    await expect(page.getByText(`${city.city_name}, a working day`)).toBeVisible();
    await expect(page.getByText('The bike today')).toBeVisible();
    await expect(page.getByText('per ride, up to 30 min, for everyone')).toBeVisible();
    await expect(page.getByText('A tram ticket')).toBeVisible();
    await expect(page.getByText(`≈ ${facts.carCost}`)).toBeVisible();
    await expect(
      page.getByText(
        `for the example trip: fuel ${chf(value(bundle.pairs.worked_example.steps[facts.time.replace(':', '')]?.car[0]?.cost_chf), 2)} + parking ${chf(value(city.parking_fee_chf[facts.flatId]), 2)}`,
      ),
    ).toBeVisible();
    await expect(page.getByText(chf(value(city.ride_cost_chf)), { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        `${String(value(city.hubs))} hubs · ${String(value(city.stations))} stations · ${String(value(city.docks))} docks · ${String(value(city.bikes_at_start))} bikes`,
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        `The centre of ${city.city_name}, ${String(value(city.radius_km))} km around ${city.centre_name}`,
      ),
    ).toBeVisible();
    await expect(page.getByText('Travellers through the day')).toBeVisible();
    await expect(page.getByText(/^Donkey Republic, up to 30 minutes/)).toBeVisible();
    await expect(page.getByText(/^Value used by the model/).first()).toBeVisible();
    await expect(page.getByText(/^Computed by the demonstrator from values/)).toBeVisible();
    await expect(page.getByText('Set in the Lab (not measured)').first()).toBeVisible();

    // Zone 2: the flat day, its problem sentence and its bar of 100 travellers.
    await expect(page.getByText(`The day today, at a flat ${facts.f}`)).toBeVisible();
    await expect(page.getByTestId('play-problem')).toHaveText(
      `At ${facts.f} for everyone, ${String(facts.shares.ptBike)} of 100 travellers take a bike with public transport, ${String(facts.shares.car)} drive. The operator makes ${facts.till} over the day. At the end of ${facts.time}, ${String(facts.emptyOrFull)} of ${String(bundle.city.stations.length)} stations are empty or full.`,
    );
    const segments = await page
      .getByTestId('play-bar')
      .evaluate((bar) =>
        [...bar.children].map((segment) => [
          segment.getAttribute('data-mode'),
          segment.getAttribute('data-share'),
        ]),
      );
    expect(segments).toEqual(
      Object.entries(facts.shares).map(([mode, share]) => [mode, String(share)]),
    );
    await expect(page.getByText(SIMULATION_PILL).first()).toBeVisible();

    // Zone 3: one traveller at the traveller stop's time.
    await expect(page.getByText(`One traveller, at ${facts.time}`)).toBeVisible();
    await expect(page.getByRole('button', { name: "Try one traveller's trip ↓" })).toBeVisible();

    // The S-3 map draws the city's stations; the ticket is the flat day in one line.
    await expect(page.getByTestId('play-map')).toBeVisible();
    await expect(page.getByTestId('play-map-caption')).toContainText(
      `End of ${facts.time}, flat ${facts.f}`,
    );
    await expect(page.getByTestId('ticket')).toHaveText(
      `Your ticket:Today, flat ${facts.f}:${String(facts.shares.ptBike)} of 100 bike + PT${String(facts.shares.car)} drive${facts.till}${String(facts.emptyOrFull)} stations at ${facts.time}Your decisions: next${SIMULATION_PILL}`,
    );
  });

  test('worked example slider', async ({ page, request }) => {
    const bundle = await sample(request);
    const facts = flatFacts(bundle);
    await openS3(page);
    await page.getByRole('button', { name: "Try one traveller's trip ↓" }).click();

    // Zones 1 and 2 collapse to one ✓ line each; the three ways to go are drawn.
    await expect(page.getByText(`The day today, at a flat ${facts.f}`)).toBeVisible();
    await expect(page.getByTestId('play-problem')).toHaveCount(0);
    await expect(page.getByText(`${String(facts.carMinutes)} min`).first()).toBeVisible();
    await expect(page.getByText(facts.carCost).first()).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Up to which bike price would you still take the bike?' }),
    ).toBeVisible();
    await expect(page.getByText('Not scored, not kept on your ticket.')).toBeVisible();
    await expect(page.getByTestId('play-reckoning')).toHaveCount(0);

    // Moving the slider gives the answer as drawn.
    const slider = page.getByRole('slider', { name: 'Bike price, CHF' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    const price = facts.flatPrice + 0.1;
    await expect(page.getByText(chf(price, 2), { exact: true }).first()).toBeVisible();
    const reckoning = page.getByTestId('play-reckoning');
    await expect(reckoning).toBeVisible();
    const expected = workedAnswerOf(facts.offer);
    // The sample's tipping price is not above zero: the model then has no reckoning to state.
    await expect(reckoning.getByText(/^The model reckons/)).toHaveCount(
      expected.reckoning === null ? 0 : 1,
    );
    await expect(reckoning).toContainText(expected.reckoning ?? 'Minutes count like money');
    await expect(reckoning).toContainText(expected.minutes);
    await expect(page.getByRole('region', { name: 'To take away' })).toContainText(
      `At a flat ${facts.f}, every trip pays the same.`,
    );
    // Not kept on the ticket.
    await expect(page.getByTestId('ticket')).not.toContainText(chf(price, 2));

    await page.getByRole('link', { name: 'Take your decisions →' }).click();
    await expect(page).toHaveURL(/#\/play\/2$/);
  });

  test('skip to your decisions', async ({ page }) => {
    await openS3(page);
    await page.getByRole('link', { name: 'Skip to your decisions →' }).click();
    await expect(page).toHaveURL(/#\/play\/2$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S4_HEADING);
    const progress = (await storedProgress(page)) as { furthest: number };
    expect(progress.furthest).toBeGreaterThanOrEqual(2);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S4_HEADING);
  });

  test('the board renders the manifest', async ({ page, request }) => {
    const bundle = await sample(request);
    await openS4(page);
    await boardRenders(page, bundle.manifest);

    // D2 at CHF 1.00 (not below the ride's cost) greys D1 with its reason.
    const rideCost = value(bundle.manifest.city.ride_cost_chf);
    const floor = bundle.manifest.board.decisions
      .find((decision) => decision.id === 'd2')
      ?.options.find((option) => option.value >= rideCost);
    expect(floor).toBeDefined();
    await choose(page, 'd2', chf(floor?.value ?? 0, 2));
    await expect(card(page, 'd1')).toHaveAttribute('data-greyed', 'true');
    await expect(
      card(page, 'd1').getByText(
        `With a lowest price of ${chf(floor?.value ?? 0, 2)} no ride is sold under its cost, so this question does not change your day.`,
      ),
    ).toBeVisible();
    for (const radio of await card(page, 'd1').getByRole('radio').all()) {
      await expect(radio).toBeDisabled();
    }
    await expect(page.getByTestId('play-plan').getByRole('listitem').nth(1)).toHaveText(
      'D1no effect',
    );
    await expect(page.getByTestId('ticket')).toContainText('D1 no effect');

    // A bundle without D3: no D3 card, no plan entry, no ticket entry.
    const noD3 = JSON.parse(playFixtureFiles('no-d3').get('manifest.json') ?? '{}') as Manifest;
    await usePlayFixture(page, 'no-d3');
    await page.evaluate((key) => {
      localStorage.setItem(
        key,
        JSON.stringify({ decisions: {}, predictions: {}, pick0800: null, furthest: 2 }),
      );
    }, PROGRESS_KEY);
    await page.reload();
    await boardRenders(page, noD3);
    await expect(card(page, 'd3')).toHaveCount(0);
    await expect(page.getByTestId('ticket')).not.toContainText('D3');
    await expect(page.getByTestId('play-map-caption')).not.toContainText('Asked at D3');
  });

  test('the board renders the manifest · with D5', async ({ page }) => {
    const withD5 = JSON.parse(playFixtureFiles('with-d5').get('manifest.json') ?? '{}') as Manifest;
    await usePlayFixture(page, 'with-d5');
    await openS4(page);
    await boardRenders(page, withD5);
    expect((await cardOrder(page)).at(-1)).toBe('d5');
  });

  test('D3 map from the flat day', async ({ page, request }) => {
    const bundle = await sample(request);
    const facts = flatFacts(bundle);
    const traveller = facts.time.replace(':', '');
    const step = bundle.dayFlat.steps.find((item) => item.time === traveller);
    const capacity = new Map(
      bundle.city.stations.map((station) => [station.id, value(station.capacity)]),
    );
    const empty = (step?.stations_end ?? [])
      .filter((station) => value(station.bikes) === 0)
      .map((station) => station.id);
    const full = (step?.stations_end ?? [])
      .filter((station) => value(station.bikes) === capacity.get(station.id))
      .map((station) => station.id);
    expect(empty.length + full.length).toBeGreaterThan(0);

    await openS4(page);
    const map = page.getByTestId('play-map');
    const ids = async (name: string) =>
      ((await map.getAttribute(name)) ?? '').split(' ').filter(Boolean).sort();
    await expect(map).toHaveAttribute('data-empty-stations', /\S/);
    expect(await ids('data-empty-stations')).toEqual([...empty].sort());
    expect(await ids('data-full-stations')).toEqual([...full].sort());
    const caption = page.getByTestId('play-map-caption');
    await expect(caption).toContainText(
      `Asked at D3: stations empty or full at the end of ${facts.time}, at the flat ${facts.f}`,
    );
    await expect(caption).toContainText(
      `${String(empty.length + full.length)} of ${String(bundle.city.stations.length)}`,
    );
  });

  test('Start the day after all decisions and P-1', async ({ page, request }) => {
    const bundle = await sample(request);
    const facts = flatFacts(bundle);
    await openS4(page);
    const start = page.getByRole('button', { name: 'Start the day →' });
    await expect(start).toBeDisabled();
    await choose(page, 'd2', 'CHF 0.50');
    await choose(page, 'd1', 'CHF 8');
    await choose(page, 'd3', 'Yes');
    await choose(page, 'd4', 'Three');
    // Every decision answered, P-1 not yet: still disabled.
    await expect(start).toBeDisabled();
    await expect(page.getByTestId('play-start-reason')).toHaveText(
      'Answer D1–D4 and the prediction first',
    );
    await predict(page);
    const answer = facts.riders + 1;
    await expect(page.getByTestId('play-p1-answer')).toContainText(
      `Your answer: ${String(answer)} of 100 (more than today's ${String(facts.riders)})`,
    );
    await expect(start).toBeEnabled();
    await expect(page.getByTestId('play-start-reason')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'To take away' })).toBeVisible();
    await start.click();
    await expect(page).toHaveURL(/#\/play\/3$/);
    expect(await storedProgress(page)).toEqual({
      decisions: { d2: '0p5', d1: '8', d3: 'yes', d4: '3' },
      predictions: { p1: answer },
      pick0800: null,
      furthest: 3,
    });
    await expect(page.getByTestId('ticket')).toContainText(
      `D2 CHF 0.50D1 CHF 8D3 YesD4 ThreeP-1 ${String(answer)} (today: ${String(facts.riders)})`,
    );
  });

  test('S-4 keyboard and widths · 1440 px', async ({ page }) => {
    await keyboardAndWidth(page, AT_1440);
    await expect(page.getByRole('button', { name: 'Start the day →' })).toBeEnabled();
  });

  test('S-4 keyboard and widths · 1024 px', async ({ page }) => {
    await keyboardAndWidth(page, AT_1024);
    await expect(page.getByRole('button', { name: 'Start the day →' })).toBeEnabled();
  });

  test('S-4 keyboard and widths · 390 px', async ({ page }) => {
    await keyboardAndWidth(page, AT_390);
    await expect(page.getByRole('button', { name: 'Start the day →' })).toBeEnabled();
  });

  test('p3-2 checks · 1440 px', async ({ page }) => {
    await page.setViewportSize(AT_1440);
    await seed(page, { [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: true }) });
    await fiveSeconds(page);
    await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');
    await meaningfulChoice(page, AT_1440);
  });

  test('p3-2 checks · 1024 px', async ({ page }) => {
    await page.setViewportSize(AT_1024);
    await fiveSeconds(page);
    await meaningfulChoice(page, AT_1024);
    await expect(page).toHaveURL(/#\/play\/3$/);
  });

  test('p3-2 checks · 390 px', async ({ page }) => {
    await page.setViewportSize(AT_390);
    await fiveSeconds(page);
    await meaningfulChoice(page, AT_390);
    await expect(page).toHaveURL(/#\/play\/3$/);
  });

  test('p3-2 checks · reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openS4(page);
    const durations = async () =>
      Promise.all(
        [
          card(page, 'd2').getByRole('radio').first(),
          page.getByTestId('play-p1'),
          page.getByRole('button', { name: 'Start the day →' }),
        ].map((locator) =>
          locator.evaluate((element) => getComputedStyle(element).transitionDuration),
        ),
      );
    // The option card is the radio's label.
    const option = async () =>
      card(page, 'd2')
        .getByRole('radio')
        .first()
        .evaluate((radio) =>
          radio.parentElement === null
            ? ''
            : getComputedStyle(radio.parentElement).transitionDuration,
        );
    for (const duration of [...(await durations()), await option()]) {
      expect(duration).toMatch(/^0s(, 0s)*$/);
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const duration of [...(await durations()), await option()]) {
      expect(duration).not.toMatch(/^0s(, 0s)*$/);
    }
  });

  test('p3-2 checks · French', async ({ page, request }) => {
    const bundle = await sample(request);
    const facts = flatFacts(bundle);
    const f = facts.f.replace('.', ',');
    await seed(page, {
      [PROGRESS_KEY]: progressAt(1),
      [PREFS_KEY]: JSON.stringify({ lang: 'fr', largeText: false }),
    });
    await page.goto('/#/play/1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      "Étape 1 · La ville aujourd'hui",
    );
    // Second pass (fix list item 15, French pairs): the flat price is "prix fixe" everywhere,
    // as its pill says; it was "tarif unique" here and "prix fixe" on S-5.
    await expect(page.getByText(`La journée aujourd'hui, au prix fixe de ${f}`)).toBeVisible();
    await expect(page.getByText(`Un voyageur, à ${facts.time}`)).toBeVisible();
    await page.getByRole('button', { name: "Essayer le trajet d'un voyageur ↓" }).click();
    await expect(
      page.getByRole('heading', {
        name: "Jusqu'à quel prix du vélo prendriez-vous encore le vélo ?",
      }),
    ).toBeVisible();
    await expect(page.getByText('Pas noté, pas gardé sur votre billet.')).toBeVisible();
    await page.getByRole('link', { name: 'Prendre vos décisions →' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      "Vos décisions, en tant qu'opérateur",
    );
    await expect(page.getByRole('heading', { name: 'Votre plan' })).toBeVisible();
    await expect(page.getByTestId('play-start-reason')).toHaveText(
      "Répondez à D1–D4 et à la prédiction d'abord",
    );
    await choose(page, 'd2', 'CHF 1,00');
    await expect(
      card(page, 'd1').getByText(
        "Avec un prix le plus bas de CHF 1,00, aucun trajet n'est vendu sous son coût : cette question ne change pas votre journée.",
      ),
    ).toBeVisible();
    await expect(page.getByTestId('play-plan').getByRole('listitem').nth(1)).toHaveText(
      'D1sans effet',
    );
    await expect(page.getByTestId('ticket')).toContainText('D1 sans effet');
    await expect(page.getByRole('button', { name: 'Lancer la journée →' })).toBeDisabled();
    await expect(page.getByTestId('play-map-caption')).toContainText(
      `Posée en D3 : stations vides ou pleines à la fin de ${facts.time}, au prix fixe de ${f}`,
    );
  });
});
