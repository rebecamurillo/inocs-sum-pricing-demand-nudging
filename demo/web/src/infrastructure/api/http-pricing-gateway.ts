import { ApiProblemError } from '../../application/errors';
import type {
  PricingDeleted,
  PricingGateway,
  PricingRunQueued,
  PricingSimulationQueued,
  PricingSlotRunQueued,
} from '../../application/ports/pricing-gateway';
import type {
  ComparedVersion,
  Comparison,
  ComparisonGroup,
  ComparisonRow,
  HubDifference,
  PairDifference,
  FlatReference,
} from '../../domain/comparison';
import {
  GOAL_NAMES,
  HEADLINE_NAMES,
  type GoalComparison,
  type GoalName,
  type HeadlineName,
  type HubPairResult,
  type HubResult,
  type ModeCounts,
  type OptionResult,
  type PricingResult,
  type ResultNumber,
  type ResultProvenance,
  type SimulationOutcome,
  type StoredSimulation,
} from '../../domain/pricing-result';
import {
  PRICING_GOAL_NAMES,
  type PricingChanges,
  type PricingGoalName,
  type PricingGoals,
  type PricingVersion,
  type PricingVersionSlots,
} from '../../domain/pricing-version';
import type {
  Day,
  DayComparison,
  DayComputeCell,
  DayComputeTime,
  DayFigures,
  DayModalSplit,
  DayNumber,
  DayOption,
  DaySlot,
  OptionalNumber,
} from '../../domain/day';
import type { HubPairSlotPrices } from '../../domain/hub-pair-slot-table';
import type { GeoPoint, MapHub } from '../../domain/map';
import type { Showcase } from '../../domain/showcase';
import { sitePath } from '../../domain/site';
import type { components } from './generated/schema';
import { toSlotFailure } from './http-run-gateway';

type Schemas = components['schemas'];

const API_ROOT = '/api/v1';

function toGoals(wire: Schemas['PricingGoalsResource']): PricingGoals {
  const goals = Object.fromEntries(PRICING_GOAL_NAMES.map((name) => [name, wire[name]])) as Record<
    PricingGoalName,
    number
  >;
  return { ...goals, pt_fare_intermodal_chf: wire.pt_fare_intermodal_chf };
}

function toVersion(wire: Schemas['PricingVersionResource']): PricingVersion {
  return {
    id: wire.id,
    instanceVersionId: wire.instance_version_id,
    letter: wire.letter,
    name: wire.name,
    status: wire.status,
    state: wire.state,
    basedOnId: wire.based_on_id,
    runId: wire.run_id,
    dayRunId: wire.day_run_id,
    day: {
      date: wire.day.date,
      from: wire.day.from,
      to: wire.day.to,
      every: wire.day.every,
    },
    origin: wire.origin,
    slots: wire.slots.map((item) => ({
      slot: item.slot,
      level: item.level,
      isLast: item.is_last,
      travellers: {
        perPairLow: item.travellers.per_pair_low,
        perPairHigh: item.travellers.per_pair_high,
        total: item.travellers.total,
      },
    })),
    keptFrom:
      wire.kept_from === null ? null : { id: wire.kept_from.id, letter: wire.kept_from.letter },
    goals: toGoals(wire.goals),
    rules: wire.rules.map((rule) => ({
      rule: rule.rule,
      field: rule.field,
      passed: rule.passed,
      message: rule.message,
    })),
    lastDurationS: wire.last_duration_s,
    slotsEnded: wire.slots_ended,
    slotsPriced: wire.slots_priced,
    slotsTotal: wire.slots_total,
  };
}

function toSlots(wire: Schemas['PricingVersionSlotList']): PricingVersionSlots {
  return {
    state: wire.state,
    queuePosition: wire.queue_position,
    slotsEnded: wire.slots_ended,
    slotsPriced: wire.slots_priced,
    slotsTotal: wire.slots_total,
    slots: wire.slots.map((item) => ({
      slot: item.slot,
      level: item.level,
      isLast: item.is_last,
      state: item.state,
      priced: item.priced,
      currentStep: item.current_step,
      runId: item.run_id,
      failure: toSlotFailure(item.failure),
      meanBikePrice:
        item.mean_bike_price === null
          ? null
          : {
              value: item.mean_bike_price.value,
              unit: item.mean_bike_price.unit,
              source: item.mean_bike_price.source,
            },
    })),
  };
}

function toNumber(wire: Schemas['NumberResource']): ResultNumber {
  return { value: wire.value, unit: wire.unit, source: wire.source, group: wire.group };
}

const toPoint = (wire: Schemas['ShowcasePointResource']): GeoPoint => ({
  lat: wire.lat.value,
  lon: wire.lon.value,
});

function toOutline(outline: Schemas['ShowcaseHubResource']['outline']): MapHub['outline'] {
  const ring = Array.isArray(outline?.coordinates)
    ? (outline.coordinates as unknown[])[0]
    : undefined;
  if (!Array.isArray(ring)) return null;
  return (ring as number[][]).map((position) => [position[0] ?? 0, position[1] ?? 0] as const);
}

function toShowcase(wire: Schemas['ShowcaseResponse']): Showcase {
  return {
    pricingVersionId: wire.pricing_version_id,
    slot: wire.slot,
    date: wire.date,
    instanceVersionId: wire.instance_version_id,
    instanceVersionName: wire.instance_version_name,
    letter: wire.letter,
    markedAt: wire.marked_at,
    datasetId: wire.scope.dataset_id,
    city: wire.scope.city,
    radiusKm: toNumber(wire.scope.radius_km),
    carShareFlat: toNumber(wire.car_share_flat),
    carShareVersion: toNumber(wire.car_share_version),
    carShareDifference: toNumber(wire.car_share_difference),
    flatPrice: toNumber(wire.flat_price),
    rule: {
      id: wire.rule.id,
      version: wire.rule.version,
      current: wire.rule.rule_current,
    },
    studyCircle: {
      centre: toPoint(wire.study_circle.centre),
      radiusM: wire.study_circle.radius_m.value,
    },
    hubs: wire.hubs.map((hub) => ({
      id: hub.id,
      lat: hub.centre.lat.value,
      lon: hub.centre.lon.value,
      outline: toOutline(hub.outline),
    })),
    hubPairs: wire.hub_pairs.map((pair) => ({
      originHub: pair.origin_hub,
      destinationHub: pair.destination_hub,
      origin: toPoint(pair.origin),
      destination: toPoint(pair.destination),
      meanBikePrice: toNumber(pair.mean_bike_price),
      bikeRides: toNumber(pair.bike_rides),
    })),
  };
}

const optional = (wire: Schemas['NumberResource'] | null | undefined): ResultNumber | null =>
  wire === null || wire === undefined ? null : toNumber(wire);

/** The three modes by their wire names; null when one is absent (a missing key is never 0). */
function modes(
  wire: Readonly<Record<string, Schemas['NumberResource']>>,
  key: (mode: string) => string,
): ModeCounts | null {
  const car = wire[key('car')];
  const ptOnly = wire[key('pt_only')];
  const ptBike = wire[key('pt_bike')];
  if (car === undefined || ptOnly === undefined || ptBike === undefined) return null;
  return { car: car.value, ptOnly: ptOnly.value, ptBike: ptBike.value };
}

function toSimulation(wire: Schemas['SimulationResultResource']): SimulationOutcome {
  return {
    ruleId: wire.rule_id,
    ruleVersion: wire.rule_version,
    ruleCurrent: wire.rule_current,
    ruleParameters: wire.rule_parameters,
    travellers: modes(wire.travellers, (mode) => mode) ?? { car: 0, ptOnly: 0, ptBike: 0 },
    bikeRides: toNumber(wire.bike_rides),
    revenue: toNumber(wire.revenue),
    cost: toNumber(wire.cost),
    displaced: wire.displaced.value,
    unserved: wire.unserved.value,
    createdAt: wire.created_at,
  };
}

function numbers(
  wire: Readonly<Record<string, Schemas['NumberResource'] | null>>,
): Record<string, ResultNumber | null> {
  return Object.fromEntries(Object.entries(wire).map(([key, item]) => [key, optional(item)]));
}

function toComparedVersion(wire: Schemas['ComparedVersionResource']): ComparedVersion {
  return {
    id: wire.id,
    letter: wire.letter,
    name: wire.name,
    origin: wire.origin,
    date: wire.date,
    every: wire.day.every,
    goals: Object.fromEntries(
      Object.entries(wire.goals).map(([key, item]) => [key, toNumber(item)]),
    ),
    slotPresent: wire.slot_present,
    slotState: wire.slot_state,
    levelPercent: wire.slot_level,
    nearestSlots: { before: wire.nearest_slots.before, after: wire.nearest_slots.after },
    dayLine: wire.day_line.map((point) => ({
      slot: point.slot,
      isLast: point.is_last,
      state: point.state,
      meanBikePrice: point.mean_bike_price === null ? null : toOptional(point.mean_bike_price),
    })),
    flatReference: wire.flat_reference,
    packageCommit: wire.package?.commit ?? null,
    packageFingerprint: wire.package?.fingerprint ?? null,
    simulations: wire.simulations.map((item) => ({
      priceScheme: item.price_scheme,
      ruleCurrent: item.rule_current,
      ruleVersion: item.rule_version,
    })),
    solveKey: wire.solve_key,
  };
}

function toFlatReference(wire: Schemas['FlatReferenceResource']): FlatReference {
  const value = (name: string): number => wire.values[name]?.value ?? 0;
  return {
    id: wire.id,
    letters: wire.letters,
    flatPrice: value('flat_price_per_ride_chf'),
    fare: value('pt_fare_chf'),
    parkingFee: value('car_parking_fee_chf'),
    costBike: wire.cost_bike_chf.value,
    ruleCurrent: wire.rule_current,
    ruleVersion: wire.rule_version,
  };
}

function toComparisonRow(wire: Schemas['ComparisonRowResource']): ComparisonRow {
  return {
    key: wire.key,
    values: numbers(wire.values),
    changes: numbers(wire.changes),
    flats: numbers(wire.flats),
    best: wire.best,
  };
}

function toPairDifference(wire: Schemas['PairDifferenceResource']): PairDifference {
  return {
    originHub: wire.origin_hub,
    destinationHub: wire.destination_hub,
    meanPriceA: toNumber(wire.mean_price_a),
    meanPriceB: toNumber(wire.mean_price_b),
    priceDifference: toNumber(wire.price_difference),
    travellersA: toNumber(wire.travellers_a),
    travellersB: toNumber(wire.travellers_b),
    travellersDifference: toNumber(wire.travellers_difference),
  };
}

function toHubDifference(wire: Schemas['HubDifferenceResource']): HubDifference {
  return {
    hubId: wire.hub_id,
    meanPriceA: optional(wire.mean_price_a),
    meanPriceB: optional(wire.mean_price_b),
    priceDifference: optional(wire.price_difference),
    priceBMinusFlat: optional(wire.price_b_minus_flat),
    ridesStartingA: optional(wire.rides_starting_a),
    ridesStartingB: optional(wire.rides_starting_b),
    ridesStartingDifference: optional(wire.rides_starting_difference),
  };
}

function toComparison(wire: Schemas['ComparisonResponse']): Comparison {
  return {
    instanceVersion: { id: wire.instance_version.id, name: wire.instance_version.name },
    slot: wire.slot,
    date: wire.date,
    slotDefaulted: wire.slot_defaulted,
    versions: wire.versions.map(toComparedVersion),
    flatReferences: wire.flat_references.map(toFlatReference),
    groups: wire.groups.map((group): ComparisonGroup => ({
      name: group.name,
      rows: group.rows.map(toComparisonRow),
    })),
    identicalSolves: wire.identical_solves,
    pairDifferences: {
      a: wire.pair_differences.a,
      b: wire.pair_differences.b,
      pairs: wire.pair_differences.pairs.map(toPairDifference),
    },
    hubDifferences: wire.hub_differences.map(toHubDifference),
  };
}

function toStoredSimulation(wire: Schemas['PricingVersionSimulationResource']): StoredSimulation {
  return {
    slot: wire.slot,
    priceScheme: wire.price_scheme,
    ruleId: wire.rule_id,
    ruleVersion: wire.rule_version,
    ruleParameters: wire.rule_parameters,
    ruleCurrent: wire.rule_current,
    createdAt: wire.created_at,
  };
}

function toProvenance(wire: Schemas['ProvenanceResource']): ResultProvenance {
  return {
    packageVersion: wire.package_version,
    packageCommit: wire.package_commit,
    packageFingerprint: wire.package_fingerprint === '' ? null : wire.package_fingerprint,
    packageDirty: wire.package_dirty,
    gurobiVersion: wire.gurobi_version,
    licenceKind: wire.licence_kind,
    demonstratorVersion: wire.demonstrator_version,
    timetableOperator: wire.timetable_operator,
    timetableValidFrom: wire.timetable_valid_from,
    timetableValidTo: wire.timetable_valid_to,
    routingDate: wire.routing_date,
    routingTime: wire.routing_time,
    routingDateProvisional: wire.routing_date_provisional,
    bikeStationsSourceUrl: wire.bike_stations_source_url,
    bikeStationsFetchedAt: wire.bike_stations_fetched_at,
    simulations: wire.simulations.map((item) => ({
      priceScheme: item.price_scheme,
      ruleId: item.rule_id,
      ruleVersion: item.rule_version,
      createdAt: item.created_at,
    })),
  };
}

function toResult(wire: Schemas['PricingResultResponse']): PricingResult {
  const simulation = (scheme: 'model_prices' | 'flat') => {
    const found = wire.simulations.find((item) => item.price_scheme === scheme);
    if (found === undefined) throw new Error(`The result has no simulation with ${scheme}.`);
    return toSimulation(found);
  };
  const empty: GoalComparison = { model: null, modelPrices: null, flat: null, change: null };
  const goals = Object.fromEntries(
    GOAL_NAMES.map((name) => {
      const found = wire.goals.find((item) => item.name === name);
      return [
        name,
        found === undefined
          ? empty
          : {
              model: optional(found.model),
              modelPrices: optional(found.model_prices),
              flat: optional(found.flat),
              change: optional(found.change),
            },
      ];
    }),
  ) as Record<GoalName, GoalComparison>;
  const headline = Object.fromEntries(
    HEADLINE_NAMES.flatMap((name) => {
      const found = wire.headline[name];
      return found === undefined ? [] : [[name, toNumber(found)]];
    }),
  ) as Partial<Record<HeadlineName, ResultNumber>>;
  return {
    pricingVersionId: wire.pricing_version_id,
    slot: wire.slot,
    date: wire.date,
    slotDefaulted: wire.slot_defaulted,
    slotNotPriced: wire.slot_not_priced,
    simulations: { modelPrices: simulation('model_prices'), flat: simulation('flat') },
    modelSplit: modes(wire.model_split, (mode) => `travellers_${mode}`),
    goals,
    headline,
    hubPairsWithRoutes: wire.hub_pairs_with_routes?.value ?? null,
    advanced: {
      solverStatusName: wire.advanced.solver_status_name,
      numbers: Object.fromEntries(
        Object.entries(wire.advanced.numbers).map(([name, found]) => [name, toNumber(found)]),
      ),
      packageMetrics: wire.advanced.package_metrics.map((item) => ({
        name: item.name,
        number: optional(item.number),
      })),
    },
    coefficients:
      wire.coefficients === null
        ? null
        : Object.fromEntries(
            Object.entries(wire.coefficients).map(([name, found]) => [name, optional(found)]),
          ),
    provenance: toProvenance(wire.provenance),
  };
}

function toOption(wire: Schemas['OptionResultResource']): OptionResult {
  return {
    arcId: wire.arc_id,
    mode: wire.mode,
    legs: wire.legs.map((leg) => ({
      mode: leg.mode,
      line: leg.line ?? null,
      fromPlace: leg.from_place ?? null,
      toPlace: leg.to_place ?? null,
      durationS: leg.duration_s,
    })),
    duration: toNumber(wire.duration),
    bikeLegs: optional(wire.bike_legs),
    bikePrice: optional(wire.bike_price),
    riders: optional(wire.riders),
  };
}

function toHubPair(wire: Schemas['HubPairResultResource']): HubPairResult {
  return {
    originHub: wire.origin_hub,
    destinationHub: wire.destination_hub,
    meanBikePrice: optional(wire.mean_bike_price),
    minBikePrice: optional(wire.min_bike_price),
    maxBikePrice: optional(wire.max_bike_price),
    travellers: modes(wire.travellers, (mode) => mode) ?? { car: 0, ptOnly: 0, ptBike: 0 },
    options: wire.options.map(toOption),
  };
}

function toHub(wire: Schemas['HubResultResource']): HubResult {
  return {
    hubId: wire.hub_id,
    label: wire.label,
    lat: wire.lat,
    lon: wire.lon,
    ridesStarting: toNumber(wire.rides_starting),
    ridesEnding: toNumber(wire.rides_ending),
    meanBikePrice: optional(wire.mean_bike_price),
  };
}

/** `?period=…` for a named slot; nothing leaves the choice to the API. */
function periodQuery(period: string | null): string {
  return period === null ? '' : `?${new URLSearchParams({ period }).toString()}`;
}

function toOptional(wire: Schemas['OptionalNumberResource']): OptionalNumber {
  return { value: wire.value, unit: wire.unit, source: wire.source, group: wire.group };
}

function toDayNumber(wire: Schemas['DayNumberResource']): DayNumber {
  return { ...toOptional(wire), runs: wire.runs };
}

function toDayOption(wire: Schemas['SlotOptionResource'] | null): DayOption | null {
  if (wire === null) return null;
  return {
    arcId: wire.arc_id,
    originHub: wire.origin_hub,
    destinationHub: wire.destination_hub,
    originName: wire.origin_name,
    destinationName: wire.destination_name,
    bikePrice: toOptional(wire.bike_price),
    legs: wire.legs.map((leg) => ({
      mode: leg.mode,
      line: leg.line,
      distance: toOptional(leg.distance),
    })),
    bikeLegDistance: toOptional(wire.bike_leg_distance),
    tripDistance: toOptional(wire.trip_distance),
    duration: toOptional(wire.duration),
    bikeLegs: toOptional(wire.bike_legs),
    optionsAtPrice: toOptional(wire.options_at_price),
  };
}

function toDaySlot(wire: Schemas['DaySlotResource']): DaySlot {
  return {
    slot: wire.slot,
    level: wire.level,
    isLast: wire.is_last,
    state: wire.state,
    failure: toSlotFailure(wire.failure),
    summary:
      wire.summary === null
        ? null
        : {
            numbers: Object.fromEntries(
              Object.entries(wire.summary.numbers).map(([name, item]) => [name, toOptional(item)]),
            ),
            lowestOption: toDayOption(wire.summary.lowest_option),
            highestOption: toDayOption(wire.summary.highest_option),
            solverStatusName: wire.summary.solver_status_name,
          },
  };
}

function toDayComparison(wire: Schemas['DayComparisonResource']): DayComparison {
  return {
    model: toDayNumber(wire.model),
    flat: toDayNumber(wire.flat),
    change: toDayNumber(wire.change),
  };
}

function toModalSplit(wire: Schemas['DayModalSplitResource']): DayModalSplit {
  return {
    carShare: toDayNumber(wire.car_share),
    travellers: Object.fromEntries(
      Object.entries(wire.travellers).map(([mode, item]) => [mode, toDayNumber(item)]),
    ),
  };
}

function toComputeCell(wire: Schemas['ComputeCellResource']): DayComputeCell {
  return { state: wire.state, seconds: wire.seconds };
}

function toComputeTime(wire: Schemas['ComputeTimeResource']): DayComputeTime {
  const build = wire.instance_build;
  return {
    rows: wire.rows.map((row) => ({
      slot: row.slot,
      runId: row.run_id,
      routes: toComputeCell(row.cells.routes),
      travellersAndBikes: toComputeCell(row.cells.travellers_and_bikes),
      instanceBuilding: row.instance_building,
      pricingModel: toComputeCell(row.cells.pricing_model),
      simulation: toComputeCell(row.cells.traveller_simulation),
      total: row.total,
    })),
    totals: {
      runs: wire.totals.runs,
      routes: wire.totals.cells.routes,
      travellersAndBikes: wire.totals.cells.travellers_and_bikes,
      instanceBuilding: wire.totals.instance_building,
      pricingModel: wire.totals.cells.pricing_model,
      simulation: wire.totals.cells.traveller_simulation,
      total: wire.totals.total,
    },
    instanceBuild:
      build === null ? null : { finishedOn: build.finished_on, seconds: build.seconds },
  };
}

function toHubPairSlotPrices(wire: Schemas['HubPairSlotPriceList']): HubPairSlotPrices {
  return {
    slots: wire.slots,
    pairs: wire.pairs.map((pair) => ({
      origin: { id: pair.origin_hub.id, name: pair.origin_hub.name },
      destination: { id: pair.destination_hub.id, name: pair.destination_hub.name },
      cells: pair.cells.map((cell) => ({
        slot: cell.slot,
        state: cell.state,
        meanBikePrice: cell.mean_bike_price === null ? null : toOptional(cell.mean_bike_price),
      })),
    })),
  };
}

function toDayFigures(wire: Schemas['DayFiguresResource']): DayFigures {
  const floor = wire.lowest.floor;
  const others = wire.highest.other_options_at_price;
  return {
    runs: wire.runs,
    ruleName: wire.rule_name,
    meanBikePrice: toDayNumber(wire.mean_bike_price),
    meanBikeLegDistance: toDayNumber(wire.mean_bike_leg_distance),
    meanTripDistance: toDayNumber(wire.mean_trip_distance),
    lowest: {
      price: toDayNumber(wire.lowest.price),
      slot: wire.lowest.slot,
      atLowestAllowed: wire.lowest.at_lowest_allowed,
      option: toDayOption(wire.lowest.option),
      floor:
        floor === null
          ? null
          : {
              options: toDayNumber(floor.options),
              bikeLegDistanceMin: toDayNumber(floor.bike_leg_distance_min),
              bikeLegDistanceMax: toDayNumber(floor.bike_leg_distance_max),
              bikeLegDistanceMedian: toDayNumber(floor.bike_leg_distance_median),
              tripDistanceMedian: toDayNumber(floor.trip_distance_median),
            },
    },
    highest: {
      price: toDayNumber(wire.highest.price),
      slot: wire.highest.slot,
      option: toDayOption(wire.highest.option),
      otherOptionsAtPrice: others === null ? null : toDayNumber(others),
    },
    carShareChange: toDayNumber(wire.car_share_change),
    modalSplitModel: toModalSplit(wire.modal_split_model),
    modalSplitFlat: toModalSplit(wire.modal_split_flat),
    profit: toDayComparison(wire.profit),
    ridership: toDayComparison(wire.ridership),
    meanPricePaid: toDayComparison(wire.mean_price_paid),
    slots: wire.slots.map((item) => ({
      slot: item.slot,
      carShareChange: toOptional(item.car_share_change),
    })),
  };
}

function toDay(wire: Schemas['DayResource']): Day {
  return {
    pricingVersionId: wire.pricing_version_id,
    letter: wire.letter,
    name: wire.name,
    origin: wire.origin,
    day: { date: wire.day.date, from: wire.day.from, to: wire.day.to, every: wire.day.every },
    flatPrice: wire.flat_price,
    lowestPriceAllowed: wire.lowest_price_allowed,
    slots: wire.slots.map(toDaySlot),
    dayFigures: wire.day_figures === null ? null : toDayFigures(wire.day_figures),
    computeTime: toComputeTime(wire.compute_time),
  };
}

function problemOf(body: unknown): Schemas['ProblemDetails'] | null {
  if (typeof body !== 'object' || body === null) return null;
  const candidate = body as Partial<Schemas['ProblemDetails']>;
  return typeof candidate.code === 'string' && typeof candidate.detail === 'string'
    ? (candidate as Schemas['ProblemDetails'])
    : null;
}

function unexpected(status: number, body: unknown, path: string): ApiProblemError {
  const problem = problemOf(body);
  if (problem !== null && typeof problem.title === 'string') return new ApiProblemError(problem);
  return new ApiProblemError({
    code: 'unexpected_response',
    title: `The API answered with status ${String(status)}`,
    detail: `${path} could not be read or written.`,
  });
}

export class HttpPricingGateway implements PricingGateway {
  private readonly fetchImpl: typeof fetch;

  private readonly apiRoot: string;

  /** `base` is the path the site is served under; the API is on the same origin, below it. */
  constructor(fetchImpl: typeof fetch, base = '/') {
    this.fetchImpl = fetchImpl;
    this.apiRoot = sitePath(base, API_ROOT);
  }

  async list(instanceVersionId: string): Promise<PricingVersion[]> {
    const path = `${this.apiRoot}/instance-versions/${encodeURIComponent(instanceVersionId)}/pricing-versions`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return (answer.body as Schemas['PricingVersionList']).items.map(toVersion);
  }

  async get(id: string): Promise<PricingVersion | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toVersion(answer.body as Schemas['PricingVersionResource']);
  }

  async getShowcase(): Promise<Showcase | null> {
    const path = `${this.apiRoot}/showcase`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toShowcase(answer.body as Schemas['ShowcaseResponse']);
  }

  async setShowcase(pricingVersionId: string, slot: string): Promise<void> {
    const path = `${this.apiRoot}/showcase`;
    const answer = await this.call('PUT', path, { pricing_version_id: pricingVersionId, slot });
    if (answer.status < 200 || answer.status > 299) {
      throw unexpected(answer.status, answer.body, path);
    }
  }

  async result(id: string, period: string | null = null): Promise<PricingResult | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/result${periodQuery(period)}`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toResult(answer.body as Schemas['PricingResultResponse']);
  }

  async day(id: string): Promise<Day | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/day`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status === 409 && problemOf(answer.body)?.code === 'no_result') return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toDay(answer.body as Schemas['DayResource']);
  }

  async hubPairSlotPrices(id: string): Promise<HubPairSlotPrices | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/hub-pair-slot-prices`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status === 409 && problemOf(answer.body)?.code === 'no_result') return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toHubPairSlotPrices(answer.body as Schemas['HubPairSlotPriceList']);
  }

  async hubPairResults(id: string, period: string | null = null): Promise<HubPairResult[] | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/hub-pair-results${periodQuery(period)}`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return (answer.body as Schemas['HubPairResultList']).items.map(toHubPair);
  }

  async hubResults(id: string, period: string | null = null): Promise<HubResult[] | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/hub-results${periodQuery(period)}`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return (answer.body as Schemas['HubResultList']).items.map(toHub);
  }

  async simulations(id: string): Promise<StoredSimulation[] | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/simulations`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return (answer.body as Schemas['PricingVersionSimulationList']).items.map(toStoredSimulation);
  }

  async compare(ids: readonly string[], period: string | null): Promise<Comparison> {
    const query = new URLSearchParams({ pricing_versions: ids.join(',') });
    if (period !== null) query.set('period', period);
    const path = `${this.apiRoot}/comparisons?${query.toString().replaceAll('%2C', ',')}`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toComparison(answer.body as Schemas['ComparisonResponse']);
  }

  async create(instanceVersionId: string, basedOn?: string): Promise<PricingVersion> {
    const path = `${this.apiRoot}/instance-versions/${encodeURIComponent(instanceVersionId)}/pricing-versions`;
    const answer = await this.call(
      'POST',
      path,
      basedOn === undefined ? {} : { based_on: basedOn },
    );
    if (answer.status !== 201) throw unexpected(answer.status, answer.body, path);
    return toVersion(answer.body as Schemas['PricingVersionResource']);
  }

  async patch(id: string, changes: PricingChanges): Promise<PricingVersion> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}`;
    const answer = await this.call('PATCH', path, changes);
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toVersion(answer.body as Schemas['PricingVersionResource']);
  }

  async discard(id: string): Promise<void> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}`;
    const answer = await this.call('DELETE', path, undefined);
    if (answer.status !== 204) throw unexpected(answer.status, answer.body, path);
  }

  async run(id: string): Promise<PricingRunQueued> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/runs`;
    return this.queued(await this.call('POST', path, undefined), path);
  }

  async slots(id: string): Promise<PricingVersionSlots | null> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/slots`;
    const answer = await this.call('GET', path, undefined);
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw unexpected(answer.status, answer.body, path);
    return toSlots(answer.body as Schemas['PricingVersionSlotList']);
  }

  async runSlot(id: string, slot: string): Promise<PricingSlotRunQueued> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/slots/${encodeURIComponent(slot)}/runs`;
    const answer = await this.call('POST', path, undefined);
    const queued = this.queued(answer, path);
    if (queued.kind === 'queued') return queued;
    return { ...queued, runId: problemOf(answer.body)?.run_id ?? null };
  }

  async runUnpricedSlots(id: string): Promise<PricingSlotRunQueued> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/unpriced-slots/runs`;
    const answer = await this.call('POST', path, undefined);
    const queued = this.queued(answer, path);
    if (queued.kind === 'queued') return queued;
    return { ...queued, runId: problemOf(answer.body)?.run_id ?? null };
  }

  async simulate(id: string): Promise<PricingSimulationQueued> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}/simulations`;
    const answer = this.queued(await this.call('POST', path, undefined), path);
    return answer.kind === 'queued' ? answer : { kind: 'refused', detail: answer.detail };
  }

  async remove(id: string): Promise<PricingDeleted> {
    const path = `${this.apiRoot}/pricing-versions/${encodeURIComponent(id)}`;
    const answer = await this.call('DELETE', path, undefined);
    if (answer.status === 204) return { kind: 'deleted' };
    const code = answer.status === 409 ? problemOf(answer.body)?.code : undefined;
    if (code === 'run_active' || code === 'is_showcase') return { kind: code };
    throw unexpected(answer.status, answer.body, path);
  }

  private queued(answer: { status: number; body: unknown }, path: string): PricingRunQueued {
    if (answer.status === 202) {
      return { kind: 'queued', runId: (answer.body as Schemas['RunResource']).id };
    }
    const problem = problemOf(answer.body);
    if ((answer.status === 409 || answer.status === 503) && problem !== null) {
      return { kind: 'refused', code: problem.code, detail: problem.detail };
    }
    throw unexpected(answer.status, answer.body, path);
  }

  /** Every status comes back; only an unreachable API throws. */
  private async call(
    method: string,
    path: string,
    body: unknown,
  ): Promise<{ status: number; body: unknown }> {
    let response: Response;
    try {
      response = await this.fetchImpl(path, {
        method,
        headers:
          body === undefined
            ? { Accept: 'application/json' }
            : { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (cause) {
      throw new ApiProblemError({
        code: 'api_unreachable',
        title: 'The API could not be reached',
        detail: cause instanceof Error ? cause.message : String(cause),
      });
    }
    let parsed: unknown;
    try {
      parsed = (await response.json()) as unknown;
    } catch {
      parsed = undefined;
    }
    return { status: response.status, body: parsed };
  }
}
