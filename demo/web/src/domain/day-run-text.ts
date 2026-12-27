/**
 * The wording of S-2 "Running a day" (L-2 of a day run), of the menu's pricing rows and of the
 * run line's day lines, and the pure rules they read. Wording belongs here, not in JSX.
 */
import type { StepName } from './city-instance';
import { AC14_SENTENCE, everyLabel } from './day-text';
import { pricingFailureReason } from './pricing-run-text';
import type {
  PricingDay,
  PricingSlot,
  PricingVersion,
  PricingVersionSlot,
  SlotMeanBikePrice,
} from './pricing-version';
import type { Run, RunSlotState, RunStep, SlotFailure } from './run';
import { formatDuration } from './run-text';
import { shortDate, slotTime } from './slot-text';

/** A slot as S-2 counts it: its time and its state. */
export type SlotProgress = Pick<PricingVersionSlot, 'slot' | 'state'>;

// ---- the brief ----------------------------------------------------------------------------------

export const DAY_RUN_BRIEF = 'Pricing version · running';

export function dayRunSentence(day: PricingDay): string {
  const date = day.date === null ? '' : `${shortDate(day.date)}, `;
  return `The pricing model runs once for every time slot of ${date}${slotTime(day.from)} to ${slotTime(day.to)}, every ${everyLabel(day.every)}. You can open other views: the run continues.`;
}

export const DAY_RUN_NOTE = `${AC14_SENTENCE} The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.`;

// ---- the run's start time -----------------------------------------------------------------------

/**
 * The run's start time: the earliest start among its steps, else its own start, else none. A
 * run queued again after a restart loses its own start; its ended steps keep theirs.
 */
export function runStartedAt(run: Pick<Run, 'steps' | 'startedAt'>): Date | null {
  let earliest: Date | null = null;
  for (const step of run.steps) {
    if (step.startedAt !== null && (earliest === null || step.startedAt < earliest)) {
      earliest = step.startedAt;
    }
  }
  return earliest ?? run.startedAt;
}

// ---- the heading and the progress line of a running day -----------------------------------------

/**
 * The slot the heading names, with its place in the day: the running slot; between two slots
 * the first waiting one; when every slot has ended while the run still runs, the last slot.
 */
export function currentSlot(
  slots: readonly SlotProgress[],
): { readonly k: number; readonly slot: string } | null {
  let at = slots.findIndex((item) => item.state === 'running');
  if (at < 0) at = slots.findIndex((item) => item.state === 'waiting');
  if (at < 0) at = slots.length - 1;
  const found = slots[at];
  return found === undefined ? null : { k: at + 1, slot: found.slot };
}

export interface SlotTally {
  readonly done: number;
  readonly failed: number;
  readonly running: number;
  readonly waiting: number;
  readonly notRun: number;
}

export function slotTally(slots: readonly SlotProgress[]): SlotTally {
  const count = (state: RunSlotState) => slots.filter((item) => item.state === state).length;
  return {
    done: count('done'),
    failed: count('failed'),
    running: count('running'),
    waiting: count('waiting'),
    notRun: count('not_run'),
  };
}

/** The slots that have ended (done, failed or not run), for the progress bar. */
export function endedSlots(slots: readonly SlotProgress[]): number {
  const tally = slotTally(slots);
  return tally.done + tally.failed + tally.notRun;
}

const leftPart = (seconds: number | null): string =>
  seconds === null || seconds <= 0 ? '' : ` · about ${formatDuration(seconds)} left`;

/** "Slot 5 of 13 · 10:00 · about 9 h 00 min left": the time left is the running and waiting slots × the last duration. */
export function slotHeading(
  slots: readonly SlotProgress[],
  lastSlotDurationS: number | null,
): string {
  const current = currentSlot(slots);
  if (current === null) return '';
  const tally = slotTally(slots);
  const left =
    lastSlotDurationS === null ? null : (tally.running + tally.waiting) * lastSlotDurationS;
  return `Slot ${String(current.k)} of ${String(slots.length)} · ${slotTime(current.slot)}${leftPart(left)}`;
}

/** "3 done · 1 failed · 1 running · 8 waiting · running for 4 h 31 min · last time on this instance: 67 min per slot". */
export function progressLine(
  slots: readonly SlotProgress[],
  elapsedS: number | null,
  lastSlotDurationS: number | null,
): string {
  const tally = slotTally(slots);
  const parts = [`${String(tally.done)} done`];
  if (tally.failed > 0) parts.push(`${String(tally.failed)} failed`);
  if (tally.running > 0) parts.push(`${String(tally.running)} running`);
  if (tally.waiting > 0) parts.push(`${String(tally.waiting)} waiting`);
  if (elapsedS !== null) parts.push(`running for ${formatDuration(elapsedS)}`);
  if (lastSlotDurationS !== null) {
    parts.push(`last time on this instance: ${formatDuration(lastSlotDurationS)} per slot`);
  }
  return parts.join(' · ');
}

// ---- a failed slot ------------------------------------------------------------------------------

/** The step codes whose built reason a slot stopped by its own step reads, cut to its first clause. */
const OWN_STEP_CODES: ReadonlySet<string> = new Set([
  'solver_size_limited',
  'instance_unbalanced',
  'simulation_check_failed',
  'stage_error',
  'killed',
]);

const RUN_STOPPED = 'the run stopped';

/** The built reason of a step code, before its first ". " (and, for the simulation's check, before "; nothing was stored"). */
function firstClause(code: string, stored: string): string {
  const built = pricingFailureReason(code, stored);
  const checked = built.split('; nothing was stored')[0] ?? built;
  return checked.split('. ')[0] ?? checked;
}

/**
 * The reason of a failed slot from its slot code and, for `stopped`, the code of its failed step
 * (the step of the run whose slot is the slot's and whose name is the failure's step).
 */
export function slotFailureReason(failure: SlotFailure | null, stepCode: string | null): string {
  const pairs = String(failure?.hubPairs ?? 0);
  switch (failure?.code) {
    case 'trip_planner_failures':
      return `the trip planner did not answer for ${pairs} hub pairs`;
    case 'solver_no_solution':
      return 'the pricing model found no solution';
    case 'baseline_missing':
      return `the city instance has no baseline for ${pairs} hub pairs`;
    case 'graph_changed':
      return "the trip planner's graph changed during the day run";
    case 'previous_slot_missing':
      return 'the previous slot of the chained day has no end stock';
    case 'stopped':
      return stepCode !== null && OWN_STEP_CODES.has(stepCode)
        ? firstClause(stepCode, failure.reason)
        : RUN_STOPPED;
    default:
      return RUN_STOPPED;
  }
}

/** The failed step's own code for a failed slot: null when the run has no such step. */
export function failedStepCode(
  run: Pick<Run, 'steps'>,
  slot: string,
  failure: SlotFailure | null,
): string | null {
  if (failure === null) return null;
  return (
    run.steps.find((step) => step.slot === slot && step.step === failure.step)?.failureCode ?? null
  );
}

export function runningFailedLine(slot: string, reason: string): string {
  const time = slotTime(slot);
  return `${time} failed: ${reason}. The other slots go on; you can run ${time} again alone when the day has ended.`;
}

export function endedFailedLine(slot: string, reason: string): string {
  const time = slotTime(slot);
  return `${time} failed: ${reason}. The day is a result without ${time}: it is a gap on the charts and cannot be chosen in the traveller view.`;
}

export function cardFailedLine(slot: string, reason: string): string {
  return `${slotTime(slot)} failed: ${reason}.`;
}

// ---- the ended day ------------------------------------------------------------------------------

export function endedHeading(priced: number, total: number): string {
  return `The day has ended · ${String(priced)} of ${String(total)} slots priced`;
}

/** "12 done · 1 failed · 14 h 13 min": the total left out when the run has no start or end. */
export function endedLine(slots: readonly SlotProgress[], totalS: number | null): string {
  const tally = slotTally(slots);
  const parts = [`${String(tally.done)} done`];
  if (tally.failed > 0) parts.push(`${String(tally.failed)} failed`);
  if (totalS !== null) parts.push(formatDuration(totalS));
  return parts.join(' · ');
}

export const OPEN_FULL_DAY = 'Open the results for full day';
export const RUN_THIS_SLOT_AGAIN = 'Run this slot again';

export function runSlotAgainLabel(slot: string): string {
  return `Run ${slotTime(slot)} again`;
}

export function rerunNote(lastSlotDurationS: number | null): string {
  const about = lastSlotDurationS === null ? '' : `About ${formatDuration(lastSlotDurationS)} · `;
  return `${about}the other slots are kept.`;
}

export const NO_SOLUTION_AGAIN =
  'Same routes and travellers: the model may again find no solution.';
export const GRAPH_CHANGED_LINE =
  "The trip planner's graph changed since this day ran: run the day again as a new version.";

/** The `HHMM` of the first priced slot; null when none is. */
export function firstPricedSlot(
  slots: readonly Pick<PricingVersionSlot, 'slot' | 'priced'>[],
): string | null {
  return slots.find((item) => item.priced)?.slot ?? null;
}

/** A slot re-run is offered on a version set up as a day; a migrated slot never runs again. */
export function offersSlotRerun(version: Pick<PricingVersion, 'origin'>): boolean {
  return version.origin === 'day';
}

// ---- one slot running again ---------------------------------------------------------------------

export function runningAgainHeading(slot: string, leftS: number | null): string {
  return `Running ${slotTime(slot)} again${leftPart(leftS)}`;
}

export function stayOpenLine(priced: number, slot: string): string {
  return `The results for full day stay open on the ${String(priced)} priced slots; ${slotTime(slot)} joins it when this run ends.`;
}

// ---- the slots not priced, run again in one run ---------------------------------------------

/** The page of a version that was run: its goals and day as entered, and its run (L-2). */
export const PRICING_AND_RUN = 'Pricing goals and run';

/** The slots a run of the slots not priced runs again: failed, or not run because the run stopped. */
export function slotsToRunAgain(slots: readonly SlotProgress[]): readonly string[] {
  return slots
    .filter((item) => item.state === 'failed' || item.state === 'not_run')
    .map((item) => item.slot);
}

/** "Run the 3 failed slots again"; "Run the 3 slots not priced again" when one of them did not run. */
export function runSlotsAgainLabel(slots: readonly SlotProgress[]): string {
  const again = slots.filter((item) => item.state === 'failed' || item.state === 'not_run');
  const n = String(again.length);
  return again.every((item) => item.state === 'failed')
    ? `Run the ${n} failed slots again`
    : `Run the ${n} slots not priced again`;
}

/** The note beside "Run the {n} failed slots again": how the one worker runs them. */
export function runSlotsAgainNote(n: number, lastSlotDurationS: number | null): string {
  const about =
    lastSlotDurationS === null ? '' : `About ${formatDuration(n * lastSlotDurationS)} · `;
  return `${about}one run: the worker prices one slot at a time, in time order; the priced slots are kept.`;
}

const timeList = (slots: readonly string[]): string => {
  const times = slots.map(slotTime);
  if (times.length <= 1) return times.join('');
  return `${times.slice(0, -1).join(', ')} and ${times[times.length - 1] ?? ''}`;
};

/** "Running 08:00 and 09:00 again · now 08:00 · about 2 h 14 min left": the time left is the running and waiting slots × the last duration. */
export function runningSlotsAgainHeading(
  runSlots: readonly SlotProgress[],
  lastSlotDurationS: number | null,
): string {
  const tally = slotTally(runSlots);
  const running = runSlots.find((item) => item.state === 'running');
  const now = running === undefined ? '' : ` · now ${slotTime(running.slot)}`;
  const left =
    lastSlotDurationS === null ? null : (tally.running + tally.waiting) * lastSlotDurationS;
  return `Running ${timeList(runSlots.map((item) => item.slot))} again${now}${leftPart(left)}`;
}

export const SLOTS_IN_TURN =
  'The worker prices one slot at a time: the slots of this run start one after the other, in time order. A slot that fails leaves the others to run.';

export function slotsStayOpenLine(priced: number): string {
  return `The results for full day stay open on the ${String(priced)} priced slots; each slot of this run joins it once priced.`;
}

// ---- cancelling ---------------------------------------------------------------------------------

export const CANCEL_DAY_RUN = 'Cancel the run…';

export function dayCancelQuestion(letter: string): string {
  return `Cancel this run? The running slot stops and is not stored; slots already ended are kept. Version ${letter} keeps them: you can run each slot not priced again, or duplicate it.`;
}

export const FULL_DAY_OPENS = 'The results for full day open when the last slot has ended.';

// ---- a day that failed before any slot ----------------------------------------------------------

export function unservedDateLine(date: string): string {
  return `The trip planner could not serve ${shortDate(date)} when the run started.`;
}

// ---- the slot strip -----------------------------------------------------------------------------

const CELL_LABELS: Readonly<Record<RunSlotState, string>> = {
  done: '✓ done',
  running: '● running',
  waiting: '○ waiting',
  failed: '✕ failed',
  not_run: '○ not priced · the run stopped',
};

export function cellLabel(state: RunSlotState): string {
  return CELL_LABELS[state];
}

const STEP_WORDS: Readonly<Record<StepName, string>> = {
  area: 'area',
  hubs: 'hubs',
  routes: 'routes',
  travellers_and_bikes: 'travellers and bikes',
  pricing_model: 'pricing model',
  traveller_simulation: 'traveller simulation',
};

export function stepInWords(step: StepName): string {
  return STEP_WORDS[step];
}

export const NOT_COMPUTED_YET = 'not computed yet';

/** The price under a done cell: two decimals; "—" without a bike ride; not computed yet without a current summary. */
export function cellPrice(price: SlotMeanBikePrice | null): string {
  if (price === null) return NOT_COMPUTED_YET;
  return price.value === null ? '—' : price.value.toFixed(2);
}

export const STRIP_CAPTION =
  "Under a done slot: its mean bike price, CHF per ride, computed from the model's flows";

// ---- the panel of the running slot --------------------------------------------------------------

export function panelHeading(slot: string): string {
  return `${slotTime(slot)} · in progress`;
}

/** The four steps of the running slot, in the order they run. */
export function panelStepLabels(
  slot: string,
  date: string | null,
  values: Pick<PricingSlot, 'level' | 'travellers'>,
): readonly string[] {
  const on = date === null ? '' : ` on ${shortDate(date)}`;
  const { perPairLow, perPairHigh } = values.travellers;
  return [
    `Routes at ${slotTime(slot)}${on} (trip planner)`,
    `Travellers and bikes · demand ${String(values.level)}% · ${String(perPairLow)} to ${String(perPairHigh)} per hub pair · bikes: one random draw, the same at every slot`,
    'Pricing model',
    'Traveller simulation, with these prices and with the flat price',
  ];
}

export const REUSED = 'reused';

/** A step's time on the panel: elapsed while running, its duration once done, "reused" when kept. */
export function stepTimeText(step: RunStep, elapsedS: number): string {
  switch (step.state) {
    case 'running':
      return formatDuration(elapsedS);
    case 'kept':
      return REUSED;
    case 'done':
      return step.startedAt !== null && step.finishedAt !== null
        ? formatDuration((step.finishedAt.getTime() - step.startedAt.getTime()) / 1000)
        : '';
    default:
      return '';
  }
}

// ---- the menu -----------------------------------------------------------------------------------

/** "Tue 11 Mar 2025 · 06:00–18:00 · every 1 h"; a migrated version: "Earlier one-period result · {date}" or "… version · {date}". */
export function menuDayLine(version: Pick<PricingVersion, 'origin' | 'state' | 'day'>): string {
  const { day } = version;
  const date = day.date === null ? null : shortDate(day.date);
  if (version.origin === 'one_period') {
    const kind = version.state === 'result' ? 'result' : 'version';
    return `Earlier one-period ${kind}${date === null ? '' : ` · ${date}`}`;
  }
  const times = `${slotTime(day.from)}–${slotTime(day.to)} · every ${everyLabel(day.every)}`;
  return date === null ? times : `${date} · ${times}`;
}

// ---- the run line -------------------------------------------------------------------------------

/** "● Version C · slot 5 of 13 · 10:00 · 4 h 31 min"; the runs queued behind it as the built run line counts them. */
export function runLineDay(
  letter: string,
  k: number,
  total: number,
  slot: string,
  elapsedS: number,
  queued = 0,
): string {
  const waiting = queued > 0 ? ` · ${String(queued)} queued` : '';
  return `● Version ${letter} · slot ${String(k)} of ${String(total)} · ${slotTime(slot)} · ${formatDuration(elapsedS)}${waiting}`;
}

export function runLineDayReady(letter: string, priced: number, total: number): string {
  return `✓ Version ${letter}: day ready · ${String(priced)} of ${String(total)} slots`;
}
