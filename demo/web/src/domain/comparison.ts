/** The comparison of two to four versions as L-4 reads it (`GET /api/v1/comparisons`). */
import type { OptionalNumber } from './day';
import type { ResultNumber } from './pricing-result';
import type { PricingOrigin } from './pricing-version';

export const MIN_COMPARED = 2;
export const MAX_COMPARED = 4;

export interface ComparedSimulation {
  readonly priceScheme: 'model_prices' | 'flat';
  readonly ruleCurrent: boolean;
  readonly ruleVersion: number;
}

/** A point of a version's day line: `priced` with its mean (null over no ride), else a break. */
export type DayLineState = 'priced' | 'not_priced' | 'not_summarised';

export interface DayLinePoint {
  /** `HHMM`. */
  readonly slot: string;
  readonly isLast: boolean;
  readonly state: DayLineState;
  /** At a `priced` point, the slot's mean bike price; null at the others. */
  readonly meanBikePrice: OptionalNumber | null;
}

export interface ComparedVersion {
  /** `{instance version}.{letter}`. */
  readonly id: string;
  readonly letter: string;
  readonly name: string;
  readonly origin: PricingOrigin;
  /** The version's date (`YYYY-MM-DD`); null when it has none. */
  readonly date: string | null;
  /** Minutes between two slots of its day. */
  readonly every: number;
  readonly goals: Readonly<Record<string, ResultNumber>>;
  /** Whether the time compared is a slot of its day. */
  readonly slotPresent: boolean;
  /** Whether that slot is priced; null when the time is not a slot of its day. */
  readonly slotState: 'priced' | 'not_priced' | null;
  /** That slot's demand level in percent; null when the time is not a slot of its day. */
  readonly levelPercent: number | null;
  /** The latest priced slot before and the earliest after the time compared, `HHMM`. */
  readonly nearestSlots: { readonly before: string | null; readonly after: string | null };
  /** Every slot of its day, in order. */
  readonly dayLine: readonly DayLinePoint[];
  /** The id of the flat column the version is simulated with; null when not priced at the slot. */
  readonly flatReference: string | null;
  /** The package commit the version's solve ran with; null when it was not recorded. */
  readonly packageCommit: string | null;
  /** Null when not priced at the slot. */
  readonly packageFingerprint: string | null;
  /** Empty when not priced at the slot. */
  readonly simulations: readonly ComparedSimulation[];
  /** Null when not priced at the slot. */
  readonly solveKey: string | null;
}

export interface FlatReference {
  readonly id: string;
  /** The versions the column serves, in letter order. */
  readonly letters: readonly string[];
  readonly flatPrice: number;
  readonly fare: number;
  readonly parkingFee: number;
  readonly costBike: number;
  readonly ruleCurrent: boolean;
  readonly ruleVersion: number;
}

export type GroupName = 'simulated' | 'model' | 'derived' | 'goals_that_differ' | 'solver';

export interface ComparisonRow {
  readonly key: string;
  /** Per version letter; null when the version has no value. */
  readonly values: Readonly<Record<string, ResultNumber | null>>;
  /** Simulated group only: the model's prices minus the flat simulation. */
  readonly changes: Readonly<Record<string, ResultNumber | null>>;
  /** Simulated group only: the value per flat reference id. */
  readonly flats: Readonly<Record<string, ResultNumber | null>>;
  /** The letters holding the best value; empty when none. */
  readonly best: readonly string[];
}

export interface ComparisonGroup {
  readonly name: GroupName;
  readonly rows: readonly ComparisonRow[];
}

/** One hub pair's mean bike price and travellers in two versions (`a`, then `b`) and their difference. */
export interface PairDifference {
  readonly originHub: string;
  readonly destinationHub: string;
  readonly meanPriceA: ResultNumber;
  readonly meanPriceB: ResultNumber;
  /** `b` minus `a`. */
  readonly priceDifference: ResultNumber;
  readonly travellersA: ResultNumber;
  readonly travellersB: ResultNumber;
  readonly travellersDifference: ResultNumber;
}

/** One hub's figures in the last two versions (`a`, then `b`); null where the hub has no value. */
export interface HubDifference {
  readonly hubId: string;
  readonly meanPriceA: ResultNumber | null;
  readonly meanPriceB: ResultNumber | null;
  readonly priceDifference: ResultNumber | null;
  /** The mean bike price in `b` minus `b`'s flat price per ride. */
  readonly priceBMinusFlat: ResultNumber | null;
  readonly ridesStartingA: ResultNumber | null;
  readonly ridesStartingB: ResultNumber | null;
  readonly ridesStartingDifference: ResultNumber | null;
}

export interface Comparison {
  readonly instanceVersion: { readonly id: string; readonly name: string };
  /** The slot compared, `HHMM`, and the first version's date (null when it has none). */
  readonly slot: string;
  readonly date: string | null;
  /** True when the link named no slot and the earliest priced slot of the versions was chosen. */
  readonly slotDefaulted: boolean;
  /** Every compared version, in letter order; the table's columns are those priced at the slot. */
  readonly versions: readonly ComparedVersion[];
  readonly flatReferences: readonly FlatReference[];
  readonly groups: readonly ComparisonGroup[];
  readonly identicalSolves: readonly (readonly string[])[];
  /**
   * The hub pairs, largest absolute price difference first, between the last two versions priced
   * at the slot; `a` and `b` null together (and no pairs) when fewer than two are.
   */
  readonly pairDifferences: {
    readonly a: string | null;
    readonly b: string | null;
    readonly pairs: readonly PairDifference[];
  };
  readonly hubDifferences: readonly HubDifference[];
}

export type ComparisonColumn =
  | { readonly kind: 'flat'; readonly reference: FlatReference }
  | { readonly kind: 'version'; readonly version: ComparedVersion };

/** The versions priced at the slot compared, in letter order: the table's. */
export function pricedVersions(comparison: Comparison): readonly ComparedVersion[] {
  return comparison.versions.filter((version) => version.slotState === 'priced');
}

/** The versions without a column at the slot (no slot there, or not priced), in letter order. */
export function versionsWithoutSlot(comparison: Comparison): readonly ComparedVersion[] {
  return comparison.versions.filter((version) => version.slotState !== 'priced');
}

/**
 * Each flat column first, then the versions it serves (letter order); columns in the order of
 * their first version. Only the versions priced at the slot have a column.
 */
export function comparisonColumns(comparison: Comparison): readonly ComparisonColumn[] {
  const priced = pricedVersions(comparison);
  return comparison.flatReferences.flatMap((reference) => [
    { kind: 'flat' as const, reference },
    ...priced
      .filter((version) => version.flatReference === reference.id)
      .map((version) => ({ kind: 'version' as const, version })),
  ]);
}

/**
 * The letters ticked when L-4 opens: the first four finished letters in letter order; the letter open
 * on L-3 takes the fourth place when it is not among them.
 */
export function initialLetters(
  finished: readonly string[],
  open: string | null,
): readonly string[] {
  const sorted = [...finished].sort();
  const first = sorted.slice(0, MAX_COMPARED);
  if (open === null || first.includes(open) || !sorted.includes(open)) return first;
  return [...first.slice(0, MAX_COMPARED - 1), open].sort();
}

/** The older rule of a compared version: the rule version of its first simulation that is not current. */
export function olderRuleOf(version: ComparedVersion): number | null {
  const older = version.simulations.find((item) => !item.ruleCurrent);
  return older === undefined ? null : older.ruleVersion;
}

/** The characters of a package fingerprint the screens show. */
export const SOURCE_HASH_LENGTH = 8;

/**
 * The distinct package fingerprints of the compared versions, in letter order, eight characters
 * each. A version without one (not priced at the slot) is left out. The commit is not read: the
 * fingerprint covers it, and two solves of one commit can have run different sources.
 */
export function packageSourceHashes(comparison: Comparison): readonly string[] {
  const found: string[] = [];
  for (const version of comparison.versions) {
    const fingerprint = version.packageFingerprint;
    if (fingerprint !== null && fingerprint !== '' && !found.includes(fingerprint)) {
      found.push(fingerprint);
    }
  }
  return found.map((fingerprint) => fingerprint.slice(0, SOURCE_HASH_LENGTH));
}

export const TOP_PAIRS = 10;

/** The hub pairs the difference table lists: the first `n` in the API's order (largest first). */
export function topPairDifferences(
  comparison: Comparison,
  n = TOP_PAIRS,
): readonly PairDifference[] {
  return comparison.pairDifferences.pairs.slice(0, n);
}

/**
 * Two versions with the same solve: the group holding both compared versions `a` and `b`
 * (`coversAB`), else the first two letters of the first group; null when no versions share a solve.
 */
export function identicalPair(
  comparison: Comparison,
): { readonly letters: readonly [string, string]; readonly coversAB: boolean } | null {
  const { a, b } = comparison.pairDifferences;
  if (a !== null && b !== null) {
    const both = comparison.identicalSolves.find((group) => group.includes(a) && group.includes(b));
    if (both !== undefined) return { letters: [a, b], coversAB: true };
  }
  const first = comparison.identicalSolves.find((group) => group.length >= 2);
  const [x, y] = first ?? [];
  return x === undefined || y === undefined ? null : { letters: [x, y], coversAB: false };
}
