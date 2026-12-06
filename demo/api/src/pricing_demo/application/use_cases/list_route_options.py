from dataclasses import dataclass
from datetime import date

from pricing_demo.application.ports.trip_reads import TripReads
from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.domain.numbers import Number
from pricing_demo.domain.option_prices import option_travel_time_s
from pricing_demo.domain.read_model import RouteMode
from pricing_demo.domain.slots import ResolvedSlot
from pricing_demo.domain.trip_quotes import (
    LINE_KINDS,
    HubPairNotFound,
    LineKindName,
    leg_geometry,
    leg_line_string,
    transfers,
)


@dataclass(frozen=True)
class RouteOptionLeg:
    mode: str
    line: str | None
    from_name: str | None
    to_name: str | None
    duration_s: Number
    line_kind: LineKindName
    geometry: dict[str, object] | None


@dataclass(frozen=True)
class RouteOptionView:
    arc_id: str
    mode: RouteMode
    duration_s: Number
    transfers: Number
    bike_legs: Number
    legs: tuple[RouteOptionLeg, ...]


@dataclass(frozen=True)
class RouteOptions:
    # The slot whose options these are (`HHMM`) and how the request selected it, and the
    # version's date.
    slot: ResolvedSlot
    date: date | None
    items: tuple[RouteOptionView, ...]
    bus_shapes: bool


class ListRouteOptions:
    """The stored options of one hub pair of a pricing version's slot with their legs and
    geometry, for drawing a route. The slot is read by the one slot parser and its options
    through its `slot_steps` row."""

    def __init__(self, lookup: ResultLookup, trips: TripReads) -> None:
        self._lookup = lookup
        self._trips = trips

    def execute(
        self,
        pricing_version_id: str,
        slot: str | None,
        origin_hub: str,
        destination_hub: str,
    ) -> RouteOptions:
        found = self._lookup.find(pricing_version_id, slot)
        area = self._trips.area(found.version.instance_version_id)
        if area is None or (origin_hub, destination_hub) not in self._trips.slot_hub_pairs(
            found.slot_id
        ):
            raise HubPairNotFound(origin_hub, destination_hub)
        options = self._trips.pair_options(found.slot_id, origin_hub, destination_hub)
        day = found.version.day
        return RouteOptions(
            found.slot,
            None if day is None else day.date,
            tuple(
                RouteOptionView(
                    option.arc_id,
                    option.mode,
                    Number(
                        option_travel_time_s(
                            option.mode,
                            option.total_travel_time_s,
                            option.total_transfer_time_s,
                            option.parking_time_min,
                        ),
                        "seconds",
                        "trip_planner",
                        "headline",
                    ),
                    Number(transfers(option.legs), "transfers", "derived", "headline"),
                    Number(option.bike_legs or 0, "bike_legs", "input", "headline"),
                    tuple(
                        RouteOptionLeg(
                            leg.mode,
                            leg.line,
                            leg.from_place,
                            leg.to_place,
                            Number(leg.duration_s, "seconds", "trip_planner", "headline"),
                            LINE_KINDS[leg.line_kind],
                            leg_line_string(leg_geometry(option.geometry, index)),
                        )
                        for index, leg in enumerate(option.legs)
                    ),
                )
                for option in options
            ),
            area.bus_shapes,
        )
