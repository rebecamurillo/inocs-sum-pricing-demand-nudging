import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ComparedVersion, DayLinePoint } from '../../domain/comparison';
import type { ResultNumber } from '../../domain/pricing-result';
import { CompareDayLines } from './CompareDayLines';

const point = (
  slot: string,
  state: DayLinePoint['state'] = 'priced',
  mean: number | null = 1.2,
  isLast = false,
): DayLinePoint => ({
  slot,
  isLast,
  state,
  meanBikePrice:
    state === 'priced'
      ? { value: mean, unit: 'chf_per_bike_leg', source: 'derived', group: 'headline' }
      : null,
});

const flat = (value: number): ResultNumber => ({
  value,
  unit: 'chf',
  source: 'input',
  group: 'headline',
});

function version(
  letter: string,
  date: string,
  every: number,
  dayLine: readonly DayLinePoint[],
  flatPrice = 1,
): ComparedVersion {
  return {
    id: `geneva-3km.v1.${letter}`,
    letter,
    name: `Version ${letter}`,
    origin: 'day',
    date,
    every,
    goals: { flat_price_per_ride_chf: flat(flatPrice) },
    slotPresent: true,
    slotState: 'priced',
    levelPercent: 100,
    nearestSlots: { before: null, after: null },
    dayLine,
    flatReference: 'f',
    packageCommit: null,
    packageFingerprint: 'fp',
    simulations: [],
    solveKey: letter,
  };
}

/** C every 1 h from 06:00 to 10:00, 09:00 not priced; D every 30 min from 07:00 to 08:00, 07:30 not summarised. */
const C = version('C', '2025-03-11', 60, [
  point('0600', 'priced', 1.1),
  point('0700', 'priced', 1.3),
  point('0800', 'priced', 1.2),
  point('0900', 'not_priced'),
  point('1000', 'priced', 0.9, true),
]);
const D = version(
  'D',
  '2025-03-15',
  30,
  [
    point('0700', 'priced', 1.0),
    point('0730', 'not_summarised'),
    point('0800', 'priced', 0.8, true),
  ],
  1.5,
);

describe('CompareDayLines', () => {
  it('draws one labelled step line per version, a break at a slot not priced, never a zero', () => {
    const { container } = render(<CompareDayLines versions={[C, D]} slot="0800" />);

    const chart = screen.getByRole('img', { name: "Mean bike price per slot, each version's day" });
    const lineC = container.querySelector('[data-letter="C"] [data-kind="line"]');
    const path = lineC?.getAttribute('d') ?? '';
    // 06:00 to 09:00 drawn, then the break at 09:00 lifts the pen: one move only before it.
    expect(path.match(/M/g)).toHaveLength(1);
    expect(path).not.toMatch(/NaN/);
    // D: 07:00 holds to 07:30, then 07:30 (not summarised) is a break.
    const lineD = container.querySelector('[data-letter="D"] [data-kind="line"]');
    expect(lineD?.getAttribute('d')?.match(/M/g)).toHaveLength(1);
    expect(within(chart).getByText('C · Tue 11 Mar')).toBeInTheDocument();
    expect(within(chart).getByText('D · Sat 15 Mar')).toBeInTheDocument();
  });

  it('marks each last slot with a dot, and the flat prices dashed with their label', () => {
    const { container } = render(<CompareDayLines versions={[C, D]} slot="0800" />);

    expect(container.querySelectorAll('[data-kind="last"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-kind="flat"]')).toHaveLength(2);
    expect(screen.getByText('flat price 1.00')).toBeInTheDocument();
    expect(screen.getByText('flat price 1.50')).toBeInTheDocument();
  });

  it('draws the green line at the selector slot, even at a time no version has', () => {
    const { container, rerender } = render(<CompareDayLines versions={[C, D]} slot="0800" />);
    const at0800 = Number(container.querySelector('[data-kind="slot"]')?.getAttribute('x1'));

    rerender(<CompareDayLines versions={[C, D]} slot="0730" />);
    const at0730 = Number(container.querySelector('[data-kind="slot"]')?.getAttribute('x1'));

    expect(at0730).toBeLessThan(at0800);
    expect(Number.isFinite(at0730)).toBe(true);
  });

  it('puts the versions on clock time: 07:30 lies halfway between 07:00 and 08:00', () => {
    const { container } = render(<CompareDayLines versions={[C, D]} slot="0730" />);
    const times = [...container.querySelectorAll('[data-kind="time"]')];
    const x = (text: string) =>
      Number(times.find((item) => item.textContent === text)?.getAttribute('x'));

    expect(times.map((item) => item.textContent)).toEqual([
      '06:00',
      '07:00',
      '07:30',
      '08:00',
      '09:00',
      '10:00',
    ]);
    expect(x('07:30') - x('07:00')).toBeCloseTo(x('08:00') - x('07:30'));
    expect(x('09:00') - x('08:00')).toBeCloseTo(2 * (x('08:00') - x('07:30')));
  });

  it('captions the grids and opens its Table view', async () => {
    render(<CompareDayLines versions={[C, D]} slot="0800" />);

    expect(
      screen.getByText(
        'On clock time: C every 1 h from 06:00 to 10:00 (09:00 not priced), D every 30 min from 07:00 to 08:00. The green line is the slot compared below.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("computed from the model's flows")).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Table' }));

    const table = screen.getByRole('table', {
      name: "Mean bike price per slot, each version's day",
    });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) =>
        within(row)
          .getAllByRole(row.querySelector('td') === null ? 'columnheader' : 'cell')
          .map((cell) => cell.textContent),
      );
    expect(rows[0]).toEqual(['Slot', 'C · Tue 11 Mar', 'D · Sat 15 Mar']);
    expect(within(table).getByRole('rowheader', { name: '07:30' }).closest('tr')).toHaveTextContent(
      '07:30—not computed yet',
    );
    expect(within(table).getByRole('rowheader', { name: '09:00' }).closest('tr')).toHaveTextContent(
      '09:00not priced—',
    );
    expect(within(table).getByRole('rowheader', { name: '08:00' }).closest('tr')).toHaveTextContent(
      '08:001.200.80',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('scrolls sideways above 25 slots and fits its box up to 25', () => {
    const many = Array.from({ length: 49 }, (_, at) => {
      const minutesOfDay = 6 * 60 + 15 * at;
      const slot = `${String(Math.floor(minutesOfDay / 60)).padStart(2, '0')}${String(minutesOfDay % 60).padStart(2, '0')}`;
      return point(slot, 'priced', 1, at === 48);
    });
    const { container, rerender } = render(<CompareDayLines versions={[C, D]} slot="0800" />);
    expect(container.querySelector('[data-scrolls]')).toBeNull();

    rerender(<CompareDayLines versions={[version('E', '2025-03-11', 15, many), D]} slot="1200" />);

    expect(container.querySelector('[data-scrolls]')).not.toBeNull();
  });
});
