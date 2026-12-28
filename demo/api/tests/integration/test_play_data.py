"""`play-data` end to end on PostgreSQL: `RunPlaySet` queues the build and the day runs through
the Lab's use cases, and a worker composed in-process as `worker/main.py` composes it (the fake
city preparation, a wrapper of the fake solver, the traveller simulation) drains the queue at
each of the command's waits, so the test is single-threaded and deterministic (CAP-5)."""

import argparse
import json
import shutil
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml
from sqlalchemy import Engine, text

from pricing_demo.application.build_planning import BuildPlanning
from pricing_demo.application.built_counts import BuiltCounts
from pricing_demo.application.ingest_step import StepIngestion
from pricing_demo.application.ports.pricing_solver import SolveOutcome, SolveRequest
from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.start_stocks import StartStocks
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.build_instance_version import BuildInstanceVersion
from pricing_demo.application.use_cases.create_city_instance import CreateCityInstance
from pricing_demo.application.use_cases.create_instance_version import CreateInstanceVersion
from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.application.use_cases.run_build_step import BuildStepExecutor
from pricing_demo.application.use_cases.run_play_set import PlayDataWatch, RunPlaySet
from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.application.use_cases.run_pricing_step import PricingModelStepExecutor
from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.application.use_cases.run_simulation_step import TravellerSimulationStepExecutor
from pricing_demo.application.use_cases.start_day_run import StartDayRun
from pricing_demo.application.use_cases.update_instance_version import UpdateInstanceVersion
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.domain.build_plan import BUILD_STEPS, SLOT_STEPS
from pricing_demo.domain.failure_codes import (
    PREVIOUS_SLOT_MISSING,
    SOLVER_NO_SOLUTION,
    failure_reason,
)
from pricing_demo.domain.play_data import (
    BuildAwaited,
    DayEnded,
    DaysStored,
    NoWorkerRunning,
    PlayDataEvent,
    PlayDataReport,
    play_data_exit_code,
)
from pricing_demo.domain.runs import Run, RunScope, RunState, StepName
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.config.settings import Settings
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.component_probe import FakeProbe
from pricing_demo.infrastructure.fakes.feed_shapes import FakeFeedShapes
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    FakeGraphFingerprints,
)
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.fakes.pricing_solver import FakePricingSolver
from pricing_demo.infrastructure.fakes.simulation_rule import FakeSimulationRule
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.ids import UuidV7Source
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.build_sources import PostgresBuildSources
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.city_instances import PostgresCityInstances
from pricing_demo.infrastructure.persistence.component_reports import PostgresComponentReports
from pricing_demo.infrastructure.persistence.fake_settings import PostgresFakeSettings
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.persistence.pair_constants import PostgresPairConstants
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
from pricing_demo.infrastructure.persistence.route_failures import PostgresRouteFailures
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from pricing_demo.infrastructure.play_sets.runs_report import write_runs_report
from pricing_demo.infrastructure.play_sets.yaml_files import YamlPlaySets
from pricing_demo.infrastructure.worker_build_sources import WorkerBuildSources
from pricing_demo.worker import main as worker_main
from tests.support.builds import all_available
from tests.support.runs import T0

pytestmark = pytest.mark.integration

SETS = Path(__file__).resolve().parents[3] / "play" / "sets"
DATASET = "geneva-2026-11-26"
NEWER = "geneva-2026-12-01"
FINGERPRINT = FAKE_FINGERPRINT.fingerprint
CELL_0 = "d1-0_d2-0p5_d3-yes_d4-3"

Document = dict[str, Any]


@dataclass
class FailingSolver:
    """The fake solver, except that while `armed` the pricing model of the day whose
    ridership weight is 0 (the cell `d1-0_…`) finds no solution at the slot `slot`."""

    inner: FakePricingSolver
    slot: str = "0900"
    armed: bool = False

    def solve(self, request: SolveRequest, stop: StopSignal) -> SolveOutcome:
        if self.armed and request.slot == self.slot and request.goals["ridership_weight"] == 0:
            return SolveOutcome(
                failure_code=SOLVER_NO_SOLUTION,
                failure_reason=failure_reason(SOLVER_NO_SOLUTION, name="INFEASIBLE"),
            )
        return self.inner.solve(request, stop)


@dataclass
class DrainingWaiter:
    """Each wait has the in-process worker process every queued run, then returns."""

    process: ProcessNextRun
    clock: FixedClock
    on_wait: Callable[[], None] | None = None
    calls: int = 0

    def wait(self, seconds: float, wake: threading.Event) -> bool:
        self.calls += 1
        self.clock.advance(timedelta(seconds=seconds))
        if self.on_wait is not None:
            self.on_wait()
        while self.process.execute():
            self.clock.advance(timedelta(seconds=10))
        return False


@dataclass
class Rig:
    engine: Engine
    clock: FixedClock
    solver: FailingSolver
    waiter: DrainingWaiter
    sets_dir: Path
    out_dir: Path
    datasets: PostgresCityDatasets
    pricing: PostgresPricingVersions
    runs: PostgresRunRepository
    use_case: RunPlaySet
    calls: list[str] = field(default_factory=list)

    def document(self) -> Document:
        document = yaml.safe_load((self.sets_dir / "fixture.yaml").read_text(encoding="utf-8"))
        assert isinstance(document, dict)
        return document

    def change(self, edit: Callable[[Document], object]) -> None:
        document = self.document()
        edit(document)
        (self.sets_dir / "fixture.yaml").write_text(yaml.safe_dump(document), encoding="utf-8")

    def run(self) -> tuple[PlayDataReport, int, Path]:
        report = self.use_case.execute("fixture")
        path = write_runs_report(self.out_dir, report)
        return report, play_data_exit_code(report), path

    def rows(self, sql: str, **values: object) -> list[tuple[Any, ...]]:
        with self.engine.connect() as connection:
            return [tuple(row) for row in connection.execute(text(sql), values)]

    def version_rows(self, ids: list[str]) -> list[tuple[Any, ...]]:
        return self.rows("SELECT * FROM pricing_versions WHERE id = ANY(:ids) ORDER BY id", ids=ids)

    def slot_runs(self, version_id: str) -> list[Run]:
        return [run for run in self.pricing.pricing_runs(version_id) if run.scope is RunScope.SLOT]


def compose(engine: Engine, tmp_path: Path) -> Rig:
    clock = FixedClock(T0)
    waiter = FakeWaiter(clock)
    datasets = PostgresCityDatasets(engine)
    datasets.add(fake_city_dataset(DATASET, T0))
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    workers = PostgresWorkerRegistry(engine)
    workers.register("w-1", "host", 1, T0, FINGERPRINT)
    reports = PostgresComponentReports(engine)
    reports.write(
        ComponentStatus.ready(ComponentName.TRIP_PLANNER),
        "w-1",
        T0,
        {"graph_manifest": FAKE_GRAPH_MANIFEST},
    )
    instances = PostgresCityInstances(engine)
    artifacts = PostgresArtifacts(engine)
    runs = PostgresRunRepository(engine)
    builds = PostgresBuilds(engine)
    pricing = PostgresPricingVersions(engine)
    solves = PostgresSolves(engine)
    simulations = PostgresSimulations(engine)
    read_model = PostgresReadModel(engine)
    route_failures = PostgresRouteFailures(engine)
    settings = PostgresFakeSettings(engine)
    files = LocalArtifactStore(tmp_path / "data")
    graph = FakeGraphFingerprints(tmp_path / "graph")
    sources = WorkerBuildSources(lambda: FINGERPRINT, graph)
    pair_constants = PostgresPairConstants(engine)
    build_executor = BuildStepExecutor(
        FakeCityPreparation(settings, waiter),
        files,
        artifacts,
        runs,
        instances,
        datasets,
        sources,
        clock,
        StepIngestion(files, read_model, route_failures, FakeFeedShapes(frozenset({"1"})), runs),
        read_model,
        route_failures,
        pricing,
        pair_constants,
    )
    rule = FakeSimulationRule(settings).current
    solver = FailingSolver(FakePricingSolver(settings, FakeWaiter(FixedClock(T0))))
    model = PricingModelStepExecutor(
        solver,
        FakeProbe(ComponentName.SOLVER, settings),
        reports,
        "w-1",
        files,
        artifacts,
        solves,
        pricing,
        runs,
        sources,
        clock,
        read_model,
        # As the worker: the chained day's start stock under the simulation's rule.
        start_stocks=StartStocks(pricing, artifacts, read_model, simulations),
        rule=rule,
        tipping_prices=FakeTippingPrices(),
    )
    simulation = TravellerSimulationStepExecutor(
        rule,
        pricing,
        artifacts,
        solves,
        simulations,
        read_model,
        route_failures,
        runs,
        clock,
        "0.1.0",
    )
    registry = StepRegistry()
    for step in BUILD_STEPS + SLOT_STEPS:
        registry.register(step, build_executor, build_executor)
    registry.register(StepName.PRICING_MODEL, model, model)
    registry.register(StepName.TRAVELLER_SIMULATION, simulation, simulation)
    process = ProcessNextRun(
        runs,
        registry,
        workers,
        WorkerIdentity("w-1", "host", 1, T0),
        clock,
        waiter,
        record_pair_constants=RecordPairConstants(
            instances, artifacts, FakeCandidatePairs(), pair_constants
        ),
        # As `worker/main.py`: a slot run needs the graph its day run recorded.
        start_day_run=StartDayRun(runs, sources, pricing, instances, datasets, clock),
    )
    draining = DrainingWaiter(process, clock)
    # The command's side: the Lab's use cases on the PostgreSQL adapters.
    fingerprints = PostgresPackageFingerprints(engine)
    api_sources = PostgresBuildSources(engine)
    planning = BuildPlanning(instances, datasets, artifacts, api_sources, builds, all_available)
    built = BuiltCounts(artifacts, read_model, route_failures)
    dates = ListServiceDates(instances, datasets, api_sources, all_available)
    sets_dir = tmp_path / "sets"
    sets_dir.mkdir()
    shutil.copy(SETS / "fixture.yaml", sets_dir / "fixture.yaml")
    use_case = RunPlaySet(
        YamlPlaySets(sets_dir),
        datasets,
        instances,
        builds,
        pricing,
        runs,
        fingerprints,
        CreateCityInstance(instances, datasets, fingerprints, clock, planning, built),
        CreateInstanceVersion(
            instances, datasets, clock, planning, built, fingerprints, pair_constants
        ),
        UpdateInstanceVersion(instances, datasets, planning, built, fingerprints, pair_constants),
        BuildInstanceVersion(instances, datasets, builds, planning, UuidV7Source(), clock),
        dates,
        CreatePricingVersion(instances, builds, pricing, clock, datasets, pair_constants, dates),
        UpdatePricingVersion(instances, pricing, pair_constants, dates),
        RunPricingVersion(pricing, all_available, UuidV7Source(), clock, api_sources),
        RunPricingSlot(pricing, api_sources, reports, all_available, UuidV7Source(), clock),
        draining,
    )
    return Rig(
        engine,
        clock,
        solver,
        draining,
        sets_dir,
        tmp_path / "out",
        datasets,
        pricing,
        runs,
        use_case,
    )


@pytest.fixture
def rig(migrated_database: Engine, tmp_path: Path) -> Rig:
    return compose(migrated_database, tmp_path)


def carry_bikes(rig: Rig) -> None:
    """Stage the fake simulation rule on travel time alone. Under equal weights no traveller of
    the fake city takes bike + PT, so no hub pair qualifies as the traveller's pair and the
    export `play-data` runs after a successful call refuses (story p2-2, criterion 21)."""
    PostgresFakeSettings(rig.engine).set_pricing_model(
        {"simulation_rule": {"price_weight": 0.0, "time_weight": 1.0, "version": 1}}
    )


def by_day(report: PlayDataReport) -> Mapping[str, Any]:
    return {item.day_id: item for item in report.days}


def current_versions(report: PlayDataReport) -> set[str]:
    """The names of the versions the report lists: the only ones p2-2's export reads."""
    return {item.version_name for item in report.days}


def test_fixture_end_to_end(
    rig: Rig, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(worker_main, "build_run_play_set", lambda s, e, d: rig.use_case)
    carry_bikes(rig)
    bundle_dir = rig.sets_dir.parent / "play"
    args = argparse.Namespace(
        set="fixture",
        sets_dir=rig.sets_dir,
        out_dir=rig.out_dir,
        bundle_dir=bundle_dir,
        no_worker_after=60.0,
        stop_without_worker=False,
    )

    code = worker_main.run_play_data(args, Settings(), rig.engine)

    assert code == 0
    document = json.loads((rig.out_dir / "fixture" / "runs.json").read_text(encoding="utf-8"))
    assert document["set"] == "fixture"
    assert document["dataset_id"] == DATASET
    assert len(document["days"]) == 3
    assert [day["state"] for day in document["days"]] == ["succeeded"] * 3
    assert [day["day_id"] for day in document["days"]] == [
        CELL_0,
        "d1-8_d2-0p5_d3-yes_d4-3",
        "model-default",
    ]
    (instance_version,) = rig.rows("SELECT id FROM instance_versions")
    assert document["instance_version_id"] == instance_version[0]
    names = rig.rows("SELECT id, name FROM pricing_versions ORDER BY letter")
    assert [name for _, name in names] == [
        f"play/fixture/{day['day_id']}/{day['inputs_hash']}" for day in document["days"]
    ]
    for version_id, _ in names:
        summaries = rig.rows(
            "SELECT slot_id FROM slot_summaries WHERE slot_id LIKE :prefix",
            prefix=f"{version_id}.%",
        )
        assert sorted(row[0] for row in summaries) == [f"{version_id}.0800", f"{version_id}.0900"]
    out = capsys.readouterr().out.splitlines()
    # Every day succeeded: play-data exports the set's bundle and prints its folder last.
    assert out[-2] == str(rig.out_dir / "fixture" / "runs.json")
    assert Path(out[-1]).parent == bundle_dir
    assert (Path(out[-1]) / "manifest.json").is_file()
    assert len(out) == 5


@dataclass
class IdleWaiter:
    """No worker: time passes and nothing is processed."""

    clock: FixedClock
    calls: int = 0

    def wait(self, seconds: float, wake: threading.Event) -> bool:
        self.calls += 1
        self.clock.advance(timedelta(seconds=seconds))
        return False


def test_stop_without_worker_then_resume(rig: Rig) -> None:
    told: list[PlayDataEvent] = []
    idle = IdleWaiter(rig.clock)
    # The worker registered at the rig's start reports nothing more: the command sees no report.
    rig.use_case._waiter = idle

    with pytest.raises(NoWorkerRunning) as caught:
        rig.use_case.execute("fixture", PlayDataWatch(stop_without_worker=True, notify=told.append))

    assert (caught.value.silent_s, caught.value.pending_runs, idle.calls) == (60.0, 1, 12)
    (build,) = rig.rows("SELECT id, kind, state FROM runs")
    assert build[1:] == ("build", "queued")
    assert [type(event) for event in told] == [BuildAwaited]
    assert rig.rows("SELECT id FROM pricing_versions") == []

    # The worker is started and the same command is run again: the queued build is waited
    # for, no second one is queued, and the days follow.
    rig.use_case._waiter = rig.waiter
    resumed: list[PlayDataEvent] = []
    report = rig.use_case.execute("fixture", PlayDataWatch(notify=resumed.append))

    assert play_data_exit_code(report) == 0
    assert rig.rows("SELECT id, state FROM runs WHERE kind = 'build'") == [(build[0], "succeeded")]
    assert resumed[:2] == [
        BuildAwaited(report.instance_version_id, build[0]),
        DaysStored(total=3, finished=0, to_rerun=0, awaited=3),
    ]
    ended = [event for event in resumed[2:] if isinstance(event, DayEnded)]
    assert [(event.done, event.day_id, event.failed_days) for event in ended] == [
        (1, CELL_0, ()),
        (2, "d1-8_d2-0p5_d3-yes_d4-3", ()),
        (3, "model-default", ()),
    ]
    assert len(resumed) == 5

    # A third call computes nothing: every day is found finished.
    runs = rig.rows("SELECT id, state FROM runs ORDER BY id")
    again: list[PlayDataEvent] = []
    rig.use_case.execute("fixture", PlayDataWatch(notify=again.append))
    assert again == [DaysStored(total=3, finished=3, to_rerun=0, awaited=0)]
    assert rig.rows("SELECT id, state FROM runs ORDER BY id") == runs


def test_failed_slot_reported(rig: Rig) -> None:
    rig.solver.armed = True

    report, code, path = rig.run()

    assert code == 3
    days = json.loads(path.read_text(encoding="utf-8"))["days"]
    failed = next(day for day in days if day["day_id"] == CELL_0)
    assert failed["state"] == "failed"
    assert failed["failed_slots"] == [
        {"slot": "0900", "step": "pricing_model", "code": "solver_no_solution"}
    ]
    assert [day["state"] for day in days if day["day_id"] != CELL_0] == ["succeeded"] * 2
    for item in report.days:
        assert item.run_id is not None
        run = rig.runs.get(item.run_id)
        assert run is not None
        assert run.scope is RunScope.DAY
        # A failed step fails its slot, not a scoped run: every day run ends `succeeded`.
        assert run.state is RunState.SUCCEEDED


def test_second_call_reuses(rig: Rig) -> None:
    rig.solver.armed = True
    first, _, _ = rig.run()
    rig.solver.armed = False
    count = len(rig.rows("SELECT id FROM pricing_versions"))

    second, code, _ = rig.run()

    assert code == 0
    assert [item.version_id for item in second.days] == [item.version_id for item in first.days]
    assert len(rig.rows("SELECT id FROM pricing_versions")) == count
    failed = by_day(second)[CELL_0]
    (slot_run,) = rig.slot_runs(failed.version_id)
    assert (slot_run.slot, slot_run.state) == (f"{failed.version_id}.0900", RunState.SUCCEEDED)
    for item in second.days:
        if item.day_id != CELL_0:
            assert rig.slot_runs(item.version_id) == []


def test_rerun_rebuilds_chain_in_order(rig: Rig) -> None:
    rig.solver.slot = "0800"
    rig.solver.armed = True
    first, code, _ = rig.run()
    failed = by_day(first)[CELL_0]
    assert code == 3
    assert [(item.slot, item.code) for item in failed.failed_slots] == [
        ("0800", SOLVER_NO_SOLUTION),
        ("0900", PREVIOUS_SLOT_MISSING),
    ]
    rig.solver.armed = False

    second, code, _ = rig.run()

    assert code == 0
    early, late = rig.slot_runs(failed.version_id)
    assert (early.slot, late.slot) == (
        f"{failed.version_id}.0800",
        f"{failed.version_id}.0900",
    )
    assert early.finished_at is not None
    assert early.finished_at <= late.queued_at
    assert (early.state, late.state) == (RunState.SUCCEEDED, RunState.SUCCEEDED)
    assert rig.pricing.priced_slots(failed.version_id) == {
        f"{failed.version_id}.0800",
        f"{failed.version_id}.0900",
    }
    assert by_day(second)[CELL_0].state == "succeeded"


def test_changed_set_not_reused(rig: Rig) -> None:
    first, _, _ = rig.run()
    first_ids = [item.version_id for item in first.days]
    before = rig.version_rows(first_ids)

    def raise_the_fare(document: Document) -> None:
        document["fixed_goals"]["pt_fare_chf"] = 2.5

    rig.change(raise_the_fare)
    second, code, _ = rig.run()

    assert code == 0
    assert set(first_ids).isdisjoint(item.version_id for item in second.days)
    assert [item.day_id for item in second.days] == [item.day_id for item in first.days]
    assert all(a.inputs_hash != b.inputs_hash for a, b in zip(first.days, second.days, strict=True))
    assert rig.version_rows(first_ids) == before
    assert current_versions(second).isdisjoint(current_versions(first))

    def change_d3(document: Document) -> None:
        document["board"]["decisions"][2]["options"][0]["value"] = 0.4

    rig.change(change_d3)
    third, code, _ = rig.run()

    assert code == 0
    cells = [item for item in third.days if item.kind == "cell"]
    # D3's option keeps its id `yes`: the day ids stay, the names change.
    assert [item.day_id for item in cells] == [item.day_id for item in second.days[:2]]
    assert {item.version_id for item in cells}.isdisjoint(item.version_id for item in second.days)
    # The extra day does not read D3: its inputs, its name and its version stay.
    assert by_day(third)["model-default"].version_id == by_day(second)["model-default"].version_id
    assert rig.version_rows(first_ids) == before
    assert len(rig.rows("SELECT id FROM pricing_versions")) == 8
    assert current_versions(third) == {item.version_name for item in third.days}


def test_instance_found_by_build_parameters(rig: Rig) -> None:
    first, _, _ = rig.run()
    again, _, _ = rig.run()

    assert again.instance_version_id == first.instance_version_id
    assert len(rig.rows("SELECT id FROM instance_versions")) == 1

    rig.change(lambda document: document["instance"].update(radius_m=1500))
    wider, code, _ = rig.run()

    assert code == 0
    assert wider.instance_version_id != first.instance_version_id
    (radius,) = rig.rows(
        "SELECT radius_m FROM instance_versions WHERE id = :id", id=wider.instance_version_id
    )
    assert radius[0] == 1500
    assert all(a.inputs_hash != b.inputs_hash for a, b in zip(first.days, wider.days, strict=True))


def test_instance_lookup_all_set_parameters(rig: Rig) -> None:
    first, _, _ = rig.run()

    rig.change(lambda document: document["instance"].update(clustering_buffer_m=120))
    other, code, _ = rig.run()

    assert code == 0
    assert other.instance_version_id != first.instance_version_id
    (buffer,) = rig.rows(
        "SELECT clustering_buffer_m FROM instance_versions WHERE id = :id",
        id=other.instance_version_id,
    )
    assert buffer[0] == 120
    assert all(a.inputs_hash != b.inputs_hash for a, b in zip(first.days, other.days, strict=True))

    # A newer data set: `latest` resolves to it, and the same parameters on the older one are
    # never reused.
    rig.datasets.add(fake_city_dataset(NEWER, T0 + timedelta(days=5)))
    newer, code, _ = rig.run()

    assert code == 0
    assert newer.dataset_id == NEWER
    (instance,) = rig.rows(
        "SELECT i.dataset_id FROM instance_versions v JOIN city_instances i "
        "ON i.id = v.instance_id WHERE v.id = :id",
        id=newer.instance_version_id,
    )
    assert instance[0] == NEWER


def test_latest_dataset_resolved_once(rig: Rig) -> None:
    rig.datasets.add(fake_city_dataset(NEWER, T0 + timedelta(days=5)))
    added: list[str] = []

    def add_a_third_data_set() -> None:
        if not added:
            added.append("geneva-2026-12-15")
            rig.datasets.add(fake_city_dataset(added[0], T0 + timedelta(days=20)))

    rig.waiter.on_wait = add_a_third_data_set

    report, code, path = rig.run()

    assert code == 0
    assert added
    assert json.loads(path.read_text(encoding="utf-8"))["dataset_id"] == NEWER == report.dataset_id
    datasets = rig.rows(
        "SELECT DISTINCT i.dataset_id FROM pricing_versions p "
        "JOIN instance_versions v ON v.id = p.instance_version_id "
        "JOIN city_instances i ON i.id = v.instance_id"
    )
    assert datasets == [(NEWER,)]
