// The demonstrator's reading of the end of S-5's day (story p3-4): the end-of-day sentences'
// values from `days.json` (the visitor's day and its flat day), the till from the counters, the
// P-1 tone and the take-away's variant. Direction words follow stored signs; stations are
// stated as a range over the stored steps, never summed (PI-4); a gap stays a gap (PI-5).
import type { PlayDayRecord, PlayStepRecord } from './play-bundle';
import type { DayCounters } from './play-counters';

/** The sign of `value` at `digits` decimals: a difference that rounds to 0 is the same (AC9). */
export function roundedSign(value: number, digits: number): -1 | 0 | 1 {
  const scale = 10 ** digits;
  const rounded = Math.round(Math.abs(value) * scale) / scale;
  if (rounded === 0) return 0;
  return value > 0 ? 1 : -1;
}

interface ModeCount {
  readonly car: number | null;
  readonly ptOnly: number | null;
}

export type NewRiders =
  /** {n} new riders: those who left a mode (net change < 0) and a mode that gained (> 0). */
  | {
      readonly kind: 'more';
      readonly n: number;
      readonly left: ModeCount;
      readonly more: ModeCount;
    }
  | { readonly kind: 'same' }
  | { readonly kind: 'fewer' };

export interface StationsRange {
  readonly lo: number;
  readonly hi: number;
}

export interface EndOfDay {
  readonly riders: { readonly yours: number | null; readonly flat: number | null };
  /** `null` when the net change is not stored. */
  readonly newRiders: NewRiders | null;
  /** The till counters' end values, so the sentence equals the counters. */
  readonly till: { readonly yours: number; readonly flat: number };
  readonly stations: { readonly yours: StationsRange | null; readonly flat: StationsRange | null };
}

function emptyOrFull(step: PlayStepRecord | null): number | null {
  if (step === null) return null;
  const empty = step.stationsEmptyEnd.value;
  const full = step.stationsFullEnd.value;
  return empty === null || full === null ? null : empty + full;
}

function stationsRange(day: Pick<PlayDayRecord, 'steps'>): StationsRange | null {
  const values = day.steps.map(emptyOrFull).filter((value) => value !== null);
  if (values.length === 0) return null;
  return { lo: Math.min(...values), hi: Math.max(...values) };
}

function newRiders(day: PlayDayRecord): NewRiders | null {
  const net = day.totals.netChangeVsFlat;
  const ptBike = net.ptBike.value;
  if (ptBike === null) return null;
  const sign = roundedSign(ptBike, 0);
  if (sign === 0) return { kind: 'same' };
  if (sign < 0) return { kind: 'fewer' };
  const whole = (value: number | null, direction: 1 | -1) =>
    value === null || roundedSign(value, 0) !== direction ? null : Math.round(Math.abs(value));
  return {
    kind: 'more',
    n: Math.round(ptBike),
    left: { car: whole(net.car.value, -1), ptOnly: whole(net.ptOnly.value, -1) },
    more: { car: whole(net.car.value, 1), ptOnly: whole(net.ptOnly.value, 1) },
  };
}

/** The end-of-day sentences' values: the visitor's day against its flat day. */
export function endOfDay(
  yours: PlayDayRecord,
  flat: PlayDayRecord,
  counters: DayCounters,
): EndOfDay {
  return {
    riders: { yours: yours.totals.ridersOf100.value, flat: flat.totals.ridersOf100.value },
    newRiders: newRiders(yours),
    till: { yours: counters.yours.till, flat: counters.flat.till },
    stations: { yours: stationsRange(yours), flat: stationsRange(flat) },
  };
}

/**
 * P-1's tone: close when the answer is no further from the visitor's day than from the flat day,
 * no threshold invented; `null` without a numeric answer or a stored value.
 */
export function p1AnswerTone(
  answer: number | string | undefined,
  m: number | null,
  f1: number | null,
): 'close' | 'else' | null {
  if (typeof answer !== 'number' || m === null || f1 === null) return null;
  return Math.abs(answer - m) <= Math.abs(answer - f1) ? 'close' : 'else';
}

/** T-S5's variant by the sign of the visitor's riders of 100 − the flat day's (whole numbers). */
export function takeAway(m: number | null, f1: number | null): 'more' | 'not-more' | null {
  if (m === null || f1 === null) return null;
  return roundedSign(m - f1, 0) > 0 ? 'more' : 'not-more';
}
