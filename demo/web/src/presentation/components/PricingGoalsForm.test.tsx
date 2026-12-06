import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProblemError } from '../../application/errors';
import type { CityInstanceGateway } from '../../application/ports/city-instance-gateway';
import {
  fakeCityInstances,
  sampleServiceDates,
  sampleVersion,
} from '../../application/ports/fake-city-instance-gateway';
import {
  fakePricing,
  sampleDaySlots,
  samplePricingDraft,
  sampleSealedPricing,
} from '../../application/ports/fake-pricing-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { PricingGateway } from '../../application/ports/pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import type { PricingChanges, PricingDay, PricingVersion } from '../../domain/pricing-version';
import type { LabRoute } from '../../domain/route';
import type { SystemStatus } from '../../domain/system-status';
import { GatewaysProvider } from '../hooks/gateways';
import { PricingGoalsForm } from './PricingGoalsForm';

const allowed = { allowed: true, reasons: [] };
const open: SystemStatus = {
  components: [],
  canBuildInstances: allowed,
  canRunPricing: allowed,
  canSimulate: allowed,
  simulationRule: null,
};
const SAVED = { timeout: 3000 };

type Patch = PricingGateway['patch'];

interface Options {
  versions?: PricingVersion[];
  pricing?: Partial<PricingGateway>;
  status?: SystemStatus;
  advancedView?: boolean;
  letter?: string;
  /** Wraps the fake store's own `patch`: refuses, fails or holds some of its calls. */
  patchWith?: (patch: Patch) => Patch;
  /** Merged over `fakeCityInstances()`: the dates read's answer, the instance version. */
  cityInstances?: Partial<CityInstanceGateway>;
}

function mount({
  versions,
  pricing,
  status = open,
  advancedView = false,
  letter = 'D',
  patchWith,
  cityInstances,
}: Options = {}) {
  const store = fakePricing(versions ?? [samplePricingDraft()]);
  const base: PricingGateway = { ...store.gateway, ...pricing };
  const own: Patch = (id, changes) => base.patch(id, changes);
  const wrapped = patchWith === undefined ? own : patchWith(own);
  // Every body the form sends, in the order it sends them.
  const bodies: PricingChanges[] = [];
  const gateway: PricingGateway = {
    ...base,
    patch: (id, changes) => {
      bodies.push(changes);
      return wrapped(id, changes);
    },
  };
  const instances = { ...fakeCityInstances(), ...cityInstances };
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.resolve(status) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: instances,
    runs: fakeRunGateway(),
    pricing: gateway,
    trips: emptyTrips,
  };
  const onNavigate = vi.fn<(route: LabRoute) => void>();
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <GatewaysProvider gateways={gateways}>
        <PricingGoalsForm
          instanceVersionId="geneva-3km.v1"
          instanceId="geneva-3km"
          number={1}
          letter={letter}
          advancedView={advancedView}
          onNavigate={onNavigate}
        />
      </GatewaysProvider>
    </QueryClientProvider>,
  );
  return { gateway, onNavigate, store, bodies, unmount: view.unmount };
}

const field = (name: string) => screen.getByRole('textbox', { name });
const ready = () => screen.findByRole('heading', { name: 'Pricing goals' });

async function type(name: string, text: string) {
  const box = field(name);
  await userEvent.clear(box);
  await userEvent.type(box, text);
}

// ---- S-1: the day ---------------------------------------------------------------------------

const DAY: PricingDay = { date: '2025-03-11', from: '0600', to: '1800', every: 60 };

/** A draft set up as a day: 06:00 to 18:00 every hour on Tue 11 Mar 2025, levels by time. */
function dayDraft(levelAt: (time: string) => number = () => 100, day: PricingDay = DAY) {
  return samplePricingDraft({ origin: 'day', day, slots: sampleDaySlots(day, levelAt) });
}

const problem = (code: string, title = 'Conflict', detail = code) =>
  new ApiProblemError({ code, title, detail });
const unavailable = () =>
  new ApiProblemError({
    code: 'component_unavailable',
    title: 'Service Unavailable',
    detail: 'The database is not answering.',
  });
const UNAVAILABLE_TEXT = 'Service Unavailable: The database is not answering.';

/** Refuses a `day` whose to-time is not after its from-time, as the API does (422). */
const refusingToBeforeFrom =
  (patch: Patch): Patch =>
  (id, changes) =>
    changes.day !== undefined && changes.day.to <= changes.day.from
      ? Promise.reject(
          new ApiProblemError({
            code: 'to_not_after_from',
            title: 'Unprocessable Content',
            detail: 'to must be after from',
          }),
        )
      : patch(id, changes);

/** Refuses a `day` whose date differs from the stored one with `code`. */
const refusingDateChange =
  (code: string, storedDate: string) =>
  (patch: Patch): Patch =>
  (id, changes) =>
    changes.day !== undefined && changes.day.date !== storedDate
      ? Promise.reject(problem(code))
      : patch(id, changes);

/** Rejects the first call for which `when` holds with `error`. */
const failingOnce =
  (error: Error, when: (changes: PricingChanges) => boolean) =>
  (patch: Patch): Patch => {
    let failed = false;
    return (id, changes) => {
      if (!failed && when(changes)) {
        failed = true;
        return Promise.reject(error);
      }
      return patch(id, changes);
    };
  };

/** Holds every call until `release()`, which frees the calls waiting then; later ones wait again. */
function holding() {
  let waiting: (() => void)[] = [];
  return {
    wrap:
      (patch: Patch): Patch =>
      (id, changes) =>
        new Promise<void>((resolve) => {
          waiting.push(resolve);
        }).then(() => patch(id, changes)),
    release: () => {
      const now = waiting;
      waiting = [];
      for (const go of now) go();
    },
    waiting: () => waiting.length,
  };
}

const LATER = 700;
const later = (ms = LATER) => new Promise((resolve) => setTimeout(resolve, ms));

const dayStep = () => within(screen.getByRole('region', { name: 'Day to price' }));
const dateField = () => dayStep().getByRole('combobox', { name: /^Date/ });
const fromField = () => dayStep().getByRole('combobox', { name: 'From' });
const toField = () => dayStep().getByRole('combobox', { name: /^To/ });
const everyButton = (name: string) =>
  within(dayStep().getByRole('group', { name: 'Every' })).getByRole('button', { name });
const cells = () => within(dayStep().getByRole('group', { name: 'Time slots' }));
const cell = (time: string) => cells().getByRole('button', { name: new RegExp(`^${time} · `) });
const raise = () => dayStep().getByRole('button', { name: 'Raise by 10%' });
const lower = () => dayStep().getByRole('button', { name: 'Lower by 10%' });
const stepperLevel = () => raise().previousElementSibling?.textContent;
const setAll = () => dayStep().getByRole('button', { name: 'Set every slot to 100%' });
const TO_MESSAGE = 'The to-time must be after the from-time.';
const WARNING = /^Results do not scale with the demand level\./;

async function readyDay() {
  await ready();
  await waitFor(() => {
    expect(dateField()).toBeEnabled();
  });
}

async function shiftClick(element: HTMLElement) {
  const user = userEvent.setup();
  await user.keyboard('{Shift>}');
  await user.click(element);
  await user.keyboard('{/Shift}');
}

/** The stored version of the store, read after a remount. */
const storedOf = (store: ReturnType<typeof fakePricing>) => {
  const found = store.versions()[0];
  if (found === undefined) throw new Error('no version');
  return found;
};

describe('PricingGoalsForm · reading the goals', () => {
  it('states the brief, the four steps and what each goal means', async () => {
    mount();
    await ready();

    expect(screen.getByText('Pricing version · pipeline step 5')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The model sets a bike price for each bike option it offers on each hub pair, at every time slot of the day. These values say what it should look for.',
      ),
    ).toBeInTheDocument();
    for (const heading of [
      'Day to price',
      'Cost and lowest price',
      'What the model favours',
      'Kept from Version C',
    ]) {
      expect(screen.getByRole('region', { name: heading })).toBeInTheDocument();
    }
    expect(screen.getByText('CHF per bike ride')).toBeInTheDocument();
    expect(
      screen.getByText(
        'What one bike ride costs to operate. The model subtracts it from the price of every ride.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The model never prices an offered bike ride under this.'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 · fixed')).toBeInTheDocument();
    expect(screen.getByText('Price minus cost, on every bike ride.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'One more traveller on public transport + bike counts like CHF 8.00 of profit.',
      ),
    ).toBeInTheDocument();
    expect(field('Cost of one ride for the operator')).toHaveValue('0.60');
    expect(field('Ridership weight')).toHaveValue('8.0');
    expect(field('Options shown per hub pair')).toHaveValue('10');
    expect(field('Flat price for the comparison, CHF per ride')).toHaveValue('1.00');
    // Shown disabled until the day run exists (story H2.1); the sample draft's day has one slot.
    expect(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' })).toBeDisabled();
    expect(
      screen.getByText(
        'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before.',
      ),
    ).toBeInTheDocument();
  });

  it('offers the date, From, To and Every of the day in place of the hours', async () => {
    mount({ versions: [dayDraft()] });
    await ready();

    const step = within(screen.getByRole('region', { name: 'Day to price' }));
    expect(await step.findByRole('combobox', { name: /^Date/ })).toHaveValue('2025-03-11');
    expect(step.getByRole('combobox', { name: 'From' })).toHaveValue('0600');
    expect(step.getByRole('combobox', { name: /^To/ })).toHaveValue('1800');
    expect(
      within(step.getByRole('group', { name: 'Every' })).getByRole('button', { name: '1 h' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(step.getByRole('group', { name: 'Time slots' })).getAllByRole('button'),
    ).toHaveLength(13);
    expect(
      screen.queryByRole('group', { name: 'Periods to price, Monday' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('NEXT VERSION')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run the pricing model · 13 slots' })).toBeDisabled();
  });

  it('shows no letter for a draft, and "Default values" when nothing was kept', async () => {
    mount({ versions: [samplePricingDraft({ keptFrom: null })] });
    await ready();

    expect(screen.getByRole('region', { name: 'Default values' })).toBeInTheDocument();
    expect(screen.queryByText(/Version D/)).not.toBeInTheDocument();
    expect(field('Name')).toHaveValue('');
    expect(field('Name')).toHaveAttribute('placeholder', 'New version');
  });

  it('writes "This run" with the slots and the duration measured on this instance', async () => {
    mount({
      versions: [dayDraft()],
      cityInstances: {
        version: () => Promise.resolve({ ...sampleVersion, lastSlotDurationS: 67 * 60 }),
      },
    });
    await ready();

    expect(screen.getByText('This run')).toBeInTheDocument();
    expect(
      screen.getByText(
        '13 slots · about 14 h 30 min · last time on this instance: 67 min per slot',
      ),
    ).toBeInTheDocument();
  });

  it('says a first run has no duration measured yet', async () => {
    mount({ versions: [dayDraft()] });
    await ready();

    expect(
      screen.getByText('13 slots · first run on this instance: no duration measured yet'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/last time on this instance/)).not.toBeInTheDocument();
  });

  it('adds the package names in small monospace with Advanced view, none for the flat price', async () => {
    mount({ advancedView: true });
    await ready();

    for (const name of [
      'cost_bike',
      'P_bar',
      'ridership_weight',
      'theta',
      'pt_price',
      'parking_fee',
      'max_displayed_alternatives',
    ]) {
      expect(screen.getByText(name).tagName).toBe('CODE');
    }
    const flat = screen.getByRole('group', { name: 'Flat price for the comparison, CHF per ride' });
    expect(within(flat).queryByText(/_/)).not.toBeInTheDocument();
  });

  it('hides the package names without Advanced view', async () => {
    mount();
    await ready();

    expect(screen.queryByText('P_bar')).not.toBeInTheDocument();
  });

  it('strikes through the previous value of a goal that differs from the kept-from version', async () => {
    mount({
      versions: [
        sampleSealedPricing({
          id: 'geneva-3km.v1.C',
          letter: 'C',
          goals: { ridership_weight: 1.5 },
        }),
        samplePricingDraft(),
      ],
    });
    await ready();

    const ridership = screen.getByRole('group', { name: 'Ridership' });
    expect((await within(ridership).findByText('1.5')).tagName).toBe('S');
  });

  it('says there is nothing at the link for an unknown letter', async () => {
    mount({ letter: 'Q' });

    expect(
      await screen.findByText(
        'Nothing at this link: Geneva 3 km v1 has no Version Q. It may have been deleted.',
      ),
    ).toBeInTheDocument();
  });
});

describe('PricingGoalsForm · what changes at once', () => {
  it('shows the cost message, the bars and the ranking as the visitor types', async () => {
    mount();
    await ready();
    expect(screen.getByText(/Break-even at the lowest price\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        'The model favours, in this order: 1 Ridership · 2 Profit · 3 Station balance',
      ),
    ).toBeInTheDocument();

    await type('Lowest price of a ride', '0.40');
    expect(
      screen.getByText(/On a ride sold at CHF 0.40 the operator loses CHF 0.20\./),
    ).toBeInTheDocument();
    await type('Lowest price of a ride', '0.80');
    expect(
      screen.getByText(/At the lowest price the operator still earns CHF 0.20 on a ride\./),
    ).toBeInTheDocument();

    await type('Station balance weight', '9');
    expect(
      screen.getByText(
        'The model favours, in this order: 1 Station balance · 2 Ridership · 3 Profit',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /counts like up to CHF 9.00 of profit; the opposite ride counts against as much\./,
      ),
    ).toBeInTheDocument();
    const bar = screen.getByRole('img', { name: 'Station balance bar' }).firstElementChild;
    expect(bar).toHaveStyle({ width: '100%' });
  });

  it('keeps the last number while the text is not one', async () => {
    mount();
    await ready();

    await type('Lowest price of a ride', 'abc');

    expect(field('Lowest price of a ride')).toHaveValue('abc');
    expect(screen.getByText(/Break-even at the lowest price\./)).toBeInTheDocument();
  });
});

describe('PricingGoalsForm · autosave', () => {
  it('sends one PATCH 500 ms after the last change, then says "Draft saved"', async () => {
    const patch = vi.fn<PricingGateway['patch']>(() =>
      Promise.resolve(samplePricingDraft({ goals: { lowest_price_chf: 0.4 } })),
    );
    mount({ pricing: { patch } });
    await ready();

    await type('Lowest price of a ride', '0.40');

    expect(patch).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/^Draft saved · \d{2}:\d{2}$/, undefined, SAVED),
    ).toBeInTheDocument();
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith('geneva-3km.v1.D', { lowest_price_chf: 0.4 });
  });

  it('sends a typed name trimmed, and nothing for an empty one', async () => {
    const { store } = mount();
    await ready();

    await userEvent.type(field('Name'), '  Cheaper ');
    await screen.findByText(/^Draft saved/, undefined, SAVED);
    expect(store.versions()[0]?.name).toBe('Cheaper');

    await userEvent.clear(field('Name'));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(store.versions()[0]?.name).toBe('Cheaper');
  });

  it('turns a broken rule red, names its value and disables the primary', async () => {
    mount();
    await ready();

    await type('Options shown per hub pair', '0');

    expect(
      await screen.findByText(
        'Options shown per hub pair must be at least 1: now 0',
        undefined,
        SAVED,
      ),
    ).toBeInTheDocument();
    expect(field('Options shown per hub pair')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' })).toBeDisabled();
    expect(screen.getByText('One rule is not met.')).toBeInTheDocument();

    await type('Options shown per hub pair', '10');
    expect(
      await screen.findByText('Options shown per hub pair: at least 1', undefined, SAVED),
    ).toBeInTheDocument();
    expect(field('Options shown per hub pair')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByText('One rule is not met.')).not.toBeInTheDocument();
    // The rule no longer disables it; the button stays disabled until the day run (H2.1).
    expect(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' })).toBeDisabled();
  });

  it('lists the two rules, each passing', async () => {
    mount();
    await ready();

    const box = screen.getByRole('region', { name: 'Rules checked before running' });
    expect(within(box).getByText('Every amount is 0 or more')).toBeInTheDocument();
    expect(within(box).getByText('Options shown per hub pair: at least 1')).toBeInTheDocument();
  });
});

describe('PricingGoalsForm · running', () => {
  // The run button is shown disabled until the day run exists (story H2.1, criterion 7 brings the
  // click cases back); the flush before the POST stays pinned by edit-pricing-draft.test.ts.
  it('shows the run disabled: a click posts nothing and the pending PATCH is still sent', async () => {
    const log: string[] = [];
    const base = fakePricing([samplePricingDraft()]).gateway;
    const patch = vi.fn((id: string, changes: object) => {
      log.push('patch');
      return base.patch(id, changes);
    });
    const run = vi.fn<PricingGateway['run']>(() => {
      log.push('run');
      return Promise.resolve({ kind: 'queued' as const, runId: 'run-1' });
    });
    mount({ pricing: { patch, run } });
    await ready();

    await type('Cost of one ride for the operator', '0.5');
    const primary = screen.getByRole('button', { name: 'Run the pricing model · 1 slot' });
    expect(primary).toBeDisabled();
    await userEvent.click(primary);

    await screen.findByText(/^Draft saved/, undefined, SAVED);
    expect(log).toEqual(['patch']);
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps the draft editable: the disabled run sends nothing to refuse', async () => {
    const run = vi.fn<PricingGateway['run']>(() =>
      Promise.resolve({ kind: 'refused' as const, detail: 'The solver is size-limited.' }),
    );
    mount({ pricing: { run } });
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' }));

    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByText('The solver is size-limited.')).not.toBeInTheDocument();
    expect(field('Lowest price of a ride')).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' })).toBeDisabled();
  });

  it('stays editable with its action bar, since the disabled run queues nothing', async () => {
    const run = vi.fn<PricingGateway['run']>();
    mount({ pricing: { run } });
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' }));

    expect(run).not.toHaveBeenCalled();
    expect(field('Lowest price of a ride')).not.toHaveAttribute('readonly');
    expect(
      screen.getByRole('button', { name: 'Run the pricing model · 1 slot' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard draft' })).toBeInTheDocument();
  });

  it('shows a sealed version read-only, with no action bar', async () => {
    mount({ versions: [sampleSealedPricing({ id: 'geneva-3km.v1.D', letter: 'D' })] });
    await ready();

    expect(field('Cost of one ride for the operator')).toHaveAttribute('readonly');
    expect(field('Name')).toHaveAttribute('readonly');
    expect(screen.getByText('This version was run. Its goals cannot change.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run the pricing model/ })).not.toBeInTheDocument();
  });
});

describe('PricingGoalsForm · discarding', () => {
  it('asks in place, names the version the values were kept from, and "Keep" closes it', async () => {
    mount();
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));

    expect(
      screen.getByText('Discard this draft? Its values are removed; Version C stays as it is.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByText(/Discard this draft\?/)).not.toBeInTheDocument();
  });

  it('asks the short question for a draft that kept nothing', async () => {
    mount({ versions: [samplePricingDraft({ keptFrom: null })] });
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));

    expect(screen.getByText('Discard this draft? Its values are removed.')).toBeInTheDocument();
  });

  it('deletes the draft and opens the instance version on confirming', async () => {
    const { onNavigate, store } = mount();
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    const question = screen.getByText(/Discard this draft\?/).parentElement;
    if (question === null) throw new Error('no confirmation');
    await userEvent.click(within(question).getByRole('button', { name: 'Discard draft' }));

    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith({
        kind: 'instance',
        instance: { instanceId: 'geneva-3km', version: 1 },
        period: null,
      });
    });
    expect(store.versions()).toEqual([]);
  });
});

describe('PricingGoalsForm · the banner', () => {
  const off = (
    component: 'solver' | 'runner' | 'package',
    state: 'limited' | 'unavailable' | 'available',
  ): SystemStatus => ({
    components: [{ name: component, state, reason: 'because' }],
    canBuildInstances: allowed,
    canSimulate: allowed,
    simulationRule: null,
    canRunPricing: { allowed: false, reasons: [{ component, reason: 'because' }] },
  });

  it('names the reason, ends "Stored results stay available." and disables the primary with it', async () => {
    mount({ status: off('solver', 'limited') });

    const sentence =
      "Pricing runs are off: this machine has Gurobi's size-limited licence, which cannot solve a city instance.";
    expect(
      await screen.findByText(`${sentence} Stored results stay available.`),
    ).toBeInTheDocument();
    const primary = screen.getByRole('button', { name: 'Run the pricing model · 1 slot' });
    expect(primary).toBeDisabled();
    expect(screen.getAllByText(sentence, { exact: false })).toHaveLength(2);
  });

  it('shows no banner when only the trip planner is down', async () => {
    mount({
      status: {
        ...open,
        components: [{ name: 'tripPlanner', state: 'unavailable', reason: 'down' }],
      },
    });
    await ready();

    expect(screen.queryByText(/Pricing runs are off/)).not.toBeInTheDocument();
    // No note: the trip planner is no reason; the button is disabled until the day run (H2.1).
    expect(screen.queryByText('One rule is not met.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run the pricing model · 1 slot' })).toBeDisabled();
  });
});

describe('PricingGoalsForm · the details panel', () => {
  it('is closed by default and opens on the tab of the step', async () => {
    mount();
    await ready();
    expect(
      screen.queryByRole('complementary', { name: 'How the model reads these values' }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'ⓘ Explain step 3' }));

    const panel = screen.getByRole('complementary', { name: 'How the model reads these values' });
    expect(within(panel).getByRole('tab', { name: '3 Weights' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel).getByText('What one bike ride is worth to the model')).toBeInTheDocument();
  });

  it('opens on the day from step 1', async () => {
    mount();
    await ready();

    await userEvent.click(screen.getByRole('button', { name: 'ⓘ Explain step 1' }));

    const panel = screen.getByRole('complementary', { name: 'How the model reads these values' });
    expect(within(panel).getByRole('tab', { name: '1 Day to price' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel).getByText(/^A day is priced slot by slot\./)).toBeInTheDocument();
  });

  it('moves the form to one column, and ✕ closes it', async () => {
    mount();
    await ready();
    const work = screen.getByRole('heading', { name: 'Pricing goals' }).closest('[data-details]');

    await userEvent.click(screen.getByRole('button', { name: 'ⓘ Explain step 2' }));
    expect(work).toHaveAttribute('data-details', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Close the details' }));
    expect(work).toHaveAttribute('data-details', 'false');
    expect(screen.getByRole('button', { name: 'ⓘ Explain step 2' })).toHaveFocus();
  });

  it('reads the values of the form as they change', async () => {
    mount();
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'ⓘ Explain step 3' }));

    await type('Cost of one ride for the operator', '2');

    const panel = screen.getByRole('complementary', { name: 'How the model reads these values' });
    expect(within(panel).getByText('−0.60')).toBeInTheDocument();
  });
});

describe('PricingGoalsForm · S-1 the date field', () => {
  it('lists the dates read when S-1 opens, the stored one selected', async () => {
    mount({ versions: [dayDraft()] });
    await readyDay();

    expect(
      within(dateField())
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Mon 10 Mar 2025', 'Tue 11 Mar 2025', 'Wed 12 Mar 2025', 'Sat 15 Mar 2025']);
    expect(dateField()).toHaveValue('2025-03-11');
    expect(screen.getByText('Dates with service: 15 Dec 2024 to 13 Dec 2025')).toBeInTheDocument();
  });

  it('keeps a stored date the list does not hold, showing none selected', async () => {
    const { store, bodies } = mount({
      versions: [dayDraft(undefined, { ...DAY, date: '2026-01-05' })],
    });
    await readyDay();

    expect(dateField()).toHaveValue('');
    await later();
    expect(bodies).toEqual([]);
    expect(storedOf(store).day.date).toBe('2026-01-05');
  });

  it('disables the field with the reason when the dates cannot be offered', async () => {
    mount({
      versions: [dayDraft()],
      cityInstances: { dates: () => Promise.reject(problem('bike_feed_live')) },
    });
    await ready();

    expect(
      await screen.findByText(
        'The trip planner reads the live bike feed: dates cannot be offered. Rebuild its graph (make otp-graph), then reload.',
      ),
    ).toBeInTheDocument();
    expect(dateField()).toBeDisabled();
  });

  it('disables the field when no date of the window has service', async () => {
    mount({
      versions: [dayDraft()],
      cityInstances: { dates: () => Promise.resolve({ ...sampleServiceDates, dates: [] }) },
    });
    await ready();

    expect(
      await screen.findByText(
        "No date with service in the trip planner's window (15 Dec 2024 to 13 Dec 2025).",
      ),
    ).toBeInTheDocument();
    expect(dateField()).toBeDisabled();
  });

  it('sends a date at once and alone, with the stored from, to and every', async () => {
    const { bodies, store } = mount({ versions: [dayDraft()] });
    await readyDay();

    await userEvent.selectOptions(dateField(), '2025-03-12');

    await waitFor(
      () => {
        expect(bodies).toEqual([{ day: { ...DAY, date: '2025-03-12' } }]);
      },
      { timeout: 300 },
    );
    await waitFor(() => {
      expect(storedOf(store).day.date).toBe('2025-03-12');
    });
    expect(dateField()).toHaveValue('2025-03-12');
  });

  it('on a 409 shows the stored date in the disabled field with its reason; a level then is sent alone', async () => {
    const { bodies, store } = mount({
      versions: [dayDraft()],
      patchWith: refusingDateChange('trip_planner_unavailable', '2025-03-11'),
    });
    await readyDay();

    await userEvent.selectOptions(dateField(), '2025-03-12');

    expect(
      await screen.findByText(
        'The trip planner is not answering: dates cannot be offered. Start it, then reload.',
      ),
    ).toBeInTheDocument();
    expect(dateField()).toBeDisabled();
    expect(dateField()).toHaveValue('2025-03-11');
    expect(storedOf(store).day.date).toBe('2025-03-11');

    await userEvent.click(raise());
    await waitFor(() => {
      expect(storedOf(store).slots[0]?.level).toBe(110);
    }, SAVED);
    expect(bodies[1]).not.toHaveProperty('day');
    expect(bodies[1]?.levels?.['0600']).toBe(110);
    expect(dateField()).toBeDisabled();
    expect(
      screen.getByText(
        'The trip planner is not answering: dates cannot be offered. Start it, then reload.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('on a 422 date_not_offered shows the stored date and reads the dates again', async () => {
    const dates = vi.fn(() => Promise.resolve(sampleServiceDates));
    mount({
      versions: [dayDraft()],
      patchWith: refusingDateChange('date_not_offered', '2025-03-11'),
      cityInstances: { dates },
    });
    await readyDay();
    expect(dates).toHaveBeenCalledTimes(1);

    await userEvent.selectOptions(dateField(), '2025-03-12');

    await waitFor(() => {
      expect(dates).toHaveBeenCalledTimes(2);
    });
    expect(dateField()).toHaveValue('2025-03-11');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('holds a date being sent: aria-disabled, focus kept, another date ignored; refused, then the stored date is sent with From', async () => {
    const held = holding();
    const dates = vi.fn(() => Promise.resolve(sampleServiceDates));
    const { bodies, store } = mount({
      versions: [dayDraft()],
      patchWith: (p) => held.wrap(refusingDateChange('date_not_offered', '2025-03-11')(p)),
      cityInstances: { dates },
    });
    await readyDay();

    dateField().focus();
    await userEvent.selectOptions(dateField(), '2025-03-12');
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    expect(dateField()).toHaveAttribute('aria-disabled', 'true');
    expect(dateField()).toHaveFocus();
    await userEvent.selectOptions(dateField(), '2025-03-15');
    expect(dateField()).toHaveValue('2025-03-12');
    await later();
    expect(bodies).toHaveLength(1);

    held.release();
    await waitFor(() => {
      expect(dateField()).toHaveValue('2025-03-11');
    });
    expect(dateField()).not.toHaveAttribute('aria-disabled');
    expect(dateField()).toBeEnabled();
    expect(storedOf(store).day.date).toBe('2025-03-11');

    await userEvent.selectOptions(fromField(), '0700');
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    held.release();
    await waitFor(() => {
      expect(storedOf(store).day.from).toBe('0700');
    });
    expect(bodies[1]?.day?.date).toBe('2025-03-11');
  });

  it('on a failed date write shows the stored date and the error; From then sends the stored date', async () => {
    const { bodies, store } = mount({
      versions: [dayDraft()],
      patchWith: failingOnce(unavailable(), (changes) => changes.day?.date === '2025-03-12'),
    });
    await readyDay();

    await userEvent.selectOptions(dateField(), '2025-03-12');

    expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE_TEXT);
    expect(dateField()).toHaveValue('2025-03-11');
    await userEvent.selectOptions(fromField(), '0700');
    await waitFor(() => {
      expect(storedOf(store).day.from).toBe('0700');
    }, SAVED);
    expect(bodies[1]?.day?.date).toBe('2025-03-11');
  });
});

describe('PricingGoalsForm · S-1 from, to and every', () => {
  it('sends one PATCH {day} alone 500 ms after the last change, with the stored date', async () => {
    const { bodies, store } = mount({ versions: [dayDraft()] });
    await readyDay();

    await userEvent.selectOptions(toField(), '1700');
    await userEvent.selectOptions(fromField(), '0700');
    expect(bodies).toEqual([]);

    await waitFor(() => {
      expect(bodies).toEqual([
        { day: { date: '2025-03-11', from: '0700', to: '1700', every: 60 } },
      ]);
    }, SAVED);
    await waitFor(() => {
      expect(screen.getByText(/^11 time slots · 07:00, 08:00 … 17:00 · /)).toBeInTheDocument();
    });
    expect(storedOf(store).slots).toHaveLength(11);
    expect(screen.getByText(/^Draft saved/)).toBeInTheDocument();
  });

  it('sends a level as the complete {levels} of the grid, alone', async () => {
    const { bodies } = mount({ versions: [dayDraft()] });
    await readyDay();

    await userEvent.click(raise());

    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    }, SAVED);
    expect(bodies[0]).toEqual({
      levels: Object.fromEntries(
        sampleDaySlots(DAY).map((item) => [item.slot, item.slot === '0600' ? 110 : 100]),
      ),
    });
  });

  it('sends a level set before Every first, then the day; the level stays where its time does', async () => {
    const { bodies, store } = mount({ versions: [dayDraft()] });
    await readyDay();

    await userEvent.click(raise());
    await userEvent.click(everyButton('30 min'));

    await waitFor(() => {
      expect(bodies).toHaveLength(2);
    }, SAVED);
    expect(Object.keys(bodies[0] ?? {})).toEqual(['levels']);
    expect(bodies[1]).toEqual({ day: { ...DAY, every: 30 } });
    await waitFor(() => {
      expect(storedOf(store).slots).toHaveLength(25);
    });
    expect(storedOf(store).slots[0]?.level).toBe(110);
  });

  it('disables the cells while a day PATCH is scheduled and while it is in flight', async () => {
    const held = holding();
    mount({ versions: [dayDraft()], patchWith: held.wrap });
    await readyDay();

    await userEvent.selectOptions(toField(), '1700');
    expect(cell('06:00')).toBeDisabled();
    expect(raise()).toBeDisabled();
    expect(setAll()).toBeDisabled();
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    expect(cell('06:00')).toBeDisabled();

    held.release();
    await waitFor(() => {
      expect(cell('06:00')).toBeEnabled();
    });
  });

  it('keeps the cells disabled after a held To is answered while a From change waits behind it', async () => {
    const held = holding();
    mount({ versions: [dayDraft()], patchWith: held.wrap });
    await readyDay();

    await userEvent.selectOptions(toField(), '1700');
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    await userEvent.selectOptions(fromField(), '0700');
    await later();
    held.release();
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    expect(cell('07:00')).toBeDisabled();

    held.release();
    await waitFor(() => {
      expect(cell('07:00')).toBeEnabled();
    });
  });

  it('shows the to-time message on a To before From and on a From moved past To, until a valid To', async () => {
    const { bodies } = mount({ versions: [dayDraft()], patchWith: refusingToBeforeFrom });
    await readyDay();
    const slotLine = /^13 time slots · 06:00, 07:00 … 18:00 · each slot is a departure time/;

    await userEvent.selectOptions(toField(), '0500');
    expect(await screen.findByText(TO_MESSAGE, undefined, SAVED)).toBeInTheDocument();
    expect(toField()).toHaveValue('0500');
    expect(screen.getByText(slotLine)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.selectOptions(toField(), '1200');
    await waitFor(() => {
      expect(screen.queryByText(TO_MESSAGE)).not.toBeInTheDocument();
    }, SAVED);

    await userEvent.selectOptions(fromField(), '1300');
    expect(await screen.findByText(TO_MESSAGE, undefined, SAVED)).toBeInTheDocument();
    expect(fromField()).toHaveValue('1300');
    expect(bodies.every((body) => !('levels' in body))).toBe(true);
  });

  it('opens the stored day with no message after a remount', async () => {
    const first = mount({ versions: [dayDraft()], patchWith: refusingToBeforeFrom });
    await readyDay();
    await userEvent.selectOptions(toField(), '0500');
    await screen.findByText(TO_MESSAGE, undefined, SAVED);
    first.unmount();

    mount({ versions: [...first.store.versions()] });
    await readyDay();

    expect(toField()).toHaveValue('1800');
    expect(screen.queryByText(TO_MESSAGE)).not.toBeInTheDocument();
  });

  it('keeps the to-time message when a level changed meanwhile is stored', async () => {
    const { bodies, store } = mount({ versions: [dayDraft()], patchWith: refusingToBeforeFrom });
    await readyDay();
    await userEvent.selectOptions(toField(), '0500');
    await screen.findByText(TO_MESSAGE, undefined, SAVED);

    await userEvent.click(raise());

    await waitFor(() => {
      expect(storedOf(store).slots[0]?.level).toBe(110);
    }, SAVED);
    expect(bodies[1]).not.toHaveProperty('day');
    expect(bodies[1]?.levels?.['0600']).toBe(110);
    expect(screen.getByText(TO_MESSAGE)).toBeInTheDocument();
    expect(toField()).toHaveValue('0500');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends a goal typed while a refused day PATCH is in flight alone, and stores it', async () => {
    const held = holding();
    const { bodies, store } = mount({
      versions: [dayDraft()],
      patchWith: (p) => held.wrap(refusingToBeforeFrom(p)),
    });
    await readyDay();

    await userEvent.selectOptions(toField(), '0500');
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    await type('Lowest price of a ride', '0.40');
    await later();
    held.release();
    expect(await screen.findByText(TO_MESSAGE)).toBeInTheDocument();
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    held.release();

    await waitFor(() => {
      expect(storedOf(store).goals.lowest_price_chf).toBe(0.4);
    });
    expect(bodies[1]).toEqual({ lowest_price_chf: 0.4 });
    expect(field('Lowest price of a ride')).toHaveValue('0.40');
  });

  it('after a failed To before From shows the stored To; a second one refused shows the message', async () => {
    const { bodies } = mount({
      versions: [dayDraft()],
      patchWith: (p) =>
        failingOnce(unavailable(), (changes) => changes.day !== undefined)(refusingToBeforeFrom(p)),
    });
    await readyDay();

    await userEvent.selectOptions(toField(), '0500');
    expect(await screen.findByRole('alert', undefined, SAVED)).toHaveTextContent(UNAVAILABLE_TEXT);
    expect(toField()).toHaveValue('1800');
    expect(screen.queryByText(TO_MESSAGE)).not.toBeInTheDocument();
    expect(cell('06:00')).toBeEnabled();

    await userEvent.selectOptions(toField(), '0500');
    expect(await screen.findByText(TO_MESSAGE, undefined, SAVED)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(bodies.some((body) => 'levels' in body && 'day' in body)).toBe(false);
  });
});

describe('PricingGoalsForm · S-1 the levels', () => {
  it('shows the stored levels and the error after a failed level, and sends a later Every as {day} alone', async () => {
    const { bodies, store } = mount({
      versions: [dayDraft()],
      patchWith: failingOnce(unavailable(), (changes) => changes.levels !== undefined),
    });
    await readyDay();

    await userEvent.click(raise());
    expect(await screen.findByRole('alert', undefined, SAVED)).toHaveTextContent(UNAVAILABLE_TEXT);
    expect(cell('06:00')).toHaveAccessibleName('06:00 · 100%');

    await userEvent.click(everyButton('30 min'));
    await waitFor(() => {
      expect(storedOf(store).day.every).toBe(30);
    }, SAVED);
    expect(bodies[1]).toEqual({ day: { ...DAY, every: 30 } });
  });

  it('sends two raises inside one delay as one PATCH of the level + 20', async () => {
    const { bodies } = mount({ versions: [dayDraft()] });
    await readyDay();

    await userEvent.click(raise());
    await userEvent.click(raise());

    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    }, SAVED);
    await later();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.levels?.['0600']).toBe(120);
  });

  it('shows the built error and the stored levels when a level is refused as sealed', async () => {
    mount({
      versions: [dayDraft()],
      patchWith: failingOnce(
        problem('version_sealed', 'Conflict', 'The version is saved.'),
        (changes) => changes.levels !== undefined,
      ),
    });
    await readyDay();

    await userEvent.click(raise());

    expect(await screen.findByRole('alert', undefined, SAVED)).toHaveTextContent(
      'Conflict: The version is saved.',
    );
    expect(cell('06:00')).toHaveAccessibleName('06:00 · 100%');
  });

  it('removes the error of a failed level once a level is answered 200', async () => {
    mount({
      versions: [dayDraft()],
      patchWith: failingOnce(unavailable(), (changes) => changes.levels !== undefined),
    });
    await readyDay();

    await userEvent.click(raise());
    await screen.findByRole('alert', undefined, SAVED);
    await userEvent.click(raise());

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }, SAVED);
  });

  it("keeps a goal's error and the saved time while a level is stored; the goal answered 200 removes it", async () => {
    mount({
      versions: [dayDraft()],
      patchWith: failingOnce(unavailable(), (changes) => changes.lowest_price_chf !== undefined),
    });
    await readyDay();

    await type('Lowest price of a ride', '0.40');
    expect(await screen.findByRole('alert', undefined, SAVED)).toHaveTextContent(UNAVAILABLE_TEXT);
    await userEvent.click(raise());
    await waitFor(() => {
      expect(cell('06:00')).toHaveAccessibleName('06:00 · 110%');
    });
    await later(1200);
    expect(screen.getByRole('alert')).toHaveTextContent(UNAVAILABLE_TEXT);
    expect(screen.queryByText(/^Draft saved/)).not.toBeInTheDocument();

    await type('Lowest price of a ride', '0.50');
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }, SAVED);
    expect(screen.getByText(/^Draft saved/)).toBeInTheDocument();
  });

  it('shows the level chosen at once and its figures when the answer comes', async () => {
    const held = holding();
    const { bodies } = mount({ versions: [dayDraft()], patchWith: held.wrap });
    await readyDay();
    const atStored =
      "each hub pair's baseline × 1: 10 to 70 travellers per hub pair, 72 240 in all (72 240 at 100%)";

    await userEvent.click(raise());
    await userEvent.click(raise());
    expect(cell('06:00')).toHaveAccessibleName('06:00 · 120%');
    expect(stepperLevel()).toBe('120%');
    expect(screen.getByText(atStored)).toBeInTheDocument();
    expect(screen.getByText(WARNING)).toBeInTheDocument();
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    expect(cell('06:00')).toHaveAccessibleName('06:00 · 120%');
    expect(stepperLevel()).toBe('120%');
    expect(screen.getByText(atStored)).toBeInTheDocument();
    expect(screen.getByText(WARNING)).toBeInTheDocument();

    await userEvent.click(raise());
    await later();
    held.release();
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });
    // The 120 is answered while the 130 is unsettled: the levels shown stay the chosen ones.
    expect(stepperLevel()).toBe('130%');
    expect(cell('06:00')).toHaveAccessibleName('06:00 · 130%');
    held.release();

    expect(
      await screen.findByText(
        "each hub pair's baseline × 1.3: 13 to 91 travellers per hub pair, 93 912 in all (72 240 at 100%)",
      ),
    ).toBeInTheDocument();
    expect(bodies.map((body) => body.levels?.['0600'])).toEqual([120, 130]);
    expect(stepperLevel()).toBe('130%');
  });

  it('disables + at once for a slot raised to 300 % while its PATCH is held', async () => {
    const held = holding();
    mount({ versions: [dayDraft((time) => (time === '0600' ? 290 : 100))], patchWith: held.wrap });
    await readyDay();

    await userEvent.click(raise());
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });

    expect(raise()).toBeDisabled();
    expect(stepperLevel()).toBe('300%');
    held.release();
  });

  it('removes the warning at once when the last slot off 100 % is lowered, before the answer', async () => {
    const held = holding();
    mount({ versions: [dayDraft((time) => (time === '0600' ? 110 : 100))], patchWith: held.wrap });
    await readyDay();
    expect(screen.getByText(WARNING)).toBeInTheDocument();

    await userEvent.click(lower());
    await waitFor(() => {
      expect(held.waiting()).toBe(1);
    });

    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    expect(screen.getByText(/^each hub pair's baseline × 1\.1: /)).toBeInTheDocument();
    held.release();
  });

  it('a range selected right to left reads its earliest slot', async () => {
    for (const order of [
      ['10:00', '08:00'],
      ['08:00', '10:00'],
    ] as const) {
      const { bodies, unmount } = mount({
        versions: [dayDraft((time) => (time === '1000' ? 150 : 100))],
      });
      await readyDay();

      await userEvent.click(cell(order[0]));
      await shiftClick(cell(order[1]));

      expect(screen.getByText('08:00 to 10:00')).toBeInTheDocument();
      expect(stepperLevel()).toBe('100%');
      expect(
        screen.getByText(
          "each hub pair's baseline × 1: 10 to 70 travellers per hub pair, 72 240 in all (72 240 at 100%)",
        ),
      ).toBeInTheDocument();
      await userEvent.click(raise());
      await waitFor(() => {
        expect(bodies).toHaveLength(1);
      }, SAVED);
      expect(bodies[0]?.levels).toMatchObject({
        '0800': 110,
        '0900': 110,
        '1000': 110,
        '0700': 100,
      });
      unmount();
    }
  });
});

describe('PricingGoalsForm · S-1 and the discard', () => {
  async function confirmDiscard() {
    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    const question = screen.getByText(/Discard this draft\?/).parentElement;
    if (question === null) throw new Error('no confirmation');
    await userEvent.click(within(question).getByRole('button', { name: 'Discard draft' }));
  }

  it('shows the stored To and the discard error when a discard fails after a To still pending', async () => {
    const { bodies } = mount({
      versions: [dayDraft()],
      pricing: { discard: () => Promise.reject(new Error('The draft could not be removed.')) },
    });
    await readyDay();

    await userEvent.selectOptions(toField(), '1700');
    await confirmDiscard();

    expect(await screen.findByRole('alert')).toHaveTextContent('The draft could not be removed.');
    expect(toField()).toHaveValue('1800');
    expect(cell('06:00')).toBeEnabled();
    await later();
    expect(bodies).toEqual([]);
  });

  it('disables the day controls while the discard is pending', async () => {
    mount({
      versions: [dayDraft()],
      pricing: { discard: () => new Promise<void>(() => undefined) },
    });
    await readyDay();

    await confirmDiscard();

    await waitFor(() => {
      expect(fromField()).toBeDisabled();
    });
    expect(toField()).toBeDisabled();
    expect(dateField()).toBeDisabled();
    expect(everyButton('2 h')).toBeDisabled();
    expect(raise()).toBeDisabled();
    expect(lower()).toBeDisabled();
    expect(setAll()).toBeDisabled();
    expect(cell('07:00')).toBeEnabled();
  });
});
