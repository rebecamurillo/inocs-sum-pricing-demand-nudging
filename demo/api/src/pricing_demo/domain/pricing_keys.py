"""The content keys of a pricing run: what a solve reads and what a simulation reads
(ARCHITECTURE.md § 4.1, § 4.3, § 5.2, § 6.3).

A key is the sha256 of a canonical JSON, as the build steps' keys are, so an unchanged input
finds the stored result again whichever pricing version asks for it. Pure: no I/O.
"""

from collections.abc import Mapping
from typing import Any

from pricing_demo.domain.build_plan import input_key
from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.pricing_versions import INTERMODAL_FARE, PricingGoals
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.start_stock import StartStock

# The goals the solver reads: the flat price is read by the traveller simulation only.
SOLVER_GOALS = (
    "cost_bike_chf",
    "lowest_price_chf",
    "ridership_weight",
    "station_balance_weight",
    "pt_fare_chf",
    "car_parking_fee_chf",
    "max_displayed_options",
)

# The version's goals under the package's `OptimizerParams` field names (`config.py:40-54`).
PACKAGE_GOAL_NAMES: Mapping[str, str] = {
    "cost_bike_chf": "cost_bike",
    "lowest_price_chf": "P_bar",
    "ridership_weight": "ridership_weight",
    "station_balance_weight": "theta",
    "pt_fare_chf": "pt_price",
    "car_parking_fee_chf": "parking_fee",
    "max_displayed_options": "max_displayed_alternatives",
}

# The optional integrated fare under the package's name: not an `OptimizerParams` field, the
# argument of the inner solver and of the tipping bound (`optimizer/solver.py:42`, `p_off.py:21`).
INTERMODAL_PACKAGE_NAME = "pt_price_intermodal"

# What the demonstrator always passes the solver, the same way (ARCHITECTURE.md § 4.1).
FIXED_SOLVER_INPUTS: Mapping[str, object] = {
    "capacity": None,
    "inventory_level": None,
    "dep_cost": 0.0,
    "mult_A1": 1,
    "sol_method": -1,
    "verbose": False,
}

# Version 2 of the simulation inputs (story h2-5): the instance key, no period.
SIMULATION_INPUTS_VERSION = 2

KEPT_SOLVE_REASON = "kept: these goals were already solved on this instance"
KEPT_SIMULATION_REASON = "kept: already simulated with the same prices and rule"


def _normal(value: Any) -> Any:
    """20 and 20.0 are the same value: both hash as 20."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def solver_goals(goals: PricingGoals) -> dict[str, Number]:
    """The goals a solve request carries: `SOLVER_GOALS`, and the integrated fare only when it
    is set (the adapter then gives it to the package as `pt_price_intermodal`)."""
    values = goals.as_dict()
    found: dict[str, Number] = {name: values[name] for name in SOLVER_GOALS}
    if goals.pt_fare_intermodal_chf is not None:
        found[INTERMODAL_FARE] = goals.pt_fare_intermodal_chf
    return found


def solve_inputs(
    goals: PricingGoals,
    instance_key: str,
    package_fingerprint: str,
    *,
    start_stock: StartStock | None = None,
) -> dict[str, Any]:
    """What the solve of a slot reads: the goals except the flat price, the fixed solver
    inputs, the slot's step-4 artefact and the package; and the slot's own start stock, its
    rules and hash, when it has one (`domain/start_stock.py`). Without one the inputs are those
    of a solve before stock rules existed: no `start_stock` entry, not even a null. The
    integrated fare joins the goals only when it is set, so a null keeps every key."""
    inputs: dict[str, Any] = {
        "step": StepName.PRICING_MODEL.value,
        "goals": {name: _normal(value) for name, value in solver_goals(goals).items()},
        "fixed": {name: _normal(value) for name, value in FIXED_SOLVER_INPUTS.items()},
        "upstream": {StepName.TRAVELLERS_AND_BIKES.value: instance_key},
        "package_fingerprint": package_fingerprint,
    }
    if start_stock is not None:
        inputs["start_stock"] = start_stock.key_part()
    return inputs


def solve_key(
    goals: PricingGoals,
    instance_key: str,
    package_fingerprint: str,
    *,
    start_stock: StartStock | None = None,
) -> str:
    return input_key(
        solve_inputs(goals, instance_key, package_fingerprint, start_stock=start_stock)
    )


def solve_id(pricing_version_id: str, slot_time: str) -> str:
    """A solve's id is the id of its slot, `{pricing version}.{HHMM}`."""
    return f"{pricing_version_id}.{slot_time}"


def simulation_inputs(
    instance_key: str,
    rule_id: str,
    rule_version: int,
    rule_parameters: Mapping[str, float],
    scheme_kind: str,
    solve_key: str | None,
    flat_price_kind: str | None,
    flat_price_amount_chf: float | None,
    pt_fare_chf: float,
    car_parking_fee_chf: float,
    *,
    start_stock: StartStock | None = None,
    pt_fare_intermodal_chf: float | None = None,
) -> dict[str, Any]:
    """What a simulation reads. The scheme names the solve (model prices) or the flat price,
    never both: pricing versions of one instance with the same instance key, flat price, fare
    and parking fee share one flat simulation. Version 2 of these inputs hashes the instance
    key, which carries the slot's date, time and level, and no period; rows stored under
    version 1 (which named the period the slot was) keep their keys and their links, never
    re-keyed. A slot's own start stock (`domain/start_stock.py`) adds its rules and hash;
    without one the inputs have no `start_stock` entry, and version 2 keys stay as they were.
    The integrated fare is an entry only when it is set, for both schemes: a null keeps every
    stored key, a set value never reuses a simulation stored without it."""
    scheme: dict[str, Any] = {"kind": scheme_kind}
    if scheme_kind == "model_prices":
        scheme["solve_key"] = solve_key
    else:
        scheme["flat"] = {"kind": flat_price_kind, "amount_chf": _normal(flat_price_amount_chf)}
    inputs: dict[str, Any] = {
        "inputs_version": SIMULATION_INPUTS_VERSION,
        "instance_key": instance_key,
        "rule": {
            "id": rule_id,
            "version": rule_version,
            "parameters": {name: _normal(value) for name, value in rule_parameters.items()},
        },
        "scheme": scheme,
        "pt_fare_chf": _normal(pt_fare_chf),
        "car_parking_fee_chf": _normal(car_parking_fee_chf),
    }
    if pt_fare_intermodal_chf is not None:
        inputs[INTERMODAL_FARE] = _normal(pt_fare_intermodal_chf)
    if start_stock is not None:
        inputs["start_stock"] = start_stock.key_part()
    return inputs


def simulation_key(
    instance_key: str,
    rule_id: str,
    rule_version: int,
    rule_parameters: Mapping[str, float],
    scheme_kind: str,
    solve_key: str | None,
    flat_price_kind: str | None,
    flat_price_amount_chf: float | None,
    pt_fare_chf: float,
    car_parking_fee_chf: float,
    *,
    start_stock: StartStock | None = None,
    pt_fare_intermodal_chf: float | None = None,
) -> str:
    return input_key(
        simulation_inputs(
            instance_key,
            rule_id,
            rule_version,
            rule_parameters,
            scheme_kind,
            solve_key,
            flat_price_kind,
            flat_price_amount_chf,
            pt_fare_chf,
            car_parking_fee_chf,
            start_stock=start_stock,
            pt_fare_intermodal_chf=pt_fare_intermodal_chf,
        )
    )
