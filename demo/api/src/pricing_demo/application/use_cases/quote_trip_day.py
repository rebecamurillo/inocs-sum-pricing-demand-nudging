from dataclasses import dataclass
from datetime import date

from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.ports.trip_reads import TripArea, TripReads
from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.application.use_cases.quote_trip import (
    QuotedHub,
    QuotedPoint,
    metres,
    quoted_hub,
    quoted_point,
)
from pricing_demo.domain.numbers import Number
from pricing_demo.domain.pricing_versions import PricingVersionNotFound, ResultNotFound
from pricing_demo.domain.trip_quotes import (
    DaySlotQuote,
    NoPoint,
    PairStatus,
    Point,
    PointMatch,
    cheapest_bike_option_price,
    day_row,
    haversine_m,
    match_point,
    pair_status,
    parse_point,
)


@dataclass(frozen=True)
class TripDayQuote:
    """A trip's price at every slot of a pricing version: the slot-independent status of the
    two points, the points and hubs as `/trip-quotes` quotes them, and, for a hub pair, every
    slot of the version in time order."""

    date: date | None
    status: PairStatus
    from_point: QuotedPoint | None
    to_point: QuotedPoint | None
    origin_hub: QuotedHub | None
    destination_hub: QuotedHub | None
    min_trip_distance_m: Number | None
    slots: tuple[DaySlotQuote, ...]


class QuoteTripDay:
    """Quotes a trip at every slot of a pricing version from stored data (constraint 6): one
    read of the version's solve rows of the pair and one of the slots' route options of the
    pair (through `slot_steps`), whatever the slot count. A slot's price is the cheapest PT +
    bike option's, by the price function of `/trip-quotes`."""

    def __init__(
        self,
        lookup: ResultLookup,
        pricing: PricingVersions,
        solves: Solves,
        trips: TripReads,
    ) -> None:
        self._lookup = lookup
        self._pricing = pricing
        self._solves = solves
        self._trips = trips

    def execute(self, version_id: str, from_text: str | None, to_text: str | None) -> TripDayQuote:
        if from_text is None and to_text is None:
            raise NoPoint
        origin = None if from_text is None else parse_point(from_text)
        destination = None if to_text is None else parse_point(to_text)
        version = self._pricing.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        priced = self._pricing.priced_slots(version_id)
        area = self._trips.area(version.instance_version_id)
        if not priced or area is None:
            raise ResultNotFound(version_id)
        origin_match = None if origin is None else self._match(origin, area)
        destination_match = None if destination is None else self._match(destination, area)
        hub_distance = self._hub_distance(area, origin_match, destination_match)
        status = pair_status(origin_match, destination_match, hub_distance, area.min_od_distance_m)
        slots: tuple[DaySlotQuote, ...] = ()
        if status == "hub_pair" and origin_match is not None and destination_match is not None:
            origin_hub, destination_hub = origin_match.hub_id or "", destination_match.hub_id or ""
            version_slots = self._pricing.slots_of(version_id)
            priced_ids = [slot.id for slot in version_slots if slot.id in priced]
            rows = self._solves.pair_rows_by_slot(version_id, origin_hub, destination_hub)
            options = self._trips.pair_options_by_slot(priced_ids, origin_hub, destination_hub)
            fare = float(version.goals.pt_fare_chf)
            prices = {
                slot.time: cheapest_bike_option_price(
                    options.get(slot.id, []),
                    {row.arc_id: row for row in rows.get(slot.id, [])},
                    fare,
                    pt_fare_intermodal_chf=version.goals.intermodal_fare(),
                )
                for slot in version_slots
                if slot.id in priced
            }
            slots = day_row(
                [(slot.time, slot.is_last) for slot in version_slots],
                {slot.time for slot in version_slots if slot.id in priced},
                prices,
            )
        return TripDayQuote(
            None if version.day is None else version.day.date,
            status,
            None if origin_match is None else quoted_point(origin_match),
            None if destination_match is None else quoted_point(destination_match),
            quoted_hub(origin_match),
            quoted_hub(destination_match),
            metres(area.min_od_distance_m, "input") if status == "under_minimum_distance" else None,
            slots,
        )

    @staticmethod
    def _hub_distance(
        area: TripArea, origin: PointMatch | None, destination: PointMatch | None
    ) -> float | None:
        if origin is None or destination is None or origin.hub_id is None:
            return None
        if destination.hub_id is None:
            return None
        centres = {hub.hub_id: (hub.lat, hub.lon) for hub in area.hubs}
        return haversine_m(centres[origin.hub_id], centres[destination.hub_id])

    @staticmethod
    def _match(point: Point, area: TripArea) -> PointMatch:
        return match_point(point, area.centre, area.radius_m, area.hubs, area.stations)
