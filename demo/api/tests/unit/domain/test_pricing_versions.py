from datetime import UTC, date, datetime

import pytest

from pricing_demo.domain.day_grid import EveryNotAllowed, ToNotAfterFrom
from pricing_demo.domain.pricing_versions import (
    DEFAULT_GOALS,
    FALLBACK_KEPT,
    DraftDay,
    DraftSlot,
    LevelNotAllowed,
    Origin,
    PricingGoals,
    PricingVersion,
    SealedWithoutRun,
    Slot,
    SlotNotOnGrid,
    TimeNotAllowed,
    VersionDay,
    city_instance_of,
    copied_day,
    date_changed,
    default_day,
    duplicated_goals,
    instance_version_of,
    new_draft_goals,
    next_day,
    pricing_letter,
    pricing_version_id,
    pricing_version_state,
)
from pricing_demo.domain.runs import RunState


def _goals(**changes: float) -> PricingGoals:
    return new_draft_goals(None).replacing(changes)


@pytest.mark.parametrize(
    ("index", "letter"),
    [(0, "A"), (1, "B"), (25, "Z"), (26, "AA"), (27, "AB"), (51, "AZ"), (52, "BA"), (701, "ZZ")],
)
def test_letters_follow_the_spreadsheet_order(index: int, letter: str) -> None:
    assert pricing_letter(index) == letter


def test_the_id_of_a_pricing_version() -> None:
    assert pricing_version_id("geneva-3km.v1", "C") == "geneva-3km.v1.C"


def test_the_instance_version_and_the_city_instance_are_read_off_a_pricing_version_id() -> None:
    assert instance_version_of("geneva-3km.v1.B") == "geneva-3km.v1"
    assert city_instance_of("geneva-3km.v1") == "geneva-3km"
    assert city_instance_of(instance_version_of("geneva-3km.v12.AB")) == "geneva-3km"


def test_a_first_draft_takes_the_provisional_goals_and_the_fallback_kept_values() -> None:
    goals = new_draft_goals(None)

    assert (goals.cost_bike_chf, goals.lowest_price_chf) == (0.60, 0.60)
    assert (goals.ridership_weight, goals.station_balance_weight) == (8.0, 0.5)
    assert (goals.pt_fare_chf, goals.car_parking_fee_chf) == (2.0, 2.8)
    assert (goals.max_displayed_options, goals.flat_price_per_ride_chf) == (10, 1.00)
    assert goals.flat_price_kind == "per_ride"
    assert (DEFAULT_GOALS, FALLBACK_KEPT) == ((0.60, 0.60, 8.0, 0.5), (2.0, 2.8, 10, 1.00))


def test_a_later_draft_keeps_four_values_of_the_last_sealed_version() -> None:
    sealed = _goals(
        pt_fare_chf=2.2,
        car_parking_fee_chf=3.0,
        max_displayed_options=4,
        flat_price_per_ride_chf=1.5,
        ridership_weight=99,
    )

    goals = new_draft_goals(sealed)

    assert (goals.pt_fare_chf, goals.car_parking_fee_chf) == (2.2, 3.0)
    assert (goals.max_displayed_options, goals.flat_price_per_ride_chf) == (4, 1.5)
    assert goals.ridership_weight == 8.0  # the four goals start from the defaults again


def test_a_duplicate_copies_the_eight_goal_values() -> None:
    source = PricingGoals(1, 2, 3, 4, 5, 6, 7, 8)

    assert duplicated_goals(source) == source


@pytest.mark.parametrize(
    ("status", "run", "state"),
    [
        ("draft", None, "draft"),
        ("sealed", RunState.QUEUED, "queued"),
        ("sealed", RunState.RUNNING, "running"),
        ("sealed", RunState.FAILED, "failed"),
        ("sealed", RunState.CANCELLED, "cancelled"),
        ("sealed", RunState.SUCCEEDED, "result"),
    ],
)
def test_the_state_comes_from_the_status_and_the_last_run(
    status: str, run: RunState | None, state: str
) -> None:
    assert pricing_version_state(status, run, "g.v1.A") == state  # type: ignore[arg-type]


def test_a_sealed_version_without_a_run_is_a_fault() -> None:
    with pytest.raises(SealedWithoutRun):
        pricing_version_state("sealed", None, "g.v1.A")


DEFAULT_TIMES = [f"{hour:02d}00" for hour in range(6, 19)]


def _levels(day: DraftDay) -> dict[str, int]:
    return {item.time: item.level for item in day.slots}


def test_the_default_day_is_six_to_eighteen_every_hour_at_level_100_without_a_date() -> None:
    day = default_day()

    assert (day.date, day.from_, day.to, day.every) == (None, "0600", "1800", 60)
    assert [item.time for item in day.slots] == DEFAULT_TIMES
    assert {item.level for item in day.slots} == {100}
    assert [item.time for item in day.slots if item.is_last] == ["1800"]


def test_a_new_day_takes_its_grid_and_its_date() -> None:
    day = next_day(default_day(), VersionDay(date(2025, 3, 10), "0800", "1000", 30), None)

    assert (day.date, day.from_, day.to, day.every) == (date(2025, 3, 10), "0800", "1000", 30)
    assert day.slots == (
        DraftSlot("0800", 100, False),
        DraftSlot("0830", 100, False),
        DraftSlot("0900", 100, False),
        DraftSlot("0930", 100, False),
        DraftSlot("1000", 100, True),
    )


@pytest.mark.parametrize(
    ("from_", "to", "field", "value"),
    [
        ("0600", "1810", "to", "1810"),
        ("0600", "2400", "to", "2400"),
        ("630", "1800", "from", "630"),
        ("0607", "1810", "from", "0607"),
        ("06:00", "1800", "from", "06:00"),
        ("0600", "1860", "to", "1860"),
    ],
)
def test_a_from_or_to_off_the_quarter_hour_grid_is_refused_from_first(
    from_: str, to: str, field: str, value: str
) -> None:
    with pytest.raises(TimeNotAllowed) as refused:
        next_day(default_day(), VersionDay(None, from_, to, 60), None)

    assert (refused.value.field, refused.value.value) == (field, value)
    assert value in str(refused.value)


def test_a_time_written_with_digits_other_than_ascii_is_refused() -> None:
    # Arabic-Indic six: a decimal digit to `\d` and `int()`, not an `HHMM` time.
    with pytest.raises(TimeNotAllowed) as refused:
        next_day(default_day(), VersionDay(None, "0\u06600", "1800", 60), None)

    assert (refused.value.field, refused.value.value) == ("from", "0\u06600")


def test_a_day_ending_at_2345_is_allowed() -> None:
    day = next_day(default_day(), VersionDay(None, "0000", "2345", 120), None)

    assert (day.slots[0].time, day.slots[-1].time) == ("0000", "2200")


def test_an_every_and_a_to_before_from_are_refused_through_the_grid() -> None:
    with pytest.raises(EveryNotAllowed):
        next_day(default_day(), VersionDay(None, "0600", "1800", 45), None)
    with pytest.raises(ToNotAfterFrom):
        next_day(default_day(), VersionDay(None, "1800", "0600", 60), None)


def test_a_level_at_a_time_off_the_grid_is_refused_naming_the_lowest_such_time() -> None:
    with pytest.raises(SlotNotOnGrid) as refused:
        next_day(default_day(), None, {"0700": 110, "0930": 120, "0715": 120})

    assert refused.value.time == "0715"
    assert "0715" in str(refused.value)


@pytest.mark.parametrize("level", [5, 0, 305, 155, 310])
def test_a_level_outside_10_to_300_or_not_a_multiple_of_10_is_refused(level: int) -> None:
    with pytest.raises(LevelNotAllowed) as refused:
        next_day(default_day(), None, {"0800": 120, "0900": level})

    assert (refused.value.time, refused.value.level) == ("0900", level)
    assert str(level) in str(refused.value)


@pytest.mark.parametrize("level", [10, 300, 150])
def test_a_level_from_10_to_300_in_steps_of_10_is_allowed(level: int) -> None:
    assert _levels(next_day(default_day(), None, {"0900": level}))["0900"] == level


def test_a_bad_time_is_refused_before_a_bad_level() -> None:
    with pytest.raises(TimeNotAllowed):
        next_day(default_day(), VersionDay(None, "0600", "1810", 60), {"0600": 5})


def test_a_bad_every_is_refused_before_a_level_off_the_grid() -> None:
    with pytest.raises(EveryNotAllowed):
        next_day(default_day(), VersionDay(None, "0600", "1800", 45), {"0615": 100})


def test_a_level_off_the_grid_is_refused_before_a_level_not_allowed() -> None:
    with pytest.raises(SlotNotOnGrid):
        next_day(default_day(), None, {"0600": 5, "0615": 100})


def test_levels_given_are_complete_a_grid_time_absent_from_them_is_100() -> None:
    current = next_day(default_day(), None, {"0700": 150, "0800": 200})

    day = next_day(current, None, {"0800": 120})

    assert _levels(day) == {**dict.fromkeys(DEFAULT_TIMES, 100), "0800": 120}


def test_a_new_grid_without_levels_keeps_the_stored_level_of_each_time_still_on_it() -> None:
    current = next_day(default_day(), None, {"0700": 150, "0800": 200, "1800": 50})

    day = next_day(current, VersionDay(None, "0700", "1000", 30), None)

    assert _levels(day) == {
        "0700": 150,
        "0730": 100,
        "0800": 200,
        "0830": 100,
        "0900": 100,
        "0930": 100,
        "1000": 100,
    }


def test_a_change_of_levels_only_keeps_the_day() -> None:
    current = next_day(default_day(), VersionDay(date(2025, 3, 10), "0800", "1000", 60), None)

    day = next_day(current, None, {"0900": 130})

    assert (day.date, day.from_, day.to, day.every) == (date(2025, 3, 10), "0800", "1000", 60)
    assert _levels(day) == {"0800": 100, "0900": 130, "1000": 100}


def _version(origin: Origin, day: VersionDay) -> PricingVersion:
    return PricingVersion(
        id="g.v1.A",
        instance_version_id="g.v1",
        letter="A",
        name="Version A",
        status="sealed",
        based_on_id=None,
        goals=new_draft_goals(None),
        created_at=datetime(2026, 12, 6, tzinfo=UTC),
        origin=origin,
        day=day,
    )


def test_a_copy_of_a_one_period_version_takes_the_default_day() -> None:
    source = _version("one_period", VersionDay(date(2025, 3, 10), "0830", "0830", 60))

    assert copied_day(source, [Slot("g.v1.A.0830", "0830", 100, True)]) == default_day()


def test_a_copy_of_a_day_version_takes_its_day_its_date_and_its_levels() -> None:
    source = _version("day", VersionDay(date(2025, 3, 11), "0800", "0900", 30))
    slots = [
        Slot("g.v1.A.0800", "0800", 120, False),
        Slot("g.v1.A.0830", "0830", 100, False),
        Slot("g.v1.A.0900", "0900", 250, True),
    ]

    assert copied_day(source, slots) == DraftDay(
        date(2025, 3, 11),
        "0800",
        "0900",
        30,
        (
            DraftSlot("0800", 120, False),
            DraftSlot("0830", 100, False),
            DraftSlot("0900", 250, True),
        ),
    )


@pytest.mark.parametrize(
    ("current", "requested", "changed"),
    [
        (None, None, False),
        (date(2025, 3, 10), None, False),
        (None, VersionDay(None, "0600", "1800", 60), False),
        (date(2025, 3, 10), VersionDay(None, "0600", "1800", 60), False),
        (date(2025, 3, 10), VersionDay(date(2025, 3, 10), "0700", "1800", 60), False),
        (None, VersionDay(date(2025, 3, 10), "0600", "1800", 60), True),
        (date(2025, 3, 10), VersionDay(date(2025, 3, 11), "0600", "1800", 60), True),
    ],
)
def test_the_date_changes_only_when_a_request_sets_another_non_null_date(
    current: date | None, requested: VersionDay | None, changed: bool
) -> None:
    assert date_changed(current, requested) is changed
