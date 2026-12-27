from datetime import date

import pytest

from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.delete_city_instance import DeleteCityInstance
from pricing_demo.application.use_cases.delete_instance_version import DeleteInstanceVersion
from pricing_demo.application.use_cases.delete_pricing_version import DeletePricingVersion
from pricing_demo.application.use_cases.get_pricing_version import GetPricingVersion
from pricing_demo.application.use_cases.list_pricing_version_slots import ListPricingVersionSlots
from pricing_demo.application.use_cases.list_pricing_versions import ListPricingVersions
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates, ServiceDates
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.domain.builds import RunActive
from pricing_demo.domain.city_datasets import TripPlannerUnavailable
from pricing_demo.domain.city_instances import InstanceVersionNotFound, VersionSealed
from pricing_demo.domain.pair_constants import PairConstant, slot_travellers
from pricing_demo.domain.pricing_versions import (
    DateNotOffered,
    HasPricingVersions,
    InstanceNotBuilt,
    IsShowcase,
    LevelNotAllowed,
    PricingVersionNotFound,
    StockRuleNotAllowed,
    StockScaleNotAllowed,
    UnknownBasedOn,
    VersionDay,
    VersionState,
)
from pricing_demo.domain.runs import RunState
from pricing_demo.domain.system_status import ComponentName
from pricing_demo.infrastructure.fakes.graph_fingerprints import FAKE_GRAPH_MANIFEST
from pricing_demo.infrastructure.fakes.pair_constants import InMemoryPairConstants
from tests.support.builds import MemoryBuilds, unavailable
from tests.support.pricing_versions import built_in_memory, sealed_pricing_version

VERSION = "geneva-3km.v1"
DEFAULT_TIMES = [f"{hour:02d}00" for hour in range(6, 19)]
MONDAY = date(2025, 3, 10)


class CountedDates(ListServiceDates):
    """The dates offered, counting each read."""

    calls = 0

    def execute(self, version_id: str) -> ServiceDates:
        self.calls += 1
        return super().execute(version_id)


class Rig:
    def __init__(self, build_state: RunState | None = RunState.SUCCEEDED) -> None:
        self.rig = MemoryBuilds()
        if build_state is None:
            self.rig.add_draft()
        else:
            built_in_memory(self.rig, build_state)
        # The fake trip planner's manifest: a service window and the frozen bike feed.
        self.rig.sources.manifest = dict(FAKE_GRAPH_MANIFEST)
        self.pair_constants = InMemoryPairConstants()
        self.dates = CountedDates(
            self.rig.instances, self.rig.datasets, self.rig.sources, self.rig.status
        )
        args = (self.rig.instances, self.rig.pricing, self.pair_constants)
        self.create = CreatePricingVersion(
            self.rig.instances,
            self.rig.builds,
            self.rig.pricing,
            self.rig.clock,
            self.rig.datasets,
            self.pair_constants,
            self.dates,
        )
        self.list = ListPricingVersions(*args)
        self.get = GetPricingVersion(*args)
        self.update = UpdatePricingVersion(*args, self.dates)
        self.delete = DeletePricingVersion(self.rig.pricing)

    def trip_planner_down(self) -> None:
        self.rig.status.value = unavailable(ComponentName.TRIP_PLANNER)


def test_a_draft_takes_the_next_letter_and_the_defaults() -> None:
    rig = Rig()

    first = rig.create.execute(VERSION, None, None)
    second = rig.create.execute(VERSION, "Cheaper", None)

    assert (first.version.id, first.version.letter, first.version.name) == (
        "geneva-3km.v1.A",
        "A",
        "Version A",
    )
    assert (second.version.letter, second.version.name) == ("B", "Cheaper")
    assert first.state == VersionState("draft", None, None, 0, 13)
    assert (first.version.goals.cost_bike_chf, first.version.goals.ridership_weight) == (0.6, 8.0)
    # The default day: no date, 06:00 to 18:00 every hour, 13 slots at 100 %.
    assert (first.version.origin, first.version.day) == (
        "day",
        VersionDay(None, "0600", "1800", 60),
    )
    assert [(slot.id, slot.time, slot.level, slot.is_last) for slot in first.slots] == [
        (f"geneva-3km.v1.A.{time}", time, 100, time == "1800") for time in DEFAULT_TIMES
    ]
    assert all(rule.passed for rule in first.rules)


def test_a_letter_is_not_reused_after_a_deletion() -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    rig.create.execute(VERSION, None, None)

    rig.delete.execute("geneva-3km.v1.B")

    assert rig.create.execute(VERSION, None, None).version.letter == "C"


@pytest.mark.parametrize("state", [None, RunState.QUEUED, RunState.RUNNING, RunState.FAILED])
def test_an_instance_version_that_is_not_built_refuses_a_draft(state: RunState | None) -> None:
    rig = Rig(state)

    with pytest.raises(InstanceNotBuilt):
        rig.create.execute(VERSION, None, None)


def test_an_unknown_instance_version_is_refused() -> None:
    with pytest.raises(InstanceVersionNotFound):
        Rig().create.execute("nope.v1", None, None)


def test_a_new_draft_keeps_four_values_of_the_last_sealed_version() -> None:
    rig = Rig()
    first = rig.create.execute(VERSION, None, None)
    rig.update.execute(first.version.id, {"pt_fare_chf": 2.4, "max_displayed_options": 3})
    sealed_pricing_version(rig.rig, first.version.id, RunState.SUCCEEDED)

    second = rig.create.execute(VERSION, None, None)

    assert (second.version.goals.pt_fare_chf, second.version.goals.max_displayed_options) == (
        2.4,
        3,
    )


def test_based_on_copies_the_goals_and_records_the_source() -> None:
    rig = Rig()
    first = rig.create.execute(VERSION, None, None)
    rig.update.execute(first.version.id, {"ridership_weight": 5.0, "flat_price_per_ride_chf": 1.7})
    sealed_pricing_version(rig.rig, first.version.id, RunState.SUCCEEDED)

    copy = rig.create.execute(VERSION, None, first.version.id)

    assert copy.version.goals == rig.rig.pricing.get(first.version.id).goals  # type: ignore[union-attr]
    assert copy.version.based_on_id == first.version.id
    assert copy.version.status == "draft"


def test_based_on_must_be_a_pricing_version_of_the_same_instance_version() -> None:
    rig = Rig()

    with pytest.raises(UnknownBasedOn):
        rig.create.execute(VERSION, None, "geneva-3km.v1.Z")


def test_a_change_is_stored_as_sent_and_every_broken_rule_named() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)

    view = rig.update.execute(draft.version.id, {"cost_bike_chf": -1, "max_displayed_options": 0})

    assert view.version.goals.cost_bike_chf == -1
    assert [rule.message for rule in view.rules if not rule.passed] == [
        "Cost of one ride must be 0 or more: now -1",
        "Bike options shown per hub pair must be at least 1: now 0",
    ]


def test_a_sealed_version_cannot_change() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, RunState.QUEUED)

    with pytest.raises(VersionSealed):
        rig.update.execute(draft.version.id, {"cost_bike_chf": 1})


def test_an_unknown_pricing_version_is_refused() -> None:
    rig = Rig()

    for call in (rig.get.execute, rig.delete.execute):
        with pytest.raises(PricingVersionNotFound):
            call("geneva-3km.v1.A")
    with pytest.raises(PricingVersionNotFound):
        rig.update.execute("geneva-3km.v1.A", {})


@pytest.mark.parametrize(
    ("run", "state"),
    [
        (RunState.QUEUED, VersionState("queued", 1, None, 0, 13)),
        (RunState.RUNNING, VersionState("running", None, 0, 0, 13)),
        (RunState.FAILED, VersionState("failed", None, None, 0, 13)),
        (RunState.CANCELLED, VersionState("cancelled", None, None, 0, 13)),
        (RunState.SUCCEEDED, VersionState("result", None, None, 13, 13)),
    ],
)
def test_the_state_follows_the_day_run_and_the_priced_slots(
    run: RunState, state: VersionState
) -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, run, priced=run is RunState.SUCCEEDED)

    assert rig.get.execute(draft.version.id).state == state
    assert [view.state for view in rig.list.execute(VERSION)] == [
        VersionState("draft", None, None, 0, 13),
        state,
    ]


def test_the_list_needs_an_instance_version() -> None:
    with pytest.raises(InstanceVersionNotFound):
        Rig().list.execute("nope.v1")


def test_a_draft_is_discarded() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)

    rig.delete.execute(draft.version.id)

    assert rig.list.execute(VERSION) == []


def test_a_pricing_version_with_an_active_run_is_not_deleted() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, RunState.RUNNING)

    with pytest.raises(RunActive):
        rig.delete.execute(draft.version.id)


def test_an_instance_version_with_pricing_versions_is_deleted_only_when_they_go_too() -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    rig.create.execute(VERSION, None, None)
    delete_version = DeleteInstanceVersion(rig.rig.builds, rig.rig.showcase)

    with pytest.raises(HasPricingVersions) as refused:
        delete_version.execute(VERSION)
    assert refused.value.pricing_version_ids == ("geneva-3km.v1.A", "geneva-3km.v1.B")

    delete_version.execute(VERSION, True)
    assert rig.rig.instances.get_version(VERSION) is None
    assert rig.rig.pricing.get("geneva-3km.v1.A") is None


def test_a_city_instance_with_pricing_versions_is_deleted_only_when_they_go_too() -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    delete_instance = DeleteCityInstance(rig.rig.builds, rig.rig.showcase)

    with pytest.raises(HasPricingVersions):
        delete_instance.execute("geneva-3km")

    delete_instance.execute("geneva-3km", True)
    assert rig.rig.instances.get_instance("geneva-3km") is None


def test_an_active_pricing_run_refuses_a_deletion_even_with_the_flag() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, RunState.QUEUED)

    with pytest.raises(RunActive):
        DeleteInstanceVersion(rig.rig.builds, rig.rig.showcase).execute(VERSION, True)


def _showcased(rig: Rig, pricing_version_id: str = "geneva-3km.v1.A") -> None:
    rig.rig.showcase.mark(pricing_version_id, f"{pricing_version_id}.0830", rig.rig.clock.now())


@pytest.mark.parametrize("including", [False, True])
def test_the_instance_version_holding_the_showcase_is_not_deleted(including: bool) -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    _showcased(rig)

    with pytest.raises(IsShowcase) as refused:
        DeleteInstanceVersion(rig.rig.builds, rig.rig.showcase).execute(VERSION, including)

    assert refused.value.version_id == "geneva-3km.v1.A"
    assert rig.rig.instances.get_version(VERSION) is not None
    assert rig.rig.pricing.get("geneva-3km.v1.A") is not None


@pytest.mark.parametrize("including", [False, True])
def test_the_city_instance_holding_the_showcase_is_not_deleted(including: bool) -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    _showcased(rig)

    with pytest.raises(IsShowcase):
        DeleteCityInstance(rig.rig.builds, rig.rig.showcase).execute("geneva-3km", including)

    assert rig.rig.instances.get_instance("geneva-3km") is not None
    assert rig.rig.pricing.get("geneva-3km.v1.A") is not None


def test_the_showcase_refusal_comes_before_the_active_run_refusal() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, RunState.RUNNING)
    _showcased(rig, draft.version.id)

    with pytest.raises(IsShowcase):
        DeleteInstanceVersion(rig.rig.builds, rig.rig.showcase).execute(VERSION, True)
    with pytest.raises(IsShowcase):
        DeleteCityInstance(rig.rig.builds, rig.rig.showcase).execute("geneva-3km")


def test_another_instance_version_or_instance_is_not_refused_for_the_showcase() -> None:
    rig = Rig()
    rig.create.execute(VERSION, None, None)
    _showcased(rig, "other-city.v1.A")

    DeleteInstanceVersion(rig.rig.builds, rig.rig.showcase).execute(VERSION, True)
    assert rig.rig.instances.get_version(VERSION) is None

    other = Rig()
    other.create.execute(VERSION, None, None)
    _showcased(other, "other-city.v1.A")
    DeleteCityInstance(other.rig.builds, other.rig.showcase).execute("geneva-3km", True)
    assert other.rig.instances.get_instance("geneva-3km") is None


def _day_of(rig: Rig, version_id: str) -> tuple[VersionDay | None, list[tuple[str, int, bool]]]:
    stored = rig.rig.pricing.get(version_id)
    assert stored is not None
    slots = [(item.time, item.level, item.is_last) for item in rig.rig.pricing.slots_of(version_id)]
    return stored.day, slots


def test_a_draft_is_created_with_its_day_and_levels_reading_the_dates_once() -> None:
    rig = Rig()

    view = rig.create.execute(
        VERSION, None, None, VersionDay(MONDAY, "0800", "1000", 60), {"0900": 150}
    )

    assert view.version.day == VersionDay(MONDAY, "0800", "1000", 60)
    assert [(item.time, item.level, item.is_last) for item in view.slots] == [
        ("0800", 100, False),
        ("0900", 150, False),
        ("1000", 100, True),
    ]
    assert rig.dates.calls == 1


def test_a_draft_with_a_date_not_offered_is_refused_and_nothing_is_created() -> None:
    rig = Rig()

    with pytest.raises(DateNotOffered) as refused:
        rig.create.execute(VERSION, None, None, VersionDay(date(2024, 12, 1), "0600", "1800", 60))

    assert "2024-12-01" in str(refused.value)
    assert rig.list.execute(VERSION) == []


def test_a_draft_breaking_a_rule_and_a_date_not_offered_answers_the_rule_without_a_read() -> None:
    rig = Rig()

    with pytest.raises(LevelNotAllowed):
        rig.create.execute(
            VERSION, None, None, VersionDay(date(2024, 12, 1), "0600", "1800", 60), {"0600": 5}
        )

    assert rig.dates.calls == 0
    assert rig.list.execute(VERSION) == []


def test_a_patch_of_levels_only_saves_while_the_trip_planner_is_down_without_a_read() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None, VersionDay(MONDAY, "0600", "1800", 60))
    rig.trip_planner_down()
    reads = rig.dates.calls

    view = rig.update.execute(draft.version.id, {}, levels={"0700": 140})

    assert rig.dates.calls == reads
    assert {item.time: item.level for item in view.slots}["0700"] == 140
    assert _day_of(rig, draft.version.id)[0] == VersionDay(MONDAY, "0600", "1800", 60)


def test_a_patch_keeping_the_stored_date_does_not_read_the_dates() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None, VersionDay(MONDAY, "0600", "1800", 60))
    rig.trip_planner_down()
    reads = rig.dates.calls

    view = rig.update.execute(
        draft.version.id, {"pt_fare_chf": 2.5}, day=VersionDay(MONDAY, "0700", "0900", 30)
    )

    assert rig.dates.calls == reads
    assert view.version.day == VersionDay(MONDAY, "0700", "0900", 30)
    assert view.version.goals.pt_fare_chf == 2.5


def test_a_changed_date_while_the_dates_cannot_be_read_answers_409_and_stores_nothing() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    rig.update.execute(draft.version.id, {}, levels={"0800": 120})
    before = _day_of(rig, draft.version.id)
    rig.trip_planner_down()

    with pytest.raises(TripPlannerUnavailable):
        rig.update.execute(
            draft.version.id,
            {"pt_fare_chf": 9},
            day=VersionDay(MONDAY, "0700", "0900", 60),
            levels={"0700": 200},
        )

    assert _day_of(rig, draft.version.id) == before
    stored = rig.rig.pricing.get(draft.version.id)
    assert stored is not None
    assert stored.goals.pt_fare_chf == 2.0


def test_a_changed_date_not_offered_is_refused_and_stores_nothing() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    before = _day_of(rig, draft.version.id)

    with pytest.raises(DateNotOffered):
        rig.update.execute(
            draft.version.id, {}, day=VersionDay(date(2024, 12, 1), "0600", "1800", 60)
        )

    assert _day_of(rig, draft.version.id) == before


def test_a_null_date_is_stored_without_reading_the_dates() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None, VersionDay(MONDAY, "0600", "1800", 60))
    rig.trip_planner_down()
    reads = rig.dates.calls

    view = rig.update.execute(draft.version.id, {}, day=VersionDay(None, "0600", "1800", 60))

    assert view.version.day is not None
    assert view.version.day.date is None
    assert rig.dates.calls == reads


def test_a_new_day_without_levels_keeps_the_levels_of_the_times_still_on_the_grid() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None, levels={"0700": 150, "0800": 200})

    view = rig.update.execute(draft.version.id, {}, day=VersionDay(None, "0700", "0830", 30))

    assert [(item.time, item.level, item.is_last) for item in view.slots] == [
        ("0700", 150, False),
        ("0730", 100, False),
        ("0800", 200, False),
        ("0830", 100, True),
    ]


def test_a_copy_of_a_one_period_version_takes_its_goals_and_the_default_day() -> None:
    rig = Rig()
    first = rig.create.execute(VERSION, None, None, VersionDay(MONDAY, "0830", "0845", 60))
    rig.update.execute(first.version.id, {"ridership_weight": 5.0})
    sealed_pricing_version(rig.rig, first.version.id, RunState.SUCCEEDED)
    rig.rig.pricing.set_origin(first.version.id, "one_period")

    copy = rig.create.execute(VERSION, None, first.version.id)

    assert copy.version.goals.ridership_weight == 5.0
    assert copy.version.day == VersionDay(None, "0600", "1800", 60)
    assert [item.time for item in copy.slots] == DEFAULT_TIMES
    assert {item.level for item in copy.slots} == {100}


def test_a_copy_of_a_day_version_takes_its_day_its_date_and_its_levels_without_a_read() -> None:
    rig = Rig()
    first = rig.create.execute(
        VERSION, None, None, VersionDay(MONDAY, "0800", "1000", 60), {"0900": 180}
    )
    rig.trip_planner_down()
    reads = rig.dates.calls

    copy = rig.create.execute(VERSION, None, first.version.id)

    assert rig.dates.calls == reads
    assert copy.version.day == VersionDay(MONDAY, "0800", "1000", 60)
    assert [(item.time, item.level, item.is_last) for item in copy.slots] == [
        ("0800", 100, False),
        ("0900", 180, False),
        ("1000", 100, True),
    ]


def test_each_slot_carries_its_travellers_and_a_total_once_the_pair_constants_exist() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None, levels={"0600": 150})

    (first, *_) = draft.travellers
    assert len(draft.travellers) == len(draft.slots) == 13
    assert (first.per_pair_low, first.per_pair_high, first.total) == (15, 105, None)

    rig.pair_constants.add(
        VERSION,
        [PairConstant("h1", "h2", 12, 5.0), PairConstant("h2", "h1", 33, 7.0)],
        "baseline-per-pair v1",
    )
    view = rig.get.execute(draft.version.id)

    assert view.travellers[0].total == slot_travellers(12, 150) + slot_travellers(33, 150)
    assert view.travellers[1].total == 12 + 33
    assert rig.list.execute(VERSION)[0].travellers == view.travellers


def test_the_slots_of_a_version_come_in_slot_order_merged_with_the_version_state() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None)
    sealed_pricing_version(rig.rig, draft.version.id, RunState.SUCCEEDED, priced=True)

    found = ListPricingVersionSlots(rig.rig.pricing).execute(draft.version.id)

    assert [slot.time for slot, _ in found.slots] == DEFAULT_TIMES
    assert all(
        (merged.slot_id, merged.state, merged.priced) == (slot.id, "done", True)
        for slot, merged in found.slots
    )
    assert found.state == VersionState("result", None, None, 13, 13)


def test_the_slots_of_an_unknown_version_are_refused() -> None:
    with pytest.raises(PricingVersionNotFound):
        ListPricingVersionSlots(Rig().rig.pricing).execute("geneva-3km.v1.A")


def test_based_on_copies_the_stock_rule_and_scale_unless_the_request_sets_them() -> None:
    rig = Rig()
    source = rig.create.execute(
        VERSION, None, None, stock_rule="chained-stock", stock_scale=1.5
    ).version

    copied = rig.create.execute(VERSION, None, source.id).version
    changed = rig.create.execute(VERSION, None, source.id, stock_rule="seeded").version
    fresh = rig.create.execute(VERSION, None, None).version

    assert (source.stock_rule, source.stock_scale) == ("chained-stock", 1.5)
    assert (copied.stock_rule, copied.stock_scale) == ("chained-stock", 1.5)
    assert (changed.stock_rule, changed.stock_scale) == ("seeded", 1.5)
    assert (fresh.stock_rule, fresh.stock_scale) == ("seeded", 1)


@pytest.mark.parametrize(
    ("changes", "error"),
    [
        ({"stock_rule": "banana"}, StockRuleNotAllowed),
        ({"stock_scale": 2.5}, StockScaleNotAllowed),
        ({"stock_scale": 0.9}, StockScaleNotAllowed),
    ],
)
def test_a_stock_rule_or_scale_out_of_bounds_stores_nothing(
    changes: dict[str, object], error: type[Exception]
) -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None).version

    with pytest.raises(error):
        rig.create.execute(VERSION, None, None, **changes)  # type: ignore[arg-type]
    with pytest.raises(error):
        rig.update.execute(draft.id, {"pt_fare_chf": 9.0}, **changes)  # type: ignore[arg-type]

    assert [item.version.id for item in rig.list.execute(VERSION)] == [draft.id]
    stored = rig.rig.pricing.get(draft.id)
    assert stored is not None
    assert (stored.goals.pt_fare_chf, stored.stock_rule, stored.stock_scale) == (
        draft.goals.pt_fare_chf,
        "seeded",
        1,
    )


def test_a_draft_takes_a_stock_rule_and_scale_and_a_sealed_version_refuses_them_first() -> None:
    rig = Rig()
    draft = rig.create.execute(VERSION, None, None).version

    updated = rig.update.execute(draft.id, {}, stock_rule="chained-stock", stock_scale=2).version

    assert (updated.stock_rule, updated.stock_scale) == ("chained-stock", 2)
    sealed_pricing_version(rig.rig, draft.id, RunState.SUCCEEDED)
    with pytest.raises(VersionSealed):
        rig.update.execute(draft.id, {}, stock_scale=2.5)
