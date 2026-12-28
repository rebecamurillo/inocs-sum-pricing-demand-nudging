from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.tipping_prices import TippingPrice


@dataclass(frozen=True)
class TippingPriceRequest:
    """What the tipping prices of one solve read. `working_dir` holds the slot's
    `Instance_1.json`; `offered` names the solve's offered bike options (its `PT+Bike` rows) as
    `(origin hub, destination hub, arc id)`; the fares are the slot's own, never a default."""

    run_id: str
    working_dir: Path
    offered: Sequence[tuple[str, str, str]]
    pt_fare_chf: Number
    car_parking_fee_chf: Number
    dep_cost: float
    # The integrated bike + PT fare the solve was given; None: the PT fare applies to bike + PT.
    pt_fare_intermodal_chf: Number | None = None


@dataclass(frozen=True)
class TippingPriceOutcome:
    """How the computation ended: with one tipping price per offered option, with a failure
    code and reason, or stopped."""

    prices: tuple[TippingPrice, ...] = ()
    failure_code: str | None = None
    failure_reason: str | None = None
    log_excerpt: str | None = None
    stopped: bool = False


class TippingPrices(Protocol):
    """Rule `tipping-price v1` (`domain/tipping_prices.py`) on a solve's offered options: the
    package's numbers through the real adapter, or the fake's deterministic ones."""

    def compute(self, request: TippingPriceRequest, stop: StopSignal) -> TippingPriceOutcome:
        """Compute and return when done, or soon after `stop` is set. A failure is an outcome,
        never an exception; nothing offered returns an empty outcome without running
        anything."""
        ...
