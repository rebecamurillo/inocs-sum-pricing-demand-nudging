from collections import Counter
from dataclasses import replace
from datetime import date
from typing import Any

import pytest

from pricing_demo.application.use_cases.get_day import GetDay
from pricing_demo.domain.day_runs import SlotFailure
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    NoResult,
    PricingVersionNotFound,
    new_draft_goals,
)
from pricing_demo.domain.runs import (
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    StepState,
)
from pricing_demo.domain.traveller_simulation import BalancedScore, SimulationRule
from tests.support.builds import MemoryBuilds
from tests.support.pricing_versions import price_slot
from tests.support.runs import T0, later, make_run
from tests.support.simulations import summary_row

INSTANCE = "geneva-3km.v1"
TIMES = ("0800", "0900", "1000", "1100", "1200")
DAY = DraftDay(
    date(2025, 3, 10),
    "0800",
    "1200",
    60,
    tuple(DraftSlot(time, 100 + 10 * index, time == "1200") for index, time in enumerate(TIMES)),
)


class Counted:
    """The adapter it wraps, with a count of the calls of each method."""

    def __init__(self, target: object) -> None:
        self._target = target
        self.calls: Counter[str] = Counter()

    def __getattr__(self, name: str) -> Any:
        found = getattr(self._target, name)
        if not callable(found):
            return found

        def counted(*args: Any, **kwargs: Any) -> Any:
            self.calls[name] += 1
            return found(*args, **kwargs)

        return counted


class Day:
    """A sealed version of five slots on the in-memory adapters, its reads counted."""

    def __init__(self) -> None:
        self.rig = MemoryBuilds()
        self.rig.status.value = replace(
            self.rig.status.value, simulation_rule=SimulationRule.of(BalancedScore())
        )
        self.version = self.rig.pricing.create_draft(
            INSTANCE, None, new_draft_goals(None), DAY, None, T0
        ).id
        self.rig.pricing.seal(self.version, T0)
        self.summaries = Counted(self.rig.slot_summaries)
        self.runs = Counted(self.rig.runs)
        self.solves = Counted(self.rig.solves)
        self.builds = Counted(self.rig.builds)
        self.use_case = GetDay(
            self.rig.pricing,
            self.rig.status,
            self.summaries,
            self.runs,
            self.solves,
            self.builds,
        )

    def slot(self, time: str) -> str:
        return f"{self.version}.{time}"

    def day_run(
        self, state: RunState = RunState.SUCCEEDED, steps: tuple[RunStep, ...] = (), **fields: Any
    ) -> None:
        fields.setdefault("started_at", None if state is RunState.QUEUED else later(2))
        self.rig.runs.add(
            make_run(
                "day",
                kind=RunKind.PRICING,
                subject_id=self.version,
                state=state,
                queued_at=later(1),
                steps=steps
                or tuple(
                    RunStep(position=index + 1, step=StepName.ROUTES, state=StepState.DONE,
                            slot=self.slot(time), started_at=later(2), finished_at=later(3))
                    for index, time in enumerate(TIMES)
                ),
                **fields,
            )
        )  # fmt: skip

    def slot_run(self, run_id: str, time: str, state: RunState, at: float) -> None:
        self.rig.runs.add(
            make_run(
                run_id,
                kind=RunKind.PRICING,
                subject_id=self.version,
                state=state,
                queued_at=later(at),
                started_at=None if state is RunState.QUEUED else later(at),
                scope=RunScope.SLOT,
                slot=self.slot(time),
                steps=(
                    RunStep(
                        position=1,
                        step=StepName.ROUTES,
                        state=StepState.PENDING if state is RunState.QUEUED else StepState.RUNNING,
                        slot=self.slot(time),
                        started_at=None if state is RunState.QUEUED else later(at),
                    ),
                ),
            )
        )

    def summarise(self, time: str) -> None:
        self.rig.slot_summaries.put(summary_row(self.slot(time)))


@pytest.fixture
def day() -> Day:
    return Day()


def test_the_day_reads_the_summaries_the_runs_and_the_priced_ness_once_for_all_slots(
    day: Day,
) -> None:
    day.day_run()
    for time in TIMES:
        price_slot(day.rig, day.version, day.slot(time))
        day.summarise(time)

    view = day.use_case.execute(day.version)

    assert [item.state for item in view.slots] == ["summarised"] * 5
    assert day.summaries.calls == Counter({"current": 1})
    assert day.runs.calls == Counter({"runs_of_pricing_version": 1})
    assert day.solves.calls == Counter({"priced_inputs_of": 1})
    assert day.builds.calls == Counter({"latest_succeeded_build_run": 1})


def test_each_slot_reads_its_state_with_its_level_and_summary(day: Day) -> None:
    day.day_run()
    for time in ("0800", "0900", "1100", "1200"):
        price_slot(day.rig, day.version, day.slot(time))
    day.summarise("0800")
    # 1000 is not priced; 1100 and 1200 are priced again, one queued and one running.
    day.slot_run("queued", "1100", RunState.QUEUED, 50)
    day.slot_run("running", "1200", RunState.RUNNING, 40)

    view = day.use_case.execute(day.version)

    assert [(item.slot.time, item.state) for item in view.slots] == [
        ("0800", "summarised"),
        ("0900", "not_summarised"),
        ("1000", "not_priced"),
        ("1100", "waiting_again"),
        ("1200", "running_again"),
    ]
    assert [item.slot.level for item in view.slots] == [100, 110, 120, 130, 140]
    assert [item.slot.is_last for item in view.slots] == [False] * 4 + [True]
    assert view.slots[0].summary == summary_row(day.slot("0800"))
    assert view.slots[1].summary is None
    assert view.figures is not None
    assert view.figures.runs == 1


def test_a_run_of_the_slots_not_priced_reads_each_slot_waiting_running_or_ended(
    day: Day,
) -> None:
    day.day_run()
    for time in ("0800", "0900"):
        price_slot(day.rig, day.version, day.slot(time))

    def step(position: int, time: str, state: StepState) -> RunStep:
        started = None if state is StepState.PENDING else later(61)
        return RunStep(
            position=position,
            step=StepName.ROUTES,
            state=state,
            slot=day.slot(time),
            started_at=started,
            failure_code="trip_planner_unreachable" if state is StepState.FAILED else None,
        )

    # 1000 failed in this run, 1100 runs, 1200 waits: the run goes on after a failed slot.
    day.rig.runs.add(
        make_run(
            "slots",
            kind=RunKind.PRICING,
            subject_id=day.version,
            state=RunState.RUNNING,
            queued_at=later(60),
            started_at=later(60),
            scope=RunScope.SLOTS,
            steps=(
                step(1, "1000", StepState.FAILED),
                step(2, "1100", StepState.RUNNING),
                step(3, "1200", StepState.PENDING),
            ),
        )
    )

    view = day.use_case.execute(day.version)

    assert [(item.slot.time, item.state) for item in view.slots] == [
        ("0800", "not_summarised"),
        ("0900", "not_summarised"),
        ("1000", "not_priced"),
        ("1100", "running_again"),
        ("1200", "waiting_again"),
    ]


def test_a_queued_run_of_the_slots_not_priced_reads_each_of_its_slots_waiting(day: Day) -> None:
    day.day_run()
    price_slot(day.rig, day.version, day.slot("0800"))
    day.rig.runs.add(
        make_run(
            "slots",
            kind=RunKind.PRICING,
            subject_id=day.version,
            state=RunState.QUEUED,
            queued_at=later(60),
            scope=RunScope.SLOTS,
            steps=tuple(
                RunStep(position=at, step=StepName.ROUTES, slot=day.slot(time))
                for at, time in enumerate(TIMES[1:], start=1)
            ),
        )
    )

    view = day.use_case.execute(day.version)

    assert [item.state for item in view.slots] == ["not_summarised"] + ["waiting_again"] * 4


def test_a_slot_failure_comes_from_the_latest_run_that_touched_it(day: Day) -> None:
    def failed(position: int, time: str, reason: str) -> RunStep:
        return RunStep(
            position=position,
            step=StepName.PRICING_MODEL,
            state=StepState.FAILED,
            slot=day.slot(time),
            started_at=later(2),
            finished_at=later(3),
            failure_code="solver_no_solution",
            reason=reason,
        )

    day.day_run(
        RunState.SUCCEEDED,
        steps=(
            failed(1, "0800", "first"),
            failed(2, "0900", "day"),
            RunStep(position=3, step=StepName.ROUTES, state=StepState.DONE, slot=day.slot("1000")),
        ),
    )
    day.rig.runs.add(
        make_run(
            "again",
            kind=RunKind.PRICING,
            subject_id=day.version,
            state=RunState.SUCCEEDED,
            queued_at=later(60),
            started_at=later(60),
            scope=RunScope.SLOT,
            slot=day.slot("0800"),
            steps=(failed(1, "0800", "again"),),
        )
    )
    price_slot(day.rig, day.version, day.slot("1000"))

    view = day.use_case.execute(day.version)

    failures = {item.slot.time: item.failure for item in view.slots}
    assert failures["0800"] == SlotFailure("pricing_model", "solver_no_solution", "again")
    assert failures["0900"] == SlotFailure("pricing_model", "solver_no_solution", "day")
    assert failures["1000"] is None
    assert failures["1100"] is None


def test_no_rule_reported_gives_every_priced_slot_not_summarised_and_reads_no_summary(
    day: Day,
) -> None:
    day.rig.status.value = replace(day.rig.status.value, simulation_rule=None)
    day.day_run()
    price_slot(day.rig, day.version, day.slot("0800"))
    day.summarise("0800")

    view = day.use_case.execute(day.version)

    assert [item.state for item in view.slots] == ["not_summarised"] + ["not_priced"] * 4
    assert view.figures is None
    assert day.summaries.calls == Counter()


def test_a_slot_priced_under_an_earlier_rule_reads_not_summarised(day: Day) -> None:
    day.day_run()
    price_slot(day.rig, day.version, day.slot("0800"))
    day.rig.slot_summaries.put(summary_row(day.slot("0800"), rule_version=0))

    view = day.use_case.execute(day.version)

    assert view.slots[0].state == "not_summarised"


def test_the_day_answers_its_compute_time_and_instance_build(day: Day) -> None:
    day.day_run()
    day.rig.runs.add(
        make_run(
            "build",
            subject_id=INSTANCE,
            state=RunState.SUCCEEDED,
            finished_at=later(3600),
            steps=(),
        )
    )

    view = day.use_case.execute(day.version)

    assert view.compute_time.totals.runs == 5
    assert view.compute_time.instance_build is not None
    assert view.compute_time.instance_build.finished_on == later(3600).date()


def test_an_unknown_version_is_not_found(day: Day) -> None:
    with pytest.raises(PricingVersionNotFound):
        day.use_case.execute("nope")


def test_a_draft_has_no_day(day: Day) -> None:
    draft = day.rig.pricing.create_draft(INSTANCE, None, new_draft_goals(None), DAY, None, T0)

    with pytest.raises(NoResult):
        day.use_case.execute(draft.id)


def test_a_day_run_queued_and_never_claimed_has_no_day(day: Day) -> None:
    day.day_run(RunState.QUEUED)

    with pytest.raises(NoResult):
        day.use_case.execute(day.version)


def test_a_day_run_queued_again_after_a_restart_has_its_day(day: Day) -> None:
    day.day_run(RunState.QUEUED, attempt=2)

    view = day.use_case.execute(day.version)

    assert len(view.slots) == 5


def test_a_sealed_version_whose_day_run_was_cancelled_while_queued_has_no_day(day: Day) -> None:
    day.day_run(RunState.CANCELLED, started_at=None)

    with pytest.raises(NoResult):
        day.use_case.execute(day.version)
