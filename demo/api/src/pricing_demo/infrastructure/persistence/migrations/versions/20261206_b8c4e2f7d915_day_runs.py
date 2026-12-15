"""Day runs: a pricing or simulation run covers the version's day or one slot of it, and a build
runs its two steps, area and hubs (ARCHITECTURE.md § 4.1, § 4.5).

The upgrade, in this order: ends as cancelled every queued or running build that has a `routes`
or `travellers_and_bikes` step (a four-step build no worker can plan any more) and every queued
pricing run (planned for one period, its slot links written by code that is gone), as
`cancel_queued` and `cancel_running` do, without recording a failure; adds `runs.scope` and
`runs.slot_id` with the check `ck_runs_scope`; sets the scope `day` on every pricing and
simulation run. The downgrade drops the two columns and the check; it does not restore the
cancelled runs.

Revision ID: b8c4e2f7d915
Revises: a7e4c2d9f513
Create Date: 2026-12-06 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b8c4e2f7d915"
down_revision: str | None = "a7e4c2d9f513"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written out here, not imported: a merged migration keeps creating the same schema.
SCOPE_CHECK = (
    "(kind = 'build' AND scope IS NULL AND slot_id IS NULL)"
    " OR (kind IN ('pricing', 'simulation') AND scope IS NOT NULL"
    " AND scope IN ('day', 'slot')"
    " AND ((scope = 'slot' AND slot_id IS NOT NULL) OR (scope = 'day' AND slot_id IS NULL)))"
)


def upgrade() -> None:
    _cancel_runs_that_cannot_run()
    op.add_column("runs", sa.Column("scope", sa.Text))
    op.add_column(
        "runs",
        sa.Column(
            "slot_id",
            sa.Text,
            sa.ForeignKey("pricing_version_slots.id", name="fk_runs_slot_id_pricing_version_slots"),
        ),
    )
    op.execute("UPDATE runs SET scope = 'day' WHERE kind IN ('pricing', 'simulation')")
    op.create_check_constraint(op.f("ck_runs_scope"), "runs", SCOPE_CHECK)


def _cancel_runs_that_cannot_run() -> None:
    """`now()` is the transaction's one instant; `cancel_requested_at` stays as it is."""
    four_step_builds = (
        "SELECT r.id FROM runs r WHERE r.kind = 'build' AND r.state IN ('queued', 'running') "
        "AND EXISTS (SELECT 1 FROM run_steps s WHERE s.run_id = r.id "
        "AND s.step IN ('routes', 'travellers_and_bikes'))"
    )
    queued_pricing = "SELECT id FROM runs WHERE kind = 'pricing' AND state = 'queued'"
    cancelled = f"{four_step_builds} UNION {queued_pricing}"
    op.execute(
        f"UPDATE run_steps SET state = 'cancelled', finished_at = now() "
        f"WHERE state = 'running' AND run_id IN ({cancelled})"
    )
    op.execute(
        f"UPDATE run_steps SET state = 'cancelled' "
        f"WHERE state = 'pending' AND run_id IN ({cancelled})"
    )
    op.execute(
        f"UPDATE runs SET state = 'cancelled', finished_at = now() WHERE id IN ({cancelled})"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_runs_scope"), "runs", type_="check")
    op.drop_constraint("fk_runs_slot_id_pricing_version_slots", "runs", type_="foreignkey")
    op.drop_column("runs", "slot_id")
    op.drop_column("runs", "scope")
