from pathlib import Path

import pytest

from pricing_demo.domain.pricing_versions import PricingVersionNotFound, ResultNotFound
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown
from pricing_demo.domain.trip_quotes import HubPairNotFound
from tests.support.results import SLOT, ResultRig


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


@pytest.fixture
def version(rig: ResultRig) -> str:
    """A finished pricing version: its slot's options are read through its `slot_steps` row."""
    return rig.finished()


def test_a_pair_has_its_options_with_legs_line_kinds_and_geometry(
    rig: ResultRig, version: str
) -> None:
    found = rig.route_options.execute(version, None, "H1", "H3")

    assert found.slot == ResolvedSlot(SLOT, defaulted=True)
    assert found.bus_shapes is True
    assert sorted(option.mode for option in found.items) == ["car", "pt_bike", "pt_only"]
    bike = next(option for option in found.items if option.mode == "pt_bike")
    assert [leg.mode for leg in bike.legs] == ["BICYCLE", "BUS"]
    assert [leg.line_kind for leg in bike.legs] == ["street_path", "timetable_shape"]
    assert (bike.bike_legs.value, bike.transfers.value) == (1, 1)
    assert bike.duration_s.source == "trip_planner"
    # The fake geometry is `[lat, lon]` pairs of the two hubs; GeoJSON positions are `[lon, lat]`.
    geometry = bike.legs[0].geometry
    assert geometry is not None
    assert geometry["type"] == "LineString"
    lon, lat = geometry["coordinates"][0]  # type: ignore[index]
    assert 6.0 < lon < 6.3
    assert 46.0 < lat < 46.4


def test_a_tram_leg_without_a_shape_is_a_straight_line(rig: ResultRig, version: str) -> None:
    kinds = {
        leg.line_kind
        for pair in (("H1", "H2"), ("H1", "H3"), ("H1", "H4"), ("H2", "H1"))
        for option in rig.route_options.execute(version, None, *pair).items
        for leg in option.legs
    }

    assert {"street_path", "timetable_shape", "straight_line"} <= kinds


def test_a_slot_of_the_version_is_accepted(rig: ResultRig, version: str) -> None:
    found = rig.route_options.execute(version, SLOT, "H1", "H3")

    assert found.items
    assert found.slot == ResolvedSlot(SLOT)


def test_the_legacy_key_names_the_slot_of_a_one_period_version(
    rig: ResultRig, version: str
) -> None:
    rig.rig.pricing.set_origin(version, "one_period")

    found = rig.route_options.execute(version, "mon-08", "H1", "H3")

    assert found.items
    assert found.slot == ResolvedSlot(SLOT, resolved_from_legacy=True)


def test_a_key_that_names_no_slot_of_the_version_is_slot_unknown(
    rig: ResultRig, version: str
) -> None:
    with pytest.raises(SlotUnknown):
        rig.route_options.execute(version, "tue-17", "H1", "H3")


def test_an_unknown_pricing_version_is_refused(rig: ResultRig) -> None:
    with pytest.raises(PricingVersionNotFound):
        rig.route_options.execute("nope.v1.A", None, "H1", "H3")


def test_a_version_without_a_slot_with_a_result_has_no_options(rig: ResultRig) -> None:
    draft = rig.version()

    with pytest.raises(ResultNotFound):
        rig.route_options.execute(draft, None, "H1", "H3")


def test_a_pair_that_is_not_in_the_slot_is_refused(rig: ResultRig, version: str) -> None:
    with pytest.raises(HubPairNotFound):
        rig.route_options.execute(version, None, "H3", "H4")
