"""A sealed version whose pricing run failed before the days, migrated to head: its slot is
never run again (story h2-4 criterion 1, ARCHITECTURE.md § 3.2). Its day run recorded no graph
manifest hash, so the re-run answers `graph_changed` and the version stays as it was.

The rows are written at the revision before `day_slots`, as `test_day_slots_revision.py` writes
them, then the database is upgraded to head.
"""

import pytest
from alembic import command
from sqlalchemy import Engine

from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.domain.pricing_versions import GraphChanged
from pricing_demo.domain.runs import RunState
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from pricing_demo.infrastructure.fakes.build_sources import InMemoryBuildSources
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.persistence.component_reports import PostgresComponentReports
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from tests.integration.test_day_slots_revision import BEFORE, PERIOD, SEALED_BARE, Seed, config
from tests.integration.test_day_slots_revision import seed_before as seed_the_instance
from tests.support.builds import MANIFEST, SequentialIds, all_available
from tests.support.runs import T0, later

pytestmark = pytest.mark.integration


def test_a_migrated_failed_version_answers_graph_changed_and_stays_as_it_was(
    empty_database: Engine,
) -> None:
    command.upgrade(config(), BEFORE)
    seed_the_instance(empty_database)
    seed = Seed(empty_database)
    # The sealed version without a run gets one that failed at its pricing model step: no solve.
    seed.add(
        "runs",
        {
            "id": "r-failed",
            "kind": "pricing",
            "pricing_version_id": SEALED_BARE,
            "state": "failed",
            "queued_at": later(40),
            "started_at": later(41),
            "finished_at": later(50),
        },
    )
    seed.add(
        "run_steps",
        {
            "run_id": "r-failed",
            "position": 1,
            "step": "pricing_model",
            "period_id": PERIOD.replace("v1", "v2"),
            "state": "failed",
        },
        {
            "run_id": "r-failed",
            "position": 2,
            "step": "traveller_simulation",
            "period_id": PERIOD.replace("v1", "v2"),
            "state": "cancelled",
        },
    )
    command.upgrade(config(), "head")
    pricing = PostgresPricingVersions(empty_database)
    reports = PostgresComponentReports(empty_database)
    reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    state_before = pricing.version_state(SEALED_BARE)
    runs_before = PostgresRunRepository(empty_database).list_by_states(list(RunState))
    rerun = RunPricingSlot(
        pricing,
        InMemoryBuildSources("f" * 64, dict(MANIFEST)),
        reports,
        all_available,
        SequentialIds(),
        FixedClock(T0),
    )

    with pytest.raises(GraphChanged):
        rerun.execute(SEALED_BARE, "0830")

    (day_run,) = pricing.pricing_runs(SEALED_BARE)
    assert (day_run.id, day_run.state, day_run.graph_manifest_sha256) == (
        "r-failed",
        RunState.FAILED,
        None,
    )
    assert pricing.version_state(SEALED_BARE) == state_before
    assert state_before.state == "failed"
    assert PostgresRunRepository(empty_database).list_by_states(list(RunState)) == runs_before
