from collections.abc import Callable
from dataclasses import replace
from datetime import date

import pytest

from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.day_runs import DATE_NOT_SERVED, DAY_SLOT_STEPS
from pricing_demo.domain.pricing_versions import (
    AlreadyRun,
    DateNotServed,
    DraftDay,
    DraftSlot,
    GraphChanged,
    NoDayRun,
    PricingVersionNotFound,
    SlotPriced,
    new_draft_goals,
)
from pricing_demo.domain.runs import (
    Run,
    RunFailure,
    RunKind,
    RunScope,
    RunState,
    StepState,
    SubjectType,
)
from pricing_demo.domain.slots import SlotUnknown
from pricing_demo.domain.system_status import (
    BlockingReason,
    ComponentName,
    ComponentStatus,
    not_reported_reason,
)
from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.builds import MANIFEST, MemoryBuilds, unavailable
from tests.support.pricing_versions import _a_solution, _solve_artifact, sealed_pricing_version
from tests.support.runs import T0, later, make_run
from tests.support.simulations import simulate_under

VERSION = "geneva-3km.v1"
HASH = graph_manifest_sha256(MANIFEST)
THREE_SLOTS = DraftDay(
    date(2025, 3, 11),
    "0800",
    "1000",
    60,
    (DraftSlot("0800", 100, False), DraftSlot("0900", 150, False), DraftSlot("1000", 80, True)),
)
THIRTEEN_SLOTS = DraftDay(
    date(2025, 3, 11),
    "0600",
    "1800",
    60,
    tuple(DraftSlot(f"{hour:02d}00", 100, hour == 18) for hour in range(6, 19)),
)


def a_draft(day: DraftDay = THREE_SLOTS) -> tuple[MemoryBuilds, str]:
    rig = MemoryBuilds()
    rig.add_draft()
    return rig, rig.pricing.create_draft(VERSION, None, new_draft_goals(None), day, None, T0).id


def stored(rig: MemoryBuilds, run_id: str) -> Run:
    run = rig.runs.get(run_id)
    assert run is not None
    return run


def end_day_run(rig: MemoryBuilds, run_id: str, change: Callable[[Run], Run] | None = None) -> Run:
    """The day run claimed at T0 with the rig's manifest hash, then failed (its 09:00 slot
    failed): `change` alters it further."""
    run = replace(
        stored(rig, run_id),
        state=RunState.FAILED,
        started_at=T0,
        finished_at=later(60),
        graph_manifest_sha256=HASH,
        failure=RunFailure("pricing_model", "solver_size_limited", "The solve failed."),
    )
    rig.runs.save(run if change is None else change(run))
    return stored(rig, run_id)


def a_failed_day(day: DraftDay = THREE_SLOTS) -> tuple[MemoryBuilds, str, Run]:
    """A sealed version whose day run failed, the trip planner reported with the day run's
    manifest."""
    rig, version = a_draft(day)
    day_run = end_day_run(rig, rig.run_pricing.execute(version).id)
    rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    return rig, version, day_run


def price(rig: MemoryBuilds, version: str, time: str) -> None:
    slot = f"{version}.{time}"
    rig.solves.store(_solve_artifact(f"solve-{slot}"), _a_solution(), version, slot, T0)
    simulate_under(rig.simulations, version, slot, BalancedScore())


def test_a_failed_slot_of_an_ended_day_run_is_queued_alone_with_the_day_runs_hash() -> None:
    rig, version, _ = a_failed_day()

    run = rig.run_pricing_slot.execute(version, "0900")

    found = stored(rig, run.id)
    assert (found.kind, found.state, found.queued_at) == (RunKind.PRICING, RunState.QUEUED, T0)
    assert (found.subject.type, found.subject.id) == (SubjectType.PRICING_VERSION, version)
    assert (found.scope, found.slot) == (RunScope.SLOT, f"{version}.0900")
    assert [(item.position, item.step, item.slot) for item in found.steps] == [
        (position, step, f"{version}.0900") for position, step in enumerate(DAY_SLOT_STEPS, start=1)
    ]
    assert all(item.state is StepState.PENDING for item in found.steps)
    assert found.graph_manifest_sha256 == HASH


def test_the_refusals_come_in_their_order() -> None:
    rig, version = a_draft()
    rig.status.value = unavailable(ComponentName.SOLVER)

    with pytest.raises(PricingVersionNotFound):
        rig.run_pricing_slot.execute(f"{version}X", "0900")
    with pytest.raises(SlotUnknown):
        rig.run_pricing_slot.execute(version, "0930")
    # A draft has no day run.
    with pytest.raises(NoDayRun):
        rig.run_pricing_slot.execute(version, "0900")
    rig.status.value = unavailable()
    day_run = rig.run_pricing.execute(version)
    rig.status.value = unavailable(ComponentName.SOLVER)
    # Queued: not ended.
    with pytest.raises(NoDayRun):
        rig.run_pricing_slot.execute(version, "0900")
    end_day_run(
        rig,
        day_run.id,
        lambda run: replace(
            run, failure=RunFailure("routes", DATE_NOT_SERVED, "The date is not served.")
        ),
    )
    with pytest.raises(DateNotServed):
        rig.run_pricing_slot.execute(version, "0900")
    end_day_run(rig, day_run.id)
    rig.runs.add(
        make_run(
            "active",
            kind=RunKind.SIMULATION,
            subject_id=version,
            state=RunState.QUEUED,
            queued_at=later(120),
        )
    )
    with pytest.raises(RunActive) as active:
        rig.run_pricing_slot.execute(version, "0900")
    assert active.value.run_id == "active"
    rig.runs.save(replace(stored(rig, "active"), state=RunState.SUCCEEDED, started_at=later(121)))
    price(rig, version, "0900")
    with pytest.raises(SlotPriced):
        rig.run_pricing_slot.execute(version, "0900")
    # The 10:00 slot is not priced: the remaining checks are its own.
    with pytest.raises(ComponentUnavailable):
        rig.run_pricing_slot.execute(version, "1000")
    rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.sources.manifest = {**MANIFEST, "gtfs_sha256": "1" * 64}
    with pytest.raises(GraphChanged):
        rig.run_pricing_slot.execute(version, "1000")
    rig.sources.manifest = dict(MANIFEST)
    with pytest.raises(ComponentUnavailable) as blocked:
        rig.run_pricing_slot.execute(version, "1000")
    assert [item.component for item in blocked.value.reasons] == [ComponentName.SOLVER]
    rig.status.value = unavailable()

    run = rig.run_pricing_slot.execute(version, "1000")

    assert stored(rig, run.id).state is RunState.QUEUED


def test_no_trip_planner_report_answers_component_unavailable_with_the_one_reason() -> None:
    rig, version = a_draft()
    end_day_run(rig, rig.run_pricing.execute(version).id)

    with pytest.raises(ComponentUnavailable) as refusal:
        rig.run_pricing_slot.execute(version, "0900")

    assert refusal.value.reasons == (
        BlockingReason(ComponentName.TRIP_PLANNER, not_reported_reason(ComponentName.TRIP_PLANNER)),
    )
    assert str(refusal.value) == (
        "The build needs components that are not available. "
        "trip_planner: The runner has not reported the trip planner."
    )
    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_no_trip_planner_report_comes_before_a_missing_manifest() -> None:
    rig, version = a_draft()
    end_day_run(rig, rig.run_pricing.execute(version).id)
    rig.sources.manifest = None

    with pytest.raises(ComponentUnavailable):
        rig.run_pricing_slot.execute(version, "0900")


def test_a_report_without_a_manifest_answers_graph_changed_and_queues_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rig, version, _ = a_failed_day()
    rig.sources.manifest = None
    # `graph_manifest_sha256` is never called on a missing manifest.
    hashed: list[object] = []

    def recording(manifest: object) -> str:
        hashed.append(manifest)
        return HASH

    monkeypatch.setattr(
        "pricing_demo.application.use_cases.run_pricing_slot.graph_manifest_sha256", recording
    )

    with pytest.raises(GraphChanged):
        rig.run_pricing_slot.execute(version, "0900")

    assert hashed == []
    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_a_day_run_without_a_manifest_hash_answers_graph_changed() -> None:
    rig, version, day_run = a_failed_day()
    rig.runs.save(replace(day_run, graph_manifest_sha256=None))

    with pytest.raises(GraphChanged):
        rig.run_pricing_slot.execute(version, "0900")


def test_another_graph_answers_graph_changed() -> None:
    rig, version, _ = a_failed_day()
    rig.sources.manifest = {**MANIFEST, "otp_image": "another"}

    with pytest.raises(GraphChanged):
        rig.run_pricing_slot.execute(version, "0900")


@pytest.mark.parametrize("state", [RunState.SUCCEEDED, RunState.CANCELLED])
def test_a_day_run_that_ended_in_any_state_lets_a_slot_run_again(state: RunState) -> None:
    rig, version, day_run = a_failed_day()
    rig.runs.save(replace(day_run, state=state, failure=None))

    run = rig.run_pricing_slot.execute(version, "0900")

    assert stored(rig, run.id).slot == f"{version}.0900"


def test_a_day_run_cancelled_while_queued_and_never_claimed_is_no_day_run() -> None:
    rig, version, day_run = a_failed_day()
    rig.runs.save(replace(day_run, state=RunState.CANCELLED, started_at=None, failure=None))

    with pytest.raises(NoDayRun):
        rig.run_pricing_slot.execute(version, "0900")


def test_a_day_run_queued_again_after_a_restart_and_cancelled_runs_its_slot_again() -> None:
    rig, version, day_run = a_failed_day(THIRTEEN_SLOTS)
    rig.runs.save(
        replace(day_run, state=RunState.CANCELLED, started_at=None, attempt=2, failure=None)
    )

    # It is the version's day run: the day does not run again, its slots do.
    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)
    run = rig.run_pricing_slot.execute(version, "0800")

    assert stored(rig, run.id).slot == f"{version}.0800"


def test_a_migrated_version_whose_run_was_cancelled_while_queued_has_no_day_run() -> None:
    rig, version = a_draft(
        DraftDay(date(2025, 3, 10), "0830", "0830", 60, (DraftSlot("0830", 100, True),))
    )
    sealed_pricing_version(rig, version, RunState.QUEUED)
    rig.runs.save(replace(stored(rig, f"pricing-{version}"), state=RunState.CANCELLED))
    rig.pricing.set_origin(version, "one_period")
    rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)

    with pytest.raises(NoDayRun):
        rig.run_pricing_slot.execute(version, "0830")


def test_a_simulation_run_is_never_the_day_run() -> None:
    rig, version = a_draft()
    rig.pricing.seal(version, T0)
    rig.runs.add(
        make_run(
            "simulation",
            kind=RunKind.SIMULATION,
            subject_id=version,
            state=RunState.SUCCEEDED,
            started_at=T0,
        )
    )
    rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)

    with pytest.raises(NoDayRun):
        rig.run_pricing_slot.execute(version, "0900")
