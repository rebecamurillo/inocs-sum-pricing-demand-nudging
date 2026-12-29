"""The fake city's `bikes_returned` setting (story p2-4): off by default, the bike + PT options'
station deltas are the fake's single `-1`; on, each option takes a bike at a station of its
origin hub and returns it at one of its destination hub, and sums to 0."""

import json
from pathlib import Path
from typing import Any

from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation, stations
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.waiter import SystemWaiter
from tests.contract.test_city_preparation import Rig, run_all


def instance_with(tmp_path: Path, settings: dict[str, object] | None) -> Any:
    fake_settings = InMemoryFakeSettings()
    fake_settings.set_pricing_model(settings)
    rig = Rig(FakeCityPreparation(fake_settings, SystemWaiter()), fake_settings)
    run_all(rig, tmp_path)
    return json.loads((tmp_path / "Instance_1.json").read_text(encoding="utf-8"))


def bike_arcs(instance: Any) -> list[tuple[str, str, dict[str, Any]]]:
    found = []
    for key, arcs in instance["arcs_pt_bike"].items():
        origin, destination = key.split("_")
        found += [(origin, destination, arc) for arc in arcs]
    return found


def hub_of(station_id: str) -> str:
    (found,) = [item.hub_id for item in stations() if item.station_id == station_id]
    return found


def test_by_default_each_bike_option_takes_one_bike_at_one_station(tmp_path: Path) -> None:
    instance = instance_with(tmp_path / "absent", None)
    bike_ids = instance["bike_stations"]["station_list"]

    expected = {
        arc["arc_id"]: {bike_ids[i % len(bike_ids)]: -1}
        for i, (_, _, arc) in enumerate(bike_arcs(instance))
    }
    assert instance["delta_ia"] == expected
    assert instance_with(tmp_path / "false", {"bikes_returned": False}) == instance
    assert instance_with(tmp_path / "other", {"routes_pace_ms": 0}) == instance


def test_returned_bikes_make_each_option_sum_to_zero_over_two_stations(tmp_path: Path) -> None:
    default = instance_with(tmp_path / "default", None)
    instance = instance_with(tmp_path / "returned", {"bikes_returned": True})
    arcs = bike_arcs(instance)

    assert set(instance["delta_ia"]) == {arc["arc_id"] for _, _, arc in arcs}
    for origin, destination, arc in arcs:
        deltas = instance["delta_ia"][arc["arc_id"]]
        assert sum(deltas.values()) == 0, arc["arc_id"]
        assert len(deltas) >= 2, arc["arc_id"]
        assert set(deltas) <= set(instance["bike_stations"]["station_list"])
        taken = [station for station, delta in deltas.items() if delta < 0]
        returned = [station for station, delta in deltas.items() if delta > 0]
        assert [hub_of(station) for station in taken] == [origin]
        assert [hub_of(station) for station in returned] == [destination]
    # Only the deltas change: the city, its stock and its options are the default's.
    assert {**instance, "delta_ia": None} == {**default, "delta_ia": None}


def test_returned_bikes_follow_a_fixed_rule(tmp_path: Path) -> None:
    first = instance_with(tmp_path / "first", {"bikes_returned": True})
    second = instance_with(tmp_path / "second", {"bikes_returned": True})

    assert first["delta_ia"] == second["delta_ia"]
    used = {station for deltas in first["delta_ia"].values() for station in deltas}
    assert len(used) > len({hub_of(station) for station in used})
