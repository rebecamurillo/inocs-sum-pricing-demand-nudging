import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyCityInstances } from '../../application/ports/fake-city-instance-gateway';
import {
  SAMPLE_BUNDLE_ID,
  fakePlayBundleSource,
} from '../../application/ports/fake-play-bundle-source';
import { fakePlayProgressStore } from '../../application/ports/fake-play-progress-store';
import { fakePricing, sampleShowcase } from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import type { Gateways } from '../../application/ports/gateways';
import type { PlayPrefs } from '../../domain/play-progress';
import type { Showcase } from '../../domain/showcase';
import { GatewaysProvider } from '../hooks/gateways';
import { MapFactoryProvider } from '../map/MapContext';
import { fakeMapFactory, installBrowserStubs } from '../map/fake-map';
import { en } from '../play/i18n/en';
import { fr } from '../play/i18n/fr';
import { PlayGatewaysProvider } from '../play/PlayGateways';
import { Home } from './Home';
import { ShowcaseTile } from './HomeVisual';

const showcase: Showcase = sampleShowcase;

interface PlayOptions {
  readonly prefs?: PlayPrefs;
  readonly bundle?: ReturnType<typeof fakePlayBundleSource>;
}

function renderHome(
  answer: Showcase | null | Error | 'pending' = null,
  basemapExists = false,
  play: PlayOptions = {},
) {
  const { factory, maps } = fakeMapFactory();
  const base = fakePricing([], {}, { showcase: answer === 'pending' ? null : answer }).gateway;
  const pricing =
    answer === 'pending'
      ? { ...base, getShowcase: () => new Promise<never>(() => undefined) }
      : base;
  const requests = vi.spyOn(pricing, 'getShowcase');
  const gateways: Gateways = {
    systemStatus: { load: () => Promise.reject(new Error('Home does not read the status.')) },
    layoutPreferences: { load: () => ({}) as never, save: () => undefined },
    cityDatasets: { list: () => Promise.reject(new Error('no')) },
    basemap: {
      exists: () => Promise.resolve(basemapExists),
      url: (id: string) => `basemap/${id}.pmtiles`,
    },
    cityInstances: emptyCityInstances,
    runs: fakeRunGateway(),
    pricing,
    trips: emptyTrips,
  };
  const bundle = play.bundle ?? fakePlayBundleSource();
  const progress = fakePlayProgressStore(play.prefs === undefined ? {} : { prefs: play.prefs });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <PlayGatewaysProvider gateways={{ bundle: bundle.source, progress: progress.store }}>
          <MapFactoryProvider factory={factory}>
            <Home />
          </MapFactoryProvider>
        </PlayGatewaysProvider>
      </GatewaysProvider>
    </QueryClientProvider>,
  );
  return { requests, maps, bundle, progress, view };
}

const FRENCH: PlayPrefs = { lang: 'fr', largeText: true };

function stubMotion(reduced: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
    }) as MediaQueryList;
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  return scroll;
}

beforeEach(() => {
  window.location.hash = '#/';
});

afterEach(() => {
  cleanup();
  window.location.hash = '';
  document.documentElement.lang = 'en';
});

describe('Home · the two sections', () => {
  it('shows the header with the Try it button', () => {
    stubMotion(false);
    renderHome();
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Dynamic pricing')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Try it' })).toBeInTheDocument();
  });

  it('shows section 1 verbatim with one h1', () => {
    stubMotion(false);
    renderHome();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Bike prices per trip, set to bring more travellers to bike and public transport.',
    );
    for (const text of [
      'For cities and public transport operators',
      'A research model from the SUM project offers each trip a bike + public transport price, according to what the operator wants most. Travellers take it or leave it. Their choices decide how many take the bike with public transport.',
      'The problem',
      'For each trip, people compare time, price and changes. Too often the car wins, and a flat bike price is the same on every trip.',
      'The idea',
      "You say what matters: more riders, the operator's profit, bikes where they are needed. The model chooses a price for each trip, lower where a bike can replace a car. Nobody is forced: travellers still choose.",
      'A familiar lever, a different goal',
      'Plane tickets move with demand to fill the plane. Here the price moves with the trip, to take cars off the street.',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(document.body).not.toHaveTextContent('[Q-28]');
    expect(document.body).not.toHaveTextContent('[comparison to confirm]');
  });

  it('shows section 2 with the two cards, the limits line and the footer', () => {
    stubMotion(false);
    renderHome();
    expect(screen.getByText('Two ways in. Choose by what you want to do.')).toBeInTheDocument();
    for (const text of [
      'About 10 minutes · for everyone',
      "Play: run the city's shared bikes for a day",
      "See the city today, take the operator's decisions, watch the day, compare.",
      'For analysts and researchers',
      'Lab: run the model yourself',
      'Prepare a city instance, set the pricing goals, run the model live for one morning hour, then compare versions and the price of any trip.',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(document.body).not.toHaveTextContent('Coming after the proof of concept');
    const limits = screen.getByTestId('limits-line');
    expect(limits).toHaveTextContent(
      "A research model by placeholder, Inria INOCS, run on one zone of Geneva with simulated demand. The figure above comes from the model's prices and a simulation of travellers, not from a trial in the street.",
    );
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(
      'Funded by the European Union under Horizon Europe, project SUM.',
    );
    expect(footer).toHaveTextContent('Pricing model: placeholder, Inria INOCS.');
    expect(footer).not.toHaveTextContent('Run unmodified.');
    expect(screen.queryByText(/Aa/)).not.toBeInTheDocument();
  });
});

describe('Home · the buttons', () => {
  it('has one primary button, "Open the Lab →", which opens #/lab', async () => {
    stubMotion(false);
    renderHome();
    const open = screen.getByRole('button', { name: 'Open the Lab →' });
    expect(open).toHaveAttribute('data-primary', 'true');
    expect(document.querySelectorAll('[data-primary="true"]')).toHaveLength(1);

    await userEvent.setup().click(open);

    expect(window.location.hash).toBe('#/lab');
  });

  it('has an enabled "Play →" button, not primary, which opens #/play', async () => {
    stubMotion(false);
    renderHome();
    const play = screen.getByRole('button', { name: 'Play →' });
    expect(play).not.toHaveAttribute('aria-disabled');
    expect(play).not.toHaveAttribute('data-primary');

    await userEvent.setup().click(play);

    expect(window.location.hash).toBe('#/play');
  });

  it('scrolls to section 2 smoothly and leaves the hash alone', async () => {
    const scroll = stubMotion(false);
    renderHome();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try it' }));

    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('region', { name: 'Try it' }));
    expect(window.location.hash).toBe('#/');
  });

  it('does not scroll smoothly under reduced motion', async () => {
    const scroll = stubMotion(true);
    renderHome();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try it' }));

    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
  });
});

describe('Home · the visual', () => {
  it('shows a skeleton while the showcase is pending', () => {
    stubMotion(false);
    const { requests } = renderHome('pending');
    const visual = screen.getByTestId('home-visual');
    expect(within(visual).getByTestId('home-skeleton')).toHaveAttribute('aria-busy', 'true');
    expect(visual).not.toHaveTextContent('No result');
    expect(requests).toHaveBeenCalledTimes(1);
  });

  it('shows the no-showcase text, with no figure and no tag, on a 404', async () => {
    stubMotion(false);
    renderHome(null);
    const visual = screen.getByTestId('home-visual');
    await waitFor(() => {
      expect(visual).toHaveTextContent(
        'No result on this page yet. In the Lab, open the result of a pricing version and choose "Use on the home page".',
      );
    });
    expect(screen.queryByTestId('home-skeleton')).not.toBeInTheDocument();
    expect(visual).not.toHaveTextContent('SIMULATION');
    expect(visual.querySelector('canvas, svg')).toBeNull();
  });

  it('shows the API text when the showcase fails', async () => {
    stubMotion(false);
    renderHome(new Error('down'));
    await waitFor(() => {
      expect(screen.getByTestId('home-visual')).toHaveTextContent(
        "The result could not be loaded: the demonstrator's API did not answer.",
      );
    });
  });

  it('never renders the stat tile, even with a showcase (D-4)', async () => {
    stubMotion(false);
    const { requests } = renderHome(showcase);
    expect(await screen.findByTestId('home-legend')).toBeInTheDocument();
    expect(screen.getByTestId('home-visual')).toBeInTheDocument();
    expect(screen.queryByTestId('home-tile')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-figure')).not.toBeInTheDocument();
    expect(requests).toHaveBeenCalledTimes(1);
  });

  it('keeps the stat tile: the figure, the tag, the source line, the scope and the provisional line', () => {
    render(<ShowcaseTile showcase={showcase} />);
    const tile = screen.getByTestId('home-tile');

    expect(within(tile).getByTestId('home-figure')).toHaveTextContent(/^4$/);
    expect(tile).toHaveTextContent(
      '4 fewer car trips for every 100 simulated travellers, against a flat bike price of 1.00 CHF',
    );
    expect(within(tile).getByText('SIMULATION')).toBeInTheDocument();
    expect(tile).toHaveTextContent(
      'Simulated travellers \u00b7 placeholder rule: half price, half travel time',
    );
    expect(tile).not.toHaveTextContent('(v1)');
    expect(tile).toHaveTextContent(
      'Geneva, 3 km zone, Mon 10 Mar 2025 \u00b7 08:30 \u00b7 Version B of Geneva 3 km v1',
    );
    expect(tile).toHaveTextContent(
      "Provisional: the model's author has not yet validated the simulation's rule or the claims of this page.",
    );
    expect(screen.queryByText("PRICING MODEL'S RESULT")).not.toBeInTheDocument();
  });

  it('writes the older rule on the source line when the rule is stale', () => {
    render(
      <ShowcaseTile
        showcase={{ ...showcase, rule: { id: 'balanced_score', version: 1, current: false } }}
      />,
    );
    const tile = screen.getByTestId('home-tile');
    expect(tile).toHaveTextContent(
      'Simulated travellers \u00b7 placeholder rule: half price, half travel time \u00b7 older rule (v1)',
    );
  });

  it.each([
    [
      -3,
      '3 more car trips for every 100 simulated travellers, against a flat bike price of 1.00 CHF',
    ],
    [
      1,
      '1 fewer car trip for every 100 simulated travellers, against a flat bike price of 1.00 CHF',
    ],
    [
      0.2,
      '0: as many car trips as with a flat bike price of 1.00 CHF, for every 100 simulated travellers',
    ],
  ])('writes the line for a difference of %s points', (points, line) => {
    render(
      <ShowcaseTile
        showcase={{
          ...showcase,
          carShareDifference: { ...showcase.carShareDifference, value: points },
        }}
      />,
    );
    expect(screen.getByTestId('home-tile')).toHaveTextContent(line);
  });

  it('writes the legend under the map box', async () => {
    stubMotion(false);
    renderHome(showcase);
    const legend = await screen.findByTestId('home-legend');
    expect(legend).toHaveTextContent(
      "Each line: a trip between two hubs by public transport + shared bike, the only trips the pricing model prices. Colour: mean bike price, low to high \u00b7 width: bike rides. Computed from the model's flows.",
    );
    expect(screen.getByTestId('home-visual')).not.toContainElement(legend);
  });

  it('creates its own non-interactive map, fitted without animation, and draws the layers', async () => {
    stubMotion(false);
    const { maps } = renderHome(showcase);
    await screen.findByTestId('home-legend');
    const map = maps[0];
    if (map === undefined) throw new Error('Home made no map');

    expect(maps).toHaveLength(1);
    expect(map.options.interactive).toBe(false);
    expect(map.options.fadeDuration).toBe(300);
    expect(map.container).toBe(screen.getByTestId('home-map'));

    map.emitStyleReady();
    expect(map.fits).toHaveLength(1);
    expect(map.fits[0]?.animate).toBe(false);
    expect(map.layers.map((layer) => layer.id)).toEqual([
      'home-study-circle',
      'home-hub-outlines',
      'home-pair-lines',
    ]);
  });

  it('turns the fade off under reduced motion', async () => {
    const stubs = installBrowserStubs(true);
    try {
      const { maps } = renderHome(showcase);
      await screen.findByTestId('home-legend');
      expect(maps[0]?.options.fadeDuration).toBe(0);
    } finally {
      stubs.restore();
    }
  });

  it('adds the basemap file to the style when the data set has one, and none otherwise', async () => {
    stubMotion(false);
    const { maps } = renderHome(showcase, true);
    await screen.findByTestId('home-legend');
    const map = maps[0];
    await waitFor(() => {
      expect(map?.styles).toHaveLength(1);
    });
    expect(JSON.stringify(map?.styles[0])).toContain('pmtiles://basemap/geneva-1.pmtiles');
    cleanup();

    const none = renderHome(showcase, false);
    await screen.findByTestId('home-legend');
    expect(none.maps[0]?.styles).toHaveLength(0);
  });

  it('removes the map when Home goes away', async () => {
    stubMotion(false);
    const { maps } = renderHome(showcase);
    await screen.findByTestId('home-legend');
    cleanup();
    expect(maps[0]?.removed).toBe(true);
  });
});

describe('Home · the Play card', () => {
  it('shows the "Sample data" chip when the default bundle holds sample data', async () => {
    stubMotion(false);
    const { bundle } = renderHome();
    const card = screen.getByRole('heading', { name: en.home.play.title }).closest('article');
    if (card === null) throw new Error('no Play card');
    expect(await within(card).findByText('Sample data')).toBeInTheDocument();
    // Home reads the index only, never the bundle's files.
    expect(bundle.calls).toEqual(['index.json']);
  });

  it('shows no chip when the default bundle holds computed data', async () => {
    stubMotion(false);
    const bundle = fakePlayBundleSource({
      bundles: [{ id: SAMPLE_BUNDLE_ID, data: 'computed', exportedAt: '2026-12-28T05:21:56Z' }],
      defaultId: SAMPLE_BUNDLE_ID,
    });
    renderHome(null, false, { bundle });
    await waitFor(() => {
      expect(bundle.calls).toEqual(['index.json']);
    });
    await screen.findByTestId('home-visual');
    expect(screen.queryByText('Sample data')).not.toBeInTheDocument();
  });

  it('shows no chip and keeps "Play →" enabled when index.json fails', async () => {
    stubMotion(false);
    const bundle = fakePlayBundleSource();
    bundle.fail('index.json');
    renderHome(null, false, { bundle });
    await waitFor(() => {
      expect(bundle.calls).toEqual(['index.json']);
    });
    expect(screen.queryByText('Sample data')).not.toBeInTheDocument();
    const play = screen.getByRole('button', { name: 'Play →' });
    expect(play).toBeEnabled();
    await userEvent.setup().click(play);
    expect(window.location.hash).toBe('#/play');
  });
});

describe('Home · the language', () => {
  it('starts in English with EN pressed and <html lang="en">', () => {
    stubMotion(false);
    renderHome();
    const group = screen.getByRole('group', { name: 'Language' });
    expect(within(group).getByRole('button', { name: 'EN' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(group).getByRole('button', { name: 'FR' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(document.documentElement.lang).toBe('en');
  });

  it("switches Home to French on FR, keeps Aa, saves Play's preference and sets <html lang>", async () => {
    stubMotion(false);
    const { progress } = renderHome(null, false, { prefs: { lang: 'en', largeText: true } });

    await userEvent.setup().click(screen.getByRole('button', { name: 'FR' }));

    expect(progress.prefs()).toEqual({ lang: 'fr', largeText: true });
    expect(document.documentElement.lang).toBe('fr');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(fr.home.hero.title);
    expect(screen.getByText(fr.home.hero.lead)).toBeInTheDocument();
    expect(screen.getByText(fr.home.play.who)).toBeInTheDocument();
    expect(screen.getByText(fr.home.play.title)).toBeInTheDocument();
    expect(screen.getByText(fr.claim.home)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jouer →' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Langue' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toHaveTextContent(fr.home.footer.statement);
    expect(await screen.findByText("Données d'exemple")).toBeInTheDocument();
  });

  it('renders French on mount when the stored preference is French', () => {
    stubMotion(false);
    renderHome(null, false, { prefs: FRENCH });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(fr.home.hero.title);
    expect(screen.getByRole('button', { name: 'Essayer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'FR' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.lang).toBe('fr');
  });

  it('keeps the Lab card in English, marked lang="en", in French', () => {
    stubMotion(false);
    renderHome(null, false, { prefs: FRENCH });
    const lab = screen
      .getByRole('heading', { name: 'Lab: run the model yourself' })
      .closest('article');
    if (lab === null) throw new Error('no Lab card');
    expect(lab).toHaveAttribute('lang', 'en');
    expect(lab).toHaveTextContent('For analysts and researchers');
    expect(within(lab).getByRole('button', { name: 'Open the Lab →' })).toBeInTheDocument();
  });

  it('gives <html lang="en"> back when Home goes away', () => {
    stubMotion(false);
    const { view } = renderHome(null, false, { prefs: FRENCH });
    expect(document.documentElement.lang).toBe('fr');
    view.unmount();
    expect(document.documentElement.lang).toBe('en');
  });
});
