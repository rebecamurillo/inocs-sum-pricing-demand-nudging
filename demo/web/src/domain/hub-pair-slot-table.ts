/**
 * The hub pair × slot table of Results for full day (S-3, Advanced view): the mean bike price of
 * every candidate hub pair at every slot, from `GET …/hub-pair-slot-prices`. A table, no chart
 * (ARCHITECTURE.md § 10.1, F-63); sorted with L-3's generic `sortRows` and `nextSort`.
 */
import type { OptionalNumber } from './day';
import { NOT_PRICED, priceText } from './day-view-text';
import { slotTime } from './slot-text';

export interface HubRef {
  readonly id: string;
  readonly name: string;
}

/**
 * `priced`: the slot is priced and the pair has an offered PT + bike option there;
 * `no_bike_option`: the slot is priced, the pair has none; `not_priced`: the slot is not priced.
 */
export type HubPairSlotState = 'priced' | 'no_bike_option' | 'not_priced';

export interface HubPairSlotCell {
  /** `HHMM`. */
  readonly slot: string;
  readonly state: HubPairSlotState;
  /** The pair's mean bike price at the slot; null when the cell has none. */
  readonly meanBikePrice: OptionalNumber | null;
}

export interface HubPairSlotPair {
  readonly origin: HubRef;
  readonly destination: HubRef;
  /** One per slot, in slot order. */
  readonly cells: readonly HubPairSlotCell[];
}

export interface HubPairSlotPrices {
  /** Every slot of the version, `HHMM`, in order. */
  readonly slots: readonly string[];
  readonly pairs: readonly HubPairSlotPair[];
}

export const NO_BIKE_OPTION = 'no bike option';
export const ROW_LABEL_HEADING = 'Hub pair';
export const HUB_PAIR_SLOT_TABLE_NAME = 'Mean bike price per hub pair and slot';
export const HUB_PAIR_SLOT_LOADING = 'Reading the mean bike price per hub pair and slot.';

/** The panel's line when the prices could not be read; `reason` is the error or "no stored result". */
export function hubPairSlotError(reason: string): string {
  return `${HUB_PAIR_SLOT_TABLE_NAME} could not be read: ${reason}.`;
}

/** The sort keys: `label` or a slot's `HHMM`. */
export type HubPairSlotColumn = string;

export interface HubPairSlotRow {
  readonly key: string;
  /** "hub {a} {name} → hub {b} {name}". */
  readonly label: string;
  /** One text per slot of the table, in its order. */
  readonly cells: readonly { readonly slot: string; readonly text: string }[];
  readonly sortValues: Readonly<Record<HubPairSlotColumn, number | string | null>>;
}

export function hubPairSlotLabel(pair: Pick<HubPairSlotPair, 'origin' | 'destination'>): string {
  return `hub ${pair.origin.id} ${pair.origin.name} → hub ${pair.destination.id} ${pair.destination.name}`;
}

function cellText(cell: HubPairSlotCell | undefined): string {
  if (cell === undefined) return '—';
  if (cell.state === 'not_priced') return NOT_PRICED;
  if (cell.state === 'no_bike_option') return NO_BIKE_OPTION;
  const value = cell.meanBikePrice?.value ?? null;
  return value === null ? '—' : priceText(value);
}

/** One row per pair; a cell reads the mean price, "not priced", "no bike option" or "—". */
export function hubPairSlotRows(prices: HubPairSlotPrices): HubPairSlotRow[] {
  return prices.pairs.map((pair) => {
    const label = hubPairSlotLabel(pair);
    const sortValues: Record<string, number | string | null> = { label };
    const cells = prices.slots.map((slot) => {
      const cell = pair.cells.find((item) => item.slot === slot);
      sortValues[slot] = cell?.state === 'priced' ? (cell.meanBikePrice?.value ?? null) : null;
      return { slot, text: cellText(cell) };
    });
    return {
      key: `${pair.origin.id}>${pair.destination.id}`,
      label,
      cells,
      sortValues,
    };
  });
}

/** The column headings: the row label, then each slot by its time. */
export function hubPairSlotHeadings(
  prices: Pick<HubPairSlotPrices, 'slots'>,
): readonly { readonly column: HubPairSlotColumn; readonly text: string }[] {
  return [
    { column: 'label', text: ROW_LABEL_HEADING },
    ...prices.slots.map((slot) => ({ column: slot, text: slotTime(slot) })),
  ];
}
