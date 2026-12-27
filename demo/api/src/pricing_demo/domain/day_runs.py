"""The day run: the steps a pricing run queues for its slots, the state of each slot read
from its steps, and the rules by which a failed slot does not fail the day (ARCHITECTURE.md
§ 4.1, § 4.4, § 4.5). Pure: no I/O."""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, Literal

from pricing_demo.domain.runs import (
    FINISHED_STATES,
    InvalidRunTransition,
    Run,
    RunFailure,
    RunState,
    RunStep,
    StepName,
    StepState,
    cancel,
    cancel_queued,
    fail,
    succeed,
    transition_step,
    was_claimed,
)

if TYPE_CHECKING:
    # Read for its type only: `pricing_versions` reaches `failure_codes`, which reads the run
    # recovery, which reads this module.
    from pricing_demo.domain.pricing_versions import Slot

# The four steps of one slot of a day run, in the order they run.
DAY_SLOT_STEPS = (
    StepName.ROUTES,
    StepName.TRAVELLERS_AND_BIKES,
    StepName.PRICING_MODEL,
    StepName.TRAVELLER_SIMULATION,
)

SlotStateName = Literal["waiting", "running", "done", "failed", "not_run"]


def plan_day_run(slots: "Sequence[Slot]") -> tuple[RunStep, ...]:
    """Four steps per slot, the slots in time order: the slot at index i has the positions
    4i+1 … 4i+4. Every step is queued pending with no input key: the worker computes it."""
    ordered = sorted(slots, key=lambda item: item.time)
    return tuple(
        RunStep(position=index * len(DAY_SLOT_STEPS) + offset, step=step, slot=slot.id)
        for index, slot in enumerate(ordered)
        for offset, step in enumerate(DAY_SLOT_STEPS, start=1)
    )


def not_priced(slots: "Sequence[Slot]", priced: Collection[str]) -> tuple["Slot", ...]:
    """The slots a run of scope `slots` runs again: every slot whose id is not in `priced`
    (failed, or not run because the run stopped), in time order."""
    return tuple(sorted((item for item in slots if item.id not in priced), key=lambda s: s.time))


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


# The codes of a failed slot (T-3): what S-2 tells a person, coarser than the step's own code,
# which the failed step keeps.
TRIP_PLANNER_FAILURES = "trip_planner_failures"
SOLVER_NO_SOLUTION = "solver_no_solution"
STOPPED = "stopped"
DATE_NOT_SERVED = "date_not_served"
GRAPH_CHANGED = "graph_changed"
BASELINE_MISSING = "baseline_missing"
# A slot of a `chained-stock` version whose previous slot left no end stock (story p1-3).
PREVIOUS_SLOT_MISSING = "previous_slot_missing"
SLOT_FAILURE_CODES = (
    TRIP_PLANNER_FAILURES,
    SOLVER_NO_SOLUTION,
    STOPPED,
    DATE_NOT_SERVED,
    GRAPH_CHANGED,
    BASELINE_MISSING,
    PREVIOUS_SLOT_MISSING,
)

# The step code and reason of the one step a honoured cancel stops.
RUN_CANCELLED = "run_cancelled"
RUN_STOPPED_REASON = "the run stopped"

# The step codes that keep a slot code of their own; every other code, and none, is `stopped`.
# Written out here: `failure_codes` depends on the run recovery, which depends on this module.
_SLOT_CODE_OF_STEP_CODE: Mapping[str, str] = {
    "trip_planner_unreachable": TRIP_PLANNER_FAILURES,
    "no_public_transport": TRIP_PLANNER_FAILURES,
    "timetable_mismatch": TRIP_PLANNER_FAILURES,
    "solver_no_solution": SOLVER_NO_SOLUTION,
    "baseline_missing": BASELINE_MISSING,
    "graph_changed": GRAPH_CHANGED,
    "previous_slot_missing": PREVIOUS_SLOT_MISSING,
}

# The slot codes whose reason names a number of hub pairs.
_HUB_PAIR_CODES = frozenset({TRIP_PLANNER_FAILURES, BASELINE_MISSING})
_ENDED_STEP_STATES = frozenset(
    {StepState.DONE, StepState.KEPT, StepState.FAILED, StepState.CANCELLED}
)


def slot_failure_code(step_code: str | None) -> str:
    """The slot code of a failed step's code; a step failed with no stored code is `stopped`."""
    if step_code is None:
        return STOPPED
    return _SLOT_CODE_OF_STEP_CODE.get(step_code, STOPPED)


@dataclass(frozen=True)
class SlotFailure:
    """Why a slot failed, read from its failed step: never stored on the slot."""

    step: str
    code: str
    reason: str
    # The number of hub pairs the reason names (`trip_planner_failures`, `baseline_missing`).
    hub_pairs: int | None = None


@dataclass(frozen=True)
class SlotCounts:
    done: int
    failed: int
    total: int


def slot_groups(steps: Sequence[RunStep]) -> list[list[RunStep]]:
    """The steps of each slot, in position order, the slots in the order of their first step."""
    grouped: dict[str | None, list[RunStep]] = {}
    for item in sorted(steps, key=lambda step: step.position):
        grouped.setdefault(item.slot, []).append(item)
    return list(grouped.values())


def slot_failure(
    steps: Sequence[RunStep], run_state: RunState, run_failure: RunFailure | None
) -> SlotFailure | None:
    """The failure of one slot: its failed step's name, slot code and reason; for a slot that
    failed by rule 3a (a run that gave up between two steps before failed steps were marked),
    the run's stored failure, its step else the first pending step. None for a slot that did
    not fail."""
    ordered = sorted(steps, key=lambda step: step.position)
    failed = next((item for item in ordered if item.state is StepState.FAILED), None)
    if failed is not None:
        code = slot_failure_code(failed.failure_code)
        return SlotFailure(failed.step.value, code, failed.reason or "", _hub_pairs(code, failed))
    if slot_state(ordered, run_state).state != "failed":
        return None
    pending = next(item for item in ordered if item.state is StepState.PENDING)
    if run_failure is None:
        return SlotFailure(pending.step.value, STOPPED, RUN_STOPPED_REASON)
    return SlotFailure(
        run_failure.step or pending.step.value,
        slot_failure_code(run_failure.code),
        run_failure.reason,
    )


def _hub_pairs(code: str, step: RunStep) -> int | None:
    found = step.counts.get("hub_pairs")
    if code in _HUB_PAIR_CODES and isinstance(found, int) and not isinstance(found, bool):
        return found
    return None


def slot_counts(run: Run) -> SlotCounts:
    """How many of the run's slots are done and failed, read from its steps that name a
    slot."""
    groups = slot_groups([item for item in run.steps if item.slot is not None])
    states = [slot_state(group, run.state).state for group in groups]
    return SlotCounts(states.count("done"), states.count("failed"), len(states))


def fail_slot(
    run: Run,
    position: int,
    code: str,
    reason: str,
    counts: Mapping[str, Any],
    at: datetime,
) -> Run:
    """The running step at `position` failed: it keeps its code, reason and counts, the other
    pending steps of its slot are cancelled, and the run goes on with the next slot."""
    target = next(item for item in run.steps if item.position == position)
    steps = tuple(
        replace(
            transition_step(item, StepState.FAILED, at),
            failure_code=code,
            reason=reason,
            counts=dict(counts),
        )
        if item.position == position
        else replace(item, state=StepState.CANCELLED)
        if item.slot == target.slot and item.state is StepState.PENDING
        else item
        for item in run.steps
    )
    return replace(run, steps=steps)


def finish_day_run(run: Run, at: datetime) -> Run:
    """End a running run whose steps have all ended: `succeeded` when a slot is done, else
    `failed` with the first failed slot's step, slot code and reason. Never `cancelled`: a
    honoured cancel ends the run through `cancel_scoped_run`. A run that is not running, or
    still has a step to run, is returned as it is."""
    if run.state is not RunState.RUNNING:
        return run
    if any(item.state not in _ENDED_STEP_STATES for item in run.steps):
        return run
    groups = slot_groups(run.steps)
    if any(slot_state(group, run.state).state == "done" for group in groups):
        return succeed(run, at)
    for group in groups:
        found = slot_failure(group, run.state, run.failure)
        if found is not None:
            return fail(run, at, RunFailure(found.step, found.code, found.reason))
    return fail(run, at, RunFailure(None, STOPPED, RUN_STOPPED_REASON))


def _stop_one_step(run: Run, at: datetime, code: str, reason: str) -> tuple[RunStep, ...]:
    """Exactly one step fails with `code`: the running one, else the first pending step of the
    first slot not ended (never begun: no start time, its end the time of the stop); every
    other pending step is cancelled; the ended steps stay as they are. No step is marked when
    none is running or pending."""
    ordered = sorted(run.steps, key=lambda item: item.position)
    target = next((item for item in ordered if item.state is StepState.RUNNING), None)
    if target is None:
        target = next((item for item in ordered if item.state is StepState.PENDING), None)

    def changed(item: RunStep) -> RunStep:
        if target is not None and item.position == target.position:
            if item.state is StepState.RUNNING:
                stopped = transition_step(item, StepState.FAILED, at)
            else:
                # A pending step has no move to failed: it is set, as S-2 shows step times.
                stopped = replace(item, state=StepState.FAILED, started_at=None, finished_at=at)
            return replace(stopped, failure_code=code, reason=reason)
        if item.state is StepState.PENDING:
            return replace(item, state=StepState.CANCELLED)
        if item.state is StepState.RUNNING:
            return transition_step(item, StepState.CANCELLED, at)  # pragma: no cover - one runs
        return item

    return tuple(changed(item) for item in run.steps)


def cancel_scoped_run(run: Run, at: datetime) -> Run:
    """Honour a cancel of a pricing run with a scope (X-12): one step is stopped with
    `run_cancelled` (its slot fails `stopped`), the other pending steps are cancelled, the run
    ends `cancelled` whatever its slots. A queued run never claimed keeps the built rule: every
    step cancelled, none stopped."""
    if run.state is RunState.QUEUED and not was_claimed(run):
        return cancel_queued(run, at)
    if run.state not in (RunState.QUEUED, RunState.RUNNING):
        raise InvalidRunTransition(f"A {run.state.value} run cannot be cancelled.")
    return replace(
        cancel(run, at), steps=_stop_one_step(run, at, RUN_CANCELLED, RUN_STOPPED_REASON)
    )


def give_up_scoped_run(run: Run, at: datetime, code: str, reason: str) -> Run:
    """The recovery gives up a pricing run with a scope: one step fails with `code` and
    `reason` (the running one, else the first pending step of the first slot not ended), its
    slot `stopped`, the other pending steps cancelled; the run then ends by its slots."""
    if run.state is not RunState.RUNNING:
        raise InvalidRunTransition(f"A {run.state.value} run is not a running run.")
    return finish_day_run(replace(run, steps=_stop_one_step(run, at, code, reason)), at)


def unserved_date_reason(day: date) -> str:
    return f"The trip planner could not serve {day.isoformat()} when the run started."


def fail_unserved_day(run: Run, day: date, at: datetime) -> Run:
    """A day run whose date the trip planner does not serve fails before any slot: every
    pending step cancelled, the failure on the routes step with `date_not_served`."""
    steps = tuple(
        replace(item, state=StepState.CANCELLED) if item.state is StepState.PENDING else item
        for item in run.steps
    )
    failure = RunFailure(StepName.ROUTES.value, DATE_NOT_SERVED, unserved_date_reason(day))
    return replace(fail(run, at, failure), steps=steps)


@dataclass(frozen=True)
class StepTiming:
    step: StepName
    state: StepState
    started_at: datetime | None
    finished_at: datetime | None


@dataclass(frozen=True)
class SlotTiming:
    """The steps one pricing run planned for one slot, with their times, and the hubs artefact
    of the instance version the slot's pricing version is built on."""

    run_id: str
    slot_id: str
    hubs_key: str
    steps: tuple[StepTiming, ...]


def _measured(slot: SlotTiming) -> tuple[datetime, float] | None:
    """When the slot's last step ended and the seconds its four steps took, when it has
    exactly the four day-run steps and each ran and ended `done`; else None."""
    if tuple(item.step for item in slot.steps) != DAY_SLOT_STEPS:
        return None
    total = 0.0
    ended: datetime | None = None
    for item in slot.steps:
        if item.state is not StepState.DONE:
            return None
        if item.started_at is None or item.finished_at is None:
            return None
        total += (item.finished_at - item.started_at).total_seconds()
        ended = item.finished_at
    return None if ended is None else (ended, total)


def last_slot_duration(slot_timings: Sequence[SlotTiming], hubs_key: str) -> float | None:
    """Seconds the most recent slot on the same hubs artefact took (ARCHITECTURE.md § 4.5): the
    sum of its four step durations, most recent by its `traveller_simulation` step's end. A slot
    with a step `kept` or not done, or without the four steps (a migrated run's two, a
    simulation run's one), is never counted. None before the first."""
    best: tuple[datetime, float] | None = None
    for slot in slot_timings:
        if slot.hubs_key != hubs_key:
            continue
        measured = _measured(slot)
        if measured is not None and (best is None or measured[0] > best[0]):
            best = measured
    return None if best is None else best[1]
