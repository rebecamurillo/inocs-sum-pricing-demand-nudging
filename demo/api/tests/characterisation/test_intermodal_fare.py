"""Rule `intermodal-fare v1` on the unmodified package (story p5-1, AC2): with the integrated
fare null the adapter calls `pipeline.optimize` exactly as before and the pinned solve comes
back; set, the adapter calls the inner solver with `pt_price_intermodal`, and the prices of the
options with a public transport leg change."""

import json
from pathlib import Path

import pytest

from tests.characterisation.test_pricing_model import (
    BUSY,
    GOLDEN_BUSY_OBJECTIVE,
    GOLDEN_BUSY_ROWS,
    RESULTS_FILE,
    instance_folder,
    solve_in,
)

pytestmark = pytest.mark.characterisation

__all__ = ["instance_folder"]
INTERMODAL = 0.5


def results_of(tmp_path: Path) -> dict[str, object]:
    found: dict[str, object] = json.loads(
        (tmp_path / "solve" / RESULTS_FILE).read_text(encoding="utf-8")
    )
    return found


def test_a_null_integrated_fare_gives_the_pinned_solve(
    instance_folder: Path, tmp_path: Path
) -> None:
    solve = solve_in(instance_folder, tmp_path, {**BUSY})

    assert [(r.arc_id, r.type, r.flow, round(r.bike_price or 0.0, 6)) for r in solve.rows] == (
        GOLDEN_BUSY_ROWS
    )
    assert solve.quality.objective_value == pytest.approx(GOLDEN_BUSY_OBJECTIVE, abs=1e-6)
    assert results_of(tmp_path)["PT Fare PT+Bike"] == BUSY["pt_fare_chf"]
    assert "pt_price_intermodal" not in solve.package_parameters


def test_a_set_integrated_fare_reaches_the_model(instance_folder: Path, tmp_path: Path) -> None:
    plain = solve_in(instance_folder, tmp_path / "plain", {**BUSY})
    solve = solve_in(
        instance_folder, tmp_path / "set", {**BUSY, "pt_fare_intermodal_chf": INTERMODAL}
    )

    results = results_of(tmp_path / "set")
    # The inner solver read the integrated fare for PT + bike options, the PT fare for the rest.
    assert results["PT Fare PT+Bike"] == INTERMODAL
    assert set(results) == set(results_of(tmp_path / "plain"))
    assert solve.package_parameters["pt_price_intermodal"] == INTERMODAL
    assert solve.quality.solver_status_name == "OPTIMAL"
    bike = {row.arc_id: row for row in solve.rows if row.type == "PT+Bike"}
    before = {row.arc_id: row for row in plain.rows if row.type == "PT+Bike"}
    for row in bike.values():
        assert row.total_price == pytest.approx((row.bike_price or 0.0) + INTERMODAL)
    # The options with a public transport leg are priced again: the bike + PT trip is cheaper.
    assert {arc: row.total_price for arc, row in bike.items()} != {
        arc: row.total_price for arc, row in before.items()
    }
    assert [(r.arc_id, r.total_price) for r in solve.rows if r.type == "PT-Only"] == [
        (r.arc_id, r.total_price) for r in plain.rows if r.type == "PT-Only"
    ]
