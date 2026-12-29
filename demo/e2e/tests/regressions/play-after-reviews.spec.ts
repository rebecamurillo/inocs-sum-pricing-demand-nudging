import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { SAMPLE_BUNDLE } from '../../support/play-fixtures';

// Regressions found by the reviews of the built Play (2026-12-28), on the committed sample
// bundle. Every option and value is read from the bundle's manifest.

const PROGRESS_KEY = `play.v1.${SAMPLE_BUNDLE}`;

interface Manifest {
  readonly city: { readonly ride_cost_chf: { readonly value: number | null } };
  readonly board: {
    readonly decisions: readonly {
      readonly id: string;
      readonly options: readonly { readonly id: string; readonly value: number }[];
    }[];
  };
}

async function manifestOf(request: APIRequestContext): Promise<Manifest> {
  const response = await request.get(`/play/${SAMPLE_BUNDLE}/manifest.json`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as Manifest;
}

async function seed(page: Page, progress: unknown): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (sessionStorage.getItem('play-e2e-seeded') !== null) return;
      localStorage.setItem(key, value);
      sessionStorage.setItem('play-e2e-seeded', '1');
    },
    [PROGRESS_KEY, JSON.stringify(progress)] as const,
  );
}

async function stored(page: Page): Promise<Record<string, unknown>> {
  const text = await page.evaluate((key) => localStorage.getItem(key), PROGRESS_KEY);
  return JSON.parse(text ?? '{}') as Record<string, unknown>;
}

test.describe('Play after the reviews', () => {
  // p3 retrospective F1: the 08:00 pick of the old day stayed, locked, after a changed decision.
  test('change D2 after S-5: the pick and the later answers go, P-1 stays, S-5 is next', async ({
    page,
    request,
  }) => {
    const manifest = await manifestOf(request);
    const d2 = manifest.board.decisions.find((decision) => decision.id === 'd2');
    const other = d2?.options.find((option) => option.id !== '0p5');
    if (other === undefined) throw new Error('the board has no other lowest price');
    await seed(page, {
      decisions: { d1: '0p5', d2: '0p5', d3: 'no', d4: '10' },
      predictions: { p1: 30, p2: 'd2', p3: 'some', poll: 8 },
      pick0800: 'mode:car',
      furthest: 5,
    });
    await page.goto('/#/play/2');
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', '2');

    await page.getByTestId('decision-d2').locator(`input[value="${other.id}"]`).check();

    await expect.poll(async () => (await stored(page)).pick0800).toBeNull();
    const progress = await stored(page);
    expect(progress.predictions).toEqual({ p1: 30 });
    expect(progress.furthest).toBe(3);
    expect((progress.decisions as Record<string, string>).d2).toBe(other.id);
    // S-6 and S-7 are closed until the new day is played; a link to them lands on S-5.
    const steps = page.getByRole('list', { name: 'Steps' }).getByRole('link');
    await expect(steps.nth(3)).toHaveAttribute('aria-disabled', 'true');
    await expect(steps.nth(4)).toHaveAttribute('aria-disabled', 'true');
    await page.evaluate(() => {
      window.location.hash = '#/play/5';
    });
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', '3');
    await expect(page.getByRole('button', { name: '▶ Start the day' })).toBeVisible();
  });

  // design-qa D-B, play-qa G4: D1 "does not change your day" on S-4, then compared on S-6.
  test('a greyed D1 is left out of P-2 and of Compare by', async ({ page, request }) => {
    const manifest = await manifestOf(request);
    const cost = manifest.city.ride_cost_chf.value ?? 0;
    const d2 = manifest.board.decisions.find((decision) => decision.id === 'd2');
    const floor = d2?.options.find((option) => option.value >= cost);
    if (floor === undefined) throw new Error('the board has no lowest price at or above cost');
    await seed(page, {
      decisions: { d1: '8', d2: floor.id, d3: 'yes', d4: '3' },
      predictions: { p1: 30 },
      pick0800: null,
      furthest: 4,
    });
    await page.goto('/#/play/2');
    await expect(page.getByTestId('decision-d1')).toHaveAttribute('data-greyed', 'true');
    await page.evaluate(() => {
      window.location.hash = '#/play/4';
    });
    await expect(page.getByTestId('play-root')).toHaveAttribute('data-step', '4');

    const p2 = page.getByTestId('play-p2');
    await expect(p2.getByRole('radio')).toHaveCount(manifest.board.decisions.length);
    await expect(p2.getByRole('radio', { name: 'Worth of a rider' })).toHaveCount(0);
    await p2.getByRole('radio', { name: 'Lowest price' }).check();
    await page.getByRole('button', { name: 'See what the simulation gives' }).click();

    const by = page.getByTestId('play-compare-by');
    await expect(by.getByRole('radio')).toHaveCount(manifest.board.decisions.length - 1);
    await expect(by.getByRole('radio', { name: 'Worth of a rider' })).toHaveCount(0);
    await expect(page.getByTestId('play-p2-spread')).not.toContainText('Worth of a rider');
    await expect(page.getByTestId('play-p2-answer')).not.toContainText('the worth of a rider');
    await expect(page.getByTestId('play-r2')).not.toHaveAttribute('data-lever', 'd1');
  });
});
