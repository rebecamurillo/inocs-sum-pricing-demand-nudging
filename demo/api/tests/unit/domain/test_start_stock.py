"""The start stock of a slot: the rules `more-bikes v1` and `chained-stock v1` (story p1-3)."""

import hashlib
import json

import pytest

from pricing_demo.domain.pricing_versions import StockRuleNotAllowed, StockScaleNotAllowed
from pricing_demo.domain.read_model import StationBikesRow
from pricing_demo.domain.start_stock import (
    CHAINED,
    CHAINED_STOCK_RULE,
    MORE_BIKES_RULE,
    SEEDED,
    STOCK_RULES,
    STOCK_SCALE_MAX,
    STOCK_SCALE_MIN,
    StartStock,
    chained,
    check_stock_rule,
    check_stock_scale,
    more_bikes,
    round_half_up,
    with_start,
)

STATIONS = (
    StationBikesRow("s1", 20, 15),  # 1.5 x 15 = 22.5 → 23, capped at 20: 3 do not fit
    StationBikesRow("s2", 20, 3),  # 1.5 x 3 = 4.5 → 5 (half up, never banker's 4)
    StationBikesRow("s3", 10, 0),
)


def test_the_rules_and_bounds() -> None:
    assert STOCK_RULES == (SEEDED, CHAINED) == ("seeded", "chained-stock")
    assert (CHAINED_STOCK_RULE, MORE_BIKES_RULE) == ("chained-stock v1", "more-bikes v1")
    assert (STOCK_SCALE_MIN, STOCK_SCALE_MAX) == (1, 2)


@pytest.mark.parametrize(
    ("value", "expected"), [(4.5, 5), (2.5, 3), (0.5, 1), (4.49, 4), (22.5, 23), (0, 0)]
)
def test_round_half_up_never_rounds_to_even(value: float, expected: int) -> None:
    assert round_half_up(value) == expected


def test_more_bikes_caps_at_capacity_and_counts_what_did_not_fit() -> None:
    stock = more_bikes(STATIONS, 1.5)

    assert dict(stock.bikes) == {"s1": 20, "s2": 5, "s3": 0}
    assert stock.rules == (MORE_BIKES_RULE,)
    assert stock.bikes_added == (20 - 15) + (5 - 3)
    assert stock.bikes_not_fitted == 3


def test_more_bikes_at_scale_one_is_the_seeded_stock() -> None:
    stock = more_bikes(STATIONS, 1)

    assert dict(stock.bikes) == {"s1": 15, "s2": 3, "s3": 0}
    assert (stock.bikes_added, stock.bikes_not_fitted) == (0, 0)


def test_more_bikes_takes_extra_rules_first() -> None:
    stock = more_bikes(STATIONS, 2, rules=(CHAINED_STOCK_RULE, MORE_BIKES_RULE))

    assert stock.rules == (CHAINED_STOCK_RULE, MORE_BIKES_RULE)
    assert dict(stock.bikes) == {"s1": 20, "s2": 6, "s3": 0}
    assert (stock.bikes_added, stock.bikes_not_fitted) == (8, 10)


def test_chained_takes_the_previous_end_capped_and_keeps_an_absent_station_seeded() -> None:
    stock = chained(STATIONS, {"s1": 4, "s2": 25.0})

    assert dict(stock.bikes) == {"s1": 4, "s2": 20, "s3": 0}
    assert stock.rules == (CHAINED_STOCK_RULE,)
    assert (stock.bikes_added, stock.bikes_not_fitted) == (None, None)


def test_with_start_replaces_the_start_only() -> None:
    stock = chained(STATIONS, {"s1": 4, "s2": 7, "s3": 1})

    rows = with_start(STATIONS, stock)

    assert rows == (
        StationBikesRow("s1", 20, 4),
        StationBikesRow("s2", 20, 7),
        StationBikesRow("s3", 10, 1),
    )
    assert with_start(STATIONS, None) == STATIONS


def test_the_stock_is_immutable() -> None:
    stock = more_bikes(STATIONS, 1)

    with pytest.raises(TypeError):
        stock.bikes["s1"] = 3  # type: ignore[index]


def test_the_sha256_is_the_canonical_json_with_whole_numbers_normalised() -> None:
    whole = StartStock({"b": 20.0, "a": 1}, (CHAINED_STOCK_RULE,), None, None)
    same = StartStock({"a": 1.0, "b": 20}, (CHAINED_STOCK_RULE,), None, None)
    expected = hashlib.sha256(
        json.dumps({"a": 1, "b": 20}, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()

    assert whole.sha256 == same.sha256 == expected
    assert (
        StartStock({"a": 1.5}, (), None, None).sha256 != StartStock({"a": 1}, (), None, None).sha256
    )
    assert whole.key_part() == {"rules": ["chained-stock v1"], "sha256": expected}


@pytest.mark.parametrize("value", ["seeded", "chained-stock"])
def test_a_known_rule_passes(value: str) -> None:
    check_stock_rule(value)


@pytest.mark.parametrize("value", ["banana", "", "Seeded", None, 1])
def test_an_unknown_rule_is_refused(value: object) -> None:
    with pytest.raises(StockRuleNotAllowed) as refused:
        check_stock_rule(value)

    assert refused.value.value == value
    assert "seeded" in str(refused.value)
    assert "chained-stock" in str(refused.value)


@pytest.mark.parametrize("value", [1, 1.5, 2, 2.0])
def test_a_scale_of_one_to_two_passes(value: float) -> None:
    check_stock_scale(value)


@pytest.mark.parametrize("value", [0.99, 2.5, 0, -1, float("nan"), float("inf"), True, "1.5"])
def test_a_scale_outside_one_to_two_is_refused(value: object) -> None:
    with pytest.raises(StockScaleNotAllowed) as refused:
        check_stock_scale(value)

    assert "1 to 2" in str(refused.value)
