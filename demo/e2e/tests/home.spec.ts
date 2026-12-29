import type { Page } from '@playwright/test';
import { buildFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';
import { finishVersion, putShowcase, readShowcase } from '../support/pricing';

// Home (S-1, story p4-1). Play is built (p3) and BR-12 links the Play card to it: the scenarios
// that pinned the card disabled ("Coming after the proof of concept", "Play the game →") now
// assert the enabled "Play →" opening `#/play`; the showcase's stat tile is hidden, not removed
// (D-4), so the scenarios that read it now read the map and its legend.
//
// Design review of 2026-12-28 (fix list items 17 to 22), with the reason of each changed check:
// - no box beside the title unless a showcase is set or its read failed (17): the scenarios that
//   read the no-showcase text in the box now assert that there is no box;
// - "Play →" is the primary button and "Open the Lab →" the secondary one (18);
// - the limits line no longer points at "the figure above", which is hidden (19);
// - the title and the three points state the research's aims, with the report as their source,
//   in place of the unsourced claims about cars (21);
// - the Lab card says what the Lab runs today: the time slots of a day (22).

const noShowcase = 'No result on this page yet';

const H1 =
  'Bike prices per trip: research on bringing more travellers to bike and public transport.';
const TAB_TITLE = 'Dynamic pricing · SUM';
const SOURCE = {
  note: 'Aims and questions of the research, not measured results.',
  tag: 'PhD committee report, August 2025, p. 3',
};
const SOURCE_FR = {
  note: 'Buts et questions de la recherche, pas des résultats mesurés.',
  tag: 'Rapport au comité de thèse, août 2025, p. 3',
};
const LIMITS = 'A research model by Inria INOCS, run on one zone of Geneva with simulated demand.';
const LIMITS_FR =
  "Un modèle de recherche d'Inria INOCS, exécuté sur une zone de Genève avec une demande simulée.";
// The claims the review found without a source, and the sentence on the hidden figure.
const WITHDRAWN = [
  'set to bring more travellers',
  'Too often the car wins',
  'replace a car',
  'take cars off the street',
  'The figure above',
  'one morning hour',
];
const WITHDRAWN_FR = [
  'fixés pour amener',
  'Trop souvent la voiture gagne',
  'remplacer une voiture',
  'retirer des voitures',
  'Le chiffre ci-dessus',
];
const LEAD =
  'A research model from the SUM project offers each trip a bike + public transport price, according to what the operator wants most. Travellers take it or leave it. Their choices decide how many take the bike with public transport.';
const CARD = {
  who: 'About 10 minutes · for everyone',
  title: "Play: run the city's shared bikes for a day",
  text: "See the city today, take the operator's decisions, watch the day, compare.",
  button: 'Play →',
};

// The mockup's `data-fr` (mockups/p4-1-S-1-home.html), but for the title (see above, 21).
const H1_FR =
  'Des prix de vélo par trajet : une recherche pour amener plus de voyageurs au vélo et au transport public.';
const LEAD_FR =
  "Un modèle de recherche du projet SUM propose à chaque trajet un prix vélo + transport public, selon ce que l'opérateur veut le plus. Les voyageurs l'acceptent ou non. Leurs choix décident combien prennent le vélo avec les transports publics.";
const CARD_FR = {
  who: 'Environ 10 minutes · pour tous',
  title: 'Jouer : gérez les vélos partagés de la ville pendant une journée',
  text: "Voyez la ville aujourd'hui, prenez les décisions de l'opérateur, regardez la journée, comparez.",
  button: 'Jouer →',
};

const LAB_CARD = [
  'For analysts and researchers',
  'Lab: run the model yourself',
  'Prepare a city instance, set the pricing goals, run the model live for the time slots of a day, each slot priced on its own, then compare versions and the price of any trip.',
];

const S2_HEADING = 'You run the shared bikes of a city, with its public transport.';
const S2_HEADING_FR = "Vous gérez les vélos partagés d'une ville, avec ses transports publics.";
const PREFS_KEY = 'play.v1.prefs';

const texts = [
  'Dynamic pricing',
  'For cities and public transport operators',
  LEAD,
  'The problem',
  'For each trip, a traveller compares the time and the price of each option, and may take the car. A flat bike price is the same on every trip.',
  'The idea',
  "You say what matters: more riders, the operator's profit, bikes where they are needed. The model sets a price for each trip, expecting how travellers will choose. Nobody is forced: travellers still choose.",
  'A familiar lever, a different goal',
  'Plane tickets move with demand to fill the plane. Here the price is set trip by trip, and the research tests whether that brings more travellers to bike and public transport.',
  SOURCE.note,
  SOURCE.tag,
  'Two ways in. Choose by what you want to do.',
  CARD.who,
  CARD.title,
  CARD.text,
  ...LAB_CARD,
];

const LEGEND =
  "Each line: a trip between two hubs by public transport + shared bike, the only trips the pricing model prices. Colour: mean bike price, low to high \u00b7 width: bike rides. Computed from the model's flows.";

/** The visual of a set showcase: the map and its legend, never the stat tile (D-4). */
async function expectShowcase(page: Page) {
  await expect(hero(page)).toHaveAttribute('data-showcase', 'set');
  await expect(page.getByTestId('home-visual')).toBeVisible();
  await expect(page.getByTestId('home-map')).toBeAttached();
  // The map fills its box (retro D1): its container once measured 0 px high.
  await expect(page.getByTestId('home-map')).toBeVisible();
  const visual = await page.getByTestId('home-visual').boundingBox();
  const map = await page.getByTestId('home-map').boundingBox();
  expect(visual?.height ?? 0).toBeGreaterThan(100);
  expect(Math.abs((map?.height ?? 0) - (visual?.height ?? -1))).toBeLessThanOrEqual(1);
  expect(Math.abs((map?.width ?? 0) - (visual?.width ?? -1))).toBeLessThanOrEqual(1);
  const canvas = await page
    .getByTestId('home-map')
    .evaluate((element) => element.querySelector('canvas')?.getBoundingClientRect().height ?? 0);
  expect(Math.abs(canvas - (visual?.height ?? -1))).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('home-legend')).toHaveText(LEGEND);
  await expect(page.getByTestId('home-tile')).toHaveCount(0);
  await expect(page.getByTestId('home-figure')).toHaveCount(0);
}

/** Section 1, which says how the showcase's read ended: `loading`, `none`, `set` or `error`. */
function hero(page: Page, name = 'Understand it') {
  return page.getByRole('region', { name });
}

/** With no showcase set, there is no box beside the title: no ground, no text, no map. */
async function expectNoVisual(page: Page, name = 'Understand it') {
  await expect(hero(page, name)).toHaveAttribute('data-showcase', 'none');
  await expect(page.getByTestId('home-visual')).toHaveCount(0);
  await expect(page.getByTestId('home-skeleton')).toHaveCount(0);
  await expect(page.getByTestId('home-map')).toHaveCount(0);
  await expect(page.getByText(noShowcase)).toHaveCount(0);
  // Nothing in section 1 is drawn on the map's ground colour.
  const grounds = await hero(page, name).evaluate((section) =>
    Array.from(section.querySelectorAll('*'))
      .map((element) => getComputedStyle(element).backgroundColor)
      .filter((colour) => colour === 'rgb(228, 229, 226)'),
  );
  expect(grounds).toEqual([]);
}

/** The Play card, found by its title. */
function playCard(page: Page, title = CARD.title) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) });
}

/** The Lab card: English and marked `lang="en"` whatever Home's language (BR-13). */
async function expectLabEnglish(page: Page) {
  const lab = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Lab: run the model yourself' }) });
  await expect(lab).toHaveAttribute('lang', 'en');
  for (const text of LAB_CARD) await expect(lab.getByText(text, { exact: true })).toBeVisible();
  await expect(lab.getByRole('button', { name: 'Open the Lab →' })).toBeVisible();
}

const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang);

const sizes = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
];

async function expectHomeTexts(page: Page) {
  // The header: blue, 56 px, with "Try it" as a button.
  const header = page.getByRole('banner');
  expect((await header.boundingBox())?.height).toBe(56);
  expect(await header.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    'rgb(0, 68, 148)',
  );
  await expect(header.getByRole('button', { name: 'Try it' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
  for (const text of texts) await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByTestId('limits-line')).toHaveText(LIMITS);
  await expect(page.getByTestId('home-source').getByText(SOURCE.tag)).toHaveAttribute(
    'data-kind',
    'report',
  );
  const body = await page.evaluate(() => document.body.textContent);
  for (const claim of WITHDRAWN) expect(body, claim).not.toContain(claim);
  await expect(page.getByRole('contentinfo')).toContainText(
    'Funded by the European Union under Horizon Europe, project SUM.',
  );
  await expect(page.getByRole('contentinfo')).toContainText('Pricing model: Inria INOCS.');
  // No author is credited: no hover text says a name is missing.
  await expect(page.getByTitle("The author's name is not supplied yet")).toHaveCount(0);
  await expect(
    page.getByRole('contentinfo').getByRole('img', {
      name: 'Funded by the European Union (placeholder)',
    }),
  ).toBeVisible();
  await expect(page.getByRole('contentinfo')).not.toContainText('Run unmodified');
  await expect(page.getByText('[Q-28]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Larger text for a projector' })).toHaveCount(0);
  const play = page.getByRole('button', { name: CARD.button });
  await expect(play).toBeEnabled();
  await expect(play).not.toHaveAttribute('aria-disabled');
  await expect(page.getByText('Coming after the proof of concept')).toHaveCount(0);
  await expectPlayPrimary(page, CARD.button);
}

/** "Play →" is the one primary button, filled blue; "Open the Lab →" is outlined (18). */
async function expectPlayPrimary(page: Page, playButton: string) {
  const play = page.getByRole('button', { name: playButton });
  const lab = page.getByRole('button', { name: 'Open the Lab →' });
  await expect(play).toHaveAttribute('data-primary', 'true');
  await expect(lab).not.toHaveAttribute('data-primary');
  const primaries = await page
    .getByRole('button')
    .evaluateAll(
      (buttons) =>
        buttons.filter((button) => button.getAttribute('data-primary') === 'true').length,
    );
  expect(primaries).toBe(1);
  const colours = (button: typeof play) =>
    button.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, text: style.color };
    });
  expect(await colours(play)).toEqual({
    background: 'rgb(0, 68, 148)',
    text: 'rgb(255, 255, 255)',
  });
  expect(await colours(lab)).toEqual({ background: 'rgb(255, 255, 255)', text: 'rgb(0, 68, 148)' });
}

test.describe('Home', () => {
  test('Home · with no showcase set, Home shows no box beside the title; "Use on the home page" on L-3 sets it', async ({
    page,
    request,
    control,
  }) => {
    const apiRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
    });

    await page.goto('/#/');

    await expectNoVisual(page);
    await expect(page.getByText('SIMULATION', { exact: true })).toHaveCount(0);
    expect(apiRequests).toHaveLength(1);
    expect(new URL(apiRequests[0] ?? '').pathname).toBe('/api/v1/showcase');
    // Section 1 uses the width the box held: the three points sit side by side at 1440 px.
    const points = await hero(page)
      .getByRole('listitem')
      .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
    expect(points).toHaveLength(3);
    expect(new Set(points).size).toBe(1);

    // L-3 of a finished version: the action sets the showcase with one click.
    const { version } = await buildFakeInstance(request, control);
    const { id, letter } = await finishVersion(request, version, 'Chosen');
    await page.goto(`/#/lab/${version}/result/${letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const action = main.getByRole('button', { name: 'Use on the home page' });
    await expect(action).toHaveAttribute('title', "Shows this version's result on the home page.");
    await action.click();

    const link = main.getByRole('link', { name: 'On the home page' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', '#/');
    await expect(action).toHaveCount(0);
    expect((await readShowcase(request)).letter).toBe(letter);
    expect((await request.get(`/api/v1/pricing-versions/${id}`)).status()).toBe(200);

    // Home shows the map and legend, no tile.
    await page.goto('/#/');
    await page.reload();
    await expectShowcase(page);
  });

  test('Home · `#/` shows the two sections, the Play card, the map of the showcase, "Play →" opens Play, and "Open the Lab →" opens the Lab, whose "← Home" returns', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    const { id } = await finishVersion(request, version, 'Showcased');
    const result = (await (await request.get(`/api/v1/pricing-versions/${id}/result`)).json()) as {
      slot: string;
    };
    await putShowcase(request, id, result.slot);
    const showcase = await readShowcase(request);
    expect(showcase.hubs.length).toBeGreaterThan(0);
    expect(showcase.hub_pairs.length).toBeGreaterThan(0);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/#/');
    await expectHomeTexts(page);
    await expectShowcase(page);

    await page.getByRole('button', { name: 'Try it' }).click();
    await expect(page.getByRole('region', { name: 'Try it' })).toBeInViewport();
    await expect(page).toHaveURL(/#\/$/);

    await page.getByRole('button', { name: CARD.button }).click();
    await expect(page).toHaveURL(/#\/play$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
    await page.goBack();
    await expect(page).toHaveURL(/#\/$/);

    await page.getByRole('button', { name: 'Open the Lab →' }).click();
    await expect(page).toHaveURL(/#\/lab$/);
    await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
    await page.getByRole('link', { name: '← Home' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.goto('/#/');
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.inner);
      await expectShowcase(page);
      for (const testId of ['home-visual', 'home-legend']) {
        const box = await page.getByTestId(testId).boundingBox();
        expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= widths.inner).toBe(true);
        const clipped = await page
          .getByTestId(testId)
          .evaluate((element) => element.scrollWidth > element.clientWidth);
        expect(clipped).toBe(false);
      }
      await page.getByRole('button', { name: 'Try it' }).click();
      await expect(page.getByRole('button', { name: 'Open the Lab →' })).toBeInViewport();
    }

    // At 390 px the Lab card sits below the Play card and the visual is 5:4. The page is loaded
    // again first (retro D2): the loop's last "Try it" scrolls smoothly, and two boxes read
    // while it scrolls are read at two scroll positions.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expectShowcase(page);
    const play = await page.getByRole('article').first().boundingBox();
    const lab = await page.getByRole('article').last().boundingBox();
    expect(lab?.y ?? 0).toBeGreaterThan((play?.y ?? 0) + (play?.height ?? 0) - 1);
    const visual = await page.getByTestId('home-visual').boundingBox();
    expect(Math.abs((visual?.width ?? 0) / (visual?.height ?? 1) - 5 / 4)).toBeLessThan(0.02);
  });

  test('Home as drawn, EN and FR', async ({ page }) => {
    // A first visit: no stored preference, Home in English.
    await page.goto('/#/');
    expect(await page.evaluate((key) => localStorage.getItem(key), PREFS_KEY)).toBeNull();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    await expect(page.getByText(LEAD, { exact: true })).toBeVisible();
    const card = playCard(page);
    for (const text of [CARD.who, CARD.title, CARD.text]) {
      await expect(card.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(card.getByRole('button', { name: CARD.button })).toBeVisible();
    expect(await htmlLang(page)).toBe('en');

    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'FR' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1_FR);
    await expect(page.getByText(LEAD_FR, { exact: true })).toBeVisible();
    const carte = playCard(page, CARD_FR.title);
    for (const text of [CARD_FR.who, CARD_FR.title, CARD_FR.text]) {
      await expect(carte.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(carte.getByRole('button', { name: CARD_FR.button })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Essayer' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Langue' })).toBeVisible();
    expect(await htmlLang(page)).toBe('fr');
    for (const text of [H1, LEAD, CARD.who, CARD.title, CARD.text]) {
      await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    }
    // The aims, their source, the limits line and the primary button, in French too.
    const source = page.getByTestId('home-source');
    await expect(source.getByText(SOURCE_FR.note, { exact: true })).toBeVisible();
    await expect(source.getByText(SOURCE_FR.tag, { exact: true })).toHaveAttribute(
      'data-kind',
      'report',
    );
    await expect(page.getByTestId('limits-line')).toHaveText(LIMITS_FR);
    await expect(page.getByRole('contentinfo')).toContainText(
      "Financé par l'Union européenne dans le cadre d'Horizon Europe, projet SUM.",
    );
    await expect(page.getByRole('contentinfo')).toContainText(
      'Modèle de tarification : Inria INOCS.',
    );
    await expect(page.getByTitle("Le nom de l'auteur n'est pas encore fourni")).toHaveCount(0);
    const body = await page.evaluate(() => document.body.textContent);
    for (const claim of [...WITHDRAWN, ...WITHDRAWN_FR]) expect(body, claim).not.toContain(claim);
    await expectPlayPrimary(page, CARD_FR.button);
    await expectNoVisual(page, 'Comprendre');
  });

  test('the tab title fits Home, Play and the Lab; the header title is whole at 390 px, EN and FR', async ({
    page,
  }) => {
    for (const hash of ['#/', '#/play', '#/lab']) {
      await page.goto(`/${hash}`);
      await expect(page).toHaveTitle(TAB_TITLE);
    }
    expect(TAB_TITLE).not.toContain('Lab');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/');
    const header = page.getByRole('banner');
    for (const language of [
      { button: 'EN', title: 'Dynamic pricing', tryIt: 'Try it' },
      { button: 'FR', title: 'Tarification dynamique', tryIt: 'Essayer' },
    ]) {
      await header.getByRole('button', { name: language.button }).click();
      const title = header.getByText(language.title, { exact: true });
      await expect(title).toBeVisible();
      // Nothing of the title is cut or hidden behind an ellipsis.
      const cut = await title.evaluate((element) => ({
        wide: element.scrollWidth > element.clientWidth,
        tall: element.scrollHeight > element.clientHeight,
        ellipsis: getComputedStyle(element).textOverflow,
      }));
      expect(cut, language.button).toEqual({ wide: false, tall: false, ellipsis: 'clip' });
      // The header keeps its 56 px and every part of it is inside the 390 px.
      const bar = await header.boundingBox();
      expect(bar?.height, language.button).toBe(56);
      const parts = [
        title,
        header.getByRole('group'),
        header.getByRole('button', { name: language.tryIt }),
      ];
      let right = 0;
      for (const part of parts) {
        const box = await part.boundingBox();
        expect(box, language.button).not.toBeNull();
        const left = box?.x ?? -1;
        // No part starts before the one on its left ends, and none leaves the 390 px.
        expect(left, language.button).toBeGreaterThanOrEqual(right);
        right = left + (box?.width ?? 0);
        expect(right, language.button).toBeLessThanOrEqual(390);
        expect(box?.y ?? -1, language.button).toBeGreaterThanOrEqual(bar?.y ?? 0);
        expect((box?.y ?? 0) + (box?.height ?? 0), language.button).toBeLessThanOrEqual(
          (bar?.y ?? 0) + (bar?.height ?? 0),
        );
      }
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(widths.scroll, language.button).toBeLessThanOrEqual(widths.inner);
    }
  });

  test('Play card opens Play', async ({ page }) => {
    await page.goto('/#/');
    const play = playCard(page).getByRole('button', { name: CARD.button });
    await expect(play).toBeEnabled();
    await expect(play).not.toHaveAttribute('aria-disabled');
    await expect(page.getByText('Coming after the proof of concept')).toHaveCount(0);

    await play.click();
    await expect(page).toHaveURL(/#\/play$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);

    // From the keyboard: focused, then Enter.
    await page.goto('/#/');
    await playCard(page).getByRole('button', { name: CARD.button }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/play$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
  });

  test('Play card says sample data', async ({ page }) => {
    // The committed e2e bundle is the sample bundle: its index entry says `data: "sample"`.
    await page.goto('/#/');
    await expect(playCard(page).getByText('Sample data', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(
      playCard(page, CARD_FR.title).getByText("Données d'exemple", { exact: true }),
    ).toBeVisible();
  });

  test('language shared with Play; the Lab stays English', async ({ page, request, control }) => {
    // Home → Play: FR on Home is Play's preference.
    await page.goto('/#/');
    await expectLabEnglish(page);
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1_FR);
    expect(
      JSON.parse((await page.evaluate((key) => localStorage.getItem(key), PREFS_KEY)) ?? 'null'),
    ).toMatchObject({ lang: 'fr' });
    await expectLabEnglish(page);
    await page.getByRole('button', { name: CARD_FR.button }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING_FR);
    expect(await htmlLang(page)).toBe('fr');

    // Play → Home: English chosen in Play gives Home in English, French gives it in French.
    // Each language button is pressed once Play's own top bar is there (retro R2): until the
    // route has changed, "EN" and "FR" are still Home's.
    await expect(page.getByRole('link', { name: '← Accueil' })).toBeVisible();
    await page.getByRole('button', { name: 'EN' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
    await page.getByRole('link', { name: '← Home' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    expect(await htmlLang(page)).toBe('en');
    await page.getByRole('button', { name: CARD.button }).click();
    await expect(page).toHaveURL(/#\/play$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING);
    await expect(page.getByRole('link', { name: '← Home' })).toBeVisible();
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S2_HEADING_FR);
    await page.getByRole('link', { name: '← Accueil' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1_FR);
    expect(await htmlLang(page)).toBe('fr');
    await expectLabEnglish(page);

    // From French Home into the Lab inside the app, with no reload (retro R4): leaving Home
    // gives <html lang="en"> back, and the stored language stays French.
    await page.getByRole('button', { name: 'Open the Lab →' }).click();
    await expect(page).toHaveURL(/#\/lab$/);
    await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
    expect(await htmlLang(page)).toBe('en');
    expect(
      JSON.parse((await page.evaluate((key) => localStorage.getItem(key), PREFS_KEY)) ?? 'null'),
    ).toMatchObject({ lang: 'fr' });
    await page.getByRole('link', { name: '← Home' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1_FR);
    expect(await htmlLang(page)).toBe('fr');

    // With French stored, the Lab's entry and one of its results screens are English (AC8).
    const { version } = await buildFakeInstance(request, control);
    const { letter } = await finishVersion(request, version, 'In English');
    const french = [
      'Accueil',
      'Essayer',
      "Données d'exemple",
      "Cofinancé par l'Union européenne",
      'Financé par',
      H1_FR,
    ];
    const screens = [
      { hash: '#/lab', shown: page.getByRole('link', { name: '← Home' }) },
      {
        hash: `#/lab/${version}/result/${letter}`,
        shown: page.getByRole('button', { name: 'Use on the home page' }),
      },
    ];
    for (const { hash, shown } of screens) {
      await page.goto(`/${hash}`);
      await page.reload();
      await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();
      await expect(page.getByRole('link', { name: '← Home' })).toBeVisible();
      // The screen's own content is there before its text is read (retro R3).
      await expect(shown).toBeVisible();
      expect(await htmlLang(page)).toBe('en');
      const body = await page.evaluate(() => document.body.textContent);
      for (const text of french) expect(body, `${hash}: ${text}`).not.toContain(text);
    }
    await expect(page.getByRole('button', { name: 'Use on the home page' })).toBeVisible();
    expect(
      JSON.parse((await page.evaluate((key) => localStorage.getItem(key), PREFS_KEY)) ?? 'null'),
    ).toMatchObject({ lang: 'fr' });
  });

  test('Home checks', async ({ page, browser, baseURL }) => {
    const sizes = [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ];
    const languages = [
      { lang: 'en', h1: H1, card: CARD },
      { lang: 'fr', h1: H1_FR, card: CARD_FR },
    ] as const;
    await page.goto('/#/');
    for (const language of languages) {
      await page.evaluate(
        ([key, lang]) => {
          localStorage.setItem(key, JSON.stringify({ lang, largeText: false }));
        },
        [PREFS_KEY, language.lang] as const,
      );
      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.reload();
        // The five-second test: the headline is in the first viewport on load.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(language.h1);
        await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
        expect(await htmlLang(page)).toBe(language.lang);
        const widths = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        }));
        expect(widths.scroll, `${language.lang} ${String(size.width)}`).toBeLessThanOrEqual(
          widths.inner,
        );
        const card = playCard(page, language.card.title);
        const parts = [
          card.getByText(language.card.who, { exact: true }),
          card.getByRole('heading', { name: language.card.title }),
          card.getByText(language.card.text, { exact: true }),
          card.getByRole('button', { name: language.card.button }),
        ];
        for (const part of parts) {
          await part.scrollIntoViewIfNeeded();
          await expect(part).toBeVisible();
          const box = await part.boundingBox();
          expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= widths.inner).toBe(
            true,
          );
          expect(await part.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
            false,
          );
        }
      }
      // The last width is 390 px: the cards stack.
      const play = await page.getByRole('article').first().boundingBox();
      const lab = await page.getByRole('article').last().boundingBox();
      expect(lab?.y ?? 0).toBeGreaterThan((play?.y ?? 0) + (play?.height ?? 0) - 1);
    }

    // Aa's size: the root font at 20 px in 1440 × 900, nothing scrolls sideways.
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const language of languages) {
      await page.evaluate(
        ([key, lang]) => {
          localStorage.setItem(key, JSON.stringify({ lang, largeText: false }));
        },
        [PREFS_KEY, language.lang] as const,
      );
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(language.h1);
      const large = await page.evaluate(() => {
        document.documentElement.style.fontSize = '20px';
        return {
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        };
      });
      expect(large.scroll).toBeLessThanOrEqual(large.inner);
    }

    // Keyboard only, in English: EN, FR, Try it, Play →, Open the Lab →, in that order.
    await page.evaluate((key) => {
      localStorage.removeItem(key);
    }, PREFS_KEY);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    const order: string[] = [];
    for (let at = 0; at < 5; at += 1) {
      await page.keyboard.press('Tab');
      order.push(await page.evaluate(() => document.activeElement?.textContent.trim() ?? ''));
    }
    expect(order).toEqual(['EN', 'FR', 'Try it', CARD.button, 'Open the Lab →']);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/play$/);

    // Reduced motion: no transition or animation time, and the scroll is not smooth.
    const context = await browser.newContext({ reducedMotion: 'reduce', baseURL });
    const reduced = await context.newPage();
    await reduced.goto('/#/');
    await expect(reduced.getByRole('heading', { level: 1 })).toBeVisible();
    const durations = await reduced.evaluate(() =>
      Array.from(document.querySelectorAll('body *')).flatMap((element) => {
        const style = getComputedStyle(element);
        return [style.transitionDuration, style.animationDuration];
      }),
    );
    expect(durations.length).toBeGreaterThan(0);
    for (const duration of durations) {
      expect(duration.split(',').every((part) => part.trim() === '0s')).toBe(true);
    }
    // Home scrolls inside its root (the parent of <main>): read its position at once and later.
    const scrollTop = () =>
      reduced.evaluate(() => document.querySelector('main')?.parentElement?.scrollTop ?? 0);
    await reduced.getByRole('button', { name: 'Try it' }).click();
    const atOnce = await scrollTop();
    await expect(reduced.getByRole('region', { name: 'Try it' })).toBeInViewport();
    await reduced.waitForTimeout(600);
    expect(atOnce).toBeGreaterThan(0);
    expect(await scrollTop()).toBe(atOnce);
    await expect(reduced).toHaveURL(/#\/$/);
    await context.close();
  });

  test('index failure keeps the card', async ({ page }) => {
    await page.route('**/play/index.json', (route) => route.abort('connectionrefused'));
    const failed = page.waitForEvent('requestfailed', (request) =>
      new URL(request.url()).pathname.endsWith('/play/index.json'),
    );
    await page.goto('/#/');
    await failed;
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    await expectNoVisual(page);
    await expect(page.getByText('Open the Lab →')).toBeVisible();
    const card = playCard(page);
    await expect(card.getByText(CARD.text, { exact: true })).toBeVisible();
    // The chip's absence is read once the card says the read failed (retro R1), not before.
    await expect(card).toHaveAttribute('data-index', 'failed');
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    const play = card.getByRole('button', { name: CARD.button });
    await expect(play).toBeEnabled();
    await play.click();
    await expect(page).toHaveURL(/#\/play$/);
  });

  test('Play card · computed data shows no chip, and Home reads only index.json', async ({
    page,
  }) => {
    // The chip follows the index entry's `data`, not the page: a computed default has none.
    await page.route('**/play/index.json', async (route) => {
      const response = await route.fetch();
      const index = (await response.json()) as { bundles: Record<string, unknown>[] };
      const bundles = index.bundles.map((bundle) => ({ ...bundle, data: 'computed' }));
      await route.fulfill({ response, json: { ...index, bundles } });
    });
    const playFiles: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/play/')) playFiles.push(path);
    });
    const served = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/play/index.json'),
    );
    await page.goto('/#/');
    expect((await served).status()).toBe(200);

    const card = playCard(page);
    await expect(card.getByText(CARD.text, { exact: true })).toBeVisible();
    // The chip's absence is read once the card says the index was read (retro R1).
    await expect(card).toHaveAttribute('data-index', 'loaded');
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: CARD.button })).toBeEnabled();
    await page.getByRole('button', { name: 'FR' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1_FR);
    await expect(page.getByText("Données d'exemple", { exact: true })).toHaveCount(0);
    // Home never loads the bundle's own files.
    expect(playFiles).toEqual(['/play/index.json']);
  });

  test('index failure keeps the card · an HTTP error, a body that is not JSON, a default not listed', async ({
    page,
  }) => {
    const variants = [
      {
        name: 'HTTP 500',
        fulfil: { status: 500, contentType: 'text/plain', body: 'server error' },
      },
      {
        name: 'not JSON',
        fulfil: { status: 200, contentType: 'application/json', body: '{"bundles": [' },
      },
      {
        name: 'default not listed',
        fulfil: {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ bundles: [], default: 'sample-9266f0eb36a5' }),
        },
      },
    ];
    for (const variant of variants) {
      await page.unroute('**/play/index.json');
      await page.route('**/play/index.json', (route) => route.fulfill(variant.fulfil));
      // Armed after about:blank (retro R6): before it, a late index.json of the previous
      // variant's `#/play` could be the response that is awaited.
      await page.goto('about:blank');
      const served = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/play/index.json'),
      );
      await page.goto('/#/');
      await served;
      await expect(page.getByRole('heading', { level: 1 }), variant.name).toHaveText(H1);
      const card = playCard(page);
      await expect(card.getByText(CARD.text, { exact: true }), variant.name).toBeVisible();
      // Each of the three is a failed read of the index; the absence is read after it (R1).
      await expect(card, variant.name).toHaveAttribute('data-index', 'failed');
      await expect(page.getByText('Sample data', { exact: true }), variant.name).toHaveCount(0);
      const play = card.getByRole('button', { name: CARD.button });
      await expect(play, variant.name).toBeEnabled();
      await play.click();
      await expect(page, variant.name).toHaveURL(/#\/play$/);
    }
  });
});
