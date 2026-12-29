// What S-7 "What it means" reads of the bundle (story p3-6): who pays more or less per starting
// place from `who-pays.json` for the visitor's own day, P-3's result and tone, limit (b), which
// research sentences Play saw, and the ticket's "The day" cells. Every value is a stored figure;
// sums, sorts and signs are the demonstrator's reading of them. A missing day is not separable and
// a missing figure is a gap, never a zero claim (PI-5). Text-free: presentation fills its keys.
import type { Board, Figure, HubPays, PlayWhoPays, WhoPaysDay } from './play-bundle';
import { d2Research, sameDay, type CompareDay, type CompareRow } from './play-compare';
import { roundedSign } from './play-end-of-day';

/** The starting places shown: the five with the most bike riders (mockup p3-6). */
export const TOP_PLACES = 5;

/** The lowest price at which the research found the most profit (report p. 24, claim C-4). */
export const REPORT_C4_FLOOR_CHF = 0.5;

/**
 * The one period the research's Geneva numbers cover, `HHMM` (T-3, GAME-DESIGN § 8): a fixed claim of
 * the report, not a step of the bundle.
 */
export const REPORT_PERIOD = { from: '0800', to: '1000' } as const;

/** The closing poll's choices, CHF (choices, not figures). */
export const POLL_CHF: readonly number[] = [0, 1, 8];

/** The decision of the board that sets what a rider is worth (D1). */
const WORTH_DECISION = 'd1';

/**
 * The closing poll's choices: the worths of a rider the board offered at D1, so the poll asks
 * about the values the visitor played with; its fixed choices on a board without that decision.
 */
export function pollChoices(board: Board): readonly number[] {
  const worth = board.decisions.find((decision) => decision.id === WORTH_DECISION);
  const values = worth?.options.map((option) => option.value) ?? [];
  return values.length === 0 ? POLL_CHF : values;
}

/** P-3's answers (GAME-DESIGN § 8). */
export type P3Answer = 'nobody' | 'some' | 'everyone';

export const P3_ANSWERS: readonly P3Answer[] = ['nobody', 'some', 'everyone'];

export function isP3Answer(value: unknown): value is P3Answer {
  return P3_ANSWERS.some((answer) => answer === value);
}

const NOT_SEPARABLE: WhoPaysDay = { kind: 'not_separable' };

/** The visitor's day of `who-pays.json`; a day the file does not hold reads as not separable. */
export function whoPaysDay(whoPays: PlayWhoPays, dayId: string): WhoPaysDay {
  if (!Object.hasOwn(whoPays.days, dayId)) return NOT_SEPARABLE;
  return whoPays.days[dayId] ?? NOT_SEPARABLE;
}

export type HubsDay = Extract<WhoPaysDay, { kind: 'hubs' }>;

export interface Place {
  readonly id: string;
  readonly name: string;
  readonly more: number | null;
  readonly less: number | null;
  /** `more + less`, `null` on a gap. */
  readonly riders: number | null;
  readonly mean: number | null;
  readonly hub: HubPays;
}

export interface Places {
  readonly rows: readonly Place[];
  /** Over the rows shown; `null` when a shown figure is missing. */
  readonly more: number | null;
  readonly less: number | null;
  readonly riders: number | null;
}

function total(values: readonly (number | null)[]): number | null {
  return values.every((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + value, 0)
    : null;
}

/**
 * The hubs of the visitor's day sorted by riders (`pay_more + pay_less`), most first, ties by hub
 * id, a hub with a missing figure last; at most `top` shown, with their sums.
 */
export function places(day: HubsDay, top = TOP_PLACES): Places {
  const all: Place[] = Object.entries(day.hubs).map(([id, hub]) => {
    const more = hub.payMore.value;
    const less = hub.payLess.value;
    return {
      id,
      name: hub.name,
      more,
      less,
      riders: more === null || less === null ? null : more + less,
      mean: hub.meanDiffVsFlatChf.value,
      hub,
    };
  });
  all.sort((a, b) => {
    if (a.riders === null || b.riders === null) {
      if (a.riders !== b.riders) return a.riders === null ? 1 : -1;
    } else if (a.riders !== b.riders) {
      return b.riders - a.riders;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const rows = all.slice(0, top);
  return {
    rows,
    more: total(rows.map((row) => row.more)),
    less: total(rows.map((row) => row.less)),
    riders: total(rows.map((row) => row.riders)),
  };
}

/** What the simulation gives for P-3 over the places shown; `null` with no answer to give. */
export function p3Result(found: Places): P3Answer | null {
  const { more, less } = found;
  if (more === null || less === null) return null;
  if (more === 0 && less > 0) return 'nobody';
  if (less === 0 && more > 0) return 'everyone';
  if (more > 0 && less > 0) return 'some';
  return null;
}

/**
 * What the simulation gives for P-3 over every hub of the visitor's day, not only the places
 * shown: the question is about the day, and limit (b) counts every hub too.
 */
export function p3DayResult(day: HubsDay): P3Answer | null {
  return p3Result(places(day, Number.POSITIVE_INFINITY));
}

/** P-3's tone: close when the answer equals the result. */
export function p3Tone(answer: P3Answer, result: P3Answer | null): 'close' | 'else' | null {
  if (result === null) return null;
  return answer === result ? 'close' : 'else';
}

const PRICE_DIGITS = 2;

/** The shown places whose stored mean is above and below the flat price at CHF precision. */
export function placeSigns(found: Places): { more: Place[]; less: Place[] } {
  const sign = (row: Place) => (row.mean === null ? 0 : roundedSign(row.mean, PRICE_DIGITS));
  return {
    more: found.rows.filter((row) => sign(row) > 0),
    less: found.rows.filter((row) => sign(row) < 0),
  };
}

/** Limit (b) "Not everyone pays less": a separable day where some, from any hub, pay more. */
export function limitB(day: WhoPaysDay): boolean {
  if (day.kind !== 'hubs') return false;
  const more = total(Object.values(day.hubs).map((hub) => hub.payMore.value));
  return more !== null && more > 0;
}

const D2 = 'd2';
const D4 = 'd4';

/**
 * C-4 is seen in Play when the D2 rows of the visitor's day (other decisions held) give the most
 * profit at the option whose value is the report's floor.
 */
export function c4Seen(board: Board, rows: readonly CompareRow[]): boolean {
  const lever = board.decisions.find((decision) => decision.id === D2);
  if (lever === undefined) return false;
  const best = d2Research(board, D2, rows);
  // A tie crowns no option: the report's floor is seen only when it alone earns the most.
  const option = best.length === 1 ? lever.options.find((item) => item.id === best[0]) : undefined;
  return option?.value === REPORT_C4_FLOOR_CHF;
}

/**
 * C-3 ("free rides bring the most riders; a higher lowest price brings fewer") is seen in Play
 * when, on the D2 rows of the visitor's day, no option has more riders of 100 than the lowest
 * floor and the highest floor has fewer than the lowest.
 */
export function c3Seen(board: Board, rows: readonly CompareRow[]): boolean {
  const lever = board.decisions.find((decision) => decision.id === D2);
  if (lever === undefined) return false;
  const stored = lever.options.flatMap((option) => {
    const found = rows.find((item) => item.kind !== 'flat' && item.optionId === option.id);
    const riders = found?.day?.totals.ridersOf100.value ?? null;
    return riders === null ? [] : [{ floor: option.value, riders }];
  });
  if (stored.length < 2) return false;
  const byFloor = [...stored].sort((a, b) => a.floor - b.floor);
  const lowest = byFloor[0];
  const highest = byFloor[byFloor.length - 1];
  if (lowest === undefined || highest === undefined) return false;
  return stored.every((item) => item.riders <= lowest.riders) && highest.riders < lowest.riders;
}

/** The menu line is seen when D4 is on the board and its stored rows do not all give one day. */
export function menuSeen(board: Board, rows: readonly CompareRow[]): boolean {
  if (!board.decisions.some((decision) => decision.id === D4)) return false;
  const stored = rows
    .filter((row) => row.kind !== 'flat')
    .map((row) => row.day)
    .filter((item): item is CompareDay => item !== null);
  const first = stored[0];
  if (first === undefined || stored.length < 2) return false;
  return stored.some((item) => !sameDay(item, first));
}

/** The research sentences by id: C-1 … C-8 and the menu line. */
export type ClaimId = 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'menu';

export interface ResearchGroups {
  readonly seen: readonly ClaimId[];
  readonly notShown: readonly ClaimId[];
  readonly open: readonly ClaimId[];
}

/** Which research sentences the visitor's stored days show (each read from the bundle). */
export interface SeenClaims {
  /** C-1: the visitor's day has more riders of 100 than its flat day. */
  readonly c1: boolean;
  /** C-6: no day of the picture has both the most riders and the most profit. */
  readonly c6: boolean;
  readonly c3: boolean;
  readonly c4: boolean;
  readonly menu: boolean;
}

/**
 * The three groups of "What the research found". A sentence stands under "Seen in Play" only
 * when the stored days of the visitor's play show it; otherwise it moves under "In the report,
 * not shown in Play". No sentence is seen by default.
 */
export function researchGroups(seen: SeenClaims): ResearchGroups {
  const shown = (id: 'c1' | 'c6' | 'c3' | 'c4' | 'menu') => (seen[id] ? [id] : []);
  const hidden = (id: 'c1' | 'c6' | 'c3' | 'c4' | 'menu') => (seen[id] ? [] : [id]);
  return {
    seen: [...shown('c1'), ...shown('c6'), ...shown('c3'), ...shown('c4'), ...shown('menu')],
    notShown: [
      ...hidden('c1'),
      ...hidden('c6'),
      ...hidden('c3'),
      'c2',
      ...hidden('c4'),
      'c7',
      'c5',
      ...hidden('menu'),
    ],
    open: ['c8'],
  };
}

export interface TicketCell {
  readonly optionId: string;
  readonly riders: number | null;
  readonly till: number | null;
  /** The option gives the same day as the visitor's (display precisions). */
  readonly same: boolean;
  /** No stored day for the option. */
  readonly missing: boolean;
}

export interface TicketCells {
  readonly options: readonly TicketCell[];
  readonly yours: { readonly riders: number | null; readonly till: number | null } | null;
}

const value = (figure: Figure) => figure.value;

/** The ticket's "The day" for one decision: its other options from S-6's lever rows. */
export function ticketDayCells(rows: readonly CompareRow[]): TicketCells {
  const yoursDay = rows.find((row) => row.kind === 'yours')?.day ?? null;
  return {
    options: rows.flatMap((row) => {
      if (row.kind !== 'option' || row.optionId === null) return [];
      const day = row.day;
      return [
        {
          optionId: row.optionId,
          riders: day === null ? null : value(day.totals.ridersOf100),
          till: day === null ? null : value(day.totals.tillChf),
          same: day !== null && yoursDay !== null && sameDay(day, yoursDay),
          missing: day === null,
        },
      ];
    }),
    yours:
      yoursDay === null
        ? null
        : { riders: value(yoursDay.totals.ridersOf100), till: value(yoursDay.totals.tillChf) },
  };
}
