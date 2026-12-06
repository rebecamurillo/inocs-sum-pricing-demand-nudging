import random

import pytest

from pricing_demo.domain.pair_constants import (
    BASELINE_RULE_ID,
    PairConstant,
    baseline_bounds,
    draw_pair_constants,
    slot_travellers,
)

PAIRS = [("H1", "H2"), ("H2", "H1"), ("H1", "H3"), ("H3", "H4"), ("H4", "H1")]
DEMAND = (10, 70)
PARKING = (1.0, 5.0)


def by_pair(constants: list[PairConstant]) -> dict[tuple[str, str], PairConstant]:
    return {(item.origin, item.destination): item for item in constants}


def test_the_rule_is_named() -> None:
    assert BASELINE_RULE_ID == "baseline-per-pair v1"


def test_one_constant_per_candidate_pair_in_the_order_given() -> None:
    constants = draw_pair_constants(42, PAIRS, DEMAND, PARKING)

    assert [(item.origin, item.destination) for item in constants] == PAIRS
    for item in constants:
        assert isinstance(item.baseline, int)
        assert 10 <= item.baseline <= 70
        assert 1.0 <= item.parking_time_min <= 5.0


def test_each_pair_draws_from_its_own_generator_baseline_first_then_parking_time() -> None:
    (constant,) = draw_pair_constants(42, [("H1", "H2")], DEMAND, PARKING)

    generator = random.Random("42:H1:H2")
    assert constant.baseline == generator.randint(10, 70)
    assert constant.parking_time_min == generator.uniform(1.0, 5.0)


def test_a_whole_seed_sent_as_a_float_seeds_the_same_generator() -> None:
    assert draw_pair_constants(42.0, PAIRS, DEMAND, PARKING) == draw_pair_constants(
        42, PAIRS, DEMAND, PARKING
    )


def test_another_seed_draws_other_constants() -> None:
    assert draw_pair_constants(7, PAIRS, DEMAND, PARKING) != draw_pair_constants(
        42, PAIRS, DEMAND, PARKING
    )


def test_a_pairs_constants_do_not_change_when_other_pairs_are_added_removed_or_reordered() -> None:
    hubs = [f"H{number}" for number in range(1, 9)]
    every_pair = [(a, b) for a in hubs for b in hubs if a != b]
    reference = by_pair(draw_pair_constants(42, every_pair, DEMAND, PARKING))
    sampler = random.Random(2026)
    for _ in range(200):
        chosen = sampler.sample(every_pair, sampler.randint(1, len(every_pair)))
        drawn = by_pair(draw_pair_constants(42, chosen, DEMAND, PARKING))
        assert set(drawn) == set(chosen)
        for pair, constant in drawn.items():
            assert constant == reference[pair]


@pytest.mark.parametrize(
    ("bounds", "expected"),
    [((0, 0), (1, 1)), ((3.2, 3.8), (4, 4)), ((-5, 2), (1, 2)), ((10, 70), (10, 70))],
)
def test_baseline_bounds_clamp_to_whole_numbers_of_at_least_one(
    bounds: tuple[float, float], expected: tuple[int, int]
) -> None:
    assert baseline_bounds(*bounds) == expected


def test_bounds_zero_to_zero_give_one() -> None:
    constants = draw_pair_constants(42, PAIRS, (0, 0), PARKING)

    assert {item.baseline for item in constants} == {1}


def test_bounds_minus_five_to_two_give_a_value_in_one_to_two() -> None:
    constants = draw_pair_constants(42, PAIRS, (-5, 2), PARKING)

    assert {item.baseline for item in constants} <= {1, 2}


def test_bounds_three_point_two_to_three_point_eight_give_four() -> None:
    constants = draw_pair_constants(42, PAIRS, (3.2, 3.8), PARKING)

    assert {item.baseline for item in constants} == {4}


def test_whole_bounds_give_the_values_of_randint_on_the_same_generator() -> None:
    for origin, destination in PAIRS:
        (constant,) = draw_pair_constants(7, [(origin, destination)], (10, 70), PARKING)

        assert constant.baseline == random.Random(f"7:{origin}:{destination}").randint(10, 70)


def test_slot_travellers_follows_the_formula() -> None:
    sampler = random.Random(11)
    for _ in range(1000):
        baseline, level = sampler.randint(1, 500), sampler.randint(0, 300)

        travellers = slot_travellers(baseline, level)

        assert travellers == max(1, (baseline * level + 50) // 100)
        assert isinstance(travellers, int)
        assert travellers >= 1


def test_slot_travellers_rounds_half_up_and_never_goes_below_one() -> None:
    assert slot_travellers(15, 110) == 17
    assert slot_travellers(1, 10) == 1
    assert slot_travellers(10, 100) == 10
    assert slot_travellers(5, 0) == 1
