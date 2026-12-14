import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { emptyCityInstances } from '../../application/ports/fake-city-instance-gateway';
import { fakePricingGateway, sampleDayPricing } from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway, sampleRunningBuild } from '../../application/ports/fake-run-gateway';
import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { Run } from '../../domain/run';
import { GatewaysProvider } from './gateways';
import {
  pricingDayKey,
  pricingSlotsKey,
  usePricingActions,
  usePricingRunSync,
} from './usePricingVersions';

function setup() {
  const version = sampleDayPricing({ state: 'result' });
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: emptyCityInstances,
    runs: fakeRunGateway([]),
    pricing: fakePricingGateway([version]),
    trips: emptyTrips,
  };
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>{children}</GatewaysProvider>
    </QueryClientProvider>
  );
  return { version, invalidate, wrapper };
}

const keys = (invalidate: ReturnType<typeof setup>['invalidate']) =>
  invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));

describe('Results for full day reads its day again when a run changes it', () => {
  it('reads the day again once a slot of the version is queued again', async () => {
    const { version, invalidate, wrapper } = setup();
    const { result } = renderHook(() => usePricingActions(), { wrapper });

    await act(async () => {
      await result.current.runSlot.mutateAsync({ id: version.id, slot: '0830' });
    });

    expect(keys(invalidate)).toContain(JSON.stringify(pricingDayKey(version.id)));
  });

  it('reads the day and the slots again once the slots not priced are queued in one run', async () => {
    const { version, invalidate, wrapper } = setup();
    const { result } = renderHook(() => usePricingActions(), { wrapper });

    await act(async () => {
      await result.current.runUnpriced.mutateAsync(version.id);
    });

    expect(keys(invalidate)).toContain(JSON.stringify(pricingDayKey(version.id)));
    expect(keys(invalidate)).toContain(JSON.stringify(pricingSlotsKey(version.id)));
  });

  it('reads every day again when the followed run changes state', () => {
    const { invalidate, wrapper } = setup();
    const running: Run = sampleRunningBuild;
    const ended: Run = { ...running, state: 'succeeded' };
    const { rerender } = renderHook(
      ({ run }) => {
        usePricingRunSync(run);
      },
      {
        wrapper,
        initialProps: { run: running },
      },
    );

    rerender({ run: ended });

    expect(keys(invalidate)).toContain(JSON.stringify(['pricing-day']));
  });
});
