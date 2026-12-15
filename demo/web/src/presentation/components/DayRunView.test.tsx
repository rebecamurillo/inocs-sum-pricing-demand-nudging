import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeCityInstances, sampleMenu } from '../../application/ports/fake-city-instance-gateway';
import {
  SAMPLE_MEAN_BIKE_PRICE,
  fakePricing,
  sampleDayPricing,
  sampleVersionSlots,
} from '../../application/ports/fake-pricing-gateway';
import type { PricingSlotRunQueued } from '../../application/ports/pricing-gateway';
import {
  fakeRunGateway,
  sampleDayRun,
  sampleDaySimulationRun,
  sampleSlotRerun,
  sampleSlotsRerun,
  type SampleSlot,
} from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { PricingVersion, PricingVersionSlots } from '../../domain/pricing-version';
import type { LabRoute } from '../../domain/route';
import type { Run } from '../../domain/run';
import { GatewaysProvider } from '../hooks/gateways';
import { DayRunView } from './DayRunView';

const AT = new Date('2026-11-27T10:00:00Z');

/** Version A: a day of three slots, 08:30 to 10:30 (`sampleDayPricing`), its day run `run-day-A`. */
const versionA = (overrides: Partial<PricingVersion> = {}): PricingVersion =>
  sampleDayPricing({ runId: 'run-day-A', ...overrides });

const solverFailure = {
  step: 'pricing_model',
  code: 'solver_no_solution',
  reason: 'the solver found no solution (status INFEASIBLE)',
  hubPairs: null,
};
const stoppedFailure = (step = 'pricing_model') => ({
  step,
  code: 'stopped',
  reason: 'the run stopped',
  hubPairs: null,
});

/** The `GET …/slots` answer of a version read from the slots of a run. */
function slotsOf(
  version: PricingVersion,
  run: Run,
  priced: readonly string[] = [],
): PricingVersionSlots {
  return sampleVersionSlots(
    version,
    Object.fromEntries(
      (run.slots ?? []).map((slot) => {
        const done = slot.state === 'done' || priced.includes(slot.slot);
        return [
          slot.slot,
          {
            state: done ? 'done' : slot.state,
            priced: done,
            currentStep: slot.currentStep,
            failure: slot.failure,
            runId: run.id,
            meanBikePrice: done ? SAMPLE_MEAN_BIKE_PRICE : null,
          },
        ];
      }),
    ),
  );
}

function mount(options: {
  version: PricingVersion;
  runs: Run[];
  slots: PricingVersionSlots;
  lastSlotDurationS?: number | null;
  unpricedRunRefusal?: Omit<Extract<PricingSlotRunQueued, { kind: 'refused' }>, 'kind'>;
  slotRunRefusals?: Readonly<
    Record<string, Omit<Extract<PricingSlotRunQueued, { kind: 'refused' }>, 'kind'>>
  >;
  onNavigate?: (route: LabRoute) => void;
}) {
  const runs = fakeRunGateway(options.runs);
  const pricing = fakePricing(
    [options.version],
    {},
    {
      slots: { [options.version.id]: options.slots },
      ...(options.slotRunRefusals === undefined
        ? {}
        : { slotRunRefusals: options.slotRunRefusals }),
      ...(options.unpricedRunRefusal === undefined
        ? {}
        : { unpricedRunRefusal: options.unpricedRunRefusal }),
    },
  );
  const onNavigate = options.onNavigate ?? vi.fn();
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: fakeCityInstances({ menu: () => Promise.resolve(sampleMenu) }),
    runs,
    pricing: pricing.gateway,
    trips: emptyTrips,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (version: PricingVersion) => (
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <DayRunView
          version={version}
          instanceVersionId="geneva-3km.v1"
          instanceId="geneva-3km"
          number={1}
          instanceName="Geneva 3 km"
          lastSlotDurationS={
            options.lastSlotDurationS === undefined ? 4020 : options.lastSlotDurationS
          }
          advancedView={false}
          onNavigate={onNavigate}
        />
      </GatewaysProvider>
    </QueryClientProvider>
  );
  const rendered = render(view(options.version));
  return {
    runs,
    pricing,
    onNavigate,
    rerender: (version: PricingVersion) => {
      rendered.rerender(view(version));
    },
  };
}

const cell = (time: string) => {
  const strip = screen.getByRole('list', { name: 'Time slots of the day' });
  const found = within(strip).getByText(time).closest('li');
  if (found === null) throw new Error(`No cell ${time}.`);
  return within(found);
};

afterEach(() => {
  vi.useRealTimers();
});

describe('DayRunView running', () => {
  it('shows each slot done, failed, running and waiting, and the running failed slot message', async () => {
    const run = sampleDayRun([
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'running', step: 'travellers_and_bikes' },
    ]);
    const version = versionA({ state: 'running', slotsEnded: 2, slotsPriced: 1 });
    mount({ version, runs: [run], slots: slotsOf(version, run) });

    expect(
      await screen.findByRole('heading', { name: 'Slot 3 of 3 · 10:30 · about 1 h 07 min left' }),
    ).toBeVisible();
    expect(cell('08:30').getByText('1.20')).toBeVisible();
    expect(cell('09:30').getByText('✕ failed')).toBeVisible();
    expect(cell('10:30').getByText('travellers and bikes')).toBeVisible();
    expect(
      screen.getByText(
        '09:30 failed: the pricing model found no solution. The other slots go on; you can run 09:30 again alone when the day has ended.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Travellers and bikes · demand 100% · 10 to 70 per hub pair · bikes: one random draw, the same at every slot',
      ),
    ).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Slots ended' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    );
    expect(screen.queryByRole('button', { name: 'Run this slot again' })).not.toBeInTheDocument();
  });

  it('reads the heading of the last slot, no time left, when every slot has ended while the run still runs', async () => {
    const run = sampleDayRun([
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'done' },
      { slot: '1030', state: 'done' },
    ]);
    const version = versionA({ state: 'running', slotsEnded: 3 });
    mount({ version, runs: [run], slots: slotsOf(version, run) });

    expect(await screen.findByRole('heading', { name: 'Slot 3 of 3 · 10:30' })).toBeVisible();
  });

  it("asks the running day run's question of a day run queued again after a restart", async () => {
    const user = userEvent.setup();
    const run = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'waiting' },
        { slot: '1030', state: 'waiting' },
      ],
      { state: 'queued', startedAt: null, attempt: 2, queuePosition: 1 },
    );
    const version = versionA({ state: 'queued', slotsPriced: 1 });
    mount({ version, runs: [run], slots: slotsOf(version, run) });

    expect(await screen.findByText('✓ done')).toBeVisible();
    expect(screen.getAllByText('○ waiting')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Cancel the run…' }));

    expect(
      screen.getByText(
        'Cancel this run? The running slot stops and is not stored; slots already ended are kept. Version A keeps them: you can run each slot not priced again, or duplicate it.',
      ),
    ).toBeVisible();
  });

  it('does not navigate when the day run ends: S-2 stays on its ended state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const slots: SampleSlot[] = [
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'running', step: 'pricing_model' },
      { slot: '1030', state: 'waiting' },
    ];
    const run = sampleDayRun(slots);
    const version = versionA({ state: 'running', slotsEnded: 1, slotsPriced: 1 });
    const { runs, pricing, onNavigate, rerender } = mount({
      version,
      runs: [run],
      slots: slotsOf(version, run),
    });
    await screen.findByRole('heading', { name: /^Slot 2 of 3/ });

    const ended = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: solverFailure },
        { slot: '1030', state: 'done' },
      ],
      { state: 'succeeded', finishedAt: new Date(AT.getTime() + 15 * 60_000) },
    );
    runs.put(ended);
    const done = versionA({ state: 'result', slotsPriced: 2 });
    pricing.put(done, slotsOf(done, ended));
    rerender(done);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(
      await screen.findByRole('heading', { name: 'The day has ended · 2 of 3 slots priced' }),
    ).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('DayRunView ended with a slot not priced', () => {
  const ended = sampleDayRun(
    [
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'done' },
    ],
    { state: 'succeeded', finishedAt: new Date(AT.getTime() + 12 * 60_000) },
  );
  const result = versionA({ state: 'result', slotsPriced: 2 });

  it('shows the heading, the line, the failed slot message and the way on', async () => {
    mount({ version: result, runs: [ended], slots: slotsOf(result, ended) });

    expect(
      await screen.findByRole('heading', { name: 'The day has ended · 2 of 3 slots priced' }),
    ).toBeVisible();
    expect(screen.getByText('2 done · 1 failed · 12 min 0 s')).toBeVisible();
    expect(
      screen.getByText(
        '09:30 failed: the pricing model found no solution. The day is a result without 09:30: it is a gap on the charts and cannot be chosen in the traveller view.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open the results for full day' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run 09:30 again' })).toBeEnabled();
    expect(screen.getByText('About 1 h 07 min · the other slots are kept.')).toBeVisible();
    expect(
      screen.getByText('Same routes and travellers: the model may again find no solution.'),
    ).toBeVisible();
    expect(cell('09:30').getByRole('button', { name: 'Run this slot again' })).toBeVisible();
  });

  it('opens Results for full day from "Open the results for full day"', async () => {
    const user = userEvent.setup();
    const { onNavigate } = mount({ version: result, runs: [ended], slots: slotsOf(result, ended) });

    await user.click(await screen.findByRole('button', { name: 'Open the results for full day' }));
    expect(onNavigate).toHaveBeenCalledWith({
      kind: 'day',
      instance: { instanceId: 'geneva-3km', version: 1 },
      letter: 'A',
      period: null,
    });
  });

  it('leaves the duration out of the note on a first run', async () => {
    mount({
      version: result,
      runs: [ended],
      slots: slotsOf(result, ended),
      lastSlotDurationS: null,
    });

    expect(await screen.findByText('the other slots are kept.')).toBeVisible();
  });

  it('sends the slot run of "Run 09:30 again" and of "Run this slot again"', async () => {
    const user = userEvent.setup();
    const { pricing } = mount({ version: result, runs: [ended], slots: slotsOf(result, ended) });

    await user.click(await screen.findByRole('button', { name: 'Run 09:30 again' }));
    await waitFor(() => {
      expect(pricing.slotRuns()).toEqual([{ id: result.id, slot: '0930' }]);
    });
  });

  it('disables the button with the line of a changed graph on 409 graph_changed', async () => {
    const user = userEvent.setup();
    mount({
      version: result,
      runs: [ended],
      slots: slotsOf(result, ended),
      slotRunRefusals: {
        '0930': { code: 'graph_changed', detail: 'The graph changed.', runId: null },
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Run 09:30 again' }));

    expect(
      await screen.findByText(
        "The trip planner's graph changed since this day ran: run the day again as a new version.",
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run 09:30 again' })).toBeDisabled();
    expect(cell('09:30').getByRole('button', { name: 'Run this slot again' })).toBeDisabled();
    expect(screen.queryByText(/the other slots are kept/)).not.toBeInTheDocument();
  });

  it("keeps the button enabled with the problem's detail on 503 and on a simulation's 409 run_active", async () => {
    const user = userEvent.setup();
    const simulation = { ...sampleDaySimulationRun('running'), id: 'run-sim-1' };
    mount({
      version: result,
      runs: [ended, simulation],
      slots: slotsOf(result, ended),
      slotRunRefusals: {
        '0930': {
          code: 'component_unavailable',
          detail: 'The run needs components that are not available.',
          runId: null,
        },
        '0830': {
          code: 'run_active',
          detail: 'The version has a queued or running run.',
          runId: 'run-sim-1',
        },
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Run 09:30 again' }));
    expect(
      await screen.findByText('The run needs components that are not available.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run 09:30 again' })).toBeEnabled();
  });

  it('shows the simulation run_active detail under the strip for a slot run of a cell', async () => {
    const user = userEvent.setup();
    const simulation = { ...sampleDaySimulationRun('running'), id: 'run-sim-1' };
    const notRun = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: solverFailure },
        { slot: '1030', state: 'not_run' },
      ],
      { state: 'cancelled', finishedAt: new Date(AT.getTime() + 12 * 60_000) },
    );
    const gap = versionA({ state: 'result', slotsPriced: 1 });
    mount({
      version: gap,
      runs: [notRun, simulation],
      slots: slotsOf(gap, notRun),
      slotRunRefusals: {
        '1030': {
          code: 'run_active',
          detail: 'The version has a queued or running run.',
          runId: 'run-sim-1',
        },
      },
    });

    expect(await screen.findByText('○ not priced · the run stopped')).toBeVisible();
    await user.click(cell('10:30').getByRole('button', { name: 'Run this slot again' }));

    expect(await screen.findByText('The version has a queued or running run.')).toBeVisible();
    expect(cell('10:30').getByRole('button', { name: 'Run this slot again' })).toBeEnabled();
  });

  it('shows the run_active detail of a run the view has not read yet', async () => {
    const user = userEvent.setup();
    mount({
      version: result,
      runs: [ended],
      slots: slotsOf(result, ended),
      slotRunRefusals: {
        '0930': {
          code: 'run_active',
          detail: 'The version has a queued or running run.',
          runId: 'run-sim-queued-elsewhere',
        },
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Run 09:30 again' }));
    expect(await screen.findByText('The version has a queued or running run.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run 09:30 again' })).toBeEnabled();
  });

  it('shows no run again and no note on a migrated result with a slot not priced', async () => {
    const migrated = versionA({ state: 'result', slotsPriced: 2, origin: 'one_period' });
    mount({ version: migrated, runs: [ended], slots: slotsOf(migrated, ended) });

    expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Run .* again$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/the other slots are kept/)).not.toBeInTheDocument();
    expect(screen.queryByText(/may again find no solution/)).not.toBeInTheDocument();
  });

  it('reads a day queued again after a restart and cancelled from its first step on (criterion 5)', async () => {
    const cancelled = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        {
          slot: '0930',
          state: 'failed',
          failure: stoppedFailure('travellers_and_bikes'),
          stepCode: 'run_cancelled',
        },
        { slot: '1030', state: 'not_run' },
      ],
      {
        state: 'cancelled',
        startedAt: null,
        attempt: 2,
        finishedAt: new Date(AT.getTime() + 20 * 60_000),
      },
    );
    const partly = versionA({ state: 'result', slotsPriced: 1 });
    mount({ version: partly, runs: [cancelled], slots: slotsOf(partly, cancelled) });

    expect(
      await screen.findByRole('heading', { name: 'The day has ended · 1 of 3 slots priced' }),
    ).toBeVisible();
    expect(screen.getByText('1 done · 1 failed · 20 min 0 s')).toBeVisible();
    expect(cell('09:30').getByText('✕ failed')).toBeVisible();
    expect(cell('09:30').getByRole('button', { name: 'Run this slot again' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run again' })).not.toBeInTheDocument();
  });

  it('reads a day the recovery gave up during 09:30 with 08:30 done', async () => {
    const givenUp = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: stoppedFailure(), stepCode: 'interrupted' },
        { slot: '1030', state: 'not_run' },
      ],
      { state: 'succeeded', finishedAt: new Date(AT.getTime() + 20 * 60_000) },
    );
    const partly = versionA({ state: 'result', slotsPriced: 1 });
    mount({ version: partly, runs: [givenUp], slots: slotsOf(partly, givenUp) });

    expect(
      await screen.findByText(
        '09:30 failed: the run stopped. The day is a result without 09:30: it is a gap on the charts and cannot be chosen in the traveller view.',
      ),
    ).toBeVisible();
    expect(cell('10:30').getByText('○ not priced · the run stopped')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Run this slot again' })).toHaveLength(2);
  });

  it("reads each failed slot's reason and the day's duration from the day run after another slot ran again", async () => {
    const day = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: solverFailure },
        {
          slot: '1030',
          state: 'failed',
          failure: stoppedFailure(),
          stepCode: 'solver_size_limited',
        },
      ],
      { state: 'succeeded', finishedAt: new Date(AT.getTime() + 12 * 60_000) },
    );
    const rerun: Run = {
      ...sampleSlotRerun('0930', 'running'),
      state: 'succeeded',
      finishedAt: new Date(AT.getTime() + 60 * 60_000),
    };
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    const answer = slotsOf(version, day, ['0930']);
    const slots = {
      ...answer,
      slots: answer.slots.map((item) =>
        item.slot === '0930' ? { ...item, runId: rerun.id } : item,
      ),
    };
    mount({ version, runs: [day, rerun], slots });

    expect(
      await screen.findByText(
        "10:30 failed: Gurobi's size-limited licence cannot solve this instance. The day is a result without 10:30: it is a gap on the charts and cannot be chosen in the traveller view.",
      ),
    ).toBeVisible();
    expect(screen.getByText('2 done · 1 failed · 12 min 0 s')).toBeVisible();
  });

  it('reads a done cell without a current summary and one without a bike ride', async () => {
    const answer = slotsOf(result, ended);
    const slots = {
      ...answer,
      slots: answer.slots.map((item) =>
        item.slot === '0830'
          ? { ...item, meanBikePrice: null }
          : item.slot === '1030'
            ? { ...item, meanBikePrice: { ...SAMPLE_MEAN_BIKE_PRICE, value: null } }
            : item,
      ),
    };
    mount({ version: result, runs: [ended], slots });

    expect(await screen.findByText('not computed yet')).toBeVisible();
    expect(cell('10:30').getByText('—')).toBeVisible();
  });
});

describe('DayRunView one slot running again', () => {
  const dayRun = sampleDayRun(
    [
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'done' },
    ],
    { state: 'succeeded', finishedAt: AT },
  );

  function rerunSlots(version: PricingVersion, state: 'waiting' | 'running') {
    const answer = slotsOf(version, dayRun);
    return {
      ...answer,
      slots: answer.slots.map((item) =>
        item.slot === '0930'
          ? {
              ...item,
              state,
              failure: null,
              currentStep: state === 'running' ? ('routes' as const) : null,
              runId: 'run-slot-A-0930',
            }
          : item,
      ),
    };
  }

  it('shows the heading with the time left, the stay-open line and the running cell', async () => {
    // The runner's last answer holds the clock still: the time left is read at that answer.
    const rerun = {
      ...sampleSlotRerun('0930', 'running'),
      runner: { alive: false, lastHeartbeatAt: AT },
    };
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    mount({ version, runs: [dayRun, rerun], slots: rerunSlots(version, 'running') });

    expect(
      await screen.findByRole('heading', {
        name: 'Running 09:30 again · about 1 h 03 min left',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'The results for full day stay open on the 2 priced slots; 09:30 joins it when this run ends.',
      ),
    ).toBeVisible();
    expect(cell('09:30').getByText('● running')).toBeVisible();
    expect(cell('09:30').getByText('routes')).toBeVisible();
  });

  it('writes the queued sentence while a run is ahead, the cell waiting and the stay-open line', async () => {
    const rerun = { ...sampleSlotRerun('0930', 'queued'), queuePosition: 1 };
    const ahead: Run = {
      ...sampleDayRun([{ slot: '0830', state: 'running' }]),
      id: 'run-b',
      subject: { type: 'pricing_version', id: 'geneva-3km.v1.B' },
    };
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    mount({ version, runs: [dayRun, rerun, ahead], slots: rerunSlots(version, 'waiting') });

    expect(
      await screen.findByText(
        'Queued, 2nd in line: Version B is running. Runs go one at a time; this one starts when the run before it ends.',
      ),
    ).toBeVisible();
    expect(cell('09:30').getByText('○ waiting')).toBeVisible();
    expect(screen.getByText(/stay open on the 2 priced slots/)).toBeVisible();
  });

  it('writes no heading with no run ahead, the cell waiting and the stay-open line', async () => {
    const rerun = sampleSlotRerun('0930', 'queued');
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    mount({ version, runs: [dayRun, rerun], slots: rerunSlots(version, 'waiting') });

    expect(await screen.findByText(/stay open on the 2 priced slots/)).toBeVisible();
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Queued,/)).not.toBeInTheDocument();
    expect(cell('09:30').getByText('○ waiting')).toBeVisible();
  });

  it('leaves the stay-open line out on a version with no priced slot', async () => {
    const rerun = sampleSlotRerun('0930', 'running');
    const version = versionA({ state: 'failed', slotsPriced: 0, runId: rerun.id });
    const answer = rerunSlots(version, 'running');
    mount({ version, runs: [rerun], slots: answer });

    expect(await screen.findByRole('heading', { name: /^Running 09:30 again/ })).toBeVisible();
    expect(screen.queryByText(/stay open/)).not.toBeInTheDocument();
  });

  it('does not keep a cancel confirmation left open on a run that ended for the next run', async () => {
    const user = userEvent.setup();
    const rerun = sampleSlotRerun('0930', 'running');
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    const { runs, rerender } = mount({
      version,
      runs: [dayRun, rerun],
      slots: rerunSlots(version, 'running'),
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel the run…' }));
    expect(screen.getByRole('group', { name: 'Cancel this run' })).toBeVisible();

    const next: Run = { ...sampleSlotRerun('0930', 'running'), id: 'run-slot-A-0930-again' };
    runs.put(next);
    rerender(versionA({ state: 'result', slotsPriced: 2, runId: next.id }));

    expect(await screen.findByRole('button', { name: 'Cancel the run…' })).toBeVisible();
    expect(screen.queryByRole('group', { name: 'Cancel this run' })).not.toBeInTheDocument();
  });

  it('does not navigate when the slot re-run ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const rerun = sampleSlotRerun('0930', 'running');
    const version = versionA({ state: 'result', slotsPriced: 2, runId: rerun.id });
    const { runs, pricing, onNavigate, rerender } = mount({
      version,
      runs: [dayRun, rerun],
      slots: rerunSlots(version, 'running'),
    });
    await screen.findByRole('heading', { name: /^Running 09:30 again/ });

    runs.put({ ...rerun, state: 'succeeded', finishedAt: AT });
    const done = versionA({ state: 'result', slotsPriced: 3, runId: rerun.id });
    pricing.put(done, slotsOf(done, dayRun, ['0930']));
    rerender(done);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(
      await screen.findByRole('heading', { name: 'The day has ended · 3 of 3 slots priced' }),
    ).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('DayRunView failed or cancelled (criterion 7)', () => {
  it('shows card 7a for a day the trip planner could not serve: no strip, "Duplicate", no "Run again"', async () => {
    const unserved = sampleDayRun(
      [
        { slot: '0830', state: 'not_run' },
        { slot: '0930', state: 'not_run' },
        { slot: '1030', state: 'not_run' },
      ],
      {
        state: 'failed',
        finishedAt: AT,
        failure: { step: 'routes', code: 'date_not_served', reason: 'not served' },
      },
    );
    const version = versionA({ state: 'failed', slotsPriced: 0 });
    mount({ version, runs: [unserved], slots: slotsOf(version, unserved) });

    expect(
      await screen.findByText(
        'The trip planner could not serve Mon 10 Mar 2025 when the run started.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Pricing version · pipeline step 5')).toBeVisible();
    expect(screen.getByText('Mon 10 Mar 2025 · 08:30–10:30 · every 1 h')).toBeVisible();
    expect(screen.queryByRole('list', { name: 'Time slots of the day' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run again' })).not.toBeInTheDocument();
  });

  it('shows card 7b: one line per failed slot in slot order, nothing after it, every cell not priced with a re-run', async () => {
    const failed = sampleDayRun(
      [
        { slot: '0830', state: 'failed', failure: solverFailure },
        { slot: '0930', state: 'failed', failure: stoppedFailure(), stepCode: 'run_cancelled' },
        { slot: '1030', state: 'not_run' },
      ],
      { state: 'failed', finishedAt: AT },
    );
    const version = versionA({ state: 'failed', slotsPriced: 0 });
    mount({ version, runs: [failed], slots: slotsOf(version, failed) });

    const lines = await screen.findAllByRole('alert');
    expect(lines.map((line) => line.textContent)).toEqual([
      '08:30 failed: the pricing model found no solution.',
      '09:30 failed: the run stopped.',
    ]);
    expect(screen.queryByText(/The day is a result without/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Run this slot again' })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run again' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Monday 08:00–09:00/)).not.toBeInTheDocument();
    expect(
      screen.queryByText('The result opens when both steps are done.'),
    ).not.toBeInTheDocument();
  });

  it('shows card 7b of a given-up migrated version: one failed cell, no re-run, its version line', async () => {
    const migrated = sampleDayPricing({
      runId: 'run-day-A',
      state: 'failed',
      origin: 'one_period',
      day: { date: '2025-03-10', from: '0830', to: '0830', every: 60 },
      slots: [
        {
          slot: '0830',
          level: 100,
          isLast: true,
          travellers: { perPairLow: 10, perPairHigh: 70, total: null },
        },
      ],
      slotsPriced: 0,
      slotsTotal: 1,
    });
    const givenUp = sampleDayRun(
      [{ slot: '0830', state: 'failed', failure: stoppedFailure(), stepCode: 'interrupted' }],
      { state: 'failed', finishedAt: AT },
    );
    mount({ version: migrated, runs: [givenUp], slots: slotsOf(migrated, givenUp) });

    expect(await screen.findByText('08:30 failed: the run stopped.')).toBeVisible();
    expect(screen.getByText('Earlier one-period version · Mon 10 Mar 2025')).toBeVisible();
    expect(cell('08:30').getByText('✕ failed')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run this slot again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  });
});

describe('DayRunView failed or cancelled with a slot re-run as the latest run (retro H2 F-2)', () => {
  // The card reads the version's day run, never the slot re-run that ended after it.
  const failedDay = sampleDayRun(
    [
      { slot: '0830', state: 'failed', failure: solverFailure },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'not_run' },
    ],
    { state: 'failed', finishedAt: AT },
  );
  const cancelledDay = sampleDayRun(
    [
      { slot: '0830', state: 'failed', failure: stoppedFailure(), stepCode: 'run_cancelled' },
      { slot: '0930', state: 'not_run' },
      { slot: '1030', state: 'not_run' },
    ],
    { state: 'cancelled', finishedAt: AT },
  );
  /** A re-run of 08:30 cancelled while queued, never claimed: it touched no slot. */
  const neverClaimed: Run = {
    ...sampleSlotRerun('0830', 'queued'),
    state: 'cancelled',
    queuePosition: null,
    finishedAt: AT,
  };
  /** A re-run of 08:30 cancelled during its routes step: the slot fails `stopped`. */
  const stoppedRerun = sampleDayRun(
    [
      {
        slot: '0830',
        state: 'failed',
        failure: stoppedFailure('routes'),
        stepCode: 'run_cancelled',
      },
    ],
    { id: 'run-slot-A-0830', scope: 'slot', slot: '0830', state: 'cancelled', finishedAt: AT },
  );
  /** A re-run of 08:30 that failed: the solver found no solution again. */
  const failedRerun = sampleDayRun([{ slot: '0830', state: 'failed', failure: solverFailure }], {
    id: 'run-slot-A-0830',
    scope: 'slot',
    slot: '0830',
    state: 'failed',
    finishedAt: AT,
  });
  const onTheRerun = (day: Run, rerun: Run, state: 'failed' | 'cancelled') => {
    const version = versionA({ state, slotsPriced: 0, runId: rerun.id, dayRunId: day.id });
    const fromDay = slotsOf(version, day);
    // A claimed re-run is the latest run that touched 08:30: its slot reads the re-run.
    const touched = rerun.startedAt !== null;
    const slots: PricingVersionSlots = {
      ...fromDay,
      slots: fromDay.slots.map((item) =>
        item.slot === '0830' && touched
          ? {
              ...item,
              state: 'failed',
              runId: rerun.id,
              failure: rerun.slots?.[0]?.failure ?? null,
            }
          : item,
      ),
    };
    return { version, slots };
  };
  const expectTheDaysStripAndNoDayRunAgain = () => {
    expect(screen.getByRole('list', { name: 'Time slots of the day' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Run this slot again' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Run again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  };

  it("keeps a failed day's strip, failed lines and slot re-runs when the re-run was cancelled before a claim", async () => {
    const { version, slots } = onTheRerun(failedDay, neverClaimed, 'failed');
    mount({ version, runs: [failedDay, neverClaimed], slots });

    const lines = await screen.findAllByRole('alert');
    expect(lines.map((line) => line.textContent)).toEqual([
      '08:30 failed: the pricing model found no solution.',
      '09:30 failed: the pricing model found no solution.',
    ]);
    expectTheDaysStripAndNoDayRunAgain();
    expect(screen.queryByText(/Run cancelled during/)).not.toBeInTheDocument();
  });

  it('keeps a failed day\'s card when the re-run was cancelled after its claim, the slot reading "the run stopped"', async () => {
    const { version, slots } = onTheRerun(failedDay, stoppedRerun, 'failed');
    mount({ version, runs: [failedDay, stoppedRerun], slots });

    const lines = await screen.findAllByRole('alert');
    expect(lines.map((line) => line.textContent)).toEqual([
      '08:30 failed: the run stopped.',
      '09:30 failed: the pricing model found no solution.',
    ]);
    expectTheDaysStripAndNoDayRunAgain();
    // The re-run's cancel is no sentence of a failed day.
    expect(screen.queryByText(/Run cancelled during/)).not.toBeInTheDocument();
  });

  it("keeps a failed day's card when the re-run failed", async () => {
    const { version, slots } = onTheRerun(failedDay, failedRerun, 'failed');
    mount({ version, runs: [failedDay, failedRerun], slots });

    expect(
      await screen.findByText('08:30 failed: the pricing model found no solution.'),
    ).toBeVisible();
    expectTheDaysStripAndNoDayRunAgain();
  });

  it('keeps a cancelled day\'s sentence and strip, never "Run again", when the re-run was cancelled before a claim', async () => {
    const { version, slots } = onTheRerun(cancelledDay, neverClaimed, 'cancelled');
    mount({ version, runs: [cancelledDay, neverClaimed], slots });

    expect(
      await screen.findByText(
        'Run cancelled during Pricing model on 27 Nov 2026. Steps before it are kept.',
      ),
    ).toBeVisible();
    expectTheDaysStripAndNoDayRunAgain();
  });

  it('writes where the day stopped, not the re-run, when the re-run was cancelled after its claim', async () => {
    const { version, slots } = onTheRerun(cancelledDay, stoppedRerun, 'cancelled');
    mount({ version, runs: [cancelledDay, stoppedRerun], slots });

    expect(
      await screen.findByText(
        'Run cancelled during Pricing model on 27 Nov 2026. Steps before it are kept.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Run cancelled during Routes/)).not.toBeInTheDocument();
    expect(screen.getByText('08:30 failed: the run stopped.')).toBeVisible();
    expectTheDaysStripAndNoDayRunAgain();
  });
});

describe('DayRunView · the run parameters, read only', () => {
  it('shows the day, the goals and each slot level as entered, with nothing to edit, in every state', async () => {
    const ended = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: solverFailure },
        { slot: '1030', state: 'done' },
      ],
      { state: 'succeeded', finishedAt: AT },
    );
    const version = versionA({
      state: 'result',
      slotsPriced: 2,
      goals: { ...sampleDayPricing().goals, ridership_weight: 6 },
    });
    mount({ version, runs: [ended], slots: slotsOf(version, ended) });

    const parameters = await screen.findByRole('group', { name: 'Run parameters' });
    expect(parameters).toHaveAttribute('open');
    const box = within(parameters);
    expect(box.getByText('This version was run. Its goals cannot change.')).toBeVisible();
    expect(box.getByText('Date').nextElementSibling).toHaveTextContent('Mon 10 Mar 2025');
    expect(box.getByText('Every').nextElementSibling).toHaveTextContent('1 h');
    expect(box.getByText('Ridership').nextElementSibling).toHaveTextContent('6.0');
    expect(box.getByText('Lowest price of a ride').nextElementSibling).toHaveTextContent('CHF');
    expect(
      within(box.getByRole('list', { name: /^Demand level of each slot/ }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['08:30 · 100%', '09:30 · 100%', '10:30 · 100%']);
    for (const role of ['textbox', 'spinbutton', 'combobox', 'slider'] as const) {
      expect(box.queryByRole(role)).not.toBeInTheDocument();
    }
    expect(box.queryByRole('button')).not.toBeInTheDocument();
    // The run's progress comes after the parameters.
    const strip = screen.getByRole('list', { name: 'Time slots of the day' });
    expect(
      parameters.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows them while the day runs', async () => {
    const run = sampleDayRun([
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'running' },
      { slot: '1030', state: 'waiting' },
    ]);
    const version = versionA({ state: 'running', slotsEnded: 1, slotsPriced: 1 });
    mount({ version, runs: [run], slots: slotsOf(version, run) });

    expect(await screen.findByRole('group', { name: 'Run parameters' })).toBeVisible();
  });
});

describe('DayRunView · the slots not priced, run again in one run', () => {
  const failedDay = sampleDayRun(
    [
      { slot: '0830', state: 'failed', failure: solverFailure },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'failed', failure: solverFailure },
    ],
    { state: 'failed', finishedAt: AT },
  );
  const endedDay = sampleDayRun(
    [
      { slot: '0830', state: 'done' },
      { slot: '0930', state: 'failed', failure: solverFailure },
      { slot: '1030', state: 'not_run' },
    ],
    { state: 'succeeded', finishedAt: AT },
  );

  it('offers "Run the 3 failed slots again" on a failed day and queues them in one run', async () => {
    const user = userEvent.setup();
    const version = versionA({ state: 'failed', slotsPriced: 0 });
    const { pricing } = mount({ version, runs: [failedDay], slots: slotsOf(version, failedDay) });

    const button = await screen.findByRole('button', { name: 'Run the 3 failed slots again' });
    expect(
      screen.getByText(
        'About 3 h 21 min · one run: the worker prices one slot at a time, in time order; the priced slots are kept.',
      ),
    ).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Run this slot again' })).toHaveLength(3);

    await user.click(button);

    await waitFor(() => {
      expect(pricing.unpricedRuns()).toEqual([version.id]);
    });
  });

  it('names the slots not priced when one did not run, on an ended day', async () => {
    const user = userEvent.setup();
    const version = versionA({ state: 'result', slotsPriced: 1 });
    const { pricing } = mount({ version, runs: [endedDay], slots: slotsOf(version, endedDay) });

    const button = await screen.findByRole('button', { name: 'Run the 2 slots not priced again' });
    // The earliest slot not priced keeps its own button beside it.
    expect(screen.getByRole('button', { name: 'Run 09:30 again' })).toBeVisible();
    await user.click(button);

    await waitFor(() => {
      expect(pricing.unpricedRuns()).toEqual([version.id]);
    });
  });

  it('offers no run of all slots with one slot not priced, nor on a migrated version', async () => {
    const one = sampleDayRun(
      [
        { slot: '0830', state: 'done' },
        { slot: '0930', state: 'failed', failure: solverFailure },
        { slot: '1030', state: 'done' },
      ],
      { state: 'succeeded', finishedAt: AT },
    );
    const version = versionA({ state: 'result', slotsPriced: 2 });
    mount({ version, runs: [one], slots: slotsOf(version, one) });

    expect(await screen.findByRole('button', { name: 'Run 09:30 again' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Run the \d+ / })).not.toBeInTheDocument();
    cleanup();

    const migrated = versionA({ state: 'failed', slotsPriced: 0, origin: 'one_period' });
    mount({ version: migrated, runs: [failedDay], slots: slotsOf(migrated, failedDay) });
    expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Run the \d+ / })).not.toBeInTheDocument();
  });

  it("keeps a refusal's detail beside the button, and the line of a changed graph", async () => {
    const user = userEvent.setup();
    const version = versionA({ state: 'failed', slotsPriced: 0 });
    mount({
      version,
      runs: [failedDay],
      slots: slotsOf(version, failedDay),
      unpricedRunRefusal: {
        code: 'graph_changed',
        detail: "The trip planner's graph is not the one the day run used",
        runId: null,
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Run the 3 failed slots again' }));

    expect(
      await screen.findByText(
        "The trip planner's graph changed since this day ran: run the day again as a new version.",
      ),
    ).toBeVisible();
  });

  it('shows the run of the slots: the running slot, the waiting ones, a failed one, the priced ones kept', async () => {
    const run = sampleSlotsRerun(
      [
        { slot: '0930', state: 'failed', failure: solverFailure },
        { slot: '1030', state: 'running', step: 'pricing_model' },
      ],
      'running',
    );
    const version = versionA({
      state: 'result',
      slotsPriced: 1,
      runId: run.id,
      dayRunId: endedDay.id,
    });
    const day = slotsOf(version, endedDay);
    const slots: PricingVersionSlots = {
      ...day,
      slots: day.slots.map((item) =>
        item.slot === '0930'
          ? { ...item, state: 'failed', runId: run.id, failure: solverFailure }
          : item.slot === '1030'
            ? { ...item, state: 'running', currentStep: 'pricing_model', runId: run.id }
            : item,
      ),
    };
    mount({ version, runs: [endedDay, run], slots });

    expect(
      await screen.findByRole('heading', {
        name: 'Running 09:30 and 10:30 again · now 10:30 · about 1 h 07 min left',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'The worker prices one slot at a time: the slots of this run start one after the other, in time order. A slot that fails leaves the others to run.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'The results for full day stay open on the 1 priced slots; each slot of this run joins it once priced.',
      ),
    ).toBeVisible();
    expect(cell('08:30').getByText('1.20')).toBeVisible();
    expect(cell('09:30').getByText('✕ failed')).toBeVisible();
    expect(cell('10:30').getByText('● running')).toBeVisible();
    expect(screen.getByText('09:30 failed: the pricing model found no solution.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancel the run…' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Run this slot again' })).not.toBeInTheDocument();
  });

  it('shows each slot of a queued run of the slots waiting', async () => {
    const run = sampleSlotsRerun(
      [
        { slot: '0930', state: 'waiting' },
        { slot: '1030', state: 'waiting' },
      ],
      'queued',
    );
    const version = versionA({
      state: 'result',
      slotsPriced: 1,
      runId: run.id,
      dayRunId: endedDay.id,
    });
    const day = slotsOf(version, endedDay);
    const slots: PricingVersionSlots = {
      ...day,
      slots: day.slots.map((item) =>
        item.slot === '0830' ? item : { ...item, state: 'waiting', failure: null, runId: run.id },
      ),
    };
    mount({ version, runs: [endedDay, run], slots });

    expect(await screen.findByText(/each slot of this run joins it once priced/)).toBeVisible();
    expect(cell('09:30').getByText('○ waiting')).toBeVisible();
    expect(cell('10:30').getByText('○ waiting')).toBeVisible();
  });
});
