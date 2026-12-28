import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE, usePlayFixture } from '../support/play-fixtures';

// S-7 "What it means" (story p3-6) on the committed sample bundle and the who-pays fixtures.
// Every expected place, count, page, step length and day is read from the bundle's files
// (manifest.json, days.json, who-pays.json, pairs.json); no day id or time is written here but
// the visitor's own decisions, seeded at the furthest step 5 with P-1, P-2 and the pick.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

/** The visitor's decisions: a full board whose lowest price is under a ride's cost. */
const YOURS: Readonly<Record<string, string>> = { d1: '0p5', d2: '0p5', d3: 'yes', d4: '3' };

/** P-3's answers as the page words them (en.ts `debrief.p3`). */
const P3 = {
  nobody: 'Nobody: everyone pays less',
  some: 'Travellers from some places pay more, from others less',
  everyone: 'Everyone pays more',
} as const;
const SAID = {
  nobody: 'nobody pays more',
  some: 'some places pay more, others less',
  everyone: 'everyone pays more',
} as const;
type P3Answer = keyof typeof P3;

/** The leg words of en.ts `day.stop.legs`. */
const LEGS: Readonly<Record<string, string>> = {
  BICYCLE: 'Bike',
  BUS: 'Bus',
  TRAM: 'Tram',
  RAIL: 'Train',
};

interface Figure {
  readonly value: number | null;
}
interface Day {
  readonly flat_day_id: string | null;
  readonly totals: { readonly riders_of_100: Figure; readonly till_chf: Figure };
}
interface Manifest {
  readonly steps: readonly string[];
  readonly step_minutes: number;
  readonly stops: readonly { kind: string; time: string }[];
  readonly board: {
    readonly decisions: readonly {
      id: string;
      options: readonly { id: string; value: number }[];
    }[];
    readonly cells: readonly { day_id: string; options: Readonly<Record<string, string>> }[];
  };
}
interface HubPays {
  readonly name: string;
  readonly pay_more: Figure;
  readonly pay_less: Figure;
}
type WhoPaysDay = Readonly<Record<string, HubPays>> | { readonly not_separable: true };
interface Offer {
  readonly trip_key: string;
  readonly status: string;
  readonly legs: readonly { mode: string }[];
}

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

/** A count as the English page writes it: `3,128`. */
function count(value: number): string {
  return value.toLocaleString('en-US');
}

function hhmm(time: string): string {
  return `${time.slice(0, 2)}:${time.slice(2)}`;
}

async function bundle(request: APIRequestContext) {
  const root = `/play/${SAMPLE_BUNDLE}`;
  const manifest = await json<Manifest>(request, `${root}/manifest.json`);
  const { days } = await json<{ days: Readonly<Record<string, Day>> }>(
    request,
    `${root}/days.json`,
  );
  const whoPays = await json<{ days: Readonly<Record<string, WhoPaysDay>> }>(
    request,
    `${root}/who-pays.json`,
  );
  const pairs = await json<{
    traveller: { days: Readonly<Record<string, Readonly<Record<string, { offers: Offer[] }>>>> };
  }>(request, `${root}/pairs.json`);
  const cellOf = (options: Readonly<Record<string, string>>) =>
    manifest.board.cells.find(
      (cell) =>
        Object.keys(cell.options).length === Object.keys(options).length &&
        Object.entries(options).every(([id, option]) => cell.options[id] === option),
    ) ?? null;
  const yours = cellOf(YOURS);
  if (yours === null) throw new Error('the sample board has no cell for the decisions');
  const dayId = yours.day_id;
  const flatDayId = days[dayId]?.flat_day_id ?? '';
  const stop = manifest.stops.find((item) => item.kind === 'traveller');
  if (stop === undefined) throw new Error('the sample has no traveller stop');
  const offer = pairs.traveller.days[dayId]?.[stop.time]?.offers.find(
    (item) => item.status === 'carried',
  );
  if (offer === undefined) throw new Error('no carried trip at the traveller stop');

  const day = whoPays.days[dayId];
  const hubs = day === undefined || 'not_separable' in day ? null : day;
  // The five places with the most riders, ties by hub id (play-debrief.ts `places`).
  const places =
    hubs === null
      ? []
      : Object.entries(hubs)
          .map(([id, hub]) => ({
            id,
            name: hub.name,
            more: hub.pay_more.value ?? 0,
            less: hub.pay_less.value ?? 0,
          }))
          .sort((a, b) => b.more + b.less - (a.more + a.less) || (a.id < b.id ? -1 : 1))
          .slice(0, 5);
  const more = places.reduce((sum, item) => sum + item.more, 0);
  const less = places.reduce((sum, item) => sum + item.less, 0);
  const result: P3Answer = more === 0 ? 'nobody' : less === 0 ? 'everyone' : 'some';
  const anyMore = hubs !== null && Object.values(hubs).some((hub) => (hub.pay_more.value ?? 0) > 0);

  // C-4 is seen when the D2 rows (others held at yours) give the most profit at CHF 0.50 alone:
  // a tie in whole francs crowns no option (fix list item 7; it took the first on ties).
  const d2 = manifest.board.decisions.find((item) => item.id === 'd2');
  const d2Rows = (d2?.options ?? []).flatMap((option) => {
    const cell = cellOf({ ...YOURS, d2: option.id });
    const totals = cell === null ? undefined : days[cell.day_id]?.totals;
    const till = totals?.till_chf.value ?? null;
    const riders = totals?.riders_of_100.value ?? null;
    return till === null || riders === null
      ? []
      : [{ value: option.value, till: Math.round(till), riders }];
  });
  const mostTill = Math.max(...d2Rows.map((row) => row.till));
  const richest = d2Rows.filter((row) => row.till === mostTill);
  // C-3 is seen when no floor has more riders than the lowest and the highest floor has fewer.
  const byFloor = [...d2Rows].sort((a, b) => a.value - b.value);
  const lowest = byFloor[0];
  const highest = byFloor.at(-1);
  const c3Seen =
    lowest !== undefined &&
    highest !== undefined &&
    d2Rows.length > 1 &&
    d2Rows.every((row) => row.riders <= lowest.riders) &&
    highest.riders < lowest.riders;
  // C-1 is seen when the visitor's day has more riders of 100 than its flat day.
  const m = days[dayId]?.totals.riders_of_100.value ?? 0;
  const f1 = days[flatDayId]?.totals.riders_of_100.value ?? 0;
  const riders: 'more' | 'same' | 'fewer' = m > f1 ? 'more' : m < f1 ? 'fewer' : 'same';

  return {
    m,
    f1,
    riders,
    c3Seen,
    manifest,
    days,
    dayId,
    flatDayId,
    stop,
    offer,
    places,
    more,
    less,
    result,
    anyMore,
    c4Seen: richest.length === 1 && richest[0]?.value === 0.5,
  };
}
type Bundle = Awaited<ReturnType<typeof bundle>>;

async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

async function openS7(
  page: Page,
  data: Bundle,
  options: { p3?: P3Answer; prefs?: { lang: 'en' | 'fr'; largeText: boolean } } = {},
): Promise<void> {
  const predictions: Record<string, number | string> = { p1: 30, p2: 'd2' };
  if (options.p3 !== undefined) predictions.p3 = options.p3;
  await seed(page, {
    [PROGRESS_KEY]: JSON.stringify({
      decisions: YOURS,
      predictions,
      pick0800: data.offer.trip_key,
      furthest: 5,
    }),
    ...(options.prefs === undefined ? {} : { [PREFS_KEY]: JSON.stringify(options.prefs) }),
  });
  await page.goto('/#/play/5');
}

async function answerP3(page: Page, answer: P3Answer, see = 'See what the simulation gives') {
  await page.getByTestId('play-p3').getByRole('radio', { name: P3[answer] }).check();
  await page.getByRole('button', { name: see }).click();
}

function question(data: Bundle): string {
  // Second pass (fix list item 15): the day ends where its last step ends, as S-5's clock does
  // (the question named the last step's start: 18:00 against the clock's 19:00).
  const steps = [...data.manifest.steps].sort();
  const first = steps[0] ?? '0000';
  const endMinutes =
    Number(first.slice(0, 2)) * 60 +
    Number(first.slice(2)) +
    steps.length * data.manifest.step_minutes;
  const end = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}${String(endMinutes % 60).padStart(2, '0')}`;
  return `Over the day, ${hhmm(first)}–${hhmm(end)}, under your decisions, who pays more for the bike than at the flat CHF 2?`;
}

/** The text of each item of a list by its `data-{key}`, in page order. */
async function keyed(scope: Locator, testId: string, key: 'row' | 'limit') {
  await expect(scope.getByTestId(testId).first()).toBeVisible();
  return scope
    .getByTestId(testId)
    .evaluateAll(
      (items, name) => items.map((item) => [item.dataset[name] ?? '', item.textContent] as const),
      key,
    );
}

/** The text of one ticket row by its `data-row`. */
async function ticketRow(page: Page, row: string): Promise<string> {
  const rows = new Map(
    await keyed(page.getByTestId('play-debrief-ticket'), 'play-debrief-row', 'row'),
  );
  return rows.get(row) ?? '';
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

test.describe('S-7 What it means', () => {
  test('who pays · separable: P-3 first, then each place from who-pays.json', async ({
    page,
    request,
  }) => {
    const data = await bundle(request);
    await usePlayFixture(page, 'who-pays-separable');
    await openS7(page, data);

    await expect(page.getByRole('heading', { name: question(data) })).toBeVisible();
    await expect(page.getByTestId('play-who-pays')).toHaveCount(0);
    await expect(page.getByTestId('play-research')).toHaveCount(0);
    await answerP3(page, data.result);

    const who = page.getByTestId('play-who-pays');
    await expect(who).toContainText(
      `You said ${SAID[data.result]}. The simulation gives ${SAID[data.result]}: over the day, ${count(data.more)} of the ${count(data.more + data.less)} bike + public transport riders starting from these ${String(data.places.length)} places pay more for the bike than at CHF 2, ${count(data.less)} pay less.`,
    );
    await expect(who).toContainText('Close to what the simulation gives.');
    const rows = who.getByTestId('play-who-pays-row');
    expect(await rows.evaluateAll((items) => items.map((item) => item.dataset.hub))).toEqual(
      data.places.map((item) => item.id),
    );
    for (const [at, place] of data.places.entries()) {
      await expect(rows.nth(at)).toContainText(place.name);
      await expect(rows.nth(at)).toContainText(`${count(place.more)} pay more`);
      await expect(rows.nth(at)).toContainText(`${count(place.less)} pay less`);
    }
    // Neutral marks: ink and grey, never red or green.
    const colours = await who
      .getByTestId('play-who-pays-mark')
      .evaluateAll((items) => items.map((item) => getComputedStyle(item).color));
    for (const colour of colours) {
      const [r = 0, g = 0, b = 0] = (colour.match(/\d+/g) ?? []).map(Number);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(40);
    }
    // Fix list item 8: the why of those who pay more ("Read in the model's code") shows only on
    // a day where somebody pays more (it was shown on every day).
    const why = who.getByTestId('play-who-pays-why');
    if (data.anyMore) {
      await expect(why).toContainText('Those who pay more make the trips');
      await expect(why).toContainText("Read in the model's code");
    } else {
      await expect(why).toHaveCount(0);
      await expect(who).not.toContainText('Those who pay more');
    }
    await expect(who).toContainText('Sample data · SIMULATION · rule balanced-score, provisional');
  });

  test('who pays · not separable: no P-3, step 5 opens on what real cities do', async ({
    page,
    request,
  }) => {
    const data = await bundle(request);
    await usePlayFixture(page, 'who-pays-not-separable');
    await openS7(page, data);

    await expect(page.getByTestId('play-who-pays-absent')).toHaveText(
      'Who pays more and who pays less cannot be told apart by starting place on this day, so that part is left out.',
    );
    await expect(page.getByTestId('play-p3')).toHaveCount(0);
    await expect(page.getByTestId('play-who-pays')).toHaveCount(0);
    const real = await page.getByTestId('play-real-cities').boundingBox();
    const research = await page.getByTestId('play-research').boundingBox();
    if (real === null || research === null) throw new Error('the debrief is not drawn');
    expect(real.y).toBeLessThan(research.y);
    await expect(page.getByTestId('play-limit')).toHaveCount(2);
    expect(await ticketRow(page, 'p3')).toContain('not asked: not separable by place on this day');
  });

  test("research and Play's own", async ({ page, request }) => {
    const data = await bundle(request);
    await openS7(page, data, { p3: data.result });

    const research = page.getByTestId('play-research');
    const lines = research.getByTestId('play-research-line');
    await expect(lines.first()).toBeVisible();
    const shown = await lines.evaluateAll((items) =>
      items.map((item) => `${item.dataset.group ?? ''}:${item.dataset.claim ?? ''}`),
    );
    // Fix list item 4: C-1, C-6 and C-3 stood under "seen" whatever the play gave; each now
    // stands there only when the stored days show it.
    expect(shown).toContain(data.riders === 'more' ? 'seen:c1' : 'not-shown:c1');
    expect(shown).toContain(data.c3Seen ? 'seen:c3' : 'not-shown:c3');
    expect(shown.filter((item) => item.endsWith(':c6'))).toHaveLength(1);
    const c1Play = research.getByTestId('play-c1-play');
    await expect(c1Play).toHaveAttribute('data-riders', data.riders);
    await expect(c1Play).toContainText(`${String(data.m)} of 100`);
    expect(shown).toContain(data.c4Seen ? 'seen:c4' : 'not-shown:c4');
    expect(shown.filter((item) => item.endsWith(':menu'))).toHaveLength(1);
    expect(shown.filter((item) => item.startsWith('not-shown:'))).toEqual(
      expect.arrayContaining(['not-shown:c2', 'not-shown:c7', 'not-shown:c5']),
    );
    expect(shown.at(-1)).toBe('open:c8');
    // Each sentence with its printed page; the why apart under it, never merged.
    const pages: Readonly<Record<string, string>> = {
      c1: '22–23',
      c6: '28',
      c3: '25',
      c4: '24',
      menu: '28',
      c2: '23–24',
      c7: '21, 22, 28',
      c5: '24–25',
      c8: '29',
    };
    for (const [at, item] of shown.entries()) {
      const claim = item.split(':')[1] ?? '';
      await expect(lines.nth(at)).toContainText(
        `PhD committee report, August 2025, p. ${pages[claim] ?? ''}`,
      );
      const why = lines.nth(at).getByTestId('play-research-why');
      await expect(why).toHaveCount(['c1', 'c6', 'c3', 'c4', 'c2'].includes(claim) ? 1 : 0);
    }
    await expect(lines.first().getByTestId('play-research-why')).toContainText(
      "Why, read in the model's code",
    );
    const own = research.getByTestId('play-own-line');
    await expect(own).toHaveCount(3);
    for (const line of await own.all()) {
      await expect(line).toContainText("Play's own result, not in the report");
      await expect(line).toContainText('SIMULATION');
    }
    await expect(own.last()).toContainText(
      `${String(data.manifest.steps.length)} steps of ${String(data.manifest.step_minutes)} minutes, each priced on its own, added.`,
    );
    const hal = page.getByTestId('play-hal');
    await expect(hal).toContainText('Our summary of the HAL abstract, not a quotation');
    await expect(hal.getByRole('link', { name: 'HAL abstract hal-05882920' })).toHaveAttribute(
      'href',
      'https://hal.science/hal-05882920',
    );
  });

  test('limits and sources', async ({ page, request }) => {
    const data = await bundle(request);
    await openS7(page, data, { p3: data.result });

    const limits = page.getByTestId('play-limits');
    await expect(limits.getByRole('heading')).toHaveText(data.anyMore ? 'Three limits' : 'Limits');
    const items = await keyed(limits, 'play-limit', 'limit');
    expect(items.map(([id]) => id)).toEqual(data.anyMore ? ['a', 'b', 'c'] : ['a', 'c']);
    const item = new Map(items);
    expect(item.get('a')).toContain(
      'Real cities · source: TechCrunch, 19 Sept 2024, read 2026-12-14',
    );
    expect(item.get('c')).toContain(
      data.manifest.step_minutes === 60
        ? 'Each hour is priced on its own'
        : `Each ${String(data.manifest.step_minutes)}-minute step is priced on its own`,
    );
    const real = page.getByTestId('play-real-cities');
    await expect(real).toContainText("Real cities · source: operators' pages, read 2026-12-14");
    await expect(real).toContainText(
      'We found no city that sets a price for each trip by optimising over how travellers choose.',
    );
    // AC-12: no screen claims that this pricing runs in a real city.
    await expect(page.getByTestId('play-root')).not.toContainText(
      /this pricing (runs|is used) in/i,
    );
  });

  test('ticket, poll and Go deeper', async ({ page, request }) => {
    const data = await bundle(request);
    await openS7(page, data, { p3: data.result });

    const ticket = page.getByTestId('play-debrief-ticket');
    const rows = new Map(await keyed(ticket, 'play-debrief-row', 'row'));
    expect([...rows.keys()]).toEqual(['d2', 'd1', 'd3', 'd4', 'pick', 'p1', 'p2', 'p3']);
    await expect(page.getByTestId('ticket')).toHaveCount(0);
    const pick = rows.get('pick');
    expect(pick).toContain(`${hhmm(data.stop.time)} pick`);
    expect(pick).toContain(data.offer.legs.map((leg) => LEGS[leg.mode] ?? leg.mode).join(' → '));
    expect(pick).toContain('(flat: CHF 2.00)');
    const riders = (id: string) => String(data.days[id]?.totals.riders_of_100.value ?? '');
    expect(rows.get('p1')).toContain(
      `${riders(data.dayId)} (${riders(data.flatDayId)} at the flat CHF 2)`,
    );
    expect(rows.get('p3')).toContain(SAID[data.result]);
    expect(rows.get('p3')).toContain('the same:');
    await expect(ticket).toContainText("Pricing model's result");

    const poll = page.getByTestId('play-poll');
    await expect(poll).toContainText(
      'If you ran the bikes, what would one more rider be worth to you?',
    );
    // Second pass (play-qa G10): the poll offered CHF 0, 1, 8 while the board offers 0, 0.50
    // and 8; it now offers the board's own worths of a rider.
    await expect(poll.getByRole('button')).toHaveText(['CHF 0', 'CHF 0.50', 'CHF 8']);
    await expect(poll).not.toContainText('There is no right answer.');
    await poll.getByRole('button', { name: 'CHF 0.50' }).click();
    await expect(poll.getByRole('button', { name: 'CHF 0.50' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(poll).toContainText('There is no right answer.');
    await expect(poll).not.toContainText('Close to');

    // Fix list item 4: T-S7 is chosen from the stored result (it always said "more travellers …
    // and every decision had a cost"), with the till beside it.
    const take = page.getByTestId('play-take-s7');
    await expect(take).toHaveAttribute('data-riders', data.riders);
    const claim = {
      more: `put more travellers on bike + public transport than a flat CHF 2: ${String(data.m)} of 100 against ${String(data.f1)}.`,
      // Second pass: an equal count of 100 is said as a count of 100, not as "as many".
      same: `put ${String(data.m)} of 100 travellers on bike + public transport, the same count of 100 as a flat CHF 2.`,
      fewer: `put fewer travellers on bike + public transport than a flat CHF 2: ${String(data.m)} of 100 against ${String(data.f1)}.`,
    }[data.riders];
    await expect(take).toContainText(
      `Here, prices set trip by trip by a model that expects how travellers choose ${claim}`,
    );
    await expect(take).toContainText("The operator's till ends");
    await expect(take).toContainText("Play's own result, not in the report");
    await expect(take).toContainText('PhD committee report, August 2025, p. 22–23');
    // The S-7 map area shows the city, without station states (fix list item 2).
    const map = page.getByTestId('play-map');
    await expect(map).toHaveAttribute('data-view', 'city');
    await expect(map.getByTestId('play-map-caption')).toContainText('The centre of');
    const deeper = page.getByTestId('play-debrief-deeper');
    await expect(deeper).not.toHaveAttribute('open');
    await deeper.getByText('Go deeper').click();
    await expect(deeper).toHaveAttribute('open');
    await expect(deeper).toContainText(
      `The model of one step of ${String(data.manifest.step_minutes)} minutes`,
    );
    await expect(deeper).toContainText(
      'This is a rule of the demonstrator; the model is unchanged.',
    );
    await expect(deeper).toContainText("the demonstrator's simplified rule balanced-score");
    await expect(deeper.getByRole('link', { name: 'Open the Lab (English) →' })).toHaveAttribute(
      'href',
      '#/lab',
    );
    await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute(
      'href',
      '#/',
    );
  });

  test('Go deeper step length from manifest', async ({ page, request }) => {
    const data = await bundle(request);
    const thirty = JSON.stringify({ ...data.manifest, step_minutes: 30 });
    await page.route(`**/play/${SAMPLE_BUNDLE}/manifest.json`, (route) =>
      route.fulfill({ contentType: 'application/json', body: thirty }),
    );
    await openS7(page, data, { p3: data.result });

    const deeper = page.getByTestId('play-debrief-deeper');
    await deeper.getByText('Go deeper').click();
    const model = page.getByTestId('play-debrief-model');
    await expect(model).toContainText('The model of one step of 30 minutes');
    await expect(model).toContainText('for one step of 30 minutes');
    await expect(deeper).toContainText('Each 30-minute step is priced on its own');
    await expect(page.getByTestId('play-root')).not.toContainText(/one-hour/i);
    await expect(page.getByTestId('play-limits')).toContainText(
      'Each 30-minute step is priced on its own',
    );
  });
});

/** The p3-6 checks (UX-SPEC § S-7): five seconds, keyboard alone, the meaningful choice. */
async function checks(
  page: Page,
  request: APIRequestContext,
  viewport: { width: number; height: number },
): Promise<Bundle> {
  const data = await bundle(request);
  await page.setViewportSize(viewport);
  await openS7(page, data);

  // Five-second test: the step's heading and P-3's question are on screen as it opens.
  await expect(page.getByRole('heading', { level: 1, name: 'What it means' })).toBeInViewport();
  const ask = page.getByRole('heading', { name: question(data) });
  await ask.scrollIntoViewIfNeeded();
  await expect(ask).toBeInViewport();

  // Keyboard alone: focus P-3's first choice, Space chooses, Tab to the button, Enter answers.
  const choices = page.getByTestId('play-p3').getByRole('radio');
  await choices.first().focus();
  await page.keyboard.press('Space');
  await expect(choices.first()).toBeChecked();
  const see = page.getByRole('button', { name: 'See what the simulation gives' });
  for (
    let presses = 0;
    presses < 10 && !(await see.evaluate((button) => button === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(see).toBeFocused();
  await page.keyboard.press('Enter');
  const answer = page.getByTestId('play-p3-answer');
  await expect(answer).toContainText(`You said ${SAID.nobody}.`);

  // The meaningful choice: two answers give two tones, and the ticket's P-3 row follows.
  const other: P3Answer = data.result === 'nobody' ? 'some' : 'nobody';
  await answerP3(page, data.result);
  await expect(answer).toContainText('Close to what the simulation gives.');
  expect(await ticketRow(page, 'p3')).toContain(SAID[data.result]);
  await answerP3(page, other);
  await expect(answer).toContainText('The simulation gives something else.');
  const p3 = await ticketRow(page, 'p3');
  expect(p3).toContain(SAID[other]);
  expect(p3).toContain('something else:');

  // Below 980 px the map is on top and the card below it.
  const map = await page.getByRole('region', { name: /^Map of the Play city/ }).boundingBox();
  const card = await page.getByRole('region', { name: 'What it means' }).boundingBox();
  if (map === null || card === null) throw new Error('the stage is not drawn');
  if (viewport.width < 980) expect(map.y).toBeLessThan(card.y);
  else expect(map.x).toBeGreaterThan(card.x);
  // The tables wrap: no horizontal page scroll.
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(wide).toBe(false);
  return data;
}

test.describe('S-7 checks', () => {
  test('p3-6 checks · 1440 px', async ({ page, request }) => {
    await checks(page, request, AT_1440);
    await expectNoPageScroll(page);
    // Aa at 20 px in 1440 × 900: the root is 20 px and the page does not scroll.
    await page.getByRole('button', { name: 'Aa' }).click();
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');
    await expectNoPageScroll(page);
  });

  test('p3-6 checks · 1024 px', async ({ page, request }) => {
    await checks(page, request, AT_1024);
    await expectNoPageScroll(page);
    await expect(page.getByTestId('play-research')).toBeVisible();
  });

  test('p3-6 checks · 390 px', async ({ page, request }) => {
    await checks(page, request, AT_390);
    // The card scrolls on its own below the map: Go deeper is reached by scrolling the card.
    const deeper = page.getByTestId('play-debrief-deeper');
    await deeper.scrollIntoViewIfNeeded();
    await expect(deeper).toBeInViewport();
  });

  test('p3-6 checks · reduced motion', async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const data = await bundle(request);
    await openS7(page, data);
    const see = page.getByRole('button', { name: 'See what the simulation gives' });
    expect(await see.evaluate((item) => getComputedStyle(item).transitionDuration)).toMatch(/^0s/);
    await answerP3(page, data.result);
    // The answer and the debrief show at once.
    await expect(page.getByTestId('play-p3-answer')).toBeVisible();
    await expect(page.getByTestId('play-research')).toBeVisible();
  });

  test('p3-6 checks · French', async ({ page, request }) => {
    const data = await bundle(request);
    await openS7(page, data, { prefs: { lang: 'fr', largeText: false } });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Ce que cela veut dire' }),
    ).toBeVisible();
    await expect(page.getByTestId('play-p3')).toContainText('Personne : tout le monde paie moins');
    await page
      .getByTestId('play-p3')
      .getByRole('radio', { name: 'Personne : tout le monde paie moins' })
      .check();
    await page.getByRole('button', { name: 'Voir ce que donne la simulation' }).click();
    await expect(page.getByTestId('play-p3-answer')).toContainText('Vous avez dit');
    await expect(page.getByRole('heading', { name: 'Ce que la recherche a trouvé' })).toBeVisible();
    await expect(page.getByTestId('play-research')).toContainText(
      'Rapport au comité de thèse, août 2025, p. 22–23',
    );
    await expect(page.getByTestId('play-poll')).toContainText(
      'Si vous gériez les vélos, combien vaudrait pour vous un voyageur de plus ?',
    );
    await expect(page.getByRole('button', { name: 'Rejouer' })).toBeVisible();
    await expect(page.getByTestId('play-debrief-deeper')).toContainText('Aller plus loin');
  });
});
