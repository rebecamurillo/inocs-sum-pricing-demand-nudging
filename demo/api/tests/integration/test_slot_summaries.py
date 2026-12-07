"""The slot summaries on PostgreSQL: the revision, the row step 5b writes with its links, the row
of a new rule, the backfill and the deletion of a summarised version."""

from datetime import date

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect, text

from pricing_demo.application.use_cases.backfill_slot_summaries import BackfillSlotSummaries
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.runs import RunState
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION
from pricing_demo.infrastructure.fakes.simulation_rule import FakeSimulationRule
from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
from pricing_demo.worker.main import build_backfill_slot_summaries
from tests.integration.test_pricing_runs import (
    INSTANCE_VERSION,
    ROUTE_FAILURES,
    Rig,
    rig,  # noqa: F401
    slot_of,
)
from tests.support.database import ALEMBIC_INI, migrate_to_head
from tests.support.runs import T0

pytestmark = pytest.mark.integration

# The revision before this story's.
BEFORE_SLOT_SUMMARIES = "c5d1e8a3f264"


@pytest.fixture
def world(request: pytest.FixtureRequest) -> Rig:
    """The pricing runs' PostgreSQL rig: a built fake city."""
    found: Rig = request.getfixturevalue("rig")
    return found


TWO_SLOTS = DraftDay(
    date(2025, 3, 10),
    "0830",
    "0930",
    60,
    (DraftSlot("0830", 100, False), DraftSlot("0930", 100, True)),
)


def rows(world: Rig) -> list[tuple[str, int, str, int]]:
    with world.engine.connect() as connection:
        return [
            (row.slot_id, row.derivation_version, row.rule_id, row.rule_version)
            for row in connection.execute(
                text(
                    "SELECT slot_id, derivation_version, rule_id, rule_version"
                    " FROM slot_summaries ORDER BY slot_id, rule_version"
                )
            )
        ]


def delete_rows(world: Rig) -> None:
    """As for slots priced before the summaries existed."""
    with world.engine.begin() as connection:
        connection.execute(text("DELETE FROM slot_summaries"))


def backfill(world: Rig) -> BackfillSlotSummaries:
    return build_backfill_slot_summaries(world.engine, FakeSimulationRule(world.settings).current)


def test_the_revision_creates_the_table_and_its_downgrade_drops_it(
    migrated_database: Engine,
) -> None:
    assert "slot_summaries" in inspect(migrated_database).get_table_names()
    keys = inspect(migrated_database).get_pk_constraint("slot_summaries")
    assert keys["constrained_columns"] == [
        "slot_id",
        "derivation_version",
        "rule_id",
        "rule_version",
    ]
    (foreign,) = inspect(migrated_database).get_foreign_keys("slot_summaries")
    assert (foreign["referred_table"], foreign["options"].get("ondelete")) == (
        "pricing_version_slots",
        None,
    )

    command.downgrade(Config(str(ALEMBIC_INI)), BEFORE_SLOT_SUMMARIES)

    assert "slot_summaries" not in inspect(migrated_database).get_table_names()
    migrate_to_head()
    assert "slot_summaries" in inspect(migrated_database).get_table_names()


def test_the_revision_writes_no_row(migrated_database: Engine) -> None:
    with migrated_database.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM slot_summaries")).scalar_one() == 0


def test_step_5b_writes_the_slots_row_with_its_failed_queries(world: Rig) -> None:
    world.settings.set_pricing_model({"route_failures": ROUTE_FAILURES})
    version = world.version()

    run = world.run(version)

    assert run.state is RunState.SUCCEEDED
    slot = slot_of(version)
    assert rows(world) == [(slot, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 1)]
    found = PostgresSlotSummaries(world.engine).current(
        [slot], SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 1
    )[slot]
    assert found.numbers["failed_trip_planner_queries"].value == 2
    assert found.numbers["model_prices_ridership"].source == "simulation"


def test_a_simulation_run_under_a_new_rule_adds_a_row_and_keeps_the_old_one(world: Rig) -> None:
    version = world.version()
    world.run(version)
    world.settings.set_pricing_model(
        {"simulation_rule": {"version": 2, "price_weight": 0.6, "time_weight": 0.4}}
    )

    queued = world.simulate_version.execute(version)
    assert world.process.execute() is True

    assert world.stored(queued.id).state is RunState.SUCCEEDED
    slot = slot_of(version)
    assert rows(world) == [
        (slot, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 1),
        (slot, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", 2),
    ]


def test_the_backfill_writes_the_rows_of_migrated_and_day_slots_then_none(world: Rig) -> None:
    migrated = world.version()
    world.run(migrated)
    with world.engine.begin() as connection:
        connection.execute(
            text("UPDATE pricing_versions SET origin = 'one_period' WHERE id = :id"),
            {"id": migrated},
        )
    day = world.pricing.create_draft(
        INSTANCE_VERSION,
        None,
        new_draft_goals(None).replacing({"cost_bike_chf": 1.4}),
        TWO_SLOTS,
        None,
        T0,
    ).id
    assert world.run(day).state is RunState.SUCCEEDED
    expected = rows(world)
    assert len(expected) == 3
    delete_rows(world)

    first = backfill(world).execute()

    assert (first.written, first.skipped) == (3, [])
    assert rows(world) == expected
    second = backfill(world).execute()
    assert (second.written, second.skipped) == (0, [])
    assert rows(world) == expected


def test_a_summarised_version_is_deleted_with_its_summary_rows(world: Rig) -> None:
    version = world.version()
    world.run(version)
    assert rows(world) != []

    world.pricing.delete(version)

    assert rows(world) == []
    assert world.pricing.get(version) is None
