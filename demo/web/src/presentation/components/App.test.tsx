import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyCityInstances } from '../../application/ports/fake-city-instance-gateway';
import { fakePlayBundleSource } from '../../application/ports/fake-play-bundle-source';
import { fakePlayProgressStore } from '../../application/ports/fake-play-progress-store';
import { fakePricingGateway } from '../../application/ports/fake-pricing-gateway';
import { fakeRunGateway } from '../../application/ports/fake-run-gateway';
import { emptyTrips } from '../../application/ports/fake-trip-gateway';
import type { Gateways } from '../../application/ports/gateways';
import { DEFAULT_LAYOUT } from '../../domain/layout';
import { ROOT_SITE, type Site } from '../../domain/site';
import { GatewaysProvider } from '../hooks/gateways';
import { SiteProvider } from '../hooks/site';
import { fakeMapFactory, installBrowserStubs } from '../map/fake-map';
import { MapFactoryProvider } from '../map/MapContext';
import { PlayGatewaysProvider } from '../play/PlayGateways';
import { App } from './App';

let stubs: ReturnType<typeof installBrowserStubs>;

const STATIC_SITE: Site = {
  base: '/repo/demo/',
  staticSite: true,
  labGuideUrl: 'https://github.com/someone/repo/blob/main/demo/README.md',
};

function renderApp(site: Site = ROOT_SITE) {
  const statusLoad = vi.fn(() =>
    Promise.resolve({
      components: [],
      canBuildInstances: { allowed: true, reasons: [] },
      canRunPricing: { allowed: true, reasons: [] },
      canSimulate: { allowed: true, reasons: [] },
      simulationRule: null,
    }),
  );
  const pricing = fakePricingGateway();
  const showcaseRead = vi.spyOn(pricing, 'getShowcase');
  const gateways: Gateways = {
    systemStatus: { load: statusLoad },
    layoutPreferences: { load: () => DEFAULT_LAYOUT, save: () => undefined },
    cityDatasets: { list: () => Promise.resolve([]) },
    basemap: { exists: () => Promise.resolve(false), url: () => '' },
    cityInstances: emptyCityInstances,
    runs: fakeRunGateway(),
    pricing,
    trips: emptyTrips,
  };
  const { factory } = fakeMapFactory();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GatewaysProvider gateways={gateways}>
        <PlayGatewaysProvider
          gateways={{
            bundle: fakePlayBundleSource().source,
            progress: fakePlayProgressStore().store,
          }}
        >
          <MapFactoryProvider factory={factory}>
            <SiteProvider site={site}>
              <App />
            </SiteProvider>
          </MapFactoryProvider>
        </PlayGatewaysProvider>
      </GatewaysProvider>
    </QueryClientProvider>,
  );
  return { statusLoad, showcaseRead };
}

beforeEach(() => {
  stubs = installBrowserStubs(false);
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  stubs.restore();
  window.location.hash = '';
});

describe('App', () => {
  it.each(['', '#/', '#/labx'])('renders Home for %j and keeps the hash', (hash) => {
    window.location.hash = hash;
    renderApp();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Bike prices per trip: research on bringing more travellers to bike and public transport.',
    );
    expect(window.location.hash).toBe(hash);
  });

  it('renders Play S-2 on #/play and keeps the hash', async () => {
    window.location.hash = '#/play';
    renderApp();

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'You run the shared bikes of a city, with its public transport.',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Play · Prices per trip')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/play');
  });

  it('renders the Lab on #/lab, and Home when "← Home" is clicked', async () => {
    window.location.hash = '#/lab';
    renderApp();

    expect(screen.getByText('Dynamic pricing · Lab')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('link', { name: '← Home' }));

    expect(window.location.hash).toBe('#/');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('replaces a malformed Lab link by #/lab', () => {
    window.location.hash = '#/lab/geneva-3km';
    renderApp();

    expect(window.location.hash).toBe('#/lab');
    expect(screen.getByText('Dynamic pricing · Lab')).toBeInTheDocument();
  });
});

describe('App · a static site (no API)', () => {
  const NOTICE =
    'The Lab runs on a computer with the full stack: the API, the worker, the database and the trip planner.';

  it.each(['#/lab', '#/lab/geneva-3km', '#/lab?period=0800'])(
    'shows the notice instead of the Lab on %j, and calls no API',
    async (hash) => {
      window.location.hash = hash;
      const { statusLoad, showcaseRead } = renderApp(STATIC_SITE);

      expect(screen.getByRole('heading', { level: 1, name: 'Lab' })).toBeInTheDocument();
      expect(screen.getByText(NOTICE)).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'How to run it: demo/README.md on GitHub' }),
      ).toHaveAttribute('href', STATIC_SITE.labGuideUrl);
      expect(screen.queryByText('Dynamic pricing · Lab')).not.toBeInTheDocument();
      // A turn of the event loop: a Lab that had mounted would have asked by now.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(statusLoad).not.toHaveBeenCalled();
      expect(showcaseRead).not.toHaveBeenCalled();
    },
  );

  it('leads from the notice back to Home and to Play', async () => {
    window.location.hash = '#/lab';
    renderApp(STATIC_SITE);
    expect(screen.getByRole('link', { name: 'Play →' })).toHaveAttribute('href', '#/play');

    await userEvent.setup().click(screen.getByRole('link', { name: '← Home' }));

    expect(window.location.hash).toBe('#/');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Bike prices per trip: research on bringing more travellers to bike and public transport.',
    );
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it('renders Play on #/play as the full stack does', async () => {
    window.location.hash = '#/play';
    renderApp(STATIC_SITE);

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'You run the shared bikes of a city, with its public transport.',
      }),
    ).toBeInTheDocument();
  });
});
