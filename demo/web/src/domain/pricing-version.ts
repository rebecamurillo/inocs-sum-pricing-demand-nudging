/** A pricing version as the Lab reads it: the eight goals of one built instance version. */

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
export type PricingGoals = Readonly<Record<PricingGoalName, number>>;
/**
 * What one `PATCH` sends: goals and the name, or the day, or the levels. The day writes of S-1
 * send `day` or `levels` alone; the goals' autosave never sends either.
 */
export type PricingChanges = Partial<Record<PricingGoalName, number>> & {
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
}

export function pricingVersionId(instanceVersionId: string, letter: string): string {
  return `${instanceVersionId}.${letter}`;
}

/** A draft still named `Version {letter}` has not been named by the visitor. */
export function isDefaultName(version: Pick<PricingVersion, 'name' | 'letter'>): boolean {
  return version.name === `Version ${version.letter}`;
}
