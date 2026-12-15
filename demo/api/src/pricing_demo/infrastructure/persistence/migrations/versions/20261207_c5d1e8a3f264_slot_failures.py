"""Slot failures: each failed step keeps its own code, and a run records the trip planner's
graph at its first claim (ARCHITECTURE.md § 4.1, § 4.4, § 4.6).

The upgrade adds `run_steps.failure_code` and `runs.graph_manifest_sha256`, both nullable,
then copies the code of every failed run (`runs.failure_code`) onto its step named by
`runs.failed_step` that is `failed`, so a migrated failed run keeps its own step code. A run
that failed with no step named (it gave up between two steps) has nothing copied. The
downgrade drops both columns.

Revision ID: c5d1e8a3f264
Revises: b8c4e2f7d915
Create Date: 2026-12-07 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5d1e8a3f264"
down_revision: str | None = "b8c4e2f7d915"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("run_steps", sa.Column("failure_code", sa.Text))
    op.add_column("runs", sa.Column("graph_manifest_sha256", sa.Text))
    op.execute(
        """
        UPDATE run_steps AS step
        SET failure_code = run.failure_code
        FROM runs AS run
        WHERE step.run_id = run.id
          AND run.failure_code IS NOT NULL
          AND run.failed_step IS NOT NULL
          AND step.step = run.failed_step
          AND step.state = 'failed'
        """
    )


def downgrade() -> None:
    op.drop_column("runs", "graph_manifest_sha256")
    op.drop_column("run_steps", "failure_code")
