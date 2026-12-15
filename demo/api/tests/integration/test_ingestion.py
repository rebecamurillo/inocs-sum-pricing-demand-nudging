"""The ingestion of a build's steps on PostgreSQL: one transaction, a rerun that only ingests.
The routes of a slot, their route pairs and the rows of their failed queries are ingested by a
day run: `test_pricing_runs.py`."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from pricing_demo.application.ports.read_model import IngestionBatch
from pricing_demo.domain.read_model import HubRow, StationRow
from pricing_demo.domain.runs import RunState, StepName, StepState
from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
from tests.integration.test_builds import READ_MODEL_TABLES, Rig, rig  # noqa: F401

pytestmark = pytest.mark.integration


def test_a_batch_whose_last_table_breaks_a_key_leaves_nothing_behind(rig: Rig) -> None:  # noqa: F811
    queued = rig.build.execute(rig.draft())
    rig.process.execute()
    key = rig.run_of(queued.id).steps[0].input_key or ""
    with rig.engine.begin() as connection:
        for table in READ_MODEL_TABLES:
            connection.execute(text(f"DELETE FROM {table}"))
        connection.execute(text("UPDATE artifacts SET counts = NULL, ingested_at = NULL"))
    model = PostgresReadModel(rig.engine)
    hub = HubRow("H1", "label", 1.0, 2.0, None, (), (), ())
    # The same hub twice breaks the primary key of `hubs`, which is written after `stations`.
    broken = IngestionBatch(
        key,
        StepName.AREA,
        {"stops": 1},
        stations=[StationRow("s1", "pt", "Stop", 46.2, 6.1)],
        hubs=[hub, hub],
    )

    with pytest.raises(IntegrityError):
        model.ingest(broken)

    assert {table: rig.rows(table) for table in READ_MODEL_TABLES} == {
        table: [] for table in READ_MODEL_TABLES
    }
    assert model.is_ingested(key) is False
    assert model.counts_of([key]) == {}


def test_ingesting_the_same_key_twice_does_not_duplicate(rig: Rig) -> None:  # noqa: F811
    queued = rig.build.execute(rig.draft())
    rig.process.execute()
    key = rig.run_of(queued.id).steps[0].input_key or ""
    model = PostgresReadModel(rig.engine)
    stations = model.stations(key)
    batch = IngestionBatch(
        key, StepName.AREA, {"stops": 30, "bike_stations": 12}, stations=stations
    )

    model.ingest(batch)
    model.ingest(batch)

    assert len(rig.rows("stations")) == 42
    assert model.stations(key) == stations


def test_a_failed_ingestion_fails_the_step_and_the_next_build_only_ingests(rig: Rig) -> None:  # noqa: F811
    version = rig.draft()
    rig.ingestion.failures = 1
    failed = rig.build.execute(version)

    rig.process.execute()

    run = rig.run_of(failed.id)
    assert run.state is RunState.FAILED
    assert (run.failure.step, run.failure.code) == ("area", "stage_error")  # type: ignore[union-attr]
    assert run.steps[0].state is StepState.FAILED
    key = run.steps[0].input_key or ""
    artifact = rig.artifacts.get(key)
    assert artifact is not None
    assert (rig.data_dir / artifact.path / "stations.json").is_file()
    assert rig.rows("stations") == []
    assert rig.artifacts.links_of(version) == {}
    assert PostgresReadModel(rig.engine).is_ingested(key) is False

    rig.preparation.steps.clear()
    resumed = rig.build.execute(version)
    rig.process.execute()

    steps = rig.run_of(resumed.id).steps
    assert rig.run_of(resumed.id).state is RunState.SUCCEEDED
    assert [item.state for item in steps] == [StepState.DONE] * 2
    assert rig.preparation.steps == [StepName.HUBS]
    assert steps[0].counts == {"stops": 30, "bike_stations": 12}
    assert len(rig.rows("stations")) == 42
    assert len(rig.rows("artifacts")) == 2
