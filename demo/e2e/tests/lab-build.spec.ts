import { queueFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';

// Not the 900 m of the other scenarios: artefacts outlive a reset and are keyed by parameters, so
// a scenario that follows a build takes a distance of its own and the steps really run.
const FAILING_DISTANCE_M = 970;
const HELD_DISTANCE_M = 980;
const BUILD_TIMEOUT_MS = 60_000;

const KEPT = '(kept: already computed with the same inputs · )?';

test.describe('Lab', () => {
  test("L-1 · a build step fails with its reason, step 1 kept; 'Run again from Hubs' finishes", async ({
    page,
    request,
    control,
  }) => {
    await control.setPricingModel({ fail_at: { step: 'hubs', code: 'stage_error' } });
    const { version } = await queueFakeInstance(request, control, {
      minOdDistanceM: FAILING_DISTANCE_M,
    });

    await page.goto(`/#/lab/${version}`);

    await expect(
      page.getByText("✕ Hubs failed: an error stopped the step. The details are in the run's log."),
    ).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
    await expect(
      page.getByText(new RegExp(`^✓ ${KEPT}30 stops and platforms · 12 bike stations$`)),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Geneva 3 km v1 ✕ failed' })).toBeVisible();

    // The failure is lifted; the second run stops at its last step to show the first one kept.
    await control.setPricingModel({ hold_at: 'hubs' });
    await page.getByRole('button', { name: 'Run again from Hubs' }).click();

    await expect(
      page.getByText(
        /^✓ kept: already computed with the same inputs · 30 stops and platforms · 12 bike stations$/,
      ),
    ).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
    // A build lists area and hubs only: routes, travellers and bikes belong to a pricing run's slots.
    await expect(page.getByRole('list', { name: 'Build steps' }).getByRole('listitem')).toHaveText([
      /^1 Area/,
      /^2 Hubs/,
    ]);
    const [runId] = await control.activeRunIds();
    await control.releaseRun(runId ?? '');

    await expect(page.getByText(/^Ready · saved/)).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
  });

  test('Lab · a reload during a run reopens the same view with the run still running', async ({
    page,
    request,
    control,
  }) => {
    await control.setPricingModel({ hold_at: 'hubs' });
    const { version, runId } = await queueFakeInstance(request, control, {
      minOdDistanceM: HELD_DISTANCE_M,
    });
    await page.goto(`/#/lab/${version}`);
    const building = page.getByText(
      /^Building for \d+ s\. It continues if you open another page\.$/,
    );
    const runLine = page.getByText(/^● Geneva 3 km v1 building · /);
    await expect(building).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
    await expect(runLine).toBeVisible();

    await page.reload();

    await expect(building).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
    await expect(runLine).toBeVisible();
    await expect(page.getByRole('button', { name: 'Geneva 3 km v1 ● building' })).toBeVisible();
    await expect(page.getByText('Available when the instance is built.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel run' })).toBeVisible();

    await control.releaseRun(runId);

    await expect(page.getByText(/^Ready · saved/)).toBeVisible({ timeout: BUILD_TIMEOUT_MS });
    await expect(page.getByText('No run in progress')).toBeVisible();
  });
});
