"""The revision of epic p1's data (`b3e9f1c7a052`): a pricing version's stock rule and stock
scale (story p1-3, AC8). Existing rows become `seeded` at scale 1 and are kept both ways; the
checks refuse what the domain refuses; the seal trigger freezes both on a sealed version. And
the table of the tipping prices (story p1-4): keyed by solve and arc, its best other checked,
gone with its artefact and with the downgrade."""

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from tests.contract.test_solves import artifact
from tests.support.database import ALEMBIC_INI
from tests.support.instances import ensure_instance_versions
from tests.support.runs import T0

pytestmark = pytest.mark.integration

BEFORE = "d4a8b6e1f372"
PLAY_DATA = "b3e9f1c7a052"
INSTANCE_VERSION = "geneva-3km.v1"


def config() -> Config:
    return Config(str(ALEMBIC_INI))


def insert_version(engine: Engine, letter: str, status: str) -> str:
    """A version with a one-slot day, written column by column as the schema before the
    revision has it."""
    version = f"{INSTANCE_VERSION}.{letter}"
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO pricing_versions (id, instance_version_id, letter, name, status, "
                "created_at, cost_bike_chf, lowest_price_chf, ridership_weight, "
                "station_balance_weight, pt_fare_chf, car_parking_fee_chf, "
                "max_displayed_options, flat_price_kind, flat_price_per_ride_chf, "
                '"date", "from", "to", "every", origin) VALUES (:id, :iv, :letter, :letter, '
                "'draft', now(), 0.6, 0.6, 8, 0.5, 2, 2.8, 10, 'per_ride', 1, '2025-03-10', "
                "'0830', '0830', 60, 'day')"
            ),
            {"id": version, "iv": INSTANCE_VERSION, "letter": letter},
        )
        connection.execute(
            text(
                "INSERT INTO pricing_version_slots (id, pricing_version_id, time, level, is_last) "
                "VALUES (:slot, :id, '0830', 100, true)"
            ),
            {"slot": f"{version}.0830", "id": version},
        )
        if status == "sealed":
            connection.execute(
                text(
                    "UPDATE pricing_versions SET status = 'sealed', sealed_at = now() "
                    "WHERE id = :id"
                ),
                {"id": version},
            )
    return version


def count(engine: Engine) -> int:
    with engine.connect() as connection:
        return int(connection.execute(text("SELECT count(*) FROM pricing_versions")).scalar_one())


def execute(engine: Engine, sql: str) -> None:
    with engine.begin() as connection:
        connection.execute(text(sql))


def columns(engine: Engine) -> set[str]:
    return {column["name"] for column in inspect(engine).get_columns("pricing_versions")}


@pytest.fixture
def before(migrated_database: Engine) -> Engine:
    """The database at the revision before, holding a draft and a sealed version."""
    command.downgrade(config(), BEFORE)
    ensure_instance_versions(migrated_database, [INSTANCE_VERSION])
    insert_version(migrated_database, "A", "draft")
    insert_version(migrated_database, "B", "sealed")
    return migrated_database


def test_the_upgrade_keeps_the_rows_seeded_at_scale_one(before: Engine) -> None:
    assert not {"stock_rule", "stock_scale"} & columns(before)

    command.upgrade(config(), PLAY_DATA)

    assert count(before) == 2
    with before.connect() as connection:
        rows = connection.execute(
            text("SELECT id, stock_rule, stock_scale FROM pricing_versions ORDER BY id")
        ).all()
    assert [tuple(row) for row in rows] == [
        (f"{INSTANCE_VERSION}.A", "seeded", 1.0),
        (f"{INSTANCE_VERSION}.B", "seeded", 1.0),
    ]


@pytest.mark.parametrize(
    "assignment", ["stock_rule = 'x'", "stock_scale = 2.5", "stock_scale = 0.5"]
)
def test_the_checks_refuse_a_rule_or_a_scale_the_domain_refuses(
    before: Engine, assignment: str
) -> None:
    command.upgrade(config(), PLAY_DATA)

    with pytest.raises(IntegrityError):
        execute(before, f"UPDATE pricing_versions SET {assignment} WHERE letter = 'A'")


def test_a_draft_takes_a_rule_and_a_scale(before: Engine) -> None:
    command.upgrade(config(), PLAY_DATA)

    execute(
        before,
        "UPDATE pricing_versions SET stock_rule = 'chained-stock', stock_scale = 2 "
        "WHERE letter = 'A'",
    )


@pytest.mark.parametrize("assignment", ["stock_rule = 'chained-stock'", "stock_scale = 1.5"])
def test_the_seal_freezes_the_rule_and_the_scale(before: Engine, assignment: str) -> None:
    command.upgrade(config(), PLAY_DATA)

    with pytest.raises(DBAPIError, match="cannot change"):
        execute(before, f"UPDATE pricing_versions SET {assignment} WHERE letter = 'B'")
    # The goals and the day stay frozen too, and the name free.
    with pytest.raises(DBAPIError, match="cannot change"):
        execute(before, "UPDATE pricing_versions SET \"every\" = 30 WHERE letter = 'B'")
    execute(before, "UPDATE pricing_versions SET name = 'Renamed' WHERE letter = 'B'")


def test_the_downgrade_drops_the_columns_and_keeps_the_rows(before: Engine) -> None:
    command.upgrade(config(), PLAY_DATA)
    execute(before, "UPDATE pricing_versions SET stock_rule = 'chained-stock' WHERE letter = 'A'")

    command.downgrade(config(), BEFORE)

    assert not {"stock_rule", "stock_scale"} & columns(before)
    assert count(before) == 2
    # The seal trigger of the revision before still freezes the goals of a sealed version.
    with pytest.raises(DBAPIError, match="cannot change"):
        execute(before, "UPDATE pricing_versions SET pt_fare_chf = 9 WHERE letter = 'B'")

    command.upgrade(config(), "head")

    assert {"stock_rule", "stock_scale"} <= columns(before)
    assert count(before) == 2


def tables(engine: Engine) -> set[str]:
    return set(inspect(engine).get_table_names())


def insert_artifact(engine: Engine, key: str) -> None:
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    PostgresArtifacts(engine).add(artifact(key))


def test_the_upgrade_creates_the_tipping_prices_with_their_key_and_check(before: Engine) -> None:
    assert "option_tipping_prices" not in tables(before)

    command.upgrade(config(), PLAY_DATA)

    assert "option_tipping_prices" in tables(before)
    found = inspect(before)
    key = found.get_pk_constraint("option_tipping_prices")
    assert (key["name"], key["constrained_columns"]) == (
        "pk_option_tipping_prices",
        ["solve_key", "origin_hub", "destination_hub", "arc_id"],
    )
    assert {key["name"] for key in found.get_foreign_keys("option_tipping_prices")} == {
        "fk_option_tipping_prices_solve_key_artifacts"
    }
    insert_artifact(before, "k1")
    values = "('k1', '1', '0', 'a1b', {price}, {best}, 'tipping-price v1')"
    statement = (
        "INSERT INTO option_tipping_prices (solve_key, origin_hub, destination_hub, arc_id, "
        "tipping_price_chf, best_other, rule_id) VALUES "
    )
    execute(before, statement + values.format(price="-0.5", best="'car'"))
    with pytest.raises(IntegrityError):
        execute(before, statement + values.format(price="1", best="'car'"))
    with pytest.raises(IntegrityError):
        execute(before, statement + values.format(price="1", best="'bus'").replace("a1b", "a2b"))
    execute(before, statement + values.format(price="NULL", best="NULL").replace("a1b", "a3b"))

    execute(before, "DELETE FROM artifacts WHERE input_key = 'k1'")

    with before.connect() as connection:
        left = connection.execute(text("SELECT count(*) FROM option_tipping_prices")).scalar_one()
    assert left == 0


def test_the_downgrade_drops_the_tipping_prices(before: Engine) -> None:
    command.upgrade(config(), PLAY_DATA)

    command.downgrade(config(), BEFORE)

    assert "option_tipping_prices" not in tables(before)
