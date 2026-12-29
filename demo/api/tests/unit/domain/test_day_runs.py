from dataclasses import replace
from datetime import date
from itertools import product
from typing import Any

import pytest

from pricing_demo.domain.day_runs import (
    DATE_NOT_SERVED,
    DAY_SLOT_STEPS,
    RUN_CANCELLED,
    RUN_STOPPED_REASON,
    SLOT_FAILURE_CODES,
    SlotCounts,
    SlotFailure,
    SlotState,
    SlotTiming,
    StepTiming,
    cancel_scoped_run,
    fail_slot,
    fail_unserved_day,
    finish_day_run,
    give_up_scoped_run,
    last_slot_duration,
    plan_day_run,
    slot_counts,
    slot_failure,
    slot_failure_code,
    slot_groups,
    slot_state,
)
from pricing_demo.domain.failure_codes import FAILURE_CODES
from pricing_demo.domain.pricing_versions import Slot
from pricing_demo.domain.runs import (
    InvalidRunTransition,
    Run,
    RunFailure,
    RunKind,
    RunState,
    RunStep,
    StepName,
    StepState,
)
from tests.support.runs import T0, later, make_run

PENDING, RUNNING, DONE, KEPT, FAILED, CANCELLED = (
    StepState.PENDING,
    StepState.RUNNING,
    StepState.DONE,
    StepState.KEPT,
    StepState.FAILED,
    StepState.CANCELLED,
)
ROUTES, TRAVELLERS, PRICING, SIMULATION = DAY_SLOT_STEPS


def slots(count: int) -> list[Slot]:
    times = [f"{6 + index // 2:02d}{(index % 2) * 30:02d}" for index in range(count)]
    return [
        Slot(id=f"geneva-3km.v1.A.{time}", time=time, level=100, is_last=index == count - 1)
        for index, time in enumerate(times)
    ]


def steps(names: tuple[StepName, ...], states: tuple[StepState, ...]) -> list[RunStep]:
    return [
        RunStep(position=position, step=name, state=state, slot="v.A.0800")
        for position, (name, state) in enumerate(zip(names, states, strict=True), start=1)
    ]


def test_thirteen_slots_give_fifty_two_steps_four_per_slot_in_slot_order() -> None:
    day = slots(13)

    planned = plan_day_run(list(reversed(day)))

    assert len(planned) == 52
    assert [item.position for item in planned] == list(range(1, 53))
    for index, slot in enumerate(day):
        own = planned[4 * index : 4 * index + 4]
        assert [item.step for item in own] == [ROUTES, TRAVELLERS, PRICING, SIMULATION]
        assert [item.position for item in own] == [4 * index + n for n in (1, 2, 3, 4)]
        assert {item.slot for item in own} == {slot.id}
    assert all(item.state is PENDING and item.input_key is None for item in planned)


def test_no_slot_gives_no_step() -> None:
    assert plan_day_run([]) == ()


FOUR = (ROUTES, TRAVELLERS, PRICING, SIMULATION)
TWO = (PRICING, SIMULATION)
ONE = (SIMULATION,)


def expected(
    states: tuple[StepState, ...], names: tuple[StepName, ...], run: RunState
) -> SlotState:
    """The rules of criterion 5, written out once more, in their order."""
    if FAILED in states:
        return SlotState("failed")
    if all(state in (DONE, KEPT) for state in states):
        return SlotState("done")
    if CANCELLED in states:
        return SlotState("not_run")
    if run in (RunState.SUCCEEDED, RunState.FAILED, RunState.CANCELLED) and PENDING in states:
        return SlotState("failed")
    if run is RunState.RUNNING:
        if RUNNING in states:
            return SlotState("running", names[states.index(RUNNING)])
        if any(state in (DONE, KEPT) for state in states) and PENDING in states:
            return SlotState("running", names[states.index(PENDING)])
    return SlotState("waiting")


@pytest.mark.parametrize("names", [FOUR, TWO, ONE], ids=["four", "two", "one"])
@pytest.mark.parametrize("run", [RunState.RUNNING, RunState.QUEUED], ids=str)
def test_every_combination_of_a_slots_step_states_follows_the_rules(
    names: tuple[StepName, ...], run: RunState
) -> None:
    for states in product(list(StepState), repeat=len(names)):
        found = slot_state(steps(names, states), run)
        assert found == expected(states, names, run), states
        if found.state != "running":
            assert found.current_step is None
        if run is RunState.QUEUED:
            assert found.state != "running"


def test_rule_one_a_failed_step_fails_the_slot_before_any_other_rule() -> None:
    assert slot_state(steps(FOUR, (DONE, FAILED, CANCELLED, CANCELLED)), RunState.FAILED) == (
        SlotState("failed")
    )


def test_rule_two_a_slot_whose_steps_are_all_done_or_kept_is_done() -> None:
    assert slot_state(steps(FOUR, (KEPT, KEPT, DONE, DONE)), RunState.RUNNING) == SlotState("done")
    assert slot_state(steps(TWO, (DONE, DONE)), RunState.SUCCEEDED) == SlotState("done")
    assert slot_state(steps(ONE, (DONE,)), RunState.SUCCEEDED) == SlotState("done")


def test_rule_three_a_cancelled_step_and_none_failed_is_not_run() -> None:
    assert slot_state(steps(FOUR, (DONE, CANCELLED, CANCELLED, CANCELLED)), RunState.CANCELLED) == (
        SlotState("not_run")
    )


def test_rule_three_a_an_ended_run_with_a_pending_step_fails_the_slot() -> None:
    # A migrated run that gave up between its two steps.
    assert slot_state(steps(TWO, (DONE, PENDING)), RunState.FAILED) == SlotState("failed")
    assert slot_state(steps(FOUR, (PENDING,) * 4), RunState.SUCCEEDED) == SlotState("failed")


def test_rule_four_a_running_step_or_a_slot_between_two_steps_is_running() -> None:
    assert slot_state(steps(FOUR, (DONE, RUNNING, PENDING, PENDING)), RunState.RUNNING) == (
        SlotState("running", TRAVELLERS)
    )
    assert slot_state(steps(FOUR, (DONE, KEPT, PENDING, PENDING)), RunState.RUNNING) == (
        SlotState("running", PRICING)
    )
    assert slot_state(steps(ONE, (RUNNING,)), RunState.RUNNING) == SlotState("running", SIMULATION)


def test_rule_five_a_slot_not_started_or_in_a_queued_run_is_waiting() -> None:
    assert slot_state(steps(FOUR, (PENDING,) * 4), RunState.RUNNING) == SlotState("waiting")
    # A lone pending step is neither running nor between two steps.
    assert slot_state(steps(ONE, (PENDING,)), RunState.RUNNING) == SlotState("waiting")
    # Queued again after a restart with the slot partly done.
    assert slot_state(steps(FOUR, (DONE, DONE, PENDING, PENDING)), RunState.QUEUED) == (
        SlotState("waiting")
    )


# A failed slot does not fail the day (story h2-3).

V = "geneva-3km.v1.A"


def day_run(
    *slot_states: tuple[StepState, StepState, StepState, StepState],
    times: tuple[str, ...] | None = None,
    **fields: object,
) -> Run:
    """A running day run, four steps per slot, with the given states slot by slot; the slots
    are 08:00, 09:00, … unless `times` names them."""
    slot_times = times or ("0800", "0900", "1000", "1100")[: len(slot_states)]
    planned = []
    for index, (time, states) in enumerate(zip(slot_times, slot_states, strict=True)):
        for offset, (name, state) in enumerate(zip(FOUR, states, strict=True), start=1):
            started = later(index * 10 + offset) if state is not PENDING else None
            finished = later(index * 10 + offset + 1) if state in (DONE, KEPT, FAILED) else None
            planned.append(
                RunStep(
                    position=index * 4 + offset,
                    step=name,
                    state=state,
                    slot=f"{V}.{time}",
                    started_at=started,
                    finished_at=finished,
                )
            )
    values: dict[str, Any] = {"state": RunState.RUNNING, "started_at": T0, **fields}
    return make_run("r1", kind=RunKind.PRICING, subject_id=V, steps=tuple(planned), **values)


ALL_DONE = (DONE, DONE, DONE, DONE)
ALL_PENDING = (PENDING, PENDING, PENDING, PENDING)
AT = later(500)


def by_slot(run: Run) -> list[list[StepState]]:
    return [[item.state for item in group] for group in slot_groups(run.steps)]


@pytest.mark.parametrize(
    ("step_code", "slot_code"),
    [
        ("trip_planner_unreachable", "trip_planner_failures"),
        ("no_public_transport", "trip_planner_failures"),
        ("timetable_mismatch", "trip_planner_failures"),
        ("solver_no_solution", "solver_no_solution"),
        ("baseline_missing", "baseline_missing"),
        ("graph_changed", "graph_changed"),
        ("solver_size_limited", "stopped"),
        ("instance_unbalanced", "stopped"),
        ("simulation_check_failed", "stopped"),
        ("stage_error", "stopped"),
        ("killed", "stopped"),
        ("interrupted", "stopped"),
        ("run_cancelled", "stopped"),
        (None, "stopped"),
    ],
)
def test_each_step_code_has_its_slot_code(step_code: str | None, slot_code: str) -> None:
    assert slot_failure_code(step_code) == slot_code
    assert slot_failure_code(step_code) in SLOT_FAILURE_CODES


def test_the_slot_codes_are_the_seven_of_the_architecture() -> None:
    assert SLOT_FAILURE_CODES == (
        "trip_planner_failures",
        "solver_no_solution",
        "stopped",
        "date_not_served",
        "graph_changed",
        "baseline_missing",
        "previous_slot_missing",
    )


def test_every_step_failure_code_maps_to_a_slot_code() -> None:
    for code in FAILURE_CODES:
        assert slot_failure_code(code) in SLOT_FAILURE_CODES


def test_a_failed_slot_cancels_its_own_pending_steps_and_the_run_goes_on() -> None:
    run = day_run(ALL_DONE, (DONE, DONE, RUNNING, PENDING), ALL_PENDING)

    failed = fail_slot(
        run, 7, "solver_no_solution", "the solver found no solution (status X)", {}, AT
    )

    assert failed.state is RunState.RUNNING
    assert failed.failure is None
    assert by_slot(failed) == [
        [DONE] * 4,
        [DONE, DONE, FAILED, CANCELLED],
        [PENDING] * 4,
    ]
    step = failed.steps[6]
    assert (step.failure_code, step.reason, step.finished_at) == (
        "solver_no_solution",
        "the solver found no solution (status X)",
        AT,
    )
    assert failed.steps[7].finished_at is None


def test_a_failed_step_keeps_the_counts_its_failure_carries() -> None:
    run = day_run((RUNNING, PENDING, PENDING, PENDING))

    failed = fail_slot(run, 1, "trip_planner_unreachable", "down", {"hub_pairs": 12}, AT)

    assert failed.steps[0].counts == {"hub_pairs": 12}
    assert slot_failure(failed.steps, failed.state, None) == SlotFailure(
        "routes", "trip_planner_failures", "down", 12
    )


def test_a_day_run_with_one_slot_done_succeeds() -> None:
    run = day_run(ALL_DONE, (DONE, DONE, FAILED, CANCELLED), (KEPT, KEPT, DONE, DONE))

    finished = finish_day_run(run, AT)

    assert finished.state is RunState.SUCCEEDED
    assert finished.finished_at == AT
    assert finished.failure is None
    assert slot_counts(finished) == SlotCounts(done=2, failed=1, total=3)


def test_a_day_run_with_no_slot_done_fails_with_its_first_failed_slot() -> None:
    run = day_run(
        (DONE, DONE, FAILED, CANCELLED),
        (FAILED, CANCELLED, CANCELLED, CANCELLED),
        times=("0800", "0900"),
    )
    steps = list(run.steps)
    steps[2] = replace(steps[2], failure_code="solver_size_limited", reason="size-limited")
    steps[4] = replace(steps[4], failure_code="trip_planner_unreachable", reason="down")
    run = replace(run, steps=tuple(steps))

    finished = finish_day_run(run, AT)

    assert finished.state is RunState.FAILED
    assert finished.failure == RunFailure("pricing_model", "stopped", "size-limited")
    assert slot_counts(finished) == SlotCounts(done=0, failed=2, total=2)


def test_finishing_never_cancels_and_leaves_a_run_with_a_step_to_run() -> None:
    unfinished = day_run(ALL_DONE, (DONE, PENDING, PENDING, PENDING))
    assert finish_day_run(unfinished, AT) == unfinished
    cancelled = replace(day_run(ALL_DONE), state=RunState.CANCELLED)
    assert finish_day_run(cancelled, AT) == cancelled


def test_a_cancel_stops_the_running_step_and_cancels_the_pending_ones() -> None:
    run = day_run(ALL_DONE, (DONE, RUNNING, PENDING, PENDING), ALL_PENDING)

    cancelled = cancel_scoped_run(run, AT)

    assert cancelled.state is RunState.CANCELLED
    assert cancelled.finished_at == AT
    assert by_slot(cancelled) == [
        [DONE] * 4,
        [DONE, FAILED, CANCELLED, CANCELLED],
        [CANCELLED] * 4,
    ]
    stopped = cancelled.steps[5]
    assert (stopped.failure_code, stopped.reason, stopped.finished_at) == (
        RUN_CANCELLED,
        RUN_STOPPED_REASON,
        AT,
    )
    assert stopped.started_at == run.steps[5].started_at
    assert [item for item in cancelled.steps if item.failure_code == RUN_CANCELLED] == [stopped]
    assert cancelled.steps[:4] == run.steps[:4]
    states = [slot_state(group, cancelled.state).state for group in slot_groups(cancelled.steps)]
    assert states == ["done", "failed", "not_run"]
    assert slot_failure(slot_groups(cancelled.steps)[1], cancelled.state, None) == SlotFailure(
        "travellers_and_bikes", "stopped", "the run stopped"
    )


def test_a_cancel_at_a_steps_begin_stops_that_pending_step() -> None:
    # 08:00's routes came back kept; the cancel is honoured as travellers and bikes begins.
    run = day_run((KEPT, PENDING, PENDING, PENDING), ALL_PENDING)

    cancelled = cancel_scoped_run(run, AT)

    assert by_slot(cancelled) == [[KEPT, FAILED, CANCELLED, CANCELLED], [CANCELLED] * 4]
    stopped = cancelled.steps[1]
    assert (stopped.step, stopped.failure_code) == (TRAVELLERS, RUN_CANCELLED)
    assert (stopped.started_at, stopped.finished_at) == (None, AT)


def test_a_cancel_at_a_keep_stops_the_step_being_kept() -> None:
    run = day_run((PENDING, PENDING, PENDING, PENDING), ALL_PENDING)

    cancelled = cancel_scoped_run(run, AT)

    assert by_slot(cancelled) == [[FAILED, CANCELLED, CANCELLED, CANCELLED], [CANCELLED] * 4]
    assert cancelled.steps[0].failure_code == RUN_CANCELLED


def test_a_cancel_between_two_slots_stops_the_next_slots_first_step() -> None:
    run = day_run(ALL_DONE, ALL_PENDING, ALL_PENDING)

    cancelled = cancel_scoped_run(run, AT)

    assert by_slot(cancelled) == [
        [DONE] * 4,
        [FAILED, CANCELLED, CANCELLED, CANCELLED],
        [CANCELLED] * 4,
    ]
    assert cancelled.steps[4].failure_code == RUN_CANCELLED


def test_a_cancel_of_a_run_queued_again_after_a_restart_stops_its_first_pending_step() -> None:
    run = day_run(
        ALL_DONE,
        ALL_DONE,
        (DONE, PENDING, PENDING, PENDING),
        ALL_PENDING,
        times=("0600", "0700", "0800", "0900"),
        state=RunState.QUEUED,
        started_at=None,
        attempt=2,
    )

    cancelled = cancel_scoped_run(run, AT)

    assert cancelled.state is RunState.CANCELLED
    assert by_slot(cancelled) == [
        [DONE] * 4,
        [DONE] * 4,
        [DONE, FAILED, CANCELLED, CANCELLED],
        [CANCELLED] * 4,
    ]
    stopped = cancelled.steps[9]
    assert (stopped.failure_code, stopped.reason) == (RUN_CANCELLED, RUN_STOPPED_REASON)
    assert (stopped.started_at, stopped.finished_at) == (None, AT)
    states = [slot_state(group, cancelled.state).state for group in slot_groups(cancelled.steps)]
    assert states == ["done", "done", "failed", "not_run"]


def test_a_cancel_with_every_slot_ended_marks_no_step() -> None:
    # The worker died after the last step's end and before the run's finish; the run was
    # queued again, then cancelled. Also: a cancel requested after the last step ended.
    for run in (
        day_run(ALL_DONE, (FAILED, CANCELLED, CANCELLED, CANCELLED)),
        day_run(ALL_DONE, ALL_DONE, state=RunState.QUEUED, started_at=None, attempt=2),
    ):
        cancelled = cancel_scoped_run(run, AT)

        assert cancelled.state is RunState.CANCELLED
        assert cancelled.steps == run.steps


def test_a_cancel_of_a_run_never_claimed_cancels_every_step() -> None:
    run = day_run(ALL_PENDING, ALL_PENDING, state=RunState.QUEUED, started_at=None)

    cancelled = cancel_scoped_run(run, AT)

    assert cancelled.state is RunState.CANCELLED
    assert all(item.state is CANCELLED for item in cancelled.steps)
    assert all(item.failure_code is None for item in cancelled.steps)


def test_an_ended_run_cannot_be_cancelled() -> None:
    with pytest.raises(InvalidRunTransition):
        cancel_scoped_run(replace(day_run(ALL_DONE), state=RunState.SUCCEEDED), AT)


def test_a_give_up_with_a_step_running_fails_that_step_and_ends_the_run_by_its_slots() -> None:
    run = day_run(ALL_DONE, (DONE, RUNNING, PENDING, PENDING), ALL_PENDING)

    given_up = give_up_scoped_run(run, AT, "interrupted", "twice")

    assert given_up.state is RunState.SUCCEEDED
    assert by_slot(given_up) == [
        [DONE] * 4,
        [DONE, FAILED, CANCELLED, CANCELLED],
        [CANCELLED] * 4,
    ]
    assert (given_up.steps[5].failure_code, given_up.steps[5].reason) == ("interrupted", "twice")
    assert slot_counts(given_up) == SlotCounts(done=1, failed=1, total=3)


def test_a_give_up_between_two_steps_fails_the_first_pending_step() -> None:
    run = day_run((DONE, PENDING, PENDING, PENDING), ALL_PENDING)

    given_up = give_up_scoped_run(run, AT, "interrupted", "twice")

    assert given_up.state is RunState.FAILED
    assert given_up.failure == RunFailure("travellers_and_bikes", "stopped", "twice")
    assert by_slot(given_up) == [[DONE, FAILED, CANCELLED, CANCELLED], [CANCELLED] * 4]
    assert (given_up.steps[1].started_at, given_up.steps[1].finished_at) == (None, AT)


def test_the_failure_of_a_slot_of_a_migrated_run_comes_from_the_runs_failure() -> None:
    steps = (
        RunStep(1, PRICING, DONE, slot=f"{V}.0800"),
        RunStep(2, SIMULATION, PENDING, slot=f"{V}.0800"),
    )
    gave_up = RunFailure(None, "interrupted", "The run was interrupted twice")

    assert slot_failure(steps, RunState.FAILED, gave_up) == SlotFailure(
        "traveller_simulation", "stopped", "The run was interrupted twice"
    )
    assert slot_failure(steps, RunState.RUNNING, None) is None


def test_a_failed_step_with_no_stored_code_is_a_stopped_slot() -> None:
    steps = (RunStep(1, PRICING, FAILED, slot=f"{V}.0800", reason="old"),)

    assert slot_failure(steps, RunState.FAILED, None) == SlotFailure(
        "pricing_model", "stopped", "old"
    )


def test_hub_pairs_are_read_only_for_the_codes_whose_reason_names_them() -> None:
    base = RunStep(1, TRAVELLERS, FAILED, slot=f"{V}.0800", reason="r", counts={"hub_pairs": 3})

    for code, expected_pairs in (("baseline_missing", 3), ("solver_no_solution", None)):
        found = slot_failure((replace(base, failure_code=code),), RunState.FAILED, None)
        assert found is not None
        assert found.hub_pairs == expected_pairs


def test_an_unserved_date_fails_the_day_run_before_any_slot() -> None:
    run = day_run(ALL_PENDING, ALL_PENDING, cancel_requested_at=later(1))

    failed = fail_unserved_day(run, date(2025, 3, 11), AT)

    assert failed.state is RunState.FAILED
    assert failed.failure == RunFailure(
        "routes",
        DATE_NOT_SERVED,
        "The trip planner could not serve 2025-03-11 when the run started.",
    )
    assert all(item.state is CANCELLED for item in failed.steps)
    assert failed.cancel_requested_at == later(1)
    states = [slot_state(group, failed.state).state for group in slot_groups(failed.steps)]
    assert states == ["not_run", "not_run"]


# A simulation run of a day version follows the same rules, one step per slot (story h2-5).


def simulation_run(*states: StepState, **fields: object) -> Run:
    """A running simulation run, one `traveller_simulation` step per slot (08:00, 09:00, …)."""
    planned = tuple(
        RunStep(
            position=index + 1,
            step=SIMULATION,
            state=state,
            slot=f"{V}.{time}",
            started_at=later(index * 10 + 1) if state is not PENDING else None,
            finished_at=later(index * 10 + 2) if state in (DONE, KEPT, FAILED) else None,
        )
        for index, (time, state) in enumerate(zip(("0800", "0900", "1000"), states, strict=True))
    )
    values: dict[str, Any] = {"state": RunState.RUNNING, "started_at": T0, **fields}
    return make_run("r-sim", kind=RunKind.SIMULATION, subject_id=V, steps=planned, **values)


def test_a_failed_slot_of_a_simulation_run_records_its_failure_and_the_run_goes_on() -> None:
    run = simulation_run(DONE, RUNNING, PENDING)

    failed = fail_slot(run, 2, "simulation_check_failed", "conservation", {}, AT)

    assert failed.state is RunState.RUNNING
    assert by_slot(failed) == [[DONE], [FAILED], [PENDING]]
    assert slot_failure(slot_groups(failed.steps)[1], failed.state, None) == SlotFailure(
        "traveller_simulation", "stopped", "conservation"
    )


def test_a_simulation_run_ends_by_its_slots() -> None:
    succeeded = finish_day_run(simulation_run(DONE, FAILED, DONE), AT)
    assert succeeded.state is RunState.SUCCEEDED
    assert slot_counts(succeeded) == SlotCounts(done=2, failed=1, total=3)

    failed = finish_day_run(simulation_run(FAILED, FAILED, FAILED), AT)
    assert failed.state is RunState.FAILED
    assert slot_counts(failed) == SlotCounts(done=0, failed=3, total=3)


def test_a_cancelled_simulation_run_stops_one_step_and_keeps_its_done_slots() -> None:
    cancelled = cancel_scoped_run(simulation_run(DONE, RUNNING, PENDING), AT)

    assert cancelled.state is RunState.CANCELLED
    assert by_slot(cancelled) == [[DONE], [FAILED], [CANCELLED]]
    assert [item.failure_code for item in cancelled.steps] == [None, RUN_CANCELLED, None]


HUBS_KEY = "hubs-key-1"


def timing(
    slot_id: str,
    minutes: tuple[int, ...] = (1, 2, 3, 4),
    states: tuple[StepState, ...] = (DONE, DONE, DONE, DONE),
    start: int = 0,
    hubs_key: str = HUBS_KEY,
    names: tuple[StepName, ...] = DAY_SLOT_STEPS,
) -> SlotTiming:
    """A slot whose steps run one after the other from `start` (seconds after T0), each the
    given number of minutes."""
    steps = []
    at = start
    for name, state, length in zip(names, states, minutes, strict=True):
        steps.append(StepTiming(name, state, later(at), later(at + length * 60)))
        at += length * 60
    return SlotTiming("run-1", slot_id, hubs_key, tuple(steps))


def test_the_last_slot_duration_is_the_sum_of_the_four_steps_of_the_latest_slot() -> None:
    earlier = timing("A.0800", (1, 1, 1, 1))
    latest = timing("A.0900", (2, 3, 4, 5), start=600)

    assert last_slot_duration([latest, earlier], HUBS_KEY) == 14 * 60


def test_a_slot_with_a_kept_step_is_never_measured() -> None:
    measured = timing("A.0800", (1, 1, 1, 1))
    kept = timing("B.0900", states=(KEPT, DONE, DONE, DONE), start=600)

    assert last_slot_duration([measured, kept], HUBS_KEY) == 4 * 60


def test_a_slot_of_another_hubs_artefact_is_never_measured() -> None:
    measured = timing("A.0800", (1, 1, 1, 1))
    other = timing("B.0900", start=600, hubs_key="hubs-key-2")

    assert last_slot_duration([measured, other], HUBS_KEY) == 4 * 60


def test_a_slot_not_done_is_never_measured() -> None:
    failed = timing("A.0800", states=(DONE, DONE, FAILED, CANCELLED))
    running = timing("A.0900", states=(DONE, DONE, DONE, RUNNING), start=600)

    assert last_slot_duration([failed, running], HUBS_KEY) is None


def test_a_two_step_or_one_step_slot_is_never_measured() -> None:
    migrated = timing("A.0830", (1, 1), (DONE, DONE), names=(PRICING, SIMULATION))
    simulation = timing("B.0830", (1,), (DONE,), names=(SIMULATION,))

    assert last_slot_duration([migrated, simulation], HUBS_KEY) is None


def test_there_is_no_last_slot_duration_before_the_first_slot() -> None:
    assert last_slot_duration([], HUBS_KEY) is None
