"""The numbers of one priced slot, stored once in a slot summary (ARCHITECTURE.md § 6.1).

This module is the only one that computes a summary. Every number of the model's result is read
from `summarise_result`, every simulated figure from `simulated_goals` and the stored
simulation's own summary, and the offered options from `offered_rides`: nothing here
re-implements them. What is added is read from the stored route options (distances, durations,
line names, source `trip_planner`). A change of any formula raises
`SLOT_SUMMARY_DERIVATION_VERSION`.

The station figures read the slot's actual start stock: the caller passes the instance's bike
stations with `inventory_start` replaced by the slot's start stock (`start_stock.with_start`),
so `stations_empty_start` and `stations_full_start` count what the slot began with. The bikes
`more-bikes v1` added and the bikes that did not fit (`bikes_added`, `bikes_not_fitted`) are
two numbers of their own (group `headline`: no screen reads them yet), added without a change
of any formula: a row stored before them reads them as absent.

Notation: `q` = the model's flow of an option, `k` = its bike legs.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from pricing_demo.domain.derived_result import (
    MODES,
    Ride,
    SimulationSummary,
    offered_rides,
    simulated_goals,
    summarise_result,
)
from pricing_demo.domain.numbers import Number, NumberGroup, NumberSource, OptionalNumber
from pricing_demo.domain.pricing_versions import PricingGoals
from pricing_demo.domain.read_model import (
    HubPairRow,
    HubRow,
    OptionStationDeltaRow,
    RouteOptionRow,
    StationBikesRow,
)
from pricing_demo.domain.solves import SolveQuality, SolveRow

SLOT_SUMMARY_DERIVATION_VERSION = 1
# Two prices closer than this are the same price.
PRICE_EQUALITY = 1e-9
BIKE_LEG_MODE = "BICYCLE"
SCHEMES = ("model_prices", "flat")

SlotReading = Literal["summarised", "not_summarised", "not_priced"]

# The numbers of `summarise_result` a slot keeps, with the unit and source each has when it is
# present (a value it leaves out is stored null with these).
_RESULT_NUMBERS: Mapping[str, tuple[str, NumberSource]] = {
    "ridership": ("travellers", "model"),
    **{f"travellers_{mode}": ("travellers", "model") for mode in MODES},
    **{f"modal_split_{mode}": ("share", "model") for mode in MODES},
    "mean_bike_price": ("chf_per_bike_leg", "derived"),
    "bike_price_min": ("chf_per_bike_leg", "model"),
    "bike_price_max": ("chf_per_bike_leg", "model"),
    "revenue": ("chf", "derived"),
    "cost": ("chf", "derived"),
    "profit": ("chf", "derived"),
    "bike_rides": ("bike_rides", "derived"),
    "rides_under_cost": ("bike_rides", "derived"),
    "rides_under_cost_share": ("share", "derived"),
    "stations_empty_end": ("stations", "derived"),
    "stations_full_end": ("stations", "derived"),
    "stations_empty_start": ("stations", "input"),
    "stations_full_start": ("stations", "input"),
    "hub_pairs_with_bike_option": ("hub_pairs", "model"),
}
# The figures of `simulated_goals`, stored once per simulation as `{scheme}_{name}`.
_GOAL_NUMBERS: Mapping[str, str] = {
    "ridership": "travellers",
    "revenue": "chf",
    "cost": "chf",
    "profit": "chf",
    "mean_bike_price": "chf_per_bike_leg",
    "stations_empty": "stations",
    "stations_full": "stations",
}
# The values in the Advanced view only (XD-5); every other value is a headline value.
ADVANCED_NUMBERS = frozenset(
    {
        "solver_status",
        "gap_pct",
        "time_limit_reached",
        "failed_trip_planner_queries",
        "rides_under_cost",
        "rides_under_cost_share",
        "hub_pairs_with_bike_option",
        *(f"{scheme}_{name}" for scheme in SCHEMES for name in ("displaced", "unserved")),
    }
)


def _group(name: str) -> NumberGroup:
    return "advanced" if name in ADVANCED_NUMBERS else "headline"


def _value(name: str, value: float | int | None, unit: str, source: NumberSource) -> OptionalNumber:
    return OptionalNumber(value, unit, source, _group(name))


def _copied(name: str, found: Number | None, unit: str, source: NumberSource) -> OptionalNumber:
    """A value an existing function computes, copied as it is, or null with its unit and
    source when the function leaves it out."""
    if found is None:
        return _value(name, None, unit, source)
    return OptionalNumber(found.value, found.unit, found.source, _group(name))


@dataclass(frozen=True)
class OptionLeg:
    mode: str
    line: str | None
    distance: OptionalNumber


@dataclass(frozen=True)
class SlotOption:
    """An offered PT + bike option: the lowest- or the highest-priced of the slot."""

    arc_id: str
    origin_hub: str
    destination_hub: str
    origin_name: str
    destination_name: str
    bike_price: OptionalNumber
    legs: tuple[OptionLeg, ...]
    bike_leg_distance: OptionalNumber
    trip_distance: OptionalNumber
    duration: OptionalNumber
    bike_legs: OptionalNumber
    options_at_price: OptionalNumber


@dataclass(frozen=True)
class FloorOption:
    """An option offered at the slot's lowest price, with its distances: the day's range and
    median are computed on read from these, never from per-slot medians."""

    arc_id: str
    origin_hub: str
    destination_hub: str
    bike_leg_distance: OptionalNumber
    trip_distance: OptionalNumber


@dataclass(frozen=True)
class SlotSummary:
    """A `slot_summaries` row: keyed by the slot, the derivation version and the rule of its
    simulations."""

    slot_id: str
    derivation_version: int
    rule_id: str
    rule_version: int
    numbers: Mapping[str, OptionalNumber]
    lowest_option: SlotOption | None
    highest_option: SlotOption | None
    floor_options: tuple[FloorOption, ...]
    solver_status_name: str
    created_at: datetime

    @property
    def key(self) -> tuple[str, int, str, int]:
        return (self.slot_id, self.derivation_version, self.rule_id, self.rule_version)

    def record(self) -> dict[str, Any]:
        """The `numbers` column: everything but the key and the time."""
        return {
            "numbers": {name: _number_record(item) for name, item in self.numbers.items()},
            "lowest_option": _option_record(self.lowest_option),
            "highest_option": _option_record(self.highest_option),
            "floor_options": [
                {
                    "arc_id": item.arc_id,
                    "origin_hub": item.origin_hub,
                    "destination_hub": item.destination_hub,
                    "bike_leg_distance": _number_record(item.bike_leg_distance),
                    "trip_distance": _number_record(item.trip_distance),
                }
                for item in self.floor_options
            ],
            "solver_status_name": self.solver_status_name,
        }

    @classmethod
    def from_record(
        cls,
        slot_id: str,
        derivation_version: int,
        rule_id: str,
        rule_version: int,
        record: Mapping[str, Any],
        created_at: datetime,
    ) -> "SlotSummary":
        return cls(
            slot_id,
            derivation_version,
            rule_id,
            rule_version,
            {name: _number_from(item) for name, item in record["numbers"].items()},
            _option_from(record["lowest_option"]),
            _option_from(record["highest_option"]),
            tuple(
                FloorOption(
                    item["arc_id"],
                    item["origin_hub"],
                    item["destination_hub"],
                    _number_from(item["bike_leg_distance"]),
                    _number_from(item["trip_distance"]),
                )
                for item in record["floor_options"]
            ),
            record["solver_status_name"],
            created_at,
        )


def _number_record(item: OptionalNumber) -> dict[str, Any]:
    return {"value": item.value, "unit": item.unit, "source": item.source, "group": item.group}


def _number_from(record: Mapping[str, Any]) -> OptionalNumber:
    return OptionalNumber(record["value"], record["unit"], record["source"], record["group"])


def _option_record(option: SlotOption | None) -> dict[str, Any] | None:
    if option is None:
        return None
    return {
        "arc_id": option.arc_id,
        "origin_hub": option.origin_hub,
        "destination_hub": option.destination_hub,
        "origin_name": option.origin_name,
        "destination_name": option.destination_name,
        "bike_price": _number_record(option.bike_price),
        "legs": [
            {"mode": leg.mode, "line": leg.line, "distance": _number_record(leg.distance)}
            for leg in option.legs
        ],
        "bike_leg_distance": _number_record(option.bike_leg_distance),
        "trip_distance": _number_record(option.trip_distance),
        "duration": _number_record(option.duration),
        "bike_legs": _number_record(option.bike_legs),
        "options_at_price": _number_record(option.options_at_price),
    }


def _option_from(record: Mapping[str, Any] | None) -> SlotOption | None:
    if record is None:
        return None
    return SlotOption(
        record["arc_id"],
        record["origin_hub"],
        record["destination_hub"],
        record["origin_name"],
        record["destination_name"],
        _number_from(record["bike_price"]),
        tuple(
            OptionLeg(leg["mode"], leg["line"], _number_from(leg["distance"]))
            for leg in record["legs"]
        ),
        _number_from(record["bike_leg_distance"]),
        _number_from(record["trip_distance"]),
        _number_from(record["duration"]),
        _number_from(record["bike_legs"]),
        _number_from(record["options_at_price"]),
    )


def bike_leg_distance_m(option: RouteOptionRow) -> float:
    """The sum of the `distance_m` of the option's bike legs."""
    return sum(leg.distance_m for leg in option.legs if leg.mode == BIKE_LEG_MODE)


def _tie_order(ride: Ride) -> tuple[str, str, str]:
    return (ride.origin_hub, ride.destination_hub, ride.arc_id)


def _at_price(rides: Sequence[Ride], price: float) -> list[Ride]:
    return sorted(
        (item for item in rides if abs(item.bike_price - price) <= PRICE_EQUALITY), key=_tie_order
    )


def _option(
    ride: Ride,
    route: RouteOptionRow,
    names: Mapping[str, str],
    options_at_price: int,
) -> SlotOption:
    return SlotOption(
        ride.arc_id,
        ride.origin_hub,
        ride.destination_hub,
        names.get(ride.origin_hub, ride.origin_hub),
        names.get(ride.destination_hub, ride.destination_hub),
        OptionalNumber(ride.bike_price, "chf_per_bike_leg", "model", "headline"),
        tuple(
            OptionLeg(
                leg.mode, leg.line, OptionalNumber(leg.distance_m, "m", "trip_planner", "headline")
            )
            for leg in route.legs
        ),
        OptionalNumber(bike_leg_distance_m(route), "m", "trip_planner", "headline"),
        OptionalNumber(route.total_distance_m, "m", "trip_planner", "headline"),
        OptionalNumber(route.total_travel_time_s, "s", "trip_planner", "headline"),
        OptionalNumber(ride.bike_legs, "bike_legs", "trip_planner", "headline"),
        OptionalNumber(options_at_price, "options", "derived", "headline"),
    )


def summarise_slot(
    *,
    slot_id: str,
    rows: Sequence[SolveRow],
    options: Sequence[RouteOptionRow],
    deltas: Sequence[OptionStationDeltaRow],
    station_bikes: Sequence[StationBikesRow],
    hubs: Sequence[HubRow],
    hub_pairs: Sequence[HubPairRow],
    quality: SolveQuality,
    model_simulation: SimulationSummary,
    flat_simulation: SimulationSummary,
    goals: PricingGoals,
    failed_queries: int,
    rule_id: str,
    rule_version: int,
    created_at: datetime,
    bikes_added: int | None = None,
    bikes_not_fitted: int | None = None,
) -> SlotSummary:
    """Every number of ARCHITECTURE.md § 6.1 for one priced slot. A slot that offers no
    PT + bike option, or whose model bike rides Σ q·k are 0, is summarised like any other: the
    values that would divide by zero are null. `station_bikes` are the slot's actual start
    rows; `bikes_added` and `bikes_not_fitted` are those of its start stock (null when
    None)."""
    result = summarise_result(
        rows, options, deltas, station_bikes, hubs, hub_pairs, goals, quality.objective_value
    )
    numbers: dict[str, OptionalNumber] = {
        name: _copied(name, result.numbers.get(name), unit, source)
        for name, (unit, source) in _RESULT_NUMBERS.items()
    }
    numbers["solver_status"] = _value("solver_status", quality.solver_status, "status", "model")
    numbers["gap_pct"] = _value("gap_pct", quality.gap_pct, "percent", "model")
    numbers["time_limit_reached"] = _value(
        "time_limit_reached", int(quality.time_limit_reached), "flag", "model"
    )
    numbers["failed_trip_planner_queries"] = _value(
        "failed_trip_planner_queries", failed_queries, "queries", "trip_planner"
    )
    numbers["bikes_added"] = _value("bikes_added", bikes_added, "bikes", "derived")
    numbers["bikes_not_fitted"] = _value("bikes_not_fitted", bikes_not_fitted, "bikes", "derived")
    cost_bike = float(goals.cost_bike_chf)
    for scheme, simulation in zip(SCHEMES, (model_simulation, flat_simulation), strict=True):
        found = simulated_goals(simulation, cost_bike)
        for name, unit in _GOAL_NUMBERS.items():
            numbers[f"{scheme}_{name}"] = _copied(
                f"{scheme}_{name}", found.get(name), unit, "simulation"
            )
        for mode in MODES:
            name = f"{scheme}_travellers_{mode}"
            count = simulation.travellers_per_mode.get(mode, 0)
            numbers[name] = _value(name, count, "travellers", "simulation")
        for name, count, unit in (
            ("bike_rides", simulation.bike_rides, "bike_rides"),
            ("displaced", simulation.displaced, "travellers"),
            ("unserved", simulation.unserved, "travellers"),
        ):
            numbers[f"{scheme}_{name}"] = _value(f"{scheme}_{name}", count, unit, "simulation")

    rides = offered_rides(rows, options)
    routes = {item.arc_id: item for item in options}
    weight = sum(item.rides for item in rides)
    bike_leg = (
        sum(item.flow * bike_leg_distance_m(routes[item.arc_id]) for item in rides) / weight
        if weight
        else None
    )
    trip = (
        sum(item.rides * routes[item.arc_id].total_distance_m for item in rides) / weight
        if weight
        else None
    )
    numbers["mean_bike_leg_distance"] = _value(
        "mean_bike_leg_distance", bike_leg, "m", "trip_planner"
    )
    numbers["mean_trip_distance"] = _value("mean_trip_distance", trip, "m", "trip_planner")

    names = {hub.hub_id: hub.label for hub in hubs}
    lowest = highest = None
    floor: tuple[FloorOption, ...] = ()
    if rides:
        low = min(item.bike_price for item in rides)
        high = max(item.bike_price for item in rides)
        at_low, at_high = _at_price(rides, low), _at_price(rides, high)
        lowest = _option(at_low[0], routes[at_low[0].arc_id], names, len(at_low))
        highest = _option(at_high[0], routes[at_high[0].arc_id], names, len(at_high))
        floor = tuple(
            FloorOption(
                item.arc_id,
                item.origin_hub,
                item.destination_hub,
                OptionalNumber(
                    bike_leg_distance_m(routes[item.arc_id]), "m", "trip_planner", "headline"
                ),
                OptionalNumber(
                    routes[item.arc_id].total_distance_m, "m", "trip_planner", "headline"
                ),
            )
            for item in at_low
        )
    return SlotSummary(
        slot_id,
        SLOT_SUMMARY_DERIVATION_VERSION,
        rule_id,
        rule_version,
        numbers,
        lowest,
        highest,
        floor,
        quality.solver_status_name,
        created_at,
    )


def slot_reading(priced: bool, current_summary: SlotSummary | None) -> SlotReading:
    """A priced slot without a row for the current derivation and rule is `not_summarised`,
    never zero and never `not_priced`."""
    if not priced:
        return "not_priced"
    return "summarised" if current_summary is not None else "not_summarised"
