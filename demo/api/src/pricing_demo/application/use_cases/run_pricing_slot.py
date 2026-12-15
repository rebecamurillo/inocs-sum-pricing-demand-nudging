from collections.abc import Callable

from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.component_reports import ComponentReports
from pricing_demo.application.ports.id_source import IdSource
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.day_runs import DATE_NOT_SERVED, plan_day_run
from pricing_demo.domain.pricing_versions import (
    DateNotServed,
    GraphChanged,
    NoDayRun,
    PricingVersionNotFound,
    SlotPriced,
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
from pricing_demo.domain.slots import parse_slot, slot_id
from pricing_demo.domain.system_status import (
    BlockingReason,
    ComponentName,
    SystemStatus,
    not_reported_reason,
)


class RunPricingSlot:
    """Queue a run of one slot of a sealed version whose day run has ended: the slot's four
    steps (`plan_day_run` of that slot), scope `slot`, carrying the day run's graph manifest
    hash so that the worker fails its routes step `graph_changed` on another graph. Steps whose
    artefact is stored come back `kept`.

    The refusals come in this order: the version is unknown; the slot is not one of its slots;
    it has no ended day run (a draft included); its day run failed `date_not_served`; a run of
    it is queued or running; the slot is priced; the worker has not reported the trip planner
    (503, no manifest is known); the graph is not the day run's (no manifest, no hash recorded,
    or another hash); a component a pricing run needs is not available.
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

    def execute(self, version_id: str, key: str) -> Run:
        pricing = self._pricing_versions
        version = pricing.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        slots = pricing.slots_of(version_id)
        time, _ = parse_slot(
            key,
            [item.time for item in slots],
            version.origin,
            version.instance_version_id,
            version_id,
        )
        target = slot_id(version_id, time)
        runs = pricing.pricing_runs(version_id)
        day_run = None if version.status == "draft" else day_run_of(runs)
        if day_run is None or day_run.state not in FINISHED_STATES:
            raise NoDayRun(version_id, time)
        if day_run.failure is not None and day_run.failure.code == DATE_NOT_SERVED:
            raise DateNotServed(version_id, time)
        active = pricing.active_run_id(version_id)
        if active is not None:
            raise RunActive(active)
        if target in pricing.priced_slots(version_id):
            raise SlotPriced(version_id, time)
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
            raise GraphChanged(version_id, time)
        verdict = self._system_status().can_run_pricing
        if not verdict.allowed:
            raise ComponentUnavailable(verdict.reasons)
        run = Run(
            id=self._ids.new_run_id(),
            kind=RunKind.PRICING,
            subject=Subject(SubjectType.PRICING_VERSION, version_id),
            state=RunState.QUEUED,
            queued_at=self._clock.now(),
            steps=plan_day_run([item for item in slots if item.time == time]),
            scope=RunScope.SLOT,
            slot=target,
            graph_manifest_sha256=recorded,
        )
        pricing.queue_run(run, None, None)
        return run
