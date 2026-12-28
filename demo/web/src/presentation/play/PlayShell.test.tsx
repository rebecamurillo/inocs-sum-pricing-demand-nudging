import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
} from '../../application/ports/fake-play-bundle-source';
import { fakePlayProgressStore } from '../../application/ports/fake-play-progress-store';
import type { PlayPrefs } from '../../domain/play-progress';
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
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <PlayGatewaysProvider gateways={{ bundle: source.source, progress: store.store }}>
        {children}
      </PlayGatewaysProvider>
    </QueryClientProvider>
  );
  return { source, store, wrap };
}

beforeEach(() => {
  document.documentElement.lang = 'en';
});

afterEach(() => {
  window.location.hash = '';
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
    expect(screen.getByText('Co-funded by the European Union. SUM project.')).toBeInTheDocument();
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
      'Your ticket:D1 8D3 —P-1 25Pick at 08:00 —P-2 —Sample data · SIMULATION · rule balanced-score, provisional',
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
