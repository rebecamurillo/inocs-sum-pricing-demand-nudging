"""The fake city's files as the build's two steps and a slot's routes and travellers steps
write them, for the tests of the read model."""

import json
import threading
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

from pricing_demo.application.ports.city_preparation import PreparationRequest, SlotMoment
from pricing_demo.domain.build_plan import SLOT_STEPS, STEP_OUTPUTS
from pricing_demo.domain.city_instances import (
    InstanceParameters,
    first_period,
    parameters_from_defaults,
)
from pricing_demo.domain.pair_constants import draw_pair_constants, slot_travellers
from pricing_demo.domain.read_model import RouteFailure
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation, hub_pairs
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from tests.support.runs import T0

DATASET = fake_city_dataset("geneva-2026-11-26", T0)
PERIOD = first_period("geneva-3km.v1", DATASET)
# The one slot of a day at the data set's routing moment, which the slot steps read.
SLOT = SlotMoment(
    "geneva-3km.v1.A.0830", PERIOD.routing_date, PERIOD.routing_time.strftime("%H%M"), 100
)


def moment_of(step: StepName) -> SlotMoment | None:
    """The slot a step's request carries: the slot steps read one, the build steps none."""
    return SLOT if step in SLOT_STEPS else None


PARAMETERS = parameters_from_defaults(FAKE_FINGERPRINT.defaults, DATASET.preset)


def slot_inputs(
    parameters: InstanceParameters,
    level: int,
    pairs: Iterable[tuple[str, str]] | None = None,
) -> tuple[dict[str, int], dict[str, float]]:
    """The travellers and car parking time of every hub pair at `level` (by default the fake
    hub pairs), keyed `{origin}_{destination}`, from the constants a build of `parameters`
    records (rule `baseline-per-pair v1`): what the slot executor gives a travellers step."""
    constants = draw_pair_constants(
        parameters.seed,
        hub_pairs() if pairs is None else pairs,
        (parameters.min_demand, parameters.max_demand),
        (parameters.min_park_time_min, parameters.max_park_time_min),
    )
    demand = {
        f"{item.origin}_{item.destination}": slot_travellers(item.baseline, level)
        for item in constants
    }
    parking = {f"{item.origin}_{item.destination}": item.parking_time_min for item in constants}
    return demand, parking


class FakeCity:
    """The files, counts and reported failures of one run of the four steps."""

    def __init__(self, folder: Path, route_failures: Sequence[Mapping[str, str]] = ()) -> None:
        settings = InMemoryFakeSettings()
        settings.set_pricing_model({"route_failures": list(route_failures)})
        port = FakeCityPreparation(settings, FakeWaiter(FixedClock(T0)))
        self.counts: dict[StepName, Mapping[str, Any]] = {}
        self.failures: list[RouteFailure] = []
        demand, parking = slot_inputs(PARAMETERS, SLOT.level)
        for step in STEP_OUTPUTS:
            travellers = step is StepName.TRAVELLERS_AND_BIKES
            request = PreparationRequest(
                "run-1",
                step,
                folder,
                PARAMETERS,
                DATASET,
                moment_of(step),
                demand if travellers else {},
                parking if travellers else {},
            )
            outcome = port.prepare(
                request, lambda done, total: None, threading.Event(), self.failures.append
            )
            self.counts[step] = outcome.counts
        self.files: dict[str, Any] = {
            name: json.loads((folder / name).read_text(encoding="utf-8"))
            for names in STEP_OUTPUTS.values()
            for name in names
        }


def routed_pairs(folder: Path) -> list[tuple[str, str]]:
    """The hub pairs of the routes file a routes step wrote in `folder`."""
    routes = json.loads((folder / "od_routes.json").read_text(encoding="utf-8"))
    return [(str(item["from_id"]), str(item["to_id"])) for item in routes["od_results"]]
