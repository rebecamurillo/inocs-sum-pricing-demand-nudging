from dataclasses import replace

import pytest

from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.day_runs import DATE_NOT_SERVED, DAY_SLOT_STEPS
from pricing_demo.domain.pricing_versions import (
    AllSlotsPriced,
    DateNotServed,
    GraphChanged,
    NoDayRun,
    PricingVersionNotFound,
)
from pricing_demo.domain.runs import (
    RunFailure,
    RunKind,
    RunScope,
    RunState,
    StepState,
    SubjectType,
)
from pricing_demo.domain.slot_states import day_run_of
from pricing_demo.domain.system_status import (
    BlockingReason,
    ComponentName,
    ComponentStatus,
    not_reported_reason,
)
from tests.support.builds import MANIFEST, unavailable
from tests.support.runs import T0, later, make_run
from tests.unit.application.test_run_pricing_slot import (
    HASH,
    a_draft,
    a_failed_day,
    end_day_run,
    price,
    stored,
)


def test_every_slot_not_priced_is_queued_in_one_run_in_time_order_with_the_day_runs_hash() -> None:
    rig, version, _ = a_failed_day()
    # 09:00 is priced; 08:00 and 10:00 are not.
    price(rig, version, "0900")

    run = rig.run_unpriced_slots.execute(version)

    found = stored(rig, run.id)
    assert (found.kind, found.state, found.queued_at) == (RunKind.PRICING, RunState.QUEUED, T0)
    assert (found.subject.type, found.subject.id) == (SubjectType.PRICING_VERSION, version)
    assert (found.scope, found.slot) == (RunScope.SLOTS, None)
    assert [(item.position, item.step, item.slot) for item in found.steps] == [
        (position, step, f"{version}.{time}")
        for position, (time, step) in enumerate(
            [(time, step) for time in ("0800", "1000") for step in DAY_SLOT_STEPS], start=1
        )
    ]
    assert all(item.state is StepState.PENDING for item in found.steps)
    assert found.graph_manifest_sha256 == HASH


def test_the_run_of_the_slots_is_never_the_versions_day_run() -> None:
    rig, version, day_run = a_failed_day()

    rig.run_unpriced_slots.execute(version)

    assert day_run_of(rig.pricing.pricing_runs(version)) == stored(rig, day_run.id)


def test_the_refusals_come_in_their_order() -> None:
    rig, version = a_draft()
    rig.status.value = unavailable(ComponentName.SOLVER)

    with pytest.raises(PricingVersionNotFound):
        rig.run_unpriced_slots.execute(f"{version}X")
    # A draft has no day run.
    with pytest.raises(NoDayRun):
        rig.run_unpriced_slots.execute(version)
    rig.status.value = unavailable()
    day_run = rig.run_pricing.execute(version)
    rig.status.value = unavailable(ComponentName.SOLVER)
    # Queued: not ended.
    with pytest.raises(NoDayRun):
        rig.run_unpriced_slots.execute(version)
    end_day_run(
        rig,
        day_run.id,
        lambda run: replace(
            run, failure=RunFailure("routes", DATE_NOT_SERVED, "The date is not served.")
        ),
    )
    with pytest.raises(DateNotServed):
        rig.run_unpriced_slots.execute(version)
    end_day_run(rig, day_run.id)
    rig.runs.add(
        make_run(
            "active",
            kind=RunKind.PRICING,
            subject_id=version,
            state=RunState.QUEUED,
            queued_at=later(120),
            scope=RunScope.SLOT,
            slot=f"{version}.0900",
        )
    )
    with pytest.raises(RunActive) as active:
        rig.run_unpriced_slots.execute(version)
    assert active.value.run_id == "active"
    rig.runs.save(replace(stored(rig, "active"), state=RunState.SUCCEEDED, started_at=later(121)))
    for time in ("0800", "0900", "1000"):
        price(rig, version, time)
    with pytest.raises(AllSlotsPriced):
        rig.run_unpriced_slots.execute(version)
    # A version with a slot not priced: the remaining checks.
    rig2, version2 = a_draft()
    end_day_run(rig2, rig2.run_pricing.execute(version2).id)
    rig2.status.value = unavailable(ComponentName.SOLVER)
    with pytest.raises(ComponentUnavailable):
        rig2.run_unpriced_slots.execute(version2)
    rig2.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig2.sources.manifest = {**MANIFEST, "gtfs_sha256": "1" * 64}
    with pytest.raises(GraphChanged):
        rig2.run_unpriced_slots.execute(version2)
    rig2.sources.manifest = dict(MANIFEST)
    with pytest.raises(ComponentUnavailable) as blocked:
        rig2.run_unpriced_slots.execute(version2)
    assert [item.component for item in blocked.value.reasons] == [ComponentName.SOLVER]
    rig2.status.value = unavailable()

    run = rig2.run_unpriced_slots.execute(version2)

    assert stored(rig2, run.id).state is RunState.QUEUED


def test_no_trip_planner_report_answers_component_unavailable_with_the_one_reason() -> None:
    rig, version = a_draft()
    end_day_run(rig, rig.run_pricing.execute(version).id)

    with pytest.raises(ComponentUnavailable) as refusal:
        rig.run_unpriced_slots.execute(version)

    assert refusal.value.reasons == (
        BlockingReason(ComponentName.TRIP_PLANNER, not_reported_reason(ComponentName.TRIP_PLANNER)),
    )
    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_a_day_run_without_a_manifest_hash_answers_graph_changed() -> None:
    rig, version, day_run = a_failed_day()
    rig.runs.save(replace(day_run, graph_manifest_sha256=None))

    with pytest.raises(GraphChanged):
        rig.run_unpriced_slots.execute(version)


def test_a_report_without_a_manifest_answers_graph_changed() -> None:
    rig, version, _ = a_failed_day()
    rig.sources.manifest = None

    with pytest.raises(GraphChanged):
        rig.run_unpriced_slots.execute(version)
    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_a_day_run_cancelled_while_queued_and_never_claimed_is_no_day_run() -> None:
    rig, version, day_run = a_failed_day()
    rig.runs.save(replace(day_run, state=RunState.CANCELLED, started_at=None, failure=None))

    with pytest.raises(NoDayRun):
        rig.run_unpriced_slots.execute(version)
