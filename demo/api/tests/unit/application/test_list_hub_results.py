from pathlib import Path

import pytest

from pricing_demo.domain.pricing_versions import ResultNotFound
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown
from tests.support.day_slots import (
    FAILED,
    a_day_with_0900_failed,
    a_day_with_no_priced_slot,
    slots_priced,
)
from tests.support.results import SLOT, ResultRig, slot_id_of


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


def test_each_hub_pair_of_the_instance_is_listed_in_order_with_its_options(
    rig: ResultRig,
) -> None:
    version = rig.finished()
    # The slot's options: its `slot_steps` row names the travellers artefact.
    instance_key = rig.rig.artifacts.links_of_slot(slot_id_of(version))[
        StepName.TRAVELLERS_AND_BIKES
    ]

    found, items = rig.hub_pairs.execute(version)

    assert found.slot == ResolvedSlot(SLOT, defaulted=True)
    expected = [
        (pair.origin_hub, pair.destination_hub)
        for pair in rig.rig.read_model.hub_pairs(instance_key)
    ]
    assert [(item.numbers.origin_hub, item.numbers.destination_hub) for item in items] == expected
    options = [option for item in items for option in item.options]
    assert {option.arc_id for option in options} == {
        option.arc_id for option in rig.rig.read_model.route_options(instance_key)
    }
    assert all(option.duration_s.source == "trip_planner" for option in options)


def test_an_offered_option_has_its_price_and_riders_and_a_pair_without_one_has_no_price(
    rig: ResultRig,
) -> None:
    version = rig.finished()
    rows = {
        row.arc_id: row
        for row in rig.rig.solves.rows(
            rig.rig.solves.solve_key_of(version, slot_id_of(version)) or ""
        )
    }

    _, items = rig.hub_pairs.execute(version, SLOT)

    offered = [option for item in items for option in item.options if option.bike_price is not None]
    assert offered
    for option in offered:
        assert option.bike_price is not None
        assert option.riders is not None
        assert option.bike_price.source == option.riders.source == "model"
        assert option.bike_price.value == rows[option.arc_id].bike_price
        assert option.bike_legs is not None
        assert option.bike_legs.source == "input"
    unpriced_pairs = [item for item in items if item.numbers.mean_bike_price is None]
    assert unpriced_pairs
    assert all(
        option.bike_price is None
        for item in unpriced_pairs
        for option in item.options
        if option.mode == "pt_bike"
    )
    priced = next(item for item in items if item.numbers.mean_bike_price is not None)
    assert priced.numbers.mean_bike_price is not None
    assert priced.numbers.mean_bike_price.source == "derived"
    assert priced.numbers.min_bike_price is not None
    assert priced.numbers.travellers["pt_bike"].source == "model"


def test_each_hub_is_listed_by_id_with_its_centre_and_rides(rig: ResultRig) -> None:
    version = rig.finished()

    found, items = rig.hubs.execute(version)

    assert found.slot == ResolvedSlot(SLOT, defaulted=True)

    assert [item.hub.hub_id for item in items] == sorted(item.hub.hub_id for item in items)
    assert items
    for item in items:
        assert item.numbers.hub_id == item.hub.hub_id
        assert item.numbers.rides_starting.source == "derived"
        assert item.numbers.rides_ending.value >= 0
    assert any(item.numbers.rides_starting.value > 0 for item in items)
    assert any(item.numbers.mean_bike_price is not None for item in items)


# Story h4-1, criterion 1: the slot `/hub-results` answers on a day of thirteen slots whose
# 09:00 failed, read by the one slot parser over the `priced` of `/slots`.


def test_the_hubs_of_the_slot_named_its_default_or_its_not_priced_fallback(
    rig: ResultRig,
) -> None:
    version = a_day_with_0900_failed(rig)

    assert rig.hubs.execute(version, "0800")[0].slot == ResolvedSlot("0800")
    assert rig.hubs.execute(version, FAILED)[0].slot == ResolvedSlot("0600", not_priced=FAILED)
    assert rig.hubs.execute(version)[0].slot == ResolvedSlot("0600", defaulted=True)
    assert rig.hubs.execute(version, "0800")[1]
    assert rig.lookup.priced_times(version) == slots_priced(rig, version)


def test_the_hubs_of_a_time_that_is_no_slot_is_slot_unknown(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    with pytest.raises(SlotUnknown):
        rig.hubs.execute(version, "0730")


def test_the_hubs_of_a_day_with_no_priced_slot_are_no_result(rig: ResultRig) -> None:
    version = a_day_with_no_priced_slot(rig)

    for key in (None, "0800"):
        with pytest.raises(ResultNotFound):
            rig.hubs.execute(version, key)
