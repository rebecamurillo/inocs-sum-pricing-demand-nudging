/**
 * The day of a pricing version as Results for full day (S-3) reads it, from `GET …/day`: each
 * slot with its state and its stored summary, and the day figures the demonstrator computed from
 * the summarised slots.
 */
import type { PricingDay, PricingOrigin } from './pricing-version';
import type { SlotFailure } from './run';

export type DayNumberSource =
  'model' | 'package_summary' | 'input' | 'trip_planner' | 'derived' | 'simulation';

/** A number that may be absent: a mean over no ride or a price with no option is null, never 0. */
export interface OptionalNumber {
  readonly value: number | null;
  readonly unit: string;
  readonly source: DayNumberSource;
  readonly group: 'headline' | 'advanced';
}

/** A day figure, computed by the demonstrator from `runs` independent runs (the slots in it). */
export interface DayNumber extends OptionalNumber {
  readonly runs: number;
}

export interface DayOptionLeg {
  /** The trip planner's mode: `TRAM`, `BUS`, `RAIL`, `BICYCLE`, `WALK`, … */
  readonly mode: string;
  readonly line: string | null;
  /** Metres. */
  readonly distance: OptionalNumber;
}

/** An offered PT + bike option: a slot's (or the day's) lowest- or highest-priced one. */
export interface DayOption {
  readonly arcId: string;
  readonly originHub: string;
  readonly destinationHub: string;
  readonly originName: string;
  readonly destinationName: string;
  readonly bikePrice: OptionalNumber;
  readonly legs: readonly DayOptionLeg[];
  /** Metres. */
  readonly bikeLegDistance: OptionalNumber;
  /** Metres. */
  readonly tripDistance: OptionalNumber;
  /** Seconds. */
  readonly duration: OptionalNumber;
  readonly bikeLegs: OptionalNumber;
  readonly optionsAtPrice: OptionalNumber;
}

/** A slot's stored numbers for the current derivation and simulation rule. */
export interface DaySlotSummary {
  /** By name: `mean_bike_price`, `bike_price_min`, `{scheme}_travellers_{mode}`, … */
  readonly numbers: Readonly<Record<string, OptionalNumber>>;
  readonly lowestOption: DayOption | null;
  readonly highestOption: DayOption | null;
  /** The solver's status name (`OPTIMAL`, `TIME_LIMIT`, …), read in words by `solverStatusText`. */
  readonly solverStatusName?: string;
}

/**
 * `waiting_again` while a re-run of the slot is queued, `running_again` while it runs; else
 * `summarised`, `not_summarised` (priced, no current summary) or `not_priced`.
 */
export type DaySlotState =
  'summarised' | 'not_summarised' | 'not_priced' | 'waiting_again' | 'running_again';

export interface DaySlot {
  /** `HHMM`. */
  readonly slot: string;
  /** The slot's demand level, in percent of the baseline. */
  readonly level: number;
  readonly isLast: boolean;
  readonly state: DaySlotState;
  readonly failure: SlotFailure | null;
  readonly summary: DaySlotSummary | null;
}

export interface DayFloorGroup {
  readonly options: DayNumber;
  /** Metres. */
  readonly bikeLegDistanceMin: DayNumber;
  readonly bikeLegDistanceMax: DayNumber;
  readonly bikeLegDistanceMedian: DayNumber;
  readonly tripDistanceMedian: DayNumber;
}

export interface DayLowest {
  readonly price: DayNumber;
  /** The earliest slot at that price, `HHMM`. */
  readonly slot: string | null;
  readonly atLowestAllowed: boolean | null;
  readonly option: DayOption | null;
  readonly floor: DayFloorGroup | null;
}

export interface DayHighest {
  readonly price: DayNumber;
  readonly slot: string | null;
  readonly option: DayOption | null;
  readonly otherOptionsAtPrice: DayNumber | null;
}

/** The model's figure, the flat figure and the model's minus the flat. */
export interface DayComparison {
  readonly model: DayNumber;
  readonly flat: DayNumber;
  readonly change: DayNumber;
}

export interface DayModalSplit {
  /** A share, 0 to 1. */
  readonly carShare: DayNumber;
  /** Travellers per mode summed over the slots: `pt_bike`, `pt_only`, `car`. */
  readonly travellers?: Readonly<Record<string, DayNumber>>;
}

/** A summarised slot's figures for the charts. */
export interface DaySlotFigures {
  readonly slot: string;
  readonly carShareChange: OptionalNumber;
}

/** The day's figures over the summarised slots, each mean weighted by the model's bike rides. */
export interface DayFigures {
  /** The summarised slots. */
  readonly runs: number;
  readonly ruleName: string;
  readonly meanBikePrice: DayNumber;
  /** Metres. */
  readonly meanBikeLegDistance: DayNumber;
  readonly meanTripDistance: DayNumber;
  readonly lowest: DayLowest;
  readonly highest: DayHighest;
  /** The model's car share minus the flat one, in points. */
  readonly carShareChange: DayNumber;
  readonly modalSplitModel: DayModalSplit;
  readonly modalSplitFlat: DayModalSplit;
  readonly profit: DayComparison;
  /** Travellers who ride, with the flat price and with the model's prices. */
  readonly ridership?: DayComparison;
  /** Σ revenue / Σ simulated bike rides, CHF per ride. */
  readonly meanPricePaid?: DayComparison;
  readonly slots: readonly DaySlotFigures[];
}

/**
 * A step's time in one run: `done` its seconds; `reused` (kept from an earlier run) 0 s; `failed`
 * the seconds it spent (0 for a step never started); `none` (not run) 0 s.
 */
export interface DayComputeCell {
  readonly state: 'done' | 'reused' | 'failed' | 'none';
  readonly seconds: number;
}

/** One (slot, run) in which a step of the slot started. */
export interface DayComputeRow {
  /** `HHMM`. */
  readonly slot: string;
  readonly runId: string;
  readonly routes: DayComputeCell;
  readonly travellersAndBikes: DayComputeCell;
  /** Routes + travellers and bikes, seconds. */
  readonly instanceBuilding: number;
  readonly pricingModel: DayComputeCell;
  readonly simulation: DayComputeCell;
  /** Seconds, a failed attempt included. */
  readonly total: number;
}

/** The sums over every row, seconds; `runs` the number of rows. */
export interface DayComputeTotals {
  readonly runs: number;
  readonly routes: number;
  readonly travellersAndBikes: number;
  readonly instanceBuilding: number;
  readonly pricingModel: number;
  readonly simulation: number;
  readonly total: number;
}

/** The city instance's build, shared by every version and never in a total. */
export interface DayInstanceBuild {
  /** `YYYY-MM-DD`. */
  readonly finishedOn: string;
  readonly seconds: number;
}

export interface DayComputeTime {
  readonly rows: readonly DayComputeRow[];
  readonly totals: DayComputeTotals;
  /** Null when the instance version has no succeeded build run. */
  readonly instanceBuild: DayInstanceBuild | null;
}

export interface Day {
  readonly pricingVersionId: string;
  readonly letter: string;
  readonly name: string;
  readonly origin: PricingOrigin;
  readonly day: PricingDay;
  /** CHF per ride. */
  readonly flatPrice: number;
  /** The goal of the lowest price, CHF. */
  readonly lowestPriceAllowed: number;
  /** In slot order. */
  readonly slots: readonly DaySlot[];
  /** Null when no slot is summarised. */
  readonly dayFigures: DayFigures | null;
  /** The compute time of every run (Results for full day's table); null when not read. */
  readonly computeTime: DayComputeTime | null;
}

/** A slot priced by the model: it can be selected and opened. */
export function isPricedSlot(slot: Pick<DaySlot, 'state'>): boolean {
  return slot.state === 'summarised' || slot.state === 'not_summarised';
}
