import { buildFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';
import {
  clock,
  createPricingVersion,
  hubPairResultsOf,
  hubResultsOf,
  insightTitle,
  must,
  offeredOptionsOf,
  optionNameOf,
  priceCellOf,
  runDayWithFailedSlot,
  runToResult,
  seedOnePeriodVersion,
  simulationOf,
  slotScopeOf,
  travellersOf,
  versionSlotsOf,
  waitForRun,
  waitForSimulationRule,
  type PricingResultAnswer,
} from '../support/pricing';

// Its own distance, so no other scenario's build finds this one's routes already computed.
const RESULT_DISTANCE_M = 930;
const PAIRS_DISTANCE_M = 940;
const OLDER_RULE_DISTANCE_M = 935;
// S-4 (story h4-1): a day of 13 slots whose 09:00 failed, one instance each.
const SELECTOR_DISTANCE_M = 931;
const LINKS_DISTANCE_M = 932;

/** 72240 → "72 240": a plain space groups the thousands. */
const grouped = (n: number) => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

test.describe('Result', () => {
  test("L-3 · the result leads with the simulated split with the model's prices against the simulated split with the flat price, labelled as simulation with the rule's name; the model's own split is under 'pricing model's result'", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, RESULT_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version, { name: 'Incentive' });
    const result = await runToResult(request, draft.id);

    const withPrices = simulationOf(result, 'model_prices');
    const flat = simulationOf(result, 'flat');
    const { car: versionCar, ptOnly: versionPt, ptBike: versionBike } = withPrices;
    const { car: flatCar, ptOnly: flatPt, ptBike: flatBike } = flat;
    const travellers = versionCar + versionPt + versionBike + withPrices.unserved;

    await page.goto(`/#/lab/${built.version}/result/${draft.letter}`);
    await page.reload();
    const main = page.getByRole('main');

    // The brief, its title and sentence, the scope; no tag heads the screen.
    await expect(main.getByText('Results per time slot · pipeline step 6')).toBeVisible();
    await expect(
      main.getByRole('heading', { level: 2, name: 'Results per time slot · Version A at 08:30' }),
    ).toBeVisible();
    await expect(
      main.getByText(
        "The pricing model's prices for this time slot, and the same travellers simulated twice: with these prices and with a flat bike price.",
      ),
    ).toBeVisible();
    // The scope names the slot shown: its date and time; the one slot is the last of its day.
    expect([result.slot, result.date]).toEqual(['0830', '2025-03-10']);
    const scope = `Version A · Incentive · Geneva 3 km v1 · Mon 10 Mar 2025 · ${slotScopeOf(await versionSlotsOf(request, draft.id), '0830')}`;
    expect(scope).toContain('· 08:30 · departures at 08:30 only · demand 100% of the baseline');
    await expect(main.getByText(scope, { exact: true })).toBeVisible();
    await expect(
      main.getByText(
        '08:30 is the last slot of the day: its prices cover departures at 08:30 only.',
      ),
    ).toBeVisible();
    // The link names no slot: the first priced slot, said so.
    await expect(
      main.getByText(
        'The link names no time slot: this is 08:30, the first priced slot of the version. Choose another in the bar above.',
      ),
    ).toBeVisible();

    // A link naming the slot (`?period=HHMM`) opens the same result, its scope naming that slot.
    await page.goto(`/#/lab/${built.version}/result/${draft.letter}?period=0830`);
    await page.reload();
    await expect(main.getByText(scope, { exact: true })).toBeVisible();
    await expect(main.getByText(/^The link names no time slot/)).toHaveCount(0);

    // The SIMULATION group.
    const simulation = page.getByTestId('simulation-group');
    await expect(simulation.getByText('SIMULATION', { exact: true })).toBeVisible();
    await expect(
      simulation.getByText('Simulated travellers · placeholder rule: half price, half travel time'),
    ).toBeVisible();
    const fewer = Math.round(((flatCar - versionCar) * 100) / travellers);
    const insight = insightTitle('A', fewer);
    await expect(simulation.getByRole('heading', { level: 2 })).toHaveText(insight);

    const flatAmount = (await (
      await request.get(`/api/v1/pricing-versions/${draft.id}`)
    ).json()) as {
      goals: { flat_price_per_ride_chf: number };
    };
    const flatLabel = `With a flat price ${flatAmount.goals.flat_price_per_ride_chf.toFixed(2)} CHF`;
    await expect(simulation.getByText("With Version A's prices", { exact: true })).toBeVisible();
    await expect(simulation.getByText(flatLabel, { exact: true })).toBeVisible();
    await expect(
      simulation.getByRole('img', {
        name: `With Version A's prices: Car ${grouped(versionCar)}, Public transport ${grouped(versionPt)}, Public transport + shared bike ${grouped(versionBike)}`,
      }),
    ).toBeVisible();
    await expect(
      simulation.getByRole('img', {
        name: `${flatLabel}: Car ${grouped(flatCar)}, Public transport ${grouped(flatPt)}, Public transport + shared bike ${grouped(flatBike)}`,
      }),
    ).toBeVisible();
    await expect(simulation.getByRole('list', { name: 'Modes' }).getByRole('listitem')).toHaveText([
      '🚗Car',
      '🚋Public transport',
      '🚋+🚲Public transport + shared bike',
    ]);
    const caption = simulation.getByText(/^Each of the /);
    await expect(caption).toHaveText(
      `Each of the ${grouped(travellers)} travellers of the slot takes the option that scores best on half price, half travel time, while a bike and a dock remain at its stations. ${grouped(withPrices.displaced)} did not get their first choice (no bike or dock); ${grouped(flat.displaced)} with the flat price. Travellers left with no option: ${grouped(withPrices.unserved)} · ${grouped(flat.unserved)}. A placeholder until the model's author defines the simulation. The pricing model prices a shared bike only together with a public transport trip: trips by shared bike alone are not part of these results.`,
    );

    // The model's own split: blue tag, title, one bar on the same scale, the sentence.
    const model = page.getByTestId('model-group');
    await expect(model.getByText("PRICING MODEL'S RESULT")).toBeVisible();
    await expect(model.getByText("The pricing model's own split")).toBeVisible();
    await expect(model.getByRole('img', { name: /^Version A, pricing model: Car / })).toBeVisible();
    await expect(model.getByText(/^Why it differs from the simulated split: /)).toBeVisible();
    // A simulated number never sits under the blue tag, nor a model number under the grey one.
    await expect(model.getByText('SIMULATION', { exact: true })).toHaveCount(0);
    await expect(model.getByText(/Simulated travellers/)).toHaveCount(0);
    await expect(simulation.getByText("PRICING MODEL'S RESULT")).toHaveCount(0);

    // Top to bottom: simulation, model, goals.
    const boxes = await Promise.all([
      simulation.boundingBox(),
      model.boundingBox(),
      page.getByRole('heading', { name: 'The three goals of this version' }).boundingBox(),
    ]);
    const [top, middle, bottom] = boxes.map((box) => box?.y ?? Number.NaN);
    expect(top).toBeLessThan(middle ?? 0);
    expect(middle).toBeLessThan(bottom ?? 0);

    // The four tiles, every figure the route's value, formatted.
    const profit = page.getByTestId('tile-profit');
    const ridershipTile = page.getByTestId('tile-ridership');
    const balance = page.getByTestId('tile-station_balance');
    const price = page.getByTestId('tile-average_bike_price');
    await expect(profit).toContainText('weight 1 · fixed');
    await expect(ridershipTile).toContainText('weight 8.00');
    await expect(balance).toContainText('stations empty or full at the end of the 08:30 slot');
    await expect(balance).not.toContainText('at its start');
    await expect(price).toContainText('Average bike price');
    await expect(
      main.getByText('simulated travellers · placeholder rule', { exact: true }),
    ).toHaveCount(4);
    const ridership = result.goals.find((goal) => goal.name === 'ridership');
    expect(ridership?.model_prices).not.toBeNull();
    await expect(ridershipTile.getByText(/^[\d ]+$/)).toHaveText(
      grouped(Math.round(ridership?.model_prices?.value ?? Number.NaN)),
    );
    await expect(ridershipTile).toContainText(
      `Pricing model: ${grouped(Math.round(ridership?.model?.value ?? Number.NaN))}`,
    );
  });

  test("L-3 · the metrics of the researchers' notebook are at the bottom, in the order and with the values of the API", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PAIRS_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version, { name: 'Metrics' });
    const result = await runToResult(request, draft.id);
    const metrics = result.advanced.package_metrics;
    expect(metrics).toHaveLength(27);

    await page.goto(`/#/lab/${built.version}/result/${draft.letter}`);
    await page.reload();

    const table = page.getByRole('table', { name: "Metrics of the researchers' notebook" });
    await table.scrollIntoViewIfNeeded();
    await expect(table.getByRole('rowheader')).toHaveText(metrics.map((item) => item.name));
    const value = (name: string) =>
      table
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name, exact: true }) })
        .getByRole('cell')
        .first();
    const number = (name: string) => metrics.find((item) => item.name === name)?.number?.value ?? 0;
    await expect(value('Number of OD Pairs')).toHaveText(grouped(number('Number of OD Pairs')));
    await expect(value('Total Multimodal Arcs')).toHaveText(
      grouped(number('Total Multimodal Arcs')),
    );
    await expect(value('p_max')).toHaveText(number('p_max').toFixed(3));
    // The fake model has no ride time: the package's money has no value, and no 0 stands for it.
    await expect(value('Revenue')).toHaveText('—');
    await expect(
      page.getByText('multiply the price by the minutes of the ride', { exact: false }),
    ).toBeVisible();
  });

  test("L-3 · the hub-pair table lists price and travellers per pair; Advanced view adds the solver's numbers", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, PAIRS_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version, { name: 'Incentive' });
    const result = await runToResult(request, draft.id);
    // The open slot's own count of hub pairs with routes: a build routes no pair.
    const routedPairs = must(
      result.hub_pairs_with_routes ?? undefined,
      'hub_pairs_with_routes',
    ).value;
    const { advanced } = result;
    const pairs = await hubPairResultsOf(request, draft.id);
    const hubs = await hubResultsOf(request, draft.id);
    const label = (id: string) => hubs.find((hub) => hub.hub_id === id)?.label ?? id;
    const withBike = pairs.filter((pair) => pair.min_bike_price !== null).length;
    const whole = (n: number) => grouped(Math.round(n));
    const money = (n: number) => n.toFixed(2);

    await page.goto(`/#/lab/${built.version}/result/${draft.letter}`);
    await page.reload();
    const main = page.getByRole('main');

    // The link counts the slot's pairs with routes and those with a bike option offered.
    const link = main.getByRole('button', { name: /^Price and flow per hub pair \(/ });
    await expect(link).toHaveText(
      `▸ Price and flow per hub pair (${grouped(routedPairs)} hub pairs, ${grouped(withBike)} with a bike option offered)`,
    );
    await link.click();

    const table = main.getByRole('table', { name: 'Price and flow per hub pair' });
    await expect(table).toBeVisible();
    for (const heading of [
      'From → to',
      'Mean bike price',
      'Bike options',
      'Car',
      'PT',
      'PT + bike',
    ]) {
      await expect(table.getByRole('button', { name: heading, exact: true })).toBeVisible();
    }
    await expect(table.getByRole('button', { name: 'Bike', exact: true })).toHaveCount(0);
    await expect(table.getByText("PRICING MODEL'S RESULT")).toBeVisible();
    await expect(
      main.getByText(
        "Mean bike price: per ride, weighted by the model's bike rides on the pair, with the lowest and highest price offered.",
      ),
    ).toBeVisible();
    await expect(main.getByText("computed from the model's flows", { exact: true })).toBeVisible();

    // The rows are the route's rows, in its order, with its figures formatted as the screen does.
    const rows = table.getByRole('row').filter({ hasText: 'Show on map' });
    await expect(rows).toHaveCount(pairs.length);
    const first = must(pairs[0], 'the first hub pair');
    const cells = rows.first().getByRole('cell');
    const travellers = travellersOf(first);
    await expect(cells.nth(0)).toHaveText(
      `${label(first.origin_hub)} → ${label(first.destination_hub)}`,
    );
    await expect(cells.nth(1)).toContainText(priceCellOf(first));
    await expect(cells.nth(3)).toHaveText(whole(travellers.car));
    await expect(cells.nth(4)).toHaveText(whole(travellers.pt));
    await expect(cells.nth(5)).toHaveText(whole(travellers.ptBike));

    // A row with offered options opens them under it, named by their legs.
    const open = must(
      pairs.find((pair) => offeredOptionsOf(pair).length > 0),
      'a hub pair with an offered bike option',
    );
    const expected = offeredOptionsOf(open);
    await rows
      .filter({ hasText: `${label(open.origin_hub)} → ${label(open.destination_hub)}` })
      .first()
      .click();
    const options = main.getByRole('table', { name: 'Offered bike options' });
    const optionRows = options.getByRole('row').filter({ hasNotText: 'Option, by its legs' });
    await expect(optionRows).toHaveCount(expected.length);
    for (const [at, option] of expected.entries()) {
      const row = optionRows.nth(at);
      await expect(row.getByRole('cell').nth(0)).toHaveText(optionNameOf(option.legs));
      await expect(row.getByRole('cell').nth(1)).toHaveText(
        `${String(Math.round(option.duration.value / 60))} min`,
      );
      await expect(row.getByRole('cell').nth(3)).toHaveText(money(option.bike_price?.value ?? 0));
    }

    // A column sorts and says so.
    const price = table.getByRole('columnheader', { name: /^Mean bike price/ });
    await price.getByRole('button').click();
    await expect(price).toHaveAttribute('aria-sort', 'ascending');
    await price.getByRole('button').click();
    await expect(price).toHaveAttribute('aria-sort', 'descending');

    // The map: the legend of the selected measure, then another.
    const legend = page.getByRole('group', { name: 'Map legend' });
    await expect(legend).toHaveText(
      /^Bike rides starting at each hub, 08:30 slot · One disc per hub; a bike ride is one bike leg\. Computed from the model's flows\.few.*many$/,
    );
    await page
      .getByRole('combobox', { name: 'Map shows' })
      .selectOption({ label: 'Bike rides ending at each hub' });
    await expect(legend).toContainText(/^Bike rides ending at each hub, 08:30 slot · /);

    // "Show on map" presses one pair; "Hide map" gives the card the whole width.
    const show = rows.first().getByRole('button', { name: 'Show on map' });
    await show.click();
    await expect(show).toHaveAttribute('aria-pressed', 'true');
    await show.click();
    await expect(show).toHaveAttribute('aria-pressed', 'false');
    const map = page.getByRole('region', { name: 'Map' });
    await expect(map).toBeVisible();
    await page.getByRole('button', { name: 'Hide map' }).click();
    await expect(map).toBeHidden();
    await page.getByRole('button', { name: 'Show map' }).click();
    await expect(map).toBeVisible();

    // Advanced view: absent with the switch off, present with it on, and remembered on reload.
    const title = main.getByRole('heading', { level: 2, name: 'Advanced view' });
    await expect(title).toHaveCount(0);
    await page.getByRole('switch', { name: 'Advanced view' }).click();
    await expect(title).toBeVisible();
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Advanced view' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(title).toBeVisible();

    const group = (name: string) => main.getByRole('region', { name, exact: true });
    const cell = (name: string, label: string) =>
      group(name)
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
        .getByRole('cell');
    const number = (name: string) => advanced.numbers[name]?.value;
    const textOf = (value: number | undefined, show: (n: number) => string) =>
      value === undefined ? '—' : show(value);

    // What the solver maximised: a term is listed only when the API returns it (the residual
    // check passed), and the objective value always is.
    const objective = 'What the solver maximised';
    const terms = [
      ['objective_term_ridership', 'Ridership term'],
      ['objective_term_revenue', '+ Revenue'],
      ['objective_term_cost', '− Cost'],
      ['objective_term_station_balance', '+ Station balance term'],
    ] as const;
    await expect(
      group(objective).getByRole('rowheader', {
        name: /^(Ridership term|\+ Revenue|− Cost|\+ Station balance term)$/,
      }),
    ).toHaveCount(terms.filter(([name]) => number(name) !== undefined).length);
    for (const [name, label] of terms.filter(([key]) => number(key) !== undefined)) {
      await expect(cell(objective, label)).toHaveText(textOf(number(name), whole));
    }
    await expect(cell(objective, '= Objective value')).toContainText(
      textOf(number('objective_value'), whole),
    );
    await expect(cell(objective, '= Objective value')).toContainText("PRICING MODEL'S RESULT");

    // The solver's numbers, as the screen words them.
    await expect(cell('Solver', 'Solution time')).toHaveText(
      textOf(number('solution_time_s'), (n) => `${n.toFixed(1)} s`),
    );
    await expect(cell('Solver', 'Optimality gap')).toHaveText(
      textOf(number('gap_pct'), (n) => `${n.toFixed(2)} %`),
    );
    await expect(cell('Solver', 'Status')).toHaveText(
      { OPTIMAL: 'optimal', SUBOPTIMAL: 'suboptimal', TIME_LIMIT: 'stopped with a solution' }[
        advanced.solver_status_name
      ] ?? advanced.solver_status_name.toLowerCase().replaceAll('_', ' '),
    );
    await expect(cell('Solver', 'Hub pairs · bike options offered')).toHaveText(
      `${grouped(routedPairs)} · ${grouped(
        pairs.reduce((sum, pair) => sum + offeredOptionsOf(pair).length, 0),
      )}`,
    );
    await expect(cell('Solver', 'Stopped before the search ended')).toHaveText(
      number('time_limit_reached') === 1 ? 'yes' : 'no',
    );

    // The simulation: the rule and each scheme's figures.
    const [modelPrices, flat] = [
      must(
        result.simulations.find((item) => item.price_scheme === 'model_prices'),
        'the simulation with the model prices',
      ),
      must(
        result.simulations.find((item) => item.price_scheme === 'flat'),
        'the simulation with the flat price',
      ),
    ];
    const weight = (name: string) => String(modelPrices.rule_parameters[name]);
    await expect(group('Traveller simulation')).toContainText(
      `Rule: ${modelPrices.rule_id} v${String(modelPrices.rule_version)} · price weight ${weight('price_weight')} · time weight ${weight('time_weight')} · placeholder`,
    );
    await expect(
      cell('Traveller simulation', 'Bike rides · with these prices / with the flat price'),
    ).toHaveText(`${whole(modelPrices.bike_rides.value)} / ${whole(flat.bike_rides.value)}`);
    const profit = (item: typeof modelPrices) => whole(item.revenue.value - item.cost.value);
    await expect(
      cell('Traveller simulation', 'Revenue − cost · with these prices / with the flat price'),
    ).toHaveText(`${profit(modelPrices)} / ${profit(flat)}`);
    await expect(group('Traveller simulation')).toContainText(
      'A bike ride is one bike leg; an option with two bike legs counts two rides',
    );

    // About this result.
    const about = 'About this result';
    const provenance = result.provenance;
    expect(provenance.timetable_operator).toBe('tpg');
    // The package version does not tell two deliveries of the model apart: the source hash does.
    expect(provenance.package_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    await expect(cell(about, 'Pricing model')).toHaveText(
      `package ${provenance.package_version ?? 'not recorded'} · commit ${provenance.package_commit?.slice(0, 7) ?? 'not recorded'} · source hash ${provenance.package_fingerprint.slice(0, 8)}${provenance.package_dirty === true ? ', uncommitted changes' : ''}`,
    );
    await expect(cell(about, 'Solver')).toHaveText(
      new RegExp(
        `^Gurobi ${provenance.gurobi_version} · ${provenance.licence_kind === 'full' ? 'full' : 'size-limited'} licence · status `,
      ),
    );
    await expect(cell(about, 'Timetable')).toHaveText(
      /^tpg · valid .+ to .+ · .+, routes asked as /,
    );
    await expect(cell(about, 'Bike stations')).toHaveText(
      new RegExp(
        `^${new URL(provenance.bike_stations_source_url ?? '').host.replaceAll('.', '\\.')} · fetched `,
      ),
    );
    await expect(cell(about, 'Simulation')).toHaveText(
      new RegExp(
        `^${modelPrices.rule_id} v${String(modelPrices.rule_version)} · \\d{1,2} [A-Z][a-z]{2} \\d{4}$`,
      ),
    );
    await expect(cell(about, 'Demonstrator')).toHaveText(provenance.demonstrator_version);

    // No screen names a solver time limit.
    expect((await page.content()).toLowerCase()).not.toContain('time limit');
  });

  test("L-3 · a version simulated with an older rule names that rule; simulating it again adds the current rule's numbers without solving, with the solver unavailable", async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, OLDER_RULE_DISTANCE_M);
    const draft = await createPricingVersion(request, built.version);
    await runToResult(request, draft.id);
    await waitForSimulationRule(request, 1);
    const before = (await (await request.get(`/api/v1/pricing-versions/${draft.id}`)).json()) as {
      run_id: string;
    };

    // A new rule version, the simulation held at its step, and no solver: a simulation reads the
    // stored solve.
    await control.setPricingModel({
      simulation_rule: { version: 2, price_weight: 0.6, time_weight: 0.4 },
      hold_at: 'traveller_simulation',
    });
    await control.makeUnavailable('solver', 'The Gurobi licence is not available.');
    await waitForSimulationRule(request, 2);

    await page.goto(`/#/lab/${built.version}/result/${draft.letter}`);
    await page.reload();
    const main = page.getByRole('main');
    const menu = page.getByRole('complementary', { name: 'Menu' });
    const box = page.getByTestId('older-rule');
    await expect(
      box.getByText(
        "Simulated with an older rule. These simulations used the placeholder rule v1; the Lab now simulates with v2. The pricing model's numbers do not change.",
      ),
    ).toBeVisible();
    const simulation = page.getByTestId('simulation-group');
    await expect(
      simulation.getByText(
        'Simulated travellers · placeholder rule: half price, half travel time · older rule (v1)',
      ),
    ).toBeVisible();
    const older = (await (
      await request.get(`/api/v1/pricing-versions/${draft.id}/result`)
    ).json()) as Parameters<typeof simulationOf>[0];
    const olderCar = simulationOf(older, 'model_prices').car;
    const barOf = (car: number) =>
      simulation.getByRole('img', {
        name: new RegExp(`^With Version A's prices: Car ${grouped(car)},`),
      });
    await expect(barOf(olderCar)).toBeVisible();

    // Simulate again: the row and the box say so, the old figures stay.
    await box.getByRole('button', { name: 'Simulate again with v2' }).click();
    await expect(menu.getByRole('button', { name: /Version A .*● simulating$/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(box.getByText(/Traveller simulation · running for \d+ s/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(box.getByRole('button')).toHaveCount(0);
    await expect(barOf(olderCar)).toBeVisible();
    await page.getByRole('switch', { name: 'Advanced view' }).click();
    await expect(
      main.getByText('Earlier simulations of this version', { exact: true }),
    ).toBeVisible();

    // The run ends: the figures are those of the result route (rule 2), the box goes.
    const [simulationRun] = await control.activeRunIds();
    expect(simulationRun).toBeDefined();
    await control.releaseRun(simulationRun ?? '');
    const ended = await waitForRun(request, simulationRun ?? '', 'succeeded');
    expect(ended.kind).toBe('simulation');
    expect(ended.steps.map((step) => step.step)).toEqual(['traveller_simulation']);
    await expect(page.getByTestId('older-rule')).toHaveCount(0);
    const current = (await (
      await request.get(`/api/v1/pricing-versions/${draft.id}/result`)
    ).json()) as Parameters<typeof simulationOf>[0];
    expect(current.simulations.every((item) => item.rule_version === 2)).toBe(true);
    await expect(barOf(simulationOf(current, 'model_prices').car)).toBeVisible();
    await expect(simulation.getByText(/· older rule \(v/)).toHaveCount(0);
    await expect(menu.getByRole('button', { name: /Version A .*✓ result$/ })).toBeVisible();
    const after = (await (await request.get(`/api/v1/pricing-versions/${draft.id}`)).json()) as {
      run_id: string;
    };
    expect(after.run_id).toBe(before.run_id);

    // "Duplicate" opens the next draft's L-2; "Delete…" asks first and "Keep" closes it.
    await main.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page).toHaveURL(new RegExp(`#/lab/${built.version}/pricing/B$`));
    await page.goto(`/#/lab/${built.version}/result/${draft.letter}`);
    await main.getByRole('button', { name: 'Delete…' }).click();
    await expect(
      main.getByText(
        'Delete Version A · Version A? This removes its goals and its result. Other versions of Geneva 3 km v1 stay. This cannot be undone.',
      ),
    ).toBeVisible();
    await main.getByRole('button', { name: 'Keep' }).click();
    await expect(main.getByRole('button', { name: 'Delete Version A' })).toHaveCount(0);
    expect((await request.get(`/api/v1/pricing-versions/${draft.id}`)).status()).toBe(200);
  });

  test('S-4 · the slot selector steps over priced slots, lists 09:00 as not priced and writes ?period=; Results per time slot names only the slot shown', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, SELECTOR_DISTANCE_M);
    const version = await runDayWithFailedSlot(request, control, built.version, {
      name: 'Day, incentive',
    });
    const slots = await versionSlotsOf(request, version.id);

    // The three result routes and `/slots` agree on what is priced (H1's parser, one predicate).
    const read = async (name: string, params: Record<string, string> = {}) =>
      request.get(`/api/v1/pricing-versions/${version.id}/${name}`, { params });
    for (const name of ['result', 'hub-pair-results', 'hub-results']) {
      const flags = async (params: Record<string, string> = {}) => {
        const body = (await (await read(name, params)).json()) as PricingResultAnswer;
        return [body.slot, body.slot_defaulted, body.slot_not_priced];
      };
      expect(await flags({ period: '0800' })).toEqual(['0800', false, null]);
      expect(await flags({ period: '0900' })).toEqual(['0600', false, '0900']);
      expect(await flags()).toEqual(['0600', true, null]);
      const unknown = await read(name, { period: '0730' });
      expect([unknown.status(), ((await unknown.json()) as { code: string }).code]).toEqual([
        422,
        'slot_unknown',
      ]);
    }
    const listed = (await (await read('slots')).json()) as {
      slots: { slot: string; priced: boolean }[];
    };
    expect(listed.slots.filter((item) => !item.priced).map((item) => item.slot)).toEqual(['0900']);

    await page.goto(`/#/lab/${built.version}/result/${version.letter}?period=0800`);
    await page.reload();
    const main = page.getByRole('main');
    const selector = page.getByRole('group', { name: 'Time slot' });
    const title = main.getByRole('heading', { level: 2, name: /^Results per time slot · / });
    const legend = page.getByRole('group', { name: 'Map legend' });
    const balance = page.getByTestId('tile-station_balance');
    const scopeAt = (slot: string) =>
      main.getByText(
        `Version ${version.letter} · Day, incentive · Geneva 3 km v1 · Mon 10 Mar 2025 · ${slotScopeOf(slots, slot)}`,
        { exact: true },
      );
    /** Every label that names a time names `slot`, and none names another. */
    const namesOnly = async (slot: string) => {
      const time = clock(slot);
      await expect(selector).toHaveText(`Mon 10 Mar 2025 · ‹${time} ▾›`);
      await expect(title).toHaveText(
        `Results per time slot · Version ${version.letter} at ${time}`,
      );
      await expect(scopeAt(slot)).toBeVisible();
      await expect(balance).toContainText(`stations empty or full at the end of the ${time} slot`);
      await expect(legend).toContainText(`Bike rides starting at each hub, ${time} slot · `);
      // The scope names the next slot too: "prices hold until {next}".
      const next = clock(
        must(slots[slots.findIndex((item) => item.slot === slot) + 1], 'the next slot').slot,
      );
      const others = ['08:00', '09:00', '10:00', '14:00'].filter(
        (item) => item !== time && item !== next,
      );
      const text = (await main.textContent()) ?? '';
      for (const other of others) expect(text).not.toContain(other);
      expect(text).not.toMatch(/at \d\d:\d\d · at \d\d:\d\d/);
    };

    await expect(page.getByLabel('Breadcrumb')).toHaveText(
      'Geneva 3 km v1 › Pricing versions › Day, incentive › Results per time slot',
    );
    await expect(main.getByText('Results per time slot · pipeline step 6')).toBeVisible();
    await namesOnly('0800');
    // No info line: the slot named is priced and is not the last.
    await expect(main.getByRole('note')).toHaveCount(0);

    // › steps over 09:00, not priced.
    await selector.getByRole('button', { name: 'Next slot' }).click();
    await expect(page).toHaveURL(/\?period=1000$/);
    await namesOnly('1000');
    await selector.getByRole('button', { name: 'Previous slot' }).click();
    await expect(page).toHaveURL(/\?period=0800$/);
    await namesOnly('0800');

    // ▾ lists every slot: 09:00 struck through and written "not priced", the last slot its
    // departures only.
    await selector.getByRole('button', { name: '08:00' }).click();
    const list = page.getByRole('listbox', { name: 'Time slot' });
    await expect(list.getByRole('option')).toHaveCount(13);
    const notPriced = list.getByRole('option', { name: '09:00 · not priced' });
    await expect(notPriced).toBeDisabled();
    expect(await notPriced.evaluate((item) => getComputedStyle(item).textDecorationLine)).toBe(
      'line-through',
    );
    await expect(
      list.getByRole('option', { name: '18:00 · departures at 18:00 only' }),
    ).toBeEnabled();
    await expect(list.getByRole('option', { name: '08:00' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await list.getByRole('option', { name: '14:00' }).click();
    await expect(page).toHaveURL(/\?period=1400$/);
    await expect(list).toHaveCount(0);
    await namesOnly('1400');

    // ‹ is off on the first priced slot, › on the last.
    await page.goto(`/#/lab/${built.version}/result/${version.letter}?period=0600`);
    await expect(selector.getByRole('button', { name: 'Previous slot' })).toBeDisabled();
    await page.goto(`/#/lab/${built.version}/result/${version.letter}?period=1800`);
    await expect(selector.getByRole('button', { name: 'Next slot' })).toBeDisabled();
    await page.goto(`/#/lab/${built.version}/result/${version.letter}?period=1400`);
    await namesOnly('1400');

    // Back to Results for full day at the slot shown; the selector is the chart's slot.
    await main.getByRole('button', { name: '← Results for full day' }).click();
    await expect(page).toHaveURL(new RegExp(`/day/${version.letter}\\?period=1400$`));
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹14:00 ▾›');
    const lead = main.getByRole('region', { name: 'Bike price per ride, slot by slot' });
    await expect(lead.getByRole('button', { name: /^14:00 · / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await lead.getByRole('button', { name: /^11:00 · / }).click();
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹11:00 ▾›');
    await selector.getByRole('button', { name: 'Next slot' }).click();
    await expect(page).toHaveURL(/\?period=1200$/);
    await expect(lead.getByRole('button', { name: /^12:00 · / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Back and reload keep the slot.
    await page.goBack();
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹11:00 ▾›');
    await page.reload();
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹11:00 ▾›');
  });

  test('S-4 · a link without a slot opens the first priced slot and says so; a link to 09:00 shows 06:00 with its note; the last slot covers its departures only; a migrated result carries its label', async ({
    page,
    request,
    control,
  }) => {
    const built = await buildFakeInstance(request, control, LINKS_DISTANCE_M);
    const version = await runDayWithFailedSlot(request, control, built.version, {
      name: 'Day, incentive',
    });
    const slots = await versionSlotsOf(request, version.id);
    const main = page.getByRole('main');
    const selector = page.getByRole('group', { name: 'Time slot' });
    const title = main.getByRole('heading', { level: 2, name: /^Results per time slot · / });
    const notes = main.getByRole('note');
    const base = `/#/lab/${built.version}/result/${version.letter}`;

    // No `?period=`: the first priced slot, said so; the link is left as opened.
    await page.goto(base);
    await page.reload();
    await expect(title).toHaveText(`Results per time slot · Version ${version.letter} at 06:00`);
    await expect(notes).toHaveText([
      'The link names no time slot: this is 06:00, the first priced slot of the version. Choose another in the bar above.',
    ]);
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹06:00 ▾›');
    expect(page.url()).toMatch(new RegExp(`/result/${version.letter}$`));

    // A link to 09:00, not priced: 06:00 with its note; the link stays.
    await page.goto(`${base}?period=0900`);
    await page.reload();
    await expect(title).toHaveText(`Results per time slot · Version ${version.letter} at 06:00`);
    await expect(notes).toHaveText(['09:00 is not priced in this version: showing 06:00.']);
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹06:00 ▾›');
    expect(page.url()).toMatch(/\?period=0900$/);

    // The last slot covers its departures only.
    await page.goto(`${base}?period=1800`);
    await page.reload();
    await expect(title).toHaveText(`Results per time slot · Version ${version.letter} at 18:00`);
    const lastScope = `Version ${version.letter} · Day, incentive · Geneva 3 km v1 · Mon 10 Mar 2025 · ${slotScopeOf(slots, '1800')}`;
    expect(lastScope).toContain('· 18:00 · departures at 18:00 only · ');
    await expect(main.getByText(lastScope, { exact: true })).toBeVisible();
    await expect(notes).toHaveText([
      '18:00 is the last slot of the day: its prices cover departures at 18:00 only.',
    ]);

    // A migrated version: the § 10.1 label in place of the slot's part, no last-slot text.
    const migrated = await seedOnePeriodVersion(request, built.version, 'Migrated');
    await page.goto(`/#/lab/${built.version}/result/${migrated.letter}`);
    await page.reload();
    await expect(
      main.getByText(
        `Version ${migrated.letter} · Migrated · Geneva 3 km v1 · Mon 10 Mar 2025 · Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(title).toHaveText(`Results per time slot · Version ${migrated.letter} at 08:30`);
    await expect(page.getByTestId('tile-station_balance')).toContainText(
      'stations empty or full at the end of the 08:30 slot',
    );
    await expect(page.getByRole('group', { name: 'Map legend' })).toContainText(
      'Bike rides starting at each hub, 08:30 slot · ',
    );
    await expect(main.getByText(/is the last slot of the day/)).toHaveCount(0);
    await expect(main.getByText(/departures at .* only/)).toHaveCount(0);
    await selector.getByRole('button', { name: '08:30' }).click();
    const list = page.getByRole('listbox', { name: 'Time slot' });
    await expect(list.getByRole('option')).toHaveText(['08:30']);
    await expect(list.getByText(/only/)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);

    // A legacy link opens the one slot through the API's slot parser.
    await page.goto(`/#/lab/${built.version}/result/${migrated.letter}?period=mon-08`);
    await page.reload();
    await expect(title).toHaveText(`Results per time slot · Version ${migrated.letter} at 08:30`);
    await expect(selector).toHaveText('Mon 10 Mar 2025 · ‹08:30 ▾›');
  });
});
