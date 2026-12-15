from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Protocol

from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import InstanceParameters
from pricing_demo.domain.read_model import RouteFailure
from pricing_demo.domain.runs import StepName

# `(done, total)`: how far the step is.
Progress = Callable[[int, int], None]
# Called with each failed trip-planner query, as it happens.
RouteFailed = Callable[[RouteFailure], None]


def ignore_route_failure(failure: RouteFailure) -> None:
    return None


@dataclass(frozen=True)
class SlotMoment:
    """The slot a routes or travellers step works on: its id, the version's date, its time
    (`HHMM`, a departure time) and its demand level in percent."""

    slot_id: str
    date: date
    time: str
    level: int


@dataclass(frozen=True)
class PreparationRequest:
    run_id: str
    step: StepName
    working_dir: Path
    parameters: InstanceParameters
    dataset: CityDataset
    # None for the build steps, area and hubs, which read no moment.
    slot: SlotMoment | None
    # A slot's travellers step only: each hub pair's travellers at the slot's level and its car
    # parking time in minutes, keyed `{origin}_{destination}`. A pair of the routes without an
    # entry fails the step `baseline_missing`; no default is used.
    slot_demand: Mapping[str, int] = field(default_factory=dict)
    parking: Mapping[str, float] = field(default_factory=dict)


class CityPreparation(Protocol):
    """The steps that prepare a city instance (area, hubs) and a slot of a day run (routes,
    travellers and bikes). The model sits behind it."""

    def prepare(
        self,
        request: PreparationRequest,
        progress: Progress,
        stop: StopSignal,
        route_failed: RouteFailed = ignore_route_failure,
    ) -> StepOutcome:
        """Write the step's outputs (`STEP_OUTPUTS`) into `request.working_dir`, which already
        holds the upstream files, and return the counts; or return a failure code and reason,
        or `stopped` once `stop` is set. The routes step calls `route_failed` once per failed
        query as it happens, and returns in its counts `hub_pairs_requested`,
        `hub_pairs_removed` and `retries`."""
        ...
