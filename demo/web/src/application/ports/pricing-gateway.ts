import type {
  HubPairResult,
  HubResult,
  PricingResult,
  StoredSimulation,
} from '../../domain/pricing-result';
import type { Showcase } from '../../domain/showcase';
import type { Comparison } from '../../domain/comparison';
import type { Day } from '../../domain/day';
import type { HubPairSlotPrices } from '../../domain/hub-pair-slot-table';
import type {
  PricingChanges,
  PricingVersion,
  PricingVersionSlots,
} from '../../domain/pricing-version';

/**
 * `refused`: the API did not queue the run (a rule is broken, the day has no date, a component is
 * missing, a run is active); `code` is the problem's code, `detail` its sentence as written.
 */
export type PricingRunQueued =
  | { readonly kind: 'queued'; readonly runId: string }
  | { readonly kind: 'refused'; readonly code: string; readonly detail: string };

/**
 * What a slot run's `POST` answered: queued, or refused (409 `graph_changed`, `slot_priced`,
 * `run_active`, `date_not_served`, …, 503 `component_unavailable`) with the problem's code and
 * detail as written, and on `run_active` the id of the run that holds the version.
 */
export type PricingSlotRunQueued =
  | { readonly kind: 'queued'; readonly runId: string }
  | {
      readonly kind: 'refused';
      readonly code: string;
      readonly detail: string;
      readonly runId: string | null;
    };

/** What a simulation run's `POST` answered: queued, or refused with the API's reason. */
export type PricingSimulationQueued =
  | { readonly kind: 'queued'; readonly runId: string }
  | { readonly kind: 'refused'; readonly detail: string };

/** What deleting a sealed version answered: it is gone, or why it stays (`409 run_active`, `409 is_showcase`). */
export type PricingDeleted =
  { readonly kind: 'deleted' } | { readonly kind: 'run_active' } | { readonly kind: 'is_showcase' };

export interface PricingGateway {
  /** The pricing versions of an instance version, in letter order. */
  list(instanceVersionId: string): Promise<PricingVersion[]>;
  /** One pricing version; null when the API has none by this id. */
  get(id: string): Promise<PricingVersion | null>;
  /** Starts a draft on a built instance version; with `basedOn`, a copy of that version's goals. */
  create(instanceVersionId: string, basedOn?: string): Promise<PricingVersion>;
  /** Stores the goals (and the name) as sent; the answer carries every rule result. */
  patch(id: string, changes: PricingChanges): Promise<PricingVersion>;
  /** Removes a draft. */
  discard(id: string): Promise<void>;
  /**
   * The stored result of a version's slot (`period`: its `HHMM` or a legacy key; null leaves the
   * choice to the API); null when no slot has one (the API's 404 `no_result`).
   */
  result(id: string, period?: string | null): Promise<PricingResult | null>;
  /**
   * The day of a version whose day run has started (`GET …/day`), for Results for full day; null
   * when the API has no version by this id (404) or the version has no day to show yet (409
   * `no_result`).
   */
  day(id: string): Promise<Day | null>;
  /**
   * The mean bike price of every candidate hub pair at every slot (`GET …/hub-pair-slot-prices`),
   * for the hub pair × slot table of Results for full day; null when the API has no version by
   * this id (404) or the version has no day to show yet (409 `no_result`).
   */
  hubPairSlotPrices(id: string): Promise<HubPairSlotPrices | null>;
  /** The result marked for the home page; null when none is marked (the API's 404, either code). */
  getShowcase(): Promise<Showcase | null>;
  /** Makes the version's result for the slot (`HHMM`) the home page's showcase; rejects on no answer or any error status. */
  setShowcase(pricingVersionId: string, slot: string): Promise<void>;
  /** The model's price and flow per hub pair of the slot `period` names; null when no slot has a result. */
  hubPairResults(id: string, period?: string | null): Promise<HubPairResult[] | null>;
  /** The model's bike rides and mean price per hub of the slot `period` names; null when no slot has a result. */
  hubResults(id: string, period?: string | null): Promise<HubResult[] | null>;
  /** Every stored simulation of the version, the current rule's and earlier ones; null without a version. */
  simulations(id: string): Promise<StoredSimulation[] | null>;
  /** The comparison of two to four finished versions of one instance version, at one slot (the API's default when null). */
  compare(ids: readonly string[], period: string | null): Promise<Comparison>;
  /** The slots of a version with their merged state; null when the API has no version by this id. */
  slots(id: string): Promise<PricingVersionSlots | null>;
  /** Queues a pricing run of one slot (`HHMM`) of a version whose day has ended. */
  runSlot(id: string, slot: string): Promise<PricingSlotRunQueued>;
  /**
   * Queues one run of every slot not priced of a version whose day has ended (scope `slots`):
   * the worker prices them one after the other. Refused as a slot run is, with
   * `all_slots_priced` in place of `slot_priced`.
   */
  runUnpricedSlots(id: string): Promise<PricingSlotRunQueued>;
  /** Seals the draft and queues its pricing run. */
  run(id: string): Promise<PricingRunQueued>;
  /** Queues a simulation run (no solve) of the version's stored result with the current rule. */
  simulate(id: string): Promise<PricingSimulationQueued>;
  /** Deletes a version with its goals and result; `refused` kinds leave it in place. */
  remove(id: string): Promise<PricingDeleted>;
}
