import { PlayLoadFailed } from '../../application/errors';
import type { PlayBundleSource, PlayCoreFiles } from '../../application/ports/play-bundle-source';
import type {
  Board,
  ByMode,
  DayPair,
  Figure,
  OtherOption,
  PairOffer,
  PairOfferRecord,
  PlayCityRecord,
  PlayDayCompareRecord,
  PlayDayFileRecord,
  PlayDays,
  PlayGeometry,
  PlayPairBlock,
  PlayPairBlockRecord,
  PlayPairsRecord,
  PlayStopRecord,
  PlayFileName,
  PlayIndex,
  PlayLazyFile,
  PlayManifestRecord,
  PlayWhoPays,
  StopInputs,
  WhoPaysDay,
} from '../../domain/play-bundle';
import { sitePath } from '../../domain/site';
import { DocumentRefused, parseDocument, type Roots } from './bundle-schema';
import type { components } from './generated/play-bundle';

type Wire = components['schemas'];

// The schema the bundle is checked against, inlined by Vite at build as raw text: the same file
// `make check` keeps fresh against the API's definition (story p2-4).
const schemaFiles = import.meta.glob<string>('../../../../contracts/play-bundle.schema.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});

let parsedSchema: unknown;

function schema(): unknown {
  if (parsedSchema === undefined) {
    const text = Object.values(schemaFiles)[0];
    if (text === undefined) {
      throw new Error('contracts/play-bundle.schema.json is not part of the build');
    }
    parsedSchema = JSON.parse(text);
  }
  return parsedSchema;
}

const PLAY_ROOT = '/play';

function figure(wire: Wire['Figure']): Figure {
  return { value: wire.value, producer: wire.producer, rule: wire.rule ?? null };
}

function board(wire: Wire['Board']): Board {
  return {
    decisions: wire.decisions.map((decision) => ({
      id: decision.id,
      labelKey: decision.label_key,
      options: decision.options.map((option) => ({ id: option.id, value: option.value })),
    })),
    cells: wire.cells.map((cell) => ({ dayId: cell.day_id, options: cell.options })),
  };
}

function figures(wire: Readonly<Record<string, Wire['Figure']>>): Record<string, Figure> {
  return Object.fromEntries(Object.entries(wire).map(([id, item]) => [id, figure(item)]));
}

type WireStop = Wire['Manifest']['stops'][number];

function mapValues<T, U>(record: Readonly<Record<string, T>>, map: (item: T) => U) {
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, map(item)]));
}

function stopInputs(wire: WireStop): Record<string, StopInputs> {
  switch (wire.kind) {
    case 'traveller':
      return mapValues(wire.inputs, (item) => ({
        bikePriceMin: figure(item.bike_price_min_chf),
        bikePriceMax: figure(item.bike_price_max_chf),
      }));
    case 'quiet':
      return mapValues(wire.inputs, (item) => ({
        stationsShortAtTraveller: figure(item.stations_short_at_traveller),
      }));
    case 'evening':
      return mapValues(wire.inputs, (item) => ({
        stationsShortStart: figure(item.stations_short_start),
      }));
  }
}

function stop(wire: WireStop): PlayStopRecord {
  return {
    kind: wire.kind,
    time: wire.time,
    pair:
      wire.kind === 'evening'
        ? null
        : {
            originHub: wire.pair.origin_hub,
            originName: wire.pair.origin_name,
            destinationHub: wire.pair.destination_hub,
            destinationName: wire.pair.destination_name,
          },
    inputs: stopInputs(wire),
    stations:
      wire.kind === 'evening'
        ? Object.fromEntries(
            Object.entries(wire.stations).map(([dayId, items]) => [
              dayId,
              items.map((item) => ({ id: item.id, state: item.state })),
            ]),
          )
        : {},
  };
}

function manifest(wire: Wire['Manifest']): PlayManifestRecord {
  return {
    bundleId: wire.bundle_id,
    data: wire.data,
    steps: wire.steps,
    stepMinutes: wire.step_minutes,
    city: {
      cityName: wire.city.city_name,
      centreName: wire.city.centre_name,
      radiusKm: figure(wire.city.radius_km),
    },
    cityFigures: {
      rideCost: figure(wire.city.ride_cost_chf),
      ptFare: figure(wire.city.pt_fare_chf),
      ptFareIntermodal:
        wire.city.pt_fare_intermodal_chf == null ? null : figure(wire.city.pt_fare_intermodal_chf),
      docks: figure(wire.city.docks),
      bikesAtStart: figure(wire.city.bikes_at_start),
      hubCount: figure(wire.city.hubs),
      stationCount: figure(wire.city.stations),
      parkingFee: figures(wire.city.parking_fee_chf),
    },
    stops: wire.stops.map(stop),
    board: board(wire.board),
    flatPrice: figure(wire.flat_price_chf),
    referenceDayId: wire.reference_day_id,
    extraDays: wire.extra_days.map((extra) => ({
      id: extra.id,
      kind: extra.kind,
      labelKey: extra.label_key,
    })),
  };
}

function city(wire: Wire['City']): PlayCityRecord {
  return {
    hubs: wire.hubs.map((hub) => ({ id: hub.id, name: hub.name, lat: hub.lat, lon: hub.lon })),
    stations: wire.stations.map((station) => ({
      id: station.id,
      lat: station.lat,
      lon: station.lon,
      capacity: figure(station.capacity),
      seededStock: figure(station.seeded_stock),
    })),
    lines: wire.lines.map((line) => ({
      originHub: line.origin_hub,
      destinationHub: line.destination_hub,
    })),
  };
}

function byMode(wire: Wire['ByMode']): ByMode {
  return { ptBike: figure(wire.pt_bike), ptOnly: figure(wire.pt_only), car: figure(wire.car) };
}

function day(wire: Wire['Day']): PlayDayCompareRecord {
  const more = wire.more_bikes ?? null;
  return {
    kind: wire.kind,
    flatDayId: wire.flat_day_id ?? null,
    totals: {
      shareOf100: byMode(wire.totals.share_of_100),
      ridersOf100: figure(wire.totals.riders_of_100),
      tillChf: figure(wire.totals.till_chf),
      travellers: byMode(wire.totals.travellers),
      stepsPresent: wire.totals.steps_present,
      netChangeVsFlat: byMode(wire.totals.net_change_vs_flat),
      meanBikePriceChf: figure(wire.totals.mean_bike_price_chf),
    },
    moreBikes: more === null ? null : { added: figure(more.added), notFit: figure(more.not_fit) },
    steps: wire.steps.map((step) =>
      step === null
        ? null
        : {
            time: step.time,
            ridersOf100: figure(step.riders_of_100),
            demandLevel: step.demand_level,
            stationsEmptyStart: figure(step.stations_empty_start),
            stationsFullStart: figure(step.stations_full_start),
            stationsEmptyEnd: figure(step.stations_empty_end),
            stationsFullEnd: figure(step.stations_full_end),
            travellers: byMode(step.travellers),
            tillChf: figure(step.till_chf),
          },
    ),
  };
}

function days(wire: Wire['Days']): PlayDays<PlayDayCompareRecord> {
  return {
    days: Object.fromEntries(Object.entries(wire.days).map(([id, item]) => [id, day(item)])),
  };
}

function dayPair(wire: Wire['DayPair']): DayPair {
  return {
    originHub: wire.origin_hub,
    destinationHub: wire.destination_hub,
    travellers: byMode(wire.travellers),
    offers: wire.offers.map((item) => ({
      arcId: item.arc_id,
      status: item.status,
      bikePrice: figure(item.bike_price_chf),
    })),
  };
}

/** A `day-{id}.json`, the flat day's `day-flat.json` included. */
function dayFile(wire: Wire['DayFile']): PlayDayFileRecord {
  return {
    steps: wire.steps.map((step) =>
      step === null
        ? null
        : {
            time: step.time,
            stationsEnd: step.stations_end.map((item) => ({
              id: item.id,
              bikes: figure(item.bikes),
            })),
            pairs: step.pairs.map(dayPair),
          },
    ),
  };
}

function otherOption(wire: Wire['OtherOption']): OtherOption {
  return { arcId: wire.arc_id, minutes: figure(wire.minutes), costChf: figure(wire.cost_chf) };
}

function offer(wire: Wire['PairOffer']): PairOffer {
  return {
    arcId: wire.arc_id,
    tripKey: wire.trip_key,
    status: wire.status,
    bestOther: wire.best_other,
    bikePrice: figure(wire.bike_price_chf),
    minutes: figure(wire.minutes),
    minutesSaved: figure(wire.minutes_saved_vs_best_other),
    tippingPrice: figure(wire.tipping_price_chf),
  };
}

function offerRecord(wire: Wire['PairOffer']): PairOfferRecord {
  return {
    ...offer(wire),
    legs: wire.legs.map((leg) => ({
      mode: leg.mode,
      fromName: leg.from_name,
      toName: leg.to_name,
    })),
  };
}

function block<O extends PairOffer>(
  wire: Wire['PairBlock'],
  mapOffer: (item: Wire['PairOffer']) => O,
): PlayPairBlock & {
  readonly days: Readonly<Record<string, Readonly<Record<string, readonly O[]>>>>;
} {
  return {
    originHub: wire.origin_hub,
    destinationHub: wire.destination_hub,
    steps: Object.fromEntries(
      Object.entries(wire.steps).map(([time, modes]) => [
        time,
        { car: modes.car.map(otherOption), ptOnly: modes.pt_only.map(otherOption) },
      ]),
    ),
    days: Object.fromEntries(
      Object.entries(wire.days).map(([id, steps]) => [
        id,
        Object.fromEntries(
          Object.entries(steps).map(([time, item]) => [time, item.offers.map(mapOffer)]),
        ),
      ]),
    ),
  };
}

/** The traveller stop's pair: its trips with their legs, and the split of its travellers. */
function travellerBlock(wire: Wire['PairBlock']): PlayPairBlockRecord {
  return {
    ...block(wire, offerRecord),
    split: Object.fromEntries(
      Object.entries(wire.days).map(([id, steps]) => [
        id,
        Object.fromEntries(
          Object.entries(steps).map(([time, item]) => [
            time,
            item.split.map((option) => ({
              arcId: option.arc_id,
              mode: option.mode,
              travellers: figure(option.travellers),
              travellersFlat: figure(option.travellers_flat),
            })),
          ]),
        ),
      ]),
    ),
  };
}

/** `pairs.json`: the worked example (S-3) and the traveller stop's pair (S-5). */
function pairs(wire: Wire['Pairs']): PlayPairsRecord {
  return {
    workedExample: block(wire.worked_example, offer),
    traveller: travellerBlock(wire.traveller),
  };
}

function geometry(wire: Wire['Geometry']): PlayGeometry {
  return {
    routes: Object.fromEntries(
      Object.entries(wire.routes).map(([key, route]) => [
        key,
        {
          mode: route.mode,
          polyline: route.polyline.map(([lat, lon]) => [lat, lon] as const),
        },
      ]),
    ),
  };
}

type WireWhoPaysDay = Wire['WhoPays']['days'][string];

function whoPaysDay(wire: WireWhoPaysDay): WhoPaysDay {
  if ('not_separable' in wire && wire.not_separable === true) return { kind: 'not_separable' };
  const hubs = wire as Readonly<Record<string, Wire['HubPays']>>;
  return {
    kind: 'hubs',
    hubs: mapValues(hubs, (hub) => ({
      name: hub.name,
      meanDiffVsFlatChf: figure(hub.mean_diff_vs_flat_chf),
      payMore: figure(hub.pay_more),
      payLess: figure(hub.pay_less),
    })),
  };
}

/** `who-pays.json`: per day id, its hubs or not separable (S-7). */
function whoPays(wire: Wire['WhoPays']): PlayWhoPays {
  return { days: mapValues(wire.days, whoPaysDay) };
}

/**
 * The Play bundle as static files on the site's own origin (PI-1: never `/api`). Every document
 * is checked against `contracts/play-bundle.schema.json` before it is mapped; an HTTP error, a
 * network error or a refused document is a `PlayLoadFailed` naming the file.
 */
export class HttpPlayBundleSource implements PlayBundleSource {
  private readonly fetch: typeof fetch;

  private readonly root: string;

  /** `base` is the path the site is served under (`/` at a domain root); the bundles sit below it. */
  constructor(fetchImpl: typeof fetch, base = '/') {
    this.fetch = fetchImpl;
    this.root = sitePath(base, PLAY_ROOT);
  }

  private async read<K extends keyof Roots>(
    path: string,
    file: string,
    kind: K,
  ): Promise<Roots[K]> {
    let response: Response;
    try {
      response = await this.fetch(path);
    } catch (error) {
      throw new PlayLoadFailed(file, error instanceof Error ? error.message : String(error));
    }
    if (!response.ok) {
      throw new PlayLoadFailed(file, `HTTP ${String(response.status)}`);
    }
    const text = await response.text().catch((error: unknown) => {
      throw new PlayLoadFailed(file, error instanceof Error ? error.message : String(error));
    });
    try {
      return parseDocument(schema(), kind, text);
    } catch (error) {
      if (error instanceof DocumentRefused || error instanceof SyntaxError) {
        throw new PlayLoadFailed(file, error.message);
      }
      throw error;
    }
  }

  private file<K extends keyof Roots>(bundleId: string, file: string, kind: K): Promise<Roots[K]> {
    return this.read(`${this.root}/${encodeURIComponent(bundleId)}/${file}`, file, kind);
  }

  async loadIndex(): Promise<PlayIndex> {
    const wire = await this.read(`${this.root}/index.json`, 'index.json', 'index.json');
    return {
      bundles: wire.bundles.map((entry) => ({
        id: entry.id,
        data: entry.data,
        exportedAt: entry.exported_at,
        scenario: entry.scenario,
        pairsWith: entry.pairs_with,
        boardHash: entry.board_hash,
      })),
      defaultId: wire.default,
    };
  }

  async loadCore(bundleId: string): Promise<PlayCoreFiles> {
    // Started in this order, read side by side.
    const [manifestWire, cityWire, daysWire, flatWire] = await Promise.all([
      this.file(bundleId, 'manifest.json', 'manifest.json'),
      this.file(bundleId, 'city.json', 'city.json'),
      this.file(bundleId, 'days.json', 'days.json'),
      this.file(bundleId, 'day-flat.json', 'day.json'),
    ]);
    return {
      manifest: manifest(manifestWire),
      city: city(cityWire),
      days: days(daysWire),
      dayFlat: dayFile(flatWire),
    };
  }

  async loadFile(bundleId: string, name: PlayFileName): Promise<PlayLazyFile> {
    if (name === 'pairs.json') {
      return { name, pairs: pairs(await this.file(bundleId, name, 'pairs.json')) };
    }
    if (name === 'geometry.json') {
      return { name, geometry: geometry(await this.file(bundleId, name, 'geometry.json')) };
    }
    if (name === 'who-pays.json') {
      return { name, whoPays: whoPays(await this.file(bundleId, name, 'who-pays.json')) };
    }
    return { name, day: dayFile(await this.file(bundleId, name, 'day.json')) };
  }
}
