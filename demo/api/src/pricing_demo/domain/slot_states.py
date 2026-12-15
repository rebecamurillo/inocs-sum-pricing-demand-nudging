"""The state of each slot of a pricing version, merged across its runs, and what makes a slot
priced (ARCHITECTURE.md § 3.3, § 4.1). Pure: no I/O.

Every reader of "claimed", "the version's day run" and "touched" calls `was_claimed`: a run
cancelled while queued and never claimed ran nothing, so it is no day run and touched no slot.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from typing import Literal

# `pricing_versions` is not imported: it reaches `failure_codes`, which reads the run recovery,
# which reads `day_runs` (the cycle `day_runs.py` notes).
from pricing_demo.domain.day_runs import (
    SlotFailure,
    SlotStateName,
    slot_failure,
    slot_state,
)
from pricing_demo.domain.runs import (
    FINISHED_STATES,
    Run,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    was_claimed,
)

# The two price schemes a slot is simulated under.
MODEL_PRICES = "model_prices"
FLAT = "flat"
_ACTIVE_STATES = frozenset({RunState.QUEUED, RunState.RUNNING})


@dataclass(frozen=True)
class SlotSimulation:
    """One stored simulation of a slot: its scheme and the rule it ran under."""

    price_scheme: str
    rule_id: str
    rule_version: int


def is_priced(has_solution: bool, simulations: Iterable[SlotSimulation]) -> bool:
    """A slot is priced when its solve has a solution and both schemes are simulated under one
    same rule, of any rule version (X-6): a change of the current rule never unprices it."""
    if not has_solution:
        return False
    schemes: dict[tuple[str, int], set[str]] = {}
    for item in simulations:
        schemes.setdefault((item.rule_id, item.rule_version), set()).add(item.price_scheme)
    return any({MODEL_PRICES, FLAT} <= found for found in schemes.values())


def _latest(runs: Iterable[Run]) -> Run | None:
    return max(runs, key=lambda run: (run.queued_at, run.id), default=None)


def day_run_of(runs: Iterable[Run]) -> Run | None:
    """The version's day run: its latest pricing run of scope `day` that a worker claimed or
    that is still queued. A day run cancelled while queued and never claimed is none."""
    return _latest(
        run
        for run in runs
        if run.kind is RunKind.PRICING
        and run.scope is RunScope.DAY
        and (was_claimed(run) or run.state is RunState.QUEUED)
    )


def _steps_of(run: Run, slot_id: str) -> list[RunStep]:
    return sorted(
        (item for item in run.steps if item.slot == slot_id), key=lambda item: item.position
    )


def touched(run: Run, slot_id: str) -> bool:
    """An ended run touched a slot when it planned steps for it and a worker claimed it."""
    return (
        run.state in FINISHED_STATES
        and was_claimed(run)
        and any(item.slot == slot_id for item in run.steps)
    )


def priced_by(slot_id: str, runs: Iterable[Run]) -> Run | None:
    """The run a priced slot's result comes from: the latest ended pricing run that a worker
    claimed and in which every step of the slot is done or kept; None when no run did. A
    simulation run, an active run and a run whose slot failed or stopped are never it."""
    return _latest(
        run
        for run in runs
        if run.kind is RunKind.PRICING
        and touched(run, slot_id)
        and slot_state(_steps_of(run, slot_id), run.state).state == "done"
    )


AgainState = Literal["waiting", "running"]


def again_state(slot_id: str, runs: Iterable[Run]) -> AgainState | None:
    """Whether the slot is running again, from the latest queued or running pricing run that
    runs slots of an ended day again: one of scope `slot` on this slot is `waiting` while
    queued and `running` while running; one of scope `slots` that planned this slot is
    `waiting` until the slot's steps start and `running` while they run, and gives None once
    the slot has ended in it (its result or its failure then reads as for any ended slot).
    None without such a run."""
    latest = _latest(
        run
        for run in runs
        if run.kind is RunKind.PRICING
        and run.state in _ACTIVE_STATES
        and (
            (run.scope is RunScope.SLOT and run.slot == slot_id)
            or (run.scope is RunScope.SLOTS and any(item.slot == slot_id for item in run.steps))
        )
    )
    if latest is None:
        return None
    if latest.scope is RunScope.SLOT:
        return "waiting" if latest.state is RunState.QUEUED else "running"
    found = slot_state(_steps_of(latest, slot_id), latest.state).state
    if found == "waiting":
        return "waiting"
    if found == "running":
        return "running"
    return None


@dataclass(frozen=True)
class MergedSlot:
    """A slot's state across the version's pricing runs."""

    slot_id: str
    state: SlotStateName
    priced: bool
    # The step the slot is in while `running`; None otherwise.
    current_step: StepName | None
    # The run the state comes from; None for a slot no run touched.
    run_id: str | None
    failure: SlotFailure | None


def merged_slot_state(slot_id: str, runs: Iterable[Run], priced: bool) -> MergedSlot:
    """The slot's state, the rules in this order (pricing runs only; a simulation run never
    changes it): its state in the active run that planned it; `done` when priced; else from
    the latest ended run that touched it, `failed` with that run's failure or `not_run`; a
    slot no run touched is `not_run`."""
    pricing = [run for run in runs if run.kind is RunKind.PRICING]
    active = _latest(
        run
        for run in pricing
        if run.state in _ACTIVE_STATES and any(item.slot == slot_id for item in run.steps)
    )
    if active is not None:
        steps = _steps_of(active, slot_id)
        found = slot_state(steps, active.state)
        return MergedSlot(
            slot_id,
            found.state,
            priced,
            found.current_step,
            active.id,
            slot_failure(steps, active.state, active.failure),
        )
    latest = _latest(run for run in pricing if touched(run, slot_id))
    if priced:
        return MergedSlot(slot_id, "done", True, None, latest.id if latest else None, None)
    if latest is None:
        return MergedSlot(slot_id, "not_run", False, None, None, None)
    steps = _steps_of(latest, slot_id)
    if slot_state(steps, latest.state).state == "failed":
        return MergedSlot(
            slot_id,
            "failed",
            False,
            None,
            latest.id,
            slot_failure(steps, latest.state, latest.failure),
        )
    return MergedSlot(slot_id, "not_run", False, None, latest.id, None)


def merged_slots(
    slots: Sequence[str], runs: Iterable[Run], priced: Collection[str]
) -> tuple[MergedSlot, ...]:
    """`merged_slot_state` of each slot id, in the order given."""
    found = list(runs)
    return tuple(merged_slot_state(item, found, item in priced) for item in slots)
