import { readFile } from 'node:fs/promises';
import { buildFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';
import { finishVersion, finishVersionOn } from '../support/pricing';

// Its own distance, so no other scenario's build finds this one's routes already computed.
const COMPARE_DISTANCE_M = 925;
const SAME_RESULT_DISTANCE_M = 930;
const SLOT_GRIDS_DISTANCE_M = 987;

const THREE_MODES =
  'The pricing model prices a shared bike only together with a public transport trip: trips by shared bike alone are not part of these results.';

test.describe('Compare versions', () => {
  test('L-4 · three versions side by side mark the best value per row; the CSV holds names and goals', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, COMPARE_DISTANCE_M);
    await finishVersion(request, built.version, 'Baseline');
    // Only the goals the flat simulation does not read differ: one flat column serves all three.
    await finishVersion(request, built.version, 'Heavier ridership', { ridership_weight: 20 });
    await finishVersion(request, built.version, 'Higher floor', { lowest_price_chf: 0.9 });
    // The fake city sends every simulated traveller by public transport whatever the goals, so
    // no value is better than another: the answer's car shares are set here, as the API would
    // mark them when Version C has the lowest.
    await page.route('**/api/v1/comparisons?*', async (route) => {
      const answer = (await (await route.fetch()).json()) as {
        groups: {
          name: string;
          rows: {
            key: string;
            best: string[];
            values: Record<string, { value: number } | null>;
          }[];
        }[];
      };
      const row = answer.groups
        .find((group) => group.name === 'simulated')
        ?.rows.find((item) => item.key === 'share_car');
      for (const [letter, share] of [
        ['A', 0.5],
        ['B', 0.4],
        ['C', 0.3],
      ] as const) {
        Object.assign(row?.values[letter] ?? {}, { value: share });
      }
      Object.assign(row ?? {}, { best: ['C'] });
      await route.fulfill({ json: answer });
    });

    // L-3's primary opens L-4 with every finished version ticked.
    await page.goto(`/#/lab/${built.version}/result/B`);
    await page.reload();
    const main = page.getByRole('main');
    const compare = main.getByRole('button', { name: 'Compare versions →' });
    await expect(compare).toBeVisible();
    await expect(main.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    await compare.click();
    // At the slot L-3 showed.
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,B,C\\?period=0830$`));

    // The brief, the picker, the scope, no screen-wide tag, no date chip in the top bar.
    await expect(main.getByText('Versions of one city instance, side by side')).toBeVisible();
    const picker = main.getByRole('list', { name: 'Versions to compare' });
    await expect(picker.getByRole('button')).toHaveText([
      '✓ A · Mon 10 Mar 2025',
      '✓ B · Mon 10 Mar 2025',
      '✓ C · Mon 10 Mar 2025',
    ]);
    for (const pill of await picker.getByRole('button').all()) {
      await expect(pill).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(picker.getByText('Flat price 1.00 CHF · simulated · always shown')).toBeVisible();
    await expect(main.getByText('Geneva 3 km v1 · Mon 10 Mar 2025 · 08:30')).toBeVisible();
    await expect(page.getByText('Mon 10 Mar 2025 · 08:30', { exact: true })).toHaveCount(0);
    const title = main.getByRole('heading', { level: 2 });
    await expect(title).toHaveText(/^At 08:30, in the simulation, /);

    // The bars: one per column, flat first; the three-mode sentence.
    const bars = main.getByRole('list', { name: 'Simulated split of the travellers' });
    await expect(bars.getByRole('img')).toHaveCount(4);
    await expect(bars.getByRole('img').first()).toHaveAccessibleName(/^Flat price 1\.00 CHF: Car /);
    await expect(main.getByRole('list', { name: 'Modes' }).getByRole('listitem')).toHaveCount(3);
    await expect(main.getByText(THREE_MODES)).toBeVisible();

    // The table: columns, groups with their tags, the caption and the note.
    const table = main.getByTestId('compare-table');
    await expect(table.getByRole('columnheader')).toHaveText([
      'Row',
      'Flat price 1.00 CHF',
      'A · Mon 10 Mar',
      'B · Mon 10 Mar',
      'C · Mon 10 Mar',
    ]);
    await expect(table.getByTestId('group-head-simulated')).toContainText(
      'SIMULATIONSimulated travellers',
    );
    await expect(table.getByTestId('group-head-model')).toContainText(
      "PRICING MODEL'S RESULTPricing model's result",
    );
    await expect(table.getByTestId('group-head-derived')).toContainText(
      "Computed from the model's flows",
    );
    await expect(table.getByTestId('group-head-goals_that_differ')).toContainText(
      'Pricing goals that differ',
    );
    await expect(table.getByText('Shared bike', { exact: true })).toHaveCount(0);
    await expect(
      main.getByText(
        'Small figures: change against the flat-price column the version is simulated with. The pricing model is not run with a flat price: its rows show — there.',
      ),
    ).toBeVisible();
    await expect(main.getByText('same hubs, routes, travellers and bikes.')).toBeVisible();

    // The flat column shows — outside the simulated group.
    const profit = table.getByTestId('row-simulated-profit').getByRole('cell');
    await expect(profit.first()).not.toHaveText('—');
    const modelRidership = table.getByTestId('row-model-ridership').getByRole('cell');
    await expect(modelRidership.first()).toHaveText('—');

    // The best value of a row has the green ground: C's car share, and neither A's, B's nor the flat one.
    const carCells = table.getByTestId('row-simulated-share_car').getByRole('cell');
    await expect(carCells).toHaveText(['0 %', /^50 %/, /^40 %/, /^30 %/]);
    await expect(carCells.nth(3)).toHaveAttribute('data-best', '');
    for (const at of [0, 1, 2]) {
      await expect(carCells.nth(at)).not.toHaveAttribute('data-best', '');
    }
    await expect(title).toHaveText(
      'At 08:30, in the simulation, Version C has the lowest car share',
    );

    // Where prices differ: the heading, the caption and the map's selector and legend.
    await expect(
      main.getByRole('heading', {
        name: 'Hub pairs where the mean bike price differs most: Version C \u2212 Version B',
      }),
    ).toBeVisible();
    await expect(
      main.getByText(
        "Mean price per bike ride on the pair, weighted by the model's bike rides: a difference mixes a change of price with a change of who rides. Computed from the model's flows.",
      ),
    ).toBeVisible();
    const legend = page.getByRole('group', { name: 'Map legend' });
    await expect(legend).toContainText('Mean bike price: C \u2212 B');
    await expect(legend).toContainText("computed from the model's flows");
    await expect(legend).toContainText('CHF per ride');

    // The CSV is built in the browser from the loaded comparison: no request follows the click.
    const requests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/comparisons')) requests.push(request.url());
    });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      main.getByRole('button', { name: 'Export the table (CSV)' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`comparison-${built.version}-ABC.csv`);
    const file = await readFile(await download.path(), 'utf-8');
    for (const name of [
      'Version A · Baseline',
      'Version B · Heavier ridership',
      'Version C · Higher floor',
    ]) {
      expect(file).toContain(name);
    }
    expect(file).toMatch(/^lowest price of a ride \(CHF\),[^\r\n]*,0\.90\r$/m);
    expect(file).toMatch(/^ridership weight,[^\r\n]*,20,[^\r\n]*\r$/m);
    const header = file.split('\r\n').find((line) => line.startsWith('group,row,'));
    expect(header).toMatch(/^group,row,Flat price 1\.00 CHF,.*,source$/);
    expect(file).toContain("PRICING MODEL'S RESULT");
    expect(file).toContain("computed from the model's flows");
    expect(file).toContain('Simulated travellers · placeholder rule: half price, half travel time');
    expect(requests).toEqual([]);

    // Unticking a version rewrites the route in place and the columns follow.
    const history = await page.evaluate(() => window.history.length);
    await picker.getByRole('button', { name: '✓ B · Mon 10 Mar 2025' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,C\\?period=0830$`));
    expect(await page.evaluate(() => window.history.length)).toBe(history);
    await expect(table.getByRole('columnheader')).toHaveText([
      'Row',
      'Flat price 1.00 CHF',
      'A · Mon 10 Mar',
      'C · Mon 10 Mar',
    ]);
    await expect(main.getByRole('heading', { level: 2 })).not.toContainText('Version B');
    // Two ticked: the ticked pills are disabled.
    await expect(picker.getByRole('button', { name: '✓ A · Mon 10 Mar 2025' })).toBeDisabled();
    await expect(picker.getByRole('button', { name: '✓ C · Mon 10 Mar 2025' })).toBeDisabled();

    // A reload keeps the selection, read from the API alone.
    await page.reload();
    await expect(table.getByRole('columnheader')).toHaveText([
      'Row',
      'Flat price 1.00 CHF',
      'A · Mon 10 Mar',
      'C · Mon 10 Mar',
    ]);

    // Reticking restores the third column.
    await picker.getByRole('button', { name: 'B · Mon 10 Mar 2025', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,B,C\\?period=0830$`));
    await expect(table.getByRole('columnheader')).toHaveCount(5);

    // A letter that is not a finished version is an unknown link.
    await page.goto(`/#/lab/${built.version}/compare/A,Z`);
    await expect(
      main.getByText(
        'Nothing at this link: Geneva 3 km v1 has no Version Z. It may have been deleted.',
      ),
    ).toBeVisible();
  });

  test('L-4 · two versions with the same pricing model result say that no hub pair price differs', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, SAME_RESULT_DISTANCE_M);
    await finishVersion(request, built.version, 'Baseline');
    await finishVersion(request, built.version, 'Heavier ridership', { ridership_weight: 20 });
    await finishVersion(request, built.version, 'Higher floor', { lowest_price_chf: 0.9 });
    // B's goals with another flat price: the flat price is not read by the solve, so B and D
    // share one stored solve and differ only in the flat column they are simulated against.
    await finishVersion(request, built.version, 'Dearer flat price', {
      ridership_weight: 20,
      flat_price_per_ride_chf: 1.5,
    });

    await page.goto(`/#/lab/${built.version}/compare/B,D`);
    await page.reload();
    const main = page.getByRole('main');

    await expect(
      main.getByText(
        'Versions B and D have the same pricing model result: no hub pair price differs.',
      ),
    ).toBeVisible();
    await expect(main.getByText(/^Hub pairs where the mean bike price differs most/)).toHaveCount(
      0,
    );
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(
      /^At 08:30, versions B and D have the same prices; against a flat price of 1\.50 instead of 1\.00, their simulated car share is /,
    );
    const table = main.getByTestId('compare-table');
    await expect(table.getByRole('columnheader')).toHaveText([
      'Row',
      'Flat price 1.00 CHF · for B',
      'B · Mon 10 Mar',
      'Flat price 1.50 CHF · for D',
      'D · Mon 10 Mar',
    ]);
    await expect(page.getByLabel('Map shows').getByRole('option')).toHaveText([
      'Mean bike price: D \u2212 B',
      'Mean bike price: D \u2212 flat price',
      'Bike rides starting: D \u2212 B',
    ]);
  });

  test("S-5 · versions of two dates compare at 08:00 with their day lines; at 07:30 the version without the slot names its nearest slots and 'Compare at 07:00' moves the selector", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, SLOT_GRIDS_DISTANCE_M);
    // A every hour on a Tuesday, B every 30 minutes on a Saturday.
    await finishVersionOn(request, built.version, {
      date: '2025-03-11',
      from: '0600',
      to: '1000',
      every: 60,
    });
    await finishVersionOn(request, built.version, {
      date: '2025-03-15',
      from: '0700',
      to: '0900',
      every: 30,
    });
    const main = page.getByRole('main');
    const selector = page.getByRole('group', { name: 'Time slot' });
    const table = main.getByTestId('compare-table');
    const dayLines = main.getByTestId('compare-day-lines');

    // 08:00, both versions: dated pills, the different-dates note, the day lines and the table.
    await page.goto(`/#/lab/${built.version}/compare/A,B?period=0800`);
    await page.reload();
    const picker = main.getByRole('list', { name: 'Versions to compare' });
    await expect(picker.getByRole('button')).toHaveText([
      '✓ A · Tue 11 Mar 2025',
      '✓ B · Sat 15 Mar 2025',
    ]);
    await expect(
      main.getByText(
        'Versions A and B are on different dates: Tue 11 Mar 2025 and Sat 15 Mar 2025. The date changes only the timetable the trip options are queried on, not the demand.',
      ),
    ).toBeVisible();
    await expect(main.getByText('Geneva 3 km v1 · 08:00', { exact: true })).toBeVisible();
    await expect(selector).toHaveText('A and B · ‹08:00 ▾›');
    await expect(
      dayLines.getByRole('heading', { name: "Mean bike price per slot, each version's day" }),
    ).toBeVisible();
    await expect(dayLines.getByText("computed from the model's flows")).toBeVisible();
    await expect(
      dayLines.getByText(
        'On clock time: A every 1 h from 06:00 to 10:00, B every 30 min from 07:00 to 09:00. The green line is the slot compared below.',
      ),
    ).toBeVisible();
    const chart = dayLines.getByRole('img', {
      name: "Mean bike price per slot, each version's day",
    });
    await expect(chart.getByText('A · Tue 11 Mar')).toBeVisible();
    await expect(chart.getByText('B · Sat 15 Mar')).toBeVisible();
    await expect(chart.getByText(/^flat price 1\.00$/)).toBeVisible();
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(
      /^At 08:00, in the simulation, /,
    );
    const headers = table.getByRole('columnheader');
    await expect(headers.filter({ hasText: /^[AB] · / })).toHaveText([
      'A · Tue 11 Mar',
      'B · Sat 15 Mar',
    ]);
    await expect(table.getByTestId('row-simulated-slot_level')).toContainText(
      'Demand level of the slot',
    );
    // The day lines' Table view: the union of slot times, one column per version.
    await dayLines.getByRole('button', { name: 'Table' }).click();
    const lines = dayLines.getByRole('table', {
      name: "Mean bike price per slot, each version's day",
    });
    await expect(lines.getByRole('columnheader')).toHaveText([
      'Slot',
      'A · Tue 11 Mar',
      'B · Sat 15 Mar',
    ]);
    await expect(lines.getByRole('rowheader')).toHaveText([
      '06:00',
      '07:00',
      '07:30',
      '08:00',
      '08:30',
      '09:00',
      '10:00',
    ]);
    await expect(
      lines
        .getByRole('row', { name: /^06:00/ })
        .getByRole('cell')
        .last(),
    ).toHaveText('—');
    await dayLines.getByRole('button', { name: 'Table' }).click();

    // 07:30, chosen in the selector: A has no slot there and names its nearest slots.
    await selector.getByRole('button', { name: '08:00' }).click();
    await page
      .getByRole('listbox', { name: 'Time slot' })
      .getByRole('option', { name: '07:30' })
      .click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,B\\?period=0730$`));
    const panel = main.getByTestId('no-slot-A');
    await expect(
      panel.getByText(
        'No slot at 07:30 in Version A: it prices every 1 h. Its nearest slots are 07:00 and 08:00.',
      ),
    ).toBeVisible();
    await expect(headers.filter({ hasText: /^[AB] · / })).toHaveText(['B · Sat 15 Mar']);
    await expect(main.getByRole('heading', { level: 2 })).toHaveCount(0);
    await expect(main.getByTestId('compare-differences')).toHaveCount(0);
    // "Compare at" names the time before it is chosen; the selector names it after.
    await panel.getByRole('button', { name: 'Compare at 07:00' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,B\\?period=0700$`));
    await expect(selector).toHaveText('A and B · ‹07:00 ▾›');
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(/^At 07:00, /);
    await expect(headers.filter({ hasText: /^[AB] · / })).toHaveCount(2);

    // A link at a time no version prices: the panels, the day lines and the selector, no table.
    await page.goto(`/#/lab/${built.version}/compare/A,B?period=0530`);
    await page.reload();
    await expect(
      main.getByText(
        'No slot at 05:30 in Version A: it prices every 1 h. Its nearest slot is 06:00.',
      ),
    ).toBeVisible();
    await expect(
      main.getByText(
        'No slot at 05:30 in Version B: it prices every 30 min. Its nearest slot is 07:00.',
      ),
    ).toBeVisible();
    await expect(dayLines).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(main.getByRole('heading', { level: 2 })).toHaveCount(0);
    await expect(selector).toHaveText('A and B · ‹05:30 ▾›');

    // A link without a slot: the earliest priced slot of the versions, said so.
    await page.goto(`/#/lab/${built.version}/compare/A,B`);
    await page.reload();
    await expect(
      main.getByText(
        'The link names no time slot: this is 06:00, the earliest priced slot of the versions compared. Choose another in the bar above.',
      ),
    ).toBeVisible();

    // From Results for full day: "Compare versions →" opens Compare with this version picked
    // at the selected slot.
    await page.goto(`/#/lab/${built.version}/day/A?period=0800`);
    await page.reload();
    await main.getByRole('button', { name: 'Compare versions →' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/compare/A,B\\?period=0800$`));
    await expect(picker.getByRole('button', { name: '✓ A · Tue 11 Mar 2025' })).toBeVisible();
  });
});
