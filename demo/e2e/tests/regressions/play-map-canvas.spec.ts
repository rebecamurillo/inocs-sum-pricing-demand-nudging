import { expect, test, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE } from '../../support/play-fixtures';

// Regression (design-qa D1, play-qa G7, 2026-12-28): the maps of S-3, S-4 and S-6 were 0 px high.
// maplibre gives its container `position: relative`, which won over the one-class rule that
// stretched the canvas over the map region; S-7's region held no map at all. The unit tests
// cannot see it (jsdom lays nothing out), so every screen with a map is measured here.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;
const PROGRESS = {
  decisions: { d1: '0p5', d2: '0p5', d3: 'yes', d4: '3' },
  predictions: { p1: 30, p2: 'd2', p3: 'some' },
  pick0800: null,
  furthest: 5,
};

/** The smallest height a drawn map may have, px: far above a collapsed canvas. */
const MIN_HEIGHT = 150;

const SCREENS = [
  { name: 'S-3 The city today', step: 1 },
  { name: 'S-4 Your decisions', step: 2 },
  { name: 'S-5 The day', step: 3 },
  { name: 'S-6 Compare', step: 4 },
  { name: 'S-7 What it means', step: 5 },
] as const;

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;

async function seed(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem(key, value);
    },
    [PROGRESS_KEY, JSON.stringify(PROGRESS)] as const,
  );
}

/** The first map of the page in whole px, `null` while maplibre has made none. */
function measure(page: Page) {
  return page.evaluate(() => {
    const map = document.querySelector('.maplibregl-map');
    if (map === null) return null;
    const box = map.getBoundingClientRect();
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      region: Math.round(map.parentElement?.getBoundingClientRect().height ?? -1),
      drawn: Math.round(map.querySelector('canvas')?.getBoundingClientRect().height ?? 0),
    };
  });
}

test.describe('Play maps have a height', () => {
  for (const viewport of WIDTHS) {
    for (const screen of SCREENS) {
      test(`${screen.name} · ${String(viewport.width)} px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await seed(page);
        await page.goto(`/#/play/${String(screen.step)}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(page.url()).toContain(`#/play/${String(screen.step)}`);

        // The element maplibre draws in (it names it `maplibregl-map`), the region the screen
        // gives its map, and maplibre's own canvas: measured in the page, once the map is made.
        await expect.poll(() => measure(page), { message: 'the screen has a map' }).not.toBeNull();
        const sizes = await measure(page);
        expect(sizes?.height ?? 0).toBeGreaterThanOrEqual(MIN_HEIGHT);
        expect(sizes?.width ?? 0).toBeGreaterThanOrEqual(MIN_HEIGHT);
        // It fills its region, and the drawn canvas has that height too.
        expect(sizes?.height).toBe(sizes?.region);
        expect(sizes?.drawn ?? 0).toBeGreaterThanOrEqual(MIN_HEIGHT);
      });
    }
  }
});
