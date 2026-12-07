from dataclasses import replace
from datetime import date, datetime

import pytest

from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.domain.builds import ComponentUnavailable, DraftChanged, RunActive
from pricing_demo.domain.city_datasets import BikeFeedLive
from pricing_demo.domain.day_runs import DAY_SLOT_STEPS
from pricing_demo.domain.pricing_rules import PricingRuleBroken
from pricing_demo.domain.pricing_versions import (
    AlreadyRun,
    DateNotSet,
    DraftDay,
    DraftSlot,
    PricingVersionNotFound,
    new_draft_goals,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    StepName,
    StepState,
    SubjectType,
)
from pricing_demo.domain.system_status import ComponentName
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    LIVE_ROUTER_CONFIG,
)
from tests.support.builds import MemoryBuilds, unavailable
from tests.support.pricing_versions import ONE_SLOT_DAY, sealed_pricing_version
from tests.support.runs import T0, make_run

VERSION = "geneva-3km.v1"


def rig_with_draft(day: DraftDay = ONE_SLOT_DAY, **changes: float) -> tuple[MemoryBuilds, str]:
    """A draft on the rig's instance version, by default the one-slot day `ONE_SLOT_DAY`."""
    rig = MemoryBuilds()
    rig.add_draft()
    goals = new_draft_goals(None).replacing(changes)
    return rig, rig.pricing.create_draft(VERSION, None, goals, day, None, T0).id


def stored(rig: MemoryBuilds, run_id: str) -> Run:
    run = rig.runs.get(run_id)
    assert run is not None
    return run


def test_an_unknown_version_is_refused() -> None:
    rig = MemoryBuilds()

    with pytest.raises(PricingVersionNotFound):
        rig.run_pricing.execute("geneva-3km.v1.Q")


def test_a_version_deleted_after_it_was_read_is_refused_as_unknown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rig, version = rig_with_draft()
    # A deletion that commits between the read of the version and the read of its slots.
    monkeypatch.setattr(rig.pricing, "slots_of", lambda version_id: [])

    with pytest.raises(PricingVersionNotFound):
        rig.run_pricing.execute(version)

    assert rig.runs.list_by_states(list(RunState)) == []


THREE_SLOTS = DraftDay(
    date(2025, 3, 11),
    "0800",
    "1000",
    60,
    (DraftSlot("0800", 100, False), DraftSlot("0900", 150, False), DraftSlot("1000", 80, True)),
)


def test_a_valid_draft_is_sealed_and_a_day_run_of_four_steps_per_slot_is_queued() -> None:
    rig, version = rig_with_draft(THREE_SLOTS)

    run = rig.run_pricing.execute(version)

    found = stored(rig, run.id)
    assert (found.kind, found.state, found.queued_at) == (RunKind.PRICING, RunState.QUEUED, T0)
    assert (found.subject.type, found.subject.id) == (SubjectType.PRICING_VERSION, version)
    assert (found.scope, found.slot) == (RunScope.DAY, None)
    assert [(item.position, item.step, item.slot) for item in found.steps] == [
        (4 * index + offset, step, f"{version}.{time}")
        for index, time in enumerate(("0800", "0900", "1000"))
        for offset, step in enumerate(DAY_SLOT_STEPS, start=1)
    ]
    assert [item.step for item in found.steps[:4]] == [
        StepName.ROUTES,
        StepName.TRAVELLERS_AND_BIKES,
        StepName.PRICING_MODEL,
        StepName.TRAVELLER_SIMULATION,
    ]
    assert all(item.state is StepState.PENDING and item.input_key is None for item in found.steps)
    sealed = rig.pricing.get(version)
    assert sealed is not None
    assert (sealed.status, sealed.sealed_at) == ("sealed", T0)


def test_a_draft_that_breaks_a_rule_is_refused_with_every_failure_and_stays_a_draft() -> None:
    rig, version = rig_with_draft(pt_fare_chf=-1, max_displayed_options=0)

    with pytest.raises(PricingRuleBroken) as refusal:
        rig.run_pricing.execute(version)

    assert [(item.field, item.value) for item in refusal.value.failures] == [
        ("pt_fare_chf", -1),
        ("max_displayed_options", 0),
    ]
    assert rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]
    assert rig.runs.list_by_states(list(RunState)) == []


@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING])
def test_a_version_with_an_active_run_is_refused_with_that_run(state: RunState) -> None:
    rig, version = rig_with_draft()
    sealed_pricing_version(rig, version, state)

    with pytest.raises(RunActive) as refusal:
        rig.run_pricing.execute(version)

    assert refusal.value.run_id == f"pricing-{version}"


def test_a_version_whose_last_run_succeeded_is_refused_as_already_run() -> None:
    rig, version = rig_with_draft()
    sealed_pricing_version(rig, version, RunState.SUCCEEDED)

    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)


LIVE_MANIFEST = {**FAKE_GRAPH_MANIFEST, "router_config": LIVE_ROUTER_CONFIG}

NO_DATE = DraftDay(None, "0830", "0830", 60, (DraftSlot("0830", 100, True),))


def test_the_refusals_come_in_their_order() -> None:
    rig, version = rig_with_draft(NO_DATE, pt_fare_chf=-1)
    rig.status.value = unavailable(ComponentName.SOLVER)

    with pytest.raises(PricingVersionNotFound):
        rig.run_pricing.execute(f"{version}X")
    with pytest.raises(PricingRuleBroken):
        rig.run_pricing.execute(version)
    rig.pricing.update_draft(version, {"pt_fare_chf": 2})
    with pytest.raises(DateNotSet):
        rig.run_pricing.execute(version)
    rig.pricing.update_draft(version, {}, day=ONE_SLOT_DAY)
    # Its run sealed it: `already_run` is a sealed version's refusal.
    rig.pricing.seal(version, T0)
    rig.runs.add(
        make_run(
            "active",
            kind=RunKind.PRICING,
            subject_id=version,
            state=RunState.RUNNING,
            started_at=T0,
        )
    )
    with pytest.raises(RunActive):
        rig.run_pricing.execute(version)
    rig.runs.save(replace(stored(rig, "active"), state=RunState.SUCCEEDED))
    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)
    # A day run cancelled while queued and never claimed is no day run: the checks go on.
    rig.runs.save(replace(stored(rig, "active"), state=RunState.CANCELLED, started_at=None))
    rig.reported.manifest = LIVE_MANIFEST
    with pytest.raises(BikeFeedLive):
        rig.run_pricing.execute(version)
    rig.reported.manifest = dict(FAKE_GRAPH_MANIFEST)
    with pytest.raises(ComponentUnavailable):
        rig.run_pricing.execute(version)


def test_a_draft_whose_date_is_not_set_is_refused_and_nothing_is_sealed_or_queued() -> None:
    rig, version = rig_with_draft(NO_DATE)

    with pytest.raises(DateNotSet):
        rig.run_pricing.execute(version)

    assert rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]
    assert rig.runs.list_by_states(list(RunState)) == []


def test_a_component_the_run_needs_blocks_it_and_nothing_is_sealed_or_queued() -> None:
    rig, version = rig_with_draft()
    rig.status.value = unavailable(ComponentName.SOLVER, ComponentName.RUNNER)

    with pytest.raises(ComponentUnavailable) as refusal:
        rig.run_pricing.execute(version)

    assert [item.component for item in refusal.value.reasons] == [
        ComponentName.RUNNER,
        ComponentName.SOLVER,
    ]
    assert rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]
    assert rig.runs.list_by_states(list(RunState)) == []


def test_the_trip_planner_is_not_a_component_a_pricing_run_needs() -> None:
    rig, version = rig_with_draft()
    rig.status.value = unavailable(ComponentName.TRIP_PLANNER)

    run = rig.run_pricing.execute(version)

    assert stored(rig, run.id).state is RunState.QUEUED


def test_a_version_whose_day_run_failed_is_refused_as_already_run() -> None:
    rig, version = rig_with_draft(THREE_SLOTS)
    first = rig.run_pricing.execute(version)
    rig.runs.save(replace(stored(rig, first.id), state=RunState.FAILED, started_at=T0))

    # A failed day is completed slot by slot (X-13): the day never runs again.
    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)

    assert [run.id for run in rig.runs.list_by_states(list(RunState))] == [first.id]


@pytest.mark.parametrize("state", [RunState.FAILED, RunState.CANCELLED])
def test_a_sealed_version_whose_claimed_day_run_ended_badly_is_refused_as_already_run(
    state: RunState,
) -> None:
    rig, version = rig_with_draft()
    sealed_pricing_version(rig, version, state)

    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)

    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_a_day_run_queued_again_after_a_restart_and_cancelled_is_the_day_run() -> None:
    rig, version = rig_with_draft(THREE_SLOTS)
    first = rig.run_pricing.execute(version)
    rig.runs.save(
        replace(stored(rig, first.id), state=RunState.CANCELLED, started_at=None, attempt=2)
    )

    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)


def test_a_day_run_cancelled_while_queued_and_never_claimed_lets_the_day_run_again() -> None:
    rig, version = rig_with_draft(THREE_SLOTS)
    first = rig.run_pricing.execute(version)
    rig.runs.save(replace(stored(rig, first.id), state=RunState.CANCELLED))

    run = rig.run_pricing.execute(version)

    again = stored(rig, run.id)
    assert run.id != first.id
    assert (again.state, again.scope) == (RunState.QUEUED, RunScope.DAY)
    assert [(item.step, item.slot) for item in again.steps] == [
        (item.step, item.slot) for item in stored(rig, first.id).steps
    ]
    assert len(again.steps) == 12
    # The version stays sealed as it was: a run again seals nothing.
    sealed = rig.pricing.get(version)
    assert sealed is not None
    assert sealed.sealed_at == T0


def test_a_sealed_version_with_a_never_claimed_cancelled_run_queues_a_new_day_run() -> None:
    rig, version = rig_with_draft()
    sealed_pricing_version(rig, version, RunState.QUEUED)
    rig.runs.save(replace(stored(rig, f"pricing-{version}"), state=RunState.CANCELLED))

    run = rig.run_pricing.execute(version)

    assert stored(rig, run.id).state is RunState.QUEUED
    assert len(rig.runs.list_by_states(list(RunState))) == 2
    # The version stays sealed as it was: a run again seals nothing.
    assert rig.pricing.get(version).sealed_at == datetime(2026, 11, 27, tzinfo=T0.tzinfo)  # type: ignore[union-attr]


def test_a_migrated_version_is_refused_as_already_run_whatever_its_runs() -> None:
    rig, version = rig_with_draft()
    sealed_pricing_version(rig, version, RunState.QUEUED)
    rig.runs.save(replace(stored(rig, f"pricing-{version}"), state=RunState.CANCELLED))
    rig.pricing.set_origin(version, "one_period")

    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)

    assert len(rig.runs.list_by_states(list(RunState))) == 1


class ChangingPricing:
    """A pricing versions port whose draft is edited under the use case a number of times."""

    def __init__(self, rig: MemoryBuilds, version: str, changes: int) -> None:
        self._rig, self._version, self.changes, self.attempts = rig, version, changes, 0

    def __getattr__(self, name: str) -> object:
        return getattr(self._rig.pricing, name)

    def queue_run(self, run: Run, seal_at: object, checked: object) -> None:
        self.attempts += 1
        if self.changes > 0:
            self.changes -= 1
            raise DraftChanged(self._version)
        self._rig.pricing.queue_run(run, seal_at, checked)  # type: ignore[arg-type]


def test_a_draft_edited_between_the_check_and_the_seal_is_checked_again() -> None:
    rig, version = rig_with_draft()
    pricing = ChangingPricing(rig, version, 1)
    use_case = RunPricingVersion(
        pricing,  # type: ignore[arg-type]
        rig.status,
        rig.ids,
        rig.clock,
        rig.reported,
    )

    run = use_case.execute(version)

    assert pricing.attempts == 2
    assert stored(rig, run.id).state is RunState.QUEUED


def test_a_draft_that_keeps_changing_is_left_to_the_next_request() -> None:
    rig, version = rig_with_draft()
    pricing = ChangingPricing(rig, version, 99)
    use_case = RunPricingVersion(
        pricing,  # type: ignore[arg-type]
        rig.status,
        rig.ids,
        rig.clock,
        rig.reported,
    )

    with pytest.raises(DraftChanged):
        use_case.execute(version)

    assert pricing.attempts == 3
    assert rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]


@pytest.mark.parametrize(
    "day",
    [
        # Another date, another time, and more than one slot: every day with a date runs.
        DraftDay(date(2025, 3, 11), "0830", "0830", 60, (DraftSlot("0830", 100, True),)),
        DraftDay(date(2025, 3, 10), "0900", "0900", 60, (DraftSlot("0900", 100, True),)),
        DraftDay(
            date(2025, 3, 10),
            "0830",
            "0930",
            60,
            (DraftSlot("0830", 100, False), DraftSlot("0930", 100, True)),
        ),
    ],
)
def test_any_day_with_a_date_queues_a_day_run_of_its_slots(day: DraftDay) -> None:
    rig, version = rig_with_draft(day)

    run = rig.run_pricing.execute(version)

    found = stored(rig, run.id)
    assert len(found.steps) == 4 * len(day.slots)
    assert sorted({item.slot or "" for item in found.steps}) == [
        f"{version}.{item.time}" for item in day.slots
    ]
    assert rig.pricing.get(version).status == "sealed"  # type: ignore[union-attr]


def test_queuing_a_day_run_links_no_slot_and_writes_no_key() -> None:
    rig, version = rig_with_draft()

    run = rig.run_pricing.execute(version)

    assert rig.artifacts.links_of_slot(f"{version}.0830") == {}
    assert all(item.input_key is None for item in stored(rig, run.id).steps)


def test_a_trip_planner_reading_a_live_bike_feed_refuses_the_run_and_nothing_is_queued() -> None:
    rig, version = rig_with_draft()
    rig.reported.manifest = LIVE_MANIFEST

    with pytest.raises(BikeFeedLive):
        rig.run_pricing.execute(version)

    assert rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]
    assert rig.runs.list_by_states(list(RunState)) == []


def test_no_reported_manifest_does_not_refuse_the_run() -> None:
    # Each slot's routes step fails on its own when the trip planner has no graph.
    rig, version = rig_with_draft()
    rig.reported.manifest = None

    run = rig.run_pricing.execute(version)

    assert stored(rig, run.id).state is RunState.QUEUED
