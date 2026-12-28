"""A pricing rig: a built fake city in memory, and the worker's four steps of a day run's slot
(routes, travellers and bikes, the pricing model, the traveller simulation) on the in-memory
adapters, run through the real `ProcessNextRun`."""

import json
import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from pathlib import Path

from pricing_demo.application.ports.pricing_solver import SolveOutcome, SolveRequest
from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.application.ports.traveller_simulation import TravellerSimulation
from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.start_stocks import StartStocks
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.run_pricing_step import PricingModelStepExecutor
from pricing_demo.application.use_cases.run_simulation_step import TravellerSimulationStepExecutor
from pricing_demo.domain.build_plan import SLOT_STEPS
from pricing_demo.domain.pricing_versions import PricingGoals, new_draft_goals
from pricing_demo.domain.runs import Run, RunState, RunStep, StepName
from pricing_demo.domain.system_status import ComponentName
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.component_probe import FakeProbe
from pricing_demo.infrastructure.fakes.component_reports import InMemoryComponentReports
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.fakes.pricing_solver import FakePricingSolver
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.fakes.worker_registry import InMemoryWorkerRegistry
from tests.support.builds import SLUG, MemoryBuilds, build_fake_city
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0

INSTANCE_VERSION = f"{SLUG}.v1"
# The one slot of the rig's versions (`ONE_SLOT_DAY`).
SLOT = "0830"
# The id of the period that slot was before days, which `simulation_inputs` still reads.
LEGACY_PERIOD = f"{INSTANCE_VERSION}.mon-08"


def slot_id_of(version_id: str) -> str:
    """The id of the version's one slot."""
    return f"{version_id}.{SLOT}"


def model_step(run: Run) -> RunStep:
    """The slot's pricing model step: the third of a one-slot day run's four."""
    return next(item for item in run.steps if item.step is StepName.PRICING_MODEL)


def simulation_step(run: Run) -> RunStep:
    """The slot's traveller simulation step: the last of a one-slot day run's four."""
    return next(item for item in run.steps if item.step is StepName.TRAVELLER_SIMULATION)


@dataclass(frozen=True)
class SolveCall:
    """A solve the rig's solver was asked for, with the start stock of each station the
    working `Instance_1.json` held when the solver read it."""

    request: SolveRequest
    station_inventory: Mapping[str, float]


@dataclass
class RecordingSolver:
    """The fake solver, recording each request and the stock its working instance held."""

    solver: FakePricingSolver
    calls: list[SolveCall] = field(default_factory=list)

    def solve(self, request: SolveRequest, stop: StopSignal) -> SolveOutcome:
        outcome = self.solver.solve(request, stop)
        path = request.working_dir / "Instance_1.json"
        if path.is_file():
            instance = json.loads(path.read_text(encoding="utf-8"))
            stock = instance["bike_stations"]["station_inventory"]
            self.calls.append(SolveCall(request, stock))
        return outcome


class PricingRig:
    """The rig's built instance `geneva-3km.v1`, its pricing versions and the worker's steps."""

    def __init__(
        self,
        folder: Path,
        rule: TravellerSimulation | None = None,
        route_failures: Sequence[Mapping[str, str]] = (),
        instance_changes: Sequence[tuple[str, float]] = (),
    ) -> None:
        self.rig = MemoryBuilds()
        self.rig.add_draft(*instance_changes)
        build = build_fake_city(self.rig, folder)
        self.rig.runs.update(build, lambda run: replace(run, state=RunState.SUCCEEDED))
        self.files = LocalArtifactStore(folder)
        self.settings = InMemoryFakeSettings()
        # Read while a day run's routes step runs: a build has no routes step.
        if route_failures:
            self.settings.set_pricing_model({"route_failures": list(route_failures)})
        self.reports = InMemoryComponentReports()
        self.registry = StepRegistry()
        self.preparation = FakeCityPreparation(self.settings, FakeWaiter(FixedClock(T0)))
        self.slot_steps = self.rig.executor(
            self.preparation, self.files, self.rig.ingestion(self.files)
        )
        for step in SLOT_STEPS:
            self.registry.register(step, self.slot_steps, self.slot_steps)
        self.solver = RecordingSolver(FakePricingSolver(self.settings, FakeWaiter(FixedClock(T0))))
        self._rule: Callable[[], TravellerSimulation] = BalancedScore
        self.model = PricingModelStepExecutor(
            self.solver,
            FakeProbe(ComponentName.SOLVER, self.settings),
            self.reports,
            "w-1",
            self.files,
            self.rig.artifacts,
            self.rig.solves,
            self.rig.pricing,
            self.rig.runs,
            self.rig.sources,
            self.rig.clock,
            self.rig.read_model,
            start_stocks=StartStocks(
                self.rig.pricing, self.rig.artifacts, self.rig.read_model, self.rig.simulations
            ),
            # The solve reads the chain of the rule the simulation step links under.
            rule=lambda: self._rule(),
            tipping_prices=FakeTippingPrices(),
        )
        self.registry.register(StepName.PRICING_MODEL, self.model, self.model)
        self.use_rule(rule or BalancedScore())
        identity = WorkerIdentity("w-1", "host", 1, T0)
        self.process = ProcessNextRun(
            self.rig.runs,
            self.registry,
            InMemoryWorkerRegistry(),
            identity,
            self.rig.clock,
            self.rig.waiter,
        )

    def use_rule(self, rule: TravellerSimulation) -> TravellerSimulationStepExecutor:
        return self.use_rule_source(lambda: rule)

    def use_rule_source(
        self, rule: Callable[[], TravellerSimulation]
    ) -> TravellerSimulationStepExecutor:
        """The step reads its rule from `rule`, as the worker's composition root gives it."""
        self._rule = rule
        self.simulation = TravellerSimulationStepExecutor(
            rule,
            self.rig.pricing,
            self.rig.artifacts,
            self.rig.solves,
            self.rig.simulations,
            self.rig.read_model,
            self.rig.route_failures,
            self.rig.runs,
            self.rig.clock,
            "0.1.0",
        )
        self.registry.register(StepName.TRAVELLER_SIMULATION, self.simulation, self.simulation)
        return self.simulation

    def version(self, **changes: float) -> str:
        goals: PricingGoals = new_draft_goals(None).replacing(changes)
        return self.rig.pricing.create_draft(
            INSTANCE_VERSION, None, goals, ONE_SLOT_DAY, None, T0
        ).id

    def run(self, version_id: str) -> Run:
        """Queue the version's day run, have the worker process it to its end, and return it as
        stored."""
        queued = self.rig.run_pricing.execute(version_id)
        assert self.process.execute() is True
        return self.stored(queued.id)

    def prepare_slot(self, run_id: str) -> None:
        """Keep or run the routes and travellers steps of the queued run's one slot by hand,
        as the worker does before the slot's pricing model step."""
        for name in SLOT_STEPS:
            current = self.stored(run_id)
            item = self.step(current, name)
            if not self.slot_steps.keep(current, item):
                outcome = self.slot_steps.execute(current, item, threading.Event())
                assert outcome.failure_code is None, outcome.failure_reason

    def step(self, run: Run, name: StepName) -> RunStep:
        """The run's step of that name: a one-slot day run has one."""
        return next(item for item in run.steps if item.step is name)

    def stored(self, run_id: str) -> Run:
        run = self.rig.runs.get(run_id)
        assert run is not None
        return run
