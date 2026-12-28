"""The real `TippingPrices`: rule `tipping-price v1` on the unmodified package's `compute_p_off`
(`optimizer/p_off.py:79-80`), run in a stage child in the solve's working directory, and what it
leaves read into tipping prices by the domain rule (`domain/tipping_prices.py`).

The package is not imported here: the child imports it (`stage_runner.run_tipping_prices`). The
file it writes is not one of the solve's output files: the solve's artefact is unchanged.
"""

import json
import os
from collections.abc import Mapping
from dataclasses import replace
from typing import Any

from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.application.ports.tipping_prices import (
    TippingPriceOutcome,
    TippingPriceRequest,
)
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.tipping_prices import (
    TIPPING_P_BAR,
    TIPPING_TOL,
    Arc,
    PoffRun,
    tipping_prices_of,
)
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from pricing_demo.infrastructure.pricing_model.stage_spec import (
    OUTCOME_FILE,
    TIPPING_PRICES_FILE,
    StageSpec,
)


def _arc(key: str) -> Arc:
    # Hub ids are numbers: the first two `_` end them, the arc id keeps any of its own.
    origin, destination, arc_id = key.split("_", 2)
    return (origin, destination, arc_id)


def _pair(key: str) -> tuple[str, str]:
    origin, destination = key.split("_", 1)
    return (origin, destination)


def poff_run(found: Mapping[str, Any]) -> PoffRun:
    """One run of the file into the domain's plain types (hub ids as strings, as `SolveRow`)."""
    return PoffRun(
        {_arc(key): float(value) for key, value in found["p_off"].items()},
        frozenset(_arc(key) for key in found["disable"]),
        frozenset(_pair(key) for key in found["skipped"]),
    )


def with_order_of(run: PoffRun, ordered: PoffRun, arcs: frozenset[Arc]) -> PoffRun:
    """`run` with the values of `arcs` taken from `ordered`, the run whose `k_bike_legs` of
    those arcs was set to 1: their best other option is read there."""
    values = {arc: ordered.p_off[arc] for arc in arcs if arc in ordered.p_off}
    return replace(run, p_off={**run.p_off, **values}, disabled=run.disabled - frozenset(values))


class PackageTippingPrices:
    def __init__(self, child: StageChild) -> None:
        self._child = child

    def compute(self, request: TippingPriceRequest, stop: StopSignal) -> TippingPriceOutcome:
        if not request.offered:
            return TippingPriceOutcome()
        if stop.is_set():
            return TippingPriceOutcome(stopped=True)
        spec = StageSpec(
            step="tipping_prices",
            # The child starts inside it: a relative path would be looked up from there.
            working_dir=str(request.working_dir.absolute()),
            parent_pid=os.getpid(),
            tipping={
                "P_bar": TIPPING_P_BAR,
                "tol": TIPPING_TOL,
                "pt_price": float(request.pt_fare_chf),
                "parking_fee": float(request.car_parking_fee_chf),
                # The fare the solve gave the model on PT+Bike arcs (`p_off.py` says it must be
                # the value given to the model): the integrated fare when set; None, the
                # package's own "the PT fare" (`p_off.py:21`), when the solve had none.
                "pt_price_intermodal": (
                    None
                    if request.pt_fare_intermodal_chf is None
                    else float(request.pt_fare_intermodal_chf)
                ),
                "dep_cost": float(request.dep_cost),
            },
        )
        # The solve's child ran in the same directory: nothing it left may pass for this one's.
        for name in (OUTCOME_FILE, TIPPING_PRICES_FILE):
            (request.working_dir / name).unlink(missing_ok=True)
        ended = self._child.run(spec, stop)
        if ended.stopped:
            return TippingPriceOutcome(stopped=True, log_excerpt=ended.log_excerpt)
        if ended.failure_code is not None:
            return TippingPriceOutcome(
                failure_code=ended.failure_code,
                failure_reason=ended.failure_reason,
                log_excerpt=ended.log_excerpt,
            )
        try:
            written = json.loads(
                (request.working_dir / TIPPING_PRICES_FILE).read_text(encoding="utf-8")
            )
            full, pt_only, car = (poff_run(written[name]) for name in ("full", "pt_only", "car"))
            if full.disabled:
                order = written["disabled_order"]
                pt_only = with_order_of(pt_only, poff_run(order["pt_only"]), full.disabled)
                car = with_order_of(car, poff_run(order["car"]), full.disabled)
        except (OSError, KeyError, TypeError, ValueError, AttributeError) as error:
            return TippingPriceOutcome(
                failure_code=STAGE_ERROR,
                failure_reason=f"{type(error).__name__}: {error}",
                log_excerpt=ended.log_excerpt,
            )
        prices = tipping_prices_of(
            [(str(o), str(d), str(a)) for o, d, a in request.offered], full, pt_only, car
        )
        return TippingPriceOutcome(prices=prices, log_excerpt=ended.log_excerpt)
