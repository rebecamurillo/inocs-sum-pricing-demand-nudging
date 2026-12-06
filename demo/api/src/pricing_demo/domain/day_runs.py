"""The day run: the steps a pricing run queues for its slots, and the state of each slot read
from its steps (ARCHITECTURE.md § 4.1, § 4.5). Pure: no I/O."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from pricing_demo.domain.pricing_versions import Slot
from pricing_demo.domain.runs import FINISHED_STATES, RunState, RunStep, StepName, StepState

# The four steps of one slot of a day run, in the order they run.
DAY_SLOT_STEPS = (
    StepName.ROUTES,
    StepName.TRAVELLERS_AND_BIKES,
    StepName.PRICING_MODEL,
    StepName.TRAVELLER_SIMULATION,
)

SlotStateName = Literal["waiting", "running", "done", "failed", "not_run"]


def plan_day_run(slots: Sequence[Slot]) -> tuple[RunStep, ...]:
    """Four steps per slot, the slots in time order: the slot at index i has the positions
    4i+1 … 4i+4. Every step is queued pending with no input key: the worker computes it."""
    ordered = sorted(slots, key=lambda item: item.time)
    return tuple(
        RunStep(position=index * len(DAY_SLOT_STEPS) + offset, step=step, slot=slot.id)
        for index, slot in enumerate(ordered)
        for offset, step in enumerate(DAY_SLOT_STEPS, start=1)
    )


@dataclass(frozen=True)
class SlotState:
    state: SlotStateName
    # The step the slot is in; None in every state but `running`.
    current_step: StepName | None = None


def slot_state(steps: Sequence[RunStep], run_state: RunState) -> SlotState:
    """The state of one slot from the steps the run planned for it, the rules in this order:
    a failed step; every step done or kept; a cancelled step; an ended run with a pending
    step; a running run with a running step or between two steps; otherwise waiting. It counts
    the steps it is given, never a fixed number."""
    states = [item.state for item in steps]
    if StepState.FAILED in states:
        return SlotState("failed")
    if states and all(state in (StepState.DONE, StepState.KEPT) for state in states):
        return SlotState("done")
    if StepState.CANCELLED in states:
        return SlotState("not_run")
    if run_state in FINISHED_STATES and StepState.PENDING in states:
        return SlotState("failed")
    if run_state is RunState.RUNNING:
        running = next((item for item in steps if item.state is StepState.RUNNING), None)
        if running is not None:
            return SlotState("running", running.step)
        started = any(state in (StepState.DONE, StepState.KEPT) for state in states)
        pending = next((item for item in steps if item.state is StepState.PENDING), None)
        if started and pending is not None:
            return SlotState("running", pending.step)
    return SlotState("waiting")
