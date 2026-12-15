from pricing_demo.domain.day_runs import (
    RUN_CANCELLED,
    RUN_STOPPED_REASON,
    STOPPED,
    cancel_scoped_run,
    not_priced,
    plan_day_run,
)
from pricing_demo.domain.pricing_versions import Slot
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    StepState,
    requeue_after_interruption,
)
from pricing_demo.domain.slot_states import (
    SlotSimulation,
    again_state,
    day_run_of,
    is_priced,
    merged_slot_state,
    merged_slots,
    priced_by,
    touched,
)
from tests.support.runs import T0, later, make_run

VERSION = "g.v1.A"
S0900 = f"{VERSION}.0900"
S1000 = f"{VERSION}.1000"


def _slots(*times: str) -> list[Slot]:
    return [
        Slot(f"{VERSION}.{time}", time, 100, index == len(times) - 1)
        for index, time in enumerate(times)
    ]


def _with(
    steps: tuple[RunStep, ...], slot: str, *states: StepState, code: str | None = None
) -> tuple[RunStep, ...]:
    """The steps of `slot` set to `states` in order; a failed one carries `code`."""
    own = [item for item in steps if item.slot == slot]
    changed = {}
    for item, state in zip(own, states, strict=False):
        changed[item.position] = RunStep(
            position=item.position,
            step=item.step,
            state=state,
            slot=item.slot,
            started_at=T0 if state is not StepState.PENDING else None,
            failure_code=code if state is StepState.FAILED else None,
            reason="why" if state is StepState.FAILED else None,
        )
    return tuple(changed.get(item.position, item) for item in steps)


DONE4 = (StepState.DONE,) * 4
FAILED_AT_MODEL = (StepState.DONE, StepState.DONE, StepState.FAILED, StepState.CANCELLED)


def day_run(
    run_id: str, state: RunState, at: int, steps: tuple[RunStep, ...], **fields: object
) -> Run:
    claimed: dict[str, object] = {} if state is RunState.QUEUED else {"started_at": later(at)}
    return make_run(
        run_id,
        kind=RunKind.PRICING,
        subject_id=VERSION,
        state=state,
        queued_at=later(at),
        steps=steps,
        **{**claimed, **fields},
    )


def slot_rerun(
    run_id: str,
    state: RunState,
    at: int,
    slot: str,
    *states: StepState,
    code: str | None = None,
    **fields: object,
) -> Run:
    time = slot.rsplit(".", 1)[-1]
    steps = _with(plan_day_run(_slots(time)), slot, *states, code=code)
    return day_run(run_id, state, at, steps, scope=RunScope.SLOT, slot=slot, **fields)


def test_a_slot_with_a_solution_and_both_schemes_under_one_rule_is_priced() -> None:
    both = [
        SlotSimulation("model_prices", "balanced-score", 1),
        SlotSimulation("flat", "balanced-score", 1),
    ]

    assert is_priced(True, both)
    assert not is_priced(False, both)


def test_a_slot_simulated_only_under_an_earlier_rule_is_priced() -> None:
    earlier = [
        SlotSimulation("model_prices", "balanced-score", 1),
        SlotSimulation("flat", "balanced-score", 1),
    ]
    current = [SlotSimulation("model_prices", "balanced-score", 2)]

    assert is_priced(True, earlier + current)


def test_a_slot_with_one_simulation_or_its_schemes_under_two_rules_is_not_priced() -> None:
    assert not is_priced(True, [SlotSimulation("model_prices", "balanced-score", 1)])
    assert not is_priced(
        True,
        [
            SlotSimulation("model_prices", "balanced-score", 1),
            SlotSimulation("flat", "balanced-score", 2),
        ],
    )
    assert not is_priced(True, [])


def test_the_day_run_is_the_latest_claimed_or_queued_pricing_run_of_the_day() -> None:
    steps = plan_day_run(_slots("0900"))
    failed = day_run("d1", RunState.FAILED, 1, steps)
    rerun = slot_rerun("s1", RunState.SUCCEEDED, 2, S0900, *DONE4)
    simulation = make_run(
        "sim",
        kind=RunKind.SIMULATION,
        subject_id=VERSION,
        state=RunState.QUEUED,
        queued_at=later(3),
    )
    never_claimed = day_run("d0", RunState.CANCELLED, 0, steps)
    never_claimed_late = day_run("d2", RunState.CANCELLED, 4, steps, started_at=None)

    assert day_run_of([never_claimed, failed, rerun, simulation, never_claimed_late]) == failed
    assert day_run_of([never_claimed_late]) is None
    assert day_run_of([day_run("q", RunState.QUEUED, 5, steps)]) is not None


def test_a_run_queued_again_after_a_restart_and_cancelled_stays_the_day_run() -> None:
    steps = _with(plan_day_run(_slots("0900")), S0900, StepState.DONE, StepState.RUNNING)
    running = day_run("d1", RunState.RUNNING, 1, steps)
    requeued = requeue_after_interruption(running)
    cancelled = cancel_scoped_run(requeued, later(5))

    assert (cancelled.started_at, cancelled.attempt) == (None, 2)
    assert day_run_of([cancelled]) == cancelled
    assert touched(cancelled, S0900)


def test_a_run_cancelled_while_queued_and_never_claimed_touched_no_slot() -> None:
    queued = day_run("d1", RunState.QUEUED, 1, plan_day_run(_slots("0900")))
    cancelled = cancel_scoped_run(queued, later(2))

    assert not touched(cancelled, S0900)
    assert not touched(queued, S0900)


def test_a_slot_no_run_touched_is_not_run() -> None:
    found = merged_slot_state(S0900, [], False)

    assert (found.state, found.priced, found.run_id, found.failure) == (
        "not_run",
        False,
        None,
        None,
    )


def test_a_later_success_supersedes_a_failure() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    again = slot_rerun("s1", RunState.SUCCEEDED, 2, S0900, *DONE4)

    found = merged_slot_state(S0900, [first, again], True)

    assert (found.state, found.priced, found.run_id, found.failure) == ("done", True, "s1", None)


def test_a_failed_slot_reads_the_failure_of_the_latest_run_that_touched_it() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )

    found = merged_slot_state(S0900, [first], False)

    assert (found.state, found.run_id) == ("failed", "d1")
    assert found.failure is not None
    assert (found.failure.step, found.failure.code) == ("pricing_model", "solver_no_solution")


def test_a_rerun_that_fails_replaces_the_earlier_failure() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    again = slot_rerun(
        "s1",
        RunState.FAILED,
        2,
        S0900,
        StepState.FAILED,
        StepState.CANCELLED,
        StepState.CANCELLED,
        StepState.CANCELLED,
        code="graph_changed",
    )

    found = merged_slot_state(S0900, [first, again], False)

    assert (found.state, found.run_id) == ("failed", "s1")
    assert found.failure is not None
    assert (found.failure.step, found.failure.code) == ("routes", "graph_changed")


def test_a_rerun_cancelled_while_running_replaces_the_failure_with_stopped() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    running = slot_rerun("s1", RunState.RUNNING, 2, S0900, StepState.DONE, StepState.RUNNING)
    cancelled = cancel_scoped_run(running, later(3))

    found = merged_slot_state(S0900, [first, cancelled], False)

    assert (found.state, found.run_id) == ("failed", "s1")
    assert found.failure is not None
    assert (found.failure.step, found.failure.code, found.failure.reason) == (
        "travellers_and_bikes",
        STOPPED,
        RUN_STOPPED_REASON,
    )
    stopped = next(item for item in cancelled.steps if item.state is StepState.FAILED)
    assert stopped.failure_code == RUN_CANCELLED


def test_a_rerun_cancelled_while_queued_and_never_claimed_keeps_the_earlier_failure() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    cancelled = cancel_scoped_run(slot_rerun("s1", RunState.QUEUED, 2, S0900), later(3))

    found = merged_slot_state(S0900, [first, cancelled], False)

    assert (found.state, found.run_id) == ("failed", "d1")
    assert found.failure is not None
    assert found.failure.code == "solver_no_solution"


def test_a_rerun_queued_again_after_a_restart_and_cancelled_reads_stopped() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    running = slot_rerun("s1", RunState.RUNNING, 2, S0900, StepState.DONE, StepState.RUNNING)
    cancelled = cancel_scoped_run(requeue_after_interruption(running), later(4))

    found = merged_slot_state(S0900, [first, cancelled], False)

    assert (found.state, found.run_id) == ("failed", "s1")
    assert found.failure is not None
    assert found.failure.code == STOPPED


def test_a_queued_rerun_reads_waiting_then_running() -> None:
    first = day_run(
        "d1",
        RunState.FAILED,
        1,
        _with(plan_day_run(_slots("0900")), S0900, *FAILED_AT_MODEL, code="solver_no_solution"),
    )
    queued = slot_rerun("s1", RunState.QUEUED, 2, S0900)

    waiting = merged_slot_state(S0900, [first, queued], False)
    running = merged_slot_state(
        S0900,
        [first, slot_rerun("s1", RunState.RUNNING, 2, S0900, StepState.DONE, StepState.RUNNING)],
        False,
    )

    assert (waiting.state, waiting.run_id, waiting.failure) == ("waiting", "s1", None)
    assert (running.state, running.current_step) == ("running", StepName.TRAVELLERS_AND_BIKES)


def test_a_simulation_run_never_changes_a_slot() -> None:
    first = day_run("d1", RunState.SUCCEEDED, 1, _with(plan_day_run(_slots("0900")), S0900, *DONE4))
    sim_steps = _with(plan_day_run(_slots("0900")), S0900, StepState.RUNNING)
    active = make_run(
        "sim",
        kind=RunKind.SIMULATION,
        subject_id=VERSION,
        state=RunState.RUNNING,
        queued_at=later(2),
        started_at=later(2),
        steps=sim_steps,
    )
    failed = make_run(
        "sim2",
        kind=RunKind.SIMULATION,
        subject_id=VERSION,
        state=RunState.FAILED,
        queued_at=later(3),
        started_at=later(3),
        steps=_with(plan_day_run(_slots("0900")), S0900, StepState.FAILED, code="x"),
    )

    found = merged_slot_state(S0900, [first, active, failed], True)

    assert (found.state, found.priced, found.failure, found.run_id) == ("done", True, None, "d1")


def test_the_merged_slots_come_in_the_order_given() -> None:
    steps = _with(plan_day_run(_slots("0900", "1000")), S0900, *DONE4)
    steps = _with(steps, S1000, *FAILED_AT_MODEL, code="solver_no_solution")
    run = day_run("d1", RunState.SUCCEEDED, 1, steps)

    found = merged_slots([S0900, S1000], [run], {S0900})

    assert [(item.slot_id, item.state, item.priced) for item in found] == [
        (S0900, "done", True),
        (S1000, "failed", False),
    ]


def test_a_slot_is_priced_by_the_latest_ended_run_in_which_its_steps_all_ended_done() -> None:
    steps = _with(plan_day_run(_slots("0900", "1000")), S0900, *DONE4)
    steps = _with(steps, S1000, *FAILED_AT_MODEL, code="solver_no_solution")
    first = day_run("d1", RunState.SUCCEEDED, 1, steps)
    again = slot_rerun(
        "s1",
        RunState.SUCCEEDED,
        2,
        S1000,
        StepState.KEPT,
        StepState.KEPT,
        StepState.DONE,
        StepState.DONE,
    )

    assert priced_by(S0900, [first, again]) == first
    assert priced_by(S1000, [first, again]) == again
    assert priced_by(S1000, [first]) is None


def test_no_active_failed_cancelled_or_simulation_run_prices_a_slot() -> None:
    first = day_run("d1", RunState.SUCCEEDED, 1, _with(plan_day_run(_slots("0900")), S0900, *DONE4))
    queued = slot_rerun("s1", RunState.QUEUED, 2, S0900)
    running = slot_rerun("s2", RunState.RUNNING, 3, S0900, StepState.KEPT, StepState.RUNNING)
    failed = slot_rerun(
        "s3", RunState.FAILED, 4, S0900, StepState.FAILED, StepState.CANCELLED, code="x"
    )
    stopped = cancel_scoped_run(
        slot_rerun("s4", RunState.RUNNING, 5, S0900, StepState.DONE, StepState.RUNNING), later(6)
    )
    simulation = make_run(
        "sim",
        kind=RunKind.SIMULATION,
        subject_id=VERSION,
        state=RunState.SUCCEEDED,
        queued_at=later(7),
        started_at=later(7),
        steps=_with(plan_day_run(_slots("0900")), S0900, *DONE4),
    )

    assert priced_by(S0900, [first, queued, running, failed, stopped, simulation]) == first


def test_a_day_run_cancelled_after_a_slot_ended_priced_that_slot() -> None:
    steps = _with(plan_day_run(_slots("0900", "1000")), S0900, *DONE4)
    steps = _with(steps, S1000, StepState.DONE, StepState.RUNNING)
    cancelled = cancel_scoped_run(day_run("d1", RunState.RUNNING, 1, steps), later(2))

    assert cancelled.state is RunState.CANCELLED
    assert priced_by(S0900, [cancelled]) == cancelled
    assert priced_by(S1000, [cancelled]) is None


def test_the_slots_run_again_are_every_slot_not_priced_in_time_order() -> None:
    slots = _slots("1000", "0800", "0900")

    assert [item.time for item in not_priced(slots, frozenset({S0900}))] == ["0800", "1000"]
    assert not_priced(slots, frozenset(item.id for item in slots)) == ()


def _slots_run(state: RunState, steps: tuple[RunStep, ...]) -> Run:
    return make_run(
        "slots",
        kind=RunKind.PRICING,
        subject_id=VERSION,
        state=state,
        queued_at=later(60),
        started_at=None if state is RunState.QUEUED else later(60),
        scope=RunScope.SLOTS,
        steps=steps,
    )


def test_a_slot_of_a_queued_run_of_slots_is_waiting_and_a_slot_it_did_not_plan_is_none() -> None:
    run = _slots_run(RunState.QUEUED, plan_day_run(_slots("0900", "1000")))

    assert again_state(S0900, [run]) == "waiting"
    assert again_state(S1000, [run]) == "waiting"
    assert again_state(f"{VERSION}.0800", [run]) is None


def test_a_running_run_of_slots_reads_each_slot_running_waiting_or_ended() -> None:
    planned = plan_day_run(_slots("0800", "0900", "1000"))
    steps = _with(planned, f"{VERSION}.0800", StepState.FAILED, code="solver_no_solution")
    steps = _with(steps, S0900, StepState.DONE, StepState.RUNNING)
    run = _slots_run(RunState.RUNNING, steps)

    assert again_state(f"{VERSION}.0800", [run]) is None
    assert again_state(S0900, [run]) == "running"
    assert again_state(S1000, [run]) == "waiting"


def test_an_ended_run_of_slots_reads_no_slot_again() -> None:
    run = _slots_run(RunState.SUCCEEDED, plan_day_run(_slots("0900")))

    assert again_state(S0900, [run]) is None


def test_a_run_of_one_slot_reads_its_slot_from_its_own_state() -> None:
    def slot_run(state: RunState) -> Run:
        return make_run(
            "slot",
            kind=RunKind.PRICING,
            subject_id=VERSION,
            state=state,
            scope=RunScope.SLOT,
            slot=S0900,
            steps=plan_day_run(_slots("0900")),
        )

    assert again_state(S0900, [slot_run(RunState.QUEUED)]) == "waiting"
    assert again_state(S0900, [slot_run(RunState.RUNNING)]) == "running"
    assert again_state(S1000, [slot_run(RunState.RUNNING)]) is None
    # A day run never runs a slot again.
    assert (
        again_state(S0900, [make_run("day", kind=RunKind.PRICING, state=RunState.RUNNING)]) is None
    )
