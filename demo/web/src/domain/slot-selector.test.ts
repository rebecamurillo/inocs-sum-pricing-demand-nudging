import { describe, expect, it } from 'vitest';
import {
  NEXT_SLOT,
  NOT_PRICED_OPTION,
  PREVIOUS_SLOT,
  TIME_SLOT,
  compareSlotOptions,
  lastSlotNote,
  lettersPart,
  shownSlot,
  slotDatePart,
  slotOptions,
  stepTargets,
  type SelectorSlot,
} from './slot-selector';

/** 13 slots, 06:00 to 18:00 every 1 h, 09:00 not priced. */
const day: SelectorSlot[] = Array.from({ length: 13 }, (_, at) => {
  const slot = `${String(6 + at).padStart(2, '0')}00`;
  return { slot, priced: slot !== '0900', isLast: at === 12 };
});

describe('the fixed wordings', () => {
  it('name the group, the two steps and a slot not priced', () => {
    expect(TIME_SLOT).toBe('Time slot');
    expect(PREVIOUS_SLOT).toBe('Previous slot');
    expect(NEXT_SLOT).toBe('Next slot');
    expect(NOT_PRICED_OPTION).toBe('not priced');
    expect(lastSlotNote('1800')).toBe('departures at 18:00 only');
  });
});

describe('the options of a version', () => {
  it('list every slot in time order, a slot not priced not choosable and said so', () => {
    const options = slotOptions(day, 'day');

    expect(options.map((item) => item.time)).toEqual([
      '06:00',
      '07:00',
      '08:00',
      '09:00',
      '10:00',
      '11:00',
      '12:00',
      '13:00',
      '14:00',
      '15:00',
      '16:00',
      '17:00',
      '18:00',
    ]);
    expect(options.filter((item) => !item.choosable).map((item) => item.slot)).toEqual(['0900']);
    expect(options[3]).toEqual({
      slot: '0900',
      time: '09:00',
      choosable: false,
      note: 'not priced',
      label: '09:00 · not priced',
    });
    expect(options[2]?.label).toBe('08:00');
    expect(options[2]?.note).toBeNull();
  });

  it('read the last slot as covering its departures only', () => {
    const last = slotOptions(day, 'day').at(-1);

    expect(last?.label).toBe('18:00 · departures at 18:00 only');
    expect(last?.choosable).toBe(true);
  });

  it('show no last-slot text on a migrated version', () => {
    const options = slotOptions([{ slot: '0830', priced: true, isLast: true }], 'one_period');

    expect(options).toEqual([
      { slot: '0830', time: '08:30', choosable: true, note: null, label: '08:30' },
    ]);
  });

  it('come in time order whatever the order given', () => {
    const shuffled = [day[4], day[0], day[12]].filter(
      (item): item is SelectorSlot => item !== undefined,
    );

    expect(slotOptions(shuffled, 'day').map((item) => item.slot)).toEqual(['0600', '1000', '1800']);
  });
});

describe('the steps ‹ and ›', () => {
  const options = slotOptions(day, 'day');

  it('step over a slot not priced', () => {
    expect(stepTargets(options, '0800')).toEqual({ previous: '0700', next: '1000' });
    expect(stepTargets(options, '1000')).toEqual({ previous: '0800', next: '1100' });
  });

  it('are off at the ends of the priced slots', () => {
    expect(stepTargets(options, '0600')).toEqual({ previous: null, next: '0700' });
    expect(stepTargets(options, '1800')).toEqual({ previous: '1700', next: null });
  });

  it('are off at the ends when the first or last slot is not priced', () => {
    const edges = day.map((item) =>
      item.slot === '0600' || item.slot === '1800' ? { ...item, priced: false } : item,
    );
    const shown = slotOptions(edges, 'day');

    expect(stepTargets(shown, '0700')).toEqual({ previous: null, next: '0800' });
    expect(stepTargets(shown, '1700')).toEqual({ previous: '1600', next: null });
  });

  it('are both off with one priced slot, or no slot shown', () => {
    const one = slotOptions([{ slot: '0830', priced: true, isLast: true }], 'one_period');

    expect(stepTargets(one, '0830')).toEqual({ previous: null, next: null });
    expect(stepTargets(options, null)).toEqual({ previous: null, next: null });
  });
});

describe('the date part', () => {
  it("reads a version's date as weekday, day, month and year", () => {
    expect(slotDatePart('2025-03-11')).toBe('Tue 11 Mar 2025');
    expect(slotDatePart(null)).toBeNull();
  });

  it('joins the compared letters in letter order with a final "and"', () => {
    expect(lettersPart(['D', 'C'])).toBe('C and D');
    expect(lettersPart(['C', 'E', 'D'])).toBe('C, D and E');
    expect(lettersPart(['B', 'A', 'D', 'C'])).toBe('A, B, C and D');
    expect(lettersPart(['C'])).toBe('C');
  });
});

describe('the options on Compare', () => {
  const hourly = { origin: 'day' as const, slots: day };
  const halfHourly = {
    origin: 'day' as const,
    slots: ['0600', '0630', '0700'].map((slot, at) => ({
      slot,
      priced: slot !== '0630',
      isLast: at === 2,
    })),
  };

  it('list the union of the slot times in time order', () => {
    const options = compareSlotOptions([hourly, halfHourly]);

    expect(options.map((item) => item.slot).slice(0, 4)).toEqual(['0600', '0630', '0700', '0800']);
    expect(options).toHaveLength(14);
  });

  it('make a time choosable when at least one version prices it', () => {
    const options = compareSlotOptions([hourly, halfHourly]);
    const choosable = (slot: string) => options.find((item) => item.slot === slot)?.choosable;

    expect(choosable('0630')).toBe(false);
    expect(choosable('0900')).toBe(false);
    expect(choosable('0700')).toBe(true);
    const both = compareSlotOptions([
      hourly,
      { origin: 'day', slots: [{ slot: '0900', priced: true, isLast: true }] },
    ]);
    // Priced in the second version; not its last slot's text, the hourly version going on.
    expect(both.find((item) => item.slot === '0900')).toEqual({
      slot: '0900',
      time: '09:00',
      choosable: true,
      note: null,
      label: '09:00',
    });
  });

  it('show the last-slot text only when the time is last in every version having it', () => {
    const options = compareSlotOptions([hourly, halfHourly]);

    // 07:00 is the last of the half-hourly version, not of the hourly one.
    expect(options.find((item) => item.slot === '0700')?.label).toBe('07:00');
    expect(options.at(-1)?.label).toBe('18:00 · departures at 18:00 only');
  });

  it('show no last-slot text when a version having the time is migrated', () => {
    const migrated = {
      origin: 'one_period' as const,
      slots: [{ slot: '1800', priced: true, isLast: true }],
    };

    expect(compareSlotOptions([hourly, migrated]).at(-1)?.label).toBe('18:00');
  });
});

describe('the slot the selector shows', () => {
  const options = slotOptions(day, 'day');

  it('is the slot the view answered once its read has landed', () => {
    expect(shownSlot('0600', '0900', false, options)).toBe('0600');
    expect(shownSlot('0600', null, false, options)).toBe('0600');
  });

  it('is the slot the link names while the read of it is pending, so a second step starts there', () => {
    expect(shownSlot('0800', '1000', true, options)).toBe('1000');
    expect(stepTargets(options, shownSlot('0800', '1000', true, options)).next).toBe('1100');
  });

  it('never shows a key that is no choosable slot: a legacy id or a slot not priced', () => {
    expect(shownSlot(null, 'mon-08', true, options)).toBeNull();
    expect(shownSlot('0800', '0900', true, options)).toBe('0800');
    expect(shownSlot(null, '0730', false, options)).toBeNull();
  });
});
