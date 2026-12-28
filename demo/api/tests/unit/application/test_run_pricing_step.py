import threading
from dataclasses import replace
from pathlib import Path

import pytest

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.pricing_solver import PricingSolver, SolveOutcome, SolveRequest
from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.application.ports.tipping_prices import (
    TippingPriceOutcome,
    TippingPriceRequest,
)
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import slot_failure_code
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.failure_codes import (
    SOLVER_NO_SOLUTION,
    SOLVER_SIZE_LIMITED,
)
from pricing_demo.domain.pricing_keys import KEPT_SOLVE_REASON
from pricing_demo.domain.pricing_versions import AlreadyRun, new_draft_goals
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import RunKind, RunState, StepName, StepState
from pricing_demo.domain.solves import PT_BIKE, Solve
from pricing_demo.domain.system_status import ComponentName, ComponentState, ComponentStatus
from pricing_demo.domain.tipping_prices import TIPPING_PRICE_RULE
from pricing_demo.infrastructure.fakes.solves import InMemorySolves
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from tests.support.builds import MANIFEST
from tests.support.pricing_runs import (
    SLOT,
    PricingRig,
    model_step,
    simulation_step,
    slot_id_of,
)
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0, make_run, step


@pytest.fixture
def rig(tmp_path: Path) -> PricingRig:
    return PricingRig(tmp_path)


def solve_key(rig: PricingRig, version: str) -> str:
    found = rig.rig.solves.solve_key_of(version, slot_id_of(version))
    assert found is not None
    return found


def test_a_first_run_solves_stores_the_solve_and_writes_its_key_on_the_step(
    rig: PricingRig,
) -> None:
    version = rig.version()

    run = rig.run(version)

    first = model_step(run)
    assert first.state is StepState.DONE
    assert first.input_key == solve_key(rig, version)
    assert first.counts["solver_status_name"] == "OPTIMAL"
    assert first.counts["options_offered"] > 0
    assert first.counts["hub_pairs_priced"] > 0
    assert rig.rig.solves.is_stored(solve_key(rig, version))
    assert rig.rig.solves.rows(solve_key(rig, version))
    stored = rig.rig.artifacts.get(solve_key(rig, version))
    assert stored is not None
    assert stored.step is StepName.PRICING_MODEL
    assert stored.run_id == run.id
    assert [item.name for item in stored.files] == ["solution.json"]


def test_the_solve_provenance_says_it_is_fake(rig: PricingRig) -> None:
    version = rig.version()
    rig.run(version)

    record = rig.rig.solves.solve_of(version, slot_id_of(version))

    assert record is not None
    assert record.provenance.gurobi_version == "fake"
    assert record.provenance.licence_kind == "full"


def test_the_working_directory_goes_when_the_step_succeeds(rig: PricingRig, tmp_path: Path) -> None:
    run = rig.run(rig.version())

    assert not (tmp_path / "runs" / run.id / "pricing_model").exists()


def test_a_version_that_differs_only_in_its_flat_price_keeps_the_step_and_shares_the_solve(
    rig: PricingRig,
) -> None:
    first = rig.version()
    second = rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)

    run = rig.run(second)

    step = model_step(run)
    assert step.state is StepState.KEPT
    assert step.reason == KEPT_SOLVE_REASON
    assert step.input_key == solve_key(rig, first)
    assert solve_key(rig, second) == solve_key(rig, first)
    assert step.counts["options_offered"] > 0
    pricing_artifacts = [
        item for item in rig.rig.artifacts.unreferenced() if item.step is StepName.PRICING_MODEL
    ]
    assert pricing_artifacts == []
    own = rig.rig.solves.solve_of(second, slot_id_of(second))
    assert own is not None
    assert own.created_at >= rig.rig.solves.solve_of(first, slot_id_of(first)).created_at  # type: ignore[union-attr]


def test_goals_that_differ_in_a_solver_input_solve_again(rig: PricingRig) -> None:
    first = rig.version()
    second = rig.version(cost_bike_chf=1.2)
    rig.run(first)

    run = rig.run(second)

    assert model_step(run).state is StepState.DONE
    assert solve_key(rig, second) != solve_key(rig, first)


@pytest.mark.parametrize(
    ("state", "reason", "code"),
    [
        (ComponentState.LIMITED, "Size-limited Gurobi licence.", SOLVER_SIZE_LIMITED),
        (ComponentState.UNAVAILABLE, "Gurobi did not start: no licence.", STAGE_ERROR),
    ],
)
def test_the_solver_is_probed_again_before_the_step_and_a_solver_that_cannot_solve_fails_it(
    rig: PricingRig, state: ComponentState, reason: str, code: str
) -> None:
    rig.settings.set_component("solver", state.value, reason)
    version = rig.version()

    run = rig.run(version)

    assert run.state is RunState.FAILED
    assert run.failure is not None
    # The day run records its failed slot's step and slot code; the step keeps its own code.
    assert (run.failure.step, run.failure.code) == ("pricing_model", slot_failure_code(code))
    assert model_step(run).failure_code == code
    if state is ComponentState.UNAVAILABLE:
        assert reason in run.failure.reason
    # The slot's other pending step is cancelled with its failed slot.
    assert simulation_step(run).state is StepState.CANCELLED
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    report = rig.reports.read().reports
    assert [(item.status.name, item.status.state) for item in report] == [
        (ComponentName.SOLVER, state)
    ]


@pytest.mark.parametrize("code", [SOLVER_SIZE_LIMITED, SOLVER_NO_SOLUTION, STAGE_ERROR])
def test_a_failure_of_the_solver_fails_the_step_with_its_code_and_stores_nothing(
    rig: PricingRig, tmp_path: Path, code: str
) -> None:
    rig.settings.set_pricing_model({"fail_at": {"step": "pricing_model", "code": code}})
    version = rig.version()

    run = rig.run(version)

    assert (run.state, model_step(run).state) == (RunState.FAILED, StepState.FAILED)
    assert run.failure is not None
    assert (run.failure.step, run.failure.code) == ("pricing_model", slot_failure_code(code))
    assert model_step(run).failure_code == code
    assert model_step(run).reason == run.failure.reason
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    assert rig.rig.artifacts.stored_keys([model_step(run).input_key or ""]) == set()
    # The working directory stays until the step succeeds or the run is deleted.
    assert (tmp_path / "runs" / run.id / "pricing_model" / "Instance_1.json").exists()


def test_run_again_after_a_failure_solves_and_the_run_succeeds(rig: PricingRig) -> None:
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION}}
    )
    version = rig.version()
    failed = rig.run(version)
    rig.settings.set_pricing_model(None)
    # A slot re-run needs the trip planner reported and the day run's manifest hash (story
    # h2-4 criterion 1); the rig's worker records no hash at the claim.
    rig.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.rig.runs.update(
        failed.id, lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(MANIFEST))
    )

    queued = rig.rig.run_pricing_slot.execute(version, SLOT)
    assert rig.process.execute() is True
    again = rig.stored(queued.id)

    assert (failed.state, again.state) == (RunState.FAILED, RunState.SUCCEEDED)
    assert [item.state for item in again.steps] == [
        StepState.KEPT,
        StepState.KEPT,
        StepState.DONE,
        StepState.DONE,
    ]
    # The day ran once: running it again is refused (story h2-4 criterion 2).
    with pytest.raises(AlreadyRun):
        rig.rig.run_pricing.execute(version)


def test_a_stopped_step_writes_nothing_and_leaves_no_working_directory(
    rig: PricingRig, tmp_path: Path
) -> None:
    version = rig.version()
    queued = rig.rig.run_pricing.execute(version)
    # The slot's routes and travellers come first: the step reads the slot's instance.
    rig.prepare_slot(queued.id)
    stop = threading.Event()
    stop.set()

    outcome = rig.model.execute(queued, model_step(queued), stop)

    assert outcome.stopped is True
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    assert not (tmp_path / "runs" / queued.id / "pricing_model").exists()
    assert not (tmp_path / "artifacts" / "pricing_model").exists()


class FailingStore(InMemorySolves):
    def store(self, artifact: Artifact, solve: Solve, *rest: object) -> None:
        raise RuntimeError("the database went away")


def test_a_failed_store_fails_the_step_as_a_stage_error(rig: PricingRig) -> None:
    rig.model._solves = FailingStore(rig.rig.artifacts)
    version = rig.version()

    run = rig.run(version)

    assert run.failure is not None
    assert (run.failure.code, run.failure.reason) == (
        "stopped",
        "RuntimeError: the database went away",
    )
    assert model_step(run).failure_code == STAGE_ERROR
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None


def test_a_solve_no_version_points_to_any_more_is_solved_again_not_kept(rig: PricingRig) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    rig.rig.pricing.delete(first)

    run = rig.run(second)

    assert model_step(run).state is StepState.DONE
    assert run.state is RunState.SUCCEEDED


def test_a_version_of_an_instance_that_was_never_built_fails_the_step_with_its_reason(
    rig: PricingRig,
) -> None:
    goals = new_draft_goals(None)
    other = rig.rig.pricing.create_draft(
        "other.v1", None, goals, ONE_SLOT_DAY, None, rig.rig.clock.now()
    ).id
    # Queued as it is stored: the use case refuses an instance version it cannot find.
    queued = make_run(
        "run-other",
        kind=RunKind.PRICING,
        subject_id=other,
        steps=(step(1, StepName.PRICING_MODEL, slot=f"{other}.0830"),),
    )
    rig.rig.runs.add(queued)

    outcome = rig.model.execute(queued, queued.steps[0], threading.Event())

    assert outcome.failure_code == STAGE_ERROR
    assert "no stored build" in (outcome.failure_reason or "")
    assert rig.model.keep(queued, queued.steps[0]) is False


def test_a_first_run_stores_the_summary_of_the_result_with_the_solve(rig: PricingRig) -> None:
    version = rig.version()

    rig.run(version)

    key = solve_key(rig, version)
    summary = rig.rig.solves.summary_of(key, DERIVATION_VERSION)
    assert summary is not None
    rows = rig.rig.solves.rows(key)
    bike = [row for row in rows if row.type == "PT+Bike"]
    numbers = summary.numbers.numbers
    assert numbers["ridership"].value == pytest.approx(sum(row.flow for row in bike))
    assert numbers["ridership"].source == "model"
    assert numbers["bike_price_min"].value == min(row.bike_price for row in bike if row.bike_price)
    assert numbers["revenue"].source == "derived"
    assert numbers["hub_pairs_with_bike_option"].value == len(
        {(row.origin_hub, row.destination_hub) for row in bike}
    )
    assert summary.package_summary is not None
    assert "Avg Bike Price (for all offered arcs)" in summary.package_summary
    # The fake's objective is the revenue without the weights: the terms do not add up to it.
    assert summary.numbers.objective_terms is None
    assert summary.numbers.objective_residual is not None
    assert summary.numbers.objective_residual > 1e-6


def test_the_summary_lists_every_hub_pair_and_every_hub_of_the_instance(rig: PricingRig) -> None:
    version = rig.version()
    rig.run(version)

    summary = rig.rig.solves.summary_of(solve_key(rig, version), DERIVATION_VERSION)

    assert summary is not None
    slot = slot_id_of(version)
    instance_key = rig.rig.artifacts.links_of_slot(slot)[StepName.TRAVELLERS_AND_BIKES]
    hubs_key = rig.rig.artifacts.links_of("geneva-3km.v1")[StepName.HUBS]
    assert len(summary.numbers.pairs) == len(rig.rig.read_model.hub_pairs(instance_key))
    assert [hub.hub_id for hub in summary.numbers.hubs] == [
        hub.hub_id for hub in rig.rig.read_model.hubs(hubs_key)
    ]


def test_a_version_that_keeps_the_solve_adds_no_summary_and_leaves_the_stored_one(
    rig: PricingRig,
) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    stored = rig.rig.solves.summary_of(solve_key(rig, first), DERIVATION_VERSION)

    run = rig.run(second)

    assert model_step(run).state is StepState.KEPT
    assert rig.rig.solves.summary_of(solve_key(rig, second), DERIVATION_VERSION) is stored


def test_keeping_a_solve_whose_summary_is_missing_computes_it_once(rig: PricingRig) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    key = solve_key(rig, first)
    before = rig.rig.solves.summary_of(key, DERIVATION_VERSION)
    assert before is not None
    # A solve stored before the summary existed, or under an older derivation version.
    rig.rig.solves._summaries.clear()
    rig.rig.solves._summaries[(key, DERIVATION_VERSION + 1)] = before.__class__(
        key, DERIVATION_VERSION + 1, before.numbers, before.package_summary, before.created_at
    )

    run = rig.run(second)

    assert model_step(run).state is StepState.KEPT
    found = rig.rig.solves.summary_of(key, DERIVATION_VERSION)
    assert found is not None
    assert found.numbers == before.numbers
    assert found.package_summary == before.package_summary


def test_a_summary_that_cannot_be_computed_fails_the_step_and_leaves_the_working_directory(
    rig: PricingRig, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: object) -> None:
        raise ValueError("The offered option a1 has no stored bike legs.")

    monkeypatch.setattr(
        "pricing_demo.application.use_cases.run_pricing_step.summarise_result", refuse
    )
    version = rig.version()

    run = rig.run(version)

    assert run.failure is not None
    assert run.failure.code == "stopped"
    assert model_step(run).failure_code == STAGE_ERROR
    assert "no stored bike legs" in run.failure.reason
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    # Nothing was moved under the key: the solver's output stays where the run wrote it.
    assert (tmp_path / "runs" / run.id / "pricing_model" / "solution.json").exists()
    assert not (tmp_path / "artifacts" / "pricing_model").exists()


def test_the_day_run_prices_the_one_slot_through_its_slot_steps(rig: PricingRig) -> None:
    version = rig.version()

    run = rig.run(version)

    slot = slot_id_of(version)
    assert [item.slot for item in run.steps] == [slot] * 4
    routes = rig.step(run, StepName.ROUTES).input_key
    travellers = rig.step(run, StepName.TRAVELLERS_AND_BIKES).input_key
    assert rig.rig.artifacts.links_of_slot(slot) == {
        StepName.ROUTES: routes,
        StepName.TRAVELLERS_AND_BIKES: travellers,
    }
    # The pricing model read the slot's instance, which the instance version does not link.
    assert StepName.TRAVELLERS_AND_BIKES not in rig.rig.artifacts.links_of("geneva-3km.v1")
    record = rig.rig.solves.solve_of(version, slot)
    assert record is not None
    solve = rig.rig.artifacts.get(solve_key(rig, version))
    assert solve is not None
    assert travellers is not None
    assert travellers in str(solve.inputs)
    assert rig.rig.solves.find(slot) is not None


class RecordingSolver:
    def __init__(self, inner: PricingSolver) -> None:
        self.inner = inner
        self.requests: list[SolveRequest] = []

    def solve(self, request: SolveRequest, stop: StopSignal) -> SolveOutcome:
        self.requests.append(request)
        return self.inner.solve(request, stop)


def test_the_pricing_model_step_of_a_slot_sends_that_slots_time(rig: PricingRig) -> None:
    solver = RecordingSolver(rig.model._solver)
    rig.model._solver = solver

    rig.run(rig.version())

    assert [request.slot for request in solver.requests] == ["0830"]


class TippingCalls:
    """The fake tipping prices, recording each request, or answering with `outcome`."""

    def __init__(self, outcome: TippingPriceOutcome | None = None) -> None:
        self.outcome = outcome
        self.requests: list[TippingPriceRequest] = []

    def compute(self, request: TippingPriceRequest, stop: StopSignal) -> TippingPriceOutcome:
        self.requests.append(request)
        # The working directory still holds the slot's instance: the files have not moved.
        assert (request.working_dir / "Instance_1.json").is_file()
        return self.outcome or FakeTippingPrices().compute(request, stop)


def test_a_solve_stores_one_tipping_price_per_offered_option_at_the_slots_fares(
    rig: PricingRig,
) -> None:
    calls = TippingCalls()
    rig.model._tipping_prices = calls
    version = rig.version(car_parking_fee_chf=5.0)

    run = rig.run(version)

    assert model_step(run).state is StepState.DONE
    key = solve_key(rig, version)
    offered = sorted(
        (row.origin_hub, row.destination_hub, row.arc_id)
        for row in rig.rig.solves.rows(key)
        if row.type == PT_BIKE
    )
    stored = rig.rig.solves.tipping_prices_of(key)
    assert offered
    assert [(p.origin_hub, p.destination_hub, p.arc_id) for p in stored] == offered
    assert {p.rule_id for p in stored} == {TIPPING_PRICE_RULE}
    (request,) = calls.requests
    assert (request.pt_fare_chf, request.car_parking_fee_chf, request.dep_cost) == (
        new_draft_goals(None).pt_fare_chf,
        5.0,
        0.0,
    )
    assert sorted(request.offered) == offered


def test_a_failure_of_the_tipping_prices_fails_the_step_and_stores_no_solve(
    rig: PricingRig, tmp_path: Path
) -> None:
    rig.model._tipping_prices = TippingCalls(
        TippingPriceOutcome(failure_code=STAGE_ERROR, failure_reason="no file", log_excerpt="x")
    )
    version = rig.version()

    run = rig.run(version)

    assert (run.state, model_step(run).state) == (RunState.FAILED, StepState.FAILED)
    assert model_step(run).failure_code == STAGE_ERROR
    assert model_step(run).reason == "no file"
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    assert rig.rig.artifacts.stored_keys([model_step(run).input_key or ""]) == set()
    assert (tmp_path / "runs" / run.id / "pricing_model" / "Instance_1.json").exists()


def test_a_stop_during_the_tipping_prices_stores_nothing(rig: PricingRig, tmp_path: Path) -> None:
    rig.model._tipping_prices = TippingCalls(TippingPriceOutcome(stopped=True))
    version = rig.version()
    queued = rig.rig.run_pricing.execute(version)
    rig.prepare_slot(queued.id)

    outcome = rig.model.execute(queued, model_step(queued), threading.Event())

    assert outcome.stopped is True
    assert rig.rig.solves.solve_key_of(version, slot_id_of(version)) is None
    assert not (tmp_path / "runs" / queued.id / "pricing_model").exists()


def test_a_stored_solve_without_tipping_prices_is_solved_again_then_kept(rig: PricingRig) -> None:
    first, second, third = (
        rig.version(),
        rig.version(flat_price_per_ride_chf=2.5),
        rig.version(flat_price_per_ride_chf=3.5),
    )
    rig.run(first)
    key = solve_key(rig, first)
    # A solve stored before the tipping prices existed.
    rig.rig.solves._tipping.clear()

    again = rig.run(second)

    assert model_step(again).state is StepState.DONE
    assert solve_key(rig, second) == key
    assert rig.rig.solves.has_tipping_prices(key)
    assert model_step(rig.run(third)).state is StepState.KEPT
