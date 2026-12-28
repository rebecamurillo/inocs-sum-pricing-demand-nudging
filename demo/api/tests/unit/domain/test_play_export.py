"""The export's figures, on a hand-built fake city with hand-computed values (CAP-2, PA-6,
PA-16, story p2-2)."""

import copy
from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any

import pytest

from pricing_demo.domain.play_bundle import (
    Board,
    BoardCell,
    BoardDecision,
    BoardOption,
    BundleIndex,
    EveningStop,
    Figure,
    IndexEntry,
    PlayBundle,
    QuietStop,
    StationState,
    StopPair,
    TravellerStop,
    check_bundle,
)
from pricing_demo.domain.play_export import (
    CAR_COST_PER_KM_RULE,
    FLAT_DAY_ID,
    LARGEST_REMAINDER_RULE,
    SOURCES,
    ChoiceRead,
    CityRead,
    DayRead,
    ExportInputs,
    FlatKeysDiffer,
    MoreBikesRead,
    NoTravellerPair,
    OfferRead,
    PlayDayNotStored,
    PlayInstanceNotBuilt,
    PlayRunsReportMissing,
    ProvenanceRead,
    StationEndRead,
    StepRead,
    StopTimes,
    board_hash,
    board_of,
    build_bundle,
    choose_stops,
    group_flat_days,
    index_entry,
    largest_remainder,
    traveller_pair,
    updated_index,
)
from pricing_demo.domain.play_sets import PlayDay, PlaySet, days_of, play_set_from_mapping
from pricing_demo.domain.read_model import (
    HubPairRow,
    HubRow,
    RouteLeg,
    RouteOptionRow,
    StationBikesRow,
    StationRow,
)

RULE = "balanced-score v1"
FLAT_PRICE = 2.0
FARE = 2.0
EXPORTED_AT = "2026-12-28T10:00:00+00:00"

# -- the fake city ------------------------------------------------------------------------
# Three hubs, each with one stop and one bike station. The pairs H1→H2 and H2→H3 have all three
# modes; H1→H3 has no car option.

STATIONS = (
    StationRow("B1", "bs", "Bike Gare", 46.2101, 6.1421),
    StationRow("B2", "bs", "Bike Plainpalais", 46.1981, 6.1421),
    StationRow("B3", "bs", "Bike Rive", 46.2021, 6.1561),
    StationRow("S1", "pt", "Gare", 46.2100, 6.1420),
    StationRow("S1x", "pt", "Gare Est", 46.2150, 6.1500),
    StationRow("S2", "pt", "Plainpalais", 46.1980, 6.1420),
    StationRow("S3", "pt", "Rive", 46.2020, 6.1560),
)
HUBS = (
    HubRow("H1", "1", 46.2100, 6.1420, None, ("S1", "S1x"), ("B1",), ("12",)),
    HubRow("H2", "2", 46.1980, 6.1420, None, ("S2",), ("B2",), ("12",)),
    HubRow("H3", "3", 46.2020, 6.1560, None, ("S3",), ("B3",), ("12",)),
)
STATION_BIKES = (
    StationBikesRow("B1", 10, 5),
    StationBikesRow("B2", 8, 0),
    StationBikesRow("B3", 6, 6),
)
HUB_PAIRS = (
    HubPairRow("H1", "H2", 10, 1300),
    HubPairRow("H1", "H3", 4, 1100),
    HubPairRow("H2", "H3", 6, 1500),
)


def leg(mode: str, start: str, end: str) -> RouteLeg:
    return RouteLeg(mode, 300, 1000, "street", None, start, end)


def option(
    arc_id: str,
    pair: tuple[str, str],
    mode: Any,
    bike_legs: int | None = None,
    distance_m: float = 2000,
    car_cost_chf: float | None = None,
    legs: tuple[RouteLeg, ...] | None = None,
) -> RouteOptionRow:
    return RouteOptionRow(
        arc_id,
        pair[0],
        pair[1],
        mode,
        900,
        60,
        distance_m,
        legs
        if legs is not None
        else (leg("BICYCLE" if mode == "pt_bike" else "BUS", "Gare", "Plainpalais"),),
        None,
        bike_legs,
        car_cost_chf,
        5 if mode == "car" else None,
    )


OPTIONS = (
    option("a1b", ("H1", "H2"), "pt_bike", 1),
    # Its own two-bike-leg trip: two trips with identical legs are refused (p2-3 criterion 10).
    option(
        "a2b",
        ("H1", "H2"),
        "pt_bike",
        2,
        legs=(
            leg("BICYCLE", "Gare", "Gare Est"),
            leg("BUS", "Gare Est", "Rive"),
            leg("BICYCLE", "Rive", "Plainpalais"),
        ),
    ),
    option("a3", ("H1", "H2"), "pt_only"),
    option("c1", ("H1", "H2"), "car", distance_m=2000, car_cost_chf=1.4),
    option("b1b", ("H2", "H3"), "pt_bike", 1),
    option("b2", ("H2", "H3"), "pt_only"),
    option("c2", ("H2", "H3"), "car", distance_m=4000, car_cost_chf=1.8),
    option("d1b", ("H1", "H3"), "pt_bike", 1),
    option("d2", ("H1", "H3"), "pt_only"),
)
BIKE_LEGS = {item.arc_id: item.bike_legs or 0 for item in OPTIONS}
PAIRS = {item.arc_id: (item.origin_hub, item.destination_hub) for item in OPTIONS}
MODES = {item.arc_id: item.mode for item in OPTIONS}


def a_city(times: Sequence[str], options: Sequence[RouteOptionRow] = OPTIONS) -> CityRead:
    return CityRead(
        dataset_name="Geneva · tpg + Donkey Republic",
        centre_lat=46.2101,
        centre_lon=6.1421,
        radius_m=1000,
        hubs=HUBS,
        stations=STATIONS,
        station_bikes=STATION_BIKES,
        hub_pairs=HUB_PAIRS,
        route_options={time: tuple(options) for time in times},
    )


# -- steps --------------------------------------------------------------------------------


def choice(arc_id: str, travellers: int, bike_price: float = 0.0) -> ChoiceRead:
    mode = MODES[arc_id]
    legs = BIKE_LEGS[arc_id]
    paid = {"pt_bike": legs * bike_price + FARE, "pt_only": FARE, "car": 4.2}[mode]
    origin, destination = PAIRS[arc_id]
    return ChoiceRead(arc_id, origin, destination, mode, travellers, paid, legs)


def offer(arc_id: str, price: float) -> OfferRead:
    origin, destination = PAIRS[arc_id]
    return OfferRead(arc_id, origin, destination, price)


# At 0800 under the model: 3 travellers on a1b at 1.0 (1 leg), 1 on a2b at 0.5 (2 legs), nobody
# on b1b at 1.5, 4 by PT alone, 2 by car.
MODEL_0800 = (
    (choice("a1b", 3, 1.0), choice("a2b", 1, 0.5), choice("b1b", 0, 1.5)),
    (offer("a1b", 1.0), offer("a2b", 0.5), offer("b1b", 1.5)),
)
MODEL_OTHER = (
    (choice("a1b", 2, 1.2), choice("a3", 3), choice("c1", 1)),
    (offer("a1b", 1.2),),
)
FLAT_CHOICES = (choice("a1b", 2, FLAT_PRICE), choice("a3", 5), choice("c1", 3))
FLAT_OFFERS = tuple(offer(arc, FLAT_PRICE) for arc in ("a1b", "a2b", "b1b", "d1b"))


def a_step(
    time: str,
    choices: Sequence[ChoiceRead],
    offers: Sequence[OfferRead],
    flat_key: str = "fk",
    more_bikes: MoreBikesRead | None = None,
    start_empty: tuple[str, ...] = ("B2",),
    start_full: tuple[str, ...] = ("B3",),
    end_empty: tuple[str, ...] = ("B2",),
    start_stock: Mapping[str, float] | None = None,
) -> StepRead:
    travellers = {"pt_bike": 0, "pt_only": 0, "car": 0}
    for item in choices:
        travellers[item.mode] += item.travellers
    prices = {item.arc_id: item.price_paid_chf for item in choices}
    bike = [item for item in choices if item.mode == "pt_bike"]
    rides = sum(item.travellers * item.bike_legs for item in bike)
    revenue = sum(item.travellers * (prices[item.arc_id] - FARE) for item in bike)
    return StepRead(
        time=time,
        travellers=travellers,
        choices=tuple(choices),
        offers=tuple(offers),
        bike_rides=rides,
        bike_revenue_chf=revenue,
        stations_end=tuple(
            StationEndRead(item.station_id, 3, item.station_id in end_empty, False)
            for item in STATION_BIKES
        ),
        stations_start_empty=start_empty,
        stations_start_full=start_full,
        pt_fare_chf=FARE,
        car_parking_fee_chf=2.8,
        flat_key=flat_key,
        more_bikes=more_bikes,
        start_stock=start_stock,
    )


def model_step(time: str, **changes: Any) -> StepRead:
    choices, offers = MODEL_0800 if time == "0800" else MODEL_OTHER
    return a_step(time, choices, offers, **changes)


def flat_step(time: str, flat_key: str = "fk", **changes: Any) -> StepRead:
    return a_step(time, FLAT_CHOICES, FLAT_OFFERS, flat_key=flat_key, **changes)


# -- sets and days ------------------------------------------------------------------------


def a_document(levels: Mapping[str, int] | None = None, every: int = 60) -> dict[str, Any]:
    levels = dict(levels or {"0800": 140, "0900": 120, "1000": 100})
    times = list(levels)
    return {
        "set": "demo",
        "scenario": 1,
        "data": "computed",
        "instance": {"name": "demo", "dataset": "latest", "radius_m": 1000},
        "day": {
            "from": times[0],
            "to": times[-1],
            "every": every,
            "date": "2024-12-17",
            "levels": levels,
        },
        "fixed_goals": {
            "cost_bike_chf": 0.6,
            "pt_fare_chf": FARE,
            "car_parking_fee_chf": 2.8,
            "flat_price_per_ride_chf": FLAT_PRICE,
        },
        "stock_rule": "chained-stock",
        "board": {
            "decisions": [
                {
                    "id": "d1",
                    "label_key": "board.d1",
                    "goal": "ridership_weight",
                    "options": [{"id": "0", "value": 0}, {"id": "8", "value": 8}],
                },
                {
                    "id": "d5",
                    "label_key": "board.d5",
                    "stock_scale": True,
                    "optional": True,
                    "options": [{"id": "today", "value": 1}],
                },
            ],
            "cells": [{"d1": "0", "d5": "today"}, {"d1": "8", "d5": "today"}],
        },
        "extra_days": [
            {
                "id": "model-default",
                "kind": "model_default",
                "label_key": "extra.model_default",
                "reference": True,
                "goals": {"ridership_weight": 8},
            },
            {
                "id": "city-parking-5",
                "kind": "city_card",
                "label_key": "extra.city_parking_5",
                "based_on": "model-default",
                "goals": {"car_parking_fee_chf": 5},
            },
        ],
    }


def with_levels(document: dict[str, Any], levels: Mapping[str, int]) -> dict[str, Any]:
    changed = copy.deepcopy(document)
    times = list(levels)
    changed["day"].update({"from": times[0], "to": times[-1], "levels": dict(levels)})
    return changed


def a_set(document: dict[str, Any] | None = None) -> PlaySet:
    raw = copy.deepcopy(document or a_document())
    return play_set_from_mapping(raw, raw["set"])


DEFAULT_GOALS = {
    "cost_bike_chf": 0.6,
    "lowest_price_chf": 0.5,
    "ridership_weight": 1,
    "station_balance_weight": 0.5,
    "pt_fare_chf": FARE,
    "car_parking_fee_chf": 2.8,
    "max_displayed_options": 10,
    "flat_price_per_ride_chf": FLAT_PRICE,
}


def a_day(
    day: PlayDay,
    model: Mapping[str, StepRead | None],
    flat: Mapping[str, StepRead | None],
) -> DayRead:
    return DayRead(day=day, goals={**DEFAULT_GOALS, **day.goals}, model=model, flat=flat)


def all_days(
    play_set: PlaySet,
    model: Mapping[str, Mapping[str, StepRead | None]] | None = None,
    flat: Mapping[str, Mapping[str, StepRead | None]] | None = None,
) -> tuple[DayRead, ...]:
    """Every day of the set; a day not named in `model` / `flat` gets a step at each time."""
    times = list(play_set.day.levels)
    found = []
    for day in days_of(play_set):
        own_model = (model or {}).get(day.id) or {time: model_step(time) for time in times}
        default_key = "fk-5" if day.id == "city-parking-5" else "fk"
        own_flat = (flat or {}).get(day.id) or {
            time: flat_step(time, flat_key=default_key) for time in times
        }
        found.append(a_day(day, own_model, own_flat))
    return tuple(found)


PROVENANCE = ProvenanceRead(
    package_fingerprint="pkg-123",
    solver_version="12.0.1",
    instance_hash="instance-0800",
    dataset_hashes={"gtfs": "g-1", "gbfs": "b-1"},
    simulation_rule=RULE,
)


def inputs_of(
    play_set: PlaySet,
    days: Sequence[DayRead],
    city: CityRead | None = None,
    exported_at: str = EXPORTED_AT,
) -> ExportInputs:
    return ExportInputs(
        play_set=play_set,
        days=tuple(days),
        city=city or a_city(list(play_set.day.levels)),
        provenance=PROVENANCE,
        set_file_hash="set-abc",
        exported_at=exported_at,
    )


def bundle_of(play_set: PlaySet, days: Sequence[DayRead], **changes: Any) -> PlayBundle:
    bundle = build_bundle(inputs_of(play_set, days, **changes))
    check_bundle(bundle)
    return bundle


def value(figure: Figure) -> float | int | None:
    return figure.value


# -- figures of a step and of a day -------------------------------------------------------


def test_day_figures() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    step = bundle.days.days["d1-0"].steps[0]
    assert step is not None
    assert step.time == "0800"
    assert step.demand_level == 140
    assert (value(step.travellers.pt_bike), value(step.travellers.pt_only)) == (4, 0)
    assert value(step.travellers.car) == 0
    # Riders of 100: pt_bike ÷ all x 100 unrounded; 4 travellers, all of them by bike + PT.
    assert value(step.riders_of_100) == pytest.approx(100.0)
    # 3 rides on a1b and 2 on a2b; revenue 3 x 1.0 + 1 x 2 x 0.5; cost 5 x 0.6.
    assert value(step.bike_rides) == 5
    assert value(step.revenue_chf) == pytest.approx(4.0)
    assert value(step.cost_chf) == pytest.approx(3.0)
    assert value(step.till_chf) == pytest.approx(1.0)
    # Carried offers only (b1b carries nobody), weighted by their travellers: (3 x 1.0 + 1 x
    # 0.5) ÷ 4.
    assert value(step.mean_bike_price_chf) == pytest.approx(0.875)
    # G-11: (3.0 - 1 x 2 - 2) x 3 + (3.0 - 2 x 2 - 2) x 1, over 4 travellers.
    assert value(step.price_vs_flat_same_trips_chf) == pytest.approx(-1.5)
    assert step.mean_bike_price_chf.producer == "simulation"
    assert step.mean_bike_price_chf.rule == RULE
    assert step.till_chf.producer == "simulation"

    other = bundle.days.days["d1-0"].steps[1]
    assert other is not None
    # 2 of 6 by bike + PT: unrounded.
    assert value(other.riders_of_100) == pytest.approx(100 * 2 / 6)
    assert value(other.mean_bike_price_chf) == pytest.approx(1.2)
    assert value(other.price_vs_flat_same_trips_chf) == pytest.approx(3.2 - 2 - 2)
    # Against the flat day at 0900: 2 / 5 / 3.
    assert (value(other.net_change_vs_flat.pt_bike), value(other.net_change_vs_flat.pt_only)) == (
        0,
        -2,
    )
    assert value(other.net_change_vs_flat.car) == -2
    assert (value(other.stations_empty_start), value(other.stations_full_start)) == (1, 1)
    assert (value(other.stations_empty_end), value(other.stations_full_end)) == (1, 0)


def test_totals_and_gaps() -> None:
    document = a_document()
    document["board"]["decisions"][1]["options"].append({"id": "more", "value": 1.5})
    document["board"]["cells"].append({"d1": "8", "d5": "more"})
    play_set = a_set(document)
    more = MoreBikesRead(bikes_added=4, bikes_not_fitted=1)
    # The second option of D5 puts D5 in every cell's id.
    model: dict[str, dict[str, StepRead | None]] = {
        "d1-0_d5-today": {"0800": model_step("0800"), "0900": model_step("0900"), "1000": None},
        "d1-8_d5-more": {
            "0800": model_step("0800", more_bikes=more),
            "0900": model_step("0900", more_bikes=MoreBikesRead(0, 0)),
            "1000": model_step("1000"),
        },
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    day = bundle.days.days["d1-0_d5-today"]
    assert day.steps[2] is None
    totals = day.totals
    # Travellers and the till summed over the steps present (0800 and 0900).
    assert value(totals.travellers.pt_bike) == 4 + 2
    assert value(totals.travellers.pt_only) == 3
    assert value(totals.travellers.car) == 1
    assert value(totals.till_chf) == pytest.approx(1.0 + (2 * 1.2 - 2 * 0.6))
    assert value(totals.bike_rides) == 7
    # Weighted by each step's bike rides (F-191): (0.875 x 5 + 1.2 x 2) ÷ 7.
    assert value(totals.mean_bike_price_chf) == pytest.approx((0.875 * 5 + 1.2 * 2) / 7)
    assert value(totals.price_vs_flat_same_trips_chf) == pytest.approx((-1.5 * 5 - 0.8 * 2) / 7)
    # 10 travellers: 6 / 3 / 1.
    assert (value(totals.share_of_100.pt_bike), value(totals.share_of_100.pt_only)) == (60, 30)
    assert value(totals.share_of_100.car) == 10
    assert totals.steps_present == ("0800", "0900")
    assert not hasattr(totals, "stations_empty_end")
    assert day.more_bikes is None
    assert day.flat_day_id == FLAT_DAY_ID

    scaled = bundle.days.days["d1-8_d5-more"]
    assert scaled.more_bikes is not None
    assert (value(scaled.more_bikes.added), value(scaled.more_bikes.not_fit)) == (4, 1)
    assert scaled.more_bikes.added.rule == "more-bikes v1"


def test_zero_rides_step() -> None:
    play_set = a_set()
    nobody = a_step("0900", (choice("a1b", 0, 1.0), choice("a3", 4)), (offer("a1b", 1.0),))
    model = {"d1-0": {"0800": model_step("0800"), "0900": nobody, "1000": model_step("1000")}}
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    day = bundle.days.days["d1-0"]
    step = day.steps[1]
    assert step is not None
    # A "not applicable" gap inside a present step, never a zero and never a missing step.
    assert step.mean_bike_price_chf == Figure(None, "simulation", RULE)
    assert step.price_vs_flat_same_trips_chf == Figure(None, "simulation", RULE)
    assert value(step.bike_rides) == 0
    assert value(step.riders_of_100) == 0
    # The step weighs 0: the day's mean is that of 0800 and 1000.
    assert value(day.totals.mean_bike_price_chf) == pytest.approx((0.875 * 5 + 1.2 * 2) / 7)


def test_totals_common_steps() -> None:
    play_set = a_set()
    missing = {"0800": flat_step("0800"), "0900": None, "1000": flat_step("1000")}
    # No day of the flat day's group has its 0900 flat step.
    flat = {day.id: missing for day in days_of(play_set) if day.id != "city-parking-5"}
    bundle = bundle_of(play_set, all_days(play_set, flat=flat))

    day = bundle.days.days["d1-0"]
    totals = day.totals
    assert totals.steps_present == ("0800", "1000")
    # Net change over 0800 and 1000 only: (4 - 2) + (2 - 2) by bike + PT.
    assert value(totals.net_change_vs_flat.pt_bike) == 2
    assert value(totals.net_change_vs_flat.pt_only) == (0 - 5) + (3 - 5)
    assert value(totals.price_vs_flat_same_trips_chf) == pytest.approx((-1.5 * 5 - 0.8 * 2) / 7)
    # The step whose flat step is missing has a gap against flat, not a zero.
    middle = day.steps[1]
    assert middle is not None
    assert middle.net_change_vs_flat.pt_bike == Figure(None, "simulation", RULE)
    # The flat day lists its own present steps.
    assert bundle.days.days[FLAT_DAY_ID].totals.steps_present == ("0800", "1000")


def test_totals_step_sets() -> None:
    play_set = a_set()
    missing = {"0800": flat_step("0800"), "0900": None, "1000": flat_step("1000")}
    flat = {day.id: missing for day in days_of(play_set) if day.id != "city-parking-5"}
    bundle = bundle_of(play_set, all_days(play_set, flat=flat))

    totals = bundle.days.days["d1-0"].totals
    # Own non-null steps: 0800, 0900 and 1000.
    assert value(totals.travellers.pt_bike) == 4 + 2 + 2
    assert value(totals.bike_rides) == 5 + 2 + 2
    assert value(totals.till_chf) == pytest.approx(1.0 + 2 * (2 * 1.2 - 2 * 0.6))
    assert value(totals.mean_bike_price_chf) == pytest.approx((0.875 * 5 + 1.2 * 4) / 9)
    # 8 / 6 / 2 of 16 travellers: 50, 37.5, 12.5 → 50, 38, 12 (largest remainder, ties in mode
    # order).
    assert value(totals.share_of_100.pt_bike) == 50
    assert value(totals.share_of_100.pt_only) == 38
    assert value(totals.share_of_100.car) == 12
    assert value(totals.riders_of_100) == 50
    # Only the comparisons read steps_present.
    assert totals.steps_present == ("0800", "1000")
    assert value(totals.price_vs_flat_same_trips_chf) == pytest.approx((-1.5 * 5 - 0.8 * 2) / 7)


def test_riders_matches_share() -> None:
    play_set = a_set()
    thirds = a_step("0800", (choice("a1b", 1, 1.0), choice("a3", 1), choice("c1", 1)), ())
    model = {"d1-0": {"0800": thirds, "0900": None, "1000": None}}
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    totals = bundle.days.days["d1-0"].totals
    shares = [value(totals.share_of_100.pt_bike), value(totals.share_of_100.pt_only)]
    shares.append(value(totals.share_of_100.car))
    assert shares == [34, 33, 33]
    assert sum(item for item in shares if item is not None) == 100
    assert value(totals.riders_of_100) == value(totals.share_of_100.pt_bike) == 34
    for day in bundle.days.days.values():
        assert value(day.totals.riders_of_100) == value(day.totals.share_of_100.pt_bike)
        assert isinstance(value(day.totals.riders_of_100), int)


def test_riders_rounding_rule() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    totals = bundle.days.days["d1-0"].totals
    assert totals.riders_of_100.rule == LARGEST_REMAINDER_RULE
    assert totals.riders_of_100.producer == "simulation"
    assert totals.share_of_100.car.rule == LARGEST_REMAINDER_RULE
    step = bundle.days.days["d1-0"].steps[1]
    assert step is not None
    assert value(step.riders_of_100) == pytest.approx(33.333333, rel=1e-6)
    assert step.riders_of_100.rule == RULE
    assert largest_remainder({"pt_bike": 1, "pt_only": 1, "car": 1}) == {
        "pt_bike": 34,
        "pt_only": 33,
        "car": 33,
    }
    assert largest_remainder({"pt_bike": 0, "pt_only": 0, "car": 0}) is None


def test_price_vs_flat_reads_no_flat_day() -> None:
    play_set = a_set()
    before = bundle_of(play_set, all_days(play_set))
    other_flat = a_step("0800", (choice("a1b", 9, FLAT_PRICE), choice("c1", 1)), FLAT_OFFERS)
    flat = {
        day.id: {time: replace(other_flat, time=time) for time in ("0800", "0900", "1000")}
        for day in days_of(play_set)
        if day.id != "city-parking-5"
    }
    after = bundle_of(play_set, all_days(play_set, flat=flat))

    for day_id in ("d1-0", "model-default"):
        old, new = before.days.days[day_id], after.days.days[day_id]
        assert [s.price_vs_flat_same_trips_chf for s in old.steps if s is not None] == [
            s.price_vs_flat_same_trips_chf for s in new.steps if s is not None
        ]
        assert old.totals.price_vs_flat_same_trips_chf == new.totals.price_vs_flat_same_trips_chf
        assert old.totals.net_change_vs_flat != new.totals.net_change_vs_flat


def test_flat_day_net_change_zero() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    flat = bundle.days.days[FLAT_DAY_ID]
    assert flat.kind == "flat"
    assert flat.flat_day_id is None
    for step in flat.steps:
        assert step is not None
        for mode in ("pt_bike", "pt_only", "car"):
            assert value(getattr(step.net_change_vs_flat, mode)) == 0
    for mode in ("pt_bike", "pt_only", "car"):
        assert value(getattr(flat.totals.net_change_vs_flat, mode)) == 0


def test_flat_day_null_step_stays_null() -> None:
    play_set = a_set()
    missing = {"0800": flat_step("0800"), "0900": None, "1000": flat_step("1000")}
    flat = {day.id: missing for day in days_of(play_set) if day.id != "city-parking-5"}
    bundle = bundle_of(play_set, all_days(play_set, flat=flat))

    day = bundle.days.days[FLAT_DAY_ID]
    assert day.steps[1] is None
    assert bundle.day_files[FLAT_DAY_ID].steps[1] is None
    assert day.totals.steps_present == ("0800", "1000")
    assert value(day.totals.net_change_vs_flat.pt_bike) == 0
    # Travellers over its own present steps: 2 + 2 by bike + PT.
    assert value(day.totals.travellers.pt_bike) == 4


# -- flat days ----------------------------------------------------------------------------


def test_flat_day_partial() -> None:
    play_set = a_set()
    shared: dict[str, dict[str, StepRead | None]] = {
        "model-default": {"0800": flat_step("0800"), "0900": None, "1000": None},
        "d1-0": {"0800": flat_step("0800"), "0900": flat_step("0900"), "1000": None},
        "d1-8": {"0800": None, "0900": None, "1000": None},
    }
    days = all_days(play_set, flat=shared)
    groups = group_flat_days(days, "model-default")

    flat = groups.group(FLAT_DAY_ID)
    assert flat.members == ("model-default", "d1-0", "d1-8")
    # 0900 is missing in the reference day's flat simulation but stored by d1-0, which shares
    # its flat key; 1000 is stored by no member.
    assert flat.steps["0800"] is shared["model-default"]["0800"]
    assert flat.steps["0900"] is shared["d1-0"]["0900"]
    assert flat.steps["1000"] is None
    bundle = bundle_of(play_set, days)
    assert bundle.days.days[FLAT_DAY_ID].steps[1] is not None
    assert bundle.days.days[FLAT_DAY_ID].steps[2] is None


def test_flat_day_source() -> None:
    play_set = a_set()
    days = all_days(play_set)
    bundle = bundle_of(play_set, days)

    assert list(bundle.days.days) == [
        "d1-0",
        "d1-8",
        "model-default",
        "city-parking-5",
        FLAT_DAY_ID,
        "flat-city-parking-5",
    ]
    assert bundle.days.days["city-parking-5"].flat_day_id == "flat-city-parking-5"
    assert bundle.days.days["d1-8"].flat_day_id == FLAT_DAY_ID
    assert bundle.days.days["flat-city-parking-5"].kind == "flat"
    assert set(bundle.day_files) == set(bundle.days.days)
    # `flat` is the reference day's flat simulation.
    reference = next(day for day in days if day.day.id == "model-default")
    groups = group_flat_days(days, "model-default")
    assert groups.group(FLAT_DAY_ID).steps["0800"] is reference.flat["0800"]
    assert groups.flat_day_of("city-parking-5") == "flat-city-parking-5"
    # The comparisons of city-parking-5 read its own flat day: its flat steps carry other
    # travellers there.
    parking_flat = a_step("0800", (choice("a1b", 1, FLAT_PRICE),), FLAT_OFFERS, flat_key="fk-5")
    flat = {"city-parking-5": {t: replace(parking_flat, time=t) for t in ("0800", "0900", "1000")}}
    other = bundle_of(play_set, all_days(play_set, flat=flat))
    step = other.days.days["city-parking-5"].steps[0]
    assert step is not None
    assert value(step.net_change_vs_flat.pt_bike) == 4 - 1

    # Two days the export groups under one flat day disagree at 0900: the export refuses.
    times = ("0800", "0900", "1000")
    conflicting: dict[str, dict[str, StepRead | None]] = {
        "model-default": {"0800": flat_step("0800", "a"), "0900": None, "1000": None},
        "d1-0": {"0800": flat_step("0800", "a"), "0900": flat_step("0900", "b"), "1000": None},
        "d1-8": {"0800": None, "0900": flat_step("0900", "c"), "1000": None},
        "city-parking-5": {time: flat_step(time, "a") for time in times},
    }
    with pytest.raises(FlatKeysDiffer) as caught:
        group_flat_days(all_days(play_set, flat=conflicting), "model-default")
    assert (caught.value.day_a, caught.value.day_b, caught.value.step) == ("d1-0", "d1-8", "0900")
    assert "d1-0" in str(caught.value)
    assert "d1-8" in str(caught.value)
    assert "0900" in str(caught.value)


# -- the board, the stops, the city, the provenance ---------------------------------------


def test_board_lists_computed_only() -> None:
    play_set = a_set()

    board = board_of(play_set, {"d1-0", "model-default"})

    assert board == Board(
        decisions=(BoardDecision("d1", "board.d1", (BoardOption("0", 0, "ridership_weight"),)),),
        cells=(BoardCell("d1-0", {"d1": "0"}),),
    )
    full = board_of(play_set, {day.id for day in days_of(play_set)})
    assert [item.id for item in full.decisions] == ["d1"]
    assert [option.id for option in full.decisions[0].options] == ["0", "8"]

    document = a_document()
    document["board"]["decisions"][1]["options"].append({"id": "more", "value": 1.5})
    document["board"]["cells"].append({"d1": "8", "d5": "more"})
    scaled = a_set(document)
    board = board_of(scaled, {day.id for day in days_of(scaled)})
    assert [item.id for item in board.decisions] == ["d1", "d5"]
    assert board.decisions[1].options == (
        BoardOption("today", 1, None),
        BoardOption("more", 1.5, None),
    )
    assert board.cells[2] == BoardCell("d1-8_d5-more", {"d1": "8", "d5": "more"})
    assert board_of(scaled, set()) == Board((), ())


AFTERNOON = {"1300": 80, "1400": 130, "1500": 60, "1600": 110, "1700": 110}


def test_stops_rule() -> None:
    play_set = a_set(with_levels(a_document(), AFTERNOON))
    bundle = bundle_of(play_set, all_days(play_set))

    traveller, quiet, evening = bundle.manifest.stops
    assert isinstance(traveller, TravellerStop)
    assert isinstance(quiet, QuietStop)
    assert isinstance(evening, EveningStop)
    # The highest level; the lowest after it; the highest from 1500 on (a tie: the earliest).
    assert (traveller.time, quiet.time, evening.time) == ("1400", "1500", "1600")
    assert traveller.pair == StopPair("H1", "H2", "Gare", "Plainpalais")
    assert quiet.pair == traveller.pair
    day_ids = list(bundle.days.days)
    assert list(traveller.inputs) == day_ids
    assert list(quiet.inputs) == day_ids
    assert list(evening.inputs) == day_ids
    assert list(evening.stations) == day_ids
    # At 1400 under the model, only a1b is offered and carried, at 1.2.
    prices = traveller.inputs["d1-0"]
    assert (value(prices.bike_price_min_chf), value(prices.bike_price_max_chf)) == (1.2, 1.2)
    assert prices.bike_price_min_chf.producer == "model"
    # Under the flat price every carried offer costs the flat price.
    assert value(traveller.inputs[FLAT_DAY_ID].bike_price_max_chf) == FLAT_PRICE
    assert traveller.inputs[FLAT_DAY_ID].bike_price_max_chf.producer == "lab_input"
    assert value(quiet.inputs["d1-0"].stations_short_at_traveller) == 1
    assert evening.stations["d1-0"] == (StationState("B2", "empty"), StationState("B3", "full"))
    assert value(evening.inputs["d1-0"].stations_short_start) == 1


def test_stops_edge_cases() -> None:
    reference: dict[str, StepRead | None] = {t: model_step(t) for t in AFTERNOON}
    assert choose_stops(reference, AFTERNOON) == StopTimes("1400", "1500", "1600")
    # A null reference step is never a stop.
    reference["1400"] = None
    assert choose_stops(reference, AFTERNOON) == StopTimes("1600", "1700", "1600")
    # Ties go to the earliest step.
    flat_levels = dict.fromkeys(AFTERNOON, 100)
    assert choose_stops(reference, flat_levels) == StopTimes("1300", "1500", "1500")
    # No eligible step: the stop is omitted.
    morning = {"0800": 140, "0900": 120}
    assert choose_stops({t: model_step(t) for t in morning}, morning) == StopTimes(
        "0800", "0900", None
    )
    assert choose_stops({"0800": model_step("0800"), "0900": None}, morning) == StopTimes(
        "0800", None, None
    )
    assert choose_stops({"0800": None, "0900": None}, morning) == StopTimes(None, None, None)

    # The fixture's shape: two steps, two stops.
    play_set = a_set(with_levels(a_document(), morning))
    bundle = bundle_of(play_set, all_days(play_set))
    assert [stop.kind for stop in bundle.manifest.stops] == ["traveller", "quiet"]


def test_stops_traveller_pair() -> None:
    play_set = a_set()
    days = all_days(play_set)
    city = a_city(["0800", "0900", "1000"])
    flat = {"0800": flat_step("0800")}

    # Only H1→H2 has a carried bike + PT trip among the pairs with all three modes.
    assert traveller_pair("0800", days, flat, city) == StopPair("H1", "H2", "Gare", "Plainpalais")

    # H2→H3 carried on as many days of the board (both cells) and more travellers on the flat
    # day: it wins.
    carried = a_step(
        "0800", (choice("a1b", 1, 1.0), choice("b1b", 2, 1.5)), (offer("a1b", 1), offer("b1b", 1.5))
    )
    assert [day.day.kind for day in days] == ["cell", "cell", "model_default", "city_card"]
    with_b = [
        *(replace(day, model={**day.model, "0800": carried}) for day in days[:2]),
        *days[2:],
    ]
    busy_flat = {"0800": a_step("0800", (choice("b2", 9), choice("a3", 1)), FLAT_OFFERS)}
    assert traveller_pair("0800", with_b, busy_flat, city) == StopPair(
        "H2", "H3", "Plainpalais", "Rive"
    )
    # A tie on the flat day goes by hub name: Gare before Plainpalais.
    even_flat = {"0800": a_step("0800", (choice("b2", 3), choice("a3", 3)), FLAT_OFFERS)}
    assert traveller_pair("0800", with_b, even_flat, city).origin_hub == "H1"
    # A missing flat step counts no traveller.
    assert traveller_pair("0800", with_b, {"0800": None}, city).origin_hub == "H1"

    # H1→H3 is carried but has no car option: it never qualifies, and with no other: refused.
    only_h13 = a_step("0800", (choice("d1b", 5, 1.0),), (offer("d1b", 1.0),))
    lone = [replace(day, model={"0800": only_h13}) for day in days]
    with pytest.raises(NoTravellerPair) as caught:
        traveller_pair("0800", lone, flat, city)
    assert caught.value.step == "0800"
    assert "0800" in str(caught.value)


def test_traveller_pair_prefers_the_pair_carried_on_the_most_board_days() -> None:
    play_set = a_set()
    days = all_days(play_set)
    city = a_city(["0800", "0900", "1000"])
    both = a_step(
        "0800", (choice("a1b", 1, 1.0), choice("b1b", 2, 1.5)), (offer("a1b", 1), offer("b1b", 1.5))
    )
    only_b = a_step("0800", (choice("b1b", 2, 1.5), choice("a3", 4)), (offer("b1b", 1.5),))
    busy_flat = {"0800": a_step("0800", (choice("b2", 9), choice("a3", 1)), FLAT_OFFERS)}

    def with_0800(steps: Sequence[StepRead]) -> list[DayRead]:
        return [
            replace(day, model={**day.model, "0800": step})
            for day, step in zip(days, steps, strict=True)
        ]

    # H1→H2 carries a bike + PT trip at 0800 on both cells, H2→H3 on one: H1→H2 is the pair,
    # though the flat day has more travellers on H2→H3.
    default = model_step("0800")
    one_cell = with_0800([both, default, default, default])
    assert traveller_pair("0800", one_cell, busy_flat, city) == StopPair(
        "H1", "H2", "Gare", "Plainpalais"
    )

    # H2→H3 on both cells, H1→H2 on one: H2→H3, though the flat day has more on H1→H2.
    flat_on_a = {"0800": flat_step("0800")}
    most = with_0800([both, only_b, default, default])
    assert traveller_pair("0800", most, flat_on_a, city) == StopPair(
        "H2", "H3", "Plainpalais", "Rive"
    )

    # The extra days are not days of the board: carried on both of them and on one cell is
    # fewer than carried on both cells.
    extras = with_0800([both, default, only_b, only_b])
    assert traveller_pair("0800", extras, busy_flat, city).origin_hub == "H1"

    # A pair carried on an extra day only still qualifies: no refusal while one pair does.
    nobody = a_step("0800", (choice("a3", 4),), ())
    extra_only = with_0800([nobody, nobody, only_b, nobody])
    assert traveller_pair("0800", extra_only, busy_flat, city) == StopPair(
        "H2", "H3", "Plainpalais", "Rive"
    )
    # The same days in another order give the same pair.
    assert traveller_pair("0800", list(reversed(one_cell)), busy_flat, city).origin_hub == "H1"


def test_traveller_pair_ties_end_on_the_hub_ids() -> None:
    play_set = a_set()
    days = all_days(play_set)
    # Two pairs carried on the same days, with as many travellers on the flat day, between
    # hubs of the same names: the hub ids decide, not the order the city lists the options in.
    twins = (
        option("y1b", ("H3", "H1"), "pt_bike", 1),
        option("y2", ("H3", "H1"), "pt_only"),
        option("y3", ("H3", "H1"), "car", car_cost_chf=1.4),
        option("x1b", ("H2", "H1"), "pt_bike", 1),
        option("x2", ("H2", "H1"), "pt_only"),
        option("x3", ("H2", "H1"), "car", car_cost_chf=1.4),
    )
    same_names = replace(
        a_city(["0800", "0900", "1000"], twins),
        hubs=tuple(replace(hub, pt_station_ids=("S1",)) for hub in HUBS),
    )

    def bike(arc_id: str, origin: str) -> ChoiceRead:
        return ChoiceRead(arc_id, origin, "H1", "pt_bike", 2, 3.0, 1)

    step = a_step(
        "0800",
        (bike("y1b", "H3"), bike("x1b", "H2")),
        (OfferRead("y1b", "H3", "H1", 1.0), OfferRead("x1b", "H2", "H1", 1.0)),
    )
    carried = [replace(day, model={**day.model, "0800": step}) for day in days]

    found = traveller_pair("0800", carried, {"0800": None}, same_names)

    assert (found.origin_name, found.destination_name) == ("Gare", "Gare")
    assert (found.origin_hub, found.destination_hub) == ("H2", "H1")


def test_city_facts() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    city = bundle.manifest.city
    assert city.city_name == "Geneva"
    assert city.centre_name == "Gare"
    assert value(city.radius_km) == 1.0
    assert (value(city.hubs), value(city.stations), value(city.docks)) == (3, 3, 24)
    assert value(city.bikes_at_start) == 11
    assert value(city.pt_fare_chf) == FARE
    assert value(city.ride_cost_chf) == 0.6
    assert city.pt_fare_chf.producer == "lab_input"
    # The slope of the stored car costs against the distance: (1.8 - 1.4) ÷ (4 - 2) km.
    assert value(city.car_cost_per_km_chf) == pytest.approx(0.2)
    assert city.car_cost_per_km_chf.producer == "demonstrator"
    assert city.car_cost_per_km_chf.rule == CAR_COST_PER_KM_RULE
    assert {day: value(fee) for day, fee in city.parking_fee_chf.items()} == {
        "d1-0": 2.8,
        "d1-8": 2.8,
        "model-default": 2.8,
        "city-parking-5": 5,
        FLAT_DAY_ID: 2.8,
        "flat-city-parking-5": 5,
    }
    assert city.sources == SOURCES
    assert len(SOURCES) == 3
    hubs = {hub.id: hub.name for hub in bundle.city.hubs}
    assert hubs == {"H1": "Gare", "H2": "Plainpalais", "H3": "Rive"}
    assert [station.id for station in bundle.city.stations] == ["B1", "B2", "B3"]
    assert value(bundle.city.stations[0].capacity) == 10
    assert value(bundle.city.stations[0].seeded_stock) == 5
    assert [(line.origin_hub, line.destination_hub) for line in bundle.city.lines] == [
        ("H1", "H2"),
        ("H1", "H3"),
        ("H2", "H3"),
    ]

    # One distance only: the slope is a gap with its producer.
    one_car = [item for item in OPTIONS if item.arc_id != "c2"]
    lone = bundle_of(play_set, all_days(play_set), city=a_city(list(play_set.day.levels), one_car))
    assert lone.manifest.city.car_cost_per_km_chf == Figure(
        None, "demonstrator", CAR_COST_PER_KM_RULE
    )
    # A centre with no stop: the city's name.
    stopless = replace(
        a_city(list(play_set.day.levels)),
        stations=tuple(item for item in STATIONS if item.kind == "bs"),
    )
    assert bundle_of(play_set, all_days(play_set), city=stopless).manifest.city.centre_name == (
        "Geneva"
    )


def test_provenance() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    manifest = bundle.manifest
    assert manifest.data == "computed"
    assert manifest.scenario == 1
    assert manifest.set == "demo"
    assert manifest.reference_day_id == "model-default"
    assert manifest.step_minutes == 60
    assert manifest.steps == ("0800", "0900", "1000")
    assert manifest.day_length_steps == 3
    assert manifest.flat_price_chf == Figure(FLAT_PRICE, "lab_input")
    assert [item.id for item in manifest.extra_days] == ["model-default", "city-parking-5"]
    assert manifest.extra_days[1].kind == "city_card"
    provenance = manifest.provenance
    assert provenance.package_fingerprint == "pkg-123"
    assert provenance.solver_version == "12.0.1"
    assert provenance.set_file_hash == "set-abc"
    assert provenance.instance_hash == "instance-0800"
    assert provenance.dataset_hashes == {"gtfs": "g-1", "gbfs": "b-1"}
    assert provenance.rule_ids == (RULE, "chained-stock v1")

    document = a_document()
    document["data"] = "sample"
    document["stock_rule"] = "seeded"
    document["board"]["decisions"][1]["options"].append({"id": "more", "value": 1.5})
    document["board"]["cells"].append({"d1": "8", "d5": "more"})
    scaled = a_set(document)
    other = bundle_of(scaled, all_days(scaled))
    assert other.manifest.data == "sample"
    assert other.manifest.provenance.rule_ids == (RULE, "more-bikes v1")


def test_start_stock_only_when_it_differs() -> None:
    play_set = a_set()
    seeded = {item.station_id: item.inventory_start for item in STATION_BIKES}
    more = {**seeded, "B1": 8}
    model = {
        "d1-0": {t: model_step(t, start_stock=seeded) for t in ("0800", "0900", "1000")},
        "d1-8": {
            "0800": model_step("0800", start_stock=more),
            "0900": model_step("0900"),
            "1000": model_step("1000"),
        },
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    assert bundle.days.days["d1-0"].start_stock is None
    assert bundle.days.days["model-default"].start_stock is None
    stock = bundle.days.days["d1-8"].start_stock
    assert stock is not None
    assert [(item.id, value(item.bikes)) for item in stock] == [("B1", 8), ("B2", 0), ("B3", 6)]


def test_day_files() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    step = bundle.day_files["d1-0"].steps[0]
    assert step is not None
    assert step.time == "0800"
    pairs = {(item.origin_hub, item.destination_hub): item for item in step.pairs}
    assert set(pairs) == {("H1", "H2"), ("H2", "H3")}
    h12 = pairs[("H1", "H2")]
    assert value(h12.travellers.pt_bike) == 4
    assert [(item.arc_id, item.status) for item in h12.offers] == [
        ("a1b", "carried"),
        ("a2b", "carried"),
    ]
    assert value(h12.offers[0].bike_price_chf) == 1.0
    assert h12.offers[0].bike_price_chf.producer == "model"
    assert value(h12.offers[0].carried) == 3
    assert h12.offers[0].legs[0].mode == "BICYCLE"
    assert (h12.offers[0].legs[0].from_name, h12.offers[0].legs[0].to_name) == (
        "Gare",
        "Plainpalais",
    )
    h23 = pairs[("H2", "H3")]
    assert [(item.arc_id, item.status) for item in h23.offers] == [("b1b", "offered_nobody")]
    assert [(item.id, value(item.bikes)) for item in step.stations_end] == [
        ("B1", 3),
        ("B2", 3),
        ("B3", 3),
    ]
    flat_step_file = bundle.day_files[FLAT_DAY_ID].steps[0]
    assert flat_step_file is not None
    flat_offers = [o for p in flat_step_file.pairs for o in p.offers]
    assert {o.bike_price_chf.producer for o in flat_offers} == {"lab_input"}
    # An offer whose option the city does not hold has no legs.
    choices, offers = MODEL_0800
    unknown = a_step("0800", choices, (*offers, OfferRead("a9b", "H1", "H2", 1.0)))
    days = all_days(play_set)
    days = (replace(days[0], model={**days[0].model, "0800": unknown}), *days[1:])
    bare_step = bundle_of(play_set, days).day_files["d1-0"].steps[0]
    assert bare_step is not None
    bare = next(o for p in bare_step.pairs for o in p.offers if o.arc_id == "a9b")
    assert (bare.legs, bare.status) == ((), "offered_nobody")


# -- the bundle id and the index ----------------------------------------------------------


def test_bundle_id_stable() -> None:
    play_set = a_set()
    days = all_days(play_set)

    first = bundle_of(play_set, days, exported_at="2026-12-28T10:00:00+00:00")
    later = bundle_of(play_set, days, exported_at="2026-12-29T18:30:00+00:00")

    assert first.manifest.bundle_id == later.manifest.bundle_id
    assert first.manifest.exported_at != later.manifest.exported_at
    prefix, digest = first.manifest.bundle_id.rsplit("-", 1)
    assert prefix == "demo"
    assert len(digest) == 12
    int(digest, 16)
    changed_step = model_step("0900", start_empty=("B1", "B2"))
    changed = [replace(days[0], model={**days[0].model, "0900": changed_step}), *days[1:]]
    assert bundle_of(play_set, changed).manifest.bundle_id != first.manifest.bundle_id


def entry(
    bundle_id: str,
    exported_at: str,
    scenario: Any = 1,
    data: Any = "computed",
    board: str = "b1",
    pairs_with: str | None = None,
) -> IndexEntry:
    return IndexEntry(bundle_id, "set", scenario, data, exported_at, board, pairs_with)


def test_index_order_and_pairing() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))
    made = index_entry(bundle.manifest)
    assert made == IndexEntry(
        bundle.manifest.bundle_id,
        "demo",
        1,
        "computed",
        EXPORTED_AT,
        board_hash(bundle.manifest.board),
        None,
    )
    assert len(made.board_hash) == 12
    assert board_hash(bundle.manifest.board) != board_hash(Board((), ()))

    # The first export: the index holds it alone and names it the default.
    alone = updated_index(None, made)
    assert alone == BundleIndex(made.id, (made,))

    sample = entry("sample-1", "2026-12-20T00:00:00+00:00", data="sample")
    old = entry("computed-old", "2026-12-21T00:00:00+00:00")
    newer_sample = entry("sample-2", "2026-12-27T00:00:00+00:00", data="sample")
    index = BundleIndex("sample-1", (sample, old, newer_sample))

    # The newest computed bundle of scenario 1, even beside a newer sample one.
    added = updated_index(index, made)
    assert added.default == made.id
    assert [item.id for item in added.bundles] == [
        "sample-1",
        "computed-old",
        "sample-2",
        made.id,
    ]
    assert added.bundles[-1].exported_at == EXPORTED_AT
    # Only sample bundles: the newest of them.
    samples = updated_index(BundleIndex("sample-1", (sample,)), newer_sample)
    assert samples.default == "sample-2"
    # A scenario-2 bundle alone is still a default the index can name.
    lone_two = entry("two", "2026-12-22T00:00:00+00:00", scenario=2, data="sample")
    assert updated_index(None, lone_two).default == "two"
    # The same id again replaces its entry.
    again = updated_index(added, replace(made, exported_at="2026-12-30T00:00:00+00:00"))
    assert [item.id for item in again.bundles].count(made.id) == 1
    assert again.bundles[-1].exported_at == "2026-12-30T00:00:00+00:00"


def test_pairs_with_recomputed() -> None:
    first = entry("one-a", "2026-12-20T00:00:00+00:00")
    other_board = entry("one-other", "2026-12-26T00:00:00+00:00", board="b2")
    sample_one = entry("one-sample", "2026-12-27T00:00:00+00:00", data="sample")
    two = entry("two", "2026-12-21T00:00:00+00:00", scenario=2, pairs_with=None)
    index = updated_index(BundleIndex("one-a", (first, other_board, sample_one)), two)
    assert next(item for item in index.bundles if item.id == "two").pairs_with == "one-a"

    newer = entry("one-b", "2026-12-22T00:00:00+00:00")
    updated = updated_index(index, newer)

    paired = next(item for item in updated.bundles if item.id == "two")
    assert paired.pairs_with == "one-b"
    assert next(item for item in updated.bundles if item.id == "one-b").pairs_with is None
    # No scenario-1 bundle with the same board and data: none.
    lonely = entry("two-b", "2026-12-23T00:00:00+00:00", scenario=2, board="b9")
    final = updated_index(updated, lonely)
    assert next(item for item in final.bundles if item.id == "two-b").pairs_with is None


# -- errors ---------------------------------------------------------------------------------


def test_errors_name_what_they_refuse() -> None:
    missing = PlayDayNotStored("d1-0", "play/demo/d1-0/0123456789ab")
    assert (missing.day_id, missing.version_name) == ("d1-0", "play/demo/d1-0/0123456789ab")
    assert "d1-0" in str(missing)
    report = PlayRunsReportMissing("demo", "runs.json has no dataset_id")
    assert (report.set_id, report.reason) == ("demo", "runs.json has no dataset_id")
    assert "demo" in str(report)
    built = PlayInstanceNotBuilt("demo", "geneva-2026-11-26")
    assert (built.set_id, built.dataset_id) == ("demo", "geneva-2026-11-26")
    assert "geneva-2026-11-26" in str(built)


def test_missing_steps_are_gaps_in_the_stops_and_the_totals() -> None:
    play_set = a_set(with_levels(a_document(), AFTERNOON))
    times = list(AFTERNOON)
    model: dict[str, dict[str, StepRead | None]] = {
        "d1-0": {time: None if time == "1600" else model_step(time) for time in times},
        "d1-8": dict.fromkeys(times),
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    traveller, _, evening = bundle.manifest.stops
    assert isinstance(traveller, TravellerStop)
    assert isinstance(evening, EveningStop)
    assert evening.stations["d1-0"] == ()
    assert evening.inputs["d1-0"].stations_short_start == Figure(None, "simulation", RULE)
    assert traveller.inputs["d1-8"].bike_price_min_chf == Figure(None, "model")
    empty = bundle.days.days["d1-8"]
    assert all(step is None for step in empty.steps)
    assert empty.totals.travellers.pt_bike == Figure(None, "simulation", RULE)
    assert empty.totals.share_of_100.pt_bike == Figure(None, "simulation", LARGEST_REMAINDER_RULE)
    assert empty.totals.riders_of_100.value is None
    assert empty.totals.mean_bike_price_chf.value is None
    assert empty.totals.steps_present == ()


INTERMODAL = 1.2


def test_price_vs_flat_intermodal() -> None:
    from pricing_demo.domain.play_export import choice_price_vs_flat, step_price_vs_flat

    # A bike + PT trip of one leg at 1.0 under the integrated fare pays 1.0 + 1.2; against the
    # flat price it differs by the bike price only: the fare actually charged is subtracted.
    trip = replace(choice("a1b", 1, 1.0), price_paid_chf=1.0 + INTERMODAL)
    assert choice_price_vs_flat(trip, FLAT_PRICE, INTERMODAL) == pytest.approx(1.0 - FLAT_PRICE)
    step = replace(model_step("0900"), choices=(replace(trip, travellers=2),))
    with_fare = replace(step, pt_fare_intermodal_chf=INTERMODAL)
    assert step_price_vs_flat(with_fare, FLAT_PRICE) == pytest.approx(1.0 - FLAT_PRICE)
    # Without the integrated fare the PT fare is what the trip was charged.
    assert step_price_vs_flat(step, FLAT_PRICE) == pytest.approx(1.0 + INTERMODAL - 2 - FARE)

    document = a_document()
    document["scenario"] = 2
    document["fixed_goals"]["pt_fare_intermodal_chf"] = INTERMODAL
    play_set = a_set(document)
    days = tuple(
        replace(day, goals={**day.goals, "pt_fare_intermodal_chf": INTERMODAL})
        for day in all_days(play_set)
    )
    city = bundle_of(play_set, days).manifest.city
    assert city.pt_fare_intermodal_chf == Figure(INTERMODAL, "lab_input")
    assert city.pt_fare_chf == Figure(FARE, "lab_input")
    assert bundle_of(a_set(), all_days(a_set())).manifest.city.pt_fare_intermodal_chf is None


def test_a_null_intermodal_fare_keeps_the_bundle_id() -> None:
    from pricing_demo.domain.play_export import bundle_id_of

    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))
    assert bundle.manifest.city.pt_fare_intermodal_chf is None
    with_fare = replace(
        bundle,
        manifest=replace(
            bundle.manifest,
            city=replace(bundle.manifest.city, pt_fare_intermodal_chf=Figure(1.2, "lab_input")),
        ),
    )

    assert bundle_id_of(with_fare) != bundle_id_of(bundle)
