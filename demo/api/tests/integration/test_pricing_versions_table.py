"""What the database itself guarantees about pricing versions, and the deletions around them."""

import pytest
from sqlalchemy import Engine, insert, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.builds import RunActive
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    HasPricingVersions,
    new_draft_goals,
)
from pricing_demo.domain.runs import RunKind, RunState, StepName
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.tables import run_steps, runs
from tests.support.instances import ensure_instance_versions
from tests.support.pricing_versions import ONE_SLOT_DAY, insert_pricing_version
from tests.support.runs import T0, later, make_run

pytestmark = pytest.mark.integration

GOALS = (
    "cost_bike_chf",
    "lowest_price_chf",
    "ridership_weight",
    "station_balance_weight",
    "pt_fare_chf",
    "car_parking_fee_chf",
    "max_displayed_options",
    "flat_price_per_ride_chf",
)


def update(engine: Engine, sql: str) -> None:
    with engine.begin() as connection:
        connection.execute(text(sql))


@pytest.mark.parametrize("column", GOALS)
def test_a_sealed_version_refuses_an_update_of_any_goal(
    migrated_database: Engine, column: str
) -> None:
    version = insert_pricing_version(migrated_database, status="sealed")

    with pytest.raises(DBAPIError, match="cannot change"):
        update(
            migrated_database, f"UPDATE pricing_versions SET {column} = 99 WHERE id = '{version}'"
        )


def test_a_sealed_version_still_allows_the_name_and_an_unchanged_goal(
    migrated_database: Engine,
) -> None:
    version = insert_pricing_version(migrated_database, status="sealed")

    update(
        migrated_database,
        "UPDATE pricing_versions SET name = 'Renamed', pt_fare_chf = pt_fare_chf "
        f"WHERE id = '{version}'",
    )

    with migrated_database.connect() as connection:
        name = connection.execute(text("SELECT name FROM pricing_versions")).scalar_one()
    assert name == "Renamed"


def test_a_draft_changes_freely_and_can_be_sealed(migrated_database: Engine) -> None:
    version = insert_pricing_version(migrated_database)

    update(
        migrated_database, f"UPDATE pricing_versions SET cost_bike_chf = 3 WHERE id = '{version}'"
    )
    update(
        migrated_database, f"UPDATE pricing_versions SET status = 'sealed' WHERE id = '{version}'"
    )

    with pytest.raises(DBAPIError):
        update(
            migrated_database,
            f"UPDATE pricing_versions SET cost_bike_chf = 4 WHERE id = '{version}'",
        )


def test_a_letter_is_unique_per_instance_version_and_the_status_and_kind_are_enumerated(
    migrated_database: Engine,
) -> None:
    insert_pricing_version(migrated_database)

    with pytest.raises(IntegrityError):
        insert_pricing_version(migrated_database)
    with pytest.raises(IntegrityError):
        update(migrated_database, "UPDATE pricing_versions SET status = 'open'")
    with pytest.raises(IntegrityError):
        update(migrated_database, "UPDATE pricing_versions SET flat_price_kind = 'per_km'")


def test_a_run_naming_an_unknown_pricing_version_is_refused_by_the_foreign_key(
    migrated_database: Engine,
) -> None:
    with pytest.raises(IntegrityError) as refusal, migrated_database.begin() as connection:
        connection.execute(
            insert(runs).values(
                id="r1",
                kind="pricing",
                pricing_version_id="g.v1.A",
                state="queued",
                queued_at=T0,
                scope="day",
            )
        )

    diagnostics = getattr(refusal.value.orig, "diag", None)
    assert getattr(diagnostics, "constraint_name", None) == (
        "fk_runs_pricing_version_id_pricing_versions"
    )


def seal_with_run(engine: Engine, version: str, run_id: str, state: RunState) -> None:
    update(engine, f"UPDATE pricing_versions SET status = 'sealed' WHERE id = '{version}'")
    PostgresRunRepository(engine).add(
        make_run(run_id, kind=RunKind.PRICING, subject_id=version, state=state, queued_at=later(1))
    )
    with engine.begin() as connection:
        connection.execute(
            insert(run_steps).values(run_id=run_id, position=2, step="pricing_model", state="done")
        )


def count(engine: Engine, table: str) -> int:
    with engine.connect() as connection:
        return int(connection.execute(text(f"SELECT count(*) FROM {table}")).scalar_one())


def test_deleting_a_pricing_version_removes_its_slots_runs_and_steps(
    migrated_database: Engine,
) -> None:
    version = insert_pricing_version(migrated_database)
    seal_with_run(migrated_database, version, "r1", RunState.SUCCEEDED)

    PostgresPricingVersions(migrated_database).delete(version)

    assert [
        count(migrated_database, name) for name in ("pricing_versions", "pricing_version_slots")
    ] == [0, 0]
    assert count(migrated_database, "runs") == 0
    assert count(migrated_database, "run_steps") == 0


def test_deleting_with_or_without_the_flag(migrated_database: Engine) -> None:
    first = insert_pricing_version(migrated_database, letter="A")
    insert_pricing_version(migrated_database, letter="B")
    seal_with_run(migrated_database, first, "r1", RunState.FAILED)
    builds = PostgresBuilds(migrated_database)

    with pytest.raises(HasPricingVersions) as refusal:
        builds.delete_version("geneva-3km.v1")
    assert refusal.value.pricing_version_ids == ("geneva-3km.v1.A", "geneva-3km.v1.B")
    assert count(migrated_database, "pricing_versions") == 2

    builds.delete_version("geneva-3km.v1", including_pricing_versions=True)

    assert [
        count(migrated_database, name) for name in ("pricing_versions", "runs", "run_steps")
    ] == [0, 0, 0]
    assert count(migrated_database, "instance_versions") == 0


def test_deleting_an_instance_with_the_flag_removes_the_pricing_versions(
    migrated_database: Engine,
) -> None:
    version = insert_pricing_version(migrated_database)
    seal_with_run(migrated_database, version, "r1", RunState.SUCCEEDED)
    builds = PostgresBuilds(migrated_database)

    with pytest.raises(HasPricingVersions):
        builds.delete_instance("geneva-3km")
    builds.delete_instance("geneva-3km", including_pricing_versions=True)

    assert [
        count(migrated_database, name) for name in ("pricing_versions", "runs", "city_instances")
    ] == [0, 0, 0]


def test_an_active_pricing_run_refuses_every_deletion(migrated_database: Engine) -> None:
    version = insert_pricing_version(migrated_database)
    seal_with_run(migrated_database, version, "r1", RunState.RUNNING)
    builds = PostgresBuilds(migrated_database)
    pricing: PricingVersions = PostgresPricingVersions(migrated_database)

    with pytest.raises(RunActive):
        builds.delete_version("geneva-3km.v1", including_pricing_versions=True)
    with pytest.raises(RunActive):
        builds.delete_instance("geneva-3km", including_pricing_versions=True)
    with pytest.raises(RunActive):
        pricing.delete(version)

    assert count(migrated_database, "pricing_versions") == 1
    assert count(migrated_database, "runs") == 1


def test_the_migration_goes_down_and_up_with_pricing_versions_present(
    migrated_database: Engine,
) -> None:
    from alembic import command
    from alembic.config import Config

    from tests.support.database import ALEMBIC_INI, migrate_to_head

    command.downgrade(Config(str(ALEMBIC_INI)), "d5b8e2a7c314")
    with migrated_database.connect() as connection:
        columns = set(
            connection.execute(
                text(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_name = 'instance_versions'"
                )
            ).scalars()
        )
    assert "next_pricing_letter" not in columns
    migrate_to_head()
    assert count(migrated_database, "pricing_versions") == 0


def test_deleting_a_version_that_has_run_leaves_no_slot_slot_steps_row_or_run(
    migrated_database: Engine,
) -> None:
    version = insert_pricing_version(migrated_database)
    other = insert_pricing_version(migrated_database, letter="B")
    seal_with_run(migrated_database, version, "r1", RunState.SUCCEEDED)
    PostgresPackageFingerprints(migrated_database).record(FAKE_FINGERPRINT, T0)
    artifacts = PostgresArtifacts(migrated_database)
    for key, step in (("key-routes", StepName.ROUTES), ("key-tab", StepName.TRAVELLERS_AND_BIKES)):
        artifacts.add(Artifact(key, step, {}, (), key, FAKE_FINGERPRINT.fingerprint, T0))
        for item in (version, other):
            artifacts.link_slot(f"{item}.0830", step, key)

    PostgresPricingVersions(migrated_database).delete(version)

    with migrated_database.connect() as connection:
        slots = connection.execute(
            text("SELECT id FROM pricing_version_slots ORDER BY id")
        ).scalars()
        slot_steps = connection.execute(
            text("SELECT DISTINCT slot_id FROM slot_steps ORDER BY slot_id")
        ).scalars()
        assert (list(slots), list(slot_steps)) == ([f"{other}.0830"], [f"{other}.0830"])
    assert count(migrated_database, "runs") == 0
    assert artifacts.stored_keys({"key-routes", "key-tab"}) == {"key-routes", "key-tab"}


def test_a_sealed_versions_day_and_slots_are_frozen(migrated_database: Engine) -> None:
    sealed = insert_pricing_version(migrated_database, letter="A", status="sealed")
    draft = insert_pricing_version(migrated_database, letter="B")
    slot = f"{sealed}.0830"

    for change in ("date = '2025-03-11'", "\"from\" = '0800'", "\"to\" = '0900'", "every = 30"):
        with pytest.raises(DBAPIError, match="cannot change"):
            update(migrated_database, f"UPDATE pricing_versions SET {change} WHERE id = '{sealed}'")
    for change in ("time = '0845'", "level = 150", "is_last = false"):
        with pytest.raises(DBAPIError, match="cannot change"):
            update(
                migrated_database, f"UPDATE pricing_version_slots SET {change} WHERE id = '{slot}'"
            )
    with pytest.raises(DBAPIError, match="cannot change"):
        update(
            migrated_database,
            "INSERT INTO pricing_version_slots (id, pricing_version_id, time, level, is_last) "
            f"VALUES ('{sealed}.0930', '{sealed}', '0930', 100, false)",
        )
    with pytest.raises(DBAPIError, match="cannot change"):
        update(migrated_database, f"DELETE FROM pricing_version_slots WHERE id = '{slot}'")

    # The origin (the e2e suite's seam) and the name stay free.
    update(
        migrated_database,
        f"UPDATE pricing_versions SET origin = 'one_period', name = 'Kept' WHERE id = '{sealed}'",
    )
    # A draft's day and slots change freely.
    update(
        migrated_database,
        f"UPDATE pricing_versions SET date = NULL, \"from\" = '0600', \"to\" = '1800' "
        f"WHERE id = '{draft}'",
    )
    update(
        migrated_database,
        f"UPDATE pricing_version_slots SET level = 150 WHERE pricing_version_id = '{draft}'",
    )
    update(
        migrated_database, f"DELETE FROM pricing_version_slots WHERE pricing_version_id = '{draft}'"
    )
    update(
        migrated_database,
        "INSERT INTO pricing_version_slots (id, pricing_version_id, time, level, is_last) "
        f"VALUES ('{draft}.0600', '{draft}', '0600', 100, true)",
    )

    with migrated_database.connect() as connection:
        origin, name = connection.execute(
            text(f"SELECT origin, name FROM pricing_versions WHERE id = '{sealed}'")
        ).one()
        kept = connection.execute(
            text(f"SELECT time, level, is_last FROM pricing_version_slots WHERE id = '{slot}'")
        ).one()
    assert (origin, name) == ("one_period", "Kept")
    assert tuple(kept) == ("0830", 100, True)

    # Deleting the sealed version itself (not the showcase) removes its slots by the cascade.
    PostgresPricingVersions(migrated_database).delete(sealed)

    with migrated_database.connect() as connection:
        left = connection.execute(
            text("SELECT id FROM pricing_version_slots ORDER BY id")
        ).scalars()
        assert list(left) == [f"{draft}.0600"]
    assert count(migrated_database, "pricing_versions") == 1


def test_a_drafts_new_day_replaces_slots_a_run_attempt_linked_before_it_queued(
    migrated_database: Engine,
) -> None:
    # A run attempt links its inputs to the draft's slot before it queues; one that never
    # queued (the goals changed meanwhile) leaves those links on a draft.
    draft = insert_pricing_version(migrated_database)
    PostgresPackageFingerprints(migrated_database).record(FAKE_FINGERPRINT, T0)
    artifacts = PostgresArtifacts(migrated_database)
    artifacts.add(
        Artifact(
            "key-routes", StepName.ROUTES, {}, (), "key-routes", FAKE_FINGERPRINT.fingerprint, T0
        )
    )
    artifacts.link_slot(f"{draft}.0830", StepName.ROUTES, "key-routes")

    PostgresPricingVersions(migrated_database).update_draft(
        draft,
        {},
        None,
        DraftDay(
            None,
            "0600",
            "0700",
            60,
            (
                DraftSlot("0600", 100, False),
                DraftSlot("0700", 120, True),
            ),
        ),
    )

    with migrated_database.connect() as connection:
        slots = connection.execute(
            text(
                "SELECT time, level FROM pricing_version_slots "
                f"WHERE pricing_version_id = '{draft}' ORDER BY time"
            )
        ).all()
        links = connection.execute(text("SELECT count(*) FROM slot_steps")).scalar()
    assert [tuple(item) for item in slots] == [("0600", 100), ("0700", 120)]
    assert links == 0
    assert artifacts.stored_keys({"key-routes"}) == {"key-routes"}


def test_the_stock_rule_and_scale_round_trip(migrated_database: Engine) -> None:
    ensure_instance_versions(migrated_database, ["geneva-3km.v1"])
    pricing = PostgresPricingVersions(migrated_database)
    goals = new_draft_goals(None)

    plain = pricing.create_draft("geneva-3km.v1", None, goals, ONE_SLOT_DAY, None, T0)
    chained = pricing.create_draft(
        "geneva-3km.v1",
        None,
        goals,
        ONE_SLOT_DAY,
        None,
        T0,
        stock_rule="chained-stock",
        stock_scale=1.5,
    )

    stored = pricing.get(plain.id)
    assert stored is not None
    assert (stored.stock_rule, stored.stock_scale) == ("seeded", 1)
    assert pricing.get(chained.id) == chained
    assert (chained.stock_rule, chained.stock_scale) == ("chained-stock", 1.5)

    updated = pricing.update_draft(plain.id, {}, stock_rule="chained-stock", stock_scale=2)
    assert (updated.stock_rule, updated.stock_scale) == ("chained-stock", 2)
    unchanged = pricing.update_draft(plain.id, {"pt_fare_chf": 3.0})
    assert (unchanged.stock_rule, unchanged.stock_scale) == ("chained-stock", 2)
    assert pricing.get(plain.id) == unchanged
