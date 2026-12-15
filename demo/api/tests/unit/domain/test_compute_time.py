from dataclasses import replace
from datetime import date, datetime

import pytest

from pricing_demo.domain.compute_time import ComputeCell, compute_time
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    StepState,
)
from tests.support.runs import T0, later, make_run

VERSION = "geneva-3km.v1.A"
EIGHT, NINE = f"{VERSION}.0800", f"{VERSION}.0900"
ORDER = [EIGHT, NINE]
ROUTES = StepName.ROUTES
TRAVELLERS = StepName.TRAVELLERS_AND_BIKES
MODEL = StepName.PRICING_MODEL
SIMULATION = StepName.TRAVELLER_SIMULATION


def timed(
    position: int,
    name: StepName,
    slot: str | None,
    state: StepState,
    started: float | None = None,
    finished: float | None = None,
) -> RunStep:
    return RunStep(
        position=position,
        step=name,
        state=state,
        slot=slot,
        started_at=None if started is None else later(started),
        finished_at=None if finished is None else later(finished),
    )


def done(position: int, name: StepName, slot: str | None, start: float, seconds: float) -> RunStep:
    return timed(position, name, slot, StepState.DONE, start, start + seconds)


def pricing(
    run_id: str,
    steps: tuple[RunStep, ...],
    state: RunState = RunState.SUCCEEDED,
    queued_at: datetime = T0,
    scope: RunScope = RunScope.DAY,
) -> Run:
    return make_run(
        run_id,
        kind=RunKind.PRICING,
        subject_id=VERSION,
        state=state,
        queued_at=queued_at,
        steps=steps,
        scope=scope,
        started_at=later(0, queued_at),
    )


def a_whole_slot(slot: str, first: int = 1) -> tuple[RunStep, ...]:
    """routes 10 s, travellers and bikes 20 s, pricing model 30 s, simulation 5 s."""
    return (
        done(first, ROUTES, slot, 0, 10),
        done(first + 1, TRAVELLERS, slot, 10, 20),
        done(first + 2, MODEL, slot, 30, 30),
        done(first + 3, SIMULATION, slot, 60, 5),
    )


def test_a_done_step_reads_its_seconds_and_the_sums_add_up() -> None:
    found = compute_time([pricing("day", a_whole_slot(EIGHT))], ORDER, None)

    (row,) = found.rows
    assert (row.slot_id, row.run_id) == (EIGHT, "day")
    assert row.cells[ROUTES] == ComputeCell("done", 10.0)
    assert row.cells[TRAVELLERS] == ComputeCell("done", 20.0)
    assert row.cells[MODEL] == ComputeCell("done", 30.0)
    assert row.cells[SIMULATION] == ComputeCell("done", 5.0)
    assert row.instance_building == 30.0
    assert row.total == 65.0
    assert found.totals.runs == 1
    assert found.totals.total == 65.0


def test_a_kept_step_reads_reused_and_adds_nothing() -> None:
    steps = (
        timed(1, ROUTES, EIGHT, StepState.KEPT),
        timed(2, TRAVELLERS, EIGHT, StepState.KEPT),
        done(3, MODEL, EIGHT, 0, 30),
        done(4, SIMULATION, EIGHT, 30, 5),
    )

    (row,) = compute_time([pricing("day", steps)], ORDER, None).rows

    assert row.cells[ROUTES] == ComputeCell("reused", 0.0)
    assert row.cells[TRAVELLERS] == ComputeCell("reused", 0.0)
    assert row.instance_building == 0.0
    assert row.total == 35.0


def test_a_failed_step_reads_its_spent_seconds_and_counts_in_every_total() -> None:
    steps = (
        done(1, ROUTES, EIGHT, 0, 10),
        done(2, TRAVELLERS, EIGHT, 10, 20),
        timed(3, MODEL, EIGHT, StepState.FAILED, 30, 42),
        timed(4, SIMULATION, EIGHT, StepState.CANCELLED),
    )

    found = compute_time([pricing("day", steps, RunState.FAILED)], ORDER, None)

    (row,) = found.rows
    assert row.cells[MODEL] == ComputeCell("failed", 12.0)
    assert row.cells[SIMULATION] == ComputeCell("none", 0.0)
    assert row.total == 42.0
    assert found.totals.cells[MODEL] == 12.0
    assert found.totals.total == 42.0


def test_a_cancelled_a_pending_and_a_missing_step_read_none() -> None:
    steps = (
        done(1, ROUTES, EIGHT, 0, 10),
        timed(2, TRAVELLERS, EIGHT, StepState.CANCELLED),
        timed(3, MODEL, EIGHT, StepState.PENDING),
    )

    (row,) = compute_time([pricing("day", steps, RunState.CANCELLED)], ORDER, None).rows

    assert row.cells[TRAVELLERS] == ComputeCell("none", 0.0)
    assert row.cells[MODEL] == ComputeCell("none", 0.0)
    assert row.cells[SIMULATION] == ComputeCell("none", 0.0)
    assert row.total == 10.0


def test_a_slot_run_twice_gives_two_rows_in_slot_then_queue_order() -> None:
    day = pricing("day", a_whole_slot(EIGHT) + a_whole_slot(NINE, 5))
    again = pricing("again", a_whole_slot(EIGHT), queued_at=later(500), scope=RunScope.SLOT)
    simulation = make_run(
        "sim",
        kind=RunKind.SIMULATION,
        subject_id=VERSION,
        state=RunState.SUCCEEDED,
        queued_at=later(900),
        started_at=later(900),
        steps=(done(1, SIMULATION, NINE, 900, 4), done(2, SIMULATION, EIGHT, 904, 3)),
    )

    found = compute_time([simulation, again, day], ORDER, None)

    assert [(row.slot_id, row.run_id) for row in found.rows] == [
        (EIGHT, "day"),
        (EIGHT, "again"),
        (EIGHT, "sim"),
        (NINE, "day"),
        (NINE, "sim"),
    ]
    assert found.rows[2].cells[SIMULATION] == ComputeCell("done", 3.0)
    assert found.rows[2].cells[ROUTES] == ComputeCell("none", 0.0)
    assert found.totals.runs == 5
    assert found.totals.total == 65.0 * 3 + 4 + 3


def test_two_runs_queued_at_the_same_time_are_ordered_by_their_id() -> None:
    found = compute_time(
        [pricing("b", a_whole_slot(EIGHT)), pricing("a", a_whole_slot(EIGHT))], ORDER, None
    )

    assert [row.run_id for row in found.rows] == ["a", "b"]


def test_a_run_cancelled_at_the_begin_of_travellers_after_its_routes_ended() -> None:
    # The cancel stopped the pending travellers step: failed, `started_at` null.
    steps = (
        done(1, ROUTES, EIGHT, 0, 10),
        timed(2, TRAVELLERS, EIGHT, StepState.FAILED, None, 11),
        timed(3, MODEL, EIGHT, StepState.CANCELLED),
        timed(4, SIMULATION, EIGHT, StepState.CANCELLED),
        timed(5, ROUTES, NINE, StepState.CANCELLED),
        timed(6, TRAVELLERS, NINE, StepState.CANCELLED),
    )

    found = compute_time([pricing("day", steps, RunState.CANCELLED)], ORDER, None)

    (row,) = found.rows
    assert row.slot_id == EIGHT
    assert row.cells[ROUTES] == ComputeCell("done", 10.0)
    assert row.cells[TRAVELLERS] == ComputeCell("failed", 0.0)
    assert found.totals.cells[TRAVELLERS] == 0.0
    assert found.totals.total == 10.0


def test_a_slot_whose_only_step_left_is_a_never_started_failed_step_has_no_row() -> None:
    steps = (
        timed(1, ROUTES, EIGHT, StepState.FAILED, None, 3),
        timed(2, TRAVELLERS, EIGHT, StepState.CANCELLED),
        timed(3, MODEL, EIGHT, StepState.CANCELLED),
        timed(4, SIMULATION, EIGHT, StepState.CANCELLED),
    )

    found = compute_time([pricing("day", steps, RunState.CANCELLED)], ORDER, None)

    assert found.rows == ()
    assert found.totals.runs == 0
    assert found.totals.total == 0.0


def test_no_duration_is_computed_from_a_null_time() -> None:
    steps = (
        timed(1, ROUTES, EIGHT, StepState.DONE, 0, None),
        timed(2, TRAVELLERS, EIGHT, StepState.DONE, None, 5),
        timed(3, MODEL, EIGHT, StepState.FAILED, 10, None),
    )

    (row,) = compute_time([pricing("day", steps, RunState.FAILED)], ORDER, None).rows

    assert row.cells[ROUTES] == ComputeCell("done", 0.0)
    assert row.cells[TRAVELLERS] == ComputeCell("done", 0.0)
    assert row.cells[MODEL] == ComputeCell("failed", 0.0)


def test_a_running_run_has_no_row_until_it_ends() -> None:
    steps = (
        done(1, ROUTES, EIGHT, 0, 10),
        timed(2, TRAVELLERS, EIGHT, StepState.KEPT),
        timed(3, MODEL, EIGHT, StepState.RUNNING, 10),
        timed(4, SIMULATION, EIGHT, StepState.PENDING),
    )
    day = pricing("day", a_whole_slot(EIGHT))
    running = pricing("again", steps, RunState.RUNNING, queued_at=later(100), scope=RunScope.SLOT)

    found = compute_time([day, running], ORDER, None)

    assert [row.run_id for row in found.rows] == ["day"]
    assert found.totals.runs == 1
    assert found.totals.total == 65.0
    queued = replace(running, state=RunState.QUEUED)
    assert compute_time([day, queued], ORDER, None).totals.runs == 1

    ended = replace(
        running,
        state=RunState.SUCCEEDED,
        steps=(
            *steps[:2],
            done(3, MODEL, EIGHT, 10, 30),
            done(4, SIMULATION, EIGHT, 40, 5),
        ),
    )
    after = compute_time([day, ended], ORDER, None)
    assert [row.run_id for row in after.rows] == ["day", "again"]
    assert after.totals.runs == 2


def test_a_running_step_of_an_ended_run_reads_none() -> None:
    steps = (done(1, ROUTES, EIGHT, 0, 10), timed(2, TRAVELLERS, EIGHT, StepState.RUNNING, 10))

    (row,) = compute_time([pricing("day", steps, RunState.FAILED)], ORDER, None).rows

    assert row.cells[TRAVELLERS] == ComputeCell("none", 0.0)


def test_a_rerun_with_two_kept_steps_cancelled_at_the_begin_of_the_pricing_model() -> None:
    steps = (
        timed(1, ROUTES, EIGHT, StepState.KEPT),
        timed(2, TRAVELLERS, EIGHT, StepState.KEPT),
        timed(3, MODEL, EIGHT, StepState.FAILED, None, 1),
        timed(4, SIMULATION, EIGHT, StepState.CANCELLED),
    )
    rerun = pricing("again", steps, RunState.CANCELLED, scope=RunScope.SLOT)

    (row,) = compute_time([rerun], ORDER, None).rows

    assert row.cells[ROUTES] == ComputeCell("reused", 0.0)
    assert row.cells[TRAVELLERS] == ComputeCell("reused", 0.0)
    assert row.cells[MODEL] == ComputeCell("failed", 0.0)
    assert row.total == 0.0


def test_the_instance_build_comes_from_the_build_run_and_is_never_in_a_total() -> None:
    build = make_run(
        "build-1",
        state=RunState.SUCCEEDED,
        started_at=later(0),
        finished_at=datetime(2026, 11, 27, 9, 0, tzinfo=T0.tzinfo),
        steps=(
            done(1, StepName.AREA, None, 0, 40),
            done(2, StepName.HUBS, None, 40, 20),
            timed(3, ROUTES, None, StepState.KEPT),
        ),
    )

    found = compute_time([pricing("day", a_whole_slot(EIGHT))], ORDER, build)

    assert found.instance_build is not None
    assert found.instance_build.finished_on == date(2026, 11, 27)
    assert found.instance_build.seconds == pytest.approx(60.0)
    assert found.totals.total == 65.0


def test_no_build_run_gives_no_instance_build() -> None:
    assert compute_time([], ORDER, None).instance_build is None
