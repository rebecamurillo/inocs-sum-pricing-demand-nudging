import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from datetime import date, datetime, timedelta
from typing import Any

import pytest

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.step_executor import StepOutcome
from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.cancel_run import CancelRun
from pricing_demo.application.use_cases.collect_unreferenced import CollectUnreferenced
from pricing_demo.application.use_cases.process_next_run import HEARTBEAT_EVERY, ProcessNextRun
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.application.use_cases.recover_interrupted_runs import RecoverInterruptedRuns
from pricing_demo.application.use_cases.run_worker import RunWorker
from pricing_demo.application.use_cases.start_day_run import StartDayRun
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.city_instances import InstancePeriod
from pricing_demo.domain.day_runs import (
    DAY_SLOT_STEPS,
    RUN_CANCELLED,
    RUN_STOPPED_REASON,
    SlotCounts,
    plan_day_run,
    slot_counts,
    slot_groups,
    slot_state,
)
from pricing_demo.domain.pair_constants import PairConstant
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, Slot, new_draft_goals
from pricing_demo.domain.runs import Run, RunKind, RunState, RunStep, StepName, StepState
from pricing_demo.domain.system_status import ComponentStatus
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_preparation import hub_pairs
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.component_reports import InMemoryComponentReports
from pricing_demo.infrastructure.fakes.graph_fingerprints import FAKE_GRAPH_MANIFEST
from pricing_demo.infrastructure.fakes.pair_constants import InMemoryPairConstants
from pricing_demo.infrastructure.fakes.run_repository import InMemoryRunRepository
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.fakes.worker_registry import InMemoryWorkerRegistry
from tests.support.builds import SLUG, MemoryBuilds
from tests.support.reporting import REPORT_EVERY, quiet_fingerprint, quiet_report
from tests.support.runs import (
    T0,
    BlockingExecutor,
    FailingExecutor,
    GatedExecutor,
    RecordingExecutor,
    later,
    make_run,
    step,
)


class Rig:
    def __init__(
        self,
        runs: InMemoryRunRepository | None = None,
        collect: CollectUnreferenced | None = None,
        simulation_rule: Callable[[], Mapping[str, object]] | None = None,
        heartbeat_every: timedelta | None = None,
    ) -> None:
        self.runs = runs or InMemoryRunRepository()
        self.workers = InMemoryWorkerRegistry()
        self.clock = FixedClock(T0)
        self.waiter = FakeWaiter(self.clock)
        self.registry = StepRegistry()
        self.until = threading.Event()
        self.identity = WorkerIdentity("w-1", "host-a", 4242, T0)
        self.process = ProcessNextRun(
            self.runs, self.registry, self.workers, self.identity, self.clock, self.waiter
        )
        self.worker = RunWorker(
            self.identity,
            self.workers,
            RecoverInterruptedRuns(self.runs, self.clock),
            self.process,
            quiet_report(self.clock),
            REPORT_EVERY,
            self.clock,
            self.waiter,
            quiet_fingerprint(self.clock),
            collect=collect,
            simulation_rule=simulation_rule,
            heartbeat_every=heartbeat_every or HEARTBEAT_EVERY,
        )

    def stop_at(self, seconds: float) -> None:
        previous = self.waiter.on_wait

        def hook(now: datetime) -> None:
            if previous is not None:
                previous(now)
            if now >= later(seconds):
                self.until.set()

        self.waiter.on_wait = hook

    def stored(self, run_id: str = "r1") -> Run:
        run = self.runs.get(run_id)
        assert run is not None
        return run


@pytest.fixture
def rig() -> Rig:
    return Rig()


def test_starting_registers_the_worker_at_the_time_of_the_clock(rig: Rig) -> None:
    rig.worker.start()

    row = rig.workers.rows["w-1"]
    assert (row.host, row.pid, row.started_at, row.heartbeat_at) == ("host-a", 4242, T0, T0)


def test_an_idle_worker_polls_every_second_and_heartbeats_every_five(rig: Rig) -> None:
    rig.worker.start()
    rig.stop_at(11)

    rig.worker.run(rig.until)

    assert rig.waiter.calls == 11
    assert rig.clock.now() == later(11)
    row = rig.workers.rows["w-1"]
    assert (row.started_at, row.heartbeat_at) == (T0, later(10))


def test_the_worker_row_is_created_again_by_the_next_heartbeat(rig: Rig) -> None:
    rig.worker.start()
    rig.workers.delete("w-1")
    rig.stop_at(6)

    rig.worker.run(rig.until)

    assert rig.workers.rows["w-1"].heartbeat_at == later(5)


def test_an_idle_worker_given_a_one_second_heartbeat_beats_every_second() -> None:
    # The e2e stack's worker: a reset deletes its row, and every scenario waits for it.
    rig = Rig(heartbeat_every=timedelta(seconds=1))
    rig.worker.start()
    rig.workers.delete("w-1")
    seen: dict[float, datetime | None] = {}

    def hook(now: datetime) -> None:
        row = rig.workers.rows.get("w-1")
        seen[(now - T0).total_seconds()] = None if row is None else row.heartbeat_at

    rig.waiter.on_wait = hook
    rig.stop_at(3)

    rig.worker.run(rig.until)

    # The hook sees the row right after the clock moved, before the loop's pass of that second.
    assert seen == {1: None, 2: later(1), 3: later(2)}


def test_the_heartbeat_of_a_running_run_stays_every_five_seconds() -> None:
    rig = Rig(heartbeat_every=timedelta(seconds=1))
    gate = GatedExecutor()
    rig.registry.register(StepName.AREA, gate)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    seen: dict[float, datetime | None] = {}

    def hook(now: datetime) -> None:
        run = rig.runs.get("r1")
        assert run is not None
        seen[(now - T0).total_seconds()] = run.heartbeat_at
        if now >= later(7):
            gate.release.set()

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(9)

    rig.worker.run(rig.until)

    assert [seen[second] for second in (2, 5, 6, 7)] == [T0, T0, later(5), later(5)]


def test_a_worker_told_to_stop_before_it_starts_polling_claims_nothing(rig: Rig) -> None:
    rig.runs.add(make_run("r1"))
    rig.until.set()

    rig.worker.run(rig.until)

    assert rig.stored().state is RunState.QUEUED
    assert rig.waiter.calls == 0


def test_a_running_run_and_its_worker_heartbeat_every_five_seconds(rig: Rig) -> None:
    gate = GatedExecutor()
    rig.registry.register(StepName.AREA, gate)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    seen: dict[float, datetime | None] = {}

    def hook(now: datetime) -> None:
        run = rig.runs.get("r1")
        assert run is not None
        seen[(now - T0).total_seconds()] = run.heartbeat_at
        if now >= later(12):
            gate.release.set()

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(14)

    rig.worker.run(rig.until)

    # The hook sees the stored run right after the clock moved, before the tick of that
    # second: the heartbeat of second 5 is visible at second 6.
    assert seen[5] == T0
    assert seen[6] == later(5)
    assert seen[10] == later(5)
    assert seen[11] == later(10)
    assert rig.stored().state is RunState.SUCCEEDED
    assert rig.stored().heartbeat_at == later(10)
    assert rig.workers.rows["w-1"].heartbeat_at >= later(10)


def test_a_worker_told_to_stop_leaves_the_running_run_as_it_is(rig: Rig) -> None:
    blocking = BlockingExecutor()
    rig.registry.register(StepName.AREA, blocking)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    rig.worker.start()
    rig.stop_at(3)

    rig.worker.run(rig.until)

    assert blocking.stopped.is_set()
    run = rig.stored()
    assert run.state is RunState.RUNNING
    assert run.steps[0].state is StepState.RUNNING
    assert run.worker_id == "w-1"


def test_a_cancellation_stops_the_running_executor_within_one_check(rig: Rig) -> None:
    blocking = BlockingExecutor()
    rig.registry.register(StepName.AREA, blocking)
    rig.runs.add(
        make_run(
            "r1",
            steps=(
                step(1, StepName.AREA),
                step(2, StepName.HUBS),
            ),
        )
    )
    cancel = CancelRun(rig.runs, rig.clock)

    def hook(now: datetime) -> None:
        if now == later(3):
            cancel.execute("r1")

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(30)

    rig.worker.run(rig.until)

    run = rig.stored()
    assert blocking.stopped.is_set()
    assert run.state is RunState.CANCELLED
    assert run.cancel_requested_at == later(3)
    assert run.finished_at is not None
    assert run.finished_at - run.cancel_requested_at <= timedelta(seconds=2)
    assert [item.state for item in run.steps] == [StepState.CANCELLED, StepState.CANCELLED]


def test_a_cancellation_keeps_the_steps_that_are_done(rig: Rig) -> None:
    log: list[str] = []
    blocking = BlockingExecutor()
    rig.registry.register(StepName.AREA, RecordingExecutor(log))
    rig.registry.register(StepName.HUBS, blocking)
    rig.runs.add(
        make_run(
            "r1",
            steps=(
                step(1, StepName.AREA),
                step(2, StepName.HUBS),
                step(3, StepName.ROUTES),
            ),
        )
    )
    cancel = CancelRun(rig.runs, rig.clock)

    def hook(now: datetime) -> None:
        if blocking.started.is_set() and rig.stored().cancel_requested_at is None:
            cancel.execute("r1")

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(30)

    rig.worker.run(rig.until)

    run = rig.stored()
    assert [item.state for item in run.steps] == [
        StepState.DONE,
        StepState.CANCELLED,
        StepState.CANCELLED,
    ]
    assert run.state is RunState.CANCELLED


def test_a_cancellation_requested_before_a_step_starts_runs_no_further_step(rig: Rig) -> None:
    log: list[str] = []
    rig.registry.register(StepName.AREA, RecordingExecutor(log))
    rig.runs.add(make_run("r1", cancel_requested_at=T0))

    rig.process.execute()

    run = rig.stored()
    assert log == []
    assert run.state is RunState.CANCELLED
    assert all(item.state is StepState.CANCELLED for item in run.steps)


def test_a_database_error_does_not_end_the_worker() -> None:
    class FlakyRepository(InMemoryRunRepository):
        def __init__(self) -> None:
            super().__init__()
            self.failures_left = 1

        def claim_next(self, worker_id: str, at: datetime) -> Run | None:
            if self.failures_left:
                self.failures_left -= 1
                raise ConnectionError("the database is restarting")
            return super().claim_next(worker_id, at)

    rig = Rig(FlakyRepository())
    log: list[str] = []
    rig.registry.register(StepName.AREA, RecordingExecutor(log))
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    rig.worker.start()
    rig.stop_at(3)

    rig.worker.run(rig.until)

    assert log == ["r1:area"]
    assert rig.stored().state is RunState.SUCCEEDED


def stale_run(
    run_id: str, *, heartbeat_age: float, attempt: int = 1, kind: RunKind = RunKind.BUILD
) -> Run:
    return make_run(
        run_id,
        kind=kind,
        subject_id=f"{run_id}.v1",
        state=RunState.RUNNING,
        attempt=attempt,
        started_at=T0,
        worker_id="old-worker",
        heartbeat_at=later(1000 - heartbeat_age),
        steps=(
            step(1, StepName.AREA, StepState.DONE, started_at=T0, finished_at=later(5)),
            step(2, StepName.HUBS, StepState.RUNNING, started_at=later(5)),
            step(3, StepName.ROUTES),
        ),
    )


def test_recovery_queues_a_stale_run_again_and_leaves_a_fresh_one(rig: Rig) -> None:
    rig.clock.set(later(1000))
    rig.runs.add(stale_run("stale", heartbeat_age=61))
    rig.runs.add(stale_run("fresh", heartbeat_age=59))
    rig.runs.add(stale_run("edge", heartbeat_age=60))

    recovered = RecoverInterruptedRuns(rig.runs, rig.clock).execute()

    assert [run.id for run in recovered] == ["stale"]
    stale = rig.stored("stale")
    assert (stale.state, stale.attempt, stale.worker_id) == (RunState.QUEUED, 2, None)
    assert [item.state for item in stale.steps] == [
        StepState.DONE,
        StepState.PENDING,
        StepState.PENDING,
    ]
    assert rig.stored("fresh").state is RunState.RUNNING
    assert rig.stored("edge").state is RunState.RUNNING


def test_recovery_fails_a_run_found_stale_on_its_second_attempt(rig: Rig) -> None:
    rig.clock.set(later(1000))
    rig.runs.add(stale_run("r1", heartbeat_age=61, attempt=2))

    RecoverInterruptedRuns(rig.runs, rig.clock).execute()

    run = rig.stored("r1")
    assert run.state is RunState.FAILED
    assert run.failure is not None
    assert (run.failure.code, run.failure.step) == ("interrupted", "hubs")


def test_a_heartbeat_that_arrives_during_recovery_wins() -> None:
    class StaleSnapshot(InMemoryRunRepository):
        """Lists the run as it was before its worker's last heartbeat landed."""

        def __init__(self, snapshot: Run) -> None:
            super().__init__()
            self._snapshot = snapshot

        def running_runs(self) -> list[Run]:
            return [self._snapshot]

    snapshot = stale_run("r1", heartbeat_age=61)
    repository = StaleSnapshot(snapshot)
    repository.add(stale_run("r1", heartbeat_age=1))

    recovered = RecoverInterruptedRuns(repository, FixedClock(later(1000))).execute()

    assert recovered == []
    stored = repository.get("r1")
    assert stored is not None
    assert stored.state is RunState.RUNNING


def test_the_worker_recovers_interrupted_runs_when_it_starts(rig: Rig) -> None:
    rig.clock.set(later(1000))
    rig.runs.add(stale_run("r1", heartbeat_age=120))

    rig.worker.start()

    assert rig.stored("r1").state is RunState.QUEUED


def test_after_a_reset_deleted_the_worker_row_the_worker_writes_it_before_claiming() -> None:
    workers = InMemoryWorkerRegistry()

    class ForeignKeyRepository(InMemoryRunRepository):
        """A claim names the worker: like PostgreSQL, refuse it when the row is missing."""

        def claim_next(self, worker_id: str, at: datetime) -> Run | None:
            if worker_id not in workers.rows:
                raise LookupError("runs.worker_id references a missing workers row")
            return super().claim_next(worker_id, at)

    rig = Rig(ForeignKeyRepository())
    rig.workers = workers
    rig.process = ProcessNextRun(
        rig.runs, rig.registry, workers, rig.identity, rig.clock, rig.waiter
    )
    rig.worker = RunWorker(
        rig.identity,
        workers,
        RecoverInterruptedRuns(rig.runs, rig.clock),
        rig.process,
        quiet_report(rig.clock),
        REPORT_EVERY,
        rig.clock,
        rig.waiter,
        quiet_fingerprint(rig.clock),
    )
    log: list[str] = []
    rig.registry.register(StepName.AREA, RecordingExecutor(log))
    rig.worker.start()
    workers.delete("w-1")
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    rig.stop_at(3)

    rig.worker.run(rig.until)

    assert log == ["r1:area"]
    assert rig.stored().state is RunState.SUCCEEDED
    assert "w-1" in workers.rows


def test_a_failed_heartbeat_does_not_abandon_the_running_step() -> None:
    class FlakyHeartbeatRepository(InMemoryRunRepository):
        def __init__(self) -> None:
            super().__init__()
            self.failures_left = 1

        def heartbeat_run(self, run_id: str, at: datetime) -> None:
            if self.failures_left:
                self.failures_left -= 1
                raise ConnectionError("the database is restarting")
            super().heartbeat_run(run_id, at)

    rig = Rig(FlakyHeartbeatRepository())
    gate = GatedExecutor()
    rig.registry.register(StepName.AREA, gate)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))

    def hook(now: datetime) -> None:
        if now >= later(8):
            gate.release.set()

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(14)

    rig.worker.run(rig.until)

    run = rig.stored()
    assert run.state is RunState.SUCCEEDED
    assert run.steps[0].state is StepState.DONE
    # The heartbeat that failed at second 5 is tried again at the next tick.
    assert run.heartbeat_at == later(6)


def test_a_step_that_ends_as_the_worker_is_told_to_stop_keeps_its_outcome(rig: Rig) -> None:
    gate = GatedExecutor()
    rig.registry.register(StepName.AREA, gate)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))

    def hook(now: datetime) -> None:
        if now >= later(3):
            gate.release.set()
            rig.until.set()

    rig.waiter.on_wait = hook
    rig.worker.start()

    rig.worker.run(rig.until)

    run = rig.stored()
    assert run.steps[0].state is StepState.DONE
    assert run.state is RunState.SUCCEEDED


# -- the report of the components ----------------------------------------------------------


class ReportRig(Rig):
    """The same worker with a report whose writes are visible."""

    def __init__(self) -> None:
        super().__init__()
        self.reports = InMemoryComponentReports()
        self.worker = RunWorker(
            self.identity,
            self.workers,
            RecoverInterruptedRuns(self.runs, self.clock),
            self.process,
            quiet_report(self.clock, "w-1", self.reports),
            REPORT_EVERY,
            self.clock,
            self.waiter,
            quiet_fingerprint(self.clock),
        )

    def reported_at(self) -> set[datetime]:
        return {item.reported_at for item in self.reports.read().reports}


def test_starting_reports_the_three_probed_components_at_the_time_of_the_clock() -> None:
    rig = ReportRig()

    rig.worker.start()

    reports = rig.reports.read().reports
    assert sorted(item.status.name.value for item in reports) == [
        "package",
        "solver",
        "trip_planner",
    ]
    assert rig.reported_at() == {T0}


def test_the_components_are_reported_again_only_after_the_interval() -> None:
    rig = ReportRig()
    rig.worker.start()
    rig.stop_at(65)

    seen: list[set[datetime]] = []
    previous = rig.waiter.on_wait

    def hook(now: datetime) -> None:
        if previous is not None:
            previous(now)
        seen.append(rig.reported_at())

    rig.waiter.on_wait = hook

    rig.worker.run(rig.until)

    assert seen[28] == {T0}  # second 29: not yet due
    assert seen[30] == {later(30)}
    assert seen[-1] == {later(60)}


def test_the_components_are_reported_while_a_run_executes() -> None:
    rig = ReportRig()
    gate = GatedExecutor()
    rig.registry.register(StepName.AREA, gate)
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))

    def hook(now: datetime) -> None:
        if now >= later(40):
            gate.release.set()

    rig.waiter.on_wait = hook
    rig.worker.start()
    rig.stop_at(45)

    rig.worker.run(rig.until)

    assert rig.reported_at() == {later(30)}
    assert rig.stored().state is RunState.SUCCEEDED


def test_a_failing_report_does_not_end_the_loop_and_is_tried_at_the_next_tick() -> None:
    class FlakyReports(InMemoryComponentReports):
        def __init__(self) -> None:
            super().__init__()
            self.failures_left = 3

        def write(
            self,
            status: ComponentStatus,
            worker_id: str,
            at: datetime,
            details: Mapping[str, object] | None = None,
        ) -> None:
            if self.failures_left:
                self.failures_left -= 1
                raise ConnectionError("the database is restarting")
            super().write(status, worker_id, at, details)

    rig = Rig()
    reports = FlakyReports()
    rig.worker = RunWorker(
        rig.identity,
        rig.workers,
        RecoverInterruptedRuns(rig.runs, rig.clock),
        rig.process,
        quiet_report(rig.clock, "w-1", reports),
        REPORT_EVERY,
        rig.clock,
        rig.waiter,
        quiet_fingerprint(rig.clock),
    )
    rig.runs.add(make_run("r1", steps=(step(1, StepName.AREA),)))
    log: list[str] = []
    rig.registry.register(StepName.AREA, RecordingExecutor(log))

    rig.worker.start()
    rig.stop_at(3)
    rig.worker.run(rig.until)

    assert log == ["r1:area"]
    assert {item.reported_at for item in reports.read().reports} == {later(1)}


class CountingCollect:
    def __init__(self, failures: int = 0) -> None:
        self.calls: list[datetime] = []
        self.failures = failures
        self.clock: FixedClock | None = None

    def execute(self) -> None:
        assert self.clock is not None
        self.calls.append(self.clock.now())
        if len(self.calls) <= self.failures:
            raise OSError("disk")


def collecting_rig(collect: CountingCollect) -> Rig:
    rig = Rig(collect=collect)  # type: ignore[arg-type]
    collect.clock = rig.clock
    return rig


def test_the_collection_runs_at_the_start_and_every_ten_minutes() -> None:
    collect = CountingCollect()
    rig = collecting_rig(collect)
    rig.worker.start()
    rig.stop_at(1300)

    rig.worker.run(rig.until)

    assert collect.calls == [T0, later(600), later(1200)]


def test_a_failed_collection_is_logged_and_tried_at_the_next_tick(
    caplog: pytest.LogCaptureFixture,
) -> None:
    collect = CountingCollect(failures=1)
    rig = collecting_rig(collect)
    rig.worker.start()
    rig.stop_at(3)

    rig.worker.run(rig.until)

    assert collect.calls == [T0, T0]
    assert "collection of unreferenced artefacts failed" in caplog.text


def test_a_worker_without_a_collection_runs_as_before(rig: Rig) -> None:
    rig.worker.start()
    rig.stop_at(2)

    rig.worker.run(rig.until)

    assert rig.waiter.calls == 2


RULE = {"id": "balanced-score", "version": 1, "parameters": {"price_weight": 0.5}}


def test_the_worker_registers_its_simulation_rule_and_every_heartbeat_repeats_it() -> None:
    rig = Rig(simulation_rule=lambda: RULE)

    rig.worker.start()

    assert rig.workers.rows["w-1"].simulation_rule == RULE
    rig.workers.rows["w-1"] = replace(rig.workers.rows["w-1"], simulation_rule=None)
    rig.stop_at(6)
    rig.worker.run(rig.until)
    assert rig.workers.rows["w-1"].simulation_rule == RULE


def test_a_worker_without_a_rule_registers_none(rig: Rig) -> None:
    rig.worker.start()

    assert rig.workers.rows["w-1"].simulation_rule is None


def test_a_heartbeat_after_the_rule_changed_records_the_new_rule() -> None:
    current = [RULE]
    rig = Rig(simulation_rule=lambda: current[0])
    rig.worker.start()
    assert rig.workers.rows["w-1"].simulation_rule == RULE

    staged = {"id": "balanced-score", "version": 2, "parameters": {"price_weight": 0.6}}
    current[0] = staged
    rig.stop_at(6)
    rig.worker.run(rig.until)

    assert rig.workers.rows["w-1"].simulation_rule == staged


# -- the per-pair constants: recorded after a build, backfilled at the start ---------------


class ObservedConstants(InMemoryPairConstants):
    """Records, at each write, the state of the run `stale` and the collections made so far."""

    def __init__(self, rig: "ConstantsRig", fail_for: tuple[str, ...]) -> None:
        super().__init__(fail_for)
        self.rig = rig
        self.seen: list[tuple[str, RunState | None, int]] = []

    def add(self, version_id: str, constants: Sequence[PairConstant], rule_id: str) -> None:
        stale = self.rig.runs.get("stale")
        self.seen.append(
            (version_id, None if stale is None else stale.state, len(self.rig.collect.calls))
        )
        super().add(version_id, constants, rule_id)


class ConstantsRig(Rig):
    """The same worker given `record_pair_constants` and `pair_constants`, on two saved versions
    whose hubs are linked and which have no constants yet."""

    def __init__(self, fail_for: tuple[str, ...] = ()) -> None:
        super().__init__()
        self.builds = MemoryBuilds(now=T0)
        self.builds.add_draft()
        self.instances = self.builds.instances
        self.artifacts = self.builds.artifacts
        self.artifacts.add(
            Artifact("hubs-1", StepName.HUBS, {}, (), "artifacts/hubs/hubs-1", "f" * 64, T0)
        )
        first = self.instances.get_version(V1)
        assert first is not None
        self.instances.seal(V1, T0)
        self.instances.create_draft(SLUG, V1, first.parameters, T0, no_period)
        self.instances.seal(V2, T0)
        for version_id in (V1, V2):
            self.artifacts.link(version_id, StepName.HUBS, "hubs-1")
        self.constants = ObservedConstants(self, fail_for)
        self.collect = CountingCollect()
        self.collect.clock = self.clock
        self.recorder = RecordPairConstants(
            self.instances, self.artifacts, FakeCandidatePairs(), self.constants
        )
        self.process = ProcessNextRun(
            self.runs,
            self.registry,
            self.workers,
            self.identity,
            self.clock,
            self.waiter,
            record_pair_constants=self.recorder,
        )
        self.worker = RunWorker(
            self.identity,
            self.workers,
            RecoverInterruptedRuns(self.runs, self.clock),
            self.process,
            quiet_report(self.clock),
            REPORT_EVERY,
            self.clock,
            self.waiter,
            quiet_fingerprint(self.clock),
            collect=self.collect,  # type: ignore[arg-type]
            pair_constants=self.recorder,
        )

    def build_steps(self, executor: object) -> None:
        for name in BUILD_STEP_NAMES:
            self.registry.register(name, executor)  # type: ignore[arg-type]


def no_period(version_id: str) -> InstancePeriod:
    raise AssertionError("the period is no longer stored")


V1, V2 = f"{SLUG}.v1", f"{SLUG}.v2"
BUILD_STEP_NAMES = (StepName.AREA, StepName.HUBS, StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES)


def test_a_build_run_that_succeeds_records_its_versions_pair_constants() -> None:
    rig = ConstantsRig()
    rig.build_steps(RecordingExecutor([]))
    rig.runs.add(make_run("r1", subject_id=V1))

    assert rig.process.execute() is True

    assert rig.stored().state is RunState.SUCCEEDED
    assert len(rig.constants.of_version(V1)) == len(hub_pairs())
    assert not rig.constants.has(V2)


def test_a_build_run_that_fails_records_nothing() -> None:
    rig = ConstantsRig()
    rig.build_steps(RecordingExecutor([]))
    rig.registry.register(StepName.ROUTES, FailingExecutor())
    rig.runs.add(make_run("r1", subject_id=V1))

    rig.process.execute()

    assert rig.stored().state is RunState.FAILED
    assert rig.constants.seen == []


def test_a_pricing_or_simulation_run_records_nothing() -> None:
    rig = ConstantsRig()
    rig.registry.register(StepName.PRICING_MODEL, RecordingExecutor([]))
    rig.registry.register(StepName.TRAVELLER_SIMULATION, RecordingExecutor([]))
    rig.runs.add(make_run("r1", kind=RunKind.PRICING, subject_id=f"{V1}.A"))
    rig.runs.add(make_run("r2", kind=RunKind.SIMULATION, subject_id=f"{V1}.A", queued_at=later(1)))

    rig.process.execute()
    rig.process.execute()

    assert rig.stored("r1").state is RunState.SUCCEEDED
    assert rig.stored("r2").state is RunState.SUCCEEDED
    assert rig.constants.seen == []


def test_a_recording_that_raises_is_logged_and_the_run_stays_succeeded(
    caplog: pytest.LogCaptureFixture,
) -> None:
    rig = ConstantsRig(fail_for=(V1,))
    rig.build_steps(RecordingExecutor([]))
    rig.runs.add(make_run("r1", subject_id=V1))

    rig.process.execute()

    assert rig.stored().state is RunState.SUCCEEDED
    assert not rig.constants.has(V1)
    assert "r1" in caplog.text
    assert V1 in caplog.text


def test_the_worker_backfills_once_at_its_start_after_the_recovery_and_before_the_collection() -> (
    None
):
    rig = ConstantsRig()
    rig.clock.set(later(1000))
    rig.runs.add(stale_run("stale", heartbeat_age=120))

    rig.worker.start()
    rig.stop_at(1003)
    rig.worker.run(rig.until)

    assert rig.constants.seen == [(V1, RunState.QUEUED, 0), (V2, RunState.QUEUED, 0)]
    assert rig.collect.calls == [later(1000)]
    assert rig.constants.has(V1)
    assert rig.constants.has(V2)


def test_a_version_whose_backfill_raises_is_logged_and_the_worker_goes_on(
    caplog: pytest.LogCaptureFixture,
) -> None:
    rig = ConstantsRig(fail_for=(V1,))
    log: list[str] = []
    rig.registry.register(StepName.AREA, RecordingExecutor(log))
    rig.runs.add(make_run("r1", subject_id="other.v1", steps=(step(1, StepName.AREA),)))

    rig.worker.start()
    rig.stop_at(3)
    rig.worker.run(rig.until)

    assert not rig.constants.has(V1)
    assert rig.constants.has(V2)
    assert V1 in caplog.text
    assert log == ["r1:area"]
    assert rig.stored().state is RunState.SUCCEEDED


def test_an_enumeration_that_fails_at_the_start_does_not_stop_the_worker(
    caplog: pytest.LogCaptureFixture,
) -> None:
    rig = ConstantsRig()

    def broken_menu() -> list[object]:
        raise ConnectionError("the database is restarting")

    rig.instances.menu = broken_menu  # type: ignore[method-assign, assignment]
    rig.worker.start()
    rig.stop_at(2)
    rig.worker.run(rig.until)

    assert "pair constants" in caplog.text
    assert rig.collect.calls == [T0]
    assert rig.waiter.calls == 2


# A failed slot does not fail the day (story h2-3).

DAY_VERSION = f"{V1}.A"
DAY_TIMES = ("0800", "0900", "1000")


def day_steps(times: tuple[str, ...] = DAY_TIMES) -> tuple[RunStep, ...]:
    return plan_day_run(
        [
            Slot(id=f"{DAY_VERSION}.{time}", time=time, level=100, is_last=time == times[-1])
            for time in times
        ]
    )


class SlotScript:
    """An executor and keeper for the four steps of a slot: it records `HHMM:step`, fails the
    steps `fail` names with `code`, blocks the step `block` names until the worker's stop and
    keeps the steps `keep` names."""

    def __init__(
        self,
        fail: frozenset[tuple[str, StepName]] = frozenset(),
        code: str = "solver_no_solution",
        block: tuple[str, StepName] | None = None,
        keep: frozenset[tuple[str, StepName]] = frozenset(),
    ) -> None:
        self.log: list[str] = []
        self.fail = fail
        self.code = code
        self.block = block
        self.blocking = BlockingExecutor()
        self.keep_these = keep

    def _key(self, item: RunStep) -> tuple[str, StepName]:
        assert item.slot is not None
        return item.slot.rsplit(".", 1)[-1], item.step

    def keep(self, run: Run, item: RunStep) -> bool:
        return self._key(item) in self.keep_these

    def execute(self, run: Run, item: RunStep, stop: threading.Event) -> StepOutcome:
        time, name = self._key(item)
        self.log.append(f"{time}:{name.value}")
        if self._key(item) == self.block:
            return self.blocking.execute(run, item, stop)
        if self._key(item) in self.fail:
            return StepOutcome.failed(self.code, f"{name.value} failed")
        return StepOutcome.done({"rows": 1})

    def register(self, registry: StepRegistry) -> None:
        for name in DAY_SLOT_STEPS:
            registry.register(name, self, self)  # type: ignore[arg-type]


def day_run_rig(script: SlotScript) -> Rig:
    rig = Rig()
    script.register(rig.registry)
    rig.runs.add(make_run("r1", kind=RunKind.PRICING, subject_id=DAY_VERSION, steps=day_steps()))
    return rig


def states_by_slot(run: Run) -> list[list[StepState]]:
    return [[item.state for item in group] for group in slot_groups(run.steps)]


def test_a_failed_slot_does_not_stop_the_others_and_the_day_succeeds() -> None:
    script = SlotScript(fail=frozenset({("0900", StepName.PRICING_MODEL)}))
    rig = day_run_rig(script)

    assert rig.process.execute() is True

    run = rig.stored()
    assert run.state is RunState.SUCCEEDED
    assert run.failure is None
    D, F, C = StepState.DONE, StepState.FAILED, StepState.CANCELLED
    assert states_by_slot(run) == [[D, D, D, D], [D, D, F, C], [D, D, D, D]]
    failed = run.steps[6]
    assert (failed.failure_code, failed.reason) == ("solver_no_solution", "pricing_model failed")
    assert "1000:routes" in script.log
    assert "0900:traveller_simulation" not in script.log
    assert slot_counts(run) == SlotCounts(done=2, failed=1, total=3)


def test_a_day_with_no_slot_done_fails_with_its_first_failed_slot() -> None:
    script = SlotScript(
        fail=frozenset((time, StepName.ROUTES) for time in DAY_TIMES),
        code="trip_planner_unreachable",
    )
    rig = day_run_rig(script)

    rig.process.execute()

    run = rig.stored()
    assert run.state is RunState.FAILED
    assert run.failure is not None
    assert (run.failure.step, run.failure.code, run.failure.reason) == (
        "routes",
        "trip_planner_failures",
        "routes failed",
    )
    assert script.log == ["0800:routes", "0900:routes", "1000:routes"]


def test_the_cancelled_steps_of_a_failed_slot_are_skipped_without_raising() -> None:
    # 08:00's routes fails: its three other steps become cancelled after the claim, and the
    # worker reads each next step from the run as stored, never from the claimed copy.
    script = SlotScript(fail=frozenset({("0800", StepName.ROUTES)}))
    rig = day_run_rig(script)

    rig.process.execute()

    run = rig.stored()
    assert run.state is RunState.SUCCEEDED
    assert script.log[0] == "0800:routes"
    assert [entry for entry in script.log if entry.startswith("0800")] == ["0800:routes"]
    assert states_by_slot(run)[0] == [StepState.FAILED] + [StepState.CANCELLED] * 3


def test_a_cancel_during_the_second_slot_stops_its_running_step() -> None:
    script = SlotScript(block=("0900", StepName.TRAVELLERS_AND_BIKES))
    rig = day_run_rig(script)
    cancel = CancelRun(rig.runs, rig.clock)

    def hook(now: datetime) -> None:
        if script.blocking.started.is_set() and rig.stored().cancel_requested_at is None:
            cancel.execute("r1")

    rig.waiter.on_wait = hook

    rig.process.execute()

    run = rig.stored()
    assert run.state is RunState.CANCELLED
    D, F, C = StepState.DONE, StepState.FAILED, StepState.CANCELLED
    assert states_by_slot(run) == [[D, D, D, D], [D, F, C, C], [C, C, C, C]]
    stopped = run.steps[5]
    assert (stopped.failure_code, stopped.reason) == (RUN_CANCELLED, RUN_STOPPED_REASON)
    assert stopped.started_at is not None


def test_a_cancel_honoured_at_a_keep_stops_the_step_being_kept() -> None:
    script = SlotScript(keep=frozenset({("0800", StepName.ROUTES)}))
    rig = day_run_rig(script)
    rig.runs.update("r1", lambda run: replace(run, cancel_requested_at=T0))

    rig.process.execute()

    run = rig.stored()
    assert run.state is RunState.CANCELLED
    assert script.log == []
    # Honoured at the keep of 08:00's routes: that step is the one stopped.
    stopped = [item for item in run.steps if item.failure_code == RUN_CANCELLED]
    assert [(item.slot, item.step) for item in stopped] == [
        (f"{DAY_VERSION}.0800", StepName.ROUTES)
    ]
    assert (stopped[0].started_at, stopped[0].finished_at) == (None, T0)


def test_a_cancel_after_a_kept_step_stops_the_step_that_begins() -> None:
    # 08:00's routes comes back kept; the cancel lands before travellers and bikes begins.
    script = SlotScript(keep=frozenset({("0800", StepName.ROUTES)}))
    rig = day_run_rig(script)

    original_update = rig.runs.update

    def update(run_id: str, change: Callable[[Run], Run]) -> Run:
        result = original_update(run_id, change)
        if getattr(getattr(change, "func", None), "__name__", "") == "_keep":
            return original_update(run_id, lambda run: replace(run, cancel_requested_at=T0))
        return result

    rig.runs.update = update  # type: ignore[method-assign]

    rig.process.execute()

    run = rig.stored()
    assert run.state is RunState.CANCELLED
    assert run.steps[0].state is StepState.KEPT
    assert (run.steps[1].step, run.steps[1].state, run.steps[1].failure_code) == (
        StepName.TRAVELLERS_AND_BIKES,
        StepState.FAILED,
        RUN_CANCELLED,
    )
    assert slot_state(list(run.steps[:4]), run.state).state == "failed"
    assert script.log == []


def test_a_simulation_run_fails_slot_by_slot_and_a_cancel_stops_one_step() -> None:
    # Story h2-5 extends story h2-3's rules to simulation runs: every failed slot is recorded
    # and the next goes on; a run with no slot done fails with its first failed slot; a cancel
    # stops one step `run_cancelled`.
    rig = Rig()
    rig.registry.register(StepName.TRAVELLER_SIMULATION, FailingExecutor("stage_error", "boom"))
    rig.runs.add(
        make_run(
            "r1",
            kind=RunKind.SIMULATION,
            subject_id=DAY_VERSION,
            steps=(
                step(1, StepName.TRAVELLER_SIMULATION, slot=f"{DAY_VERSION}.0800"),
                step(2, StepName.TRAVELLER_SIMULATION, slot=f"{DAY_VERSION}.0900"),
            ),
        )
    )
    rig.runs.add(
        make_run(
            "r2",
            kind=RunKind.SIMULATION,
            subject_id=DAY_VERSION,
            queued_at=later(1),
            cancel_requested_at=T0,
            steps=(
                step(1, StepName.TRAVELLER_SIMULATION, slot=f"{DAY_VERSION}.0800"),
                step(2, StepName.TRAVELLER_SIMULATION, slot=f"{DAY_VERSION}.0900"),
            ),
        )
    )

    rig.process.execute()
    rig.process.execute()

    failed = rig.stored("r1")
    assert failed.state is RunState.FAILED
    assert failed.failure is not None
    assert (failed.failure.step, failed.failure.code, failed.failure.reason) == (
        "traveller_simulation",
        "stopped",
        "boom",
    )
    assert [item.state for item in failed.steps] == [StepState.FAILED, StepState.FAILED]
    assert [item.failure_code for item in failed.steps] == ["stage_error", "stage_error"]
    assert slot_counts(failed) == SlotCounts(done=0, failed=2, total=2)
    cancelled = rig.stored("r2")
    assert cancelled.state is RunState.CANCELLED
    assert [item.state for item in cancelled.steps] == [StepState.FAILED, StepState.CANCELLED]
    assert (cancelled.steps[0].failure_code, cancelled.steps[0].reason) == (
        RUN_CANCELLED,
        RUN_STOPPED_REASON,
    )
    assert cancelled.steps[1].failure_code is None


def simulation_steps(times: tuple[str, ...] = DAY_TIMES) -> tuple[RunStep, ...]:
    return tuple(
        step(position, StepName.TRAVELLER_SIMULATION, slot=f"{DAY_VERSION}.{time}")
        for position, time in enumerate(times, start=1)
    )


def test_a_simulation_run_with_one_failed_slot_runs_the_next_and_succeeds() -> None:
    script = SlotScript(
        fail=frozenset({("0900", StepName.TRAVELLER_SIMULATION)}), code="simulation_check_failed"
    )
    rig = Rig()
    script.register(rig.registry)
    rig.runs.add(
        make_run("r1", kind=RunKind.SIMULATION, subject_id=DAY_VERSION, steps=simulation_steps())
    )

    assert rig.process.execute() is True

    run = rig.stored()
    assert script.log == [
        "0800:traveller_simulation",
        "0900:traveller_simulation",
        "1000:traveller_simulation",
    ]
    assert run.state is RunState.SUCCEEDED
    assert run.failure is None
    assert [item.state for item in run.steps] == [
        StepState.DONE,
        StepState.FAILED,
        StepState.DONE,
    ]
    assert (run.steps[1].failure_code, run.steps[1].reason) == (
        "simulation_check_failed",
        "traveller_simulation failed",
    )
    assert slot_counts(run) == SlotCounts(done=2, failed=1, total=3)


class DayStartRig(Rig):
    """The worker given `start_day_run`, on a pricing version of the rig's built instance."""

    def __init__(self, day: date) -> None:
        super().__init__()
        self.builds = MemoryBuilds(now=T0)
        self.builds.add_draft()
        self.builds.sources.manifest = dict(FAKE_GRAPH_MANIFEST)
        slots = tuple(DraftSlot(time, 100, time == DAY_TIMES[-1]) for time in DAY_TIMES)
        self.version_id = self.builds.pricing.create_draft(
            V1, None, new_draft_goals(None), DraftDay(day, "0800", "1000", 60, slots), None, T0
        ).id
        self.script = SlotScript()
        self.script.register(self.registry)
        self.process = ProcessNextRun(
            self.runs,
            self.registry,
            self.workers,
            self.identity,
            self.clock,
            self.waiter,
            start_day_run=StartDayRun(
                self.runs,
                self.builds.sources,
                self.builds.pricing,
                self.builds.instances,
                self.builds.datasets,
                self.clock,
            ),
        )

    def queue(self, **fields: Any) -> None:
        self.runs.add(
            make_run(
                "r1",
                kind=RunKind.PRICING,
                subject_id=self.version_id,
                steps=plan_day_run(self.builds.pricing.slots_of(self.version_id)),
                **fields,
            )
        )


def test_a_day_run_whose_date_is_not_served_runs_no_step() -> None:
    rig = DayStartRig(date(2026, 3, 10))
    rig.queue()

    assert rig.process.execute() is True

    run = rig.stored()
    assert rig.script.log == []
    assert run.state is RunState.FAILED
    assert run.failure is not None
    assert (run.failure.step, run.failure.code) == ("routes", "date_not_served")
    assert all(item.state is StepState.CANCELLED for item in run.steps)


def test_a_day_run_records_the_graph_hash_at_its_claim_and_keeps_it_on_a_second() -> None:
    rig = DayStartRig(date(2025, 3, 10))
    rig.queue()

    rig.process.execute()

    first = rig.stored()
    assert first.state is RunState.SUCCEEDED
    assert first.graph_manifest_sha256 == graph_manifest_sha256(FAKE_GRAPH_MANIFEST)
    assert len(rig.script.log) == 12

    # Claimed again after a restart, the manifest changed since: the hash of the first claim.
    rig.runs.remove("r1")
    rig.queue(attempt=2, graph_manifest_sha256="a" * 64)
    rig.builds.sources.manifest = None

    rig.process.execute()

    assert rig.stored().graph_manifest_sha256 == "a" * 64


def test_a_simulation_run_makes_no_date_check_at_its_claim() -> None:
    # A date the trip planner does not serve: a day run would fail before any slot.
    rig = DayStartRig(date(2026, 3, 10))
    rig.runs.add(
        make_run(
            "r1",
            kind=RunKind.SIMULATION,
            subject_id=rig.version_id,
            steps=tuple(
                step(position, StepName.TRAVELLER_SIMULATION, slot=item.id)
                for position, item in enumerate(rig.builds.pricing.slots_of(rig.version_id), 1)
            ),
        )
    )

    assert rig.process.execute() is True

    run = rig.stored()
    assert run.state is RunState.SUCCEEDED
    assert len(rig.script.log) == 3
    assert all(entry.endswith(":traveller_simulation") for entry in rig.script.log)
