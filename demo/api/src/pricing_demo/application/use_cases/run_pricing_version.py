from collections.abc import Callable

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.id_source import IdSource
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.builds import ComponentUnavailable, DraftChanged, RunActive
from pricing_demo.domain.pricing_rules import PricingRuleBroken, check_pricing_rules
from pricing_demo.domain.pricing_versions import (
    AlreadyRun,
    DayRunNotAvailable,
    PricingVersion,
    PricingVersionNotFound,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunState,
    RunStep,
    StepName,
    Subject,
    SubjectType,
)
from pricing_demo.domain.slots import is_one_period_shape
from pricing_demo.domain.system_status import SystemStatus

# A draft edited between the rule check and the seal is checked again on its new values; a
# draft that keeps changing faster than that is left to the client's next request.
ATTEMPTS = 3


class RunPricingVersion:
    """Validate a draft, seal it and queue its pricing run; or queue the run of a sealed version
    whose last run failed or was cancelled (the resume: done steps come back `kept`).

    Until the day run exists, the run prices a day of one slot at its data set's routing moment
    on the instance version's built steps 3-4: its two steps name the slot, and the slot's
    `slot_steps` rows are written from the instance version's steps 3-4 links before its first
    step, so the slot's reads go through them.

    The refusals come in this order: the version is unknown; a rule of the draft is broken; a
    run of the version is queued or running; the version already has its result; its day is not
    one slot at the routing moment (`DayRunNotAvailable`); a component the run needs is not
    available (the solver, the package, the runner, storage; not the trip planner).
    """

    def __init__(
        self,
        pricing_versions: PricingVersions,
        system_status: Callable[[], SystemStatus],
        ids: IdSource,
        clock: Clock,
        instances: CityInstances,
        datasets: CityDatasets,
        artifacts: Artifacts,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._system_status = system_status
        self._ids = ids
        self._clock = clock
        self._instances = instances
        self._datasets = datasets
        self._artifacts = artifacts

    def execute(self, version_id: str) -> Run:
        for _ in range(ATTEMPTS - 1):
            try:
                return self._attempt(version_id)
            except DraftChanged:
                continue
        return self._attempt(version_id)

    def _attempt(self, version_id: str) -> Run:
        version = self._pricing_versions.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        if version.status == "draft":
            failing = [result for result in check_pricing_rules(version.goals) if not result.passed]
            if failing:
                raise PricingRuleBroken(failing)
        latest = self._pricing_versions.latest_run(version_id)
        if latest is not None and latest.state in (RunState.QUEUED, RunState.RUNNING):
            raise RunActive(latest.id)
        if latest is not None and latest.state is RunState.SUCCEEDED:
            raise AlreadyRun(version_id)
        slot_id = self._one_slot(version)
        verdict = self._system_status().can_run_pricing
        if not verdict.allowed:
            raise ComponentUnavailable(verdict.reasons)
        now = self._clock.now()
        run = Run(
            id=self._ids.new_run_id(),
            kind=RunKind.PRICING,
            subject=Subject(SubjectType.PRICING_VERSION, version_id),
            state=RunState.QUEUED,
            queued_at=now,
            steps=(
                RunStep(position=1, step=StepName.PRICING_MODEL, slot=slot_id),
                RunStep(position=2, step=StepName.TRAVELLER_SIMULATION, slot=slot_id),
            ),
        )
        # Written before the run is queued: once queued, a run that succeeds is never queued
        # again, so a link lost after it would stay lost. An upsert, so a retry rewrites them.
        links = self._artifacts.links_of(version.instance_version_id)
        for step in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES):
            key = links.get(step)
            if key is not None:
                self._artifacts.link_slot(slot_id, step, key)
        if version.status == "draft":
            self._pricing_versions.queue_run(run, now, version.goals)
        else:
            self._pricing_versions.queue_run(run, None, None)
        return run

    def _one_slot(self, version: PricingVersion) -> str:
        """The id of the version's one slot, when its day is one slot at the routing moment of
        its data set; `DayRunNotAvailable` otherwise."""
        slots = self._pricing_versions.slots_of(version.id)
        if not slots:
            # Deleted since it was read.
            raise PricingVersionNotFound(version.id)
        instance_version = self._instances.get_version(version.instance_version_id)
        instance = (
            None
            if instance_version is None
            else self._instances.get_instance(instance_version.instance_id)
        )
        dataset = None if instance is None else self._datasets.get(instance.dataset_id)
        day_date = None if version.day is None else version.day.date
        if dataset is None or not is_one_period_shape(
            day_date, [item.time for item in slots], dataset.routing_moment
        ):
            raise DayRunNotAvailable(version.id)
        return slots[0].id
