import json
import logging
from pathlib import Path

from pricing_demo.infrastructure.pricing_model.stage_runner import (
    ProgressHandler,
    failure_outcome,
    plain_record,
    watch_parent,
    write_outcome,
)
from pricing_demo.infrastructure.pricing_model.stage_spec import StageSpec


def test_the_handler_writes_one_json_line_per_record_with_its_template_and_arguments(
    tmp_path: Path,
) -> None:
    path = tmp_path / "progress.jsonl"
    logger = logging.getLogger("test_stage_runner.handler")
    logger.setLevel(logging.INFO)
    logger.propagate = False
    handler = ProgressHandler(path)
    logger.addHandler(handler)
    try:
        logger.info("Routed %s of %d (%s)", "pair", 3, Path("x"))
        logger.warning("no args")
    finally:
        logger.removeHandler(handler)

    first, second = [json.loads(line) for line in path.read_text().splitlines()]
    assert first["template"] == "Routed %s of %d (%s)"
    assert first["args"] == ["pair", 3, "x"]
    assert (first["logger"], first["level"]) == ("test_stage_runner.handler", "INFO")
    assert isinstance(first["created"], float)
    assert second["args"] == []


def test_the_watch_exits_once_the_parent_pid_changes_and_not_before() -> None:
    pids = iter([10, 10, 10, 1])
    waits: list[float] = []
    exits: list[bool] = []

    watch_parent(10, lambda: next(pids), lambda: exits.append(True), waits.append)

    assert waits == [2.0] * 4
    assert exits == [True]


def test_an_outcome_is_written_whole_or_not_at_all(tmp_path: Path) -> None:
    path = tmp_path / "outcome.json"

    write_outcome(path, {"status": "done", "counts": {}})

    assert json.loads(path.read_text()) == {"status": "done", "counts": {}}
    assert [item.name for item in tmp_path.iterdir()] == ["outcome.json"]


def test_a_failure_outcome_holds_the_type_message_and_traceback() -> None:
    try:
        raise ValueError("bad")
    except ValueError as error:
        outcome = failure_outcome(error)

    assert outcome["status"] == "error"
    assert (outcome["exception_type"], outcome["message"]) == ("ValueError", "bad")
    assert "Traceback" in outcome["traceback"]


def test_a_spec_round_trips_through_json() -> None:
    spec = StageSpec("hubs", "/w", 7, {"radius_m": 500, "gtfs_path": "/g.zip"}, {"min_demand": 1})

    assert StageSpec.from_json(spec.to_json()) == spec


def test_a_routes_spec_round_trips_and_a_spec_without_routes_reads_as_empty() -> None:
    spec = StageSpec(
        "routes", "/w", 7, {"otp_url": "http://x"}, {}, {"retries": 3, "retry_wait_s": 2.0}
    )

    assert StageSpec.from_json(spec.to_json()) == spec
    assert StageSpec.from_json(StageSpec("area", "/w", 1).to_json()).routes == {}
    legacy = '{"step": "area", "working_dir": "/w", "parent_pid": 1}'
    assert StageSpec.from_json(legacy).routes == {}


def test_a_travellers_spec_round_trips_with_the_slots_demand_and_parking() -> None:
    spec = StageSpec(
        "travellers_and_bikes",
        "/w",
        7,
        {"seed": 1},
        {"min_demand": 1},
        slot_demand={"1_0": 17, "0_1": 4},
        parking={"1_0": 2.5, "0_1": 7.0},
    )

    read = StageSpec.from_json(spec.to_json())

    assert read == spec
    assert read.slot_demand == {"1_0": 17, "0_1": 4}
    assert read.parking == {"1_0": 2.5, "0_1": 7.0}
    assert StageSpec.from_json(StageSpec("area", "/w", 1).to_json()).slot_demand == {}
    legacy = '{"step": "area", "working_dir": "/w", "parent_pid": 1}'
    assert StageSpec.from_json(legacy).slot_demand == {}
    assert StageSpec.from_json(legacy).parking == {}


def test_a_pricing_model_spec_round_trips_with_its_optimizer_fields() -> None:
    spec = StageSpec(
        "pricing_model",
        "/w",
        7,
        {"center_lat": 0.0, "gtfs_path": "unused"},
        {},
        {},
        {"cost_bike": 0.6, "P_bar": 0.6, "max_displayed_alternatives": 10, "capacity": None},
    )

    assert StageSpec.from_json(spec.to_json()) == spec


def test_a_spec_without_optimizer_fields_reads_as_empty() -> None:
    assert StageSpec.from_json(StageSpec("area", "/w", 1).to_json()).optimizer == {}
    legacy = '{"step": "area", "working_dir": "/w", "parent_pid": 1}'
    assert StageSpec.from_json(legacy).optimizer == {}


class NumpyLike:
    """What numpy scalars offer the child: `item()` gives the Python value."""

    def __init__(self, value: float) -> None:
        self._value = value

    def item(self) -> float:
        return self._value


def test_the_package_summary_record_has_plain_values_with_nan_as_null() -> None:
    record = {
        "Obj Value": NumpyLike(3.5),
        "Gap (%)": float("nan"),
        "Avg": NumpyLike(float("nan")),
        "Name": "Instance_1",
        "Total": 4,
        "Used": None,
    }

    found = plain_record(record)

    assert found == {
        "Obj Value": 3.5,
        "Gap (%)": None,
        "Avg": None,
        "Name": "Instance_1",
        "Total": 4,
        "Used": None,
    }
    assert json.loads(json.dumps(found, allow_nan=False)) == found


def test_the_intermodal_fare_solve_reproduces_the_wrapper_with_the_fare(tmp_path: Path) -> None:
    """Rule `intermodal-fare v1`: the calls of `optimizer.solve`, argument for argument, with
    the integrated fare given to `compute_p_off` and to the inner solver."""
    from types import SimpleNamespace
    from typing import Any

    from pricing_demo.infrastructure.pricing_model.stage_runner import (
        solve_with_intermodal_fare,
    )

    calls: dict[str, Any] = {}
    parsed: dict[str, list[object]] = {"OD_pairs": []}
    pinfo = {"p_off": {("1", "0", "a1b"): 1.5}, "disable": {("0", "1", "a3b")}, "global_p_off": 4}

    def parse_json_instance(path: str) -> dict[str, Any]:
        calls["parse"] = path
        return parsed

    def compute_p_off(data: object, **settings: object) -> dict[str, Any]:
        calls["p_off"] = (data, settings)
        return pinfo

    def inner(data: object, **arguments: object) -> tuple[None, dict[str, Any], str]:
        calls["inner"] = (data, arguments)
        return None, {"Objective Value": 1.0}, "elsewhere.json"

    package = SimpleNamespace(
        parse_json_instance=parse_json_instance,
        compute_p_off=compute_p_off,
        solve_bilevel_model__margarita_choice_params_pertrip_surge_curation_poff=inner,
    )
    params = SimpleNamespace(
        max_displayed_alternatives=10, mult_A1=1, capacity=None, inventory_level=None,
        dep_cost=0.0, cost_bike=0.6, parking_fee=2.8, P_bar=0.6, pt_price=2.0, theta=0.5,
        ridership_weight=8.0, sol_method=-1, verbose=False, verbose2=False,
    )  # fmt: skip
    instance = tmp_path / "Instance_1.json"

    results = solve_with_intermodal_fare(package, params, instance, tmp_path / "out", 1.2)

    assert calls["parse"] == str(instance)
    assert calls["p_off"] == (
        parsed,
        {
            "P_bar": 0.6,
            "pt_price": 2.0,
            "parking_fee": 2.8,
            "dep_cost": 0.0,
            "tol": 0.2,
            "pt_price_intermodal": 1.2,
        },
    )
    data, arguments = calls["inner"]
    assert data is parsed
    assert arguments == {
        "json_file_path": str(instance),
        "save_folder": str(tmp_path / "out"),
        **vars(params),
        "p_off_map": pinfo["p_off"],
        "disable_set": pinfo["disable"],
        "global_p_off": 4,
        "pt_price_intermodal": 1.2,
    }
    assert results == tmp_path / "out" / "optimization_instance_results.json"
    assert json.loads(results.read_text(encoding="utf-8")) == {"Objective Value": 1.0}
