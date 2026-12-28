import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from pricing_demo.domain.system_status import ComponentState
from pricing_demo.infrastructure.persistence.storage_probe import StorageProbe
from tests.support.database import ALEMBIC_INI, migrate_to_head

pytestmark = pytest.mark.integration

BASELINE = "7c1f3a9e2b40"
PRICING_VERSIONS = "f2c6a9d4b871"
# Story 3-3: the solves, the simulations and the links of a pricing version to them.
NEW_TABLES = (
    "solves",
    "solve_rows",
    "solve_ods",
    "simulations",
    "simulation_modes",
    "simulation_choices",
    "simulation_pairs",
    "simulation_stations",
    "pricing_version_simulations",
    # Story 3-6: the numbers of a result, and the one showcase mark.
    "result_summaries",
    "showcase",
)
RESULT_SUMMARIES = "e6c1b4a8f209"
# Story h1-1: the slots of a pricing version's day replace the periods.
DAY_TABLES = ("pricing_version_slots", "slot_steps", "pair_constants")
BEFORE_DAY_SLOTS = "d7a3f5b2c961"
# The revision before the day runs' (story h1-5's sealed day).
BEFORE_DAY_RUNS = "a7e4c2d9f513"
# The revision before the slot failures' (story h2-1's day runs).
BEFORE_SLOT_FAILURES = "b8c4e2f7d915"


def test_storage_is_unavailable_before_the_migrations_are_applied(empty_database: Engine) -> None:
    status = StorageProbe(empty_database).check()

    assert status.state is ComponentState.UNAVAILABLE
    assert status.reason is not None
    assert "migration none" in status.reason


def test_storage_is_available_once_the_migrations_are_applied(migrated_database: Engine) -> None:
    assert StorageProbe(migrated_database).check().state is ComponentState.AVAILABLE


def test_the_head_creates_the_tables_of_the_runs(migrated_database: Engine) -> None:
    assert set(inspect(migrated_database).get_table_names()) == {
        "alembic_version",
        "runs",
        "run_steps",
        "workers",
        "component_reports",
        "fake_settings",
        "city_datasets",
        "package_fingerprints",
        "city_instances",
        "instance_versions",
        "artifacts",
        "instance_version_steps",
        "stations",
        "hubs",
        "station_hubs",
        "hub_pairs",
        "route_options",
        "station_bikes",
        "option_station_deltas",
        "route_failures",
        "route_pairs",
        "pricing_versions",
        *DAY_TABLES,
        *NEW_TABLES,
        "slot_summaries",
        "option_tipping_prices",
    }


def test_the_migration_goes_down_and_up_again(migrated_database: Engine) -> None:
    command.downgrade(Config(str(ALEMBIC_INI)), BASELINE)

    assert inspect(migrated_database).get_table_names() == ["alembic_version"]

    migrate_to_head()

    assert set(inspect(migrated_database).get_table_names()) == {
        "alembic_version",
        "runs",
        "run_steps",
        "workers",
        "component_reports",
        "fake_settings",
        "city_datasets",
        "package_fingerprints",
        "city_instances",
        "instance_versions",
        "artifacts",
        "instance_version_steps",
        "stations",
        "hubs",
        "station_hubs",
        "hub_pairs",
        "route_options",
        "station_bikes",
        "option_station_deltas",
        "route_failures",
        "route_pairs",
        "pricing_versions",
        *DAY_TABLES,
        *NEW_TABLES,
        "slot_summaries",
        "option_tipping_prices",
    }
    assert StorageProbe(migrated_database).check().state is ComponentState.AVAILABLE


def test_applying_the_migrations_twice_changes_nothing(migrated_database: Engine) -> None:
    migrate_to_head()

    assert StorageProbe(migrated_database).check().state is ComponentState.AVAILABLE


def test_the_fake_settings_table_is_empty_after_the_migrations(migrated_database: Engine) -> None:
    with migrated_database.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM fake_settings")).scalar_one() == 0
        assert connection.execute(text("SELECT count(*) FROM component_reports")).scalar_one() == 0


def test_the_fake_settings_table_holds_one_row_at_most(migrated_database: Engine) -> None:
    with migrated_database.begin() as connection:
        connection.execute(text("INSERT INTO fake_settings (id, settings) VALUES (1, '{}')"))

    with pytest.raises(IntegrityError), migrated_database.begin() as connection:
        connection.execute(text("INSERT INTO fake_settings (id, settings) VALUES (2, '{}')"))


def test_the_solves_and_simulations_migration_goes_down_and_up_again(
    migrated_database: Engine,
) -> None:
    command.downgrade(Config(str(ALEMBIC_INI)), PRICING_VERSIONS)

    tables = set(inspect(migrated_database).get_table_names())
    assert not tables & set(NEW_TABLES)
    assert "simulation_rule" not in {
        column["name"] for column in inspect(migrated_database).get_columns("workers")
    }

    migrate_to_head()

    assert set(NEW_TABLES) <= set(inspect(migrated_database).get_table_names())
    assert "simulation_rule" in {
        column["name"] for column in inspect(migrated_database).get_columns("workers")
    }


def test_the_solves_are_unique_per_pricing_version_and_slot(migrated_database: Engine) -> None:
    constraints = inspect(migrated_database).get_unique_constraints("solves")

    assert [item["column_names"] for item in constraints] == [["pricing_version_id", "slot_id"]]


def test_an_artefact_of_the_pricing_model_step_is_accepted_and_another_name_is_not(
    migrated_database: Engine,
) -> None:
    checks = inspect(migrated_database).get_check_constraints("artifacts")

    (step_check,) = [item for item in checks if item["name"] == "ck_artifacts_step"]
    assert "pricing_model" in step_check["sqltext"]
    assert "traveller_simulation" not in step_check["sqltext"]


def test_the_result_summaries_and_showcase_migration_goes_down_and_up_again(
    migrated_database: Engine,
) -> None:
    command.downgrade(Config(str(ALEMBIC_INI)), RESULT_SUMMARIES)

    tables = set(inspect(migrated_database).get_table_names())
    assert not tables & {"result_summaries", "showcase"}

    migrate_to_head()

    inspector = inspect(migrated_database)
    assert {"result_summaries", "showcase"} <= set(inspector.get_table_names())
    assert {column["name"] for column in inspector.get_columns("result_summaries")} == {
        "solve_key",
        "derivation_version",
        "numbers",
        "package_summary",
        "objective_residual",
        "created_at",
    }
    assert {column["name"] for column in inspector.get_columns("showcase")} == {
        "id",
        "pricing_version_id",
        "slot_id",
        "marked_at",
    }


def test_the_showcase_table_holds_one_row_at_most(migrated_database: Engine) -> None:
    from tests.support.pricing_versions import insert_pricing_version

    version = insert_pricing_version(migrated_database)
    slot = f"{version}.0830"
    insert = (
        "INSERT INTO showcase (id, pricing_version_id, slot_id, marked_at) "
        "VALUES ({id}, '{version}', '{slot}', now())"
    )
    with migrated_database.begin() as connection:
        connection.execute(text(insert.format(id=1, version=version, slot=slot)))

    with pytest.raises(IntegrityError), migrated_database.begin() as connection:
        connection.execute(text(insert.format(id=2, version=version, slot=slot)))


def test_the_dataset_operator_migration_goes_down_and_up_again(migrated_database: Engine) -> None:
    def columns() -> set[str]:
        return {
            column["name"] for column in inspect(migrated_database).get_columns("city_datasets")
        }

    assert "gtfs_operator" in columns()

    command.downgrade(Config(str(ALEMBIC_INI)), "c9d4e1b7a538")
    assert "gtfs_operator" not in columns()

    migrate_to_head()
    assert "gtfs_operator" in columns()


def test_the_day_slots_revision_cancels_every_queued_or_running_run(
    empty_database: Engine,
) -> None:
    config = Config(str(ALEMBIC_INI))
    command.upgrade(config, BEFORE_DAY_SLOTS)
    engine = empty_database
    ensure_before_day_slots(engine)
    runs = (
        ("b-queued", "build", "queued", ("pending", "pending"), "geneva-3km.v1"),
        ("b-running", "build", "running", ("done", "running"), "geneva-3km.v2"),
        ("p-queued", "pricing", "queued", ("pending",), "geneva-3km.v1.A"),
        ("b-done", "build", "succeeded", ("done", "done"), "geneva-3km.v1"),
    )
    with engine.begin() as connection:
        for run_id, kind, state, steps, value in runs:
            subject = "pricing_version_id" if kind == "pricing" else "instance_version_id"
            connection.execute(
                text(
                    f"INSERT INTO runs (id, kind, {subject}, state, queued_at) "
                    f"VALUES ('{run_id}', '{kind}', '{value}', '{state}', now())"
                )
            )
            for position, step_state in enumerate(steps, start=1):
                name = "pricing_model" if kind == "pricing" else ("area", "hubs")[position - 1]
                connection.execute(
                    text(
                        "INSERT INTO run_steps (run_id, position, step, state) "
                        f"VALUES ('{run_id}', {position}, '{name}', '{step_state}')"
                    )
                )

    migrate_to_head()

    with engine.connect() as connection:
        found = {
            row.id: row
            for row in connection.execute(
                text(
                    "SELECT id, state, finished_at, failed_step, failure_code, failure_reason, "
                    "failure_pct, cancel_requested_at FROM runs"
                )
            )
        }
        stored_steps = {
            (row.run_id, row.position): (row.state, row.finished_at is not None, row.reason)
            for row in connection.execute(
                text("SELECT run_id, position, state, finished_at, reason FROM run_steps")
            )
        }
    for run_id in ("b-queued", "b-running", "p-queued"):
        row = found[run_id]
        assert row.state == "cancelled"
        assert row.finished_at is not None
        assert (
            row.failed_step,
            row.failure_code,
            row.failure_reason,
            row.failure_pct,
            row.cancel_requested_at,
        ) == (None, None, None, None, None)
    assert found["b-done"].state == "succeeded"
    assert found["b-done"].finished_at is None
    assert stored_steps == {
        ("b-queued", 1): ("cancelled", False, None),
        ("b-queued", 2): ("cancelled", False, None),
        ("b-running", 1): ("done", False, None),
        ("b-running", 2): ("cancelled", True, None),
        ("p-queued", 1): ("cancelled", False, None),
        ("b-done", 1): ("done", False, None),
        ("b-done", 2): ("done", False, None),
    }


FOUR_STEPS = ("area", "hubs", "routes", "travellers_and_bikes")


def test_the_day_run_revision_cancels_four_step_builds_queued_or_running(
    empty_database: Engine,
) -> None:
    config = Config(str(ALEMBIC_INI))
    command.upgrade(config, BEFORE_DAY_SLOTS)
    engine = empty_database
    ensure_before_day_slots(engine)
    command.upgrade(config, BEFORE_DAY_RUNS)
    runs = (
        ("b-queued", "build", "queued", ("pending",) * 4, "geneva-3km.v1"),
        (
            "b-running",
            "build",
            "running",
            ("done", "running", "pending", "pending"),
            "geneva-3km.v2",
        ),
        ("p-queued", "pricing", "queued", ("pending", "pending"), "geneva-3km.v1.A"),
        ("b-done", "build", "succeeded", ("done",) * 4, "geneva-3km.v1"),
    )
    with engine.begin() as connection:
        for run_id, kind, state, steps, value in runs:
            subject = "pricing_version_id" if kind == "pricing" else "instance_version_id"
            connection.execute(
                text(
                    f"INSERT INTO runs (id, kind, {subject}, state, queued_at) "
                    f"VALUES ('{run_id}', '{kind}', '{value}', '{state}', now())"
                )
            )
            names = ("pricing_model", "traveller_simulation") if kind == "pricing" else FOUR_STEPS
            for position, (name, step_state) in enumerate(zip(names, steps, strict=True), 1):
                connection.execute(
                    text(
                        "INSERT INTO run_steps (run_id, position, step, state) "
                        f"VALUES ('{run_id}', {position}, '{name}', '{step_state}')"
                    )
                )

    migrate_to_head()

    with engine.connect() as connection:
        found = {
            row.id: row
            for row in connection.execute(
                text(
                    "SELECT id, state, finished_at, failed_step, failure_code, failure_reason, "
                    "failure_pct, cancel_requested_at, scope, slot_id FROM runs"
                )
            )
        }
        stored_steps = {
            (row.run_id, row.position): (row.state, row.finished_at is not None, row.reason)
            for row in connection.execute(
                text("SELECT run_id, position, state, finished_at, reason FROM run_steps")
            )
        }
    for run_id in ("b-queued", "b-running", "p-queued"):
        row = found[run_id]
        assert row.state == "cancelled"
        assert row.finished_at is not None
        assert (
            row.failed_step,
            row.failure_code,
            row.failure_reason,
            row.failure_pct,
            row.cancel_requested_at,
        ) == (None, None, None, None, None)
    assert (found["p-queued"].scope, found["p-queued"].slot_id) == ("day", None)
    assert (found["b-queued"].scope, found["b-running"].scope) == (None, None)
    assert found["b-done"].state == "succeeded"
    assert found["b-done"].finished_at is None
    assert found["b-done"].scope is None
    assert stored_steps == {
        ("b-queued", 1): ("cancelled", False, None),
        ("b-queued", 2): ("cancelled", False, None),
        ("b-queued", 3): ("cancelled", False, None),
        ("b-queued", 4): ("cancelled", False, None),
        ("b-running", 1): ("done", False, None),
        ("b-running", 2): ("cancelled", True, None),
        ("b-running", 3): ("cancelled", False, None),
        ("b-running", 4): ("cancelled", False, None),
        ("p-queued", 1): ("cancelled", False, None),
        ("p-queued", 2): ("cancelled", False, None),
        ("b-done", 1): ("done", False, None),
        ("b-done", 2): ("done", False, None),
        ("b-done", 3): ("done", False, None),
        ("b-done", 4): ("done", False, None),
    }


def test_the_day_run_revision_gives_every_pricing_and_simulation_run_the_day_scope(
    empty_database: Engine,
) -> None:
    config = Config(str(ALEMBIC_INI))
    command.upgrade(config, BEFORE_DAY_SLOTS)
    ensure_before_day_slots(empty_database)
    command.upgrade(config, BEFORE_DAY_RUNS)
    with empty_database.begin() as connection:
        for run_id, kind, state in (("p", "pricing", "succeeded"), ("s", "simulation", "failed")):
            connection.execute(
                text(
                    "INSERT INTO runs (id, kind, pricing_version_id, state, queued_at) "
                    f"VALUES ('{run_id}', '{kind}', 'geneva-3km.v1.A', '{state}', now())"
                )
            )

    migrate_to_head()

    with empty_database.connect() as connection:
        rows = connection.execute(text("SELECT id, state, scope FROM runs ORDER BY id")).all()
    assert [tuple(row) for row in rows] == [("p", "succeeded", "day"), ("s", "failed", "day")]
    command.downgrade(config, BEFORE_DAY_RUNS)
    columns = {item["name"] for item in inspect(empty_database).get_columns("runs")}
    assert "scope" not in columns
    assert "slot_id" not in columns
    constraints = {item["name"] for item in inspect(empty_database).get_check_constraints("runs")}
    assert "ck_runs_scope" not in constraints


def test_the_slot_failures_revision_copies_a_failed_runs_code_onto_its_failed_step(
    empty_database: Engine,
) -> None:
    config = Config(str(ALEMBIC_INI))
    command.upgrade(config, BEFORE_DAY_SLOTS)
    ensure_before_day_slots(empty_database)
    command.upgrade(config, BEFORE_SLOT_FAILURES)
    # A run that failed at its pricing model, one that gave up between its two steps (no step
    # named) and one that succeeded.
    runs = (
        ("failed", "failed", "pricing_model", "solver_no_solution", ("failed", "pending")),
        ("gave-up", "failed", None, "interrupted", ("done", "pending")),
        ("done", "succeeded", None, None, ("done", "done")),
    )
    with empty_database.begin() as connection:
        for run_id, state, failed_step, code, steps in runs:
            connection.execute(
                text(
                    "INSERT INTO runs (id, kind, pricing_version_id, state, queued_at, scope, "
                    "failed_step, failure_code, failure_reason) VALUES (:id, 'pricing', "
                    "'geneva-3km.v1.A', :state, now(), 'day', :step, :code, :reason)"
                ),
                {
                    "id": run_id,
                    "state": state,
                    "step": failed_step,
                    "code": code,
                    "reason": None if code is None else "why",
                },
            )
            for position, (name, step_state) in enumerate(
                zip(("pricing_model", "traveller_simulation"), steps, strict=True), 1
            ):
                connection.execute(
                    text(
                        "INSERT INTO run_steps (run_id, position, step, state) "
                        "VALUES (:run, :position, :step, :state)"
                    ),
                    {"run": run_id, "position": position, "step": name, "state": step_state},
                )

    migrate_to_head()

    with empty_database.connect() as connection:
        codes = {
            (row.run_id, row.position): row.failure_code
            for row in connection.execute(
                text("SELECT run_id, position, failure_code FROM run_steps")
            )
        }
        hashes = {
            row.graph_manifest_sha256
            for row in connection.execute(text("SELECT graph_manifest_sha256 FROM runs"))
        }
    assert codes == {
        ("failed", 1): "solver_no_solution",
        ("failed", 2): None,
        ("gave-up", 1): None,
        ("gave-up", 2): None,
        ("done", 1): None,
        ("done", 2): None,
    }
    command.downgrade(config, BEFORE_SLOT_FAILURES)
    assert "failure_code" not in {
        item["name"] for item in inspect(empty_database).get_columns("run_steps")
    }
    assert "graph_manifest_sha256" not in {
        item["name"] for item in inspect(empty_database).get_columns("runs")
    }
    assert hashes == {None}


def ensure_before_day_slots(engine: Engine) -> None:
    """At the revision before the slots: a data set, an instance version and a pricing version
    with its period, written in SQL (`tables.py` describes the schema after the revision)."""
    statements = (
        "INSERT INTO city_datasets (id, name, gtfs_file, gtfs_sha256, gtfs_source_sha256, "
        "gtfs_valid_from, gtfs_valid_to, gtfs_timezone, gbfs_file, gbfs_sha256, gbfs_source_url, "
        "gbfs_fetched_at, available_area, preset, routing_date, routing_time, arrive_by, "
        "routing_date_provisional, created_at, bus_shapes) VALUES ('d', 'Geneva', 'g', 'a', "
        "'b', '2025-01-01', '2025-12-31', 'Europe/Zurich', 'b', 'c', 'u', now(), '{}', '{}', "
        "'2025-03-10', '08:30', true, false, now(), 'generated')",
        "INSERT INTO city_instances (id, name, dataset_id, next_number, created_at) "
        "VALUES ('geneva-3km', 'Geneva 3 km', 'd', 2, now())",
        "INSERT INTO instance_versions (id, instance_id, number, status, center_lat, "
        "center_lon, radius_m, clustering_threshold_m, clustering_buffer_m, min_od_distance_m, "
        "seed, fixed_capacity, min_demand, max_demand, min_inventory_pct, max_inventory_pct, "
        "min_park_time_min, max_park_time_min, created_at) VALUES ('geneva-3km.v1', "
        "'geneva-3km', 1, 'sealed', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, now()), "
        "('geneva-3km.v2', 'geneva-3km', 2, 'sealed', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, "
        "now())",
        "INSERT INTO instance_periods (id, instance_version_id, key, label, weekday, "
        "start_time, end_time, routing_date, routing_time, arrive_by, routing_date_provisional) "
        "VALUES ('geneva-3km.v1.mon-08', 'geneva-3km.v1', 'mon-08', 'Monday', 0, '08:00', "
        "'09:00', '2025-03-10', '08:30', true, false)",
        "INSERT INTO pricing_versions (id, instance_version_id, letter, name, status, "
        "created_at, cost_bike_chf, lowest_price_chf, ridership_weight, station_balance_weight, "
        "pt_fare_chf, car_parking_fee_chf, max_displayed_options, flat_price_kind, "
        "flat_price_per_ride_chf) VALUES ('geneva-3km.v1.A', 'geneva-3km.v1', 'A', 'A', "
        "'sealed', now(), 1, 1, 1, 1, 1, 1, 1, 'per_ride', 1)",
        "INSERT INTO pricing_version_periods (pricing_version_id, period_id) "
        "VALUES ('geneva-3km.v1.A', 'geneva-3km.v1.mon-08')",
    )
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


# Story p5-1: the integrated bike + public transport fare.
BEFORE_INTERMODAL_FARE = "b3e9f1c7a052"
INTERMODAL_FARE = "pt_fare_intermodal_chf"


def _columns_of(engine: Engine, table: str) -> set[str]:
    return {column["name"] for column in inspect(engine).get_columns(table)}


def test_the_intermodal_fare_revision_adds_a_null_column_and_goes_down_again(
    migrated_database: Engine,
) -> None:
    from tests.integration.test_play_data_revision import insert_version
    from tests.support.instances import ensure_instance_versions

    command.downgrade(Config(str(ALEMBIC_INI)), BEFORE_INTERMODAL_FARE)
    assert INTERMODAL_FARE not in _columns_of(migrated_database, "pricing_versions")
    assert INTERMODAL_FARE not in _columns_of(migrated_database, "simulations")
    ensure_instance_versions(migrated_database, ["geneva-3km.v1"])
    insert_version(migrated_database, "A", "draft")
    insert_version(migrated_database, "B", "sealed")

    migrate_to_head()

    assert INTERMODAL_FARE in _columns_of(migrated_database, "pricing_versions")
    assert INTERMODAL_FARE in _columns_of(migrated_database, "simulations")
    with migrated_database.begin() as connection:
        values = connection.execute(
            text(f"SELECT {INTERMODAL_FARE} FROM pricing_versions ORDER BY id")
        ).all()
        assert [tuple(row) for row in values] == [(None,), (None,)]
        connection.execute(
            text(f"UPDATE pricing_versions SET {INTERMODAL_FARE} = 3.4 WHERE letter = 'A'")
        )
    # The seal freezes it like the other goals.
    with pytest.raises(DBAPIError, match="cannot change"), migrated_database.begin() as connection:
        connection.execute(
            text(f"UPDATE pricing_versions SET {INTERMODAL_FARE} = 3.4 WHERE letter = 'B'")
        )

    command.downgrade(Config(str(ALEMBIC_INI)), BEFORE_INTERMODAL_FARE)

    assert INTERMODAL_FARE not in _columns_of(migrated_database, "pricing_versions")
    assert INTERMODAL_FARE not in _columns_of(migrated_database, "simulations")
    with pytest.raises(DBAPIError, match="cannot change"), migrated_database.begin() as connection:
        connection.execute(text("UPDATE pricing_versions SET pt_fare_chf = 9 WHERE letter = 'B'"))
    migrate_to_head()
