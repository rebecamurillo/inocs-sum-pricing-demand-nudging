import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeCityInstances } from '../../application/ports/fake-city-instance-gateway';
import {
  fakePricingGateway,
  sampleDayOf,
  sampleSealedPricing,
  sampleVersionSlots,
} from '../../application/ports/fake-pricing-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { PricingGateway } from '../../application/ports/pricing-gateway';
import { fakeRunGateway, sampleDayRun } from '../../application/ports/fake-run-gateway';
import { DEFAULT_LAYOUT } from '../../domain/layout';
import type { PricingVersion } from '../../domain/pricing-version';
import type { Run } from '../../domain/run';
import { GatewaysProvider } from '../hooks/gateways';
import { fakeMapFactory, installBrowserStubs } from '../map/fake-map';
import { MapFactoryProvider } from '../map/MapContext';
import { LabShell } from './LabShell';

const allowed = { allowed: true, reasons: [] };

const runningA: Run = sampleDayRun([{ slot: '0830', state: 'running', step: 'pricing_model' }], {
  id: 'run-pricing-A',
});

let stubs: ReturnType<typeof installBrowserStubs>;

beforeEach(() => {
  stubs = installBrowserStubs(false);
});

afterEach(() => {
  stubs.restore();
  window.location.hash = '';
});

describe('LabShell · the end of a pricing run on its own L-2', () => {
  it('stays on its ended state when the version turns `result` before the run is read again', async () => {
    let version: PricingVersion = sampleSealedPricing({
      state: 'running',
      runId: runningA.id,
      slotsEnded: 0,
      slotsPriced: 0,
    });
    const base = fakePricingGateway([version]);
    const pricing: PricingGateway = {
      ...base,
      list: () => Promise.resolve([version]),
      get: () => Promise.resolve(version),
      slots: () => Promise.resolve(sampleVersionSlots(version)),
      day: () => Promise.resolve(sampleDayOf(version)),
    };
    const runs = fakeRunGateway([runningA]);
    const gateways: Gateways = {
      systemStatus: {
        load: () =>
          Promise.resolve({
            components: [],
            canBuildInstances: allowed,
            canRunPricing: allowed,
            canSimulate: allowed,
            simulationRule: null,
          }),
      },
      layoutPreferences: { load: () => DEFAULT_LAYOUT, save: () => undefined },
      cityDatasets: { list: () => Promise.resolve([]) },
      basemap: { exists: () => Promise.resolve(false), url: () => '' },
      cityInstances: fakeCityInstances(),
      runs,
      pricing,
      trips: emptyTrips,
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    window.location.hash = '#/lab/geneva-3km.v1/pricing/A';
    render(
      <QueryClientProvider client={client}>
        <GatewaysProvider gateways={gateways}>
          <MapFactoryProvider factory={fakeMapFactory().factory}>
            <LabShell />
          </MapFactoryProvider>
        </GatewaysProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Cancel the run…' })).toBeEnabled();

    // The run list answers first: the version is read again and has its result, while the
    // cached run still says running (its own poll comes up to 2 s later).
    version = { ...version, state: 'result', slotsEnded: null, slotsPriced: 1 };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['pricing-version'] });
    });

    expect(
      await screen.findByRole('heading', { name: 'The day has ended · 1 of 1 slots priced' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open the results for full day' })).toBeVisible();
    // S-2 stays on its ended state: the end of a run never navigates by itself.
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/pricing/A');

    // Its way on is "Open the results for full day": Results for full day of the version.
    await userEvent.click(screen.getByRole('button', { name: 'Open the results for full day' }));
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/A');
    expect(
      await screen.findByRole('heading', { name: 'Results for full day · Version A · Version A' }),
    ).toBeVisible();
  });
});
