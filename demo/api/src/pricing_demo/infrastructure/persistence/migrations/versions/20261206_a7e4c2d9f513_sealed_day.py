"""A sealed pricing version's day and slots are frozen (ARCHITECTURE.md § 3.1).

The upgrade adds the day columns (`date`, `from`, `to`, `every`) to the seal trigger of
`pricing_versions`, beside its goals, and creates a trigger on `pricing_version_slots` that
refuses, while the slot's version is sealed, an `UPDATE` of `time`, `level` or `is_last`, an
`INSERT`, and a `DELETE` while the version row still exists: deleting the version itself still
removes its slots by the cascade. `origin` and `name` stay free.

The downgrade drops the slot trigger and restores the goals-only seal trigger.

Revision ID: a7e4c2d9f513
Revises: e3b9d6a1c47f
Create Date: 2026-12-06 18:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "a7e4c2d9f513"
down_revision: str | None = "e3b9d6a1c47f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written out here, not imported: a merged migration keeps creating the same schema.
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
# Quoted: `from` and `to` are reserved words.
DAY = ('"date"', '"from"', '"to"', '"every"')
SEALED_FUNCTION = "pricing_versions_sealed_goals"
SLOTS_FUNCTION = "pricing_version_slots_sealed"
SLOTS_TRIGGER = "pricing_version_slots_sealed"


def _sealed_function(columns: Sequence[str], what: str) -> str:
    changed = " OR ".join(f"NEW.{name} IS DISTINCT FROM OLD.{name}" for name in columns)
    return f"""
        CREATE OR REPLACE FUNCTION {SEALED_FUNCTION}() RETURNS trigger AS $$
        BEGIN
            IF OLD.status = 'sealed' AND ({changed}) THEN
                RAISE EXCEPTION 'The {what} of the saved pricing version % cannot change', OLD.id
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql
    """


# A slot row names its version; the version row is gone when the slot is deleted by the
# cascade of the version's own deletion, and the deletion then passes.
SLOTS_FUNCTION_BODY = f"""
    CREATE FUNCTION {SLOTS_FUNCTION}() RETURNS trigger AS $$
    DECLARE
        version_id text;
    BEGIN
        IF TG_OP = 'DELETE' THEN
            version_id := OLD.pricing_version_id;
        ELSE
            version_id := NEW.pricing_version_id;
        END IF;
        IF TG_OP = 'UPDATE' AND NOT (
            NEW.time IS DISTINCT FROM OLD.time
            OR NEW.level IS DISTINCT FROM OLD.level
            OR NEW.is_last IS DISTINCT FROM OLD.is_last
        ) THEN
            RETURN NEW;
        END IF;
        IF EXISTS (
            SELECT 1 FROM pricing_versions WHERE id = version_id AND status = 'sealed'
        ) THEN
            RAISE EXCEPTION 'The slots of the saved pricing version % cannot change', version_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
"""


def upgrade() -> None:
    op.execute(_sealed_function((*GOALS, *DAY), "goals and the day"))
    op.execute(SLOTS_FUNCTION_BODY)
    op.execute(
        f"CREATE TRIGGER {SLOTS_TRIGGER} BEFORE INSERT OR UPDATE OR DELETE "
        f"ON pricing_version_slots FOR EACH ROW EXECUTE FUNCTION {SLOTS_FUNCTION}()"
    )


def downgrade() -> None:
    op.execute(f"DROP TRIGGER {SLOTS_TRIGGER} ON pricing_version_slots")
    op.execute(f"DROP FUNCTION {SLOTS_FUNCTION}()")
    op.execute(_sealed_function(GOALS, "goals"))
