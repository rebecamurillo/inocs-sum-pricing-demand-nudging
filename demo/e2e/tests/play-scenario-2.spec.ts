import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE, playFixtureFiles, usePlayFixture } from '../support/play-fixtures';

// Scenario 2 in Play (story p5-2, AC-10): absent on the committed index; with the `scenario-2`
// test bundle, the switch "A working day | An integrated ticket" on S-5 and S-6, the live S-6
// city card and S-7's "Play again with an integrated ticket"; nothing for an unpaired or foreign
// scenario-2 bundle. The bundle ids are read from the fixture's index.json; no number is written
// here but the visitor's own decisions.

const PREFS_KEY = 'play.v1.prefs';
const progressKey = (bundle: string) => `play.v1.${bundle}`;

/** The visitor's decisions: a full board whose lowest price is under a ride's cost. */
const YOURS: Readonly<Record<string, string>> = { d1: '0p5', d2: '0p5', d3: 'yes', d4: '3' };
const PROGRESS = {
  decisions: YOURS,
  predictions: { p1: 30, p2: 'd2', p3: 'some' },
  pick0800: null,
  furthest: 5,
};

/** Words of scenario 2 that no screen shows without its bundle (UX-SPEC § Scenario 2 state). */
const NAMED = /integrated ticket|billet combiné|scenario 2|scénario 2/i;
// The switch's own labels, as written: S-3's "{city}, a working day" is another title.
const SWITCH_WORDS = /A working day|Une journée de travail/;

interface IndexEntry {
  readonly id: string;
  readonly scenario?: number;
  readonly pairs_with?: string | null;
  readonly board_hash?: string;
}
interface IndexFile {
  readonly bundles: readonly IndexEntry[];
  readonly default: string;
}
interface Figure {
  readonly value: number | null;
}
/** What the fare test reads of the fixture's manifest. */
interface FareManifest {
  readonly bundle_id: string;
  readonly steps: readonly string[];
  readonly stops: readonly { readonly kind: string; readonly time: string }[];
  readonly city: {
    readonly pt_fare_chf: Figure;
    readonly pt_fare_intermodal_chf?: Figure | null;
  };
  readonly board: {
    readonly cells: readonly {
      readonly day_id: string;
      readonly options: Readonly<Record<string, string>>;
    }[];
  };
}
interface FarePairs {
  readonly traveller: {
    readonly days: Readonly<
      Record<
        string,
        Readonly<
          Record<string, { readonly offers: readonly { status: string; bike_price_chf: Figure }[] }>
        >
      >
    >;
  };
}

async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
    for (const [key, item] of Object.entries(stored)) localStorage.setItem(key, item);
    sessionStorage.setItem('play-e2e-seeded', '1');
  }, values);
}

/** Changes the hash in the loaded page: one page per test, no reload. */
async function open(page: Page, hash: string): Promise<void> {
  await page.evaluate((value) => {
    window.location.hash = value;
  }, hash);
}

async function stepReady(page: Page, step: number): Promise<void> {
  // The shell names the step it shows: the heading of the step left cannot satisfy this wait
  // (p5 retrospective V1), so what follows reads the new step.
  await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', String(step));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (step === 5) await expect(page.getByTestId('play-debrief-ticket')).toBeVisible();
  if (step === 4) await expect(page.getByTestId('play-p2-answer')).toBeVisible();
}

async function expectNoScenario2(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toMatch(NAMED);
  expect(text).not.toMatch(SWITCH_WORDS);
  await expect(page.getByTestId('play-scenario-switch')).toHaveCount(0);
  await expect(page.getByTestId('play-debrief-integrated')).toHaveCount(0);
}

async function committedIndex(request: APIRequestContext): Promise<IndexFile> {
  const response = await request.get('/play/index.json');
  expect(response.ok()).toBe(true);
  return (await response.json()) as IndexFile;
}

test.describe('Scenario 2 in Play (p5-2)', () => {
  test('absent without its bundle', async ({ page, request }) => {
    const index = await committedIndex(request);
    // The committed state: the sample alone, scenario 1, paired with nothing.
    expect(index.bundles.map((entry) => [entry.id, entry.scenario, entry.pairs_with])).toEqual([
      [SAMPLE_BUNDLE, 1, null],
    ]);
    await seed(page, {
      [progressKey(SAMPLE_BUNDLE)]: JSON.stringify(PROGRESS),
      [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: false }),
    });
    await page.goto('/#/');

    for (const lang of ['EN', 'FR'] as const) {
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoScenario2(page);
      await open(page, '#/play');
      await expect(page.getByTestId('play-root')).toHaveAttribute('data-screen', 'entry');
      await expectNoScenario2(page);
      for (const step of [1, 2, 3, 4, 5]) {
        await open(page, `#/play/${String(step)}`);
        await stepReady(page, step);
        await expectNoScenario2(page);
      }
      if (lang === 'EN') {
        await page
          .getByRole('group', { name: 'Language' })
          .getByRole('button', { name: 'FR' })
          .click();
        await open(page, '#/');
      }
    }
  });

  test('switch with its bundle', async ({ page }) => {
    const index = JSON.parse(playFixtureFiles('scenario-2').get('index.json') ?? '{}') as IndexFile;
    const scenario2 = index.bundles.find((entry) => entry.scenario === 2);
    if (scenario2 === undefined) throw new Error('the fixture lists no scenario-2 bundle');
    expect(scenario2.pairs_with).toBe(SAMPLE_BUNDLE);
    expect(index.default).toBe(scenario2.id);
    const requested: string[] = [];
    page.on('request', (item) => {
      requested.push(new URL(item.url()).pathname);
    });
    await usePlayFixture(page, 'scenario-2');
    await seed(page, {
      [progressKey(scenario2.id)]: JSON.stringify(PROGRESS),
      [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: false }),
    });
    await page.goto('/#/play/4');
    await stepReady(page, 4);

    const group = page.getByRole('radiogroup', { name: 'Scenario' });
    const working = group.getByRole('radio', { name: 'A working day' });
    const integrated = group.getByRole('radio', { name: 'An integrated ticket' });
    const onScreen = page.getByTestId('play-scenario-switch');
    await expect(onScreen).toHaveAttribute('data-bundle', scenario2.id);
    await expect(integrated).toBeChecked();
    const heading = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';
    const ticket = (await page.getByTestId('ticket').textContent()) ?? '';
    const answer = (await page.getByTestId('play-p2-answer').textContent()) ?? '';
    // On the scenario-2 bundle no card offers the integrated ticket: it is on screen.
    await expect(page.getByTestId('play-city-card').getByText('An integrated ticket')).toHaveCount(
      0,
    );

    // The way back to the sample: its own files, the same decisions, headline and companions.
    await working.click();
    await expect(onScreen).toHaveAttribute('data-bundle', SAMPLE_BUNDLE);
    await expect(working).toBeChecked();
    expect(requested).toContain(`/play/${SAMPLE_BUNDLE}/manifest.json`);
    expect(requested).toContain(`/play/${scenario2.id}/manifest.json`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(page.getByTestId('ticket')).toHaveText(ticket);
    await expect(page.getByTestId('play-p2-answer')).toHaveText(answer);
    expect(page.url()).toMatch(/#\/play\/4$/);
    const copied = await page.evaluate(
      (key) => localStorage.getItem(key),
      progressKey(SAMPLE_BUNDLE),
    );
    expect(JSON.parse(copied ?? '{}')).toEqual(PROGRESS);
    const card = page.getByTestId('play-city-card').filter({ hasText: 'An integrated ticket' });
    await expect(card).toHaveCount(1);
    await expect(card).not.toContainText('Coming when its results exist.');

    // Forward again, then on S-5: the same switch, back to the sample.
    await integrated.click();
    await expect(onScreen).toHaveAttribute('data-bundle', scenario2.id);
    await open(page, '#/play/3');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The day');
    await expect(onScreen).toHaveAttribute('data-bundle', scenario2.id);
    await expect(integrated).toBeChecked();
    await working.click();
    await expect(onScreen).toHaveAttribute('data-bundle', SAMPLE_BUNDLE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The day');
    await expect(page.getByRole('button', { name: '▶ Start the day' })).toBeVisible();

    // S-7 on the sample: "Play again with an integrated ticket", live.
    await open(page, '#/play/5');
    await stepReady(page, 5);
    const again = page
      .getByTestId('play-debrief-integrated')
      .getByRole('button', { name: 'Play again with an integrated ticket' });
    await expect(again).toBeEnabled();
    await expect(again).not.toHaveAttribute('aria-disabled');
    await expect(page.getByTestId('play-debrief-integrated')).not.toContainText(
      'Coming when its results exist.',
    );

    // The three labels in French.
    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'FR' }).click();
    await expect(
      page.getByRole('button', { name: 'Rejouer avec un billet combiné' }),
    ).toBeEnabled();
    await open(page, '#/play/4');
    const groupFr = page.getByRole('radiogroup', { name: 'Scénario' });
    await expect(groupFr.getByRole('radio', { name: 'Une journée de travail' })).toBeChecked();
    await expect(groupFr.getByRole('radio', { name: 'Un billet combiné' })).not.toBeChecked();

    // Play again in the integrated ticket: its progress goes, the sample's stays.
    await open(page, '#/play/5');
    await page.getByRole('button', { name: 'Rejouer avec un billet combiné' }).click();
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-screen', 'entry');
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), progressKey(scenario2.id)))
      .toBeNull();
    await page.getByRole('link', { name: 'Commencer' }).click();
    await expect
      .poll(async () => {
        const stored = await page.evaluate(
          (key) => localStorage.getItem(key),
          progressKey(scenario2.id),
        );
        return (JSON.parse(stored ?? '{}') as { furthest?: number }).furthest;
      })
      .toBe(1);
    expect(
      JSON.parse(
        (await page.evaluate((key) => localStorage.getItem(key), progressKey(SAMPLE_BUNDLE))) ??
          '{}',
      ),
    ).toEqual(PROGRESS);
  });

  // p5 retrospective B1–B3: on a scenario-2 bundle a bike + public transport trip pays the
  // integrated fare. The fares are read from the fixture's manifest, the trip from pairs.json.
  test('S-5 "You pay" adds the integrated fare, not the plain one', async ({ page, request }) => {
    const files = playFixtureFiles('scenario-2');
    const manifest = JSON.parse(files.get('manifest.json') ?? '{}') as FareManifest;
    const integrated = manifest.city.pt_fare_intermodal_chf?.value ?? null;
    const plain = manifest.city.pt_fare_chf.value;
    if (integrated === null || plain === null) throw new Error('the fixture has no fares');
    expect(integrated).not.toBe(plain);
    const decisions = { d1: '0', d2: '0', d3: 'no', d4: '1' };
    const cell = manifest.board.cells.find((item) =>
      Object.entries(decisions).every(([id, option]) => item.options[id] === option),
    );
    const stop = manifest.stops.find((item) => item.kind === 'traveller');
    if (cell === undefined || stop === undefined) throw new Error('no cell or traveller stop');
    const response = await request.get(`/play/${SAMPLE_BUNDLE}/pairs.json`);
    const pairs = (await response.json()) as FarePairs;
    const offer = pairs.traveller.days[cell.day_id]?.[stop.time]?.offers.find(
      (item) => item.status === 'carried',
    );
    const q = offer?.bike_price_chf.value ?? null;
    if (q === null) throw new Error('no carried trip at the traveller stop');
    const chf = (value: number) => `CHF ${value.toFixed(2)}`;

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await usePlayFixture(page, 'scenario-2');
    await seed(page, {
      [progressKey(manifest.bundle_id)]: JSON.stringify({
        decisions,
        predictions: { p1: 30 },
        pick0800: null,
        furthest: 3,
      }),
      [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: false }),
    });
    await page.goto('/#/play/3');
    await stepReady(page, 3);
    await expect(page.getByTestId('play-scenario-switch')).toHaveAttribute(
      'data-bundle',
      manifest.bundle_id,
    );
    await page.getByRole('button', { name: '▶ Start the day' }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    // Under reduced motion → steps onto the traveller stop and opens it.
    for (let at = 0; at < manifest.steps.indexOf(stop.time); at += 1) {
      await page.keyboard.press('ArrowRight');
    }
    const panel = page.getByTestId('play-stop');
    await expect(panel).toHaveAttribute('data-kind', 'traveller');

    const option = panel.getByTestId('play-menu-option').first();
    await expect(option).toContainText(`bike + ticket ${chf(integrated)}`);
    // Public transport alone keeps the plain fare.
    await expect(panel.getByTestId('play-menu-other').first()).toContainText(chf(plain));
    await option.click();
    await panel.getByRole('button', { name: 'Take this trip' }).click();
    const consequence = panel.getByTestId('play-consequence');
    await expect(consequence).toContainText(
      `You pay ${chf(q + integrated)} in all (bike ${chf(q)} + ticket ${chf(integrated)};`,
    );
    await expect(consequence).toContainText(`Public transport alone: ${chf(plain)},`);
    await expect(consequence).not.toContainText(`ticket ${chf(plain)}`);
  });

  // p5 retrospective B6: a bundle offered as "An integrated ticket" must carry its fare.
  test('scenario-2 bundle without an integrated fare is refused', async ({ page }) => {
    const files = playFixtureFiles('scenario-2');
    const manifest = JSON.parse(files.get('manifest.json') ?? '{}') as FareManifest;
    const bare = { ...manifest, city: { ...manifest.city, pt_fare_intermodal_chf: null } };
    await usePlayFixture(page, 'scenario-2');
    await page.route(`**/play/${manifest.bundle_id}/manifest.json`, (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(bare) }),
    );
    await seed(page, { [progressKey(manifest.bundle_id)]: JSON.stringify(PROGRESS) });
    await page.goto('/#/play/4');

    await expect(page.getByRole('alert')).toContainText(
      'Play could not load its results. Try again.',
    );
    await expect(page.getByTestId('play-p2-answer')).toHaveCount(0);
    await expect(page.getByTestId('play-scenario-switch')).toHaveCount(0);
  });

  test('switch by keyboard', async ({ page }) => {
    // The fixture's default is its scenario-2 bundle, paired with the sample.
    const scenario2 = `${SAMPLE_BUNDLE}-scenario-2`;
    await usePlayFixture(page, 'scenario-2');
    await seed(page, {
      [progressKey(scenario2)]: JSON.stringify(PROGRESS),
      [PREFS_KEY]: JSON.stringify({ lang: 'en', largeText: false }),
    });
    await page.goto('/#/play/4');
    await stepReady(page, 4);
    const onScreen = page.getByTestId('play-scenario-switch');
    const group = page.getByRole('radiogroup', { name: 'Scenario' });
    const working = group.getByRole('radio', { name: 'A working day' });
    const integrated = group.getByRole('radio', { name: 'An integrated ticket' });
    await expect(onScreen).toHaveAttribute('data-bundle', scenario2);

    // Arrow keys move between the two radios and switch the bundle; the step stays.
    await integrated.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(onScreen).toHaveAttribute('data-bundle', SAMPLE_BUNDLE);
    await expect(working).toBeChecked();
    await working.focus();
    await page.keyboard.press('ArrowRight');
    await expect(onScreen).toHaveAttribute('data-bundle', scenario2);
    await expect(integrated).toBeChecked();
    expect(page.url()).toMatch(/#\/play\/4$/);
    await expect(page.getByTestId('play-p2-answer')).toBeVisible();
  });

  test('unpaired scenario-2 bundle is not offered', async ({ page, request }) => {
    const index = await committedIndex(request);
    const sample = index.bundles.find((entry) => entry.id === SAMPLE_BUNDLE);
    if (sample === undefined) throw new Error('the committed index lists no sample');
    const unpaired: IndexFile = {
      ...index,
      bundles: [
        ...index.bundles,
        { ...sample, id: `${SAMPLE_BUNDLE}-lone`, scenario: 2, pairs_with: null },
        { ...sample, id: `${SAMPLE_BUNDLE}-foreign`, scenario: 2, pairs_with: 'another-bundle' },
        {
          ...sample,
          id: `${SAMPLE_BUNDLE}-other-board`,
          scenario: 2,
          pairs_with: SAMPLE_BUNDLE,
          board_hash: `${sample.board_hash ?? ''}0`,
        },
      ],
    };
    await page.route('**/play/index.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(unpaired) }),
    );
    await seed(page, { [progressKey(SAMPLE_BUNDLE)]: JSON.stringify(PROGRESS) });
    expect(unpaired.bundles.filter((entry) => entry.scenario === 2)).toHaveLength(3);
    await page.goto('/#/play/3');

    for (const step of [3, 4, 5]) {
      await open(page, `#/play/${String(step)}`);
      await stepReady(page, step);
      await expectNoScenario2(page);
    }
  });
});
