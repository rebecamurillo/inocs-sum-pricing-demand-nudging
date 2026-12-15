import pytest

from pricing_demo.domain.pair_constants import SlotTravellers, slot_travellers, travellers_at


def test_at_150_percent_on_a_baseline_of_10_to_70_a_slot_answers_15_to_105_per_pair() -> None:
    found = travellers_at(150, (10, 70), None)

    assert (found.per_pair_low, found.per_pair_high) == (15, 105)


def test_the_total_is_the_sum_of_slot_travellers_over_the_baselines() -> None:
    baselines = [15, 1, 33, 70]

    found = travellers_at(110, (10, 70), baselines)

    assert found == SlotTravellers(
        slot_travellers(10, 110),
        slot_travellers(70, 110),
        sum(slot_travellers(item, 110) for item in baselines),
    )
    assert found.total == 17 + 1 + 36 + 77


@pytest.mark.parametrize("baselines", [None, []])
def test_without_baselines_the_total_is_none(baselines: list[int] | None) -> None:
    assert travellers_at(100, (10, 70), baselines).total is None
