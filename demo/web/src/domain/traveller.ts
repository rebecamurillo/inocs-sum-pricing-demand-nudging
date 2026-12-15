/** The traveller view (L-5, S-6): labels, the version list, the Leave at rows and the quote's reading. */
import type { InstanceMenuEntry } from './city-instance';
import { everyLabel } from './day-text';
import { longDate } from './l1-text';
import type { GeoPoint } from './map';
import type { RouteLegResult } from './pricing-result';
import type { PricingDay, PricingOrigin, PricingSlot, PricingVersion } from './pricing-version';
import { lastSlotNote } from './slot-selector';
import { shortDate, slotTime } from './slot-text';

export const TRAVELLER_BRIEF = {
  title: 'Traveller view',
  sentence:
    'What a traveller is offered for one trip: the options, how long they take and what they cost. The bike price comes from the pricing version chosen first.',
} as const;
export const ROW_TITLES = { version: 'Pricing version', trip: 'Trip', slot: 'Leave at' } as const;
export const TRIP_SENTENCE = 'Click the map or type a stop or station name.';
export const SWAP_LABEL = 'Swap A and B';
export const OPEN_IN_TRAVELLER_VIEW = 'Open in the traveller view';
export const RUN_A_PRICING_VERSION_FIRST = 'Run a pricing version first.';
export const CHOOSE_A_TRIP = 'Choose a trip to see its price at each time.';
export const NO_BIKE_OPTION_AT_THIS_TIME = 'no bike option at this time';
export const NOT_PRICED_IN_THIS_VERSION = 'not priced in this version';
export const CHEAPEST = 'Cheapest';
const PRICE_SENTENCE = 'Price of the trip by public transport + shared bike at each time:';

/** The wire's quoted point, as the view reads it. */
export interface QuotedPoint {
  readonly status: 'matched' | 'outside_zone' | 'no_hub_here';
  readonly hubId: string | null;
  readonly nearestStopName: string | null;
  readonly nearestHubId: string | null;
  readonly distanceFromOutlineM: number | null;
}

export type QuotedMode = 'car' | 'pt_bike' | 'pt_only';

export interface QuotedOption {
  readonly mode: QuotedMode;
  /** The option with the largest flow within its mode. */
  readonly mostTaken: boolean;
  readonly price: number;
  readonly arcId: string;
  readonly durationS: number;
  readonly transfers: number;
  readonly bikeLegs: number;
  /** Per bike ride; PT + bike only. */
  readonly bikePrice: number | null;
  readonly ptFare: number | null;
  readonly carCost: number | null;
  readonly carParkingFee: number | null;
  readonly flow: number | null;
  readonly legs: readonly RouteLegResult[];
}

export type QuoteStatus =
  | 'one_point'
  | 'outside_zone'
  | 'no_hub_here'
  | 'same_hub'
  | 'under_minimum_distance'
  | 'no_route'
  | 'removed_by_quality_check'
  | 'no_bike_option'
  | 'priced';

export interface QuotedHub {
  readonly hubId: string;
  readonly hubName: string;
}

export interface TripQuote {
  /** The slot the API answered (`HHMM`); absent when the answer does not say. */
  readonly slot?: string;
  readonly status: QuoteStatus;
  readonly originHub: QuotedHub | null;
  readonly destinationHub: QuotedHub | null;
  readonly minTripDistanceM: number | null;
  readonly noCarOption: boolean | null;
  readonly fromPoint: QuotedPoint | null;
  readonly toPoint: QuotedPoint | null;
  readonly options: readonly QuotedOption[];
}

/** A slot of the trip's day row (`/trip-quotes/day`). */
export interface DaySlotQuote {
  /** `HHMM`. */
  readonly slot: string;
  readonly isLast: boolean;
  readonly state: 'priced' | 'no_bike_option' | 'not_priced';
  /** The cheapest PT + bike option's trip price, computed by the demonstrator; null unless priced. */
  readonly price: number | null;
  readonly cheapest: boolean;
}

export type DayQuoteStatus =
  'one_point' | 'outside_zone' | 'no_hub_here' | 'same_hub' | 'under_minimum_distance' | 'hub_pair';

/** A trip's price at every slot of a version; `slots` is empty unless `status` is `hub_pair`. */
export interface TripDayQuote {
  readonly status: DayQuoteStatus;
  readonly date: string | null;
  readonly originHub: QuotedHub | null;
  readonly destinationHub: QuotedHub | null;
  readonly minTripDistanceM: number | null;
  readonly fromPoint: QuotedPoint | null;
  readonly toPoint: QuotedPoint | null;
  readonly slots: readonly DaySlotQuote[];
}

export interface PlaceLine {
  readonly name: string;
  readonly kind: 'stop' | 'bike_station';
  readonly hubId: string;
  readonly lat: number;
  readonly lon: number;
}

/** A finished pricing version the traveller view offers. */
export interface VersionChoice {
  /** The pricing version's id. */
  readonly id: string;
  readonly instanceVersionId: string;
  readonly instanceId: string;
  /** "Geneva 3 km v1". */
  readonly instanceVersionName: string;
  readonly number: number;
  readonly letter: string;
  /** "Geneva 3 km v1 · Version B · Incentive · Tue 11 Mar 2025". */
  readonly label: string;
  /** The version's date, `YYYY-MM-DD`; null when it has none. */
  readonly date: string | null;
  readonly origin: PricingOrigin;
  readonly day: Pick<PricingDay, 'every' | 'from' | 'to'>;
  /** The version's public transport fare, CHF. */
  readonly fare: number;
  readonly slots: readonly PricingSlot[];
}

/**
 * Every finished version of the built instance versions: the menu's order (instances as listed,
 * then versions), then letter order. Drafts, queued, running, failed and cancelled are absent;
 * versions set up as a day and migrated ones are both offered.
 */
export function finishedVersionChoices(
  menu: readonly InstanceMenuEntry[],
  byInstanceVersion: Readonly<Record<string, readonly PricingVersion[]>>,
): VersionChoice[] {
  return menu.flatMap((entry) =>
    entry.versions.flatMap((version) =>
      [...(byInstanceVersion[version.id] ?? [])]
        .filter((item) => item.state === 'result')
        .sort((a, b) => a.letter.localeCompare(b.letter))
        .map((item) => ({
          id: item.id,
          instanceVersionId: version.id,
          instanceId: entry.id,
          instanceVersionName: `${entry.name} v${String(version.number)}`,
          number: version.number,
          letter: item.letter,
          label: `${entry.name} v${String(version.number)} · Version ${item.letter} · ${item.name}${
            item.day.date === null ? '' : ` · ${shortDate(item.day.date)}`
          }`,
          date: item.day.date,
          origin: item.origin,
          day: { every: item.day.every, from: item.day.from, to: item.day.to },
          fare: item.goals.pt_fare_chf,
          slots: item.slots,
        })),
    ),
  );
}

export function firstFinished(choices: readonly VersionChoice[]): VersionChoice | null {
  return choices[0] ?? null;
}

export function instanceSentence(hubs: number, bikeStations: number): string {
  return `Gives the city instance (its ${String(hubs)} hubs and ${String(bikeStations)} bike stations, on the map) and the time slots that have prices.`;
}

/** "Traveller view › Version C · Tue 11 Mar 2025": the top bar names the version and its date. */
export function travellerCrumb(letter: string, date: string | null): string {
  const version = `${TRAVELLER_BRIEF.title} › Version ${letter}`;
  return date === null ? version : `${version} · ${shortDate(date)}`;
}

/** What row 3's opening sentence reads of a version. */
export interface LeaveAtVersion {
  readonly date: string | null;
  readonly origin: PricingOrigin;
  readonly day: Pick<PricingDay, 'every'>;
  readonly slots: readonly Pick<PricingSlot, 'slot' | 'isLast'>[];
}

/**
 * "Tuesday 11 March 2025 · every 1 h from 06:00 to 18:00. Price of the trip …"; a migrated
 * version opens with the earlier one-period line of ARCHITECTURE.md § 10.1 instead.
 */
export function leaveAtSentence(version: LeaveAtVersion): string {
  const first = version.slots[0]?.slot ?? '';
  const last = version.slots.at(-1)?.slot ?? first;
  if (version.origin === 'one_period') {
    return `Earlier one-period result · routes asked as arriving by ${slotTime(first)} · travellers drawn by the package. ${PRICE_SENTENCE}`;
  }
  const date = version.date === null ? '' : `${longDate(version.date)} · `;
  return `${date}every ${everyLabel(version.day.every)} from ${slotTime(first)} to ${slotTime(last)}. ${PRICE_SENTENCE}`;
}

/** The sentence under the rows: how a trip price is made, with the version's fare. */
export function tripPriceSentence(fare: number): string {
  return `Trip price = public transport fare ${fare.toFixed(2)} + the pricing model's bike price for the cheapest public transport + bike option, computed by the demonstrator.`;
}

/** One row of "Leave at". */
export interface LeaveAtRow {
  /** `HHMM`. */
  readonly slot: string;
  /** "07:00". */
  readonly time: string;
  /** "departures at 18:00 only" under the last slot of a day version; null otherwise. */
  readonly lastNote: string | null;
  /** The slot's state for the trip; null while no trip of a hub pair is quoted (times only). */
  readonly state: DaySlotQuote['state'] | null;
  /** "not priced in this version", "no bike option at this time", or null. */
  readonly note: string | null;
  readonly choosable: boolean;
  /** "2.70 CHF", "—" without a bike option, null otherwise. */
  readonly priceText: string | null;
  /** The bar's length: the price over the highest price of the row; null without a price. */
  readonly barShare: number | null;
  readonly cheapest: boolean;
}

/**
 * One row per slot of the version, in its order. `priced` holds the slots `GET …/slots` reads as
 * priced (null until read: no row can be chosen yet); a slot not priced is written so and
 * disabled. With the day row of a hub pair, each row carries its price on one scale and every
 * cheapest slot is marked; otherwise the rows show the times only.
 */
export function leaveAtRows(
  slots: readonly Pick<PricingSlot, 'slot' | 'isLast'>[],
  priced: ReadonlySet<string> | null,
  day: TripDayQuote | null,
  origin: PricingOrigin,
): LeaveAtRow[] {
  const quoted = day?.status === 'hub_pair' ? day.slots : [];
  const highest = Math.max(0, ...quoted.map((item) => item.price ?? 0));
  return slots.map((item) => {
    const found = quoted.find((slot) => slot.slot === item.slot);
    const notPriced = priced !== null && !priced.has(item.slot);
    const state: LeaveAtRow['state'] = notPriced ? 'not_priced' : (found?.state ?? null);
    const price = state === 'priced' ? (found?.price ?? null) : null;
    return {
      slot: item.slot,
      time: slotTime(item.slot),
      lastNote: item.isLast && origin !== 'one_period' ? lastSlotNote(item.slot) : null,
      state,
      note:
        state === 'not_priced'
          ? NOT_PRICED_IN_THIS_VERSION
          : state === 'no_bike_option'
            ? NO_BIKE_OPTION_AT_THIS_TIME
            : null,
      choosable: priced !== null && state !== 'not_priced',
      priceText: price !== null ? priceText(price) : state === 'no_bike_option' ? '—' : null,
      barShare: price !== null && highest > 0 ? price / highest : null,
      cheapest: state === 'priced' && found?.cheapest === true,
    };
  });
}

/**
 * The scope of a chosen slot: "Tue 11 Mar 2025 · 07:00 · Version C · prices hold until 08:00",
 * "… · departures at 18:00 only" for the last slot, and no last-slot text on a migrated version.
 */
export function slotScope(
  date: string | null,
  slot: string,
  letter: string,
  next: string | null,
  isLast: boolean,
  origin: PricingOrigin,
): string {
  const head = `${date === null ? '' : `${shortDate(date)} · `}${slotTime(slot)} · Version ${letter}`;
  if (origin === 'one_period') return head;
  if (isLast) return `${head} · ${lastSlotNote(slot)}`;
  return next === null ? head : `${head} · prices hold until ${slotTime(next)}`;
}

/** "06:00: 2.70": a card's price at the slot shown before, struck through after a slot change. */
export function struckPrice(previousSlot: string, price: number): string {
  return `${slotTime(previousSlot)}: ${price.toFixed(2)}`;
}

/** "hub H4 · Plainpalais" for a matched point; empty otherwise. */
export function pointFieldText(point: QuotedPoint | null): string {
  if (point?.status !== 'matched' || point.hubId === null) return '';
  return `hub ${point.hubId} · ${point.nearestStopName ?? ''}`;
}

export function noHubMessage(point: QuotedPoint | null): string | null {
  if (point?.status !== 'no_hub_here') return null;
  const metres = Math.round(point.distanceFromOutlineM ?? 0);
  return `No hub here: the nearest hub, ${point.nearestHubId ?? ''}, is ${String(metres)} m away. Click closer to a stop or a bike station.`;
}

export function placeLine(line: PlaceLine): string {
  const kind = line.kind === 'stop' ? 'stop' : 'bike station';
  return `${line.name} · ${kind} · hub ${line.hubId}`;
}

export type PointField = 'a' | 'b';

/** A map click sets the focused field; with none focused, A when it is empty, else B. */
export function fieldForClick(focused: PointField | null, a: GeoPoint | null): PointField {
  if (focused !== null) return focused;
  return a === null ? 'a' : 'b';
}

export function priceText(value: number): string {
  return `${value.toFixed(2)} CHF`;
}

export const OPTION_CARDS: readonly { mode: QuotedMode; icon: string; label: string }[] = [
  { mode: 'car', icon: '🚗', label: 'Car' },
  { mode: 'pt_bike', icon: '🚋+🚲', label: 'Public transport + shared bike' },
  { mode: 'pt_only', icon: '🚋', label: 'Public transport' },
];

/** The price of the `most_taken` option of each mode the quote has. */
export function cardPrices(quote: TripQuote): Map<QuotedMode, number> {
  const prices = new Map<QuotedMode, number>();
  for (const option of quote.options) {
    if (option.mostTaken) prices.set(option.mode, option.price);
  }
  return prices;
}

/** A quote as the view showed it, with what it answered for. */
export interface ShownQuote {
  readonly pricingVersionId: string;
  readonly instanceVersionId: string;
  /** The points it was asked for. */
  readonly points: string;
  /** The slot it was asked for, `HHMM`. */
  readonly slot: string | null;
  readonly quote: TripQuote;
}

/**
 * The quote to strike through once `shown` arrives: the one shown before when it was another
 * version of the same instance version, or another slot of the same version, for the same
 * points; the one already held when the same version and slot are read again; none otherwise
 * (across instance versions, or after a change of points).
 */
export function nextPrevious(
  shownBefore: ShownQuote | null,
  previous: ShownQuote | null,
  shown: ShownQuote,
): ShownQuote | null {
  if (shownBefore?.points !== shown.points) return null;
  if (shownBefore.pricingVersionId === shown.pricingVersionId) {
    return shownBefore.slot === shown.slot ? previous : shownBefore;
  }
  return shownBefore.instanceVersionId === shown.instanceVersionId ? shownBefore : null;
}

export type RouteLineKind = 'street_path' | 'timetable_shape' | 'straight_line';

/** One leg of a stored option, with the line the map draws for it. */
export interface RouteOptionLeg {
  readonly mode: string;
  readonly line: string | null;
  readonly fromPlace: string | null;
  readonly toPlace: string | null;
  readonly durationS: number;
  readonly lineKind: RouteLineKind;
  /** `[lon, lat]` positions; null when the leg has no stored geometry. */
  readonly coordinates: readonly (readonly [number, number])[] | null;
}

export interface RouteOption {
  readonly arcId: string;
  readonly mode: QuotedMode;
  readonly legs: readonly RouteOptionLeg[];
}

export interface RouteOptionList {
  /** False when the city data set has no bus shapes. */
  readonly busShapes: boolean;
  readonly items: readonly RouteOption[];
}
