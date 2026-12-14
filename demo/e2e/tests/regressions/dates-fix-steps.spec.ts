import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import { queueFakeInstance } from '../../support/build';
import { createPricingVersion, waitForRun } from '../../support/pricing';

// A trip planner whose graph was built before the frozen bike feed. The date field said
// "Rebuild its graph (make otp-graph), then reload": the running trip planner kept its old graph
// until it was restarted, so the dates stayed refused. And GET /system-status read the trip
// planner `available`, which hid the cause. Its own distance, so no other scenario's build is
// reused.
const DISTANCE_M = 974;

interface StatusAnswer {
  components: { name: string; state: string; reason: string | null }[];
  can_build_instances: { allowed: boolean };
  can_run_pricing: { allowed: boolean };
  can_simulate: { allowed: boolean };
}

async function readStatus(request: APIRequestContext): Promise<StatusAnswer> {
  const response = await request.get('/api/v1/system-status');
  expect(response.status()).toBe(200);
  return (await response.json()) as StatusAnswer;
}

async function tripPlanner(request: APIRequestContext) {
  const found = (await readStatus(request)).components.find(
    (component) => component.name === 'trip_planner',
  );
  if (found === undefined) throw new Error('The status has no trip planner.');
  return found;
}

test('S-1 · a graph on the live bike feed: the status reads the trip planner limited, and the date field gives the steps that fix it', async ({
  page,
  request,
  control,
  context,
}) => {
  const built = await queueFakeInstance(request, control, { minOdDistanceM: DISTANCE_M });
  await waitForRun(request, built.runId, 'succeeded');
  const draft = await createPricingVersion(request, built.version);

  await control.setTripPlannerGraph({ bike_feed: 'live' });
  await expect
    .poll(async () => (await tripPlanner(request)).state, { message: 'the live feed is reported' })
    .toBe('limited');
  const reason = (await tripPlanner(request)).reason;
  expect(reason).toContain('reads the live one');
  expect(reason).toContain('make otp-graph');
  expect(reason).toContain('docker compose --profile otp restart otp');
  // It answers: the verdicts stay those of an answering trip planner.
  const status = await readStatus(request);
  expect(status.can_build_instances.allowed).toBe(true);
  expect(status.can_run_pricing.allowed).toBe(true);
  expect(status.can_simulate.allowed).toBe(true);

  await page.goto(`/#/lab/${built.version}/pricing/${draft.letter}`);
  const date = page.getByRole('combobox', { name: /^Date/ });
  await expect(
    page.getByText(
      "The trip planner's graph was built before the frozen bike feed and reads the live one: dates cannot be offered.",
    ),
  ).toBeVisible();
  await expect(date).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Run the pricing model/ })).toBeDisabled();

  const fix = page.getByRole('region', { name: 'How to fix' });
  await expect(fix.getByText('Run the commands from the demo/ folder.')).toBeVisible();
  await expect(fix.getByRole('listitem')).toContainText([
    "Rebuild the trip planner's graph from this city data:",
    'Restart the trip planner, so that it serves the new graph:',
    "Reload this page after the worker's next report (every 30 s by default).",
  ]);
  await expect(fix.getByRole('code')).toHaveText([
    `make otp-graph DATASET=${built.datasetId}`,
    'docker compose --profile otp restart otp',
  ]);
  await expect(
    fix.getByText(
      'Do it while no pricing run is running: a slot still to run fails on a new graph or a restarting trip planner. The next run then asks the trip planner for the routes of every hub pair again, once.',
    ),
  ).toBeVisible();

  // A command is copied as it is shown.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fix.getByRole('button', { name: 'Copy docker compose --profile otp restart otp' }).click();
  await expect(fix.getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'docker compose --profile otp restart otp',
  );

  // The graph rebuilt on the frozen feed and served: the status and the dates come back.
  await control.setTripPlannerGraph({ bike_feed: 'frozen' });
  await expect
    .poll(async () => (await tripPlanner(request)).state, {
      message: 'the frozen feed is reported',
    })
    .toBe('available');
  await page.reload();
  await expect(date).toBeEnabled();
  await expect(fix).toHaveCount(0);
});
