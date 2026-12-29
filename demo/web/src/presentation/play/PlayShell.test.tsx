import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_BOARD_HASH,
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
  sampleDays,
  sampleManifest,
} from '../../application/ports/fake-play-bundle-source';
import type {
  PlayDayCompareRecord,
  PlayDays,
  PlayIndex,
  PlayManifestRecord,
  PlayWhoPays,
} from '../../domain/play-bundle';
import { fakePlayProgressStore } from '../../application/ports/fake-play-progress-store';
import type { PlayPrefs } from '../../domain/play-progress';
import { fakeMapFactory, installBrowserStubs } from '../map/fake-map';
import { MapFactoryProvider } from '../map/MapContext';
import { PlayGatewaysProvider } from './PlayGateways';
import { PlayShell } from './PlayShell';
import { PlayProvider, usePlay, usePlayFile } from './usePlay';

const progressAt = (furthest: number) => ({
  decisions: { d1: '8' },
  predictions: { p1: 25 },
  pick0800: null,
  furthest,
});

function setUp(
  initial: { prefs?: PlayPrefs; progress?: Record<string, unknown> } = {},
  source = fakePlayBundleSource(),
) {
  const store = fakePlayProgressStore(initial);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const maps = fakeMapFactory();
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <PlayGatewaysProvider gateways={{ bundle: source.source, progress: store.store }}>
        <MapFactoryProvider factory={maps.factory}>{children}</MapFactoryProvider>
      </PlayGatewaysProvider>
    </QueryClientProvider>
  );
  return { source, store, wrap, maps };
}

let stubs: ReturnType<typeof installBrowserStubs>;

beforeEach(() => {
  document.documentElement.lang = 'en';
  stubs = installBrowserStubs(false);
});

afterEach(() => {
  window.location.hash = '';
  stubs.restore();
});

describe('PlayShell', () => {
  it('shows S-2 with Start on a first visit, the chrome and the sample chip', async () => {
    window.location.hash = '#/play';
    const { wrap } = setUp();
    render(wrap(<PlayShell />));

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'You run the shared bikes of a city, with its public transport.',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Play · simulated data for Geneva')).toBeInTheDocument();
    expect(screen.getByText('The centre of Geneva, 1 km around Cornavin')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start' })).toHaveAttribute('href', '#/play/1');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
    expect(screen.getByRole('link', { name: '← Home' })).toHaveAttribute('href', '#/');
    expect(screen.getByText('Sample data')).toBeInTheDocument();
    expect(
      screen.getByText('Funded by the European Union under Horizon Europe, project SUM.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Funded by the European Union (placeholder)' }),
    ).toBeInTheDocument();
    const tracker = screen.getByRole('list', { name: 'Steps' });
    expect(within(tracker).getAllByRole('listitem')).toHaveLength(5);
  });

  it('replaces a deep link above the allowed range by the furthest step, without a history entry', async () => {
    window.location.hash = '#/play/5';
    const before = window.history.length;
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(3) } });
    render(wrap(<PlayShell />));

    expect(await screen.findByRole('heading', { level: 1, name: 'The day' })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.hash).toBe('#/play/3');
    });
    expect(window.history.length).toBe(before);
  });

  it('greys the steps above the allowed range with their reason, and titles a done step', async () => {
    window.location.hash = '#/play/2';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(3) } });
    render(wrap(<PlayShell />));

    await screen.findByRole('heading', { level: 1, name: 'Your decisions, as the operator' });
    const tracker = screen.getByRole('list', { name: 'Steps' });
    expect(within(tracker).getAllByRole('listitem')).toHaveLength(5);
    const links = within(tracker).getAllByRole('link');
    expect(links).toHaveLength(5);
    expect(links[0]).toHaveAttribute('title', 'Done: The city today');
    expect(links[1]).toHaveAttribute('aria-current', 'step');
    expect(links[2]).toHaveAttribute('href', '#/play/3');
    expect(links[2]).not.toHaveAttribute('aria-disabled');
    expect(links[3]).toHaveAttribute('aria-disabled', 'true');
    expect(links[3]).toHaveAttribute('title', 'Watch the day to its end first');
    expect(links[3]).not.toHaveAttribute('href');
    expect(links[4]).toHaveAttribute('aria-disabled', 'true');
    expect(links[4]).toHaveAttribute('title', 'Compare first');
  });

  it('ends a step card with the ticket strip and its simulation pill', async () => {
    window.location.hash = '#/play/1';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(1) } });
    render(wrap(<PlayShell />));

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Step 1 · The city today',
    });
    const card = heading.closest('section');
    const ticket = screen.getByTestId('ticket');
    expect(card?.lastElementChild).toBe(ticket);
    expect(ticket).toHaveTextContent(
      'Your ticket:Today, flat CHF 2:18 of 100 bike + PT35 driveCHF 1,8502 stations at 08:00Your decisions: nextSample data · SIMULATION · rule balanced-score, provisional',
    );
  });

  it('starts: step 1 is reached and opened', async () => {
    window.location.hash = '#/play';
    const { wrap, store } = setUp();
    render(wrap(<PlayShell />));

    await userEvent.setup().click(await screen.findByRole('link', { name: 'Start' }));

    expect(window.location.hash).toBe('#/play/1');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ furthest: 1 });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Step 1 · The city today' }),
    ).toBeInTheDocument();
  });

  it('continues at the furthest step, and Start again clears the progress but keeps the language', async () => {
    window.location.hash = '#/play';
    const { wrap, store } = setUp({
      prefs: { lang: 'en', largeText: true },
      progress: { [SAMPLE_BUNDLE_ID]: progressAt(3) },
    });
    render(wrap(<PlayShell />));

    expect(
      await screen.findByRole('link', { name: 'Continue at step 3 · The day' }),
    ).toHaveAttribute('href', '#/play/3');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start again' }));

    expect(store.progress.has(SAMPLE_BUNDLE_ID)).toBe(false);
    expect(screen.getByRole('link', { name: 'Start' })).toBeInTheDocument();
    expect(store.prefs()).toEqual({ lang: 'en', largeText: true });
  });

  it('switches to French, sets <html lang> and keeps the choice; English again on leaving', async () => {
    window.location.hash = '#/play';
    const { wrap, store } = setUp();
    const view = render(wrap(<PlayShell />));
    await screen.findByRole('link', { name: 'Start' });

    await userEvent.setup().click(screen.getByRole('button', { name: 'FR' }));

    expect(screen.getByRole('button', { name: 'FR' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: "Vous gérez les vélos partagés d'une ville, avec ses transports publics.",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Commencer' })).toBeInTheDocument();
    expect(screen.getByText("Données d'exemple")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('fr');
    expect(store.prefs().lang).toBe('fr');

    view.unmount();
    expect(document.documentElement.lang).toBe('en');
  });

  it('turns Aa on and off and keeps it', async () => {
    window.location.hash = '#/play';
    const { wrap, store } = setUp();
    render(wrap(<PlayShell />));
    const aa = await screen.findByRole('button', { name: 'Aa' });
    expect(aa).toHaveAttribute('title', 'Larger text for a large screen');

    await userEvent.setup().click(aa);

    expect(aa).toHaveAttribute('aria-pressed', 'true');
    expect(store.prefs().largeText).toBe(true);
    expect(screen.getByTestId('play-root')).toHaveAttribute('data-large', 'true');
    expect(document.documentElement.style.fontSize).toBe('');
  });

  it('shows the load failure when a core file fails, and the screen once Try again loads it', async () => {
    window.location.hash = '#/play';
    const source = fakePlayBundleSource();
    source.fail('days.json');
    const { wrap } = setUp({}, source);
    render(wrap(<PlayShell />));

    expect(
      await screen.findByText('Play could not load its results. Try again.'),
    ).toBeInTheDocument();
    source.release('days.json');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('link', { name: 'Start' })).toBeInTheDocument();
  });

  it('shows the load failure when a lazy file of the step fails, and keeps the progress', async () => {
    window.location.hash = '#/play/1';
    const source = fakePlayBundleSource();
    source.fail('pairs.json');
    const stored = progressAt(2);
    const { wrap, store } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: stored } }, source);
    render(wrap(<PlayShell />));

    expect(
      await screen.findByText('Play could not load its results. Try again.'),
    ).toBeInTheDocument();
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toBe(stored);
    source.release('pairs.json');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Step 1 · The city today' }),
    ).toBeInTheDocument();
    expect(source.calls.filter((file) => file === 'pairs.json')).toHaveLength(2);
  });

  it('reads who-pays.json on step 5 only', async () => {
    window.location.hash = '#/play/4';
    const { wrap, source } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(5) } });
    render(wrap(<PlayShell />));
    await screen.findByRole('heading', {
      level: 1,
      name: 'Compare: your day against the other choices',
    });
    expect(source.calls).not.toContain('who-pays.json');

    act(() => {
      window.location.hash = '#/play/5';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await screen.findByRole('heading', { level: 1, name: 'What it means' });
    await waitFor(() => {
      expect(source.calls).toContain('who-pays.json');
    });
    expect(source.calls.filter((file) => file === 'index.json')).toHaveLength(1);
  });
});

describe('S-3 The city today', () => {
  it('states the city and the flat day from the bundle, and draws the stations on the map', async () => {
    window.location.hash = '#/play/1';
    const { wrap, maps } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(1) } });
    render(wrap(<PlayShell />));

    await screen.findByRole('heading', { level: 1, name: 'Step 1 · The city today' });
    expect(screen.getByRole('heading', { level: 2, name: '1Geneva, a working day' })).toBeVisible();
    expect(screen.getByText('2 hubs · 2 stations · 20 docks · 12 bikes')).toBeVisible();
    expect(screen.getByText('The centre of Geneva, 1 km around Cornavin')).toBeVisible();
    expect(await screen.findByText('≈ CHF 3.30')).toBeVisible();
    expect(screen.getByTestId('play-problem')).toHaveTextContent(
      'At CHF 2 for everyone, 18 of 100 travellers take a bike with public transport, 35 drive. The operator makes CHF 1,850 over the day. At the end of 08:00, 2 of 2 stations are empty or full.',
    );
    expect(
      screen.getByRole('img', {
        name: 'Of 100 travellers: 18 bike with public transport, 47 public transport alone, 35 car',
      }),
    ).toBeVisible();
    expect(
      screen.getByText('Stations empty or full at the end of 08:00, the busiest hour (on the map)'),
    ).toBeVisible();
    const map = screen.getByTestId('play-map');
    expect(map).toHaveAttribute('data-empty-stations', 's-1');
    expect(map).toHaveAttribute('data-full-stations', 's-2');
    expect(maps.maps.at(-1)?.options.interactive).toBe(false);
  });

  it('answers the worked example once the slider moves, and shows the take-away', async () => {
    window.location.hash = '#/play/1';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(1) } });
    render(wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1, name: 'Step 1 · The city today' });

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: "Try one traveller's trip ↓" }));
    const slider = screen.getByRole('slider', { name: 'Bike price, CHF' });
    expect(slider).toHaveAttribute('max', '4');
    expect(slider).toHaveValue('2');
    expect(screen.queryByTestId('play-reckoning')).toBeNull();
    expect(screen.getByText('Not scored, not kept on your ticket.')).toBeVisible();

    fireEvent.change(slider, { target: { value: '3' } });

    expect(screen.getByTestId('play-reckoning')).toHaveTextContent(
      "The model reckons this traveller takes tram + bike up to a bike price of CHF 1.25; above it, the tram alone costs them less, minutes counted. At today's CHF 2 they take the tram.",
    );
    expect(
      screen.getByText(/tram \+ bike saves 11 minutes against the tram alone\./),
    ).toBeVisible();
    expect(screen.getByText('model: CHF 1.25')).toBeVisible();
    expect(
      screen.getByText(
        'Each trip has a tipping price: above it, its traveller prefers the tram or the car. At a flat CHF 2, every trip pays the same.',
      ),
    ).toBeVisible();
  });

  it('skips to the decisions: step 2 is reached and opened', async () => {
    window.location.hash = '#/play/1';
    const { wrap, store } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(1) } });
    render(wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1, name: 'Step 1 · The city today' });

    await userEvent.setup().click(screen.getByRole('link', { name: 'Skip to your decisions →' }));

    expect(window.location.hash).toBe('#/play/2');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ furthest: 2 });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your decisions, as the operator' }),
    ).toBeVisible();
  });
});

const empty = (furthest: number) => ({
  decisions: {},
  predictions: {},
  pick0800: null,
  furthest,
});

describe('S-4 Your decisions', () => {
  it('greys D1 at a floor of CHF 1.00 and starts the day once D3 and P-1 are given', async () => {
    window.location.hash = '#/play/2';
    const { wrap, store } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: empty(2) } });
    render(wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1, name: 'Your decisions, as the operator' });
    const user = userEvent.setup();

    const plan = screen.getByTestId('play-plan');
    expect(
      within(plan)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['D2—', 'D1—', 'D3—']);
    const start = screen.getByRole('button', { name: 'Start the day →' });
    expect(start).toBeDisabled();
    expect(screen.getByTestId('play-start-reason')).toHaveTextContent(
      'Answer D1–D3 and the prediction first',
    );

    await user.click(
      within(screen.getByTestId('decision-d1')).getByRole('radio', { name: /CHF 8/ }),
    );
    await user.click(
      within(screen.getByTestId('decision-d2')).getByRole('radio', { name: /CHF 1\.00/ }),
    );

    const d1 = screen.getByTestId('decision-d1');
    expect(d1).toHaveAttribute('data-greyed', 'true');
    expect(
      within(d1).getByText(
        'With a lowest price of CHF 1.00 no ride is sold under its cost, so this question does not change your day.',
      ),
    ).toBeVisible();
    for (const radio of within(d1).getAllByRole('radio')) {
      expect(radio).toBeDisabled();
      expect(radio).not.toBeChecked();
    }
    expect(within(plan).getAllByRole('listitem')[1]).toHaveTextContent('D1no effect');
    expect(screen.getByTestId('ticket')).toHaveTextContent('D2 CHF 1.00D1 no effectD3 —P-1 —');

    await user.click(within(screen.getByTestId('decision-d3')).getByRole('radio', { name: /Yes/ }));
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByTestId('play-p1'), { target: { value: '25' } });
    expect(screen.getByTestId('play-p1-answer')).toHaveTextContent(
      "Your answer: 25 of 100 (more than today's 18)",
    );
    expect(start).toBeEnabled();
    expect(screen.getByText(/^The operator does not set each price\./)).toBeVisible();

    await user.click(start);

    expect(window.location.hash).toBe('#/play/3');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toEqual({
      decisions: { d1: '8', d2: '1', d3: 'yes' },
      predictions: { p1: 25 },
      pick0800: null,
      furthest: 3,
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'The day' })).toBeVisible();
    expect(screen.getByTestId('ticket')).toHaveTextContent(
      'Your ticket:D2 CHF 1.00D1 no effectD3 YesP-1 25 (today: 18)Pick at 08:00 —P-2 —',
    );
  });

  it('keeps Start the day disabled with its sentence when no cell stores the decisions', async () => {
    window.location.hash = '#/play/2';
    const { wrap } = setUp({
      progress: {
        [SAMPLE_BUNDLE_ID]: { ...empty(2), decisions: { d1: '8', d2: '0p5', d3: 'no' } },
      },
    });
    render(wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1, name: 'Your decisions, as the operator' });

    expect(screen.getByRole('button', { name: 'Start the day →' })).toBeDisabled();
    expect(screen.getByTestId('play-start-reason')).toHaveTextContent(
      'No stored result for these decisions.',
    );
  });
});

function DayProbe({ name }: { name: `day-${string}.json` }) {
  const state = usePlayFile(name);
  const { fileFailures, progress } = usePlay();
  return (
    <p>
      {state.kind} · {fileFailures.join(',')} · {progress.furthest}
    </p>
  );
}

describe('usePlayFile', () => {
  it('reads a day file of the bundle', async () => {
    const { wrap, source } = setUp();
    render(wrap(<PlayProvider>{<DayProbe name="day-d1-0_d3-no.json" />}</PlayProvider>));

    expect(await screen.findByText('ready · · 0')).toBeInTheDocument();
    expect(source.calls).toContain('day-d1-0_d3-no.json');
  });

  it('reports a day file that fails to the shell, and leaves the progress unchanged', async () => {
    const source = fakePlayBundleSource();
    source.fail('day-d1-8_d3-yes.json');
    const stored = progressAt(3);
    const { wrap, store } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: stored } }, source);
    render(wrap(<PlayProvider>{<DayProbe name="day-d1-8_d3-yes.json" />}</PlayProvider>));

    expect(await screen.findByText('failed · day-d1-8_d3-yes.json · 3')).toBeInTheDocument();
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toBe(stored);
  });

  it('is loading while the core is not loaded', () => {
    const source = fakePlayBundleSource();
    source.fail('index.json');
    const { wrap } = setUp({}, source);
    render(wrap(<PlayProvider>{<DayProbe name="day-d1-0_d3-no.json" />}</PlayProvider>));

    expect(screen.getByText('loading · · 0')).toBeInTheDocument();
  });
});

const ready = (furthest: number) => ({
  decisions: { d1: '8', d2: '0p5', d3: 'yes' },
  predictions: { p1: 25 },
  pick0800: null,
  furthest,
});

describe('S-5 The day', () => {
  it('shows "What you will see" and Start before the start, with the drawer closed', async () => {
    window.location.hash = '#/play/3';
    const { wrap, source } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: ready(3) } });
    render(wrap(<PlayShell />));

    expect(await screen.findByRole('heading', { level: 1, name: 'The day' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'What you will see' })).toBeVisible();
    expect(
      screen.getByText(
        'The day stops at 07:00 (a quiet hour), 08:00 (one traveller) and 08:00 (the evening).',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '▶ Start the day' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Charts through the day' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByTestId('play-day-map')).toHaveAttribute('data-step', '');
    expect(screen.getByTestId('play-day-map')).toHaveAttribute('data-view', 'yours');
    // Before the start the gauges show the seeded stock of city.json.
    expect(screen.getByTestId('play-station-s-1')).toHaveAttribute('data-bikes', '8');
    expect(source.calls).not.toContain('day-d1-8_d3-yes.json');
  });

  it('loads the day files on Start, and the counters show the first step', async () => {
    window.location.hash = '#/play/3';
    const { wrap, source } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: ready(3) } });
    render(wrap(<PlayShell />));
    await userEvent.setup().click(await screen.findByRole('button', { name: '▶ Start the day' }));

    expect(await screen.findByTestId('play-counter-ptBike')).toHaveTextContent('25');
    expect(source.calls).toContain('day-d1-8_d3-yes.json');
    // The flat day of the cell is `flat`: the core's day-flat.json, not loaded again.
    expect(source.calls.filter((file) => file === 'day-flat.json')).toHaveLength(1);
    expect(screen.getByTestId('play-counter-ptBike-flat')).toHaveTextContent('18');
    expect(screen.getByTestId('play-counter-car')).toHaveTextContent('30');
    expect(screen.getByTestId('play-counter-till')).toHaveTextContent('CHF 500');
    expect(screen.getByTestId('play-counter-till-flat')).toHaveTextContent('CHF 600');
    expect(screen.getByTestId('play-now')).toHaveTextContent('This step · 06:00–07:00');
    expect(screen.getByTestId('play-day-map')).toHaveAttribute('data-step', '0600');
    expect(screen.getByTestId('play-station-s-1')).toHaveAttribute('data-bikes', '6');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'What you will see' })).toBeNull();
  });

  it('opens the ticket strip from one button, and keeps it last in its wrapper', async () => {
    window.location.hash = '#/play/3';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: ready(3) } });
    render(wrap(<PlayShell />));
    const button = await screen.findByRole('button', { name: 'Your ticket ▾' });
    const ticket = screen.getByTestId('ticket');

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(ticket).not.toBeVisible();
    expect(ticket.parentElement?.lastElementChild).toBe(ticket);
    await userEvent.setup().click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(ticket).toBeVisible();
    expect(ticket).toHaveTextContent('D2 CHF 0.50D1 CHF 8D3 YesP-1 25 (today: 18)');
  });

  it('opens and closes the charts drawer', async () => {
    window.location.hash = '#/play/3';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: ready(3) } });
    render(wrap(<PlayShell />));
    const drawer = await screen.findByRole('button', { name: 'Charts through the day' });

    const user = userEvent.setup();
    const chart = screen.getByRole('img', {
      hidden: true,
      name: 'Stations empty or full at the end of each step',
    });
    expect(chart).not.toBeVisible();

    await user.click(drawer);
    expect(drawer).toHaveAttribute('aria-expanded', 'true');
    expect(chart).toBeVisible();
    await user.click(drawer);
    expect(drawer).toHaveAttribute('aria-expanded', 'false');
    expect(chart).not.toBeVisible();
  });

  it('states that no stored result holds decisions without a cell, and offers no Start', async () => {
    window.location.hash = '#/play/3';
    const { wrap } = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progressAt(3) } });
    render(wrap(<PlayShell />));

    expect(await screen.findByText('No stored result for these decisions.')).toBeVisible();
    expect(screen.queryByRole('button', { name: '▶ Start the day' })).toBeNull();
  });

  describe('stops and the end of the day (p3-4)', () => {
    // Under reduced motion the day moves only by the keys below: one step per → (3 s per step
    // in real time is never reached by a test).
    beforeEach(() => {
      stubs.restore();
      stubs = installBrowserStubs(true);
    });

    const right = () => {
      act(() => {
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
      });
    };

    async function startPaused() {
      window.location.hash = '#/play/3';
      const set = setUp({ progress: { [SAMPLE_BUNDLE_ID]: ready(3) } });
      render(set.wrap(<PlayShell />));
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: '▶ Start the day' }));
      await user.click(await screen.findByRole('button', { name: 'Pause' }));
      return { ...set, user };
    }

    it('opens a stop from the clock beside a frozen map, and Continue resumes', async () => {
      const { user } = await startPaused();
      right();

      const stop = await screen.findByTestId('play-stop');
      expect(stop).toHaveAttribute('data-kind', 'quiet');
      expect(within(stop).getByText('07:00 · Stop: a quiet hour')).toBeVisible();
      expect(within(stop).getByRole('heading', { name: '07:00, a quiet hour' })).toHaveFocus();
      expect(
        within(stop).getByText('Demand 110 % of the usual, against 140 % at 08:00.'),
      ).toBeVisible();
      // No pick yet: the price clause goes, the {k} sentence stays.
      expect(within(stop).getByText(/^At 08:00 3 stations ran short\.$/)).toBeVisible();
      expect(screen.getByTestId('play-day-map')).toHaveAttribute('data-stop', 'quiet');
      expect(screen.getByTestId('play-line-H1-H2')).toHaveAttribute('data-highlight', 'true');
      expect(screen.queryByTestId('play-counter-ptBike')).toBeNull();
      expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
      expect(screen.getAllByTestId('play-stop-mark')[0]).toHaveAttribute('data-done', 'true');
      // Keys are inert while the stop is open.
      right();
      expect(screen.getByTestId('play-clock')).toHaveTextContent('07:00');

      await user.click(within(stop).getByRole('button', { name: 'Continue the day ▶' }));
      expect(screen.queryByTestId('play-stop')).toBeNull();
      expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
      expect(screen.getByTestId('play-day-map')).toHaveAttribute('data-stop', '');
    });

    it('takes a trip from the menu: pick0800 is kept, the consequence and R-1 show, the ticket says it', async () => {
      const { user, store } = await startPaused();
      right();
      await user.click(await screen.findByRole('button', { name: 'Continue the day ▶' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      right();

      const stop = await screen.findByTestId('play-stop');
      expect(stop).toHaveAttribute('data-kind', 'traveller');
      expect(within(stop).getByText('08:00 · Stop: one traveller')).toBeVisible();
      const options = within(stop).getAllByTestId('play-menu-option');
      expect(options.map((item) => item.getAttribute('data-trip-key'))).toEqual([
        'BICYCLE:H1>stop|TRAM:stop>H2',
        'TRAM:H1>stop|BICYCLE:stop>H2',
      ]);
      expect(options[0]).toHaveTextContent('Bike → Tram');
      expect(options[0]).toHaveTextContent('CHF 1.20');
      expect(options[0]).toHaveTextContent('flat: CHF 2 · −CHF 0.80, less');
      expect(options[0]).toHaveTextContent('Up to CHF 1.25 this trip still beats the tram.');
      const take = within(stop).getByRole('button', { name: 'Take this trip' });
      expect(take).toHaveAttribute('aria-disabled', 'true');
      expect(within(stop).getByText('Pick a trip first')).toBeVisible();
      expect(within(stop).queryByRole('button', { name: 'Continue the day ▶' })).toBeNull();

      const second = options[1];
      if (second === undefined) throw new Error('the menu has one trip');
      await user.click(second);
      expect(second).toHaveAttribute('aria-checked', 'true');
      await user.click(take);

      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({
        pick0800: 'TRAM:H1>stop|BICYCLE:stop>H2',
      });
      expect(within(stop).getByTestId('play-consequence')).toHaveTextContent(
        'You pay CHF 2.60 in all (bike CHF 0.60 + ticket CHF 2.00; −CHF 1.40, less, against the flat price) and take 19 min. Public transport alone: CHF 2.00, 26 min. The car: CHF 3.30, 24 min.',
      );
      expect(
        within(stop).getByText(
          'Your one trip is not in the simulation; the 440 simulated travellers of this pair are.',
        ),
      ).toBeVisible();
      expect(within(stop).getByTestId('play-r1')).toHaveTextContent(
        'This trip saves its traveller 7 minutes against the tram; the model reckons it worth up to CHF 0.65 on the bike, and priced it at CHF 0.60.',
      );
      expect(within(stop).getByTestId('play-r1')).toHaveTextContent(
        // Second pass (review finding G3): the range is one sentence; "each follows what its
        // trip saves" is a second one, said here because this fixture's prices rise with the
        // trips' tipping prices.
        'At this hour the bike prices offered run from CHF 0.60 to CHF 1.20. Each follows what its trip saves, not how busy the hour is.',
      );
      expect(
        within(stop).getByText("The model prices each step's trips; it does not move departures."),
      ).toBeVisible();
      expect(screen.getByTestId('play-picked-trip')).toBeInTheDocument();
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'Pick at 08:00 Tram → Bike · CHF 0.60, in all CHF 2.60 (flat: CHF 4.00)',
      );

      // The evening stop sits at the same step: it opens once the traveller stop is closed.
      await user.click(within(stop).getByRole('button', { name: 'Continue the day ▶' }));
      const evening = await screen.findByTestId('play-stop');
      expect(evening).toHaveAttribute('data-kind', 'evening');
      expect(within(evening).getByTestId('play-r4')).toHaveTextContent(
        'By 08:00 the stations hold what the day left: 4 started this step short of bikes (6 on the flat day). Rides that took a bike to an emptier station earned the reward all day.',
      );
      // Second pass (fix list item 15, plurals): one station is "The station is", not "The 1
      // stations are".
      expect(within(evening).getByText('The station is ringed on the map.')).toBeVisible();
      expect(screen.getByTestId('play-station-s-1')).toHaveAttribute('data-ringed', 'true');
      expect(screen.getByTestId('play-station-s-2')).toHaveAttribute('data-ringed', 'false');
    });

    it('ends the day in sentences: riders, the till, the stations, P-1 and the take-away', async () => {
      const { user } = await startPaused();
      right();
      await user.click(await screen.findByRole('button', { name: 'Continue the day ▶' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      right();
      const [first] = await screen.findAllByTestId('play-menu-option');
      if (first === undefined) throw new Error('the menu is empty');
      await user.click(first);
      await user.click(screen.getByRole('button', { name: 'Take this trip' }));
      await user.click(screen.getByRole('button', { name: 'Continue the day ▶' }));
      await user.click(await screen.findByRole('button', { name: 'Continue the day ▶' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      right();

      const end = await screen.findByTestId('play-end-of-day');
      expect(end).toHaveTextContent('09:00 · End of the day');
      expect(end).toHaveTextContent(
        'Of 100 travellers today, 25 rode a bike with public transport (18 at CHF 2). In travellers: 55 of 200, against 38 at CHF 2. Of the 17 new riders, 10 left a car and 7 left public transport alone. The operator made CHF 980 (CHF 1,300 at CHF 2). Stations empty or full stayed between 0 and 0 all day (0 to 2 at CHF 2).',
      );
      expect(screen.getByTestId('play-counter-till')).toHaveTextContent('CHF 980');
      // Fix list item 3: the answer is compared with the result (it said "Close to what the
      // simulation gives." for any answer no further from the day than from the flat day).
      expect(within(end).getByTestId('play-p1-answer')).toHaveTextContent(
        'You said 25. Over the day the simulation gives 25 with your decisions and 18 at the flat price. Your answer is the same as the result.',
      );
      expect(end).toHaveTextContent(
        'Priced trip by trip, more travellers take bike + public transport than at a flat CHF 2.',
      );
      // Fix list item 4: the take-away names the till beside the riders.
      const take = within(end).getByTestId('play-take-s5');
      expect(take).toHaveAttribute('data-riders', 'more');
      expect(take).toHaveTextContent("The operator's till ends lower: CHF 980 against CHF 1,300.");
      expect(within(end).getByRole('link', { name: 'Compare →' })).toHaveAttribute(
        'href',
        '#/play/4',
      );
      expect(screen.queryByTestId('play-now')).toBeNull();
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'P-1 25 (today: 18) · simulation 25; flat 18',
      );
    });
  });
});

describe('S-6 Compare by one lever', () => {
  // The fake board with one more cell, so that D1's other option has a stored day.
  const compareManifest = {
    ...sampleManifest,
    board: {
      ...sampleManifest.board,
      cells: [
        ...sampleManifest.board.cells,
        { dayId: 'd1-0_d3-no', options: { d1: '0', d2: '0p5', d3: 'yes' } },
      ],
    },
  };
  const compareSource = (index?: Parameters<typeof fakePlayBundleSource>[0]) =>
    fakePlayBundleSource(index, { manifest: compareManifest });
  const at4 = (predictions: Record<string, number | string> = { p1: 25 }) => ({
    ...ready(4),
    predictions,
  });

  async function openS6(progress: Record<string, unknown>, source = compareSource()) {
    window.location.hash = '#/play/4';
    const set = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progress } }, source);
    render(set.wrap(<PlayShell />));
    await screen.findByRole('heading', {
      level: 1,
      name: 'Compare: your day against the other choices',
    });
    return { ...set, user: userEvent.setup() };
  }

  it('asks P-2 first, then shows its answer line and Compare by, and keeps p2', async () => {
    const { user, store } = await openS6(at4());

    expect(
      screen.getByRole('heading', {
        name: 'Which of your decisions moved the number of riders most?',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Each hour is priced on its own; the stations start each hour as the last one left them (demonstrator's simulation).",
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('play-compare-by')).toBeNull();
    expect(screen.queryByTestId('play-p2-answer')).toBeNull();
    const see = screen.getByRole('button', { name: 'See what the simulation gives' });
    expect(see).toHaveAttribute('aria-disabled', 'true');
    await user.click(see);
    expect(screen.queryByTestId('play-p2-answer')).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Lowest price' }));
    expect(see).toHaveAttribute('aria-disabled', 'false');
    await user.click(see);

    // D1's rows: yours (CHF 8) 25 of 100, CHF 0 21 of 100; D2's and D3's have one stored row.
    const answer = await screen.findByTestId('play-p2-answer');
    expect(answer).toHaveTextContent(
      'You said the lowest price. In Play today, the worth of a rider moved riders most: from 21 to 25 of 100.',
    );
    expect(answer).toHaveTextContent("Play's own result, not in the report");
    expect(answer).toHaveTextContent('The simulation gives something else.');
    expect(screen.getByTestId('play-p2-spread')).toHaveTextContent(
      'How far each decision moved riders, of 100, the others held: Worth of a rider 21–25.',
    );
    expect(screen.getByTestId('play-compare-by')).toBeVisible();
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ predictions: { p2: 'd2' } });
    expect(screen.getByText('Here, the worth of a rider moved riders most.')).toBeVisible();
  });

  it('draws the rows of the lever chosen, the others held, a missing day as the gap', async () => {
    const { user } = await openS6(at4({ p1: 25, p2: 'd1' }));

    const [who] = screen.getAllByTestId('play-chart');
    if (who === undefined) throw new Error('no chart');
    expect(screen.getAllByTestId('play-chart').map((chart) => chart.dataset.chart)).toEqual([
      'who',
      'price',
      'earn',
      'stations',
    ]);
    const rows = () =>
      within(who)
        .getAllByTestId('play-compare-row')
        .map((row) => [row.dataset.row, row.dataset.day, row.dataset.me]);
    expect(rows()).toEqual([
      ['flat', 'flat', 'false'],
      ['yours', 'd1-8_d3-yes', 'true'],
      ['0', 'd1-0_d3-no', 'false'],
    ]);
    expect(screen.getByTestId('play-held')).toHaveTextContent(
      'Other decisions held at yours: lowest price: CHF 0.50 · reward for bikes brought back: Yes. The rows differ by the worth of a rider only.',
    );
    expect(within(who).getByTestId('play-chart-answer')).toHaveTextContent(
      'Your day: 25 of 100 on bike + public transport; CHF 0: 21 of 100 on bike + public transport. Today: 18.',
    );
    expect(screen.getByTestId('play-r2')).toHaveTextContent(
      'At CHF 0 the model sells no ride under its cost; above it, it sells some at a loss to win the trip.',
    );

    await user.click(
      within(screen.getByTestId('play-compare-by')).getByRole('radio', { name: 'Lowest price' }),
    );
    const [d2] = screen.getAllByTestId('play-chart');
    if (d2 === undefined) throw new Error('no chart');
    expect(
      within(d2)
        .getAllByTestId('play-compare-row')
        .map((row) => [row.dataset.row, row.dataset.day]),
    ).toEqual([
      ['flat', 'flat'],
      ['yours', 'd1-8_d3-yes'],
      ['1', ''],
    ]);
    expect(within(d2).getAllByText('No stored result for this day.').length).toBeGreaterThan(0);
    expect(screen.getByTestId('play-r2')).toHaveTextContent(
      'In the research, the most profit came at a lowest price under the cost of a ride.',
    );
    expect(screen.getByTestId('play-r2')).toHaveTextContent(
      'Here the most profit came at CHF 0.50.',
    );
  });

  it("states the stations' highest step per row on one scale, never summed", async () => {
    await openS6(at4({ p1: 25, p2: 'd1' }));
    const stations = screen
      .getAllByTestId('play-chart')
      .find((chart) => chart.dataset.chart === 'stations');
    if (stations === undefined) throw new Error('no stations chart');

    const series = within(stations).getAllByTestId('play-station-series');
    // flat: 0+0, a gap, 1+1; d1-0_d3-no: 1+0, 1+1, 2+1.
    expect(series.map((path) => path.dataset.values)).toEqual(['0,,2', '0,0,0', '1,2,3']);
    expect(new Set(series.map((path) => path.dataset.top))).toEqual(new Set(['3']));
    expect(
      within(stations)
        .getAllByTestId('play-station-most')
        .map((item) => item.textContent),
    ).toEqual(['most: 2 at 08:00', 'most: 0 at 06:00', 'most: 3 at 08:00']);
  });

  it('shows the city card against the reference day, and Go deeper with a dot per day', async () => {
    const { user } = await openS6(at4({ p1: 25, p2: 'd1' }));

    const [card, ...others] = screen.getAllByTestId('play-city-card');
    expect(others).toHaveLength(0);
    expect(card).toHaveAttribute('data-day', 'city-parking-5');
    expect(card).toHaveTextContent('Raise car parking to CHF 5');
    expect(card).toHaveTextContent("Shown on the model's default setting, not on yours.");
    if (card === undefined) throw new Error('no card');
    const open = within(card).getByRole('button', { name: 'Open its charts →' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    expect(within(card).getByRole('button', { name: 'Close its charts' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const charts = screen.getByTestId('play-city-charts');
    expect(
      within(within(charts).getAllByTestId('play-chart')[0] ?? charts)
        .getAllByTestId('play-compare-row')
        .map((row) => [row.dataset.row, row.dataset.day]),
    ).toEqual([
      ['reference', 'd1-8_d3-yes'],
      ['city', 'city-parking-5'],
    ]);
    expect(screen.getByTestId('play-city-answer')).toHaveTextContent(
      'Raise car parking to CHF 5: 29 of 100 on bike + public transport, against 25 on the reference setting.',
    );

    const deeper = screen.getByTestId('play-deeper');
    expect(deeper).not.toHaveAttribute('open');
    expect(
      within(deeper)
        .getAllByTestId('play-deeper-dot')
        .map((dot) => dot.dataset.day),
    ).toEqual(['flat', 'd1-8_d3-yes', 'd1-0_d3-no']);
    expect(screen.getByTestId('play-deeper-answer')).toHaveTextContent(
      'No day has both the most riders and the most profit: Your day has the most riders (25 of 100), Today, flat CHF 2 the most profit (CHF 1,850).',
    );
    const table = screen.getByTestId('play-deeper-table');
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.dataset.kind),
    ).toEqual(['flat', 'yours', 'option', 'reference', 'city']);
  });

  it('shows the integrated-ticket card only when the index pairs a scenario-2 bundle with this one', async () => {
    const entry = {
      id: SAMPLE_BUNDLE_ID,
      data: 'sample' as const,
      exportedAt: '2026-12-28T05:21:56Z',
    };
    // Second pass: the card is offered once the scenario-2 bundle has loaded, so the source
    // serves it, with the integrated fare without which the loader refuses it.
    await openS6(
      at4({ p1: 25, p2: 'd1' }),
      fakePlayBundleSource(
        {
          bundles: [
            { ...entry, scenario: 1, pairsWith: 'scenario-2' },
            { ...entry, id: 'scenario-2', scenario: 2, pairsWith: SAMPLE_BUNDLE_ID },
          ],
          defaultId: SAMPLE_BUNDLE_ID,
        },
        {
          manifest: compareManifest,
          others: {
            'scenario-2': {
              ...compareManifest,
              bundleId: 'scenario-2',
              cityFigures: {
                ...compareManifest.cityFigures,
                ptFareIntermodal: { value: 1.5, producer: 'lab_input', rule: null },
              },
            },
          },
        },
      ),
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('play-city-card')).toHaveLength(2);
    });
    const cards = screen.getAllByTestId('play-city-card');
    expect(cards).toHaveLength(2);
    expect(cards[1]).toHaveTextContent('An integrated ticket');
    expect(cards[1]).not.toHaveTextContent('Coming when its results exist.');
  });

  describe('the scenario switch (p5-2)', () => {
    const PARTNER = 'sample-test-scenario-2';
    const paired: PlayIndex = {
      bundles: [
        {
          id: SAMPLE_BUNDLE_ID,
          data: 'sample',
          exportedAt: '2026-12-28T05:21:56Z',
          scenario: 1,
          pairsWith: PARTNER,
          boardHash: SAMPLE_BOARD_HASH,
        },
        {
          id: PARTNER,
          data: 'sample',
          exportedAt: '2026-12-28T05:21:56Z',
          scenario: 2,
          pairsWith: SAMPLE_BUNDLE_ID,
          boardHash: SAMPLE_BOARD_HASH,
        },
      ],
      defaultId: SAMPLE_BUNDLE_ID,
    };
    // The partner is a scenario-2 bundle: it carries its integrated fare, without which the
    // loader refuses it (p5 retrospective B6; these cases built it without one).
    const pairedSource = (partner: PlayManifestRecord) =>
      fakePlayBundleSource(paired, {
        manifest: compareManifest,
        others: {
          [PARTNER]: {
            ...partner,
            cityFigures: {
              ...partner.cityFigures,
              ptFareIntermodal: { value: 1.5, producer: 'lab_input', rule: null },
            },
          },
        },
      });

    it("copies the progress into the partner's key and shows the compare from the partner", async () => {
      const progress = at4({ p1: 25, p2: 'd1' });
      const { user, store } = await openS6(
        progress,
        pairedSource({ ...compareManifest, bundleId: PARTNER }),
      );

      const group = await screen.findByRole('radiogroup', { name: 'Scenario' });
      const working = within(group).getByRole('radio', { name: 'A working day' });
      const integrated = within(group).getByRole('radio', { name: 'An integrated ticket' });
      expect(working).toBeChecked();
      expect(screen.getByTestId('play-scenario-switch')).toHaveAttribute(
        'data-bundle',
        SAMPLE_BUNDLE_ID,
      );
      await user.click(integrated);

      await waitFor(() => {
        expect(screen.getByTestId('play-scenario-switch')).toHaveAttribute('data-bundle', PARTNER);
      });
      expect(store.progress.get(PARTNER)).toEqual({ ...progress, furthest: 4 });
      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toEqual(progress);
      expect(screen.getByRole('radio', { name: 'An integrated ticket' })).toBeChecked();
      expect(window.location.hash).toBe('#/play/4');
      expect(
        screen.getByRole('heading', {
          level: 1,
          name: 'Compare: your day against the other choices',
        }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('play-p2-answer')).toBeInTheDocument();
      // On the scenario-2 bundle the integrated card is not offered: it is the bundle on screen.
      expect(screen.getAllByTestId('play-city-card').map((card) => card.dataset.day)).not.toContain(
        '',
      );

      // And back: the sample is on screen again, its decisions in place.
      await user.click(screen.getByRole('radio', { name: 'A working day' }));
      await waitFor(() => {
        expect(screen.getByTestId('play-scenario-switch')).toHaveAttribute(
          'data-bundle',
          SAMPLE_BUNDLE_ID,
        );
      });
      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toEqual({ ...progress, furthest: 4 });
    });

    it("is absent when the partner's board has no cell for the visitor's decisions", async () => {
      const { source } = await openS6(
        at4({ p1: 25, p2: 'd1' }),
        pairedSource({
          ...compareManifest,
          bundleId: PARTNER,
          board: { ...compareManifest.board, cells: [] },
        }),
      );

      // The partner's core is read (to know its board), and the switch is still not offered.
      await waitFor(() => {
        expect(source.calls.filter((file) => file === 'manifest.json')).toHaveLength(2);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.queryByTestId('play-scenario-switch')).toBeNull();
      expect(screen.queryByRole('radiogroup', { name: 'Scenario' })).toBeNull();
    });

    it('is absent on the committed index, with no partner', async () => {
      const { source } = await openS6(at4({ p1: 25, p2: 'd1' }));

      expect(source.calls.filter((file) => file === 'manifest.json')).toHaveLength(1);
      expect(screen.queryByTestId('play-scenario-switch')).toBeNull();
    });

    it('plays again with an integrated ticket from S-7: the partner starts empty, the sample is kept', async () => {
      window.location.hash = '#/play/5';
      const progress = { ...ready(5), predictions: { p1: 25, p2: 'd1', p3: 'some' } };
      const set = setUp(
        {
          progress: {
            [SAMPLE_BUNDLE_ID]: progress,
            [PARTNER]: { ...ready(2), predictions: { p1: 30 } },
          },
        },
        pairedSource({ ...compareManifest, bundleId: PARTNER }),
      );
      render(set.wrap(<PlayShell />));
      await screen.findByRole('heading', { level: 1, name: 'What it means' });
      const user = userEvent.setup();

      const button = within(await screen.findByTestId('play-debrief-integrated')).getByRole(
        'button',
        { name: 'Play again with an integrated ticket' },
      );
      expect(button).not.toHaveAttribute('aria-disabled');
      expect(screen.getByTestId('play-debrief-integrated')).not.toHaveTextContent(
        'Coming when its results exist.',
      );
      await user.click(button);

      await waitFor(() => {
        expect(window.location.hash).toBe('#/play');
      });
      expect(set.store.progress.has(PARTNER)).toBe(false);
      expect(set.store.progress.get(SAMPLE_BUNDLE_ID)).toEqual(progress);
      await user.click(await screen.findByRole('link', { name: 'Start' }));
      expect(set.store.progress.get(PARTNER)).toMatchObject({ furthest: 1, decisions: {} });
    });
  });

  it("names P-2 on the ticket with Play's answer, and Next reaches step 5", async () => {
    const { user, store } = await openS6(at4({ p1: 25 }));
    const next = screen.getByRole('button', { name: 'Next: what it means →' });
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Answer first')).toBeVisible();
    await user.click(next);
    expect(window.location.hash).toBe('#/play/4');
    expect(screen.getByTestId('ticket')).toHaveTextContent('P-2 —');

    await user.click(screen.getByRole('radio', { name: 'Worth of a rider' }));
    await user.click(screen.getByRole('button', { name: 'See what the simulation gives' }));
    expect(screen.getByTestId('ticket')).toHaveTextContent(
      'P-2 Worth of a rider · Play: Worth of a rider',
    );
    await user.click(screen.getByRole('button', { name: 'Next: what it means →' }));

    await screen.findByRole('heading', { level: 1, name: 'What it means' });
    expect(window.location.hash).toBe('#/play/5');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ furthest: 5 });
  });

  it('opens the map on your day at its highest step, and another row loads its day file', async () => {
    const { user, source } = await openS6(at4({ p1: 25, p2: 'd1' }));
    const map = screen.getByTestId('play-map');

    expect(map).toHaveAttribute('data-row', 'yours');
    await waitFor(() => {
      expect(source.calls).toContain('day-d1-8_d3-yes.json');
    });
    const rows = within(screen.getByTestId('play-map-rows'));
    await user.click(rows.getByRole('radio', { name: 'CHF 0' }));
    expect(map).toHaveAttribute('data-row', '0');
    expect(map).toHaveAttribute('data-time', '0800');
    await waitFor(() => {
      expect(source.calls).toContain('day-d1-0_d3-no.json');
    });
    await user.click(rows.getByRole('radio', { name: 'Today, flat CHF 2' }));
    expect(map).toHaveAttribute('data-row', 'flat');
    // The flat day is the core's day-flat.json: at 08:00 s-1 holds 0 bikes.
    expect(map).toHaveAttribute('data-empty-stations', 's-1');
    await user.selectOptions(
      within(map).getByRole('combobox', { name: 'Time on the map' }),
      '0600',
    );
    expect(map).toHaveAttribute('data-time', '0600');
    expect(source.calls).not.toContain('who-pays.json');
  });

  it('returns the map to your day at its highest step when the lever changes', async () => {
    const { user } = await openS6(at4({ p1: 25, p2: 'd1' }));
    const map = screen.getByTestId('play-map');
    const rows = within(screen.getByTestId('play-map-rows'));
    await user.click(rows.getByRole('radio', { name: 'Today, flat CHF 2' }));
    await user.selectOptions(
      within(map).getByRole('combobox', { name: 'Time on the map' }),
      '0700',
    );
    expect(map).toHaveAttribute('data-row', 'flat');

    await user.click(
      within(screen.getByTestId('play-compare-by')).getByRole('radio', { name: 'Lowest price' }),
    );

    expect(map).toHaveAttribute('data-row', 'yours');
    expect(map).toHaveAttribute('data-time', '0600');
  });

  it('asks for the decisions first when the board is not answered', async () => {
    await openS6({ decisions: {}, predictions: {}, pick0800: null, furthest: 4 });

    expect(screen.getByTestId('play-compare-guard')).toHaveTextContent(
      'Take your decisions and your prediction first',
    );
    expect(screen.getByRole('link', { name: 'Your decisions →' })).toHaveAttribute(
      'href',
      '#/play/2',
    );
    expect(screen.queryByTestId('play-p2')).toBeNull();
    expect(screen.getByTestId('ticket')).toBeInTheDocument();
  });
});

describe('S-7 What it means', () => {
  const at5 = (predictions: Record<string, number | string> = { p1: 25, p2: 'd1' }) => ({
    ...ready(5),
    predictions,
  });

  async function openS7(progress: Record<string, unknown>, source = fakePlayBundleSource()) {
    window.location.hash = '#/play/5';
    const set = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progress } }, source);
    render(set.wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1, name: 'What it means' });
    return { ...set, user: userEvent.setup() };
  }

  it('asks P-3 first, then shows who pays per place and the debrief, and keeps p3', async () => {
    const { user, store } = await openS7(at5());

    expect(
      await screen.findByRole('heading', {
        // Second pass: the day runs to the end of its last step (three hourly steps from 06:00).
        name: 'Over the day, 06:00–09:00, under your decisions, who pays more for the bike than at the flat CHF 2?',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'After your answer: who pays more, who pays less; what the research found; real cities; limits; your ticket.',
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('play-who-pays')).toBeNull();
    expect(screen.queryByTestId('play-research')).toBeNull();
    const see = screen.getByRole('button', { name: 'See what the simulation gives' });
    expect(see).toHaveAttribute('aria-disabled', 'true');
    await user.click(see);
    expect(screen.queryByTestId('play-who-pays')).toBeNull();

    await user.click(
      screen.getByRole('radio', { name: 'Travellers from some places pay more, from others less' }),
    );
    await user.click(see);

    const who = await screen.findByTestId('play-who-pays');
    // The visitor's day d1-8_d3-yes: Cornavin 30 more, 20 less; Plainpalais 0 more, 40 less.
    expect(who).toHaveTextContent(
      'You said some places pay more, others less. The simulation gives some places pay more, others less: over the day, 30 of the 90 bike + public transport riders starting from these 2 places pay more for the bike than at CHF 2, 60 pay less.',
    );
    expect(who).toHaveTextContent('Close to what the simulation gives.');
    const rows = within(who).getAllByTestId('play-who-pays-row');
    expect(rows.map((row) => row.dataset.hub)).toEqual(['H1', 'H2']);
    expect(rows[0]).toHaveTextContent('Cornavin▲ 30 pay more▼ 20 pay less');
    expect(who).toHaveTextContent('These 2 places▲ 30▼ 60');
    expect(who).toHaveTextContent(
      'From Cornavin travellers pay more on average than at CHF 2; from Plainpalais they pay less on average.',
    );
    expect(who).toHaveTextContent("Read in the model's code");
    expect(who).toHaveTextContent('Sample data · SIMULATION · rule balanced-score, provisional');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ predictions: { p3: 'some' } });
    expect(screen.getByTestId('play-research')).toBeVisible();
    expect(screen.getByTestId('play-debrief-ticket')).toBeVisible();
    // S-7 keeps no ticket strip.
    expect(screen.queryByTestId('ticket')).toBeNull();
  });

  it('shows the debrief at once with p3 stored, its tone following the answer, on the ticket too', async () => {
    await openS7(at5({ p1: 25, p2: 'd1', p3: 'nobody' }));

    const who = await screen.findByTestId('play-who-pays');
    expect(who).toHaveTextContent('You said nobody pays more.');
    expect(who).toHaveTextContent('The simulation gives something else.');
    const p3 = screen.getByTestId('play-debrief-ticket').querySelector('[data-row="p3"]');
    expect(p3).toHaveTextContent('nobody pays more');
    expect(p3).toHaveTextContent('something else: 30 more, 60 less, from 2 places');
  });

  it('puts the research in its groups, C-4 seen on the stored D2 rows, the why apart', async () => {
    await openS7(at5({ p1: 25, p2: 'd1', p3: 'some' }));

    const research = await screen.findByTestId('play-research');
    const lines = within(research).getAllByTestId('play-research-line');
    // Fix list item 4: C-3 was fixed under "seen"; this play stores one D2 row only (the other
    // lowest price has no day), so it shows no fewer riders at a higher floor: C-3 is not shown.
    expect(lines.map((line) => `${line.dataset.group ?? ''}:${line.dataset.claim ?? ''}`)).toEqual([
      'seen:c1',
      'seen:c6',
      'seen:c4',
      'not-shown:c3',
      'not-shown:c2',
      'not-shown:c7',
      'not-shown:c5',
      'not-shown:menu',
      'open:c8',
    ]);
    const [first] = lines;
    if (first === undefined) throw new Error('no research line');
    expect(first).toHaveTextContent('PhD committee report, August 2025, p. 22–23');
    expect(within(first).getByTestId('play-research-why')).toHaveTextContent(
      "Why, read in the model's code",
    );
    // C-4 is the third line now that C-3 moved (the assertions are the same).
    expect(lines[2]).toHaveTextContent('Play found the same.');
    expect(lines[2]).toHaveTextContent("Play's own result, not in the report");
    expect(within(research).getAllByTestId('play-own-line')).toHaveLength(3);
    expect(research).toHaveTextContent('one period, 08:00–10:00, on generated demand');
    const hal = screen.getByTestId('play-hal');
    expect(hal).toHaveTextContent('Our summary of the HAL abstract, not a quotation');
    expect(within(hal).getByRole('link', { name: 'HAL abstract hal-05882920' })).toHaveAttribute(
      'href',
      'https://hal.science/hal-05882920',
    );
  });

  it('opens on real cities, without P-3, when the day is not separable', async () => {
    const source = fakePlayBundleSource(undefined, { whoPays: { days: {} } });
    await openS7(at5(), source);

    expect(await screen.findByTestId('play-who-pays-absent')).toHaveTextContent(
      'Who pays more and who pays less cannot be told apart by starting place on this day, so that part is left out.',
    );
    expect(screen.queryByTestId('play-p3')).toBeNull();
    expect(screen.queryByTestId('play-who-pays')).toBeNull();
    const real = screen.getByTestId('play-real-cities');
    const research = screen.getByTestId('play-research');
    expect(real.compareDocumentPosition(research) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(real).toHaveTextContent("Real cities · source: operators' pages, read 2026-12-14");
    const limits = screen.getByTestId('play-limits');
    expect(within(limits).getByRole('heading', { name: 'Limits' })).toBeVisible();
    expect(
      Array.from(limits.querySelectorAll('[data-limit]')).map(
        (item) => (item as HTMLElement).dataset.limit,
      ),
    ).toEqual(['a', 'c']);
    expect(
      screen.getByTestId('play-debrief-ticket').querySelector('[data-row="p3"]'),
    ).toHaveTextContent('not asked: not separable by place on this day');
  });

  it('shows the three limits on a day where some pay more', async () => {
    await openS7(at5({ p1: 25, p2: 'd1', p3: 'some' }));

    const limits = await screen.findByTestId('play-limits');
    expect(within(limits).getByRole('heading', { name: 'Three limits' })).toBeVisible();
    expect(limits).toHaveTextContent(
      'Not everyone pays less. From some places, some travellers pay more for the bike than at CHF 2: see who pays more, above.',
    );
    expect(limits).toHaveTextContent(
      'Real cities · source: TechCrunch, 19 Sept 2024, read 2026-12-14',
    );
  });

  it('keeps the poll answer with no right answer, and Go deeper closed until opened', async () => {
    const { user, store } = await openS7(at5({ p1: 25, p2: 'd1', p3: 'some' }));

    const poll = await screen.findByTestId('play-poll');
    expect(poll).toHaveTextContent(
      'If you ran the bikes, what would one more rider be worth to you?',
    );
    expect(
      within(poll)
        .getAllByRole('button')
        .map((button) => button.textContent),
      // Second pass (play-qa G10): the poll offers the worths of a rider this board offers at D1.
    ).toEqual(['CHF 0', 'CHF 8']);
    expect(poll).not.toHaveTextContent('There is no right answer.');
    await user.click(within(poll).getByRole('button', { name: 'CHF 8' }));
    expect(within(poll).getByRole('button', { name: 'CHF 8' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(poll).toHaveTextContent('There is no right answer.');
    expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ predictions: { poll: 8 } });

    const deeper = screen.getByTestId('play-debrief-deeper');
    expect(deeper).not.toHaveAttribute('open');
    expect(deeper).toHaveTextContent('The model of one step of 60 minutes');
    expect(deeper).not.toHaveTextContent(/one-hour/i);
    expect(within(deeper).getByRole('link', { name: 'Open the Lab (English) →' })).toHaveAttribute(
      'href',
      '#/lab',
    );
  });

  it('lists the decisions, the pick and P-1 … P-3 on the ticket beside the day', async () => {
    await openS7(at5({ p1: 25, p2: 'd1', p3: 'some' }));

    const ticket = await screen.findByTestId('play-debrief-ticket');
    const rows = Array.from(ticket.querySelectorAll('tr[data-row]')).map(
      (row) => (row as HTMLElement).dataset.row,
    );
    expect(rows).toEqual(['d2', 'd1', 'd3', 'pick', 'p1', 'p2', 'p3']);
    const row = (id: string) => ticket.querySelector(`[data-row="${id}"]`);
    // D1 CHF 0 has a stored day only under other options: a gap here.
    expect(row('d1')).toHaveTextContent('CHF 0: no stored result (yours: 25, CHF 1,500)');
    expect(row('p1')).toHaveTextContent('P-1 riders of 10025');
    expect(row('p1')).toHaveTextContent('25 (18 at the flat CHF 2)');
    expect(row('pick')).toHaveTextContent('08:00 pick');
    expect(row('p3')).toHaveTextContent('the same: 30 more, 60 less, from 2 places');
  });

  it('asks for the decisions first when the board is not answered', async () => {
    await openS7({ decisions: {}, predictions: {}, pick0800: null, furthest: 5 });

    expect(await screen.findByTestId('play-debrief-guard')).toHaveTextContent(
      'Take your decisions and your prediction first',
    );
    expect(screen.queryByTestId('play-p3')).toBeNull();
    expect(screen.queryByTestId('play-research')).toBeNull();
  });

  it('plays again: the progress goes and the entry opens', async () => {
    const { user, store } = await openS7(at5({ p1: 25, p2: 'd1', p3: 'some' }));

    await user.click(await screen.findByRole('button', { name: 'Play again' }));

    expect(store.progress.has(SAMPLE_BUNDLE_ID)).toBe(false);
    await waitFor(() => {
      expect(window.location.hash).toBe('#/play');
    });
    expect(await screen.findByRole('link', { name: 'Start' })).toHaveAttribute('href', '#/play/1');
  });
});

// The fixes after the build (design-qa and play-qa of the built Play, 2026-12-28): each case
// fails on the build as it was. Numbers are those of the fix list.
describe('Play after the reviews', () => {
  const lab = (value: number) => ({ value, producer: 'lab_input' as const, rule: null });
  const sim = (value: number) => ({
    value,
    producer: 'simulation' as const,
    rule: 'balanced-score v1',
  });
  const YOURS = 'd1-8_d3-yes';
  const answered = (furthest: number) => ({
    ...ready(furthest),
    predictions: { p1: 25, p2: 'd1', p3: 'some' },
  });

  /** The fake's days with the visitor's day at `riders` of 100 (the flat day has 18). */
  function daysWithRiders(riders: number): PlayDays<PlayDayCompareRecord> {
    const yours = sampleDays.days[YOURS];
    if (yours === undefined) throw new Error('the fake has no such day');
    return {
      days: {
        ...sampleDays.days,
        [YOURS]: {
          ...yours,
          totals: { ...yours.totals, ridersOf100: { ...yours.totals.ridersOf100, value: riders } },
        },
      },
    };
  }

  async function openStep(
    step: number,
    progress: Record<string, unknown>,
    source = fakePlayBundleSource(),
  ) {
    window.location.hash = `#/play/${String(step)}`;
    const set = setUp({ progress: { [SAMPLE_BUNDLE_ID]: progress } }, source);
    render(set.wrap(<PlayShell />));
    await screen.findByRole('heading', { level: 1 });
    return { ...set, user: userEvent.setup() };
  }

  describe('S-7 (items 2, 4, 8, 8b)', () => {
    it('shows the city on the map, without station states (item 2)', async () => {
      const { maps } = await openStep(5, answered(5));
      await screen.findByTestId('play-research');

      const map = screen.getByTestId('play-map');
      expect(map).toHaveAttribute('data-view', 'city');
      expect(map).not.toHaveAttribute('data-empty-stations');
      expect(map).not.toHaveAttribute('data-full-stations');
      expect(within(map).getByTestId('play-map-caption')).toHaveTextContent(
        'The centre of Geneva2 hubs · 2 stations',
      );
      expect(map).not.toHaveTextContent(/empty|full/);
      expect(maps.maps.at(-1)?.container.parentElement).toBe(map);
      expect(maps.maps.at(-1)?.options.interactive).toBe(false);
    });

    it('takes away what this play gave: more riders, and the till (item 4)', async () => {
      await openStep(5, answered(5));

      const take = await screen.findByTestId('play-take-s7');
      expect(take).toHaveAttribute('data-riders', 'more');
      expect(take).toHaveAttribute('data-till', 'fewer');
      expect(take).toHaveTextContent(
        "Here, prices set trip by trip by a model that expects how travellers choose put more travellers on bike + public transport than a flat CHF 2: 25 of 100 against 18. The operator's till ends lower: CHF 980 against CHF 1,300.",
      );
      expect(take).toHaveTextContent("Play's own result, not in the report");
      // The research's finding stays the research's, with its page.
      expect(take).toHaveTextContent(
        'In the research, on its own network and with its own model of how travellers choose, prices set trip by trip put more travellers on bike + public transport than a flat CHF 2. PhD committee report, August 2025, p. 22–23',
      );
      const c1 = screen.getByTestId('play-c1-play');
      expect(c1.closest('[data-group]')).toHaveAttribute('data-group', 'seen');
      expect(c1).toHaveTextContent(
        'Your day: 25 of 100 on bike + public transport, 18 at the flat CHF 2.',
      );
    });

    it('says the same, and moves C-1 out of "Seen in Play", when the day has as many riders (item 4)', async () => {
      await openStep(5, answered(5), fakePlayBundleSource(undefined, { days: daysWithRiders(18) }));

      const take = await screen.findByTestId('play-take-s7');
      expect(take).toHaveAttribute('data-riders', 'same');
      expect(take).toHaveTextContent(
        // Second pass: an equal count of 100 is said as a count of 100, and the travellers
        // behind it are stated beside it (this fixture changes the count of 100 only).
        "put 18 of 100 travellers on bike + public transport, the same count of 100 as a flat CHF 2. In travellers the two days differ by 17 of 200. The operator's till ends lower: CHF 980 against CHF 1,300.",
      );
      expect(take).not.toHaveTextContent(
        'put more travellers on bike + public transport than a flat CHF 2:',
      );
      const c1 = screen.getByTestId('play-c1-play');
      expect(c1.closest('[data-group]')).toHaveAttribute('data-group', 'not-shown');
      expect(c1).toHaveTextContent(
        'Your day gave the same count as the flat CHF 2: 18 of 100 on bike + public transport.',
      );
    });

    it('says fewer when the day has fewer riders than the flat day (item 4)', async () => {
      await openStep(5, answered(5), fakePlayBundleSource(undefined, { days: daysWithRiders(15) }));

      const take = await screen.findByTestId('play-take-s7');
      expect(take).toHaveAttribute('data-riders', 'fewer');
      expect(take).toHaveTextContent(
        'put fewer travellers on bike + public transport than a flat CHF 2: 15 of 100 against 18.',
      );
      expect(screen.getByTestId('play-c1-play')).toHaveTextContent(
        'Your day gave fewer: 15 of 100 on bike + public transport, 18 at the flat CHF 2.',
      );
    });

    it("gives each of Play's own lines the source of its own figure (item 8b)", async () => {
      await openStep(5, answered(5));

      const research = await screen.findByTestId('play-research');
      const line = (key: string) => {
        const found = within(research)
          .getAllByTestId('play-own-line')
          .find((item) => item.dataset.own === key);
        if (found === undefined) throw new Error(`no own line ${key}`);
        return found;
      };
      // The riders of 100 are shared out by the largest-remainder rule, said in plain words
      // (fix list item 15); the net change and the stations are counts of the simulation's
      // rule. No line borrows the till's source.
      expect(line('totals')).toHaveTextContent('SIMULATION · shares rounded to add up to 100');
      expect(line('totals')).not.toHaveTextContent('largest-remainder');
      expect(line('totals')).not.toHaveTextContent('rule balanced-score');
      expect(line('riders')).toHaveTextContent('SIMULATION · rule balanced-score, provisional');
      expect(line('stations')).toHaveTextContent('SIMULATION · rule balanced-score, provisional');
    });

    it('says why some pay more only on a day where somebody does (item 8)', async () => {
      await openStep(5, answered(5));
      expect(await screen.findByTestId('play-who-pays-why')).toHaveTextContent(
        'Those who pay more make the trips that save the most minutes',
      );
    });

    it('leaves "Those who pay more…" out when nobody pays more (item 8)', async () => {
      const nobody: PlayWhoPays = {
        days: {
          [YOURS]: {
            kind: 'hubs',
            hubs: {
              H1: {
                name: 'Cornavin',
                meanDiffVsFlatChf: sim(-0.4),
                payMore: sim(0),
                payLess: sim(50),
              },
            },
          },
        },
      };
      await openStep(
        5,
        { ...answered(5), predictions: { p1: 25, p2: 'd1', p3: 'nobody' } },
        fakePlayBundleSource(undefined, { whoPays: nobody }),
      );

      const who = await screen.findByTestId('play-who-pays');
      expect(who).toHaveTextContent('0 of the 50 bike + public transport riders');
      expect(screen.queryByTestId('play-who-pays-why')).toBeNull();
      expect(who).not.toHaveTextContent('Those who pay more');
    });
  });

  describe('S-6 (items 5, 7)', () => {
    it('leaves a greyed D1 out of P-2 and of Compare by (item 5)', async () => {
      // At a lowest price of CHF 1.00 D1 is greyed; its other option still has a stored day.
      const manifest: PlayManifestRecord = {
        ...sampleManifest,
        board: {
          ...sampleManifest.board,
          cells: [
            { dayId: YOURS, options: { d1: '0', d2: '1', d3: 'yes' } },
            { dayId: 'd1-0_d3-no', options: { d1: '8', d2: '1', d3: 'yes' } },
            { dayId: 'd1-0_d3-no', options: { d1: '0', d2: '0p5', d3: 'yes' } },
          ],
        },
      };
      const { user } = await openStep(
        4,
        { ...ready(4), decisions: { d1: '8', d2: '1', d3: 'yes' } },
        fakePlayBundleSource(undefined, { manifest }),
      );

      const names = (testId: string) =>
        within(screen.getByTestId(testId))
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.textContent);
      expect(names('play-p2')).toEqual([
        'Lowest price',
        'Reward for bikes brought back',
        'None moved it much',
      ]);
      await user.click(
        within(screen.getByTestId('play-p2')).getByRole('radio', { name: 'Lowest price' }),
      );
      await user.click(screen.getByRole('button', { name: 'See what the simulation gives' }));

      expect(names('play-compare-by')).toEqual(['Lowest price', 'Reward for bikes brought back']);
      expect(
        within(screen.getByTestId('play-compare-by')).getByRole('radio', { name: 'Lowest price' }),
      ).toBeChecked();
      expect(screen.getByTestId('play-p2-spread')).not.toHaveTextContent('Worth of a rider');
      expect(screen.getByTestId('play-p2-answer')).toHaveTextContent(
        'You said the lowest price. In Play today, the lowest price moved riders most: from 21 to 25 of 100.',
      );
      expect(screen.getByTestId('play-r2')).toHaveAttribute('data-lever', 'd2');
    });

    it('names every option, decision and day of a tie, and crowns none (item 7)', async () => {
      // Every other option of D1 and D2 gives the visitor's own day again.
      const yours = sampleDays.days[YOURS];
      if (yours === undefined) throw new Error('the fake has no such day');
      const manifest: PlayManifestRecord = {
        ...sampleManifest,
        board: {
          ...sampleManifest.board,
          cells: [
            ...sampleManifest.board.cells,
            { dayId: 'twin', options: { d1: '0', d2: '0p5', d3: 'yes' } },
            { dayId: 'twin', options: { d1: '8', d2: '1', d3: 'yes' } },
          ],
        },
      };
      const { user } = await openStep(
        4,
        { ...ready(4), predictions: { p1: 25, p2: 'd1' } },
        fakePlayBundleSource(undefined, {
          manifest,
          days: { days: { ...sampleDays.days, twin: yours } },
        }),
      );

      expect(await screen.findByTestId('play-p2-answer')).toHaveTextContent(
        'You said the worth of a rider. In Play today, no decision moved riders.',
      );
      expect(screen.getByTestId('play-p2-answer')).toHaveTextContent(
        'The simulation gives something else.',
      );
      expect(screen.getByTestId('play-take-s6')).toHaveTextContent(
        'Here, no decision moved riders.',
      );
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'P-2 Worth of a rider · Play: no decision moved riders',
      );
      await user.click(
        within(screen.getByTestId('play-compare-by')).getByRole('radio', { name: 'Lowest price' }),
      );
      expect(screen.getByTestId('play-r2-profit')).toHaveTextContent(
        'Here CHF 0.50 and CHF 1.00 earned the same.',
      );
      expect(screen.getByTestId('play-r2-profit')).not.toHaveTextContent('most profit came at');
      expect(screen.getByTestId('play-deeper-answer')).toHaveTextContent(
        'Most riders, the same on Your day and Worth of a rider: CHF 0: 25 of 100. Most profit: Today, flat CHF 2 (CHF 1,850).',
      );
    });
  });

  describe('S-4 after the day (item 8a)', () => {
    it('change D2 after S-5: the 08:00 pick and the later answers go, P-1 stays, back to S-5', async () => {
      const { user, store } = await openStep(2, {
        decisions: { d1: '8', d2: '0p5', d3: 'yes' },
        predictions: { p1: 25, p2: 'd1', p3: 'some', poll: 8 },
        pick0800: 'TRAM:H1>stop|BICYCLE:stop>H2',
        furthest: 5,
      });
      await screen.findByRole('heading', { level: 1, name: 'Your decisions, as the operator' });

      await user.click(
        within(screen.getByTestId('decision-d2')).getByRole('radio', { name: /CHF 1\.00/ }),
      );

      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toEqual({
        decisions: { d1: '8', d2: '1', d3: 'yes' },
        predictions: { p1: 25 },
        pick0800: null,
        furthest: 3,
      });
      // S-6 and S-7 wait for the new day; the ticket holds no pick and no P-2 of the old day.
      const links = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('link');
      expect(links[2]).toHaveAttribute('href', '#/play/3');
      expect(links[3]).toHaveAttribute('aria-disabled', 'true');
      expect(links[4]).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'P-1 25 (today: 18)Pick at 08:00 —P-2 —',
      );
    });
  });

  describe('S-5 (items 0a, 3, 6)', () => {
    beforeEach(() => {
      stubs.restore();
      stubs = installBrowserStubs(true);
    });

    const right = () => {
      act(() => {
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
      });
    };

    /** Plays to the traveller stop at 08:00, one step per key under reduced motion. */
    async function toTravellerStop(progress = ready(3), source = fakePlayBundleSource()) {
      const set = await openStep(3, progress, source);
      const { user } = set;
      await user.click(await screen.findByRole('button', { name: '▶ Start the day' }));
      await user.click(await screen.findByRole('button', { name: 'Pause' }));
      right();
      await user.click(await screen.findByRole('button', { name: 'Continue the day ▶' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      right();
      const stop = await screen.findByTestId('play-stop');
      expect(stop).toHaveAttribute('data-kind', 'traveller');
      return { ...set, stop };
    }

    /** Takes the first trip and plays on to the end of the day. */
    async function toEnd(progress: ReturnType<typeof ready>) {
      const { user } = await toTravellerStop(progress);
      const [first] = await screen.findAllByTestId('play-menu-option');
      if (first === undefined) throw new Error('the menu is empty');
      await user.click(first);
      await user.click(screen.getByRole('button', { name: 'Take this trip' }));
      await user.click(screen.getByRole('button', { name: 'Continue the day ▶' }));
      await user.click(await screen.findByRole('button', { name: 'Continue the day ▶' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      right();
      return screen.findByTestId('play-end-of-day');
    }

    it('lets the traveller decline the bike for the car (item 6)', async () => {
      const { user, store, stop } = await toTravellerStop();

      const others = within(stop).getAllByTestId('play-menu-other');
      expect(others.map((item) => item.dataset.mode)).toEqual(['pt_only', 'car']);
      for (const item of others) expect(item).toBeEnabled();
      const car = others[1];
      if (car === undefined) throw new Error('the menu has no car');
      await user.click(car);
      expect(car).toHaveAttribute('aria-checked', 'true');
      await user.click(within(stop).getByRole('button', { name: 'Take the car' }));

      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ pick0800: 'mode:car' });
      const consequence = within(stop).getByTestId('play-consequence');
      expect(consequence).toHaveAttribute('data-declined', 'car');
      expect(consequence).toHaveTextContent(
        'You take the car: CHF 3.30, 24 min. The bike trip you left, Bike → Tram: CHF 3.20 in all (bike CHF 1.20 + ticket CHF 2.00), 15 min. The bike trip you left, Tram → Bike: CHF 2.60 in all (bike CHF 0.60 + ticket CHF 2.00), 19 min.',
      );
      expect(within(stop).getByTestId('play-r1')).toHaveTextContent(
        'Of the 440 simulated travellers of this pair at 08:00, 140 took a bike trip, 200 public transport alone and 100 the car.',
      );
      expect(screen.getByTestId('ticket')).toHaveTextContent('Pick at 08:00 the car, no bike');
      for (const item of within(stop).getAllByRole('radio')) expect(item).toBeDisabled();
      expect(within(stop).getByRole('button', { name: 'Continue the day ▶' })).toBeVisible();
    });

    it('lets the traveller take public transport alone, by the keyboard too (item 6)', async () => {
      const { user, store, stop } = await toTravellerStop();

      const [first] = within(stop).getAllByTestId('play-menu-option');
      first?.focus();
      // Two bike trips, then public transport alone.
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
      const [ptOnly] = within(stop).getAllByTestId('play-menu-other');
      expect(ptOnly).toHaveFocus();
      expect(ptOnly).toHaveAttribute('aria-checked', 'true');
      await user.click(within(stop).getByRole('button', { name: 'Take public transport alone' }));

      expect(store.progress.get(SAMPLE_BUNDLE_ID)).toMatchObject({ pick0800: 'mode:pt_only' });
      expect(within(stop).getByTestId('play-consequence')).toHaveTextContent(
        'You take public transport alone: CHF 2.00, 26 min.',
      );
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'Pick at 08:00 public transport alone, no bike',
      );
    });

    it('adds the integrated fare to a bike trip on a scenario-2 bundle (item 0a)', async () => {
      const index: PlayIndex = {
        bundles: [
          {
            id: SAMPLE_BUNDLE_ID,
            data: 'sample',
            exportedAt: '2026-12-28T05:21:56Z',
            scenario: 2,
            pairsWith: null,
            boardHash: SAMPLE_BOARD_HASH,
          },
        ],
        defaultId: SAMPLE_BUNDLE_ID,
      };
      const manifest: PlayManifestRecord = {
        ...sampleManifest,
        cityFigures: { ...sampleManifest.cityFigures, ptFareIntermodal: lab(1.5) },
      };
      const { user, stop } = await toTravellerStop(
        ready(3),
        fakePlayBundleSource(index, { manifest }),
      );

      const options = within(stop).getAllByTestId('play-menu-option');
      expect(options[1]).toHaveTextContent('19 min · bike + ticket CHF 1.50');
      // Public transport alone keeps the plain fare.
      expect(within(stop).getAllByTestId('play-menu-other')[0]).toHaveTextContent('CHF 2.00');
      const second = options[1];
      if (second === undefined) throw new Error('the menu has one trip');
      await user.click(second);
      await user.click(within(stop).getByRole('button', { name: 'Take this trip' }));

      expect(within(stop).getByTestId('play-consequence')).toHaveTextContent(
        'You pay CHF 2.10 in all (bike CHF 0.60 + ticket CHF 1.50; −CHF 1.40, less, against the flat price) and take 19 min. Public transport alone: CHF 2.00, 26 min. The car: CHF 3.30, 24 min.',
      );
      expect(screen.getByTestId('ticket')).toHaveTextContent(
        'Pick at 08:00 Tram → Bike · CHF 0.60, in all CHF 2.10 (flat: CHF 3.50)',
      );
    });

    it('says P-1 is more than the result, and close only within 5 of 100 (item 3)', async () => {
      // 80 predicted, 25 found: far from the result, however far the flat day is.
      const far = await toEnd({ ...ready(3), predictions: { p1: 80 } });
      expect(within(far).getByTestId('play-p1-answer')).toHaveTextContent(
        'You said 80. Over the day the simulation gives 25 with your decisions and 18 at the flat price. Your answer is 55 more than the result.',
      );
      expect(within(far).getByTestId('play-p1-answer')).not.toHaveTextContent(/close/i);
    });

    it('says P-1 is fewer than the result and close, 3 below it (item 3)', async () => {
      const near = await toEnd({ ...ready(3), predictions: { p1: 22 } });
      expect(within(near).getByTestId('play-p1-answer')).toHaveTextContent(
        'You said 22. Over the day the simulation gives 25 with your decisions and 18 at the flat price. Your answer is 3 fewer than the result. That is close: within 5 of 100.',
      );
    });
  });

  describe('the integrated fare on S-3 and S-7 (item 0a)', () => {
    const manifest: PlayManifestRecord = {
      ...sampleManifest,
      cityFigures: { ...sampleManifest.cityFigures, ptFareIntermodal: lab(1.5) },
    };

    it("prices S-3's tram + bike at the integrated fare, the tram alone at its own", async () => {
      const { user } = await openStep(
        1,
        progressAt(1),
        fakePlayBundleSource(undefined, { manifest }),
      );
      await user.click(await screen.findByRole('button', { name: "Try one traveller's trip ↓" }));
      expect(screen.getByTestId('play-worked-bike')).toHaveTextContent('CHF 1.50 + the bike price');
      fireEvent.change(screen.getByRole('slider', { name: 'Bike price, CHF' }), {
        target: { value: '3' },
      });

      expect(screen.getByTestId('play-worked-bike')).toHaveTextContent(
        'CHF 4.50CHF 1.50 + bike CHF 3.00',
      );
    });

    it("names the integrated fare among the model's values in S-7's Go deeper", async () => {
      await openStep(5, answered(5), fakePlayBundleSource(undefined, { manifest }));

      expect(await screen.findByTestId('play-debrief-values')).toHaveTextContent(
        'Fare CHF 2, integrated fare of a bike + public transport trip CHF 1.50, car cost, ride cost CHF 0.60:',
      );
    });
  });
});
