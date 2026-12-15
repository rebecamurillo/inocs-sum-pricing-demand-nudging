from dataclasses import replace
from datetime import UTC, datetime

import pytest

from pricing_demo.domain.derived_result import SimulationSummary
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.pricing_versions import PricingGoals, new_draft_goals
from pricing_demo.domain.read_model import (
    HubPairRow,
    HubRow,
    RouteLeg,
    RouteOptionRow,
    StationBikesRow,
)
from pricing_demo.domain.slot_summary import (
    ADVANCED_NUMBERS,
    SLOT_SUMMARY_DERIVATION_VERSION,
    SlotSummary,
    slot_reading,
    summarise_slot,
)
from pricing_demo.domain.solves import SolveQuality, SolveRow

AT = datetime(2026, 12, 7, 9, 0, tzinfo=UTC)
SLOT = "geneva-3km.v1.A.0800"


def leg(mode: str, metres: float, line: str | None = None) -> RouteLeg:
    return RouteLeg(mode, metres / 5, metres, "street" if line is None else "shape", line)


def route(arc: str, origin: str, destination: str, legs: list[RouteLeg], k: int) -> RouteOptionRow:
    return RouteOptionRow(
        arc,
        origin,
        destination,
        "pt_bike",
        sum(item.duration_s for item in legs),
        0.0,
        sum(item.distance_m for item in legs),
        tuple(legs),
        None,
        k,
    )


def bike(arc: str, origin: str, destination: str, flow: float, price: float) -> SolveRow:
    return SolveRow(arc, origin, destination, "PT+Bike", 0.0, flow, price, price, 0.0, None)


def other(arc: str, origin: str, destination: str, kind: str, flow: float) -> SolveRow:
    return SolveRow(arc, origin, destination, kind, 0.0, flow, None, None, None, None)  # type: ignore[arg-type]


# Three hub pairs; the lowest price 0.50 is offered on two of them (a tie), the highest 1.50 on
# the third. Bike rides q·k: a1 10·1 = 10, a2 5·2 = 10, a3 2·1 = 2; Σ q·k = 22.
OPTIONS = [
    route("a1", "H1", "H2", [leg("BICYCLE", 1000), leg("TRAM", 2000, "12")], 1),
    route(
        "a2",
        "H1",
        "H3",
        [leg("BICYCLE", 800), leg("BUS", 1500, "5"), leg("BICYCLE", 700)],
        2,
    ),
    route("a3", "H2", "H3", [leg("BICYCLE", 2000), leg("RAIL", 4000, "L1")], 1),
]
ROWS = [
    bike("a1", "H1", "H2", 10.0, 0.5),
    bike("a2", "H1", "H3", 5.0, 0.5),
    bike("a3", "H2", "H3", 2.0, 1.5),
    other("p1", "H1", "H2", "PT-Only", 3.0),
    other("p2", "H1", "H3", "PT-Only", 4.0),
    other("p3", "H2", "H3", "PT-Only", 5.0),
    other("c1", "H1", "H2", "Car", 1.0),
    other("c2", "H1", "H3", "Car", 1.0),
    other("c3", "H2", "H3", "Car", 1.0),
]
HUBS = [HubRow(hub, f"Hub {hub}", 46.2, 6.1, None, (), (), ()) for hub in ("H1", "H2", "H3")]
PAIRS = [
    HubPairRow("H1", "H2", 14.0, 1000.0),
    HubPairRow("H1", "H3", 10.0, 1000.0),
    HubPairRow("H2", "H3", 8.0, 1000.0),
]
STATIONS = [StationBikesRow("s1", 10.0, 5.0)]
QUALITY = SolveQuality(2, "OPTIMAL", None, 0.01, 3.5, 1, False)


def goals() -> PricingGoals:
    return new_draft_goals(None).replacing({"cost_bike_chf": 1.0})


def simulation(
    scheme: str, per_mode: dict[str, int], rides: int, revenue: float
) -> SimulationSummary:
    return SimulationSummary(
        f"key-{scheme}",
        scheme,
        "balanced-score",
        1,
        {},
        sum(per_mode.values()) + 1,
        per_mode,
        2,
        1,
        rides,
        revenue,
        1,
        0,
    )


MODEL = simulation("model_prices", {"pt_bike": 15, "pt_only": 10, "car": 5}, 20, 12.0)
FLAT = simulation("flat", {"pt_bike": 18, "pt_only": 8, "car": 4}, 25, 25.0)


def summarise(
    rows: list[SolveRow] = ROWS,
    options: list[RouteOptionRow] = OPTIONS,
    model: SimulationSummary = MODEL,
    flat: SimulationSummary = FLAT,
    failed: int = 0,
) -> SlotSummary:
    return summarise_slot(
        slot_id=SLOT,
        rows=rows,
        options=options,
        deltas=[],
        station_bikes=STATIONS,
        hubs=HUBS,
        hub_pairs=PAIRS,
        quality=QUALITY,
        model_simulation=model,
        flat_simulation=flat,
        goals=goals(),
        failed_queries=failed,
        rule_id="balanced-score",
        rule_version=1,
        created_at=AT,
    )


def value(summary: SlotSummary, name: str) -> float | int | None:
    return summary.numbers[name].value


def test_the_row_is_keyed_by_slot_derivation_and_rule() -> None:
    summary = summarise()

    assert summary.key == (SLOT, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 1)
    assert SLOT_SUMMARY_DERIVATION_VERSION == 1
    assert summary.created_at == AT
    assert summary.solver_status_name == "OPTIMAL"


def test_the_model_numbers_of_a_hand_computed_slot() -> None:
    summary = summarise()

    assert value(summary, "ridership") == 17.0
    assert value(summary, "travellers_pt_bike") == 17.0
    assert value(summary, "travellers_pt_only") == 12.0
    assert value(summary, "travellers_car") == 3.0
    assert value(summary, "modal_split_pt_bike") == pytest.approx(17 / 32)
    assert value(summary, "mean_bike_price") == pytest.approx(13 / 22)
    assert value(summary, "bike_price_min") == 0.5
    assert value(summary, "bike_price_max") == 1.5
    assert value(summary, "revenue") == pytest.approx(13.0)
    assert value(summary, "cost") == pytest.approx(22.0)
    assert value(summary, "profit") == pytest.approx(-9.0)
    assert value(summary, "bike_rides") == pytest.approx(22.0)
    assert value(summary, "rides_under_cost") == pytest.approx(20.0)
    assert value(summary, "rides_under_cost_share") == pytest.approx(20 / 22)
    assert value(summary, "stations_empty_start") == 0
    assert value(summary, "stations_full_start") == 0
    assert value(summary, "stations_empty_end") == 0
    assert value(summary, "stations_full_end") == 0
    assert value(summary, "hub_pairs_with_bike_option") == 3


def test_the_solve_quality_and_the_failed_queries() -> None:
    summary = summarise(failed=4)

    assert value(summary, "solver_status") == 2
    assert value(summary, "gap_pct") == 0.01
    assert value(summary, "time_limit_reached") == 0
    assert value(summary, "failed_trip_planner_queries") == 4


def test_both_simulations_flat_against_model() -> None:
    summary = summarise()

    assert value(summary, "model_prices_ridership") == 15
    assert value(summary, "flat_ridership") == 18
    assert value(summary, "model_prices_revenue") == 12.0
    assert value(summary, "model_prices_cost") == pytest.approx(20.0)
    assert value(summary, "model_prices_profit") == pytest.approx(-8.0)
    assert value(summary, "flat_profit") == pytest.approx(0.0)
    assert value(summary, "model_prices_mean_bike_price") == pytest.approx(0.6)
    assert value(summary, "flat_mean_bike_price") == pytest.approx(1.0)
    assert value(summary, "model_prices_stations_empty") == 1
    assert value(summary, "flat_stations_full") == 0
    assert value(summary, "model_prices_travellers_pt_only") == 10
    assert value(summary, "flat_travellers_car") == 4
    assert value(summary, "model_prices_bike_rides") == 20
    assert value(summary, "flat_bike_rides") == 25
    assert value(summary, "model_prices_displaced") == 2
    assert value(summary, "flat_unserved") == 1


def test_the_lowest_option_breaks_its_tie_by_origin_destination_and_arc() -> None:
    lowest = summarise().lowest_option

    assert lowest is not None
    # a1 (H1 → H2) and a2 (H1 → H3) are both offered at 0.50: H2 comes before H3.
    assert (lowest.arc_id, lowest.origin_hub, lowest.destination_hub) == ("a1", "H1", "H2")
    assert (lowest.origin_name, lowest.destination_name) == ("Hub H1", "Hub H2")
    assert lowest.bike_price == OptionalNumber(0.5, "chf_per_bike_leg", "model", "headline")
    assert [(item.mode, item.line, item.distance.value) for item in lowest.legs] == [
        ("BICYCLE", None, 1000),
        ("TRAM", "12", 2000),
    ]
    assert lowest.bike_leg_distance.value == 1000
    assert lowest.trip_distance.value == 3000
    assert lowest.duration.value == 600
    assert lowest.bike_legs.value == 1
    assert lowest.options_at_price.value == 2


def test_the_highest_option_and_a_tie_on_the_highest_price() -> None:
    highest = summarise().highest_option
    assert highest is not None
    assert (highest.arc_id, highest.options_at_price.value) == ("a3", 1)
    assert highest.bike_leg_distance.value == 2000
    assert highest.trip_distance.value == 6000

    # A second option at 1.50, on the pair H1 → H3, comes first; the arc id breaks a tie within
    # a pair.
    rows = [*ROWS, bike("a5", "H1", "H3", 1.0, 1.5), bike("a4", "H1", "H3", 1.0, 1.5)]
    options = [
        *OPTIONS,
        route("a4", "H1", "H3", [leg("BICYCLE", 300)], 1),
        route("a5", "H1", "H3", [leg("BICYCLE", 400)], 1),
    ]
    tied = summarise(rows=rows, options=options).highest_option
    assert tied is not None
    assert (tied.arc_id, tied.options_at_price.value) == ("a4", 3)


def test_the_floor_options_keep_their_distances() -> None:
    floor = summarise().floor_options

    assert [
        (item.arc_id, item.bike_leg_distance.value, item.trip_distance.value) for item in floor
    ] == [("a1", 1000, 3000), ("a2", 1500, 3000)]
    assert {item.bike_leg_distance.source for item in floor} == {"trip_planner"}


def test_the_ride_weighted_mean_distances() -> None:
    summary = summarise()

    # Σ q·(bike-leg distance) / Σ q·k = (10·1000 + 5·1500 + 2·2000) / 22.
    assert value(summary, "mean_bike_leg_distance") == pytest.approx(21500 / 22)
    # Σ q·k·(trip distance) / Σ q·k = (10·3000 + 10·3000 + 2·6000) / 22.
    assert value(summary, "mean_trip_distance") == pytest.approx(72000 / 22)


def test_the_source_and_group_of_every_value() -> None:
    summary = summarise()
    numbers = summary.numbers

    for name in ("bike_price_min", "bike_price_max", "solver_status", "gap_pct"):
        assert numbers[name].source == "model", name
    for name in ("mean_bike_price", "revenue", "cost", "profit", "rides_under_cost"):
        assert numbers[name].source == "derived", name
    for name in ("mean_bike_leg_distance", "mean_trip_distance", "failed_trip_planner_queries"):
        assert numbers[name].source == "trip_planner", name
    for name, item in numbers.items():
        if name.startswith(("model_prices_", "flat_")):
            assert item.source == "simulation", name
    advanced = {
        "solver_status",
        "gap_pct",
        "time_limit_reached",
        "failed_trip_planner_queries",
        "rides_under_cost",
        "rides_under_cost_share",
        "model_prices_displaced",
        "model_prices_unserved",
        "flat_displaced",
        "flat_unserved",
        "hub_pairs_with_bike_option",
    }
    assert advanced == set(ADVANCED_NUMBERS)
    for name, item in numbers.items():
        assert item.group == ("advanced" if name in advanced else "headline"), name
    for option in (summary.lowest_option, summary.highest_option):
        assert option is not None
        assert option.bike_price.source == "model"
        assert {option.trip_distance.source, option.duration.source} == {"trip_planner"}
        assert {item.distance.source for item in option.legs} == {"trip_planner"}


def test_a_slot_with_no_bike_ride_has_null_means_and_no_division() -> None:
    # Offered, but the model's flows on them are 0: Σ q·k = 0, and no simulated bike ride.
    rows = [replace(item, flow=0.0) if item.type == "PT+Bike" else item for item in ROWS]
    model = replace(MODEL, bike_rides=0, bike_revenue_chf=0.0)

    summary = summarise(rows=rows, model=model)

    for name in ("mean_bike_price", "mean_bike_leg_distance", "mean_trip_distance"):
        assert summary.numbers[name].value is None, name
    assert summary.numbers["mean_bike_price"].source == "derived"
    assert summary.numbers["mean_bike_leg_distance"].source == "trip_planner"
    assert summary.numbers["model_prices_mean_bike_price"] == OptionalNumber(
        None, "chf_per_bike_leg", "simulation", "headline"
    )
    assert value(summary, "rides_under_cost_share") is None
    # The min, max and options still come from the offered options.
    assert (value(summary, "bike_price_min"), value(summary, "bike_price_max")) == (0.5, 1.5)
    assert summary.lowest_option is not None
    assert summary.highest_option is not None


def test_a_slot_offering_no_bike_option_has_null_prices_and_options() -> None:
    rows = [item for item in ROWS if item.type != "PT+Bike"]

    summary = summarise(rows=rows)

    assert (summary.lowest_option, summary.highest_option, summary.floor_options) == (
        None,
        None,
        (),
    )
    assert summary.numbers["bike_price_min"] == OptionalNumber(
        None, "chf_per_bike_leg", "model", "headline"
    )
    assert value(summary, "bike_price_max") is None
    assert value(summary, "mean_bike_price") is None
    assert value(summary, "mean_trip_distance") is None
    assert value(summary, "hub_pairs_with_bike_option") == 0


def test_an_offered_option_without_stored_bike_legs_raises() -> None:
    options = [replace(OPTIONS[0], bike_legs=None), *OPTIONS[1:]]

    with pytest.raises(ValueError, match="a1"):
        summarise(options=options)


def test_the_record_round_trips() -> None:
    summary = summarise(failed=2)

    again = SlotSummary.from_record(
        summary.slot_id,
        summary.derivation_version,
        summary.rule_id,
        summary.rule_version,
        summary.record(),
        summary.created_at,
    )

    assert again == summary
    empty = summarise(rows=[item for item in ROWS if item.type != "PT+Bike"])
    assert SlotSummary.from_record(SLOT, 1, "balanced-score", 1, empty.record(), AT) == empty


def test_a_priced_slot_without_a_current_row_reads_not_summarised() -> None:
    assert slot_reading(True, None) == "not_summarised"


def test_a_priced_slot_with_a_row_reads_summarised() -> None:
    assert slot_reading(True, summarise()) == "summarised"


def test_a_slot_not_priced_reads_not_priced() -> None:
    assert slot_reading(False, None) == "not_priced"
    assert slot_reading(False, summarise()) == "not_priced"
