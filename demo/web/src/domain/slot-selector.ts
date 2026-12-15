/**
 * The slot selector of the top bar (UX-SPEC.md § Route, Top bar): "Tue 11 Mar 2025 · ‹ 08:00 ▾ ›"
 * on Results for full day, Results per time slot and Compare. Pure: the options, the steps of ‹
 * and ›, and the date part, read from each version's slots (`GET …/slots`, `priced`) and day.
 */
import type { PricingOrigin, PricingVersionSlot } from './pricing-version';
import { shortDate, slotTime } from './slot-text';

export const TIME_SLOT = 'Time slot';
export const PREVIOUS_SLOT = 'Previous slot';
export const NEXT_SLOT = 'Next slot';
export const NOT_PRICED_OPTION = 'not priced';

/** What the selector reads of a slot: its time, whether it is priced and whether it is the last. */
export type SelectorSlot = Pick<PricingVersionSlot, 'slot' | 'priced' | 'isLast'>;

export interface SlotOption {
  /** `HHMM`. */
  readonly slot: string;
  /** "08:00". */
  readonly time: string;
  /** A priced slot: the one kind of slot that can be chosen. */
  readonly choosable: boolean;
  /** "not priced", "departures at 18:00 only", or null. */
  readonly note: string | null;
  /** "08:00", "09:00 · not priced", "18:00 · departures at 18:00 only". */
  readonly label: string;
}

/** "departures at 18:00 only": the last slot covers its own departures only (AC-13). */
export function lastSlotNote(slot: string): string {
  return `departures at ${slotTime(slot)} only`;
}

function option(slot: string, choosable: boolean, last: boolean): SlotOption {
  const time = slotTime(slot);
  const note = !choosable ? NOT_PRICED_OPTION : last ? lastSlotNote(slot) : null;
  return { slot, time, choosable, note, label: note === null ? time : `${time} · ${note}` };
}

const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every slot of a version in time order; the last reads "· departures at {time} only" unless the
 * version is migrated (`one_period`: the § 10.1 label names it).
 */
export function slotOptions(
  slots: readonly SelectorSlot[],
  origin: PricingOrigin,
): readonly SlotOption[] {
  return [...slots]
    .sort((a, b) => byTime(a.slot, b.slot))
    .map((item) => option(item.slot, item.priced, item.isLast && origin !== 'one_period'));
}

/** The slots one compared version contributes, with its origin. */
export interface CompareVersionSlots {
  readonly origin: PricingOrigin;
  readonly slots: readonly SelectorSlot[];
}

/**
 * The union of the compared versions' slot times in time order: a time is choosable when one
 * version at least prices it; it reads as the last slot when it is the last of every version that
 * has it and none of those is migrated.
 */
export function compareSlotOptions(
  versions: readonly CompareVersionSlots[],
): readonly SlotOption[] {
  const times = [...new Set(versions.flatMap((item) => item.slots.map((slot) => slot.slot)))].sort(
    byTime,
  );
  return times.map((time) => {
    const having = versions.flatMap((version) => {
      const found = version.slots.find((item) => item.slot === time);
      return found === undefined ? [] : [{ origin: version.origin, slot: found }];
    });
    const priced = having.some((item) => item.slot.priced);
    const last = having.every((item) => item.slot.isLast && item.origin !== 'one_period');
    return option(time, priced, last);
  });
}

/** The previous and the next choosable slot around `selected`; null at an end (‹ or › off). */
export function stepTargets(
  options: readonly SlotOption[],
  selected: string | null,
): { readonly previous: string | null; readonly next: string | null } {
  if (selected === null) return { previous: null, next: null };
  const choosable = options.filter((item) => item.choosable).map((item) => item.slot);
  const before = choosable.filter((slot) => slot < selected);
  const after = choosable.filter((slot) => slot > selected);
  return { previous: before.at(-1) ?? null, next: after[0] ?? null };
}

/**
 * The slot the selector shows: the slot the view answered (its default or its not-priced
 * fallback) once its read has landed; while the read of the link's slot is pending, that slot
 * when it can be chosen, so that a second ‹ or › steps from it. A key that is no choosable slot
 * (a legacy id, a slot not priced) is never shown as such.
 */
export function shownSlot(
  answered: string | null,
  period: string | null,
  pending: boolean,
  options: readonly SlotOption[],
): string | null {
  const choosable = (slot: string | null) =>
    slot !== null && options.some((item) => item.choosable && item.slot === slot);
  if (pending && choosable(period)) return period;
  return answered;
}

/** "Tue 11 Mar 2025": the version's date; null when it has none. */
export function slotDatePart(date: string | null): string | null {
  return date === null ? null : shortDate(date);
}

/** "C and D", "C, D and E": the compared letters in letter order. */
export function lettersPart(letters: readonly string[]): string {
  const sorted = [...new Set(letters)].sort();
  if (sorted.length <= 1) return sorted.join('');
  return `${sorted.slice(0, -1).join(', ')} and ${sorted.at(-1) ?? ''}`;
}
