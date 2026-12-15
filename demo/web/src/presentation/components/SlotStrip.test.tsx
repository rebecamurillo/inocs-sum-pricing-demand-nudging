import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PricingVersionSlot } from '../../domain/pricing-version';
import { SlotStrip } from './SlotStrip';

const slot = (time: string, overrides: Partial<PricingVersionSlot> = {}): PricingVersionSlot => ({
  slot: time,
  level: 100,
  isLast: false,
  state: 'waiting',
  priced: false,
  currentStep: null,
  runId: 'run-day-A',
  failure: null,
  meanBikePrice: null,
  ...overrides,
});

const price = (value: number | null) => ({
  value,
  unit: 'chf_per_bike_leg',
  source: 'derived' as const,
});

const cell = (time: string) => {
  const found = screen.getByText(time).closest('li');
  if (found === null) throw new Error(`No cell ${time}.`);
  return within(found);
};

describe('SlotStrip', () => {
  it('shows one cell per slot in slot order, each state with its symbol and word, under its caption', () => {
    render(
      <SlotStrip
        origin="day"
        slots={[
          slot('0800', { state: 'done', priced: true, meanBikePrice: price(1.214) }),
          slot('0900', { state: 'failed' }),
          slot('1000', { state: 'running', currentStep: 'travellers_and_bikes' }),
          slot('1100'),
        ]}
      />,
    );

    expect(
      within(screen.getByRole('list', { name: 'Time slots of the day' }))
        .getAllByRole('listitem')
        .map((item) => item.firstChild?.textContent),
    ).toEqual(['08:00', '09:00', '10:00', '11:00']);
    expect(cell('08:00').getByText('✓ done')).toBeVisible();
    expect(cell('08:00').getByText('1.21')).toBeVisible();
    expect(cell('09:00').getByText('✕ failed')).toBeVisible();
    expect(cell('10:00').getByText('● running')).toBeVisible();
    expect(cell('10:00').getByText('travellers and bikes')).toBeVisible();
    expect(cell('11:00').getByText('○ waiting')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Under a done slot: its mean bike price, CHF per ride, computed from the model's flows",
      ),
    ).toBeVisible();
  });

  it('reads "not computed yet" without a current summary and "—" without a bike ride', () => {
    render(
      <SlotStrip
        origin="day"
        slots={[
          slot('0800', { state: 'done', priced: true, meanBikePrice: null }),
          slot('0900', { state: 'done', priced: true, meanBikePrice: price(null) }),
        ]}
      />,
    );

    expect(cell('08:00').getByText('not computed yet')).toBeVisible();
    expect(cell('09:00').getByText('—')).toBeVisible();
  });

  it('offers "Run this slot again" on every failed and not-run cell once the day has ended', async () => {
    const user = userEvent.setup();
    const onRerun = vi.fn();
    render(
      <SlotStrip
        origin="day"
        slots={[
          slot('0800', { state: 'done', priced: true, meanBikePrice: price(1) }),
          slot('0900', { state: 'failed' }),
          slot('1000', { state: 'not_run' }),
        ]}
        rerun={{ onRun: onRerun, disabled: (time) => time === '1000' }}
      />,
    );

    expect(cell('10:00').getByText('○ not priced · the run stopped')).toBeVisible();
    expect(cell('08:00').queryByRole('button')).not.toBeInTheDocument();
    expect(cell('10:00').getByRole('button', { name: 'Run this slot again' })).toBeDisabled();
    await user.click(cell('09:00').getByRole('button', { name: 'Run this slot again' }));
    expect(onRerun).toHaveBeenCalledWith('0900');
  });

  it('offers no "Run this slot again" on a migrated version', () => {
    render(
      <SlotStrip
        origin="one_period"
        slots={[slot('0830', { state: 'failed' })]}
        rerun={{ onRun: vi.fn(), disabled: () => false }}
      />,
    );

    expect(cell('08:30').getByText('✕ failed')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run this slot again' })).not.toBeInTheDocument();
  });

  it('marks the strip as scrolling sideways above 25 slots', () => {
    const many = Array.from({ length: 49 }, (_, at) =>
      slot(
        `${String(6 + Math.floor(at / 4)).padStart(2, '0')}${String((at % 4) * 15).padStart(2, '0')}`,
      ),
    );
    render(<SlotStrip origin="day" slots={many} />);

    expect(screen.getByRole('list', { name: 'Time slots of the day' })).toHaveAttribute(
      'data-scrolls',
      'true',
    );
  });
});
