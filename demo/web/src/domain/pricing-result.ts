/** The stored result of a pricing version, as the Lab's L-3 reads it: only what that screen shows. */

export type ResultSource =
  'model' | 'package_summary' | 'input' | 'trip_planner' | 'derived' | 'simulation';

export interface ResultNumber {
  readonly value: number;
  readonly unit: string;
  readonly source: ResultSource;
  readonly group: 'headline' | 'advanced';
}

/** A metric of the package's own summary, under its own name; no number when it has nothing to compute. */
export interface PackageMetric {
  readonly name: string;
  readonly number: ResultNumber | null;
}

export type ModeKey = 'car' | 'ptOnly' | 'ptBike';
export type ModeCounts = Readonly<Record<ModeKey, number>>;

export interface SimulationOutcome {
  readonly ruleId: string;
  readonly ruleVersion: number;
  readonly ruleCurrent: boolean;
  readonly ruleParameters: Readonly<Record<string, number>>;
  readonly travellers: ModeCounts;
  readonly bikeRides: ResultNumber;
  readonly revenue: ResultNumber;
  readonly cost: ResultNumber;
  readonly displaced: number;
  readonly unserved: number;
  /** ISO instant the simulation was stored. */
  readonly createdAt: string;
}

/** One stored simulation of a version (`GET …/simulations`), the current rule's or an earlier one's. */
export interface StoredSimulation {
  /** The slot's time, `HHMM`. */
  readonly slot: string;
  readonly priceScheme: 'model_prices' | 'flat';
  readonly ruleId: string;
  readonly ruleVersion: number;
  readonly ruleParameters: Readonly<Record<string, number>>;
  readonly ruleCurrent: boolean;
  readonly createdAt: string;
}

/** What the "About this result" block of the Advanced view names. */
export interface ResultProvenance {
  readonly packageVersion: string | null;
  readonly packageCommit: string | null;
  /** The hash of the package's source files and the repository commit the solve ran with; null when absent. */
  readonly packageFingerprint: string | null;
  /** Whether the package's folder held uncommitted changes then; null when not recorded. */
  readonly packageDirty: boolean | null;
  readonly gurobiVersion: string;
  readonly licenceKind: string;
  readonly demonstratorVersion: string;
  readonly timetableOperator: string | null;
  readonly timetableValidFrom: string | null;
  readonly timetableValidTo: string | null;
  readonly routingDate: string | null;
  readonly routingTime: string | null;
  readonly routingDateProvisional: boolean | null;
  readonly bikeStationsSourceUrl: string | null;
  readonly bikeStationsFetchedAt: string | null;
  /** The rule and the date of the latest simulation of each scheme. */
  readonly simulations: readonly {
    readonly priceScheme: 'model_prices' | 'flat';
    readonly ruleId: string;
    readonly ruleVersion: number;
    readonly createdAt: string;
  }[];
}

export const GOAL_NAMES = [
  'ridership',
  'revenue',
  'cost',
  'profit',
  'mean_bike_price',
  'stations_empty',
  'stations_full',
] as const;
export type GoalName = (typeof GOAL_NAMES)[number];

/** One goal: the model's own value, the two simulated values and the change between them. */
export interface GoalComparison {
  readonly model: ResultNumber | null;
  readonly modelPrices: ResultNumber | null;
  readonly flat: ResultNumber | null;
  readonly change: ResultNumber | null;
}

export const HEADLINE_NAMES = [
  'bike_price_min',
  'bike_price_max',
  'mean_bike_price',
  'profit',
  'revenue',
  'cost',
  'ridership',
  'rides_under_cost',
  'rides_under_cost_share',
  'stations_empty_end',
  'stations_full_end',
  'stations_empty_start',
  'stations_full_start',
] as const;
export type HeadlineName = (typeof HEADLINE_NAMES)[number];

export interface PricingResult {
  readonly pricingVersionId: string;
  /** The slot shown, `HHMM`, and the version's date (null when it has none). */
  readonly slot: string;
  readonly date: string | null;
  /** True when the link named no slot and the API answered the first priced slot. */
  readonly slotDefaulted: boolean;
  /** The `HHMM` the link named when that slot is not priced and the first priced slot is shown; else null. */
  readonly slotNotPriced: string | null;
  readonly simulations: {
    /** The traveller simulation with the pricing model's prices. */
    readonly modelPrices: SimulationOutcome;
    /** The same travellers with the flat bike price. */
    readonly flat: SimulationOutcome;
  };
  /** The pricing model's own split of the travellers; null when one mode is missing. */
  readonly modelSplit: ModeCounts | null;
  readonly goals: Readonly<Record<GoalName, GoalComparison>>;
  readonly headline: Readonly<Partial<Record<HeadlineName, ResultNumber>>>;
  /**
   * The hub pairs the open slot's routes step routed (counted from its routes artefact); null when
   * the slot has none. The hub-pair link and the Advanced view read it, never the instance's count.
   * Optional so that a result built without it (a test's literal) reads as none.
   */
  readonly hubPairsWithRoutes?: number | null;
  /** The solver's name for its status and its numbers (the Advanced view). */
  readonly advanced: {
    readonly solverStatusName: string;
    readonly numbers: Readonly<Record<string, ResultNumber>>;
    /** The researchers' metrics in the notebook's order; empty when no summary is stored. */
    readonly packageMetrics: readonly PackageMetric[];
  };
  /** The choice-model coefficients; null as a whole when the package source was not read. */
  readonly coefficients: Readonly<Record<string, ResultNumber | null>> | null;
  readonly provenance: ResultProvenance;
}

export interface ModeInfo {
  readonly key: ModeKey;
  readonly label: string;
  readonly colour: string;
  readonly icon: string;
}

/** The three modes in the order every bar and legend shows them (UX-SPEC § Mode colours). */
export const MODES: readonly ModeInfo[] = [
  { key: 'car', label: 'Car', colour: '#eb6834', icon: '🚗' },
  { key: 'ptOnly', label: 'Public transport', colour: '#2a78d6', icon: '🚋' },
  { key: 'ptBike', label: 'Public transport + shared bike', colour: '#1baf7a', icon: '🚋+🚲' },
];

export function sumModes(counts: ModeCounts): number {
  return counts.car + counts.ptOnly + counts.ptBike;
}

/** The period's travellers: every mode plus those left with no option (the simulation's own check). */
export function periodTravellers(simulation: SimulationOutcome): number {
  return sumModes(simulation.travellers) + simulation.unserved;
}

/** One leg of an offered option; the line and the places are null for a leg stored without them. */
export interface RouteLegResult {
  readonly mode: string;
  readonly line: string | null;
  readonly fromPlace: string | null;
  readonly toPlace: string | null;
  readonly durationS: number;
}

export interface OptionResult {
  readonly arcId: string;
  readonly mode: 'pt_bike' | 'pt_only' | 'car';
  readonly legs: readonly RouteLegResult[];
  readonly duration: ResultNumber;
  readonly bikeLegs: ResultNumber | null;
  /** Null when the model does not offer the option. */
  readonly bikePrice: ResultNumber | null;
  readonly riders: ResultNumber | null;
}

/** The model's answer for one hub pair: travellers per mode, bike prices, the options. */
export interface HubPairResult {
  readonly originHub: string;
  readonly destinationHub: string;
  readonly meanBikePrice: ResultNumber | null;
  readonly minBikePrice: ResultNumber | null;
  readonly maxBikePrice: ResultNumber | null;
  readonly travellers: ModeCounts;
  readonly options: readonly OptionResult[];
}

/** The model's answer for one hub: its place and the bike rides that start and end there. */
export interface HubResult {
  readonly hubId: string;
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
  readonly ridesStarting: ResultNumber;
  readonly ridesEnding: ResultNumber;
  readonly meanBikePrice: ResultNumber | null;
}
