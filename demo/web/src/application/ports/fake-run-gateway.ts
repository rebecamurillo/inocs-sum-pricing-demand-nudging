import type { StepName } from '../../domain/city-instance';
import {
  DAY_SLOT_STEPS,
  isActive,
  type Run,
  type RunSlot,
  type RunSlotState,
  type RunStep,
  type SlotFailure,
} from '../../domain/run';
import type { RunGateway } from './run-gateway';

const AT = new Date('2026-11-27T10:00:00Z');

export function sampleStep(
  overrides: Partial<RunStep> & Pick<RunStep, 'step' | 'number'>,
): RunStep {
  return {
    state: 'pending',
    startedAt: null,
    finishedAt: null,
    counts: {},
    progress: null,
    lastDurationS: null,
    ...overrides,
  };
}

/**
 * The two steps of a build, `area` and `hubs`: `done` up to the one at `running` (1 to 2),
 * `pending` after it; a number past 2 gives every step `done`.
 */
export function sampleBuildSteps(running: number): RunStep[] {
  const names = ['area', 'hubs'] as const;
  const counts = [{ stops: 30, bike_stations: 12 }, { hubs: 6 }];
  return names.map((step, at) => {
    const number = at + 1;
    if (number < running) {
      return sampleStep({ step, number, state: 'done', counts: counts[at] ?? {}, startedAt: AT });
    }
    if (number === running) {
      return sampleStep({
        step,
        number,
        state: 'running',
        startedAt: new Date(AT.getTime() + 60_000),
      });
    }
    return sampleStep({ step, number });
  });
}

/** A build of `geneva-3km.v2` running its hubs step, 4 min 12 s after it started. */
export const sampleRunningBuild: Run = {
  id: 'run-2',
  kind: 'build',
  subject: { type: 'instance_version', id: 'geneva-3km.v2' },
  state: 'running',
  attempt: 1,
  queuedAt: AT,
  startedAt: AT,
  finishedAt: null,
  serverTime: new Date(AT.getTime() + 252_000),
  queuePosition: null,
  runner: { alive: true, lastHeartbeatAt: new Date(AT.getTime() + 250_000) },
  steps: sampleBuildSteps(2),
  failure: null,
};

/**
 * A simulation run of the day version `geneva-3km.v1.A` (`sampleDayPricing`): one
 * `traveller_simulation` step per slot it simulates again, queued (2nd in the queue) or running
 * its first slot's step, 1 min 30 s after it started.
 */
export function sampleDaySimulationRun(state: 'queued' | 'running', slots = 3): Run {
  const running = state === 'running';
  return {
    id: 'run-sim-day-A',
    kind: 'simulation',
    subject: { type: 'pricing_version', id: 'geneva-3km.v1.A' },
    state,
    attempt: 1,
    queuedAt: AT,
    startedAt: running ? AT : null,
    finishedAt: null,
    serverTime: new Date(AT.getTime() + 90_000),
    queuePosition: running ? null : 2,
    runner: { alive: true, lastHeartbeatAt: new Date(AT.getTime() + 88_000) },
    steps: Array.from({ length: slots }, (_, at) =>
      sampleStep({
        step: 'traveller_simulation',
        number: at + 1,
        state: running && at === 0 ? 'running' : 'pending',
        startedAt: running && at === 0 ? AT : null,
      }),
    ),
    failure: null,
  };
}

/** The step codes of a failed step behind a slot code: the step keeps its own. */
const STEP_CODE_OF: Readonly<Record<string, string>> = {
  trip_planner_failures: 'trip_planner_unreachable',
  solver_no_solution: 'solver_no_solution',
  baseline_missing: 'baseline_missing',
  graph_changed: 'graph_changed',
  stopped: 'stage_error',
};

export interface SampleSlot {
  readonly slot: string;
  readonly state: RunSlotState;
  /** The running slot's step; the routes step by default. */
  readonly step?: StepName;
  /** A failed slot's failure; the pricing model found no solution by default. */
  readonly failure?: SlotFailure;
  /** The failed step's own code; by default the step code behind the slot code. */
  readonly stepCode?: string;
  /** A step `kept` (reused from an earlier run) among the slot's ended steps. */
  readonly kept?: StepName;
}

const MINUTE = 60_000;

/** The four steps of one slot from its state: one minute each from `start`, numbered from `first`. */
function slotSteps(sample: SampleSlot, first: number, start: number): RunStep[] {
  const failure = sample.failure ?? {
    step: 'pricing_model',
    code: 'solver_no_solution',
    reason: 'the solver found no solution (status INFEASIBLE)',
    hubPairs: null,
  };
  const failedAt = DAY_SLOT_STEPS.indexOf(failure.step as StepName);
  const runningAt = DAY_SLOT_STEPS.indexOf(sample.step ?? 'routes');
  return DAY_SLOT_STEPS.map((step, at) => {
    const startedAt = new Date(start + at * MINUTE);
    const ended = { startedAt, finishedAt: new Date(start + (at + 1) * MINUTE) };
    const base = { step, number: first + at, slot: sample.slot };
    const done =
      sample.kept === step
        ? sampleStep({ ...base, state: 'kept' })
        : sampleStep({ ...base, state: 'done', ...ended });
    switch (sample.state) {
      case 'done':
        return done;
      case 'running':
        if (at < runningAt) return done;
        return at === runningAt
          ? sampleStep({ ...base, state: 'running', startedAt })
          : sampleStep(base);
      case 'failed':
        if (at < failedAt) return done;
        return at === failedAt
          ? sampleStep({
              ...base,
              state: 'failed',
              ...ended,
              failureCode: sample.stepCode ?? STEP_CODE_OF[failure.code] ?? null,
            })
          : sampleStep({ ...base, state: 'cancelled' });
      case 'not_run':
        return sampleStep({ ...base, state: 'cancelled' });
      default:
        return sampleStep(base);
    }
  });
}

function runSlot(sample: SampleSlot, steps: readonly RunStep[]): RunSlot {
  const own = steps.filter((step) => step.slot === sample.slot);
  const first = own[0]?.startedAt ?? null;
  return {
    slot: sample.slot,
    state: sample.state,
    currentStep: sample.state === 'running' ? (sample.step ?? 'routes') : null,
    failure:
      sample.state === 'failed'
        ? (sample.failure ?? {
            step: 'pricing_model',
            code: 'solver_no_solution',
            reason: 'the solver found no solution (status INFEASIBLE)',
            hubPairs: null,
          })
        : null,
    startedAt: first,
    finishedAt:
      sample.state === 'done' || sample.state === 'failed'
        ? (own[own.length - 1]?.finishedAt ?? null)
        : null,
  };
}

/**
 * A day run of `geneva-3km.v1.A` with the slots as given: four steps per slot, a slot four
 * minutes after the one before it from 10:00, the run started at 10:00; running unless
 * `overrides` say otherwise.
 */
export function sampleDayRun(slots: readonly SampleSlot[], overrides: Partial<Run> = {}): Run {
  const steps = slots.flatMap((sample, at) =>
    slotSteps(sample, at * DAY_SLOT_STEPS.length + 1, AT.getTime() + at * 4 * MINUTE),
  );
  return {
    id: 'run-day-A',
    kind: 'pricing',
    subject: { type: 'pricing_version', id: 'geneva-3km.v1.A' },
    state: 'running',
    attempt: 1,
    queuedAt: AT,
    startedAt: AT,
    finishedAt: null,
    serverTime: new Date(AT.getTime() + slots.length * 4 * MINUTE),
    queuePosition: null,
    runner: { alive: true, lastHeartbeatAt: AT },
    steps,
    failure: null,
    scope: 'day',
    slot: null,
    slots: slots.map((sample) => runSlot(sample, steps)),
    ...overrides,
  };
}

/** A run of one slot of `geneva-3km.v1.A` again (`scope = slot`): queued (1st in line) or running its `step`. */
export function sampleSlotRerun(
  slot: string,
  state: 'queued' | 'running',
  step: StepName = 'routes',
): Run {
  const sample: SampleSlot = { slot, state: state === 'queued' ? 'waiting' : 'running', step };
  return sampleDayRun([sample], {
    id: `run-slot-A-${slot}`,
    state,
    scope: 'slot',
    slot,
    startedAt: state === 'queued' ? null : AT,
    queuePosition: state === 'queued' ? 1 : null,
  });
}

/** A run of the slots not priced of `geneva-3km.v1.A` (`scope = slots`), its slots as given. */
export function sampleSlotsRerun(slots: readonly SampleSlot[], state: 'queued' | 'running'): Run {
  return sampleDayRun(slots, {
    id: 'run-slots-A',
    state,
    scope: 'slots',
    slot: null,
    startedAt: state === 'queued' ? null : AT,
    queuePosition: state === 'queued' ? 1 : null,
  });
}

/** A fake of the run gateway over runs held in memory; it records the calls it gets. */
export interface FakeRunGateway extends RunGateway {
  readonly calls: string[];
  /** Adds the run, or replaces the one with its id. */
  put(run: Run): void;
}

export function fakeRunGateway(initial: readonly Run[] = []): FakeRunGateway {
  const runs = new Map(initial.map((run) => [run.id, run]));
  const calls: string[] = [];
  return {
    calls,
    put: (run) => {
      runs.set(run.id, run);
    },
    get: (id) => {
      calls.push(`get ${id}`);
      const found = runs.get(id);
      return found === undefined
        ? Promise.reject(new Error(`No run ${id}.`))
        : Promise.resolve(found);
    },
    listActive: () => {
      calls.push('listActive');
      const active = [...runs.values()].filter(isActive);
      const order = (run: Run) => run.queuePosition ?? 0;
      return Promise.resolve(active.sort((a, b) => order(a) - order(b)));
    },
    cancel: (id) => {
      calls.push(`cancel ${id}`);
      const found = runs.get(id);
      if (found === undefined) return Promise.reject(new Error(`No run ${id}.`));
      // A queued run is removed at once; a running one stops at its next safe point.
      const answer: Run =
        found.state === 'queued'
          ? { ...found, state: 'cancelled', queuePosition: null, finishedAt: found.serverTime }
          : found;
      runs.set(id, answer);
      return Promise.resolve(answer);
    },
  };
}
