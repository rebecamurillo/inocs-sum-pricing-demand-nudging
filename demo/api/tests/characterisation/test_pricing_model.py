"""Step 5 on the real package and its size-limited licence: the solve of the tiny instance
(tests 5 and 6 of ARCHITECTURE.md § 9.2). The real `PricingSolver` also passes the contract
suite in `tests/contract/test_pricing_solver.py` under this marker."""

import json
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.application.ports.pricing_solver import SolveRequest
from pricing_demo.domain.package_fingerprint import CHOICE_COEFFICIENT_NAMES
from pricing_demo.domain.pricing_keys import FIXED_SOLVER_INPUTS, SOLVER_GOALS
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.solves import Solve
from pricing_demo.infrastructure.pricing_model.choice_coefficients import read_choice_coefficients
from pricing_demo.infrastructure.pricing_model.package_fingerprint import PackageFingerprintReader
from pricing_demo.infrastructure.pricing_model.pricing_solver import PackagePricingSolver
from pricing_demo.infrastructure.pricing_model.solve_reading import PACKAGE_GOAL_NAMES
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from tests.characterisation.rig import tiny_instance

pytestmark = pytest.mark.characterisation

DEFAULTS = {name: new_draft_goals(None).as_dict()[name] for name in SOLVER_GOALS}
# Goals under which the model sends travellers by bike, so the objective's four terms are not
# all zero.
BUSY = {
    **DEFAULTS,
    "ridership_weight": 100.0,
    "cost_bike_chf": 0.0,
    "lowest_price_chf": 0.0,
    "station_balance_weight": 5.0,
}
# Fixed by a run of the package on the committed synthetic city (`tiny_instance`, seed 1): the
# options of the solve under `BUSY` as (arc, type, flow, price per bike leg). Run again on
# 2026-12-15 with the model as updated from the author's delivery (model-notes, header): the
# flows and the objective are those of the model before it, the three prices are not (they were
# 0.240502, 0.304533 and 0.308808).
GOLDEN_BUSY_ROWS = [
    ("a1b", "PT+Bike", 2.0, 0.072569),
    ("a1c", "Car", 0.0, 0.0),
    ("a1p", "PT-Only", 15.0, 0.0),
    ("a2b", "PT+Bike", 0.0, 0.145138),
    ("a2c", "Car", 0.0, 0.0),
    ("a2p", "PT-Only", 34.0, 0.0),
    ("a3b", "PT+Bike", 4.0, 0.145138),
]
GOLDEN_BUSY_OBJECTIVE = 590.870827
OPTIMIZER_PROBE = Path(__file__).parent / "optimizer_probe.py"
RESULTS_FILE = "optimization_instance_results.json"
# With the default goals nobody rides: the model prices every option but sends the travellers
# by public transport.
GOLDEN_DEFAULT_FLOWS = {"a1b": 0.0, "a1p": 17.0, "a2b": 0.0, "a2p": 38.0, "a3b": 0.0}


@pytest.fixture(scope="module")
def instance_folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tiny_instance(tmp_path_factory.mktemp("tiny"))


def solve_in(
    instance_folder: Path, tmp_path: Path, goals: dict[str, Any], fingerprint: str = "f" * 64
) -> Solve:
    folder = tmp_path / "solve"
    shutil.copytree(instance_folder, folder)
    outcome = PackagePricingSolver(StageChild(), "test", "0" * 64).solve(
        SolveRequest("run-1", folder, goals, dict(FIXED_SOLVER_INPUTS), fingerprint),
        threading.Event(),
    )
    assert outcome.failure_code is None, outcome.failure_reason
    assert outcome.solve is not None
    return outcome.solve


def test_the_solve_of_the_tiny_instance_is_pinned(instance_folder: Path, tmp_path: Path) -> None:
    solve = solve_in(instance_folder, tmp_path, BUSY)

    assert [(r.arc_id, r.type, r.flow, round(r.bike_price or 0.0, 6)) for r in solve.rows] == (
        GOLDEN_BUSY_ROWS
    )
    assert solve.quality.objective_value == pytest.approx(GOLDEN_BUSY_OBJECTIVE, abs=1e-6)
    # Gurobi's SolCount is how many feasible solutions its heuristics happened to find, which
    # depends on the host (2 on macOS, 1 on ubuntu-24.04): the pinned facts are the rows and
    # the objective above, and that the solve is optimal with a solution.
    assert solve.quality.solver_status_name == "OPTIMAL"
    assert solve.quality.sol_count >= 1
    assert len(solve.ods) == 2


def test_a_solve_in_a_relative_working_directory_succeeds(
    instance_folder: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # `PRICING_DEMO_DATA_DIR` is relative by default.
    monkeypatch.chdir(tmp_path)

    solve = solve_in(instance_folder, Path("relative"), BUSY)

    assert solve.quality.solver_status_name == "OPTIMAL"


def test_the_default_goals_send_everyone_by_public_transport(
    instance_folder: Path, tmp_path: Path
) -> None:
    solve = solve_in(instance_folder, tmp_path, DEFAULTS)

    assert {row.arc_id: row.flow for row in solve.rows if row.type != "Car"} == (
        GOLDEN_DEFAULT_FLOWS
    )


def test_the_same_solve_twice_gives_identical_rows(instance_folder: Path, tmp_path: Path) -> None:
    first = solve_in(instance_folder, tmp_path / "a", BUSY)
    second = solve_in(instance_folder, tmp_path / "b", BUSY)

    assert first.rows == second.rows
    assert first.ods == second.ods


def test_a_bike_option_has_a_row_only_when_the_model_offers_it_and_then_a_price(
    instance_folder: Path, tmp_path: Path
) -> None:
    # Pair 1 -> 0 has two PT + bike options (a1b, a2b) and pair 0 -> 1 one (a3b). Under `BUSY`
    # a1b and a3b carry travellers, so the model must offer them.
    every = {"a1b", "a2b", "a3b"}
    shown_all = solve_in(instance_folder, tmp_path / "a", BUSY)
    shown_one = solve_in(instance_folder, tmp_path / "b", {**BUSY, "max_displayed_options": 1})

    bike_all = [row for row in shown_all.rows if row.type == "PT+Bike"]
    bike_one = [row for row in shown_one.rows if row.type == "PT+Bike"]
    assert {row.arc_id for row in bike_all} == every
    # The option the menu has no place for has no row: no flow and no price are read for it.
    assert {row.arc_id for row in bike_one} == {"a1b", "a3b"}
    assert all(row.nu > 0.5 and (row.bike_price or 0) > 0 for row in bike_all + bike_one)
    assert {row.type for row in shown_one.rows} == {"PT+Bike", "PT-Only", "Car"}


def test_the_menu_size_counts_the_bike_options_only_and_public_transport_alone_is_always_there(
    instance_folder: Path, tmp_path: Path
) -> None:
    # The model as updated on 2026-12-15 (model-notes entries 33 and 34). Before it a menu of 1
    # was taken by the pair's PT-only option and no PT + bike option had a row.
    # Under `BUSY` each pair has a PT + bike option that carries travellers.
    solve = solve_in(instance_folder, tmp_path, {**BUSY, "max_displayed_options": 1})

    bike_per_pair: dict[tuple[str, str], int] = {}
    for row in solve.rows:
        if row.type == "PT+Bike":
            pair = (row.origin_hub, row.destination_hub)
            bike_per_pair[pair] = bike_per_pair.get(pair, 0) + 1
    public = {row.arc_id: (row.nu, row.flow) for row in solve.rows if row.type == "PT-Only"}
    assert bike_per_pair == {("1", "0"): 1, ("0", "1"): 1}
    # Every PT-only option keeps its row and its travellers beside the offered PT + bike option,
    # with the constant 1.0 the package writes for `nu`.
    assert public == {"a1p": (1.0, 15.0), "a2p": (1.0, 34.0)}


def test_an_offered_bike_option_is_priced_at_or_above_the_lowest_price(
    instance_folder: Path, tmp_path: Path
) -> None:
    solve = solve_in(instance_folder, tmp_path, DEFAULTS)

    prices = [row.bike_price for row in solve.rows if row.type == "PT+Bike"]
    assert len(prices) == 3
    assert all(
        price is not None and price >= DEFAULTS["lowest_price_chf"] - 1e-9 for price in prices
    )


def test_the_result_file_holds_the_updated_models_facts_with_its_two_options_off(
    instance_folder: Path, tmp_path: Path
) -> None:
    solve_in(instance_folder, tmp_path, DEFAULTS)

    results = json.loads((tmp_path / "solve" / RESULTS_FILE).read_text(encoding="utf-8"))
    stdout = (tmp_path / "solve" / "stdout.log").read_text(encoding="utf-8")
    assert set(results) == {
        "Solution Time (s)",
        "Model Build Time (s)",
        "Objective Value",
        "Gap (%)",
        "Solution Method",
        "Cut Dominated",
        "Dominated Arcs (nu fixed to 0)",
        "PT Fare PT+Bike",
        "instances",
    }
    # `optimizer.solve` passes neither option: no cut, and one fare for both kinds of option.
    assert results["Cut Dominated"] is False
    assert results["Dominated Arcs (nu fixed to 0)"] == 0
    assert results["PT Fare PT+Bike"] == DEFAULTS["pt_fare_chf"]
    assert results["Model Build Time (s)"] >= 0
    assert "Model build time: " in stdout
    assert "Dominated-arc cut: " not in stdout


def probe(instance_folder: Path) -> dict[str, Any]:
    done = subprocess.run(
        [sys.executable, str(OPTIMIZER_PROBE), str(instance_folder / "Instance_1.json")],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(done.stdout.strip().splitlines()[-1])  # type: ignore[no-any-return]


def test_the_two_new_options_exist_off_and_the_solve_the_adapter_calls_does_not_take_them(
    instance_folder: Path,
) -> None:
    found = probe(instance_folder)

    assert found["inner_defaults"] == {"cut_dominated": False, "pt_price_intermodal": None}
    assert found["p_off_defaults"] == {"pt_price_intermodal": None}
    for name in ("cut_dominated", "pt_price_intermodal"):
        assert name in found["inner_parameters"]
        assert name not in found["solve_parameters"]
        assert name not in found["optimizer_params_fields"]
    # The fields the adapter fills (`solve_reading.optimizer_fields`) are those of the dataclass.
    assert set(PACKAGE_GOAL_NAMES.values()) | set(FIXED_SOLVER_INPUTS) <= set(
        found["optimizer_params_fields"]
    )


def test_the_fallback_price_cap_is_the_largest_cap_in_either_order_of_the_options(
    instance_folder: Path,
) -> None:
    # Before the update `global_p_off` was the cap of the last option of the loop: 0.2726 in the
    # reversed order here, where the last option is a1b (model-notes entry 37).
    found = probe(instance_folder)

    caps = dict(found["p_off"])
    assert [arc for arc, _ in found["p_off_reversed"]] == ["a3b", "a2b", "a1b"]
    assert dict(found["p_off_reversed"]) == caps
    assert caps["a1b"] < max(caps.values())
    assert found["global_p_off"] == max(caps.values())
    assert found["global_p_off_reversed"] == max(caps.values())


def test_the_four_objective_terms_add_up_to_the_objective_value(
    instance_folder: Path, tmp_path: Path
) -> None:
    solve = solve_in(instance_folder, tmp_path, BUSY)
    instance = json.loads((instance_folder / "Instance_1.json").read_text(encoding="utf-8"))
    legs = json.loads((instance_folder / "option_bike_legs.json").read_text(encoding="utf-8"))
    stations = instance["bike_stations"]
    bike = [row for row in solve.rows if row.type == "PT+Bike"]

    ridership = BUSY["ridership_weight"] * sum(row.flow for row in bike)
    revenue = sum((row.z_value or 0.0) * legs[row.arc_id] for row in bike)
    cost = sum(BUSY["cost_bike_chf"] * legs[row.arc_id] * row.flow for row in bike)
    balance = sum(
        row.flow
        * BUSY["station_balance_weight"]
        * sum(
            delta * (1 - stations["station_inventory"][name] / stations["station_capacity"][name])
            for name, delta in instance["delta_ia"][row.arc_id].items()
            if delta
        )
        for row in bike
    )

    assert ridership > 0
    assert solve.quality.objective_value == pytest.approx(
        ridership + revenue - cost + balance, rel=1e-6
    )


def test_the_solve_records_the_limited_licence_and_the_gurobi_version(
    instance_folder: Path, tmp_path: Path
) -> None:
    provenance = solve_in(instance_folder, tmp_path, DEFAULTS, "c" * 64).provenance

    assert provenance.licence_kind == "limited"
    assert provenance.gurobi_version.count(".") == 2
    assert provenance.platform
    assert provenance.package_fingerprint == "c" * 64
    assert provenance.solver_parameters["TimeLimit"] == 7200
    assert provenance.solver_parameters["Threads"] == 4


def test_the_twelve_coefficients_are_found_in_the_installed_solver() -> None:
    package = Path(__file__).resolve().parents[4] / "sum_nsm_dynamic_pricing"
    source = package / "src/sum_nsm_dynamic_pricing/optimizer/solver.py"

    found = read_choice_coefficients(source.read_text(encoding="utf-8"))

    assert set(found) == set(CHOICE_COEFFICIENT_NAMES)
    assert None not in found.values()
    assert found["ASC_PT"] == -0.756
    assert found["BETA_Cost_park"] == 0.532


def test_the_fingerprint_reader_reads_the_same_twelve_through_its_child() -> None:
    package = Path(__file__).resolve().parents[4] / "sum_nsm_dynamic_pricing"
    source = package / "src/sum_nsm_dynamic_pricing/optimizer/solver.py"

    fingerprint = PackageFingerprintReader(package).read()

    assert fingerprint.choice_coefficients == read_choice_coefficients(
        source.read_text(encoding="utf-8")
    )
    assert None not in fingerprint.choice_coefficients.values()
