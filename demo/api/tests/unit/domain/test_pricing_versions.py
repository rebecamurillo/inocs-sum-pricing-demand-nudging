from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from pricing_demo.domain.day_grid import EveryNotAllowed, ToNotAfterFrom
from pricing_demo.domain.day_runs import cancel_scoped_run, plan_day_run
from pricing_demo.domain.pricing_versions import (
    DEFAULT_GOALS,
    FALLBACK_KEPT,
    DraftDay,
    DraftSlot,
    LevelNotAllowed,
    Origin,
    PricingGoals,
    PricingVersion,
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
    version_state,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepState,
    requeue_after_interruption,
)
from pricing_demo.domain.slot_states import day_run_of, merged_slots
from tests.support.runs import T0 as RUN_T0
from tests.support.runs import later, make_run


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


V = "g.v1.A"


def _slot_list(*times: str) -> list[Slot]:
    return [Slot(f"{V}.{t}", t, 100, i == len(times) - 1) for i, t in enumerate(times)]


THREE = ("0800", "0900", "1000")
DONE4 = (StepState.DONE,) * 4
FAILED_AT_MODEL = (StepState.DONE, StepState.DONE, StepState.FAILED, StepState.CANCELLED)


def _set(steps: tuple[RunStep, ...], time: str, *states: StepState) -> tuple[RunStep, ...]:
    own = [item.position for item in steps if item.slot == f"{V}.{time}"]
    changed = dict(zip(own, states, strict=False))
    return tuple(
        replace_step(item, changed[item.position]) if item.position in changed else item
        for item in steps
    )


def replace_step(item: RunStep, state: StepState) -> RunStep:
    return replace(
        item,
        state=state,
        started_at=None if state is StepState.PENDING else RUN_T0,
        failure_code="solver_no_solution" if state is StepState.FAILED else None,
    )


def _run(
    run_id: str,
    state: RunState,
    at: int,
    steps: tuple[RunStep, ...],
    claimed: bool = True,
    **fields: object,
) -> Run:
    started = {"started_at": later(at)} if claimed else {}
    return make_run(
        run_id,
        kind=RunKind.PRICING,
        subject_id=V,
        state=state,
        queued_at=later(at),
        steps=steps,
        **{**started, **fields},
    )


def _rerun(
    run_id: str, state: RunState, at: int, time: str, *states: StepState, claimed: bool = True
) -> Run:
    steps = _set(plan_day_run(_slot_list(time)), time, *states)
    return _run(run_id, state, at, steps, claimed, scope=RunScope.SLOT, slot=f"{V}.{time}")


def _state(
    runs: list[Run],
    priced: set[str] = frozenset(),  # type: ignore[assignment]
    times: tuple[str, ...] = THREE,
    status: str = "sealed",
    queue_position: int | None = None,
) -> tuple[object, ...]:
    ids = [f"{V}.{t}" for t in times]
    slots = merged_slots(ids, runs, {f"{V}.{t}" for t in priced})
    active = next((r for r in runs if r.state in (RunState.QUEUED, RunState.RUNNING)), None)
    found = version_state(status, day_run_of(runs), slots, active, queue_position)  # type: ignore[arg-type]
    return (
        found.state,
        found.queue_position,
        found.slots_ended,
        found.slots_priced,
        found.slots_total,
    )


def test_rule_1_a_draft_is_a_draft() -> None:
    assert _state([], status="draft") == ("draft", None, None, 0, 3)


def test_rule_2_a_queued_day_run_gives_its_queue_position() -> None:
    queued = _run("d1", RunState.QUEUED, 1, plan_day_run(_slot_list(*THREE)), claimed=False)

    assert _state([queued], queue_position=2) == ("queued", 2, None, 0, 3)


def test_rule_2_a_running_day_run_counts_its_ended_slots() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", *DONE4)
    steps = _set(steps, "0900", *FAILED_AT_MODEL)
    steps = _set(steps, "1000", StepState.RUNNING)

    assert _state([_run("d1", RunState.RUNNING, 1, steps)], {"0800"}) == (
        "running",
        None,
        2,
        1,
        3,
    )


def test_rule_3_a_priced_slot_makes_a_result() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", *DONE4)
    steps = _set(_set(steps, "0900", *FAILED_AT_MODEL), "1000", *DONE4)
    run = _run("d1", RunState.SUCCEEDED, 1, steps)

    assert _state([run], {"0800", "1000"}) == ("result", None, None, 2, 3)
    assert _state([run], set(THREE)) == ("result", None, None, 3, 3)


def test_a_result_stays_a_result_while_a_slot_runs_again() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", *DONE4)
    steps = _set(_set(steps, "0900", *FAILED_AT_MODEL), "1000", *DONE4)
    day = _run("d1", RunState.SUCCEEDED, 1, steps)
    queued = _rerun("s1", RunState.QUEUED, 2, "0900", claimed=False)
    running = _rerun("s1", RunState.RUNNING, 2, "0900", StepState.RUNNING)

    assert _state([day, queued], {"0800", "1000"}, queue_position=1) == (
        "result",
        None,
        None,
        2,
        3,
    )
    assert _state([day, running], {"0800", "1000"})[0] == "result"


def test_rule_4_a_version_without_a_day_run_is_cancelled() -> None:
    never = cancel_scoped_run(
        _run("d1", RunState.QUEUED, 1, plan_day_run(_slot_list(*THREE)), claimed=False),
        later(2),
    )

    assert _state([]) == ("cancelled", None, None, 0, 3)
    assert _state([never]) == ("cancelled", None, None, 0, 3)


def test_a_cancel_during_the_first_slot_is_cancelled() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", StepState.DONE, StepState.RUNNING)
    cancelled = cancel_scoped_run(_run("d1", RunState.RUNNING, 1, steps), later(3))

    assert _state([cancelled]) == ("cancelled", None, None, 0, 3)


def test_a_cancel_after_one_done_slot_is_a_result_of_one() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", *DONE4)
    steps = _set(steps, "0900", StepState.RUNNING)
    cancelled = cancel_scoped_run(_run("d1", RunState.RUNNING, 1, steps), later(3))

    assert _state([cancelled], {"0800"}) == ("result", None, None, 1, 3)


def test_a_cancel_after_one_slot_failed_is_failed() -> None:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", *FAILED_AT_MODEL)
    steps = _set(steps, "0900", StepState.RUNNING)
    cancelled = cancel_scoped_run(_run("d1", RunState.RUNNING, 1, steps), later(3))

    assert _state([cancelled]) == ("failed", None, None, 0, 3)


def test_rule_5_an_ended_day_run_without_a_priced_slot_is_failed() -> None:
    steps = _set(plan_day_run(_slot_list("0800")), "0800", *FAILED_AT_MODEL)

    assert _state([_run("d1", RunState.FAILED, 1, steps)], times=("0800",)) == (
        "failed",
        None,
        None,
        0,
        1,
    )


def _failed_day() -> Run:
    steps = plan_day_run(_slot_list(*THREE))
    for time in THREE:
        steps = _set(steps, time, *FAILED_AT_MODEL)
    return _run("d1", RunState.FAILED, 1, steps)


def _cancelled_day() -> Run:
    steps = _set(plan_day_run(_slot_list(*THREE)), "0800", StepState.RUNNING)
    return cancel_scoped_run(_run("d1", RunState.RUNNING, 1, steps), later(2))


def test_a_failed_and_a_cancelled_version_keep_their_state_while_a_slot_runs_again() -> None:
    for day, state in ((_failed_day(), "failed"), (_cancelled_day(), "cancelled")):
        queued = _rerun("s1", RunState.QUEUED, 5, "0900", claimed=False)
        running = _rerun("s1", RunState.RUNNING, 5, "0900", StepState.RUNNING)
        done = _rerun("s1", RunState.SUCCEEDED, 5, "0900", *DONE4)

        assert _state([day, queued])[0] == state
        assert _state([day, running])[0] == state
        assert _state([day, done], {"0900"}) == ("result", None, None, 1, 3)


def test_a_one_slot_failed_version_whose_rerun_is_cancelled_while_running_stays_failed() -> None:
    steps = _set(plan_day_run(_slot_list("0800")), "0800", *FAILED_AT_MODEL)
    day = _run("d1", RunState.FAILED, 1, steps)
    running = _rerun("s1", RunState.RUNNING, 2, "0800", StepState.RUNNING)

    assert _state([day, cancel_scoped_run(running, later(3))], times=("0800",))[0] == "failed"


def test_a_cancelled_version_whose_rerun_fails_stays_cancelled() -> None:
    failed = _rerun("s1", RunState.FAILED, 5, "0900", *FAILED_AT_MODEL)

    assert _state([_cancelled_day(), failed])[0] == "cancelled"


def test_a_simulation_run_is_never_read_as_the_day_run() -> None:
    simulation = make_run(
        "sim", kind=RunKind.SIMULATION, subject_id=V, state=RunState.RUNNING, started_at=RUN_T0
    )

    assert _state([_failed_day(), simulation])[0] == "failed"
    assert _state([simulation])[0] == "cancelled"


def test_a_day_requeued_after_a_restart_and_cancelled_is_a_result_of_what_it_priced() -> None:
    times = tuple(f"{hour:02d}00" for hour in range(6, 19))
    steps = plan_day_run(_slot_list(*times))
    steps = _set(_set(steps, "0600", *DONE4), "0700", *DONE4)
    steps = _set(steps, "0800", StepState.DONE, StepState.RUNNING)
    requeued = requeue_after_interruption(_run("d1", RunState.RUNNING, 1, steps))
    cancelled = cancel_scoped_run(requeued, later(9))
    assert (cancelled.started_at, cancelled.attempt) == (None, 2)

    assert _state([cancelled], {"0600", "0700"}, times=times) == ("result", None, None, 2, 13)
    slots = merged_slots([f"{V}.{t}" for t in times], [cancelled], {f"{V}.0600", f"{V}.0700"})
    assert slots[2].state == "failed"
    assert slots[2].failure is not None
    assert slots[2].failure.code == "stopped"
    assert {item.state for item in slots[3:]} == {"not_run"}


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
