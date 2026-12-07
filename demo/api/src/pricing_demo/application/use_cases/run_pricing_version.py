from collections.abc import Callable

from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.id_source import IdSource
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.builds import ComponentUnavailable, DraftChanged, RunActive
from pricing_demo.domain.city_datasets import BikeFeedLive
from pricing_demo.domain.day_runs import plan_day_run
from pricing_demo.domain.pricing_rules import PricingRuleBroken, check_pricing_rules
from pricing_demo.domain.pricing_versions import (
    AlreadyRun,
    DateNotSet,
    PricingVersionNotFound,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    Subject,
    SubjectType,
)
from pricing_demo.domain.slot_states import day_run_of
from pricing_demo.domain.system_status import SystemStatus
from pricing_demo.domain.trip_planner_graph import bike_feed_is_frozen

# A draft edited between the rule check and the seal is checked again on its new values; a
# draft that keeps changing faster than that is left to the client's next request.
ATTEMPTS = 3


class RunPricingVersion:
    """Validate a draft, seal it and queue its day run; or queue the day run of a sealed version
    that has none (every day run it had was cancelled while queued and never claimed). Once a
    version has a day run, a slot is run again alone (`RunPricingSlot`), never the day.

    A day run has four steps per slot, the slots in time order (`plan_day_run`): routes,
    travellers and bikes, the pricing model, the traveller simulation. Each is queued with no
    input key: the worker computes it when it reaches the step.

    The refusals come in this order: the version is unknown; a rule of the draft is broken; its
    day has no date; a run of the version is queued or running; the version already has its
    day run (or, sealed, was priced as one period, `one_period`: its slot can never run again);
    the manifest the worker reports names a live bike feed (`sources`; no manifest is
    not a refusal); a component the run needs is not available (the solver, the package, the
    runner, storage; not the trip planner: each slot's routes step fails on its own when it is
    down).
    """

    def __init__(
        self,
        pricing_versions: PricingVersions,
        system_status: Callable[[], SystemStatus],
        ids: IdSource,
        clock: Clock,
        sources: BuildSources,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._sources = sources
        self._system_status = system_status
        self._ids = ids
        self._clock = clock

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
        if version.day is None or version.day.date is None:
            raise DateNotSet(version_id)
        runs = self._pricing_versions.pricing_runs(version_id)
        latest = max(runs, key=lambda run: (run.queued_at, run.id), default=None)
        if latest is not None and latest.state in (RunState.QUEUED, RunState.RUNNING):
            raise RunActive(latest.id)
        if version.status == "sealed" and (
            version.origin == "one_period" or day_run_of(runs) is not None
        ):
            raise AlreadyRun(version_id)
        manifest = self._sources.graph_manifest()
        if manifest is not None and not bike_feed_is_frozen(manifest):
            raise BikeFeedLive()
        verdict = self._system_status().can_run_pricing
        if not verdict.allowed:
            raise ComponentUnavailable(verdict.reasons)
        slots = self._pricing_versions.slots_of(version_id)
        if not slots:
            # Deleted since it was read.
            raise PricingVersionNotFound(version_id)
        now = self._clock.now()
        run = Run(
            id=self._ids.new_run_id(),
            kind=RunKind.PRICING,
            subject=Subject(SubjectType.PRICING_VERSION, version_id),
            state=RunState.QUEUED,
            queued_at=now,
            steps=plan_day_run(slots),
            scope=RunScope.DAY,
        )
        if version.status == "draft":
            self._pricing_versions.queue_run(run, now, version.goals)
        else:
            self._pricing_versions.queue_run(run, None, None)
        return run
