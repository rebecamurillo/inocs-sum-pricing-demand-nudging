"""The stage child: runs one step of the package in its own process.

Usage: `python -m pricing_demo.infrastructure.pricing_model.stage_runner {spec.json}`. The worker
(`stage_child.py`) starts it in its own session and process group, with the step's working
directory as current directory. It leaves `outcome.json` (`status` and `counts`, or the
exception's type, message and traceback), `progress.jsonl` (the package's log records) and, as
its output, `stdout.log` and `stderr.log`. The package is imported only here, inside `run`.
"""

import json
import logging
import math
import os
import sys
import threading
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import Any

from pricing_demo.domain.pricing_keys import INTERMODAL_PACKAGE_NAME
from pricing_demo.infrastructure.pricing_model.retry_policy import mounted_on_otp_clients
from pricing_demo.infrastructure.pricing_model.routes_file import sorted_routes
from pricing_demo.infrastructure.pricing_model.slot_instance import (
    BaselineMissing,
    rewrite_slot_instance,
    write_instance,
)
from pricing_demo.infrastructure.pricing_model.stage_spec import (
    CANDIDATE_PAIRS_FILE,
    OUTCOME_FILE,
    PACKAGE_SUMMARY_FILE,
    PROGRESS_FILE,
    SOLVE_FACTS_FILE,
    TIPPING_PRICES_FILE,
    StageSpec,
)

PACKAGE_LOGGER = "sum_nsm_dynamic_pricing"
PARENT_GONE = 3
WATCH_EVERY_S = 2.0
# The name the store expects for the file the package names after its pair count.
INSTANCE_FILE = "Instance_1.json"
BIKE_LEGS_FILE = "option_bike_legs.json"
ROUTES_FILE = "od_routes.json"
CACHE_FILE = "od_cache.json"
# The routes step logs each query at DEBUG in the route builder and its totals at INFO in the
# client (model-notes entry 11).
ROUTE_BUILDER_LOGGER = "sum_nsm_dynamic_pricing.routing.route_builder"
OTP_CLIENT_LOGGER = "sum_nsm_dynamic_pricing.routing.otp_client"


class ProgressHandler(logging.Handler):
    """Appends one JSON line per log record: its time, logger, level, template and arguments."""

    def __init__(self, path: Path) -> None:
        super().__init__()
        self._path = path
        # The file exists even when the step logs nothing.
        path.touch()

    def emit(self, record: logging.LogRecord) -> None:
        args = record.args if isinstance(record.args, tuple) else (record.args,)
        line = {
            "created": record.created,
            "logger": record.name,
            "level": record.levelname,
            "template": str(record.msg),
            "args": [_plain(item) for item in args],
        }
        with self._path.open("a", encoding="utf-8") as file:
            file.write(json.dumps(line) + "\n")


def _plain(value: Any) -> Any:
    if value is None or isinstance(value, bool | int | float | str):
        return value
    return str(value)


def watch_parent(
    parent_pid: int,
    getppid: Callable[[], int],
    exit_now: Callable[[], None],
    wait: Callable[[float], None],
    every: float = WATCH_EVERY_S,
) -> None:
    """Ends the child once its parent is gone (it is then adopted: `getppid` changes). Loops
    until `exit_now` returns, so a real `os._exit` never comes back."""
    while True:
        wait(every)
        if getppid() != parent_pid:
            exit_now()
            return


def write_outcome(path: Path, outcome: dict[str, Any]) -> None:
    """Writes under a temporary name, then renames: the worker never reads half a file."""
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(outcome), encoding="utf-8")
    os.replace(temporary, path)


def failure_outcome(error: BaseException) -> dict[str, Any]:
    return {
        "status": "error",
        "exception_type": type(error).__name__,
        "message": str(error),
        "traceback": "".join(traceback.format_exception(error)),
    }


def keep_object_strings() -> None:
    """Workaround for model-notes entry 24: with pandas 3 the package's `hub_builder.py:33`
    meets a string array that is not a numpy array. Strings stay `object`, as the package was
    written for; the package is not edited."""
    import warnings

    import pandas as pd

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        pd.set_option("future.infer_string", False)


def run(spec: StageSpec) -> dict[str, Any]:
    """Runs the step with the package and returns what `outcome.json` holds."""
    from sum_nsm_dynamic_pricing.config import InstanceParams, PipelineConfig
    from sum_nsm_dynamic_pricing.optimizer.parser import parse_json_instance
    from sum_nsm_dynamic_pricing.pipeline import InstancePipeline

    keep_object_strings()
    folder = Path(spec.working_dir)
    os.chdir(folder)
    logger = logging.getLogger(PACKAGE_LOGGER)
    logger.setLevel(logging.INFO)
    logger.addHandler(ProgressHandler(folder / PROGRESS_FILE))
    if spec.step == "candidate_pairs":
        return run_candidate_pairs(spec, folder)
    if spec.step == "tipping_prices":
        return run_tipping_prices(spec, folder)
    fields = dict(spec.pipeline)
    for name in ("gtfs_path", "gbfs_path"):
        if fields.get(name) is not None:
            fields[name] = Path(fields[name])
    pipeline = InstancePipeline(PipelineConfig(output_dir=folder, **fields))
    if spec.step == "area":
        pipeline.prepare_stations()
    elif spec.step == "hubs":
        pipeline.build_hubs()
    elif spec.step == "routes":
        return run_routes(pipeline, spec, folder)
    elif spec.step == "pricing_model":
        return run_pricing_model(pipeline, spec, folder)
    else:
        written = pipeline.generate_instance(InstanceParams(**spec.instance))
        target = folder / INSTANCE_FILE
        if written != target:
            os.replace(written, target)
        failed = rewrite_with_slot(spec, target)
        if failed is not None:
            return failed
        parsed = parse_json_instance(target)
        bike_legs = {str(arc_id): legs for (_, _, arc_id), legs in parsed["k_bike_legs"].items()}
        (folder / BIKE_LEGS_FILE).write_text(json.dumps(bike_legs, sort_keys=True), "utf-8")
    return {"status": "done", "counts": {}}


def rewrite_with_slot(spec: StageSpec, target: Path) -> dict[str, Any] | None:
    """Input override `baseline-per-pair v1` (model-notes, input overrides of the adapter): the
    package's drawn demand per pair (`instance/generator.py:110-115`) and parking time per car
    arc (`:159-161`) are replaced by the slot's, before anything reads the file. A pair without
    an entry leaves no instance file and fails the step `baseline_missing`; no default is used.
    Returns the failed outcome, or None once the file is rewritten."""
    instance = json.loads(target.read_text(encoding="utf-8"))
    try:
        rewritten = rewrite_slot_instance(instance, spec.slot_demand, spec.parking)
    except BaselineMissing as missing:
        target.unlink()
        return {"status": "failed", "failure_code": "baseline_missing", "values": {"n": missing.n}}
    write_instance(target, rewritten)
    return None


def ask_as_departures() -> None:
    """Input override `depart-at v1` (model-notes, input overrides of the adapter): the package
    asks the trip planner for arrivals (`utils/constants.py:9` and `:22`); a slot's time
    is a departure time. The keys are set on the package's own dicts, never by rebinding the
    names, because `routing/route_builder.py:264` imports the dicts when it runs and passes them
    to each query (`:317-318`). The child is its own process: nothing else sees the change."""
    import sum_nsm_dynamic_pricing.utils.constants as constants

    constants.DEFAULT_OTP_PARAMS["arriveBy"] = False
    constants.DEFAULT_CAR_OTP_PARAMS["arriveBy"] = False


def run_candidate_pairs(spec: StageSpec, folder: Path) -> dict[str, Any]:
    """The hub pairs of a hubs file, by the package's own permutation and distance filter
    (`od_permutations.py:30-35`), in the package's order."""
    from sum_nsm_dynamic_pricing.routing.od_permutations import extract_hubs, generate_od_pairs

    hubs = extract_hubs(Path(spec.instance["hubs_geojson"]))
    pairs = generate_od_pairs(hubs, float(spec.instance["min_distance_m"]))
    found = [[str(origin["hub_id"]), str(destination["hub_id"])] for origin, destination in pairs]
    (folder / CANDIDATE_PAIRS_FILE).write_text(json.dumps(found), encoding="utf-8")
    return {"status": "done", "counts": {}}


# The settings of `compute_p_off` (`optimizer/p_off.py:5-6`) the tipping prices step passes,
# every one from the spec: no default of the package is used.
TIPPING_SETTINGS = ("P_bar", "tol", "pt_price", "parking_fee", "pt_price_intermodal", "dep_cost")


def plain_p_off(found: dict[str, Any]) -> dict[str, Any]:
    """A `compute_p_off` result in JSON: arcs keyed `{o}_{d}_{arc}`, pairs `{o}_{d}`."""
    return {
        "p_off": {f"{o}_{d}_{a}": float(value) for (o, d, a), value in found["p_off"].items()},
        "disable": sorted(f"{o}_{d}_{a}" for o, d, a in found["disable"]),
        "skipped": sorted(f"{o}_{d}" for o, d in found["skipped_ods"]),
    }


def run_tipping_prices(spec: StageSpec, folder: Path) -> dict[str, Any]:
    """Rule `tipping-price v1` (model-notes): the package's per-arc bound `p_needed` and `off`
    (`optimizer/p_off.py:79-80`) of the slot's instance, by the package's own `compute_p_off`
    with the spec's settings, on the full instance and on two copies: without its car paths
    (`pt_only`) and without its public-transport-only arcs (`car`). For the arcs the full run
    disables, both copies are run once more with those arcs' `k_bike_legs` set to 1 (an input
    override of the rule), so that their best other option is known. The child only copies the
    parsed dict and calls the package; the adapter reads the file."""
    import copy

    from sum_nsm_dynamic_pricing.optimizer.p_off import compute_p_off
    from sum_nsm_dynamic_pricing.optimizer.parser import parse_json_instance

    settings = {name: spec.tipping[name] for name in TIPPING_SETTINGS}
    parsed = parse_json_instance(str(folder / INSTANCE_FILE))

    def without(source: dict[str, Any], name: str) -> dict[str, Any]:
        found: dict[str, Any] = copy.deepcopy(source)
        found[name] = {}
        return found

    def restrictions(source: dict[str, Any]) -> dict[str, Any]:
        return {
            "pt_only": plain_p_off(compute_p_off(without(source, "car_paths"), **settings)),
            "car": plain_p_off(compute_p_off(without(source, "arcs_pt_only"), **settings)),
        }

    full = compute_p_off(parsed, **settings)
    overridden = copy.deepcopy(parsed)
    for arc in full["disable"]:
        overridden["k_bike_legs"][arc] = 1
    written = {
        "full": plain_p_off(full),
        **restrictions(parsed),
        "disabled_order": restrictions(overridden) if full["disable"] else {},
    }
    (folder / TIPPING_PRICES_FILE).write_text(json.dumps(written, sort_keys=True), "utf-8")
    return {"status": "done", "counts": {}}


def plain_record(record: dict[Any, Any]) -> dict[str, Any]:
    """The package's summary record with Python values: numpy scalars become Python numbers
    and NaN becomes null, so the file is valid JSON."""
    plain: dict[str, Any] = {}
    for name, value in record.items():
        if hasattr(value, "item"):
            value = value.item()
        if isinstance(value, float) and math.isnan(value):
            value = None
        plain[str(name)] = value
    return plain


def write_package_summary(results: Path, folder: Path) -> None:
    """Writes the first record of the package's `summarize` of the solution. The summary is
    the author's own reading of the solution, never a reason to fail the step: when it cannot
    be made, no file is written (model-notes entry 29)."""
    from sum_nsm_dynamic_pricing.optimizer import summarize

    try:
        records = summarize(results).to_dict("records")
        if records:
            (folder / PACKAGE_SUMMARY_FILE).write_text(
                json.dumps(plain_record(records[0]), allow_nan=False, sort_keys=True),
                encoding="utf-8",
            )
    except Exception:
        logging.getLogger(PACKAGE_LOGGER).warning("The package could not summarise the solution")


# The file the package's `optimizer.solve` writes the solution to (`optimizer/__init__.py`).
RESULTS_FILE = "optimization_instance_results.json"
# The tolerance the package's `optimizer.solve` gives `compute_p_off` (`optimizer/__init__.py`).
WRAPPER_P_OFF_TOL = 0.2


def solve_with_intermodal_fare(
    optimizer: Any, params: Any, instance: Path, output_dir: Path, pt_price_intermodal: float
) -> Path:
    """Rule `intermodal-fare v1` (model-notes): the package's `optimizer.solve`
    (`optimizer/__init__.py:15-77`) reproduced argument for argument, with the integrated fare
    given to `compute_p_off` and to the inner solver as `pt_price_intermodal`: the wrapper and
    `OptimizerParams` do not take it, the inner solver (`optimizer/solver.py:24,42`) does, and
    `p_off.py` says it must be the value given to the model. `optimizer` is the package's
    `sum_nsm_dynamic_pricing.optimizer`; the solution is written where the wrapper writes it,
    and that path is returned, as `pipeline.optimize` returns it."""
    output_dir.mkdir(parents=True, exist_ok=True)
    parsed = optimizer.parse_json_instance(str(instance))
    pinfo = optimizer.compute_p_off(
        parsed,
        P_bar=params.P_bar,
        pt_price=params.pt_price,
        parking_fee=params.parking_fee,
        dep_cost=params.dep_cost,
        tol=WRAPPER_P_OFF_TOL,
        pt_price_intermodal=pt_price_intermodal,
    )
    _, solution, _ = (
        optimizer.solve_bilevel_model__margarita_choice_params_pertrip_surge_curation_poff(
            parsed,
            json_file_path=str(instance),
            save_folder=str(output_dir),
            max_displayed_alternatives=params.max_displayed_alternatives,
            mult_A1=params.mult_A1,
            capacity=params.capacity,
            inventory_level=params.inventory_level,
            dep_cost=params.dep_cost,
            cost_bike=params.cost_bike,
            parking_fee=params.parking_fee,
            P_bar=params.P_bar,
            pt_price=params.pt_price,
            theta=params.theta,
            ridership_weight=params.ridership_weight,
            sol_method=params.sol_method,
            verbose=params.verbose,
            verbose2=params.verbose2,
            p_off_map=pinfo["p_off"],
            disable_set=pinfo["disable"],
            global_p_off=pinfo["global_p_off"],
            pt_price_intermodal=pt_price_intermodal,
        )
    )
    results = output_dir / RESULTS_FILE
    with results.open("w", encoding="utf-8") as file:
        json.dump(solution, file, ensure_ascii=False, indent=2)
    return results


def run_pricing_model(pipeline: Any, spec: StageSpec, folder: Path) -> dict[str, Any]:
    """Step 5: the package's solve of the period's instance. The solver's status and solution
    count exist only in its printed log (model-notes entry 27); what it does not print, the
    Gurobi version and the platform, is written beside the outcome. Without an integrated fare
    the call is the package's `pipeline.optimize`; with one, rule `intermodal-fare v1`."""
    import platform

    import gurobipy
    from sum_nsm_dynamic_pricing.config import OptimizerParams

    fields = dict(spec.optimizer)
    intermodal = fields.pop(INTERMODAL_PACKAGE_NAME, None)
    if intermodal is None:
        results = pipeline.optimize(OptimizerParams(**fields), folder / INSTANCE_FILE)
    else:
        from sum_nsm_dynamic_pricing import optimizer

        results = solve_with_intermodal_fare(
            optimizer,
            OptimizerParams(**fields),
            folder / INSTANCE_FILE,
            Path(pipeline.config.output_dir),
            float(intermodal),
        )
    facts = {
        "results_file": os.path.relpath(results, folder),
        "gurobi_version": ".".join(str(part) for part in gurobipy.gurobi.version()),
        "platform": platform.platform(),
    }
    (folder / SOLVE_FACTS_FILE).write_text(json.dumps(facts, sort_keys=True), encoding="utf-8")
    write_package_summary(results, folder)
    return {"status": "done", "counts": {}}


def run_routes(pipeline: Any, spec: StageSpec, folder: Path) -> dict[str, Any]:
    """Step 3: the package's route building with the demonstrator's retry policy on its client,
    no cache of an earlier run (model-notes entries 6, 10, 11, 12, 20), the pairs sorted, and
    the slot's time asked as a departure when the spec says `depart_at`."""
    from sum_nsm_dynamic_pricing.routing.otp_client import OTPClient, OTPUnavailableError

    logging.getLogger(ROUTE_BUILDER_LOGGER).setLevel(logging.DEBUG)
    logging.getLogger(OTP_CLIENT_LOGGER).setLevel(logging.INFO)
    cache = folder / CACHE_FILE
    routes = folder / ROUTES_FILE
    # A cache would repeat the answers (and the option ids) of an earlier, other build.
    cache.unlink(missing_ok=True)
    retries = int(spec.routes["retries"])
    wait_s = float(spec.routes["retry_wait_s"])
    if spec.routes.get("direction") == "depart_at":
        ask_as_departures()
    try:
        with mounted_on_otp_clients(OTPClient, retries, wait_s):
            routes = pipeline.compute_routes()
            pipeline.quality_routes(routes)
    except OTPUnavailableError:
        return {
            "status": "failed",
            "failure_code": "trip_planner_unreachable",
            "values": {"url": pipeline.config.otp_url},
        }
    finally:
        cache.unlink(missing_ok=True)
    payload = sorted_routes(json.loads(routes.read_text(encoding="utf-8")))
    routes.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if not payload["od_results"]:
        return {
            "status": "failed",
            "failure_code": "no_public_transport",
            "values": {"d": spec.routes["routing_date"]},
        }
    return {"status": "done", "counts": {}}


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: stage_runner <spec.json>", file=sys.stderr)
        return 2
    spec = StageSpec.from_json(Path(argv[0]).read_text(encoding="utf-8"))
    threading.Thread(
        target=watch_parent,
        args=(spec.parent_pid, os.getppid, lambda: os._exit(PARENT_GONE), time.sleep),
        daemon=True,
    ).start()
    try:
        outcome = run(spec)
        code = 0
    except Exception as error:
        traceback.print_exc()
        outcome, code = failure_outcome(error), 1
    write_outcome(Path(spec.working_dir) / OUTCOME_FILE, outcome)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
