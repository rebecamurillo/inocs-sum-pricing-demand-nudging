import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyCityInstances } from '../../application/ports/fake-city-instance-gateway';
import {
  fakePricing,
  fakePricingGateway,
  sampleDayPricing,
  sampleVersionSlots,
} from '../../application/ports/fake-pricing-gateway';
import type { PricingGateway } from '../../application/ports/pricing-gateway';
import {
  fakeRunGateway,
  sampleBuildSteps,
  sampleDayRun,
  sampleDaySimulationRun,
  sampleRunningBuild,
  sampleSlotRerun,
} from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { InstanceMenuEntry } from '../../domain/city-instance';
import type { Run } from '../../domain/run';
import { GatewaysProvider } from '../hooks/gateways';
import { RunLine } from './RunLine';

const entries: InstanceMenuEntry[] = [
  {
    id: 'geneva-3km',
    name: 'Geneva 3 km',
    datasetId: 'd',
    versions: [
      {
        id: 'geneva-3km.v2',
        number: 2,
        status: 'sealed',
        state: 'building',
        pricingVersionCount: 0,
        pricingVersionLetters: [],
      },
      {
        id: 'geneva-3km.v1',
        number: 1,
        status: 'sealed',
        state: 'ready',
        pricingVersionCount: 1,
        pricingVersionLetters: ['C'],
      },
    ],
  },
];

afterEach(() => {
  vi.useRealTimers();
});

/** The running build, 4 min 12 s old when read, on a server clock that follows the browser's. */
function live(overrides: Partial<Run> = {}): Run {
  return {
    ...sampleRunningBuild,
    startedAt: new Date(Date.now() - 252_000),
    serverTime: new Date(Date.now()),
    ...overrides,
  };
}

function mount(
  runs = fakeRunGateway([live()]),
  openVersionId: string | null = null,
  onOpen = vi.fn(),
  openPricingId: string | null = null,
  pricing: PricingGateway = fakePricingGateway(),
) {
  const onOpenResult = vi.fn();
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: emptyCityInstances,
    runs,
    pricing,
    trips: emptyTrips,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (open: string | null) => (
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <RunLine
          entries={entries}
          openVersionId={open}
          openPricingId={openPricingId}
          onOpen={onOpen}
          onOpenResult={onOpenResult}
        />
      </GatewaysProvider>
    </QueryClientProvider>
  );
  const rendered = render(view(openVersionId));
  return {
    runs,
    onOpen,
    onOpenResult,
    client,
    rerender: (open: string | null) => {
      rendered.rerender(view(open));
    },
  };
}

describe('RunLine', () => {
  it('reads "No run in progress" with no run', async () => {
    const { runs } = mount(fakeRunGateway());

    await waitFor(() => {
      expect(runs.calls).toContain('listActive');
    });
    expect(screen.getByText('No run in progress')).toBeVisible();
  });

  it('writes the running build with its clock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const runs = fakeRunGateway();
    const started = live();
    // The server's clock follows the browser's: each answer carries the time it was given.
    runs.listActive = () => Promise.resolve([{ ...started, serverTime: new Date(Date.now()) }]);
    mount(runs);

    expect(await screen.findByText('● Geneva 3 km v2 building · 4 min 12 s')).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText(/^● Geneva 3 km v2 building · 4 min 1[45] s$/)).toBeVisible();
  });

  it('counts the runs queued behind it', async () => {
    const queued = (id: string, position: number): Run => ({
      ...live(),
      id,
      state: 'queued',
      queuePosition: position,
      startedAt: null,
    });
    mount(fakeRunGateway([live(), queued('run-3', 1), queued('run-4', 2)]));

    expect(
      await screen.findByText('● Geneva 3 km v2 building · 4 min 12 s · 2 queued'),
    ).toBeVisible();
  });

  it('says the runner is not answering and stops the clock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount(fakeRunGateway([live({ runner: { alive: false, lastHeartbeatAt: null } })]));

    expect(await screen.findByText('● Geneva 3 km v2 · the runner is not answering')).toBeVisible();
  });

  it('polls every 2 s while a run shows and every 15 s when none does', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs } = mount();
    await screen.findByText(/building/);
    const reads = () => runs.calls.filter((call) => call === 'listActive').length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => {
      expect(reads()).toBe(2);
    });

    runs.put({ ...live(), state: 'succeeded', steps: sampleBuildSteps(5) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await screen.findByText(/ready/);
    const idle = reads();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(reads()).toBe(idle);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    await waitFor(() => {
      expect(reads()).toBe(idle + 1);
    });
  });

  it('says a build is ready when it ended while another view was open, and "Open" opens it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { runs, onOpen } = mount();
    await screen.findByText(/building/);

    runs.put({ ...live(), state: 'succeeded', steps: sampleBuildSteps(5) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(await screen.findByText(/^✓ Geneva 3 km v2: ready ·/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(onOpen).toHaveBeenCalledWith('geneva-3km', 2);
    expect(screen.getByText('No run in progress')).toBeVisible();
  });

  it('says nothing of a build that ended while its own L-1 was open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs } = mount(fakeRunGateway([live()]), 'geneva-3km.v2');
    await screen.findByText(/building/);

    runs.put({ ...live(), state: 'succeeded', steps: sampleBuildSteps(5) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(screen.getByText('No run in progress')).toBeVisible();
    });
    expect(screen.queryByText(/ready/)).not.toBeInTheDocument();
  });

  it('says nothing of a build that failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs } = mount();
    await screen.findByText(/building/);

    runs.put({ ...live(), state: 'failed' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(screen.getByText('No run in progress')).toBeVisible();
    });
  });
});

describe('RunLine · a pricing run', () => {
  /** Version C's day run at 09:30, 4 min 12 s after its first step started, on the browser's clock. */
  const pricing = (overrides: Partial<Run> = {}): Run => {
    const run = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'running', step: 'pricing_model' },
        { slot: '1030', state: 'waiting' },
      ],
      { id: 'run-pricing-C', subject: { type: 'pricing_version', id: 'geneva-3km.v1.C' } },
    );
    const shift = Date.now() - 252_000 - (run.steps[0]?.startedAt?.getTime() ?? 0);
    const moved = (at: Date | null) => (at === null ? null : new Date(at.getTime() + shift));
    return {
      ...run,
      startedAt: moved(run.startedAt),
      serverTime: new Date(Date.now()),
      steps: run.steps.map((step) => ({ ...step, startedAt: moved(step.startedAt) })),
      ...overrides,
    };
  };
  /** Version C with a result on two of its three slots, 08:30 failed. */
  const ended = (): PricingGateway => {
    const version = sampleDayPricing({
      id: 'geneva-3km.v1.C',
      letter: 'C',
      name: 'Version C',
      slotsPriced: 2,
    });
    const slots = sampleVersionSlots(version, {
      '0830': { state: 'failed', priced: false, meanBikePrice: null },
    });
    return fakePricing([version], {}, { slots: { [version.id]: slots } }).gateway;
  };

  it('names the running version, its slot, the slot time, its clock and the queue behind it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const queued = pricing({ id: 'run-q', state: 'queued', queuePosition: 1, startedAt: null });
    mount(fakeRunGateway([pricing(), queued]));

    expect(
      await screen.findByText(/^● Version C · slot 2 of 3 · 09:30 · 4 min \d+ s · 1 queued$/),
    ).toBeVisible();
  });

  it('keeps the pricing run line of a slot running again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const rerun = sampleSlotRerun('0930', 'running');
    mount(
      fakeRunGateway([
        {
          ...rerun,
          subject: { type: 'pricing_version', id: 'geneva-3km.v1.C' },
          startedAt: new Date(Date.now() - 252_000),
          serverTime: new Date(Date.now()),
        },
      ]),
    );

    expect(await screen.findByText(/^● Version C running · 4 min \d+ s$/)).toBeVisible();
  });

  it('says the runner is not answering and stops the clock', async () => {
    mount(
      fakeRunGateway([
        pricing({ runner: { alive: false, lastHeartbeatAt: new Date('2026-11-27T10:00:00Z') } }),
      ]),
    );

    expect(await screen.findByText('● Version C · the runner is not answering')).toBeVisible();
  });

  it('says the day is ready when the run ended elsewhere, and "Open" opens its first priced slot', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { runs, onOpenResult } = mount(fakeRunGateway([pricing()]), null, vi.fn(), null, ended());
    await screen.findByText(/^● Version C · slot 2 of 3/);

    runs.put(pricing({ state: 'succeeded' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(await screen.findByText(/^✓ Version C: day ready · 2 of 3 slots ·/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(onOpenResult).toHaveBeenCalledWith('geneva-3km', 1, 'C', '0930');
    expect(screen.getByText('No run in progress')).toBeVisible();
  });

  it('says the day is ready when a slot running again ended elsewhere', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const rerun = {
      ...sampleSlotRerun('0830', 'running'),
      subject: { type: 'pricing_version' as const, id: 'geneva-3km.v1.C' },
      startedAt: new Date(Date.now() - 60_000),
      serverTime: new Date(Date.now()),
    };
    const { runs } = mount(fakeRunGateway([rerun]), null, vi.fn(), null, ended());
    await screen.findByText(/^● Version C running/);

    runs.put({ ...rerun, state: 'succeeded' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(await screen.findByText(/^✓ Version C: day ready · 2 of 3 slots ·/)).toBeVisible();
  });

  it('says nothing of a run that ended while its own view was open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs } = mount(
      fakeRunGateway([pricing()]),
      'geneva-3km.v1',
      vi.fn(),
      'geneva-3km.v1.C',
    );
    await screen.findByText(/^● Version C · slot 2 of 3/);

    runs.put(pricing({ state: 'succeeded' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(screen.getByText('No run in progress')).toBeVisible();
    });
    expect(screen.queryByText(/day ready/)).not.toBeInTheDocument();
  });
});

describe('RunLine · a simulation run of a day version', () => {
  const simulation = (overrides: Partial<Run> = {}): Run => ({
    ...sampleDaySimulationRun('running'),
    startedAt: new Date(Date.now() - 252_000),
    serverTime: new Date(Date.now()),
    ...overrides,
  });

  it('writes the running simulation run as a simulation run, never as a day', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount(fakeRunGateway([simulation()]));

    expect(await screen.findByText(/^● Version A running · 4 min \d+ s$/)).toBeVisible();
    expect(screen.queryByText(/day ready/)).not.toBeInTheDocument();
  });

  it('says the result is ready when it ended elsewhere, never "day ready"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs } = mount(fakeRunGateway([simulation()]));
    await screen.findByText(/^● Version A running/);

    runs.put(simulation({ state: 'succeeded' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(await screen.findByText(/^✓ Version A: result ready ·/)).toBeVisible();
    expect(screen.queryByText(/day ready/)).not.toBeInTheDocument();
  });
});
