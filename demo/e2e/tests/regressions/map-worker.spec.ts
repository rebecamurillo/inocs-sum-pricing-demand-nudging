import { expect, test } from '../../support/fixtures';

// MapLibre asked for its worker next to its own script, where the build does not put it: the
// request answered 404 and every map of the Lab stayed blank.
test('Lab · the map loads its worker', async ({ page }) => {
  const answer = page.waitForResponse((response) => response.url().includes('maplibre-gl-worker'));

  await page.goto('/#/lab');

  expect((await answer).status()).toBe(200);
});
