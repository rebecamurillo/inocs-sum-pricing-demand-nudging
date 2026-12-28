// The geometry of S-6's four charts (story p3-5), read from stored values only. Stations are a
// per-step series of the simulation's empty + full counts, never summed over steps (PI-4); a
// missing step is a gap, never 0 (PI-5); bars start from zero.
import type { ByMode, PlayStepFigures } from './play-bundle';

/** A segment of the "Who rides what?" bar: its share of 100 and where it starts. */
export interface Segment {
  readonly mode: keyof ByMode;
  readonly value: number;
  readonly start: number;
}

const MODES: readonly (keyof ByMode)[] = ['ptBike', 'ptOnly', 'car'];

/** The stacked bar of 100 travellers; `null` when a share is not stored (the row is a gap). */
export function stackedSegments(share: ByMode): Segment[] | null {
  const segments: Segment[] = [];
  let start = 0;
  for (const mode of MODES) {
    const value = share[mode].value;
    if (value === null) return null;
    segments.push({ mode, value, start });
    start += value;
  }
  return segments;
}

export interface BarScale {
  readonly lo: number;
  readonly hi: number;
  /** Where a value sits on the scale, 0 … 1. */
  readonly at: (value: number) => number;
}

/** One scale for bars from zero: a negative value lies left of zero on the same scale. */
export function barScale(values: readonly (number | null)[]): BarScale {
  const known = values.filter((value) => value !== null);
  const lo = Math.min(0, ...known);
  const hi = Math.max(0, ...known);
  const span = hi - lo;
  return { lo, hi, at: (value) => (span === 0 ? 0 : (value - lo) / span) };
}

/**
 * Stations empty or full at the end of each manifest step of a day: that step's two counts
 * added, one value per step; a missing step or count is `null`.
 */
export function stationSeries(
  day: { readonly steps: readonly (PlayStepFigures | null)[] },
  steps: readonly string[],
): (number | null)[] {
  return steps.map((_, at) => {
    const step = day.steps[at] ?? null;
    if (step === null) return null;
    const empty = step.stationsEmptyEnd.value;
    const full = step.stationsFullEnd.value;
    return empty === null || full === null ? null : empty + full;
  });
}

function known(series: readonly (number | null)[]): number[] {
  return series.filter((value) => value !== null);
}

/** The highest step value over every row: the one scale of the stations chart. */
export function sharedTop(series: readonly (readonly (number | null)[])[]): number | null {
  const values = series.flatMap(known);
  return values.length === 0 ? null : Math.max(...values);
}

/** The highest step of a series and its step time, the first on ties. */
export function highestStep(
  series: readonly (number | null)[],
  steps: readonly string[],
): { readonly value: number; readonly time: string } | null {
  let best: { value: number; time: string } | null = null;
  series.forEach((value, at) => {
    const time = steps[at];
    if (value === null || time === undefined) return;
    if (best === null || value > best.value) best = { value, time };
  });
  return best;
}

/** The lowest and the highest step value of a series, gaps left out. */
export function rangeOf(
  series: readonly (number | null)[],
): { readonly lo: number; readonly hi: number } | null {
  const values = known(series);
  return values.length === 0 ? null : { lo: Math.min(...values), hi: Math.max(...values) };
}
