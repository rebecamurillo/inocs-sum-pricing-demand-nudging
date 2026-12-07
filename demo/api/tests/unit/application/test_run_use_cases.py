import pytest

from pricing_demo.application.use_cases.cancel_run import CancelRun
from pricing_demo.application.use_cases.get_run import GetRun
from pricing_demo.application.use_cases.get_run_log import GetRunLog
from pricing_demo.application.use_cases.list_runs import ListRuns
from pricing_demo.domain.day_runs import RUN_CANCELLED, RUN_STOPPED_REASON
from pricing_demo.domain.runs import (
    RunAlreadyFinished,
    RunKind,
    RunNotFound,
    RunState,
    RunStep,
    StepName,
    StepState,
)
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.run_repository import InMemoryRunRepository
from tests.support.runs import T0, later, make_run, step

SERVER_TIME = later(100)


@pytest.fixture
def repository() -> InMemoryRunRepository:
    return InMemoryRunRepository()


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock(SERVER_TIME)


def test_listing_filters_by_state_and_orders_by_queue_time(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(make_run("late", queued_at=later(20)))
    repository.add(make_run("early", queued_at=later(10), subject_id="geneva-5km.v1"))
    repository.add(make_run("running", state=RunState.RUNNING, subject_id="x.v1"))
    repository.add(make_run("done", state=RunState.SUCCEEDED, subject_id="y.v1"))

    views = ListRuns(repository, clock).execute([RunState.QUEUED])

    assert [(v.run.id, v.queue_position) for v in views] == [("early", 1), ("late", 2)]
    assert {v.server_time for v in views} == {SERVER_TIME}


def test_a_listing_without_queued_runs_has_no_queue_position(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(make_run("a"))
    repository.add(make_run("b", state=RunState.RUNNING, subject_id="x.v1", heartbeat_at=later(95)))

    views = ListRuns(repository, clock).execute([RunState.RUNNING])

    assert [(v.run.id, v.queue_position, v.runner.alive) for v in views] == [("b", None, True)]


def test_a_queued_run_reads_the_workers_heartbeat(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(make_run("a"))
    repository.record_worker_heartbeat(later(80))

    view = GetRun(repository, clock).execute("a")

    assert (view.queue_position, view.runner.alive, view.runner.last_heartbeat_at) == (
        1,
        True,
        later(80),
    )


def test_an_unknown_run_is_not_found(repository: InMemoryRunRepository, clock: FixedClock) -> None:
    with pytest.raises(RunNotFound):
        GetRun(repository, clock).execute("nope")
    with pytest.raises(RunNotFound):
        GetRunLog(repository).execute("nope")
    with pytest.raises(RunNotFound):
        CancelRun(repository, clock).execute("nope")


def test_the_log_joins_the_excerpts_in_step_order(repository: InMemoryRunRepository) -> None:
    repository.add(
        make_run(
            "a",
            steps=(
                step(2, StepName.HUBS, log_excerpt="second"),
                step(1, StepName.AREA, log_excerpt="first"),
                step(3, StepName.ROUTES),
            ),
        )
    )

    assert GetRunLog(repository).execute("a") == "first\nsecond"


def test_cancelling_a_queued_run_ends_it_at_once(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(make_run("a"))

    result = CancelRun(repository, clock).execute("a")

    stored = repository.get("a")
    assert stored is not None
    assert result.cancelled_at_once
    assert result.view.run == stored
    assert (stored.state, stored.finished_at) == (RunState.CANCELLED, SERVER_TIME)
    assert {s.state for s in stored.steps} == {StepState.CANCELLED}


def test_cancelling_a_running_run_records_the_request(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(make_run("a", state=RunState.RUNNING, started_at=T0))

    first = CancelRun(repository, clock).execute("a")
    clock.advance(later(50) - T0)
    second = CancelRun(repository, clock).execute("a")

    assert not first.cancelled_at_once
    assert first.view.run.state is RunState.RUNNING
    assert second.view.run.cancel_requested_at == SERVER_TIME


@pytest.mark.parametrize("state", [RunState.SUCCEEDED, RunState.FAILED, RunState.CANCELLED])
def test_a_finished_run_cannot_be_cancelled(
    repository: InMemoryRunRepository, clock: FixedClock, state: RunState
) -> None:
    repository.add(make_run("a", state=state))

    with pytest.raises(RunAlreadyFinished):
        CancelRun(repository, clock).execute("a")


def day_run_steps(*states: StepState) -> tuple[RunStep, ...]:
    names = (
        StepName.ROUTES,
        StepName.TRAVELLERS_AND_BIKES,
        StepName.PRICING_MODEL,
        StepName.TRAVELLER_SIMULATION,
    )
    return tuple(
        step(
            position,
            names[(position - 1) % 4],
            state,
            slot=f"geneva-3km.v1.A.{('0600', '0700', '0800')[(position - 1) // 4]}",
        )
        for position, state in enumerate(states, start=1)
    )


def test_cancelling_a_day_run_queued_again_after_a_restart_stops_its_first_pending_step(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    D, P = StepState.DONE, StepState.PENDING
    repository.add(
        make_run(
            "day",
            kind=RunKind.PRICING,
            subject_id="geneva-3km.v1.A",
            attempt=2,
            steps=day_run_steps(D, D, D, D, D, D, D, D, D, P, P, P),
        )
    )

    cancellation = CancelRun(repository, clock).execute("day")

    run = cancellation.view.run
    assert cancellation.cancelled_at_once
    assert run.state is RunState.CANCELLED
    stopped = run.steps[9]
    assert (stopped.state, stopped.failure_code, stopped.reason) == (
        StepState.FAILED,
        RUN_CANCELLED,
        RUN_STOPPED_REASON,
    )
    assert (stopped.started_at, stopped.finished_at) == (None, SERVER_TIME)
    assert [item.state for item in run.steps[10:]] == [StepState.CANCELLED] * 2
    assert [item.state for item in run.steps[:9]] == [D] * 9


def test_cancelling_a_claimed_queued_simulation_run_stops_its_first_pending_step(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    # Queued again after a restart with its first slot simulated (story h2-5, criterion 2).
    D, P = StepState.DONE, StepState.PENDING
    repository.add(
        make_run(
            "sim",
            kind=RunKind.SIMULATION,
            subject_id="geneva-3km.v1.A",
            attempt=2,
            steps=tuple(
                step(
                    position,
                    StepName.TRAVELLER_SIMULATION,
                    state,
                    slot=f"geneva-3km.v1.A.{time}",
                )
                for position, (time, state) in enumerate(
                    zip(("0600", "0700", "0800"), (D, P, P), strict=True), start=1
                )
            ),
        )
    )

    cancellation = CancelRun(repository, clock).execute("sim")

    run = cancellation.view.run
    assert cancellation.cancelled_at_once
    assert run.state is RunState.CANCELLED
    assert [item.state for item in run.steps] == [D, StepState.FAILED, StepState.CANCELLED]
    stopped = run.steps[1]
    assert (stopped.failure_code, stopped.reason) == (RUN_CANCELLED, RUN_STOPPED_REASON)
    assert (stopped.started_at, stopped.finished_at) == (None, SERVER_TIME)
    assert run.steps[2].failure_code is None


def test_cancelling_a_day_run_never_claimed_cancels_every_step(
    repository: InMemoryRunRepository, clock: FixedClock
) -> None:
    repository.add(
        make_run(
            "day",
            kind=RunKind.PRICING,
            subject_id="geneva-3km.v1.A",
            steps=day_run_steps(*(StepState.PENDING,) * 8),
        )
    )

    run = CancelRun(repository, clock).execute("day").view.run

    assert run.state is RunState.CANCELLED
    assert all(item.state is StepState.CANCELLED for item in run.steps)
    assert all(item.failure_code is None for item in run.steps)
