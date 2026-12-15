/** The wording of S-1 "Day to price" (step 1 of L-2) and the figures it computes from the day. */
import type { InstanceBaseline, ServiceDates } from './city-instance';
import { groupThousands } from './l1-text';
import type { PricingDay, PricingSlot, SlotTravellers } from './pricing-version';
import { shortDate, slotTime } from './slot-text';

// ---- the date ---------------------------------------------------------------------------------

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** "Tue 11 Mar 2025": a date of the list. */
export function dateOption(date: string): string {
  return shortDate(date);
}

/** "15 Dec 2024": a bound of the trip planner's window. */
export function windowDate(date: string): string {
  const [year = 0, month = 1, day = 1] = date.slice(0, 10).split('-').map(Number);
  return `${String(day)} ${MONTHS[month - 1] ?? ''} ${String(year)}`;
}

export function datesHint(window: ServiceDates['window']): string {
  return `Dates with service: ${windowDate(window.start)} to ${windowDate(window.end)}`;
}

export function noDatesText(window: ServiceDates['window']): string {
  return `No date with service in the trip planner's window (${windowDate(window.start)} to ${windowDate(window.end)}).`;
}

// ---- the dates refused, and how to fix it ----------------------------------------------------

/** One step of a fix: what to do, and the command to type for it (from `demo/`) when it has one. */
export interface FixStep {
  readonly text: string;
  readonly command: string | null;
}

/** Why the dates cannot be offered, and the steps after which they can (docs/run-live.md). */
export interface DatesRefusal {
  /** One sentence, shown under the date field. */
  readonly cause: string;
  /** In order; empty when no fix is known. */
  readonly steps: readonly FixStep[];
  /** What to know before the steps; null when nothing. */
  readonly note: string | null;
}

export const HOW_TO_FIX = 'How to fix';
export const COMMANDS_FROM = 'Run the commands from the demo/ folder.';
export const COPY_LABEL = 'Copy';
export const COPIED_LABEL = 'Copied';
export const NOT_COPIED_LABEL = 'Not copied: the browser refused it';

// `make otp-graph` writes the new graph and its manifest; the running trip planner keeps serving
// the graph it loaded until it is restarted. The worker reports the manifest the API reads.
const graphSteps = (datasetId: string): FixStep[] => [
  {
    text: "Rebuild the trip planner's graph from this city data:",
    command: `make otp-graph DATASET=${datasetId}`,
  },
  {
    text: 'Restart the trip planner, so that it serves the new graph:',
    command: 'docker compose --profile otp restart otp',
  },
];
const RELOAD_STEP: FixStep = {
  text: "Reload this page after the worker's next report (every 30 s by default).",
  command: null,
};
// A day run records the graph's hash at its start: a slot step on another graph fails
// `graph_changed`. The routes key holds the manifest, so no stored routes are reused after it.
const GRAPH_NOTE =
  'Do it while no pricing run is running: a slot still to run fails on a new graph or a restarting trip planner. The next run then asks the trip planner for the routes of every hub pair again, once.';

const DATES_REFUSALS: Readonly<Record<string, (datasetId: string) => DatesRefusal>> = {
  trip_planner_unavailable: () => ({
    cause: 'The trip planner does not answer, or no worker reports it: dates cannot be offered.',
    steps: [
      {
        text: 'Start the trip planner. It needs otp/data/graph.obj, which make otp-graph builds.',
        command: 'docker compose --profile otp up --detach otp',
      },
      { text: 'If no worker runs, start one on this machine:', command: 'make worker' },
      RELOAD_STEP,
    ],
    note: null,
  }),
  dates_unavailable: (datasetId) => ({
    cause:
      "The trip planner's graph has no manifest or no service window, or this city data's service dates are not stored yet: dates cannot be offered.",
    steps: [
      ...graphSteps(datasetId),
      {
        text: 'Restart the worker, which stores the service dates of every city data set when it starts: under make dev, stop it with Ctrl-C and run make dev again; under make up, run:',
        command: 'docker compose restart worker',
      },
      RELOAD_STEP,
    ],
    note: GRAPH_NOTE,
  }),
  timetable_mismatch: (datasetId) => ({
    cause:
      "The trip planner's graph was built from another timetable than this city data's: dates cannot be offered.",
    steps: [...graphSteps(datasetId), RELOAD_STEP],
    note: GRAPH_NOTE,
  }),
  bike_feed_live: (datasetId) => ({
    cause:
      "The trip planner's graph was built before the frozen bike feed and reads the live one: dates cannot be offered.",
    steps: [...graphSteps(datasetId), RELOAD_STEP],
    note: GRAPH_NOTE,
  }),
};

/** The 409 codes for which the dates cannot be offered. */
export const DATES_REFUSAL_CODES: ReadonlySet<string> = new Set(Object.keys(DATES_REFUSALS));

/**
 * Why the date field is disabled and how to fix it, for a 409 code of the dates read, of a date's
 * `PATCH` or of the run; `datasetId` is the city data set of the instance version.
 */
export function datesRefusal(code: string, datasetId: string): DatesRefusal | null {
  return DATES_REFUSALS[code]?.(datasetId) ?? null;
}

// ---- from, to, every --------------------------------------------------------------------------

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;

/** The From and To pickers: every 15 min from 00:00 to 23:45. */
export const TIME_OPTIONS: readonly { readonly value: string; readonly label: string }[] =
  Array.from({ length: 96 }, (_, at) => {
    const value = hhmm(at * 15);
    return { value, label: slotTime(value) };
  });

export const EVERY_OPTIONS: readonly { readonly every: number; readonly label: string }[] = [
  { every: 15, label: '15 min' },
  { every: 30, label: '30 min' },
  { every: 60, label: '1 h' },
  { every: 120, label: '2 h' },
];

export function everyLabel(every: number): string {
  return EVERY_OPTIONS.find((option) => option.every === every)?.label ?? `${String(every)} min`;
}

export const DATE_LABEL = 'Date';
export const FROM_LABEL = 'From';
export const TO_LABEL = 'To';
export const EVERY_LABEL = 'Every';
export const TO_MESSAGE = 'The to-time must be after the from-time.';

// ---- the slot line ----------------------------------------------------------------------------

/** The day's to-time is not one of its slots: the last slot comes before it. */
export function isOffGrid(day: Pick<PricingDay, 'to'>, slots: readonly PricingSlot[]): boolean {
  const last = slots[slots.length - 1];
  return last !== undefined && last.slot !== day.to;
}

/** "13 time slots · 06:00, 07:00 … 18:00 · …", from the answered slots. */
export function slotLine(
  day: Pick<PricingDay, 'to' | 'every'>,
  slots: readonly PricingSlot[],
): string {
  const times = slots.map((item) => slotTime(item.slot));
  const [first = '', second = ''] = times;
  const last = times[times.length - 1] ?? '';
  if (times.length <= 1) return `1 time slot · ${first} · it covers departures at ${first} only.`;
  const list = times.length === 2 ? `${first}, ${last}` : `${first}, ${second} … ${last}`;
  const end = isOffGrid(day, slots)
    ? `${slotTime(day.to)} is not on the ${everyLabel(day.every)} grid: the last slot is ${last}, and it covers departures at ${last} only.`
    : `each slot is a departure time; its prices hold until the next slot, and the ${last} slot covers departures at ${last} only.`;
  return `${String(times.length)} time slots · ${list} · ${end}`;
}

export const DEMAND_HEADER =
  "Demand level of each slot · in percent of each hub pair's baseline. 100% everywhere is a flat day. Select a slot to change it.";

// ---- the baseline -----------------------------------------------------------------------------

export function baselineLine(instanceLabel: string, baseline: InstanceBaseline): string {
  const total = baseline.total === null ? '' : `, ${groupThousands(baseline.total)} in all`;
  return `100% = the baseline of city instance ${instanceLabel}: ${groupThousands(baseline.lowest)} to ${groupThousands(baseline.highest)} travellers per hub pair, drawn once for this city instance version${total}. Each slot scales every hub pair's travellers by its level; a hub pair with no trip at that time is left out of the slot.`;
}

export const EDIT_INSTANCE_LINK = 'Edit the city instance →';

// ---- the slot cells and the selected slot -----------------------------------------------------

export const LEVEL_MIN = 10;
export const LEVEL_MAX = 300;
export const LEVEL_STEP = 10;
export const LOWER_LABEL = 'Lower by 10%';
export const RAISE_LABEL = 'Raise by 10%';
export const SET_ALL_LABEL = 'Set every slot to 100%';
export const SLOT_CELLS_LABEL = 'Time slots';
export const BOUNDS_SENTENCE =
  'From 10% to 300%, in steps of 10%. Travellers are rounded to whole numbers, at least 1 per hub pair.';

/** A level moved by `delta`, kept within 10 % and 300 %. */
export function steppedLevel(level: number, delta: number): number {
  return Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, level + delta));
}

/** A level as a factor of the baseline, with the decimals it needs: 1.5, 2, 0.1. */
export function levelFactor(level: number): string {
  return (level / 100).toFixed(2).replace(/\.?0+$/, '');
}

export function levelText(level: number): string {
  return `${String(level)}%`;
}

export function lastCellTooltip(last: string): string {
  return `Covers departures at ${slotTime(last)} only.`;
}

/** "08:00" for one slot, "08:00 to 10:00" for a range. */
export function selectionLabel(first: string, last: string): string {
  return first === last ? slotTime(first) : `${slotTime(first)} to ${slotTime(last)}`;
}

/** "each hub pair's baseline × 1.5: 15 to 105 travellers per hub pair, 108 360 in all (72 240 at 100%)". */
export function travellersLine(
  level: number,
  travellers: SlotTravellers,
  totalAt100: number | null,
): string {
  const totals =
    travellers.total === null || totalAt100 === null
      ? ''
      : `, ${groupThousands(travellers.total)} in all (${groupThousands(totalAt100)} at 100%)`;
  return `each hub pair's baseline × ${levelFactor(level)}: ${groupThousands(travellers.perPairLow)} to ${groupThousands(travellers.perPairHigh)} travellers per hub pair${totals}`;
}

export function warningText(docks: number): string {
  return `Results do not scale with the demand level. The docks (${String(docks)} per station) and the bikes at the stations at the start of each slot stay the same at every level, so at high levels the bike share and the prices change by more or less than the demand.`;
}

/** The slots between two cells, in time order, whichever was clicked first. */
export function rangeBetween(
  slots: readonly PricingSlot[],
  anchor: string,
  clicked: string,
): string[] {
  const [low, high] = anchor <= clicked ? [anchor, clicked] : [clicked, anchor];
  return slots.map((item) => item.slot).filter((time) => time >= low && time <= high);
}

/**
 * A selection kept across a change of the grid: every slot of the new grid from its earliest to
 * its latest time; the day's earliest slot when that span holds none.
 */
export function heldSelection(
  selected: readonly string[],
  slots: readonly PricingSlot[],
): string[] {
  const sorted = [...selected].sort();
  const low = sorted[0];
  const high = sorted[sorted.length - 1];
  const held =
    low === undefined || high === undefined
      ? []
      : slots.map((item) => item.slot).filter((time) => time >= low && time <= high);
  if (held.length > 0) return held;
  const first = slots[0];
  return first === undefined ? [] : [first.slot];
}

// ---- this run ---------------------------------------------------------------------------------

const halfUp = (value: number): number => Math.floor(value + 0.5);

const slotsText = (n: number): string => `${String(n)} ${n === 1 ? 'slot' : 'slots'}`;

/** n × the last slot duration: to the minute below an hour, to 10 min from an hour on. */
export function dayDuration(n: number, lastSlotDurationS: number): string {
  const minutes = halfUp((n * lastSlotDurationS) / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const tens = halfUp(minutes / 10) * 10;
  const hours = Math.floor(tens / 60);
  const rest = tens % 60;
  return rest === 0
    ? `${String(hours)} h`
    : `${String(hours)} h ${String(rest).padStart(2, '0')} min`;
}

export const THIS_RUN_LABEL = 'This run';

export function thisRunText(n: number, lastSlotDurationS: number | null): string {
  if (lastSlotDurationS === null) {
    return `${slotsText(n)} · first run on this instance: no duration measured yet`;
  }
  return `${slotsText(n)} · about ${dayDuration(n, lastSlotDurationS)} · last time on this instance: ${String(halfUp(lastSlotDurationS / 60))} min per slot`;
}

export function runLabel(n: number): string {
  return `Run the pricing model · ${slotsText(n)}`;
}

export const AC14_SENTENCE =
  'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before.';

// ---- the details panel ------------------------------------------------------------------------

export const DAY_PANEL_TEXT =
  "A day is priced slot by slot. Each slot is one run of the pricing model: its routes are asked of the trip planner at that time on the chosen date, its travellers are each hub pair's baseline, drawn once for this city instance version, times the slot's demand level, and its bikes are one random draw, the same at every slot. Nothing carries from one slot to the next. The date changes only the timetable the trip options are queried on; demand comes from the levels you set, not from the weekday.";
