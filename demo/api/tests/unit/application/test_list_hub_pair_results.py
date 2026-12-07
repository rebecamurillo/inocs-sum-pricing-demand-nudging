"""`ListHubPairResults` (`/hub-pair-results`) answers the slot the one slot parser selects, over
the `priced` of `/slots` (story h4-1, criterion 1): a day of thirteen slots, 06:00 to 18:00,
whose 09:00 failed."""

from pathlib import Path

import pytest

from pricing_demo.domain.pricing_versions import ResultNotFound
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown
from tests.support.day_slots import (
    FAILED,
    TIMES,
    a_day_with_0900_failed,
    a_day_with_no_priced_slot,
    rerun_failing,
    simulate_under_a_later_rule,
    slots_priced,
)
from tests.support.results import ResultRig


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


def test_a_priced_slot_named_is_the_slot_answered_with_its_hub_pairs(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found, items = rig.hub_pairs.execute(version, "0800")

    assert found.slot == ResolvedSlot("0800")
    assert found.slot_id == f"{version}.0800"
    assert items


def test_a_slot_named_and_not_priced_answers_the_first_priced_slot(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found, _ = rig.hub_pairs.execute(version, FAILED)

    assert found.slot == ResolvedSlot("0600", not_priced=FAILED)


def test_no_slot_named_answers_the_first_priced_slot_defaulted(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found, _ = rig.hub_pairs.execute(version, None)

    assert found.slot == ResolvedSlot("0600", defaulted=True)


def test_a_time_that_is_no_slot_of_the_day_is_slot_unknown(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    with pytest.raises(SlotUnknown):
        rig.hub_pairs.execute(version, "0730")


def test_a_day_with_no_priced_slot_has_no_result(rig: ResultRig) -> None:
    version = a_day_with_no_priced_slot(rig)

    for key in (None, "0800"):
        with pytest.raises(ResultNotFound):
            rig.hub_pairs.execute(version, key)


def test_the_choosable_slots_are_the_priced_slots_of_the_slots_list(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)
    simulate_under_a_later_rule(rig, version, "0700")
    rerun_failing(rig, version, FAILED)

    priced = slots_priced(rig, version)

    assert priced == [time for time in TIMES if time != FAILED]
    for time in TIMES:
        found, _ = rig.hub_pairs.execute(version, time)
        assert (found.slot.time == time) is (time in priced)
