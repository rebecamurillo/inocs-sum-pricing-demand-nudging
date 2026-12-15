import { buildFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';

interface VersionAnswer {
  routes: unknown;
}

// Not the 900 m of the other scenarios: artefacts outlive a reset and are keyed by parameters.
const FAILING_BUILD_DISTANCE_M = 950;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test.describe('Lab', () => {
  test('L-1 · a build is stored with its counts and no Routes line', async ({
    page,
    request,
    control,
  }) => {
    // Both queries and both kinds, on pairs the fake city requests: a build sends none of them,
    // since its steps are area and hubs; a day run's slots route the pairs (day-run-api.spec.ts).
    await control.setPricingModel({
      route_failures: [
        {
          origin_hub: 'H1',
          destination_hub: 'H6',
          query: 'pt_bike',
          kind: 'technical',
          message: 'trip planner timeout',
        },
        {
          origin_hub: 'H2',
          destination_hub: 'H6',
          query: 'pt_bike',
          kind: 'no_route',
          message: 'no public transport route',
        },
        {
          origin_hub: 'H1',
          destination_hub: 'H2',
          query: 'car',
          kind: 'no_route',
          message: 'no car route',
        },
        {
          origin_hub: 'H6',
          destination_hub: 'H1',
          query: 'car',
          kind: 'technical',
          message: 'trip planner timeout',
        },
      ],
    });
    const { version } = await buildFakeInstance(request, control, FAILING_BUILD_DISTANCE_M);
    const answer = (await (
      await request.get(`/api/v1/instance-versions/${version}`)
    ).json()) as VersionAnswer;
    expect(answer.routes).toBeNull();

    await page.goto(`/#/lab/${version}`);

    // The saved card: the brief, the ready line, the three counts, the baseline and the edit action.
    await expect(page.getByText('City instance · pipeline steps 1 to 4')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Geneva 3 km' })).toBeVisible();
    await expect(
      page.getByText(/^Ready · saved \d{1,2} [A-Z][a-z]{2} \d{4} · used by 0 pricing versions$/),
    ).toBeVisible();
    for (const countLabel of [
      'Stops and platforms',
      'Bike stations',
      'Hubs',
      'Travellers per hub pair (baseline)',
    ]) {
      await expect(
        page.getByRole('term').filter({ hasText: new RegExp(`^${escaped(countLabel)}$`) }),
      ).toBeVisible();
    }
    await expect(page.getByRole('term').filter({ hasText: /^Hub pairs with routes$/ })).toHaveCount(
      0,
    );
    await expect(page.getByRole('button', { name: 'Edit as a new version' })).toBeVisible();
    // The data set's own name, written once.
    await expect(
      page.getByRole('definition').filter({ hasText: /^Geneva · tpg \+ Donkey Republic$/ }),
    ).toBeVisible();
    await expect(page.getByLabel('Breadcrumb')).toHaveText('Geneva 3 km v1 › Instance set-up');
    // No date chip in the top bar: each view names its own date and slot.
    await expect(page.getByText('Mon 10 Mar 2025 · 08:30', { exact: true })).toHaveCount(0);

    // No Routes line and no table of failures: the build has no routes step.
    await expect(page.getByText(/^Routes:/)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /^Show the .* hub pairs? without a route$/ }),
    ).toHaveCount(0);
  });

  test('L-1 · the city instance names its baseline and its bikes, and no period', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    await page.goto(`/#/lab/${version}`);

    await expect(
      page.getByText(
        "The study area prepared for the pricing model: stops and bike stations, hubs, and the travellers' baseline. Routes, travellers and bikes are prepared for each time slot when a pricing version runs.",
        { exact: true },
      ),
    ).toBeVisible();
    // The fourth count (after stops, bike stations and hubs: a build routes no hub pair) is the
    // version's min_demand to max_demand, not a built number.
    await expect(page.getByRole('term').nth(3)).toHaveText('Travellers per hub pair (baseline)');
    await expect(page.getByRole('definition').nth(3)).toHaveText('10 to 70');
    const people = page.getByRole('region', { name: 'Travellers and bikes' });
    await expect(
      people
        .getByRole('term')
        .filter({ hasText: /^Bikes at the stations \(one random draw, the same at every slot\)$/ }),
    ).toBeVisible();
    await expect(
      people.getByText(
        'Drawn once for this city instance version; each time slot scales it by its demand level.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Area' })
        .getByText(/Timetable valid 15 Dec 2024 to 13 Dec 2025/),
    ).toBeVisible();

    await expect(page.getByText(/Periods\sprepared/)).toHaveCount(0);
    await expect(page.getByText(/arrive by 08:30/)).toHaveCount(0);
    await expect(page.getByText(/Travellers in the\speriod/)).toHaveCount(0);
  });
});
