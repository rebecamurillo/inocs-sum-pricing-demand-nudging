"""The adapter's start stock override (`chained-stock v1`, `more-bikes v1`): the unmodified
package reads each station's start stock from `bike_stations.station_inventory` of the solve's
`Instance_1.json` (`optimizer/parser.py:31`) and keeps it, because the demonstrator passes
`inventory_level` None (`optimizer/solver.py:63-70`). Solved on the committed tiny instance with
the bundled size-limited licence, no licence file."""

import json
import shutil
import threading
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.application.ports.pricing_solver import SolveRequest
from pricing_demo.domain.pricing_keys import FIXED_SOLVER_INPUTS, SOLVER_GOALS
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.solves import Solve
from pricing_demo.infrastructure.pricing_model.pricing_solver import PackagePricingSolver
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from tests.characterisation.rig import tiny_instance

pytestmark = pytest.mark.characterisation

# The goals of `test_pricing_model.py`'s `BUSY`: the model sends travellers by bike, so the
# stations' stock bounds the bike flows.
BUSY: dict[str, Any] = {
    **{name: new_draft_goals(None).as_dict()[name] for name in SOLVER_GOALS},
    "ridership_weight": 100.0,
    "cost_bike_chf": 0.0,
    "lowest_price_chf": 0.0,
    "station_balance_weight": 5.0,
}


@pytest.fixture(scope="module")
def instance_folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tiny_instance(tmp_path_factory.mktemp("tiny"))


def solve_with_stock(
    instance_folder: Path, tmp_path: Path, stock: Mapping[str, float]
) -> tuple[Solve, dict[str, Any]]:
    """Solve a copy of the instance with `stock` as the start stock; return the solve and the
    working `Instance_1.json` the package read."""
    folder = tmp_path / "solve"
    shutil.copytree(instance_folder, folder)
    outcome = PackagePricingSolver(StageChild(), "test", "0" * 64).solve(
        SolveRequest(
            "run-1",
            folder,
            BUSY,
            dict(FIXED_SOLVER_INPUTS),
            "f" * 64,
            station_inventory=stock,
        ),
        threading.Event(),
    )
    assert outcome.failure_code is None, outcome.failure_reason
    assert outcome.solve is not None
    instance = json.loads((folder / "Instance_1.json").read_text(encoding="utf-8"))
    return outcome.solve, instance


def test_stock_changes_result(instance_folder: Path, tmp_path: Path) -> None:
    built = json.loads((instance_folder / "Instance_1.json").read_text(encoding="utf-8"))
    seeded = {
        str(key): float(value) for key, value in built["bike_stations"]["station_inventory"].items()
    }
    empty = dict.fromkeys(seeded, 0.0)
    assert seeded != empty

    with_seeded, read_seeded = solve_with_stock(instance_folder, tmp_path / "a", seeded)
    with_empty, read_empty = solve_with_stock(instance_folder, tmp_path / "b", empty)

    # Each run read the stock it was given, and only that changed in its file.
    assert read_seeded["bike_stations"]["station_inventory"] == seeded
    assert read_empty["bike_stations"]["station_inventory"] == empty
    assert (
        read_seeded["bike_stations"]["station_capacity"]
        == built["bike_stations"]["station_capacity"]
    )
    assert {key: value for key, value in read_empty.items() if key != "bike_stations"} == {
        key: value for key, value in built.items() if key != "bike_stations"
    }
    # Under `BUSY` the seeded stock carries bike flows; an empty stock has no bike to lend.
    bike_flow = sum(row.flow for row in with_seeded.rows if row.type == "PT+Bike")
    empty_flow = sum(row.flow for row in with_empty.rows if row.type == "PT+Bike")
    assert bike_flow > 0
    assert empty_flow < bike_flow
    assert with_seeded.rows != with_empty.rows
