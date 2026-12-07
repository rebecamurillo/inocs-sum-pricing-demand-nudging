import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { slotOptions, type SelectorSlot } from '../../domain/slot-selector';
import { SlotSelector } from './SlotSelector';

/** 13 slots, 06:00 to 18:00 every 1 h, 09:00 not priced. */
const day: SelectorSlot[] = Array.from({ length: 13 }, (_, at) => {
  const slot = `${String(6 + at).padStart(2, '0')}00`;
  return { slot, priced: slot !== '0900', isLast: at === 12 };
});
const options = slotOptions(day, 'day');

function mount(selected: string | null, datePart: string | null = 'Tue 11 Mar 2025') {
  const onChoose = vi.fn<(slot: string) => void>();
  render(
    <SlotSelector datePart={datePart} options={options} selected={selected} onChoose={onChoose} />,
  );
  return { onChoose };
}

describe('SlotSelector', () => {
  it('reads "{date} · ‹ {slot} ▾ ›" in a group named "Time slot"', () => {
    mount('0800');

    const group = screen.getByRole('group', { name: 'Time slot' });
    expect(group.textContent).toBe('Tue 11 Mar 2025 · ‹08:00 ▾›');
    expect(within(group).getByRole('button', { name: 'Previous slot' })).toBeEnabled();
    expect(within(group).getByRole('button', { name: 'Next slot' })).toBeEnabled();
    expect(within(group).getByRole('button', { name: '08:00' })).toHaveAttribute(
      'aria-haspopup',
      'listbox',
    );
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('steps over a slot not priced with ‹ and ›', async () => {
    const { onChoose } = mount('0800');

    await userEvent.click(screen.getByRole('button', { name: 'Next slot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous slot' }));

    expect(onChoose.mock.calls).toEqual([['1000'], ['0700']]);
  });

  it('turns ‹ off on the first priced slot and › off on the last', () => {
    mount('0600');
    expect(screen.getByRole('button', { name: 'Previous slot' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next slot' })).toBeEnabled();
  });

  it('turns › off on the last priced slot', () => {
    mount('1800');
    expect(screen.getByRole('button', { name: 'Next slot' })).toBeDisabled();
  });

  it('lists every slot in time order, the slot not priced disabled and said so', async () => {
    mount('0800');

    await userEvent.click(screen.getByRole('button', { name: '08:00' }));

    const list = screen.getByRole('listbox', { name: 'Time slot' });
    const items = within(list).getAllByRole('option');
    expect(items).toHaveLength(13);
    expect(items.map((item) => item.textContent)).toEqual([
      '06:00',
      '07:00',
      '08:00',
      '09:00 · not priced',
      '10:00',
      '11:00',
      '12:00',
      '13:00',
      '14:00',
      '15:00',
      '16:00',
      '17:00',
      '18:00 · departures at 18:00 only',
    ]);
    const notPriced = within(list).getByRole('option', { name: '09:00 · not priced' });
    expect(notPriced).toBeDisabled();
    expect(notPriced).toHaveAttribute('data-not-priced');
    expect(within(list).getByRole('option', { name: '08:00' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: '08:00' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('chooses a slot from the list and closes it', async () => {
    const { onChoose } = mount('0800');

    await userEvent.click(screen.getByRole('button', { name: '08:00' }));
    await userEvent.click(screen.getByRole('option', { name: '14:00' }));

    expect(onChoose).toHaveBeenCalledWith('1400');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('never chooses a slot not priced', async () => {
    const { onChoose } = mount('0800');

    await userEvent.click(screen.getByRole('button', { name: '08:00' }));
    await userEvent.click(screen.getByRole('option', { name: '09:00 · not priced' }));

    expect(onChoose).not.toHaveBeenCalled();
  });

  it('closes the list on Escape without choosing', async () => {
    const { onChoose } = mount('0800');

    await userEvent.click(screen.getByRole('button', { name: '08:00' }));
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('keeps the selected slot in view when the list opens', async () => {
    // jsdom lays nothing out and has no `scrollIntoView`: record the element it is called on.
    const scrolled: Element[] = [];
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (this: Element) {
        scrolled.push(this);
      },
    });
    try {
      mount('1700');
      await userEvent.click(screen.getByRole('button', { name: '17:00' }));

      expect(scrolled).toEqual([screen.getByRole('option', { name: '17:00' })]);
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('reads the date part as given, and none without one', () => {
    mount('0800', 'C and D');
    expect(screen.getByRole('group', { name: 'Time slot' }).textContent).toMatch(/^C and D · ‹/);
  });

  it('shows no date part when the version has no date', () => {
    mount('0800', null);
    expect(screen.getByRole('group', { name: 'Time slot' }).textContent).toBe('‹08:00 ▾›');
  });

  it('opens its list while no slot is shown (a link the view could not read)', async () => {
    const { onChoose } = mount(null);

    expect(screen.getByRole('button', { name: 'Previous slot' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next slot' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '—' }));
    const list = screen.getByRole('listbox', { name: 'Time slot' });
    expect(within(list).queryByRole('option', { selected: true })).toBeNull();
    await userEvent.click(within(list).getByRole('option', { name: '14:00' }));

    expect(onChoose.mock.calls).toEqual([['1400']]);
  });
});
