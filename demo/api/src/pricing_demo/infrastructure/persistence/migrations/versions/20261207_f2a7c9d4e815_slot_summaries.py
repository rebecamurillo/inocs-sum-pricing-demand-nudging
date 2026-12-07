"""Slot summaries: the numbers of each priced slot, stored once (ARCHITECTURE.md § 3.3, § 6.1).

The upgrade creates `slot_summaries`, keyed by slot, derivation version, rule id and rule
version. It writes no row: a summary needs domain code, so the worker's
`backfill-slot-summaries` job writes the rows of the slots already priced (§ 12). The downgrade
drops the table.

Revision ID: f2a7c9d4e815
Revises: c5d1e8a3f264
Create Date: 2026-12-07 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "f2a7c9d4e815"
down_revision: str | None = "c5d1e8a3f264"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "slot_summaries",
        sa.Column("slot_id", sa.Text, nullable=False),
        sa.Column("derivation_version", sa.Integer, nullable=False),
        sa.Column("rule_id", sa.Text, nullable=False),
        sa.Column("rule_version", sa.Integer, nullable=False),
        sa.Column("numbers", JSONB, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint(
            "slot_id", "derivation_version", "rule_id", "rule_version", name="pk_slot_summaries"
        ),
        sa.ForeignKeyConstraint(
            ["slot_id"],
            ["pricing_version_slots.id"],
            name="fk_slot_summaries_slot_id_pricing_version_slots",
        ),
    )


def downgrade() -> None:
    op.drop_table("slot_summaries")
