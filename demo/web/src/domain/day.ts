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
  readonly slots: readonly DaySlotFigures[];
}

/** A JSON value passed through as the API answered it. */
export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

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
  /** The compute time of every run, as the API answers it (read by Results for full day's table). */
  readonly computeTime: JsonValue;
}

/** A slot priced by the model: it can be selected and opened. */
export function isPricedSlot(slot: Pick<DaySlot, 'state'>): boolean {
  return slot.state === 'summarised' || slot.state === 'not_summarised';
}
