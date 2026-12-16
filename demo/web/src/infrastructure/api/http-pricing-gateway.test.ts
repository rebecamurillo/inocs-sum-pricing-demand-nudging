import { describe, expect, it, vi } from 'vitest';
import { ApiProblemError } from '../../application/errors';
import { HttpPricingGateway } from './http-pricing-gateway';

const wire = {
  id: 'geneva-3km.v1.B',
  instance_version_id: 'geneva-3km.v1',
  letter: 'B',
  name: 'Version B',
  status: 'draft',
  state: 'draft',
  based_on_id: 'geneva-3km.v1.A',
  run_id: 'run-9',
  kept_from: { id: 'geneva-3km.v1.A', letter: 'A' },
  last_duration_s: 404.5,
  queue_position: null,
  slots_ended: 4,
  slots_priced: 3,
  slots_total: 13,
  created_at: '2026-11-27T10:00:00Z',
  sealed_at: null,
  goals: {
    cost_bike_chf: 0.6,
    lowest_price_chf: 0.6,
    ridership_weight: 8,
    station_balance_weight: 0.5,
    pt_fare_chf: 2,
    car_parking_fee_chf: 2.8,
    max_displayed_options: 10,
    flat_price_kind: 'per_ride',
    flat_price_per_ride_chf: 1,
  },
  day: { date: null, from: '0600', to: '1800', every: 60 },
  origin: 'day',
  slots: [
    {
      slot: '0600',
      level: 150,
      is_last: false,
      travellers: { per_pair_low: 15, per_pair_high: 105, total: 108360 },
    },
  ],
  rules: [
    {
      rule: 'options_shown_at_least_1',
      field: 'max_displayed_options',
      passed: true,
      message: 'ok',
    },
  ],
};

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(body === undefined ? null : JSON.stringify(body), { status })),
  );
}

describe('HttpPricingGateway', () => {
  it('maps a pricing version, its kept-from version, its rules and its last duration', async () => {
    const fetchImpl = answering(200, wire);

    const version = await new HttpPricingGateway(fetchImpl).get('geneva-3km.v1.B');

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/geneva-3km.v1.B');
    expect(version).toMatchObject({
      id: 'geneva-3km.v1.B',
      instanceVersionId: 'geneva-3km.v1',
      keptFrom: { id: 'geneva-3km.v1.A', letter: 'A' },
      lastDurationS: 404.5,
      basedOnId: 'geneva-3km.v1.A',
      runId: 'run-9',
      state: 'draft',
      slotsEnded: 4,
      slotsPriced: 3,
      slotsTotal: 13,
    });
    expect(version?.goals.max_displayed_options).toBe(10);
    expect(version?.goals).not.toHaveProperty('flat_price_kind');
    expect(version?.rules).toEqual([
      {
        rule: 'options_shown_at_least_1',
        field: 'max_displayed_options',
        passed: true,
        message: 'ok',
      },
    ]);
  });

  it("maps the day and each slot's level and travellers", async () => {
    const version = await new HttpPricingGateway(answering(200, wire)).get('geneva-3km.v1.B');

    expect(version?.day).toEqual({ date: null, from: '0600', to: '1800', every: 60 });
    expect(version?.slots).toEqual([
      {
        slot: '0600',
        level: 150,
        isLast: false,
        travellers: { perPairLow: 15, perPairHigh: 105, total: 108360 },
      },
    ]);
  });

  it('patches the day alone, or the levels alone, as sent', async () => {
    const fetchImpl = answering(200, wire);
    const gateway = new HttpPricingGateway(fetchImpl);

    await gateway.patch('geneva-3km.v1.B', {
      day: { date: '2025-03-11', from: '0600', to: '1800', every: 30 },
    });
    await gateway.patch('geneva-3km.v1.B', { levels: { '0600': 150 } });

    expect(JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string)).toEqual({
      day: { date: '2025-03-11', from: '0600', to: '1800', every: 30 },
    });
    expect(JSON.parse(fetchImpl.mock.calls[1]?.[1]?.body as string)).toEqual({
      levels: { '0600': 150 },
    });
  });

  it('answers null for a 404', async () => {
    expect(await new HttpPricingGateway(answering(404, {})).get('x.v1.Q')).toBeNull();
  });

  it('lists the pricing versions of an instance version', async () => {
    const fetchImpl = answering(200, { items: [wire] });

    const versions = await new HttpPricingGateway(fetchImpl).list('geneva-3km.v1');

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      '/api/v1/instance-versions/geneva-3km.v1/pricing-versions',
    );
    expect(versions.map((version) => version.letter)).toEqual(['B']);
  });

  it('posts a new draft with an empty body', async () => {
    const fetchImpl = answering(201, wire);

    await new HttpPricingGateway(fetchImpl).create('geneva-3km.v1');

    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/instance-versions/geneva-3km.v1/pricing-versions');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{}');
  });

  it('posts a duplicate with the version it is based on', async () => {
    const fetchImpl = answering(201, wire);

    await new HttpPricingGateway(fetchImpl).create('geneva-3km.v1', 'geneva-3km.v1.A');

    expect(JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string)).toEqual({
      based_on: 'geneva-3km.v1.A',
    });
  });

  it('patches the goals and the name as sent', async () => {
    const fetchImpl = answering(200, wire);

    await new HttpPricingGateway(fetchImpl).patch('geneva-3km.v1.B', {
      lowest_price_chf: 0.4,
      name: 'Cheaper',
    });

    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/pricing-versions/geneva-3km.v1.B');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({ lowest_price_chf: 0.4, name: 'Cheaper' });
  });

  it('deletes a draft', async () => {
    const fetchImpl = answering(204, undefined);

    await new HttpPricingGateway(fetchImpl).discard('geneva-3km.v1.B');

    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });

  it('queues the run, or reports a refusal with its reason', async () => {
    expect(await new HttpPricingGateway(answering(202, { id: 'run-9' })).run('x.v1.B')).toEqual({
      kind: 'queued',
      runId: 'run-9',
    });
    const refused = answering(503, {
      code: 'component_unavailable',
      title: 'A component is missing',
      detail: 'The solver is size-limited.',
    });
    expect(await new HttpPricingGateway(refused).run('x.v1.B')).toEqual({
      kind: 'refused',
      code: 'component_unavailable',
      detail: 'The solver is size-limited.',
    });
    const broken = answering(409, {
      code: 'rule_broken',
      title: 'A rule is broken',
      detail: 'Bike options shown per hub pair must be at least 1: now 0',
    });
    expect(await new HttpPricingGateway(broken).run('x.v1.B')).toEqual({
      kind: 'refused',
      code: 'rule_broken',
      detail: 'Bike options shown per hub pair must be at least 1: now 0',
    });
  });

  it('reads the slots of a version with their state, failure and mean bike price', async () => {
    const fetchImpl = answering(200, {
      state: 'result',
      queue_position: null,
      slots_ended: null,
      slots_priced: 1,
      slots_total: 3,
      slots: [
        {
          slot: '0800',
          level: 100,
          is_last: false,
          state: 'done',
          priced: true,
          current_step: null,
          run_id: 'run-9',
          failure: null,
          mean_bike_price: { value: 1.214, unit: 'chf_per_bike_leg', source: 'derived' },
        },
        {
          slot: '0900',
          level: 120,
          is_last: false,
          state: 'failed',
          priced: false,
          current_step: null,
          run_id: 'run-9',
          failure: {
            step: 'routes',
            code: 'trip_planner_failures',
            reason: 'no answer',
            hub_pairs: 7,
          },
          mean_bike_price: null,
        },
        {
          slot: '1000',
          level: 100,
          is_last: true,
          state: 'running',
          priced: false,
          current_step: 'pricing_model',
          run_id: 'run-10',
          failure: null,
          mean_bike_price: null,
        },
      ],
    });

    const slots = await new HttpPricingGateway(fetchImpl).slots('x.v1.B');

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B/slots');
    expect(slots).toEqual({
      state: 'result',
      queuePosition: null,
      slotsEnded: null,
      slotsPriced: 1,
      slotsTotal: 3,
      slots: [
        {
          slot: '0800',
          level: 100,
          isLast: false,
          state: 'done',
          priced: true,
          currentStep: null,
          runId: 'run-9',
          failure: null,
          meanBikePrice: { value: 1.214, unit: 'chf_per_bike_leg', source: 'derived' },
        },
        {
          slot: '0900',
          level: 120,
          isLast: false,
          state: 'failed',
          priced: false,
          currentStep: null,
          runId: 'run-9',
          failure: {
            step: 'routes',
            code: 'trip_planner_failures',
            reason: 'no answer',
            hubPairs: 7,
          },
          meanBikePrice: null,
        },
        {
          slot: '1000',
          level: 100,
          isLast: true,
          state: 'running',
          priced: false,
          currentStep: 'pricing_model',
          runId: 'run-10',
          failure: null,
          meanBikePrice: null,
        },
      ],
    });
  });

  it('answers null slots for a 404 and throws for another status', async () => {
    expect(await new HttpPricingGateway(answering(404, {})).slots('x.v1.Q')).toBeNull();
    await expect(
      new HttpPricingGateway(answering(500, { code: 'boom', title: 'Boom', detail: 'x' })).slots(
        'x.v1.B',
      ),
    ).rejects.toBeInstanceOf(ApiProblemError);
  });

  it('posts a slot run, or reports its refusal with the code, the detail and the run', async () => {
    const queued = answering(202, { id: 'run-11' });
    expect(await new HttpPricingGateway(queued).runSlot('x.v1.B', '0900')).toEqual({
      kind: 'queued',
      runId: 'run-11',
    });
    const [path, init] = queued.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/pricing-versions/x.v1.B/slots/0900/runs');
    expect(init?.method).toBe('POST');

    for (const [status, code] of [
      [409, 'graph_changed'],
      [409, 'slot_priced'],
      [503, 'component_unavailable'],
    ] as const) {
      const refused = answering(status, { code, title: 'No', detail: `Because ${code}.` });
      expect(await new HttpPricingGateway(refused).runSlot('x.v1.B', '0900')).toEqual({
        kind: 'refused',
        code,
        detail: `Because ${code}.`,
        runId: null,
      });
    }
    const active = answering(409, {
      code: 'run_active',
      title: 'No',
      detail: 'The version has a queued or running run.',
      run_id: 'run-sim-1',
    });
    expect(await new HttpPricingGateway(active).runSlot('x.v1.B', '0900')).toEqual({
      kind: 'refused',
      code: 'run_active',
      detail: 'The version has a queued or running run.',
      runId: 'run-sim-1',
    });
  });

  it('posts the run of the slots not priced, or reports its refusal with the code, the detail and the run', async () => {
    const queued = answering(202, { id: 'run-12' });
    expect(await new HttpPricingGateway(queued).runUnpricedSlots('x.v1.B')).toEqual({
      kind: 'queued',
      runId: 'run-12',
    });
    const [path, init] = queued.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/pricing-versions/x.v1.B/unpriced-slots/runs');
    expect(init?.method).toBe('POST');

    const refused = answering(409, {
      code: 'all_slots_priced',
      title: 'No',
      detail: 'Every slot is priced.',
    });
    expect(await new HttpPricingGateway(refused).runUnpricedSlots('x.v1.B')).toEqual({
      kind: 'refused',
      code: 'all_slots_priced',
      detail: 'Every slot is priced.',
      runId: null,
    });
    const active = answering(409, {
      code: 'run_active',
      title: 'No',
      detail: 'The version has a queued or running run.',
      run_id: 'run-sim-1',
    });
    expect(await new HttpPricingGateway(active).runUnpricedSlots('x.v1.B')).toEqual({
      kind: 'refused',
      code: 'run_active',
      detail: 'The version has a queued or running run.',
      runId: 'run-sim-1',
    });
  });

  it("carries each 409 refusal of the run with the problem's code beside its detail", async () => {
    for (const code of [
      'rule_broken',
      'date_not_set',
      'run_active',
      'already_run',
      'bike_feed_live',
    ] as const) {
      const refused = answering(409, { code, title: 'Conflict', detail: `Because ${code}.` });
      expect(await new HttpPricingGateway(refused).run('x.v1.B')).toEqual({
        kind: 'refused',
        code,
        detail: `Because ${code}.`,
      });
    }
  });

  it('posts a simulation run, or reports a refusal with its reason', async () => {
    const fetchImpl = answering(202, { id: 'run-sim' });
    expect(await new HttpPricingGateway(fetchImpl).simulate('x.v1.B')).toEqual({
      kind: 'queued',
      runId: 'run-sim',
    });
    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/pricing-versions/x.v1.B/simulations');
    expect(init?.method).toBe('POST');

    for (const [status, code] of [
      [409, 'run_active'],
      [409, 'simulation_current'],
      [503, 'component_unavailable'],
    ] as const) {
      const refused = answering(status, { code, title: 'No', detail: `Because ${code}.` });
      expect(await new HttpPricingGateway(refused).simulate('x.v1.B')).toEqual({
        kind: 'refused',
        detail: `Because ${code}.`,
      });
    }
    const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
    await expect(new HttpPricingGateway(broken).simulate('x.v1.B')).rejects.toMatchObject({
      code: 'boom',
    });
  });

  it('deletes a version: gone on 204, or the refusal the 409 code names', async () => {
    const fetchImpl = answering(204, undefined);
    expect(await new HttpPricingGateway(fetchImpl).remove('x.v1.B')).toEqual({ kind: 'deleted' });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B');
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('DELETE');

    for (const code of ['run_active', 'is_showcase'] as const) {
      const refused = answering(409, { code, title: 'No', detail: 'Refused.' });
      expect(await new HttpPricingGateway(refused).remove('x.v1.B')).toEqual({ kind: code });
    }
    const other = answering(409, { code: 'other', title: 'No', detail: 'Refused.' });
    await expect(new HttpPricingGateway(other).remove('x.v1.B')).rejects.toMatchObject({
      code: 'other',
    });
    const missing = answering(404, { code: 'not_found', title: 'None', detail: 'No version.' });
    await expect(new HttpPricingGateway(missing).remove('x.v1.B')).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('throws the problem document for any other answer, and for an unreachable API', async () => {
    const problem = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
    await expect(new HttpPricingGateway(problem).create('x.v1')).rejects.toMatchObject({
      code: 'boom',
    });
    const down = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')));
    const error = await new HttpPricingGateway(down).list('x.v1').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiProblemError);
    expect(error).toMatchObject({ code: 'api_unreachable' });
  });

  describe('result', () => {
    const num = (value: number, source: string, unit = 'travellers') => ({
      value,
      unit,
      source,
      group: 'headline',
    });
    const simulation = (scheme: string, car: number) => ({
      price_scheme: scheme,
      rule_id: 'balanced-score',
      rule_version: 1,
      rule_current: true,
      rule_parameters: { price_weight: 0.5, time_weight: 0.5 },
      created_at: '2026-11-10T09:00:00Z',
      bike_rides: num(40, 'simulation', 'bike_rides'),
      revenue: num(50, 'simulation', 'chf'),
      cost: num(20, 'simulation', 'chf'),
      travellers: {
        pt_bike: num(10, 'simulation'),
        pt_only: num(20, 'simulation'),
        car: num(car, 'simulation'),
      },
      displaced: num(7, 'simulation'),
      unserved: num(2, 'simulation'),
    });
    const body = {
      pricing_version_id: 'x.v1.B',
      slot: '0830',
      date: '2025-03-10',
      slot_defaulted: true,
      slot_not_priced: null,
      slot_resolved_from_legacy: false,
      headline: { profit: num(4175, 'derived', 'chf') },
      hub_pairs_with_routes: num(24, 'derived', 'hub_pairs'),
      goals: [
        {
          name: 'ridership',
          model: num(12281, 'model'),
          model_prices: num(12, 'simulation'),
          flat: num(10, 'simulation'),
          change: num(2, 'simulation'),
        },
        { name: 'profit', model: null, model_prices: null, flat: null, change: null },
      ],
      simulations: [simulation('model_prices', 30), simulation('flat', 40)],
      model_split: {
        travellers_car: num(31, 'model'),
        travellers_pt_only: num(21, 'model'),
        travellers_pt_bike: num(11, 'model'),
      },
      advanced: {
        solver_status_name: 'TIME_LIMIT',
        numbers: { gap_pct: num(1.5, 'model', 'percent') },
        package_metrics: [
          { name: 'Revenue', number: num(94631.28, 'package_summary', 'package_money') },
          { name: 'Obj Value', number: null },
        ],
      },
      coefficients: { ASC_PT: num(-0.756, 'input', 'coefficient'), B_TIME: null },
      provenance: {
        package_version: '0.4.2',
        package_commit: null,
        package_fingerprint: '1a2b3c4d5e6f7081',
        package_dirty: true,
        gurobi_version: '12.0.1',
        licence_kind: 'limited',
        demonstrator_version: '0.1.0',
        timetable_operator: 'tpg',
        timetable_valid_from: '2024-12-15',
        timetable_valid_to: '2025-12-13',
        routing_date: '2025-03-10',
        routing_time: '08:30:00',
        routing_date_provisional: true,
        bike_stations_source_url: 'https://example.org/gbfs.json',
        bike_stations_fetched_at: '2026-11-10T00:00:00Z',
        simulations: [
          {
            price_scheme: 'flat',
            rule_id: 'balanced-score',
            rule_version: 1,
            created_at: '2026-11-10T09:00:00Z',
          },
        ],
      },
    };

    it('reads the route and maps the simulations, the split, the goals and the headline', async () => {
      const fetchImpl = answering(200, body);

      const result = await new HttpPricingGateway(fetchImpl).result('x.v1.B');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B/result');
      expect(result?.pricingVersionId).toBe('x.v1.B');
      expect([result?.slot, result?.date]).toEqual(['0830', '2025-03-10']);
      expect([result?.slotDefaulted, result?.slotNotPriced]).toEqual([true, null]);
      expect(result?.simulations.modelPrices).toEqual({
        ruleId: 'balanced-score',
        ruleVersion: 1,
        ruleCurrent: true,
        ruleParameters: { price_weight: 0.5, time_weight: 0.5 },
        travellers: { car: 30, ptOnly: 20, ptBike: 10 },
        bikeRides: num(40, 'simulation', 'bike_rides'),
        revenue: num(50, 'simulation', 'chf'),
        cost: num(20, 'simulation', 'chf'),
        displaced: 7,
        unserved: 2,
        createdAt: '2026-11-10T09:00:00Z',
      });
      expect(result?.simulations.flat.travellers.car).toBe(40);
      expect(result?.modelSplit).toEqual({ car: 31, ptOnly: 21, ptBike: 11 });
      expect(result?.goals.ridership.model?.source).toBe('model');
      expect(result?.goals.ridership.change?.value).toBe(2);
      expect(result?.goals.profit.modelPrices).toBeNull();
      expect(result?.goals.cost.flat).toBeNull();
      expect(result?.headline.profit?.value).toBe(4175);
      expect(result?.headline).not.toHaveProperty('revenue');
    });

    it('maps the slot a link named and not priced, and the slot shown in its place', async () => {
      const fallback = { ...body, slot_defaulted: false, slot_not_priced: '0900' };

      const result = await new HttpPricingGateway(answering(200, fallback)).result(
        'x.v1.B',
        '0900',
      );

      expect([result?.slot, result?.slotDefaulted, result?.slotNotPriced]).toEqual([
        '0830',
        false,
        '0900',
      ]);
    });

    it("maps the open slot's hub pairs with routes, or null when the slot has none", async () => {
      expect(
        (await new HttpPricingGateway(answering(200, body)).result('x.v1.B'))?.hubPairsWithRoutes,
      ).toBe(24);
      const none = { ...body, hub_pairs_with_routes: null };
      expect(
        (await new HttpPricingGateway(answering(200, none)).result('x.v1.B'))?.hubPairsWithRoutes,
      ).toBeNull();
    });

    it('maps the solver numbers, the coefficients and the provenance', async () => {
      const result = await new HttpPricingGateway(answering(200, body)).result('x.v1.B');

      expect(result?.advanced.solverStatusName).toBe('TIME_LIMIT');
      expect(result?.advanced.numbers.gap_pct?.value).toBe(1.5);
      expect(result?.advanced.packageMetrics.map((item) => item.name)).toEqual([
        'Revenue',
        'Obj Value',
      ]);
      expect(result?.advanced.packageMetrics[0]?.number?.value).toBe(94631.28);
      expect(result?.advanced.packageMetrics[1]?.number).toBeNull();
      expect(result?.coefficients?.ASC_PT?.value).toBe(-0.756);
      expect(result?.coefficients?.B_TIME).toBeNull();
      expect(result?.provenance).toEqual({
        packageVersion: '0.4.2',
        packageCommit: null,
        packageFingerprint: '1a2b3c4d5e6f7081',
        packageDirty: true,
        gurobiVersion: '12.0.1',
        licenceKind: 'limited',
        demonstratorVersion: '0.1.0',
        timetableOperator: 'tpg',
        timetableValidFrom: '2024-12-15',
        timetableValidTo: '2025-12-13',
        routingDate: '2025-03-10',
        routingTime: '08:30:00',
        routingDateProvisional: true,
        bikeStationsSourceUrl: 'https://example.org/gbfs.json',
        bikeStationsFetchedAt: '2026-11-10T00:00:00Z',
        simulations: [
          {
            priceScheme: 'flat',
            ruleId: 'balanced-score',
            ruleVersion: 1,
            createdAt: '2026-11-10T09:00:00Z',
          },
        ],
      });
    });

    it('maps an empty package fingerprint and an unrecorded state of the sources to null', async () => {
      const found = await new HttpPricingGateway(
        answering(200, {
          ...body,
          provenance: { ...body.provenance, package_fingerprint: '', package_dirty: null },
        }),
      ).result('x.v1.B');

      expect([found?.provenance.packageFingerprint, found?.provenance.packageDirty]).toEqual([
        null,
        null,
      ]);
    });

    it('has no coefficients when the API sends none', async () => {
      const found = await new HttpPricingGateway(
        answering(200, { ...body, coefficients: null }),
      ).result('x.v1.B');

      expect(found?.coefficients).toBeNull();
    });

    it('has no model split when one mode is absent', async () => {
      const partial = { ...body, model_split: { travellers_car: num(31, 'model') } };
      expect(
        (await new HttpPricingGateway(answering(200, partial)).result('x.v1.B'))?.modelSplit,
      ).toBeNull();
    });

    it('answers null for a 404 and throws for another status', async () => {
      const none = answering(404, { code: 'no_result', title: 'No result', detail: 'x' });
      expect(await new HttpPricingGateway(none).result('x.v1.B')).toBeNull();
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(new HttpPricingGateway(broken).result('x.v1.B')).rejects.toMatchObject({
        code: 'boom',
      });
    });
  });

  describe('hub-pair results and hub results', () => {
    const num = (value: number, source: string, unit = 'travellers') => ({
      value,
      unit,
      source,
      group: 'advanced',
    });
    const leg = (mode: string, extra: object) => ({
      mode,
      duration_s: 300,
      distance_m: 900,
      line_kind: 'street',
      ...extra,
    });
    const pair = {
      origin_hub: 'H4',
      destination_hub: 'H9',
      mean_bike_price: num(0.95, 'derived', 'chf'),
      min_bike_price: num(0.6, 'model', 'chf'),
      max_bike_price: num(1.4, 'model', 'chf'),
      travellers: { car: num(310, 'model'), pt_only: num(220, 'model'), pt_bike: num(42, 'model') },
      options: [
        {
          arc_id: 'a',
          mode: 'pt_bike',
          legs: [
            leg('TRAM', { line: '12', from_place: 'Plainpalais', to_place: 'Rive' }),
            leg('BICYCLE', { line: null, from_place: null, to_place: null }),
            leg('FOOT', {}),
          ],
          duration: num(780, 'trip_planner', 's'),
          bike_legs: num(1, 'input', 'bike_legs'),
          bike_price: num(1.4, 'model', 'chf'),
          riders: null,
        },
      ],
    };

    it('passes the slot a link names to the three result routes', async () => {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 })),
      );
      const gateway = new HttpPricingGateway(fetchImpl);

      await gateway.result('x.v1.B', '0830').catch(() => null);
      await gateway.hubPairResults('x.v1.B', '0830');
      await gateway.hubResults('x.v1.B', 'mon-08');

      expect(fetchImpl.mock.calls.map((call) => call[0])).toEqual([
        '/api/v1/pricing-versions/x.v1.B/result?period=0830',
        '/api/v1/pricing-versions/x.v1.B/hub-pair-results?period=0830',
        '/api/v1/pricing-versions/x.v1.B/hub-results?period=mon-08',
      ]);
    });

    it('reads the hub-pair route and maps the pair, its options and its legs', async () => {
      const fetchImpl = answering(200, { items: [pair] });

      const found = await new HttpPricingGateway(fetchImpl).hubPairResults('x.v1.B');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B/hub-pair-results');
      const [first] = found ?? [];
      expect(first).toMatchObject({ originHub: 'H4', destinationHub: 'H9' });
      expect(first?.meanBikePrice?.value).toBe(0.95);
      expect(first?.travellers).toEqual({ car: 310, ptOnly: 220, ptBike: 42 });
      const option = first?.options[0];
      expect(option?.legs[0]).toEqual({
        mode: 'TRAM',
        line: '12',
        fromPlace: 'Plainpalais',
        toPlace: 'Rive',
        durationS: 300,
      });
      expect(option?.legs[1]).toMatchObject({ line: null, fromPlace: null });
      expect(option?.legs[2]).toMatchObject({ line: null, fromPlace: null, toPlace: null });
      expect(option?.bikePrice?.value).toBe(1.4);
      expect(option?.riders).toBeNull();
    });

    it('maps a pair with nothing offered', async () => {
      const bare = { ...pair, mean_bike_price: null, min_bike_price: null, max_bike_price: null };
      const found = await new HttpPricingGateway(answering(200, { items: [bare] })).hubPairResults(
        'x.v1.B',
      );
      expect(found?.[0]?.minBikePrice).toBeNull();
    });

    it('reads the hub route', async () => {
      const hub = {
        hub_id: 'H4',
        label: 'H4 Plainpalais',
        lat: 46.2,
        lon: 6.1,
        rides_starting: num(42, 'derived', 'bike_rides'),
        rides_ending: num(10, 'derived', 'bike_rides'),
        mean_bike_price: null,
      };
      const fetchImpl = answering(200, { items: [hub] });

      const found = await new HttpPricingGateway(fetchImpl).hubResults('x.v1.B');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B/hub-results');
      expect(found).toEqual([
        {
          hubId: 'H4',
          label: 'H4 Plainpalais',
          lat: 46.2,
          lon: 6.1,
          ridesStarting: num(42, 'derived', 'bike_rides'),
          ridesEnding: num(10, 'derived', 'bike_rides'),
          meanBikePrice: null,
        },
      ]);
    });

    it('answers null for a 404 and throws for another status', async () => {
      const none = answering(404, { code: 'no_result', title: 'No result', detail: 'x' });
      expect(await new HttpPricingGateway(none).hubPairResults('x.v1.B')).toBeNull();
      expect(await new HttpPricingGateway(none).hubResults('x.v1.B')).toBeNull();
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(new HttpPricingGateway(broken).hubResults('x.v1.B')).rejects.toMatchObject({
        code: 'boom',
      });
      await expect(new HttpPricingGateway(broken).hubPairResults('x.v1.B')).rejects.toMatchObject({
        code: 'boom',
      });
    });
  });

  describe('simulations', () => {
    it('reads every stored simulation with its rule parameters', async () => {
      const item = {
        simulation_key: 'k',
        slot: '0830',
        price_scheme: 'flat',
        rule_id: 'balanced-score',
        rule_version: 0,
        rule_parameters: { price_weight: 1, time_weight: 0 },
        rule_current: false,
        created_at: '2026-11-09T09:00:00Z',
      };
      const fetchImpl = answering(200, { items: [item] });

      const found = await new HttpPricingGateway(fetchImpl).simulations('x.v1.B');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/x.v1.B/simulations');
      expect(found).toEqual([
        {
          slot: '0830',
          priceScheme: 'flat',
          ruleId: 'balanced-score',
          ruleVersion: 0,
          ruleParameters: { price_weight: 1, time_weight: 0 },
          ruleCurrent: false,
          createdAt: '2026-11-09T09:00:00Z',
        },
      ]);
    });

    it('answers null for a 404 and throws for another status', async () => {
      const none = answering(404, { code: 'pricing_version_not_found', title: 'x', detail: 'x' });
      expect(await new HttpPricingGateway(none).simulations('x.v1.B')).toBeNull();
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(new HttpPricingGateway(broken).simulations('x.v1.B')).rejects.toMatchObject({
        code: 'boom',
      });
    });
  });

  describe('compare', () => {
    const number = (value: number, unit: string, source = 'simulation') => ({
      value,
      unit,
      source,
      group: 'headline',
    });
    const comparison = {
      instance_version: { id: 'geneva-3km.v1', name: 'Geneva 3 km v1' },
      slot: '0830',
      date: '2025-03-10',
      slot_defaulted: false,
      slot_not_priced: null,
      slot_resolved_from_legacy: false,
      versions: [
        {
          id: 'geneva-3km.v1.A',
          letter: 'A',
          name: 'Cheap',
          origin: 'day',
          day: { date: '2025-03-11', from: '0700', to: '0900', every: 60 },
          date: '2025-03-11',
          goals: { flat_price_per_ride_chf: number(1, 'chf', 'input') },
          slot_present: true,
          slot_state: 'priced',
          slot_level: 150,
          nearest_slots: { before: '0700', after: null },
          day_line: [
            {
              slot: '0700',
              is_last: false,
              state: 'priced',
              mean_bike_price: number(1.25, 'chf_per_bike_leg', 'derived'),
            },
            { slot: '0800', is_last: false, state: 'not_priced', mean_bike_price: null },
            { slot: '0900', is_last: true, state: 'not_summarised', mean_bike_price: null },
          ],
          flat_reference: 'flat-1',
          model_split: {},
          package: { commit: 'abcdef0123456', fingerprint: 'fp' },
          simulations: [
            {
              price_scheme: 'flat',
              rule_current: false,
              rule_id: 'r',
              rule_parameters: {},
              rule_version: 1,
              simulation_key: 'k',
            },
          ],
          solve_key: 'solve-a',
        },
        {
          id: 'geneva-3km.v1.B',
          letter: 'B',
          name: 'Saturday',
          origin: 'one_period',
          day: { date: '2025-03-15', from: '0830', to: '0830', every: 60 },
          date: '2025-03-15',
          goals: { flat_price_per_ride_chf: number(1, 'chf', 'input') },
          slot_present: false,
          slot_state: null,
          slot_level: null,
          nearest_slots: { before: null, after: '0830' },
          day_line: [],
          flat_reference: null,
          model_split: null,
          package: null,
          simulations: [],
          solve_key: null,
        },
      ],
      flat_references: [
        {
          id: 'flat-1',
          letters: ['A'],
          cost_bike_chf: number(0.6, 'chf', 'input'),
          rule_current: false,
          rule_id: 'r',
          rule_parameters: {},
          rule_version: 1,
          simulation_key: 'k',
          values: {
            flat_price_per_ride_chf: number(1, 'chf', 'input'),
            pt_fare_chf: number(2, 'chf', 'input'),
            car_parking_fee_chf: number(2.8, 'chf', 'input'),
          },
        },
      ],
      groups: [
        {
          name: 'simulated',
          rows: [
            {
              key: 'share_car',
              best: ['A'],
              values: { A: number(0.4, 'share'), B: null },
              changes: { A: number(-5, 'share_points') },
              flats: { 'flat-1': number(0.45, 'share') },
            },
          ],
        },
      ],
      hub_differences: [
        {
          hub_id: 'H4',
          mean_price_a: number(0.9, 'chf_per_bike_leg', 'derived'),
          mean_price_b: number(1.1, 'chf_per_bike_leg', 'derived'),
          price_b_minus_flat: number(0.1, 'chf_per_bike_leg', 'derived'),
          price_difference: number(0.2, 'chf_per_bike_leg', 'derived'),
          rides_starting_a: number(8, 'bike_rides', 'derived'),
          rides_starting_b: number(10, 'bike_rides', 'derived'),
          rides_starting_difference: number(2, 'bike_rides', 'derived'),
        },
        {
          hub_id: 'H12',
          mean_price_a: null,
          mean_price_b: null,
          price_b_minus_flat: null,
          price_difference: null,
          rides_starting_a: number(0, 'bike_rides', 'derived'),
          rides_starting_b: number(0, 'bike_rides', 'derived'),
          rides_starting_difference: number(0, 'bike_rides', 'derived'),
        },
      ],
      identical_solves: [['A', 'B']],
      pair_differences: {
        a: 'A',
        b: 'B',
        pairs: [
          {
            origin_hub: 'H4',
            destination_hub: 'H9',
            mean_price_a: number(0.9, 'chf_per_bike_leg', 'derived'),
            mean_price_b: number(1.1, 'chf_per_bike_leg', 'derived'),
            price_difference: number(0.2, 'chf_per_bike_leg', 'derived'),
            travellers_a: number(100, 'travellers', 'model'),
            travellers_b: number(120, 'travellers', 'model'),
            travellers_difference: number(20, 'travellers', 'model'),
          },
        ],
      },
    };

    it('reads the ids and the slot and maps columns, groups and numbers', async () => {
      const fetchImpl = answering(200, comparison);

      const found = await new HttpPricingGateway(fetchImpl).compare(
        ['geneva-3km.v1.A', 'geneva-3km.v1.B'],
        '0830',
      );

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        '/api/v1/comparisons?pricing_versions=geneva-3km.v1.A,geneva-3km.v1.B&period=0830',
      );
      expect(found.instanceVersion.name).toBe('Geneva 3 km v1');
      expect([found.slot, found.date, found.slotDefaulted]).toEqual(['0830', '2025-03-10', false]);
      expect(found.versions[0]).toMatchObject({
        letter: 'A',
        origin: 'day',
        date: '2025-03-11',
        every: 60,
        slotPresent: true,
        slotState: 'priced',
        levelPercent: 150,
        nearestSlots: { before: '0700', after: null },
        flatReference: 'flat-1',
        packageCommit: 'abcdef0123456',
        packageFingerprint: 'fp',
        simulations: [{ priceScheme: 'flat', ruleCurrent: false, ruleVersion: 1 }],
      });
      expect(found.versions[0]?.dayLine).toEqual([
        {
          slot: '0700',
          isLast: false,
          state: 'priced',
          meanBikePrice: number(1.25, 'chf_per_bike_leg', 'derived'),
        },
        { slot: '0800', isLast: false, state: 'not_priced', meanBikePrice: null },
        { slot: '0900', isLast: true, state: 'not_summarised', meanBikePrice: null },
      ]);
      expect(found.versions[1]).toMatchObject({
        letter: 'B',
        origin: 'one_period',
        date: '2025-03-15',
        slotPresent: false,
        slotState: null,
        levelPercent: null,
        nearestSlots: { before: null, after: '0830' },
        flatReference: null,
        packageCommit: null,
        packageFingerprint: null,
        simulations: [],
        solveKey: null,
      });
      expect(found.flatReferences[0]).toEqual({
        id: 'flat-1',
        letters: ['A'],
        flatPrice: 1,
        fare: 2,
        parkingFee: 2.8,
        costBike: 0.6,
        ruleCurrent: false,
        ruleVersion: 1,
      });
      const row = found.groups[0]?.rows[0];
      expect(row?.best).toEqual(['A']);
      expect(row?.values.B).toBeNull();
      expect(row?.values.A?.value).toBe(0.4);
      expect(row?.changes.A?.unit).toBe('share_points');
      expect(row?.flats['flat-1']?.value).toBe(0.45);
      expect(found.identicalSolves).toEqual([['A', 'B']]);
      expect(found.pairDifferences).toMatchObject({ a: 'A', b: 'B' });
      expect(found.pairDifferences.pairs[0]).toMatchObject({
        originHub: 'H4',
        destinationHub: 'H9',
        priceDifference: { value: 0.2 },
        travellersA: { value: 100 },
        travellersB: { value: 120 },
        travellersDifference: { value: 20 },
      });
      expect(found.hubDifferences[0]).toMatchObject({
        hubId: 'H4',
        priceBMinusFlat: { value: 0.1 },
        ridesStartingDifference: { value: 2 },
      });
      expect(found.hubDifferences[1]).toMatchObject({
        meanPriceA: null,
        priceDifference: null,
        priceBMinusFlat: null,
      });
    });

    it('maps null pair-difference letters to a and b null, with no pairs', async () => {
      const one = {
        ...comparison,
        slot_defaulted: true,
        pair_differences: { a: null, b: null, pairs: [] },
        hub_differences: [],
      };

      const found = await new HttpPricingGateway(answering(200, one)).compare(
        ['geneva-3km.v1.A', 'geneva-3km.v1.B'],
        null,
      );

      expect(found.pairDifferences).toEqual({ a: null, b: null, pairs: [] });
      expect(found.slotDefaulted).toBe(true);
    });

    it('leaves the period out when none is given and throws the API problem otherwise', async () => {
      const fetchImpl = answering(200, comparison);
      await new HttpPricingGateway(fetchImpl).compare(['x.v1.A', 'x.v1.B'], null);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        '/api/v1/comparisons?pricing_versions=x.v1.A,x.v1.B',
      );
      const broken = answering(409, {
        code: 'no_result',
        title: 'No result',
        detail: 'A has none.',
      });
      await expect(
        new HttpPricingGateway(broken).compare(['x.v1.A', 'x.v1.B'], null),
      ).rejects.toMatchObject({ code: 'no_result' });
    });
  });

  describe('setShowcase', () => {
    it('PUTs the version and the slot to /showcase', async () => {
      const fetchImpl = answering(200, {});

      await new HttpPricingGateway(fetchImpl).setShowcase('x.v1.B', '0830');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/showcase');
      const init = fetchImpl.mock.calls[0]?.[1];
      expect(init?.method).toBe('PUT');
      expect(JSON.parse(init?.body as string)).toEqual({
        pricing_version_id: 'x.v1.B',
        slot: '0830',
      });
    });

    it('accepts a 204', async () => {
      await expect(
        new HttpPricingGateway(answering(204, undefined)).setShowcase('x.v1.B', 'p'),
      ).resolves.toBeUndefined();
    });

    it('rejects on any error status and on an unreachable API', async () => {
      for (const status of [404, 409, 422, 500]) {
        const failing = answering(status, { code: 'no_result', title: 'No', detail: 'No.' });
        await expect(new HttpPricingGateway(failing).setShowcase('x.v1.B', 'p')).rejects.toThrow();
      }
      const down = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')));
      await expect(new HttpPricingGateway(down).setShowcase('x.v1.B', 'p')).rejects.toMatchObject({
        code: 'api_unreachable',
      });
    });
  });

  describe('getShowcase', () => {
    it('reads /showcase and maps the marked version', async () => {
      const number = (value: number, unit: string, source: string) => ({
        value,
        unit,
        source,
        group: 'headline',
      });
      const point = (lat: number, lon: number) => ({
        lat: number(lat, 'degrees', 'input'),
        lon: number(lon, 'degrees', 'input'),
      });
      const fetchImpl = answering(200, {
        pricing_version_id: 'x.v1.B',
        slot: '0830',
        date: '2025-03-10',
        instance_version_id: 'x.v1',
        instance_version_name: 'X',
        letter: 'B',
        marked_at: '2026-11-27T10:00:00Z',
        headline: {},
        scope: {
          dataset_id: 'd-1',
          city: 'Geneva',
          radius_km: number(3, 'km', 'input'),
        },
        car_share_flat: number(30, 'points', 'simulation'),
        car_share_version: number(26, 'points', 'simulation'),
        car_share_difference: number(4, 'points', 'simulation'),
        flat_price: number(1, 'chf_per_ride', 'input'),
        rule: { id: 'balanced_score', version: 2, rule_current: false },
        study_circle: { centre: point(46.2, 6.14), radius_m: number(3000, 'm', 'input') },
        hubs: [
          {
            id: 'H1',
            centre: point(46.2, 6.13),
            outline: {
              type: 'Polygon',
              coordinates: [
                [
                  [6.1, 46.1],
                  [6.2, 46.1],
                  [6.1, 46.1],
                ],
              ],
            },
          },
          { id: 'H2', centre: point(46.21, 6.15), outline: null },
        ],
        hub_pairs: [
          {
            origin_hub: 'H1',
            destination_hub: 'H2',
            origin: point(46.2, 6.13),
            destination: point(46.21, 6.15),
            mean_bike_price: number(0.75, 'chf_per_bike_leg', 'derived'),
            bike_rides: number(8, 'bike_rides', 'derived'),
          },
        ],
      });

      const found = await new HttpPricingGateway(fetchImpl).getShowcase();

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/showcase');
      expect(found).toEqual({
        pricingVersionId: 'x.v1.B',
        slot: '0830',
        date: '2025-03-10',
        instanceVersionId: 'x.v1',
        instanceVersionName: 'X',
        letter: 'B',
        markedAt: '2026-11-27T10:00:00Z',
        datasetId: 'd-1',
        city: 'Geneva',
        radiusKm: number(3, 'km', 'input'),
        carShareFlat: number(30, 'points', 'simulation'),
        carShareVersion: number(26, 'points', 'simulation'),
        carShareDifference: number(4, 'points', 'simulation'),
        flatPrice: number(1, 'chf_per_ride', 'input'),
        rule: { id: 'balanced_score', version: 2, current: false },
        studyCircle: { centre: { lat: 46.2, lon: 6.14 }, radiusM: 3000 },
        hubs: [
          {
            id: 'H1',
            lat: 46.2,
            lon: 6.13,
            outline: [
              [6.1, 46.1],
              [6.2, 46.1],
              [6.1, 46.1],
            ],
          },
          { id: 'H2', lat: 46.21, lon: 6.15, outline: null },
        ],
        hubPairs: [
          {
            originHub: 'H1',
            destinationHub: 'H2',
            origin: { lat: 46.2, lon: 6.13 },
            destination: { lat: 46.21, lon: 6.15 },
            meanBikePrice: number(0.75, 'chf_per_bike_leg', 'derived'),
            bikeRides: number(8, 'bike_rides', 'derived'),
          },
        ],
      });
    });

    it('answers null for a 404, whichever code', async () => {
      for (const code of ['no_showcase', 'no_result']) {
        const none = answering(404, { code, title: 'None', detail: 'x' });
        expect(await new HttpPricingGateway(none).getShowcase()).toBeNull();
      }
    });

    it('throws for another status', async () => {
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(new HttpPricingGateway(broken).getShowcase()).rejects.toMatchObject({
        code: 'boom',
      });
    });
  });

  describe('day', () => {
    const opt = (value: number | null, unit: string, source = 'derived') => ({
      value,
      unit,
      source,
      group: 'headline',
    });
    const dayNumber = (value: number | null, unit: string, runs = 2, source = 'derived') => ({
      ...opt(value, unit, source),
      runs,
    });
    const option = {
      arc_id: 'arc-1',
      origin_hub: 'H12',
      destination_hub: 'H31',
      origin_name: 'Cornavin',
      destination_name: 'Carouge',
      bike_price: opt(2.3, 'chf_per_bike_leg', 'model'),
      legs: [
        { mode: 'TRAM', line: '12', distance: opt(4400, 'm', 'trip_planner') },
        { mode: 'BICYCLE', line: null, distance: opt(2400, 'm', 'trip_planner') },
      ],
      bike_leg_distance: opt(2400, 'm', 'trip_planner'),
      trip_distance: opt(6800, 'm', 'trip_planner'),
      duration: opt(1440, 's', 'trip_planner'),
      bike_legs: opt(1, 'bike_legs', 'trip_planner'),
      options_at_price: opt(1, 'options'),
    };
    const comparison = (model: number, flat: number) => ({
      model: dayNumber(model, 'chf', 2, 'simulation'),
      flat: dayNumber(flat, 'chf', 2, 'simulation'),
      change: dayNumber(model - flat, 'chf', 2, 'simulation'),
    });
    const split = (car: number) => ({
      car_share: dayNumber(car, 'share', 2, 'simulation'),
      travellers: { car: dayNumber(10, 'travellers', 2, 'simulation') },
    });
    const body = {
      pricing_version_id: 'geneva-3km.v1.C',
      letter: 'C',
      name: 'Day, incentive',
      origin: 'day',
      day: { date: '2025-03-11', from: '0800', to: '1000', every: 60 },
      flat_price: 1,
      lowest_price_allowed: 0.6,
      compute_time: {
        rows: [
          {
            slot: '0800',
            run_id: 'run-1',
            cells: {
              routes: { state: 'done', seconds: 6 },
              travellers_and_bikes: { state: 'reused', seconds: 0 },
              pricing_model: { state: 'failed', seconds: 4 },
              traveller_simulation: { state: 'none', seconds: 0 },
            },
            instance_building: 6,
            total: 10,
          },
        ],
        totals: {
          runs: 1,
          cells: { routes: 6, travellers_and_bikes: 0, pricing_model: 4, traveller_simulation: 0 },
          instance_building: 6,
          total: 10,
        },
        instance_build: { finished_on: '2025-03-11', seconds: 92 },
      },
      slots: [
        {
          slot: '0800',
          level: 150,
          is_last: false,
          state: 'summarised',
          failure: null,
          summary: {
            derivation_version: 1,
            rule_id: 'balanced-score',
            rule_version: 1,
            solver_status_name: 'OPTIMAL',
            numbers: { mean_bike_price: opt(1.21, 'chf_per_bike_leg') },
            lowest_option: null,
            highest_option: option,
            floor_options: [],
          },
        },
        {
          slot: '0900',
          level: 100,
          is_last: false,
          state: 'not_priced',
          failure: {
            step: 'pricing_model',
            code: 'solver_no_solution',
            reason: 'the pricing model found no solution',
            hub_pairs: null,
          },
          summary: null,
        },
        {
          slot: '1000',
          level: 100,
          is_last: true,
          state: 'running_again',
          failure: null,
          summary: null,
        },
      ],
      day_figures: {
        runs: 2,
        rule_name: 'balanced-score v1',
        mean_bike_price: dayNumber(1.02, 'chf_per_bike_leg'),
        bike_price_min: dayNumber(0.6, 'chf_per_bike_leg', 2, 'model'),
        bike_price_max: dayNumber(2.3, 'chf_per_bike_leg', 2, 'model'),
        mean_bike_leg_distance: dayNumber(1600, 'm', 2, 'trip_planner'),
        mean_trip_distance: dayNumber(5300, 'm', 2, 'trip_planner'),
        lowest: {
          price: dayNumber(0.6, 'chf_per_bike_leg', 2, 'model'),
          slot: '0800',
          at_lowest_allowed: true,
          option,
          floor: {
            options: dayNumber(2140, 'options'),
            bike_leg_distance_min: dayNumber(400, 'm', 2, 'trip_planner'),
            bike_leg_distance_max: dayNumber(1900, 'm', 2, 'trip_planner'),
            bike_leg_distance_median: dayNumber(800, 'm', 2, 'trip_planner'),
            trip_distance_median: dayNumber(3400, 'm', 2, 'trip_planner'),
          },
        },
        highest: {
          price: dayNumber(2.3, 'chf_per_bike_leg', 2, 'model'),
          slot: '0800',
          option,
          other_options_at_price: null,
        },
        car_share_change: dayNumber(-3.5, 'points', 2, 'simulation'),
        modal_split_model: split(0.375),
        modal_split_flat: split(0.41),
        profit: comparison(41820, 38950),
        ridership: comparison(100, 90),
        mean_price_paid: comparison(1.02, 1),
        slots: [
          {
            slot: '0800',
            bike_price_min: opt(0.6, 'chf_per_bike_leg', 'model'),
            bike_price_max: opt(2.3, 'chf_per_bike_leg', 'model'),
            car_share_flat: opt(0.41, 'share', 'simulation'),
            car_share_model: opt(0.375, 'share', 'simulation'),
            car_share_change: opt(-3.5, 'points', 'simulation'),
            stations_empty_flat: opt(1, 'stations', 'simulation'),
            stations_empty_model: opt(1, 'stations', 'simulation'),
            stations_full_flat: opt(1, 'stations', 'simulation'),
            stations_full_model: opt(1, 'stations', 'simulation'),
          },
        ],
      },
    };

    it('reads the day route and maps the slots, their summaries and the day figures', async () => {
      const fetchImpl = answering(200, body);
      const day = await new HttpPricingGateway(fetchImpl).day('geneva-3km.v1.C');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/v1/pricing-versions/geneva-3km.v1.C/day');
      expect(day).toMatchObject({
        pricingVersionId: 'geneva-3km.v1.C',
        letter: 'C',
        name: 'Day, incentive',
        origin: 'day',
        day: { date: '2025-03-11', from: '0800', to: '1000', every: 60 },
        flatPrice: 1,
        lowestPriceAllowed: 0.6,
      });
      expect(day?.computeTime).toEqual({
        rows: [
          {
            slot: '0800',
            runId: 'run-1',
            routes: { state: 'done', seconds: 6 },
            travellersAndBikes: { state: 'reused', seconds: 0 },
            instanceBuilding: 6,
            pricingModel: { state: 'failed', seconds: 4 },
            simulation: { state: 'none', seconds: 0 },
            total: 10,
          },
        ],
        totals: {
          runs: 1,
          routes: 6,
          travellersAndBikes: 0,
          instanceBuilding: 6,
          pricingModel: 4,
          simulation: 0,
          total: 10,
        },
        instanceBuild: { finishedOn: '2025-03-11', seconds: 92 },
      });
      expect(day?.slots.map((item) => [item.slot, item.level, item.isLast, item.state])).toEqual([
        ['0800', 150, false, 'summarised'],
        ['0900', 100, false, 'not_priced'],
        ['1000', 100, true, 'running_again'],
      ]);
      expect(day?.slots[1]?.failure).toEqual({
        step: 'pricing_model',
        code: 'solver_no_solution',
        reason: 'the pricing model found no solution',
        hubPairs: null,
      });
      const summary = day?.slots[0]?.summary;
      expect(summary?.numbers.mean_bike_price?.value).toBe(1.21);
      expect(summary?.solverStatusName).toBe('OPTIMAL');
      expect(summary?.lowestOption).toBeNull();
      expect(summary?.highestOption).toMatchObject({
        arcId: 'arc-1',
        originHub: 'H12',
        destinationHub: 'H31',
        originName: 'Cornavin',
        destinationName: 'Carouge',
        legs: [
          { mode: 'TRAM', line: '12', distance: { value: 4400, unit: 'm' } },
          { mode: 'BICYCLE', line: null, distance: { value: 2400, unit: 'm' } },
        ],
        bikeLegDistance: { value: 2400 },
        tripDistance: { value: 6800 },
        duration: { value: 1440, unit: 's' },
        bikeLegs: { value: 1 },
        optionsAtPrice: { value: 1 },
      });
      const figures = day?.dayFigures;
      expect(figures).toMatchObject({
        runs: 2,
        ruleName: 'balanced-score v1',
        meanBikePrice: { value: 1.02, runs: 2, source: 'derived' },
        meanBikeLegDistance: { value: 1600 },
        meanTripDistance: { value: 5300 },
        carShareChange: { value: -3.5, unit: 'points' },
        modalSplitModel: {
          carShare: { value: 0.375 },
          travellers: { car: { value: 10, runs: 2 } },
        },
        modalSplitFlat: { carShare: { value: 0.41 }, travellers: { car: { value: 10 } } },
        profit: { model: { value: 41820 }, flat: { value: 38950 }, change: { value: 2870 } },
        ridership: { model: { value: 100 }, flat: { value: 90 }, change: { value: 10 } },
        meanPricePaid: { model: { value: 1.02 }, flat: { value: 1 } },
        slots: [{ slot: '0800', carShareChange: { value: -3.5 } }],
      });
      expect(figures?.lowest).toMatchObject({
        price: { value: 0.6 },
        slot: '0800',
        atLowestAllowed: true,
        floor: {
          options: { value: 2140 },
          bikeLegDistanceMin: { value: 400 },
          bikeLegDistanceMax: { value: 1900 },
          bikeLegDistanceMedian: { value: 800 },
          tripDistanceMedian: { value: 3400 },
        },
      });
      expect(figures?.highest).toMatchObject({
        price: { value: 2.3 },
        slot: '0800',
        option: { arcId: 'arc-1' },
        otherOptionsAtPrice: null,
      });
    });

    it('maps a day whose instance version has no succeeded build to a null instance build', async () => {
      const day = await new HttpPricingGateway(
        answering(200, { ...body, compute_time: { ...body.compute_time, instance_build: null } }),
      ).day('geneva-3km.v1.C');
      expect(day?.computeTime?.instanceBuild).toBeNull();
    });

    it('maps a day with no summarised slot to null day figures', async () => {
      const day = await new HttpPricingGateway(answering(200, { ...body, day_figures: null })).day(
        'geneva-3km.v1.C',
      );
      expect(day?.dayFigures).toBeNull();
    });

    it('answers null for a 404 and for a 409 no_result, and throws for another status', async () => {
      const unknown = answering(404, { code: 'not_found', title: 'Not found', detail: 'x' });
      expect(await new HttpPricingGateway(unknown).day('x.v1.B')).toBeNull();
      const none = answering(409, { code: 'no_result', title: 'No result', detail: 'x' });
      expect(await new HttpPricingGateway(none).day('x.v1.B')).toBeNull();
      const other = answering(409, { code: 'run_active', title: 'Run active', detail: 'x' });
      await expect(new HttpPricingGateway(other).day('x.v1.B')).rejects.toMatchObject({
        code: 'run_active',
      });
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(new HttpPricingGateway(broken).day('x.v1.B')).rejects.toMatchObject({
        code: 'boom',
      });
    });
  });

  describe('hubPairSlotPrices', () => {
    const price = (value: number | null) => ({
      value,
      unit: 'chf_per_bike_leg',
      source: 'derived',
      group: 'headline',
    });
    const body = {
      slots: ['0800', '0900'],
      pairs: [
        {
          origin_hub: { id: 'H12', name: 'Cornavin' },
          destination_hub: { id: 'H31', name: 'Carouge' },
          cells: [
            { slot: '0800', state: 'priced', mean_bike_price: price(1.21) },
            { slot: '0900', state: 'not_priced', mean_bike_price: null },
          ],
        },
        {
          origin_hub: { id: 'H31', name: 'Carouge' },
          destination_hub: { id: 'H12', name: 'Cornavin' },
          cells: [
            { slot: '0800', state: 'no_bike_option', mean_bike_price: null },
            { slot: '0900', state: 'not_priced', mean_bike_price: null },
          ],
        },
      ],
    };

    it('reads the hub pair × slot route and maps its slots, pairs and cells', async () => {
      const fetchImpl = answering(200, body);
      const prices = await new HttpPricingGateway(fetchImpl).hubPairSlotPrices('geneva-3km.v1.C');

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        '/api/v1/pricing-versions/geneva-3km.v1.C/hub-pair-slot-prices',
      );
      expect(prices).toEqual({
        slots: ['0800', '0900'],
        pairs: [
          {
            origin: { id: 'H12', name: 'Cornavin' },
            destination: { id: 'H31', name: 'Carouge' },
            cells: [
              {
                slot: '0800',
                state: 'priced',
                meanBikePrice: {
                  value: 1.21,
                  unit: 'chf_per_bike_leg',
                  source: 'derived',
                  group: 'headline',
                },
              },
              { slot: '0900', state: 'not_priced', meanBikePrice: null },
            ],
          },
          {
            origin: { id: 'H31', name: 'Carouge' },
            destination: { id: 'H12', name: 'Cornavin' },
            cells: [
              { slot: '0800', state: 'no_bike_option', meanBikePrice: null },
              { slot: '0900', state: 'not_priced', meanBikePrice: null },
            ],
          },
        ],
      });
    });

    it('answers null for a 404 and for a 409 no_result, and throws for another status', async () => {
      const unknown = answering(404, {
        code: 'pricing_version_not_found',
        title: 'Not found',
        detail: 'x',
      });
      expect(await new HttpPricingGateway(unknown).hubPairSlotPrices('x.v1.B')).toBeNull();
      const none = answering(409, { code: 'no_result', title: 'No result', detail: 'x' });
      expect(await new HttpPricingGateway(none).hubPairSlotPrices('x.v1.B')).toBeNull();
      const other = answering(409, { code: 'run_active', title: 'Run active', detail: 'x' });
      await expect(new HttpPricingGateway(other).hubPairSlotPrices('x.v1.B')).rejects.toMatchObject(
        { code: 'run_active' },
      );
      const broken = answering(500, { code: 'boom', title: 'Boom', detail: 'It broke.' });
      await expect(
        new HttpPricingGateway(broken).hubPairSlotPrices('x.v1.B'),
      ).rejects.toMatchObject({ code: 'boom' });
    });
  });
});
