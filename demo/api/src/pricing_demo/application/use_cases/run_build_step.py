import logging
from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Any

from pricing_demo.application.build_planning import plan_for
from pricing_demo.application.ingest_step import StepIngestion
from pricing_demo.application.ports.artifact_files import ArtifactFiles
from pricing_demo.application.ports.artifacts import Artifact, Artifacts
from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.city_preparation import (
    CityPreparation,
    PreparationRequest,
    SlotMoment,
)
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.domain.build_plan import (
    SLOT_STEPS,
    STEP_OUTPUTS,
    STEP_UPSTREAM,
    STEP_UPSTREAM_FILES,
    graph_manifest_sha256,
    input_key,
    slot_step_inputs,
)
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import InstanceVersion, InstanceVersionNotFound
from pricing_demo.domain.failure_codes import (
    GRAPH_CHANGED,
    NO_PUBLIC_TRANSPORT,
    TIMETABLE_MISMATCH,
    TRIP_PLANNER_UNREACHABLE,
    failure_reason,
)
from pricing_demo.domain.pair_constants import slot_travellers
from pricing_demo.domain.pricing_versions import PricingVersionNotFound
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import Run, RunKind, RunStep, StepName
from pricing_demo.domain.trip_planner_graph import timetable_matches

logger = logging.getLogger(__name__)

NO_KEY_REASON = (
    "the step's input key is not known: the package fingerprint or "
    "the trip planner's graph manifest is missing"
)


@dataclass(frozen=True)
class _StepPlan:
    """What one step reads: its instance version and data set, its key and inputs (None when
    not known), the keys of its upstream steps, and the slot of a day run's step."""

    version: InstanceVersion
    dataset: CityDataset
    key: str | None
    inputs: Mapping[str, Any] | None
    upstream_keys: Mapping[StepName, str | None]
    slot: SlotMoment | None


# The failures of a slot step whose reason names the hub pairs the trip planner failed for.
TRIP_PLANNER_CODES = frozenset({TRIP_PLANNER_UNREACHABLE, NO_PUBLIC_TRANSPORT, TIMETABLE_MISMATCH})


class BuildStepExecutor:
    """Runs and keeps the two steps of a build, area and hubs, and the two steps a day run
    repeats for each slot, routes and travellers and bikes (`StepExecutor` and `StepKeeper`).

    The worker computes each step's key itself (ARCHITECTURE.md § 3.2 step 4) and writes it to
    the run step when it differs from the one queued: the stored artefacts decide `kept`, not
    the plan the API made earlier.

    A build step's key comes from the version's build plan, and its artefact is linked to the
    version (`Artifacts.link`); reaching a build step first removes the version's routes and
    travellers links, which only a build made before the day runs had. A slot step's key comes
    from `slot_step_inputs`, its upstream keys from the instance version's stored area and hubs
    links and its own slot's routes step; its artefact is linked to the slot
    (`Artifacts.link_slot`), never to the instance version. A slot's travellers step is given
    each hub pair's travellers at the slot's level and its parking time, from the instance
    version's pair constants (rule `baseline-per-pair v1`); a version without them gives none,
    and the step fails `baseline_missing`.

    A slot step of a run that recorded its trip planner's graph (`graph_manifest_sha256`)
    first checks that the graph is still that one: when it changed or is gone the step is not
    kept and fails `graph_changed`, before anything is planned or queried. A trip-planner
    failure carries `hub_pairs`: the failed queries' count, else the version's hub pairs.
    """

    def __init__(
        self,
        preparation: CityPreparation,
        files: ArtifactFiles,
        artifacts: Artifacts,
        queue: RunQueue,
        instances: CityInstances,
        datasets: CityDatasets,
        sources: BuildSources,
        clock: Clock,
        ingestion: StepIngestion,
        read_model: ReadModel,
        route_failures: RouteFailures,
        pricing: PricingVersions,
        pair_constants: PairConstantsStore,
    ) -> None:
        self._preparation = preparation
        self._files = files
        self._artifacts = artifacts
        self._queue = queue
        self._instances = instances
        self._datasets = datasets
        self._sources = sources
        self._clock = clock
        self._ingestion = ingestion
        self._read_model = read_model
        self._route_failures = route_failures
        self._pricing = pricing
        self._pair_constants = pair_constants

    def keep(self, run: Run, step: RunStep) -> bool:
        if self._graph_changed(run, step):
            # An artefact stored under the key of a changed graph is never kept.
            return False
        self._unlink_slot_steps_of_a_build(run)
        plan = self._plan(run, step)
        key = plan.key
        # An artefact whose ingestion failed is not kept: the step runs and only ingests it.
        if key is None or self._artifacts.get(key) is None or not self._read_model.is_ingested(key):
            return False
        self._link(run, step, key)
        counts = self._read_model.counts_of([key])[key]
        # The kept step shows what the artefact counted, as a step that ran does.
        self._write_counts(run.id, step, counts)
        # A slot's failure rate is its routes step's `failure_pct` count; the day run has none.
        return True

    def execute(self, run: Run, step: RunStep, stop: StopSignal) -> StepOutcome:
        if self._graph_changed(run, step):
            if step.step is StepName.ROUTES:
                # The step shows no earlier attempt's failures.
                self._route_failures.clear(run.id, step.position)
            return StepOutcome.failed(GRAPH_CHANGED, failure_reason(GRAPH_CHANGED))
        self._unlink_slot_steps_of_a_build(run)
        outcome = self._execute(run, step, stop)
        if outcome.failure_code in TRIP_PLANNER_CODES and "hub_pairs" not in outcome.counts:
            return replace(
                outcome, counts={**outcome.counts, "hub_pairs": self._failed_pairs(run, step)}
            )
        return outcome

    def _graph_changed(self, run: Run, step: RunStep) -> bool:
        """True for a slot step of a run whose recorded graph is not the trip planner's now."""
        if step.slot is None or step.step not in SLOT_STEPS or run.graph_manifest_sha256 is None:
            return False
        manifest = self._sources.graph_manifest()
        return manifest is None or graph_manifest_sha256(manifest) != run.graph_manifest_sha256

    def _failed_pairs(self, run: Run, step: RunStep) -> int:
        """The hub pairs a trip-planner failure names: the step's failed queries, else every
        pair of the instance version."""
        failed = len(self._route_failures.of_step(run.id, step.position))
        if failed or step.slot is None:
            return failed
        pricing = self._pricing.get(step.slot.rsplit(".", 1)[0])
        if pricing is None:
            return 0
        return len(self._pair_constants.of_version(pricing.instance_version_id))

    def _execute(self, run: Run, step: RunStep, stop: StopSignal) -> StepOutcome:
        plan = self._plan(run, step)
        key, inputs, dataset = plan.key, plan.inputs, plan.dataset
        if key is None or inputs is None:
            return StepOutcome.failed(STAGE_ERROR, NO_KEY_REASON)
        existing = self._artifacts.get(key)
        if existing is not None:
            # The files are stored and the ingestion failed before: ingest them, nothing else.
            return self._ingest(run, step, existing, plan)
        if step.step is StepName.ROUTES:
            # Cleared first: a refused attempt does not show an earlier attempt's failures.
            self._route_failures.clear(run.id, step.position)
            manifest = self._sources.graph_manifest()
            if manifest is not None and not timetable_matches(manifest, dataset.gtfs):
                return StepOutcome.failed(TIMETABLE_MISMATCH, failure_reason(TIMETABLE_MISMATCH))
        working = self._files.working_dir(run.id, step.step)
        wanted = STEP_UPSTREAM_FILES[step.step]
        for upstream in STEP_UPSTREAM[step.step]:
            names = [name for name in STEP_OUTPUTS[upstream] if name in wanted]
            upstream_key = plan.upstream_keys.get(upstream)
            assert upstream_key is not None  # a key exists only when its upstream keys do
            self._files.copy_upstream(upstream, upstream_key, names, working)
        request = PreparationRequest(
            run.id, step.step, working, plan.version.parameters, dataset, plan.slot
        )
        if step.step is StepName.TRAVELLERS_AND_BIKES and plan.slot is not None:
            request = self._with_slot_travellers(request, plan.version.id, plan.slot.level)
        outcome = self._preparation.prepare(
            request,
            lambda done, total: self._progress(run.id, step, done, total),
            stop,
            lambda failure: self._route_failures.add(
                # A slot step's failures name its slot; a build's belong to no slot.
                run.id,
                step.position,
                step.slot,
                failure,
                self._clock.now(),
            ),
        )
        if outcome.stopped:
            # A step that was stopped leaves nothing to resume from (ARCHITECTURE.md § 4.5).
            self._files.discard(working)
            return outcome
        if outcome.failure_code is not None:
            # The working directory stays until the step succeeds or the run is deleted.
            return outcome
        path, stored = self._files.store(step.step, key, working, STEP_OUTPUTS[step.step])
        fingerprint = self._sources.package_fingerprint()
        assert fingerprint is not None  # the key was computed from it
        artifact = Artifact(
            key,
            step.step,
            inputs,
            stored,
            str(path),
            fingerprint,
            self._clock.now(),
            run.id,
            dict(outcome.counts),
        )
        self._artifacts.add(artifact)
        self._files.discard(working)
        # Another run may have stored the same key first; its row is the artefact (its run's
        # failures and reported counts are the ones the read model and the summary read).
        stored_artifact = self._artifacts.get(key) or artifact
        return self._ingest(
            run, step, stored_artifact, plan, outcome.log_excerpt, outcome.peak_rss_bytes
        )

    def _with_slot_travellers(
        self, request: PreparationRequest, version_id: str, level: int
    ) -> PreparationRequest:
        """Each pair's travellers at the slot's level and its car parking time, keyed
        `{origin}_{destination}` as the package keys a pair. No default: a pair without a row
        is left out, and the step fails `baseline_missing`."""
        constants = self._pair_constants.of_version(version_id)
        return replace(
            request,
            slot_demand={
                f"{item.origin}_{item.destination}": slot_travellers(item.baseline, level)
                for item in constants
            },
            parking={
                f"{item.origin}_{item.destination}": item.parking_time_min for item in constants
            },
        )

    def _ingest(
        self,
        run: Run,
        step: RunStep,
        artifact: Artifact,
        plan: _StepPlan,
        log_excerpt: str | None = None,
        peak_rss_bytes: int | None = None,
    ) -> StepOutcome:
        """Ingest the stored artefact, then link it: the link exists only for an ingested
        artefact. A failure here fails the step and leaves the artefact where it is."""
        try:
            upstream = {
                name: found
                for name in STEP_UPSTREAM[step.step]
                if (key := plan.upstream_keys.get(name)) is not None
                and (found := self._artifacts.get(key)) is not None
            }
            counts = self._ingestion.ingest(artifact, plan.dataset, upstream)
        except Exception as error:
            logger.exception("The ingestion of step %s of run %s failed", step.step.value, run.id)
            # The child's log is what tells why its files could not be read: keep it.
            return StepOutcome.failed(
                STAGE_ERROR,
                f"{type(error).__name__}: {error}",
                log_excerpt=log_excerpt,
                peak_rss_bytes=peak_rss_bytes,
            )
        self._link(run, step, artifact.input_key)
        return StepOutcome.done(counts, log_excerpt=log_excerpt, peak_rss_bytes=peak_rss_bytes)

    def _link(self, run: Run, step: RunStep, key: str) -> None:
        """A build step's artefact is the version's; a slot step's is the slot's (an upsert: a
        re-run of the slot replaces the key). Written before the worker records the step's
        end: a worker that dies between the two leaves the link, and the recovery writes the
        same key again."""
        if run.kind is RunKind.BUILD:
            self._artifacts.link(run.subject.id, step.step, key)
            return
        assert step.slot is not None  # every step of a pricing run names its slot
        self._artifacts.link_slot(step.slot, step.step, key)

    def _unlink_slot_steps_of_a_build(self, run: Run) -> None:
        """A build made before the day runs linked the routes and travellers to the version;
        a build run now drops them as soon as it reaches a step, so the version reads as the
        two-step build it becomes."""
        if run.kind is RunKind.BUILD:
            self._artifacts.unlink(run.subject.id, SLOT_STEPS)

    def _plan(self, run: Run, step: RunStep) -> _StepPlan:
        """The step's key and inputs, computed now; the key is written to the run step when it
        is not the one queued."""
        plan = (
            self._build_plan(run, step) if run.kind is RunKind.BUILD else self._slot_plan(run, step)
        )
        self._write_key(run.id, step, plan.key)
        return plan

    def _build_plan(self, run: Run, step: RunStep) -> _StepPlan:
        version = self._instances.get_version(run.subject.id)
        if version is None:
            raise InstanceVersionNotFound(run.subject.id)
        plan = plan_for(version, self._instances, self._datasets, self._artifacts, self._sources)
        planned = plan.step(step.step)
        return _StepPlan(
            version,
            self._dataset_of(version),
            planned.input_key,
            planned.inputs,
            {name: plan.step(name).input_key for name in STEP_UPSTREAM[step.step]},
            None,
        )

    def _slot_plan(self, run: Run, step: RunStep) -> _StepPlan:
        """A slot step reads the area and hubs artefacts its instance version's build linked
        (never keys recomputed now, which a new package fingerprint would change), its own
        slot's routes key (that run step's `input_key`) and the slot's date, time and level."""
        assert step.slot is not None  # every step of a pricing run names its slot
        version_id = step.slot.rsplit(".", 1)[0]
        pricing = self._pricing.get(version_id)
        if pricing is None:
            raise PricingVersionNotFound(version_id)
        version = self._instances.get_version(pricing.instance_version_id)
        if version is None:
            raise InstanceVersionNotFound(pricing.instance_version_id)
        dataset = self._dataset_of(version)
        slot = next(
            (item for item in self._pricing.slots_of(version_id) if item.id == step.slot), None
        )
        links = self._artifacts.links_of(version.id)
        upstream_keys: dict[StepName, str | None] = {
            StepName.AREA: links.get(StepName.AREA),
            StepName.HUBS: links.get(StepName.HUBS),
        }
        if step.step is StepName.TRAVELLERS_AND_BIKES:
            upstream_keys[StepName.ROUTES] = self._routes_key_of_slot(run, step)
        day_date = pricing.day.date if pricing.day is not None else None
        if slot is None or day_date is None:
            return _StepPlan(version, dataset, None, None, upstream_keys, None)
        inputs = slot_step_inputs(
            step.step,
            version.parameters,
            upstream_keys,
            day_date,
            slot.time,
            slot.level,
            self._sources.package_fingerprint(),
            self._sources.graph_manifest(),
        )
        return _StepPlan(
            version,
            dataset,
            input_key(inputs) if inputs is not None else None,
            inputs,
            upstream_keys,
            SlotMoment(slot.id, day_date, slot.time, slot.level),
        )

    def _routes_key_of_slot(self, run: Run, step: RunStep) -> str | None:
        """The key the worker wrote to the routes step of the same run and slot when it ran or
        kept it; None until then. Read from the stored run: it was written by an earlier
        call."""
        current = self._queue.get(run.id) or run
        return next(
            (
                item.input_key
                for item in current.steps
                if item.step is StepName.ROUTES and item.slot == step.slot
            ),
            None,
        )

    def _dataset_of(self, version: InstanceVersion) -> CityDataset:
        instance = self._instances.get_instance(version.instance_id)
        dataset = self._datasets.get(instance.dataset_id) if instance else None
        if dataset is None:
            raise InstanceVersionNotFound(version.id)  # pragma: no cover - foreign keys
        return dataset

    def _write_key(self, run_id: str, step: RunStep, key: str | None) -> None:
        if key is None or key == step.input_key:
            return

        def change(run: Run) -> Run:
            steps = tuple(
                replace(item, input_key=key) if item.position == step.position else item
                for item in run.steps
            )
            return replace(run, steps=steps)

        self._queue.update(run_id, change)

    def _write_counts(self, run_id: str, step: RunStep, counts: Mapping[str, Any]) -> None:
        def change(run: Run) -> Run:
            steps = tuple(
                replace(item, counts=dict(counts)) if item.position == step.position else item
                for item in run.steps
            )
            return replace(run, steps=steps)

        self._queue.update(run_id, change)

    def _progress(self, run_id: str, step: RunStep, done: int, total: int) -> None:
        def change(run: Run) -> Run:
            steps = tuple(
                replace(item, progress_done=done, progress_total=total)
                if item.position == step.position
                else item
                for item in run.steps
            )
            return replace(run, steps=steps)

        self._queue.update(run_id, change)
