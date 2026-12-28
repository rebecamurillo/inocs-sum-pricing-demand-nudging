"""Rule `tipping-price v1`: the tipping price and the best other option of each offered bike
trip, from the numbers the package's `compute_p_off` gave on the full pair and on its two
restrictions (public transport only, car only)."""

from pricing_demo.domain.tipping_prices import (
    BEST_OTHERS,
    TIPPING_P_BAR,
    TIPPING_PRICE_RULE,
    TIPPING_TOL,
    PoffRun,
    TippingPrice,
    tipping_prices_of,
)

A = ("1", "0", "a1b")
B = ("1", "0", "a2b")
C = ("0", "1", "a3b")
EMPTY = PoffRun({}, frozenset(), frozenset())


def run(
    p_off: dict[tuple[str, str, str], float],
    disabled: frozenset[tuple[str, str, str]] = frozenset(),
    skipped: frozenset[tuple[str, str]] = frozenset(),
) -> PoffRun:
    return PoffRun(p_off, disabled, skipped)


def test_the_rule_and_its_settings() -> None:
    assert TIPPING_PRICE_RULE == "tipping-price v1"
    assert (TIPPING_P_BAR, TIPPING_TOL) == (-1000.0, 0.0)
    assert BEST_OTHERS == ("pt_only", "car")


def test_the_price_is_the_full_run_value_and_the_best_other_the_lower_restriction() -> None:
    found = tipping_prices_of([A], run({A: 0.07}), pt_only=run({A: 0.07}), car=run({A: 0.9}))

    assert found == (TippingPrice("1", "0", "a1b", 0.07, "pt_only", TIPPING_PRICE_RULE),)


def test_the_car_is_named_when_it_is_cheaper_to_beat() -> None:
    (found,) = tipping_prices_of([A], run({A: -0.4}), pt_only=run({A: 0.07}), car=run({A: -0.4}))

    assert (found.tipping_price_chf, found.best_other) == (-0.4, "car")


def test_a_tie_names_public_transport() -> None:
    (found,) = tipping_prices_of([A], run({A: 0.5}), pt_only=run({A: 0.5}), car=run({A: 0.5}))

    assert found.best_other == "pt_only"


def test_a_pair_with_one_competitor_kind_names_that_kind() -> None:
    pair = ("1", "0")
    only_car = tipping_prices_of(
        [A], run({A: 0.3}), pt_only=run({}, skipped=frozenset({pair})), car=run({A: 0.3})
    )
    only_pt = tipping_prices_of(
        [A], run({A: 0.2}), pt_only=run({A: 0.2}), car=run({}, skipped=frozenset({pair}))
    )

    assert (only_car[0].tipping_price_chf, only_car[0].best_other) == (0.3, "car")
    assert (only_pt[0].tipping_price_chf, only_pt[0].best_other) == (0.2, "pt_only")


def test_a_disabled_arc_has_no_price_and_keeps_its_best_other() -> None:
    disabled = frozenset({A})

    (found,) = tipping_prices_of([A], run({}, disabled), pt_only=run({A: 0.9}), car=run({A: 0.1}))

    assert (found.tipping_price_chf, found.best_other) == (None, "car")


def test_a_skipped_pair_has_no_price_and_no_best_other() -> None:
    pair = frozenset({("1", "0")})

    (found,) = tipping_prices_of(
        [A], run({}, skipped=pair), pt_only=run({}, skipped=pair), car=run({}, skipped=pair)
    )

    assert (found.tipping_price_chf, found.best_other) == (None, None)


def test_an_arc_absent_from_every_run_has_no_price_and_no_best_other() -> None:
    (found,) = tipping_prices_of([A], EMPTY, pt_only=EMPTY, car=EMPTY)

    assert (found.tipping_price_chf, found.best_other) == (None, None)


def test_a_value_clamped_at_the_floor_has_no_price() -> None:
    (found,) = tipping_prices_of(
        [A],
        run({A: TIPPING_P_BAR}),
        pt_only=run({A: 0.2}),
        car=run({A: TIPPING_P_BAR}),
    )

    assert (found.tipping_price_chf, found.best_other) == (None, "car")


def test_restrictions_clamped_on_both_sides_tie_on_public_transport() -> None:
    (found,) = tipping_prices_of(
        [A],
        run({A: TIPPING_P_BAR}),
        pt_only=run({A: TIPPING_P_BAR}),
        car=run({A: TIPPING_P_BAR}),
    )

    assert (found.tipping_price_chf, found.best_other) == (None, "pt_only")


def test_the_result_follows_the_order_of_the_offered_arcs() -> None:
    values = {A: 0.1, B: 0.2, C: 0.3}

    found = tipping_prices_of([C, A, B], run(values), pt_only=run(values), car=EMPTY)

    assert [(item.arc_id, item.tipping_price_chf) for item in found] == [
        ("a3b", 0.3),
        ("a1b", 0.1),
        ("a2b", 0.2),
    ]
    assert all(item.rule_id == TIPPING_PRICE_RULE for item in found)


def test_nothing_offered_gives_nothing() -> None:
    assert tipping_prices_of([], EMPTY, pt_only=EMPTY, car=EMPTY) == ()
