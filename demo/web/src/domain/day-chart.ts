/**
 * The two charts of Results for full day (S-3), as pure geometry and labels: the lead chart "Bike
 * price per ride, slot by slot" and the modal split per slot, their Tables, the selected slot, the
 * slot detail line and the caption. A slot without a mean is a gap with its word, never a zero
 * (XD-8, I-4).
 */
import type { Day, DaySlot, DaySlotSummary } from './day';
import {
  NOT_COMPUTED_YET,
  NOT_PRICED,
  RUNNING_AGAIN,
  WAITING_AGAIN,
  hubsText,
  kmText,
  legsInWords,
  priceText,
  signedChange,
  slotMean,
} from './day-view-text';
import { formatAmount } from './result-text';
import { slotTime } from './slot-text';

/**
 * `priced`: summarised with a mean; `no_ride`: summarised without a bike ride (no mean);
 * `not_computed`: priced, no current summary; `not_priced`: failed; `waiting` / `running`: run again.
 */
export type ColumnKind =
  'priced' | 'no_ride' | 'not_computed' | 'not_priced' | 'waiting' | 'running';

export function columnKind(item: Pick<DaySlot, 'state' | 'summary'>): ColumnKind {
  switch (item.state) {
    case 'summarised':
      return slotMean(item) === null ? 'no_ride' : 'priced';
    case 'not_summarised':
      return 'not_computed';
    case 'not_priced':
      return 'not_priced';
    case 'waiting_again':
      return 'waiting';
    case 'running_again':
      return 'running';
  }
}

const GAP_LABELS: Readonly<Record<ColumnKind, string | null>> = {
  priced: null,
  no_ride: null,
  not_computed: NOT_COMPUTED_YET,
  not_priced: NOT_PRICED,
  waiting: WAITING_AGAIN,
  running: RUNNING_AGAIN,
};

/** A slot the operator can select and open: priced by the model, summarised or not. */
export function isSelectable(item: Pick<DaySlot, 'state'>): boolean {
  return item.state === 'summarised' || item.state === 'not_summarised';
}

/**
 * The selected slot: the link's `?period=` when it names a priced slot, else the first summarised
 * slot, else the first priced slot; null when none is priced.
 */
export function selectedSlot(
  slots: readonly Pick<DaySlot, 'slot' | 'state'>[],
  period: string | null,
): string | null {
  const named = slots.find((item) => item.slot === period && isSelectable(item));
  if (named !== undefined) return named.slot;
  const summarised = slots.find((item) => item.state === 'summarised');
  if (summarised !== undefined) return summarised.slot;
  return slots.find(isSelectable)?.slot ?? null;
}

const number = (summary: DaySlotSummary | null, name: string): number | null =>
  summary?.numbers[name]?.value ?? null;

// ---- the lead chart -------------------------------------------------------------------------------

/** Heights in percent of the plot, from its top. */
export interface LeadColumn {
  readonly slot: string;
  /** "06:00". */
  readonly time: string;
  readonly kind: ColumnKind;
  /** The word of a gap: "not priced", "not computed yet", "○ waiting", "● running again". */
  readonly gapLabel: string | null;
  readonly selectable: boolean;
  /** The printed mean row: "0.88", or "—" without a mean. */
  readonly meanText: string;
  /** The printed demand row: "150%". */
  readonly demandText: string;
  /** The slot's level, in percent of the baseline. */
  readonly level: number;
  readonly meanY: number | null;
  /** Lowest to highest price offered. */
  readonly band: { readonly top: number; readonly bottom: number } | null;
  /** The mean holds from this slot to the next: a step across the column. */
  readonly segment: boolean;
  /** The step line rises or falls at the column's left edge, from the previous mean. */
  readonly riser: { readonly from: number; readonly to: number } | null;
  /** The last slot: a dot with a short whisker. */
  readonly dot: boolean;
  /** "18:00 only" beside the dot; null for a migrated version (`one_period`). */
  readonly onlyLabel: string | null;
}

export interface LeadChart {
  readonly columns: readonly LeadColumn[];
  readonly flatY: number;
  readonly ticks: readonly { readonly label: string; readonly y: number }[];
}

const STEP = 0.5;

export function leadChart(day: Pick<Day, 'slots' | 'origin' | 'flatPrice'>): LeadChart {
  const values = [day.flatPrice];
  for (const item of day.slots) {
    if (columnKind(item) !== 'priced') continue;
    for (const name of ['mean_bike_price', 'bike_price_min', 'bike_price_max']) {
      const value = number(item.summary, name);
      if (value !== null) values.push(value);
    }
  }
  const low = Math.floor(Math.min(...values) / STEP) * STEP;
  let high = Math.ceil(Math.max(...values) / STEP) * STEP;
  if (high <= low) high = low + STEP;
  const y = (value: number) => ((high - value) / (high - low)) * 100;
  const ticks = [];
  for (let at = Math.ceil(low / STEP) * STEP; at <= high + 1e-9; at += STEP) {
    if (at > 0) ticks.push({ label: priceText(at), y: y(at) });
  }

  let previous: number | null = null;
  const columns = day.slots.map((item, index): LeadColumn => {
    const kind = columnKind(item);
    const mean = kind === 'priced' ? slotMean(item) : null;
    const meanY = mean === null ? null : y(mean);
    const min = kind === 'priced' ? number(item.summary, 'bike_price_min') : null;
    const max = kind === 'priced' ? number(item.summary, 'bike_price_max') : null;
    const last = index === day.slots.length - 1;
    const dot = last && meanY !== null;
    const riser =
      previous !== null && meanY !== null && !last ? { from: previous, to: meanY } : null;
    previous = meanY;
    return {
      slot: item.slot,
      time: slotTime(item.slot),
      kind,
      gapLabel: GAP_LABELS[kind],
      selectable: isSelectable(item),
      meanText: mean === null ? '—' : priceText(mean),
      demandText: `${String(item.level)}%`,
      level: item.level,
      meanY,
      band: min === null || max === null ? null : { top: y(max), bottom: y(min) },
      segment: meanY !== null && !last,
      riser,
      dot,
      onlyLabel: dot && day.origin !== 'one_period' ? `${slotTime(item.slot)} only` : null,
    };
  });
  return { columns, flatY: y(day.flatPrice), ticks };
}

// ---- the slot detail line and the caption ---------------------------------------------------------

/**
 * The line under the lead chart for the selected slot: "{slot} · Mean {x} · bike leg {km} · trip
 * {km} · Lowest {x} · hub {a} → hub {b} · bike {km} · trip {km} · {n} options at this price ·
 * Highest {x} · hub {a} → hub {b} · {legs} · trip {km}"; "{slot} · not computed yet" without a
 * summary; null when no slot is selected.
 */
export function slotDetailLine(day: Pick<Day, 'slots'>, slot: string | null): string | null {
  const item = day.slots.find((candidate) => candidate.slot === slot);
  if (item === undefined) return null;
  const time = slotTime(item.slot);
  if (item.summary === null) return `${time} · ${NOT_COMPUTED_YET}`;
  const mean = slotMean(item);
  if (mean === null) return `${time} · Mean —`;
  const parts = [
    time,
    `Mean ${priceText(mean)}`,
    `bike leg ${kmText(number(item.summary, 'mean_bike_leg_distance'))}`,
    `trip ${kmText(number(item.summary, 'mean_trip_distance'))}`,
  ];
  const lowest = item.summary.lowestOption;
  if (lowest !== null && lowest.bikePrice.value !== null) {
    parts.push(
      `Lowest ${priceText(lowest.bikePrice.value)}`,
      hubsText(lowest),
      `bike ${kmText(lowest.bikeLegDistance.value)}`,
      `trip ${kmText(lowest.tripDistance.value)}`,
    );
    if (lowest.optionsAtPrice.value !== null) {
      parts.push(`${formatAmount(lowest.optionsAtPrice.value, 0)} options at this price`);
    }
  }
  const highest = item.summary.highestOption;
  if (highest !== null && highest.bikePrice.value !== null) {
    parts.push(
      `Highest ${priceText(highest.bikePrice.value)}`,
      hubsText(highest),
      legsInWords(highest.legs),
      `trip ${kmText(highest.tripDistance.value)}`,
    );
  }
  return parts.join(' · ');
}

const CAPTION_END =
  'Select a slot for its lowest and highest option; open it to see its results per time slot.';

/** The lead chart's caption; a migrated version (`one_period`) has no last-slot text. */
export function dayCaption(day: Pick<Day, 'slots' | 'origin'>): string {
  const last = day.slots[day.slots.length - 1];
  if (day.origin === 'one_period' || last === undefined) {
    return `Each price holds from its slot to the next. ${CAPTION_END}`;
  }
  const time = slotTime(last.slot);
  return `Each price holds from its slot to the next; the ${time} slot covers departures at ${time} only. ${CAPTION_END}`;
}

// ---- the modal split per slot -----------------------------------------------------------------------

/** A bar's three segments, in percent of the slot's simulated travellers. */
export interface ModeShares {
  readonly ptBike: number;
  readonly ptOnly: number;
  readonly car: number;
}

/**
 * The shares of the three modes under one price scheme (`model_prices` or `flat`), derived by the
 * demonstrator from the slot's stored travellers per mode; null without them.
 */
export function derivedModeShares(
  summary: DaySlotSummary | null,
  scheme: 'model_prices' | 'flat',
): ModeShares | null {
  const count = (mode: string) => number(summary, `${scheme}_travellers_${mode}`);
  const ptBike = count('pt_bike');
  const ptOnly = count('pt_only');
  const car = count('car');
  if (ptBike === null || ptOnly === null || car === null) return null;
  const total = ptBike + ptOnly + car;
  if (total <= 0) return null;
  return {
    ptBike: (100 * ptBike) / total,
    ptOnly: (100 * ptOnly) / total,
    car: (100 * car) / total,
  };
}

export interface ModalColumn {
  readonly slot: string;
  readonly time: string;
  readonly kind: ColumnKind;
  readonly gapLabel: string | null;
  readonly flat: ModeShares | null;
  readonly model: ModeShares | null;
  /** The change in car share, model − flat, in points: "−4.2"; null without one. */
  readonly changeText: string | null;
}

export function modalSplitColumns(day: Pick<Day, 'slots' | 'dayFigures'>): ModalColumn[] {
  const changes = new Map(
    (day.dayFigures?.slots ?? []).map((item) => [item.slot, item.carShareChange.value]),
  );
  return day.slots.map((item) => {
    const kind = columnKind(item);
    const change = changes.get(item.slot) ?? null;
    const summarised = item.state === 'summarised';
    return {
      slot: item.slot,
      time: slotTime(item.slot),
      kind,
      gapLabel: GAP_LABELS[kind],
      flat: summarised ? derivedModeShares(item.summary, 'flat') : null,
      model: summarised ? derivedModeShares(item.summary, 'model_prices') : null,
      changeText: change === null ? null : signedChange(change, 1, 'down').text,
    };
  });
}

// ---- the Tables ---------------------------------------------------------------------------------------

const priceCell = (value: number | null) => (value === null ? '—' : priceText(value));

/** One row per slot: slot, demand, mean, lowest, highest, flat price; a gap reads its word. */
export function leadTableRows(day: Pick<Day, 'slots' | 'origin' | 'flatPrice'>): string[][] {
  const flat = priceText(day.flatPrice);
  return leadChart(day).columns.map((column) => {
    const item = day.slots.find((candidate) => candidate.slot === column.slot);
    const summary = item?.summary ?? null;
    if (column.gapLabel !== null) {
      return [column.time, column.demandText, column.gapLabel, '', '', flat];
    }
    return [
      column.time,
      column.demandText,
      priceCell(slotMean({ summary })),
      priceCell(number(summary, 'bike_price_min')),
      priceCell(number(summary, 'bike_price_max')),
      flat,
    ];
  });
}

const shareCell = (value: number) => `${formatAmount(value, 1)} %`;

/** One row per slot: the three shares of the flat bar, of the model bar, and the change. */
export function modalTableRows(day: Pick<Day, 'slots' | 'dayFigures'>): string[][] {
  return modalSplitColumns(day).map((column) => {
    if (column.gapLabel !== null) return [column.time, column.gapLabel, '', '', '', '', '', ''];
    const bar = (shares: ModeShares | null) =>
      shares === null
        ? ['—', '—', '—']
        : [shareCell(shares.ptBike), shareCell(shares.ptOnly), shareCell(shares.car)];
    return [column.time, ...bar(column.flat), ...bar(column.model), column.changeText ?? '—'];
  });
}
