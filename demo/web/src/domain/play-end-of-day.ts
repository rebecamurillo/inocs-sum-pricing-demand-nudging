// The demonstrator's reading of the end of S-5's day (story p3-4): the end-of-day sentences'
// values from `days.json` (the visitor's day and its flat day), the till from the counters, the
// P-1 tone and the take-away's variant. Direction words follow stored signs; stations are
// stated as a range over the stored steps, never summed (PI-4); a gap stays a gap (PI-5).
import type { PlayDayRecord, PlayStepRecord } from './play-bundle';
import type { Direction } from './play-city';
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
  /**
   * The travellers behind the riders of 100, as the counters end: those on bike + public
   * transport in each day, and every traveller of the visitor's day. Two days can share a count
   * of 100 and differ here, so the sentences state both.
   */
  readonly headcount: { readonly yours: number; readonly flat: number; readonly total: number };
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
    headcount: {
      yours: Math.round(counters.yours.ptBike),
      flat: Math.round(counters.flat.ptBike),
      total: Math.round(counters.yours.ptBike + counters.yours.ptOnly + counters.yours.car),
    },
    newRiders: newRiders(yours),
    till: { yours: counters.yours.till, flat: counters.flat.till },
    stations: { yours: stationsRange(yours), flat: stationsRange(flat) },
  };
}

function direction(sign: -1 | 0 | 1): Direction {
  return sign > 0 ? 'more' : sign < 0 ? 'fewer' : 'same';
}

/** P-1 is "close" within this many travellers of 100 of the day's result (fix list, item 3). */
export const P1_CLOSE_POINTS = 5;

export interface P1Feedback {
  /** The answer against the day's result: more, the same or fewer (whole travellers of 100). */
  readonly direction: Direction;
  /** How far the answer is from the result, in travellers of 100. */
  readonly distance: number;
  /** Not the same, and within `P1_CLOSE_POINTS` of the result. */
  readonly close: boolean;
}

/**
 * P-1's answer against what the day gave, `m` of 100: its direction and whether it is close.
 * `null` without a numeric answer or a stored result.
 */
export function p1Feedback(
  answer: number | string | undefined,
  m: number | null,
): P1Feedback | null {
  if (typeof answer !== 'number' || m === null) return null;
  const sign = roundedSign(answer - m, 0);
  const distance = Math.abs(Math.round(answer) - Math.round(m));
  return { direction: direction(sign), distance, close: sign !== 0 && distance <= P1_CLOSE_POINTS };
}

/**
 * T-S5's and T-S7's variant: the visitor's riders of 100 against the flat day's, more, the same
 * or fewer at whole numbers (the precision the sentences state); `null` on a gap.
 */
export function takeAway(m: number | null, f1: number | null): Direction | null {
  if (m === null || f1 === null) return null;
  return direction(roundedSign(m - f1, 0));
}

/** The operator's till against the flat day's, at whole francs (the precision shown). */
export function tillAgainstFlat(yours: number, flat: number): Direction {
  return direction(roundedSign(Math.round(yours) - Math.round(flat), 0));
}
