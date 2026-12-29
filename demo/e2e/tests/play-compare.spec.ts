import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE, playFixtureFiles, usePlayFixture } from '../support/play-fixtures';

// S-6 "Compare by one lever" (story p3-5) on the committed sample bundle. Every expected row,
// day id, share, price, till and station count is read from the bundle's files (manifest.json,
// days.json, index.json); no decision, day id or time is written here but the visitor's own
// decisions, seeded at the furthest step 4.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

/** The visitor's decisions: a full board whose lowest price is under a ride's cost. */
const YOURS: Readonly<Record<string, string>> = { d1: '0p5', d2: '0p5', d3: 'yes', d4: '3' };

/** The decisions' names on S-6 (en.ts `board.{id}.name`). */
const NAMES: Readonly<Record<string, string>> = {
  d1: 'Worth of a rider',
  d2: 'Lowest price',
  d3: 'Reward for bikes brought back',
  d4: 'Trips shown',
};
/** The same in a sentence (en.ts `board.{id}.the`). */
const THE: Readonly<Record<string, string>> = {
  d1: 'the worth of a rider',
  d2: 'the lowest price',
  d3: 'the reward for bikes brought back',
  d4: 'the trips shown',
};

interface Figure {
  readonly value: number | null;
  readonly rule?: string | null;
}
type ByMode = Readonly<Record<'pt_bike' | 'pt_only' | 'car', Figure>>;
interface Day {
  readonly flat_day_id: string | null;
  readonly steps: readonly ({
    readonly stations_empty_end: Figure;
    readonly stations_full_end: Figure;
  } | null)[];
  readonly totals: {
    readonly riders_of_100: Figure;
    readonly share_of_100: ByMode;
    readonly mean_bike_price_chf: Figure;
    readonly till_chf: Figure;
  };
}
interface Manifest {
  readonly steps: readonly string[];
  readonly step_minutes: number;
  readonly reference_day_id: string;
  readonly extra_days: readonly { id: string; kind: string; label_key: string }[];
  readonly board: {
    readonly decisions: readonly { id: string; options: readonly { id: string }[] }[];
    readonly cells: readonly { day_id: string; options: Readonly<Record<string, string>> }[];
  };
}
interface IndexFile {
  readonly bundles: readonly Record<string, unknown>[];
  readonly default: string;
}

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

async function bundle(request: APIRequestContext) {
  const manifest = await json<Manifest>(request, `/play/${SAMPLE_BUNDLE}/manifest.json`);
  const { days } = await json<{ days: Readonly<Record<string, Day>> }>(
    request,
    `/play/${SAMPLE_BUNDLE}/days.json`,
  );
  const cellOf = (options: Readonly<Record<string, string>>) =>
    manifest.board.cells.find(
      (cell) =>
        Object.keys(cell.options).length === Object.keys(options).length &&
        Object.entries(options).every(([id, option]) => cell.options[id] === option),
    ) ?? null;
  const yours = cellOf(YOURS);
  if (yours === null) throw new Error('the sample board has no cell for the decisions');
  const flatDayId = days[yours.day_id]?.flat_day_id ?? '';
  /** The expected rows of a lever: flat, yours, then the other options held at yours. */
  const rows = (lever: string) => {
    const decision = manifest.board.decisions.find((item) => item.id === lever);
    const others = (decision?.options ?? [])
      .filter((option) => option.id !== YOURS[lever])
      .map((option) => {
        const cell = cellOf({ ...YOURS, [lever]: option.id });
        const id = cell !== null && cell.day_id in days ? cell.day_id : '';
        return { row: option.id, day: id };
      });
    return [{ row: 'flat', day: flatDayId }, { row: 'yours', day: yours.day_id }, ...others];
  };
  const riders = (id: string) => days[id]?.totals.riders_of_100.value ?? null;
  /** P-2's expected winner: the widest span of riders of 100, first on the board on ties. */
  const spans = manifest.board.decisions.map((decision) => {
    const values = rows(decision.id)
      .filter((item) => item.row !== 'flat' && item.day !== '')
      .map((item) => riders(item.day))
      .filter((value): value is number => value !== null);
    return { id: decision.id, min: Math.min(...values), max: Math.max(...values) };
  });
  const winner = [...spans].sort((a, b) => b.max - b.min - (a.max - a.min))[0];
  if (winner === undefined) throw new Error('no span');
  return { manifest, days, dayId: yours.day_id, flatDayId, rows, winner };
}
type Bundle = Awaited<ReturnType<typeof bundle>>;

function hhmm(time: string): string {
  return `${time.slice(0, 2)}:${time.slice(2)}`;
}

function stations(day: Day, steps: readonly string[]): (number | null)[] {
  return steps.map((_, at) => {
    const step = day.steps[at] ?? null;
    const empty = step?.stations_empty_end.value ?? null;
    const full = step?.stations_full_end.value ?? null;
    return empty === null || full === null ? null : empty + full;
  });
}

async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

async function openS6(
  page: Page,
  options: { p2?: string; prefs?: { lang: 'en' | 'fr'; largeText: boolean } } = {},
): Promise<void> {
  const predictions = options.p2 === undefined ? { p1: 30 } : { p1: 30, p2: options.p2 };
  await seed(page, {
    [PROGRESS_KEY]: JSON.stringify({ decisions: YOURS, predictions, pick0800: null, furthest: 4 }),
    ...(options.prefs === undefined ? {} : { [PREFS_KEY]: JSON.stringify(options.prefs) }),
  });
  await page.goto('/#/play/4');
}

async function answerP2(page: Page, name: string, see = 'See what the simulation gives') {
  await page.getByTestId('play-p2').getByRole('radio', { name }).check();
  await page.getByRole('button', { name: see }).click();
  await expect(page.getByTestId('play-p2-answer')).toBeVisible();
}

/** The lever's charts come in this order (checked by "four charts as drawn"). */
const CHARTS = { who: 0, price: 1, earn: 2, stations: 3 } as const;

function chart(page: Page, name: keyof typeof CHARTS): Locator {
  return page.getByTestId('play-chart').nth(CHARTS[name]);
}

/** A row of a chart by its `data-row`. */
async function rowIndex(scope: Locator, row: string): Promise<number> {
  const rows = await scope
    .getByTestId('play-compare-row')
    .evaluateAll((items) => items.map((item) => item.dataset.row ?? ''));
  return rows.indexOf(row);
}

async function shownRows(scope: Locator) {
  return scope
    .getByTestId('play-compare-row')
    .evaluateAll((items) =>
      items.map((item) => ({ row: item.dataset.row ?? '', day: item.dataset.day ?? '' })),
    );
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

test.describe('S-6 Compare by one lever', () => {
  test('rows per lever', async ({ page, request }) => {
    const data = await bundle(request);
    await openS6(page);
    await answerP2(page, NAMES[data.winner.id] ?? '');

    const answers: string[] = [];
    for (const decision of data.manifest.board.decisions) {
      await page
        .getByTestId('play-compare-by')
        .getByRole('radio', { name: NAMES[decision.id] ?? '' })
        .check();
      const who = chart(page, 'who');
      expect(await shownRows(who)).toEqual(data.rows(decision.id));
      expect(
        await who
          .getByTestId('play-compare-row')
          .evaluateAll((items) =>
            items.filter((item) => item.dataset.me === 'true').map((item) => item.dataset.row),
          ),
      ).toEqual(['yours']);
      await expect(page.getByTestId('play-held')).toContainText('Other decisions held at yours:');
      await expect(page.getByTestId('play-held')).toContainText(
        `The rows differ by ${THE[decision.id] ?? ''} only.`,
      );
      await expect(page.getByTestId('play-r2')).toHaveAttribute('data-lever', decision.id);
      answers.push((await who.getByTestId('play-chart-answer').textContent()) ?? '');
    }
    // The meaningful choice: two levers give different rows and different answer sentences.
    expect(new Set(answers).size).toBeGreaterThan(1);
  });

  test('four charts as drawn', async ({ page, request }) => {
    const data = await bundle(request);
    await openS6(page, { p2: data.winner.id });
    await expect(page.getByTestId('play-compare-by')).toBeVisible();
    const rows = data.rows('d1');

    await expect(page.getByTestId('play-chart')).toHaveCount(4);
    expect(
      await page
        .getByTestId('play-chart')
        .evaluateAll((items) => items.map((item) => item.dataset.chart)),
    ).toEqual(['who', 'price', 'earn', 'stations']);
    // Each chart's pill names the rule of the figure it draws, read from the visitor's day.
    const yours = data.days[data.dayId];
    const firstStep = yours?.steps.find((step) => step !== null);
    // Second pass (fix list item 15): the rounding of the shares is said in plain words, never
    // by its rule id; every other figure keeps its rule's name.
    const pill = (figure: Figure | undefined) => {
      const rule = (figure?.rule ?? '').split(' ')[0] ?? '';
      return rule === 'largest-remainder'
        ? 'SIMULATION · shares rounded to add up to 100'
        : `SIMULATION · rule ${rule}, provisional`;
    };
    for (const [name, title, figureOf] of [
      ['who', 'Who rides what?', yours?.totals.share_of_100.pt_bike],
      ['price', 'What does a traveller pay for the bike?', yours?.totals.mean_bike_price_chf],
      ['earn', 'What does the operator earn over the day?', yours?.totals.till_chf],
      ['stations', 'Do stations run empty or full through the day?', firstStep?.stations_empty_end],
    ] as const) {
      const figure = chart(page, name);
      await expect(figure).toHaveAttribute('role', 'figure');
      await expect(figure.getByRole('heading', { level: 3 })).toHaveText(title);
      await expect(figure.getByTestId('play-chart-answer')).not.toBeEmpty();
      await expect(figure).toContainText("Read in the model's code");
      await expect(figure).toContainText(pill(figureOf));
      // No legend to decode: every row names itself.
      expect(await shownRows(figure)).toEqual(rows);
    }

    // Who rides what: one stacked bar of 100 per row, from share_of_100.
    const who = chart(page, 'who');
    for (const row of rows.filter((item) => item.day !== '')) {
      const share = data.days[row.day]?.totals.share_of_100;
      const segments = who
        .getByTestId('play-compare-row')
        .nth(await rowIndex(who, row.row))
        .getByTestId('play-segment');
      expect(
        await segments.evaluateAll((items) => items.map((item) => Number(item.dataset.value))),
      ).toEqual([share?.pt_bike.value, share?.pt_only.value, share?.car.value]);
    }

    // What a traveller pays: bars from zero of the mean bike price, the flat price as a line.
    const price = chart(page, 'price');
    for (const row of rows.filter((item) => item.day !== '')) {
      await expect(
        price
          .getByTestId('play-compare-row')
          .nth(await rowIndex(price, row.row))
          .getByTestId('play-bar'),
      ).toHaveAttribute('data-value', String(data.days[row.day]?.totals.mean_bike_price_chf.value));
    }
    await expect(price).toContainText('Dashed line: today, CHF 2 per ride up to 30 min');
    await expect(price).toContainText(/(−|\+)CHF \d+\.\d{2}, (less|more)|same/);

    // What the operator earns: bars of the till, the difference to the flat day written.
    const earn = chart(page, 'earn');
    for (const row of rows.filter((item) => item.day !== '')) {
      await expect(
        earn
          .getByTestId('play-compare-row')
          .nth(await rowIndex(earn, row.row))
          .getByTestId('play-bar'),
      ).toHaveAttribute('data-value', String(data.days[row.day]?.totals.till_chf.value));
    }
    // Second pass (fix list item 15): the day is named as S-5's clock runs it, from its first
    // step to the end of its last one (it named the last step's start: 18:00 against 19:00).
    const first = data.manifest.steps[0] ?? '0000';
    const endMinutes =
      Number(first.slice(0, 2)) * 60 +
      Number(first.slice(2)) +
      data.manifest.steps.length * data.manifest.step_minutes;
    const end = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}${String(endMinutes % 60).padStart(2, '0')}`;
    await expect(earn).toContainText(`${hhmm(first)}–${hhmm(end)}`);

    // Stations: one step line per row of empty + full per step, never summed, on one scale.
    const series = chart(page, 'stations').getByTestId('play-station-series');
    const drawn = await series.evaluateAll((items) =>
      items.map((item) => ({ values: item.dataset.values ?? '', top: item.dataset.top ?? '' })),
    );
    const expected = rows
      .filter((item) => item.day !== '')
      .map((item) => {
        const day = data.days[item.day];
        return day === undefined ? [] : stations(day, data.manifest.steps);
      });
    expect(drawn.map((item) => item.values)).toEqual(
      expected.map((values) =>
        values.map((value) => (value === null ? '' : String(value))).join(','),
      ),
    );
    const top = Math.max(...expected.flat().filter((value): value is number => value !== null));
    expect(new Set(drawn.map((item) => item.top))).toEqual(new Set([String(top)]));
    const most = chart(page, 'stations').getByTestId('play-station-most');
    const yoursSeries = expected[1] ?? [];
    const high = Math.max(...yoursSeries.filter((value): value is number => value !== null));
    const at = yoursSeries.indexOf(high);
    await expect(most.nth(1)).toHaveText(
      `most: ${String(high)} at ${hhmm(data.manifest.steps[at] ?? '')}`,
    );
  });

  test('city cards and Go deeper', async ({ page, request }) => {
    const data = await bundle(request);
    await openS6(page, { p2: data.winner.id });
    const cards = data.manifest.extra_days.filter((extra) => extra.kind === 'city_card');
    const shown = page.getByTestId('play-city-card');

    await expect(shown).toHaveCount(cards.length);
    expect(await shown.evaluateAll((items) => items.map((item) => item.dataset.day))).toEqual(
      cards.map((card) => card.id),
    );
    // No scenario-2 bundle pairs with the sample: no integrated-ticket card.
    await expect(page.getByText('An integrated ticket')).toHaveCount(0);
    const card = shown.first();
    await expect(card).toContainText("Shown on the model's default setting, not on yours.");
    await card.getByRole('button', { name: 'Open its charts →' }).click();
    const charts = page.getByTestId('play-city-charts');
    expect(await shownRows(charts.getByTestId('play-chart').first())).toEqual([
      { row: 'reference', day: data.manifest.reference_day_id },
      { row: 'city', day: cards[0]?.id ?? '' },
    ]);
    const n = data.days[cards[0]?.id ?? '']?.totals.share_of_100.pt_bike.value;
    const n0 = data.days[data.manifest.reference_day_id]?.totals.share_of_100.pt_bike.value;
    await expect(page.getByTestId('play-city-answer')).toContainText(
      `${String(n)} of 100 on bike + public transport, against ${String(n0)} on the reference setting.`,
    );

    // Go deeper: riders against profit, one dot per day one decision away, and the full table.
    const deeper = page.getByTestId('play-deeper');
    await deeper.getByText('Go deeper: riders against profit, and all the numbers').click();
    const expectedDots = [
      ...new Set([
        data.flatDayId,
        data.dayId,
        ...data.manifest.board.decisions.flatMap((decision) =>
          data
            .rows(decision.id)
            .filter((item) => item.row !== 'flat' && item.row !== 'yours' && item.day !== '')
            .map((item) => item.day),
        ),
      ]),
    ];
    const dots = deeper.getByTestId('play-deeper-dot');
    await expect(dots.first()).toBeVisible();
    expect(await dots.evaluateAll((items) => items.map((item) => item.dataset.day))).toEqual(
      expectedDots,
    );
    // Fix list item 7: days that tie for the most riders are counted or named, none crowned, so
    // the sentence may open on "Most riders" (it always read "… the most riders …").
    const answer = page.getByTestId('play-deeper-answer');
    await expect(answer).toContainText(/most riders/i);
    const riders = expectedDots.map((id) => data.days[id]?.totals.riders_of_100.value ?? null);
    const most = Math.max(...riders.filter((value) => value !== null));
    const tied = riders.filter((value) => value === most).length;
    await expect(answer).toContainText(`${String(most)} of 100`);
    if (tied > 3) {
      await expect(answer).toContainText(
        `Most riders: ${String(most)} of 100, the same on ${String(tied)} of the ${String(expectedDots.length)} days.`,
      );
    }
    const table = page.getByTestId('play-deeper-table');
    const body = await table
      .getByRole('row')
      .evaluateAll((items) =>
        items
          .filter((item) => item.dataset.kind !== undefined)
          .map((item) => ({ kind: item.dataset.kind ?? '', day: item.dataset.day ?? '' })),
      );
    expect(body).toHaveLength(expectedDots.length + 1 + cards.length);
    expect(body.map((item) => item.day)).toEqual([
      ...expectedDots,
      data.manifest.reference_day_id,
      ...cards.map((item) => item.id),
    ]);
    expect(body.find((item) => item.kind === 'reference')?.day).toBe(
      data.manifest.reference_day_id,
    );
  });

  test('city cards · an integrated-ticket card with a scenario-2 bundle', async ({
    page,
    request,
  }) => {
    const data = await bundle(request);
    // Second pass: the card is offered once the scenario-2 bundle has loaded (a bundle the
    // loader refuses is offered nowhere), so the index that pairs one with the sample is the
    // scenario-2 fixture's, which serves that bundle; the sample stays the bundle on screen.
    const fixture = playFixtureFiles('scenario-2');
    const paired = JSON.parse(fixture.get('index.json') ?? '{}') as IndexFile;
    await usePlayFixture(page, 'scenario-2');
    await page.route('**/play/index.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ ...paired, default: SAMPLE_BUNDLE }),
      }),
    );
    await openS6(page, { p2: data.winner.id });

    const shown = page.getByTestId('play-city-card');
    const cards = data.manifest.extra_days.filter((extra) => extra.kind === 'city_card');
    await expect(shown).toHaveCount(cards.length + 1);
    await expect(shown.last()).toContainText('An integrated ticket');
    await expect(shown.last()).not.toContainText('Coming when its results exist.');
  });
});

/** The p3-5 checks (UX-SPEC § S-6): five seconds, keyboard alone, the meaningful choice. */
async function checks(
  page: Page,
  request: APIRequestContext,
  viewport: { width: number; height: number },
): Promise<Bundle> {
  const data = await bundle(request);
  await page.setViewportSize(viewport);
  await openS6(page);

  // Five-second test: the step's heading and P-2's question are on screen as it opens.
  await expect(
    page.getByRole('heading', { level: 1, name: 'Compare: your day against the other choices' }),
  ).toBeInViewport();
  const question = page.getByRole('heading', {
    name: 'Which of your decisions moved the number of riders most?',
  });
  await expect(question).toBeVisible();
  await question.scrollIntoViewIfNeeded();
  await expect(question).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Next: what it means →' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );

  // Keyboard alone: focus P-2's first choice, arrows choose, Tab to the button, Enter answers.
  const choices = page.getByTestId('play-p2').getByRole('radio');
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
  const answer = page.getByTestId('play-p2-answer');
  await expect(answer).toContainText(
    `from ${String(data.winner.min)} to ${String(data.winner.max)} of 100.`,
  );

  // The meaningful choice: another answer gives the other tone.
  const first = (await answer.textContent()) ?? '';
  const other = data.manifest.board.decisions.find((item) => item.id !== data.winner.id);
  await page
    .getByTestId('play-p2')
    .getByRole('radio', { name: NAMES[other?.id ?? ''] ?? '' })
    .check();
  await see.click();
  await expect(answer).not.toHaveText(first);
  await expect(answer).toContainText('The simulation gives something else.');
  await page
    .getByTestId('play-p2')
    .getByRole('radio', { name: NAMES[data.winner.id] ?? '' })
    .check();
  await see.click();
  await expect(answer).toContainText('Close to what the simulation gives.');

  // Below 980 px the map is on top and the card below it.
  const map = await page.getByTestId('play-map').boundingBox();
  const card = await page
    .getByRole('region', { name: 'Compare: your day against the other choices' })
    .boundingBox();
  if (map === null || card === null) throw new Error('the stage is not drawn');
  if (viewport.width < 980) expect(map.y).toBeLessThan(card.y);
  else expect(map.x).toBeGreaterThan(card.x);
  await expect(page.getByTestId('play-map')).toHaveAttribute('data-row', 'yours');
  return data;
}

test.describe('S-6 checks', () => {
  test('p3-5 checks · 1440 px', async ({ page, request }) => {
    await checks(page, request, AT_1440);
    await expectNoPageScroll(page);
    // Aa at 20 px in 1440 × 900: the root is 20 px and the page does not scroll.
    await page.getByRole('button', { name: 'Aa' }).click();
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');
    await expectNoPageScroll(page);
    await page.getByRole('button', { name: 'Next: what it means →' }).click();
    await expect(page).toHaveURL(/#\/play\/5$/);
  });

  test('p3-5 checks · 1024 px', async ({ page, request }) => {
    await checks(page, request, AT_1024);
    await expectNoPageScroll(page);
    await expect(page.getByTestId('play-compare-by')).toBeVisible();
  });

  test('p3-5 checks · 390 px', async ({ page, request }) => {
    await checks(page, request, AT_390);
    // The card scrolls on its own below the map: Compare by is reached by scrolling the card.
    const by = page.getByTestId('play-compare-by');
    await by.scrollIntoViewIfNeeded();
    await expect(by).toBeInViewport();
  });

  test('p3-5 checks · reduced motion', async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const data = await bundle(request);
    await openS6(page, { p2: data.winner.id });
    await expect(page.getByTestId('play-chart')).toHaveCount(4);
    const transitions = await page
      .getByTestId('play-chart')
      .first()
      .evaluate((item) => getComputedStyle(item).transitionDuration);
    expect(transitions).toMatch(/^0s/);
    // The map's row picker changes the map at once.
    const picker = page.getByTestId('play-map-rows');
    await picker.getByRole('radio').first().check();
    await expect(page.getByTestId('play-map')).toHaveAttribute('data-row', 'flat');
  });

  test('p3-5 checks · French', async ({ page, request }) => {
    const data = await bundle(request);
    await openS6(page, { prefs: { lang: 'fr', largeText: false } });
    await expect(
      page.getByRole('heading', {
        name: 'Laquelle de vos décisions a le plus changé le nombre de voyageurs à vélo avec les transports publics ?',
      }),
    ).toBeVisible();
    await answerP2(page, "La valeur d'un voyageur", 'Voir ce que donne la simulation');
    await expect(page.getByTestId('play-p2-answer')).toContainText('Vous avez dit');
    await expect(page.getByTestId('play-p2-answer')).toContainText(
      `de ${String(data.winner.min)} à ${String(data.winner.max)} sur 100.`,
    );
    await expect(page.getByTestId('play-compare-by')).toContainText('Comparer selon :');
    await expect(chart(page, 'who').getByRole('heading', { level: 3 })).toHaveText(
      'Qui prend quoi ?',
    );
    await expect(page.getByText('Et si la ville…')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Suivant : ce que cela veut dire →' }),
    ).toBeVisible();
  });
});
