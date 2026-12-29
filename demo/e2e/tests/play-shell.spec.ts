import { expect, test, type Page } from '@playwright/test';

// Play's shell and S-2 (story p3-1) on the committed sample bundle the e2e stack's nginx serves
// under /play. Play reads no API, so these scenarios need none of the fakes' controls.

const BUNDLE = 'sample-9266f0eb36a5';
const PROGRESS_KEY = `play.v1.${BUNDLE}`;
const PREFS_KEY = 'play.v1.prefs';

const AT_1440 = { width: 1440, height: 900 };
const AT_1024 = { width: 1024, height: 768 };
const AT_390 = { width: 390, height: 844 };

// Home's title was reworded as an aim (fix list item 21).
const HOME_HEADING =
  'Bike prices per trip: research on bringing more travellers to bike and public transport.';
const HOME_HEADING_FR =
  'Des prix de vélo par trajet : une recherche pour amener plus de voyageurs au vélo et au transport public.';
const S2_HEADING = 'You run the shared bikes of a city, with its public transport.';
const S2_HEADING_FR = "Vous gérez les vélos partagés d'une ville, avec ses transports publics.";

const STEP_NAMES = ['The city today', 'Your decisions', 'The day', 'Compare', 'What it means'];
const STEP_HEADINGS = [
  'Step 1 · The city today',
  'Your decisions, as the operator',
  'The day',
  'Compare: your day against the other choices',
  'What it means',
];
const GUARDS = {
  2: 'Read the city first, or skip to your decisions',
  3: 'Take your decisions and your prediction first',
  4: 'Watch the day to its end first',
  5: 'Compare first',
} as const;
const GUARDS_FR = {
  2: "Lisez d'abord la ville, ou passez à vos décisions",
  3: "Prenez d'abord vos décisions et votre prédiction",
  4: "Regardez d'abord la journée jusqu'au bout",
  5: "Comparez d'abord",
} as const;

const SIMULATION_PILL = 'Sample data · SIMULATION · rule balanced-score, provisional';
const SIMULATION_PILL_FR = "Données d'exemple · SIMULATION · règle balanced-score, provisoire";
const LOAD_FAILED = 'Play could not load its results. Try again.';

const S2_TEXTS = [
  'Play · simulated data for Geneva',
  'First see the city as it is today; then decide; then watch the day.',
  'Five steps, about 10 minutes:',
  "Each hour is priced on its own; the stations start each hour as the last one left them (demonstrator's simulation).",
  "Every number in Play says where it comes from: the pricing model, a SIMULATION by the demonstrator, a value set in the Lab, the PhD committee report, August 2025, a reading of the model's code, or a real-world source.",
  'The centre of Geneva, 1 km around Fake stop H1-3',
  'Based on the PhD committee report of August 2025; to be reviewed against the latest research paper.',
];
const S2_TEXTS_FR = [
  'Jouer · données simulées pour Geneva',
  "Voyez d'abord la ville telle qu'elle est aujourd'hui ; puis décidez ; puis regardez la journée.",
  'Cinq étapes, environ 10 minutes :',
  'Chaque heure est tarifée seule ; les stations commencent chaque heure comme la précédente les a laissées (simulation du démonstrateur).',
  // Second pass (French pairs): the game is "Jouer" in French, as its title bar says.
  "Chaque nombre de Jouer dit d'où il vient : le modèle de tarification, une SIMULATION du démonstrateur, une valeur définie dans le Lab, le rapport au comité de thèse (août 2025), une lecture du code du modèle ou une source réelle.",
  'Le centre de Geneva, 1 km autour de Fake stop H1-3',
  "Fondé sur le rapport au comité de thèse d'août 2025 ; à revoir avec le dernier article de la recherche.",
];
// Second pass (fix list item 15, durations on S-2): a step's time carries its unit; "1:00"
// read as an hour.
const STEP_TIMES = ['1 min', '2 min', '1 min 30 s', '2 min', '3 min'];

function progressAt(furthest: number): string {
  return JSON.stringify({ decisions: {}, predictions: {}, pick0800: null, furthest });
}

/** Seeds the device's storage once, before the first page script runs (not on reloads). */
async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

async function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const { scroll, height } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scroll).toBeLessThanOrEqual(height);
}

function tracker(page: Page) {
  return page.getByRole('list', { name: 'Steps' });
}

function trackerItem(page: Page, n: number) {
  return tracker(page).getByRole('link', { name: new RegExp(STEP_NAMES[n - 1] ?? '') });
}

async function openS2(page: Page): Promise<void> {
  await page.goto('/#/play');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
}

async function expectChrome(page: Page, narrow: boolean): Promise<void> {
  await expect(page.getByRole('link', { name: '← Home' })).toHaveAttribute('href', '#/');
  await expect(page.getByText('Play · Prices per trip')).toBeVisible();
  await expect(page.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'FR' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute(
    'title',
    'Larger text for a large screen',
  );
  await expect(page.getByText('Sample data', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Funded by the European Union (placeholder)' }),
  ).toBeVisible();
  await expect(
    page.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
  ).toBeVisible();
  await expect(
    page.getByText('Simulated data for Geneva · no figure here is measured'),
  ).toBeVisible();
  if (narrow) {
    await expect(tracker(page)).toBeHidden();
    await expect(page.getByText('Step 2 of 5 · Your decisions')).toBeVisible();
  } else {
    await expect(tracker(page)).toBeVisible();
    await expect(tracker(page).getByRole('listitem')).toHaveCount(5);
    await expect(trackerItem(page, 2)).toHaveAttribute('aria-current', 'step');
    await expect(page.getByText('Step 2 of 5 · Your decisions')).toBeHidden();
  }
  // The ticket strip is the last element of the step card.
  const ticket = page.getByTestId('ticket');
  await expect(ticket).toBeVisible();
  expect(
    await ticket.evaluate((element) => element.parentElement?.lastElementChild === element),
  ).toBe(true);
  await expectNoPageScroll(page);
}

async function chromeAt(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await seed(page, { [PROGRESS_KEY]: progressAt(2) });
  await page.goto('/#/play/2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[1] ?? '');
  await expectChrome(page, viewport.width < 980);
  // S-2 keeps the chrome and the five-step tracker, without a ticket.
  await page.goto('/#/play');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
  await expect(tracker(page)).toBeVisible();
  await expect(page.getByText('Sample data', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
  ).toBeVisible();
  await expect(page.getByTestId('ticket')).toHaveCount(0);
  await expectNoPageScroll(page);
}

async function s2AsDrawn(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await openS2(page);
  for (const text of S2_TEXTS) await expect(page.getByText(text, { exact: true })).toBeVisible();
  const steps = page.getByRole('region', { name: S2_HEADING }).getByRole('listitem');
  await expect(steps).toHaveCount(5);
  for (const [at, name] of STEP_NAMES.entries()) {
    await expect(steps.nth(at)).toHaveText(`${name} · ${STEP_TIMES[at] ?? ''}`);
  }
  await expect(page.getByRole('link', { name: 'Start' })).toHaveAttribute('href', '#/play/1');
  await expect(page.getByRole('button', { name: 'Start again' })).toHaveCount(0);
  await expectNoPageScroll(page);

  // With progress: Continue at the furthest step, and Start again.
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key ?? '', value ?? '');
    },
    [PROGRESS_KEY, progressAt(3)],
  );
  await page.reload();
  await expect(page.getByRole('link', { name: 'Continue at step 3 · The day' })).toHaveAttribute(
    'href',
    '#/play/3',
  );
  await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start', exact: true })).toHaveCount(0);
}

async function p31Checks(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await openS2(page);
  // Five-second test: the headline is in the first viewport.
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  await expectNoPageScroll(page);

  // Keyboard alone: Tab reaches FR, Space uses it; Tab reaches Aa, Enter uses it; Enter on Start.
  const fr = page.getByRole('button', { name: 'FR' });
  for (
    let presses = 0;
    presses < 30 && !(await fr.evaluate((b) => b === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(fr).toBeFocused();
  await page.keyboard.press('Space');
  await expect(fr).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  const aa = page.getByRole('button', { name: 'Aa' });
  await expect(aa).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(aa).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(aa).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'EN' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'true');
  const start = page.getByRole('link', { name: 'Start' });
  for (
    let presses = 0;
    presses < 30 && !(await start.evaluate((a) => a === document.activeElement));
    presses += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(start).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/play\/1$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
  await expectNoPageScroll(page);
}

test.describe('Play shell', () => {
  test('Play shell · deep links land on the furthest allowed step', async ({ page }) => {
    // A first visit: step 1 is the furthest allowed.
    await page.goto('/#/play/4');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    await expect(page).toHaveURL(/#\/play\/1$/);

    for (const hash of ['#/play/0', '#/play/6', '#/play/later', '#/play?x']) {
      await page.goto(`/${hash}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(HOME_HEADING);
      expect(new URL(page.url()).hash).toBe(hash);
    }
  });

  test('Play shell · a deep link above the furthest step is replaced without a history entry', async ({
    page,
  }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(3) });
    await page.goto('/#/play/2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[1] ?? '');
    const entries = await page.evaluate(() => history.length);

    await page.evaluate(() => {
      location.hash = '#/play/5';
    });
    await expect(page).toHaveURL(/#\/play\/3$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[2] ?? '');
    // The hash change made one entry; the replacement by #/play/3 made none.
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
    await page.goBack();
    await expect(page).toHaveURL(/#\/play\/2$/);

    // Every step above the allowed range is greyed, its reason its title and shown on focus.
    for (const n of [4, 5] as const) {
      const item = trackerItem(page, n);
      await expect(item).toHaveAttribute('aria-disabled', 'true');
      await expect(item).toHaveAttribute('title', GUARDS[n]);
      await expect(item.getByText(GUARDS[n])).toBeHidden();
      await item.focus();
      await expect(item.getByText(GUARDS[n])).toBeVisible();
    }
    await expect(trackerItem(page, 3)).not.toHaveAttribute('aria-disabled');

    // A first visit locks 2 … 5 with their reasons, in English and in French.
    await page.evaluate((key) => {
      localStorage.removeItem(key);
    }, PROGRESS_KEY);
    await page.goto('/#/play/1');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    for (const n of [2, 3, 4, 5] as const) {
      await expect(trackerItem(page, n)).toHaveAttribute('title', GUARDS[n]);
    }
    await page.getByRole('button', { name: 'FR' }).click();
    const steps = page.getByRole('list', { name: 'Étapes' });
    for (const n of [2, 3, 4, 5] as const) {
      await expect(steps.getByRole('link').nth(n - 1)).toHaveAttribute('title', GUARDS_FR[n]);
    }
  });

  test('Play shell · chrome at 1440 px', async ({ page }) => {
    await chromeAt(page, AT_1440);
    await expect(
      page.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
    ).toBeVisible();
  });

  test('Play shell · chrome at 1024 px', async ({ page }) => {
    await chromeAt(page, AT_1024);
    await expect(
      page.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
    ).toBeVisible();
  });

  test('Play shell · chrome at 390 px', async ({ page }) => {
    await chromeAt(page, AT_390);
    await expect(
      page.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
    ).toBeVisible();
  });

  test('Play shell · sample pills', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(1) });
    await page.goto('/#/play/1');
    await expect(page.getByTestId('ticket').getByText(SIMULATION_PILL)).toBeVisible();
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(page.getByTestId('ticket').getByText(SIMULATION_PILL_FR)).toBeVisible();
    await expect(page.getByText("Données d'exemple", { exact: true })).toBeVisible();
  });

  test('Play shell · ticket strip and done-step tooltip', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(5) });
    for (const n of [1, 2, 3, 4]) {
      await page.goto(`/#/play/${String(n)}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[n - 1] ?? '');
      const ticket = page.getByTestId('ticket');
      // S-3 reads the flat day in one line; S-4 … S-6 the decisions in drawn order (story p3-2).
      await expect(ticket).toHaveText(
        n === 1
          ? `Your ticket:Today, flat CHF 2:31 of 100 bike + PT0 driveCHF 4,32610 stations at 08:00Your decisions: next${SIMULATION_PILL}`
          : `Your ticket:D2 —D1 —D3 —D4 —P-1 —Pick at 08:00 —P-2 —${SIMULATION_PILL}`,
      );
      expect(
        await ticket.evaluate((element) => element.parentElement?.lastElementChild === element),
      ).toBe(true);
    }
    // On step 4 every earlier step is done and titled with its conclusion.
    for (const n of [1, 2, 3]) {
      await expect(trackerItem(page, n)).toHaveAttribute(
        'title',
        `Done: ${STEP_NAMES[n - 1] ?? ''}`,
      );
    }
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(
      page.getByRole('list', { name: 'Étapes' }).getByRole('link').first(),
    ).toHaveAttribute('title', "Fait : La ville aujourd'hui");
    await page.goto('/#/play/5');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ce que cela veut dire');
    await expect(page.getByTestId('ticket')).toHaveCount(0);
  });

  test('Play shell · Play makes no API request', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => {
      requests.push(new URL(request.url()).pathname);
    });

    await openS2(page);
    await page.getByRole('link', { name: 'Start' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    await trackerItem(page, 1).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');

    const play = requests.filter((path) => path.startsWith('/play/'));
    expect(play.slice(0, 5)).toEqual([
      '/play/index.json',
      `/play/${BUNDLE}/manifest.json`,
      `/play/${BUNDLE}/city.json`,
      `/play/${BUNDLE}/days.json`,
      `/play/${BUNDLE}/day-flat.json`,
    ]);
    for (const file of [
      '/play/index.json',
      `/play/${BUNDLE}/manifest.json`,
      `/play/${BUNDLE}/city.json`,
      `/play/${BUNDLE}/days.json`,
      `/play/${BUNDLE}/day-flat.json`,
      `/play/${BUNDLE}/pairs.json`,
      `/play/${BUNDLE}/geometry.json`,
    ]) {
      expect(
        play.filter((path) => path === file),
        file,
      ).toHaveLength(1);
    }
    expect(requests.filter((path) => path.startsWith('/api'))).toEqual([]);
  });

  test('Play shell · load failure and retry', async ({ page }) => {
    // A network abort, then a document the schema refuses: each shows the card; Try again loads.
    await page.route(`**/play/${BUNDLE}/days.json`, (route) => route.abort());
    await page.goto('/#/play');
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

    await page.unroute(`**/play/${BUNDLE}/days.json`);
    await page.route(`**/play/${BUNDLE}/city.json`, (route) =>
      route.fulfill({ contentType: 'application/json', body: '{"hubs":"none"}' }),
    );
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();

    await page.unroute(`**/play/${BUNDLE}/city.json`);
    await page.getByRole('button', { name: 'FR' }).click();
    // Second pass (French pairs): "Jouer", the game's French name, in place of "Play".
    await expect(
      page.getByText("Jouer n'a pas pu charger ses résultats. Réessayez."),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING_FR);
  });

  test('Play shell · lazy file load failure', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(2) });
    await page.route(`**/play/${BUNDLE}/pairs.json`, (route) => route.abort());
    await page.goto('/#/play/1');
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(2));

    await page.unroute(`**/play/${BUNDLE}/pairs.json`);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(2));

    // An index whose default names a folder that is not there.
    await page.route('**/play/index.json', async (route) => {
      const response = await route.fetch();
      const index = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...index, default: 'missing-folder' } });
    });
    await page.reload();
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(2));
  });

  test('Play shell · lazy file load failure · geometry.json on S-3', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(2) });
    await page.route(`**/play/${BUNDLE}/geometry.json`, (route) => route.abort());
    await page.goto('/#/play/1');
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(2));

    await page.unroute(`**/play/${BUNDLE}/geometry.json`);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(2));
  });

  test("Play shell · lazy file load failure · the visitor's day file at Start the day", async ({
    page,
  }) => {
    const atDay = JSON.stringify({
      decisions: { d2: '0p5', d1: '8', d3: 'yes', d4: '3' },
      predictions: { p1: 30 },
      pick0800: null,
      furthest: 3,
    });
    await seed(page, { [PROGRESS_KEY]: atDay });
    // Every day-{id}.json but day-flat.json, which S-2 already read with the core files.
    const dayFile = /\/play\/[^/]+\/day-(?!flat\.json)[^/]+\.json$/;
    const requested: string[] = [];
    await page.route(dayFile, async (route) => {
      requested.push(new URL(route.request().url()).pathname);
      await route.abort();
    });
    await page.goto('/#/play/3');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[2] ?? '');
    expect(requested).toEqual([]);

    await page.getByRole('button', { name: '▶ Start the day' }).click();
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    expect(requested.length).toBeGreaterThan(0);
    expect(await stored(page, PROGRESS_KEY)).toBe(atDay);

    await page.unroute(dayFile);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[2] ?? '');
    expect(await stored(page, PROGRESS_KEY)).toBe(atDay);
  });

  test('Play shell · lazy file load failure · who-pays.json on S-7', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: progressAt(5) });
    await page.route(`**/play/${BUNDLE}/who-pays.json`, (route) => route.abort());
    // Compare (step 4) does not read who-pays.json.
    await page.goto('/#/play/4');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[3] ?? '');

    await page.goto('/#/play/5');
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(5));

    await page.unroute(`**/play/${BUNDLE}/who-pays.json`);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[4] ?? '');
    expect(await stored(page, PROGRESS_KEY)).toBe(progressAt(5));
  });

  test('Play shell · with no storage, progress lasts for the visit only', async ({ page }) => {
    // The browser refuses site storage: reading window.localStorage throws.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });
    await openS2(page);
    await page.getByRole('link', { name: 'Start' }).click();
    await expect(page).toHaveURL(/#\/play\/1$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    await page.getByRole('button', { name: 'FR' }).click();

    // In the same visit, the progress and the language are kept in memory.
    await page.evaluate(() => {
      window.location.hash = '#/play';
    });
    await expect(
      page.getByRole('link', { name: "Continuer à l'étape 1 · La ville aujourd'hui" }),
    ).toBeVisible();

    // A new visit starts afresh: nothing was stored.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
    await expect(page.getByRole('link', { name: 'Start' })).toBeVisible();
  });

  test('Play shell · reload keeps the step; Play again clears it', async ({ page }) => {
    await openS2(page);
    await page.getByRole('link', { name: 'Start' }).click();
    await expect(page).toHaveURL(/#\/play\/1$/);
    await page.getByRole('button', { name: 'FR' }).click();
    await page.getByRole('button', { name: 'Aa' }).click();

    await page.reload();
    await expect(page).toHaveURL(/#\/play\/1$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      "Étape 1 · La ville aujourd'hui",
    );
    await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse((await stored(page, PROGRESS_KEY)) ?? 'null')).toMatchObject({ furthest: 1 });

    await page.goto('/#/play');
    await expect(
      page.getByRole('link', { name: "Continuer à l'étape 1 · La ville aujourd'hui" }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Recommencer' }).click();
    await expect(page.getByRole('link', { name: 'Commencer' })).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBeNull();
    expect(JSON.parse((await stored(page, PREFS_KEY)) ?? 'null')).toEqual({
      lang: 'fr',
      largeText: true,
    });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING_FR);
    await expect(page.getByRole('link', { name: 'Commencer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Play shell · corrupt progress is dropped and Play starts at S-2', async ({ page }) => {
    await seed(page, { [PROGRESS_KEY]: '{"decisions":{"d9":"x"},"furthest":3}' });
    await page.goto('/#/play/3');
    await expect(page).toHaveURL(/#\/play\/1$/);
    await page.goto('/#/play');
    await expect(page.getByRole('link', { name: 'Start' })).toBeVisible();
    expect(await stored(page, PROGRESS_KEY)).toBeNull();
  });

  test('Play shell · French throughout S-2', async ({ page }) => {
    await openS2(page);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
    await page.getByRole('button', { name: 'FR' }).click();

    expect(await page.evaluate(() => document.documentElement.lang)).toBe('fr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING_FR);
    for (const text of S2_TEXTS_FR)
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    const steps = page.getByRole('region', { name: S2_HEADING_FR }).getByRole('listitem');
    for (const [at, name] of [
      "La ville aujourd'hui",
      'Vos décisions',
      'La journée',
      'Comparer',
      'Ce que cela veut dire',
    ].entries()) {
      await expect(steps.nth(at)).toHaveText(`${name} · ${STEP_TIMES[at] ?? ''}`);
    }
    await expect(page.getByRole('link', { name: 'Commencer' })).toBeVisible();
    await expect(page.getByRole('link', { name: '← Accueil' })).toBeVisible();
    await expect(page.getByText('Jouer · Des prix par trajet')).toBeVisible();
    await expect(page.getByText("Données d'exemple", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Financé par l'Union européenne dans le cadre d'Horizon Europe, projet SUM."),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: "Financé par l'Union européenne (provisoire)" }),
    ).toBeVisible();
    await expect(
      page.getByText("Données simulées pour Geneva · aucun chiffre ici n'est mesuré"),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute(
      'title',
      'Texte plus grand pour un grand écran',
    );
    for (const text of S2_TEXTS) await expect(page.getByText(text, { exact: true })).toHaveCount(0);

    // Home shares Play's language (p4-1, BR-13): leaving Play in French keeps Home in French;
    // the Lab gives English back.
    await page.getByRole('link', { name: '← Accueil' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HOME_HEADING_FR);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('fr');
    await page.goto('/#/play');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('fr');
    await page.goto('/#/lab');
    await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  });

  test('Play shell · S-2 as drawn at 1440 px', async ({ page }) => {
    await s2AsDrawn(page, AT_1440);
    await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  });

  test('Play shell · S-2 as drawn at 1024 px', async ({ page }) => {
    await s2AsDrawn(page, AT_1024);
    await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  });

  test('Play shell · S-2 as drawn at 390 px', async ({ page }) => {
    await s2AsDrawn(page, AT_390);
    await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  });

  test('Play shell · p3-1 checks · 1440 px', async ({ page }) => {
    await p31Checks(page, AT_1440);
    await expect(page).toHaveURL(/#\/play\/1$/);
  });

  test('Play shell · p3-1 checks · 1024 px', async ({ page }) => {
    await p31Checks(page, AT_1024);
    await expect(page).toHaveURL(/#\/play\/1$/);
  });

  test('Play shell · p3-1 checks · 390 px', async ({ page }) => {
    await p31Checks(page, AT_390);
    await expect(page).toHaveURL(/#\/play\/1$/);
  });

  test('Play shell · p3-1 checks · reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, { [PROGRESS_KEY]: progressAt(2) });
    await page.goto('/#/play/1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(STEP_HEADINGS[0] ?? '');
    const durations = async () =>
      Promise.all(
        [
          trackerItem(page, 1),
          trackerItem(page, 2),
          page.getByRole('button', { name: 'FR' }),
          page.getByRole('button', { name: 'Aa' }),
        ].map((locator) =>
          locator.evaluate((element) => getComputedStyle(element).transitionDuration),
        ),
      );
    for (const duration of await durations()) expect(duration).toMatch(/^0s(, 0s)*$/);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect((await durations()).some((duration) => duration !== '0s')).toBe(true);
  });

  test('Play shell · p3-1 checks · French', async ({ page }) => {
    // The meaningful choice: EN and FR give different S-3 headings.
    await openS2(page);
    await page.getByRole('link', { name: 'Start' }).click();
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(STEP_HEADINGS[0] ?? '');
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(heading).toHaveText("Étape 1 · La ville aujourd'hui");
    await expect(heading).not.toHaveText(STEP_HEADINGS[0] ?? '');
  });

  test('Play shell · p3-1 checks · headline in first viewport', async ({ page }) => {
    await page.setViewportSize(AT_1440);
    await seed(page, { [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: true }) });
    await openS2(page);
    await expect(page.getByRole('button', { name: 'Aa' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      await page.getByTestId('play-root').evaluate((root) => getComputedStyle(root).fontSize),
    ).toBe('20px');

    const box = (await page.getByRole('heading', { level: 1 }).boundingBox()) ?? {
      x: -1,
      y: -1,
      width: 0,
      height: 0,
    };
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(AT_1440.height);
    expect(box.x + box.width).toBeLessThanOrEqual(AT_1440.width);
    await expectNoPageScroll(page);
    await expect(page.getByRole('link', { name: 'Start' })).toBeVisible();
  });
});
