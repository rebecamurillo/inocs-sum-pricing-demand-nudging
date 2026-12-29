"""The worker's composition root and entry point (`pricing-demo-worker`).

Like `bootstrap` and `asgi` for the API, this is the one place that builds the worker's
adapters and injects them. The API and the worker share only PostgreSQL.
"""

import argparse
import hashlib
import logging
import os
import signal
import socket
import sys
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import timedelta
from importlib.metadata import version
from pathlib import Path
from types import FrameType

from sqlalchemy import Engine

from pricing_demo.application.build_planning import BuildPlanning
from pricing_demo.application.built_counts import BuiltCounts
from pricing_demo.application.errors import (
    BikeStationFetchFailed,
    GraphBuildFailed,
    GtfsCopyChanged,
    InvalidStreetExtract,
    InvalidTimetable,
    NoCityDataYet,
    OtherTimetableInGraphFolder,
    SolveNotFound,
    SolveNotVerifiable,
    StreetExtractNotFound,
    UnknownCityDataset,
    VersionNotBuilt,
)
from pricing_demo.application.ingest_step import StepIngestion
from pricing_demo.application.ports.bike_station_feed import BikeStationFeed
from pricing_demo.application.ports.bus_shape_matcher import BusShapeMatcher
from pricing_demo.application.ports.candidate_pairs import CandidatePairs
from pricing_demo.application.ports.city_preparation import CityPreparation
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.component_probe import ComponentProbe
from pricing_demo.application.ports.feed_shapes import FeedShapes
from pricing_demo.application.ports.package_fingerprints import PackageFingerprintReader
from pricing_demo.application.ports.pricing_solver import PricingSolver
from pricing_demo.application.ports.step_executor import StepExecutor
from pricing_demo.application.ports.tipping_prices import TippingPrices
from pricing_demo.application.ports.waiter import Waiter
from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.start_stocks import StartStocks
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.backfill_service_dates import BackfillServiceDates
from pricing_demo.application.use_cases.backfill_slot_summaries import BackfillSlotSummaries
from pricing_demo.application.use_cases.build_instance_version import BuildInstanceVersion
from pricing_demo.application.use_cases.build_trip_planner_graph import BuildTripPlannerGraph
from pricing_demo.application.use_cases.collect_unreferenced import CollectUnreferenced
from pricing_demo.application.use_cases.create_city_instance import CreateCityInstance
from pricing_demo.application.use_cases.create_instance_version import CreateInstanceVersion
from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.export_play_set import ExportPlaySet
from pricing_demo.application.use_cases.get_system_status import GetSystemStatus
from pricing_demo.application.use_cases.import_city_data import ImportCityData
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.record_package_fingerprint import (
    RecordPackageFingerprint,
)
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.application.use_cases.recover_interrupted_runs import RecoverInterruptedRuns
from pricing_demo.application.use_cases.refresh_bike_stations import RefreshBikeStations
from pricing_demo.application.use_cases.report_components import ReportComponents
from pricing_demo.application.use_cases.run_build_step import BuildStepExecutor
from pricing_demo.application.use_cases.run_play_set import PlayDataWatch, RunPlaySet
from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.application.use_cases.run_pricing_step import PricingModelStepExecutor
from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.application.use_cases.run_simulation_step import TravellerSimulationStepExecutor
from pricing_demo.application.use_cases.run_worker import RunWorker
from pricing_demo.application.use_cases.show_basemap_bounds import ShowBasemapBounds
from pricing_demo.application.use_cases.start_day_run import StartDayRun
from pricing_demo.application.use_cases.update_instance_version import UpdateInstanceVersion
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.application.use_cases.verify_build import VerifyBuild
from pricing_demo.application.use_cases.verify_solve import VerifySolve
from pricing_demo.domain.build_plan import BUILD_STEPS, SLOT_STEPS
from pricing_demo.domain.build_verification import report_lines
from pricing_demo.domain.builds import ComponentUnavailable
from pricing_demo.domain.city_datasets import DisjointAreas, TripPlannerUnavailable
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_bundle_size import size_report_lines
from pricing_demo.domain.play_data import (
    EXIT_NO_WORKER,
    EXIT_SUCCEEDED,
    NO_WORKER_AFTER_S,
    BuildAwaited,
    DayEnded,
    DaysStored,
    FailedSlot,
    NoWorkerRunning,
    NoWorkerSeen,
    PlayDataEvent,
    PlayDataReport,
    SlotRerun,
    play_data_exit_code,
)
from pricing_demo.domain.runner_liveness import is_alive
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.solve_verification import report_lines as solve_report_lines
from pricing_demo.domain.system_status import PROBED_COMPONENTS, ComponentName
from pricing_demo.domain.traveller_simulation import BalancedScore, SimulationRule
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.artifact_store.scratch import LocalScratchBuilds
from pricing_demo.infrastructure.city_data.feed_shapes import GtfsFeedShapes
from pricing_demo.infrastructure.city_data.files import LocalDatasetFiles
from pricing_demo.infrastructure.city_data.gtfs import ZipTimetableReader, ZipTimetableShapes
from pricing_demo.infrastructure.city_data.osm import PbfStreetExtract
from pricing_demo.infrastructure.clock import SystemClock
from pricing_demo.infrastructure.config.settings import (
    DEFAULT_GTFS,
    DEFAULT_OSM_DIR,
    DEFAULT_PLAY_BUNDLE_DIR,
    DEFAULT_PLAY_OUT_DIR,
    DEFAULT_PLAY_SETS_DIR,
    DEMO_DIR,
    Settings,
)
from pricing_demo.infrastructure.fakes.bike_station_feed import FixtureBikeStationFeed
from pricing_demo.infrastructure.fakes.bus_shape_matcher import FakeBusShapeMatcher
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.component_probe import FakeProbe, FakeSettingsSource
from pricing_demo.infrastructure.fakes.feed_shapes import FakeFeedShapes
from pricing_demo.infrastructure.fakes.graph_fingerprints import FakeGraphFingerprints
from pricing_demo.infrastructure.fakes.hold import HoldingStepExecutor
from pricing_demo.infrastructure.fakes.package_fingerprints import FakePackageFingerprintReader
from pricing_demo.infrastructure.fakes.pricing_solver import FakePricingSolver
from pricing_demo.infrastructure.fakes.simulation_rule import FakeSimulationRule
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from pricing_demo.infrastructure.ids import UuidV7Source
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.build_sources import PostgresBuildSources
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.city_instances import PostgresCityInstances
from pricing_demo.infrastructure.persistence.component_reports import PostgresComponentReports
from pricing_demo.infrastructure.persistence.engine import create_db_engine
from pricing_demo.infrastructure.persistence.fake_settings import PostgresFakeSettings
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.persistence.pair_constants import PostgresPairConstants
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
from pricing_demo.infrastructure.persistence.route_failures import PostgresRouteFailures
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.storage_probe import StorageProbe
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from pricing_demo.infrastructure.play_bundle.files import FilePlayBundles
from pricing_demo.infrastructure.play_sets.runs_report import write_runs_report
from pricing_demo.infrastructure.play_sets.yaml_files import YamlPlaySets
from pricing_demo.infrastructure.pricing_model.bike_station_feed import PackageBikeStationFeed
from pricing_demo.infrastructure.pricing_model.candidate_pairs import PackageCandidatePairs
from pricing_demo.infrastructure.pricing_model.city_preparation import PackageCityPreparation
from pricing_demo.infrastructure.pricing_model.package_fingerprint import (
    PackageFingerprintReader as PackageSourcesReader,
)
from pricing_demo.infrastructure.pricing_model.package_probe import PackageProbe
from pricing_demo.infrastructure.pricing_model.pricing_solver import PackagePricingSolver
from pricing_demo.infrastructure.pricing_model.solver_probe import SolverProbe
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from pricing_demo.infrastructure.pricing_model.tipping_prices import PackageTippingPrices
from pricing_demo.infrastructure.shape_matching.pfaedle import DockerPfaedleMatcher
from pricing_demo.infrastructure.trip_planner.graph_builder import ComposeGraphBuilder
from pricing_demo.infrastructure.trip_planner.graph_fingerprints import FileGraphFingerprints
from pricing_demo.infrastructure.trip_planner.graph_folder import LocalGraphFolder
from pricing_demo.infrastructure.trip_planner.otp_probe import OtpProbe
from pricing_demo.infrastructure.waiter import SystemWaiter
from pricing_demo.infrastructure.worker_build_sources import WorkerBuildSources

logger = logging.getLogger("pricing_demo.worker")


@dataclass(frozen=True)
class BuiltWorker:
    worker: RunWorker
    identity: WorkerIdentity
    engine: Engine


def worker_id_for(settings: Settings, host: str, pid: int) -> str:
    """`PRICING_DEMO_WORKER_ID` when set, otherwise `{host}-{pid}`."""
    return settings.worker_id or f"{host}-{pid}"


def build_probes(
    settings: Settings, engine: Engine, fake_settings: PostgresFakeSettings | None = None
) -> Sequence[ComponentProbe]:
    """The probes of the solver, the package and the trip planner, by adapter set. Only the
    worker builds them: the API process never loads the package. The fake probes read the
    fake settings the worker's other fakes read."""
    if settings.adapters == "fake":
        shared = fake_settings or PostgresFakeSettings(engine)
        return [FakeProbe(name, shared) for name in PROBED_COMPONENTS]
    return [SolverProbe(), PackageProbe(), OtpProbe(settings.otp_url)]


def build_fingerprint_reader(settings: Settings) -> PackageFingerprintReader:
    """What the worker reports about the pricing package, by adapter set."""
    if settings.adapters == "fake":
        return FakePackageFingerprintReader()
    return PackageSourcesReader(DEMO_DIR.parent / "sum_nsm_dynamic_pricing")


def build_graph_fingerprints(
    settings: Settings, fake_settings: PostgresFakeSettings | None = None
) -> FileGraphFingerprints:
    """The manifest and hash of the trip planner's graph; the fake set falls back to a fixed
    manifest when no graph was built, so the e2e stack's routes key exists, and reads from the
    fake settings whether its bike feed is live and its timetable another."""
    if settings.adapters == "fake":
        return FakeGraphFingerprints(settings.otp_graph_dir, settings=fake_settings)
    return FileGraphFingerprints(settings.otp_graph_dir)


def build_city_preparation(
    settings: Settings, fake_settings: PostgresFakeSettings | None, waiter: Waiter
) -> CityPreparation:
    """The adapter of the build and slot steps, by adapter set: the build and `verify-build` choose
    it here, so they cannot drift."""
    if fake_settings is not None:
        return FakeCityPreparation(fake_settings, waiter)
    return PackageCityPreparation(
        settings.data_dir,
        StageChild(),
        settings.otp_url,
        settings.otp_workers,
        settings.otp_retries,
        settings.otp_retry_wait_s,
    )


def build_candidate_pairs(
    settings: Settings, engine: Engine, fake_settings: PostgresFakeSettings | None
) -> CandidatePairs:
    """The hub pairs of a build, by adapter set: the recording after a build and `verify-build`
    choose it here, so they cannot drift."""
    if fake_settings is not None:
        return FakeCandidatePairs()
    return PackageCandidatePairs(PostgresArtifacts(engine), settings.data_dir, StageChild())


def build_record_pair_constants(
    settings: Settings, engine: Engine, fake_settings: PostgresFakeSettings | None
) -> RecordPairConstants:
    return RecordPairConstants(
        PostgresCityInstances(engine),
        PostgresArtifacts(engine),
        build_candidate_pairs(settings, engine, fake_settings),
        PostgresPairConstants(engine),
    )


def register_build_steps(
    settings: Settings,
    registry: StepRegistry,
    engine: Engine,
    repository: PostgresRunRepository,
    clock: Clock,
    waiter: Waiter,
    fingerprint: RecordPackageFingerprint,
    graph: FileGraphFingerprints,
    fake_settings: PostgresFakeSettings | None,
) -> None:
    """The executor and keeper of the build steps and of a day run's slot steps. The real city
    preparation runs steps 1 to 4 of the package, each in a child process."""
    files = LocalArtifactStore(settings.data_dir)
    read_model = PostgresReadModel(engine)
    route_failures = PostgresRouteFailures(engine)
    preparation = build_city_preparation(settings, fake_settings, waiter)
    # The fake city has one route with a timetable shape and one without.
    feed_shapes: FeedShapes = (
        FakeFeedShapes(frozenset({"1"}))
        if fake_settings is not None
        else GtfsFeedShapes(settings.data_dir)
    )
    executor = BuildStepExecutor(
        preparation,
        files,
        PostgresArtifacts(engine),
        repository,
        PostgresCityInstances(engine),
        PostgresCityDatasets(engine),
        WorkerBuildSources(fingerprint.current, graph),
        clock,
        StepIngestion(files, read_model, route_failures, feed_shapes, repository),
        read_model,
        route_failures,
        PostgresPricingVersions(engine),
        PostgresPairConstants(engine),
    )
    # The same executor runs a build's steps and each slot's routes and travellers steps.
    for step in BUILD_STEPS + SLOT_STEPS:
        registry.register(step, executor, executor)


def simulation_rule_source(fake_settings: FakeSettingsSource | None) -> Callable[[], BalancedScore]:
    """The traveller simulation rule the worker uses, read at each simulation and heartbeat:
    `balanced-score` version 1 in the real set, and in the fake set the version and weights
    the test-control `pricing-model` settings stage."""
    if fake_settings is None:
        return lambda: BalancedScore()
    return FakeSimulationRule(fake_settings).current


def lock_sha256(lock: Path) -> str:
    """The sha256 of the dependency lock file the worker runs from, recorded on every solve."""
    try:
        return hashlib.sha256(lock.read_bytes()).hexdigest()
    except OSError:
        return "unavailable"


def build_pricing_solver(
    settings: Settings, fake_settings: PostgresFakeSettings | None, waiter: Waiter
) -> PricingSolver:
    """The adapter of the pricing model's solve, by adapter set: the pricing run and `verify`
    choose it here, so they cannot drift."""
    if fake_settings is not None:
        return FakePricingSolver(fake_settings, waiter)
    return PackagePricingSolver(
        StageChild(), version("pricing_demo"), lock_sha256(DEMO_DIR / "api" / "uv.lock")
    )


def build_tipping_prices(fake_settings: PostgresFakeSettings | None) -> TippingPrices:
    """The adapter of the tipping prices, in the same adapter set as the solver: the fake's
    deterministic values beside the fake solver, the package's in a stage child beside the
    real one."""
    if fake_settings is not None:
        return FakeTippingPrices()
    return PackageTippingPrices(StageChild())


def register_pricing_steps(
    settings: Settings,
    registry: StepRegistry,
    engine: Engine,
    repository: PostgresRunRepository,
    clock: Clock,
    waiter: Waiter,
    identity: WorkerIdentity,
    fingerprint: RecordPackageFingerprint,
    graph: FileGraphFingerprints,
    fake_settings: PostgresFakeSettings | None,
    probes: Sequence[ComponentProbe],
    rule: Callable[[], BalancedScore],
) -> None:
    """The two steps of a pricing run. The pricing model runs the fake solver in the fake set
    and the package's solver in a stage child in the real one; the traveller simulation is the
    demonstrator's own domain code and runs in both sets (`balanced-score`, provisional until
    the model's author states the rule)."""
    files = LocalArtifactStore(settings.data_dir)
    artifacts = PostgresArtifacts(engine)
    solves = PostgresSolves(engine)
    pricing_versions = PostgresPricingVersions(engine)
    (solver_probe,) = [item for item in probes if item.component is ComponentName.SOLVER]
    solver = build_pricing_solver(settings, fake_settings, waiter)
    simulations = PostgresSimulations(engine)
    read_model = PostgresReadModel(engine)
    pricing_model = PricingModelStepExecutor(
        solver,
        solver_probe,
        PostgresComponentReports(engine),
        identity.id,
        files,
        artifacts,
        solves,
        pricing_versions,
        repository,
        WorkerBuildSources(fingerprint.current, graph),
        clock,
        read_model,
        # A slot's start stock: the solve reads the `model_prices` chain under the rule the
        # traveller simulation links under (story p1-3).
        start_stocks=StartStocks(pricing_versions, artifacts, read_model, simulations),
        rule=rule,
        # Each offered option's tipping price, stored with the solve (story p1-4).
        tipping_prices=build_tipping_prices(fake_settings),
    )
    registry.register(StepName.PRICING_MODEL, pricing_model, pricing_model)
    simulation = TravellerSimulationStepExecutor(
        rule,
        pricing_versions,
        artifacts,
        solves,
        simulations,
        read_model,
        PostgresRouteFailures(engine),
        repository,
        clock,
        version("pricing_demo"),
    )
    # The test hold of step 5b exists in the fake set only; the keeper stays the inner executor.
    executor: StepExecutor = (
        simulation
        if fake_settings is None
        else HoldingStepExecutor(simulation, fake_settings, waiter)
    )
    registry.register(StepName.TRAVELLER_SIMULATION, executor, simulation)


def build_backfill_slot_summaries(
    engine: Engine, rule: Callable[[], BalancedScore]
) -> BackfillSlotSummaries:
    """The slot-summary backfill, under the rule the worker's step 5b uses: at worker start and
    in the `backfill-slot-summaries` command alike."""
    return BackfillSlotSummaries(
        rule,
        PostgresCityInstances(engine),
        PostgresPricingVersions(engine),
        PostgresArtifacts(engine),
        PostgresReadModel(engine),
        PostgresSolves(engine),
        PostgresSimulations(engine),
        PostgresRouteFailures(engine),
        PostgresRunRepository(engine),
        PostgresSlotSummaries(engine),
        SystemClock(),
    )


def build_worker(settings: Settings) -> BuiltWorker:
    """Choose the adapters and wire them. Nothing here connects to the database."""
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_db_engine(settings.database_url)
    repository = PostgresRunRepository(engine)
    workers = PostgresWorkerRegistry(engine)
    clock = SystemClock()
    waiter = SystemWaiter()
    host, pid = socket.gethostname(), os.getpid()
    identity = WorkerIdentity(worker_id_for(settings, host, pid), host, pid, clock.now())
    fake_settings = PostgresFakeSettings(engine) if settings.adapters == "fake" else None
    fingerprint = RecordPackageFingerprint(
        build_fingerprint_reader(settings), PostgresPackageFingerprints(engine), clock
    )
    graph = build_graph_fingerprints(settings, fake_settings)
    registry = StepRegistry()
    register_build_steps(
        settings, registry, engine, repository, clock, waiter, fingerprint, graph, fake_settings
    )
    probes = build_probes(settings, engine, fake_settings)
    rule = simulation_rule_source(fake_settings)
    register_pricing_steps(
        settings,
        registry,
        engine,
        repository,
        clock,
        waiter,
        identity,
        fingerprint,
        graph,
        fake_settings,
        probes,
        rule,
    )
    logger.info("Adapter set: %s; data directory: %s", settings.adapters, settings.data_dir)
    pair_constants = build_record_pair_constants(settings, engine, fake_settings)
    worker = RunWorker(
        identity,
        workers,
        RecoverInterruptedRuns(repository, clock),
        ProcessNextRun(
            repository,
            registry,
            workers,
            identity,
            clock,
            waiter,
            record_pair_constants=pair_constants,
            # A run with a scope records the graph the slot steps read and has its date checked.
            start_day_run=StartDayRun(
                repository,
                WorkerBuildSources(fingerprint.current, graph),
                PostgresPricingVersions(engine),
                PostgresCityInstances(engine),
                PostgresCityDatasets(engine),
                clock,
            ),
        ),
        ReportComponents(
            probes,
            PostgresComponentReports(engine),
            identity.id,
            clock,
            trip_planner_graph=graph,
        ),
        timedelta(seconds=settings.component_report_interval_s),
        clock,
        waiter,
        fingerprint,
        collect=CollectUnreferenced(
            PostgresArtifacts(engine),
            LocalArtifactStore(settings.data_dir),
            repository,
            PostgresSimulations(engine),
        ),
        simulation_rule=lambda: SimulationRule.of(rule()).record(),
        backfill_slot_summaries=build_backfill_slot_summaries(engine, rule),
        pair_constants=pair_constants,
        service_dates=BackfillServiceDates(
            PostgresCityDatasets(engine), ZipTimetableReader(), LocalDatasetFiles(settings.data_dir)
        ),
        heartbeat_every=timedelta(seconds=settings.worker_heartbeat_interval_s),
    )
    return BuiltWorker(worker, identity, engine)


def run_loop() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    built = build_worker(Settings())
    stop = threading.Event()

    def request_stop(signum: int, _: FrameType | None) -> None:
        logger.info("Signal %s: stopping", signum)
        stop.set()

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    logger.info("Worker %s starting (pid %s)", built.identity.id, built.identity.pid)
    try:
        built.worker.start()
        built.worker.run(stop)
    finally:
        built.engine.dispose()
        logger.info("Worker %s stopped", built.identity.id)


COMMAND_ERRORS = (
    BikeStationFetchFailed,
    DisjointAreas,
    GraphBuildFailed,
    GtfsCopyChanged,
    InvalidStreetExtract,
    InvalidTimetable,
    NoCityDataYet,
    OtherTimetableInGraphFolder,
    StreetExtractNotFound,
    UnknownCityDataset,
)


def build_bike_station_feed(settings: Settings) -> BikeStationFeed:
    """The one adapter that fetches the bike-station feed, by adapter set."""
    if settings.adapters == "fake":
        return FixtureBikeStationFeed()
    return PackageBikeStationFeed()


def build_bus_shape_matcher(settings: Settings) -> BusShapeMatcher:
    """The adapter that draws the bus legs on the streets, by adapter set."""
    if settings.adapters == "fake":
        return FakeBusShapeMatcher()
    return DockerPfaedleMatcher(settings.shape_tool_image)


def build_import_city_data(settings: Settings, engine: Engine) -> ImportCityData:
    return ImportCityData(
        PostgresCityDatasets(engine),
        ZipTimetableReader(),
        PbfStreetExtract(),
        LocalDatasetFiles(settings.data_dir),
        build_bike_station_feed(settings),
        build_bus_shape_matcher(settings),
        ZipTimetableShapes(),
        SystemClock(),
    )


def build_refresh_bike_stations(settings: Settings, engine: Engine) -> RefreshBikeStations:
    return RefreshBikeStations(
        PostgresCityDatasets(engine),
        LocalDatasetFiles(settings.data_dir),
        build_bike_station_feed(settings),
        SystemClock(),
    )


def build_build_trip_planner_graph(settings: Settings, engine: Engine) -> BuildTripPlannerGraph:
    """The graph build is the maintainer's command: both adapter sets run the real Compose build."""
    return BuildTripPlannerGraph(
        PostgresCityDatasets(engine),
        LocalDatasetFiles(settings.data_dir),
        LocalGraphFolder(settings.otp_graph_dir),
        ComposeGraphBuilder(DEMO_DIR, graph_dir=settings.otp_graph_dir),
    )


def build_verify_build(settings: Settings, engine: Engine) -> VerifyBuild:
    """Reads the stored build; the rebuild goes through the same preparation as a build, and
    its candidate pairs through the same adapter as the recording after a build."""
    fake_settings = PostgresFakeSettings(engine) if settings.adapters == "fake" else None
    return VerifyBuild(
        PostgresCityInstances(engine),
        PostgresCityDatasets(engine),
        PostgresArtifacts(engine),
        LocalArtifactStore(settings.data_dir),
        PostgresRouteFailures(engine),
        build_city_preparation(settings, fake_settings, SystemWaiter()),
        LocalScratchBuilds(settings.data_dir),
        build_candidate_pairs(settings, engine, fake_settings),
        PostgresPairConstants(engine),
    )


def build_verify_solve(settings: Settings, engine: Engine) -> VerifySolve:
    """Reads the stored solve and simulations; the re-solve goes through the same solver as a
    pricing run."""
    fake_settings = PostgresFakeSettings(engine) if settings.adapters == "fake" else None
    return VerifySolve(
        PostgresSolves(engine),
        PostgresPricingVersions(engine),
        PostgresSimulations(engine),
        PostgresArtifacts(engine),
        LocalArtifactStore(settings.data_dir),
        PostgresReadModel(engine),
        build_pricing_solver(settings, fake_settings, SystemWaiter()),
        SystemClock(),
    )


def build_show_basemap_bounds(engine: Engine) -> ShowBasemapBounds:
    return ShowBasemapBounds(PostgresCityDatasets(engine))


def build_run_play_set(settings: Settings, engine: Engine, sets_dir: Path) -> RunPlaySet:
    """The Lab's own use cases on the adapters `bootstrap.create_application` gives them: the
    command queues runs and reads them, the running worker executes them (AD-3), so the
    adapter set does not matter here."""
    clock = SystemClock()
    datasets = PostgresCityDatasets(engine)
    status = GetSystemStatus(
        StorageProbe(engine), PostgresComponentReports(engine), datasets, clock
    ).execute
    instances = PostgresCityInstances(engine)
    builds = PostgresBuilds(engine)
    pricing = PostgresPricingVersions(engine)
    artifacts = PostgresArtifacts(engine)
    built = BuiltCounts(artifacts, PostgresReadModel(engine), PostgresRouteFailures(engine))
    sources = PostgresBuildSources(engine)
    planning = BuildPlanning(instances, datasets, artifacts, sources, builds, status)
    fingerprints = PostgresPackageFingerprints(engine)
    pair_constants = PostgresPairConstants(engine)
    dates = ListServiceDates(instances, datasets, sources, status)
    return RunPlaySet(
        YamlPlaySets(sets_dir),
        datasets,
        instances,
        builds,
        pricing,
        PostgresRunRepository(engine),
        fingerprints,
        CreateCityInstance(instances, datasets, fingerprints, clock, planning, built),
        CreateInstanceVersion(
            instances, datasets, clock, planning, built, fingerprints, pair_constants
        ),
        UpdateInstanceVersion(instances, datasets, planning, built, fingerprints, pair_constants),
        BuildInstanceVersion(instances, datasets, builds, planning, UuidV7Source(), clock),
        dates,
        CreatePricingVersion(instances, builds, pricing, clock, datasets, pair_constants, dates),
        UpdatePricingVersion(instances, pricing, pair_constants, dates),
        RunPricingVersion(pricing, status, UuidV7Source(), clock, sources),
        RunPricingSlot(
            pricing, sources, PostgresComponentReports(engine), status, UuidV7Source(), clock
        ),
        SystemWaiter(),
    )


def build_export_play_set(
    settings: Settings, engine: Engine, sets_dir: Path, bundle_root: Path, play_data_root: Path
) -> ExportPlaySet:
    """The export reads what `play-data` stored and writes files only: the adapter set does not
    matter here."""
    pricing = PostgresPricingVersions(engine)
    artifacts = PostgresArtifacts(engine)
    read_model = PostgresReadModel(engine)
    simulations = PostgresSimulations(engine)
    return ExportPlaySet(
        YamlPlaySets(sets_dir),
        FilePlayBundles(bundle_root, play_data_root),
        PostgresCityDatasets(engine),
        PostgresCityInstances(engine),
        PostgresBuilds(engine),
        PostgresPackageFingerprints(engine),
        pricing,
        PostgresSolves(engine),
        simulations,
        PostgresSlotSummaries(engine),
        StartStocks(pricing, artifacts, read_model, simulations),
        artifacts,
        read_model,
        SystemClock(),
    )


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="pricing-demo-worker")
    commands = root.add_subparsers(dest="command")
    importing = commands.add_parser(
        "import-city-data", help="import the timetable and a first bike-station snapshot"
    )
    importing.add_argument("--gtfs", type=Path, default=DEFAULT_GTFS)
    importing.add_argument("--osm-dir", type=Path, default=DEFAULT_OSM_DIR)
    commands.add_parser(
        "refresh-bike-stations", help="a new data set with the latest timetable and new stations"
    )
    graph = commands.add_parser(
        "otp-graph", help="build OpenTripPlanner's graph from a city data set"
    )
    graph.add_argument("--dataset", default=None, help="default: the most recent data set")
    bounds = commands.add_parser(
        "basemap-bounds",
        help="print a data set's id and its available area's bounding box (west,south,east,north)",
    )
    bounds.add_argument("--dataset", default=None, help="default: the most recent data set")
    verifying = commands.add_parser(
        "verify-build",
        help="rebuild an instance version's steps 1-4 with reuse off and compare them "
        "with the stored build",
    )
    verifying.add_argument("version", help="the instance version, e.g. geneva-3km.v1")
    verifying_solve = commands.add_parser(
        "verify",
        help="re-run a stored solve and its simulations and compare them with the stored rows",
    )
    verifying_solve.add_argument(
        "solve",
        help="the solve id, its slot's: {pricing version}.{HHMM}, e.g. geneva-3km.v1.B.0830",
    )
    playing = commands.add_parser(
        "play-data",
        help="create and run every day of a Play set through the running worker, write "
        "play/out/{set}/runs.json and, when every day succeeded, the set's Play bundle; "
        "run again, it resumes: a finished day is not computed again and only the unpriced "
        "slots of a failed day are run again",
    )
    playing.add_argument("set", help="the set's file name without .yaml, e.g. working-day")
    playing.add_argument("--sets-dir", type=Path, default=DEFAULT_PLAY_SETS_DIR)
    playing.add_argument("--out-dir", type=Path, default=DEFAULT_PLAY_OUT_DIR)
    playing.add_argument("--bundle-dir", type=Path, default=DEFAULT_PLAY_BUNDLE_DIR)
    playing.add_argument(
        "--no-worker-after",
        type=positive_seconds,
        default=NO_WORKER_AFTER_S,
        metavar="SECONDS",
        help="seconds without a report of any worker and without a run ending, after which "
        "the command says that no worker seems to be running (default: %(default)s)",
    )
    playing.add_argument(
        "--stop-without-worker",
        action="store_true",
        help="exit 4 then, instead of saying it and waiting on; the runs stay queued and the "
        "same command resumes them",
    )
    exporting = commands.add_parser(
        "play-export",
        help="write the Play bundle of a set from the days play-data stored, into "
        "web/public/play/{bundle id}/, and update index.json",
    )
    exporting.add_argument("set", help="the set's file name without .yaml, e.g. working-day")
    exporting.add_argument("--sets-dir", type=Path, default=DEFAULT_PLAY_SETS_DIR)
    exporting.add_argument(
        "--play-data-dir",
        type=Path,
        default=DEFAULT_PLAY_OUT_DIR,
        help="where play-data wrote {set}/runs.json",
    )
    exporting.add_argument("--bundle-dir", type=Path, default=DEFAULT_PLAY_BUNDLE_DIR)
    commands.add_parser(
        "backfill-slot-summaries",
        help="write the missing summaries of the priced slots under the current simulation rule",
    )
    return root


def run_backfill_slot_summaries(settings: Settings, engine: Engine) -> int:
    """Print "{n} slot summaries written"; exit 0, or 1 when a slot's stored inputs could not
    be read (each such slot on stderr with its id and reason; the others are written)."""
    fake_settings = PostgresFakeSettings(engine) if settings.adapters == "fake" else None
    result = build_backfill_slot_summaries(engine, simulation_rule_source(fake_settings)).execute()
    print(f"{result.written} slot summaries written")
    for slot_id, reason in result.skipped:
        print(f"{slot_id}: {reason}", file=sys.stderr)
    return 1 if result.skipped else 0


def run_verify_build(args: argparse.Namespace, settings: Settings, engine: Engine) -> int:
    """Print one line per step, one for the per-pair constants and the verdict: exit 0 when the
    builds match, 1 when they differ, 2 when the version cannot be verified or a rebuild step
    fails (reason on stderr)."""
    stop = threading.Event()
    # SIGINT and SIGTERM stop the rebuild: a stopped rebuild is a failure and leaves no folder.
    signal.signal(signal.SIGTERM, lambda signum, frame: stop.set())
    signal.signal(signal.SIGINT, lambda signum, frame: stop.set())
    try:
        result = build_verify_build(settings, engine).execute(args.version, stop)
    except (InstanceVersionNotFound, VersionNotBuilt) as error:
        print(str(error), file=sys.stderr)
        return 2
    except Exception as error:
        # Exit 1 means "the builds differ": any other error (a stored file missing or malformed,
        # the database unreachable) is a run that could not verify, exit 2.
        print(f"verify-build {args.version}: {error!r}", file=sys.stderr)
        return 2
    if result.failure is not None:
        step, code, reason = result.failure
        print(
            f"verify-build {args.version}: step {step.value} failed ({code}): {reason}",
            file=sys.stderr,
        )
        return 2
    assert result.comparison is not None
    for line in report_lines(args.version, result.comparison):
        print(line)
    return 0 if result.comparison.matches else 1


def run_verify(args: argparse.Namespace, settings: Settings, engine: Engine) -> int:
    """Print one line per difference and per compared table, the durations and the verdict:
    exit 0 when everything matches, 1 when something differs, 2 when the solve cannot be verified
    or the re-solve fails or is stopped (reason on stderr). Nothing is written to the database."""
    stop = threading.Event()
    # SIGINT and SIGTERM stop the re-run: a stopped re-run is a failure and leaves no folder.
    signal.signal(signal.SIGTERM, lambda signum, frame: stop.set())
    signal.signal(signal.SIGINT, lambda signum, frame: stop.set())
    try:
        result = build_verify_solve(settings, engine).execute(args.solve, stop)
    except (SolveNotFound, SolveNotVerifiable) as error:
        print(str(error), file=sys.stderr)
        return 2
    except Exception as error:
        # Exit 1 means "the rows differ": any other error is a run that could not verify.
        print(f"verify {args.solve}: {error!r}", file=sys.stderr)
        return 2
    if result.failure is not None:
        code, reason = result.failure
        print(f"verify {args.solve}: the re-run failed ({code}): {reason}", file=sys.stderr)
        return 2
    assert result.verification is not None
    for line in solve_report_lines(args.solve, result.verification):
        print(line)
    return 0 if result.verification.matches else 1


def export_play_set(
    settings: Settings,
    engine: Engine,
    set_id: str,
    sets_dir: Path,
    bundle_root: Path,
    play_data_root: Path,
) -> int:
    """Export the set's bundle and print its folder, then its size report on stderr
    (`domain/play_bundle_size.py`; it warns and never refuses): exit 0; a refusal goes to
    stderr with exit 1."""
    try:
        result = build_export_play_set(
            settings, engine, sets_dir, bundle_root, play_data_root
        ).execute(set_id)
    except DomainError as error:
        print(str(error), file=sys.stderr)
        return 1
    print(result.path)
    if result.sizes is not None:
        for line in size_report_lines(result.bundle_id, result.sizes):
            print(line, file=sys.stderr)
    return 0


def run_play_export(args: argparse.Namespace, settings: Settings, engine: Engine) -> int:
    return export_play_set(
        settings, engine, args.set, args.sets_dir, args.bundle_dir, args.play_data_dir
    )


START_A_WORKER = "Start one in another terminal, from demo/: make worker."
RESUME = (
    "Then run the same command again: the runs already queued stay queued, and a day that "
    "has finished is not computed again."
)
NO_WORKER = f"No worker seems to be running. {START_A_WORKER} {RESUME}"
INTERRUPTED = (
    "Interrupted. The runs already queued stay queued and a running worker goes on with "
    "them. Run the same command again to resume: a day that has finished is not computed "
    "again."
)
# What a shell reports for a command ended by Ctrl-C.
EXIT_INTERRUPTED = 130


def positive_seconds(text: str) -> float:
    seconds = float(text)
    if not seconds > 0:
        raise argparse.ArgumentTypeError(f"{text} is not a number of seconds above 0")
    return seconds


def elapsed_text(seconds: float) -> str:
    """`H:MM:SS`."""
    whole = int(seconds)
    return f"{whole // 3600}:{whole % 3600 // 60:02d}:{whole % 60:02d}"


def failed_slots_text(slots: Sequence[FailedSlot]) -> str:
    """`0900 pricing_model solver_no_solution; 1000 …`: each unpriced slot with the step and
    the code of its last failed step, when it has one."""
    return "; ".join(
        " ".join(part for part in (item.slot, item.step, item.code) if part) for item in slots
    )


def runs_wait(count: int) -> str:
    return "1 run waits" if count == 1 else f"{count} runs wait"


def play_event_text(event: PlayDataEvent) -> str:
    """One line for the operator of a long `play-data` call."""
    if isinstance(event, BuildAwaited):
        return (
            f"Waiting for the build of the city instance version {event.version_id} "
            f"(run {event.run_id})."
        )
    if isinstance(event, DaysStored):
        return (
            f"{event.total} days: {event.finished} already finished, not computed again; "
            f"{event.to_rerun} with unpriced slots, run again; "
            f"{event.awaited} queued or running, waited for."
        )
    if isinstance(event, DayEnded):
        if event.failed_slots:
            state = f"failed ({failed_slots_text(event.failed_slots)})"
        else:
            state = "succeeded"
        so_far = f" Failed so far: {', '.join(event.failed_days)}." if event.failed_days else ""
        return f"{event.done} of {event.total} days done. {event.day_id} {state}.{so_far}"
    if isinstance(event, SlotRerun):
        return f"{event.day_id}: the unpriced slot {event.slot} is run again."
    if isinstance(event, NoWorkerSeen):
        return (
            f"No worker seems to be running: none has reported for {event.silent_s:.0f} s and "
            f"{runs_wait(event.pending_runs)}. {START_A_WORKER} Still waiting; Ctrl-C stops "
            "this command, the runs stay queued, and the same command resumes them."
        )
    return "A worker reports again."


def play_data_watch(
    no_worker_after_s: float,
    stop_without_worker: bool,
    now: Callable[[], float] = time.monotonic,
) -> PlayDataWatch:
    """The wait options of one `play-data` call, and its progress written to stderr as
    `[H:MM:SS] …` (the time since the call began); stdout keeps the command's result."""
    started = now()

    def tell(event: PlayDataEvent) -> None:
        line = f"[{elapsed_text(now() - started)}] {play_event_text(event)}"
        print(line, file=sys.stderr, flush=True)

    return PlayDataWatch(no_worker_after_s, stop_without_worker, tell)


def worker_is_reporting(engine: Engine) -> bool:
    """Whether a worker reported within the liveness window."""
    latest = PostgresRunRepository(engine).latest_worker_heartbeat()
    return is_alive(latest, SystemClock().now())


def no_worker_refused(error: DomainError, engine: Engine) -> bool:
    """Whether a refusal of `play-data` comes from no worker reporting: the runner is among
    the components it names, or the trip planner is "not ready" (its state is what a worker
    last reported) while no worker reports."""
    if isinstance(error, ComponentUnavailable):
        return any(reason.component is ComponentName.RUNNER for reason in error.reasons)
    return isinstance(error, TripPlannerUnavailable) and not worker_is_reporting(engine)


def failed_days_lines(set_id: str, report: PlayDataReport) -> list[str]:
    """The failed days of a report, each with its unpriced slots, and how to run only those
    again."""
    failed = [day for day in report.days if day.state == "failed"]
    return [
        f"{len(failed)} of {len(report.days)} days failed:",
        *(f"  {day.day_id}: {failed_slots_text(day.failed_slots)}" for day in failed),
        "The other days are stored and are not computed again. To run only the unpriced slots "
        f"of the failed days again, run the same command again (make play-data SET={set_id}): "
        "it runs them one at a time in time order, and writes the bundle once every day has "
        "succeeded.",
    ]


def run_play_data(args: argparse.Namespace, settings: Settings, engine: Engine) -> int:
    """Store every day of the set, write `{out}/{set}/runs.json`, print one line per day
    (`{day} {state} {version}`) and the report's path: exit 3 when a slot failed (stderr lists
    the failed days with their unpriced slots and how to run only those again; a day whose
    slot could not be run again also prints why); when every day succeeded, export the set's
    bundle (`play-export` with these folders) and print its folder last: exit 0, or 1 when the
    export is refused. A refusal of the run goes to stderr with exit 1 and writes no report.

    While it waits, stderr gets one line per step of the call with the time since its start
    (`play_data_watch`). When no worker reports for `--no-worker-after` seconds it says so and
    how to start one, and goes on waiting; with `--stop-without-worker` it exits 4 instead.
    Ctrl-C exits 130. Stopped either way, the same command resumes: nothing is lost."""
    watch = play_data_watch(args.no_worker_after, args.stop_without_worker)
    try:
        report = build_run_play_set(settings, engine, args.sets_dir).execute(args.set, watch)
    except KeyboardInterrupt:
        print(INTERRUPTED, file=sys.stderr)
        return EXIT_INTERRUPTED
    except NoWorkerRunning as error:
        print(str(error), file=sys.stderr)
        print(NO_WORKER, file=sys.stderr)
        return EXIT_NO_WORKER
    except DomainError as error:
        print(str(error), file=sys.stderr)
        if no_worker_refused(error, engine):
            print(NO_WORKER, file=sys.stderr)
        return 1
    path = write_runs_report(args.out_dir, report)
    for day in report.days:
        print(f"{day.day_id} {day.state} {day.version_id}")
        if day.refusal is not None:
            print(f"{day.day_id}: {day.refusal}", file=sys.stderr)
    print(path)
    code = play_data_exit_code(report)
    if code != EXIT_SUCCEEDED:
        for line in failed_days_lines(args.set, report):
            print(line, file=sys.stderr)
        return code
    return export_play_set(settings, engine, args.set, args.sets_dir, args.bundle_dir, args.out_dir)


def run_command(args: argparse.Namespace, settings: Settings) -> int:
    """Run one city data command; prints the new id (the manifest's path for `otp-graph`, the id
    and the box for `basemap-bounds`, the report of `verify-build` and `verify`, the count of
    `backfill-slot-summaries`, the days of `play-data`, the bundle folder of `play-export`), or the
    reason
    on stderr (exit 1; exit 2 for `verify-build` and `verify`, whose exit 1 is a result that
    differs; for `play-data`, exit 3 when a slot failed, 4 when it was asked to stop without a
    worker and none reported, 130 when it was interrupted)."""
    engine = create_db_engine(settings.database_url)
    try:
        if args.command == "play-data":
            return run_play_data(args, settings, engine)
        if args.command == "play-export":
            return run_play_export(args, settings, engine)
        if args.command == "import-city-data":
            created = build_import_city_data(settings, engine).execute(args.gtfs, args.osm_dir)
        elif args.command == "otp-graph":
            manifest = build_build_trip_planner_graph(settings, engine).execute(args.dataset)
            print(manifest)
            return 0
        elif args.command == "verify-build":
            return run_verify_build(args, settings, engine)
        elif args.command == "verify":
            return run_verify(args, settings, engine)
        elif args.command == "backfill-slot-summaries":
            return run_backfill_slot_summaries(settings, engine)
        elif args.command == "basemap-bounds":
            shown = build_show_basemap_bounds(engine).execute(args.dataset)
            area = shown.area
            print(f"{shown.dataset_id} {area.min_lon},{area.min_lat},{area.max_lon},{area.max_lat}")
            return 0
        else:
            created = build_refresh_bike_stations(settings, engine).execute()
    except COMMAND_ERRORS as error:
        print(str(error), file=sys.stderr)
        return 1
    finally:
        engine.dispose()
    print(created.id)
    return 0


def main(argv: Sequence[str] | None = None) -> int | None:
    args = parser().parse_args(argv)
    if args.command is None:
        run_loop()
        return None
    return run_command(args, Settings())


if __name__ == "__main__":
    sys.exit(main())
