/** How a slot is named on screen: its date and its time, read from the data. */

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** "0830" → "08:30"; "08:30:00" (a routing time) → "08:30". */
export function slotTime(slot: string): string {
  return slot.includes(':') ? slot.slice(0, 5) : `${slot.slice(0, 2)}:${slot.slice(2, 4)}`;
}

/** "Mon 10 Mar 2025" from an ISO calendar date (`YYYY-MM-DD`): no time zone is involved. */
export function shortDate(date: string): string {
  const [year = 0, month = 1, day = 1] = date.slice(0, 10).split('-').map(Number);
  const weekday = SHORT_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? '';
  return `${weekday} ${String(day)} ${SHORT_MONTHS[month - 1] ?? ''} ${String(year)}`;
}

/** "Mon 10 Mar 2025 · 08:30"; the time alone when the version has no date. */
export function slotLabel(date: string | null, slot: string): string {
  return date === null ? slotTime(slot) : `${shortDate(date)} · ${slotTime(slot)}`;
}

/** "08:30 slot": how a figure names the slot it belongs to. */
export function slotSpan(slot: string): string {
  return `${slotTime(slot)} slot`;
}
