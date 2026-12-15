from dataclasses import replace
from datetime import timedelta

import pytest

from pricing_demo.domain.day_runs import (
    RUN_CANCELLED,
    RUN_STOPPED_REASON,
    slot_failure,
    slot_groups,
    slot_state,
)
from pricing_demo.domain.run_recovery import (
    INTERRUPTED_CODE,
    INTERRUPTED_REASON,
    MAX_ATTEMPTS,
    STALE_AFTER,
    is_stale,
    recover_interrupted,
)
from pricing_demo.domain.runs import (
    Run,
    RunFailure,
    RunKind,
    RunState,
    StepName,
    StepState,
    cancel_running,
)
from tests.support.runs import T0, later, make_run, step

NOW = later(1000)


def running_run(heartbeat_age: float | None, attempt: int = 1):  # type: ignore[no-untyped-def]
    return make_run(
        "r1",
        state=RunState.RUNNING,
        attempt=attempt,
        started_at=T0,
        worker_id="w-1",
        child_pid=77,
        heartbeat_at=None if heartbeat_age is None else NOW - timedelta(seconds=heartbeat_age),
        steps=(
            step(1, StepName.AREA, StepState.DONE, started_at=T0, finished_at=later(5)),
            step(2, StepName.HUBS, StepState.RUNNING, started_at=later(5), progress_done=2),
            step(3, StepName.ROUTES),
        ),
    )


def test_the_rule_constants_are_the_documented_ones() -> None:
    assert timedelta(seconds=60) == STALE_AFTER
    assert MAX_ATTEMPTS == 2
    assert INTERRUPTED_CODE == "interrupted"


@pytest.mark.parametrize("age", [0, 59, 60])
def test_a_heartbeat_up_to_sixty_seconds_old_is_not_stale(age: float) -> None:
    assert not is_stale(running_run(age), NOW)


@pytest.mark.parametrize("age", [60.001, 61, 3600])
def test_a_heartbeat_more_than_sixty_seconds_old_is_stale(age: float) -> None:
    assert is_stale(running_run(age), NOW)


def test_a_running_run_without_a_heartbeat_is_stale() -> None:
    assert is_stale(running_run(None), NOW)


@pytest.mark.parametrize("state", [s for s in RunState if s is not RunState.RUNNING])
def test_a_run_that_is_not_running_is_never_stale(state: RunState) -> None:
    assert not is_stale(make_run("r1", state=state, heartbeat_at=later(-1000)), NOW)


def test_a_first_interruption_queues_the_run_again_for_a_second_attempt() -> None:
    run = running_run(61)

    queued = recover_interrupted(run, NOW)

    assert queued.state is RunState.QUEUED
    assert queued.attempt == 2
    assert queued.queued_at == run.queued_at
    assert (queued.worker_id, queued.started_at, queued.heartbeat_at, queued.child_pid) == (
        None,
        None,
        None,
        None,
    )
    assert queued.steps[0] == run.steps[0]
    reset = queued.steps[1]
    assert reset.state is StepState.PENDING
    assert (reset.started_at, reset.finished_at, reset.progress_done, reset.reason) == (
        None,
        None,
        None,
        None,
    )
    assert queued.steps[2] == run.steps[2]


def test_a_second_interruption_fails_the_run_with_the_interrupted_code() -> None:
    run = running_run(61, attempt=2)

    failed = recover_interrupted(run, NOW)

    assert failed.state is RunState.FAILED
    assert failed.finished_at == NOW
    assert failed.failure is not None
    assert failed.failure.code == INTERRUPTED_CODE
    assert failed.failure.reason == "The run was interrupted twice by a stop of the runner"
    assert failed.failure.reason == INTERRUPTED_REASON
    assert failed.failure.step == "hubs"
    assert [s.state for s in failed.steps] == [StepState.DONE, StepState.FAILED, StepState.PENDING]
    assert failed.steps[0] == run.steps[0]
    assert failed.steps[1].reason == INTERRUPTED_REASON
    assert failed.steps[1].finished_at == NOW


def test_a_second_interruption_between_steps_has_no_failed_step() -> None:
    run = make_run(
        "r1",
        state=RunState.RUNNING,
        attempt=2,
        steps=(step(1, StepName.AREA, StepState.DONE), step(2, StepName.HUBS)),
    )

    failed = recover_interrupted(run, NOW)

    assert failed.failure is not None
    assert failed.failure.step is None
    assert [s.state for s in failed.steps] == [StepState.DONE, StepState.PENDING]


# A pricing run with a scope (story h2-3).

SLOTS = ("0800", "0900", "1000")


def stale_day_run(
    states: tuple[StepState, ...], *, attempt: int = 1, cancel_requested: bool = False
) -> Run:
    """A stale three-slot day run whose steps have `states`, in position order."""
    names = (
        StepName.ROUTES,
        StepName.TRAVELLERS_AND_BIKES,
        StepName.PRICING_MODEL,
        StepName.TRAVELLER_SIMULATION,
    )
    steps = tuple(
        step(
            position,
            names[(position - 1) % 4],
            state,
            slot=f"geneva-3km.v1.A.{SLOTS[(position - 1) // 4]}",
            started_at=None if state is StepState.PENDING else later(position),
            finished_at=later(position + 1) if state is StepState.DONE else None,
        )
        for position, state in enumerate(states, start=1)
    )
    return make_run(
        "r1",
        kind=RunKind.PRICING,
        state=RunState.RUNNING,
        attempt=attempt,
        started_at=T0,
        heartbeat_at=later(10),
        steps=steps,
        cancel_requested_at=later(20) if cancel_requested else None,
    )


D, R, P = StepState.DONE, StepState.RUNNING, StepState.PENDING


def test_a_stale_day_run_with_a_cancel_requested_stops_exactly_one_step() -> None:
    # The cancel was requested during 08:00's pricing model.
    run = stale_day_run((D, D, R, P) + (P,) * 8, cancel_requested=True)

    cancelled = recover_interrupted(run, NOW)

    assert cancelled.state is RunState.CANCELLED
    stopped = [item for item in cancelled.steps if item.failure_code == RUN_CANCELLED]
    assert [(item.position, item.step) for item in stopped] == [(3, StepName.PRICING_MODEL)]
    assert stopped[0].reason == RUN_STOPPED_REASON
    groups = slot_groups(cancelled.steps)
    assert [slot_state(group, cancelled.state).state for group in groups] == [
        "failed",
        "not_run",
        "not_run",
    ]
    failure = slot_failure(groups[0], cancelled.state, cancelled.failure)
    assert failure is not None
    assert failure.code == "stopped"


def test_a_stale_build_with_a_cancel_requested_keeps_the_built_cancel() -> None:
    run = replace(running_run(61), cancel_requested_at=later(5))

    cancelled = recover_interrupted(run, NOW)

    assert cancelled == cancel_running(run, NOW)


def test_a_day_run_given_up_with_a_step_running_fails_that_step_interrupted() -> None:
    run = stale_day_run((D, D, D, D, D, R, P, P) + (P,) * 4, attempt=2)

    given_up = recover_interrupted(run, NOW)

    assert given_up.state is RunState.SUCCEEDED
    failed = [item for item in given_up.steps if item.state is StepState.FAILED]
    assert [(item.position, item.failure_code, item.reason) for item in failed] == [
        (6, INTERRUPTED_CODE, INTERRUPTED_REASON)
    ]
    assert failed[0].finished_at == NOW
    assert [item.state for item in given_up.steps[6:]] == [StepState.CANCELLED] * 6


def test_a_day_run_given_up_between_two_steps_fails_the_first_pending_step() -> None:
    run = stale_day_run((D, P, P, P) + (P,) * 8, attempt=2)

    given_up = recover_interrupted(run, NOW)

    assert given_up.state is RunState.FAILED
    assert given_up.failure == RunFailure("travellers_and_bikes", "stopped", INTERRUPTED_REASON)
    stopped = given_up.steps[1]
    assert (stopped.state, stopped.failure_code, stopped.reason) == (
        StepState.FAILED,
        INTERRUPTED_CODE,
        INTERRUPTED_REASON,
    )
    assert (stopped.started_at, stopped.finished_at) == (None, NOW)
    assert [item.state for item in given_up.steps[2:]] == [StepState.CANCELLED] * 10
    assert given_up.steps[0] == run.steps[0]


# A simulation run of a day version, one step per slot (story h2-5).


def stale_simulation_run(
    states: tuple[StepState, ...], *, attempt: int = 1, cancel_requested: bool = False
) -> Run:
    steps = tuple(
        step(
            position,
            StepName.TRAVELLER_SIMULATION,
            state,
            slot=f"geneva-3km.v1.A.{time}",
            started_at=None if state is StepState.PENDING else later(position),
            finished_at=later(position + 1) if state is StepState.DONE else None,
        )
        for position, (time, state) in enumerate(zip(SLOTS, states, strict=True), start=1)
    )
    return make_run(
        "r-sim",
        kind=RunKind.SIMULATION,
        state=RunState.RUNNING,
        attempt=attempt,
        started_at=T0,
        heartbeat_at=later(10),
        steps=steps,
        cancel_requested_at=later(20) if cancel_requested else None,
    )


def test_a_stale_simulation_run_with_a_cancel_requested_stops_exactly_one_step() -> None:
    run = stale_simulation_run((D, R, P), cancel_requested=True)

    cancelled = recover_interrupted(run, NOW)

    assert cancelled.state is RunState.CANCELLED
    assert [item.state for item in cancelled.steps] == [D, StepState.FAILED, StepState.CANCELLED]
    assert (cancelled.steps[1].failure_code, cancelled.steps[1].reason) == (
        RUN_CANCELLED,
        RUN_STOPPED_REASON,
    )
    assert cancelled.steps[0] == run.steps[0]


def test_a_simulation_run_given_up_fails_one_step_interrupted_and_ends_by_its_slots() -> None:
    run = stale_simulation_run((D, R, P), attempt=2)

    given_up = recover_interrupted(run, NOW)

    assert given_up.state is RunState.SUCCEEDED
    assert [item.state for item in given_up.steps] == [D, StepState.FAILED, StepState.CANCELLED]
    assert (given_up.steps[1].failure_code, given_up.steps[1].reason) == (
        INTERRUPTED_CODE,
        INTERRUPTED_REASON,
    )
    assert given_up.steps[1].finished_at == NOW
