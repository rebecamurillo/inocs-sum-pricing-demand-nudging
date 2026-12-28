import { cellFor, resolveOptions } from './play-board';
import type { Board } from './play-bundle';
import { STEP_COUNT } from './play-route';

export type PlayLang = 'en' | 'fr';

/** What a visitor has done in one bundle (PA-10). */
export interface PlayProgress {
  /** The option chosen per decision id of `manifest.board`. */
  readonly decisions: Readonly<Record<string, string>>;
  readonly predictions: Readonly<Record<string, number | string>>;
  /** The option picked by the traveller at 08:00, or `null` before the pick. */
  readonly pick0800: string | null;
  /** The furthest step reached, 0 (none) … 5. */
  readonly furthest: number;
}

/** The device's choices, kept across bundles and across "Play again". */
export interface PlayPrefs {
  readonly lang: PlayLang;
  readonly largeText: boolean;
}

export const EMPTY_PROGRESS: PlayProgress = {
  decisions: {},
  predictions: {},
  pick0800: null,
  furthest: 0,
};

export const DEFAULT_PREFS: PlayPrefs = { lang: 'en', largeText: false };

export const PREFS_KEY = 'play.v1.prefs';

/** A new bundle starts a new key (constraint 7). */
export function progressKey(bundleId: string): string {
  return `play.v1.${bundleId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decisionsOf(value: unknown, board: Board): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const result: Record<string, string> = {};
  for (const [id, option] of Object.entries(value)) {
    const decision = board.decisions.find((item) => item.id === id);
    if (typeof option !== 'string' || decision === undefined) return null;
    if (!decision.options.some((item) => item.id === option)) return null;
    result[id] = option;
  }
  return result;
}

function predictionsOf(value: unknown): Record<string, number | string> | null {
  if (!isRecord(value)) return null;
  const result: Record<string, number | string> = {};
  for (const [id, answer] of Object.entries(value)) {
    const readable =
      typeof answer === 'string' || (typeof answer === 'number' && Number.isFinite(answer));
    if (!readable) return null;
    result[id] = answer;
  }
  return result;
}

/**
 * The stored progress, or `null` when it is not the progress shape or names a decision or an
 * option `board` does not have (AC11: such progress is dropped).
 */
export function parseProgress(value: unknown, board: Board): PlayProgress | null {
  if (!isRecord(value)) return null;
  const decisions = decisionsOf(value.decisions, board);
  const predictions = predictionsOf(value.predictions);
  const pick = value.pick0800;
  const furthest = value.furthest;
  if (decisions === null || predictions === null) return null;
  if (pick !== null && typeof pick !== 'string') return null;
  if (typeof furthest !== 'number' || !Number.isInteger(furthest)) return null;
  if (furthest < 0 || furthest > STEP_COUNT) return null;
  return { decisions, predictions, pick0800: pick, furthest };
}

/** The stored preferences; each value that cannot be read keeps its default. */
export function parsePrefs(value: unknown): PlayPrefs {
  if (!isRecord(value)) return DEFAULT_PREFS;
  return {
    lang: value.lang === 'en' || value.lang === 'fr' ? value.lang : DEFAULT_PREFS.lang,
    largeText: typeof value.largeText === 'boolean' ? value.largeText : DEFAULT_PREFS.largeText,
  };
}

/** The progress once step `n` is reached: the furthest step moves forward only. */
export function reach(progress: PlayProgress, n: number): PlayProgress {
  const furthest = Math.min(STEP_COUNT, Math.max(progress.furthest, n));
  return furthest === progress.furthest ? progress : { ...progress, furthest };
}

/** S-5 "The day": a changed decision sends the visitor back there. */
const DAY_STEP = 3;
/** P-1 is asked on S-4, before the day: it is the one answer a changed decision keeps. */
const KEPT_PREDICTION = 'p1';

/**
 * The progress once a decision of the board is changed. The day that was played, the 08:00 pick
 * and every answer given after S-4 belong to the old decisions: the pick and those answers go,
 * P-1 stays, and the furthest step is at most S-5, so that the new day is played before S-6 and
 * S-7 open again. Choosing the option already chosen changes nothing.
 */
export function changeDecision(progress: PlayProgress, id: string, option: string): PlayProgress {
  if (Object.hasOwn(progress.decisions, id) && progress.decisions[id] === option) return progress;
  const kept = Object.hasOwn(progress.predictions, KEPT_PREDICTION)
    ? progress.predictions[KEPT_PREDICTION]
    : undefined;
  return {
    decisions: { ...progress.decisions, [id]: option },
    predictions: kept === undefined ? {} : { [KEPT_PREDICTION]: kept },
    pick0800: null,
    furthest: Math.min(progress.furthest, DAY_STEP),
  };
}

/**
 * The progress the scenario switch writes into the other bundle (PA-10): the decisions, the
 * predictions and the 08:00 pick as they are, the furthest step at least the step on screen.
 */
export function switchProgress(current: PlayProgress, step: number): PlayProgress {
  return {
    decisions: current.decisions,
    predictions: current.predictions,
    pick0800: current.pick0800,
    furthest: Math.min(STEP_COUNT, Math.max(current.furthest, step)),
  };
}

/**
 * Whether the visitor's decisions open a stored cell of the other bundle's board (its D1 greyed
 * by the same rule as S-4): the switch is offered only then.
 */
export function canSwitch(
  progress: PlayProgress,
  targetBoard: Board,
  rideCost: number | null,
): boolean {
  const resolved = resolveOptions(targetBoard, progress.decisions, rideCost);
  return resolved !== null && cellFor(targetBoard, resolved) !== null;
}
