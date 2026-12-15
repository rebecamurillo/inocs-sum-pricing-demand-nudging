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
  sampleHubPairSlotPrices,
  sampleOnePeriodDay,
  sampleSealedPricing,
} from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { Day } from '../../domain/day';
import type { HubPairSlotPrices } from '../../domain/hub-pair-slot-table';
import { GatewaysProvider } from '../hooks/gateways';
import { useLabRoute } from '../hooks/useHashRoute';
import { DayView } from './DayView';

/** The words and figures § S-3 "Never on this screen" forbids (PRD § 4.3 F, AC-10), lower case. */
const NEVER_ON_THIS_SCREEN = [
  'peak',
  'rush hour',
  'demand curve',
  'per km',
  'objective',
  'time limit',
  'carried over',
  'weekday',
] as const;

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

function mount(
  day: Day | (() => Day),
  options: {
    advancedView?: boolean;
    hash?: string;
    /** `GET …/hub-pair-slot-prices`; by default `sampleHubPairSlotPrices` of the day. */
    hubPairSlotPrices?: (id: string) => Promise<HubPairSlotPrices | null>;
    /** The instance version's pricing versions; none by default. */
    versions?: Parameters<typeof fakePricing>[0];
  } = {},
) {
  window.location.hash = options.hash ?? '#/lab/geneva-3km.v1/day/C';
  const { gateway } = fakePricing(options.versions ?? [], {}, {});
  const read = typeof day === 'function' ? day : () => day;
  const hubPairSlotPrices = vi.fn(
    options.hubPairSlotPrices ?? (() => Promise.resolve(sampleHubPairSlotPrices(read()))),
  );
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('not called')) },
    layoutPreferences: { load: vi.fn(), save: vi.fn() },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: fakeCityInstances(),
    runs: fakeRunGateway(),
    pricing: { ...gateway, day: () => Promise.resolve(read()), hubPairSlotPrices },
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
    hubPairSlotPrices,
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

// ---- story h3-4: level 2, the compute time, the Advanced view and the action ----------------------------

const region = (name: string) => screen.getByRole('region', { name });
const rowTexts = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((row) => row.textContent);
const LINK = /^Mean bike price per hub pair and slot \(/;
const link = () => screen.getByRole('button', { name: LINK });
const panel = () => screen.queryByRole('table', { name: 'Mean bike price per hub pair and slot' });

describe('DayView · level 2', () => {
  it('compares the day with the flat price side by side, after the modal split per slot', async () => {
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    const split = region('Modal split over the day');
    expect(within(split).getByText('SIMULATION')).toBeVisible();
    expect(
      within(split).getByRole('img', { name: /^With a flat price 1\.00 CHF: / }),
    ).toBeVisible();
    expect(within(split).getByRole('img', { name: /^With Version C's prices: / })).toBeVisible();
    expect(within(split).getByRole('list', { name: 'Modes' })).toHaveTextContent(
      /Car.*Public transport.*Public transport \+ shared bike/,
    );
    expect(
      within(split).getByText(
        'placeholder choice rule · computed by the demonstrator from 12 independent runs',
      ),
    ).toBeVisible();

    const against = region('The day against the flat price');
    expect(within(against).getByText('SIMULATION')).toBeVisible();
    expect(rowTexts(within(against).getByRole('table'))).toEqual([
      "With Version C's pricesWith the flat price 1.00Change",
      'Profit41 820 CHF38 950 CHF+2 870',
      'Ridership36 00030 960+5 040',
      'Mean bike price paid1.02 CHF1.00 CHF+0.02',
    ]);
    expect(
      within(against).getByText('computed by the demonstrator from 12 independent runs'),
    ).toBeVisible();

    expect(modal().compareDocumentPosition(split) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(split.parentElement).toBe(against.parentElement);
  });

  it('shows the stations empty or full per slot, paired, a slot not priced a gap, with its Table and never a day total', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    const stations = region('Stations empty or full, per slot');
    expect(within(stations).getByText('SIMULATION')).toBeVisible();
    expect(within(stations).getByText("with Version C's prices")).toBeVisible();
    expect(within(stations).getByText('with the flat price')).toBeVisible();
    expect(
      within(stations).getByText('Never added up over the day: each slot is simulated alone.'),
    ).toBeVisible();
    expect(
      within(stations).getByRole('img', { name: "06:00 with Version C's prices: 3" }),
    ).toBeVisible();
    expect(
      within(stations).getByRole('img', { name: '06:00 with the flat price: 7' }),
    ).toBeVisible();
    expect(within(stations).getAllByText('not priced')).toHaveLength(1);

    await user.click(within(stations).getByRole('button', { name: 'Table' }));
    const rows = rowTexts(within(stations).getByRole('table'));
    expect(rows).toHaveLength(14);
    expect(rows[0]).toBe("Slotwith Version C's priceswith the flat price");
    expect(rows[1]).toBe('06:0037');
    expect(rows[4]).toBe('09:00not priced');
    // 12 summarised slots × 3 stations would be 36: no total of stations appears.
    expect(within(stations).queryByText(/\b36\b/)).toBeNull();
  });
});

describe('DayView · the compute time', () => {
  it('has one row per run, a slot run twice on two rows, "reused" and "failed", the totals and the note', async () => {
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    const compute = region('Compute time, every run');
    const computeTime = SAMPLE_DAY.computeTime;
    if (computeTime === null) throw new Error('no compute time');
    expect(within(compute).getByText(/^total: /)).toHaveTextContent(
      /^total: \d+ min \d+ s$|^total: \d+ h \d+ min$/,
    );
    const table = within(compute).getByRole('table');
    const rows = rowTexts(table);
    expect(rows[0]).toBe('Instance buildingModel run');
    expect(rows[1]).toBe(
      'SlotRoutes (trip planner)Travellers and bikesInstance buildingPricing modelSimulationTotal',
    );
    expect(rows).toHaveLength(2 + computeTime.rows.length + 1);
    expect(rows.filter((row) => row.startsWith('07:00'))).toHaveLength(2);
    expect(rows.filter((row) => row.startsWith('07:00'))[1]).toMatch(/^07:00reusedreusedreused/);
    expect(rows.find((row) => row.startsWith('09:00'))).toMatch(/7 s · failed—/);
    expect(rows[rows.length - 1]).toMatch(/^Total, 14 runs/);
    expect(
      within(compute).getByText(
        'One run per time slot. Instance building (routes, travellers, bikes for the slot) and the model run are shown apart; a step whose result came from an earlier run reads "reused" in place of its time. The city instance itself (stops, stations, hubs) was built once on Fri 20 Nov 2026 in 7 min 12 s and is shared by every version: not counted here.',
      ),
    ).toBeVisible();
  });

  it('leaves the date and the time of the city instance build out when there is none', async () => {
    mount(sampleOnePeriodDay());
    await screen.findByRole('heading', { name: /^Results for full day/ });
    expect(
      within(region('Compute time, every run')).getByText(
        /was built once and is shared by every version: not counted here\.$/,
      ),
    ).toBeVisible();
  });
});

describe('DayView · the Advanced view', () => {
  it('shows none of its three parts with the switch off, and reads nothing for them', async () => {
    const { hubPairSlotPrices } = mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(screen.queryByRole('table', { name: 'Slot by slot' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Reliability' })).toBeNull();
    expect(screen.queryByRole('button', { name: LINK })).toBeNull();
    expect(hubPairSlotPrices).not.toHaveBeenCalled();
  });

  it('adds the slot-by-slot table, the reliability table and the link below the compute time', async () => {
    mount(SAMPLE_DAY, { advancedView: true });
    await screen.findByRole('heading', { name: /^Results for full day/ });

    const slots = screen.getByRole('table', { name: 'Slot by slot' });
    const rows = rowTexts(slots);
    expect(rows[0]).toBe(
      'SlotDemandMean bike priceLowest – highestCar share changeEmpty or full · flat',
    );
    expect(rows[1]).toBe('06:00100%0.880.60 – 1.78−3.5 pts3 · 7');
    expect(rows[4]).toBe('09:00150%not pricednot pricednot pricednot priced');
    expect(rows[13]).toMatch(/^18:00 · departures at 18:00 only100%/);

    const reliability = rowTexts(screen.getByRole('table', { name: 'Reliability' }));
    expect(reliability[0]).toBe(
      'Reliability06:0007:0008:0009:0010:0011:0012:0013:0014:0015:0016:0017:0018:00',
    );
    expect(reliability).toHaveLength(6);
    expect(reliability[1]).toMatch(/^Failed trip-planner queries000—0/);
    expect(reliability[2]).toMatch(/^Solver status · gapoptimal · 0\.4 %/);
    expect(reliability[3]).toMatch(/^Rides priced under cost4\.2 %/);
    expect(reliability[4]).toMatch(/^Displaced · unserved travellers12 · 3/);
    expect(reliability[5]).toMatch(/^Hub pairs with a bike option1 690/);

    expect(await screen.findByRole('button', { name: LINK })).toHaveTextContent(
      'Mean bike price per hub pair and slot (3 hub pairs × 13 slots) →',
    );
    const compute = region('Compute time, every run');
    expect(compute.compareDocumentPosition(slots) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('reads no "only" last-slot text in the slot-by-slot table of a migrated version', async () => {
    mount(sampleOnePeriodDay(), { advancedView: true });
    await screen.findByRole('heading', { name: /^Results for full day/ });
    const rows = rowTexts(screen.getByRole('table', { name: 'Slot by slot' }));
    expect(rows[1]).toMatch(/^08:30150%1\.00/);
    expect(screen.queryByText(/departures at .* only/)).toBeNull();
  });
});

describe('DayView · the hub pair × slot table', () => {
  it('opens a sortable table panel under the link and closes it again, with no new route', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY, { advancedView: true });
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await screen.findByRole('button', { name: /\(3 hub pairs × 13 slots\)/ });

    expect(link()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeNull();
    await user.click(link());
    expect(link()).toHaveAttribute('aria-expanded', 'true');
    const table = panel();
    if (table === null) throw new Error('no panel');
    expect(link().compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/day/C');
    const controlled = document.getElementById(link().getAttribute('aria-controls') ?? '');
    expect(controlled).toContainElement(table);
    expect(controlled?.querySelector('svg, canvas')).toBeNull();

    const rows = rowTexts(table);
    expect(rows[0]).toBe(
      'Hub pair06:0007:0008:0009:0010:0011:0012:0013:0014:0015:0016:0017:0018:00',
    );
    expect(rows[1]).toMatch(/^hub H4 Bel-Air → hub H9 Plainpalais0\.781\.021\.11not priced0\.87/);
    expect(rows[2]).toMatch(/^hub H12 Cornavin → hub H31 Carougeno bike option1\.12/);
    expect(rows).toHaveLength(4);

    const header = (name: string) => within(table).getByRole('button', { name });
    await user.click(header('Hub pair'));
    expect(header('Hub pair').closest('th')).toHaveAttribute('aria-sort', 'ascending');
    expect(
      rowTexts(table)
        .slice(1)
        .map((row) => row.slice(0, 7)),
    ).toEqual(['hub H12', 'hub H4 ', 'hub H9 ']);
    await user.click(header('Hub pair'));
    expect(header('Hub pair').closest('th')).toHaveAttribute('aria-sort', 'descending');
    expect(
      rowTexts(table)
        .slice(1)
        .map((row) => row.slice(0, 7)),
    ).toEqual(['hub H9 ', 'hub H4 ', 'hub H12']);
    await user.click(header('06:00'));
    expect(header('06:00').closest('th')).toHaveAttribute('aria-sort', 'ascending');
    // 0.78, 0.98, then the pair with no bike option at 06:00 last.
    expect(
      rowTexts(table)
        .slice(1)
        .map((row) => row.slice(0, 7)),
    ).toEqual(['hub H4 ', 'hub H9 ', 'hub H12']);

    await user.click(link());
    expect(link()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeNull();
  });

  it('reads the prices once, when the link first renders; opening and closing the panel never reads them again', async () => {
    const user = userEvent.setup();
    const { hubPairSlotPrices } = mount(SAMPLE_DAY, { advancedView: true });
    await screen.findByRole('button', { name: /\(3 hub pairs × 13 slots\)/ });
    expect(hubPairSlotPrices).toHaveBeenCalledTimes(1);
    expect(hubPairSlotPrices).toHaveBeenCalledWith('geneva-3km.v1.C');

    for (let round = 0; round < 3; round += 1) {
      await user.click(link());
      expect(panel()).not.toBeNull();
      await user.click(link());
      expect(panel()).toBeNull();
    }
    expect(hubPairSlotPrices).toHaveBeenCalledTimes(1);
  });

  it('writes "—" for the hub pairs while the prices are read, and the open panel says it is reading them', async () => {
    const user = userEvent.setup();
    let answer: (prices: HubPairSlotPrices) => void = () => undefined;
    mount(SAMPLE_DAY, {
      advancedView: true,
      hubPairSlotPrices: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(link()).toHaveTextContent(
      'Mean bike price per hub pair and slot (— hub pairs × 13 slots) →',
    );
    await user.click(link());
    expect(screen.getByText('Reading the mean bike price per hub pair and slot.')).toBeVisible();
    expect(panel()).toBeNull();

    act(() => {
      answer(sampleHubPairSlotPrices(SAMPLE_DAY));
    });
    expect(await screen.findByRole('button', { name: /\(3 hub pairs × 13 slots\)/ })).toBe(link());
    expect(panel()).not.toBeNull();
  });

  it('writes "—" for the hub pairs when the prices cannot be read, and the open panel says why', async () => {
    const user = userEvent.setup();
    const { hubPairSlotPrices } = mount(SAMPLE_DAY, {
      advancedView: true,
      hubPairSlotPrices: () => Promise.reject(new Error('the API answered 500')),
    });
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await vi.waitFor(() => {
      expect(hubPairSlotPrices).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(link()).toHaveTextContent(
      'Mean bike price per hub pair and slot (— hub pairs × 13 slots) →',
    );
    await user.click(link());
    expect(
      await screen.findByText(
        'Mean bike price per hub pair and slot could not be read: the API answered 500.',
      ),
    ).toBeVisible();
    expect(panel()).toBeNull();
    await user.click(link());
    expect(screen.queryByText(/could not be read/)).toBeNull();
    expect(hubPairSlotPrices).toHaveBeenCalledTimes(1);
  });
});

describe('DayView · the action', () => {
  it('opens the selected slot in Results per time slot, then offers Compare at that slot', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY, { advancedView: true });
    await screen.findByRole('heading', { name: /^Results for full day/ });

    expect(
      screen.getByRole('button', { name: 'Open 06:00 · results per time slot' }),
    ).toBeVisible();
    await user.click(slotButton('08:00'));
    const open = screen.getByRole('button', { name: 'Open 08:00 · results per time slot' });
    const compare = screen.getByRole('button', { name: 'Compare versions →' });
    expect(open.compareDocumentPosition(compare) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const traveller = screen.getByRole('button', { name: 'Open in the traveller view' });
    expect(
      compare.compareDocumentPosition(traveller) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The foot ends with the version's pricing goals and run (L-2), at any slot.
    const pricing = screen.getByRole('button', { name: 'Pricing goals and run' });
    expect(
      traveller.compareDocumentPosition(pricing) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(open.parentElement?.querySelectorAll('button')).toHaveLength(4);

    await user.click(open);
    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/result/C?period=0800');
  });

  it('opens the pricing goals and run of this version, its L-2 route', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });

    await user.click(screen.getByRole('button', { name: 'Pricing goals and run' }));

    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/pricing/C');
  });

  it('opens the traveller view of this version at the selected slot', async () => {
    const user = userEvent.setup();
    mount(SAMPLE_DAY);
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await user.click(slotButton('08:00'));

    await user.click(screen.getByRole('button', { name: 'Open in the traveller view' }));

    expect(window.location.hash).toBe('#/lab/traveller/geneva-3km.v1/C?period=0800');
  });

  it('opens Compare with this version picked at the selected slot', async () => {
    const user = userEvent.setup();
    const finished = (letter: string) =>
      sampleSealedPricing({ id: `geneva-3km.v1.${letter}`, letter, name: `Version ${letter}` });
    mount(SAMPLE_DAY, { versions: [finished('A'), finished('C')] });
    await screen.findByRole('heading', { name: /^Results for full day/ });
    await user.click(slotButton('08:00'));

    await user.click(screen.getByRole('button', { name: 'Compare versions →' }));

    expect(window.location.hash).toBe('#/lab/geneva-3km.v1/compare/A,C?period=0800');
  });
});
