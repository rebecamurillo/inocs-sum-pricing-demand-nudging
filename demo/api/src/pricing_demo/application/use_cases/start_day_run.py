from collections.abc import Mapping
from dataclasses import replace
from datetime import date

from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import fail_unserved_day
from pricing_demo.domain.pricing_versions import PricingVersionNotFound
from pricing_demo.domain.runs import Run, RunKind, RunScope, RunState
from pricing_demo.domain.trip_planner_graph import dates_in_window, service_window


class StartDayRun:
    """What the worker does when it claims a run with a scope, before its first step
    (ARCHITECTURE.md § 4.4, § 4.6).

    At the run's first claim (its graph hash still null) it records the hash of the trip
    planner's graph manifest, which the run's slot steps then compare against. A day run is
    also checked: its date must be among the data set's service dates within the manifest's
    service window, else it fails `date_not_served` before any slot. No manifest fails a day
    run the same way; a slot re-run or a simulation run then records nothing and goes on.
    The hash and the check's outcome are written in one locked update, so no worker death
    leaves one without the other; a run claimed again keeps the hash of its first claim and
    is not checked again. The trip planner itself is not called: the manifest is read from
    the graph folder.
    """

    def __init__(
        self,
        queue: RunQueue,
        sources: BuildSources,
        pricing: PricingVersions,
        instances: CityInstances,
        datasets: CityDatasets,
        clock: Clock,
    ) -> None:
        self._queue = queue
        self._sources = sources
        self._pricing = pricing
        self._instances = instances
        self._datasets = datasets
        self._clock = clock

    def execute(self, run: Run) -> Run:
        """The run as stored after its start; the claimed run when nothing was written."""
        if run.scope is None or run.graph_manifest_sha256 is not None:
            return run
        manifest = self._sources.graph_manifest()
        sha = graph_manifest_sha256(manifest) if manifest is not None else None
        day_run = run.kind is RunKind.PRICING and run.scope is RunScope.DAY
        if not day_run:
            if sha is None:
                return run
            return self._queue.update(run.id, lambda current: _with_hash(current, sha))
        day = self._date_of(run)
        served = manifest is not None and self._is_served(run, day, manifest)
        now = self._clock.now()

        def change(current: Run) -> Run:
            if current.state is not RunState.RUNNING or current.graph_manifest_sha256 is not None:
                return current
            started = replace(current, graph_manifest_sha256=sha)
            # Whatever cancel was recorded meanwhile: no step began, so none is stopped.
            return started if served else fail_unserved_day(started, day, now)

        return self._queue.update(run.id, change)

    def _date_of(self, run: Run) -> date:
        version = self._pricing.get(run.subject.id)
        if version is None or version.day is None or version.day.date is None:
            # A day run is queued only for a version with a date; a deleted one has no run.
            raise PricingVersionNotFound(run.subject.id)
        return version.day.date

    def _is_served(self, run: Run, day: date, manifest: Mapping[str, object]) -> bool:
        """The rule of the dates route (story h1-4): a service window, the data set's service
        dates, and the day among those dates within the window."""
        window = service_window(manifest)
        if window is None:
            return False
        version = self._pricing.get(run.subject.id)
        assert version is not None  # read by `_date_of`
        instance_version = self._instances.get_version(version.instance_version_id)
        instance = (
            None
            if instance_version is None
            else self._instances.get_instance(instance_version.instance_id)
        )
        dataset = None if instance is None else self._datasets.get(instance.dataset_id)
        if dataset is None or dataset.service_dates is None:
            return False
        return day in dates_in_window(dataset.service_dates, window)


def _with_hash(run: Run, sha: str) -> Run:
    if run.graph_manifest_sha256 is not None:
        return run
    return replace(run, graph_manifest_sha256=sha)
