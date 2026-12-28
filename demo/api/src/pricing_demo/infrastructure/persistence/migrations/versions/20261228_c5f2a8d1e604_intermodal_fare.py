"""The integrated bike + public transport fare (story p5-1): a pricing goal and an input of
the simulations that charged it.

The upgrade adds the nullable double `pt_fare_intermodal_chf` to `pricing_versions` and to
`simulations`, every existing row null (the public transport fare applies to bike + PT trips,
as before), and adds it to the columns the seal trigger freezes once a version is sealed.

The downgrade restores the seal trigger of revision `b3e9f1c7a052`, then drops both columns.

Revision ID: c5f2a8d1e604
Revises: b3e9f1c7a052
Create Date: 2026-12-28 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5f2a8d1e604"
down_revision: str | None = "b3e9f1c7a052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMN = "pt_fare_intermodal_chf"
# Written out here, not imported: a merged migration keeps creating the same schema. The
# columns the seal trigger of revision `b3e9f1c7a052` freezes.
FROZEN = (
    "cost_bike_chf",
    "lowest_price_chf",
    "ridership_weight",
    "station_balance_weight",
    "pt_fare_chf",
    "car_parking_fee_chf",
    "max_displayed_options",
    "flat_price_per_ride_chf",
    '"date"',
    '"from"',
    '"to"',
    '"every"',
    "stock_rule",
    "stock_scale",
)
SEALED_FUNCTION = "pricing_versions_sealed_goals"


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


def upgrade() -> None:
    op.add_column("pricing_versions", sa.Column(COLUMN, sa.Double(), nullable=True))
    op.add_column("simulations", sa.Column(COLUMN, sa.Double(), nullable=True))
    op.execute(_sealed_function((*FROZEN, COLUMN), "goals, the day and the stock"))


def downgrade() -> None:
    op.execute(_sealed_function(FROZEN, "goals, the day and the stock"))
    op.drop_column("simulations", COLUMN)
    op.drop_column("pricing_versions", COLUMN)
