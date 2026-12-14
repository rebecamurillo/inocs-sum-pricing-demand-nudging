/**
 * The wording of the run parameters on L-2 of a version that was run: the day, the goals and
 * each slot's level as they were entered, read only. Wording belongs here, not in JSX.
 */
import { everyLabel, levelText } from './day-text';
import {
  ALL_FIELDS,
  BALANCE_FIELD,
  PROFIT_FIXED,
  PROFIT_LABEL,
  SEALED_NOTE,
  goalText,
} from './pricing-goals-text';
import type { PricingDay, PricingGoals, PricingSlot } from './pricing-version';
import { shortDate, slotTime } from './slot-text';

export const RUN_PARAMETERS = 'Run parameters';
export const RUN_PARAMETERS_NOTE = SEALED_NOTE;
export const PARAMETERS_DAY = 'Day';
export const PARAMETERS_GOALS = 'Goals';
export const PARAMETERS_LEVELS = 'Demand level of each slot, in percent of the baseline';

/** A label and its value as entered. */
export interface ParameterRow {
  readonly label: string;
  readonly value: string;
}

/** Date, From, To and Every of the day; the date "not set" when it has none. */
export function dayRows(day: PricingDay): readonly ParameterRow[] {
  return [
    { label: 'Date', value: day.date === null ? 'not set' : shortDate(day.date) },
    { label: 'From', value: slotTime(day.from) },
    { label: 'To', value: slotTime(day.to) },
    { label: 'Every', value: everyLabel(day.every) },
  ];
}

/** The goals in the form's order, with their unit; the profit weight, fixed, after the station balance. */
export function goalRows(goals: PricingGoals): readonly ParameterRow[] {
  return ALL_FIELDS.flatMap((field) => {
    const value = goalText(field, goals[field.name]);
    const row = {
      label: field.label,
      value: field.unit === null ? value : `${value} ${field.unit}`,
    };
    return field === BALANCE_FIELD ? [row, { label: PROFIT_LABEL, value: PROFIT_FIXED }] : [row];
  });
}

/** "08:30 · 100%" for each slot, in slot order. */
export function levelRows(
  slots: readonly Pick<PricingSlot, 'slot' | 'level'>[],
): readonly string[] {
  return slots.map((item) => `${slotTime(item.slot)} · ${levelText(item.level)}`);
}
