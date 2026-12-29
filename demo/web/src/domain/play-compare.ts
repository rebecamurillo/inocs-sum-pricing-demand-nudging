// What S-6 "Compare by one lever" reads of the bundle (story p3-5): the rows of a lever (the flat
// day, the visitor's day, the lever's other options with every other decision held at the
// visitor's), P-2's spans and answer, R-2's variants, the D5 bikes, the city cards and Go
// deeper. Every value is a stored figure; spans, maxima and minima are the demonstrator's
// reading of them. A row with no stored day is a gap, left out of every span and maximum (PI-5).
// Text-free: presentation fills its keys with these values.
import { cellFor } from './play-board';
import type {
  Board,
  Figure,
  MoreBikes,
  PairOfferRecord,
  PlayDay,
  PlayDayCompareRecord,
  PlayDayTotalsCompare,
  PlayDays,
  PlayExtraDay,
  PlayIndexEntry,
  PlayManifestRecord,
  PlayPairsRecord,
} from './play-bundle';

/** The parts of a stored day S-6's rows read. */
export type CompareDay = PlayDay &
  Pick<PlayDayCompareRecord, 'moreBikes'> & {
    readonly totals: Pick<
      PlayDayTotalsCompare,
      'ridersOf100' | 'shareOf100' | 'tillChf' | 'meanBikePriceChf'
    >;
  };

export type Options = Readonly<Record<string, string>>;

export type RowKind = 'flat' | 'yours' | 'option';

/** A row of "Compare by": a stored day, or a gap (`dayId` and `day` null). */
export interface CompareRow<D extends CompareDay = CompareDay> {
  readonly kind: RowKind;
  /** The lever's option of the row; `null` on the flat day. */
  readonly optionId: string | null;
  readonly dayId: string | null;
  readonly day: D | null;
}

function stored<D extends PlayDay>(days: PlayDays<D>, dayId: string | null): D | null {
  if (dayId === null || !Object.hasOwn(days.days, dayId)) return null;
  return days.days[dayId] ?? null;
}

function row<D extends CompareDay>(
  kind: RowKind,
  optionId: string | null,
  days: PlayDays<D>,
  dayId: string | null,
): CompareRow<D> {
  const day = stored(days, dayId);
  return { kind, optionId, dayId: day === null ? null : dayId, day };
}

/**
 * The rows of one lever: the flat day, the visitor's day, then each other option of the lever in
 * board order, its day the cell whose options are the visitor's except this lever (AC2, AC8).
 * `options` are the visitor's resolved options (a greyed D1 at its resolved option).
 */
export function leverRows<D extends CompareDay>(
  board: Board,
  options: Options,
  dayId: string,
  days: PlayDays<D>,
  flatDayId: string | null,
  leverId: string,
): CompareRow<D>[] {
  const lever = board.decisions.find((decision) => decision.id === leverId);
  if (lever === undefined) return [];
  const yours = Object.hasOwn(options, leverId) ? (options[leverId] ?? null) : null;
  const others = lever.options
    .filter((option) => option.id !== yours)
    .map((option) => {
      const cell = cellFor(board, { ...options, [leverId]: option.id });
      return row('option', option.id, days, cell?.dayId ?? null);
    });
  return [row('flat', null, days, flatDayId), row('yours', yours, days, dayId), ...others];
}

/** The other decisions of the board, held at the visitor's options, in board order. */
export function heldDecisions(
  board: Board,
  options: Options,
  leverId: string,
): { readonly id: string; readonly option: string | null }[] {
  return board.decisions
    .filter((decision) => decision.id !== leverId)
    .map((decision) => ({
      id: decision.id,
      option: Object.hasOwn(options, decision.id) ? (options[decision.id] ?? null) : null,
    }));
}

export interface Span {
  readonly id: string;
  readonly min: number;
  readonly max: number;
  readonly span: number;
}

/**
 * How far each decision moved the riders of 100, the others held at the visitor's: max − min of
 * `totals.riders_of_100` over its rows but the flat day, gaps left out. A decision with fewer
 * than two stored rows has no span. Sorted by span, ties in board order (AC1, AC8). A decision in
 * `skipped` (a greyed D1, which does not change the visitor's day) is not compared.
 */
export function spans(
  board: Board,
  options: Options,
  dayId: string,
  days: PlayDays<CompareDay>,
  skipped: readonly string[] = [],
): Span[] {
  const found: Span[] = [];
  for (const decision of board.decisions) {
    if (skipped.includes(decision.id)) continue;
    const values = leverRows(board, options, dayId, days, null, decision.id)
      .filter((item) => item.kind !== 'flat')
      .map((item) => item.day?.totals.ridersOf100.value ?? null)
      .filter((value) => value !== null);
    if (values.length < 2) continue;
    const min = Math.min(...values);
    const max = Math.max(...values);
    found.push({ id: decision.id, min, max, span: max - min });
  }
  // A stable sort keeps board order among equal spans.
  return found.sort((a, b) => b.span - a.span);
}

/** P-2's answer: `none` or a decision id. */
export type P2Choice = string;

export const P2_NONE = 'none';

export interface P2Answer {
  /** The decision whose options span the most riders of 100 (first on the board on ties). */
  readonly winner: string;
  readonly x1: number;
  readonly x2: number;
  readonly tone: 'close' | 'else';
  readonly spans: readonly Span[];
  /**
   * Every decision whose span equals the widest, in board order (`winner` first); empty when the
   * widest span is 0, that is when no decision moved riders. More than one is a tie: the screen
   * names them all and crowns none.
   */
  readonly tied: readonly string[];
}

/** P-2's answer line values, or `null` when no decision has a span (no stored result). */
export function p2Answer(
  board: Board,
  options: Options,
  dayId: string,
  days: PlayDays<CompareDay>,
  answer: P2Choice,
  skipped: readonly string[] = [],
): P2Answer | null {
  const found = spans(board, options, dayId, days, skipped);
  const best = found[0];
  if (best === undefined) return null;
  const tied =
    best.span === 0 ? [] : found.filter((item) => item.span === best.span).map((item) => item.id);
  const close = best.span === 0 ? answer === P2_NONE : tied.includes(answer);
  return {
    winner: best.id,
    x1: best.min,
    x2: best.max,
    tone: close ? 'close' : 'else',
    spans: found,
    tied,
  };
}

const CENTS = 100;

function sameFigure(a: Figure, b: Figure, scale: number): boolean {
  if (a.value === null || b.value === null) return false;
  return Math.round(a.value * scale) === Math.round(b.value * scale);
}

/**
 * Two stored days give the same day: equal riders of 100 and shares by mode, the same till in
 * whole francs and the same mean bike price at two decimals (the display precisions).
 */
export function sameDay(a: CompareDay, b: CompareDay): boolean {
  const x = a.totals;
  const y = b.totals;
  return (
    sameFigure(x.ridersOf100, y.ridersOf100, 1) &&
    sameFigure(x.shareOf100.ptBike, y.shareOf100.ptBike, 1) &&
    sameFigure(x.shareOf100.ptOnly, y.shareOf100.ptOnly, 1) &&
    sameFigure(x.shareOf100.car, y.shareOf100.car, 1) &&
    sameFigure(x.tillChf, y.tillChf, 1) &&
    sameFigure(x.meanBikePriceChf, y.meanBikePriceChf, CENTS)
  );
}

export type R2Variant =
  | { readonly kind: 'default' }
  /** Two options of the lever give the same day: the first such pair in board order (G-44). */
  | { readonly kind: 'same'; readonly a: string; readonly b: string };

/** R-2's variant for a lever's rows: `same` only from stored equality. */
export function r2Variant(board: Board, leverId: string, rows: readonly CompareRow[]): R2Variant {
  const lever = board.decisions.find((decision) => decision.id === leverId);
  if (lever === undefined) return { kind: 'default' };
  const byOption = new Map(
    rows
      .filter((item) => item.kind !== 'flat' && item.optionId !== null && item.day !== null)
      .map((item) => [item.optionId, item.day]),
  );
  const ids = lever.options.map((option) => option.id).filter((id) => byOption.has(id));
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = ids[i];
      const b = ids[j];
      const dayA = a === undefined ? undefined : byOption.get(a);
      const dayB = b === undefined ? undefined : byOption.get(b);
      if (
        a !== undefined &&
        b !== undefined &&
        dayA != null &&
        dayB != null &&
        sameDay(dayA, dayB)
      ) {
        return { kind: 'same', a, b };
      }
    }
  }
  return { kind: 'default' };
}

/**
 * R-2 D2's Play clause: the options of the D2 rows with the highest stored till, in board order.
 * Tills are compared in whole francs, as shown: several options is a tie, none no stored row.
 */
export function d2Research(board: Board, leverId: string, rows: readonly CompareRow[]): string[] {
  const lever = board.decisions.find((decision) => decision.id === leverId);
  if (lever === undefined) return [];
  const tills = lever.options.flatMap((option) => {
    const found = rows.find((item) => item.kind !== 'flat' && item.optionId === option.id);
    const till = found?.day?.totals.tillChf.value ?? null;
    return till === null ? [] : [{ id: option.id, till: Math.round(till) }];
  });
  const most = Math.max(...tills.map((item) => item.till));
  return tills.filter((item) => item.till === most).map((item) => item.id);
}

/** The trips of the traveller stop's pair at its time in one day, `null` when not stored. */
export function travellerTrips(
  pairs: PlayPairsRecord,
  dayId: string | null,
  time: string,
): readonly PairOfferRecord[] | null {
  const { days } = pairs.traveller;
  const day = dayId !== null && Object.hasOwn(days, dayId) ? days[dayId] : undefined;
  if (day === undefined || !Object.hasOwn(day, time)) return null;
  return day[time] ?? null;
}

export interface AddedBikes {
  readonly n: number | null;
  readonly m: number | null;
  readonly figure: Figure;
}

/** The bikes a D5 day actually added and those that would not fit, `null` off such a day (AC5). */
export function moreBikes(day: { readonly moreBikes: MoreBikes | null } | null): AddedBikes | null {
  const more = day?.moreBikes ?? null;
  if (more === null) return null;
  return { n: more.added.value, m: more.notFit.value, figure: more.added };
}

/** The "What if the city…" cards: each extra day of kind `city_card`, in manifest order. */
export function cityCards(manifest: Pick<PlayManifestRecord, 'extraDays'>): PlayExtraDay[] {
  return manifest.extraDays.filter((extra) => extra.kind === 'city_card');
}

/** The reference day's extra entry (its `label_key`), `null` when the manifest lists none. */
export function referenceExtra(
  manifest: Pick<PlayManifestRecord, 'extraDays' | 'referenceDayId'>,
): PlayExtraDay | null {
  return manifest.extraDays.find((extra) => extra.id === manifest.referenceDayId) ?? null;
}

/**
 * The bundle of the other scenario that pairs with the bundle on screen, `null` when the index
 * lists none (AC-10). From scenario 1 (or no scenario): the scenario-2 entry whose `pairsWith`
 * names it; from scenario 2: the scenario-1 entry its `pairsWith` names. Either way only on the
 * same board (`boardHash`) and the same data.
 */
export function scenarioPartner(
  bundles: readonly PlayIndexEntry[],
  onScreen: PlayIndexEntry,
): PlayIndexEntry | null {
  const sameBoard = (entry: PlayIndexEntry) =>
    entry.boardHash === onScreen.boardHash && entry.data === onScreen.data;
  // The board is part of the match, so that an entry on another board does not hide the pair.
  const found =
    onScreen.scenario === 2
      ? bundles.find(
          (entry) => entry.id === onScreen.pairsWith && entry.scenario !== 2 && sameBoard(entry),
        )
      : bundles.find(
          (entry) => entry.scenario === 2 && entry.pairsWith === onScreen.id && sameBoard(entry),
        );
  return found ?? null;
}

/**
 * The scenario-2 bundle that pairs with the scenario-1 bundle on screen, `null` otherwise: the
 * integrated-ticket card and S-7's "Play again with an integrated ticket" show only then.
 */
export function integratedTicketBundle(
  bundles: readonly PlayIndexEntry[],
  bundleId: string,
): PlayIndexEntry | null {
  const onScreen = bundles.find((entry) => entry.id === bundleId);
  if (onScreen === undefined || onScreen.scenario === 2) return null;
  return scenarioPartner(bundles, onScreen);
}

/** A day of Go deeper: the flat day, the visitor's day, or a cell one decision away. */
export interface DeeperDay<D extends CompareDay = CompareDay> {
  readonly kind: 'flat' | 'yours' | 'option';
  /** The decision the day differs by, on `option`. */
  readonly decisionId: string | null;
  readonly optionId: string | null;
  readonly dayId: string;
  readonly day: D;
}

/**
 * The days of the riders-against-profit picture: the flat day, the visitor's day and every
 * stored cell that differs from the visitor's in exactly one decision; one entry per day id. A
 * decision in `skipped` (a greyed D1) gives no day.
 */
export function deeperDots<D extends CompareDay>(
  board: Board,
  options: Options,
  dayId: string,
  days: PlayDays<D>,
  flatDayId: string | null,
  skipped: readonly string[] = [],
): DeeperDay<D>[] {
  const found: DeeperDay<D>[] = [];
  const seen = new Set<string>();
  const add = (entry: Omit<DeeperDay<D>, 'day'> & { readonly day: D | null }) => {
    if (entry.day === null || seen.has(entry.dayId)) return;
    seen.add(entry.dayId);
    found.push({ ...entry, day: entry.day });
  };
  if (flatDayId !== null) {
    add({
      kind: 'flat',
      decisionId: null,
      optionId: null,
      dayId: flatDayId,
      day: stored(days, flatDayId),
    });
  }
  add({ kind: 'yours', decisionId: null, optionId: null, dayId, day: stored(days, dayId) });
  for (const decision of board.decisions) {
    if (skipped.includes(decision.id)) continue;
    for (const item of leverRows(board, options, dayId, days, null, decision.id)) {
      if (item.kind !== 'option' || item.dayId === null) continue;
      add({
        kind: 'option',
        decisionId: decision.id,
        optionId: item.optionId,
        dayId: item.dayId,
        day: item.day,
      });
    }
  }
  return found;
}

export interface Extremes<D extends CompareDay = CompareDay> {
  readonly riders: DeeperDay<D>;
  readonly profit: DeeperDay<D>;
  /** Every day with as many riders of 100 as `riders`, itself first: more than one is a tie. */
  readonly ridersTied: readonly DeeperDay<D>[];
  /** Every day with the same profit as `profit` in whole francs, itself first. */
  readonly profitTied: readonly DeeperDay<D>[];
}

/** The day with the most riders of 100 and the day with the most profit, first on ties. */
export function extremes<D extends CompareDay>(dots: readonly DeeperDay<D>[]): Extremes<D> | null {
  let riders: DeeperDay<D> | null = null;
  let profit: DeeperDay<D> | null = null;
  for (const dot of dots) {
    const r = dot.day.totals.ridersOf100.value;
    const p = dot.day.totals.tillChf.value;
    if (r !== null && (riders === null || r > (riders.day.totals.ridersOf100.value ?? -Infinity))) {
      riders = dot;
    }
    if (p !== null && (profit === null || p > (profit.day.totals.tillChf.value ?? -Infinity))) {
      profit = dot;
    }
  }
  if (riders === null || profit === null) return null;
  const mostRiders = riders.day.totals.ridersOf100.value;
  const mostProfit = Math.round(profit.day.totals.tillChf.value ?? 0);
  return {
    riders,
    profit,
    ridersTied: dots.filter((dot) => dot.day.totals.ridersOf100.value === mostRiders),
    profitTied: dots.filter((dot) => {
      const till = dot.day.totals.tillChf.value;
      return till !== null && Math.round(till) === mostProfit;
    }),
  };
}

/**
 * Whether the picture shows riders against profit (C-6): no day is both among those with the
 * most riders and among those with the most profit.
 */
export function ridersAgainstProfit(ends: Extremes | null): boolean {
  if (ends === null) return false;
  return !ends.ridersTied.some((day) => ends.profitTied.some((other) => other.dayId === day.dayId));
}

/**
 * The days that have both the most riders of 100 and the most profit, ties included, in the
 * picture's order; none when riders and profit are on different days (T-S6 is chosen from it).
 */
export function daysWithBoth<D extends CompareDay>(ends: Extremes<D> | null): DeeperDay<D>[] {
  if (ends === null) return [];
  return ends.ridersTied.filter((day) =>
    ends.profitTied.some((other) => other.dayId === day.dayId),
  );
}

/**
 * Both days are stored and neither has a traveller of 100 in a car: a difference between them
 * cannot be travellers leaving the car (the parking card, fix list item 16).
 */
export function nobodyDrives(a: CompareDay | null, b: CompareDay | null): boolean {
  if (a === null || b === null) return false;
  return a.totals.shareOf100.car.value === 0 && b.totals.shareOf100.car.value === 0;
}

/** A row of the Advanced view: a day of Go deeper, the reference day or a city card's day. */
export type DeeperRow<D extends CompareDay = CompareDay> =
  | DeeperDay<D>
  | {
      readonly kind: 'reference' | 'city';
      readonly decisionId: null;
      readonly optionId: null;
      readonly dayId: string;
      readonly day: D | null;
      readonly labelKey: string | null;
    };

/** The full table (XD-5): the days of the picture, then the reference day and each city card. */
export function deeperTable<D extends CompareDay>(
  dots: readonly DeeperDay<D>[],
  manifest: Pick<PlayManifestRecord, 'extraDays' | 'referenceDayId'>,
  days: PlayDays<D>,
): DeeperRow<D>[] {
  const reference = referenceExtra(manifest);
  return [
    ...dots,
    {
      kind: 'reference',
      decisionId: null,
      optionId: null,
      dayId: manifest.referenceDayId,
      day: stored(days, manifest.referenceDayId),
      labelKey: reference?.labelKey ?? null,
    },
    ...cityCards(manifest).map((card) => ({
      kind: 'city' as const,
      decisionId: null,
      optionId: null,
      dayId: card.id,
      day: stored(days, card.id),
      labelKey: card.labelKey,
    })),
  ];
}

/** A stored day by id, `null` when `days.json` does not hold it. */
export function storedDay<D extends PlayDay>(days: PlayDays<D>, dayId: string | null): D | null {
  return stored(days, dayId);
}
