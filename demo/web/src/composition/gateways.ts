import type { Gateways } from '../application/ports/gateways';
import { browserFetch } from '../infrastructure/api/browser-fetch';
import { HttpBasemapGateway } from '../infrastructure/api/http-basemap-gateway';
import { HttpCityDatasetGateway } from '../infrastructure/api/http-city-dataset-gateway';
import { HttpCityInstanceGateway } from '../infrastructure/api/http-city-instance-gateway';
import { HttpPricingGateway } from '../infrastructure/api/http-pricing-gateway';
import { HttpRunGateway } from '../infrastructure/api/http-run-gateway';
import { HttpTripGateway } from '../infrastructure/api/http-trip-gateway';
import { HttpSystemStatusGateway } from '../infrastructure/api/http-system-status-gateway';
import { HttpPlayBundleSource } from '../infrastructure/play/http-play-bundle-source';
import { LocalStorageLayoutPreferences } from '../infrastructure/storage/local-storage-layout-preferences';
import { LocalStoragePlayProgress } from '../infrastructure/storage/play-progress';
import type { PlayGateways } from '../presentation/play/PlayGateways';

/** Reading `window.localStorage` itself throws when the browser blocks site storage. */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** `base` is the path the site is served under (`site.base`): `/` unless the build sets one. */
export function createGateways(base: string): Gateways {
  // The adapters call the API on their own origin under {base}api; no address is configured.
  return {
    systemStatus: new HttpSystemStatusGateway(browserFetch, base),
    layoutPreferences: new LocalStorageLayoutPreferences(browserStorage()),
    cityDatasets: new HttpCityDatasetGateway(browserFetch, base),
    basemap: new HttpBasemapGateway(browserFetch, base),
    cityInstances: new HttpCityInstanceGateway(browserFetch, base),
    runs: new HttpRunGateway(browserFetch, base),
    pricing: new HttpPricingGateway(browserFetch, base),
    trips: new HttpTripGateway(browserFetch, base),
  };
}

/** Play's gateways: the static bundle under {base}play and the device's storage, never the API. */
export function createPlayGateways(base: string): PlayGateways {
  return {
    bundle: new HttpPlayBundleSource(browserFetch, base),
    progress: new LocalStoragePlayProgress(browserStorage()),
  };
}
