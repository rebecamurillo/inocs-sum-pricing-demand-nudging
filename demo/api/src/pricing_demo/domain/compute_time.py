"""The compute time of a pricing version, read from the steps of its runs (ARCHITECTURE.md
§ 4.5). Pure: no I/O.

One row per (slot, run) in which a step of the slot started: every execution, a failed attempt
included with its spent time. Only a run that has ended gives rows: a queued or running run
adds nothing, so a slot running again joins the table when its run ends. "Reused" is a step
`kept`. No duration is ever computed from a null start or end. The instance version's build is
a note outside every total.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

from pricing_demo.domain.day_runs import DAY_SLOT_STEPS
from pricing_demo.domain.runs import FINISHED_STATES, Run, RunStep, StepName, StepState

CellState = Literal["done", "reused", "failed", "none"]
INSTANCE_BUILDING_STEPS = (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES)


@dataclass(frozen=True)
class ComputeCell:
    state: CellState
    seconds: float


@dataclass(frozen=True)
class ComputeRow:
    slot_id: str
    run_id: str
    cells: Mapping[StepName, ComputeCell]
    # Routes + travellers and bikes.
    instance_building: float
    # Instance building + pricing model + traveller simulation.
    total: float


@dataclass(frozen=True)
class ComputeTotals:
    """The seconds of each step, of the instance building and in all, over every row."""

    cells: Mapping[StepName, float]
    instance_building: float
    total: float
    runs: int


@dataclass(frozen=True)
class InstanceBuild:
    finished_on: date
    seconds: float


@dataclass(frozen=True)
class ComputeTime:
    rows: tuple[ComputeRow, ...]
    totals: ComputeTotals
    instance_build: InstanceBuild | None


def _seconds(step: RunStep) -> float:
    if step.started_at is None or step.finished_at is None:
        return 0.0
    return (step.finished_at - step.started_at).total_seconds()


def _cell(step: RunStep | None) -> ComputeCell:
    if step is None:
        return ComputeCell("none", 0.0)
    if step.state is StepState.DONE:
        return ComputeCell("done", _seconds(step))
    if step.state is StepState.KEPT:
        return ComputeCell("reused", 0.0)
    if step.state is StepState.FAILED:
        return ComputeCell("failed", _seconds(step))
    # Cancelled, pending, and a running step left in an ended run's record.
    return ComputeCell("none", 0.0)


def _started(step: RunStep) -> bool:
    """A kept step never runs: it goes pending → kept with no start time."""
    return step.started_at is not None or step.state is StepState.KEPT


def _row(run: Run, slot_id: str, steps: Sequence[RunStep]) -> ComputeRow:
    by_name = {item.step: item for item in steps}
    cells = {name: _cell(by_name.get(name)) for name in DAY_SLOT_STEPS}
    building = sum(cells[name].seconds for name in INSTANCE_BUILDING_STEPS)
    total = building + cells[StepName.PRICING_MODEL].seconds
    total += cells[StepName.TRAVELLER_SIMULATION].seconds
    return ComputeRow(slot_id, run.id, cells, building, total)


def _instance_build(build_run: Run | None) -> InstanceBuild | None:
    if build_run is None or build_run.finished_at is None:
        return None
    return InstanceBuild(
        build_run.finished_at.date(), sum(_seconds(item) for item in build_run.steps)
    )


def compute_time(
    runs: Iterable[Run], slot_order: Sequence[str], build_run: Run | None
) -> ComputeTime:
    """The rows of the version's ended runs (pricing of scope `day` or `slot`, and simulation)
    over the slots of `slot_order`, in slot order, then by the run's `queued_at`, then its id;
    `build_run` is the latest succeeded build run of the version's instance version."""
    position = {slot: index for index, slot in enumerate(slot_order)}
    found: list[tuple[int, Run, ComputeRow]] = []
    for run in runs:
        if run.state not in FINISHED_STATES:
            continue
        grouped: dict[str, list[RunStep]] = {}
        for item in run.steps:
            if item.slot in position:
                grouped.setdefault(item.slot, []).append(item)
        for slot_id, steps in grouped.items():
            if any(_started(item) for item in steps):
                found.append((position[slot_id], run, _row(run, slot_id, steps)))
    found.sort(key=lambda entry: (entry[0], entry[1].queued_at, entry[1].id))
    rows = tuple(row for _, _, row in found)
    totals = ComputeTotals(
        {name: sum(row.cells[name].seconds for row in rows) for name in DAY_SLOT_STEPS},
        sum(row.instance_building for row in rows),
        sum(row.total for row in rows),
        len(rows),
    )
    return ComputeTime(rows, totals, _instance_build(build_run))
