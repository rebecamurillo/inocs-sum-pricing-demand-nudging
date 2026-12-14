import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fakeCityInstances, sampleMenu } from '../../application/ports/fake-city-instance-gateway';
import {
  fakePricing,
  sampleDayPricing,
  samplePricingDraft,
  sampleSealedPricing,
  sampleVersionSlots,
} from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { PricingVersion } from '../../domain/pricing-version';
import { GatewaysProvider } from '../hooks/gateways';
import { InstanceMenu } from './InstanceMenu';

const day = (letter: string, overrides: Partial<PricingVersion>): PricingVersion =>
  sampleDayPricing({
    id: `geneva-3km.v1.${letter}`,
    letter,
    name: `Version ${letter}`,
    runId: `run-${letter}`,
    ...overrides,
  });

const versions: PricingVersion[] = [
  day('A', {}),
  day('B', { slotsPriced: 2 }),
  day('C', { state: 'running', slotsEnded: 1, slotsPriced: 1 }),
  day('E', { state: 'failed', slotsPriced: 0 }),
  day('F', { state: 'cancelled', slotsPriced: 0 }),
  day('G', { state: 'queued', slotsPriced: 0 }),
  sampleSealedPricing({ id: 'geneva-3km.v1.H', letter: 'H', name: 'Version H' }),
  sampleSealedPricing({
    id: 'geneva-3km.v1.J',
    letter: 'J',
    name: 'Version J',
    state: 'cancelled',
    slotsPriced: 0,
  }),
  samplePricingDraft({ id: 'geneva-3km.v1.K', letter: 'K', name: 'Version K' }),
];

function mount(
  current: { letter: string | null; kind: 'pricing' | 'day' | 'result' | null } = {
    letter: null,
    kind: null,
  },
) {
  const gap = versions[1];
  const pricing = fakePricing(
    versions,
    {},
    gap === undefined
      ? {}
      : {
          slots: {
            [gap.id]: sampleVersionSlots(gap, {
              '0830': { state: 'failed', priced: false, meanBikePrice: null },
            }),
          },
        },
  );
  const onNavigate = vi.fn();
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: fakeCityInstances(),
    runs: fakeRunGateway(),
    pricing: pricing.gateway,
    trips: emptyTrips,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <InstanceMenu
          entries={sampleMenu}
          open={{ instanceId: 'geneva-3km', versionId: 'geneva-3km.v1' }}
          setupCurrent={false}
          currentLetter={current.letter}
          currentKind={current.kind}
          queued={new Map([['geneva-3km.v1.G', 2]])}
          simulating={new Set()}
          onOpenVersion={vi.fn()}
          onNavigate={onNavigate}
          onKeyDown={vi.fn()}
        />
      </GatewaysProvider>
    </QueryClientProvider>,
  );
  return { onNavigate };
}

const route = (
  kind: 'pricing' | 'result' | 'day',
  letter: string,
  period: string | null = null,
) => ({
  kind,
  instance: { instanceId: 'geneva-3km', version: 1 },
  letter,
  period,
});

describe('InstanceMenu · pricing rows', () => {
  it('keeps the built accessible name and states, with counts, and describes each row by its day', async () => {
    mount();

    const rowA = await screen.findByRole('button', { name: 'Version A ✓ result' });
    expect(rowA).toHaveAccessibleDescription('Mon 10 Mar 2025 · 08:30–10:30 · every 1 h');
    expect(screen.getByRole('button', { name: 'Version B ✓ result · 2 of 3' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Version C ● running · 1 of 3' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Version E ✕ failed' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Version F cancelled' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Version G ◷ queued · 2nd' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'New version draft' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Version H ✓ result' })).toHaveAccessibleDescription(
      'Earlier one-period result · Mon 10 Mar 2025',
    );
    expect(screen.getByRole('button', { name: 'Version J cancelled' })).toHaveAccessibleDescription(
      'Earlier one-period version · Mon 10 Mar 2025',
    );
  });

  it('opens Results for full day of a result, also with a slot not priced, and a running, failed or cancelled version at L-2', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount();

    await user.click(await screen.findByRole('button', { name: 'Version A ✓ result' }));
    expect(onNavigate).toHaveBeenLastCalledWith(route('day', 'A'));

    await user.click(screen.getByRole('button', { name: 'Version B ✓ result · 2 of 3' }));
    expect(onNavigate).toHaveBeenLastCalledWith(route('day', 'B'));

    for (const [name, letter] of [
      ['Version C ● running · 1 of 3', 'C'],
      ['Version E ✕ failed', 'E'],
      ['Version F cancelled', 'F'],
    ] as const) {
      await user.click(screen.getByRole('button', { name }));
      expect(onNavigate).toHaveBeenLastCalledWith(route('pricing', letter));
    }
  });
});

describe('InstanceMenu · the children of the open version with a result', () => {
  const children = () =>
    screen
      .getAllByRole('button')
      .filter((item) => /^Results (for full day|per time slot)$/.test(item.textContent));

  it('lists "Results for full day" and "Results per time slot" under the open version, in this order, the day view marked current', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({ letter: 'B', kind: 'day' });

    const day = await screen.findByRole('button', { name: 'Results for full day' });
    const slot = screen.getByRole('button', { name: 'Results per time slot' });
    expect(children()).toEqual([day, slot]);
    const row = screen.getByRole('button', { name: 'Version B ✓ result · 2 of 3' });
    expect(row.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(day).toHaveAttribute('aria-current', 'page');
    expect(slot).not.toHaveAttribute('aria-current');
    expect(row).not.toHaveAttribute('aria-current');
    expect(day).toHaveAttribute('data-menu-item');

    await user.click(day);
    expect(onNavigate).toHaveBeenLastCalledWith(route('day', 'B'));
    // 08:30 failed: Results per time slot opens at the first priced slot.
    await user.click(slot);
    await waitFor(() => {
      expect(onNavigate).toHaveBeenLastCalledWith(route('result', 'B', '0930'));
    });
  });

  it('marks "Results per time slot" on the result route, and the row on its L-2 route', async () => {
    mount({ letter: 'A', kind: 'result' });
    const slot = await screen.findByRole('button', { name: 'Results per time slot' });
    expect(slot).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Results for full day' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByRole('button', { name: 'Version A ✓ result' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('marks "Pricing goals and run" while its L-2 route is open, the row and the other children unmarked', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({ letter: 'A', kind: 'pricing' });
    const pricing = await screen.findByRole('button', { name: 'Pricing goals and run' });
    expect(pricing).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Version A ✓ result' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(children()).toHaveLength(2);
    for (const item of children()) expect(item).not.toHaveAttribute('aria-current');
    // Every slot priced: Results per time slot opens at the first slot.
    await user.click(screen.getByRole('button', { name: 'Results per time slot' }));
    expect(onNavigate).toHaveBeenLastCalledWith(route('result', 'A', '0830'));
  });

  it('opens the L-2 of a version with a result, a slot not priced included, from "Pricing goals and run", first of its children', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({ letter: 'B', kind: 'day' });
    const pricing = await screen.findByRole('button', { name: 'Pricing goals and run' });
    const day = screen.getByRole('button', { name: 'Results for full day' });
    expect(pricing.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pricing).not.toHaveAttribute('aria-current');
    expect(pricing).toHaveAttribute('data-menu-item');

    await user.click(pricing);

    expect(onNavigate).toHaveBeenLastCalledWith(route('pricing', 'B'));
  });

  it('has no child under a version without a result, nor under a version that is not open', async () => {
    mount({ letter: 'C', kind: 'pricing' });
    expect(
      await screen.findByRole('button', { name: 'Version C ● running · 1 of 3' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(children()).toHaveLength(0);
  });

  it('marks the row of a version without a result at its day link, which shows its L-2', async () => {
    mount({ letter: 'C', kind: 'day' });
    expect(
      await screen.findByRole('button', { name: 'Version C ● running · 1 of 3' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(children()).toHaveLength(0);
  });
});
