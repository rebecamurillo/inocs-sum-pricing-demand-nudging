import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { sampleServiceDates } from '../../application/ports/fake-city-instance-gateway';
import { sampleDaySlots } from '../../application/ports/fake-pricing-gateway';
import { datesRefusal } from '../../domain/day-text';
import type { PricingDay } from '../../domain/pricing-version';
import { DayToPrice } from './DayToPrice';

type Props = ComponentProps<typeof DayToPrice>;

const HOURLY: PricingDay = { date: '2025-03-11', from: '0600', to: '1000', every: 60 };

function props(day: PricingDay = HOURLY, levelAt?: (time: string) => number): Props {
  const slots = sampleDaySlots(day, levelAt);
  return {
    instanceLabel: 'Geneva 3 km v1',
    baseline: { lowest: 10, highest: 70, total: 72240 },
    fixedCapacity: 20,
    day,
    slots,
    levels: Object.fromEntries(slots.map((item) => [item.slot, item.level])),
    times: { from: day.from, to: day.to, every: day.every },
    date: day.date,
    dates: { kind: 'ready', dates: sampleServiceDates },
    toMessage: false,
    readOnly: false,
    dayBusy: false,
    dateBusy: false,
    editInstanceHref: '#/lab/geneva-3km.v1',
    onEditInstance: vi.fn(),
    onTimes: vi.fn(),
    onDate: vi.fn(),
    onLevels: vi.fn(),
  };
}

function mount(overrides: Partial<Props> = {}) {
  const all = { ...props(), ...overrides };
  const view = render(<DayToPrice {...all} />);
  return { ...view, props: all };
}

const cells = () => within(screen.getByRole('group', { name: 'Time slots' }));
const cell = (name: RegExp) => cells().getByRole('button', { name });
const pressed = () =>
  cells()
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.getAttribute('aria-label')?.slice(0, 5));
const raise = () => screen.getByRole('button', { name: 'Raise by 10%' });
const lower = () => screen.getByRole('button', { name: 'Lower by 10%' });

async function shiftClick(element: HTMLElement) {
  const user = userEvent.setup();
  await user.keyboard('{Shift>}');
  await user.click(element);
  await user.keyboard('{/Shift}');
}

describe('DayToPrice · the selection', () => {
  it('selects the earliest slot when it opens', () => {
    mount();

    expect(pressed()).toEqual(['06:00']);
    // The cell's time and the selected slot's line.
    expect(screen.getAllByText('06:00', { selector: 'b' })).toHaveLength(2);
  });

  it('selects a range with shift-click in either direction, from the anchor', async () => {
    mount();

    await userEvent.click(cell(/^07:00/));
    await shiftClick(cell(/^09:00/));
    expect(pressed()).toEqual(['07:00', '08:00', '09:00']);
    expect(screen.getByText('07:00 to 09:00')).toBeInTheDocument();

    // The anchor stays 07:00: a second shift-click draws the range from it again.
    await shiftClick(cell(/^06:00/));
    expect(pressed()).toEqual(['06:00', '07:00']);
    expect(screen.getByText('06:00 to 07:00')).toBeInTheDocument();
  });

  it('holds a range by its time span on a finer grid, and the stepper then changes every slot of it', async () => {
    const { rerender, props: first } = mount();
    await userEvent.click(cell(/^07:00/));
    await shiftClick(cell(/^09:00/));

    const fine = props({ ...HOURLY, every: 30 });
    rerender(<DayToPrice {...fine} onLevels={first.onLevels} />);

    expect(pressed()).toEqual(['07:00', '07:30', '08:00', '08:30', '09:00']);
    await userEvent.click(raise());
    expect(first.onLevels).toHaveBeenLastCalledWith({
      '0600': 100,
      '0630': 100,
      '0700': 110,
      '0730': 110,
      '0800': 110,
      '0830': 110,
      '0900': 110,
      '0930': 100,
      '1000': 100,
    });
  });

  it('keeps a single slot still on the new grid, and selects the earliest when the span has none', async () => {
    const { rerender } = mount();
    await userEvent.click(cell(/^07:00/));

    rerender(<DayToPrice {...props({ ...HOURLY, every: 30 })} />);
    expect(pressed()).toEqual(['07:00']);

    rerender(<DayToPrice {...props({ ...HOURLY, from: '1200', to: '1400' })} />);
    expect(pressed()).toEqual(['12:00']);
  });
});

describe('DayToPrice · the stepper', () => {
  it('reads the earliest slot of a range of mixed levels and sets every selected slot from it', async () => {
    const { props: given } = mount(props(HOURLY, (time) => (time === '0800' ? 150 : 120)));

    await userEvent.click(cell(/^07:00/));
    await shiftClick(cell(/^09:00/));
    expect(screen.getByText('120%', { selector: 'b' })).toBeInTheDocument();
    expect(
      screen.getByText(
        "each hub pair's baseline × 1.2: 12 to 84 travellers per hub pair, 86 688 in all (72 240 at 100%)",
      ),
    ).toBeInTheDocument();

    await userEvent.click(lower());
    expect(given.onLevels).toHaveBeenLastCalledWith({
      '0600': 120,
      '0700': 110,
      '0800': 110,
      '0900': 110,
      '1000': 120,
    });
  });

  it('disables − at 10 % and + at 300 %', async () => {
    const { rerender } = mount(props(HOURLY, () => 10));
    expect(lower()).toBeDisabled();
    expect(raise()).toBeEnabled();

    rerender(<DayToPrice {...props(HOURLY, () => 300)} />);
    expect(raise()).toBeDisabled();
    expect(lower()).toBeEnabled();
    await userEvent.click(lower());
  });

  it('sets every slot of the day to 100 %', async () => {
    const { props: given } = mount(props(HOURLY, () => 150));

    await userEvent.click(screen.getByRole('button', { name: 'Set every slot to 100%' }));

    expect(given.onLevels).toHaveBeenCalledWith({
      '0600': 100,
      '0700': 100,
      '0800': 100,
      '0900': 100,
      '1000': 100,
    });
  });

  it('leaves the totals out while the baseline has none', () => {
    const base = props();
    mount({
      baseline: { lowest: 10, highest: 70, total: null },
      slots: base.slots.map((item) => ({
        ...item,
        travellers: { ...item.travellers, total: null },
      })),
    });

    expect(
      screen.getByText("each hub pair's baseline × 1: 10 to 70 travellers per hub pair"),
    ).toBeInTheDocument();
  });
});

describe('DayToPrice · the cells and the warning', () => {
  it('draws one cell per slot with its percent, green ink off 100 % and ⓘ on the last', () => {
    mount(props(HOURLY, (time) => (time === '0700' ? 150 : 100)));

    expect(cells().getAllByRole('button')).toHaveLength(5);
    expect(cell(/^07:00/)).toHaveAttribute('data-changed', 'true');
    expect(cell(/^06:00/)).toHaveAttribute('data-changed', 'false');
    expect(cell(/^10:00/)).toHaveAttribute('title', 'Covers departures at 10:00 only.');
    expect(cell(/^09:00/)).not.toHaveAttribute('title');
  });

  it('shows the warning while a slot is not at 100 %, with the docks of the instance', () => {
    const warning =
      'Results do not scale with the demand level. The docks (20 per station) and the bikes at the stations at the start of each slot stay the same at every level, so at high levels the bike share and the prices change by more or less than the demand.';
    const { rerender } = mount(props(HOURLY, (time) => (time === '0700' ? 150 : 100)));
    expect(screen.getByText(warning)).toBeInTheDocument();

    rerender(<DayToPrice {...props()} />);
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('reads the slot line, the demand header and the baseline with its link', async () => {
    const { props: given } = mount();

    expect(
      screen.getByText(
        '5 time slots · 06:00, 07:00 … 10:00 · each slot is a departure time; its prices hold until the next slot, and the 10:00 slot covers departures at 10:00 only.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^100% = the baseline of city instance Geneva 3 km v1: 10 to 70/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Edit the city instance →' }));
    expect(given.onEditInstance).toHaveBeenCalled();
  });
});

describe('DayToPrice · the date field', () => {
  const dateField = () => screen.getByRole('combobox', { name: /^Date/ });

  it('lists the dates offered with the window as its hint', async () => {
    const { props: given } = mount();

    expect(
      within(dateField())
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Mon 10 Mar 2025', 'Tue 11 Mar 2025', 'Wed 12 Mar 2025', 'Sat 15 Mar 2025']);
    expect(dateField()).toHaveValue('2025-03-11');
    expect(screen.getByText('Dates with service: 15 Dec 2024 to 13 Dec 2025')).toBeInTheDocument();
    await userEvent.selectOptions(dateField(), '2025-03-12');
    expect(given.onDate).toHaveBeenCalledWith('2025-03-12');
  });

  it('shows no date selected for a stored date the list does not hold', () => {
    mount({ date: '2026-01-05' });

    expect(dateField()).toHaveValue('');
    expect(dateField()).toBeEnabled();
  });

  it.each([
    [
      'trip_planner_unavailable',
      'The trip planner does not answer, or no worker reports it: dates cannot be offered.',
    ],
    [
      'dates_unavailable',
      "The trip planner's graph has no manifest or no service window, or this city data's service dates are not stored yet: dates cannot be offered.",
    ],
    [
      'timetable_mismatch',
      "The trip planner's graph was built from another timetable than this city data's: dates cannot be offered.",
    ],
    [
      'bike_feed_live',
      "The trip planner's graph was built before the frozen bike feed and reads the live one: dates cannot be offered.",
    ],
  ])('is disabled with the cause and how to fix it for %s', (code, cause) => {
    const refusal = datesRefusal(code, 'geneva-2026-11-30');
    if (refusal === null) throw new Error(`No refusal for ${code}.`);
    mount({ dates: { kind: 'refused', refusal } });

    expect(dateField()).toBeDisabled();
    expect(dateField()).toHaveValue('2025-03-11');
    expect(dateField()).toHaveAccessibleDescription(cause);
    const fix = within(screen.getByRole('region', { name: 'How to fix' }));
    expect(fix.getByText('Run the commands from the demo/ folder.')).toBeInTheDocument();
    expect(
      fix
        .getAllByRole('listitem')
        .map((item) => within(item).queryByRole('code')?.textContent ?? null),
    ).toEqual(refusal.steps.map((step) => step.command));
  });

  it('lists the steps of a graph on the live bike feed in order, with its note', () => {
    const refusal = datesRefusal('bike_feed_live', 'geneva-2026-11-30');
    if (refusal === null) throw new Error('No refusal for bike_feed_live.');
    mount({ dates: { kind: 'refused', refusal } });

    const fix = within(screen.getByRole('region', { name: 'How to fix' }));
    expect(fix.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      "Rebuild the trip planner's graph from this city data:make otp-graph DATASET=geneva-2026-11-30Copy",
      'Restart the trip planner, so that it serves the new graph:docker compose --profile otp restart otpCopy',
      "Reload this page after the worker's next report (every 30 s by default).",
    ]);
    expect(
      fix.getByText(
        'Do it while no pricing run is running: a slot still to run fails on a new graph or a restarting trip planner. The next run then asks the trip planner for the routes of every hub pair again, once.',
      ),
    ).toBeInTheDocument();
  });

  it('copies a command and says so, or says the browser refused it', async () => {
    const refusal = datesRefusal('bike_feed_live', 'geneva-2026-11-30');
    if (refusal === null) throw new Error('No refusal for bike_feed_live.');
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    mount({ dates: { kind: 'refused', refusal } });

    await user.click(
      screen.getByRole('button', { name: 'Copy docker compose --profile otp restart otp' }),
    );
    expect(writeText).toHaveBeenCalledWith('docker compose --profile otp restart otp');
    expect(await screen.findByText('Copied')).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error('Denied.'));
    await user.click(
      screen.getByRole('button', { name: 'Copy make otp-graph DATASET=geneva-2026-11-30' }),
    );
    expect(await screen.findByText('Not copied: the browser refused it')).toBeInTheDocument();
  });

  it('shows a failure with no known fix as its message alone', () => {
    mount({
      dates: { kind: 'refused', refusal: { cause: 'Bad Gateway.', steps: [], note: null } },
    });

    expect(dateField()).toBeDisabled();
    expect(screen.getByText('Bad Gateway.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'How to fix' })).toBeNull();
  });

  it('is disabled when the window holds no date with service', () => {
    mount({ dates: { kind: 'ready', dates: { ...sampleServiceDates, dates: [] } } });

    expect(dateField()).toBeDisabled();
    expect(
      screen.getByText(
        "No date with service in the trip planner's window (15 Dec 2024 to 13 Dec 2025).",
      ),
    ).toBeInTheDocument();
  });

  it('keeps the date being sent and ignores another while a date is busy', () => {
    const { props: given } = mount({ dateBusy: true });

    expect(dateField()).toHaveAttribute('aria-disabled', 'true');
    expect(dateField()).toBeEnabled();
    dateField().dispatchEvent(new Event('change', { bubbles: true }));
    expect(given.onDate).not.toHaveBeenCalled();
  });
});

describe('DayToPrice · from, to and every', () => {
  it('offers the times every 15 min and four frequencies, 1 h pressed', async () => {
    const { props: given } = mount();

    const from = screen.getByRole('combobox', { name: 'From' });
    expect(within(from).getAllByRole('option')).toHaveLength(96);
    const every = within(screen.getByRole('group', { name: 'Every' }));
    expect(every.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '15 min',
      '30 min',
      '1 h',
      '2 h',
    ]);
    expect(every.getByRole('button', { name: '1 h' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(every.getByRole('button', { name: '30 min' }));
    expect(given.onTimes).toHaveBeenLastCalledWith({ from: '0600', to: '1000', every: 30 });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /^To/ }), '1200');
    expect(given.onTimes).toHaveBeenLastCalledWith({ from: '0600', to: '1200', every: 60 });
  });

  it('shows the to-time message under To', () => {
    mount({ toMessage: true });

    expect(screen.getByText('The to-time must be after the from-time.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /^To/ })).toHaveAttribute('aria-invalid', 'true');
  });

  it('disables every control but the cells when read-only, and the cells while the day is busy', () => {
    const { rerender } = mount({ readOnly: true });
    for (const name of [/^Date/, 'From', /^To/]) {
      expect(screen.getByRole('combobox', { name })).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: '2 h' })).toBeDisabled();
    expect(raise()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Set every slot to 100%' })).toBeDisabled();
    expect(cell(/^07:00/)).toBeEnabled();

    rerender(<DayToPrice {...props()} dayBusy />);
    expect(cell(/^07:00/)).toBeDisabled();
    expect(raise()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Set every slot to 100%' })).toBeDisabled();
  });
});
