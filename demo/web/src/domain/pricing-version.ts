/** A pricing version as the Lab reads it: the eight goals of one built instance version. */
import type { RunSlotState, SlotFailure } from './run';
import type { StepName } from './city-instance';

export const PRICING_GOAL_NAMES = [
  'cost_bike_chf',
  'lowest_price_chf',
  'ridership_weight',
  'station_balance_weight',
  'pt_fare_chf',
  'car_parking_fee_chf',
  'max_displayed_options',
  'flat_price_per_ride_chf',
] as const;

export type PricingGoalName = (typeof PRICING_GOAL_NAMES)[number];
/** The optional goal: the integrated bike + public transport fare; null, the PT fare applies. */
export const INTERMODAL_FARE = 'pt_fare_intermodal_chf';
export type PricingGoals = Readonly<Record<PricingGoalName, number>> & {
  /** Absent or null: bike + public transport trips pay the public transport fare. */
  readonly pt_fare_intermodal_chf?: number | null;
};
/**
 * What one `PATCH` sends: goals and the name, or the day, or the levels. The day writes of S-1
 * send `day` or `levels` alone; the goals' autosave never sends either.
 */
export type PricingChanges = Partial<Record<PricingGoalName, number>> & {
  /** `null` clears the integrated fare. */
  pt_fare_intermodal_chf?: number | null;
  name?: string;
  day?: PricingDay;
  /** The level of every slot of the day's grid, by its `HHMM`: complete, as the API reads it. */
  levels?: Readonly<Record<string, number>>;
};

export type PricingVersionState =
  'draft' | 'queued' | 'running' | 'failed' | 'cancelled' | 'result';

export interface PricingRule {
  readonly rule: string;
  readonly field: string;
  readonly passed: boolean;
  /** Names the value, as a failure reads on the form. */
  readonly message: string;
}

/**
 * A slot's travellers at its level (rule `baseline-per-pair v1`): a hub pair's travellers from the
 * lowest and from the highest baseline, and their sum over the hub pairs (null until the instance
 * version's baselines are stored).
 */
export interface SlotTravellers {
  readonly perPairLow: number;
  readonly perPairHigh: number;
  readonly total: number | null;
}

/** One slot of a version's day: its time `HHMM`, its demand level in percent, whether it is the last. */
export interface PricingSlot {
  readonly slot: string;
  readonly level: number;
  readonly isLast: boolean;
  readonly travellers: SlotTravellers;
}

/** The day a version prices: its date (null until set), first and last slot `HHMM`, minutes between slots. */
export interface PricingDay {
  readonly date: string | null;
  readonly from: string;
  readonly to: string;
  readonly every: number;
}

/** `one_period`: priced as the one period before days, migrated to a one-slot day; `day`: set up as a day. */
export type PricingOrigin = 'one_period' | 'day';

export interface PricingVersion {
  /** `{instance version}.{letter}`. */
  readonly id: string;
  readonly instanceVersionId: string;
  readonly letter: string;
  readonly name: string;
  readonly status: 'draft' | 'sealed';
  readonly state: PricingVersionState;
  /** The version this one was duplicated from; null when it is based on none. */
  readonly basedOnId: string | null;
  /** The version's latest pricing run; null for a draft. */
  readonly runId: string | null;
  /**
   * The version's day run: its latest pricing run of scope `day` that a worker claimed or that
   * is still queued; null for a draft and when its only day run was cancelled never claimed. A
   * slot run again never replaces it.
   */
  readonly dayRunId: string | null;
  /** The sealed version whose fare, parking fee, options and flat price this draft kept. */
  readonly keptFrom: { readonly id: string; readonly letter: string } | null;
  readonly goals: PricingGoals;
  readonly day: PricingDay;
  readonly origin: PricingOrigin;
  /** The slots of the day, in time order. */
  readonly slots: readonly PricingSlot[];
  readonly rules: readonly PricingRule[];
  /** Seconds the pricing model last took on this data set and radius; null when it has not run. */
  readonly lastDurationS: number | null;
  /** How many slots of the running day run have ended; null unless the version is `running`. */
  readonly slotsEnded: number | null;
  /** How many slots are priced. */
  readonly slotsPriced: number;
  /** How many slots the version's day has. */
  readonly slotsTotal: number;
}

/** A priced slot's mean bike price, CHF per bike leg, derived from the model's flows; `value` null without a bike ride. */
export interface SlotMeanBikePrice {
  readonly value: number | null;
  readonly unit: string;
  readonly source: 'derived';
}

/** One slot of a version (`GET …/slots`): its state merged across the version's pricing runs. */
export interface PricingVersionSlot {
  /** The slot's time, `HHMM`. */
  readonly slot: string;
  readonly level: number;
  readonly isLast: boolean;
  readonly state: RunSlotState;
  /** True when the slot has a solve with a solution and both simulations under one same rule. */
  readonly priced: boolean;
  /** The step the slot is in while it is running; null in every other state. */
  readonly currentStep: StepName | null;
  /** The run the state comes from; null for a slot no run touched. */
  readonly runId: string | null;
  readonly failure: SlotFailure | null;
  /** Null when the slot is not priced or its solve has no summary at the current derivation version. */
  readonly meanBikePrice: SlotMeanBikePrice | null;
}

/** The slots of a version, in slot order, with the version's state and counts. */
export interface PricingVersionSlots {
  readonly slots: readonly PricingVersionSlot[];
  readonly state: PricingVersionState;
  readonly queuePosition: number | null;
  readonly slotsEnded: number | null;
  readonly slotsPriced: number;
  readonly slotsTotal: number;
}

export function pricingVersionId(instanceVersionId: string, letter: string): string {
  return `${instanceVersionId}.${letter}`;
}

/** A draft still named `Version {letter}` has not been named by the visitor. */
export function isDefaultName(version: Pick<PricingVersion, 'name' | 'letter'>): boolean {
  return version.name === `Version ${version.letter}`;
}
