// The operator's board (S-4): which decisions are shown and in which order, when D1 is greyed,
// and which stored day the visitor's decisions open. Every id is read from `manifest.board`
// (PA-16); the day id is always the cell's own, never built from the decisions.
import type { Board, BoardCell, BoardDecision } from './play-bundle';

/** The drawn order of the board's decisions; any other decision follows in manifest order. */
export const DRAWN_ORDER: readonly string[] = ['d2', 'd1', 'd3', 'd4', 'd5'];

/**
 * The D1 option a greyed D1 resolves to (lead session, 2026-12-28): "CHF 0 (never under cost)",
 * the only option that is true of a day whose lowest price is not below a ride's cost.
 */
export const GREYED_D1_OPTION = '0';

const D1 = 'd1';
const D2 = 'd2';

function rank(id: string): number {
  const at = DRAWN_ORDER.indexOf(id);
  return at === -1 ? DRAWN_ORDER.length : at;
}

/** The decisions of the board in drawn order: D2, D1, D3, D4, D5, then any other. */
export function shownDecisions(board: Board): BoardDecision[] {
  return board.decisions
    .map((decision, at) => ({ decision, at }))
    .sort((a, b) => rank(a.decision.id) - rank(b.decision.id) || a.at - b.at)
    .map(({ decision }) => decision);
}

function chosen(decisions: Readonly<Record<string, string>>, id: string): string | undefined {
  return Object.hasOwn(decisions, id) ? decisions[id] : undefined;
}

/**
 * D1 is greyed when the lowest price chosen at D2 is not below the cost of a ride: no ride is
 * then sold under its cost, so D1 does not change the day (G-44).
 */
export function isD1Greyed(
  board: Board,
  decisions: Readonly<Record<string, string>>,
  rideCost: number | null,
): boolean {
  if (rideCost === null || !board.decisions.some((item) => item.id === D1)) return false;
  const d2 = board.decisions.find((item) => item.id === D2);
  const option = d2?.options.find((item) => item.id === chosen(decisions, D2));
  return option !== undefined && option.value >= rideCost;
}

/**
 * The decisions that do not change the visitor's day (a greyed D1): S-6 leaves them out of P-2,
 * of "Compare by" and of Go deeper, as S-4 said they have no effect.
 */
export function greyedDecisions(
  board: Board,
  decisions: Readonly<Record<string, string>>,
  rideCost: number | null,
): string[] {
  return isD1Greyed(board, decisions, rideCost) ? [D1] : [];
}

/**
 * The option of every decision of the board, or `null` while one that is not greyed has none.
 * A greyed D1 takes `GREYED_D1_OPTION`; a D1 choice kept in the progress is not used then.
 */
export function resolveOptions(
  board: Board,
  decisions: Readonly<Record<string, string>>,
  rideCost: number | null,
): Record<string, string> | null {
  const greyed = isD1Greyed(board, decisions, rideCost);
  const resolved: Record<string, string> = {};
  for (const decision of board.decisions) {
    if (greyed && decision.id === D1) {
      resolved[D1] = GREYED_D1_OPTION;
      continue;
    }
    const option = chosen(decisions, decision.id);
    if (option === undefined || !decision.options.some((item) => item.id === option)) return null;
    resolved[decision.id] = option;
  }
  return resolved;
}

/**
 * The cell of `manifest.board.cells` with exactly these options, or `null` when the board has
 * none (an option the board does not offer has none either).
 */
export function cellFor(
  board: Board,
  resolved: Readonly<Record<string, string>>,
): BoardCell | null {
  const ids = Object.keys(resolved);
  const offered = ids.every((id) =>
    board.decisions.some(
      (decision) =>
        decision.id === id && decision.options.some((option) => option.id === resolved[id]),
    ),
  );
  if (!offered) return null;
  return (
    board.cells.find(
      (cell) =>
        Object.keys(cell.options).length === ids.length &&
        ids.every((id) => Object.hasOwn(cell.options, id) && cell.options[id] === resolved[id]),
    ) ?? null
  );
}

export type BoardState =
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'missing-cell' }
  | { readonly kind: 'ready'; readonly dayId: string };

/**
 * Whether "Start the day →" may open the day: every shown decision has an effective option, the
 * combination has a stored cell, and P-1 is answered; `dayId` is the cell's.
 */
export function boardState(
  board: Board,
  decisions: Readonly<Record<string, string>>,
  p1: number | string | undefined,
  rideCost: number | null,
): BoardState {
  const resolved = resolveOptions(board, decisions, rideCost);
  if (resolved === null) return { kind: 'incomplete' };
  const cell = cellFor(board, resolved);
  if (cell === null) return { kind: 'missing-cell' };
  if (typeof p1 !== 'number') return { kind: 'incomplete' };
  return { kind: 'ready', dayId: cell.dayId };
}

export interface PlanEntry {
  readonly id: string;
  /** The option the visitor chose, `null` until chosen and on a greyed D1. */
  readonly option: string | null;
  readonly greyed: boolean;
}

/** "Your plan" and the ticket: one entry per shown decision, in drawn order. */
export function planEntries(
  board: Board,
  decisions: Readonly<Record<string, string>>,
  rideCost: number | null,
): PlanEntry[] {
  const greyed = isD1Greyed(board, decisions, rideCost);
  return shownDecisions(board).map((decision) => {
    if (greyed && decision.id === D1) return { id: decision.id, option: null, greyed: true };
    return { id: decision.id, option: chosen(decisions, decision.id) ?? null, greyed: false };
  });
}
