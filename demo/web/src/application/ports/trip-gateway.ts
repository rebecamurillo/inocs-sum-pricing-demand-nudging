import type { GeoPoint } from '../../domain/map';
import type { PlaceLine, RouteOptionList, TripDayQuote, TripQuote } from '../../domain/traveller';

export interface TripGateway {
  /** The stop and bike-station names of an instance version that match `text`, at most 10. */
  placeNames(instanceVersionId: string, text: string): Promise<PlaceLine[]>;
  /**
   * A trip quoted from stored data. `period` names the slot (its `HHMM`, or the hour cell's legacy
   * key `mon-HH`); null leaves the slot to the API. At least one point must be set.
   */
  quote(
    pricingVersionId: string,
    period: string | null,
    from: GeoPoint | null,
    to: GeoPoint | null,
  ): Promise<TripQuote>;
  /**
   * The trip's price at every slot of a pricing version, read from stored data in one request
   * (`/trip-quotes/day`). At least one point must be set.
   */
  quoteDay(
    pricingVersionId: string,
    from: GeoPoint | null,
    to: GeoPoint | null,
  ): Promise<TripDayQuote>;
  /** The stored options of one hub pair of a pricing version's slot, with their legs and geometry. */
  routeOptions(
    pricingVersionId: string,
    period: string | null,
    originHubId: string,
    destinationHubId: string,
  ): Promise<RouteOptionList>;
}
