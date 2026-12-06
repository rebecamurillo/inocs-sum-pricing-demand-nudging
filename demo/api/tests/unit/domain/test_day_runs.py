from itertools import product

import pytest

from pricing_demo.domain.day_runs import DAY_SLOT_STEPS, SlotState, plan_day_run, slot_state
from pricing_demo.domain.pricing_versions import Slot
from pricing_demo.domain.runs import RunState, RunStep, StepName, StepState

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
