from collections.abc import Callable

from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.component_reports import ComponentReports
from pricing_demo.application.ports.id_source import IdSource
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.day_runs import DATE_NOT_SERVED, not_priced, plan_day_run
from pricing_demo.domain.pricing_versions import (
    AllSlotsPriced,
    DateNotServed,
    GraphChanged,
    NoDayRun,
    PricingVersionNotFound,
)
from pricing_demo.domain.runs import (
    FINISHED_STATES,
    Run,
    RunKind,
    RunScope,
    RunState,
    Subject,
    SubjectType,
)
from pricing_demo.domain.slot_states import day_run_of
from pricing_demo.domain.system_status import (
    BlockingReason,
    ComponentName,
    SystemStatus,
    not_reported_reason,
)


class RunUnpricedSlots:
    """Queue one run of every slot not priced of a sealed version whose day run has ended:
    the four steps of each of those slots (`plan_day_run`), in time order, scope `slots`,
    carrying the day run's graph manifest hash as a slot run does. One worker runs one run at
    a time and a version has one queued or running run at most, so the slots are queued
    together and run one after the other; a failed step fails its slot only and the run goes
    on with the next one.

    The refusals come in the order of `RunPricingSlot`, `slot_priced` replaced by
    `AllSlotsPriced`: the version is unknown; it has no ended day run (a draft included); its
    day run failed `date_not_served`; a run of it is queued or running; every slot is priced;
    the worker has not reported the trip planner; the graph is not the day run's; a component
    a pricing run needs is not available.
    """

    def __init__(
        self,
        pricing_versions: PricingVersions,
        sources: BuildSources,
        reports: ComponentReports,
        system_status: Callable[[], SystemStatus],
        ids: IdSource,
        clock: Clock,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._sources = sources
        self._reports = reports
        self._system_status = system_status
        self._ids = ids
        self._clock = clock

    def execute(self, version_id: str) -> Run:
        pricing = self._pricing_versions
        version = pricing.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        runs = pricing.pricing_runs(version_id)
        day_run = None if version.status == "draft" else day_run_of(runs)
        if day_run is None or day_run.state not in FINISHED_STATES:
            raise NoDayRun(version_id)
        if day_run.failure is not None and day_run.failure.code == DATE_NOT_SERVED:
            raise DateNotServed(version_id)
        active = pricing.active_run_id(version_id)
        if active is not None:
            raise RunActive(active)
        targets = not_priced(pricing.slots_of(version_id), pricing.priced_slots(version_id))
        if not targets:
            raise AllSlotsPriced(version_id)
        reported = {item.status.name for item in self._reports.read().reports}
        if ComponentName.TRIP_PLANNER not in reported:
            raise ComponentUnavailable(
                [
                    BlockingReason(
                        ComponentName.TRIP_PLANNER, not_reported_reason(ComponentName.TRIP_PLANNER)
                    )
                ]
            )
        manifest = self._sources.graph_manifest()
        recorded = day_run.graph_manifest_sha256
        if manifest is None or recorded is None or graph_manifest_sha256(manifest) != recorded:
            raise GraphChanged(version_id)
        verdict = self._system_status().can_run_pricing
        if not verdict.allowed:
            raise ComponentUnavailable(verdict.reasons)
        run = Run(
            id=self._ids.new_run_id(),
            kind=RunKind.PRICING,
            subject=Subject(SubjectType.PRICING_VERSION, version_id),
            state=RunState.QUEUED,
            queued_at=self._clock.now(),
            steps=plan_day_run(targets),
            scope=RunScope.SLOTS,
            graph_manifest_sha256=recorded,
        )
        pricing.queue_run(run, None, None)
        return run
