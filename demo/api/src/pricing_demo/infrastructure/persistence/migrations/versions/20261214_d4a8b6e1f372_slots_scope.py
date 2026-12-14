"""The scope `slots`: one pricing run of the slots not priced of an ended day, run again one
after the other (ARCHITECTURE.md § 4.1).

The upgrade replaces the check `ck_runs_scope` with one that also takes the scope `slots`, a
pricing run's only, with no `slot_id` (the run names its slots by its steps). The downgrade
deletes every run of that scope with its steps (the earlier check refuses them; a row that
refers to such a run follows its foreign key) and restores the earlier check.

Revision ID: d4a8b6e1f372
Revises: f2a7c9d4e815
Create Date: 2026-12-14 12:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "d4a8b6e1f372"
down_revision: str | None = "f2a7c9d4e815"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written out here, not imported: a merged migration keeps creating the same schema.
SCOPE_CHECK = (
    "(kind = 'build' AND scope IS NULL AND slot_id IS NULL)"
    " OR (kind IN ('pricing', 'simulation') AND scope IS NOT NULL"
    " AND scope IN ('day', 'slot', 'slots')"
    " AND ((scope = 'slot' AND slot_id IS NOT NULL) OR (scope = 'day' AND slot_id IS NULL)"
    " OR (scope = 'slots' AND kind = 'pricing' AND slot_id IS NULL)))"
)
EARLIER_SCOPE_CHECK = (
    "(kind = 'build' AND scope IS NULL AND slot_id IS NULL)"
    " OR (kind IN ('pricing', 'simulation') AND scope IS NOT NULL"
    " AND scope IN ('day', 'slot')"
    " AND ((scope = 'slot' AND slot_id IS NOT NULL) OR (scope = 'day' AND slot_id IS NULL)))"
)


def upgrade() -> None:
    op.drop_constraint(op.f("ck_runs_scope"), "runs", type_="check")
    op.create_check_constraint(op.f("ck_runs_scope"), "runs", SCOPE_CHECK)


def downgrade() -> None:
    op.execute("DELETE FROM run_steps WHERE run_id IN (SELECT id FROM runs WHERE scope = 'slots')")
    op.execute("DELETE FROM runs WHERE scope = 'slots'")
    op.drop_constraint(op.f("ck_runs_scope"), "runs", type_="check")
    op.create_check_constraint(op.f("ck_runs_scope"), "runs", EARLIER_SCOPE_CHECK)
