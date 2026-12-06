"""Slots replace periods: every pricing version owns a day of slots, and every column that
named an instance period names a slot (ARCHITECTURE.md § 3.2, § 3.3).

The upgrade, in this order: ends every queued or running run as cancelled; creates
`pricing_version_slots`, `slot_steps`, `pair_constants`, `city_datasets.service_dates` and the
day columns of `pricing_versions`; turns each sealed pricing version into a one-slot day at its
period's routing moment and each draft into the default day; re-points every period column to
the slot; copies the steps 3-4 links of the instance versions to the one-period slots; drops
`pricing_version_periods` and `instance_periods`. It only moves rows: nothing here needs
domain code or files.

The downgrade restores the one period of every instance version and every period column, and
refuses, changing nothing, while a sealed pricing version with a day of its own exists.

Revision ID: e3b9d6a1c47f
Revises: d7a3f5b2c961
Create Date: 2026-12-06 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e3b9d6a1c47f"
down_revision: str | None = "d7a3f5b2c961"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Written out here, not imported: a merged migration keeps creating the same schema.
PERIOD_KEY = "mon-08"
PERIOD_LABEL = "Monday 08:00–09:00"  # noqa: RUF001  # the en dash of the product text
SLOTS = "pricing_version_slots"
# The slot of a sealed pricing version: it has one, at its `from`.
VERSION_SLOT = "pricing_versions.id || '.' || pricing_versions.\"from\""


def upgrade() -> None:
    _cancel_active_runs()
    _create_day_objects()
    _migrate_versions()
    _repoint_columns()
    # The steps 3-4 rows stay in `instance_version_steps` as the build's own record.
    op.execute(
        f"""
        INSERT INTO slot_steps (slot_id, step, input_key)
        SELECT s.id, ivs.step, ivs.input_key
        FROM {SLOTS} s
        JOIN pricing_versions pv ON pv.id = s.pricing_version_id
        JOIN instance_version_steps ivs ON ivs.instance_version_id = pv.instance_version_id
        WHERE pv.origin = 'one_period' AND ivs.step IN ('routes', 'travellers_and_bikes')
        """
    )
    op.drop_table("pricing_version_periods")
    op.drop_table("instance_periods")


def _cancel_active_runs() -> None:
    """As `cancel_queued` and `cancel_running` do, without recording a failure: no run planned
    for one period runs after the upgrade. `now()` is the transaction's one instant."""
    active = "SELECT id FROM runs WHERE state IN ('queued', 'running')"
    op.execute(
        f"UPDATE run_steps SET state = 'cancelled', finished_at = now() "
        f"WHERE state = 'running' AND run_id IN ({active})"
    )
    op.execute(
        f"UPDATE run_steps SET state = 'cancelled' WHERE state = 'pending' AND run_id IN ({active})"
    )
    op.execute(
        "UPDATE runs SET state = 'cancelled', finished_at = now() "
        "WHERE state IN ('queued', 'running')"
    )


def _create_day_objects() -> None:
    op.create_table(
        SLOTS,
        sa.Column("id", sa.Text, nullable=False),
        sa.Column("pricing_version_id", sa.Text, nullable=False),
        sa.Column("time", sa.Text, nullable=False),
        sa.Column("level", sa.Integer, nullable=False),
        sa.Column("is_last", sa.Boolean, nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_pricing_version_slots"),
        sa.UniqueConstraint(
            "pricing_version_id", "time", name="uq_pricing_version_slots_pricing_version_id"
        ),
        sa.ForeignKeyConstraint(
            ["pricing_version_id"],
            ["pricing_versions.id"],
            name="fk_pricing_version_slots_pricing_version_id_pricing_versions",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "level >= 10 AND level <= 300 AND level % 10 = 0",
            name=op.f("ck_pricing_version_slots_level"),
        ),
    )
    op.create_table(
        "slot_steps",
        sa.Column("slot_id", sa.Text, nullable=False),
        sa.Column("step", sa.Text, nullable=False),
        sa.Column("input_key", sa.Text, nullable=False),
        sa.PrimaryKeyConstraint("slot_id", "step", name="pk_slot_steps"),
        sa.ForeignKeyConstraint(
            ["slot_id"], [f"{SLOTS}.id"], name="fk_slot_steps_slot_id_pricing_version_slots"
        ),
        sa.ForeignKeyConstraint(
            ["input_key"], ["artifacts.input_key"], name="fk_slot_steps_input_key_artifacts"
        ),
        sa.CheckConstraint(
            "step IN ('routes', 'travellers_and_bikes')", name=op.f("ck_slot_steps_step")
        ),
    )
    op.create_table(
        "pair_constants",
        sa.Column("instance_version_id", sa.Text, nullable=False),
        sa.Column("origin_hub", sa.Text, nullable=False),
        sa.Column("destination_hub", sa.Text, nullable=False),
        sa.Column("baseline", sa.Integer, nullable=False),
        sa.Column("parking_time_min", sa.Double, nullable=False),
        sa.Column("rule_id", sa.Text, nullable=False),
        sa.PrimaryKeyConstraint(
            "instance_version_id", "origin_hub", "destination_hub", name="pk_pair_constants"
        ),
        sa.ForeignKeyConstraint(
            ["instance_version_id"],
            ["instance_versions.id"],
            name="fk_pair_constants_instance_version_id_instance_versions",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("baseline >= 1", name=op.f("ck_pair_constants_baseline")),
    )
    op.add_column("city_datasets", sa.Column("service_dates", sa.ARRAY(sa.Date), nullable=True))
    op.add_column("pricing_versions", sa.Column("date", sa.Date, nullable=True))
    for name in ("from", "to", "origin"):
        op.add_column("pricing_versions", sa.Column(name, sa.Text, nullable=True))
    op.add_column("pricing_versions", sa.Column("every", sa.Integer, nullable=True))


def _migrate_versions() -> None:
    # A sealed version priced one period: it becomes a one-slot day at the period's routing
    # moment. The seal trigger watches the goal columns only, so these writes pass it.
    op.execute(
        """
        UPDATE pricing_versions pv
        SET date = ip.routing_date,
            "from" = to_char(ip.routing_time, 'HH24MI'),
            "to" = to_char(ip.routing_time, 'HH24MI'),
            every = 60,
            origin = 'one_period'
        FROM pricing_version_periods pvp
        JOIN instance_periods ip ON ip.id = pvp.period_id
        WHERE pvp.pricing_version_id = pv.id AND pv.status = 'sealed'
        """
    )
    op.execute(
        f"""
        INSERT INTO {SLOTS} (id, pricing_version_id, time, level, is_last)
        SELECT {VERSION_SLOT}, id, "from", 100, true
        FROM pricing_versions WHERE status = 'sealed'
        """
    )
    # A draft has no result to keep: it gets the default day, 06:00 to 18:00 every hour.
    op.execute(
        """
        UPDATE pricing_versions
        SET date = NULL, "from" = '0600', "to" = '1800', every = 60, origin = 'day'
        WHERE status = 'draft'
        """
    )
    op.execute(
        f"""
        INSERT INTO {SLOTS} (id, pricing_version_id, time, level, is_last)
        SELECT pv.id || '.' || lpad(h::text, 2, '0') || '00', pv.id,
               lpad(h::text, 2, '0') || '00', 100, h = 18
        FROM pricing_versions pv CROSS JOIN generate_series(6, 18) AS h
        WHERE pv.status = 'draft'
        """
    )
    for name in ("from", "to", "every", "origin"):
        op.alter_column("pricing_versions", name, nullable=False)
    op.create_check_constraint(
        "ck_pricing_versions_every", "pricing_versions", "every IN (15, 30, 60, 120)"
    )
    op.create_check_constraint(
        "ck_pricing_versions_origin", "pricing_versions", "origin IN ('one_period', 'day')"
    )


def _slot_fk(table: str) -> None:
    op.create_foreign_key(f"fk_{table}_slot_id_{SLOTS}", table, SLOTS, ["slot_id"], ["id"])


def _repoint_columns() -> None:
    # run_steps: the steps of a pricing or simulation run get their version's slot.
    op.add_column("run_steps", sa.Column("slot_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE run_steps SET slot_id = {VERSION_SLOT}
        FROM runs JOIN pricing_versions ON pricing_versions.id = runs.pricing_version_id
        WHERE runs.id = run_steps.run_id
        """
    )
    op.drop_constraint("fk_run_steps_period_id_instance_periods", "run_steps", type_="foreignkey")
    op.drop_column("run_steps", "period_id")
    _slot_fk("run_steps")

    # instance_version_steps: a build step has one artefact per instance version.
    op.drop_constraint(
        "uq_instance_version_steps_instance_version_id", "instance_version_steps", type_="unique"
    )
    op.drop_constraint(
        "fk_instance_version_steps_period_id_instance_periods",
        "instance_version_steps",
        type_="foreignkey",
    )
    op.drop_column("instance_version_steps", "period_id")
    op.create_unique_constraint(
        "uq_instance_version_steps_instance_version_id",
        "instance_version_steps",
        ["instance_version_id", "step"],
    )

    # route_failures: the migrated rows belong to their build, read through `run_id`.
    op.drop_constraint(
        "fk_route_failures_instance_period_id_instance_periods",
        "route_failures",
        type_="foreignkey",
    )
    op.drop_column("route_failures", "instance_period_id")
    op.add_column("route_failures", sa.Column("slot_id", sa.Text, nullable=True))
    _slot_fk("route_failures")

    # solves: the slot, and the solve's id is the slot's.
    op.add_column("solves", sa.Column("slot_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE solves SET slot_id = {VERSION_SLOT}, id = {VERSION_SLOT}
        FROM pricing_versions WHERE pricing_versions.id = solves.pricing_version_id
        """
    )
    op.alter_column("solves", "slot_id", nullable=False)
    op.drop_constraint("uq_solves_pricing_version_id", "solves", type_="unique")
    op.drop_constraint("fk_solves_period_id_instance_periods", "solves", type_="foreignkey")
    op.drop_column("solves", "period_id")
    op.create_unique_constraint(
        "uq_solves_pricing_version_id", "solves", ["pricing_version_id", "slot_id"]
    )
    _slot_fk("solves")

    # simulations: the stored keys stay as they are, never re-keyed.
    op.drop_column("simulations", "period_id")

    # pricing_version_simulations
    op.add_column("pricing_version_simulations", sa.Column("slot_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE pricing_version_simulations SET slot_id = {VERSION_SLOT}
        FROM pricing_versions
        WHERE pricing_versions.id = pricing_version_simulations.pricing_version_id
        """
    )
    op.alter_column("pricing_version_simulations", "slot_id", nullable=False)
    op.drop_constraint(
        "pk_pricing_version_simulations", "pricing_version_simulations", type_="primary"
    )
    op.drop_constraint(
        "fk_pricing_version_simulations_period_id_instance_periods",
        "pricing_version_simulations",
        type_="foreignkey",
    )
    op.drop_column("pricing_version_simulations", "period_id")
    op.create_primary_key(
        "pk_pricing_version_simulations",
        "pricing_version_simulations",
        ["pricing_version_id", "slot_id", "simulation_key"],
    )
    _slot_fk("pricing_version_simulations")

    # showcase
    op.add_column("showcase", sa.Column("slot_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE showcase SET slot_id = {VERSION_SLOT}
        FROM pricing_versions WHERE pricing_versions.id = showcase.pricing_version_id
        """
    )
    op.alter_column("showcase", "slot_id", nullable=False)
    op.drop_constraint("fk_showcase_period_id_instance_periods", "showcase", type_="foreignkey")
    op.drop_column("showcase", "period_id")
    _slot_fk("showcase")


def downgrade() -> None:
    connection = op.get_bind()
    sealed_days = connection.execute(
        sa.text("SELECT count(*) FROM pricing_versions WHERE status = 'sealed' AND origin = 'day'")
    ).scalar_one()
    if sealed_days:
        raise RuntimeError(
            f"{sealed_days} sealed pricing version(s) have a day of their own: a period cannot "
            "hold them, so the slots are kept."
        )
    _restore_periods()
    _restore_period_columns()
    op.drop_table("slot_steps")
    op.drop_table("pair_constants")
    op.drop_table(SLOTS)
    op.drop_constraint("ck_pricing_versions_every", "pricing_versions", type_="check")
    op.drop_constraint("ck_pricing_versions_origin", "pricing_versions", type_="check")
    for name in ("date", "from", "to", "every", "origin"):
        op.drop_column("pricing_versions", name)
    op.drop_column("city_datasets", "service_dates")


def _restore_periods() -> None:
    op.create_table(
        "instance_periods",
        sa.Column("id", sa.Text, nullable=False),
        sa.Column("instance_version_id", sa.Text, nullable=False),
        sa.Column("key", sa.Text, nullable=False),
        sa.Column("label", sa.Text, nullable=False),
        sa.Column("weekday", sa.Integer, nullable=False),
        sa.Column("start_time", sa.Time, nullable=False),
        sa.Column("end_time", sa.Time, nullable=False),
        sa.Column("routing_date", sa.Date, nullable=False),
        sa.Column("routing_time", sa.Time, nullable=False),
        sa.Column("arrive_by", sa.Boolean, nullable=False),
        sa.Column("routing_date_provisional", sa.Boolean, nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_instance_periods"),
        sa.UniqueConstraint("instance_version_id", "key", name="uq_instance_periods_version_key"),
        sa.ForeignKeyConstraint(
            ["instance_version_id"],
            ["instance_versions.id"],
            name="fk_instance_periods_instance_version_id_instance_versions",
            ondelete="CASCADE",
        ),
    )
    op.execute(
        sa.text(
            """
            INSERT INTO instance_periods (id, instance_version_id, key, label, weekday,
                start_time, end_time, routing_date, routing_time, arrive_by,
                routing_date_provisional)
            SELECT iv.id || '.' || :key, iv.id, :key, :label, 0, '08:00', '09:00',
                   d.routing_date, d.routing_time, d.arrive_by, d.routing_date_provisional
            FROM instance_versions iv
            JOIN city_instances ci ON ci.id = iv.instance_id
            JOIN city_datasets d ON d.id = ci.dataset_id
            """
        ).bindparams(key=PERIOD_KEY, label=PERIOD_LABEL)
    )
    op.create_table(
        "pricing_version_periods",
        sa.Column("pricing_version_id", sa.Text, nullable=False),
        sa.Column("period_id", sa.Text, nullable=False),
        sa.PrimaryKeyConstraint(
            "pricing_version_id", "period_id", name="pk_pricing_version_periods"
        ),
        sa.ForeignKeyConstraint(
            ["pricing_version_id"],
            ["pricing_versions.id"],
            name="fk_pricing_version_periods_pricing_version_id_pricing_versions",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["period_id"],
            ["instance_periods.id"],
            name="fk_pricing_version_periods_period_id_instance_periods",
        ),
    )
    op.execute(
        f"""
        INSERT INTO pricing_version_periods (pricing_version_id, period_id)
        SELECT id, instance_version_id || '.{PERIOD_KEY}' FROM pricing_versions
        """
    )


def _restore_period_columns() -> None:
    version_period = f"pricing_versions.instance_version_id || '.{PERIOD_KEY}'"
    # showcase
    op.add_column("showcase", sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE showcase SET period_id = {version_period}
        FROM pricing_versions WHERE pricing_versions.id = showcase.pricing_version_id
        """
    )
    op.alter_column("showcase", "period_id", nullable=False)
    op.drop_constraint(f"fk_showcase_slot_id_{SLOTS}", "showcase", type_="foreignkey")
    op.drop_column("showcase", "slot_id")
    op.create_foreign_key(
        "fk_showcase_period_id_instance_periods",
        "showcase",
        "instance_periods",
        ["period_id"],
        ["id"],
    )

    # pricing_version_simulations
    table = "pricing_version_simulations"
    op.add_column(table, sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE {table} SET period_id = {version_period}
        FROM pricing_versions WHERE pricing_versions.id = {table}.pricing_version_id
        """
    )
    op.alter_column(table, "period_id", nullable=False)
    op.drop_constraint(f"fk_{table}_slot_id_{SLOTS}", table, type_="foreignkey")
    op.drop_constraint("pk_pricing_version_simulations", table, type_="primary")
    op.drop_column(table, "slot_id")
    op.create_primary_key(
        "pk_pricing_version_simulations",
        table,
        ["pricing_version_id", "period_id", "price_scheme", "rule_id", "rule_version"],
    )
    op.create_foreign_key(
        f"fk_{table}_period_id_instance_periods",
        table,
        "instance_periods",
        ["period_id"],
        ["id"],
    )

    # simulations: the period of the version that links it, else of the instance version
    # whose step 4 it read.
    op.add_column("simulations", sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE simulations SET period_id = coalesce(
            (SELECT {version_period}
             FROM pricing_version_simulations pvs
             JOIN pricing_versions ON pricing_versions.id = pvs.pricing_version_id
             WHERE pvs.simulation_key = simulations.simulation_key
             ORDER BY pvs.pricing_version_id LIMIT 1),
            (SELECT ivs.instance_version_id || '.{PERIOD_KEY}'
             FROM instance_version_steps ivs
             WHERE ivs.input_key = simulations.instance_key
             ORDER BY ivs.instance_version_id LIMIT 1),
            '')
        """
    )
    op.alter_column("simulations", "period_id", nullable=False)

    # solves
    op.add_column("solves", sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE solves SET period_id = {version_period},
            id = pricing_versions.id || '.{PERIOD_KEY}'
        FROM pricing_versions WHERE pricing_versions.id = solves.pricing_version_id
        """
    )
    op.alter_column("solves", "period_id", nullable=False)
    op.drop_constraint(f"fk_solves_slot_id_{SLOTS}", "solves", type_="foreignkey")
    op.drop_constraint("uq_solves_pricing_version_id", "solves", type_="unique")
    op.drop_column("solves", "slot_id")
    op.create_unique_constraint(
        "uq_solves_pricing_version_id", "solves", ["pricing_version_id", "period_id"]
    )
    op.create_foreign_key(
        "fk_solves_period_id_instance_periods", "solves", "instance_periods", ["period_id"], ["id"]
    )

    # route_failures: a build's failures name its instance version's period, a slot's the
    # period of its version's instance version.
    op.add_column("route_failures", sa.Column("instance_period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE route_failures SET instance_period_id = coalesce(
            (SELECT runs.instance_version_id || '.{PERIOD_KEY}' FROM runs
             WHERE runs.id = route_failures.run_id AND runs.instance_version_id IS NOT NULL),
            (SELECT {version_period} FROM {SLOTS}
             JOIN pricing_versions ON pricing_versions.id = {SLOTS}.pricing_version_id
             WHERE {SLOTS}.id = route_failures.slot_id))
        """
    )
    op.drop_constraint(f"fk_route_failures_slot_id_{SLOTS}", "route_failures", type_="foreignkey")
    op.drop_column("route_failures", "slot_id")
    op.create_foreign_key(
        "fk_route_failures_instance_period_id_instance_periods",
        "route_failures",
        "instance_periods",
        ["instance_period_id"],
        ["id"],
        ondelete="CASCADE",
    )

    # instance_version_steps: steps 3 and 4 had the version's period.
    op.add_column("instance_version_steps", sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE instance_version_steps SET period_id = instance_version_id || '.{PERIOD_KEY}'
        WHERE step IN ('routes', 'travellers_and_bikes')
        """
    )
    op.drop_constraint(
        "uq_instance_version_steps_instance_version_id", "instance_version_steps", type_="unique"
    )
    op.create_unique_constraint(
        "uq_instance_version_steps_instance_version_id",
        "instance_version_steps",
        ["instance_version_id", "step", "period_id"],
        postgresql_nulls_not_distinct=True,
    )
    op.create_foreign_key(
        "fk_instance_version_steps_period_id_instance_periods",
        "instance_version_steps",
        "instance_periods",
        ["period_id"],
        ["id"],
        ondelete="CASCADE",
    )

    # run_steps: a pricing or simulation run's steps name its version's instance period, a
    # build's steps 3 and 4 its instance version's.
    op.add_column("run_steps", sa.Column("period_id", sa.Text, nullable=True))
    op.execute(
        f"""
        UPDATE run_steps SET period_id = coalesce(
            (SELECT {version_period} FROM {SLOTS}
             JOIN pricing_versions ON pricing_versions.id = {SLOTS}.pricing_version_id
             WHERE {SLOTS}.id = run_steps.slot_id),
            (SELECT runs.instance_version_id || '.{PERIOD_KEY}' FROM runs
             WHERE runs.id = run_steps.run_id AND runs.instance_version_id IS NOT NULL
               AND run_steps.step IN ('routes', 'travellers_and_bikes')))
        """
    )
    op.drop_constraint(f"fk_run_steps_slot_id_{SLOTS}", "run_steps", type_="foreignkey")
    op.drop_column("run_steps", "slot_id")
    op.create_foreign_key(
        "fk_run_steps_period_id_instance_periods",
        "run_steps",
        "instance_periods",
        ["period_id"],
        ["id"],
    )
