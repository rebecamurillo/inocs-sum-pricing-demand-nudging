"""The slot timings `GET /api/v1/instance-versions/{id}` measures `last_slot_duration_s` on
(story h2-6 criterion 10): one query over the pricing runs of the same city instance, each slot
with the hubs artefact of its instance version."""

from datetime import datetime

import pytest
from sqlalchemy import Engine

from pricing_demo.application.ports.artifacts import Artifact, StoredFile
from pricing_demo.domain.day_runs import DAY_SLOT_STEPS, last_slot_duration
from pricing_demo.domain.runs import RunKind, RunState, StepName, StepState
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from tests.support.instances import SeedingRunRepository, ensure_instance_versions
from tests.support.pricing_versions import ensure_pricing_version
from tests.support.runs import T0, later, make_run, step

pytestmark = pytest.mark.integration

HUBS = "hubs-1"
OTHER_HUBS = "hubs-2"


def hubs_artifact(key: str) -> Artifact:
    return Artifact(
        input_key=key,
        step=StepName.HUBS,
        inputs={"step": "hubs", "key": key},
        files=(StoredFile("hubs.geojson", "ab" * 32, 10),),
        path=f"artifacts/hubs/{key}",
        package_fingerprint=FAKE_FINGERPRINT.fingerprint,
        created_at=T0,
    )


def seed(engine: Engine, links: dict[str, str]) -> None:
    """The instance versions and the hubs artefact each is linked to."""
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    ensure_instance_versions(engine, links)
    artifacts = PostgresArtifacts(engine)
    for key in sorted(set(links.values())):
        artifacts.add(hubs_artifact(key))
    for version, key in links.items():
        artifacts.link(version, StepName.HUBS, key)


def a_day_run(
    engine: Engine, run_id: str, pricing_version: str, start: int, minutes: int
) -> datetime:
    """A succeeded pricing run of the version's one slot, its four steps `minutes` each from
    `start` seconds after T0; returns the end of its traveller simulation."""
    ensure_pricing_version(engine, pricing_version)
    slot = f"{pricing_version}.0830"
    steps = tuple(
        step(
            position,
            name,
            StepState.DONE,
            slot=slot,
            started_at=later(start + (position - 1) * minutes * 60),
            finished_at=later(start + position * minutes * 60),
        )
        for position, name in enumerate(DAY_SLOT_STEPS, start=1)
    )
    SeedingRunRepository(engine).add(
        make_run(
            run_id,
            kind=RunKind.PRICING,
            subject_id=pricing_version,
            state=RunState.SUCCEEDED,
            queued_at=later(start),
            started_at=later(start),
            finished_at=later(start + 4 * minutes * 60),
            steps=steps,
        )
    )
    return later(start + 4 * minutes * 60)


def test_the_slot_timings_are_those_of_the_same_city_instance_with_their_hubs(
    migrated_database: Engine,
) -> None:
    seed(
        migrated_database,
        {
            "geneva-3km.v1": HUBS,
            "geneva-3km.v2": HUBS,
            "geneva-3km.v3": OTHER_HUBS,
            "lausanne.v1": HUBS,
        },
    )
    a_day_run(migrated_database, "run-a", "geneva-3km.v2.A", start=0, minutes=1)
    a_day_run(migrated_database, "run-b", "geneva-3km.v3.A", start=600, minutes=2)
    a_day_run(migrated_database, "run-c", "lausanne.v1.A", start=1200, minutes=3)
    SeedingRunRepository(migrated_database).add(make_run("build-1", subject_id="geneva-3km.v1"))

    timings = PostgresBuilds(migrated_database).slot_timings("geneva-3km.v1")

    assert sorted((item.run_id, item.slot_id, item.hubs_key) for item in timings) == [
        ("run-a", "geneva-3km.v2.A.0830", HUBS),
        ("run-b", "geneva-3km.v3.A.0830", OTHER_HUBS),
    ]
    assert all(tuple(s.step for s in item.steps) == DAY_SLOT_STEPS for item in timings)
    assert last_slot_duration(timings, HUBS) == 4 * 60
    assert last_slot_duration(timings, OTHER_HUBS) == 8 * 60


def test_a_version_of_an_instance_never_priced_has_no_slot_timings(
    migrated_database: Engine,
) -> None:
    seed(migrated_database, {"geneva-3km.v1": HUBS})

    assert list(PostgresBuilds(migrated_database).slot_timings("geneva-3km.v1")) == []
