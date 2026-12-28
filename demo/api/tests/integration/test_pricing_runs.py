"""A day run end to end on PostgreSQL: the API's use case queues it, the worker's loop pieces
run each slot's routes, travellers, pricing model and simulation with the fake city
preparation, the fake solver and the real artefact store on a temporary folder."""

import hashlib
from dataclasses import dataclass, replace
from datetime import date, timedelta
from pathlib import Path

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from pricing_demo.application.build_planning import BuildPlanning
from pricing_demo.application.ingest_step import StepIngestion
from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.read_model import IngestionBatch
from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.build_instance_version import BuildInstanceVersion
from pricing_demo.application.use_cases.collect_unreferenced import CollectUnreferenced
from pricing_demo.application.use_cases.compare_pricing_versions import ComparePricingVersions
from pricing_demo.application.use_cases.delete_city_instance import DeleteCityInstance
from pricing_demo.application.use_cases.delete_instance_version import DeleteInstanceVersion
from pricing_demo.application.use_cases.get_day import GetDay
from pricing_demo.application.use_cases.get_pricing_result import GetPricingResult
from pricing_demo.application.use_cases.mark_showcase import MarkShowcase
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.application.use_cases.run_build_step import BuildStepExecutor
from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.application.use_cases.run_pricing_step import PricingModelStepExecutor
from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.application.use_cases.run_simulation_step import TravellerSimulationStepExecutor
from pricing_demo.application.use_cases.run_unpriced_slots import RunUnpricedSlots
from pricing_demo.application.use_cases.simulate_pricing_version import SimulatePricingVersion
from pricing_demo.domain.build_plan import (
    BUILD_STEPS,
    SLOT_STEPS,
    STEP_OUTPUTS,
    graph_manifest_sha256,
    input_key,
)
from pricing_demo.domain.builds import RunActive
from pricing_demo.domain.city_instances import (
    CityInstance,
    InstanceVersion,
    first_period,
    parameters_from_defaults,
)
from pricing_demo.domain.day_runs import cancel_scoped_run
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.pricing_keys import KEPT_SOLVE_REASON
from pricing_demo.domain.pricing_versions import (
    AllSlotsPriced,
    AlreadyRun,
    DraftDay,
    DraftSlot,
    IsShowcase,
    ResultNotFound,
    SimulationCurrent,
    new_draft_goals,
)
from pricing_demo.domain.read_model import HubRow, RoutePairRow
from pricing_demo.domain.runs import Run, RunKind, RunScope, RunState, RunStep, StepName, StepState
from pricing_demo.domain.slot_states import day_run_of
from pricing_demo.domain.system_status import ComponentName, ComponentStatus, SystemStatus
from pricing_demo.domain.traveller_simulation import SimulationRule
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.component_probe import FakeProbe
from pricing_demo.infrastructure.fakes.feed_shapes import FakeFeedShapes
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    FakeGraphFingerprints,
)
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.fakes.pricing_solver import FakePricingSolver
from pricing_demo.infrastructure.fakes.simulation_rule import FakeSimulationRule
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.ids import UuidV7Source
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.build_sources import PostgresBuildSources
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.city_instances import PostgresCityInstances
from pricing_demo.infrastructure.persistence.component_reports import PostgresComponentReports
from pricing_demo.infrastructure.persistence.fake_settings import PostgresFakeSettings
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.persistence.pair_constants import PostgresPairConstants
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
from pricing_demo.infrastructure.persistence.route_failures import PostgresRouteFailures
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.showcase import PostgresShowcase
from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from pricing_demo.infrastructure.worker_build_sources import WorkerBuildSources
from tests.integration.test_builds import READ_MODEL_TABLES, SpyPreparation
from tests.support.builds import all_available
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0

pytestmark = pytest.mark.integration

DATASET = fake_city_dataset("geneva-2026-11-26", T0)
SLUG = "geneva-3km"
INSTANCE_VERSION = f"{SLUG}.v1"
# The one slot of the rig's versions (`ONE_SLOT_DAY`).
SLOT = "0830"


def slot_of(version: str) -> str:
    return f"{version}.{SLOT}"


FINGERPRINT = FAKE_FINGERPRINT.fingerprint


@dataclass
class Rig:
    engine: Engine
    clock: FixedClock
    runs: PostgresRunRepository
    artifacts: PostgresArtifacts
    settings: PostgresFakeSettings
    pricing: PostgresPricingVersions
    solves: PostgresSolves
    simulations: PostgresSimulations
    run_pricing: RunPricingVersion
    simulate_version: SimulatePricingVersion
    process: ProcessNextRun
    collect: CollectUnreferenced
    data_dir: Path
    instances: PostgresCityInstances
    build: BuildInstanceVersion
    preparation: SpyPreparation
    planning: BuildPlanning

    def version(self, *, instance_version: str = INSTANCE_VERSION, **changes: float) -> str:
        """A draft with the one-slot day `ONE_SLOT_DAY` on the instance version."""
        goals = new_draft_goals(None).replacing(changes)
        return self.pricing.create_draft(instance_version, None, goals, ONE_SLOT_DAY, None, T0).id

    def draft(self, **parameters: float) -> str:
        """A draft of the next instance version, from the built one, with `parameters` edited."""
        source = self.instances.get_version(INSTANCE_VERSION)
        assert source is not None
        draft = self.instances.create_draft(
            SLUG, source.id, source.parameters, T0, lambda v: first_period(v, DATASET)
        ).id
        self.instances.update_draft_parameters(draft, parameters)
        return draft

    def working(self, run_id: str) -> list[str]:
        folder = self.data_dir / "runs" / run_id
        return sorted(item.name for item in folder.iterdir()) if folder.exists() else []

    @staticmethod
    def slot_step(run: Run, step: StepName) -> RunStep:
        """The run's step of that name: a one-slot day run has one."""
        return next(item for item in run.steps if item.step is step)

    def run(self, version: str) -> Run:
        """Queue the version's pricing run, have the worker process it, return it as stored."""
        queued = self.run_pricing.execute(version)
        assert self.process.execute() is True
        self.clock.advance(timedelta(seconds=10))
        return self.stored(queued.id)

    def stored(self, run_id: str) -> Run:
        run = self.runs.get(run_id)
        assert run is not None
        return run

    def rows(self, table: str) -> list[tuple[object, ...]]:
        with self.engine.connect() as connection:
            return [tuple(row) for row in connection.execute(text(f"SELECT * FROM {table}"))]

    def count(self, table: str) -> int:
        return len(self.rows(table))

    def key_of(self, version: str) -> str:
        found = self.solves.solve_key_of(version, slot_of(version))
        assert found is not None
        return found

    def links(self, version: str) -> dict[str, str]:
        return {
            item.price_scheme: item.simulation_key for item in self.simulations.links_of(version)
        }


@pytest.fixture
def rig(migrated_database: Engine, tmp_path: Path) -> Rig:
    engine = migrated_database
    clock = FixedClock(T0)
    waiter = FakeWaiter(clock)
    datasets = PostgresCityDatasets(engine)
    datasets.add(DATASET)
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    workers = PostgresWorkerRegistry(engine)
    workers.register("w-1", "host", 1, T0, FINGERPRINT)
    reports = PostgresComponentReports(engine)
    reports.write(
        ComponentStatus.ready(ComponentName.TRIP_PLANNER),
        "w-1",
        T0,
        {"graph_manifest": FAKE_GRAPH_MANIFEST},
    )
    instances = PostgresCityInstances(engine)
    artifacts = PostgresArtifacts(engine)
    runs = PostgresRunRepository(engine)
    builds = PostgresBuilds(engine)
    pricing = PostgresPricingVersions(engine)
    solves = PostgresSolves(engine)
    simulations = PostgresSimulations(engine)
    read_model = PostgresReadModel(engine)
    route_failures = PostgresRouteFailures(engine)
    settings = PostgresFakeSettings(engine)
    files = LocalArtifactStore(tmp_path)
    sources = WorkerBuildSources(lambda: FINGERPRINT, FakeGraphFingerprints(tmp_path / "graph"))
    preparation = SpyPreparation(FakeCityPreparation(settings, waiter))
    # The per-pair constants the worker records at a build's end and a slot's travellers read.
    pair_constants = PostgresPairConstants(engine)
    build_executor = BuildStepExecutor(
        preparation,
        files,
        artifacts,
        runs,
        instances,
        datasets,
        sources,
        clock,
        StepIngestion(files, read_model, route_failures, FakeFeedShapes(frozenset({"1"})), runs),
        read_model,
        route_failures,
        pricing,
        pair_constants,
    )
    model = PricingModelStepExecutor(
        FakePricingSolver(settings, FakeWaiter(FixedClock(T0))),
        FakeProbe(ComponentName.SOLVER, settings),
        reports,
        "w-1",
        files,
        artifacts,
        solves,
        pricing,
        runs,
        sources,
        clock,
        read_model,
        tipping_prices=FakeTippingPrices(),
    )
    rule_source = FakeSimulationRule(settings).current
    simulation = TravellerSimulationStepExecutor(
        rule_source,
        pricing,
        artifacts,
        solves,
        simulations,
        read_model,
        route_failures,
        runs,
        clock,
        "0.1.0",
    )
    # As the worker: one executor for the build's steps and each slot's routes and travellers.
    registry = StepRegistry()
    for step in BUILD_STEPS + SLOT_STEPS:
        registry.register(step, build_executor, build_executor)
    registry.register(StepName.PRICING_MODEL, model, model)
    registry.register(StepName.TRAVELLER_SIMULATION, simulation, simulation)
    process = ProcessNextRun(
        runs,
        registry,
        workers,
        WorkerIdentity("w-1", "host", 1, T0),
        clock,
        waiter,
        record_pair_constants=RecordPairConstants(
            instances, artifacts, FakeCandidatePairs(), pair_constants
        ),
    )
    planning = BuildPlanning(
        instances, datasets, artifacts, PostgresBuildSources(engine), builds, all_available
    )

    def current_status() -> SystemStatus:
        # The worker's heartbeat records the rule it reads from the fake settings.
        return replace(
            all_available(),
            simulation_rule=SimulationRule.of(FakeSimulationRule(settings).current()),
        )

    parameters = parameters_from_defaults(FAKE_FINGERPRINT.defaults, DATASET.preset)
    version = InstanceVersion(
        INSTANCE_VERSION,
        SLUG,
        1,
        None,
        "draft",
        parameters.replacing({"min_od_distance_m": 900}),
        T0,
    )
    instances.create(
        CityInstance(SLUG, "Geneva 3 km", DATASET.id, 2, T0),
        version,
        first_period(version.id, DATASET),
    )
    build = BuildInstanceVersion(instances, datasets, builds, planning, UuidV7Source(), clock)
    build.execute(version.id)
    assert process.execute() is True
    clock.advance(timedelta(seconds=10))
    preparation.steps.clear()
    return Rig(
        engine,
        clock,
        runs,
        artifacts,
        settings,
        pricing,
        solves,
        simulations,
        RunPricingVersion(
            pricing, all_available, UuidV7Source(), clock, PostgresBuildSources(engine)
        ),
        SimulatePricingVersion(pricing, simulations, current_status, UuidV7Source(), clock),
        process,
        CollectUnreferenced(artifacts, files, runs, simulations),
        tmp_path,
        instances,
        build,
        preparation,
        planning,
    )


def test_a_pricing_run_solves_ingests_the_solve_and_stores_both_simulations(rig: Rig) -> None:
    version = rig.version()

    run = rig.run(version)

    assert run.state is RunState.SUCCEEDED
    assert [item.state for item in run.steps] == [StepState.DONE] * 4
    key = rig.key_of(version)
    assert rig.slot_step(run, StepName.PRICING_MODEL).input_key == key
    assert rig.count("solves") == 1
    assert rig.count("solve_rows") > 0
    assert rig.count("solve_ods") == 24
    pricing_artifacts = [row for row in rig.rows("artifacts") if row[1] == "pricing_model"]
    assert len(pricing_artifacts) == 1
    assert rig.count("simulations") == 2
    assert set(rig.links(version)) == {"model_prices", "flat"}
    assert rig.count("pricing_version_simulations") == 2
    with rig.engine.connect() as connection:
        schemes = set(connection.execute(text("SELECT price_scheme FROM simulations")).scalars())
        offered = connection.execute(
            text("SELECT count(*) FROM solve_rows WHERE type = 'PT+Bike'")
        ).scalar_one()
        every_bike = connection.execute(
            text("SELECT count(*) FROM route_options WHERE mode = 'pt_bike'")
        ).scalar_one()
    assert schemes == {"model_prices", "flat"}
    # PT+Bike rows exist for the offered options only; the others have a row for every option.
    assert 0 < offered < every_bike


def test_a_pricing_run_stores_one_result_summary_and_a_kept_solve_reuses_it(rig: Rig) -> None:
    first = rig.version()
    rig.run(first)

    assert rig.count("result_summaries") == 1
    key = rig.key_of(first)
    stored = rig.solves.summary_of(key, DERIVATION_VERSION)
    assert stored is not None
    assert stored.numbers.numbers["ridership"].source == "model"
    assert stored.package_summary is not None
    with rig.engine.connect() as connection:
        residual = connection.execute(
            text("SELECT objective_residual FROM result_summaries")
        ).scalar_one()
    assert residual == stored.numbers.objective_residual

    second = rig.version(flat_price_per_ride_chf=2.5)
    run = rig.run(second)

    assert rig.slot_step(run, StepName.PRICING_MODEL).state is StepState.KEPT
    assert rig.count("result_summaries") == 1
    assert rig.solves.summary_of(key, DERIVATION_VERSION) == stored


def test_the_showcased_version_is_not_deleted_and_another_is(rig: Rig) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    rig.run(second)
    PostgresShowcase(rig.engine).mark(first, slot_of(first), T0)

    with pytest.raises(IsShowcase):
        rig.pricing.delete(first)
    rig.pricing.delete(second)

    assert rig.count("solves") == 1
    assert rig.count("showcase") == 1
    assert rig.links(first) != {}


@pytest.mark.parametrize("including", [False, True])
def test_what_holds_the_showcase_is_not_deleted_and_the_mark_stays(
    rig: Rig, including: bool
) -> None:
    first = rig.version()
    rig.run(first)
    showcase = PostgresShowcase(rig.engine)
    showcase.mark(first, slot_of(first), T0)
    builds = PostgresBuilds(rig.engine)
    instance_version = first.rsplit(".", 1)[0]
    instance = instance_version.rsplit(".", 1)[0]

    with pytest.raises(IsShowcase):
        DeleteInstanceVersion(builds, showcase).execute(instance_version, including)
    with pytest.raises(IsShowcase):
        DeleteCityInstance(builds, showcase).execute(instance, including)
    with pytest.raises(IsShowcase):
        rig.pricing.delete(first)

    assert rig.count("showcase") == 1
    assert rig.links(first) != {}


def test_a_version_that_differs_only_in_its_flat_price_keeps_the_solve_and_adds_a_flat_simulation(
    rig: Rig,
) -> None:
    first = rig.version()
    second = rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)

    run = rig.run(second)

    assert run.state is RunState.SUCCEEDED
    assert rig.slot_step(run, StepName.PRICING_MODEL).state is StepState.KEPT
    assert rig.slot_step(run, StepName.PRICING_MODEL).reason == KEPT_SOLVE_REASON
    assert rig.key_of(second) == rig.key_of(first)
    assert rig.count("solves") == 2
    assert len([row for row in rig.rows("artifacts") if row[1] == "pricing_model"]) == 1
    assert rig.links(second)["flat"] != rig.links(first)["flat"]
    assert rig.links(second)["model_prices"] == rig.links(first)["model_prices"]
    assert rig.count("simulations") == 3


def test_a_version_with_the_same_flat_price_fare_and_parking_fee_shares_the_flat_simulation(
    rig: Rig,
) -> None:
    first = rig.version()
    third = rig.version(cost_bike_chf=1.4, ridership_weight=3.0)
    rig.run(first)

    run = rig.run(third)

    assert rig.slot_step(run, StepName.PRICING_MODEL).state is StepState.DONE
    assert rig.key_of(third) != rig.key_of(first)
    assert rig.links(third)["flat"] == rig.links(first)["flat"]
    assert rig.count("simulations") == 3
    flat_key = rig.links(first)["flat"]
    with rig.engine.connect() as connection:
        linked = connection.execute(
            text("SELECT count(*) FROM pricing_version_simulations WHERE simulation_key = :key"),
            {"key": flat_key},
        ).scalar_one()
    assert linked == 2


def test_a_failure_of_the_solver_stores_nothing_and_run_again_succeeds(rig: Rig) -> None:
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": "solver_no_solution"}}
    )
    version = rig.version()

    failed = rig.run(version)

    assert failed.state is RunState.FAILED
    assert (
        rig.slot_step(failed, StepName.PRICING_MODEL).state,
        rig.slot_step(failed, StepName.TRAVELLER_SIMULATION).state,
    ) == (StepState.FAILED, StepState.CANCELLED)
    assert failed.failure is not None
    # The day run records its failed slot's step, code and reason; the code maps to itself.
    assert failed.failure.code == "solver_no_solution"
    assert failed.failure.step == "pricing_model"
    model = rig.slot_step(failed, StepName.PRICING_MODEL)
    assert (model.failure_code, model.reason) == ("solver_no_solution", failed.failure.reason)
    for table in ("solves", "solve_rows", "solve_ods", "simulations"):
        assert rig.count(table) == 0
    assert [row for row in rig.rows("artifacts") if row[1] == "pricing_model"] == []
    assert [row for row in rig.rows("slot_steps") if row[1] == "pricing_model"] == []
    rig.settings.set_pricing_model(None)
    # The failed slot runs again alone (story h2-4 criterion 1): the trip planner is reported
    # by the rig; the rig's worker records no manifest hash at the claim, so it is seeded.
    rig.runs.update(
        failed.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(FAKE_GRAPH_MANIFEST)),
    )

    queued = RunPricingSlot(
        rig.pricing,
        PostgresBuildSources(rig.engine),
        PostgresComponentReports(rig.engine),
        all_available,
        UuidV7Source(),
        rig.clock,
    ).execute(version, SLOT)
    assert rig.process.execute() is True
    again = rig.stored(queued.id)

    assert again.state is RunState.SUCCEEDED
    assert [item.state for item in again.steps] == [
        StepState.KEPT,
        StepState.KEPT,
        StepState.DONE,
        StepState.DONE,
    ]
    assert rig.count("solves") == 1
    assert rig.count("simulations") == 2
    # The day ran once: running it again is refused (story h2-4 criterion 2).
    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)


def test_run_again_after_a_cancelled_run_keeps_the_done_solve(rig: Rig) -> None:
    version = rig.version()
    first = rig.run(version)
    assert first.state is RunState.SUCCEEDED
    # A run the person cancelled after its solve: the version has its solve and no result.
    with rig.engine.begin() as connection:
        connection.execute(
            text("UPDATE runs SET state = 'cancelled' WHERE id = :id"), {"id": first.id}
        )
        connection.execute(text("DELETE FROM pricing_version_simulations"))
    # The cancelled slot runs again alone (story h2-4 criterion 1), on the day run's manifest
    # hash, which the rig's worker does not record at the claim.
    rig.runs.update(
        first.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(FAKE_GRAPH_MANIFEST)),
    )

    queued = RunPricingSlot(
        rig.pricing,
        PostgresBuildSources(rig.engine),
        PostgresComponentReports(rig.engine),
        all_available,
        UuidV7Source(),
        rig.clock,
    ).execute(version, SLOT)
    assert rig.process.execute() is True
    again = rig.stored(queued.id)

    assert again.state is RunState.SUCCEEDED
    assert rig.slot_step(again, StepName.PRICING_MODEL).state is StepState.KEPT
    assert rig.slot_step(again, StepName.TRAVELLER_SIMULATION).state is StepState.KEPT
    assert set(rig.links(version)) == {"model_prices", "flat"}
    # The day ran once: running it again is refused (story h2-4 criterion 2).
    with pytest.raises(AlreadyRun):
        rig.run_pricing.execute(version)


def test_deleting_a_version_removes_its_solve_and_links_and_the_collection_frees_the_rest(
    rig: Rig,
) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    rig.run(second)

    rig.pricing.delete(first)

    assert rig.count("solves") == 1
    assert rig.links(first) == {}
    assert rig.count("pricing_version_simulations") == 2
    rig.collect.execute()
    # The flat simulation only the first version used goes; the shared solve and the shared
    # model-price simulation stay with the second version.
    assert rig.count("simulations") == 2
    assert len([row for row in rig.rows("artifacts") if row[1] == "pricing_model"]) == 1

    rig.pricing.delete(second)
    rig.collect.execute()

    assert rig.count("solves") == 0
    assert rig.count("solve_rows") == 0
    assert rig.count("solve_ods") == 0
    assert rig.count("simulations") == 0
    assert rig.count("simulation_choices") == 0
    assert [row for row in rig.rows("artifacts") if row[1] == "pricing_model"] == []


def test_a_re_simulation_adds_rows_and_keeps_the_old_ones(rig: Rig) -> None:
    version = rig.version()
    rig.run(version)
    old_links = rig.simulations.links_of(version)
    old_simulations = rig.rows("simulations")
    counts = {table: rig.count(table) for table in ("solves", "solve_rows", "solve_ods")}
    model_artifacts = [row for row in rig.rows("artifacts") if row[1] == "pricing_model"]
    rig.settings.set_pricing_model(
        {"simulation_rule": {"version": 2, "price_weight": 0.6, "time_weight": 0.4}}
    )
    # The solver is not needed: a simulation reads the stored solve.
    rig.settings.set_component("solver", "unavailable", "No licence.")

    queued = rig.simulate_version.execute(version)
    assert rig.process.execute() is True
    run = rig.stored(queued.id)

    assert run.state is RunState.SUCCEEDED
    assert [(item.step, item.state) for item in run.steps] == [
        (StepName.TRAVELLER_SIMULATION, StepState.DONE)
    ]
    links = rig.simulations.linked_of(version)
    assert [(item.price_scheme, item.rule_version) for item in links] == [
        ("flat", 1),
        ("flat", 2),
        ("model_prices", 1),
        ("model_prices", 2),
    ]
    assert [item for item in rig.simulations.links_of(version) if item.rule_version == 1] == (
        old_links
    )
    assert all(row in rig.rows("simulations") for row in old_simulations)
    assert rig.count("simulations") == 4
    assert rig.count("pricing_version_simulations") == 4
    assert all(
        item.rule_parameters == {"price_weight": 0.6, "time_weight": 0.4}
        for item in links
        if item.rule_version == 2
    )
    assert {table: rig.count(table) for table in counts} == counts
    assert [row for row in rig.rows("artifacts") if row[1] == "pricing_model"] == model_artifacts
    with pytest.raises(SimulationCurrent):
        rig.simulate_version.execute(version)
    state = rig.pricing.list_for(INSTANCE_VERSION)[0].state
    assert state == "result"
    rig.collect.execute()
    assert rig.count("simulations") == 4


def test_a_re_simulation_of_a_day_adds_rows_for_every_priced_slot_and_keeps_the_old_ones(
    rig: Rig,
) -> None:
    times = ("0830", "0930", "1030")
    day = DraftDay(
        date(2025, 3, 10),
        times[0],
        times[-1],
        60,
        tuple(DraftSlot(time, 100, time == times[-1]) for time in times),
    )
    version = rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), day, None, T0
    ).id
    priced = rig.run(version)
    assert priced.state is RunState.SUCCEEDED
    slots = [f"{version}.{time}" for time in times]
    assert rig.pricing.priced_slots(version) == frozenset(slots)
    old_links = rig.simulations.links_of(version)
    assert len(old_links) == 6
    old_simulations = rig.rows("simulations")
    rig.settings.set_pricing_model(
        {"simulation_rule": {"version": 2, "price_weight": 0.6, "time_weight": 0.4}}
    )

    queued = rig.simulate_version.execute(version)
    assert rig.process.execute() is True
    run = rig.stored(queued.id)

    assert (run.kind, run.scope, run.state) == (
        RunKind.SIMULATION,
        RunScope.DAY,
        RunState.SUCCEEDED,
    )
    assert [(item.position, item.step, item.slot, item.state) for item in run.steps] == [
        (position, StepName.TRAVELLER_SIMULATION, slot, StepState.DONE)
        for position, slot in enumerate(slots, start=1)
    ]
    links = rig.simulations.linked_of(version)
    for slot in slots:
        assert sorted(
            (item.price_scheme, item.rule_version) for item in links if item.slot_id == slot
        ) == [("flat", 1), ("flat", 2), ("model_prices", 1), ("model_prices", 2)]
    assert [item for item in rig.simulations.links_of(version) if item.rule_version == 1] == (
        old_links
    )
    assert all(row in rig.rows("simulations") for row in old_simulations)
    assert rig.count("pricing_version_simulations") == 12
    with pytest.raises(SimulationCurrent):
        rig.simulate_version.execute(version)
    # Never the version's day run: the day stays a result.
    assert rig.pricing.version_state(version).state == "result"


ROUTE_FAILURES = [
    {
        "origin_hub": "H1",
        "destination_hub": "H2",
        "query": "pt_bike",
        "kind": "technical",
        "message": "timeout",
    },
    {
        "origin_hub": "H1",
        "destination_hub": "H6",
        "query": "car",
        "kind": "no_route",
        "message": "no car route",
    },
]


def slot_key(rig: Rig, run: Run, step: StepName) -> str:
    key = rig.slot_step(run, step).input_key
    assert key is not None
    return key


def test_a_day_run_stores_its_slot_steps_and_links_them_to_the_slot(rig: Rig) -> None:
    version = rig.version()

    run = rig.run(version)

    routes = rig.slot_step(run, StepName.ROUTES)
    travellers = rig.slot_step(run, StepName.TRAVELLERS_AND_BIKES)
    assert (routes.state, travellers.state) == (StepState.DONE, StepState.DONE)
    assert travellers.counts["bike_stations"] == 12
    for item in (routes, travellers):
        key = item.input_key
        assert key is not None
        artifact = rig.artifacts.get(key)
        assert artifact is not None
        assert artifact.path == f"artifacts/{item.step.value}/{key}"
        assert [stored.name for stored in artifact.files] == list(STEP_OUTPUTS[item.step])
        for stored in artifact.files:
            content = (rig.data_dir / artifact.path / stored.name).read_bytes()
            assert (stored.sha256, stored.bytes) == (
                hashlib.sha256(content).hexdigest(),
                len(content),
            )
    assert rig.artifacts.links_of_slot(slot_of(version)) == {
        StepName.ROUTES: routes.input_key,
        StepName.TRAVELLERS_AND_BIKES: travellers.input_key,
    }


def test_a_second_versions_slot_routes_step_is_kept_on_postgres(rig: Rig) -> None:
    first = rig.run(rig.version())
    second_version = rig.version(flat_price_per_ride_chf=2.5)
    rig.preparation.steps.clear()

    second = rig.run(second_version)

    assert [
        rig.slot_step(second, step).state
        for step in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES)
    ] == [StepState.KEPT, StepState.KEPT]
    assert rig.preparation.steps == []
    assert rig.artifacts.links_of_slot(slot_of(second_version)) == {
        StepName.ROUTES: slot_key(rig, first, StepName.ROUTES),
        StepName.TRAVELLERS_AND_BIKES: slot_key(rig, first, StepName.TRAVELLERS_AND_BIKES),
    }
    # A day run writes no link of the instance version: its build's area and hubs stay.
    assert set(rig.artifacts.links_of(INSTANCE_VERSION)) == {StepName.AREA, StepName.HUBS}


def test_a_slots_row_is_replaced_when_its_slot_runs_again_with_another_key(rig: Rig) -> None:
    version = rig.version()
    rig.run(version)
    slot = slot_of(version)
    before = dict(rig.artifacts.links_of_slot(slot))
    other = Artifact("other-routes", StepName.ROUTES, {}, (), "artifacts/routes/x", FINGERPRINT, T0)
    rig.artifacts.add(other)

    rig.artifacts.link_slot(slot, StepName.ROUTES, "other-routes")

    assert rig.artifacts.links_of_slot(slot) == {
        **before,
        StepName.ROUTES: "other-routes",
    }
    assert len([row for row in rig.rows("slot_steps") if row[0] == slot]) == 2


def test_a_migrated_arrive_by_routes_artefact_is_not_kept_for_a_depart_at_slot(rig: Rig) -> None:
    first = rig.run(rig.version())
    routes = rig.artifacts.get(slot_key(rig, first, StepName.ROUTES))
    assert routes is not None
    moment = routes.inputs["routing_moment"]
    # The artefact a build made before the day runs: the same date and time, asked arrive-by.
    migrated_inputs = {
        **routes.inputs,
        "routing_moment": {"date": moment["date"], "time": moment["time"], "arrive_by": True},
    }
    migrated_key = input_key(migrated_inputs)
    rig.artifacts.add(
        replace(routes, input_key=migrated_key, inputs=migrated_inputs, path="artifacts/m")
    )
    with rig.engine.begin() as connection:
        connection.execute(text("DELETE FROM slot_steps"))
        connection.execute(
            text("DELETE FROM artifacts WHERE input_key = :key"), {"key": routes.input_key}
        )
    rig.preparation.steps.clear()

    second = rig.run(rig.version(flat_price_per_ride_chf=2.5))

    step = rig.slot_step(second, StepName.ROUTES)
    assert step.state is StepState.DONE
    assert step.input_key == routes.input_key != migrated_key
    assert rig.preparation.steps[0] is StepName.ROUTES


def test_the_collection_keeps_every_artefact_a_slot_steps_row_references(rig: Rig) -> None:
    version = rig.version()
    run = rig.run(version)
    keys = {slot_key(rig, run, step) for step in SLOT_STEPS}

    rig.collect.execute()

    assert rig.artifacts.stored_keys(keys) == keys
    assert all(item.input_key not in keys for item in rig.artifacts.unreferenced())


def test_a_seed_edit_rebuilds_only_the_slots_travellers(rig: Rig) -> None:
    rig.run(rig.version())
    artifacts = len(rig.rows("artifacts"))
    second = rig.draft(seed=7)
    plan = rig.planning.plan(rig.instances.get_version(second))  # type: ignore[arg-type]
    rig.preparation.steps.clear()
    built = rig.build.execute(second)
    assert rig.process.execute() is True
    assert [item.action for item in plan.steps] == ["kept", "kept"]
    assert all(item.causes == () for item in plan.steps)
    assert [item.state for item in rig.stored(built.id).steps] == [StepState.KEPT] * 2
    assert rig.preparation.steps == []
    rig.runs.update(built.id, lambda run: replace(run, state=RunState.SUCCEEDED))

    run = rig.run(rig.version(instance_version=second))

    assert rig.slot_step(run, StepName.ROUTES).state is StepState.KEPT
    assert rig.slot_step(run, StepName.TRAVELLERS_AND_BIKES).state is StepState.DONE
    assert rig.preparation.steps == [StepName.TRAVELLERS_AND_BIKES]
    assert rig.slot_step(run, StepName.PRICING_MODEL).state is StepState.DONE
    # The slot's new travellers and the new solve, which reads the travellers key.
    assert len(rig.rows("artifacts")) == artifacts + 2


def test_a_paced_routes_step_reports_its_progress_in_the_slot_step(rig: Rig) -> None:
    rig.settings.set_pricing_model({"routes_pace_ms": 1})

    run = rig.run(rig.version())

    routes = rig.slot_step(run, StepName.ROUTES)
    assert (routes.progress_done, routes.progress_total) == (24, 24)


def test_after_a_day_run_the_read_model_tables_hold_the_fake_city(rig: Rig) -> None:
    rig.run(rig.version())

    assert {table: len(rig.rows(table)) for table in READ_MODEL_TABLES} == {
        "stations": 42,
        "hubs": 6,
        "station_hubs": 42,
        "hub_pairs": 24,
        "route_options": 73,
        "station_bikes": 12,
        "option_station_deltas": 25,
        "route_pairs": 24,
    }
    assert rig.rows("route_failures") == []


def test_the_route_pairs_roll_back_with_a_batch_that_fails_after_them(rig: Rig) -> None:
    run = rig.run(rig.version())
    routes_key = slot_key(rig, run, StepName.ROUTES)
    with rig.engine.begin() as connection:
        for table in READ_MODEL_TABLES:
            connection.execute(text(f"DELETE FROM {table}"))
        connection.execute(text("UPDATE artifacts SET counts = NULL, ingested_at = NULL"))
    model = PostgresReadModel(rig.engine)
    # The same pair twice breaks the primary key of `route_pairs` after the hubs were written.
    broken = IngestionBatch(
        routes_key,
        StepName.ROUTES,
        {},
        hubs=[HubRow("H1", "label", 1.0, 2.0, None, (), (), ())],
        route_pairs=[RoutePairRow("H1", "H2"), RoutePairRow("H1", "H2")],
    )

    with pytest.raises(IntegrityError):
        model.ingest(broken)

    assert rig.rows("route_pairs") == []
    assert rig.rows("hubs") == []
    assert model.is_ingested(routes_key) is False


def test_the_route_pairs_are_deleted_with_their_artefact(rig: Rig) -> None:
    run = rig.run(rig.version())
    routes_key = slot_key(rig, run, StepName.ROUTES)
    assert len(PostgresReadModel(rig.engine).route_pairs(routes_key)) == 24

    with rig.engine.begin() as connection:
        connection.execute(
            text("DELETE FROM slot_steps WHERE input_key = :key"), {"key": routes_key}
        )
        connection.execute(
            text("DELETE FROM artifacts WHERE input_key = :key"), {"key": routes_key}
        )

    assert rig.rows("route_pairs") == []


def test_the_failed_queries_are_rows_with_run_step_and_slot(rig: Rig) -> None:
    rig.settings.set_pricing_model({"route_failures": ROUTE_FAILURES})
    version = rig.version()

    run = rig.run(version)

    with rig.engine.connect() as connection:
        rows = connection.execute(
            text(
                "SELECT f.run_id, s.step, f.slot_id, f.origin_hub, f.query, f.kind,"
                " f.message, f.attempts FROM route_failures f JOIN run_steps s"
                " ON s.id = f.run_step_id ORDER BY f.origin_hub, f.destination_hub"
            )
        ).all()
    slot = slot_of(version)
    assert [tuple(row) for row in rows] == [
        (run.id, "routes", slot, "H1", "pt_bike", "technical", "timeout", 4),
        (run.id, "routes", slot, "H1", "car", "no_route", "no car route", 1),
    ]
    # A day run of many slots has no one rate: the slot's is its routes step's count.
    assert run.failure_pct is None
    routes = rig.slot_step(run, StepName.ROUTES)
    assert routes.counts["failure_pct"] == pytest.approx(100 * 2 / 48)
    assert routes.counts["queries_failed"] == 2
    assert len(rig.rows("hub_pairs")) == 23


def test_deleting_a_run_deletes_its_failed_queries(rig: Rig) -> None:
    rig.settings.set_pricing_model({"route_failures": ROUTE_FAILURES})
    run = rig.run(rig.version())
    assert len(rig.rows("route_failures")) == 2

    with rig.engine.begin() as connection:
        connection.execute(text("DELETE FROM run_steps WHERE run_id = :run"), {"run": run.id})
        connection.execute(text("DELETE FROM runs WHERE id = :run"), {"run": run.id})

    assert rig.rows("route_failures") == []


def test_a_kept_routes_step_keeps_the_failures_of_the_run_that_produced_them(rig: Rig) -> None:
    rig.settings.set_pricing_model({"route_failures": ROUTE_FAILURES})
    first_version = rig.version()
    produced = rig.run(first_version)
    rig.settings.set_pricing_model(None)
    second_version = rig.version(flat_price_per_ride_chf=2.5)

    run = rig.run(second_version)

    routes = rig.slot_step(run, StepName.ROUTES)
    assert routes.state is StepState.KEPT
    assert run.failure_pct is None
    assert routes.counts["failure_pct"] == pytest.approx(100 * 2 / 48)
    routes_key = rig.artifacts.links_of_slot(slot_of(second_version))[StepName.ROUTES]
    assert routes_key == rig.artifacts.links_of_slot(slot_of(first_version))[StepName.ROUTES]
    artifact = rig.artifacts.get(routes_key)
    assert artifact is not None
    assert artifact.run_id == produced.id


def test_the_fake_routes_step_records_its_query_in_the_stored_settings(rig: Rig) -> None:
    # The row the e2e reset writes; the release or a setting may rewrite it meanwhile.
    rig.settings.write_defaults()
    version = rig.version()

    run = rig.run(version)
    rig.run(rig.version(flat_price_per_ride_chf=2.5))

    assert rig.slot_step(run, StepName.ROUTES).state is StepState.DONE
    # The second version kept the slot's routes: it sent no query.
    assert rig.settings.trip_planner_queries() == [
        {"slot": "0830", "date": "2025-03-10", "time": "08:30", "arrive_by": False}
    ]
    rig.settings.write_defaults()
    assert rig.settings.trip_planner_queries() == []


def test_a_setting_written_back_keeps_a_query_recorded_after_the_api_read_the_row(
    rig: Rig, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The API reads the row, the worker records a query, then the API writes its copy back.
    rig.settings.write_defaults()
    read_before = rig.settings.read()
    query = {"slot": "0830", "date": "2025-03-10", "time": "08:30", "arrive_by": False}
    rig.settings.record_trip_planner_query(query)
    monkeypatch.setattr(rig.settings, "read", lambda: read_before)

    rig.settings.release_run("run-1")
    monkeypatch.undo()

    assert rig.settings.trip_planner_queries() == [query]
    assert rig.settings.read()["released_runs"] == ["run-1"]


# ---- a slot's result follows its priced-ness (retro H2 F-1, action A-1) -----------------------

RESULT_SLOTS = DraftDay(
    date(2025, 3, 10),
    SLOT,
    "0930",
    60,
    (DraftSlot(SLOT, 100, False), DraftSlot("0930", 100, True)),
)


@dataclass
class Readers:
    lookup: ResultLookup
    result: GetPricingResult
    compare: ComparePricingVersions
    mark: MarkShowcase


def readers(rig: Rig) -> Readers:
    lookup = ResultLookup(rig.pricing, rig.solves, rig.simulations)
    result = GetPricingResult(
        lookup,
        rig.simulations,
        rig.instances,
        PostgresCityDatasets(rig.engine),
        rig.artifacts,
        PostgresPackageFingerprints(rig.engine),
        all_available,
        PostgresReadModel(rig.engine),
    )
    return Readers(
        lookup,
        result,
        ComparePricingVersions(
            rig.pricing,
            result,
            rig.solves,
            rig.instances,
            lookup,
            GetDay(
                rig.pricing,
                all_available,
                PostgresSlotSummaries(rig.engine),
                rig.runs,
                rig.solves,
                PostgresBuilds(rig.engine),
            ),
        ),
        MarkShowcase(lookup, PostgresShowcase(rig.engine), rig.clock),
    )


def a_day_with_a_failed_slot(rig: Rig) -> tuple[str, Run]:
    """A version of two slots whose day run ended: 08:30 priced, 09:30 failed by the solver; the
    day run carrying the trip planner's manifest hash, so 09:30 can run again."""
    version = rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), RESULT_SLOTS, None, T0
    ).id
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": "solver_no_solution", "slot": "0930"}}
    )
    day_run = rig.run(version)
    # The rig's trip planner report (with its manifest) stands; its worker records no hash at
    # the claim.
    rig.runs.update(
        day_run.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(FAKE_GRAPH_MANIFEST)),
    )
    return version, rig.stored(day_run.id)


def run_slot_again(rig: Rig, version: str) -> Run:
    return RunPricingSlot(
        rig.pricing,
        PostgresBuildSources(rig.engine),
        PostgresComponentReports(rig.engine),
        all_available,
        UuidV7Source(),
        rig.clock,
    ).execute(version, "0930")


def claim(run: Run) -> Run:
    """The queued run as a worker holds it: claimed, its first step running."""
    first = min(run.steps, key=lambda item: item.position)
    return replace(
        run,
        state=RunState.RUNNING,
        started_at=T0,
        worker_id="w-1",
        steps=tuple(
            replace(item, state=StepState.RUNNING, started_at=T0) if item is first else item
            for item in run.steps
        ),
    )


def test_the_slots_not_priced_run_again_in_one_run_of_scope_slots_on_postgres(rig: Rig) -> None:
    version, day_run = a_day_with_a_failed_slot(rig)
    rig.settings.set_pricing_model(None)
    run_unpriced = RunUnpricedSlots(
        rig.pricing,
        PostgresBuildSources(rig.engine),
        PostgresComponentReports(rig.engine),
        all_available,
        UuidV7Source(),
        rig.clock,
    )

    queued = run_unpriced.execute(version)

    stored = rig.stored(queued.id)
    assert (stored.scope, stored.slot) == (RunScope.SLOTS, None)
    assert {item.slot for item in stored.steps} == {f"{version}.0930"}
    with pytest.raises(RunActive):
        run_unpriced.execute(version)
    assert rig.process.execute() is True
    assert rig.stored(queued.id).state is RunState.SUCCEEDED
    assert rig.pricing.priced_slots(version) == frozenset({f"{version}.{SLOT}", f"{version}.0930"})
    runs = rig.pricing.pricing_runs(version)
    assert day_run_of(runs) == rig.stored(day_run.id)
    with pytest.raises(AllSlotsPriced):
        run_unpriced.execute(version)


def test_the_runs_check_takes_the_scope_slots_for_a_pricing_run_only(rig: Rig) -> None:
    version = rig.version()
    statement = text(
        "INSERT INTO runs (id, kind, pricing_version_id, state, queued_at, scope, slot_id) "
        "VALUES (:id, :kind, :version, 'succeeded', now(), 'slots', :slot)"
    )
    with rig.engine.begin() as connection:
        connection.execute(
            statement, {"id": "pricing", "kind": "pricing", "version": version, "slot": None}
        )
    for run_id, kind, slot in (
        ("simulation", "simulation", None),
        ("with-slot", "pricing", f"{version}.{SLOT}"),
    ):
        with pytest.raises(IntegrityError), rig.engine.begin() as connection:
            connection.execute(
                statement, {"id": run_id, "kind": kind, "version": version, "slot": slot}
            )


@pytest.mark.parametrize(
    "case", ["queued", "running", "failed", "cancelled before claim", "cancelled after claim"]
)
def test_a_slot_rerun_as_the_latest_run_leaves_the_priced_slot_its_result_on_postgres(
    rig: Rig, case: str
) -> None:
    other = rig.version()
    rig.settings.set_pricing_model(None)
    rig.run(other)
    version, day_run = a_day_with_a_failed_slot(rig)

    rerun = run_slot_again(rig, version)
    if case in ("running", "cancelled after claim"):
        rig.runs.update(rerun.id, claim)
    if case == "failed":
        assert rig.process.execute() is True
    if case == "cancelled before claim":
        rig.runs.update(rerun.id, lambda run: cancel_scoped_run(run, T0))
    if case == "cancelled after claim":
        rig.runs.update(rerun.id, lambda run: cancel_scoped_run(run, T0))

    latest = rig.pricing.latest_run(version)
    assert latest is not None
    assert latest.id == rerun.id
    assert latest.state is not RunState.SUCCEEDED
    assert rig.pricing.version_state(version).state == "result"
    read = readers(rig)
    assert read.lookup.priced_times(version) == [SLOT]
    result = read.result.execute(version)
    assert (result.slot.time, result.provenance.run_id) == (SLOT, day_run.id)
    compared = read.compare.execute([version, other], SLOT).versions
    assert {item.version.id for item in compared} == {version, other}
    assert read.mark.execute(version, SLOT).slot_id == f"{version}.{SLOT}"


def test_a_day_run_cancelled_after_a_slot_ended_leaves_that_slot_its_result_on_postgres(
    rig: Rig,
) -> None:
    version, day_run = a_day_with_a_failed_slot(rig)
    second = f"{version}.0930"

    # The day run as it stood while 09:30's pricing model ran (08:30 done), then cancelled.
    def back_to_running(run: Run) -> Run:
        return replace(
            run,
            state=RunState.RUNNING,
            finished_at=None,
            failure=None,
            steps=tuple(
                replace(
                    item,
                    state=StepState.RUNNING
                    if item.step is StepName.PRICING_MODEL
                    else StepState.PENDING,
                    finished_at=None,
                    failure_code=None,
                    reason=None,
                )
                if item.slot == second
                and item.step in (StepName.PRICING_MODEL, StepName.TRAVELLER_SIMULATION)
                else item
                for item in run.steps
            ),
        )

    rig.runs.update(day_run.id, back_to_running)
    rig.runs.update(day_run.id, lambda run: cancel_scoped_run(run, T0))
    assert rig.stored(day_run.id).state is RunState.CANCELLED

    state = rig.pricing.version_state(version)
    assert (state.state, state.slots_priced, state.slots_total) == ("result", 1, 2)
    read = readers(rig)
    assert read.result.execute(version).provenance.run_id == day_run.id
    assert read.mark.execute(version, SLOT).slot_id == f"{version}.{SLOT}"


def test_a_version_with_no_priced_slot_has_no_result_on_postgres(rig: Rig) -> None:
    version = rig.version()
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": "solver_no_solution"}}
    )
    assert rig.run(version).state is RunState.FAILED

    with pytest.raises(ResultNotFound):
        readers(rig).result.execute(version)
