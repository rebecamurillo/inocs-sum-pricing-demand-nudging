// What S-3 and S-4 read of the bundle: the flat day's facts, the stations' states at a step, the
// worked example. Every figure is read from the bundle; the one sum the demonstrator makes (the
// car's cost of a trip) is named so. A missing step is `null`, never 0 (PI-5).
import type {
  ByMode,
  Figure,
  OtherOption,
  PairOffer,
  PlayCity,
  PlayDayFigures,
  PlayDayFile,
  PlayDays,
  PlayManifest,
  PlayPairs,
  PlayStop,
} from './play-bundle';

export function travellerStop(manifest: Pick<PlayManifest, 'stops'>): PlayStop | null {
  return manifest.stops.find((stop) => stop.kind === 'traveller') ?? null;
}

/** The index of a step time in `manifest.steps`, `null` when the manifest has no such step. */
export function stepIndex(manifest: Pick<PlayManifest, 'steps'>, time: string): number | null {
  const at = manifest.steps.indexOf(time);
  return at === -1 ? null : at;
}

/** The flat day the reference day is compared with, else the bundle's first flat day. */
export function flatDayIdOf(days: PlayDays, referenceDayId: string): string | null {
  const reference = Object.hasOwn(days.days, referenceDayId)
    ? days.days[referenceDayId]
    : undefined;
  if (reference?.flatDayId != null) return reference.flatDayId;
  return Object.entries(days.days).find(([, day]) => day.kind === 'flat')?.[0] ?? null;
}

function sum(figures: readonly Figure[], into: Figure): Figure {
  const values = figures.map((figure) => figure.value);
  const value = values.every((item) => item !== null)
    ? values.reduce<number>((total, item) => total + item, 0)
    : null;
  return { ...into, value };
}

/** Stations empty or full at one moment of one step: the simulation's two counts, added. */
export interface StationsAt {
  readonly time: string;
  readonly emptyOrFull: Figure;
}

export interface FlatDayFacts {
  readonly dayId: string;
  readonly shares: ByMode;
  readonly ridersOf100: Figure;
  readonly till: Figure;
  /** Every traveller of the day, all modes. */
  readonly travellers: Figure;
  /** At the end of the traveller stop's step. */
  readonly atTraveller: StationsAt | null;
  /** At the start of the day's first step. */
  readonly atStart: StationsAt | null;
  /** At the end of the evening stop's step. */
  readonly atEvening: StationsAt | null;
  /** The traveller stop's step has the day's highest demand. */
  readonly busiest: boolean;
  /** The demand level of each manifest step, `null` for a missing step. */
  readonly demand: readonly (number | null)[];
}

function atStopEnd(
  day: PlayDayFigures,
  manifest: Pick<PlayManifest, 'steps'>,
  stop: PlayStop | undefined,
): StationsAt | null {
  if (stop === undefined) return null;
  const at = stepIndex(manifest, stop.time);
  const step = at === null ? null : (day.steps[at] ?? null);
  if (step === null) return null;
  return {
    time: stop.time,
    emptyOrFull: sum([step.stationsEmptyEnd, step.stationsFullEnd], step.stationsEmptyEnd),
  };
}

/** The flat day's facts S-3 and S-4 state, or `null` when the bundle has no flat day. */
export function flatDayFacts(
  days: PlayDays<PlayDayFigures>,
  manifest: Pick<PlayManifest, 'steps' | 'stops' | 'referenceDayId'>,
): FlatDayFacts | null {
  const dayId = flatDayIdOf(days, manifest.referenceDayId);
  // `flat_day_id` names any string; only a day the bundle holds is read.
  const day = dayId === null || !Object.hasOwn(days.days, dayId) ? undefined : days.days[dayId];
  if (dayId === null || day === undefined) return null;
  const traveller = manifest.stops.find((stop) => stop.kind === 'traveller');
  const evening = manifest.stops.find((stop) => stop.kind === 'evening');
  const first = manifest.steps
    .map((time, at) => ({ time, step: day.steps[at] ?? null }))
    .find(({ step }) => step !== null);
  const demand = manifest.steps.map((_, at) => day.steps[at]?.demandLevel ?? null);
  const atTraveller = atStopEnd(day, manifest, traveller);
  const travellerAt = traveller === undefined ? null : stepIndex(manifest, traveller.time);
  const travellerDemand = travellerAt === null ? null : (demand[travellerAt] ?? null);
  const highest = Math.max(...demand.filter((item) => item !== null));
  const { travellers } = day.totals;
  return {
    dayId,
    shares: day.totals.shareOf100,
    ridersOf100: day.totals.ridersOf100,
    till: day.totals.tillChf,
    travellers: sum([travellers.ptBike, travellers.ptOnly, travellers.car], travellers.ptBike),
    atTraveller,
    atStart:
      first?.step == null
        ? null
        : {
            time: first.time,
            emptyOrFull: sum(
              [first.step.stationsEmptyStart, first.step.stationsFullStart],
              first.step.stationsEmptyStart,
            ),
          },
    atEvening: atStopEnd(day, manifest, evening),
    busiest: travellerDemand !== null && travellerDemand === highest,
    demand,
  };
}

export interface StationStates {
  readonly empty: readonly string[];
  readonly full: readonly string[];
  readonly other: readonly string[];
}

/**
 * Each station of the city at the end of step `at` of a day file: empty at 0 bikes, full at its
 * capacity, other otherwise. `null` for a missing step (no state is drawn then).
 */
export function stationStates(
  city: PlayCity,
  dayFile: PlayDayFile,
  at: number | null,
): StationStates | null {
  const step = at === null ? null : (dayFile.steps[at] ?? null);
  if (step === null) return null;
  const bikes = new Map(step.stationsEnd.map((item) => [item.id, item.bikes.value]));
  const states: { empty: string[]; full: string[]; other: string[] } = {
    empty: [],
    full: [],
    other: [],
  };
  for (const station of city.stations) {
    const count = bikes.get(station.id) ?? null;
    if (count === 0) states.empty.push(station.id);
    else if (count !== null && count === station.capacity.value) states.full.push(station.id);
    else states.other.push(station.id);
  }
  return states;
}

const CENTS = 100;

/**
 * The demonstrator's arithmetic for a car trip: the fuel cost the model uses plus the day's
 * parking fee (the export stores them apart; the API's `option_price` adds them the same way).
 */
export function demonstratorCarTripCost(car: OtherOption, parkingFee: Figure | undefined): Figure {
  const fuel = car.costChf.value;
  const fee = parkingFee?.value ?? null;
  return {
    value: fuel === null || fee === null ? null : Math.round((fuel + fee) * CENTS) / CENTS,
    producer: 'demonstrator',
    rule: null,
  };
}

function fastest(options: readonly OtherOption[]): OtherOption | null {
  const timed = options.filter((item) => item.minutes.value !== null);
  const sorted = [...timed].sort((a, b) => (a.minutes.value ?? 0) - (b.minutes.value ?? 0));
  return sorted[0] ?? options[0] ?? null;
}

export interface WorkedExample {
  readonly originHub: string;
  readonly destinationHub: string;
  readonly time: string;
  readonly car: { readonly option: OtherOption; readonly cost: Figure } | null;
  readonly ptOnly: OtherOption | null;
  /** The first offered bike + public transport trip, else the first trip. */
  readonly bike: PairOffer | null;
  /** The bike trips offered to the pair at that step (D4's fact). */
  readonly bikeTrips: number;
}

/** The worked example of S-3 at the traveller stop's time on the flat day. */
export function workedExample(
  pairs: PlayPairs,
  manifest: Pick<PlayManifest, 'stops'>,
  flatDayId: string | null,
  parkingFee: Figure | undefined,
): WorkedExample | null {
  const stop = travellerStop(manifest);
  const block = pairs.workedExample;
  if (stop === null || flatDayId === null) return null;
  const modes = Object.hasOwn(block.steps, stop.time) ? block.steps[stop.time] : undefined;
  const day = Object.hasOwn(block.days, flatDayId) ? block.days[flatDayId] : undefined;
  if (modes === undefined || day === undefined) return null;
  const offers = Object.hasOwn(day, stop.time) ? (day[stop.time] ?? []) : [];
  const offered = offers.filter((offer) => offer.status !== 'not_offered');
  const car = fastest(modes.car);
  return {
    originHub: block.originHub,
    destinationHub: block.destinationHub,
    time: stop.time,
    car: car === null ? null : { option: car, cost: demonstratorCarTripCost(car, parkingFee) },
    ptOnly: fastest(modes.ptOnly),
    bike: offered[0] ?? offers[0] ?? null,
    bikeTrips: offered.length,
  };
}

/**
 * The bike price up to which the model reckons the traveller takes the bike, or `null` when it
 * does not state one (no positive tipping price, or no other option to compare with).
 */
export function reckoningPrice(offer: PairOffer | null): number | null {
  const price = offer?.tippingPrice.value ?? null;
  if (offer === null || price === null || price <= 0 || offer.bestOther === null) return null;
  return price;
}

export type Direction = 'more' | 'same' | 'fewer';

/** P-1's answer against today's value, by the sign of the difference. */
export function p1Direction(answer: number, today: number): Direction {
  if (answer > today) return 'more';
  if (answer < today) return 'fewer';
  return 'same';
}

/**
 * The demonstrator's arithmetic for an option of D2: what a ride sold at the floor loses
 * against its cost, `null` when it loses nothing or the cost is not stored.
 */
export function demonstratorLossAtFloor(rideCost: number | null, floor: number): number | null {
  if (rideCost === null || floor >= rideCost) return null;
  return Math.round((rideCost - floor) * CENTS) / CENTS;
}
