import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { InstanceBaseline, ServiceDates } from '../../domain/city-instance';
import {
  BOUNDS_SENTENCE,
  DATE_LABEL,
  DEMAND_HEADER,
  EDIT_INSTANCE_LINK,
  EVERY_LABEL,
  EVERY_OPTIONS,
  FROM_LABEL,
  LEVEL_MAX,
  LEVEL_MIN,
  LEVEL_STEP,
  LOWER_LABEL,
  RAISE_LABEL,
  SET_ALL_LABEL,
  SLOT_CELLS_LABEL,
  TIME_OPTIONS,
  TO_LABEL,
  TO_MESSAGE,
  baselineLine,
  dateOption,
  datesHint,
  heldSelection,
  lastCellTooltip,
  levelText,
  noDatesText,
  rangeBetween,
  selectionLabel,
  slotLine,
  steppedLevel,
  travellersLine,
  warningText,
  type DatesRefusal,
} from '../../domain/day-text';
import type { PricingDay, PricingSlot } from '../../domain/pricing-version';
import { slotTime } from '../../domain/slot-text';
import { DatesFix } from './DatesFix';
import styles from './DayToPrice.module.css';

/** The From, To and Every the pickers show. */
export interface DayTimes {
  readonly from: string;
  readonly to: string;
  readonly every: number;
}

/** What the date field offers: still reading, the dates read, or why none can be offered. */
export type DatesState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'ready'; readonly dates: ServiceDates }
  | { readonly kind: 'refused'; readonly refusal: DatesRefusal };

interface DayToPriceProps {
  readonly instanceLabel: string;
  readonly baseline: InstanceBaseline;
  /** The docks per station of the instance version. */
  readonly fixedCapacity: number;
  /** The day and slots of the last answer: the slot line, the grid and the travellers. */
  readonly day: PricingDay;
  readonly slots: readonly PricingSlot[];
  /** The levels shown on the cells, the stepper and its bounds, and the warning. */
  readonly levels: Readonly<Record<string, number>>;
  readonly times: DayTimes;
  /** The date the field shows; null or a date not offered shows none selected. */
  readonly date: string | null;
  readonly dates: DatesState;
  readonly toMessage: boolean;
  /** Sealed, or the run's or the discard's request sent: nothing can change. */
  readonly readOnly: boolean;
  /** A times or date change is unsettled: the grid shown is about to change. */
  readonly dayBusy: boolean;
  /** A date change is unsettled: the field keeps the date being sent. */
  readonly dateBusy: boolean;
  readonly editInstanceHref: string;
  readonly onEditInstance: () => void;
  readonly onTimes: (times: DayTimes) => void;
  readonly onDate: (date: string) => void;
  readonly onLevels: (levels: Readonly<Record<string, number>>) => void;
}

const earliest = (slots: readonly PricingSlot[]): string[] => {
  const first = slots[0];
  return first === undefined ? [] : [first.slot];
};

/** Step 1 of L-2: the date, the slots of the day and the demand level of each (S-1). */
export function DayToPrice({
  instanceLabel,
  baseline,
  fixedCapacity,
  day,
  slots,
  levels,
  times,
  date,
  dates,
  toMessage,
  readOnly,
  dayBusy,
  dateBusy,
  editInstanceHref,
  onEditInstance,
  onTimes,
  onDate,
  onLevels,
}: DayToPriceProps) {
  const grid = slots.map((item) => item.slot).join(',');
  const [seenGrid, setSeenGrid] = useState(grid);
  const [selected, setSelected] = useState<readonly string[]>(() => earliest(slots));
  const [anchor, setAnchor] = useState<string | null>(slots[0]?.slot ?? null);
  if (seenGrid !== grid) {
    // A new grid holds the selection by its time span; its earliest slot is the anchor.
    const held = heldSelection(selected, slots);
    setSeenGrid(grid);
    setSelected(held);
    setAnchor(held[0] ?? null);
  }

  const cells = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = cells.current;
    const cell = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (box === null || cell === null || cell === undefined) return undefined;
    // Keeps the selected slot in view when the cells scroll sideways, also when the cells
    // change size (the projector scale, the window).
    const keep = () => {
      if (cell.offsetLeft < box.scrollLeft) box.scrollLeft = cell.offsetLeft;
      const right = cell.offsetLeft + cell.offsetWidth;
      if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth;
    };
    keep();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(keep);
    observer.observe(box);
    observer.observe(cell);
    return () => {
      observer.disconnect();
    };
  }, [selected, grid]);

  const levelOf = (item: PricingSlot): number => levels[item.slot] ?? item.level;
  const chosen = slots.filter((item) => selected.includes(item.slot));
  const first = chosen[0];
  const lastChosen = chosen[chosen.length - 1];
  const lastSlot = slots[slots.length - 1];
  const shownLevel = first === undefined ? null : levelOf(first);
  const anyChanged = slots.some((item) => levelOf(item) !== 100);
  const levelsLocked = readOnly || dayBusy;

  const select = (slot: string) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.shiftKey && anchor !== null) {
      setSelected(rangeBetween(slots, anchor, slot));
      return;
    }
    setSelected([slot]);
    setAnchor(slot);
  };

  const step = (delta: number) => {
    if (shownLevel === null) return;
    const next = steppedLevel(shownLevel, delta);
    onLevels(
      Object.fromEntries(
        slots.map((item) => [item.slot, selected.includes(item.slot) ? next : levelOf(item)]),
      ),
    );
  };

  // When the dates cannot be offered, the disabled field still shows the stored date.
  const offered =
    dates.kind === 'ready'
      ? dates.dates.dates
      : dates.kind === 'refused' && date !== null
        ? [date]
        : [];
  const dateNote =
    dates.kind === 'refused'
      ? dates.refusal.cause
      : dates.kind === 'ready'
        ? offered.length === 0
          ? noDatesText(dates.dates.window)
          : datesHint(dates.dates.window)
        : null;
  const dateDisabled = readOnly || dates.kind !== 'ready' || offered.length === 0;
  const dateValue = date !== null && offered.includes(date) ? date : '';

  return (
    <>
      <div className={styles.fields}>
        <label className={styles.field}>
          {DATE_LABEL}
          <select
            className={styles.select}
            value={dateValue}
            disabled={dateDisabled}
            aria-disabled={dateBusy ? 'true' : undefined}
            data-busy={String(dateBusy)}
            aria-describedby="day-date-note"
            onChange={(event) => {
              if (dateBusy) return;
              onDate(event.target.value);
            }}
          >
            {dateValue === '' && <option value="" />}
            {offered.map((value) => (
              <option key={value} value={value}>
                {dateOption(value)}
              </option>
            ))}
          </select>
          {dateNote !== null && (
            <span id="day-date-note" className={styles.hint}>
              {dateNote}
            </span>
          )}
        </label>
        <label className={styles.field}>
          {FROM_LABEL}
          <select
            className={styles.select}
            value={times.from}
            disabled={readOnly}
            onChange={(event) => {
              onTimes({ ...times, from: event.target.value });
            }}
          >
            {TIME_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {TO_LABEL}
          <select
            className={styles.select}
            value={times.to}
            disabled={readOnly}
            aria-invalid={toMessage}
            aria-describedby={toMessage ? 'day-to-message' : undefined}
            onChange={(event) => {
              onTimes({ ...times, to: event.target.value });
            }}
          >
            {TIME_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {toMessage && (
            <span id="day-to-message" className={styles.toMessage}>
              {TO_MESSAGE}
            </span>
          )}
        </label>
        <div className={styles.field} role="group" aria-label={EVERY_LABEL}>
          {EVERY_LABEL}
          <span className={styles.segments}>
            {EVERY_OPTIONS.map((option) => (
              <button
                key={option.every}
                type="button"
                aria-pressed={times.every === option.every}
                disabled={readOnly}
                onClick={() => {
                  onTimes({ ...times, every: option.every });
                }}
              >
                {option.label}
              </button>
            ))}
          </span>
        </div>
      </div>
      {dates.kind === 'refused' && dates.refusal.steps.length > 0 && (
        <DatesFix refusal={dates.refusal} />
      )}

      <p className={styles.count}>{slotLine(day, slots)}</p>
      <p className={styles.note}>{DEMAND_HEADER}</p>
      <p className={styles.note}>
        {baselineLine(instanceLabel, baseline)}{' '}
        <a
          className={styles.link}
          href={editInstanceHref}
          onClick={(event) => {
            event.preventDefault();
            onEditInstance();
          }}
        >
          {EDIT_INSTANCE_LINK}
        </a>
      </p>

      <div
        ref={cells}
        className={styles.cells}
        role="group"
        aria-label={SLOT_CELLS_LABEL}
        style={{ ['--n' as string]: String(slots.length) }}
      >
        {slots.map((item) => {
          const level = levelOf(item);
          const last = item === lastSlot;
          return (
            <button
              key={item.slot}
              type="button"
              className={styles.cell}
              aria-pressed={selected.includes(item.slot)}
              aria-label={`${slotTime(item.slot)} · ${levelText(level)}`}
              data-changed={String(level !== 100)}
              title={last ? lastCellTooltip(item.slot) : undefined}
              disabled={dayBusy}
              onClick={select(item.slot)}
            >
              <b>
                {slotTime(item.slot)}
                {last && <span aria-hidden="true"> ⓘ</span>}
              </b>
              <span className={styles.level} aria-hidden="true">
                <i style={{ height: `${String((level / LEVEL_MAX) * 100)}%` }} />
              </span>
              <span className={styles.percent}>{levelText(level)}</span>
            </button>
          );
        })}
      </div>

      <div className={styles.selected}>
        {first !== undefined && lastChosen !== undefined && shownLevel !== null && (
          <>
            <b>{selectionLabel(first.slot, lastChosen.slot)}</b>
            <span className={styles.stepper}>
              <button
                type="button"
                aria-label={LOWER_LABEL}
                disabled={levelsLocked || shownLevel <= LEVEL_MIN}
                onClick={() => {
                  step(-LEVEL_STEP);
                }}
              >
                −
              </button>
              <b>{levelText(shownLevel)}</b>
              <button
                type="button"
                aria-label={RAISE_LABEL}
                disabled={levelsLocked || shownLevel >= LEVEL_MAX}
                onClick={() => {
                  step(LEVEL_STEP);
                }}
              >
                +
              </button>
            </span>
            <span>{travellersLine(first.level, first.travellers, baseline.total)}</span>
          </>
        )}
        <span className={styles.note}>{BOUNDS_SENTENCE}</span>
        <button
          type="button"
          className={styles.setAll}
          disabled={levelsLocked}
          onClick={() => {
            onLevels(Object.fromEntries(slots.map((item) => [item.slot, 100])));
          }}
        >
          {SET_ALL_LABEL}
        </button>
      </div>
      {anyChanged && <p className={styles.warning}>{warningText(fixedCapacity)}</p>}
    </>
  );
}
