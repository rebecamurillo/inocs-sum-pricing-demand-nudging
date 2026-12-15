from collections.abc import Mapping, Sequence
from datetime import UTC, datetime

import pytest

from pricing_demo.domain.day_figures import DaySlotState, day_figures
from pricing_demo.domain.numbers import NumberSource, OptionalNumber
from pricing_demo.domain.slot_summary import FloorOption, SlotOption, SlotSummary

AT = datetime(2026, 12, 7, 9, 0, tzinfo=UTC)
VERSION = "geneva-3km.v1.A"
RULE = "balanced-score v1"


def n(
    value: float | int | None, unit: str = "x", source: NumberSource = "derived"
) -> OptionalNumber:
    return OptionalNumber(value, unit, source, "headline")


def option(price: float, at_price: int = 1, arc: str = "a1") -> SlotOption:
    return SlotOption(
        arc,
        "H1",
        "H2",
        "Hub H1",
        "Hub H2",
        n(price, "chf_per_bike_leg", "model"),
        (),
        n(1000.0, "m", "trip_planner"),
        n(3000.0, "m", "trip_planner"),
        n(900.0, "s", "trip_planner"),
        n(1, "bike_legs", "trip_planner"),
        n(at_price, "options"),
    )


def floor(bike: float | None, trip: float | None, arc: str = "f") -> FloorOption:
    return FloorOption(arc, "H1", "H2", n(bike, "m", "trip_planner"), n(trip, "m", "trip_planner"))


def summary(
    time: str,
    *,
    rides: float = 10.0,
    mean: float | None = 1.0,
    bike_leg: float | None = 1000.0,
    trip: float | None = 3000.0,
    lowest: tuple[float, int] | None = (0.5, 1),
    highest: tuple[float, int] | None = (1.5, 1),
    floors: Sequence[FloorOption] = (),
    travellers: Mapping[str, Mapping[str, float]] | None = None,
    profit: Mapping[str, float] | None = None,
    ridership: Mapping[str, float] | None = None,
    revenue: Mapping[str, float] | None = None,
    simulated_rides: Mapping[str, float] | None = None,
    stations: Mapping[str, tuple[int, int]] | None = None,
) -> SlotSummary:
    """A slot summary with the numbers the day reads, each set by the test or a default."""
    split = travellers or {
        "model_prices": {"pt_bike": 10, "pt_only": 50, "car": 40},
        "flat": {"pt_bike": 5, "pt_only": 50, "car": 45},
    }
    numbers: dict[str, OptionalNumber] = {
        "bike_rides": n(rides, "bike_rides"),
        "mean_bike_price": n(mean, "chf_per_bike_leg"),
        "mean_bike_leg_distance": n(bike_leg, "m", "trip_planner"),
        "mean_trip_distance": n(trip, "m", "trip_planner"),
        "bike_price_min": n(None if lowest is None else lowest[0], "chf_per_bike_leg", "model"),
        "bike_price_max": n(None if highest is None else highest[0], "chf_per_bike_leg", "model"),
    }
    for scheme in ("model_prices", "flat"):
        for mode, count in split[scheme].items():
            numbers[f"{scheme}_travellers_{mode}"] = n(count, "travellers", "simulation")
        numbers[f"{scheme}_profit"] = n((profit or {}).get(scheme, 0.0), "chf", "simulation")
        numbers[f"{scheme}_ridership"] = n(
            (ridership or {}).get(scheme, split[scheme]["pt_bike"]), "travellers", "simulation"
        )
        numbers[f"{scheme}_revenue"] = n((revenue or {}).get(scheme, 0.0), "chf", "simulation")
        numbers[f"{scheme}_bike_rides"] = n(
            (simulated_rides or {}).get(scheme, 0), "bike_rides", "simulation"
        )
        empty, full = (stations or {}).get(scheme, (3, 2))
        numbers[f"{scheme}_stations_empty"] = n(empty, "stations", "simulation")
        numbers[f"{scheme}_stations_full"] = n(full, "stations", "simulation")
    return SlotSummary(
        f"{VERSION}.{time}",
        1,
        "balanced-score",
        1,
        numbers,
        None if lowest is None else option(lowest[0], lowest[1], f"low-{time}"),
        None if highest is None else option(highest[0], highest[1], f"high-{time}"),
        tuple(floors),
        "OPTIMAL",
        AT,
    )


def slot(
    item: SlotSummary, state: DaySlotState = "summarised"
) -> tuple[str, DaySlotState, SlotSummary | None]:
    return (item.slot_id, state, item)


def test_the_day_mean_is_weighted_by_the_rides_and_differs_from_the_mean_of_slot_means() -> None:
    # 08:00: 30 rides at 1.00; 09:00: 10 rides at 2.00. (30·1 + 10·2) / 40 = 1.25; the plain
    # mean of the slot means would be 1.50.
    found = day_figures(
        [
            slot(summary("0800", rides=30, mean=1.0, bike_leg=1000, trip=4000)),
            slot(summary("0900", rides=10, mean=2.0, bike_leg=2000, trip=8000)),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert found.mean_bike_price.value == pytest.approx(1.25)
    assert found.mean_bike_price.value != pytest.approx((1.0 + 2.0) / 2)
    assert found.mean_bike_price.unit == "chf_per_bike_leg"
    assert found.mean_bike_price.source == "derived"
    assert found.mean_bike_price.runs == 2
    assert found.mean_bike_leg_distance.value == pytest.approx((30 * 1000 + 10 * 2000) / 40)
    assert found.mean_bike_leg_distance.source == "trip_planner"
    assert found.mean_trip_distance.value == pytest.approx((30 * 4000 + 10 * 8000) / 40)
    assert found.runs == 2


def test_n_counts_only_the_summarised_slots() -> None:
    found = day_figures(
        [
            slot(summary("0800")),
            ("geneva-3km.v1.A.0900", "not_priced", None),
            slot(summary("1000")),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert found.runs == 2
    assert found.mean_bike_price.runs == 2
    assert found.profit.model.runs == 2


def test_a_not_summarised_slot_is_absent_from_every_figure_and_from_n() -> None:
    kept = summary("0800", rides=10, mean=1.0)
    # Every figure of this slot would change the day if it were read.
    left_out = summary(
        "0900",
        rides=1000,
        mean=9.0,
        lowest=(0.01, 5),
        highest=(9.9, 5),
        travellers={
            "model_prices": {"pt_bike": 999, "pt_only": 0, "car": 0},
            "flat": {"pt_bike": 0, "pt_only": 0, "car": 999},
        },
        profit={"model_prices": 1e6, "flat": -1e6},
        ridership={"model_prices": 999, "flat": 0},
        revenue={"model_prices": 1e6, "flat": 0},
        simulated_rides={"model_prices": 10, "flat": 10},
    )
    alone = day_figures([slot(kept)], 0.6, RULE)

    states: tuple[DaySlotState, ...] = (
        "not_summarised",
        "not_priced",
        "waiting_again",
        "running_again",
    )
    for state in states:
        found = day_figures([slot(kept), slot(left_out, state)], 0.6, RULE)
        assert found == alone, state
    assert alone is not None
    assert alone.runs == 1
    assert [item.slot_id for item in alone.slots] == [kept.slot_id]


def test_day_figures_are_null_when_no_slot_is_summarised() -> None:
    assert day_figures([slot(summary("0800"), "not_summarised")], 0.6, RULE) is None
    assert day_figures([], 0.6, RULE) is None


def test_a_slot_with_no_ride_adds_nothing_and_a_day_mean_over_no_ride_is_null() -> None:
    no_ride = summary("0800", rides=0, mean=None, bike_leg=None, trip=None)
    found = day_figures([slot(no_ride), slot(summary("0900", rides=10, mean=2.0))], 0.6, RULE)

    assert found is not None
    assert found.mean_bike_price.value == pytest.approx(2.0)
    assert found.mean_bike_price.runs == 2

    nothing = day_figures([slot(no_ride)], 0.6, RULE)
    assert nothing is not None
    assert nothing.mean_bike_price.value is None
    assert nothing.mean_bike_price.unit == "chf_per_bike_leg"
    assert nothing.mean_bike_price.source == "derived"
    assert nothing.mean_bike_price.runs == 1
    assert nothing.mean_bike_leg_distance.value is None
    assert nothing.mean_trip_distance.value is None


def test_the_lowest_price_at_the_allowed_floor_with_its_slot_and_option() -> None:
    found = day_figures(
        [
            slot(summary("0800", lowest=(0.8, 1))),
            slot(summary("0900", lowest=(0.6, 2))),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    lowest = found.lowest
    assert lowest.price.value == pytest.approx(0.6)
    assert lowest.price.source == "model"
    assert lowest.price.runs == 2
    assert lowest.slot_id == f"{VERSION}.0900"
    assert lowest.option is not None
    assert lowest.option.arc_id == "low-0900"
    assert lowest.at_lowest_allowed is True


def test_the_lowest_price_above_the_allowed_floor() -> None:
    found = day_figures([slot(summary("0800", lowest=(0.75, 1)))], 0.6, RULE)

    assert found is not None
    assert found.lowest.at_lowest_allowed is False


def test_ties_within_1e_9_go_to_the_earliest_slot() -> None:
    found = day_figures(
        [
            slot(summary("0800", lowest=(0.6 + 4e-10, 1), highest=(2.0, 1))),
            slot(summary("0900", lowest=(0.6, 1), highest=(2.0 + 4e-10, 1))),
            slot(summary("1000", lowest=(0.6 - 4e-10, 1), highest=(2.0 - 4e-10, 1))),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert found.lowest.slot_id == f"{VERSION}.0800"
    assert found.highest.slot_id == f"{VERSION}.0800"
    assert found.lowest.at_lowest_allowed is True


def test_the_floor_group_spans_every_slot_at_the_lowest_price_with_its_range_and_median() -> None:
    found = day_figures(
        [
            slot(
                summary(
                    "0800",
                    lowest=(0.6, 2),
                    floors=[floor(800, 2000, "a"), floor(1200, 5000, "b")],
                )
            ),
            slot(summary("0900", lowest=(0.9, 1), floors=[floor(99999, 99999, "c")])),
            slot(
                summary(
                    "1000",
                    lowest=(0.6, 2),
                    floors=[floor(400, 1000, "d"), floor(2000, None, "e")],
                )
            ),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    group = found.lowest.floor
    assert group is not None
    assert group.options.value == 4
    assert group.options.runs == 2
    assert group.bike_leg_distance_min.value == 400
    assert group.bike_leg_distance_max.value == 2000
    # An even count: the mean of the two middle values (800, 1200).
    assert group.bike_leg_distance_median.value == pytest.approx(1000)
    # Three trip distances (one null adds nothing): 1000, 2000, 5000.
    assert group.trip_distance_median.value == pytest.approx(2000)
    assert group.bike_leg_distance_median.source == "trip_planner"
    assert group.bike_leg_distance_median.unit == "m"


def test_the_highest_price_with_a_tie_counts_the_other_options_at_that_price() -> None:
    found = day_figures(
        [
            slot(summary("0800", highest=(1.4, 1))),
            slot(summary("0900", highest=(1.8, 2))),
            slot(summary("1000", highest=(1.8, 3))),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    highest = found.highest
    assert highest.price.value == pytest.approx(1.8)
    assert highest.price.source == "model"
    assert highest.slot_id == f"{VERSION}.0900"
    assert highest.option is not None
    assert highest.option.arc_id == "high-0900"
    assert highest.other_options_at_price is not None
    assert highest.other_options_at_price.value == 4
    assert highest.other_options_at_price.runs == 2


def test_a_slot_with_no_bike_option_adds_nothing_to_the_lowest_and_highest() -> None:
    found = day_figures(
        [
            slot(summary("0800", lowest=None, highest=None, rides=0, mean=None)),
            slot(summary("0900", lowest=(0.7, 1), highest=(1.1, 1))),
        ],
        0.6,
        RULE,
    )
    assert found is not None
    assert found.lowest.price.value == pytest.approx(0.7)
    assert found.lowest.price.runs == 1
    assert found.bike_price_min.value == pytest.approx(0.7)
    assert found.bike_price_max.value == pytest.approx(1.1)
    assert found.bike_price_max.runs == 1

    none = day_figures([slot(summary("0800", lowest=None, highest=None))], 0.6, RULE)
    assert none is not None
    assert none.lowest.price.value is None
    assert none.lowest.price.source == "model"
    assert none.lowest.slot_id is None
    assert none.lowest.option is None
    assert none.lowest.at_lowest_allowed is None
    assert none.lowest.floor is None
    assert none.highest.price.value is None
    assert none.highest.other_options_at_price is None
    assert none.bike_price_min.value is None


def test_the_min_and_max_bike_price_per_slot_and_for_the_day() -> None:
    found = day_figures(
        [
            slot(summary("0800", lowest=(0.7, 1), highest=(1.2, 1))),
            slot(summary("0900", lowest=(0.65, 1), highest=(1.9, 1))),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert [(item.bike_price_min.value, item.bike_price_max.value) for item in found.slots] == [
        (0.7, 1.2),
        (0.65, 1.9),
    ]
    assert found.bike_price_min.value == pytest.approx(0.65)
    assert found.bike_price_max.value == pytest.approx(1.9)
    assert found.bike_price_min.runs == 2


def test_the_modal_split_sums_the_travellers_and_the_car_share_change_is_model_minus_flat() -> None:
    found = day_figures(
        [
            slot(
                summary(
                    "0800",
                    travellers={
                        "model_prices": {"pt_bike": 20, "pt_only": 40, "car": 40},
                        "flat": {"pt_bike": 10, "pt_only": 40, "car": 50},
                    },
                )
            ),
            slot(
                summary(
                    "0900",
                    travellers={
                        "model_prices": {"pt_bike": 30, "pt_only": 50, "car": 20},
                        "flat": {"pt_bike": 20, "pt_only": 50, "car": 30},
                    },
                )
            ),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert {mode: item.value for mode, item in found.modal_split_model.travellers.items()} == {
        "pt_bike": 50,
        "pt_only": 90,
        "car": 60,
    }
    assert found.modal_split_flat.travellers["car"].value == 80
    assert found.modal_split_model.car_share.value == pytest.approx(60 / 200)
    assert found.modal_split_flat.car_share.value == pytest.approx(80 / 200)
    assert found.modal_split_flat.car_share.source == "simulation"
    # 30.0 % against 40.0 %: a fall reads -10 points.
    assert found.car_share_change.value == pytest.approx(-10.0)
    assert found.car_share_change.unit == "points"
    assert found.car_share_change.runs == 2
    assert found.rule_name == RULE
    assert [item.car_share_change.value for item in found.slots] == [
        pytest.approx(-10.0),
        pytest.approx(-10.0),
    ]
    assert found.slots[0].car_share_model.value == pytest.approx(0.4)


def test_profit_ridership_and_mean_price_paid_are_compared_model_minus_flat() -> None:
    found = day_figures(
        [
            slot(
                summary(
                    "0800",
                    profit={"model_prices": 30.0, "flat": 20.0},
                    ridership={"model_prices": 15, "flat": 10},
                    revenue={"model_prices": 12.0, "flat": 8.0},
                    simulated_rides={"model_prices": 10, "flat": 8},
                )
            ),
            slot(
                summary(
                    "0900",
                    profit={"model_prices": 5.0, "flat": 10.0},
                    ridership={"model_prices": 5, "flat": 6},
                    revenue={"model_prices": 3.0, "flat": 2.0},
                    simulated_rides={"model_prices": 5, "flat": 2},
                )
            ),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert (found.profit.model.value, found.profit.flat.value) == (35.0, 30.0)
    assert found.profit.change.value == pytest.approx(5.0)
    assert found.profit.change.source == "simulation"
    assert (found.ridership.model.value, found.ridership.flat.value) == (20, 16)
    assert found.ridership.change.value == 4
    assert found.mean_price_paid.model.value == pytest.approx(15.0 / 15)
    assert found.mean_price_paid.flat.value == pytest.approx(10.0 / 10)
    assert found.mean_price_paid.change.value == pytest.approx(0.0)
    assert found.mean_price_paid.model.unit == "chf_per_bike_leg"


def test_a_mean_price_paid_over_no_simulated_ride_is_null() -> None:
    found = day_figures(
        [slot(summary("0800", simulated_rides={"model_prices": 0, "flat": 4}))], 0.6, RULE
    )

    assert found is not None
    assert found.mean_price_paid.model.value is None
    assert found.mean_price_paid.change.value is None
    assert found.mean_price_paid.change.runs == 1


def test_stations_empty_or_full_are_per_slot_only_and_never_a_day_figure() -> None:
    found = day_figures(
        [
            slot(summary("0800", stations={"model_prices": (1, 2), "flat": (3, 4)})),
            slot(summary("0900", stations={"model_prices": (5, 6), "flat": (7, 8)})),
        ],
        0.6,
        RULE,
    )

    assert found is not None
    assert [
        (
            item.stations_empty_model.value,
            item.stations_full_model.value,
            item.stations_empty_flat.value,
            item.stations_full_flat.value,
        )
        for item in found.slots
    ] == [(1, 2, 3, 4), (5, 6, 7, 8)]
    day_fields = set(vars(found))
    assert not any("station" in name for name in day_fields)
