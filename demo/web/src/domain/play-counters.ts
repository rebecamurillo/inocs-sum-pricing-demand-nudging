// S-5's counters, "Now" line and drawer lines. The counters are the demonstrator's running sums
// of the simulation's step figures of `days.json`, the visitor's day beside its flat day: only
// the steps played whose time is in the visitor's `totals.steps_present` and which are stored in
// both days are added (AC9, AC12, AC13), so at the end each counter equals its day's `steps[]`
// summed over `steps_present`. Stations empty or full are stated per step, never summed (PI-4);
// a missing step is a gap, never 0 (PI-5).
import type { Figure, PlayDayRecord, PlayStepRecord } from './play-bundle';

type DaySteps = Pick<PlayDayRecord, 'steps'>;

export interface CounterValues {
  readonly ptBike: number;
  readonly ptOnly: number;
  readonly car: number;
  /** The operator's till, CHF. */
  readonly till: number;
}

export interface DayCounters {
  readonly yours: CounterValues;
  readonly flat: CounterValues;
}

/** The indices of the steps played: 0 … `upTo`, none before the start. */
export function playedIndices(upTo: number | null): number[] {
  return upTo === null ? [] : Array.from({ length: upTo + 1 }, (_, at) => at);
}

const ZERO: CounterValues = { ptBike: 0, ptOnly: 0, car: 0, till: 0 };

const valueOf = (figure: Figure) => figure.value ?? 0;

function add(total: CounterValues, step: PlayStepRecord): CounterValues {
  return {
    ptBike: total.ptBike + valueOf(step.travellers.ptBike),
    ptOnly: total.ptOnly + valueOf(step.travellers.ptOnly),
    car: total.car + valueOf(step.travellers.car),
    till: total.till + valueOf(step.tillChf),
  };
}

/**
 * The demonstrator's running sums of the steps played, the visitor's day and its flat day. A step
 * is added when its time is in `stepsPresent` (the visitor's `totals.steps_present`) and it is
 * stored in both days; the second guard keeps the sums right on an inconsistent file.
 */
export function dayCounters(
  yours: DaySteps,
  flat: DaySteps,
  stepsPresent: readonly string[],
  played: readonly number[],
): DayCounters {
  const present = new Set(stepsPresent);
  let mine = ZERO;
  let theirs = ZERO;
  for (const index of played) {
    const own = yours.steps[index] ?? null;
    const other = flat.steps[index] ?? null;
    if (own === null || other === null || !present.has(own.time)) continue;
    mine = add(mine, own);
    theirs = add(theirs, other);
  }
  return { yours: mine, flat: theirs };
}

function emptyOrFull(step: PlayStepRecord | null): number | null {
  if (step === null) return null;
  const empty = step.stationsEmptyEnd.value;
  const full = step.stationsFullEnd.value;
  return empty === null || full === null ? null : empty + full;
}

export interface NowLine {
  /** The step on screen, `HHMM`; `null` before the start. */
  readonly time: string | null;
  /** The visitor's day's demand level at that step (a Lab input). */
  readonly demandLevel: number | null;
  /** Stations empty or full at the end of that step, each day; `null` on a missing step. */
  readonly yours: number | null;
  readonly flat: number | null;
}

/** The "Now" line of the step on screen: its own stored values, never a sum. */
export function nowLine(
  yours: DaySteps,
  flat: DaySteps,
  steps: readonly string[],
  index: number | null,
): NowLine {
  const time = index === null ? null : (steps[index] ?? null);
  if (index === null || time === null) {
    return { time: null, demandLevel: null, yours: null, flat: null };
  }
  const own = yours.steps[index] ?? null;
  return {
    time,
    demandLevel: own?.demandLevel ?? null,
    yours: emptyOrFull(own),
    flat: emptyOrFull(flat.steps[index] ?? null),
  };
}

export interface DrawerSeries {
  /** Bike + public transport of 100 travellers, per step. */
  readonly ridersOf100: readonly (number | null)[];
  /** Stations empty or full at the end of each step. */
  readonly emptyOrFull: readonly (number | null)[];
}

/** The drawer's two lines of one day, built to `playedUpTo`; a missing or unplayed step is a gap. */
export function drawerSeries(
  day: DaySteps,
  steps: readonly string[],
  playedUpTo: number | null,
): DrawerSeries {
  const shown = steps.map((_, index) =>
    playedUpTo !== null && index <= playedUpTo ? (day.steps[index] ?? null) : null,
  );
  return {
    ridersOf100: shown.map((step) => step?.ridersOf100.value ?? null),
    emptyOrFull: shown.map(emptyOrFull),
  };
}
