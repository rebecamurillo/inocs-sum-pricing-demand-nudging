"""`play-data`'s pure rules: the inputs hash and the name of a stored day, the instance
parameters a set expects, the failed slots of a day, the `runs.json` document and the exit
code (CAP-5)."""

from dataclasses import replace
from datetime import date
from types import MappingProxyType

import pytest

from pricing_demo.domain.city_instances import InstanceParameters
from pricing_demo.domain.play_data import (
    PLAY_DATA_POLL_S,
    FailedSlot,
    PlayBuildFailed,
    PlayDataReport,
    PlayDayReport,
    day_inputs_hash,
    expected_parameters,
    failed_slots,
    play_data_exit_code,
    play_version_name,
)
from pricing_demo.domain.play_sets import PlayDay, PlayDayGrid
from pricing_demo.domain.runs import RunKind, RunScope, RunState, RunStep, StepName, StepState
from tests.support.runs import later, make_run

GRID = PlayDayGrid(
    "0800", "0900", 60, "first-tuesday", MappingProxyType({"0800": 140, "0900": 120})
)
DAY = PlayDay(
    id="d1-8",
    kind="cell",
    label_key=None,
    reference=False,
    options=MappingProxyType({"d1": "8"}),
    goals=MappingProxyType({"ridership_weight": 8, "lowest_price_chf": 0.5}),
    stock_scale=1,
    stock_rule="chained-stock",
)
TUESDAY = date(2025, 3, 11)
INSTANCE_VERSION = "play-fixture.v1"


def a_hash(
    day: PlayDay = DAY,
    grid: PlayDayGrid = GRID,
    resolved: date = TUESDAY,
    instance_version: str = INSTANCE_VERSION,
) -> str:
    return day_inputs_hash(day, grid, resolved, instance_version)


def test_the_poll_interval_is_five_seconds() -> None:
    assert PLAY_DATA_POLL_S == 5.0


def test_the_inputs_hash_is_twelve_hex_and_stable_for_equal_inputs() -> None:
    first = a_hash()

    assert len(first) == 12
    assert all(character in "0123456789abcdef" for character in first)
    assert a_hash() == first
    # The day id, kind and label are not inputs: only what the day is priced with.
    assert a_hash(replace(DAY, id="other", kind="model_default", label_key="x")) == first


def test_the_inputs_hash_reads_whole_numbers_and_floats_alike() -> None:
    as_floats = replace(
        DAY,
        goals=MappingProxyType({"ridership_weight": 8.0, "lowest_price_chf": 0.5}),
        stock_scale=1.0,
    )

    assert a_hash(as_floats) == a_hash()


@pytest.mark.parametrize(
    "changed",
    [
        {
            "day": replace(
                DAY, goals=MappingProxyType({"ridership_weight": 0, "lowest_price_chf": 0.5})
            )
        },
        {"day": replace(DAY, goals=MappingProxyType({"ridership_weight": 8}))},
        {"day": replace(DAY, stock_rule="seeded")},
        {"day": replace(DAY, stock_scale=1.5)},
        {
            "grid": replace(
                GRID, from_="0700", levels=MappingProxyType({"0700": 140, "0800": 140, "0900": 120})
            )
        },
        {
            "grid": replace(
                GRID, to="1000", levels=MappingProxyType({"0800": 140, "0900": 120, "1000": 100})
            )
        },
        {"grid": replace(GRID, every=30)},
        {"resolved": date(2025, 3, 18)},
        {"grid": replace(GRID, levels=MappingProxyType({"0800": 140, "0900": 130}))},
        {"instance_version": "play-fixture.v2"},
    ],
    ids=[
        "goal-value",
        "goal-absent",
        "stock-rule",
        "stock-scale",
        "from",
        "to",
        "every",
        "date",
        "level",
        "instance-version",
    ],
)
def test_the_inputs_hash_changes_with_each_input(changed: dict[str, object]) -> None:
    assert a_hash(**changed) != a_hash()  # type: ignore[arg-type]


def test_the_version_name_is_the_set_the_day_and_the_hash() -> None:
    assert play_version_name("fixture", "d1-8_d2-0p5", "0123456789ab") == (
        "play/fixture/d1-8_d2-0p5/0123456789ab"
    )


def test_the_expected_parameters_replace_only_the_named_ones() -> None:
    defaults = InstanceParameters(46.2, 6.14, 3000, 150, 50, 500, 7, 10, 1, 5, 0.2, 0.8, 5, 60)

    expected = expected_parameters(defaults, {"radius_m": 1000, "seed": 42})

    assert expected == replace(defaults, radius_m=1000, seed=42)
    assert expected_parameters(defaults, {}) == defaults


def step(slot: str, name: StepName, state: StepState, code: str | None = None) -> RunStep:
    return RunStep(0, name, state, slot=slot, failure_code=code)


def test_the_failed_slots_name_the_last_failed_step_of_each_unpriced_slot() -> None:
    version = "play-fixture.v1.A"
    slots = [f"{version}.0800", f"{version}.0900", f"{version}.1000"]
    day_run = replace(
        make_run("day", kind=RunKind.PRICING, state=RunState.FAILED),
        scope=RunScope.DAY,
        steps=(
            step(slots[0], StepName.PRICING_MODEL, StepState.DONE),
            step(slots[1], StepName.PRICING_MODEL, StepState.FAILED, "solver_no_solution"),
            step(slots[2], StepName.PRICING_MODEL, StepState.FAILED, "previous_slot_missing"),
        ),
    )
    rerun = replace(
        make_run("slot", kind=RunKind.PRICING, state=RunState.FAILED, queued_at=later(60)),
        scope=RunScope.SLOT,
        steps=(step(slots[1], StepName.ROUTES, StepState.FAILED, "trip_planner_unreachable"),),
    )
    cancelled = replace(
        make_run("other", kind=RunKind.PRICING, state=RunState.CANCELLED, queued_at=later(120)),
        steps=(step(slots[2], StepName.ROUTES, StepState.CANCELLED),),
    )

    found = failed_slots(slots, frozenset({slots[0]}), [day_run, rerun, cancelled])

    assert found == (
        FailedSlot("0900", "routes", "trip_planner_unreachable"),
        FailedSlot("1000", "pricing_model", "previous_slot_missing"),
    )
    assert failed_slots(slots, frozenset(slots), [day_run]) == ()
    # An unpriced slot with no failed step (a cancelled run) has no step and no code.
    assert failed_slots(slots[:1], frozenset(), []) == (FailedSlot("0800", None, None),)


def day_report(day_id: str, failed: tuple[FailedSlot, ...] = ()) -> PlayDayReport:
    return PlayDayReport(
        day_id=day_id,
        kind="cell",
        version_id=f"play-fixture.v1.{day_id}",
        version_name=f"play/fixture/{day_id}/0123456789ab",
        inputs_hash="0123456789ab",
        run_id="run-1",
        failed_slots=failed,
    )


def test_the_report_document_and_its_exit_code() -> None:
    good = day_report("a")
    bad = day_report("b", (FailedSlot("0900", "pricing_model", "solver_no_solution"),))
    report = PlayDataReport("fixture", "geneva-2026-11-26", INSTANCE_VERSION, TUESDAY, (good, bad))

    assert (good.state, bad.state) == ("succeeded", "failed")
    assert report.as_json() == {
        "set": "fixture",
        "dataset_id": "geneva-2026-11-26",
        "instance_version_id": INSTANCE_VERSION,
        "date": "2025-03-11",
        "days": [
            {
                "day_id": "a",
                "kind": "cell",
                "version_id": "play-fixture.v1.a",
                "version_name": "play/fixture/a/0123456789ab",
                "inputs_hash": "0123456789ab",
                "run_id": "run-1",
                "state": "succeeded",
                "failed_slots": [],
            },
            {
                "day_id": "b",
                "kind": "cell",
                "version_id": "play-fixture.v1.b",
                "version_name": "play/fixture/b/0123456789ab",
                "inputs_hash": "0123456789ab",
                "run_id": "run-1",
                "state": "failed",
                "failed_slots": [
                    {"slot": "0900", "step": "pricing_model", "code": "solver_no_solution"}
                ],
            },
        ],
    }
    assert play_data_exit_code(report) == 3
    assert play_data_exit_code(replace(report, days=(good,))) == 0


def test_the_errors_name_what_they_refuse() -> None:
    failed = PlayBuildFailed("play-fixture.v1", "run-7", "killed")

    assert (failed.version_id, failed.run_id, failed.failure_code) == (
        "play-fixture.v1",
        "run-7",
        "killed",
    )
    assert "play-fixture.v1" in str(failed)
    assert "killed" in str(failed)
