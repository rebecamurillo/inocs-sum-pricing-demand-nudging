"""The slot's travellers and parking times written into the package's instance file
(`baseline-per-pair v1`), on the file the package writes in the characterisation rig."""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.infrastructure.pricing_model.slot_instance import (
    BaselineMissing,
    rewrite_slot_instance,
    rewrite_station_inventory,
    write_instance,
)

FIXTURE = Path(__file__).parent / "fixtures" / "Instance_1.json"
DEMAND = {"1_0": 7, "0_1": 12}
PARKING = {"1_0": 4.5, "0_1": 9.25}


def package_instance() -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return loaded


def test_each_pairs_demand_is_the_slots_travellers_and_the_total_their_sum() -> None:
    rewritten = rewrite_slot_instance(package_instance(), DEMAND, PARKING)

    assert {
        f"{item['origin']}_{item['destination']}": item["demand"] for item in rewritten["OD_pairs"]
    } == DEMAND
    assert rewritten["info"]["total_demand"] == 19
    assert all(type(item["demand"]) is int for item in rewritten["OD_pairs"])


def test_each_car_arc_has_the_pairs_parking_time_and_the_travel_time_plus_it() -> None:
    rewritten = rewrite_slot_instance(package_instance(), DEMAND, PARKING)

    for key, arcs in rewritten["car_paths"].items():
        assert arcs
        for arc in arcs:
            assert arc["parking_time_min"] == PARKING[key]
            assert arc["total_travel_and_parking_time_min"] == (
                PARKING[key] + arc["total_travel_time_min"]
            )


def test_the_cost_and_every_other_field_are_the_packages() -> None:
    original = package_instance()

    rewritten = rewrite_slot_instance(original, DEMAND, PARKING)

    for key, arcs in rewritten["car_paths"].items():
        for arc, before in zip(arcs, original["car_paths"][key], strict=True):
            assert arc["total_travel_cost"] == before["total_travel_cost"]
            changed = {"parking_time_min", "total_travel_and_parking_time_min"}
            assert {k: v for k, v in arc.items() if k not in changed} == {
                k: v for k, v in before.items() if k not in changed
            }
    for item, before in zip(rewritten["OD_pairs"], original["OD_pairs"], strict=True):
        assert {k: v for k, v in item.items() if k != "demand"} == {
            k: v for k, v in before.items() if k != "demand"
        }
    assert {k: v for k, v in rewritten["info"].items() if k != "total_demand"} == {
        k: v for k, v in original["info"].items() if k != "total_demand"
    }
    for name in original:
        if name not in ("OD_pairs", "info", "car_paths"):
            assert rewritten[name] == original[name], name


def test_the_package_instance_given_is_not_changed() -> None:
    original = package_instance()
    kept = copy.deepcopy(original)

    rewrite_slot_instance(original, DEMAND, PARKING)

    assert original == kept


def test_a_pair_of_the_od_pairs_without_travellers_is_named_and_counted() -> None:
    with pytest.raises(BaselineMissing) as raised:
        rewrite_slot_instance(package_instance(), {"0_1": 12}, PARKING)

    assert raised.value.pairs == ("1_0",)
    assert raised.value.n == 1


def test_a_pair_of_the_car_paths_without_an_entry_is_named_and_counted() -> None:
    instance = package_instance()
    instance["car_paths"]["0_2"] = copy.deepcopy(instance["car_paths"]["0_1"])

    with pytest.raises(BaselineMissing) as raised:
        rewrite_slot_instance(instance, DEMAND, PARKING)

    assert raised.value.pairs == ("0_2",)
    assert raised.value.n == 1


def test_a_pair_with_travellers_and_no_parking_time_counts_as_missing() -> None:
    with pytest.raises(BaselineMissing) as raised:
        rewrite_slot_instance(package_instance(), DEMAND, {"1_0": 4.5})

    assert raised.value.pairs == ("0_1",)


def test_empty_mappings_miss_every_pair_in_order() -> None:
    with pytest.raises(BaselineMissing) as raised:
        rewrite_slot_instance(package_instance(), {}, {})

    assert raised.value.pairs == ("0_1", "1_0")
    assert raised.value.n == 2
    assert "0_1" in str(raised.value)


def test_the_file_is_written_with_the_packages_json_settings(tmp_path: Path) -> None:
    path = tmp_path / "Instance_1.json"
    instance = {"name": "Genève", "values": [1, 2]}

    write_instance(path, instance)

    assert path.read_text(encoding="utf-8") == json.dumps(instance, ensure_ascii=False, indent=2)
    assert json.loads(path.read_text(encoding="utf-8")) == instance


def test_the_start_stock_sets_every_stations_inventory_and_nothing_else() -> None:
    instance = package_instance()
    stations = [str(item) for item in instance["bike_stations"]["station_list"]]
    stock = {station: float(index) for index, station in enumerate(stations)}

    rewritten = rewrite_station_inventory(instance, stock)

    assert rewritten["bike_stations"]["station_inventory"] == stock
    assert set(rewritten["bike_stations"]["station_inventory"]) == set(stations)
    untouched = copy.deepcopy(rewritten)
    untouched["bike_stations"]["station_inventory"] = instance["bike_stations"]["station_inventory"]
    assert untouched == instance
    # A copy: the instance given is left as it was.
    assert instance == package_instance()


def test_a_station_without_a_start_stock_is_refused_by_name() -> None:
    instance = package_instance()
    stations = [str(item) for item in instance["bike_stations"]["station_list"]]
    stock = dict.fromkeys(stations[1:], 1.0)

    with pytest.raises(ValueError, match=stations[0]):
        rewrite_station_inventory(instance, stock)
