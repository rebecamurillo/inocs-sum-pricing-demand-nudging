import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

// The Play test bundles of e2e/fixtures/play/ (story p3-2), served with page.route over the
// committed sample bundle the e2e stack serves under /play.

export const SAMPLE_BUNDLE = 'sample-9266f0eb36a5';

export type PlayFixture =
  | 'no-d3'
  | 'with-d5'
  | 'who-pays-separable'
  | 'who-pays-not-separable'
  | 'scenario-2'
  | 'flat-null-step';

const ROOT = fileURLToPath(new URL('../fixtures/play/', import.meta.url));

/** The fixture's files by name, as text. */
export function playFixtureFiles(name: PlayFixture): Map<string, string> {
  const folder = `${ROOT}${name}/`;
  return new Map(
    readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .map((file) => [file, readFileSync(`${folder}${file}`, 'utf8')]),
  );
}

/**
 * Routes `/play/index.json` and the fixture's files to the fixture. A fixture with its own
 * bundle id (its manifest's `bundle_id`) reads every file it does not hold from the sample
 * bundle; a fixture of the sample bundle replaces only its own files.
 */
export async function usePlayFixture(page: Page, name: PlayFixture): Promise<void> {
  const files = playFixtureFiles(name);
  const manifest = files.get('manifest.json');
  const bundle =
    manifest === undefined
      ? SAMPLE_BUNDLE
      : (JSON.parse(manifest) as { bundle_id: string }).bundle_id;
  const index = files.get('index.json');
  if (index !== undefined) {
    await page.route('**/play/index.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: index }),
    );
  }
  await page.route(`**/play/${bundle}/*`, async (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.split('/').at(-1) ?? '';
    const body = files.get(file);
    if (body !== undefined) {
      await route.fulfill({ contentType: 'application/json', body });
      return;
    }
    if (bundle === SAMPLE_BUNDLE) {
      await route.fallback();
      return;
    }
    url.pathname = `/play/${SAMPLE_BUNDLE}/${file}`;
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
}
