"""A slot's result follows its priced-ness (`is_priced`), never the version's latest pricing
run: a slot re-run queued, running, failed or cancelled, or a day run cancelled after a slot
ended, leaves every priced slot its result, compare and showcase (retro H2 F-1, action A-1)."""

from collections.abc import Callable
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

from pricing_demo.application.use_cases.cancel_run import CancelRun
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import SOLVER_NO_SOLUTION, cancel_scoped_run
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    ResultNotFound,
    new_draft_goals,
)
from pricing_demo.domain.runs import Run, RunState, StepName, StepState
from pricing_demo.domain.slots import ResolvedSlot
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from tests.support.builds import MANIFEST
from tests.support.pricing_runs import INSTANCE_VERSION
from tests.support.results import SLOT, ResultRig
from tests.support.runs import T0

# Two slots on the rig's served date: 08:30 is priced, 09:30 fails in the day run.
PRICED = SLOT
FAILED = "0930"
TWO_SLOTS = DraftDay(
    date(2025, 3, 10),
    PRICED,
    FAILED,
    60,
    (DraftSlot(PRICED, 100, False), DraftSlot(FAILED, 100, True)),
)


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


def fail_slot(rig: ResultRig, time: str | None) -> None:
    """The fake solver finds no solution for that slot (every slot when None)."""
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION, "slot": time}}
    )


def a_day_with_a_failed_slot(rig: ResultRig) -> tuple[str, Run]:
    """A version of two slots whose day run ended `succeeded`: 08:30 priced, 09:30 failed; the
    trip planner reported and the day run carrying its manifest hash, so 09:30 can run again."""
    version = rig.rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), TWO_SLOTS, None, T0
    ).id
    fail_slot(rig, FAILED)
    day_run = rig.run(version)
    rig.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.rig.runs.update(
        day_run.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(MANIFEST)),
    )
    return version, rig.stored(day_run.id)


def claimed(run: Run) -> Run:
    """The queued run as a worker holds it: claimed, its first step running."""
    first = min(run.steps, key=lambda item: item.position)
    return replace(
        run,
        state=RunState.RUNNING,
        started_at=T0,
        worker_id="w-1",
        steps=tuple(
            replace(item, state=StepState.RUNNING, started_at=T0) if item is first else item
            for item in run.steps
        ),
    )


def queued(rig: ResultRig, version: str) -> Run:
    return rig.rig.run_pricing_slot.execute(version, FAILED)


def running(rig: ResultRig, version: str) -> Run:
    run = queued(rig, version)
    rig.rig.runs.update(run.id, claimed)
    return rig.stored(run.id)


def failed(rig: ResultRig, version: str) -> Run:
    run = queued(rig, version)
    assert rig.process.execute() is True
    return rig.stored(run.id)


def cancelled_before_claim(rig: ResultRig, version: str) -> Run:
    run = queued(rig, version)
    CancelRun(rig.rig.runs, rig.rig.clock).execute(run.id)
    return rig.stored(run.id)


def honour_cancel(rig: ResultRig, run_id: str) -> None:
    """Ask to cancel a running run, and honour it as the worker does (`cancel_scoped_run`)."""
    CancelRun(rig.rig.runs, rig.rig.clock).execute(run_id)
    rig.rig.runs.update(run_id, lambda run: cancel_scoped_run(run, T0))


def cancelled_after_claim(rig: ResultRig, version: str) -> Run:
    run = running(rig, version)
    honour_cancel(rig, run.id)
    return rig.stored(run.id)


RERUNS: dict[str, tuple[Callable[[ResultRig, str], Run], RunState]] = {
    "queued": (queued, RunState.QUEUED),
    "running": (running, RunState.RUNNING),
    "failed": (failed, RunState.FAILED),
    "cancelled before claim": (cancelled_before_claim, RunState.CANCELLED),
    "cancelled after claim": (cancelled_after_claim, RunState.CANCELLED),
}


@pytest.mark.parametrize("case", list(RERUNS))
def test_a_slot_rerun_as_the_latest_run_leaves_the_priced_slot_its_result(
    rig: ResultRig, case: str
) -> None:
    other = rig.finished()
    version, day_run = a_day_with_a_failed_slot(rig)
    make, state = RERUNS[case]

    rerun = make(rig, version)

    latest = rig.rig.pricing.latest_run(version)
    assert latest is not None
    assert (latest.id, latest.state) == (rerun.id, state)
    assert rig.rig.pricing.version_state(version).state == "result"
    result = rig.result.execute(version)
    assert result.slot == ResolvedSlot(PRICED, defaulted=True)
    # The result's provenance is the run that priced the slot: the day run, not the re-run.
    assert result.provenance.run_id == day_run.id
    assert rig.lookup.priced_times(version) == [PRICED]
    with pytest.raises(ResultNotFound):
        rig.lookup.find_exact(version, FAILED)
    comparison = rig.compare.execute([version, other], PRICED)
    # Compared in letter order: `other` was created first.
    assert [item.version.id for item in comparison.versions] == [other, version]
    mark = rig.mark.execute(version, PRICED)
    assert mark.slot_id == f"{version}.{PRICED}"
    assert rig.get_showcase.execute().mark == mark
    assert rig.hub_pairs.execute(version, None)[0].slot.time == PRICED


def test_a_day_run_cancelled_after_a_slot_ended_leaves_that_slot_its_result(
    rig: ResultRig,
) -> None:
    other = rig.finished()
    version = rig.rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), TWO_SLOTS, None, T0
    ).id
    fail_slot(rig, FAILED)
    day_run = rig.run(version)
    second = f"{version}.{FAILED}"

    # The day run as it stood while 09:30's pricing model ran (08:30 done), then cancelled.
    def back_to_running(run: Run) -> Run:
        return replace(
            run,
            state=RunState.RUNNING,
            finished_at=None,
            failure=None,
            steps=tuple(
                replace(
                    item,
                    state=StepState.RUNNING
                    if item.step is StepName.PRICING_MODEL
                    else StepState.PENDING,
                    finished_at=None,
                    failure_code=None,
                    reason=None,
                )
                if item.slot == second
                and item.step in (StepName.PRICING_MODEL, StepName.TRAVELLER_SIMULATION)
                else item
                for item in run.steps
            ),
        )

    rig.rig.runs.update(day_run.id, back_to_running)
    honour_cancel(rig, day_run.id)
    assert rig.stored(day_run.id).state is RunState.CANCELLED

    state = rig.rig.pricing.version_state(version)
    assert (state.state, state.slots_priced, state.slots_total) == ("result", 1, 2)
    result = rig.result.execute(version)
    assert result.slot.time == PRICED
    assert result.provenance.run_id == day_run.id
    compared = rig.compare.execute([version, other], PRICED).versions
    assert [item.version.id for item in compared] == [other, version]
    mark = rig.mark.execute(version, PRICED)
    assert mark.slot_id == f"{version}.{PRICED}"
    assert rig.get_showcase.execute().mark == mark


def test_a_slot_rerun_that_succeeds_gives_the_slot_its_result_from_that_run(
    rig: ResultRig,
) -> None:
    version, day_run = a_day_with_a_failed_slot(rig)
    rig.settings.set_pricing_model(None)
    rerun = queued(rig, version)
    assert rig.process.execute() is True

    assert rig.result.execute(version, PRICED).provenance.run_id == day_run.id
    assert rig.result.execute(version, FAILED).provenance.run_id == rerun.id
