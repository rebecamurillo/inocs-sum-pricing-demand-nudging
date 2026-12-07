import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeCityInstances } from '../../application/ports/fake-city-instance-gateway';
import {
  SAMPLE_DAY,
  fakePricing,
  sampleDayNotComputed,
  sampleDayRunningAgain,
  sampleOnePeriodDay,
} from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { Day } from '../../domain/day';
import { NEVER_ON_THIS_SCREEN } from '../../domain/day-view-text';
import { GatewaysProvider } from '../hooks/gateways';
import { useLabRoute } from '../hooks/useHashRoute';
import { DayView } from './DayView';

afterEach(() => {
  window.location.hash = '';
  vi.useRealTimers();
});

/** DayView on the shell's route: the link's `?period=`, `replace` and `navigate` as the shell passes them. */
function Harness({ advancedView }: { readonly advancedView: boolean }) {
  const { route, navigate, replace } = useLabRoute();
  return (
    <DayView
      instanceVersionId="geneva-3km.v1"
      instanceId="geneva-3km"
      number={1}
      letter="C"
      advancedView={advancedView}
      period={route.period}
      onNavigate={navigate}
      onReplace={replace}
    />
  );
}

function mount(day: Day | (() => Day), options: { advancedView?: boolean; hash?: string } = {}) {
  window.location.hash = options.hash ?? '#/lab/geneva-3km.v1/day/C';
  const { gateway } = fakePricing([], {}, {});
  const read = typeof day === 'function' ? day : () => day;
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: fakeCityInstances(),
    runs: fakeRunGateway(),
    pricing: { ...gateway, day: () => Promise.resolve(read()) },
    trips: emptyTrips,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (advancedView: boolean) => (
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <Harness advancedView={advancedView} />
      </GatewaysProvider>
    </QueryClientProvider>
  );
  const rendered = render(view(options.advancedView ?? false));
  return {
    rerender: (advancedView: boolean) => {
      rendered.rerender(view(advancedView));
    },
  };
}

const lead = () => screen.getByRole('region', { name: 'Bike price per ride, slot by slot' });
const modal = () =>
  screen.getByRole('region', { name: "Modal split per slot, flat price and Version C's prices" });
const tile = (name: string) => screen.getByRole('group', { name });
const slotButton = (time: string) =>
  within(lead()).getByRole('button', { name: new RegExp(`^${time} ·`) });

describe('DayView · the head and the tiles', () => {
  it('leads with the title, the scope, the note box, the insight sentence and the price tiles against the flat price', async () => {
    mount(SAMPLE_DAY);

    expect(
      await screen.findByRole('heading', {
        name: 'Results for full day · Version C · Day, incentive',
      }),
    ).toBeVisible();
    expect(screen.getByText('Results for full day', { selector: 'p' })).toBeVisible();
    expect(
      screen.getByText(
        'Geneva 3 km v1 · Tue 11 Mar 2025 · 06:00 to 18:00, every 1 h · 12 of 13 slots priced · 09:00 not priced',
      ),
    ).toBeVisible();
    expect(screen.getByRole('note')).toHaveTextContent(
      'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.',
    );
    expect(
      screen.getByText(
        "Over this day, the model's mean bike price per slot ranged from 0.86 (18:00) to 1.21 (08:00) CHF per ride, against a flat price of 1.00.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "With the demand levels set for each slot. 12 independent runs; a slot's price holds until the next slot.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText('The bike price of a public transport + shared bike trip').closest('p'),
    ).toHaveTextContent(
      'The bike price of a public transport + shared bike trip · the only trips the pricing model prices',
    );

    const mean = tile('Mean bike price over the day');
    expect(mean).toHaveTextContent('1.02 CHF per ride');
    expect(within(mean).getByText('flat price 1.00')).toBeVisible();
    expect(
      within(mean).getByText(
        "Weighted by the model's bike rides · computed by the demonstrator from 12 independent runs · distances: trip planner",
      ),
    ).toBeVisible();
    expect(tile('Lowest price offered')).toHaveTextContent(
      'the lowest price allowed (Pricing goals, step 2)',
    );
    expect(tile('Highest price offered')).toHaveTextContent(
      'at 08:00 · hub H12 Cornavin → hub H31 Carouge',
    );
    const car = tile('Car share over the day');
    expect(car).toHaveTextContent('−3.5 pts');
    expect(within(car).getByText('−3.5')).toHaveAttribute('data-ink', 'favour');
    expect(within(car).getByText('SIMULATION')).toBeVisible();
    const profit = tile('Profit over the day');
    expect(profit).toHaveTextContent('41 820 CHF');
    expect(within(profit).getByText('+2 870 against the flat price (38 950)')).toHaveAttribute(
      'data-ink',
      'favour',
    );

    // XD-5: the insight and the price tiles come before the charts.
    const order = [
      screen.getByText(/^Over this day/),
      mean,
      tile('Car share over the day'),
      lead(),
      modal(),
    ];
    for (const [at, element] of order.slice(1).entries()) {
      const before = order[at];
      expect(
        before === undefined
          ? 0
          : before.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('reads "not computed yet" on every tile and every priced column when no slot is summarised, with no insight', async () => {
    mount(sampleDayNotComputed());

    await screen.findByRole('heading', { name: /^Results for full day · Version C/ });
    for (const name of [
      'Mean bike price over the day',
      'Lowest price offered',
      'Highest price offered',
      'Car share over the day',
      'Profit over the day',
    ]) {
      expect(within(tile(name)).getByText('not computed yet')).toBeVisible();
    }
    expect(screen.queryByText(/^Over this day/)).toBeNull();
    expect(screen.queryByText(/independent runs; a slot's price/)).toBeNull();
    expect(within(lead()).getAllByText('not computed yet')).toHaveLength(12);
    expect(within(modal()).getAllByText('not computed yet')).toHaveLength(12);
    expect(within(lead()).getAllByText('not priced')).toHaveLength(1);
  });
});

describe('DayView · the charts', () => {
  it('shows a failed slot as a gap "not priced" on both charts, never a zero, and each chart has its Table', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(within(lead()).getAllByText('not priced')).toHaveLength(1);
    expect(within(modal()).getAllByText('not priced')).toHaveLength(1);
    expect(slotButton('09:00')).toBeDisabled();
    expect(within(lead()).getByText('18:00 only')).toBeVisible();
    expect(
      within(lead()).getByText(
        'Each price holds from its slot to the next; the 18:00 slot covers departures at 18:00 only. Select a slot for its lowest and highest option; open it to see its results per time slot.',
      ),
    ).toBeVisible();
    for (const legend of [
      "Mean, weighted by the model's bike rides",
      'Lowest to highest price offered',
      'Flat price 1.00',
      'Not priced',
      'Demand level of the slot',
    ]) {
      expect(within(lead()).getByText(legend)).toBeVisible();
    }
    expect(within(modal()).getByText('with the flat price 1.00')).toBeVisible();
    expect(within(modal()).getByText("with Version C's prices")).toBeVisible();
    expect(
      within(modal()).getByText(
        "Under each slot: change in car share, Version C's prices against the flat price, in points · placeholder choice rule · each slot simulated alone.",
      ),
    ).toBeVisible();

    await user.click(within(lead()).getByRole('button', { name: 'Table' }));
    const leadRows = within(within(lead()).getByRole('table')).getAllByRole('row');
    expect(leadRows[0]).toHaveTextContent('SlotDemandMeanLowestHighestFlat price');
    expect(leadRows[1]).toHaveTextContent('06:00100%0.880.601.781.00');
    expect(leadRows[4]).toHaveTextContent('09:00150%not priced');

    await user.click(within(modal()).getByRole('button', { name: 'Table' }));
    const modalRows = within(within(modal()).getByRole('table')).getAllByRole('row');
    expect(modalRows).toHaveLength(14);
    expect(modalRows[4]).toHaveTextContent('09:00not priced');
  });

  it('selects a slot by click or Enter, naming it in the slot detail line and writing it to the link in place', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(slotButton('06:00')).toHaveAttribute('aria-pressed', 'true');
    expect(within(lead()).getByText(/^06:00 · Mean 0.88 · bike leg 1.6 km/)).toBeVisible();
    const before = window.history.length;

    await user.click(slotButton('08:00'));
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/C?period=0800');
    expect(slotButton('08:00')).toHaveAttribute('aria-pressed', 'true');
    expect(slotButton('06:00')).toHaveAttribute('aria-pressed', 'false');
    expect(within(lead()).getByText(/^08:00 · Mean 1.21 · /)).toBeVisible();

    slotButton('10:00').focus();
    await user.keyboard('{Enter}');
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/C?period=1000');
    expect(within(lead()).getByText(/^10:00 · Mean 0.97 · /)).toBeVisible();
    expect(window.history.length).toBe(before);
  });

  it('opens the link slot, and the first summarised slot when the link names a slot not priced', async () => {
    mount(SAMPLE_DAY, { hash: '#/lab/geneva-3km.v1/day/C?period=1700' });
    await screen.findByRole('heading', { name: /^Results for full day/ });
    expect(slotButton('17:00')).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens Results per time slot of a priced slot on a double-click, summarised or not, and nothing on a slot not priced', async () => {
    const user = userEvent.setup();
    const mixed: Day = {
      ...SAMPLE_DAY,
      slots: SAMPLE_DAY.slots.map((item) =>
        item.slot === '0700' ? { ...item, state: 'not_summarised', summary: null } : item,
      ),
    };
    mount(mixed);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    await user.dblClick(slotButton('08:00'));
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/result/C?period=0800');

    window.location.hash = '#/lab/geneva-3km.v1/day/C';
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await user.click(slotButton('07:00'));
    expect(within(lead()).getByText('07:00 · not computed yet')).toBeVisible();
    await user.dblClick(slotButton('07:00'));
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/result/C?period=0700');

    window.location.hash = '#/lab/geneva-3km.v1/day/C';
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await user.dblClick(slotButton('09:00'));
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/C');
  });

  it('reads "○ waiting" then "● running again" in the gap of a slot run again, and the slot joins the figures on the next read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let day = sampleDayRunningAgain('waiting_again');
    mount(() => day);
    await screen.findByRole('heading', { name: /^Results for full day/ });
    expect(within(lead()).getByText('○ waiting')).toBeVisible();

    day = sampleDayRunningAgain('running_again');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(lead()).getByText('● running again')).toBeVisible();
    expect(within(modal()).getByText('● running again')).toBeVisible();

    day = {
      ...SAMPLE_DAY,
      slots: SAMPLE_DAY.slots.map((item) =>
        item.slot === '0900'
          ? {
              ...item,
              state: 'summarised',
              failure: null,
              summary: SAMPLE_DAY.slots[0]?.summary ?? null,
            }
          : item,
      ),
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(lead()).queryByText('● running again')).toBeNull();
    expect(within(lead()).queryByText('not priced')).toBeNull();
    expect(slotButton('09:00')).toBeEnabled();
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/C');
  });

  it('has no last-slot text for a migrated version', async () => {
    mount(sampleOnePeriodDay());
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(screen.queryByText(/ only$/)).toBeNull();
    expect(
      screen.getByText(
        'Each price holds from its slot to the next. Select a slot for its lowest and highest option; open it to see its results per time slot.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Geneva 3 km v1 · Mon 10 Mar 2025 · Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package',
      ),
    ).toBeVisible();
  });

  it('shows none of the words of "Never on this screen", with the Advanced view off and on', async () => {
    const { rerender } = mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });
    for (const advanced of [false, true]) {
      rerender(advanced);
      const text = document.body.textContent.toLowerCase();
      for (const word of NEVER_ON_THIS_SCREEN) expect(text).not.toContain(word);
    }
  });
});
