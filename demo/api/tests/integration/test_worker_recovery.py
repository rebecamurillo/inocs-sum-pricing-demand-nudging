"""The periodic recovery through PostgreSQL: the listing of running runs and the locked update."""

import threading
from datetime import datetime

import pytest
from sqlalchemy import Engine, insert

from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.recover_interrupted_runs import RecoverInterruptedRuns
from pricing_demo.application.use_cases.run_worker import RunWorker
from pricing_demo.application.use_cases.start_day_run import StartDayRun
from pricing_demo.domain.day_runs import RUN_CANCELLED
from pricing_demo.domain.pricing_versions import DraftSlot
from pricing_demo.domain.runs import Run, RunKind, RunState, StepName, StepState
from pricing_demo.infrastructure.fakes.build_sources import InMemoryBuildSources
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.city_instances import PostgresCityInstances
from pricing_demo.infrastructure.persistence.pricing_versions import (
    PostgresPricingVersions,
    slot_values,
)
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.tables import pricing_version_slots
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from tests.support.instances import SeedingRunRepository
from tests.support.pricing_versions import insert_pricing_version
from tests.support.reporting import REPORT_EVERY, quiet_fingerprint, quiet_report
from tests.support.runs import T0, RecordingExecutor, later, make_run, step

pytestmark = pytest.mark.integration


def left_running(
    run_id: str, heartbeat_at: datetime, cancel_requested_at: datetime | None = None
) -> Run:
    return make_run(
        run_id,
        subject_id=f"{run_id}.v1",
        state=RunState.RUNNING,
        started_at=heartbeat_at,
        worker_id="old-worker",
        heartbeat_at=heartbeat_at,
        steps=(
            step(1, StepName.AREA, StepState.DONE, started_at=T0, finished_at=T0),
            step(2, StepName.HUBS, StepState.RUNNING, started_at=T0),
            step(3, StepName.ROUTES),
        ),
        cancel_requested_at=cancel_requested_at,
    )


@pytest.fixture
def repository(migrated_database: Engine) -> PostgresRunRepository:
    PostgresWorkerRegistry(migrated_database).register("old-worker", "h", 1, T0)
    return SeedingRunRepository(migrated_database)


def stored(repository: PostgresRunRepository, run_id: str) -> Run:
    run = repository.get(run_id)
    assert run is not None
    return run


def test_recovery_skips_the_run_in_hand_and_cancels_a_stale_cancelled_run(
    repository: PostgresRunRepository,
) -> None:
    repository.add(left_running("in-hand", T0))
    repository.add(left_running("stale", T0))
    repository.add(left_running("asked", T0, cancel_requested_at=later(10)))
    repository.add(left_running("fresh", later(100)))

    recovered = RecoverInterruptedRuns(repository, FixedClock(later(120))).execute(
        in_hand="in-hand"
    )

    assert sorted(run.id for run in recovered) == ["asked", "stale"]
    assert stored(repository, "in-hand").state is RunState.RUNNING
    assert stored(repository, "fresh").state is RunState.RUNNING
    stale = stored(repository, "stale")
    assert (stale.state, stale.attempt) == (RunState.QUEUED, 2)
    asked = stored(repository, "asked")
    assert asked.state is RunState.CANCELLED
    assert asked.finished_at == later(120)
    assert [item.state for item in asked.steps] == [
        StepState.DONE,
        StepState.CANCELLED,
        StepState.CANCELLED,
    ]


def test_a_worker_restarted_within_sixty_seconds_recovers_the_old_run_on_a_later_pass(
    migrated_database: Engine, repository: PostgresRunRepository
) -> None:
    workers = PostgresWorkerRegistry(migrated_database)
    clock = FixedClock(T0)
    waiter = FakeWaiter(clock)
    identity = WorkerIdentity("w-2", "h", 2, T0)
    log: list[str] = []
    steps = StepRegistry()
    for name in (StepName.HUBS, StepName.ROUTES):
        steps.register(name, RecordingExecutor(log))
    worker = RunWorker(
        identity,
        workers,
        RecoverInterruptedRuns(repository, clock),
        ProcessNextRun(repository, steps, workers, identity, clock, waiter),
        quiet_report(clock),
        REPORT_EVERY,
        clock,
        waiter,
        quiet_fingerprint(clock),
    )
    repository.add(left_running("r1", later(-3)))
    until = threading.Event()
    seen: dict[int, RunState] = {}

    def hook(now: datetime) -> None:
        seen.setdefault(int((now - T0).total_seconds()), stored(repository, "r1").state)
        if now >= later(80):
            until.set()

    waiter.on_wait = hook

    worker.start()
    assert stored(repository, "r1").state is RunState.RUNNING
    worker.run(until)

    assert seen[57] is RunState.RUNNING
    run = stored(repository, "r1")
    assert run.state is RunState.SUCCEEDED
    assert (run.attempt, run.worker_id) == (2, "w-2")
    assert log == ["r1:hubs", "r1:routes"]


# A day run of two slots (story h2-3).

DAY_NAMES = (
    StepName.ROUTES,
    StepName.TRAVELLERS_AND_BIKES,
    StepName.PRICING_MODEL,
    StepName.TRAVELLER_SIMULATION,
)
D, R, P = StepState.DONE, StepState.RUNNING, StepState.PENDING


def day_version(engine: Engine) -> str:
    """A draft pricing version with the two slots 08:30 and 09:30."""
    version_id = insert_pricing_version(engine, letter="D")
    with engine.begin() as connection:
        connection.execute(
            insert(pricing_version_slots),
            slot_values(version_id, (DraftSlot("0930", 100, False),)),
        )
    return version_id


def day_left_running(
    version_id: str,
    states: tuple[StepState, ...],
    heartbeat_at: datetime,
    *,
    attempt: int = 1,
    cancel_requested_at: datetime | None = None,
    graph_manifest_sha256: str | None = None,
) -> Run:
    times = ("0830", "0930")
    return make_run(
        "r1",
        kind=RunKind.PRICING,
        subject_id=version_id,
        state=RunState.RUNNING,
        attempt=attempt,
        started_at=heartbeat_at,
        worker_id="old-worker",
        heartbeat_at=heartbeat_at,
        cancel_requested_at=cancel_requested_at,
        graph_manifest_sha256=graph_manifest_sha256,
        steps=tuple(
            step(
                position,
                DAY_NAMES[(position - 1) % 4],
                state,
                slot=f"{version_id}.{times[(position - 1) // 4]}",
                started_at=None if state is P else later(-200 + position),
                finished_at=later(-199 + position) if state is D else None,
            )
            for position, state in enumerate(states, start=1)
        ),
    )


def day_worker(
    engine: Engine, repository: PostgresRunRepository, log: list[str]
) -> tuple[RunWorker, FixedClock, FakeWaiter]:
    """A worker with `StartDayRun` wired; the trip planner reports no manifest."""
    workers = PostgresWorkerRegistry(engine)
    clock = FixedClock(T0)
    waiter = FakeWaiter(clock)
    identity = WorkerIdentity("w-2", "h", 2, T0)
    steps = StepRegistry()
    for name in DAY_NAMES:
        steps.register(name, RecordingExecutor(log))
    start = StartDayRun(
        repository,
        InMemoryBuildSources(None, None),
        PostgresPricingVersions(engine),
        PostgresCityInstances(engine),
        PostgresCityDatasets(engine),
        clock,
    )
    worker = RunWorker(
        identity,
        workers,
        RecoverInterruptedRuns(repository, clock),
        ProcessNextRun(repository, steps, workers, identity, clock, waiter, start_day_run=start),
        quiet_report(clock),
        REPORT_EVERY,
        clock,
        waiter,
        quiet_fingerprint(clock),
    )
    return worker, clock, waiter


def test_a_day_run_interrupted_in_its_second_slot_goes_on_from_its_running_step(
    migrated_database: Engine, repository: PostgresRunRepository
) -> None:
    version_id = day_version(migrated_database)
    log: list[str] = []
    worker, _, waiter = day_worker(migrated_database, repository, log)
    # Its first claim recorded the graph: the second claim checks no date and no manifest.
    before = day_left_running(
        version_id, (D, D, D, D, D, R, P, P), later(-100), graph_manifest_sha256="a" * 64
    )
    repository.add(before)
    until = threading.Event()
    waiter.on_wait = lambda now: until.set() if now >= later(5) else None

    worker.start()
    worker.run(until)

    run = stored(repository, "r1")
    assert run.state is RunState.SUCCEEDED
    assert run.attempt == 2
    assert run.graph_manifest_sha256 == "a" * 64
    assert run.steps[:5] == before.steps[:5]
    assert log == ["r1:travellers_and_bikes", "r1:pricing_model", "r1:traveller_simulation"]


def test_a_stale_day_run_with_a_cancel_requested_ends_cancelled_with_one_stopped_step(
    migrated_database: Engine, repository: PostgresRunRepository
) -> None:
    version_id = day_version(migrated_database)
    before = day_left_running(
        version_id, (D, D, R, P, P, P, P, P), T0, cancel_requested_at=later(10)
    )
    repository.add(before)

    RecoverInterruptedRuns(repository, FixedClock(later(120))).execute(in_hand=None)

    run = stored(repository, "r1")
    assert run.state is RunState.CANCELLED
    stopped = [item for item in run.steps if item.failure_code == RUN_CANCELLED]
    assert [(item.position, item.state) for item in stopped] == [(3, StepState.FAILED)]
    assert [item.state for item in run.steps[3:]] == [StepState.CANCELLED] * 5
    assert run.steps[:2] == before.steps[:2]
