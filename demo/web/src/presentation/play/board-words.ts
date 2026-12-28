import type { BoardDecision } from '../../domain/play-bundle';
import type { PlayText } from './i18n/en';

export interface OptionWords {
  readonly label: string;
  readonly short: string;
  readonly what: string;
  readonly intends: string;
  readonly risks: string;
}

/** What every decision of the board says, whatever its own facts. */
export interface DecisionWords {
  /** The decision's name on S-6: "Worth of a rider" … */
  readonly name: string;
  /** In a sentence: "the worth of a rider". */
  readonly the: string;
  /** "Other decisions held at yours": "worth of a rider {short}". */
  readonly held: string;
  readonly role: string;
  readonly why: string;
  readonly question: string;
  readonly input: string;
  readonly unit: string;
  readonly defaultValue: string;
  readonly source: string;
  readonly options: Readonly<Record<string, OptionWords>>;
}

const PREFIX = 'board.';

/** The words of a decision by its `label_key`, or `null` when the dictionary has none. */
export function decisionWords(t: PlayText, labelKey: string): DecisionWords | null {
  const key = labelKey.startsWith(PREFIX) ? labelKey.slice(PREFIX.length) : labelKey;
  return Object.hasOwn(t.board, key) ? t.board[key as keyof PlayText['board']] : null;
}

/** The words of an option, or `null`: the option id stands in for its label then. */
export function optionWords(
  t: PlayText,
  decision: BoardDecision,
  optionId: string,
): OptionWords | null {
  const options = decisionWords(t, decision.labelKey)?.options;
  return options !== undefined && Object.hasOwn(options, optionId)
    ? (options[optionId] ?? null)
    : null;
}

/** The option's short label on "Your plan" and the ticket. */
export function shortLabel(t: PlayText, decision: BoardDecision, optionId: string): string {
  return optionWords(t, decision, optionId)?.short ?? optionId;
}
