import { describe, expect, it } from 'vitest';
import {
  fakeComparison,
  samplePairDifference,
  fakePricing,
  pricingRulesOf,
  samplePricingDraft,
  samplePricingGoals,
  samplePricingResult,
  sampleHubPairResults,
  sampleHubResults,
  sampleSealedPricing,
  sampleShowcase,
  sampleStoredSimulations,
  sampleDayPricing,
  sampleVersionSlots,
  SAMPLE_DAY,
  sampleDayOf,
  sampleDayRunningAgain,
  sampleDayNotComputed,
  sampleOnePeriodDay,
  sampleHalfHourDay,
  sampleHubPairSlotPrices,
} from './fake-pricing-gateway';

describe('the in-memory pricing gateway', () => {
  it('reports every amount and the options as rules', () => {
    const rules = pricingRulesOf({
      ...samplePricingGoals,
      lowest_price_chf: -0.5,
      max_displayed_options: 0,
    });
    expect(rules.filter((rule) => !rule.passed).map((rule) => [rule.field, rule.message])).toEqual([
      ['lowest_price_chf', 'Lowest price of a ride must be 0 or more: now -0.5'],
      ['max_displayed_options', 'Bike options shown per hub pair must be at least 1: now 0'],
    ]);
  });

  it('starts drafts under running letters, keeping the values of the last sealed version', async () => {
    const { gateway } = fakePricing();

    const first = await gateway.create('geneva-3km.v1');
    expect(first.keptFrom).toBeNull();
    await gateway.run(first.id);
    const second = await gateway.create('geneva-3km.v1');

    expect([first.letter, second.letter]).toEqual(['A', 'B']);
    expect(second.keptFrom).toEqual({ id: 'geneva-3km.v1.A', letter: 'A' });
  });

  it('starts a duplicate from the goals of the version it names and keeps the run id of a run', async () => {
    const { gateway, versions } = fakePricing([
      samplePricingDraft({ id: 'geneva-3km.v1.A', letter: 'A', goals: { pt_fare_chf: 3 } }),
    ]);

    const copy = await gateway.create('geneva-3km.v1', 'geneva-3km.v1.A');
    await gateway.run(copy.id);

    expect(copy.basedOnId).toBe('geneva-3km.v1.A');
    expect(copy.goals.pt_fare_chf).toBe(3);
    expect(versions().find((version) => version.id === copy.id)?.runId).toBe('run-pricing-B');
  });

  it('keeps a patched value and name as sent and answers the rules', async () => {
    const { gateway } = fakePricing([samplePricingDraft()]);

    const answer = await gateway.patch('geneva-3km.v1.D', { cost_bike_chf: -1, name: ' Cheaper ' });

    expect(answer.goals.cost_bike_chf).toBe(-1);
    expect(answer.name).toBe('Cheaper');
    expect(answer.rules.some((rule) => !rule.passed)).toBe(true);
    expect(await gateway.get('geneva-3km.v1.D')).toEqual(answer);
  });

  it('refuses a run of a draft that breaks a rule and seals one that does not', async () => {
    const { gateway, versions } = fakePricing([
      samplePricingDraft({ goals: { max_displayed_options: 0 } }),
    ]);
    expect((await gateway.run('geneva-3km.v1.D')).kind).toBe('refused');
    await gateway.patch('geneva-3km.v1.D', { max_displayed_options: 5 });

    expect(await gateway.run('geneva-3km.v1.D')).toEqual({
      kind: 'queued',
      runId: 'run-pricing-D',
    });
    expect(versions()[0]).toMatchObject({ status: 'sealed', state: 'queued' });
    await expect(gateway.patch('geneva-3km.v1.D', { cost_bike_chf: 1 })).rejects.toThrow();
  });

  it('refuses a run with the code and the detail of the API: a broken rule, a day without a date', async () => {
    const { gateway } = fakePricing([
      samplePricingDraft({ goals: { max_displayed_options: 0 } }),
      samplePricingDraft({
        id: 'geneva-3km.v1.E',
        letter: 'E',
        day: { date: null, from: '0830', to: '0830', every: 60 },
      }),
    ]);

    expect(await gateway.run('geneva-3km.v1.D')).toEqual({
      kind: 'refused',
      code: 'rule_broken',
      detail: 'The draft breaks a rule.',
    });
    expect(await gateway.run('geneva-3km.v1.E')).toEqual({
      kind: 'refused',
      code: 'date_not_set',
      detail: 'The day to price has no date.',
    });
  });

  it('answers the refusal it was given for every run, with its code and detail', async () => {
    for (const code of [
      'bike_feed_live',
      'date_not_set',
      'rule_broken',
      'run_active',
      'component_unavailable',
    ]) {
      const refusal = { code, detail: `Because ${code}.` };
      const { gateway, versions } = fakePricing(
        [samplePricingDraft()],
        {},
        { runRefusal: refusal },
      );

      expect(await gateway.run('geneva-3km.v1.D')).toEqual({ kind: 'refused', ...refusal });
      expect(versions()[0]?.status).toBe('draft');
    }
  });

  it('lists by instance version and discards', async () => {
    const { gateway } = fakePricing([
      samplePricingDraft(),
      samplePricingDraft({ id: 'x.v1.A', instanceVersionId: 'x.v1' }),
    ]);
    expect((await gateway.list('x.v1')).map((version) => version.id)).toEqual(['x.v1.A']);
    await gateway.discard('x.v1.A');
    expect(await gateway.list('x.v1')).toEqual([]);
    expect(await gateway.get('x.v1.A')).toBeNull();
  });

  it('queues a simulation run, or refuses it with a reason', async () => {
    const queued = fakePricing([sampleSealedPricing()]);
    expect(await queued.gateway.simulate('geneva-3km.v1.A')).toEqual({
      kind: 'queued',
      runId: 'run-simulation-A',
    });
    expect(queued.simulated()).toEqual(['geneva-3km.v1.A']);

    const refused = fakePricing([sampleSealedPricing()], {}, { simulateRefusal: 'No runner.' });
    expect(await refused.gateway.simulate('geneva-3km.v1.A')).toEqual({
      kind: 'refused',
      detail: 'No runner.',
    });
    expect(refused.simulated()).toEqual([]);
  });

  it('deletes a version, or answers the refusal it was given', async () => {
    const { gateway, versions } = fakePricing(
      [sampleSealedPricing(), sampleSealedPricing({ id: 'x.v1.B', letter: 'B' })],
      {},
      { removeRefusals: { 'x.v1.B': 'is_showcase' } },
    );

    expect(await gateway.remove('x.v1.B')).toEqual({ kind: 'is_showcase' });
    expect(versions()).toHaveLength(2);
    expect(await gateway.remove('geneva-3km.v1.A')).toEqual({ kind: 'deleted' });
    expect(versions().map((version) => version.id)).toEqual(['x.v1.B']);
  });

  it('answers a stored result for a finished version, none for the others, or what was supplied', async () => {
    const { gateway } = fakePricing([sampleSealedPricing(), samplePricingDraft()]);
    expect((await gateway.result('geneva-3km.v1.A'))?.pricingVersionId).toBe('geneva-3km.v1.A');
    expect(await gateway.result('geneva-3km.v1.D')).toBeNull();

    const own = samplePricingResult({ slot: '0930' });
    const supplied = fakePricing([sampleSealedPricing()], {
      'geneva-3km.v1.A': own,
      'geneva-3km.v1.D': null,
    }).gateway;
    expect(await supplied.result('geneva-3km.v1.A')).toBe(own);
    expect(await supplied.result('geneva-3km.v1.D')).toBeNull();
  });

  it('samples a result whose prices take fewer travellers to the car than the flat price', () => {
    const { modelPrices, flat } = samplePricingResult().simulations;
    expect(modelPrices.travellers.car).toBeLessThan(flat.travellers.car);
  });

  it('answers the hub-pair and hub results of a finished version, none for the others, or what was supplied', async () => {
    const { gateway } = fakePricing([sampleSealedPricing(), samplePricingDraft()]);
    expect(await gateway.hubPairResults('geneva-3km.v1.A')).toEqual(sampleHubPairResults());
    expect(await gateway.hubResults('geneva-3km.v1.A')).toEqual(sampleHubResults());
    expect(await gateway.hubPairResults('geneva-3km.v1.D')).toBeNull();
    expect(await gateway.hubResults('geneva-3km.v1.D')).toBeNull();

    const supplied = fakePricing(
      [sampleSealedPricing()],
      {},
      {
        hubPairs: { 'geneva-3km.v1.A': [] },
        hubs: { 'geneva-3km.v1.A': null },
      },
    ).gateway;
    expect(await supplied.hubPairResults('geneva-3km.v1.A')).toEqual([]);
    expect(await supplied.hubResults('geneva-3km.v1.A')).toBeNull();
  });

  it('samples one priced pair with three options, one without rides and one with nothing offered', () => {
    const [priced, noRides, none] = sampleHubPairResults();
    expect(priced?.meanBikePrice).not.toBeNull();
    expect(priced?.options).toHaveLength(3);
    expect(noRides?.meanBikePrice).toBeNull();
    expect(noRides?.minBikePrice).not.toBeNull();
    expect(none?.minBikePrice).toBeNull();
    const hubs = new Set(sampleHubResults().map((hub) => hub.hubId));
    for (const pair of sampleHubPairResults()) {
      expect(hubs.has(pair.originHub) && hubs.has(pair.destinationHub)).toBe(true);
    }
  });

  it('answers the stored simulations of a finished version, none for a draft, or what was supplied', async () => {
    const { gateway } = fakePricing([sampleSealedPricing(), samplePricingDraft()]);
    expect(await gateway.simulations('geneva-3km.v1.A')).toEqual(sampleStoredSimulations());
    expect(await gateway.simulations('geneva-3km.v1.D')).toBeNull();

    const supplied = fakePricing(
      [sampleSealedPricing()],
      {},
      { simulations: { 'geneva-3km.v1.A': sampleStoredSimulations(true) } },
    ).gateway;
    const stored = (await supplied.simulations('geneva-3km.v1.A')) ?? [];
    expect(stored.filter((item) => !item.ruleCurrent)).toHaveLength(2);
  });
});

describe('the in-memory slots', () => {
  it('carries the state counts on its builders', () => {
    expect(samplePricingDraft()).toMatchObject({ slotsEnded: null, slotsPriced: 0, slotsTotal: 1 });
    expect(sampleSealedPricing()).toMatchObject({ slotsPriced: 1, slotsTotal: 1 });
    expect(sampleDayPricing()).toMatchObject({ slotsPriced: 3, slotsTotal: 3 });
  });

  it('answers the slots of a version: done with a mean bike price once a result, else waiting', async () => {
    const { gateway } = fakePricing([sampleDayPricing(), samplePricingDraft()]);

    const result = await gateway.slots('geneva-3km.v1.A');
    const draft = await gateway.slots('geneva-3km.v1.D');

    expect(result?.slots.map((slot) => [slot.slot, slot.state, slot.priced])).toEqual([
      ['0830', 'done', true],
      ['0930', 'done', true],
      ['1030', 'done', true],
    ]);
    expect(result?.slots[0]?.meanBikePrice).toEqual({
      value: 1.2,
      unit: 'chf_per_bike_leg',
      source: 'derived',
    });
    expect(result).toMatchObject({ state: 'result', slotsPriced: 3, slotsTotal: 3 });
    expect(draft?.slots.map((slot) => slot.state)).toEqual(['waiting']);
    expect(await gateway.slots('geneva-3km.v1.Q')).toBeNull();
  });

  it('answers the slots it was given, and a slot run queued on its slot', async () => {
    const version = sampleDayPricing({ state: 'failed', slotsPriced: 0 });
    const given = sampleVersionSlots(version, {
      '0830': { state: 'failed' },
      '0930': { state: 'not_run' },
      '1030': { state: 'not_run' },
    });
    const { gateway, slotRuns } = fakePricing([version], {}, { slots: { [version.id]: given } });

    expect((await gateway.slots(version.id))?.slots.map((slot) => slot.state)).toEqual([
      'failed',
      'not_run',
      'not_run',
    ]);
    expect(await gateway.runSlot(version.id, '0930')).toEqual({
      kind: 'queued',
      runId: 'run-slot-A-0930',
    });
    expect(slotRuns()).toEqual([{ id: version.id, slot: '0930' }]);
    const after = await gateway.slots(version.id);
    expect([after?.slots[1]?.state, after?.slots[1]?.runId]).toEqual([
      'waiting',
      'run-slot-A-0930',
    ]);
    expect((await gateway.get(version.id))?.runId).toBe('run-slot-A-0930');
  });

  it('queues every slot not priced in one run, or answers the refusal it was given', async () => {
    const version = sampleDayPricing({ state: 'result', slotsPriced: 1 });
    const given = sampleVersionSlots(version, {
      '0830': { state: 'failed' },
      '0930': { state: 'done', priced: true },
      '1030': { state: 'not_run' },
    });
    const { gateway, unpricedRuns } = fakePricing(
      [version],
      {},
      { slots: { [version.id]: given } },
    );

    expect(await gateway.runUnpricedSlots(version.id)).toEqual({
      kind: 'queued',
      runId: 'run-slots-A',
    });
    expect(unpricedRuns()).toEqual([version.id]);
    expect((await gateway.slots(version.id))?.slots.map((slot) => slot.state)).toEqual([
      'waiting',
      'done',
      'waiting',
    ]);
    expect((await gateway.get(version.id))?.runId).toBe('run-slots-A');

    const refused = fakePricing(
      [version],
      {},
      {
        unpricedRunRefusal: {
          code: 'all_slots_priced',
          detail: 'Every slot is priced.',
          runId: null,
        },
      },
    );
    expect(await refused.gateway.runUnpricedSlots(version.id)).toEqual({
      kind: 'refused',
      code: 'all_slots_priced',
      detail: 'Every slot is priced.',
      runId: null,
    });
    expect(refused.unpricedRuns()).toEqual([]);
  });

  it('replaces a stored version and its slots', async () => {
    const version = sampleDayPricing({ state: 'running' });
    const { gateway, put } = fakePricing([version]);

    const done = { ...version, state: 'result' as const };
    put(done, sampleVersionSlots(done, { '0830': { state: 'failed', priced: false } }));

    expect((await gateway.get(version.id))?.state).toBe('result');
    expect((await gateway.slots(version.id))?.slots[0]?.state).toBe('failed');
  });

  it('answers the refusal it was given for a slot run, by slot', async () => {
    const version = sampleDayPricing({ state: 'result', slotsPriced: 2 });
    const { gateway, slotRuns } = fakePricing(
      [version],
      {},
      {
        slotRunRefusals: {
          '0930': { code: 'graph_changed', detail: 'The graph changed.', runId: null },
        },
      },
    );

    expect(await gateway.runSlot(version.id, '0930')).toEqual({
      kind: 'refused',
      code: 'graph_changed',
      detail: 'The graph changed.',
      runId: null,
    });
    expect(slotRuns()).toEqual([]);
  });
});

describe('the in-memory day', () => {
  it('answers the day of a finished version, none for the others, or the day it was given', async () => {
    const finished = sampleDayPricing();
    const draft = samplePricingDraft();
    const { gateway } = fakePricing(
      [finished, draft],
      {},
      { days: { 'geneva-3km.v1.C': SAMPLE_DAY } },
    );

    const day = await gateway.day(finished.id);
    expect(day?.letter).toBe('A');
    expect(day?.slots.map((item) => [item.slot, item.state])).toEqual([
      ['0830', 'summarised'],
      ['0930', 'summarised'],
      ['1030', 'summarised'],
    ]);
    expect(day?.dayFigures?.runs).toBe(3);
    expect(await gateway.day(draft.id)).toBeNull();
    expect(await gateway.day('geneva-3km.v1.Z')).toBeNull();
    expect(await gateway.day('geneva-3km.v1.C')).toBe(SAMPLE_DAY);
    expect(sampleDayOf(finished)).toEqual(day);
  });

  it('samples a day of 13 slots with 09:00 failed, its re-run, one with nothing summarised, a migrated one and one of 25 slots', () => {
    expect(SAMPLE_DAY.slots).toHaveLength(13);
    expect(SAMPLE_DAY.slots.find((item) => item.slot === '0900')).toMatchObject({
      state: 'not_priced',
      summary: null,
      failure: { code: 'solver_no_solution' },
    });
    expect(SAMPLE_DAY.slots.filter((item) => item.state === 'summarised')).toHaveLength(12);
    expect(SAMPLE_DAY.dayFigures?.runs).toBe(12);
    for (const state of ['waiting_again', 'running_again'] as const) {
      const again = sampleDayRunningAgain(state);
      expect(again.slots.find((item) => item.slot === '0900')?.state).toBe(state);
    }
    const none = sampleDayNotComputed();
    expect(none.dayFigures).toBeNull();
    expect(none.slots.filter((item) => item.state === 'not_summarised')).toHaveLength(12);
    expect(sampleOnePeriodDay()).toMatchObject({ origin: 'one_period', slots: [{ slot: '0830' }] });
    expect(sampleHalfHourDay().slots).toHaveLength(25);
  });

  it('samples the compute time of every run: a reused and a failed cell, a slot run twice, with and without the instance build', () => {
    const time = SAMPLE_DAY.computeTime;
    const cells = (time?.rows ?? []).flatMap((row) => [
      row.routes,
      row.travellersAndBikes,
      row.pricingModel,
      row.simulation,
    ]);
    expect(cells.some((cell) => cell.state === 'reused')).toBe(true);
    expect(cells.some((cell) => cell.state === 'failed')).toBe(true);
    const slots = (time?.rows ?? []).map((row) => row.slot);
    expect(slots.length).toBeGreaterThan(new Set(slots).size);
    expect(time?.totals.runs).toBe(slots.length);
    expect(time?.totals.total).toBe((time?.rows ?? []).reduce((sum, row) => sum + row.total, 0));
    expect(time?.instanceBuild).not.toBeNull();
    expect(sampleOnePeriodDay().computeTime?.instanceBuild).toBeNull();
  });

  it('answers the hub pair × slot prices of a version with a day, none for the others, and counts its reads', async () => {
    const finished = sampleDayPricing();
    const { gateway, hubPairSlotPriceCalls } = fakePricing(
      [finished, samplePricingDraft()],
      {},
      { days: { 'geneva-3km.v1.C': SAMPLE_DAY } },
    );

    const prices = await gateway.hubPairSlotPrices('geneva-3km.v1.C');
    expect(prices).toEqual(sampleHubPairSlotPrices(SAMPLE_DAY));
    expect(prices?.slots).toHaveLength(13);
    const states = new Set(prices?.pairs.flatMap((pair) => pair.cells.map((cell) => cell.state)));
    expect(states).toEqual(new Set(['priced', 'no_bike_option', 'not_priced']));
    expect(
      prices?.pairs.every((pair) =>
        pair.cells.every((cell) => (cell.slot === '0900') === (cell.state === 'not_priced')),
      ),
    ).toBe(true);
    expect((await gateway.hubPairSlotPrices(finished.id))?.slots).toEqual(['0830', '0930', '1030']);
    expect(await gateway.hubPairSlotPrices('geneva-3km.v1.B')).toBeNull();
    expect(hubPairSlotPriceCalls()).toEqual(['geneva-3km.v1.C', finished.id, 'geneva-3km.v1.B']);
  });
});

describe('the in-memory comparison', () => {
  const finished = ['A', 'B', 'C'].map((letter) =>
    sampleSealedPricing({ id: `geneva-3km.v1.${letter}`, letter, name: `Version ${letter}` }),
  );

  it('has one flat column for versions that share a flat price, and marks the best value', () => {
    const found = fakeComparison(finished);
    expect(found.flatReferences).toHaveLength(1);
    expect(found.flatReferences[0]?.letters).toEqual(['A', 'B', 'C']);
    const car = found.groups[0]?.rows.find((row) => row.key === 'share_car');
    expect(car?.best).toEqual(['C']);
    expect(found.groups.map((group) => group.name)).toEqual([
      'simulated',
      'model',
      'derived',
      'goals_that_differ',
      'solver',
    ]);
  });

  it('adds a flat column per flat price and lists only the goals that differ', () => {
    const found = fakeComparison([
      ...finished.slice(0, 2),
      sampleSealedPricing({
        id: 'geneva-3km.v1.C',
        letter: 'C',
        name: 'Version C',
        goals: { flat_price_per_ride_chf: 1.5 },
      }),
    ]);
    expect(found.flatReferences.map((reference) => reference.letters)).toEqual([['A', 'B'], ['C']]);
    expect(found.groups[3]?.rows.map((row) => row.key)).toEqual(['flat_price_per_ride_chf']);
  });

  it('carries a settable package commit, package fingerprint and older rule per version', async () => {
    const { gateway } = fakePricing(
      finished,
      {},
      {
        comparison: {
          commits: { 'geneva-3km.v1.B': 'bbbbbbb1111' },
          fingerprints: { 'geneva-3km.v1.C': 'cccccccc2222' },
          olderRule: { 'geneva-3km.v1.C': 1 },
        },
      },
    );
    const found = await gateway.compare(
      finished.map((version) => version.id),
      null,
    );
    expect(found.versions.map((version) => version.packageCommit)).toEqual([
      'aaaaaaa0000',
      'bbbbbbb1111',
      'aaaaaaa0000',
    ]);
    expect(found.versions.map((version) => version.packageFingerprint)).toEqual([
      'fingerprint',
      'fingerprint',
      'cccccccc2222',
    ]);
    expect(found.versions[2]?.simulations.every((item) => !item.ruleCurrent)).toBe(true);
    expect(found.flatReferences.map((reference) => reference.ruleCurrent)).toEqual([true, false]);
  });

  it('carries the pair and hub differences of the last two versions and settable identical solves', async () => {
    const found = fakeComparison(finished);
    expect(found.pairDifferences.a).toBe('B');
    expect(found.pairDifferences.b).toBe('C');
    expect(found.pairDifferences.pairs.length).toBeGreaterThan(1);
    expect(found.hubDifferences.map((hub) => hub.hubId)).toEqual(['H4', 'H9', 'H12']);
    expect(found.hubDifferences[2]?.priceDifference).toBeNull();
    expect(found.identicalSolves).toEqual([]);

    const { gateway } = fakePricing(
      finished,
      {},
      {
        comparison: {
          identicalSolves: [['B', 'C']],
          pairDifferences: [samplePairDifference('H4', 'H9', 1, 2)],
        },
      },
    );
    const set = await gateway.compare(
      finished.map((version) => version.id),
      null,
    );
    expect(set.identicalSolves).toEqual([['B', 'C']]);
    expect(set.pairDifferences.pairs).toHaveLength(1);
    expect(set.pairDifferences.pairs[0]?.priceDifference.value).toBe(1);
  });
});

describe('fakePricing showcase', () => {
  const showcase = sampleShowcase;

  it('has no showcase by default', async () => {
    await expect(fakePricing().gateway.getShowcase()).resolves.toBeNull();
  });

  it('answers the showcase it was given', async () => {
    const { gateway } = fakePricing([], {}, { showcase });
    await expect(gateway.getShowcase()).resolves.toEqual(showcase);
  });

  it('rejects with the error it was given', async () => {
    const failure = new Error('down');
    const { gateway } = fakePricing([], {}, { showcase: failure });
    await expect(gateway.getShowcase()).rejects.toBe(failure);
  });
});

describe('fakePricing setShowcase', () => {
  it('records the call and replaces the showcase with that version and slot', async () => {
    const fake = fakePricing([], {}, { showcase: sampleShowcase });

    await fake.gateway.setShowcase('geneva-3km.v1.C', '0930');

    expect(fake.showcaseSet()).toEqual([{ pricingVersionId: 'geneva-3km.v1.C', slot: '0930' }]);
    const now = await fake.gateway.getShowcase();
    expect(now).toMatchObject({
      pricingVersionId: 'geneva-3km.v1.C',
      slot: '0930',
      letter: 'C',
    });
  });

  it('rejects when told to, recording nothing', async () => {
    const fake = fakePricing([], {}, { setShowcaseFails: true });

    await expect(fake.gateway.setShowcase('x.v1.A', 'p')).rejects.toBeInstanceOf(Error);
    expect(fake.showcaseSet()).toEqual([]);
    await expect(fake.gateway.getShowcase()).resolves.toBeNull();
  });
});
