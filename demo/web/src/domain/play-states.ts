import type { Board, Figure, PlayDays } from './play-bundle';

const STEP_TIME = /^(\d{2})(\d{2})$/;

/** The clock time of a manifest step: `0800` → `08:00` (PI-6: the step names its own time). */
export function clockTime(step: string): string {
  const match = STEP_TIME.exec(step);
  return match === null ? step : `${match[1] ?? ''}:${match[2] ?? ''}`;
}

/**
 * One value per step of the manifest, in its order. A step with no stored value is `null`, a gap
 * on every line, never 0 (PI-5, XD-8).
 */
export function stepSeries(
  steps: readonly string[],
  byStep: Readonly<Record<string, number | null>>,
): (number | null)[] {
  return steps.map((step) => (Object.hasOwn(byStep, step) ? (byStep[step] ?? null) : null));
}

/** The state of a load of the bundle: `failed` names the files that did not load. */
export type PlayLoadState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly value: T }
  | { readonly kind: 'failed'; readonly files: readonly string[] };

export function failedFiles<T>(state: PlayLoadState<T>): readonly string[] {
  return state.kind === 'failed' ? state.files : [];
}

/** What the ticket shows per decision of the board, in board order: the option taken or none. */
export interface TicketDecision {
  readonly id: string;
  readonly option: string | null;
}

export function ticketDecisions(
  board: Board,
  decisions: Readonly<Record<string, string>>,
): TicketDecision[] {
  return board.decisions.map((decision) => ({
    id: decision.id,
    option: Object.hasOwn(decisions, decision.id) ? (decisions[decision.id] ?? null) : null,
  }));
}

/**
 * A simulation figure of the flat day the reference day is compared with: its producer and rule
 * name the simulation on the ticket's pill. `null` when the bundle stores none.
 */
export function flatDaySimulation(days: PlayDays, referenceDayId: string): Figure | null {
  const reference = Object.hasOwn(days.days, referenceDayId)
    ? days.days[referenceDayId]
    : undefined;
  const flatId = reference?.flatDayId ?? null;
  const flat = flatId !== null && Object.hasOwn(days.days, flatId) ? days.days[flatId] : undefined;
  const step = flat?.steps.find((item) => item !== null);
  return step?.ridersOf100 ?? null;
}
