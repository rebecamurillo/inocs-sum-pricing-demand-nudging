// What S-5's stops read of the bundle (story p3-4): the traveller stop's menu for the visitor's
// day, the pick's consequence, R-1, the same trip at the other steps (D-2), R-3 and R-4. Every
// value is read from `pairs.json` and the manifest's stops; the sums the demonstrator makes (a
// trip in all, the car's cost) are named so. Text-free: presentation fills its keys with these.
import type {
  Figure,
  OfferLeg,
  OtherOption,
  PairModes,
  PairOfferRecord,
  PlayCityFigures,
  PlayPairsRecord,
  PlayStop,
  PlayStopRecord,
  StopInputs,
} from './play-bundle';
import { demonstratorCarTripCost, reckoningPrice } from './play-city';

/** The traveller stop of the manifest, `null` when it has none; its `time` names every label. */
export function travellerStop<S extends Pick<PlayStop, 'kind'>>(manifest: {
  readonly stops: readonly S[];
}): S | null {
  return manifest.stops.find((stop) => stop.kind === 'traveller') ?? null;
}

export type OtherMode = 'pt_only' | 'car';

/** "Up to CHF {p} this trip still beats {other}": only with a stated tipping price (AC8). */
export interface Beats {
  readonly price: number;
  readonly other: OtherMode;
}

export interface MenuOffer extends PairOfferRecord {
  readonly beats: Beats | null;
}

export type Menu =
  | { readonly kind: 'menu'; readonly time: string; readonly offers: readonly MenuOffer[] }
  /** The step is stored but no bike trip carried a traveller of the pair (AC7). */
  | { readonly kind: 'no-offer'; readonly time: string }
  /** No stored result for the step in the visitor's day (AC7). */
  | { readonly kind: 'missing'; readonly time: string };

function offersAt(
  pairs: PlayPairsRecord,
  dayId: string | null,
  time: string,
): readonly PairOfferRecord[] | null {
  const { days } = pairs.traveller;
  const day = dayId !== null && Object.hasOwn(days, dayId) ? days[dayId] : undefined;
  if (day === undefined || !Object.hasOwn(day, time)) return null;
  return day[time] ?? null;
}

/** The menu the model wrote for the visitor's day at `time`: its carried offers only (BR-7). */
export function menuAt(pairs: PlayPairsRecord, dayId: string, time: string): Menu {
  const offers = offersAt(pairs, dayId, time);
  if (offers === null) return { kind: 'missing', time };
  const carried = offers.filter((offer) => offer.status === 'carried');
  if (carried.length === 0) return { kind: 'no-offer', time };
  return {
    kind: 'menu',
    time,
    offers: carried.map((offer) => {
      const price = reckoningPrice(offer);
      return {
        ...offer,
        beats:
          price === null || offer.bestOther === null ? null : { price, other: offer.bestOther },
      };
    }),
  };
}

/** The carried offer of the menu the stored pick names, else `null`. */
export function pickedOffer(menu: Menu, tripKey: string | null): MenuOffer | null {
  if (menu.kind !== 'menu' || tripKey === null) return null;
  return menu.offers.find((offer) => offer.tripKey === tripKey) ?? null;
}

/**
 * The stored pick of a traveller who declines the bike (GAME-DESIGN § 2 M-3): public transport
 * alone or the car. A trip key is built from its legs (`MODE:from>to|…`), so it never reads so.
 */
export const DECLINED_PICK: Readonly<Record<OtherMode, string>> = {
  pt_only: 'mode:pt_only',
  car: 'mode:car',
};

/** The mode a stored pick declines the bike for, else `null` (a trip key, or no pick). */
export function declinedMode(pick: string | null): OtherMode | null {
  if (pick === DECLINED_PICK.pt_only) return 'pt_only';
  if (pick === DECLINED_PICK.car) return 'car';
  return null;
}

/** What the traveller took at the stop: a bike trip of the menu, another mode, or nothing yet. */
export type StopPick =
  | { readonly kind: 'bike'; readonly offer: MenuOffer }
  | { readonly kind: 'declined'; readonly mode: OtherMode }
  | null;

/** The stored pick read against the menu; another mode can be taken only beside a menu. */
export function stopPick(menu: Menu, pick: string | null): StopPick {
  if (menu.kind !== 'menu') return null;
  const mode = declinedMode(pick);
  if (mode !== null) return { kind: 'declined', mode };
  const offer = pickedOffer(menu, pick);
  return offer === null ? null : { kind: 'bike', offer };
}

export type LegWords = Readonly<Record<'BICYCLE' | 'BUS' | 'TRAM' | 'RAIL', string>>;

function legWord(mode: string, words: LegWords): string {
  if (Object.hasOwn(words, mode)) return words[mode as keyof LegWords];
  const lower = mode.toLowerCase();
  return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
}

/** A trip's name from its legs' modes, joined by " → " (the bundle holds no line numbers). */
export function tripName(legs: readonly OfferLeg[], words: LegWords): string {
  return legs.map((leg) => legWord(leg.mode, words)).join(' → ');
}

const CENTS = 100;
const cents = (value: number) => Math.round(value * CENTS) / CENTS;

function fastest(options: readonly OtherOption[]): OtherOption | null {
  const timed = options.filter((item) => item.minutes.value !== null);
  const sorted = [...timed].sort((a, b) => (a.minutes.value ?? 0) - (b.minutes.value ?? 0));
  return sorted[0] ?? null;
}

export interface Consequence {
  /** The fastest public transport alone at the step, with its own fare. */
  readonly ptOnly: OtherOption | null;
  readonly car: { readonly option: OtherOption; readonly cost: Figure } | null;
  /**
   * The ticket of a bike + public transport trip: the bundle's integrated fare when it has one
   * (scenario 2), else the fare of public transport alone.
   */
  readonly fare: number | null;
  /** The demonstrator's sum: the bike price + the ticket. */
  readonly total: number | null;
  /** The same trip at the flat price: the flat price + the ticket. */
  readonly flatTotal: number | null;
  /** The bike price − the flat price. */
  readonly difference: number | null;
}

/** The integrated fare of the bundle's city, `null` when it has none. */
export function integratedFare(figures: Pick<PlayCityFigures, 'ptFareIntermodal'>): number | null {
  return figures.ptFareIntermodal?.value ?? null;
}

/**
 * What the pick costs and takes, against public transport alone and the car (AC10).
 * `integrated` is the bundle's integrated fare (`integratedFare`), `null` without one.
 */
export function consequence(
  offer: Pick<PairOfferRecord, 'bikePrice'>,
  modes: PairModes | undefined,
  parkingFee: Figure | undefined,
  flatPrice: number | null,
  integrated: number | null = null,
): Consequence {
  const ptOnly = modes === undefined ? null : fastest(modes.ptOnly);
  const car = modes === undefined ? null : fastest(modes.car);
  const fare = integrated ?? ptOnly?.costChf.value ?? null;
  const bike = offer.bikePrice.value;
  return {
    ptOnly,
    car: car === null ? null : { option: car, cost: demonstratorCarTripCost(car, parkingFee) },
    fare,
    total: bike === null || fare === null ? null : cents(bike + fare),
    flatTotal: flatPrice === null || fare === null ? null : cents(flatPrice + fare),
    difference: bike === null || flatPrice === null ? null : cents(bike - flatPrice),
  };
}

/** The other options of the traveller's pair at `time`. */
export function modesAt(pairs: PlayPairsRecord, time: string): PairModes | undefined {
  const { steps } = pairs.traveller;
  return Object.hasOwn(steps, time) ? steps[time] : undefined;
}

/** {N}: the simulated travellers of the pair at the step, every option added; `null` on a gap. */
export function simulatedTravellers(
  pairs: PlayPairsRecord,
  dayId: string,
  time: string,
): Figure | null {
  const { split } = pairs.traveller;
  const day = Object.hasOwn(split, dayId) ? split[dayId] : undefined;
  const options = day !== undefined && Object.hasOwn(day, time) ? (day[time] ?? []) : [];
  const first = options[0];
  if (first === undefined) return null;
  const values = options.map((option) => option.travellers.value);
  const value = values.every((item) => item !== null)
    ? values.reduce<number>((total, item) => total + item, 0)
    : null;
  return { ...first.travellers, value };
}

export interface SplitByMode {
  readonly ptBike: number;
  readonly ptOnly: number;
  readonly car: number;
  /** A figure of the split, for its producer's pill. */
  readonly figure: Figure;
}

/**
 * The simulated travellers of the pair at the step by what they took, each mode's options added;
 * `null` when the split is not stored or holds a gap.
 */
export function splitByMode(
  pairs: PlayPairsRecord,
  dayId: string,
  time: string,
): SplitByMode | null {
  const { split } = pairs.traveller;
  const day = Object.hasOwn(split, dayId) ? split[dayId] : undefined;
  const options = day !== undefined && Object.hasOwn(day, time) ? (day[time] ?? []) : [];
  const first = options[0];
  if (first === undefined || options.some((option) => option.travellers.value === null)) {
    return null;
  }
  const of = (mode: 'pt_bike' | 'pt_only' | 'car') =>
    options
      .filter((option) => option.mode === mode)
      .reduce((total, option) => total + (option.travellers.value ?? 0), 0);
  return { ptBike: of('pt_bike'), ptOnly: of('pt_only'), car: of('car'), figure: first.travellers };
}

export type R1 =
  | { readonly kind: 'skipped'; readonly reason: 'no-offer' | 'missing' }
  | {
      readonly kind: 'default' | 'flat-loss';
      /**
       * Whole minutes the trip saves against `other`; `null` when it saves none at that
       * precision, so that no sentence says "saves 0 minutes".
       */
      readonly minutes: number | null;
      readonly other: OtherMode | null;
      /** The model's tipping price, when it states one. */
      readonly worth: number | null;
      readonly price: number | null;
      /** The bike prices offered at the step, lowest and highest. */
      readonly lo: number | null;
      readonly hi: number | null;
    };

/**
 * R-1 of the pick: the flat-loss variant when the same trip, on the visitor's flat day at that
 * step, was offered and carried nobody (AC11); else the default (AC13). Its {other} is then the
 * flat-day offer's `best_other`.
 */
export function r1(
  offer: MenuOffer | null,
  menu: Menu,
  pairs: PlayPairsRecord,
  flatDayId: string | null,
  inputs: StopInputs | undefined,
): R1 {
  if (menu.kind !== 'menu' || offer === null) {
    return { kind: 'skipped', reason: menu.kind === 'missing' ? 'missing' : 'no-offer' };
  }
  const flatOffer =
    offersAt(pairs, flatDayId, menu.time)?.find((item) => item.tripKey === offer.tripKey) ?? null;
  const flatLoss = flatOffer?.status === 'offered_nobody';
  const saved = offer.minutesSaved.value;
  return {
    kind: flatLoss ? 'flat-loss' : 'default',
    minutes: saved === null || Math.round(saved) <= 0 ? null : Math.round(saved),
    other: flatLoss ? (flatOffer.bestOther ?? offer.bestOther) : offer.bestOther,
    worth: reckoningPrice(offer),
    price: offer.bikePrice.value,
    lo: inputs?.bikePriceMin?.value ?? null,
    hi: inputs?.bikePriceMax?.value ?? null,
  };
}

/**
 * Whether the stored prices of several trips follow what each trip is worth to its traveller: at
 * least two trips with a price and a tipping price above zero, never a lower price for a higher
 * tipping price, and at least one higher price. Only then may a screen say that prices follow
 * what trips save (review finding G3: the sample's prices do not).
 */
export function pricesFollowSavings(
  offers: readonly Pick<PairOfferRecord, 'bikePrice' | 'tippingPrice'>[],
): boolean {
  const reckoned = offers
    .flatMap((offer) => {
      const price = offer.bikePrice.value;
      const worth = offer.tippingPrice.value;
      return price === null || worth === null || worth <= 0 ? [] : [{ price, worth }];
    })
    .sort((a, b) => a.worth - b.worth);
  if (reckoned.length < 2) return false;
  let rises = false;
  for (let at = 1; at < reckoned.length; at += 1) {
    const before = reckoned[at - 1];
    const here = reckoned[at];
    if (before === undefined || here === undefined || here.price < before.price) return false;
    if (here.price > before.price) rises = true;
  }
  return rises;
}

export interface SameTrip {
  readonly time: string;
  /** Its bike price at that step, `null` where the trip is not offered (AC12). */
  readonly price: Figure | null;
}

/** D-2: the picked trip (same `trip_key`) at each other step of the visitor's day. */
export function sameTripAt(
  pairs: PlayPairsRecord,
  dayId: string,
  tripKey: string,
  steps: readonly string[],
  except: string,
): SameTrip[] {
  return steps
    .filter((time) => time !== except)
    .map((time) => {
      const found = offersAt(pairs, dayId, time)?.find(
        (item) => item.tripKey === tripKey && item.status !== 'not_offered',
      );
      return { time, price: found?.bikePrice ?? null };
    });
}

export interface R3 {
  /** The trip's price here against the traveller stop's; `null` without a carried offer here. */
  readonly price:
    | { readonly kind: 'same'; readonly price: number }
    | { readonly kind: 'different'; readonly now: number; readonly then: number }
    | null;
  /** Stations short of bikes at the traveller stop's step. */
  readonly k: number | null;
  /** The quiet step's demand is below the traveller step's. */
  readonly fewer: boolean;
}

function carriedPrice(
  pairs: PlayPairsRecord,
  dayId: string,
  tripKey: string,
  time: string,
): number | null {
  const found = offersAt(pairs, dayId, time)?.find(
    (item) => item.tripKey === tripKey && item.status === 'carried',
  );
  return found?.bikePrice.value ?? null;
}

/**
 * R-3 at the quiet stop: the picked trip's price there and at the traveller stop, counted only
 * where it is carried (AC14), compared at display precision; {k} from the stop's inputs.
 */
export function r3(
  pairs: PlayPairsRecord,
  dayId: string,
  tripKey: string | null,
  quietTime: string,
  travellerTime: string,
  inputs: StopInputs | undefined,
  quietDemand: number | null,
  travellerDemand: number | null,
): R3 {
  const now = tripKey === null ? null : carriedPrice(pairs, dayId, tripKey, quietTime);
  const then = tripKey === null ? null : carriedPrice(pairs, dayId, tripKey, travellerTime);
  const price =
    now === null || then === null
      ? null
      : cents(now) === cents(then)
        ? { kind: 'same' as const, price: now }
        : { kind: 'different' as const, now, then };
  return {
    price,
    k: inputs?.stationsShortAtTraveller?.value ?? null,
    fewer: quietDemand !== null && travellerDemand !== null && quietDemand < travellerDemand,
  };
}

export type R4 =
  | {
      readonly kind: 'full';
      readonly k: number;
      readonly k0: number;
      readonly ringed: readonly string[];
    }
  /** Only the flat day's {k0} is a gap: R-4 without its flat-day clause, no no-result line. */
  | { readonly kind: 'no-k0'; readonly k: number; readonly ringed: readonly string[] }
  /** The visitor's {k} is a gap: R-4 is the no-stored-result sentence (AC17). */
  | { readonly kind: 'missing'; readonly ringed: readonly string[] };

function shortStart(stop: PlayStopRecord, dayId: string | null): number | null {
  if (dayId === null || !Object.hasOwn(stop.inputs, dayId)) return null;
  return stop.inputs[dayId]?.stationsShortStart?.value ?? null;
}

/** R-4 at the evening stop: {k} under the visitor's day, {k0} under its `flat_day_id` (AC15). */
export function r4(stop: PlayStopRecord, dayId: string, flatDayId: string | null): R4 {
  const ringed = Object.hasOwn(stop.stations, dayId)
    ? (stop.stations[dayId] ?? []).map((station) => station.id)
    : [];
  const k = shortStart(stop, dayId);
  const k0 = shortStart(stop, flatDayId);
  if (k === null) return { kind: 'missing', ringed };
  if (k0 === null) return { kind: 'no-k0', k, ringed };
  return { kind: 'full', k, k0, ringed };
}

export type PickLabel =
  | { readonly kind: 'none' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'picked'; readonly offer: MenuOffer }
  /** The traveller declined the bike for another mode. */
  | { readonly kind: 'declined'; readonly mode: OtherMode };

/**
 * The ticket's pick line: the picked trip, the mode taken instead of the bike, "—" before the
 * pick, or the skipped pick (AC7).
 */
export function pickLabel(menu: Menu, tripKey: string | null): PickLabel {
  if (menu.kind !== 'menu') return { kind: 'skipped' };
  const pick = stopPick(menu, tripKey);
  if (pick === null) return { kind: 'none' };
  return pick.kind === 'bike'
    ? { kind: 'picked', offer: pick.offer }
    : { kind: 'declined', mode: pick.mode };
}
