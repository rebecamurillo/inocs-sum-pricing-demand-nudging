/** A run as the Lab reads it: a build of an instance version (or, later, a pricing run). */
import type { StepName } from './city-instance';

export type RunKind = 'build' | 'pricing' | 'simulation';
export type RunState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type RunStepState = 'pending' | 'running' | 'done' | 'kept' | 'failed' | 'cancelled';

export interface RunStep {
  readonly step: StepName;
  /** 1 to 4 for a build. */
  readonly number: number;
  readonly state: RunStepState;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  /** What the step counted, as the API names it (`stops`, `hubs`, `hub_pairs_with_routes`, ...). */
  readonly counts: Readonly<Record<string, unknown>>;
  /** Pairs routed out of the pairs to route, while the routes step runs. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  /** Seconds the step last took on this run's instance (the pricing model step); null otherwise. */
  readonly lastDurationS: number | null;
  /** The failed step's own code (`run_cancelled` for the step a cancel stopped); null otherwise. */
  readonly failureCode?: string | null;
  /** The `HHMM` of the step's slot (a pricing or simulation run); null or absent for a build step. */
  readonly slot?: string | null;
}

/** The four steps of one slot of a day run, in the order they run. */
export const DAY_SLOT_STEPS: readonly StepName[] = [
  'routes',
  'travellers_and_bikes',
  'pricing_model',
  'traveller_simulation',
];

export type RunSlotState = 'waiting' | 'running' | 'done' | 'failed' | 'not_run';

/** Why a slot failed, read by the API from its failed step: the slot code and the step's reason. */
export interface SlotFailure {
  readonly step: string;
  /** `trip_planner_failures`, `solver_no_solution`, `stopped`, `date_not_served`, `graph_changed`, `baseline_missing`, `previous_slot_missing`. */
  readonly code: string;
  readonly reason: string;
  /** The number of hub pairs the reason names (`trip_planner_failures`, `baseline_missing`); null otherwise. */
  readonly hubPairs: number | null;
}

/** One slot of a pricing or simulation run, read from the steps the run planned for it. */
export interface RunSlot {
  /** The slot's `HHMM`. */
  readonly slot: string;
  readonly state: RunSlotState;
  /** The step the slot is in while it is running; null in every other state. */
  readonly currentStep: StepName | null;
  readonly failure: SlotFailure | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
}

export interface RunFailure {
  readonly step: string | null;
  readonly code: string;
  readonly reason: string;
}

export interface Run {
  readonly id: string;
  readonly kind: RunKind;
  readonly subject: { readonly type: 'instance_version' | 'pricing_version'; readonly id: string };
  readonly state: RunState;
  /** 1 for the first try; 2 for a run queued again after a stop of the runner. */
  readonly attempt: number;
  readonly queuedAt: Date;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  /** The API's clock when it answered. */
  readonly serverTime: Date;
  /** 1-based among the queued runs; null for a run that is not queued. */
  readonly queuePosition: number | null;
  readonly runner: { readonly alive: boolean; readonly lastHeartbeatAt: Date | null };
  readonly steps: readonly RunStep[];
  readonly failure: RunFailure | null;
  /**
   * `day` or `slot` for a pricing or simulation run, `slots` for a pricing run of the slots not
   * priced of an ended day; null or absent for a build.
   */
  readonly scope?: 'day' | 'slot' | 'slots' | null;
  /** The `HHMM` of the slot of a run whose scope is `slot`; null or absent otherwise. */
  readonly slot?: string | null;
  /** One entry per slot of the run, in slot order; absent or empty for a build. */
  readonly slots?: readonly RunSlot[];
}

export const ACTIVE_STATES: readonly RunState[] = ['queued', 'running'];

export function isActive(run: Run): boolean {
  return ACTIVE_STATES.includes(run.state);
}
