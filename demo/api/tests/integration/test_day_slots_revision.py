"""The `day_slots` revision on stored data: periods become slots, nothing is lost, and the
downgrade restores the periods (ARCHITECTURE.md § 3.2, § 3.3).

The rows are written at the revision before it with tables reflected from the database, never
with `tables.py`, which describes the schema after it.
"""

from collections.abc import Mapping
from datetime import date, time
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, MetaData, Table, inspect, text

from pricing_demo.application.ports.worker_registry import WorkerIdentity
from pricing_demo.application.step_registry import StepRegistry
from pricing_demo.application.use_cases.collect_unreferenced import CollectUnreferenced
from pricing_demo.application.use_cases.process_next_run import ProcessNextRun
from pricing_demo.application.use_cases.run_simulation_step import TravellerSimulationStepExecutor
from pricing_demo.domain.build_plan import input_key
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.runs import RunKind, RunState, StepName, StepState
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
from pricing_demo.infrastructure.persistence.route_failures import PostgresRouteFailures
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from tests.support.database import ALEMBIC_INI
from tests.support.runs import T0, later, make_run, step

pytestmark = pytest.mark.integration

BEFORE = "d7a3f5b2c961"
DAY_SLOTS = "e3b9d6a1c47f"
FINGERPRINT = "fp-1"
DATASET = "geneva-2026-11-26"
BUILT = "geneva-3km.v1"  # built with its four steps
BARE = "geneva-3km.v2"  # steps 1-2 only linked
SEALED = f"{BUILT}.A"
DRAFT = f"{BUILT}.B"
SEALED_BARE = f"{BARE}.A"
PERIOD = f"{BUILT}.mon-08"
RULE = BalancedScore()
GOALS = new_draft_goals(None)
INSTANCE_KEY = "key-travellers"
SOLVE_KEY = "key-solve"
PARAMETERS = (
    "center_lat",
    "center_lon",
    "radius_m",
    "clustering_threshold_m",
    "clustering_buffer_m",
    "min_od_distance_m",
    "seed",
    "fixed_capacity",
    "min_demand",
    "max_demand",
    "min_inventory_pct",
    "max_inventory_pct",
    "min_park_time_min",
    "max_park_time_min",
)
COUNTED = (
    "solves",
    "simulations",
    "pricing_version_simulations",
    "route_failures",
    "showcase",
    "instance_version_steps",
    "pricing_versions",
    "runs",
    "run_steps",
)


def config() -> Config:
    return Config(str(ALEMBIC_INI))


def head() -> str:
    found = ScriptDirectory.from_config(config()).get_current_head()
    assert found is not None
    return found


class Seed:
    """Writes rows at the revision before `day_slots`, through reflected tables."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.metadata = MetaData()
        self.metadata.reflect(engine)

    def add(self, table: str, *rows: dict[str, Any]) -> None:
        with self.engine.begin() as connection:
            for row in rows:
                connection.execute(Table(table, self.metadata).insert().values(row))

    def step_id(self, run_id: str, position: int) -> int:
        with self.engine.connect() as connection:
            return int(
                connection.execute(
                    text("SELECT id FROM run_steps WHERE run_id = :run AND position = :position"),
                    {"run": run_id, "position": position},
                ).scalar_one()
            )


def _v1_normal(value: Any) -> Any:
    """`_normal` of `domain/pricing_keys.py` as it stood under version 1 of the inputs."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _v1_simulation_inputs(
    instance_key: str,
    period_id: str,
    rule_id: str,
    rule_version: int,
    rule_parameters: Mapping[str, float],
    scheme_kind: str,
    solve_key: str | None,
    flat_price_kind: str | None,
    flat_price_amount_chf: float | None,
    pt_fare_chf: float,
    car_parking_fee_chf: float,
) -> dict[str, Any]:
    """A frozen copy of `simulation_inputs` version 1 (with the period), as it stood before
    story h2-5: the keys a database held before the revision never follow today's formula."""
    scheme: dict[str, Any] = {"kind": scheme_kind}
    if scheme_kind == "model_prices":
        scheme["solve_key"] = solve_key
    else:
        scheme["flat"] = {"kind": flat_price_kind, "amount_chf": _v1_normal(flat_price_amount_chf)}
    return {
        "instance_key": instance_key,
        "period_id": period_id,
        "rule": {
            "id": rule_id,
            "version": rule_version,
            "parameters": {name: _v1_normal(value) for name, value in rule_parameters.items()},
        },
        "scheme": scheme,
        "pt_fare_chf": _v1_normal(pt_fare_chf),
        "car_parking_fee_chf": _v1_normal(car_parking_fee_chf),
    }


def _v1_simulation_key(
    instance_key: str,
    period_id: str,
    rule_id: str,
    rule_version: int,
    rule_parameters: Mapping[str, float],
    scheme_kind: str,
    solve_key: str | None,
    flat_price_kind: str | None,
    flat_price_amount_chf: float | None,
    pt_fare_chf: float,
    car_parking_fee_chf: float,
) -> str:
    """A frozen copy of `simulation_key` version 1 (with the period)."""
    return input_key(
        _v1_simulation_inputs(
            instance_key,
            period_id,
            rule_id,
            rule_version,
            rule_parameters,
            scheme_kind,
            solve_key,
            flat_price_kind,
            flat_price_amount_chf,
            pt_fare_chf,
            car_parking_fee_chf,
        )
    )


def simulation_keys(version: str = SEALED) -> dict[str, str]:
    """The keys the traveller simulation step computes for the version, under `simulation_inputs`
    version 1 and the period id of before days."""
    common: dict[str, Any] = {
        "instance_key": INSTANCE_KEY,
        "period_id": PERIOD,
        "rule_id": RULE.rule_id,
        "rule_version": RULE.rule_version,
        "rule_parameters": RULE.parameters,
        "pt_fare_chf": float(GOALS.pt_fare_chf),
        "car_parking_fee_chf": float(GOALS.car_parking_fee_chf),
    }
    return {
        "model_prices": _v1_simulation_key(
            **common,
            scheme_kind="model_prices",
            solve_key=SOLVE_KEY,
            flat_price_kind=None,
            flat_price_amount_chf=None,
        ),
        "flat": _v1_simulation_key(
            **common,
            scheme_kind="flat",
            solve_key=None,
            flat_price_kind=GOALS.flat_price_kind,
            flat_price_amount_chf=float(GOALS.flat_price_per_ride_chf),
        ),
    }


def seed_before(engine: Engine) -> None:
    """Two built instance versions, a sealed and run version with its solve, simulations, route
    failure and showcase mark, a draft, and a sealed version of an instance without steps 3-4."""
    seed = Seed(engine)
    seed.add(
        "city_datasets",
        {
            "id": DATASET,
            "name": "Geneva · tpg + Donkey Republic",
            "gtfs_file": "g.zip",
            "gtfs_sha256": "a",
            "gtfs_source_sha256": "b",
            "gtfs_valid_from": date(2025, 1, 1),
            "gtfs_valid_to": date(2025, 12, 31),
            "gtfs_timezone": "Europe/Zurich",
            "gbfs_file": "b.json",
            "gbfs_sha256": "c",
            "gbfs_source_url": "https://example.invalid/gbfs",
            "gbfs_fetched_at": T0,
            "available_area": {"type": "Polygon", "coordinates": []},
            "preset": {"centre_lat": 46.2, "centre_lon": 6.14, "radius_m": 3000},
            "routing_date": date(2025, 3, 10),
            "routing_time": time(8, 30),
            "arrive_by": True,
            "routing_date_provisional": False,
            "created_at": T0,
            "bus_shapes": "generated",
        },
    )
    seed.add(
        "package_fingerprints",
        {
            "fingerprint": FINGERPRINT,
            "version": "1",
            "git_commit": "c",
            "git_dirty": False,
            "defaults": {},
            "first_seen_at": T0,
        },
    )
    seed.add(
        "city_instances",
        {
            "id": "geneva-3km",
            "name": "Geneva 3 km",
            "dataset_id": DATASET,
            "next_number": 3,
            "created_at": T0,
        },
    )
    seed.add(
        "instance_versions",
        *(
            {
                "id": version,
                "instance_id": "geneva-3km",
                "number": number,
                "status": "sealed",
                **dict.fromkeys(PARAMETERS, 1.0),
                "created_at": T0,
                "sealed_at": T0,
                "next_pricing_letter": 2,
            }
            for number, version in ((1, BUILT), (2, BARE))
        ),
    )
    seed.add(
        "instance_periods",
        *(
            {
                "id": f"{version}.mon-08",
                "instance_version_id": version,
                "key": "mon-08",
                "label": "Monday 08:00–09:00",  # noqa: RUF001
                "weekday": 0,
                "start_time": time(8),
                "end_time": time(9),
                "routing_date": date(2025, 3, 10),
                "routing_time": time(8, 30),
                "arrive_by": True,
                "routing_date_provisional": False,
            }
            for version in (BUILT, BARE)
        ),
    )
    keys = {
        "area": "key-area",
        "hubs": "key-hubs",
        "routes": "key-routes",
        "travellers_and_bikes": INSTANCE_KEY,
        "pricing_model": SOLVE_KEY,
    }
    seed.add(
        "artifacts",
        *(
            {
                "input_key": key,
                "step": name,
                "inputs": {"step": name},
                "files": [],
                "path": f"artifacts/{key}",
                "package_fingerprint": FINGERPRINT,
                "created_at": T0,
            }
            for name, key in keys.items()
        ),
    )
    seed.add(
        "instance_version_steps",
        *(
            {
                "instance_version_id": BUILT,
                "step": name,
                "period_id": PERIOD if name in ("routes", "travellers_and_bikes") else None,
                "input_key": keys[name],
            }
            for name in ("area", "hubs", "routes", "travellers_and_bikes")
        ),
        *(
            {"instance_version_id": BARE, "step": name, "period_id": None, "input_key": keys[name]}
            for name in ("area", "hubs")
        ),
    )
    seed.add(
        "pricing_versions",
        *(
            {
                "id": version,
                "instance_version_id": version.rsplit(".", 1)[0],
                "letter": version.rsplit(".", 1)[1],
                "name": f"Version {version[-1]}",
                "status": status,
                "created_at": T0,
                "sealed_at": T0 if status == "sealed" else None,
                **GOALS.as_dict(),
                "flat_price_kind": GOALS.flat_price_kind,
            }
            for version, status in ((SEALED, "sealed"), (DRAFT, "draft"), (SEALED_BARE, "sealed"))
        ),
    )
    seed.add(
        "pricing_version_periods",
        *(
            {"pricing_version_id": version, "period_id": f"{version.rsplit('.', 1)[0]}.mon-08"}
            for version in (SEALED, DRAFT, SEALED_BARE)
        ),
    )
    seed.add(
        "runs",
        {
            "id": "r-build",
            "kind": "build",
            "instance_version_id": BUILT,
            "state": "succeeded",
            "queued_at": T0,
            "finished_at": later(5),
        },
        {
            "id": "r-price",
            "kind": "pricing",
            "pricing_version_id": SEALED,
            "state": "succeeded",
            "queued_at": later(10),
            "finished_at": later(20),
        },
    )
    seed.add(
        "run_steps",
        *(
            {
                "run_id": "r-build",
                "position": position,
                "step": name,
                "period_id": PERIOD if position > 2 else None,
                "state": "done",
            }
            for position, name in enumerate(
                ("area", "hubs", "routes", "travellers_and_bikes"), start=1
            )
        ),
        {
            "run_id": "r-price",
            "position": 1,
            "step": "pricing_model",
            "period_id": PERIOD,
            "state": "done",
        },
        {
            "run_id": "r-price",
            "position": 2,
            "step": "traveller_simulation",
            "period_id": PERIOD,
            "state": "done",
        },
    )
    seed.add(
        "route_failures",
        {
            "run_id": "r-build",
            "run_step_id": seed.step_id("r-build", 3),
            "instance_period_id": PERIOD,
            "origin_hub": "H1",
            "destination_hub": "H6",
            "query": "pt_bike",
            "kind": "no_route",
            "message": "no route",
            "attempts": 1,
            "occurred_at": T0,
        },
    )
    seed.add(
        "solves",
        {
            "id": f"{SEALED}.mon-08",
            "pricing_version_id": SEALED,
            "period_id": PERIOD,
            "input_key": SOLVE_KEY,
            "solver_status": 2,
            "solver_status_name": "OPTIMAL",
            "sol_count": 1,
            "time_limit_reached": False,
            "gurobi_version": "fake",
            "licence_kind": "fake",
            "solver_parameters": {},
            "package_fingerprint": FINGERPRINT,
            "demonstrator_version": "0.1.0",
            "dependency_lock_sha256": "d",
            "platform": "linux",
            "created_at": later(15),
        },
    )
    sims = simulation_keys()
    seed.add(
        "simulations",
        *(
            {
                "simulation_key": key,
                "instance_key": INSTANCE_KEY,
                "period_id": PERIOD,
                "rule_id": RULE.rule_id,
                "rule_version": RULE.rule_version,
                "rule_parameters": dict(RULE.parameters),
                "price_scheme": scheme,
                "solve_key": SOLVE_KEY if scheme == "model_prices" else None,
                "flat_price_kind": GOALS.flat_price_kind if scheme == "flat" else None,
                "flat_price_amount_chf": (
                    float(GOALS.flat_price_per_ride_chf) if scheme == "flat" else None
                ),
                "pt_fare_chf": float(GOALS.pt_fare_chf),
                "car_parking_fee_chf": float(GOALS.car_parking_fee_chf),
                "travellers": 10,
                "displaced": 0,
                "unserved": 0,
                "bike_rides": 3,
                "bike_revenue_chf": 3.0,
                "stations_empty": 0,
                "stations_full": 0,
                "adapter": "domain",
                "demonstrator_version": "0.1.0",
                "duration_s": 1.0,
                "created_at": later(18),
            }
            for scheme, key in sims.items()
        ),
    )
    seed.add(
        "pricing_version_simulations",
        *(
            {
                "pricing_version_id": SEALED,
                "period_id": PERIOD,
                "price_scheme": scheme,
                "rule_id": RULE.rule_id,
                "rule_version": RULE.rule_version,
                "simulation_key": key,
                "created_at": later(18),
            }
            for scheme, key in sims.items()
        ),
    )
    seed.add(
        "showcase",
        {"id": 1, "pricing_version_id": SEALED, "period_id": PERIOD, "marked_at": later(30)},
    )


def counts(engine: Engine) -> dict[str, int]:
    with engine.connect() as connection:
        return {
            table: connection.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()
            for table in COUNTED
        }


def rows(engine: Engine, query: str) -> list[tuple[Any, ...]]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(query))]


def linked_keys(engine: Engine, tables: tuple[str, ...]) -> set[str]:
    found: set[str] = set()
    for table in tables:
        found |= {key for (key,) in rows(engine, f"SELECT input_key FROM {table}")}
    return found


@pytest.fixture
def before(empty_database: Engine) -> Engine:
    """The database at the revision before `day_slots`, seeded."""
    command.upgrade(config(), BEFORE)
    seed_before(empty_database)
    return empty_database


def upgrade() -> None:
    command.upgrade(config(), DAY_SLOTS)


def test_day_slots_revision_keeps_every_count(before: Engine) -> None:
    counted = counts(before)
    keys_before = linked_keys(before, ("instance_version_steps",))

    upgrade()

    assert counts(before) == counted
    assert linked_keys(before, ("instance_version_steps", "slot_steps")) == keys_before
    assert sorted(rows(before, "SELECT slot_id, step, input_key FROM slot_steps")) == [
        (f"{SEALED}.0830", "routes", "key-routes"),
        (f"{SEALED}.0830", "travellers_and_bikes", INSTANCE_KEY),
    ]
    assert rows(before, "SELECT slot_id FROM showcase") == [(f"{SEALED}.0830",)]
    assert rows(before, "SELECT id, slot_id FROM solves") == [(f"{SEALED}.0830", f"{SEALED}.0830")]
    assert sorted(rows(before, "SELECT slot_id FROM pricing_version_simulations")) == [
        (f"{SEALED}.0830",),
        (f"{SEALED}.0830",),
    ]
    assert rows(before, "SELECT slot_id FROM route_failures") == [(None,)]
    assert sorted(
        rows(
            before,
            "SELECT r.kind, s.slot_id FROM run_steps s JOIN runs r "
            "ON r.id = s.run_id ORDER BY r.id, s.position",
        )
    ) == sorted([("build", None)] * 4 + [("pricing", f"{SEALED}.0830")] * 2)
    tables = set(inspect(before).get_table_names())
    assert not tables & {"instance_periods", "pricing_version_periods"}


def test_day_slots_revision_downgrade_restores_every_count(before: Engine) -> None:
    counted = counts(before)
    showcase_before = rows(before, "SELECT pricing_version_id, period_id FROM showcase")
    solves_before = rows(before, "SELECT id, pricing_version_id, period_id FROM solves")
    links_before = sorted(
        rows(
            before,
            "SELECT pricing_version_id, period_id, simulation_key FROM pricing_version_simulations",
        )
    )
    steps_before = sorted(
        rows(
            before,
            "SELECT instance_version_id, step, period_id, input_key FROM instance_version_steps",
        )
    )
    failures_before = rows(before, "SELECT instance_period_id FROM route_failures")
    run_steps_before = sorted(rows(before, "SELECT run_id, position, period_id FROM run_steps"))

    upgrade()
    command.downgrade(config(), BEFORE)

    assert counts(before) == counted
    assert rows(before, "SELECT pricing_version_id, period_id FROM showcase") == showcase_before
    assert rows(before, "SELECT id, pricing_version_id, period_id FROM solves") == solves_before
    assert (
        sorted(
            rows(
                before,
                "SELECT pricing_version_id, period_id, simulation_key "
                "FROM pricing_version_simulations",
            )
        )
        == links_before
    )
    assert (
        sorted(
            rows(
                before,
                "SELECT instance_version_id, step, period_id, input_key "
                "FROM instance_version_steps",
            )
        )
        == steps_before
    )
    assert rows(before, "SELECT instance_period_id FROM route_failures") == failures_before
    assert (
        sorted(rows(before, "SELECT run_id, position, period_id FROM run_steps"))
        == run_steps_before
    )
    assert sorted(rows(before, "SELECT period_id FROM simulations")) == [(PERIOD,), (PERIOD,)]
    assert sorted(rows(before, "SELECT id, key, routing_time FROM instance_periods")) == [
        (f"{BUILT}.mon-08", "mon-08", time(8, 30)),
        (f"{BARE}.mon-08", "mon-08", time(8, 30)),
    ]
    assert sorted(rows(before, "SELECT * FROM pricing_version_periods")) == [
        (SEALED, PERIOD),
        (DRAFT, PERIOD),
        (SEALED_BARE, f"{BARE}.mon-08"),
    ]
    tables = set(inspect(before).get_table_names())
    assert not tables & {"pricing_version_slots", "slot_steps", "pair_constants"}


def test_day_slots_revision_makes_a_one_slot_day_of_each_pricing_version(before: Engine) -> None:
    upgrade()

    assert rows(
        before,
        'SELECT id, date, "from", "to", every, origin FROM pricing_versions '
        "WHERE status = 'sealed' ORDER BY id",
    ) == [
        (SEALED, date(2025, 3, 10), "0830", "0830", 60, "one_period"),
        (SEALED_BARE, date(2025, 3, 10), "0830", "0830", 60, "one_period"),
    ]
    assert rows(
        before,
        "SELECT id, time, level, is_last FROM pricing_version_slots "
        f"WHERE pricing_version_id IN ('{SEALED}', '{SEALED_BARE}') ORDER BY id",
    ) == [
        (f"{SEALED}.0830", "0830", 100, True),
        (f"{SEALED_BARE}.0830", "0830", 100, True),
    ]
    # The instance version without steps 3-4 gives its slot no `slot_steps` rows.
    assert rows(before, f"SELECT * FROM slot_steps WHERE slot_id = '{SEALED_BARE}.0830'") == []


def test_day_slots_revision_gives_a_draft_the_default_day(before: Engine) -> None:
    upgrade()

    assert rows(
        before,
        f'SELECT date, "from", "to", every, origin FROM pricing_versions WHERE id = \'{DRAFT}\'',
    ) == [(None, "0600", "1800", 60, "day")]
    slots = rows(
        before,
        "SELECT id, time, level, is_last FROM pricing_version_slots "
        f"WHERE pricing_version_id = '{DRAFT}' ORDER BY time",
    )
    assert slots == [
        (f"{DRAFT}.{hour:02d}00", f"{hour:02d}00", 100, hour == 18) for hour in range(6, 19)
    ]
    assert rows(before, f"SELECT * FROM slot_steps WHERE slot_id LIKE '{DRAFT}.%'") == []


def test_the_downgrade_refuses_a_sealed_day_version(before: Engine) -> None:
    upgrade()
    with before.begin() as connection:
        connection.execute(
            text(f"UPDATE pricing_versions SET origin = 'day' WHERE id = '{SEALED_BARE}'")
        )
    tables = set(inspect(before).get_table_names())
    counted = counts(before)

    with pytest.raises(RuntimeError, match="sealed pricing version"):
        command.downgrade(config(), BEFORE)

    assert set(inspect(before).get_table_names()) == tables
    assert counts(before) == counted
    assert rows(before, "SELECT version_num FROM alembic_version") == [(DAY_SLOTS,)]


def test_the_downgrade_restores_a_day_draft_to_the_period(before: Engine) -> None:
    upgrade()

    command.downgrade(config(), BEFORE)

    assert rows(
        before,
        f"SELECT period_id FROM pricing_version_periods WHERE pricing_version_id = '{DRAFT}'",
    ) == [(PERIOD,)]
    columns = {column["name"] for column in inspect(before).get_columns("pricing_versions")}
    assert not columns & {"date", "from", "to", "every", "origin"}


def test_collect_unreferenced_keeps_artefacts_of_slot_steps(before: Engine, tmp_path: Path) -> None:
    upgrade()
    # The migrated data read by today's code, whose run repository needs the head's columns.
    command.upgrade(config(), "head")
    # A re-run of the build that removes its steps 3-4 links leaves the slot's rows alone.
    with before.begin() as connection:
        connection.execute(
            text(
                "DELETE FROM instance_version_steps "
                "WHERE step IN ('routes', 'travellers_and_bikes')"
            )
        )
    artifacts = PostgresArtifacts(before)

    CollectUnreferenced(
        artifacts, LocalArtifactStore(tmp_path), PostgresRunRepository(before)
    ).execute()

    assert artifacts.stored_keys({"key-routes", INSTANCE_KEY}) == {"key-routes", INSTANCE_KEY}


def test_a_migrated_version_re_simulated_finds_its_stored_simulations(
    before: Engine, tmp_path: Path
) -> None:
    upgrade()
    # The migrated data read by today's code, whose run repository needs the head's columns.
    command.upgrade(config(), "head")
    engine = before
    clock = FixedClock(later(60))
    runs = PostgresRunRepository(engine)
    simulations = PostgresSimulations(engine)
    workers = PostgresWorkerRegistry(engine)
    workers.register("w-1", "host", 1, later(60), FINGERPRINT)
    executor = TravellerSimulationStepExecutor(
        lambda: RULE,
        PostgresPricingVersions(engine),
        PostgresArtifacts(engine),
        PostgresSolves(engine),
        simulations,
        PostgresReadModel(engine),
        PostgresRouteFailures(engine),
        runs,
        clock,
        "0.1.0",
    )
    registry = StepRegistry()
    registry.register(StepName.TRAVELLER_SIMULATION, executor, executor)
    runs.add(
        make_run(
            "r-sim",
            kind=RunKind.SIMULATION,
            subject_id=SEALED,
            queued_at=later(60),
            steps=(step(1, StepName.TRAVELLER_SIMULATION, slot=f"{SEALED}.0830"),),
        )
    )
    stored = counts(engine)["simulations"]

    assert ProcessNextRun(
        runs,
        registry,
        workers,
        WorkerIdentity("w-1", "host", 1, later(60)),
        clock,
        FakeWaiter(clock),
    ).execute()

    run = runs.get("r-sim")
    assert run is not None
    assert run.state is RunState.SUCCEEDED
    assert [item.state for item in run.steps] == [StepState.KEPT]
    assert counts(engine)["simulations"] == stored
    assert {link.simulation_key for link in simulations.links_of(SEALED)} == set(
        simulation_keys().values()
    )


def test_the_day_slots_revision_cancels_every_queued_or_running_run_with_its_steps(
    before: Engine,
) -> None:
    """The cancellation of the revision on runs of a migrated version's data (criterion 3);
    `test_migrations.py` pins it on each kind of run."""
    seed = Seed(before)
    seed.add(
        "runs",
        {
            "id": "r-queued",
            "kind": "pricing",
            "pricing_version_id": SEALED_BARE,
            "state": "queued",
            "queued_at": later(40),
        },
    )
    seed.add(
        "run_steps",
        {
            "run_id": "r-queued",
            "position": 1,
            "step": "pricing_model",
            "period_id": f"{BARE}.mon-08",
            "state": "pending",
        },
    )

    upgrade()

    assert rows(
        before,
        "SELECT state, finished_at IS NOT NULL, failure_code FROM runs WHERE id = 'r-queued'",
    ) == [("cancelled", True, None)]
    assert rows(before, "SELECT state, slot_id FROM run_steps WHERE run_id = 'r-queued'") == [
        ("cancelled", f"{SEALED_BARE}.0830")
    ]
