from dataclasses import replace
from datetime import date

import pytest

from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.day_runs import plan_day_run
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    NoResult,
    PricingVersionNotFound,
    SimulationCurrent,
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
from pricing_demo.domain.slot_states import day_run_of, merged_slot_state
from pricing_demo.domain.system_status import ComponentName, ComponentStatus, SystemStatus
from pricing_demo.domain.traveller_simulation import BalancedScore, SimulationRule
from tests.support.builds import MemoryBuilds, unavailable
from tests.support.pricing_versions import ONE_SLOT_DAY, sealed_pricing_version
from tests.support.pricing_versions import _a_solution as a_solution
from tests.support.pricing_versions import _solve_artifact as solve_artifact
from tests.support.runs import T0, later, make_run
from tests.support.simulations import simulate_under

VERSION = "geneva-3km.v1"

V1 = BalancedScore()
V2 = BalancedScore(0.6, 0.4, rule_version=2)


def live(status: SystemStatus, rule: BalancedScore | None) -> SystemStatus:
    return replace(status, simulation_rule=None if rule is None else SimulationRule.of(rule))


def rig_with_result(current: BalancedScore | None = V2) -> tuple[MemoryBuilds, str]:
    """A sealed version whose pricing run succeeded, its slot priced under rule v1."""
    rig = MemoryBuilds()
    version = rig.pricing.create_draft(
        VERSION, None, new_draft_goals(None), ONE_SLOT_DAY, None, T0
    ).id
    sealed_pricing_version(rig, version, RunState.SUCCEEDED, priced=True)
    rig.status.value = live(rig.status.value, current)
    return rig, version


def stored(rig: MemoryBuilds, run_id: str) -> Run:
    run = rig.runs.get(run_id)
    assert run is not None
    return run


def test_a_simulation_run_with_one_step_per_target_slot_is_queued() -> None:
    rig, version = rig_with_result()

    run = rig.simulate.execute(version)

    found = stored(rig, run.id)
    assert (found.kind, found.state, found.queued_at) == (RunKind.SIMULATION, RunState.QUEUED, T0)
    assert found.scope is RunScope.DAY
    assert (found.subject.type, found.subject.id) == (SubjectType.PRICING_VERSION, version)
    assert [(item.position, item.step, item.slot) for item in found.steps] == [
        (1, StepName.TRAVELLER_SIMULATION, f"{version}.0830")
    ]


def test_a_version_simulated_with_one_scheme_only_under_the_current_rule_is_queued() -> None:
    rig, version = rig_with_result()
    simulate_under(rig.simulations, version, f"{version}.0830", V2, ("flat",))

    run = rig.simulate.execute(version)

    assert stored(rig, run.id).state is RunState.QUEUED


def test_an_unknown_version_is_refused() -> None:
    rig = MemoryBuilds()

    with pytest.raises(PricingVersionNotFound):
        rig.simulate.execute("geneva-3km.v1.Q")


@pytest.mark.parametrize("kind", [RunKind.PRICING, RunKind.SIMULATION])
@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING])
def test_a_version_with_an_active_run_of_any_kind_is_refused_with_that_run(
    kind: RunKind, state: RunState
) -> None:
    rig, version = rig_with_result()
    rig.runs.add(
        make_run("r-active", kind=kind, subject_id=version, state=state, queued_at=later(5))
    )

    with pytest.raises(RunActive) as refusal:
        rig.simulate.execute(version)

    assert refusal.value.run_id == "r-active"
    assert len(rig.runs.list_by_states(list(RunState))) == 2


@pytest.mark.parametrize(
    "state", [RunState.FAILED, RunState.CANCELLED, RunState.QUEUED, RunState.RUNNING]
)
def test_a_version_whose_pricing_run_did_not_succeed_has_no_result(state: RunState) -> None:
    rig = MemoryBuilds()
    version = rig.pricing.create_draft(
        VERSION, None, new_draft_goals(None), ONE_SLOT_DAY, None, T0
    ).id
    sealed_pricing_version(rig, version, state)

    with pytest.raises((NoResult, RunActive)) as refusal:
        rig.simulate.execute(version)

    assert isinstance(refusal.value, RunActive) is (state in (RunState.QUEUED, RunState.RUNNING))


def test_a_draft_has_no_result() -> None:
    rig = MemoryBuilds()
    version = rig.pricing.create_draft(
        VERSION, None, new_draft_goals(None), ONE_SLOT_DAY, None, T0
    ).id

    with pytest.raises(NoResult):
        rig.simulate.execute(version)

    assert rig.runs.list_by_states(list(RunState)) == []


def test_a_simulation_run_that_succeeded_after_the_pricing_run_does_not_hide_the_result() -> None:
    rig, version = rig_with_result()
    rig.runs.add(
        make_run(
            "r-sim",
            kind=RunKind.SIMULATION,
            subject_id=version,
            state=RunState.FAILED,
            queued_at=later(9),
        )
    )

    assert stored(rig, rig.simulate.execute(version).id).state is RunState.QUEUED


@pytest.mark.parametrize("down", [ComponentName.RUNNER, ComponentName.STORAGE])
def test_a_missing_worker_or_storage_is_refused_with_its_reason(down: ComponentName) -> None:
    rig, version = rig_with_result()
    rig.status.value = unavailable(down)

    with pytest.raises(ComponentUnavailable) as refusal:
        rig.simulate.execute(version)

    assert [item.component for item in refusal.value.reasons] == [down]
    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_neither_the_solver_nor_the_trip_planner_refuses_a_simulation() -> None:
    rig, version = rig_with_result()
    rig.status.value = live(
        unavailable(ComponentName.SOLVER, ComponentName.TRIP_PLANNER, ComponentName.PACKAGE), V2
    )

    run = rig.simulate.execute(version)

    assert stored(rig, run.id).state is RunState.QUEUED


def test_both_schemes_already_simulated_with_the_current_rule_are_refused() -> None:
    rig, version = rig_with_result()
    simulate_under(rig.simulations, version, f"{version}.0830", V2)

    with pytest.raises(SimulationCurrent):
        rig.simulate.execute(version)

    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_the_rule_is_the_whole_triple_not_the_version_alone() -> None:
    rig, version = rig_with_result(current=BalancedScore(0.7, 0.3, rule_version=2))
    simulate_under(rig.simulations, version, f"{version}.0830", V2)

    assert stored(rig, rig.simulate.execute(version).id).state is RunState.QUEUED


def test_the_refusals_come_in_order() -> None:
    rig, version = rig_with_result()
    simulate_under(rig.simulations, version, f"{version}.0830", V2)
    rig.status.value = unavailable(ComponentName.RUNNER)
    rig.runs.add(make_run("r-active", kind=RunKind.SIMULATION, subject_id=version))

    with pytest.raises(RunActive):
        rig.simulate.execute(version)

    rig.runs.update("r-active", lambda run: replace(run, state=RunState.FAILED))
    with pytest.raises(ComponentUnavailable):
        rig.simulate.execute(version)

    rig.status.value = live(rig.status.value, V2)
    rig.status.value = SystemStatus.of(
        [ComponentStatus.ready(name) for name in ComponentName], SimulationRule.of(V2)
    )
    with pytest.raises(SimulationCurrent):
        rig.simulate.execute(version)


# A day of three slots (story h2-5): one step per target slot, in slot order.

TIMES = ("0830", "0930", "1030")
THREE_SLOT_DAY = DraftDay(
    date(2025, 3, 10),
    "0830",
    "1030",
    60,
    tuple(DraftSlot(time, 100, time == TIMES[-1]) for time in TIMES),
)
D, F, C = StepState.DONE, StepState.FAILED, StepState.CANCELLED


def day_rig(
    priced: dict[str, BalancedScore],
    solved_only: tuple[str, ...] = (),
    current: BalancedScore | None = V2,
) -> tuple[MemoryBuilds, str]:
    """A sealed three-slot version with its ended day run: each slot of `priced` has a solve
    with a solution and both schemes under its rule; each slot of `solved_only` failed at
    `traveller_simulation` (a solve, no simulation); every other slot failed at `routes`."""
    rig = MemoryBuilds()
    version = rig.pricing.create_draft(
        VERSION, None, new_draft_goals(None), THREE_SLOT_DAY, None, T0
    ).id
    rig.pricing.seal(version, later(1))
    states = {
        time: (D, D, D, D)
        if time in priced
        else (D, D, D, F)
        if time in solved_only
        else (F, C, C, C)
        for time in TIMES
    }
    steps = tuple(
        replace(item, state=states[item.slot.rsplit(".", 1)[-1]][(item.position - 1) % 4])
        for item in plan_day_run(rig.pricing.slots_of(version))
        if item.slot is not None
    )
    rig.runs.add(
        make_run(
            "day",
            kind=RunKind.PRICING,
            subject_id=version,
            state=RunState.SUCCEEDED,
            queued_at=later(2),
            started_at=later(3),
            steps=steps,
        )
    )
    for time in (*priced, *solved_only):
        slot = f"{version}.{time}"
        rig.solves.store(solve_artifact(f"solve-{slot}"), a_solution(), version, slot, T0)
    for time, rule in priced.items():
        simulate_under(rig.simulations, version, f"{version}.{time}", rule)
    rig.status.value = live(rig.status.value, current)
    return rig, version


def targets(run: Run) -> list[tuple[int, StepName, str | None]]:
    return [(item.position, item.step, item.slot) for item in run.steps]


def test_one_step_per_priced_slot_not_current_in_slot_order() -> None:
    rig, version = day_rig({"0830": V1, "0930": V2, "1030": V1})

    run = stored(rig, rig.simulate.execute(version).id)

    assert (run.kind, run.scope) == (RunKind.SIMULATION, RunScope.DAY)
    assert targets(run) == [
        (1, StepName.TRAVELLER_SIMULATION, f"{version}.0830"),
        (2, StepName.TRAVELLER_SIMULATION, f"{version}.1030"),
    ]


def test_a_slot_that_failed_is_never_a_target() -> None:
    rig, version = day_rig({"0830": V1, "1030": V1})

    run = stored(rig, rig.simulate.execute(version).id)

    assert [item.slot for item in run.steps] == [f"{version}.0830", f"{version}.1030"]


def test_a_slot_with_a_solve_and_no_simulation_is_not_a_target_and_stays_failed() -> None:
    rig, version = day_rig({"0830": V1, "1030": V1}, solved_only=("0930",))
    unpriced = f"{version}.0930"
    assert unpriced not in rig.pricing.priced_slots(version)

    queued = stored(rig, rig.simulate.execute(version).id)

    assert [item.slot for item in queued.steps] == [f"{version}.0830", f"{version}.1030"]
    # The run ends, both its slots simulated under the current rule.
    for item in queued.steps:
        assert item.slot is not None
        simulate_under(rig.simulations, version, item.slot, V2)
    rig.runs.update(
        queued.id,
        lambda run: replace(
            run,
            state=RunState.SUCCEEDED,
            started_at=later(10),
            finished_at=later(11),
            steps=tuple(replace(item, state=D) for item in run.steps),
        ),
    )
    runs = rig.runs.list_by_states(list(RunState))
    merged = merged_slot_state(unpriced, runs, unpriced in rig.pricing.priced_slots(version))
    assert merged.state == "failed"
    assert merged.failure is not None
    assert merged.failure.step == "traveller_simulation"


def test_every_priced_slot_current_is_refused() -> None:
    rig, version = day_rig({"0830": V2, "0930": V2}, solved_only=("1030",))

    with pytest.raises(SimulationCurrent):
        rig.simulate.execute(version)

    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_with_no_rule_reported_every_priced_slot_is_a_target() -> None:
    rig, version = day_rig({"0830": V2, "1030": V1}, current=None)

    run = stored(rig, rig.simulate.execute(version).id)

    assert [item.slot for item in run.steps] == [f"{version}.0830", f"{version}.1030"]


def test_a_day_with_no_priced_slot_has_no_result() -> None:
    rig, version = day_rig({}, solved_only=("0830",))

    with pytest.raises(NoResult):
        rig.simulate.execute(version)

    assert len(rig.runs.list_by_states(list(RunState))) == 1


def test_a_simulation_run_is_never_the_versions_day_run() -> None:
    rig, version = day_rig({"0830": V1, "0930": V1, "1030": V1})
    state_before = rig.pricing.version_state(version)

    queued = rig.simulate.execute(version)

    def unchanged() -> None:
        runs = rig.runs.list_by_states(list(RunState))
        assert rig.pricing.version_state(version) == state_before
        day = day_run_of(runs)
        assert day is not None
        assert day.id == "day"

    unchanged()
    rig.runs.update(
        queued.id, lambda run: replace(run, state=RunState.RUNNING, started_at=later(10))
    )
    unchanged()
    rig.runs.update(
        queued.id,
        lambda run: replace(
            run,
            state=RunState.SUCCEEDED,
            finished_at=later(11),
            steps=tuple(replace(item, state=D) for item in run.steps),
        ),
    )
    unchanged()


def test_the_refusals_of_a_day_come_in_order() -> None:
    rig, version = day_rig({"0830": V2}, current=V2)
    rig.status.value = unavailable(ComponentName.RUNNER)

    # Every slot current and the runner down: the component refusal comes first.
    with pytest.raises(ComponentUnavailable):
        rig.simulate.execute(version)

    rig.runs.add(make_run("r-active", kind=RunKind.SIMULATION, subject_id=version))
    with pytest.raises(RunActive):
        rig.simulate.execute(version)


def test_no_priced_slot_is_refused_before_a_missing_component() -> None:
    rig, version = day_rig({}, solved_only=("0830",))
    rig.status.value = unavailable(ComponentName.RUNNER)

    with pytest.raises(NoResult):
        rig.simulate.execute(version)
