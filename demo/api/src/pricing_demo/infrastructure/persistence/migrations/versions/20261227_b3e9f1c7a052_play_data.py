"""The data of Play (epic p1): a pricing version's stock rule and stock scale (story p1-3).

The upgrade adds `stock_rule` (text, `seeded` or `chained-stock`, default `seeded`) and
`stock_scale` (double, 1 to 2, default 1) to `pricing_versions`, every existing row taking the
defaults, with their two checks; and adds both to the columns the seal trigger freezes once a
version is sealed, beside its goals and its day.

It also creates `option_tipping_prices` (story p1-4): the tipping price and the best other
option of each offered bike option of a solve, keyed by the solve's key and the option's origin
hub, destination hub and arc id, its best other `pt_only`, `car` or null, its rows deleted with
the solve's artefact.

The downgrade drops `option_tipping_prices` first, restores the seal trigger of the goals and
the day, then drops the checks and the columns.

Revision ID: b3e9f1c7a052
Revises: d4a8b6e1f372
Create Date: 2026-12-27 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b3e9f1c7a052"
down_revision: str | None = "d4a8b6e1f372"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written out here, not imported: a merged migration keeps creating the same schema. The goals
# and the day are those of the seal trigger of revision `a7e4c2d9f513` (the sealed day).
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
STOCK = ("stock_rule", "stock_scale")
SEALED_FUNCTION = "pricing_versions_sealed_goals"
STOCK_RULE_CHECK = "stock_rule IN ('seeded', 'chained-stock')"
STOCK_SCALE_CHECK = "stock_scale >= 1 AND stock_scale <= 2"
BEST_OTHER_CHECK = "best_other IN ('pt_only', 'car')"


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
    op.add_column(
        "pricing_versions",
        sa.Column("stock_rule", sa.Text(), nullable=False, server_default="seeded"),
    )
    op.add_column(
        "pricing_versions",
        sa.Column("stock_scale", sa.Double(), nullable=False, server_default="1"),
    )
    op.create_check_constraint(
        op.f("ck_pricing_versions_stock_rule"), "pricing_versions", STOCK_RULE_CHECK
    )
    op.create_check_constraint(
        op.f("ck_pricing_versions_stock_scale"), "pricing_versions", STOCK_SCALE_CHECK
    )
    op.execute(_sealed_function((*GOALS, *DAY, *STOCK), "goals, the day and the stock"))
    op.create_table(
        "option_tipping_prices",
        sa.Column("solve_key", sa.Text, nullable=False),
        sa.Column("origin_hub", sa.Text, nullable=False),
        sa.Column("destination_hub", sa.Text, nullable=False),
        sa.Column("arc_id", sa.Text, nullable=False),
        sa.Column("tipping_price_chf", sa.Double),
        sa.Column("best_other", sa.Text),
        sa.Column("rule_id", sa.Text, nullable=False),
        sa.PrimaryKeyConstraint(
            "solve_key",
            "origin_hub",
            "destination_hub",
            "arc_id",
            name="pk_option_tipping_prices",
        ),
        sa.ForeignKeyConstraint(
            ["solve_key"],
            ["artifacts.input_key"],
            name="fk_option_tipping_prices_solve_key_artifacts",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(BEST_OTHER_CHECK, name=op.f("ck_option_tipping_prices_best_other")),
    )


def downgrade() -> None:
    op.drop_table("option_tipping_prices")
    op.execute(_sealed_function((*GOALS, *DAY), "goals and the day"))
    op.drop_constraint(op.f("ck_pricing_versions_stock_scale"), "pricing_versions", type_="check")
    op.drop_constraint(op.f("ck_pricing_versions_stock_rule"), "pricing_versions", type_="check")
    op.drop_column("pricing_versions", "stock_scale")
    op.drop_column("pricing_versions", "stock_rule")
