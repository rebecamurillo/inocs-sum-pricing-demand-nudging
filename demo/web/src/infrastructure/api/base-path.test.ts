import { describe, expect, it, vi } from 'vitest';
import { HttpPlayBundleSource } from '../play/http-play-bundle-source';
import { HttpBasemapGateway } from './http-basemap-gateway';
import { HttpCityDatasetGateway } from './http-city-dataset-gateway';
import { HttpCityInstanceGateway } from './http-city-instance-gateway';
import { HttpPricingGateway } from './http-pricing-gateway';
import { HttpRunGateway } from './http-run-gateway';
import { HttpSystemStatusGateway } from './http-system-status-gateway';
import { HttpTripGateway } from './http-trip-gateway';

const BASE = '/repo/demo/';

/** A fetch that answers 404 and keeps the address of every request. */
function recordingFetch() {
  const fetchFake = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 404 })));
  // The adapters ask by address, as a string; anything else is written as such and fails.
  const urls = () =>
    fetchFake.mock.calls.map(([input]) => (typeof input === 'string' ? input : 'not a string'));
  return { fetchFake, urls };
}

/** The request is what is read here; the 404's own handling has its tests beside each adapter. */
async function settle(call: Promise<unknown>): Promise<void> {
  await call.catch(() => undefined);
}

describe('the adapters of a site built under a sub-path', () => {
  it('reads the system status under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpSystemStatusGateway(fetchFake, BASE).load());
    expect(urls()).toEqual(['/repo/demo/api/v1/system-status']);
  });

  it('reads the city data sets under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpCityDatasetGateway(fetchFake, BASE).list());
    expect(urls()).toEqual(['/repo/demo/api/v1/city-datasets']);
  });

  it('reads the city instances under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpCityInstanceGateway(fetchFake, BASE).menu());
    expect(urls()).toEqual(['/repo/demo/api/v1/city-instances']);
  });

  it('reads the runs under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    const runs = new HttpRunGateway(fetchFake, BASE);
    await settle(runs.listActive());
    await settle(runs.get('run 1'));
    expect(urls()).toEqual([
      '/repo/demo/api/v1/runs?state=queued,running',
      '/repo/demo/api/v1/runs/run%201',
    ]);
  });

  it('reads the showcase and a pricing version under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    const pricing = new HttpPricingGateway(fetchFake, BASE);
    await settle(pricing.getShowcase());
    await settle(pricing.get('v1'));
    expect(urls()).toEqual(['/repo/demo/api/v1/showcase', '/repo/demo/api/v1/pricing-versions/v1']);
  });

  it('reads the place names under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpTripGateway(fetchFake, BASE).placeNames('iv1', 'gare'));
    expect(urls()).toEqual(['/repo/demo/api/v1/place-names?instance_version=iv1&q=gare']);
  });

  it('names and checks the basemap file under the base', async () => {
    const { fetchFake, urls } = recordingFetch();
    const basemap = new HttpBasemapGateway(fetchFake, BASE);
    expect(basemap.url('d1')).toBe('/repo/demo/basemap/d1.pmtiles');
    await basemap.exists('d1');
    expect(urls()).toEqual(['/repo/demo/basemap/d1.pmtiles']);
  });

  it("reads Play's index and a bundle's files under the base", async () => {
    const { fetchFake, urls } = recordingFetch();
    const play = new HttpPlayBundleSource(fetchFake, BASE);
    await settle(play.loadIndex());
    await settle(play.loadFile('sample-1', 'pairs.json'));
    await settle(play.loadCore('sample-1'));
    expect(urls()).toEqual([
      '/repo/demo/play/index.json',
      '/repo/demo/play/sample-1/pairs.json',
      '/repo/demo/play/sample-1/manifest.json',
      '/repo/demo/play/sample-1/city.json',
      '/repo/demo/play/sample-1/days.json',
      '/repo/demo/play/sample-1/day-flat.json',
    ]);
  });

  it('accepts a base written without its closing slash', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpPlayBundleSource(fetchFake, '/repo/demo').loadIndex());
    expect(urls()).toEqual(['/repo/demo/play/index.json']);
  });
});

describe('the adapters of a site at a domain root (the default)', () => {
  it('keep their root-absolute addresses', async () => {
    const { fetchFake, urls } = recordingFetch();
    await settle(new HttpSystemStatusGateway(fetchFake).load());
    await settle(new HttpPlayBundleSource(fetchFake).loadIndex());
    await new HttpBasemapGateway(fetchFake).exists('d1');
    expect(urls()).toEqual(['/api/v1/system-status', '/play/index.json', '/basemap/d1.pmtiles']);
  });
});
