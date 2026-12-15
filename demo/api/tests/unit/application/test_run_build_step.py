import threading
from dataclasses import replace
from datetime import date
from pathlib import Path

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.city_preparation import SlotMoment
from pricing_demo.application.ports.read_model import IngestionBatch
from pricing_demo.application.ports.step_executor import StepOutcome
from pricing_demo.application.use_cases.list_route_pairs import ListRoutePairs
from pricing_demo.application.use_cases.run_build_step import NO_KEY_REASON, BuildStepExecutor
from pricing_demo.domain.build_plan import STEP_OUTPUTS, PlannedStep, graph_manifest_sha256
from pricing_demo.domain.city_instances import InstanceVersion, first_period
from pricing_demo.domain.pair_constants import BASELINE_RULE_ID, PairConstant
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.read_model import RouteFailure
from pricing_demo.domain.runs import Run, RunState, RunStep, StepName
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from tests.support.builds import (
    DATASET_ID,
    FINGERPRINT,
    MANIFEST,
    MemoryBuilds,
    RecordingFiles,
    ScriptedPreparation,
)
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0

AREA, HUBS, ROUTES, TRAVELLERS = (
    StepName.AREA,
    StepName.HUBS,
    StepName.ROUTES,
    StepName.TRAVELLERS_AND_BIKES,
)
VERSION = "geneva-3km.v1"


class Rig:
    def __init__(self) -> None:
        self.builds = MemoryBuilds()
        self.draft = self.builds.add_draft()
        self.files = RecordingFiles()
        self.preparation = ScriptedPreparation()
        self.executor: BuildStepExecutor = self.builds.executor(self.preparation, self.files)

    def version(self, version_id: str = VERSION) -> InstanceVersion:
        version = self.builds.instances.get_version(version_id)
        assert version is not None
        return version

    def planned(self, step: StepName, version_id: str = VERSION) -> PlannedStep:
        return self.builds.planning.plan(self.version(version_id)).step(step)

    def step_of(self, run: Run, step: StepName) -> RunStep:
        stored = self.builds.runs.get(run.id)
        assert stored is not None
        return next(item for item in stored.steps if item.step is step)

    def execute(self, run: Run, step: StepName, stop: threading.Event | None = None) -> StepOutcome:
        return self.executor.execute(run, self.step_of(run, step), stop or threading.Event())

    def keep(self, run: Run, step: StepName) -> bool:
        return self.executor.keep(run, self.step_of(run, step))

    def run_step(self, run: Run, step: StepName) -> StepOutcome | None:
        """Keep the step, else execute it, as the worker does; None when it was kept."""
        if self.keep(run, step):
            return None
        return self.execute(run, step)


def queued(rig: Rig) -> Run:
    return rig.builds.build.execute(rig.draft.id)


def built(rig: Rig) -> Run:
    """The rig's build run, its area and hubs kept or run, ended as succeeded."""
    build = queued(rig)
    for step in (AREA, HUBS):
        outcome = rig.run_step(build, step)
        assert outcome is None or outcome.failure_code is None
    rig.builds.runs.update(build.id, lambda run: replace(run, state=RunState.SUCCEEDED))
    # The worker records the version's pair constants at the build's end (story h1-2).
    rig.builds.record_pair_constants(VERSION)
    return build


def queue_day(rig: Rig, **goals: float) -> Run:
    """A pricing draft on the built version with the one-slot day of `PricingRig.version`, and
    its day run queued."""
    version = rig.builds.pricing.create_draft(
        VERSION, None, new_draft_goals(None).replacing(goals), ONE_SLOT_DAY, None, T0
    )
    return rig.builds.run_pricing.execute(version.id)


def day_run(rig: Rig) -> Run:
    """The build run to its end, then a queued day run of one slot on its version."""
    built(rig)
    return queue_day(rig)


def slot_of(run: Run) -> str:
    slot = run.steps[0].slot
    assert slot is not None
    return slot


def test_a_step_that_succeeds_stores_its_artefact_links_it_and_discards_the_working_directory() -> (
    None
):
    rig = Rig()
    run = queued(rig)
    key = rig.planned(AREA).input_key
    assert key is not None

    outcome = rig.execute(run, AREA)

    assert outcome.counts == {"rows": 1}
    assert outcome.failure_code is None
    working = Path("/work") / run.id / "area"
    assert rig.files.calls == [
        ("working_dir", run.id, AREA),
        ("store", AREA, key, STEP_OUTPUTS[AREA]),
    ]
    assert rig.files.discarded == [working]
    artifact = rig.builds.artifacts.get(key)
    assert artifact is not None
    assert (artifact.step, artifact.path, artifact.package_fingerprint, artifact.created_at) == (
        AREA,
        f"artifacts/area/{key}",
        FINGERPRINT,
        T0,
    )
    assert artifact.inputs == rig.planned(AREA).inputs
    assert [(f.name, f.sha256, f.bytes) for f in artifact.files] == [
        ("stations.json", "sha-stations.json", 10)
    ]
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {AREA: key}


def test_the_step_gets_its_parameters_the_data_set_and_the_period() -> None:
    rig = Rig()
    run = day_run(rig)
    n = len(rig.preparation.requests)

    rig.execute(run, ROUTES)

    # The build's area and hubs read no moment.
    assert [request.slot for request in rig.preparation.requests[:n]] == [None, None]
    (request,) = rig.preparation.requests[n:]
    assert (request.run_id, request.step) == (run.id, ROUTES)
    assert request.working_dir == Path("/work") / run.id / "routes"
    assert request.parameters == rig.version().parameters
    assert request.dataset.id == "geneva-2026-11-26"
    assert request.slot == SlotMoment(slot_of(run), date(2025, 3, 10), "0830", 100)


def test_the_travellers_request_carries_the_slots_travellers_and_parking_of_every_pair() -> None:
    rig = Rig()
    build = queued(rig)
    for step in (AREA, HUBS):
        rig.run_step(build, step)
    rig.builds.pair_constants.add(
        VERSION,
        [PairConstant("H1", "H2", 15, 3.5), PairConstant("H2", "H1", 40, 12.25)],
        BASELINE_RULE_ID,
    )
    day = DraftDay(date(2025, 3, 10), "0830", "0830", 60, (DraftSlot("0830", 110, True),))
    version = rig.builds.pricing.create_draft(VERSION, None, new_draft_goals(None), day, None, T0)
    run = rig.builds.run_pricing.execute(version.id)
    n = len(rig.preparation.requests)

    rig.execute(run, ROUTES)
    rig.execute(run, TRAVELLERS)

    routes, travellers = rig.preparation.requests[n:]
    assert (routes.slot_demand, routes.parking) == ({}, {})
    assert travellers.step is TRAVELLERS
    # 15 travellers at 110 % are 16.5, rounded half up (`slot_travellers`).
    assert travellers.slot_demand == {"H1_H2": 17, "H2_H1": 44}
    assert travellers.parking == {"H1_H2": 3.5, "H2_H1": 12.25}


def test_a_version_without_pair_constants_gives_the_travellers_step_no_travellers() -> None:
    rig = Rig()
    build = queued(rig)
    for step in (AREA, HUBS):
        rig.run_step(build, step)
    run = queue_day(rig)
    n = len(rig.preparation.requests)

    rig.execute(run, ROUTES)
    rig.execute(run, TRAVELLERS)

    travellers = rig.preparation.requests[-1]
    assert len(rig.preparation.requests) == n + 2
    assert (travellers.step, travellers.slot_demand, travellers.parking) == (TRAVELLERS, {}, {})


def test_the_fake_travellers_step_of_a_version_without_pair_constants_fails_baseline_missing(
    tmp_path: Path,
) -> None:
    rig = Rig()
    files = LocalArtifactStore(tmp_path)
    rig.files = files  # type: ignore[assignment]
    rig.executor = rig.builds.executor(
        FakeCityPreparation(InMemoryFakeSettings(), rig.builds.waiter),
        files,
        rig.builds.ingestion(files),
    )
    build = queued(rig)
    for step in (AREA, HUBS):
        rig.run_step(build, step)
    run = queue_day(rig)
    assert rig.execute(run, ROUTES).failure_code is None

    outcome = rig.execute(run, TRAVELLERS)

    assert outcome.failure_code == "baseline_missing"
    assert outcome.failure_reason == "the city instance has no baseline for 24 hub pairs"
    assert TRAVELLERS not in rig.builds.artifacts.links_of_slot(slot_of(run))


def test_the_upstream_artefacts_are_copied_in_by_file_name() -> None:
    rig = Rig()
    build = queued(rig)
    keys = {step: rig.planned(step).input_key for step in (AREA, HUBS)}
    for step in (AREA, HUBS):
        rig.execute(build, step)
    rig.builds.runs.update(build.id, lambda stored: replace(stored, state=RunState.SUCCEEDED))
    run = queue_day(rig)

    for step in (ROUTES, TRAVELLERS):
        rig.execute(run, step)

    routes_key = rig.step_of(run, ROUTES).input_key
    travellers_key = rig.step_of(run, TRAVELLERS).input_key
    assert routes_key is not None
    assert travellers_key is not None
    working = Path("/work") / run.id
    assert [item[1:] for item in rig.files.named("copy_upstream")] == [
        (AREA, keys[AREA], ("stations.json",), Path("/work") / build.id / "hubs"),
        (HUBS, keys[HUBS], ("hubs.geojson",), working / "routes"),
        (AREA, keys[AREA], ("stations.json",), working / "travellers_and_bikes"),
        (HUBS, keys[HUBS], ("hubs.geojson",), working / "travellers_and_bikes"),
        (ROUTES, routes_key, ("od_routes.json",), working / "travellers_and_bikes"),
    ]
    assert rig.builds.artifacts.links_of(VERSION) == {AREA: keys[AREA], HUBS: keys[HUBS]}
    assert rig.builds.artifacts.links_of_slot(slot_of(run)) == {
        ROUTES: routes_key,
        TRAVELLERS: travellers_key,
    }


def test_a_step_that_fails_keeps_its_working_directory_and_stores_nothing() -> None:
    rig = Rig()
    run = day_run(rig)
    build_links = dict(rig.builds.artifacts.links_of(VERSION))
    rig.preparation.outcomes = {ROUTES: StepOutcome.failed("trip_planner_unreachable", "down")}
    calls, discarded = len(rig.files.calls), len(rig.files.discarded)

    outcome = rig.execute(run, ROUTES)

    assert (outcome.failure_code, outcome.failure_reason) == ("trip_planner_unreachable", "down")
    assert [item for item in rig.files.calls[calls:] if item[0] == "store"] == []
    assert rig.files.discarded[discarded:] == []
    key = rig.step_of(run, ROUTES).input_key
    assert key is not None
    assert rig.builds.artifacts.get(key) is None
    assert rig.builds.artifacts.links_of_slot(slot_of(run)) == {}
    assert rig.builds.artifacts.links_of(VERSION) == build_links
    assert set(build_links) == {AREA, HUBS}


def test_a_step_that_is_stopped_discards_its_working_directory_and_stores_nothing() -> None:
    rig = Rig()
    run = queued(rig)
    rig.preparation.outcomes = {AREA: StepOutcome.stopped_on_signal()}

    outcome = rig.execute(run, AREA)

    assert outcome.stopped is True
    assert rig.files.named("store") == []
    assert rig.files.discarded == [Path("/work") / run.id / "area"]


def test_a_step_whose_key_has_an_artefact_is_kept_and_linked_and_nothing_runs() -> None:
    rig = Rig()
    first = queued(rig)
    rig.execute(first, AREA)
    rig.builds.instances.create_draft(
        "geneva-3km",
        "geneva-3km.v1",
        rig.version().parameters,
        T0,
        lambda version: first_period(version, fake_city_dataset(DATASET_ID, T0)),
    )
    second = rig.builds.build.execute("geneva-3km.v2")
    requests = len(rig.preparation.requests)
    calls = len(rig.files.calls)

    kept = rig.keep(second, AREA)

    assert kept is True
    assert rig.step_of(second, AREA).counts == {"rows": 1}
    key = rig.planned(AREA, "geneva-3km.v2").input_key
    assert rig.builds.artifacts.links_of("geneva-3km.v2") == {AREA: key}
    assert (len(rig.preparation.requests), len(rig.files.calls)) == (requests, calls)


def test_a_step_whose_key_has_no_artefact_is_not_kept() -> None:
    rig = Rig()
    run = queued(rig)

    assert rig.keep(run, AREA) is False
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {}


def test_a_step_with_no_key_is_not_kept_and_cannot_run() -> None:
    rig = Rig()
    run = day_run(rig)
    # The graph's manifest disappeared after the day run was queued.
    rig.builds.sources.manifest = None
    n = len(rig.preparation.requests)

    assert rig.keep(run, ROUTES) is False
    outcome = rig.execute(run, ROUTES)

    assert (outcome.failure_code, outcome.failure_reason) == ("stage_error", NO_KEY_REASON)
    assert rig.preparation.requests[n:] == []
    assert rig.step_of(run, ROUTES).input_key is None


def test_the_key_the_worker_computes_replaces_the_one_that_was_queued() -> None:
    rig = Rig()
    run = queued(rig)
    rig.builds.runs.update(
        run.id,
        lambda stored: replace(
            stored,
            steps=tuple(replace(item, input_key="stale") for item in stored.steps),
        ),
    )
    key = rig.planned(AREA).input_key

    rig.keep(run, AREA)
    rig.execute(run, HUBS)

    assert rig.step_of(run, AREA).input_key == key
    assert rig.step_of(run, HUBS).input_key == rig.planned(HUBS).input_key


def test_a_queued_slot_step_has_no_key_until_the_worker_reaches_it() -> None:
    rig = Rig()
    run = day_run(rig)
    assert [item.input_key for item in run.steps] == [None] * 4

    rig.execute(run, ROUTES)

    routes = rig.step_of(run, ROUTES).input_key
    assert routes is not None
    assert rig.builds.artifacts.get(routes) is not None
    # A step the worker has not reached keeps what was queued: no key.
    assert rig.step_of(run, TRAVELLERS).input_key is None
    assert rig.step_of(run, StepName.PRICING_MODEL).input_key is None


def test_the_progress_of_the_step_is_written_to_the_run() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.preparation.report_progress = True

    rig.execute(run, ROUTES)

    step = rig.step_of(run, ROUTES)
    assert (step.progress_done, step.progress_total) == (3, 24)


class SpyIngestion:
    """Records what the world looked like when it was called, and can be told to fail."""

    def __init__(self, rig: Rig) -> None:
        self.rig = rig
        self.failing = False
        self.seen: list[tuple[bool, dict[StepName, str]]] = []
        self.inner = rig.builds.ingestion(rig.files)

    def ingest(self, artifact, dataset, upstream):  # type: ignore[no-untyped-def]
        self.seen.append(
            (
                self.rig.builds.artifacts.get(artifact.input_key) is not None,
                dict(self.rig.builds.artifacts.links_of("geneva-3km.v1")),
            )
        )
        if self.failing:
            raise RuntimeError("the database is gone")
        self.rig.builds.read_model.ingest(
            IngestionBatch(artifact.input_key, artifact.step, {"ingested": 1, "failure_pct": 2.5})
        )
        return {"ingested": 1, "failure_pct": 2.5}


def with_spy() -> tuple[Rig, SpyIngestion]:
    rig = Rig()
    spy = SpyIngestion(rig)
    rig.executor = rig.builds.executor(rig.preparation, rig.files, spy)
    return rig, spy


def test_the_outputs_are_ingested_after_they_are_stored_and_before_the_step_is_linked() -> None:
    rig, spy = with_spy()
    run = queued(rig)

    outcome = rig.execute(run, AREA)

    assert spy.seen == [(True, {})]
    assert outcome.counts == {"ingested": 1, "failure_pct": 2.5}
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {AREA: rig.planned(AREA).input_key}


def test_the_artefact_carries_its_run_and_the_counts_the_step_reported() -> None:
    rig = Rig()
    run = queued(rig)
    key = rig.planned(AREA).input_key
    assert key is not None

    rig.execute(run, AREA)

    artifact = rig.builds.artifacts.get(key)
    assert artifact is not None
    assert (artifact.run_id, artifact.reported_counts) == (run.id, {"rows": 1})


def test_a_failed_ingestion_fails_the_step_keeps_the_artefact_and_links_nothing() -> None:
    rig, spy = with_spy()
    run = queued(rig)
    spy.failing = True
    key = rig.planned(AREA).input_key
    assert key is not None

    outcome = rig.execute(run, AREA)

    assert outcome.failure_code == "stage_error"
    assert outcome.failure_reason == "RuntimeError: the database is gone"
    assert rig.builds.artifacts.get(key) is not None
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {}


def test_the_next_execution_of_a_stored_step_only_ingests_it() -> None:
    rig, spy = with_spy()
    run = queued(rig)
    spy.failing = True
    rig.execute(run, AREA)
    requests, spy.failing = len(rig.preparation.requests), False
    calls = len(rig.files.calls)

    outcome = rig.execute(run, AREA)

    assert outcome.failure_code is None
    assert outcome.counts == {"ingested": 1, "failure_pct": 2.5}
    assert len(rig.preparation.requests) == requests
    assert len(rig.files.calls) == calls
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {AREA: rig.planned(AREA).input_key}


def test_a_step_whose_artefact_is_not_ingested_is_not_kept() -> None:
    rig, spy = with_spy()
    run = queued(rig)
    spy.failing = True
    rig.execute(run, AREA)

    assert rig.keep(run, AREA) is False
    assert rig.builds.artifacts.links_of("geneva-3km.v1") == {}

    spy.failing = False
    rig.execute(run, AREA)

    assert rig.keep(run, AREA) is True


def failure(origin: str, query: str) -> RouteFailure:
    return RouteFailure(origin, "H2", query, "no_route", "none", 1)  # type: ignore[arg-type]


def test_the_failed_queries_are_recorded_for_the_routes_step_with_its_slot() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.preparation.route_failures = [failure("H1", "pt_bike"), failure("H3", "car")]

    rig.execute(run, ROUTES)

    slot = slot_of(run)
    assert rig.builds.route_failures.of_run(run.id) == [
        (failure("H1", "pt_bike"), slot),
        (failure("H3", "car"), slot),
    ]
    # The slot's routes step is at position 1 of the day run.
    assert len(rig.builds.route_failures.of_step(run.id, 1)) == 2


def test_a_re_executed_routes_step_starts_with_no_failure_of_the_earlier_attempt() -> None:
    rig = Rig()
    run = day_run(rig)
    slot = slot_of(run)
    rig.builds.route_failures.add(run.id, 1, slot, failure("H9", "car"), T0)
    rig.builds.route_failures.add(run.id, 2, slot, failure("H8", "car"), T0)
    rig.preparation.outcomes = {ROUTES: StepOutcome.failed("trip_planner_unreachable", "down")}

    rig.execute(run, ROUTES)

    assert rig.builds.route_failures.of_step(run.id, 1) == []
    assert rig.builds.route_failures.of_step(run.id, 2) == [failure("H8", "car")]


def test_a_slot_routes_step_that_is_done_carries_its_failure_rate() -> None:
    rig, _ = with_spy()
    run = day_run(rig)

    outcome = rig.execute(run, ROUTES)

    assert outcome.counts["failure_pct"] == 2.5
    stored = rig.builds.runs.get(run.id)
    assert stored is not None
    assert stored.failure_pct is None


def test_a_slot_routes_step_that_is_kept_carries_its_failure_rate() -> None:
    rig, _ = with_spy()
    first = day_run(rig)
    rig.execute(first, ROUTES)
    second = queue_day(rig)

    assert rig.keep(second, ROUTES) is True

    assert rig.step_of(second, ROUTES).counts["failure_pct"] == 2.5
    stored = rig.builds.runs.get(second.id)
    assert stored is not None
    assert stored.failure_pct is None


def test_the_log_excerpt_and_peak_memory_of_the_preparation_reach_the_done_outcome() -> None:
    rig = Rig()
    rig.preparation.outcomes = {
        AREA: StepOutcome.done({"rows": 1}, log_excerpt="the log", peak_rss_bytes=2048)
    }
    run = queued(rig)

    outcome = rig.execute(run, AREA)

    assert outcome.failure_code is None
    assert (outcome.log_excerpt, outcome.peak_rss_bytes) == ("the log", 2048)


def test_the_log_excerpt_of_a_failed_preparation_is_returned_as_it_is() -> None:
    rig = Rig()
    rig.preparation.outcomes = {
        AREA: StepOutcome.failed("stage_error", "x", log_excerpt="tb", peak_rss_bytes=1)
    }
    run = queued(rig)

    outcome = rig.execute(run, AREA)

    assert (outcome.failure_code, outcome.log_excerpt, outcome.peak_rss_bytes) == (
        "stage_error",
        "tb",
        1,
    )


def test_a_failed_ingestion_keeps_the_log_excerpt_and_peak_memory_of_the_preparation() -> None:
    rig, spy = with_spy()
    rig.preparation.outcomes = {
        AREA: StepOutcome.done({"rows": 1}, log_excerpt="the log", peak_rss_bytes=2048)
    }
    run = queued(rig)
    spy.failing = True

    outcome = rig.execute(run, AREA)

    assert (outcome.failure_code, outcome.log_excerpt, outcome.peak_rss_bytes) == (
        "stage_error",
        "the log",
        2048,
    )


def test_a_graph_built_from_another_timetable_is_refused_before_anything_runs() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.builds.sources.manifest = {"gtfs_sha256": "1" * 64}
    n = len(rig.preparation.requests)

    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code == "timetable_mismatch"
    assert outcome.failure_reason == "the trip planner's timetable is not the city data's timetable"
    assert rig.preparation.requests[n:] == []
    assert [item for item in rig.files.named("working_dir") if item[1] == run.id] == []


def test_a_graph_built_from_the_datasets_timetable_runs_the_routes_step() -> None:
    rig = Rig()
    run = day_run(rig)
    n = len(rig.preparation.requests)

    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code is None
    assert [request.step for request in rig.preparation.requests[n:]] == [ROUTES]


def test_a_slot_step_that_ends_done_or_kept_writes_its_slot_steps_row() -> None:
    rig = Rig()
    first = day_run(rig)
    for step in (ROUTES, TRAVELLERS):
        rig.execute(first, step)
    keys = {step: rig.step_of(first, step).input_key for step in (ROUTES, TRAVELLERS)}
    assert rig.builds.artifacts.links_of_slot(slot_of(first)) == keys
    second = queue_day(rig)

    kept = [rig.keep(second, step) for step in (ROUTES, TRAVELLERS)]

    assert kept == [True, True]
    assert rig.builds.artifacts.links_of_slot(slot_of(second)) == keys
    # A re-run of the slot whose key changed replaces the row: a new graph, new routes.
    rig.builds.sources.manifest = {"otp_image": "other", "gtfs_sha256": "0" * 64}
    for step in (ROUTES, TRAVELLERS):
        rig.execute(second, step)
    replaced = rig.builds.artifacts.links_of_slot(slot_of(second))
    assert replaced[ROUTES] == rig.step_of(second, ROUTES).input_key != keys[ROUTES]
    assert replaced[TRAVELLERS] == rig.step_of(second, TRAVELLERS).input_key != keys[TRAVELLERS]
    assert rig.builds.artifacts.links_of_slot(slot_of(first)) == keys


def test_a_slot_step_reads_the_built_links_under_a_new_fingerprint() -> None:
    rig = Rig()
    run = day_run(rig)
    hubs = rig.builds.artifacts.links_of(VERSION)[HUBS]
    # A package upgrade after the build: a key recomputed now would name no stored artefact.
    rig.builds.sources.fingerprint = "b" * 64
    assert rig.planned(HUBS).input_key != hubs

    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code is None
    (copied,) = [item for item in rig.files.named("copy_upstream") if item[4].parent.name == run.id]
    assert copied[1:4] == (HUBS, hubs, ("hubs.geojson",))
    key = rig.step_of(run, ROUTES).input_key
    assert key is not None
    artifact = rig.builds.artifacts.get(key)
    assert artifact is not None
    assert artifact.inputs["upstream"] == {"hubs": hubs}
    assert artifact.package_fingerprint == "b" * 64


def test_a_day_run_leaves_the_instance_versions_links_unchanged(tmp_path: Path) -> None:
    rig = Rig()
    settings = InMemoryFakeSettings()
    files = LocalArtifactStore(tmp_path)
    rig.files = files  # type: ignore[assignment]
    rig.executor = rig.builds.executor(
        FakeCityPreparation(settings, rig.builds.waiter), files, rig.builds.ingestion(files)
    )
    first = day_run(rig)
    build_links = dict(rig.builds.artifacts.links_of(VERSION))
    for step in (ROUTES, TRAVELLERS):
        assert rig.execute(first, step).failure_code is None
    second = queue_day(rig, flat_price_per_ride_chf=2.5)

    assert [rig.keep(second, step) for step in (ROUTES, TRAVELLERS)] == [True, True]

    assert rig.builds.artifacts.links_of(VERSION) == build_links
    assert set(build_links) == {AREA, HUBS}
    for run in (first, second):
        assert rig.builds.artifacts.links_of_slot(slot_of(run)) == {
            ROUTES: rig.step_of(first, ROUTES).input_key,
            TRAVELLERS: rig.step_of(first, TRAVELLERS).input_key,
        }
    counts, routes = rig.builds.built.of(VERSION)
    assert counts is not None
    assert list(counts) == ["stops", "bike_stations", "hubs"]
    assert routes is None


def test_a_day_run_leaves_the_four_links_of_a_build_made_before_it() -> None:
    rig = Rig()
    run = day_run(rig)
    for step, key in ((ROUTES, "legacy-routes"), (TRAVELLERS, "legacy-travellers")):
        rig.builds.artifacts.add(Artifact(key, step, {}, (), f"artifacts/{key}", FINGERPRINT, T0))
        rig.builds.artifacts.link(VERSION, step, key)
    before = dict(rig.builds.artifacts.links_of(VERSION))

    for step in (ROUTES, TRAVELLERS):
        rig.execute(run, step)

    assert rig.builds.artifacts.links_of(VERSION) == before
    assert len(before) == 4


def four_step_build_failed_at_travellers(rig: Rig) -> dict[StepName, str]:
    """The version as a build made before the day runs left it: area, hubs and routes linked,
    the travellers step failed. Its run is failed, so the same `POST` builds it again."""
    build = queued(rig)
    for step in (AREA, HUBS):
        rig.execute(build, step)
    rig.builds.artifacts.add(
        Artifact("old-routes", ROUTES, {}, (), "artifacts/routes/old", FINGERPRINT, T0)
    )
    rig.builds.read_model.ingest(IngestionBatch("old-routes", ROUTES, {"failure_pct": 0.0}))
    rig.builds.artifacts.link(VERSION, ROUTES, "old-routes")
    rig.builds.runs.update(build.id, lambda run: replace(run, state=RunState.FAILED))
    links = dict(rig.builds.artifacts.links_of(VERSION))
    assert set(links) == {AREA, HUBS, ROUTES}
    return links


def route_pairs(rig: Rig) -> list[object]:
    use_case = ListRoutePairs(rig.builds.instances, rig.builds.artifacts, rig.builds.read_model)
    return list(use_case.execute(VERSION))


def test_a_rebuilt_version_keeps_only_its_build_links() -> None:
    rig = Rig()
    earlier = four_step_build_failed_at_travellers(rig)
    again = queued(rig)
    assert [item.step for item in again.steps] == [AREA, HUBS]

    for step in (AREA, HUBS):
        rig.run_step(again, step)

    assert rig.builds.artifacts.links_of(VERSION) == {AREA: earlier[AREA], HUBS: earlier[HUBS]}
    assert route_pairs(rig) == []


def test_a_failed_rebuild_drops_the_routes_links_of_the_earlier_build() -> None:
    rig = Rig()
    earlier = four_step_build_failed_at_travellers(rig)
    again = queued(rig)
    rig.preparation.outcomes = {AREA: StepOutcome.failed("stage_error", "boom")}
    # A new package: the area's key names no stored artefact, so the step runs (and fails).
    rig.builds.sources.fingerprint = "c" * 64

    outcome = rig.execute(again, AREA)

    assert outcome.failure_code == "stage_error"
    assert rig.builds.artifacts.links_of(VERSION) == {AREA: earlier[AREA], HUBS: earlier[HUBS]}
    assert route_pairs(rig) == []
    # The artefact stays stored until nothing references it.
    assert rig.builds.artifacts.get("old-routes") is not None


# The slot steps' graph check (story h2-3, criterion 6).

GRAPH_CHANGED_REASON = "the trip planner's graph changed during the day run"
# The same timetable as the rig's manifest, another graph.
OTHER_MANIFEST = {**MANIFEST, "otp_image": "other"}


def with_graph_hash(rig: Rig, run: Run, manifest: dict[str, str] = MANIFEST) -> Run:
    """The day run as `StartDayRun` leaves it: the hash of `manifest` recorded."""
    sha = graph_manifest_sha256(manifest)
    return rig.builds.runs.update(run.id, lambda item: replace(item, graph_manifest_sha256=sha))


def test_a_slot_routes_step_whose_graph_changed_fails_and_clears_its_earlier_failures() -> None:
    rig = Rig()
    run = with_graph_hash(rig, day_run(rig))
    rig.builds.route_failures.add(run.id, 1, slot_of(run), failure("H9", "car"), T0)
    rig.builds.sources.manifest = OTHER_MANIFEST
    n = len(rig.preparation.requests)

    outcome = rig.execute(run, ROUTES)

    assert (outcome.failure_code, outcome.failure_reason) == ("graph_changed", GRAPH_CHANGED_REASON)
    assert rig.preparation.requests[n:] == []
    assert rig.builds.route_failures.of_step(run.id, 1) == []
    assert rig.step_of(run, ROUTES).input_key is None


def test_a_slot_routes_step_whose_manifest_is_gone_fails_graph_changed() -> None:
    rig = Rig()
    run = with_graph_hash(rig, day_run(rig))
    rig.builds.sources.manifest = None
    n = len(rig.preparation.requests)

    assert rig.keep(run, ROUTES) is False
    outcome = rig.execute(run, ROUTES)

    assert (outcome.failure_code, outcome.failure_reason) == ("graph_changed", GRAPH_CHANGED_REASON)
    assert rig.preparation.requests[n:] == []
    assert [item for item in rig.files.named("working_dir") if item[1] == run.id] == []


def test_an_artefact_stored_under_a_changed_graph_is_never_kept() -> None:
    rig = Rig()
    run = day_run(rig)
    # Another run stored the slot's routes under the other graph.
    rig.builds.sources.manifest = OTHER_MANIFEST
    assert rig.execute(run, ROUTES).failure_code is None
    run = with_graph_hash(rig, run)

    assert rig.keep(run, ROUTES) is False
    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code == "graph_changed"


def test_a_slot_travellers_step_whose_graph_changed_after_its_routes_fails() -> None:
    rig = Rig()
    run = with_graph_hash(rig, day_run(rig))
    assert rig.execute(run, ROUTES).failure_code is None
    routes_key = rig.step_of(run, ROUTES).input_key
    rig.builds.sources.manifest = OTHER_MANIFEST

    assert rig.keep(run, TRAVELLERS) is False
    outcome = rig.execute(run, TRAVELLERS)

    assert (outcome.failure_code, outcome.failure_reason) == ("graph_changed", GRAPH_CHANGED_REASON)
    assert routes_key is not None
    assert rig.builds.artifacts.get(routes_key) is not None


def test_a_slot_step_whose_graph_is_unchanged_runs() -> None:
    rig = Rig()
    run = with_graph_hash(rig, day_run(rig))

    assert rig.execute(run, ROUTES).failure_code is None
    assert rig.execute(run, TRAVELLERS).failure_code is None


def test_the_re_ingest_of_a_stored_routes_step_keeps_the_failures_its_attempt_recorded() -> None:
    rig, spy = with_spy()
    run = with_graph_hash(rig, day_run(rig))
    rig.preparation.route_failures = [failure("H1", "pt_bike")]
    spy.failing = True
    assert rig.execute(run, ROUTES).failure_code == "stage_error"
    spy.failing = False
    requests = len(rig.preparation.requests)

    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code is None
    assert len(rig.preparation.requests) == requests
    assert rig.builds.route_failures.of_step(run.id, 1) == [failure("H1", "pt_bike")]


def test_a_trip_planner_failure_carries_the_number_of_failed_hub_pairs() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.preparation.route_failures = [failure("H1", "pt_bike"), failure("H3", "car")]
    rig.preparation.outcomes = {ROUTES: StepOutcome.failed("no_public_transport", "none")}

    outcome = rig.execute(run, ROUTES)

    assert outcome.counts == {"hub_pairs": 2}


def test_a_trip_planner_failure_with_no_failed_query_carries_the_versions_hub_pairs() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.preparation.outcomes = {ROUTES: StepOutcome.failed("trip_planner_unreachable", "down")}

    outcome = rig.execute(run, ROUTES)

    assert outcome.counts == {"hub_pairs": len(rig.builds.pair_constants.of_version(VERSION))}
    assert outcome.counts["hub_pairs"] > 0


def test_the_fake_baseline_missing_carries_its_hub_pairs(tmp_path: Path) -> None:
    rig = Rig()
    files = LocalArtifactStore(tmp_path)
    rig.files = files  # type: ignore[assignment]
    rig.executor = rig.builds.executor(
        FakeCityPreparation(InMemoryFakeSettings(), rig.builds.waiter),
        files,
        rig.builds.ingestion(files),
    )
    build = queued(rig)
    for step in (AREA, HUBS):
        rig.run_step(build, step)
    run = queue_day(rig)
    assert rig.execute(run, ROUTES).failure_code is None

    outcome = rig.execute(run, TRAVELLERS)

    assert (outcome.failure_code, outcome.counts) == ("baseline_missing", {"hub_pairs": 24})
