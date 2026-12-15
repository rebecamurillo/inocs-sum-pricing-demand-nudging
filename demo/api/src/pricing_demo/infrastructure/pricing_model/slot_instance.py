"""The slot's travellers and parking times in the package's instance file (rule
`baseline-per-pair v1`, model-notes "Input overrides of the adapter").

The package draws each pair's demand and each car arc's parking time from its seeded generator
(`instance/generator.py:110-115`, `:159-161`); the demonstrator replaces both with the pair's
stored constants at the slot's level, after the package wrote the file and before anything reads
it. Standard library only: the stage child and the fake city preparation both use it.
"""

import copy
import json
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any


class BaselineMissing(Exception):
    """Pairs of the instance that have no travellers or no parking time: no default is used."""

    def __init__(self, pairs: Iterable[str]) -> None:
        self.pairs = tuple(sorted(pairs))
        self.n = len(self.pairs)
        super().__init__(f"no baseline for {self.n} hub pairs: {', '.join(self.pairs)}")


def _pair_key(item: Mapping[str, Any]) -> str:
    # The package's own key of a pair (`generator.py:113`).
    return f"{item['origin']}_{item['destination']}"


def rewrite_slot_instance(
    instance: Mapping[str, Any], slot_demand: Mapping[str, int], parking: Mapping[str, float]
) -> dict[str, Any]:
    """A copy of `instance` whose `OD_pairs[].demand` are the slot's travellers,
    `info.total_demand` their sum, and whose car arcs carry the pair's parking time and
    `total_travel_and_parking_time_min` = that + `total_travel_time_min`. Everything else,
    `total_travel_cost` included, is the package's. Raises `BaselineMissing` when a pair of
    `OD_pairs` or `car_paths` has no entry in either mapping."""
    pairs = {_pair_key(item) for item in instance.get("OD_pairs", [])}
    pairs |= set(instance.get("car_paths", {}))
    missing = [key for key in pairs if key not in slot_demand or key not in parking]
    if missing:
        raise BaselineMissing(missing)
    rewritten = copy.deepcopy(dict(instance))
    total = 0
    for item in rewritten.get("OD_pairs", []):
        demand = int(slot_demand[_pair_key(item)])
        item["demand"] = demand
        total += demand
    rewritten.setdefault("info", {})["total_demand"] = total
    for key, arcs in rewritten.get("car_paths", {}).items():
        parking_time = float(parking[key])
        for arc in arcs:
            arc["parking_time_min"] = parking_time
            arc["total_travel_and_parking_time_min"] = parking_time + arc["total_travel_time_min"]
    return rewritten


def write_instance(path: Path, instance: Mapping[str, Any]) -> None:
    """Writes the file with the package's JSON settings (`utils/io.py:16-20`, `write_json`)."""
    with path.open("w", encoding="utf-8") as file:
        json.dump(instance, file, ensure_ascii=False, indent=2)
