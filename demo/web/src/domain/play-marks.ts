// What S-5's map draws of a step of a day file: the marks of its travellers (one mark = 10), the
// station gauges at its end, a station's stock so far and a line's figures. The marks are the
// demonstrator's drawing of each step's per-pair totals, not tracked travellers; every number
// is read from the day file, and a missing step keeps the last stock, never a 0 (PI-5).
import type {
  ByMode,
  DayOffer,
  DayPair,
  PlayCity,
  PlayCityRecord,
  PlayDayFileRecord,
  PlayDayFileStepRecord,
  PlayHub,
} from './play-bundle';

export interface StationPlace {
  /** The name of the hub nearest to the station. */
  readonly hub: string;
  /** The station's rank among the stations nearest to that hub, in the city's order, from 1. */
  readonly n: number;
  /** How many stations are nearest to that hub. */
  readonly of: number;
}

const RADIANS = Math.PI / 180;

function nearestHub(city: PlayCity, point: { lat: number; lon: number }): PlayHub | null {
  let best: PlayHub | null = null;
  let least = Infinity;
  for (const hub of city.hubs) {
    const dx = (hub.lon - point.lon) * Math.cos(point.lat * RADIANS);
    const dy = hub.lat - point.lat;
    const distance = dx * dx + dy * dy;
    if (distance < least) {
      least = distance;
      best = hub;
    }
  }
  return best;
}

/**
 * Where a station is, in words a visitor can read: the bundle gives a station an id and a
 * position, no name, so the demonstrator names it by the hub nearest to it. `null` for an
 * unknown station or a city without hubs.
 */
export function stationPlace(city: PlayCity, stationId: string): StationPlace | null {
  const station = city.stations.find((item) => item.id === stationId);
  const hub = station === undefined ? null : nearestHub(city, station);
  if (station === undefined || hub === null) return null;
  const sameHub = city.stations.filter((item) => nearestHub(city, item)?.id === hub.id);
  return { hub: hub.name, n: sameHub.indexOf(station) + 1, of: sameHub.length };
}

export type Mode = keyof ByMode;

/** The modes in the legend's order. */
export const MODES: readonly Mode[] = ['ptBike', 'ptOnly', 'car'];

/** Travellers one mark stands for (UX-SPEC § S-5). */
export const TRAVELLERS_PER_MARK = 10;

/** Round half up of travellers ÷ 10, at least one mark for a flow; none for none or a gap. */
export function markCount(travellers: number | null): number {
  if (travellers === null || travellers <= 0) return 0;
  return Math.max(1, Math.floor(travellers / TRAVELLERS_PER_MARK + 0.5));
}

export interface Mark {
  readonly mode: Mode;
  readonly origin: string;
  readonly destination: string;
  readonly lat: number;
  readonly lon: number;
}

/**
 * The marks of a step at `fraction` (0 … 1) of it: the k-th of the n marks of a pair and mode
 * sits at (k + fraction) / n of the straight way from its origin hub to its destination hub.
 */
export function marksFor(
  step: PlayDayFileStepRecord | null,
  hubs: readonly PlayHub[],
  fraction: number,
): Mark[] {
  if (step === null) return [];
  const byId = new Map(hubs.map((hub) => [hub.id, hub]));
  return step.pairs.flatMap((pair) => {
    const origin = byId.get(pair.originHub);
    const destination = byId.get(pair.destinationHub);
    if (origin === undefined || destination === undefined) return [];
    return MODES.flatMap((mode) => {
      const n = markCount(pair.travellers[mode].value);
      return Array.from({ length: n }, (_, k) => {
        const along = (k + fraction) / n;
        return {
          mode,
          origin: pair.originHub,
          destination: pair.destinationHub,
          lat: origin.lat + (destination.lat - origin.lat) * along,
          lon: origin.lon + (destination.lon - origin.lon) * along,
        };
      });
    });
  });
}

export interface LineFlow {
  readonly origin: string;
  readonly destination: string;
  readonly mode: Mode;
  /** The marks the flow would draw: the line's thickness under reduced motion, 0 for none. */
  readonly marks: number;
}

/** Under reduced motion: each pair and mode's flow of the step, drawn as line thickness. */
export function lineFlows(step: PlayDayFileStepRecord | null): LineFlow[] {
  if (step === null) return [];
  return step.pairs.flatMap((pair) =>
    MODES.map((mode) => ({
      origin: pair.originHub,
      destination: pair.destinationHub,
      mode,
      marks: markCount(pair.travellers[mode].value),
    })),
  );
}

export type GaugeState = 'empty' | 'full' | 'other';

export interface StationStock {
  readonly id: string;
  readonly bikes: number | null;
  readonly capacity: number | null;
  readonly state: GaugeState;
}

export interface StockAt {
  readonly stations: readonly StationStock[];
  /** The step on screen has no stored result: the stock shown is the last one stored. */
  readonly missing: boolean;
}

function stateOf(bikes: number | null, capacity: number | null): GaugeState {
  if (bikes === 0) return 'empty';
  if (bikes !== null && capacity !== null && bikes === capacity) return 'full';
  return 'other';
}

/**
 * Each station's gauge at the end of step `index`: its `stations_end.bikes`. A missing step keeps
 * the last stored step's stock (or the seeded stock); before the start (`index` null) the
 * seeded stock of `city.json`.
 */
export function stockAt(
  dayFile: PlayDayFileRecord,
  city: PlayCityRecord,
  index: number | null,
): StockAt {
  const missing = index !== null && (dayFile.steps[index] ?? null) === null;
  let source: PlayDayFileStepRecord | null = null;
  for (let at = index ?? -1; at >= 0 && source === null; at -= 1) {
    source = dayFile.steps[at] ?? null;
  }
  const bikes =
    source === null ? null : new Map(source.stationsEnd.map((item) => [item.id, item.bikes.value]));
  return {
    missing,
    stations: city.stations.map((station) => {
      const count = bikes === null ? station.seededStock.value : (bikes.get(station.id) ?? null);
      const capacity = station.capacity.value;
      return { id: station.id, bikes: count, capacity, state: stateOf(count, capacity) };
    }),
  };
}

/** A station's bikes at the end of each step 0 … `playedUpTo`; a missing step is a gap. */
export function stationHistory(
  dayFile: PlayDayFileRecord,
  id: string,
  playedUpTo: number | null,
): (number | null)[] {
  if (playedUpTo === null) return [];
  return dayFile.steps.slice(0, playedUpTo + 1).map((step) => {
    const found = step?.stationsEnd.find((item) => item.id === id);
    return found?.bikes.value ?? null;
  });
}

export interface ModeValues {
  readonly ptBike: number | null;
  readonly ptOnly: number | null;
  readonly car: number | null;
}

export interface LinePopover {
  /** The pair's travellers by mode at the step, each day; `null` when the day has none stored. */
  readonly yours: ModeValues | null;
  readonly flat: ModeValues | null;
  /** The visitor's day's offered bike trips of the pair at the step (the model's prices). */
  readonly offers: readonly DayOffer[];
  /** The visitor's day has no stored result for the step. */
  readonly missing: boolean;
}

function pairAt(
  dayFile: PlayDayFileRecord,
  origin: string,
  destination: string,
  index: number,
): DayPair | null {
  const step = dayFile.steps[index] ?? null;
  return (
    step?.pairs.find((item) => item.originHub === origin && item.destinationHub === destination) ??
    null
  );
}

function values(pair: DayPair | null): ModeValues | null {
  if (pair === null) return null;
  return {
    ptBike: pair.travellers.ptBike.value,
    ptOnly: pair.travellers.ptOnly.value,
    car: pair.travellers.car.value,
  };
}

/** What a line's popover states at step `index`: travellers by mode, yours and flat, and prices. */
export function linePopover(
  yours: PlayDayFileRecord,
  flat: PlayDayFileRecord,
  origin: string,
  destination: string,
  index: number | null,
): LinePopover {
  if (index === null) return { yours: null, flat: null, offers: [], missing: false };
  const mine = pairAt(yours, origin, destination, index);
  return {
    yours: values(mine),
    flat: values(pairAt(flat, origin, destination, index)),
    offers: (mine?.offers ?? []).filter((offer) => offer.status !== 'not_offered'),
    missing: (yours.steps[index] ?? null) === null,
  };
}
