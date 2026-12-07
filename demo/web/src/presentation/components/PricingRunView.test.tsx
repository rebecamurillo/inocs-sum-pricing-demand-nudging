import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fakeCityInstances,
  sampleMenu,
  sampleVersion,
} from '../../application/ports/fake-city-instance-gateway';
import {
  SAMPLE_MEAN_BIKE_PRICE,
  fakePricing,
  sampleDayPricing,
  sampleVersionSlots,
} from '../../application/ports/fake-pricing-gateway';
import {
  fakeRunGateway,
  sampleDayRun,
  type FakeRunGateway,
  type SampleSlot,
} from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { InstanceVersion } from '../../domain/city-instance';
import type { PricingVersion, PricingVersionSlots } from '../../domain/pricing-version';
import type { LabRoute } from '../../domain/route';
import type { Run } from '../../domain/run';
import { GatewaysProvider } from '../hooks/gateways';
import { PricingRunView } from './PricingRunView';

/** Version C: a day of three slots, 08:30 to 10:30, its day run `run-c`. */
const versionC = (overrides: Partial<PricingVersion> = {}): PricingVersion =>
  sampleDayPricing({
    id: 'geneva-3km.v1.C',
    letter: 'C',
    name: 'Version C',
    state: 'running',
    runId: 'run-c',
    keptFrom: { id: 'geneva-3km.v1.A', letter: 'A' },
    slotsEnded: 1,
    slotsPriced: 1,
    ...overrides,
  });

const RUNNING: readonly SampleSlot[] = [
  { slot: '0830', state: 'done' },
  { slot: '0930', state: 'running', step: 'pricing_model' },
  { slot: '1030', state: 'waiting' },
];

/** A day run of Version C, its server clock the browser's. */
function dayRun(slots: readonly SampleSlot[] = RUNNING, overrides: Partial<Run> = {}): Run {
  const run = sampleDayRun(slots, {
    id: 'run-c',
    subject: { type: 'pricing_version', id: 'geneva-3km.v1.C' },
    ...overrides,
  });
  // The steps ran up to now: the browser's clock is the server's.
  const shift = Date.now() - run.serverTime.getTime();
  const moved = (at: Date | null) => (at === null ? null : new Date(at.getTime() + shift));
  return {
    ...run,
    serverTime: new Date(),
    startedAt: moved(run.startedAt),
    finishedAt: run.finishedAt,
    steps: run.steps.map((step) => ({
      ...step,
      startedAt: moved(step.startedAt),
      finishedAt: moved(step.finishedAt),
    })),
  };
}

/** The `GET …/slots` answer of a version read from its day run's slots. */
function slotsOf(version: PricingVersion, run: Run): PricingVersionSlots {
  const changes = Object.fromEntries(
    (run.slots ?? []).map((slot) => [
      slot.slot,
      {
        state: slot.state,
        priced: slot.state === 'done',
        currentStep: slot.currentStep,
        failure: slot.failure,
        runId: run.id,
        meanBikePrice: slot.state === 'done' ? SAMPLE_MEAN_BIKE_PRICE : null,
      },
    ]),
  );
  return sampleVersionSlots(version, changes);
}

function mount(options: {
  version?: PricingVersion;
  runs?: Run[];
  advancedView?: boolean;
  onNavigate?: (route: LabRoute) => void;
  instance?: InstanceVersion;
}) {
  const version = options.version ?? versionC();
  const runs: FakeRunGateway = fakeRunGateway(options.runs ?? [dayRun()]);
  const own = (options.runs ?? [dayRun()]).find((run) => run.id === version.runId);
  const pricing = fakePricing(
    [sampleDayPricing(), version],
    {},
    own === undefined ? {} : { slots: { [version.id]: slotsOf(version, own) } },
  );
  const onNavigate = options.onNavigate ?? vi.fn();
  const instance = options.instance ?? { ...sampleVersion, lastSlotDurationS: 400 };
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: fakeCityInstances({
      menu: () => Promise.resolve(sampleMenu),
      version: () => Promise.resolve(instance),
    }),
    runs,
    pricing: pricing.gateway,
    trips: emptyTrips,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <PricingRunView
          instanceVersionId="geneva-3km.v1"
          instanceId="geneva-3km"
          number={1}
          letter="C"
          advancedView={options.advancedView ?? false}
          onNavigate={onNavigate}
        />
      </GatewaysProvider>
    </QueryClientProvider>,
  );
  return { runs, pricing, onNavigate };
}

const panel = () => within(screen.getByRole('region', { name: '09:30 · in progress' }));

afterEach(() => {
  vi.useRealTimers();
});

describe('PricingRunView running', () => {
  it('shows S-2 of a day version, without the period-bound parts of the earlier card', async () => {
    mount({
      instance: {
        ...sampleVersion,
        lastSlotDurationS: null,
        counts: {
          stops: 1412,
          bikeStations: 118,
          hubs: 64,
          hubPairsWithRoutes: null,
          travellers: null,
        },
        routes: null,
      },
    });

    expect(await screen.findByText('Pricing version · running')).toBeVisible();
    expect(screen.queryByText(/City instance ·/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Monday 08:00–09:00/)).not.toBeInTheDocument();
    expect(
      screen.queryByText('The result opens when both steps are done.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/hub pairs with routes/)).not.toBeInTheDocument();
  });

  it('shows the brief, the heading with the time left, the progress line, the panel with its clock and the bar', async () => {
    mount({});

    expect(
      await screen.findByText(
        'The pricing model runs once for every time slot of Mon 10 Mar 2025, 08:30 to 10:30, every 1 h. You can open other views: the run continues.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.',
      ),
    ).toBeVisible();
    expect(
      await screen.findByRole('heading', { name: 'Slot 2 of 3 · 09:30 · about 13 min 20 s left' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /^1 done · 1 running · 1 waiting · running for 12 min \d+ s · last time on this instance: 6 min 40 s per slot$/,
      ),
    ).toBeVisible();
    expect(panel().getByText('Pricing model')).toBeVisible();
    expect(panel().getByText(/^6 min \d+ s$/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancel the run…' })).toBeEnabled();
    expect(
      screen.getByText('The results for full day open when the last slot has ended.'),
    ).toBeVisible();
  });

  it('leaves the time left and the last time out when none was measured', async () => {
    mount({ instance: { ...sampleVersion, lastSlotDurationS: null } });

    expect(await screen.findByRole('heading', { name: 'Slot 2 of 3 · 09:30' })).toBeVisible();
    expect(screen.getByText(/running for/)).not.toHaveTextContent('last time');
  });

  it('opens the results for full day at the first priced slot once the day has ended', async () => {
    const user = userEvent.setup();
    const ended = dayRun(
      [
        { slot: '0830', state: 'failed' },
        { slot: '0930', state: 'done' },
        { slot: '1030', state: 'done' },
      ],
      { state: 'succeeded', finishedAt: new Date() },
    );
    const { onNavigate } = mount({
      version: versionC({ state: 'result', slotsEnded: null, slotsPriced: 2 }),
      runs: [ended],
    });

    await user.click(await screen.findByRole('button', { name: 'Open the results for full day' }));

    expect(onNavigate).toHaveBeenCalledWith({
      kind: 'result',
      instance: { instanceId: 'geneva-3km', version: 1 },
      letter: 'C',
      period: '0930',
    });
  });

  it('writes a kept step as reused and the traveller simulation running with its clock', async () => {
    mount({
      runs: [
        dayRun([
          { slot: '0830', state: 'done' },
          { slot: '0930', state: 'running', step: 'traveller_simulation', kept: 'routes' },
          { slot: '1030', state: 'waiting' },
        ]),
      ],
    });

    expect(await screen.findByText('reused')).toBeVisible();
    expect(
      panel().getByText('Traveller simulation, with these prices and with the flat price'),
    ).toBeVisible();
    expect(panel().getAllByText(/^\d+ min \d+ s$|^\d+ s$/).length).toBeGreaterThanOrEqual(2);
  });

  it('stays on its ended state when the run ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { runs, pricing, onNavigate } = mount({});
    await screen.findByRole('heading', { name: /^Slot 2 of 3/ });

    const ended = dayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'done' },
        { slot: '1030', state: 'done' },
      ],
      { state: 'succeeded', finishedAt: new Date() },
    );
    runs.put(ended);
    const done = versionC({ state: 'result', slotsEnded: null, slotsPriced: 3 });
    pricing.put(done, slotsOf(done, ended));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'The day has ended · 3 of 3 slots priced' }),
      ).toBeVisible();
    });
    expect(screen.getByRole('button', { name: 'Open the results for full day' })).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('stops the clock and says so while the runner is not answering', async () => {
    mount({
      runs: [
        dayRun(RUNNING, {
          runner: { alive: false, lastHeartbeatAt: new Date('2026-11-27T10:42:00Z') },
        }),
      ],
    });

    expect(await screen.findByText(/The runner has not answered since/)).toHaveTextContent(
      /The runner has not answered since .*\. The run is kept and starts again when the runner is back \(once\)\./,
    );
  });

  it('says a run was queued again after a stop of the runner', async () => {
    mount({ runs: [dayRun(RUNNING, { attempt: 2 })] });

    expect(
      await screen.findByText(
        'The runner stopped during Pricing model. The run was queued again (2nd attempt): Pricing model starts again from the beginning; steps before it are kept.',
      ),
    ).toBeVisible();
  });
});

describe('PricingRunView queued', () => {
  const ahead: Run = dayRun(RUNNING, {
    id: 'run-a2',
    subject: { type: 'pricing_version', id: 'geneva-3km.v1.B' },
  });
  const waiting: SampleSlot[] = [
    { slot: '0830', state: 'waiting' },
    { slot: '0930', state: 'waiting' },
    { slot: '1030', state: 'waiting' },
  ];
  const queued = dayRun(waiting, { state: 'queued', startedAt: null, queuePosition: 1 });

  it('says its place in line, shows every slot waiting and offers to remove it from the queue', async () => {
    const user = userEvent.setup();
    const { runs } = mount({
      version: versionC({ state: 'queued', slotsEnded: null, slotsPriced: 0 }),
      runs: [
        ahead,
        { ...queued, steps: queued.steps.map((step) => ({ ...step, startedAt: null })) },
      ],
    });

    expect(
      await screen.findByText(
        'Queued, 2nd in line: Version B is running. Runs go one at a time; this one starts when the run before it ends.',
      ),
    ).toBeVisible();
    expect(screen.getAllByText('○ waiting')).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Remove from the queue' }));
    expect(
      screen.getByText(
        'Cancel this run? Nothing has run yet. Version C stays in the menu as cancelled: you can run it again or duplicate it.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Remove from the queue' }));

    await waitFor(() => {
      expect(runs.calls).toContain('cancel run-c');
    });
  });
});

describe('PricingRunView cancelling', () => {
  it('asks the running day run\'s question in place, then sends the cancellation; "Keep running" goes back', async () => {
    const user = userEvent.setup();
    const { runs } = mount({});

    await user.click(await screen.findByRole('button', { name: 'Cancel the run…' }));
    expect(
      screen.getByText(
        'Cancel this run? The running slot stops and is not stored; slots already ended are kept. Version C keeps them: you can run each slot not priced again, or duplicate it.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Keep running' }));
    expect(screen.getByRole('button', { name: 'Cancel the run…' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Cancel the run…' }));
    await user.click(screen.getByRole('button', { name: 'Cancel the run' }));

    await waitFor(() => {
      expect(runs.calls).toContain('cancel run-c');
    });
  });
});

describe('PricingRunView failed', () => {
  const failedDay = (
    code: string,
    reason: string,
    step: 'pricing_model' | 'traveller_simulation' = 'pricing_model',
    slotCode = code === 'solver_no_solution' ? 'solver_no_solution' : 'stopped',
  ): Run =>
    dayRun(
      ['0830', '0930', '1030'].map((slot) => ({
        slot,
        state: 'failed' as const,
        failure: { step, code: slotCode, reason, hubPairs: null },
        stepCode: code,
      })),
      { state: 'failed', finishedAt: new Date(), failure: { step, code: slotCode, reason } },
    );
  const failedVersion = versionC({ state: 'failed', slotsEnded: null, slotsPriced: 0 });

  it('names each failed slot and its reason in words and offers no run again of the day', async () => {
    const { pricing } = mount({
      version: failedVersion,
      runs: [failedDay('solver_no_solution', 'the solver found no solution (status INFEASIBLE)')],
    });

    expect(
      await screen.findByText('08:30 failed: the pricing model found no solution.'),
    ).toBeVisible();
    expect(screen.getByText('10:30 failed: the pricing model found no solution.')).toBeVisible();
    expect(screen.queryByText("Open the run's log")).not.toBeInTheDocument();
    // A failed day is completed slot by slot: no "Run again" (story h2-4).
    expect(screen.queryByRole('button', { name: /^Run again/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(pricing.versions().find((version) => version.id === 'geneva-3km.v1.C')?.state).toBe(
      'failed',
    );
  });

  it('writes the check a slot stopped by its traveller simulation broke, and no run again of it', async () => {
    mount({
      version: failedVersion,
      runs: [
        failedDay(
          'simulation_check_failed',
          'the traveller simulation broke its check: the travellers of a pair do not add up',
          'traveller_simulation',
        ),
      ],
    });

    expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Run again from Traveller simulation' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        '08:30 failed: the traveller simulation broke its check (the travellers of a pair do not add up).',
      ),
    ).toBeVisible();
  });

  it('adds the stored reason and the log link in the Advanced view', async () => {
    mount({
      version: failedVersion,
      advancedView: true,
      runs: [failedDay('stage_error', 'RuntimeError: boom')],
    });

    expect(await screen.findByText(/RuntimeError: boom/)).toBeVisible();
    expect(screen.getByRole('link', { name: "Open the run's log" })).toHaveAttribute(
      'href',
      '/api/v1/runs/run-c/log',
    );
  });

  it('offers "Delete…" beside "Duplicate" and asks before deleting the failed version', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({
      version: failedVersion,
      runs: [failedDay('killed', 'the process was stopped by the system (signal 9)')],
    });

    await user.click(await screen.findByRole('button', { name: 'Delete…' }));

    expect(
      screen.getByText(/^Delete Version C · .+\? This removes its goals and its result\./),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Delete Version C' }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith({
        kind: 'instance',
        instance: { instanceId: 'geneva-3km', version: 1 },
        period: null,
      });
    });
  });

  it('duplicates into a draft and opens its L-2', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({
      version: failedVersion,
      runs: [failedDay('killed', 'the process was stopped by the system (signal 9)')],
    });

    await user.click(await screen.findByRole('button', { name: 'Duplicate' }));

    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'pricing', letter: 'B' }),
      );
    });
  });
});

describe('PricingRunView cancelled', () => {
  const cancelledVersion = versionC({ state: 'cancelled', slotsEnded: null, slotsPriced: 0 });

  it('writes where a claimed run stopped and offers "Duplicate", not "Run again" (card 7c)', async () => {
    mount({
      version: cancelledVersion,
      runs: [
        dayRun(
          [
            {
              slot: '0830',
              state: 'failed',
              failure: {
                step: 'pricing_model',
                code: 'stopped',
                reason: 'the run stopped',
                hubPairs: null,
              },
              stepCode: 'run_cancelled',
            },
            { slot: '0930', state: 'not_run' },
            { slot: '1030', state: 'not_run' },
          ],
          { state: 'cancelled', finishedAt: new Date('2026-11-27T10:00:00Z') },
        ),
      ],
    });

    expect(
      await screen.findByText(
        'Run cancelled during Pricing model on 27 Nov 2026. Steps before it are kept.',
      ),
    ).toBeVisible();
    expect(screen.getByText('08:30 failed: the run stopped.')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Run this slot again' })).toHaveLength(3);
    // The run started: its day is completed slot by slot (story h2-4).
    expect(screen.queryByRole('button', { name: 'Run again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel the run…' })).not.toBeInTheDocument();
  });

  it('offers "Run again" for a run cancelled while queued and never claimed, and sends it (card 7d)', async () => {
    const user = userEvent.setup();
    const never = dayRun(
      [
        { slot: '0830', state: 'not_run' },
        { slot: '0930', state: 'not_run' },
        { slot: '1030', state: 'not_run' },
      ],
      { state: 'cancelled', startedAt: null, finishedAt: new Date('2026-11-27T10:00:00Z') },
    );
    const { pricing } = mount({ version: cancelledVersion, runs: [never] });

    expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.queryByText(/Run cancelled during/)).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Time slots of the day' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run again' }));

    await waitFor(() => {
      expect(pricing.versions().find((version) => version.id === 'geneva-3km.v1.C')?.state).toBe(
        'queued',
      );
    });
  });
});
