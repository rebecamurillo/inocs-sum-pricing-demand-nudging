import threading
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

from pricing_demo.application.ports.simulations import SimulationLink, StoredSimulation
from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.failure_codes import SIMULATION_CHECK_FAILED, SOLVER_NO_SOLUTION
from pricing_demo.domain.pricing_keys import (
    KEPT_SIMULATION_REASON,
    KEPT_SOLVE_REASON,
    simulation_key,
)
from pricing_demo.domain.pricing_versions import AlreadyRun, DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.read_model import RouteFailure
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import Run, RunState, RunStep, StepName, StepState
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION, SlotSummary
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from pricing_demo.domain.traveller_simulation import (
    CHECK_CONSERVATION,
    BalancedScore,
    PriceScheme,
    SimulationCheckFailed,
    SimulationInstance,
    SimulationOutputs,
)
from pricing_demo.infrastructure.fakes.route_failures import InMemoryRouteFailures
from pricing_demo.infrastructure.fakes.simulations import InMemorySimulations
from tests.support.builds import MANIFEST
from tests.support.pricing_runs import (
    INSTANCE_VERSION,
    SLOT,
    PricingRig,
    model_step,
    simulation_step,
    slot_id_of,
)
from tests.support.runs import T0


@pytest.fixture
def rig(tmp_path: Path) -> PricingRig:
    return PricingRig(tmp_path)


def links(rig: PricingRig, version: str) -> dict[str, str]:
    return {
        item.price_scheme: item.simulation_key for item in rig.rig.simulations.links_of(version)
    }


def simulation(rig: PricingRig, key: str) -> StoredSimulation:
    found = rig.rig.simulations.get(key)
    assert found is not None
    return found


class CountingRule(BalancedScore):
    """The rule, counting the simulations it runs."""

    calls = 0

    def simulate(self, instance: SimulationInstance, scheme: PriceScheme) -> SimulationOutputs:
        type(self).calls += 1
        return super().simulate(instance, scheme)


class BrokenRule(BalancedScore):
    def simulate(self, instance: SimulationInstance, scheme: PriceScheme) -> SimulationOutputs:
        raise SimulationCheckFailed(CHECK_CONSERVATION)


def test_a_run_simulates_with_the_models_prices_and_with_the_flat_price(rig: PricingRig) -> None:
    version = rig.version()

    run = rig.run(version)

    assert run.state is RunState.SUCCEEDED
    assert [item.state for item in run.steps] == [StepState.DONE] * 4
    found = links(rig, version)
    assert set(found) == {"model_prices", "flat"}
    model, flat = simulation(rig, found["model_prices"]), simulation(rig, found["flat"])
    assert (model.scheme_kind, flat.scheme_kind) == ("model_prices", "flat")
    assert model.solve_key == rig.rig.solves.solve_key_of(version, slot_id_of(version))
    assert (flat.flat_price_kind, flat.flat_price_amount_chf) == ("per_ride", 1.0)
    assert (flat.solve_key, model.flat_price_amount_chf) == (None, None)
    for stored in (model, flat):
        assert (stored.pt_fare_chf, stored.car_parking_fee_chf) == (2.0, 2.8)
        assert stored.outputs.rule_id == "balanced-score"
        assert stored.demonstrator_version == "0.1.0"
        assert stored.adapter == "domain"
    link = rig.rig.simulations.links_of(version)[0]
    assert (link.slot_id, link.rule_id, link.rule_version) == (
        slot_id_of(version),
        "balanced-score",
        1,
    )


def test_the_two_simulations_differ_when_the_flat_price_undercuts_the_model(
    rig: PricingRig,
) -> None:
    # A bike ride at a flat price of 0 costs a traveller the fare only, as public transport
    # alone does, and is a little faster: the flat scheme offers every bike option, the model
    # only the options it prices (and none from hub H6).
    version = rig.version(flat_price_per_ride_chf=0.0)
    rig.run(version)
    found = links(rig, version)

    model, flat = simulation(rig, found["model_prices"]), simulation(rig, found["flat"])

    assert flat.outputs.bike_rides > 0
    assert model.outputs.bike_rides == 0
    assert model.outputs.options != flat.outputs.options
    assert (
        sum(model.outputs.travellers_per_mode.values()) + model.outputs.unserved
        == sum(flat.outputs.travellers_per_mode.values()) + flat.outputs.unserved
    )


def test_the_step_reports_the_counts_of_each_simulation(rig: PricingRig) -> None:
    run = rig.run(rig.version())

    counts = simulation_step(run).counts

    assert counts["reused"] == []
    for scheme in ("model_prices", "flat"):
        assert set(counts[scheme]) == {"travellers", "displaced", "bike_rides"}
        assert counts[scheme]["travellers"] > 0


def test_a_version_with_the_same_flat_price_fare_and_parking_fee_shares_the_flat_simulation(
    rig: PricingRig,
) -> None:
    first = rig.version()
    third = rig.version(cost_bike_chf=1.4, ridership_weight=3.0)
    rig.run(first)
    before = links(rig, first)

    run = rig.run(third)

    after = links(rig, third)
    assert after["flat"] == before["flat"]
    assert after["model_prices"] != before["model_prices"]
    assert simulation_step(run).state is StepState.DONE
    assert simulation_step(run).counts["reused"] == ["flat"]
    assert "flat" not in simulation_step(run).counts
    flats = [
        key
        for key in {*links(rig, first).values(), *after.values()}
        if simulation(rig, key).scheme_kind == "flat"
    ]
    assert len(set(flats)) == 1


def test_a_different_fare_or_flat_price_makes_a_different_flat_simulation(rig: PricingRig) -> None:
    first = rig.version()
    rig.run(first)

    other_flat = rig.version(flat_price_per_ride_chf=2.5)
    rig.run(other_flat)

    assert links(rig, other_flat)["flat"] != links(rig, first)["flat"]
    # Same solver inputs: the model-price simulation is shared.
    assert links(rig, other_flat)["model_prices"] == links(rig, first)["model_prices"]


def test_a_version_identical_in_every_goal_keeps_both_steps(rig: PricingRig) -> None:
    first, second = rig.version(), rig.version()
    rig.run(first)

    run = rig.run(second)

    assert [item.state for item in run.steps] == [StepState.KEPT] * 4
    assert model_step(run).reason == KEPT_SOLVE_REASON
    assert simulation_step(run).reason == KEPT_SIMULATION_REASON
    assert run.state is RunState.SUCCEEDED
    assert links(rig, second) == links(rig, first)


def test_a_stopped_simulation_writes_nothing(rig: PricingRig) -> None:
    version = rig.version()
    queued = rig.rig.run_pricing.execute(version)
    rig.process.execute()
    rig.rig.runs.update(
        queued.id,
        lambda run: replace(
            run,
            state=RunState.RUNNING,
            steps=tuple(
                replace(item, state=StepState.PENDING)
                if item.step is StepName.TRAVELLER_SIMULATION
                else item
                for item in run.steps
            ),
        ),
    )
    stored_run = rig.stored(queued.id)
    rig.rig.simulations.drop_version([version])
    rig.rig.simulations.remove_unlinked()
    stop = threading.Event()
    stop.set()

    outcome = rig.simulation.execute(stored_run, simulation_step(stored_run), stop)

    assert outcome.stopped is True
    assert rig.rig.simulations.links_of(version) == []


def test_a_broken_check_fails_the_step_keeps_the_solve_and_writes_no_simulation(
    rig: PricingRig,
) -> None:
    rig.use_rule(BrokenRule())
    version = rig.version()

    run = rig.run(version)

    assert (run.state, model_step(run).state, simulation_step(run).state) == (
        RunState.FAILED,
        StepState.DONE,
        StepState.FAILED,
    )
    assert run.failure is not None
    # The day run records its failed slot's code; the step keeps its own.
    assert (run.failure.step, run.failure.code) == ("traveller_simulation", "stopped")
    assert simulation_step(run).failure_code == SIMULATION_CHECK_FAILED
    assert "conservation" in run.failure.reason
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is not None
    assert rig.rig.simulations.links_of(version) == []


def test_run_again_after_a_broken_check_keeps_the_solve_and_simulates(rig: PricingRig) -> None:
    rig.use_rule(BrokenRule())
    version = rig.version()
    failed = rig.run(version)
    rig.use_rule(BalancedScore())
    # A slot re-run needs the trip planner reported and the day run's manifest hash (story
    # h2-4 criterion 1); the rig's worker records no hash at the claim.
    rig.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.rig.runs.update(
        failed.id, lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(MANIFEST))
    )

    queued = rig.rig.run_pricing_slot.execute(version, SLOT)
    assert rig.process.execute() is True
    run = rig.stored(queued.id)

    assert run.state is RunState.SUCCEEDED
    assert [item.state for item in run.steps] == [StepState.KEPT] * 3 + [StepState.DONE]
    assert set(links(rig, version)) == {"model_prices", "flat"}
    # The day ran once: running it again is refused (story h2-4 criterion 2).
    with pytest.raises(AlreadyRun):
        rig.rig.run_pricing.execute(version)


def test_a_solve_that_failed_leaves_the_simulation_step_unrun(rig: PricingRig) -> None:
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION}}
    )

    run = rig.run(rig.version())

    # Cancelled with its failed slot (criterion 1 of story h2-3): it never began.
    assert simulation_step(run).state is StepState.CANCELLED
    assert simulation_step(run).started_at is None


def test_a_simulation_runs_only_for_the_schemes_not_stored(rig: PricingRig) -> None:
    CountingRule.calls = 0
    rig.use_rule(CountingRule())
    first, third = rig.version(), rig.version(cost_bike_chf=1.4)

    rig.run(first)
    assert CountingRule.calls == 2
    rig.run(third)

    assert CountingRule.calls == 3


def test_a_version_without_a_stored_solve_fails_the_step_with_its_reason(rig: PricingRig) -> None:
    version = rig.version()
    queued = rig.rig.run_pricing.execute(version)
    # The slot's instance exists: what is missing is the solve.
    rig.prepare_slot(queued.id)

    outcome = rig.simulation.execute(queued, simulation_step(queued), threading.Event())

    assert outcome.failure_code == STAGE_ERROR
    assert "solve" in (outcome.failure_reason or "")
    assert rig.simulation.keep(queued, simulation_step(queued)) is False


def test_an_instance_stored_without_the_car_costs_fails_the_step_as_a_stage_error(
    rig: PricingRig,
) -> None:
    # The slot's instance exists once the worker has reached its travellers step: a first
    # version is run, then its instance is stripped of the car costs.
    first = rig.run(rig.version())
    instance_key = rig.rig.artifacts.links_of_slot(slot_id_of(first.subject.id))[
        StepName.TRAVELLERS_AND_BIKES
    ]
    batch = rig.rig.read_model._batch(instance_key)  # the fake read model keeps its batches
    assert batch is not None
    bare = tuple(
        replace(row, car_cost_chf=None, parking_time_min=None) for row in batch.route_options
    )
    rig.rig.read_model.ingest(replace(batch, route_options=bare))
    # Another flat price: its simulation key differs from the first's, so the step runs.
    version = rig.version(flat_price_per_ride_chf=2.5)

    run = rig.run(version)

    travellers = rig.step(run, StepName.TRAVELLERS_AND_BIKES)
    assert (travellers.state, travellers.input_key) == (StepState.KEPT, instance_key)

    assert run.state is RunState.FAILED
    assert run.failure is not None
    assert (run.failure.step, run.failure.code) == ("traveller_simulation", "stopped")
    assert simulation_step(run).failure_code == STAGE_ERROR
    assert "ValueError" in run.failure.reason


class FailingStore(InMemorySimulations):
    def store(self, new: object, links: object, *, summary: object = None) -> None:
        raise RuntimeError("the database went away")


def test_a_failed_store_fails_the_step_as_a_stage_error(rig: PricingRig) -> None:
    rig.simulation._simulations = FailingStore()
    version = rig.version()

    run = rig.run(version)

    assert run.failure is not None
    assert (run.failure.code, run.failure.reason) == (
        "stopped",
        "RuntimeError: the database went away",
    )
    assert simulation_step(run).failure_code == STAGE_ERROR


def test_the_link_names_the_rule_it_was_made_with(rig: PricingRig) -> None:
    version = rig.version()
    rig.run(version)

    found: list[SimulationLink] = rig.rig.simulations.links_of(version)

    assert {(item.rule_id, item.rule_version) for item in found} == {("balanced-score", 1)}


def test_the_rule_is_read_once_per_execution_and_a_changed_rule_adds_new_simulations(
    rig: PricingRig,
) -> None:
    reads: list[BalancedScore] = []
    current = [BalancedScore()]

    def source() -> BalancedScore:
        reads.append(current[0])
        return current[0]

    rig.use_rule_source(source)
    version = rig.version()
    done = rig.run(version)
    first = links(rig, version)
    first_simulations = {key: simulation(rig, key) for key in first.values()}

    current[0] = BalancedScore(0.6, 0.4, rule_version=2)
    reads.clear()
    # A simulation run of the version: its single step is the traveller simulation.
    step = simulation_step(done)
    assert rig.simulation.keep(done, step) is False
    assert len(reads) == 1
    reads.clear()
    outcome = rig.simulation.execute(done, step, threading.Event())

    assert len(reads) == 1
    assert outcome.failure_code is None
    assert not outcome.stopped
    stored = rig.rig.simulations.links_of(version)
    assert [(item.price_scheme, item.rule_version) for item in stored] == [
        ("flat", 1),
        ("flat", 2),
        ("model_prices", 1),
        ("model_prices", 2),
    ]
    old = {item.price_scheme: item.simulation_key for item in stored if item.rule_version == 1}
    new = {item.price_scheme: item.simulation_key for item in stored if item.rule_version == 2}
    assert old == first
    assert set(new.values()).isdisjoint(old.values())
    for key, before in first_simulations.items():
        assert simulation(rig, key) == before
    for key in new.values():
        assert simulation(rig, key).outputs.parameters == {"price_weight": 0.6, "time_weight": 0.4}


def test_the_step_keys_its_simulations_with_version_2_of_the_inputs(rig: PricingRig) -> None:
    version = rig.version()
    run = rig.run(version)
    slot = simulation_step(run).slot
    assert slot == slot_id_of(version)
    instance_key = rig.rig.artifacts.links_of_slot(slot)[StepName.TRAVELLERS_AND_BIKES]
    rule = BalancedScore()
    common: dict[str, object] = {
        "instance_key": instance_key,
        "rule_id": rule.rule_id,
        "rule_version": rule.rule_version,
        "rule_parameters": rule.parameters,
        "pt_fare_chf": 2.0,
        "car_parking_fee_chf": 2.8,
    }

    # No period: the instance key of the step's own slot names what the simulation read.
    assert links(rig, version) == {
        "model_prices": simulation_key(
            **common,  # type: ignore[arg-type]
            scheme_kind="model_prices",
            solve_key=rig.rig.solves.solve_key_of(version, slot),
            flat_price_kind=None,
            flat_price_amount_chf=None,
        ),
        "flat": simulation_key(
            **common,  # type: ignore[arg-type]
            scheme_kind="flat",
            solve_key=None,
            flat_price_kind="per_ride",
            flat_price_amount_chf=1.0,
        ),
    }


def test_a_slot_linked_under_the_current_rule_is_kept_with_its_stored_keys(
    rig: PricingRig,
) -> None:
    # A migrated version: its slot's two simulations are stored under version 1 keys, which
    # the step no longer computes, and linked under the rule the worker still uses.
    version = rig.version()
    done = rig.run(version)
    computed = links(rig, version)
    stored = rig.rig.simulations.links_of(version)
    legacy = {scheme: f"v1-{scheme}" for scheme in computed}
    rig.rig.simulations.drop_version([version])
    rig.rig.simulations.store(
        [replace(simulation(rig, key), key=legacy[scheme]) for scheme, key in computed.items()],
        [replace(item, simulation_key=legacy[item.price_scheme]) for item in stored],
    )
    rig.rig.simulations.remove_unlinked()
    assert not any(rig.rig.simulations.is_stored(key) for key in computed.values())

    step = simulation_step(done)
    assert rig.simulation.keep(done, step) is True

    # Kept as they are, never re-keyed; nothing new is simulated.
    assert links(rig, version) == legacy
    assert [item.created_at for item in rig.rig.simulations.links_of(version)] == [
        item.created_at for item in stored
    ]
    assert not any(rig.rig.simulations.is_stored(key) for key in computed.values())


def test_a_slot_linked_under_another_rule_is_not_kept(rig: PricingRig) -> None:
    version = rig.version()
    done = rig.run(version)
    rig.use_rule(BalancedScore(0.6, 0.4, rule_version=2))

    assert rig.simulation.keep(done, simulation_step(done)) is False


def summaries(
    rig: PricingRig, slot_ids: list[str], rule_version: int = 1
) -> dict[str, SlotSummary]:
    return rig.rig.slot_summaries.current(
        slot_ids, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", rule_version
    )


def test_the_step_writes_the_slot_summary_with_its_links(rig: PricingRig) -> None:
    version = rig.version()

    rig.run(version)

    slot = slot_id_of(version)
    found = summaries(rig, [slot])
    assert set(found) == {slot}
    row = found[slot]
    assert row.key == (slot, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 1)
    stored = {
        item.price_scheme: item.simulation_key for item in rig.rig.simulations.links_of(version)
    }
    model = rig.rig.simulations.summary_of(stored["model_prices"])
    flat = rig.rig.simulations.summary_of(stored["flat"])
    assert model is not None
    assert flat is not None
    # The simulated figures are those of the two stored simulations.
    assert row.numbers["model_prices_bike_rides"].value == model.bike_rides
    assert row.numbers["flat_bike_rides"].value == flat.bike_rides
    assert row.numbers["model_prices_revenue"].value == model.bike_revenue_chf
    assert row.numbers["flat_displaced"].value == flat.displaced
    assert row.numbers["failed_trip_planner_queries"].value == 0
    assert row.solver_status_name != ""


def test_a_kept_step_writes_the_slot_summary_of_its_version(rig: PricingRig) -> None:
    first, second = rig.version(), rig.version()
    rig.run(first)

    run = rig.run(second)

    assert simulation_step(run).state is StepState.KEPT
    assert set(summaries(rig, [slot_id_of(second)])) == {slot_id_of(second)}


def test_a_failed_store_writes_no_summary(rig: PricingRig) -> None:
    rig.simulation._simulations = FailingStore(summaries=rig.rig.slot_summaries)
    version = rig.version()

    rig.run(version)

    assert summaries(rig, [slot_id_of(version)]) == {}


def test_a_new_rule_writes_a_new_row_and_the_earlier_row_stays(rig: PricingRig) -> None:
    version = rig.version()
    done = rig.run(version)
    slot = slot_id_of(version)
    earlier = summaries(rig, [slot])[slot]
    rig.use_rule(BalancedScore(0.6, 0.4, rule_version=2))

    outcome = rig.simulation.execute(done, simulation_step(done), threading.Event())

    assert outcome.failure_code is None
    assert summaries(rig, [slot]) == {slot: earlier}
    assert set(summaries(rig, [slot], rule_version=2)) == {slot}


TWO_SLOTS = DraftDay(
    date(2025, 3, 10),
    SLOT,
    "0930",
    60,
    (DraftSlot(SLOT, 100, False), DraftSlot("0930", 100, True)),
)


class FailingAtRoutes:
    """The slot steps, recording a failed query at the routes step of one slot only, as a
    trip planner that failed for that slot would."""

    def __init__(self, inner: object, failures: InMemoryRouteFailures, slot_time: str) -> None:
        self._inner = inner
        self._failures = failures
        self._slot_time = slot_time

    def keep(self, run: Run, step: RunStep) -> bool:
        return self._inner.keep(run, step)  # type: ignore[attr-defined, no-any-return]

    def execute(self, run: Run, step: RunStep, stop: StopSignal) -> StepOutcome:
        # After the step: a routes step starts by clearing its own failures.
        outcome = self._inner.execute(run, step, stop)  # type: ignore[attr-defined]
        if step.step is StepName.ROUTES and (step.slot or "").endswith(f".{self._slot_time}"):
            for origin in ("H1", "H2"):
                self._failures.add(
                    run.id,
                    step.position,
                    step.slot,
                    RouteFailure(origin, "H3", "pt_bike", "no_route", "none", 1),
                    T0,
                )
        return outcome  # type: ignore[no-any-return]


def test_each_slot_of_a_day_run_counts_the_failed_queries_of_its_own_routes_step(
    rig: PricingRig,
) -> None:
    steps = FailingAtRoutes(rig.slot_steps, rig.rig.route_failures, "0930")
    rig.registry.register(StepName.ROUTES, steps, steps)
    version = rig.rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), TWO_SLOTS, None, T0
    ).id

    run = rig.run(version)

    assert run.state is RunState.SUCCEEDED
    first, second = f"{version}.{SLOT}", f"{version}.0930"
    found = summaries(rig, [first, second])
    assert set(found) == {first, second}
    assert found[first].numbers["failed_trip_planner_queries"].value == 0
    assert found[second].numbers["failed_trip_planner_queries"].value == 2
