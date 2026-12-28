import { expect, type APIRequestContext } from '@playwright/test';
import type { TestControl } from './test-control';

export interface CreatedPricingVersion {
  /** The pricing version's id, `geneva-3km.v1.A`. */
  id: string;
  letter: string;
}

/** The day of a pricing version as a request sets it. */
export interface PricingDay {
  date: string | null;
  from: string;
  to: string;
  every: number;
}

/**
 * The day of one slot at the fake data set's routing moment (2025-03-10 08:30, a date the fake
 * trip planner's window serves), run as a one-slot day run. A draft created without a day has the
 * default day (06:00 to 18:00 every hour) and no date, whose run is refused with 409
 * `date_not_set`.
 */
export const ONE_SLOT_DAY: PricingDay = { date: '2025-03-10', from: '0830', to: '0845', every: 60 };

/** Starts a pricing version (a draft) on a built instance version through the API. */
export async function createPricingVersion(
  request: APIRequestContext,
  instanceVersionId: string,
  body: {
    name?: string;
    based_on?: string;
    day?: PricingDay;
    stock_rule?: string;
    stock_scale?: number;
  } = {},
): Promise<CreatedPricingVersion> {
  const created = await request.post(
    `/api/v1/instance-versions/${instanceVersionId}/pricing-versions`,
    {
      data: body,
    },
  );
  expect(created.status()).toBe(201);
  return (await created.json()) as CreatedPricingVersion;
}

/**
 * Asks for the day run of a pricing version (the same request seals a draft and runs a failed one
 * again). A draft is first given the one-slot day `ONE_SLOT_DAY`, a day with a date; a sealed
 * version is run as it is (its `PATCH` answers 409 `version_sealed`).
 */
export async function runPricingVersion(request: APIRequestContext, id: string) {
  const read = await request.get(`/api/v1/pricing-versions/${id}`);
  if (read.ok() && ((await read.json()) as { status: string }).status === 'draft') {
    const set = await request.patch(`/api/v1/pricing-versions/${id}`, {
      data: { day: ONE_SLOT_DAY },
    });
    expect(set.status()).toBe(200);
  }
  return request.post(`/api/v1/pricing-versions/${id}/runs`);
}

export interface RunStepAnswer {
  step: string;
  state: string;
  reason: string | null;
  /** The step's slot id (`{pricing version}.{HHMM}`) and its `HHMM`; null for a build step. */
  period: string | null;
  slot: string | null;
  started_at: string | null;
  finished_at: string | null;
  counts: Record<string, number>;
  progress: { done: number; total: number } | null;
}

/** One slot of a pricing run, as `GET /runs/{id}` answers it. */
export interface RunSlotAnswer {
  slot: string;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'not_run';
  current_step: string | null;
  started_at: string | null;
  finished_at: string | null;
  failure: { step: string | null; code: string; reason: string } | null;
}

export interface PricingRunAnswer {
  id: string;
  kind: string;
  state: string;
  subject: { type: string; id: string };
  steps: RunStepAnswer[];
  failure: { step: string | null; code: string; reason: string } | null;
  failure_pct: number | null;
  /** `day` for a day run, null for a build; `slot` is the `HHMM` of a run of one slot. */
  scope: 'day' | 'slot' | null;
  slot: string | null;
  slots: RunSlotAnswer[];
}

const RUN_TIMEOUT_MS = 60_000;

/** Waits until the run is in the state and returns it as the API gives it. */
export async function waitForRun(
  request: APIRequestContext,
  runId: string,
  state: string,
): Promise<PricingRunAnswer> {
  let found: PricingRunAnswer | undefined;
  await expect
    .poll(
      async () => {
        found = (await (await request.get(`/api/v1/runs/${runId}`)).json()) as PricingRunAnswer;
        return found.state;
      },
      { timeout: RUN_TIMEOUT_MS, message: `run ${runId} is ${state}` },
    )
    .toBe(state);
  if (found === undefined) throw new Error(`run ${runId} was not read`);
  return found;
}

/** Asks for the version's stored solve to be simulated again with the worker's current rule. */
export async function simulatePricingVersion(request: APIRequestContext, id: string) {
  return request.post(`/api/v1/pricing-versions/${id}/simulations`);
}

/** Waits until `/system-status` reports the rule version the live worker recorded on its heartbeat. */
export async function waitForSimulationRule(
  request: APIRequestContext,
  version: number,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const status = (await (await request.get('/api/v1/system-status')).json()) as {
          simulation_rule: { version: number } | null;
        };
        return status.simulation_rule?.version ?? null;
      },
      {
        timeout: RUN_TIMEOUT_MS,
        message: `the worker records simulation rule version ${String(version)}`,
      },
    )
    .toBe(version);
}

/** Marks a finished version and slot (`HHMM`) as the home page's result (`PUT /showcase`). */
export async function putShowcase(
  request: APIRequestContext,
  pricingVersionId: string,
  slot: string,
): Promise<void> {
  const marked = await request.put('/api/v1/showcase', {
    data: { pricing_version_id: pricingVersionId, slot },
  });
  expect(marked.status()).toBe(200);
}

/** The numbers and texts of `GET /showcase` that Home writes on its tile. */
export interface ShowcaseAnswer {
  letter: string;
  instance_version_name: string;
  slot: string;
  date: string | null;
  scope: { city: string; radius_km: { value: number } };
  car_share_difference: { value: number; unit: string; source: string; group: string };
  flat_price: { value: number };
  rule: { id: string; version: number; rule_current: boolean };
  hubs: { id: string }[];
  hub_pairs: { bike_rides: { value: number } }[];
}

/** Reads the showcase Home draws. */
export async function readShowcase(request: APIRequestContext): Promise<ShowcaseAnswer> {
  const answer = await request.get('/api/v1/showcase');
  expect(answer.status()).toBe(200);
  return (await answer.json()) as ShowcaseAnswer;
}

/** One number of the result route: `{value, unit, source, group}`. */
export interface ResultNumberAnswer {
  value: number;
  unit: string;
  source: string;
}

export interface PricingResultAnswer {
  pricing_version_id: string;
  /** The slot shown, `HHMM`, the version's date, and how `?period=` selected the slot. */
  slot: string;
  date: string | null;
  slot_defaulted: boolean;
  slot_not_priced: string | null;
  slot_resolved_from_legacy: boolean;
  /** The open slot's hub pairs with routes, counted from its routes artefact. */
  hub_pairs_with_routes: ResultNumberAnswer | null;
  goals: {
    name: string;
    model: ResultNumberAnswer | null;
    model_prices: ResultNumberAnswer | null;
    flat: ResultNumberAnswer | null;
    change: ResultNumberAnswer | null;
  }[];
  simulations: {
    price_scheme: 'model_prices' | 'flat';
    rule_id: string;
    rule_version: number;
    rule_parameters: Record<string, number>;
    bike_rides: ResultNumberAnswer;
    revenue: ResultNumberAnswer;
    cost: ResultNumberAnswer;
    travellers: Record<string, ResultNumberAnswer>;
    displaced: ResultNumberAnswer;
    unserved: ResultNumberAnswer;
  }[];
  model_split: Record<string, ResultNumberAnswer>;
  advanced: {
    solver_status_name: string;
    numbers: Record<string, ResultNumberAnswer>;
    package_metrics: { name: string; number: ResultNumberAnswer | null }[];
  };
  provenance: {
    package_version: string | null;
    package_commit: string | null;
    package_fingerprint: string;
    package_dirty: boolean | null;
    gurobi_version: string;
    licence_kind: string;
    demonstrator_version: string;
    timetable_operator: string | null;
    bike_stations_source_url: string | null;
  };
}

/** Runs a draft of a built instance version to its result and returns the result as the API gives it. */
export async function runToResult(
  request: APIRequestContext,
  id: string,
): Promise<PricingResultAnswer> {
  const queued = await runPricingVersion(request, id);
  expect(queued.status()).toBe(202);
  const run = (await queued.json()) as { id: string };
  await waitForRun(request, run.id, 'succeeded');
  const answer = await request.get(`/api/v1/pricing-versions/${id}/result`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as PricingResultAnswer;
}

/** One day figure of `GET …/day`: its value (null without a bike ride) and its runs. */
export interface DayNumberAnswer {
  value: number | null;
  unit: string;
  source: string;
  runs: number;
}

/** One slot of `GET …/day`, with its stored summary's numbers when it has one. */
export interface DaySlotAnswer {
  slot: string;
  level: number;
  is_last: boolean;
  state: 'summarised' | 'not_summarised' | 'not_priced' | 'waiting_again' | 'running_again';
  summary: { numbers: Record<string, { value: number | null }> } | null;
}

/** The day of a pricing version with a result, as `GET …/day` answers it (story h3-2). */
export interface DayAnswer {
  pricing_version_id: string;
  letter: string;
  name: string;
  origin: 'one_period' | 'day';
  flat_price: number;
  lowest_price_allowed: number;
  day: PricingDay;
  slots: DaySlotAnswer[];
  day_figures: {
    runs: number;
    mean_bike_price: DayNumberAnswer;
    lowest: { price: DayNumberAnswer; slot: string | null; at_lowest_allowed: boolean | null };
    highest: { price: DayNumberAnswer; slot: string | null };
    car_share_change: DayNumberAnswer;
    profit: DayComparisonAnswer;
    ridership: DayComparisonAnswer;
    mean_price_paid: DayComparisonAnswer;
    slots: { slot: string }[];
  } | null;
  compute_time: ComputeTimeAnswer;
}

/** A day figure with the model's prices, with the flat price and the change, model − flat. */
export interface DayComparisonAnswer {
  model: DayNumberAnswer;
  flat: DayNumberAnswer;
  change: DayNumberAnswer;
}

/** A step's time in one run: `reused` a step kept from an earlier run, `none` a step not run. */
export interface ComputeCellAnswer {
  state: 'done' | 'reused' | 'failed' | 'none';
  seconds: number;
}

/** The compute time of every run of a version, `GET …/day`'s `compute_time` (story h3-2). */
export interface ComputeTimeAnswer {
  rows: {
    slot: string;
    run_id: string;
    cells: Record<
      'routes' | 'travellers_and_bikes' | 'pricing_model' | 'traveller_simulation',
      ComputeCellAnswer
    >;
    instance_building: number;
    total: number;
  }[];
  totals: { runs: number; instance_building: number; total: number };
  instance_build: { finished_on: string; seconds: number } | null;
}

/** Reads the day of a pricing version (`GET /api/v1/pricing-versions/{id}/day`). */
export async function readDay(request: APIRequestContext, id: string): Promise<DayAnswer> {
  const answer = await request.get(`/api/v1/pricing-versions/${id}/day`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as DayAnswer;
}

/** One cell of the hub pair × slot table: a slot's mean bike price of the pair, or why it has none. */
export interface HubPairSlotCellAnswer {
  slot: string;
  state: 'priced' | 'no_bike_option' | 'not_priced';
  mean_bike_price: { value: number | null } | null;
}

/** `GET …/hub-pair-slot-prices` (story h3-2): every candidate hub pair at every slot. */
export interface HubPairSlotPricesAnswer {
  slots: string[];
  pairs: {
    origin_hub: { id: string; name: string };
    destination_hub: { id: string; name: string };
    cells: HubPairSlotCellAnswer[];
  }[];
}

/** Reads the hub pair × slot prices of a version (`GET /api/v1/pricing-versions/{id}/hub-pair-slot-prices`). */
export async function readHubPairSlotPrices(
  request: APIRequestContext,
  id: string,
): Promise<HubPairSlotPricesAnswer> {
  const answer = await request.get(`/api/v1/pricing-versions/${id}/hub-pair-slot-prices`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as HubPairSlotPricesAnswer;
}

/** Starts a version with these goals and runs it to its result; returns its id and letter. */
export async function finishVersion(
  request: APIRequestContext,
  instanceVersionId: string,
  name: string,
  goals: Record<string, number> = {},
): Promise<CreatedPricingVersion> {
  const created = await createPricingVersion(request, instanceVersionId, { name });
  if (Object.keys(goals).length > 0) {
    const changed = await request.patch(`/api/v1/pricing-versions/${created.id}`, { data: goals });
    expect(changed.status()).toBe(200);
  }
  await runToResult(request, created.id);
  return created;
}

/**
 * Starts a draft with this `day` (its date, grid and slots) and runs it as it is to the end of
 * its day run; the versions of two such calls can be on two dates and two slot grids.
 */
export async function finishVersionOn(
  request: APIRequestContext,
  instanceVersionId: string,
  day: PricingDay,
  name?: string,
): Promise<CreatedPricingVersion> {
  const created = await createPricingVersion(
    request,
    instanceVersionId,
    name === undefined ? { day } : { name, day },
  );
  const queued = await request.post(`/api/v1/pricing-versions/${created.id}/runs`);
  expect(queued.status()).toBe(202);
  await waitForRun(request, ((await queued.json()) as { id: string }).id, 'succeeded');
  return created;
}

/**
 * Gives a sealed version whose day is one slot at its data set's routing moment the origin
 * `one_period`, as the migration gives the versions priced before days (test control only).
 */
export async function setOnePeriodOrigin(
  request: APIRequestContext,
  pricingVersionId: string,
): Promise<void> {
  const set = await request.put(`/api/test-control/pricing-versions/${pricingVersionId}/origin`, {
    data: { origin: 'one_period' },
  });
  expect(set.status()).toBe(204);
}

/**
 * A version as the migration leaves one priced before days: a draft created with the day of one
 * slot at the data set's routing moment (`ONE_SLOT_DAY`), run to its result, then given the origin
 * `one_period`. The traveller view offers only such versions.
 */
export async function seedOnePeriodVersion(
  request: APIRequestContext,
  instanceVersionId: string,
  name?: string,
  goals: Record<string, number> = {},
): Promise<CreatedPricingVersion> {
  const created = await createPricingVersion(
    request,
    instanceVersionId,
    name === undefined ? { day: ONE_SLOT_DAY } : { name, day: ONE_SLOT_DAY },
  );
  if (Object.keys(goals).length > 0) {
    const changed = await request.patch(`/api/v1/pricing-versions/${created.id}`, { data: goals });
    expect(changed.status()).toBe(200);
  }
  await runToResult(request, created.id);
  await setOnePeriodOrigin(request, created.id);
  return created;
}

/** Thirteen slots, 06:00 to 18:00 every hour, on a date the fake trip planner serves. */
export const THIRTEEN_SLOT_DAY: PricingDay = {
  date: '2025-03-10',
  from: '0600',
  to: '1800',
  every: 60,
};

/**
 * A version of `day` run to the end of its day run with the slot `failed` failing at the pricing
 * model (`solver_no_solution`, through test control); the fake model is reset afterwards.
 */
export async function runDayWithFailedSlot(
  request: APIRequestContext,
  control: TestControl,
  instanceVersionId: string,
  body: { name?: string; day?: PricingDay } = {},
  failed = '0900',
): Promise<CreatedPricingVersion> {
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: failed },
  });
  const created = await createPricingVersion(request, instanceVersionId, {
    day: THIRTEEN_SLOT_DAY,
    ...body,
  });
  const queued = await request.post(`/api/v1/pricing-versions/${created.id}/runs`);
  expect(queued.status()).toBe(202);
  await waitForRun(request, ((await queued.json()) as { id: string }).id, 'succeeded');
  await control.setPricingModel({});
  return created;
}

/** One slot of `GET /pricing-versions/{id}`: its time, level and travellers per hub pair. */
export interface VersionSlotAnswer {
  slot: string;
  level: number;
  is_last: boolean;
  travellers: { per_pair_low: number; per_pair_high: number; total: number | null };
}

/** The slots of a version as `GET /pricing-versions/{id}` answers them, in time order. */
export async function versionSlotsOf(
  request: APIRequestContext,
  id: string,
): Promise<VersionSlotAnswer[]> {
  const answer = await request.get(`/api/v1/pricing-versions/${id}`);
  expect(answer.status()).toBe(200);
  return ((await answer.json()) as { slots: VersionSlotAnswer[] }).slots;
}

/** `HHMM` → `HH:MM`. */
export const clock = (slot: string) => `${slot.slice(0, 2)}:${slot.slice(2, 4)}`;

/**
 * The part of S-4's scope from the slot's time on: "08:00 · prices hold until 09:00 · demand
 * 100% of the baseline, 10 to 70 travellers per hub pair"; the last slot reads "· departures at
 * 18:00 only" in place of "prices hold until …".
 */
export function slotScopeOf(slots: VersionSlotAnswer[], slot: string): string {
  const at = slots.findIndex((item) => item.slot === slot);
  const found = must(slots[at], `the slot ${slot}`);
  const next = slots[at + 1];
  const hold =
    next === undefined
      ? `departures at ${clock(slot)} only`
      : `prices hold until ${clock(next.slot)}`;
  return `${clock(slot)} · ${hold} · demand ${String(found.level)}% of the baseline, ${String(found.travellers.per_pair_low)} to ${String(found.travellers.per_pair_high)} travellers per hub pair`;
}

/** The simulation of a scheme and its travellers per mode, `[car, pt_only, pt_bike]`. */
export function simulationOf(result: PricingResultAnswer, scheme: 'model_prices' | 'flat') {
  const found = result.simulations.find((item) => item.price_scheme === scheme);
  const empty = { value: Number.NaN, unit: '', source: '' };
  const count = (mode: string) => found?.travellers[mode]?.value ?? Number.NaN;
  return {
    car: count('car'),
    ptOnly: count('pt_only'),
    ptBike: count('pt_bike'),
    displaced: (found?.displaced ?? empty).value,
    unserved: (found?.unserved ?? empty).value,
  };
}

/** The insight title L-3 writes for the points of fewer (or more) simulated car travellers. */
export function insightTitle(letter: string, points: number): string {
  const head = `With Version ${letter}'s prices, `;
  const fewer = `${String(points)} in 100 fewer simulated travellers take the car than with the flat price`;
  const more = `${String(-points)} in 100 more simulated travellers take the car than with the flat price`;
  const same = 'as many simulated travellers take the car as with the flat price';
  return head + (points > 0 ? fewer : points < 0 ? more : same);
}

interface NumberAnswer {
  value: number;
}

export interface LegAnswer {
  mode: string;
  line: string | null;
  from_place: string | null;
  to_place: string | null;
}

export interface HubPairResultAnswer {
  origin_hub: string;
  destination_hub: string;
  mean_bike_price: NumberAnswer | null;
  min_bike_price: NumberAnswer | null;
  max_bike_price: NumberAnswer | null;
  travellers: Record<string, NumberAnswer>;
  options: {
    arc_id: string;
    mode: string;
    legs: LegAnswer[];
    duration: NumberAnswer;
    bike_price: NumberAnswer | null;
    riders: NumberAnswer | null;
  }[];
}

export interface HubResultAnswer {
  hub_id: string;
  label: string;
}

/** The model's price and flow per hub pair, as `GET …/hub-pair-results` answers. */
export async function hubPairResultsOf(
  request: APIRequestContext,
  id: string,
): Promise<HubPairResultAnswer[]> {
  const answer = await request.get(`/api/v1/pricing-versions/${id}/hub-pair-results`);
  expect(answer.status()).toBe(200);
  return ((await answer.json()) as { items: HubPairResultAnswer[] }).items;
}

/** The model's results per hub, as `GET …/hub-results` answers. */
export async function hubResultsOf(
  request: APIRequestContext,
  id: string,
): Promise<HubResultAnswer[]> {
  const answer = await request.get(`/api/v1/pricing-versions/${id}/hub-results`);
  expect(answer.status()).toBe(200);
  return ((await answer.json()) as { items: HubResultAnswer[] }).items;
}

/** The pair's offered PT + bike options, cheapest first: what the open row lists. */
export function offeredOptionsOf(pair: HubPairResultAnswer) {
  return pair.options
    .filter((option) => option.mode === 'pt_bike' && option.bike_price !== null)
    .sort((a, b) => (a.bike_price?.value ?? 0) - (b.bike_price?.value ?? 0));
}

const TRANSIT: Record<string, string> = {
  TRAM: 'Tram',
  BUS: 'Bus',
  RAIL: 'Train',
  SUBWAY: 'Metro',
  FERRY: 'Boat',
};

/** An option named by its legs, walking left out: "Tram 12 → Rive · bike Rive → Eaux-Vives". */
export function optionNameOf(legs: LegAnswer[]): string {
  return legs
    .filter((leg) => leg.mode !== 'FOOT' && leg.mode !== 'WALK')
    .map((leg) => {
      if (leg.mode === 'BICYCLE') {
        return leg.from_place === null || leg.to_place === null
          ? 'bike'
          : `bike ${leg.from_place} → ${leg.to_place}`;
      }
      const lower = leg.mode.toLowerCase();
      const label = TRANSIT[leg.mode] ?? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
      const named = leg.line === null ? label : `${label} ${leg.line}`;
      return leg.to_place === null ? named : `${named} → ${leg.to_place}`;
    })
    .join(' · ');
}

/** The value, or a failure naming what is missing (a scenario's way to narrow without branching). */
export function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} is missing`);
  return value;
}

/** What the "Mean bike price" cell of a pair's row says: the mean, or the sentence of its state. */
export function priceCellOf(pair: HubPairResultAnswer): string {
  if (pair.mean_bike_price !== null) return pair.mean_bike_price.value.toFixed(2);
  return pair.min_bike_price === null ? 'no bike option offered' : '— no bike rides';
}

/** A pair's travellers per mode. */
export function travellersOf(pair: HubPairResultAnswer) {
  const count = (mode: string) => pair.travellers[mode]?.value ?? Number.NaN;
  return { car: count('car'), pt: count('pt_only'), ptBike: count('pt_bike') };
}
