import { describe, expect, it } from 'vitest';
import { shortDate, slotLabel, slotSpan, slotTime } from './slot-text';

describe('slot text', () => {
  it('writes a slot time with a colon, from HHMM or a routing time', () => {
    expect(slotTime('0830')).toBe('08:30');
    expect(slotTime('08:30:00')).toBe('08:30');
  });

  it('writes the date with its short weekday', () => {
    expect(shortDate('2025-03-10')).toBe('Mon 10 Mar 2025');
  });

  it('names a slot by its date and time, the time alone without a date', () => {
    expect(slotLabel('2025-03-10', '0830')).toBe('Mon 10 Mar 2025 · 08:30');
    expect(slotLabel(null, '0830')).toBe('08:30');
  });

  it('names the slot a figure belongs to', () => {
    expect(slotSpan('0830')).toBe('08:30 slot');
  });
});
